import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../../i18n'
import { getCatalogCopy } from './catalog-copy'

/**
 * Bilingual static Privacy & Data Transparency page (/privacy), build-time prerendered.
 */
export function PrivacyPage() {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)

  return (
    <article className="mx-auto max-w-3xl space-y-6">
      <header className="space-y-2">
        <div className="inline-flex items-center gap-2 rounded-full border border-a1-gold-line-mid bg-a1-wash-on-dark px-3 py-1 text-xs font-bold text-a1-cream">
          <ShieldCheck className="h-4 w-4 text-gold" aria-hidden="true" />
          <span>{t('nav.privacy')}</span>
        </div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-a1-cream sm:text-[2rem]">
          {t('privacy.title')}
        </h1>
        <p className="text-sm text-a1-muted">{t('privacy.subtitle')}</p>
      </header>

      <div className="space-y-4">
        <section className="a1-panel rounded-2xl p-5 text-ink">
          <h2 className="font-display text-lg font-bold text-ink">{t('privacy.guestHeading')}</h2>
          <p className="mt-2 text-sm text-ink-2">{t('privacy.guestBody')}</p>
        </section>

        <section className="a1-panel rounded-2xl p-5 text-ink">
          <h2 className="font-display text-lg font-bold text-ink">{t('privacy.accountHeading')}</h2>
          <p className="mt-2 text-sm text-ink-2">{t('privacy.accountBody')}</p>
        </section>

        <section className="a1-panel rounded-2xl p-5 text-ink">
          <h2 className="font-display text-lg font-bold text-ink">
            {t('privacy.noTrackersHeading')}
          </h2>
          <p className="mt-2 text-sm text-ink-2">{t('privacy.noTrackersBody')}</p>
        </section>

        <section className="a1-panel rounded-2xl p-5 text-ink">
          <h2 className="font-display text-lg font-bold text-ink">
            {copy.privacyAnalyticsHeading}
          </h2>
          <p className="mt-2 text-sm text-ink-2">{copy.privacyAnalyticsBody}</p>
        </section>

        <section className="a1-panel rounded-2xl p-5 text-ink">
          <h2 className="font-display text-lg font-bold text-ink">{copy.privacyControlHeading}</h2>
          <p className="mt-2 text-sm text-ink-2">{copy.privacyControlBody}</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              to="/profile"
              className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-4 text-xs font-bold text-a1-espresso"
            >
              {copy.privacyOpenProfile}
            </Link>
            <Link
              to="/"
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2"
            >
              {t('common.backHome')}
            </Link>
          </div>
        </section>
      </div>
    </article>
  )
}
