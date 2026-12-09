import { createContext, lazy, ReactNode, Suspense, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { Toaster } from 'sonner'
import staticData from './portfolioData.json'
import { IS_ADMIN, api, onEditorEvent } from '../lib/admin'

// Public website: the content is bundled at build time (static import), exactly as before.
// Editor (admin) mode: the content is read from the editor server and refreshed whenever it
// changes, so edits show up immediately both under Vite and in the desktop app (no HMR needed).

const PortfolioDataContext = createContext<any>(staticData)

export function usePortfolioData(): any {
  return useContext(PortfolioDataContext)
}

// In Vite dev, saving the JSON would otherwise trigger an HMR update/full reload;
// the editor refreshes over the server's live events instead.
if ((import.meta as any).hot) {
  ;(import.meta as any).hot.accept('./portfolioData.json', () => {})
}

const AdminSettings = lazy(() => import('../pages/AdminSettings'))

type LoadState = 'loading' | 'ready' | 'setup' | 'preparing' | 'offline'

function AdminDataProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<LoadState>('loading')
  const [data, setData] = useState<any>(null)
  const [setupInfo, setSetupInfo] = useState<{ progress: string | null; error: string | null }>({ progress: null, error: null })
  const inFlight = useRef<Promise<void> | null>(null)
  const again = useRef(false)

  const load = useCallback(async () => {
    // Coalesce bursts of change events into at most one extra fetch.
    if (inFlight.current) {
      again.current = true
      return inFlight.current
    }
    inFlight.current = (async () => {
      do {
        again.current = false
        try {
          const app = await api('/api/app')
          if (!app.ready) {
            // First run: the app downloads the website by itself when its settings are built in.
            setSetupInfo({ progress: app.setupProgress || null, error: app.setupError || null })
            setStatus(app.setupRunning ? 'preparing' : 'setup')
            continue
          }
          setData(await api('/api/portfolio'))
          setStatus('ready')
        } catch {
          setStatus((s) => (s === 'ready' ? s : 'offline'))
        }
      } while (again.current)
    })()
    try {
      await inFlight.current
    } finally {
      inFlight.current = null
    }
  }, [])

  useEffect(() => {
    load()
    const offs = ['hello', 'data-changed'].map((event) => onEditorEvent(event, () => load()))
    return () => offs.forEach((off) => off())
  }, [load])

  // While the website is downloading, check progress every second.
  useEffect(() => {
    if (status !== 'preparing') return
    const timer = window.setInterval(load, 1000)
    return () => window.clearInterval(timer)
  }, [status, load])

  if (status === 'preparing') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 text-center text-gray-600 px-6">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-300 border-t-black" />
        <h1 className="text-xl font-medium text-gray-900">Preparing the website editor…</h1>
        <p className="text-sm">{setupInfo.progress || 'Downloading the website. This happens only the first time.'}</p>
      </div>
    )
  }

  if (status === 'loading') {
    return <div className="min-h-screen flex items-center justify-center text-gray-500">Loading…</div>
  }

  if (status === 'setup') {
    return (
      <Suspense fallback={null}>
        <Toaster position="top-center" richColors closeButton />
        <AdminSettings setup onDone={load} setupError={setupInfo.error} />
      </Suspense>
    )
  }

  return (
    <PortfolioDataContext.Provider value={data ?? staticData}>
      {status === 'offline' && (
        <div className="fixed top-0 inset-x-0 z-[100] bg-amber-100 text-amber-900 text-sm text-center py-1">
          Editor server not reachable: showing the bundled content, and saving will not work. Start it with{' '}
          <code>npm run dev:server</code>.
        </div>
      )}
      {children}
    </PortfolioDataContext.Provider>
  )
}

export function PortfolioDataProvider({ children }: { children: ReactNode }) {
  if (!IS_ADMIN) {
    return <PortfolioDataContext.Provider value={staticData}>{children}</PortfolioDataContext.Provider>
  }
  return <AdminDataProvider>{children}</AdminDataProvider>
}
