// sharp ships native binaries per platform as optional packages, and npm only installs the ones
// for the machine it runs on. Before packaging for other targets (e.g. Intel Mac or Windows from an
// Apple Silicon Mac), install theirs too. All in one npm call: a later `--no-save` install would
// remove packages added by an earlier one.
//
//   node scripts/ensure-sharp.mjs darwin-arm64 darwin-x64 win32-x64
import { execSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const desktop = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const targets = process.argv.slice(2)
if (!targets.length) {
  console.error('Usage: node scripts/ensure-sharp.mjs <platform-arch>... (e.g. darwin-x64 win32-x64)')
  process.exit(1)
}

const sharpPkg = JSON.parse(fs.readFileSync(path.join(desktop, 'node_modules', 'sharp', 'package.json'), 'utf8'))
const optional = sharpPkg.optionalDependencies || {}

const wanted = []
for (const target of targets) {
  for (const name of [`@img/sharp-${target}`, `@img/sharp-libvips-${target}`]) {
    if (!optional[name]) {
      if (name.includes('libvips') && target.startsWith('win32')) continue // bundled in @img/sharp-win32-*
      console.error(`sharp ${sharpPkg.version} has no package ${name}`)
      process.exit(1)
    }
    wanted.push(`${name}@${optional[name]}`)
  }
}

const missing = wanted.filter((spec) => {
  const name = spec.slice(0, spec.lastIndexOf('@'))
  return !fs.existsSync(path.join(desktop, 'node_modules', ...name.split('/'), 'package.json'))
})

if (missing.length === 0) {
  console.log(`sharp binaries present for: ${targets.join(', ')}`)
} else {
  console.log(`Installing sharp binaries: ${wanted.join(' ')}`)
  execSync(`npm install --no-save --force ${wanted.join(' ')}`, { cwd: desktop, stdio: 'inherit' })
}
