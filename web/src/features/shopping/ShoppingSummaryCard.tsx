import { AlertTriangle, BadgeCheck, Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { formatIdr, type ShoppingSummaryResult } from '../../lib/truth-formatters'

export interface ShoppingSummaryCardProps {
  totalItems: number
  checkedItems: number
  summary: ShoppingSummaryResult
  locale: AppLocale
}

/**
 * Porcelain A1 summary anchor card for /shopping (#1164):
 * renders completion progress, condition-aware verified subtotal (never Rp0 for unpriced),
 * partial-total transparency, member-only count, and reason-aware unpriced warnings.
 */
export function ShoppingSummaryCard({
  totalItems,
  checkedItems,
  summary,
  locale,
}: ShoppingSummaryCardProps) {
  const { t } = useTranslation()
  const progressPct = totalItems > 0 ? Math.round((checkedItems / totalItems) * 100) : 0
  const isComplete = totalItems > 0 && checkedItems === totalItems
  const formattedSubtotal =
    summary.verifiedSubtotalIdr !== null ? formatIdr(summary.verifiedSubtotalIdr, locale) : ''

  return (
    <section
      aria-label={t('shopping.verifiedSubtotalLabel')}
      className="a1-panel rounded-2xl p-5 text-ink"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-gold-ink">
          {t('shopping.verifiedSubtotalLabel')}
        </span>
        <span className="tabular-nums text-xs font-bold text-ink-2">
          {t('shopping.progressLabel', { checked: checkedItems, total: totalItems })}
        </span>
      </div>

      <div className="mt-2">
        {formattedSubtotal ? (
          <p className="inline-flex items-baseline gap-1 font-display text-3xl font-bold tracking-tight tabular-nums text-berry-deep">
            <span className="sr-only">Rp {formattedSubtotal}</span>
            <span aria-hidden="true" className="price-rp">
              Rp
            </span>
            <span aria-hidden="true">{formattedSubtotal}</span>
          </p>
        ) : (
          <p className="font-display text-xl font-bold text-ink">{t('common.priceUnavailable')}</p>
        )}
      </div>

      {/* Progress bar */}
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={Math.max(1, totalItems)}
        aria-valuenow={checkedItems}
        aria-label={t('shopping.progressLabel', { checked: checkedItems, total: totalItems })}
        className="mt-3 h-2.5 w-full overflow-hidden rounded-full border border-line bg-surface-2"
      >
        <div
          className={cn(
            'h-full rounded-full transition-all',
            isComplete ? 'bg-emerald-ink' : 'bg-berry'
          )}
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <div className="mt-3 space-y-1.5 text-xs">
        {summary.unpricedCount > 0 ? (
          <p className="flex items-start gap-1.5 font-semibold text-gold-ink">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t('shopping.partialTotalNote', { count: summary.unpricedCount })}</span>
          </p>
        ) : null}

        {summary.memberItemCount > 0 ? (
          <p className="flex items-start gap-1.5 font-semibold text-ink-2">
            <BadgeCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold-ink" aria-hidden="true" />
            <span>{t('shopping.memberNotice', { count: summary.memberItemCount })}</span>
          </p>
        ) : null}

        {summary.overflowWarnings.map((warning) => (
          <p
            key={`limit-${warning.itemId}`}
            className="flex items-start gap-1.5 font-semibold text-warn-ink"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {warning.name}:{' '}
              {t('truth.quantityOverflow', {
                over: warning.overflowQuantity,
                unit: warning.unitLabel ?? 'pcs',
              })}
            </span>
          </p>
        ))}

        {summary.multiBuyWarnings.map((warning) => (
          <p
            key={`multibuy-${warning.itemId}`}
            className="flex items-start gap-1.5 font-semibold text-warn-ink"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {warning.name}:{' '}
              {t('truth.multiBuyShortfall', {
                over: warning.unpricedQuantity,
                unit: warning.unitLabel ?? 'pcs',
                qty: warning.bundleQuantity,
              })}
            </span>
          </p>
        ))}
      </div>
    </section>
  )
}
