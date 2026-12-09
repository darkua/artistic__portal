import { useTranslation } from '../hooks/useTranslation'
import { usePortfolioData } from '../data/PortfolioDataProvider'
import EditableLabel from './EditableLabel'

export default function Footer() {
  useTranslation() // re-render on language change
  const currentYear = new Date().getFullYear()
  // Raised by one on every publish from the editor: shows which publish is online.
  // v0 until the first publish that numbers it. Shown on hover over the copyright line.
  const raw = usePortfolioData()?.siteVersion
  const siteVersion = Number.isInteger(raw) ? raw : 0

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
              className="pointer-events-none absolute bottom-full left-1/2 mb-2 -translate-x-1/2 whitespace-nowrap rounded bg-black px-2 py-1 text-[11px] text-white opacity-0 shadow transition-opacity duration-150 group-hover:opacity-100"
            >
              Version {siteVersion}
            </span>
          </span>
        </p>
      </div>
    </footer>
  )
}
