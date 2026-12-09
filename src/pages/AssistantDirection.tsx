import { useState, useEffect } from 'react'
import { useTranslation } from '../hooks/useTranslation'
import EditableLabel from '../components/EditableLabel'
import EditableText from '../components/EditableText'
import CreateWorkForm from '../components/CreateWorkForm'
import WorkGrid, { type Work } from '../components/WorkGrid'
import { usePortfolioData } from '../data/PortfolioDataProvider'

export default function AssistantDirection() {
  const { t, language } = useTranslation()
  const lang = language as 'en' | 'es'
  const isAdminMode = (import.meta as any).env.VITE_ADMIN_MODE === 'true'
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [works, setWorks] = useState<Work[]>([])
  const portfolioData = usePortfolioData()
  const [portfolioDataState, setPortfolioDataState] = useState<any>(portfolioData)

  // Follow content updates (editor mode refreshes them live from the editor server)
  useEffect(() => {
    setPortfolioDataState(portfolioData)
  }, [portfolioData])

  // Handle thumbnail updates
  const handleThumbnailUpdate = (workId: number, newThumbnail: string) => {
    setPortfolioDataState((prev: any) => {
      const updated = { ...prev }
      const worksData = updated.works as { assistantDirection?: Work[] }
      if (Array.isArray(worksData.assistantDirection)) {
        const index = worksData.assistantDirection.findIndex((w: Work) => w.id === workId)
        if (index !== -1) {
          updated.works.assistantDirection[index] = { ...updated.works.assistantDirection[index], thumbnail: newThumbnail }
        }
      }
      return updated
    })
  }

  // Handle work reordering
  const handleReorder = async (workId: number, newIndex: number) => {
    try {
      const response = await fetch('/api/works/reorder', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          category: 'assistantDirection',
          workId,
          newIndex,
        }),
      })

      if (!response.ok) {
        let message = 'Error reordering work'
        try {
          const contentType = response.headers.get('content-type')
          if (contentType && contentType.includes('application/json')) {
            const data = await response.json()
            if (data && data.error) message = data.error
          } else {
            message = `Server error: ${response.status} ${response.statusText}`
          }
        } catch {
          message = `Server error: ${response.status} ${response.statusText}`
        }
        alert(message)
        return
      }

      const data = await response.json()
      if (data.works) {
        // Update local state with reordered works
        setPortfolioDataState((prev: any) => {
          const updated = { ...prev }
          updated.works.assistantDirection = data.works
          return updated
        })
      }
    } catch (error: any) {
      console.error('Reorder work error:', error)
      alert(error.message || 'Error reordering work')
    }
  }

  // Load works from state (updates when JSON changes)
  useEffect(() => {
    const worksData = portfolioDataState.works as { assistantDirection?: Work[] }
    const assistantWorks = worksData.assistantDirection || []
    // For display, use the order from the array (drag-and-drop order takes precedence)
    setWorks(assistantWorks)
  }, [portfolioDataState])

  const handleDeleteWork = async (workId: number) => {
    try {
      const response = await fetch(`/api/works/${workId}`, {
        method: 'DELETE',
      })

      if (!response.ok) {
        let message = 'Error deleting work'
        try {
          const contentType = response.headers.get('content-type')
          if (contentType && contentType.includes('application/json')) {
            const data = await response.json()
            if (data && data.error) message = data.error
          } else {
            message = `Server error: ${response.status} ${response.statusText}`
          }
        } catch {
          message = `Server error: ${response.status} ${response.statusText}`
        }
        alert(message)
        return
      }

      // Remove from local state (the editor also reloads the data from the server)
      setWorks((prev) => prev.filter((w) => w.id !== workId))
    } catch (error: any) {
      console.error('Delete work error:', error)
      alert(error.message || 'Error deleting work')
    }
  }

  return (
    <div className="w-full">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        {/* Title */}
        <EditableLabel k="assistantDirection.title" as="h1" className="text-4xl sm:text-5xl lg:text-6xl font-light mb-4 sm:mb-6" />

        {/* Description (editable via portfolioData.json) */}
        <div className="max-w-4xl mb-10 sm:mb-12">
          <EditableText
            dataPath={`assistantDirection.description.${lang}`}
            language={lang}
            className="text-base sm:text-lg leading-relaxed opacity-90 whitespace-pre-line"
            as="p"
            multiline
            linkify
          >
            {portfolioDataState?.assistantDirection?.description?.[lang] || ''}
          </EditableText>
        </div>

        {/* Works Grid */}
          {works.length > 0 ? (
            <WorkGrid
              works={works}
              language={lang}
              onDelete={handleDeleteWork}
              isAdminMode={isAdminMode}
              onThumbnailUpdate={handleThumbnailUpdate}
              onReorder={handleReorder}
            />
          ) : (
          <div className="border border-dashed border-border rounded-lg p-8 text-center text-sm opacity-60">
            <EditableLabel k="assistantDirection.placeholder" />
            {isAdminMode && (
              <div className="mt-4">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(true)}
                  className="px-4 py-2 text-sm bg-black text-white rounded hover:opacity-90 transition-opacity"
                >
                  {t('createWork.button')}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Create button when works exist */}
        {isAdminMode && works.length > 0 && (
          <div className="mt-8">
            <button
              type="button"
              onClick={() => setShowCreateForm(true)}
              className="px-4 py-2 text-sm bg-black text-white rounded hover:opacity-90 transition-opacity"
            >
              {t('createWork.button')}
            </button>
          </div>
        )}
      </div>

      {showCreateForm && (
        <CreateWorkForm
          category="assistantDirection"
          onClose={() => setShowCreateForm(false)}
        />
      )}
    </div>
  )
}


