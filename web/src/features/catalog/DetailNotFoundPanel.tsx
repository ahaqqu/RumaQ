import { useTranslation } from 'react-i18next'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'

interface DetailNotFoundPanelProps {
  titleKey: string
  bodyKey: string
  ctaTo: string
  ctaLabel: string
}

/**
 * Localized not-found panel shared by the product and campaign detail routes
 * (#1124): rendered for malformed path IDs (before any API request) and for
 * hydrated API 404s alike, so the client markup matches the SSR not-found
 * render at the requested URL.
 */
export function DetailNotFoundPanel({
  titleKey,
  bodyKey,
  ctaTo,
  ctaLabel,
}: DetailNotFoundPanelProps) {
  const { t } = useTranslation()
  return (
    <section className="a1-panel rounded-2xl p-6 text-ink">
      <h1 className="font-display text-2xl font-bold text-ink">{t(titleKey)}</h1>
      <p className="mt-2 text-sm text-ink-2">{t(bodyKey)}</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Link
          to={ctaTo}
          className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-4 text-sm font-bold text-a1-espresso"
        >
          {ctaLabel}
        </Link>
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center rounded-xl border border-a1-gold-line-strong bg-surface-2 px-4 text-sm font-bold text-ink hover:bg-surface"
        >
          {t('common.backHome')}
        </Link>
      </div>
    </section>
  )
}
