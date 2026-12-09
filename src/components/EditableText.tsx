import { toast } from 'sonner'
import { useEditable } from '../hooks/useEditable'
import { api } from '../lib/admin'

interface EditableTextProps {
  dataPath: string
  language?: 'en' | 'es'
  children: string
  className?: string
  as?: 'span' | 'p' | 'h1' | 'h2' | 'h3' | 'div'
  multiline?: boolean
  noTranslate?: boolean // For non-translatable fields like year (plain values, not {en, es} objects)
  linkify?: boolean // Whether to auto-detect and linkify URLs in the text
  placeholder?: string // Shown in the editor when the text is empty, so it can still be double-clicked
}

// URL regex pattern - matches http://, https://, and www. URLs
const URL_REGEX = /(https?:\/\/[^\s<]+|www\.[^\s<]+)/gi

// Parse text and convert URLs to clickable links
function parseTextWithLinks(text: string): React.ReactNode {
  if (!text) return text
  
  const parts = text.split(URL_REGEX)
  
  return parts.map((part, index) => {
    if (URL_REGEX.test(part)) {
      // Reset regex lastIndex since we're using 'g' flag
      URL_REGEX.lastIndex = 0
      const href = part.startsWith('http') ? part : `https://${part}`
      return (
        <a
          key={index}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-600 hover:text-blue-800 underline"
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {part}
        </a>
      )
    }
    return part
  })
}

async function saveText(dataPath: string, value: string, language?: 'en' | 'es') {
  return api<{ translation?: { translated: boolean; reason?: string; language?: string } | null }>('/api/portfolio', {
    method: 'PUT',
    body: JSON.stringify({ path: dataPath, value, language }),
  })
}

export default function EditableText({
  dataPath,
  language,
  children,
  className = '',
  as: Component = 'span',
  multiline = false,
  noTranslate = false,
  linkify = false,
  placeholder,
}: EditableTextProps) {
  // For non-translatable fields, don't pass language to the API
  const effectiveLanguage = noTranslate ? undefined : language
  
  const {
    isEditing,
    value,
    setValue,
    isAdminMode,
    isSaving,
    handleDoubleClick,
    handleSave,
    handleCancel,
    handleKeyDown,
  } = useEditable({
    dataPath,
    language: effectiveLanguage,
    initialValue: children,
    onSave: async (newValue) => {
      const result = await saveText(dataPath, newValue, effectiveLanguage)
      // The page refreshes on its own (live update from the editor server).
      const translation = result?.translation
      if (translation && !translation.translated) {
        toast.warning('Saved, but not translated', { description: translation.reason, duration: 8000 })
      } else if (translation?.translated) {
        toast.success(`Saved and translated to ${translation.language === 'en' ? 'English' : 'Spanish'}`)
      } else {
        toast.success('Saved')
      }
    },
  })

  if (!isAdminMode) {
    return <Component className={className}>{linkify ? parseTextWithLinks(children) : children}</Component>
  }

  if (isEditing) {
    if (multiline) {
      return (
        <div className={`relative ${className}`}>
          <textarea
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKeyDown}
            className="w-full min-h-[120px] p-2 border-2 border-blue-500 rounded focus:outline-none focus:ring-2 focus:ring-blue-300"
            autoFocus
            disabled={isSaving}
          />
          <div className="mt-2 flex gap-2 justify-end text-xs">
            <button
              type="button"
              onClick={handleCancel}
              disabled={isSaving}
              className="px-2 py-1 border border-gray-300 rounded bg-white hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="px-3 py-1 border border-blue-500 rounded bg-blue-500 text-white hover:bg-blue-600 disabled:opacity-50"
            >
              {isSaving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      )
    }

    return (
      <Component className={`relative ${className}`}>
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          className="w-full px-2 py-1 border-2 border-blue-500 rounded focus:outline-none focus:ring-2 focus:ring-blue-300"
          autoFocus
          disabled={isSaving}
        />
        <div className="mt-1 flex gap-2 justify-end text-xs">
          <button
            type="button"
            onClick={handleCancel}
            disabled={isSaving}
            className="px-2 py-0.5 border border-gray-300 rounded bg-white hover:bg-gray-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            className="px-3 py-0.5 border border-blue-500 rounded bg-blue-500 text-white hover:bg-blue-600 disabled:opacity-50"
          >
            {isSaving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </Component>
    )
  }

  const showPlaceholder = !children && placeholder
  return (
    <Component
      className={`${className} ${isAdminMode ? 'cursor-text hover:bg-blue-50 transition-colors' : ''}${
        showPlaceholder ? ' italic opacity-40' : ''
      }`}
      onDoubleClick={handleDoubleClick}
      title={isAdminMode ? 'Double-click to edit' : undefined}
    >
      {showPlaceholder ? placeholder : linkify ? parseTextWithLinks(children) : children}
    </Component>
  )
}

