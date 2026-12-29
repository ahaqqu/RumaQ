import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { BookOpen } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../../i18n'
import { getCatalogCopy } from './catalog-copy'

/**
 * Bilingual static Attribution & Open-Source Credits page (/credits), build-time prerendered.
 */
export function CreditsPage() {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)

  return (
    <article className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2">
        <div className="inline-flex items-center gap-2 rounded-full border border-a1-gold-line-mid bg-a1-wash-on-dark px-3 py-1 text-xs font-bold text-a1-cream">
          <BookOpen className="h-4 w-4 text-gold" aria-hidden="true" />
          <span>{t('nav.credits')}</span>
        </div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-a1-cream sm:text-[2rem]">
          {t('credits.title')}
        </h1>
        <p className="text-sm text-a1-muted">{t('credits.subtitle')}</p>
      </header>

      <div className="space-y-4">
        <section className="a1-panel rounded-2xl p-5 text-ink">
          <h2 className="font-display text-lg font-bold text-ink">
            {t('credits.retailerHeading')}
          </h2>
          <p className="mt-2 text-sm text-ink-2">{t('credits.retailerBody')}</p>
        </section>

        <section className="a1-panel rounded-2xl p-5 text-ink">
          <h2 className="font-display text-lg font-bold text-ink">{t('credits.ossHeading')}</h2>
          <p className="mt-2 text-sm text-ink-2">{t('credits.ossBody')}</p>
        </section>

        <section className="a1-panel rounded-2xl p-5 text-ink">
          <h2 className="font-display text-lg font-bold text-ink">
            {copy.creditsMethodologyHeading}
          </h2>
          <p className="mt-2 text-sm text-ink-2">{copy.creditsMethodologyBody}</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              to="/campaigns"
              className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-4 text-xs font-bold text-a1-espresso"
            >
              {copy.creditsExploreCampaigns}
            </Link>
            <Link
              to="/promos"
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2"
            >
              {copy.creditsExplorePromos}
            </Link>
          </div>
        </section>
      </div>
    </article>
  )
}
