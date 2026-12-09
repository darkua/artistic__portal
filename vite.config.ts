import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react-swc'
import path from 'path'
import fs from 'fs'
import {
  buildOgHtml,
  buildOgWorksMap,
  parseOgWorkIds,
  shouldServeOgHtml,
} from './scripts/og-meta.mjs'

function ogPreviewDevPlugin(): Plugin {
  const portfolioPath = path.resolve(__dirname, 'src/data/portfolioData.json')
  const productionSiteUrl = (process.env.SITE_URL || 'https://yoursite.com').replace(/\/$/, '')
  const workIds = parseOgWorkIds(process.env.OG_WORK_IDS)

  return {
    name: 'og-preview-dev',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url) return next()

        const url = new URL(req.url, 'http://dev.local')
        const match = url.pathname.match(/^\/works\/(\d+)\/?$/)
        if (!match) return next()

        const workId = match[1]
        if (!workIds.includes(workId)) return next()

        const forceOg = url.searchParams.get('og') === '1'
        const ua = req.headers['user-agent'] || ''
        if (!shouldServeOgHtml({ userAgent: ua, forceOg })) return next()

        let portfolio: unknown
        try {
          portfolio = JSON.parse(fs.readFileSync(portfolioPath, 'utf8'))
        } catch {
          return next()
        }

        const host = req.headers.host || 'localhost:5173'
        const devSiteUrl = forceOg ? `http://${host}` : productionSiteUrl
        const map = buildOgWorksMap(portfolio as Parameters<typeof buildOgWorksMap>[0], {
          siteUrl: devSiteUrl,
          workIds: [workId],
        })
        const entry = map[workId]
        if (!entry) return next()

        const html = buildOgHtml(entry, { includeRedirect: false })
        res.statusCode = 200
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(html)
      })
    },
  }
}

// https://vitejs.dev/config/
// `--mode desktop` builds the editor bundle shipped inside the desktop app (see desktop/README.md):
// media comes from the app's own copy of the repo, so public/ is not copied into the bundle.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ogPreviewDevPlugin()],
  build: {
    copyPublicDir: mode !== 'desktop',
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    host: true,
    allowedHosts: [
      'uncorroborated-divergent-kyleigh.ngrok-free.dev',
      'df57-176-223-61-45.ngrok-free.app',
      '.ngrok-free.app',
      '.ngrok-free.dev',
      '.ngrok.io',
      'localhost',
    ],
    proxy: {
      // Proxy API calls to the Node server in dev so the frontend can use relative /api URLs
      '/api': {
        target: 'http://localhost:8082',
        changeOrigin: true,
        secure: false,
      },
    },
  },
}))
