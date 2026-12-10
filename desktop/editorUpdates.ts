// Editor updates from the website.
//
// The app (this shell: window, keychain, settings built into client installers) stays as installed.
// The editor it runs (the screens + the server code in ../server) is either the one built into the
// app or a newer one the website publishes on every build (scripts/build-editor.mjs, served at
// <website>/_editor/). At startup the app uses the newest one it has that starts (falling back to the
// next newest, then to the built-in one); then it checks the website and
// downloads a newer one for the next start. So code changes reach editors without a new installer.
//
// Safety: downloads come only from the website address in Settings (https), are checked against
// the SHA-256 in the manifest, unpacked into a folder of their own and only then switched to. A
// download that fails to start is marked bad (never used again) and the app starts the previous one.
// Downloads with a different SHELL_API (needing a newer app) are ignored.

import crypto from 'crypto'
import fs from 'fs'
import Module, { createRequire } from 'module'
import path from 'path'
import vm from 'vm'
import * as builtInEditor from '../server/editor.js'

export type Editor = typeof builtInEditor

/** The editor built into this app: its commit, set by build.mjs. */
declare const __BUILTIN_EDITOR__: { commit: string; commitTime: number }

export interface EditorInfo {
  source: 'built-in' | 'downloaded'
  commit: string
  commitTime: number
  /** Folder of a downloaded editor (server.cjs, ui/). */
  dir?: string
}

interface Manifest {
  shellApi: number
  commit: string
  commitTime: number
  builtAt?: string
  file: string
  size: number
  sha256: string
}

const SHELL_API = builtInEditor.SHELL_API
const ID = /^[0-9a-f]{12}$/

export const builtIn: EditorInfo = {
  source: 'built-in',
  commit: __BUILTIN_EDITOR__.commit,
  commitTime: __BUILTIN_EDITOR__.commitTime,
}

const readJson = (file: string) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'))
  } catch {
    return null
  }
}

export function createEditorUpdates(baseDir: string) {
  /** Downloaded editors this app can start, newest first: complete, not marked bad, newer than the built-in one. */
  function available(): EditorInfo[] {
    const found: EditorInfo[] = []
    for (const id of fs.readdirSync(baseDir)) {
      if (!ID.test(id)) continue // unfinished downloads (<id>.part-…)
      const dir = path.join(baseDir, id)
      const manifest: Manifest | null = readJson(path.join(dir, 'manifest.json'))
      if (!manifest || manifest.shellApi !== SHELL_API || !(manifest.commitTime > builtIn.commitTime)) continue
      if (!fs.existsSync(path.join(dir, '.ok')) || fs.existsSync(path.join(dir, '.bad'))) continue
      if (!fs.existsSync(path.join(dir, 'server.cjs')) || !fs.existsSync(path.join(dir, 'ui', 'index.html'))) continue
      found.push({ source: 'downloaded', commit: manifest.commit, commitTime: manifest.commitTime, dir })
    }
    return found.sort((a, b) => b.commitTime - a.commitTime)
  }

  /** Runs a downloaded server.cjs. Its only outside dependencies (sharp, Node's own modules) come from the app. */
  function load(info: EditorInfo): Editor {
    if (info.source === 'built-in' || !info.dir) return builtInEditor
    const file = path.join(info.dir, 'server.cjs')
    const wrapper = vm.runInThisContext((Module as any).wrap(fs.readFileSync(file, 'utf-8')), { filename: file })
    const module = { exports: {} as any }
    wrapper.call(module.exports, module.exports, createRequire(__filename), module, file, info.dir)
    const editor = module.exports as Editor
    if (editor.SHELL_API !== SHELL_API || typeof editor.createServer !== 'function') {
      throw new Error(`editor ${info.commit.slice(0, 7)} does not fit this app`)
    }
    return editor
  }

  /** Never use this download again (it failed to start). */
  function markBad(info: EditorInfo, error: unknown) {
    if (!info.dir) return
    try {
      fs.writeFileSync(path.join(info.dir, '.bad'), String((error as Error)?.stack || error))
    } catch {
      // the folder is gone: nothing to mark
    }
  }

  /**
   * Downloads the website's editor when it is newer than `current`, for the next start.
   * @returns the downloaded editor, or null when there is nothing newer (or it needs a newer app).
   */
  async function check(siteUrl: string, current: EditorInfo): Promise<EditorInfo | null> {
    const base = (siteUrl || '').trim().replace(/\/+$/, '')
    if (!base) return null
    const url = new URL(base)
    const local = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
    if (url.protocol !== 'https:' && !local) throw new Error(`not downloading the editor over ${url.protocol}`)

    const response = await fetch(`${base}/_editor/manifest.json`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
    if (response.status === 404) return null // the website has no editor build (yet)
    if (!response.ok) throw new Error(`website answered ${response.status}`)
    const manifest: Manifest = await response.json()
    if (
      !/^[0-9a-f]{40}$/.test(manifest?.commit) ||
      !Number.isFinite(manifest.commitTime) ||
      !/^editor-[0-9a-f]{16}\.json$/.test(manifest.file) ||
      !/^[0-9a-f]{64}$/.test(manifest.sha256)
    ) {
      throw new Error('the website has an unreadable editor manifest')
    }
    if (manifest.shellApi !== SHELL_API) {
      console.log(`Editor ${manifest.commit.slice(0, 7)} on the website needs a newer app (contract ${manifest.shellApi}, this app ${SHELL_API}).`)
      return null
    }
    if (manifest.commit === current.commit || manifest.commitTime <= current.commitTime) return null

    const id = manifest.commit.slice(0, 12)
    const dir = path.join(baseDir, id)
    const info: EditorInfo = { source: 'downloaded', commit: manifest.commit, commitTime: manifest.commitTime, dir }
    if (fs.existsSync(path.join(dir, '.bad'))) return null // this one failed before: wait for the next
    if (!fs.existsSync(path.join(dir, '.ok'))) await download(base, manifest, dir)
    cleanUp([id, current.dir ? path.basename(current.dir) : ''])
    return info
  }

  async function download(base: string, manifest: Manifest, dir: string) {
    const response = await fetch(`${base}/_editor/${manifest.file}`, { signal: AbortSignal.timeout(120_000) })
    if (!response.ok) throw new Error(`editor download: website answered ${response.status}`)
    const data = Buffer.from(await response.arrayBuffer())
    const sha256 = crypto.createHash('sha256').update(data).digest('hex')
    if (sha256 !== manifest.sha256) throw new Error('the editor download is incomplete or changed (checksum differs)')
    const bundle = JSON.parse(data.toString('utf-8'))
    if (bundle.commit !== manifest.commit || bundle.shellApi !== manifest.shellApi) throw new Error('the editor download does not match its manifest')

    // Unpack next to the final folder, then switch with a rename: never a half-written editor.
    const temp = `${dir}.part-${process.pid}`
    fs.rmSync(temp, { recursive: true, force: true })
    try {
      for (const [rel, content] of Object.entries<string>(bundle.files || {})) {
        const target = path.resolve(temp, rel)
        if (!target.startsWith(temp + path.sep)) throw new Error(`unsafe path in the editor download: ${rel}`)
        fs.mkdirSync(path.dirname(target), { recursive: true })
        fs.writeFileSync(target, Buffer.from(content, 'base64'))
      }
      if (!fs.existsSync(path.join(temp, 'server.cjs')) || !fs.existsSync(path.join(temp, 'ui', 'index.html'))) {
        throw new Error('the editor download is missing files')
      }
      const { file: _file, ...rest } = manifest
      fs.writeFileSync(path.join(temp, 'manifest.json'), JSON.stringify(rest, null, 2))
      fs.writeFileSync(path.join(temp, '.ok'), '')
      fs.rmSync(dir, { recursive: true, force: true })
      fs.renameSync(temp, dir)
    } catch (error) {
      fs.rmSync(temp, { recursive: true, force: true })
      throw error
    }
  }

  /** Keep only the editors in `keep` (the new one and the one running now). */
  function cleanUp(keep: string[]) {
    for (const name of fs.readdirSync(baseDir)) {
      if (keep.includes(name)) continue
      fs.rmSync(path.join(baseDir, name), { recursive: true, force: true })
    }
  }

  fs.mkdirSync(baseDir, { recursive: true })
  return { available, load, markBad, check }
}
