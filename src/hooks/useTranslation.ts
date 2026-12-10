import { useLanguage } from '../contexts/LanguageContext'
import { usePortfolioData } from '../data/PortfolioDataProvider'
import enTranslations from '../translations/en.json'
import esTranslations from '../translations/es.json'

const translations = {
  en: enTranslations,
  es: esTranslations,
}

// Continent names of Proyecto CAMARAdas follow the selected language only; the client can't rename them.
const FIXED_KEYS = ['camaradas.continents.']

const lookup = (root: any, keys: string[]) => keys.reduce((value, k) => value?.[k], root)

/**
 * Texts of the interface (page and section titles, footer…).
 * The client can change any of them in the editor: their versions are stored in the site data
 * under `labels.<key>.<lang>` (e.g. labels.works.title.es) and win over the built-in translations.
 * Keys under FIXED_KEYS are names, not texts: they always come from the built-in translations.
 */
export function useTranslation() {
  const { language } = useLanguage()
  const labels = usePortfolioData()?.labels

  /** The client's own text for this key, if they changed it. */
  const override = (key: string): string | undefined => {
    if (FIXED_KEYS.some((prefix) => key.startsWith(prefix))) return undefined
    const value = lookup(labels, [...key.split('.'), language])
    return typeof value === 'string' && value.trim() ? value : undefined
  }

  const t = (key: string): string => {
    const custom = override(key)
    if (custom) return custom

    const keys = key.split('.')
    let value: any = lookup(translations[language], keys)
    // Fallback to English if translation is missing
    if (value === undefined) value = lookup(translations.en, keys)
    return value ?? key
  }

  return { t, language, hasOverride: (key: string) => override(key) !== undefined }
}
