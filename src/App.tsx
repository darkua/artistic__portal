import { lazy, Suspense } from 'react'
import { Routes, Route } from 'react-router-dom'
import { LanguageProvider } from './contexts/LanguageContext'
import { SpotlightProvider } from './contexts/SpotlightContext'
import { PortfolioDataProvider } from './data/PortfolioDataProvider'
import { IS_ADMIN } from './lib/admin'
import Layout from './components/Layout'
import Home from './pages/Home'
import Works from './pages/Works'
import WorkDetail from './pages/WorkDetail'
import News from './pages/News'
import Gallery from './pages/Gallery'
import AssistantDirection from './pages/AssistantDirection'
import Camaradas from './pages/Camaradas'
import CamaradasContinent from './pages/CamaradasContinent'
import CV from './pages/CV'
import Contact from './pages/Contact'

// Editor-only UI, loaded only in admin mode (never part of the public site's main bundle).
const AdminBar = lazy(() => import('./components/admin/AdminBar'))
const AdminSettings = lazy(() => import('./pages/AdminSettings'))

function App() {
  return (
    <PortfolioDataProvider>
      <LanguageProvider>
        <SpotlightProvider>
          <Layout>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/works" element={<Works />} />
              <Route path="/works/:id" element={<WorkDetail />} />
              <Route path="/news" element={<News />} />
              <Route path="/camaradas" element={<Camaradas />} />
              <Route path="/camaradas/:continent" element={<CamaradasContinent />} />
              <Route path="/gallery" element={<Gallery />} />
              <Route path="/assistant-direction" element={<AssistantDirection />} />
              <Route path="/cv" element={<CV />} />
              <Route path="/contact" element={<Contact />} />
              {IS_ADMIN && (
                <Route
                  path="/admin/settings"
                  element={
                    <Suspense fallback={null}>
                      <AdminSettings />
                    </Suspense>
                  }
                />
              )}
            </Routes>
          </Layout>
          {IS_ADMIN && (
            <Suspense fallback={null}>
              <AdminBar />
            </Suspense>
          )}
        </SpotlightProvider>
      </LanguageProvider>
    </PortfolioDataProvider>
  )
}

export default App
