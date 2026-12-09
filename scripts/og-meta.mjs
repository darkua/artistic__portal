export const CRAWLER_UA =
  /facebookexternalhit|Facebot|Twitterbot|LinkedInBot|WhatsApp|Slackbot|TelegramBot|Discordbot|Pinterest|Googlebot/i

export function parseOgWorkIds(envValue) {
  return (envValue || '25')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function extractYouTubeId(url) {
  if (!url) return null
  const patterns = [
    /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([^&\n?#]+)/,
    /youtube\.com\/v\/([^&\n?#]+)/,
  ]
  for (const pattern of patterns) {
    const match = url.match(pattern)
    if (match?.[1]) return match[1]
  }
  return null
}

function extractVimeoId(url) {
  if (!url) return null
  const match = url.match(/(?:vimeo\.com\/|player\.vimeo\.com\/video\/)(\d+)/)
  return match?.[1] ?? null
}

function absoluteUrl(siteUrl, maybeRelative) {
  if (!maybeRelative || typeof maybeRelative !== 'string') return null
  if (/^https?:\/\//i.test(maybeRelative)) return maybeRelative
  if (maybeRelative.startsWith('//')) return `https:${maybeRelative}`
  const base = siteUrl.replace(/\/$/, '')
  return `${base}${maybeRelative.startsWith('/') ? '' : '/'}${maybeRelative}`
}

export function pickTitle(title) {
  if (!title || typeof title !== 'object') return 'Elma Hache'
  const en = (title.en || '').trim()
  const es = (title.es || '').trim()
  if (en && en.toLowerCase() !== 'title') return en
  return es || en || 'Elma Hache'
}

export function pickDescription(work) {
  const desc = work.description || work.shortDescription || {}
  const text = ((desc.en || desc.es || '') + '').trim()
  if (!text) return 'Portfolio work by Elma Hache'
  const oneLine = text.replace(/\s+/g, ' ')
  return oneLine.length > 300 ? `${oneLine.slice(0, 297)}…` : oneLine
}

function pickImage(siteUrl, work) {
  const thumb = absoluteUrl(siteUrl, work.thumbnail)
  if (thumb) return thumb
  const firstVideo = Array.isArray(work.videos) ? work.videos[0] : null
  if (firstVideo?.thumbnail) return absoluteUrl(siteUrl, firstVideo.thumbnail)
  const videoUrl = firstVideo?.url || ''
  const yt = extractYouTubeId(videoUrl)
  if (yt) return `https://img.youtube.com/vi/${yt}/maxresdefault.jpg`
  const vimeo = extractVimeoId(videoUrl)
  if (vimeo) return `https://vumbnail.com/${vimeo}.jpg`
  return `${siteUrl.replace(/\/$/, '')}/logo.png`
}

function pickVideoEmbed(work) {
  const firstVideo = Array.isArray(work.videos) ? work.videos[0] : null
  const videoUrl = firstVideo?.url || ''
  if (!videoUrl) return null
  const yt = extractYouTubeId(videoUrl)
  if (yt) return `https://www.youtube.com/embed/${yt}`
  const vimeo = extractVimeoId(videoUrl)
  if (vimeo) return `https://player.vimeo.com/video/${vimeo}`
  return null
}

export function findWorkById(portfolio, id) {
  const sections = ['theaterDirector', 'actress', 'movieDirector', 'assistantDirection', 'camaradas']
  for (const section of sections) {
    const arr = portfolio.works?.[section]
    if (!Array.isArray(arr)) continue
    const work = arr.find((w) => w && Number(w.id) === Number(id))
    if (work) return work
  }
  return null
}

/** @param {object} work @param {{ siteUrl: string, workId: string | number }} opts */
export function buildWorkOgEntry(work, { siteUrl, workId }) {
  const base = siteUrl.replace(/\/$/, '')
  const videoEmbed = pickVideoEmbed(work)
  return {
    siteUrl: base,
    path: `/works/${workId}`,
    title: pickTitle(work.title),
    description: pickDescription(work),
    image: pickImage(base, work),
    videoEmbed,
    type: videoEmbed ? 'video.other' : 'website',
  }
}

export function buildOgWorksMap(portfolio, { siteUrl, workIds }) {
  const out = {}
  for (const id of workIds) {
    const work = findWorkById(portfolio, id)
    if (!work) continue
    out[String(id)] = buildWorkOgEntry(work, { siteUrl, workId: id })
  }
  return out
}

export function shouldServeOgHtml({ userAgent, forceOg }) {
  if (forceOg) return true
  return CRAWLER_UA.test(userAgent || '')
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/** @param {ReturnType<typeof buildWorkOgEntry>} entry @param {{ includeRedirect?: boolean }} [opts] */
export function buildOgHtml(entry, opts = {}) {
  const includeRedirect = opts.includeRedirect !== false
  const canonical = `${entry.siteUrl}${entry.path}`
  const title = escapeHtml(entry.title)
  const description = escapeHtml(entry.description)
  const image = escapeHtml(entry.image)
  const type = escapeHtml(entry.type || 'website')

  const videoTags = entry.videoEmbed
    ? `
    <meta property="og:video" content="${escapeHtml(entry.videoEmbed)}" />
    <meta property="og:video:secure_url" content="${escapeHtml(entry.videoEmbed)}" />
    <meta property="og:video:type" content="text/html" />
    <meta property="og:video:width" content="1280" />
    <meta property="og:video:height" content="720" />
    <meta name="twitter:card" content="player" />
    <meta name="twitter:player" content="${escapeHtml(entry.videoEmbed)}" />
    <meta name="twitter:player:width" content="1280" />
    <meta name="twitter:player:height" content="720" />`
    : `
    <meta name="twitter:card" content="summary_large_image" />`

  const redirectTag = includeRedirect
    ? `\n  <meta http-equiv="refresh" content="0;url=${escapeHtml(canonical)}" />`
    : ''

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${title}</title>
  <link rel="canonical" href="${escapeHtml(canonical)}" />
  <meta property="og:type" content="${type}" />
  <meta property="og:url" content="${escapeHtml(canonical)}" />
  <meta property="og:site_name" content="Elma Hache" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="${description}" />
  <meta property="og:image" content="${image}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />${videoTags}
  <meta name="twitter:title" content="${title}" />
  <meta name="twitter:description" content="${description}" />
  <meta name="twitter:image" content="${image}" />${redirectTag}
</head>
<body>
  <p><a href="${escapeHtml(canonical)}">${title}</a></p>
</body>
</html>`
}
