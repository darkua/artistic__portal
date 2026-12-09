/**
 * Writes dist/version.json: which site version (the number the editor raises on every publish,
 * also shown in the footer) and which commit this build of the website was made from.
 * The desktop editor polls it after Publish to tell when the new version is live.
 *
 * Commit source, in order: Cloudflare Workers Builds (WORKERS_CI_COMMIT_SHA), Cloudflare Pages
 * (CF_PAGES_COMMIT_SHA), GitHub Actions (GITHUB_SHA), then `git rev-parse HEAD`.
 */
import fs from 'fs'
import path from 'path'
import { execSync } from 'child_process'
import { fileURLToPath } from 'url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const env = process.env

function git(args) {
  try {
    return execSync(`git ${args}`, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return ''
  }
}

const commit = env.WORKERS_CI_COMMIT_SHA || env.CF_PAGES_COMMIT_SHA || env.GITHUB_SHA || git('rev-parse HEAD')
const branch = env.WORKERS_CI_BRANCH || env.CF_PAGES_BRANCH || env.GITHUB_REF_NAME || git('rev-parse --abbrev-ref HEAD')

let siteVersion = null
try {
  const data = JSON.parse(fs.readFileSync(path.join(root, 'src', 'data', 'portfolioData.json'), 'utf-8'))
  if (Number.isInteger(data.siteVersion)) siteVersion = data.siteVersion
} catch {
  // no data file: leave the version out
}

const version = { version: siteVersion, commit, branch, builtAt: new Date().toISOString() }
const outPath = path.join(root, 'dist', 'version.json')
fs.writeFileSync(outPath, JSON.stringify(version, null, 2))
console.log(`Wrote ${outPath} (version ${siteVersion ?? 'none'}, commit ${commit ? commit.slice(0, 7) : 'unknown'} on ${branch || 'unknown branch'})`)
