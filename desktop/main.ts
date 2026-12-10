// Portfolio Editor: desktop shell.
//
// Packaged app: keeps its own copy of the website repository in <userData>/site (cloned on first
// run, updated on start), runs the editor server (../server/app.js) on 127.0.0.1 and shows the
// editor UI (the site built in admin mode, shipped in app/admin) in a window.
//
// Dev (`npm run desktop:dev` from the repo root): uses this checkout and the Vite dev server instead.

import { app, BrowserWindow, dialog, safeStorage, shell } from 'electron'
import fs from 'fs'
import path from 'path'
import { broadcast, createServer, DEV_ORIGINS } from '../server/app.js'
import { createSettingsStore, defaultSettings } from '../server/settings.js'
import { cloneRepo, createPublisher, isRepo } from '../server/publish.js'
import { writeClientConfig } from '../server/clientConfig.js'

declare const __DEFAULT_REPO_URL__: string
declare const __RELEASES_REPO__: string
// Settings built into client installers (`npm run desktop:build:client:*`), else null.
declare const __BAKED_SETTINGS__: Record<string, Record<string, string>> | null
// Build for old Macs (macOS 10.15 Catalina) on Electron 32: no update check (the regular downloads
// need macOS 11+), and the older synchronous keychain API.
declare const __LEGACY_MACOS__: boolean

const DEV = process.argv.includes('--dev')
const PREFERRED_PORT = 38475 // fixed so the page origin (and its local storage) stays the same between launches
const VITE_URL = 'http://localhost:5173'

const STARTING_HTML = `<!doctype html><html><body style="font-family:-apple-system,system-ui,sans-serif;display:flex;
align-items:center;justify-content:center;height:100vh;margin:0;color:#444;text-align:center">
<div><h2 style="font-weight:500">Starting Portfolio Editor…</h2>
<p style="max-width:420px;line-height:1.5;color:#777">If your computer asks for permission to use the keychain,
choose <b>Always Allow</b>. It keeps your GitHub token and translation key encrypted.</p></div></body></html>`

// ---- logging to <userData>/logs/main.log (useful when helping someone remotely) -------------
function setupLogging() {
  const dir = path.join(app.getPath('userData'), 'logs')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'main.log')
  try {
    if (fs.statSync(file).size > 2_000_000) fs.renameSync(file, `${file}.old`)
  } catch {
    // no log yet
  }
  const stream = fs.createWriteStream(file, { flags: 'a' })
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      original(...args)
      const line = args.map((a) => (a instanceof Error ? a.stack : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')
      stream.write(`${new Date().toISOString()} [${level}] ${line}\n`)
    }
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  main()
}

function main() {
  let win: BrowserWindow | null = null
  let quitting = false
  let appOrigin = ''
  let publisher: ReturnType<typeof createPublisher> | null = null
  const appState: { setupProgress: string | null; setupRunning: boolean; setupError: string | null; appVersion: string } = {
    setupProgress: null,
    setupRunning: false,
    setupError: null,
    appVersion: app.getVersion(),
  }

  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.on('window-all-closed', () => app.quit())

  app.whenReady().then(async () => {
    setupLogging()
    console.log(`Portfolio Editor ${app.getVersion()} starting (dev: ${DEV})`)

    const userData = app.getPath('userData')
    const repoRoot = DEV ? path.resolve(__dirname, '..', '..') : path.join(userData, 'site')

    win = new BrowserWindow({
      width: 1440,
      height: 920,
      minWidth: 900,
      minHeight: 600,
      title: 'Portfolio Editor',
      backgroundColor: '#ffffff',
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
    })

    // Links to other sites (Vimeo, GitHub, key pages…) open in the normal browser.
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/.test(url)) shell.openExternal(url)
      return { action: 'deny' }
    })
    win.webContents.on('will-navigate', (event, url) => {
      if (new URL(url).origin !== appOrigin) {
        event.preventDefault()
        if (/^https?:/.test(url)) shell.openExternal(url)
      }
    })

    win.on('close', async (event) => {
      if (quitting || DEV) return
      event.preventDefault()
      let count = 0
      try {
        if (publisher && isRepo(repoRoot)) count = (await publisher.status()).count
      } catch (error) {
        console.warn('Could not read publish status on close:', error)
      }
      if (count > 0 && win) {
        const { response } = await dialog.showMessageBox(win, {
          type: 'question',
          buttons: ['Quit', 'Cancel'],
          defaultId: 1,
          cancelId: 1,
          message: `You have ${count} unpublished change${count === 1 ? '' : 's'}.`,
          detail: 'They stay saved on this computer. Open the editor again and press Publish to put them online.',
        })
        if (response !== 0) return
      }
      quitting = true
      app.quit()
    })

    // Shown while starting. On macOS the first start asks for keychain access (used to encrypt the
    // GitHub token and API key): say so, instead of leaving an empty screen behind the system prompt.
    win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(STARTING_HTML)}`)

    // Secrets are encrypted with the OS keychain (macOS Keychain / Windows DPAPI). The async API
    // (Electron 36+) is preferred; older Electron (the Catalina build) only has the sync one.
    const storage = safeStorage as typeof safeStorage & {
      isAsyncEncryptionAvailable?: () => Promise<boolean>
      encryptStringAsync?: (s: string) => Promise<Buffer>
      decryptStringAsync?: (b: Buffer) => Promise<{ result: string }>
    }
    const hasAsync = typeof storage.isAsyncEncryptionAvailable === 'function'
    const canEncrypt = hasAsync ? await storage.isAsyncEncryptionAvailable!() : safeStorage.isEncryptionAvailable()
    if (!canEncrypt) console.warn('OS encryption unavailable: secrets will be stored unencrypted.')
    const defaults = defaultSettings({ provider: 'gemini' })
    defaults.github.repoUrl = __DEFAULT_REPO_URL__
    const settings = createSettingsStore({
      file: path.join(userData, 'settings.json'),
      defaults,
      encrypt: !canEncrypt
        ? undefined
        : hasAsync
          ? async (s: string) => (await storage.encryptStringAsync!(s)).toString('base64')
          : async (s: string) => safeStorage.encryptString(s).toString('base64'),
      decrypt: !canEncrypt
        ? undefined
        : hasAsync
          ? async (s: string) => (await storage.decryptStringAsync!(Buffer.from(s, 'base64'))).result
          : async (s: string) => safeStorage.decryptString(Buffer.from(s, 'base64')),
    })
    await settings.init()
    if (__BAKED_SETTINGS__) {
      const seeded = await settings.seed(__BAKED_SETTINGS__)
      if (seeded.length) console.log('Applied built-in settings for:', seeded.join(', '))
    }

    publisher = createPublisher({
      repoRoot,
      getGithub: () => settings.get().github,
      managed: !DEV,
    })

    // First run: download the website. Started automatically when the repository and token are
    // known (built-in settings), otherwise from the setup screen.
    const runSetup = async (s: ReturnType<typeof settings.get>) => {
      if (appState.setupRunning) throw new Error('The website is already being downloaded.')
      appState.setupRunning = true
      appState.setupError = null
      appState.setupProgress = 'Connecting to GitHub…'
      try {
        await cloneRepo({
          dir: repoRoot,
          repoUrl: s.github.repoUrl,
          branch: s.github.branch,
          token: s.github.token,
          onProgress: (e: { phase: string; loaded: number; total?: number }) => {
            const pct = e.total ? ` ${Math.round((e.loaded / e.total) * 100)}%` : ''
            appState.setupProgress = `Downloading the website: ${e.phase}${pct}`
          },
        })
        console.log('Website cloned into', repoRoot)
      } catch (error: any) {
        appState.setupError = error?.message || String(error)
        throw error
      } finally {
        appState.setupRunning = false
        appState.setupProgress = null
      }
    }

    const hooks = {
      getState: () => appState,
      onSetup: DEV ? undefined : runSetup,
      // Only when running from the source folder (developer): save settings for client builds.
      exportClientConfig: app.isPackaged
        ? undefined
        : (values: ReturnType<typeof settings.get>) => writeClientConfig(path.join(__dirname, '..', 'editor.config.json'), values),
    }

    const startServer = (port: number) =>
      createServer({
        repoRoot,
        staticDir: DEV ? undefined : path.join(__dirname, '..', 'app', 'admin'),
        port,
        host: DEV ? 'localhost' : '127.0.0.1',
        mode: DEV ? 'dev' : 'desktop',
        settings,
        publisher: publisher!,
        hooks,
        allowedOrigins: DEV ? DEV_ORIGINS : [],
      })

    let serverUrl: string
    try {
      // Dev: the Vite dev server proxies /api to 8082.
      serverUrl = (await startServer(DEV ? 8082 : PREFERRED_PORT)).url
    } catch (error: any) {
      if (DEV || error?.code !== 'EADDRINUSE') throw error
      serverUrl = (await startServer(0)).url
    }

    appOrigin = new URL(DEV ? VITE_URL : serverUrl).origin

    const initial = settings.get()
    if (!DEV && !isRepo(repoRoot) && initial.github.repoUrl && initial.github.token) {
      runSetup(initial)
        .then(() => broadcast('data-changed'))
        .catch((error) => console.error('Automatic setup failed:', error))
    }
    await loadWithRetry(win, DEV ? VITE_URL : serverUrl)

    // Bring in changes published from elsewhere (e.g. code updates), when safe to do so.
    if (!DEV && isRepo(repoRoot) && settings.get().github.token) {
      publisher!
        .pullLatest()
        .then((r: { updated: boolean }) => {
          console.log('Startup update:', r)
          if (r.updated) broadcast('data-changed')
        })
        .catch((error: Error) => console.warn('Startup update skipped:', error.message))
    }

    if (!DEV) checkForAppUpdate(win).catch((error) => console.warn('Update check failed:', error.message))
  })

  process.on('uncaughtException', (error) => console.error('Uncaught exception:', error))
  process.on('unhandledRejection', (error) => console.error('Unhandled rejection:', error))
}

async function loadWithRetry(win: BrowserWindow, url: string) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      await win.loadURL(url)
      return
    } catch (error) {
      if (attempt === 0) console.log(`Waiting for ${url}…`)
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
  throw new Error(`Could not load ${url}`)
}

// ---- App updates ---------------------------------------------------------------------------
// Windows: electron-updater downloads and installs new versions from GitHub Releases.
// macOS: automatic installs need a signed app, so we only tell about the new version and open
// its download page.
function newerVersion(latest: string, current: string) {
  const a = latest.split('.').map(Number)
  const b = current.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0)
  }
  return false
}

async function checkForAppUpdate(win: BrowserWindow) {
  if (!app.isPackaged) return
  if (__LEGACY_MACOS__) return // the published updates need macOS 11+; this build is updated by hand
  if (process.platform === 'win32') {
    const { autoUpdater } = await import('electron-updater')
    autoUpdater.logger = console
    await autoUpdater.checkForUpdatesAndNotify()
    return
  }
  const response = await fetch(`https://api.github.com/repos/${__RELEASES_REPO__}/releases?per_page=20`, {
    headers: { Accept: 'application/vnd.github+json' },
  })
  if (!response.ok) throw new Error(`GitHub releases: ${response.status}`)
  const releases: { tag_name: string; html_url: string; draft: boolean; prerelease: boolean }[] = await response.json()
  const latest = releases.find((r) => !r.draft && !r.prerelease && /^v\d/.test(r.tag_name))
  if (!latest) return
  const version = latest.tag_name.replace(/^v/, '')
  if (!newerVersion(version, app.getVersion())) return
  const { response: choice } = await dialog.showMessageBox(win, {
    type: 'info',
    buttons: ['Download', 'Later'],
    defaultId: 0,
    cancelId: 1,
    message: `A new version of Portfolio Editor is available (${version}).`,
    detail: `You have ${app.getVersion()}. Download the new version, then replace the app in your Applications folder.`,
  })
  if (choice === 0) shell.openExternal(latest.html_url)
}
