// Bundles the Electron main process (desktop/main.ts + ../server/*) into dist/main.cjs.
// Only native/runtime-resolved modules stay external; they come from desktop/node_modules.
// `node build.mjs --client` also builds in the settings from editor.config.json (or $EDITOR_CONFIG),
// for an installer that works without setup. Those installers contain the GitHub token and API key:
// give them only to the client, never upload them publicly (CI refuses to build them).
// `--catalina`: for the build on Electron 32 that still runs on macOS 10.15 (Node 20, no update check).
import { build } from 'esbuild'
import { execSync } from 'child_process'
import { fileURLToPath } from 'url'
import fs from 'fs'
import path from 'path'
import { describeClientConfig, readClientConfig } from '../server/clientConfig.js'

const here = path.dirname(fileURLToPath(import.meta.url))

function toHttps(url) {
  const scp = url.match(/^[\w.-]+@([^:/]+):(.+)$/)
  return scp ? `https://${scp[1]}/${scp[2]}` : url
}

function originUrl() {
  if (process.env.DEFAULT_REPO_URL) return process.env.DEFAULT_REPO_URL
  try {
    return toHttps(execSync('git config --get remote.origin.url', { cwd: path.join(here, '..') }).toString().trim())
  } catch {
    return ''
  }
}

const repoUrl = originUrl()
// owner/repo, used for the "new version available" check (GitHub Releases).
const releasesRepo = process.env.RELEASES_REPO || (repoUrl.match(/github\.com\/([^/]+\/[^/.]+)/) || [])[1] || ''

// The editor built into this app (see editorUpdates.ts): apps switch to a download from the website
// only when its commit is newer than this one.
function builtInEditor() {
  const run = (cmd) => execSync(cmd, { cwd: path.join(here, '..'), stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  try {
    return { commit: run('git rev-parse HEAD'), commitTime: Number(run('git show -s --format=%ct HEAD')) }
  } catch {
    return { commit: '', commitTime: 0 }
  }
}

const legacyMacos = process.argv.includes('--catalina')
let baked = null
if (process.argv.includes('--client')) {
  if (process.env.CI) {
    console.error('Refusing to build settings with secrets into an installer on CI: releases there are public.')
    process.exit(1)
  }
  const file = process.env.EDITOR_CONFIG || path.join(here, 'editor.config.json')
  if (!fs.existsSync(file)) {
    console.error(`No ${file}.\nRun the app from source (npm run desktop:start), fill in Settings and press "Use these settings for client builds".`)
    process.exit(1)
  }
  baked = readClientConfig(file)
  if (!baked.github?.repoUrl || !baked.github?.token) {
    console.error(`${file} needs at least github.repoUrl and github.token.`)
    process.exit(1)
  }
  console.log(`\nBuilding in client settings from ${file}:\n${describeClientConfig(baked)}\n`)
  console.log('⚠️  The installer will contain these secrets. Send it to the client privately.\n')
}

await build({
  entryPoints: [path.join(here, 'main.ts')],
  outfile: path.join(here, 'dist', 'main.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: legacyMacos ? 'node20' : 'node22', // Electron 32 ships Node 20
  sourcemap: true,
  external: ['electron', 'sharp', 'electron-updater'],
  define: {
    __DEFAULT_REPO_URL__: JSON.stringify(repoUrl),
    __RELEASES_REPO__: JSON.stringify(releasesRepo),
    __BAKED_SETTINGS__: JSON.stringify(baked),
    __LEGACY_MACOS__: JSON.stringify(legacyMacos),
    __BUILTIN_EDITOR__: JSON.stringify(builtInEditor()),
  },
  logLevel: 'info',
})

console.log(`Default repository: ${repoUrl || '(none)'}; releases: ${releasesRepo || '(none)'}`)
