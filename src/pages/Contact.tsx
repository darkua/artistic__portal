import { useEffect, useState } from 'react'
import { useTranslation } from '../hooks/useTranslation'
import { usePortfolioData } from '../data/PortfolioDataProvider'
import { Instagram, Facebook, MessageCircle } from 'lucide-react'
import EditableLabel from '../components/EditableLabel'
import EditableText from '../components/EditableText'
import { IS_ADMIN } from '../lib/admin'

const SOCIAL = [
  { key: 'instagram', label: 'Instagram', Icon: Instagram },
  { key: 'facebook', label: 'Facebook', Icon: Facebook },
  { key: 'whatsapp', label: 'WhatsApp', Icon: MessageCircle },
] as const

export default function Contact() {
  useTranslation() // re-render on language change
  const portfolioData = usePortfolioData()
  const [portfolioDataState, setPortfolioDataState] = useState<any>(portfolioData)

  // Follow content updates (editor mode refreshes them live from the editor server)
  useEffect(() => {
    setPortfolioDataState(portfolioData)
  }, [portfolioData])

  const contact = portfolioDataState.contact || {}
  const social = contact.social || {}

  return (
    <div className="w-full">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        <div className="max-w-2xl">
          <EditableLabel k="contact.title" as="h1" className="text-4xl sm:text-5xl lg:text-6xl font-light mb-12 sm:mb-16" />
          
          <div className="space-y-8">
            <div>
              {IS_ADMIN ? (
                // In the editor the address is edited in place (a click would open the mail app)
                <EditableText
                  dataPath="contact.email"
                  noTranslate
                  as="span"
                  className="text-xl sm:text-2xl font-light"
                  placeholder="Double-click to add an email address"
                >
                  {contact.email || ''}
                </EditableText>
              ) : (
                contact.email && (
                  <a
                    href={`mailto:${contact.email}`}
                    className="text-xl sm:text-2xl font-light hover:opacity-70 transition-opacity"
                  >
                    {contact.email}
                  </a>
                )
              )}
            </div>

            <div className="flex items-center space-x-6 pt-8">
              {SOCIAL.map(({ key, label, Icon }) =>
                social[key] ? (
                  <a
                    key={key}
                    href={social[key]}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:opacity-70 transition-opacity"
                    aria-label={label}
                  >
                    <Icon className="h-6 w-6" />
                  </a>
                ) : null
              )}
            </div>

            {IS_ADMIN && (
              // Editor only: the links behind the icons. An empty link hides its icon.
              <div className="space-y-3 rounded border border-dashed border-border p-4 text-sm">
                <p className="text-xs opacity-60">Social links (double-click to change; leave empty to hide the icon)</p>
                {SOCIAL.map(({ key, label, Icon }) => (
                  <div key={key} className="flex items-start gap-3">
                    <Icon className="mt-0.5 h-4 w-4 shrink-0 opacity-60" />
                    <span className="w-24 shrink-0 opacity-60">{label}</span>
                    <EditableText
                      dataPath={`contact.social.${key}`}
                      noTranslate
                      as="span"
                      className="min-w-0 flex-1 break-all"
                      placeholder="Double-click to add a link"
                    >
                      {social[key] || ''}
                    </EditableText>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

