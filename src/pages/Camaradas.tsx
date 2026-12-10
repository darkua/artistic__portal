import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useTranslation } from '../hooks/useTranslation'
import { usePortfolioData } from '../data/PortfolioDataProvider'
import EditableText from '../components/EditableText'
import EditableLabel from '../components/EditableLabel'
import { IS_ADMIN } from '../lib/admin'
import americaPoster from '../assets/camaradas/america.png'
import africaPoster from '../assets/camaradas/africa.png'
import asiaPoster from '../assets/camaradas/asia.png'
import oceaniaPoster from '../assets/camaradas/oceania.png'

// Proyecto CAMARAdas: a project that took place on four continents, shown in this order.
export const CONTINENTS = ['america', 'africa', 'asia', 'oceania'] as const
// Default poster of each continent: a globe with the continent highlighted and its name, drawn from
// Natural Earth map data (public domain). Bundled with the code (not content), so the editor app has
// them too. Replaceable per continent in the editor (stored as camaradas.continents.<key>.image).
const POSTERS: Record<string, string> = {
  america: americaPoster,
  africa: africaPoster,
  asia: asiaPoster,
  oceania: oceaniaPoster,
}
export type Continent = (typeof CONTINENTS)[number]

interface Project {
  id: number
  title: { en: string; es: string }
  continent?: Continent
}

async function errorFrom(response: Response) {
  const data = await response.json().catch(() => null)
  return new Error(data?.error || `Server error: ${response.status} ${response.statusText}`)
}

function ContinentCard({ continent, count }: { continent: Continent; count: number }) {
  const { t } = useTranslation()
  const data = usePortfolioData()
  const custom: string | undefined = data?.camaradas?.continents?.[continent]?.image
  const image: string = custom || POSTERS[continent]
  const [showImageForm, setShowImageForm] = useState(false)
  const [uploading, setUploading] = useState(false)
  const name = t(`camaradas.continents.${continent}`)

  const uploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    try {
      const form = new FormData()
      form.append('image', file)
      const response = await fetch(`/api/camaradas/${continent}/image`, { method: 'PUT', body: form })
      if (!response.ok) throw await errorFrom(response)
      setShowImageForm(false) // the page refreshes with the new picture
      toast.success('Picture updated')
    } catch (error: any) {
      toast.error(error.message || 'Error uploading the picture')
    } finally {
      setUploading(false)
      e.target.value = ''
    }
  }

  return (
    <div className="relative">
      {/* The whole poster opens the continent's page with its projects */}
      <Link to={`/camaradas/${continent}`} className="group block" aria-label={name}>
        <div className="relative aspect-[3/4] overflow-hidden">
          <img
            src={image}
            alt={name}
            className="absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
          {/* The name is text over the picture (not drawn into it), so it follows the language and can be
              renamed in the editor (on the continent's page). Sizes scale with the card like the poster. */}
          {custom && <div className="absolute inset-x-0 top-0 h-2/5 bg-gradient-to-b from-white/85 to-transparent" />}
          <div className="absolute inset-x-0 top-[9%] flex flex-col items-center text-[#1c1c1c]" style={{ containerType: 'inline-size' }}>
            <span
              className="whitespace-nowrap"
              style={{
                fontFamily: "'Helvetica Neue', Helvetica, Arial, sans-serif",
                fontWeight: 300,
                fontSize: '9.8cqw',
                letterSpacing: '2.5cqw',
                marginRight: '-2.5cqw',
                lineHeight: 1.2,
              }}
            >
              {name}
            </span>
            <span className="mt-[3cqw] block h-px w-[10cqw] bg-current opacity-50" />
          </div>
        </div>
      </Link>
      {IS_ADMIN && (
        <>
          <p className="mt-2 text-xs opacity-60">
            {count} {count === 1 ? 'project' : 'projects'}
          </p>
          <button
            type="button"
            onClick={() => setShowImageForm(true)}
            className="absolute top-2 right-2 rounded bg-black/70 p-1.5 text-xs text-white transition-colors hover:bg-black/90"
            title="Change the picture of this continent"
          >
            ✏️
          </button>
        </>
      )}

      {showImageForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => !uploading && setShowImageForm(false)}>
          <div className="w-full max-w-md rounded-lg bg-white p-6" onClick={(e) => e.stopPropagation()}>
            <h2 className="mb-4 text-xl font-light">Picture for {name}</h2>
            <input
              type="file"
              accept="image/*"
              onChange={uploadImage}
              disabled={uploading}
              className="block w-full text-sm text-gray-500 file:mr-4 file:rounded file:border-0 file:bg-gray-100 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-gray-700 hover:file:bg-gray-200 disabled:opacity-50"
            />
            {uploading && <p className="mt-4 text-sm text-gray-600">Uploading and processing...</p>}
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setShowImageForm(false)}
                disabled={uploading}
                className="rounded px-4 py-2 text-sm text-gray-700 hover:bg-gray-100"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default function Camaradas() {
  const { language } = useTranslation()
  const lang = language as 'en' | 'es'
  const data = usePortfolioData()
  const projects: Project[] = Array.isArray(data?.works?.camaradas) ? data.works.camaradas : []
  const description: string = data?.camaradas?.description?.[lang] || ''

  return (
    <div className="w-full">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        <EditableLabel k="camaradas.title" as="h1" className="text-4xl sm:text-5xl lg:text-6xl font-light mb-4 sm:mb-6" />

        {(description || IS_ADMIN) && (
          <div className="max-w-4xl mb-10 sm:mb-12">
            <EditableText
              dataPath="camaradas.description"
              language={lang}
              className="text-base sm:text-lg leading-relaxed opacity-90 whitespace-pre-line"
              as="p"
              multiline
              linkify
              placeholder="Double-click to add the description of the project"
            >
              {description}
            </EditableText>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {CONTINENTS.map((continent) => (
            <ContinentCard
              key={continent}
              continent={continent}
              count={projects.filter((p) => p.continent === continent).length}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
