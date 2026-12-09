import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { ArrowLeft } from 'lucide-react'
import { useTranslation } from '../hooks/useTranslation'
import { usePortfolioData } from '../data/PortfolioDataProvider'
import EditableLabel from '../components/EditableLabel'
import EditableText from '../components/EditableText'
import CreateWorkForm from '../components/CreateWorkForm'
import WorkGrid, { type Work } from '../components/WorkGrid'
import { IS_ADMIN } from '../lib/admin'
import { CONTINENTS, type Continent } from './Camaradas'

type Project = Work & { continent?: Continent }

async function errorFrom(response: Response) {
  const data = await response.json().catch(() => null)
  return new Error(data?.error || `Server error: ${response.status} ${response.statusText}`)
}

/**
 * Proyecto CAMARAdas → one continent: its projects, like INTERPRETACIÓN (thumbnail grid linking to
 * each project's page; in the editor: add, change thumbnail, delete, drag to reorder).
 */
export default function CamaradasContinent() {
  const { continent: param } = useParams()
  const { t, language } = useTranslation()
  const lang = language as 'en' | 'es'
  const data = usePortfolioData()
  const continent = CONTINENTS.find((c) => c === param)

  const allProjects: Project[] = Array.isArray(data?.works?.camaradas) ? data.works.camaradas : []
  const [projects, setProjects] = useState<Project[]>([])
  const [showCreateForm, setShowCreateForm] = useState(false)

  // Follow content updates (the editor refreshes them live from the editor server)
  useEffect(() => {
    setProjects(allProjects.filter((p) => p.continent === continent))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, continent])

  if (!continent) {
    return (
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        <p>{t('works.notFound')}</p>
        <Link to="/camaradas" className="mt-4 inline-block text-sm hover:opacity-70">
          {t('camaradas.title')}
        </Link>
      </div>
    )
  }

  const description: string = data?.camaradas?.continents?.[continent]?.description?.[lang] || ''

  const handleThumbnailUpdate = (workId: number, thumbnail: string) =>
    setProjects((prev) => prev.map((p) => (p.id === workId ? { ...p, thumbnail } : p)))

  const handleReorder = async (workId: number, newIndex: number) => {
    // Move it right away; the server keeps the order within this continent.
    setProjects((prev) => {
      const next = [...prev]
      const from = next.findIndex((p) => p.id === workId)
      const [moved] = next.splice(from, 1)
      next.splice(newIndex, 0, moved)
      return next
    })
    try {
      const response = await fetch('/api/works/reorder', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'camaradas', workId, newIndex }),
      })
      if (!response.ok) throw await errorFrom(response)
    } catch (error: any) {
      toast.error(error.message || 'Error reordering the projects')
      setProjects(allProjects.filter((p) => p.continent === continent))
    }
  }

  const handleDelete = async (workId: number) => {
    try {
      const response = await fetch(`/api/works/${workId}`, { method: 'DELETE' })
      if (!response.ok) throw await errorFrom(response)
      setProjects((prev) => prev.filter((p) => p.id !== workId))
      toast.success('Project deleted')
    } catch (error: any) {
      toast.error(error.message || 'Error deleting the project')
    }
  }

  const addButton = IS_ADMIN && (
    <button
      type="button"
      onClick={() => setShowCreateForm(true)}
      className="px-4 py-2 text-sm bg-black text-white rounded hover:opacity-90 transition-opacity"
    >
      {t('camaradas.addProject')}
    </button>
  )

  return (
    <div className="w-full">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        <Link to="/camaradas" className="mb-6 inline-flex items-center gap-2 text-sm opacity-60 transition-opacity hover:opacity-100">
          <ArrowLeft className="h-4 w-4" />
          {t('camaradas.title')}
        </Link>

        <EditableLabel
          k={`camaradas.continents.${continent}`}
          as="h1"
          className="text-4xl sm:text-5xl lg:text-6xl font-light mb-4 sm:mb-6"
        />

        {(description || IS_ADMIN) && (
          <div className="max-w-4xl mb-10 sm:mb-12">
            <EditableText
              dataPath={`camaradas.continents.${continent}.description`}
              language={lang}
              className="text-base sm:text-lg leading-relaxed opacity-90 whitespace-pre-line"
              as="p"
              multiline
              linkify
              placeholder="Double-click to add a description for this continent"
            >
              {description}
            </EditableText>
          </div>
        )}

        {projects.length > 0 ? (
          <>
            <WorkGrid
              works={projects}
              language={lang}
              onDelete={handleDelete}
              isAdminMode={IS_ADMIN}
              onThumbnailUpdate={handleThumbnailUpdate}
              onReorder={handleReorder}
            />
            {addButton && <div className="mt-8">{addButton}</div>}
          </>
        ) : (
          <div className="border border-dashed border-border rounded-lg p-8 text-center text-sm opacity-60">
            <EditableLabel k="camaradas.placeholder" />
            {addButton && <div className="mt-4">{addButton}</div>}
          </div>
        )}
      </div>

      {showCreateForm && (
        <CreateWorkForm
          category="camaradas"
          continent={continent}
          heading={`${t('camaradas.addProject')} · ${t(`camaradas.continents.${continent}`)}`}
          onClose={() => setShowCreateForm(false)}
        />
      )}
    </div>
  )
}
