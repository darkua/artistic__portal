import { FormEvent, ReactNode, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { api } from '../lib/admin'

interface Provider {
  label: string
  baseUrl: string
  model: string
  needsKey: boolean
  keyUrl: string
}

interface PublicSettings {
  mode: 'dev' | 'desktop'
  canExportClientConfig?: boolean
  website: { url: string }
  github: { repoUrl: string; branch: string; authorName: string; authorEmail: string; hasToken: boolean }
  translation: { provider: string; baseUrl: string; model: string; hasApiKey: boolean }
  providers: Record<string, Provider>
}

interface Props {
  /** First run of the desktop app: nothing is downloaded yet. */
  setup?: boolean
  onDone?: () => void
  /** Why the automatic first download failed, if it did. */
  setupError?: string | null
}

const TOKEN_HELP_URL =
  'https://github.com/settings/personal-access-tokens/new'

const inputClass =
  'w-full rounded border border-gray-300 px-3 py-2 text-sm focus:border-black focus:outline-none disabled:bg-gray-50'

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-gray-800">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-gray-500">{hint}</span>}
    </label>
  )
}

function timeAgo(iso: string) {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000))
  if (s < 90) return `${s} seconds ago`
  if (s < 90 * 60) return `${Math.round(s / 60)} minutes ago`
  if (s < 36 * 3600) return `${Math.round(s / 3600)} hours ago`
  return `${Math.round(s / 86400)} days ago`
}

export default function AdminSettings({ setup = false, onDone, setupError = null }: Props) {
  const [loaded, setLoaded] = useState<PublicSettings | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [siteUrl, setSiteUrl] = useState('')
  const [siteCheck, setSiteCheck] = useState<{ ok: boolean; text: string } | null>(null)
  const [checkingSite, setCheckingSite] = useState(false)
  const [exporting, setExporting] = useState(false)

  const [repoUrl, setRepoUrl] = useState('')
  const [branch, setBranch] = useState('main')
  const [token, setToken] = useState('')
  const [authorName, setAuthorName] = useState('')
  const [authorEmail, setAuthorEmail] = useState('')

  const [provider, setProvider] = useState('gemini')
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [models, setModels] = useState<string[]>([])

  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [setupProgress, setSetupProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(setupError)
  // Which app and editor this is (the editor updates itself from the website).
  const [about, setAbout] = useState<{ appVersion?: string; editor?: { source: string; commit: string; date: string } | null } | null>(null)

  useEffect(() => {
    api<any>('/api/app')
      .then(setAbout)
      .catch(() => {})
  }, [])

  useEffect(() => {
    api<PublicSettings>('/api/settings')
      .then((s) => {
        setLoaded(s)
        setSiteUrl(s.website?.url || '')
        setRepoUrl(s.github.repoUrl || '')
        setBranch(s.github.branch || 'main')
        setAuthorName(s.github.authorName || '')
        setAuthorEmail(s.github.authorEmail || '')
        setProvider(s.translation.provider || 'off')
        setBaseUrl(s.translation.baseUrl || '')
        setModel(s.translation.model || '')
      })
      .catch((e) => setLoadError(e.message))
  }, [])

  const preset: Provider | undefined = loaded?.providers[provider]

  const translationDraft = useMemo(
    () => ({ provider, baseUrl, model, ...(apiKey ? { apiKey } : {}) }),
    [provider, baseUrl, model, apiKey]
  )

  const body = () =>
    JSON.stringify({
      website: { url: siteUrl.trim() },
      github: { repoUrl, branch, authorName, authorEmail, ...(token ? { token } : {}) },
      translation: translationDraft,
    })

  const changeProvider = (next: string) => {
    setProvider(next)
    // Empty fields fall back to the new provider's defaults (shown as placeholders).
    setBaseUrl('')
    setModel('')
    setModels([])
    setTestResult(null)
  }

  const loadModels = async () => {
    try {
      const { models: list, error: err } = await api<{ models: string[]; error?: string }>('/api/settings/models', {
        method: 'POST',
        body: JSON.stringify({ translation: translationDraft }),
      })
      setModels(list)
      if (err) toast.error('Could not list models', { description: err })
      else toast.success(`${list.length} models available`)
    } catch (e: any) {
      toast.error('Could not list models', { description: e.message })
    }
  }

  const testTranslation = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      const r = await api<any>('/api/settings/test-translation', {
        method: 'POST',
        body: JSON.stringify({ translation: translationDraft }),
      }).catch((e) => ({ ok: false, error: e.message }))
      setTestResult(
        r.ok
          ? { ok: true, text: `“${r.sample}” → “${r.result}” (${r.provider} · ${r.model}, ${(r.ms / 1000).toFixed(1)}s)` }
          : { ok: false, text: r.error }
      )
    } finally {
      setTesting(false)
    }
  }

  const checkWebsite = async () => {
    setCheckingSite(true)
    setSiteCheck(null)
    try {
      const r = await api<any>('/api/settings/check-website', { method: 'POST', body: JSON.stringify({ url: siteUrl.trim() }) }).catch(
        (e) => ({ ok: false, error: e.message })
      )
      if (!r.ok) setSiteCheck({ ok: false, text: r.error })
      else if (!r.version) setSiteCheck({ ok: true, text: r.note })
      else
        setSiteCheck({
          ok: true,
          text: `Online. Live version ${r.version.version ? `v${r.version.version}` : (r.version.commit || "").slice(0, 7)}, built ${timeAgo(r.version.builtAt)}.`,
        })
    } finally {
      setCheckingSite(false)
    }
  }

  const exportClientConfig = async () => {
    setExporting(true)
    try {
      // Save first, so what is exported is what is on screen.
      const s = await api<PublicSettings>('/api/settings', { method: 'PUT', body: body() })
      setLoaded(s)
      setToken('')
      setApiKey('')
      const { file } = await api<{ file: string }>('/api/settings/export-client-config', { method: 'POST' })
      toast.success('Saved for client builds', {
        description: `${file}. Build the client installer with npm run desktop:build:client:mac (or :win).`,
        duration: 12_000,
      })
    } catch (e: any) {
      toast.error('Could not save client build settings', { description: e.message })
    } finally {
      setExporting(false)
    }
  }

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      if (setup) {
        if (!repoUrl || !token) throw new Error('The repository address and the GitHub access token are both needed.')
        const poll = window.setInterval(async () => {
          try {
            const state = await api<any>('/api/app')
            if (state.setupProgress) setSetupProgress(state.setupProgress)
          } catch {
            // keep polling
          }
        }, 800)
        try {
          setSetupProgress('Connecting to GitHub…')
          await api('/api/setup', { method: 'POST', body: body() })
        } finally {
          window.clearInterval(poll)
        }
        toast.success('The website is ready to edit.')
        onDone?.()
      } else {
        const s = await api<PublicSettings>('/api/settings', { method: 'PUT', body: body() })
        setLoaded(s)
        setToken('')
        setApiKey('')
        toast.success('Settings saved')
      }
    } catch (err: any) {
      setError(err.message)
    } finally {
      setSaving(false)
      setSetupProgress(null)
    }
  }

  if (loadError) {
    return <div className="mx-auto max-w-2xl p-8 text-red-700">Could not load settings: {loadError}</div>
  }
  if (!loaded) {
    return <div className="mx-auto max-w-2xl p-8 text-gray-500">Loading settings…</div>
  }

  return (
    <div className={`mx-auto max-w-2xl px-6 ${setup ? 'py-16' : 'py-10'}`}>
      <h1 className="mb-2 text-2xl font-semibold">{setup ? 'Welcome to the website editor' : 'Editor settings'}</h1>
      <p className="mb-8 text-sm text-gray-600">
        {setup
          ? 'Connect the editor to the website once. It downloads a copy of the website to this computer; you edit it here and press Publish to put it online.'
          : loaded.mode === 'dev'
            ? 'Development mode: settings are stored in .editor-settings.json in the project folder (not committed).'
            : 'Keys and tokens are stored encrypted on this computer.'}
      </p>

      <form onSubmit={save} className="space-y-10">
        <section className="space-y-4">
          <h2 className="text-lg font-semibold">Website</h2>
          <Field
            label="Website address"
            hint="The public site. After you publish, the editor watches it and tells you when your changes are online."
          >
            <input className={inputClass} type="url" value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} placeholder="https://www.example.com" disabled={saving} />
          </Field>
          <div className="flex items-center gap-3">
            <button type="button" onClick={checkWebsite} disabled={checkingSite || saving || !siteUrl.trim()} className="rounded border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">
              {checkingSite ? 'Checking…' : 'Check website'}
            </button>
            {siteCheck && <span className={`text-sm ${siteCheck.ok ? 'text-emerald-700' : 'text-red-700'}`}>{siteCheck.text}</span>}
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="text-lg font-semibold">Publishing (GitHub)</h2>
          <Field label="Website repository" hint="Its GitHub address, e.g. https://github.com/owner/artistic__portal">
            <input className={inputClass} value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)} placeholder="https://github.com/owner/repo" required={setup} disabled={saving} />
          </Field>
          <Field
            label="GitHub access token"
            hint={
              <>
                {loaded.github.hasToken && !token ? 'A token is saved. Type a new one to replace it. ' : ''}
                Create a{' '}
                <a className="underline" href={TOKEN_HELP_URL} target="_blank" rel="noreferrer">
                  fine-grained token
                </a>{' '}
                with access to this repository only, and permission “Contents: Read and write”.
              </>
            }
          >
            <input
              className={inputClass}
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={loaded.github.hasToken ? '•••••••• (saved)' : 'github_pat_…'}
              required={setup}
              disabled={saving}
            />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Branch">
              <input className={inputClass} value={branch} onChange={(e) => setBranch(e.target.value)} disabled={saving} />
            </Field>
            <Field label="Your name" hint="Shown in the site history">
              <input className={inputClass} value={authorName} onChange={(e) => setAuthorName(e.target.value)} disabled={saving} />
            </Field>
            <Field label="Your email">
              <input className={inputClass} type="email" value={authorEmail} onChange={(e) => setAuthorEmail(e.target.value)} disabled={saving} />
            </Field>
          </div>
        </section>

        <section className="space-y-4">
          <h2 className="text-lg font-semibold">Automatic translation</h2>
          <p className="text-sm text-gray-600">
            When you edit a text in one language, the other language is translated automatically. You can always correct it by
            hand afterwards.
          </p>
          <Field label="Translation service">
            <select className={inputClass} value={provider} onChange={(e) => changeProvider(e.target.value)} disabled={saving}>
              {Object.entries(loaded.providers).map(([id, p]) => (
                <option key={id} value={id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>

          {provider !== 'off' && (
            <>
              {(preset?.needsKey || provider === 'custom') && (
                <Field
                  label="API key"
                  hint={
                    <>
                      {loaded.translation.hasApiKey && !apiKey && loaded.translation.provider === provider
                        ? 'A key is saved. Type a new one to replace it. '
                        : ''}
                      {preset?.keyUrl && (
                        <>
                          Get a free key at{' '}
                          <a className="underline" href={preset.keyUrl} target="_blank" rel="noreferrer">
                            {new URL(preset.keyUrl).host}
                          </a>
                          .
                        </>
                      )}
                    </>
                  }
                >
                  <input
                    className={inputClass}
                    type="password"
                    autoComplete="off"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={loaded.translation.hasApiKey ? '•••••••• (saved)' : 'Paste the key here'}
                    disabled={saving}
                  />
                </Field>
              )}
              {provider === 'ollama' && (
                <p className="text-xs text-gray-500">
                  Needs <a className="underline" href="https://ollama.com/download" target="_blank" rel="noreferrer">Ollama</a> running on
                  this computer with the model downloaded (e.g. <code>ollama pull mistral</code>).
                </p>
              )}
              <details className="text-sm" open={provider === 'custom'}>
                <summary className="cursor-pointer text-gray-600">Advanced: address and model</summary>
                <div className="mt-3 space-y-4">
                  <Field label="API address (OpenAI-compatible)">
                    <input className={inputClass} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={preset?.baseUrl || 'https://…/v1'} disabled={saving} />
                  </Field>
                  <Field
                    label="Model"
                    hint={
                      <button type="button" className="underline" onClick={loadModels}>
                        Show available models
                      </button>
                    }
                  >
                    <input className={inputClass} list="translation-models" value={model} onChange={(e) => setModel(e.target.value)} placeholder={preset?.model || 'model name'} disabled={saving} />
                    <datalist id="translation-models">
                      {models.map((m) => (
                        <option key={m} value={m} />
                      ))}
                    </datalist>
                  </Field>
                </div>
              </details>
              <div className="flex items-center gap-3">
                <button type="button" onClick={testTranslation} disabled={testing || saving} className="rounded border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">
                  {testing ? 'Testing…' : 'Test translation'}
                </button>
                {testResult && (
                  <span className={`text-sm ${testResult.ok ? 'text-emerald-700' : 'text-red-700'}`}>{testResult.text}</span>
                )}
              </div>
            </>
          )}
        </section>

        {error && <p className="rounded bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {setupProgress && <p className="text-sm text-gray-600">{setupProgress}</p>}

        {!setup && loaded.canExportClientConfig && (
          <section className="space-y-2 rounded border border-dashed border-gray-300 p-4">
            <h2 className="text-sm font-semibold">For the developer: client installer</h2>
            <p className="text-xs text-gray-600">
              Saves these settings, including the token and key, to <code>desktop/editor.config.json</code> (not committed).{' '}
              <code>npm run desktop:build:client:mac</code> / <code>:win</code> then builds them into an installer that works
              without setup. That installer contains the secrets: send it to the client privately.
            </p>
            <button type="button" onClick={exportClientConfig} disabled={exporting || saving} className="rounded border border-gray-300 px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">
              {exporting ? 'Saving…' : 'Use these settings for client builds'}
            </button>
          </section>
        )}

        <div className="flex justify-end">
          <button type="submit" disabled={saving} className="rounded bg-black px-5 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:bg-gray-400">
            {saving ? (setup ? 'Downloading the website…' : 'Saving…') : setup ? 'Connect and download the website' : 'Save settings'}
          </button>
        </div>
      </form>

      {about?.appVersion && (
        <p className="mt-8 text-center text-xs text-gray-400">
          App {about.appVersion}
          {about.editor?.commit && (
            <>
              {' · '}Editor {about.editor.commit} of {new Date(about.editor.date).toLocaleDateString()}
              {about.editor.source === 'downloaded' ? ' (updated from the website)' : ' (built in)'}
            </>
          )}
        </p>
      )}
    </div>
  )
}
