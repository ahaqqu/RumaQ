import { useTranslation } from 'react-i18next'
import { PriceDisplay } from '../../components/PriceDisplay'
import type { AdminPublicationPreviewFixture } from '../../fixtures'
import type { AppLocale } from '../../i18n'
import { formatWibDateRange } from '../../lib/truth-formatters'

export interface PublicationSummaryPanelProps {
  preview: AdminPublicationPreviewFixture
}

/**
 * Publication preview and cost summary panel.
 * Strictly guards against missing provider cost (null) or zero accepted offers
 * so it never renders Rp0, $0.00, NaN, or Infinity.
 */
export function PublicationSummaryPanel({ preview }: PublicationSummaryPanelProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'

  const hasValidCost =
    preview.providerCostIdr !== null &&
    Number.isFinite(preview.providerCostIdr) &&
    preview.providerCostIdr >= 0

  const costPerAcceptedOffer =
    hasValidCost && preview.acceptedOffers > 0 && preview.providerCostIdr !== null
      ? Math.round(preview.providerCostIdr / preview.acceptedOffers)
      : null

  return (
    <section
      aria-labelledby="admin-publication-summary-heading"
      className="rounded-2xl border border-line-2 bg-surface p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
        <div>
          <h2
            id="admin-publication-summary-heading"
            className="font-display text-lg font-bold text-ink"
          >
            {t('admin.publicationSummaryTitle')}
          </h2>
          <p className="mt-1 text-sm text-ink-2">
            {preview.storeName} · {preview.campaignTitle}
          </p>
        </div>
        <span className="rounded-xl bg-surface-2 px-3 py-1.5 text-xs font-bold text-ink-2">
          {t('truth.validRange', {
            dateRange: formatWibDateRange(preview.validFrom, preview.validUntilInclusive, locale),
          })}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-line bg-surface-2/60 p-3">
          <p className="text-xs font-semibold text-ink-3">+</p>
          <p className="tabular-nums mt-0.5 text-xl font-extrabold text-emerald-ink">
            {preview.additions}
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface-2/60 p-3">
          <p className="text-xs font-semibold text-ink-3">-</p>
          <p className="tabular-nums mt-0.5 text-xl font-extrabold text-danger">
            {preview.removals}
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface-2/60 p-3">
          <p className="text-xs font-semibold text-ink-3">±</p>
          <p className="tabular-nums mt-0.5 text-xl font-extrabold text-ink">
            {preview.corrections}
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface-2/60 p-3">
          <p className="text-xs font-semibold text-ink-3">{t('admin.acceptedOffersLabel')}</p>
          <p className="tabular-nums mt-0.5 text-xl font-extrabold text-ink">
            {preview.acceptedOffers}
          </p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line bg-bg p-3.5">
          <p className="text-xs font-semibold text-ink-3">{t('admin.providerCostLabel')}</p>
          <div className="mt-1" data-testid="admin-provider-cost">
            {hasValidCost && preview.providerCostIdr !== null ? (
              <PriceDisplay amount={preview.providerCostIdr} locale={locale} size="md" />
            ) : (
              <span className="text-base font-bold text-warn-ink">{t('admin.costUnknown')}</span>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-bg p-3.5">
          <p className="text-xs font-semibold text-ink-3">{t('admin.costPerOfferLabel')}</p>
          <div className="mt-1" data-testid="admin-cost-per-offer">
            {costPerAcceptedOffer !== null ? (
              <PriceDisplay amount={costPerAcceptedOffer} locale={locale} size="md" />
            ) : (
              <span className="text-base font-bold text-ink-2">
                {t('admin.costPerOfferUnavailable')}
              </span>
            )}
          </div>
        </div>
      </div>

      {preview.excludedItems.length > 0 ? (
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-xs font-bold text-ink-2">{t('admin.exclusionsLabel')}</p>
          <ul className="mt-2 space-y-1.5">
            {preview.excludedItems.map((entry) => (
              <li
                key={`${entry.label}-${entry.reasonCode}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/60 px-3 py-2 text-xs"
              >
                <span className="font-semibold text-ink">{entry.label}</span>
                <code className="rounded-md bg-warn-soft px-2 py-0.5 font-mono font-bold text-warn-ink">
                  {entry.reasonCode}
                </code>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
