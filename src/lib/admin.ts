// Admin (editor) mode is a build-time flag: `npm run dev:admin` and the desktop app bundle set it.
// The public website is built without it, so none of the editing code paths run there.
export const IS_ADMIN = (import.meta as any).env.VITE_ADMIN_MODE === 'true'

// If VITE_API_URL is not set, use a relative /api base (Vite proxies it in dev; same origin in the app).
export const API_BASE: string = (import.meta as any).env.VITE_API_URL || ''

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) }
  if (init.body && typeof init.body === 'string' && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json'
  }
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers })
  const data = await response.json().catch(() => ({}))
  if (!response.ok || data?.ok === false) {
    throw new Error(data?.error || `Request failed (${response.status})`)
  }
  return data as T
}

// ---- Live events from the editor server (Server-Sent Events) --------------------------------

type Listener = (data: any) => void
const listeners = new Map<string, Set<Listener>>()
let source: EventSource | null = null

function ensureSource() {
  if (source || typeof EventSource === 'undefined') return
  source = new EventSource(`${API_BASE}/api/events`)
  const forward = (event: string) => (e: MessageEvent) => {
    let data: any = {}
    try {
      data = JSON.parse(e.data || '{}')
    } catch {
      // ignore malformed payloads
    }
    listeners.get(event)?.forEach((fn) => fn(data))
  }
  for (const event of ['hello', 'data-changed', 'settings-changed', 'publish-started', 'published', 'publish-failed', 'deploy-status', 'app-state']) {
    source.addEventListener(event, forward(event) as EventListener)
  }
}

/** Subscribe to an editor server event; returns an unsubscribe function. */
export function onEditorEvent(event: string, fn: Listener): () => void {
  ensureSource()
  if (!listeners.has(event)) listeners.set(event, new Set())
  listeners.get(event)!.add(fn)
  return () => listeners.get(event)?.delete(fn)
}
