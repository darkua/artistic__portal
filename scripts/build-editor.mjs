/**
 * Builds the desktop editor into dist/_editor/, next to the website, on every website build:
 *   - the editor screens (the site built in admin mode, like `npm run build:admin`)
 *   - the editor's server code (server/editor.js bundled into one file)
 * packed into one file, editor-<hash>.json, described by manifest.json. Installed apps check the
 * manifest at startup and use this build when it is newer than theirs (desktop/editorUpdates.ts),
 * so code changes reach editors without a new installer.
 *
 * Contains no secrets (tokens and keys live only on each computer). A failure here does not fail
 * the website build: the website still deploys, apps just keep the editor they have.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import crypto from 'crypto'
import { execSync } from 'child_process'
import { fileURLToPath } from 'url'
import { SHELL_API } from '../server/shellApi.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'dist', '_editor')

function git(args) {
  try {
    return execSync(`git ${args}`, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return ''
  }
}

/** Every file under dir, as paths relative to it with forward slashes. */
function listFiles(dir, prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    return entry.isDirectory() ? listFiles(path.join(dir, entry.name), rel) : [rel]
  })
}

async function main() {
  const env = process.env
  const commit = env.WORKERS_CI_COMMIT_SHA || env.CF_PAGES_COMMIT_SHA || env.GITHUB_SHA || git('rev-parse HEAD')
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`unknown commit (${commit || 'none'})`)
  // Apps compare builds by the time of their commit: newer code wins, wherever it was built.
  const commitTime = Number(git(`show -s --format=%ct ${commit}`)) || Math.floor(Date.now() / 1000)

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-build-'))
  try {
    // Screens: as `npm run build:admin` (mode desktop: media is not copied, the app has its own).
    process.env.VITE_ADMIN_MODE = 'true'
    const { build: viteBuild } = await import('vite')
    await viteBuild({ root, mode: 'desktop', logLevel: 'warn', build: { outDir: path.join(work, 'ui'), emptyOutDir: true } })

    // Server code: Node 20 is the oldest the apps run (Electron 32, the macOS Catalina build).
    // sharp is native: it comes from the app.
    const { build: esbuild } = await import('esbuild')
    await esbuild({
      entryPoints: [path.join(root, 'server', 'editor.js')],
      outfile: path.join(work, 'server.cjs'),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node20',
      external: ['sharp', 'electron'],
      legalComments: 'none',
      logLevel: 'warning',
    })

    const files = {}
    for (const rel of listFiles(work)) files[rel] = fs.readFileSync(path.join(work, rel)).toString('base64')
    if (!files['server.cjs'] || !files['ui/index.html']) throw new Error('the build is missing server.cjs or ui/index.html')

    const bundle = Buffer.from(JSON.stringify({ shellApi: SHELL_API, commit, commitTime, files }))
    const sha256 = crypto.createHash('sha256').update(bundle).digest('hex')
    const file = `editor-${sha256.slice(0, 16)}.json`
    fs.rmSync(outDir, { recursive: true, force: true })
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(path.join(outDir, file), bundle)
    const manifest = { shellApi: SHELL_API, commit, commitTime, builtAt: new Date().toISOString(), file, size: bundle.length, sha256 }
    fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
    console.log(`Wrote dist/_editor/${file} (${(bundle.length / 1e6).toFixed(1)} MB, ${Object.keys(files).length} files, commit ${commit.slice(0, 7)})`)
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.warn(`⚠️  Editor update not built: ${error?.message || error}. The website is unaffected; apps keep their editor.`)
})
