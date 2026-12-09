/**
 * Cloudflare Worker: Open Graph for selected /works/:id URLs + SPA fallback for all routes.
 */
import { buildOgHtml, shouldServeOgHtml } from '../scripts/og-meta.mjs'

/** @type {Record<string, object> | null} */
let ogCache = null

async function loadOgWorks(env) {
  if (ogCache) return ogCache
  const res = await env.ASSETS.fetch(new URL('/og-works.json', 'https://placeholder.local'))
  if (!res.ok) {
    ogCache = {}
    return ogCache
  }
  ogCache = await res.json()
  return ogCache
}

/** Static file extensions that should not fall back to index.html */
const STATIC_EXT = /\.(avif|css|gif|ico|jpeg|jpg|js|json|map|mjs|mp4|pdf|png|svg|txt|webp|woff2?|xml)$/i

function wantsHtmlPage(request) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false
  const accept = request.headers.get('Accept') || ''
  return accept.includes('text/html') || accept.includes('*/*')
}

/**
 * With run_worker_first, asset 404s are not rewritten to index.html unless we do it here.
 */
async function fetchAssetWithSpaFallback(request, env) {
  const response = await env.ASSETS.fetch(request)
  if (response.status !== 404) return response

  const url = new URL(request.url)
  if (STATIC_EXT.test(url.pathname)) return response
  if (!wantsHtmlPage(request)) return response

  const indexRequest = new Request(new URL('/index.html', url.origin), {
    method: request.method,
    headers: request.headers,
  })
  return env.ASSETS.fetch(indexRequest)
}

export default {
  /** @param {Request} request @param {{ ASSETS: { fetch: (req: Request) => Promise<Response> } }} env */
  async fetch(request, env) {
    const url = new URL(request.url)

    // Build version (see scripts/write-version.mjs): never cached, so the editor sees a new deploy at once.
    if (url.pathname === '/version.json') {
      const asset = await env.ASSETS.fetch(new Request(new URL('/version.json', url.origin)))
      const headers = new Headers(asset.headers)
      headers.set('Cache-Control', 'no-store')
      headers.set('Access-Control-Allow-Origin', '*')
      return new Response(asset.body, { status: asset.status, headers })
    }

    const match = url.pathname.match(/^\/works\/(\d+)\/?$/)

    if (match) {
      const ogWorks = await loadOgWorks(env)
      const entry = ogWorks[match[1]]
      if (entry) {
        const forceOg = url.searchParams.get('og') === '1'
        const ua = request.headers.get('User-Agent') || ''
        if (shouldServeOgHtml({ userAgent: ua, forceOg })) {
          return new Response(buildOgHtml(entry, { includeRedirect: !forceOg }), {
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'public, max-age=300',
            },
          })
        }
      }
    }

    return fetchAssetWithSpaFallback(request, env)
  },
}
