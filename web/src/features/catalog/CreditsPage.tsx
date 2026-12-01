import { Link } from '@tanstack/react-router'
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
        <div className="inline-flex items-center gap-2 rounded-full bg-surface-2 px-3 py-1 text-xs font-bold text-ink-2">
          <BookOpen className="h-4 w-4" aria-hidden="true" />
          <span>{t('nav.credits')}</span>
        </div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-[2rem]">
          {t('credits.title')}
        </h1>
        <p className="text-sm text-ink-2">{t('credits.subtitle')}</p>
      </header>

      <div className="space-y-4">
        <section className="rounded-2xl border border-line-2 bg-surface p-5">
          <h2 className="font-display text-lg font-bold text-ink">
            {t('credits.retailerHeading')}
          </h2>
          <p className="mt-2 text-sm text-ink-2">{t('credits.retailerBody')}</p>
        </section>

        <section className="rounded-2xl border border-line-2 bg-surface p-5">
          <h2 className="font-display text-lg font-bold text-ink">{t('credits.ossHeading')}</h2>
          <p className="mt-2 text-sm text-ink-2">{t('credits.ossBody')}</p>
        </section>

        <section className="rounded-2xl border border-line-2 bg-surface p-5">
          <h2 className="font-display text-lg font-bold text-ink">
            {copy.creditsMethodologyHeading}
          </h2>
          <p className="mt-2 text-sm text-ink-2">{copy.creditsMethodologyBody}</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              to="/campaigns"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep"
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
