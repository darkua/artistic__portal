import { useTranslation } from '../hooks/useTranslation'
import { usePortfolioData } from '../data/PortfolioDataProvider'
import EditableLabel from './EditableLabel'

export default function Footer() {
  const { language } = useTranslation()
  const data = usePortfolioData()
  const currentYear = new Date().getFullYear()
  // Raised by one on every publish from the editor: shows which publish is online, and when it was
  // published. v0 until the first publish that numbers it. Shown on hover over the copyright line.
  const raw = data?.siteVersion
  const siteVersion = Number.isInteger(raw) ? raw : 0
  const publishedAt = data?.siteVersionPublishedAt ? new Date(data.siteVersionPublishedAt) : null
  const published =
    publishedAt && !Number.isNaN(publishedAt.getTime())
      ? publishedAt.toLocaleString(language === 'es' ? 'es-ES' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })
      : null

  return (
    <footer className="w-full border-t border-border mt-auto">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <p className="text-sm text-center">
          <span className="group relative inline-block cursor-default">
            <span className="opacity-60">
              © {currentYear} <EditableLabel k="footer.copyright" />
            </span>
            <span
              role="tooltip"
              className="pointer-events-none absolute bottom-full left-1/2 mb-2 -translate-x-1/2 whitespace-nowrap rounded border border-black/10 bg-white px-2 py-1 text-[11px] text-black opacity-0 shadow transition-opacity duration-150 group-hover:opacity-100"
            >
              {language === 'es' ? 'Versión' : 'Version'} {siteVersion}
              {published && <> · {language === 'es' ? 'publicada el' : 'published'} {published}</>}
            </span>
          </span>
        </p>
      </div>
    </footer>
  )
}
