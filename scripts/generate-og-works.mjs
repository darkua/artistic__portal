/**
 * Builds dist/og-works.json for social crawlers (Open Graph).
 * Set SITE_URL (default https://yoursite.com) and OG_WORK_IDS (default 25).
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { buildOgWorksMap, parseOgWorkIds } from './og-meta.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(__dirname, '..')

const SITE_URL = (process.env.SITE_URL || 'https://yoursite.com').replace(/\/$/, '')
const OG_WORK_IDS = parseOgWorkIds(process.env.OG_WORK_IDS)

const portfolioPath = path.join(root, 'src/data/portfolioData.json')
const outPath = path.join(root, 'dist/og-works.json')

function main() {
  if (!fs.existsSync(path.join(root, 'dist'))) {
    console.error('Run vite build first (dist/ missing).')
    process.exit(1)
  }

  const portfolio = JSON.parse(fs.readFileSync(portfolioPath, 'utf8'))
  const out = buildOgWorksMap(portfolio, { siteUrl: SITE_URL, workIds: OG_WORK_IDS })

  for (const id of OG_WORK_IDS) {
    if (out[String(id)]) {
      console.log(`✅ OG metadata for /works/${id} → ${out[String(id)].title}`)
    } else {
      console.warn(`⚠️  Work id ${id} not found in portfolioData — skipped`)
    }
  }

  fs.writeFileSync(outPath, JSON.stringify(out, null, 2))
  console.log(`Wrote ${outPath} (${Object.keys(out).length} work(s), SITE_URL=${SITE_URL})`)
}

main()
