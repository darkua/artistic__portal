import EditableText from './EditableText'
import { useTranslation } from '../hooks/useTranslation'

/**
 * A text of the interface (a page or section title, the footer…) that the client can change
 * in the editor by double-clicking it. Saved under `labels.<key>` in the site data, in the
 * current language (translated to the other one when translation is set up).
 */
export default function EditableLabel({
  k,
  as = 'span',
  className,
  multiline,
}: {
  k: string
  as?: 'span' | 'p' | 'h1' | 'h2' | 'h3' | 'div'
  className?: string
  multiline?: boolean
}) {
  const { t, language } = useTranslation()
  return (
    <EditableText dataPath={`labels.${k}`} language={language} as={as} className={className} multiline={multiline}>
      {t(k)}
    </EditableText>
  )
}
