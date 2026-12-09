import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Toaster, toast } from 'sonner'
import { api, onEditorEvent } from '../../lib/admin'

interface Change {
  path: string
  change: 'added' | 'modified' | 'deleted'
}

interface PublishStatus {
  busy: string | null
  branch: string
  changes: Change[]
  unpushedCommits: { oid: string; message: string }[]
  count: number
  configured: boolean
}

interface DeployState {
  status: 'idle' | 'building' | 'slow' | 'live' | 'timeout' | 'untracked'
  commit?: string
  version?: number | null
  liveVersion?: number | null
  url?: string
  startedAt?: number
  liveAt?: number | null
  error?: string | null
}

const formatElapsed = (ms: number) => {
  const total = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function Step({ state, children }: { state: 'done' | 'active' | 'todo' | 'warn'; children: React.ReactNode }) {
  const icon =
    state === 'done' ? (
      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-[10px] text-white">✓</span>
    ) : state === 'active' ? (
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-black" />
    ) : state === 'warn' ? (
      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-[10px] text-white">!</span>
    ) : (
      <span className="h-4 w-4 rounded-full border-2 border-gray-300" />
    )
  return (
    <li className={`flex items-center gap-2 ${state === 'todo' ? 'text-gray-400' : 'text-gray-800'}`}>
      {icon}
      <span>{children}</span>
    </li>
  )
}

/**
 * Progress of a publish, shown in the dialog: 1. changes saved online (commit pushed to GitHub),
 * then 2. waiting until the website reports the new version.
 */
function PublishProgress({ deploy, publishing }: { deploy: DeployState; publishing: boolean }) {
  const [now, setNow] = useState(Date.now())
  const waiting = deploy.status === 'building' || deploy.status === 'slow'
  useEffect(() => {
    if (!waiting) return
    const t = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(t)
  }, [waiting])

  const elapsed = deploy.startedAt ? ` ${formatElapsed(now - deploy.startedAt)}` : ''
  const v = deploy.version ? `version ${deploy.version}` : 'the new version'

  let websiteStep: React.ReactNode = null
  if (publishing) {
    // Only shown once the changes are saved online.
  } else if (deploy.status === 'live') {
    websiteStep = <Step state="done">Live on the website: {v} is online</Step>
  } else if (deploy.status === 'timeout') {
    websiteStep = (
      <Step state="warn">
        Could not find {v} on the website
        {deploy.liveVersion ? ` (it still shows version ${deploy.liveVersion})` : ''}. Its build may have failed.
      </Step>
    )
  } else if (deploy.status === 'untracked') {
    websiteStep = <Step state="warn">Add the website address in Settings to follow when it goes live</Step>
  } else {
    websiteStep = (
      <Step state="active">
        Waiting for {v} on the website…{elapsed}
        {deploy.liveVersion && deploy.version && deploy.liveVersion < deploy.version && (
          <span className="block text-xs text-gray-500">The website still shows version {deploy.liveVersion}</span>
        )}
      </Step>
    )
  }

  return (
    <div className="space-y-3 text-sm">
      <ol className="space-y-3">
        {publishing ? (
          <Step state="active">Saving your changes online…</Step>
        ) : (
          <Step state="done">Changes saved online{deploy.version ? ` as version ${deploy.version}` : ''}</Step>
        )}
        {websiteStep}
      </ol>
      {(publishing || deploy.status === 'building') && (
        <p className="text-xs text-gray-500">This usually takes 1–3 minutes. Please wait…</p>
      )}
      {deploy.status === 'slow' && (
        <p className="text-xs text-amber-700">
          Taking longer than usual. You can close this; it keeps checking and tells you when it is online.
        </p>
      )}
    </div>
  )
}

const isImage = (p: string) => /\.(jpe?g|png|gif|webp|avif|svg)$/i.test(p)

/** Plain-language summary of the pending changes. */
function describeChanges(changes: Change[]): string[] {
  const lines: string[] = []
  if (changes.some((c) => c.path.endsWith('portfolioData.json'))) lines.push('Texts, order and settings of the pages')
  const media = changes.filter((c) => c.path.startsWith('public/'))
  const count = (kind: Change['change']) => media.filter((c) => c.change === kind && isImage(c.path)).length
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  if (count('added')) lines.push(`${plural(count('added'), 'new image')}`)
  if (count('modified')) lines.push(`${plural(count('modified'), 'changed image')}`)
  if (count('deleted')) lines.push(`${plural(count('deleted'), 'removed image')}`)
  const other = media.filter((c) => !isImage(c.path)).length + changes.filter((c) => !c.path.startsWith('public/') && !c.path.endsWith('portfolioData.json')).length
  if (other) lines.push(`${plural(other, 'other file')}`)
  return lines
}

export default function AdminBar() {
  const location = useLocation()
  const [status, setStatus] = useState<PublishStatus | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [publishing, setPublishing] = useState(false)
  const [publishError, setPublishError] = useState<string | null>(null)
  const [discarding, setDiscarding] = useState(false)
  const [deploy, setDeploy] = useState<DeployState>({ status: 'idle' })
  const [progressHidden, setProgressHidden] = useState(false) // closed while still checking
  const lastDeployStatus = useRef<DeployState['status']>('idle')

  const refresh = useCallback(async () => {
    try {
      setStatus(await api<PublishStatus>('/api/publish/status'))
      setStatusError(null)
    } catch (error) {
      setStatusError(error instanceof Error ? error.message : String(error))
    }
  }, [])

  // Follow the website build after publishing.
  useEffect(() => {
    // On (re)load, only reopen the dialog for a deploy that is still in progress.
    api<DeployState>('/api/deploy')
      .then((state) => {
        if (state.status === 'building' || state.status === 'slow') setDeploy(state)
        else if (state.status !== 'idle') api('/api/deploy/dismiss', { method: 'POST' }).catch(() => {})
      })
      .catch(() => {})
    return onEditorEvent('deploy-status', (state: DeployState) => setDeploy(state))
  }, [])

  // If the progress dialog was closed while waiting, still say when the website is updated.
  useEffect(() => {
    if (deploy.status === 'live' && progressHidden && lastDeployStatus.current !== 'live' && lastDeployStatus.current !== 'idle') {
      toast.success('Your changes are online!', {
        duration: 15_000,
        action: deploy.url ? { label: 'View website', onClick: () => window.open(deploy.url, '_blank') } : undefined,
      })
    }
    if (deploy.status === 'live' && progressHidden) {
      api('/api/deploy/dismiss', { method: 'POST' }).catch(() => {})
      setProgressHidden(false)
    }
    lastDeployStatus.current = deploy.status
  }, [deploy, progressHidden])

  const closeProgress = () => {
    if (deploy.status === 'building' || deploy.status === 'slow') {
      setProgressHidden(true) // keep checking in the background
    } else {
      api('/api/deploy/dismiss', { method: 'POST' }).catch(() => {})
      setDeploy({ status: 'idle' })
    }
    setDialogOpen(false)
  }

  useEffect(() => {
    refresh()
    const offs = ['hello', 'data-changed', 'settings-changed', 'published'].map((e) => onEditorEvent(e, refresh))
    const timer = window.setInterval(refresh, 30_000)
    return () => {
      offs.forEach((off) => off())
      window.clearInterval(timer)
    }
  }, [refresh])

  const publish = async () => {
    setPublishing(true)
    setPublishError(null)
    try {
      const result = await api<{ commit: string; version?: number | null; nothingToPublish?: boolean; siteUrl?: string }>('/api/publish', {
        method: 'POST',
        body: JSON.stringify({ message }),
      })
      setMessage('')
      if (result.nothingToPublish) {
        setDialogOpen(false)
        toast.info('Everything is already published.')
      } else {
        // The dialog now follows the website (deploy-status events update this).
        setProgressHidden(false)
        setDeploy((d) =>
          d.status !== 'idle' && d.commit === result.commit
            ? d
            : result.siteUrl
              ? { status: 'building', commit: result.commit, version: result.version, url: result.siteUrl, startedAt: Date.now() }
              : { status: 'untracked', commit: result.commit, version: result.version }
        )
      }
    } catch (error) {
      setPublishError(error instanceof Error ? error.message : String(error))
    } finally {
      setPublishing(false)
      refresh()
    }
  }

  const discard = async () => {
    if (!status?.changes.length) return
    const ok = window.confirm(
      'Undo all changes that are not published yet?\n\nThis restores the texts and images to the published version. It cannot be undone.'
    )
    if (!ok) return
    setDiscarding(true)
    try {
      await api('/api/publish/discard', { method: 'POST' })
      toast.success('Unpublished changes were undone.')
    } catch (error) {
      toast.error('Could not undo the changes', { description: error instanceof Error ? error.message : String(error) })
    } finally {
      setDiscarding(false)
      refresh()
    }
  }

  const count = status?.count ?? 0
  const deployActive = deploy.status !== 'idle' && !progressHidden
  const showProgress = publishing || deployActive
  const onSettings = location.pathname.startsWith('/admin/settings')

  return (
    <>
      <Toaster position="top-center" richColors closeButton />

      <div className="fixed bottom-4 right-4 z-[90] flex items-center gap-2 rounded-full border border-gray-200 bg-white/95 px-3 py-2 text-sm shadow-lg backdrop-blur">
        <span className="flex items-center gap-1.5 pl-1 text-gray-700" title={statusError || undefined}>
          <span
            className={`inline-block h-2.5 w-2.5 rounded-full ${
              statusError ? 'bg-red-500' : count ? 'bg-amber-500' : 'bg-emerald-500'
            }`}
          />
          {statusError
            ? 'Status unavailable'
            : count
              ? `${count} unpublished change${count === 1 ? '' : 's'}`
              : 'All published'}
        </span>

        <button
          type="button"
          onClick={() => {
            setPublishError(null)
            setDialogOpen(true)
          }}
          disabled={!count || publishing || Boolean(status?.busy) || deploy.status === 'building' || deploy.status === 'slow'}
          className="rounded-full bg-black px-4 py-1.5 font-medium text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:bg-gray-300"
        >
          {publishing ? 'Publishing…' : deploy.status === 'building' || deploy.status === 'slow' ? 'Going live…' : 'Publish'}
        </button>

        {Boolean(status?.changes.length) && (
          <button
            type="button"
            onClick={discard}
            disabled={discarding || publishing}
            className="rounded-full px-2 py-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-800 disabled:opacity-50"
            title="Undo all unpublished changes"
          >
            Undo all
          </button>
        )}

        <Link
          to={onSettings ? '/' : '/admin/settings'}
          className="rounded-full px-2 py-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-800"
          title="Editor settings"
        >
          {onSettings ? 'Back to site' : 'Settings'}
        </Link>
      </div>

      {showProgress ? (
        // Blocks the editor until the website runs the new version (or the user closes a slow one).
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl" role="dialog" aria-modal="true">
            <h2 className="mb-4 text-lg font-semibold">
              {deploy.status === 'live' ? 'Your changes are online!' : 'Publishing to the website'}
            </h2>
            <PublishProgress deploy={deploy} publishing={publishing} />
            {!publishing && deploy.status !== 'building' && (
              <div className="mt-6 flex justify-end gap-2">
                <button type="button" onClick={closeProgress} className="rounded px-4 py-2 text-sm text-gray-700 hover:bg-gray-100">
                  Close
                </button>
                {deploy.url && (
                  <a
                    href={deploy.url}
                    target="_blank"
                    rel="noreferrer"
                    onClick={() => deploy.status === 'live' && closeProgress()}
                    className="rounded bg-black px-4 py-2 text-sm font-medium text-white hover:bg-gray-800"
                  >
                    {deploy.status === 'live' ? 'View website' : 'Open website'}
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        dialogOpen &&
        status && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/40 p-4" onClick={() => !publishing && setDialogOpen(false)}>
          <div className="w-full max-w-md rounded-lg bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="mb-1 text-lg font-semibold">Publish to the website</h2>
            <p className="mb-4 text-sm text-gray-600">
              These changes will go live on the public website a few minutes after publishing.
            </p>

            {!status.configured ? (
              <p className="mb-4 rounded bg-amber-50 p-3 text-sm text-amber-900">
                Publishing is not set up yet. Add the GitHub repository and access token in{' '}
                <Link to="/admin/settings" className="underline" onClick={() => setDialogOpen(false)}>
                  Settings
                </Link>
                .
              </p>
            ) : (
              <>
                <ul className="mb-4 list-disc space-y-1 pl-5 text-sm text-gray-800">
                  {describeChanges(status.changes).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                  {status.unpushedCommits.length > 0 && (
                    <li>
                      {status.unpushedCommits.length} earlier saved version
                      {status.unpushedCommits.length === 1 ? '' : 's'} not yet on the website
                      <ul className="mt-1 list-none pl-0 text-xs text-gray-500">
                        {status.unpushedCommits.slice(0, 5).map((c) => (
                          <li key={c.oid}>• {c.message}</li>
                        ))}
                      </ul>
                    </li>
                  )}
                </ul>

                <label className="mb-1 block text-sm text-gray-700" htmlFor="publish-message">
                  Note for this version (optional)
                </label>
                <input
                  id="publish-message"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="e.g. New photos for the theatre section"
                  className="mb-4 w-full rounded border border-gray-300 px-3 py-2 text-sm focus:border-black focus:outline-none"
                  disabled={publishing}
                />
              </>
            )}

            {publishError && <p className="mb-4 rounded bg-red-50 p-3 text-sm text-red-800">{publishError}</p>}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDialogOpen(false)}
                disabled={publishing}
                className="rounded px-4 py-2 text-sm text-gray-700 hover:bg-gray-100 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={publish}
                disabled={publishing || !status.configured}
                className="rounded bg-black px-4 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:bg-gray-300"
              >
                {publishing ? 'Publishing…' : 'Publish now'}
              </button>
            </div>
          </div>
        </div>
        )
      )}
    </>
  )
}
