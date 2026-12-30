import { useId, useState } from 'react'
import { BadgeCheck, ChevronDown, Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { InfoHint } from '../../components/InfoHint'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import type { ShoppingSummaryResult } from '../../lib/shopping-summary'
import { formatIdr, formatUnitLabelOrFallback } from '../../lib/truth-formatters'

export interface ShoppingSummaryCardProps {
  totalItems: number
  checkedItems: number
  summary: ShoppingSummaryResult
  locale: AppLocale
  /** Collapse the card to one compact row with full details behind a toggle. */
  collapsible?: boolean
}

/**
 * Porcelain A1 summary anchor card for /shopping (#1164):
 * renders completion progress, condition-aware verified subtotal (never Rp0 for unpriced),
 * partial-total transparency, member-only count, and reason-aware unpriced warnings.
 * In the list-first Shopping layout it collapses to a slim row above the actions
 * (owner refinement 2026-12-28).
 */
export function ShoppingSummaryCard({
  totalItems,
  checkedItems,
  summary,
  locale,
  collapsible = false,
}: ShoppingSummaryCardProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(!collapsible)
  const panelId = useId()
  const progressPct = totalItems > 0 ? Math.round((checkedItems / totalItems) * 100) : 0
  const isComplete = totalItems > 0 && checkedItems === totalItems
  const progressLabel = t('shopping.progressLabel', { checked: checkedItems, total: totalItems })
  const formattedSubtotal =
    summary.verifiedSubtotalIdr !== null ? formatIdr(summary.verifiedSubtotalIdr, locale) : ''

  const subtotalParts = formattedSubtotal ? (
    <>
      <span className="sr-only">Rp {formattedSubtotal}</span>
      <span aria-hidden="true" className="price-rp">
        Rp
      </span>
      <span aria-hidden="true">{formattedSubtotal}</span>
    </>
  ) : null

  const progressBar = (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={Math.max(1, totalItems)}
      aria-valuenow={checkedItems}
      aria-label={progressLabel}
      className="h-2.5 w-full overflow-hidden rounded-full border border-line bg-surface-2"
    >
      <div
        className={cn(
          'h-full rounded-full transition-all',
          isComplete ? 'bg-emerald-ink' : 'bg-berry'
        )}
        style={{ width: `${progressPct}%` }}
      />
    </div>
  )

  const notes = (
    <div className="space-y-1.5 text-xs">
      {summary.memberOnlyExcludedCount > 0 && summary.memberOnlyExcludedTotalIdr !== null ? (
        <p className="flex items-start gap-1.5 font-semibold text-ink-2 tabular-nums">
          <BadgeCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold-ink" aria-hidden="true" />
          <span>
            {t('shopping.memberOnlyExcluded', {
              amount: formatIdr(summary.memberOnlyExcludedTotalIdr, locale),
              count: summary.memberOnlyExcludedCount,
            })}
          </span>
        </p>
      ) : null}

      {summary.unpricedCount > 0 ? (
        <p className="flex items-start gap-1.5 font-semibold text-gold-ink">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('shopping.partialTotalNote', { count: summary.unpricedCount })}</span>
        </p>
      ) : null}

      {summary.partiallyPricedCount > 0 ? (
        <p className="flex items-start gap-1.5 font-semibold text-gold-ink">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('shopping.partiallyPricedNote', { count: summary.partiallyPricedCount })}</span>
        </p>
      ) : null}

      {summary.memberItemCount > 0 ? (
        <p className="flex items-start gap-1.5 font-semibold text-ink-2">
          <BadgeCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold-ink" aria-hidden="true" />
          <span>{t('shopping.memberNotice', { count: summary.memberItemCount })}</span>
        </p>
      ) : null}

      {summary.pwpMinSpendWarnings.map((warning) => {
        const minAmount = `Rp ${formatIdr(String(warning.pwpMinSpendIdr), locale)}`
        return (
          <p
            key={`pwp-${warning.itemId}`}
            className="flex items-start gap-1.5 font-semibold text-warn-ink"
          >
            <span className="min-w-0 flex-1">
              {warning.name}: {t('truth.pwpMinSpendUnmetShort', { amount: minAmount })}
            </span>
            <InfoHint
              className="mt-px"
              detail={t('truth.pwpMinSpendUnmetDetail', {
                current: `Rp ${formatIdr(warning.storeTotalIdr, locale)}`,
                shortfall: `Rp ${formatIdr(warning.shortfallIdr, locale)}`,
                min: minAmount,
              })}
            />
          </p>
        )
      })}

      {summary.overflowWarnings.map((warning) => (
        <p
          key={`limit-${warning.itemId}`}
          className="flex items-start gap-1.5 font-semibold text-warn-ink"
        >
          <span className="min-w-0 flex-1">
            {warning.name}:{' '}
            {t('truth.quantityOverflowShort', {
              limit: warning.quantityLimit,
              unit: formatUnitLabelOrFallback(warning.unitLabel, locale),
            })}
          </span>
          <InfoHint
            className="mt-px"
            detail={
              warning.pricedQuantity >= warning.quantityLimit
                ? t('truth.quantityOverflow', {
                    quantity: warning.quantity,
                    limit: warning.quantityLimit,
                    over: warning.overflowQuantity,
                    unit: formatUnitLabelOrFallback(warning.unitLabel, locale),
                  })
                : warning.pricedQuantity > 0
                  ? t('truth.quantityOverflowPartial', {
                      quantity: warning.quantity,
                      limit: warning.quantityLimit,
                      pricedQuantity: warning.pricedQuantity,
                      over: warning.overflowQuantity,
                      unit: formatUnitLabelOrFallback(warning.unitLabel, locale),
                    })
                  : t('truth.quantityOverflowUnpriced', {
                      quantity: warning.quantity,
                      limit: warning.quantityLimit,
                      over: warning.overflowQuantity,
                      unit: formatUnitLabelOrFallback(warning.unitLabel, locale),
                    })
            }
          />
        </p>
      ))}

      {summary.multiBuyWarnings.map((warning) => (
        <p
          key={`multibuy-${warning.itemId}`}
          className="flex items-start gap-1.5 font-semibold text-warn-ink"
        >
          <span className="min-w-0 flex-1">
            {warning.name}:{' '}
            {t('truth.multiBuyShortfallShort', {
              over: warning.unpricedQuantity,
              unit: formatUnitLabelOrFallback(warning.unitLabel, locale),
              qty: warning.bundleQuantity,
            })}
          </span>
          <InfoHint
            className="mt-px"
            detail={
              warning.pricedQuantity > 0
                ? t('truth.multiBuyShortfallDetailPartial', {
                    quantity: warning.quantity,
                    qty: warning.bundleQuantity,
                    pricedQuantity: warning.pricedQuantity,
                    over: warning.unpricedQuantity,
                    unit: formatUnitLabelOrFallback(warning.unitLabel, locale),
                  })
                : t('truth.multiBuyShortfallDetailNone', {
                    quantity: warning.quantity,
                    qty: warning.bundleQuantity,
                    over: warning.unpricedQuantity,
                    unit: formatUnitLabelOrFallback(warning.unitLabel, locale),
                  })
            }
          />
        </p>
      ))}

      {summary.unreachableBundleWarnings.map((warning) => (
        <p
          key={`unreachable-${warning.itemId}`}
          className="flex items-start gap-1.5 font-semibold text-warn-ink"
        >
          <span className="min-w-0 flex-1">
            {warning.name}:{' '}
            {t('truth.unreachableBundleShort', {
              qty: warning.bundleQuantity,
              limit: warning.quantityLimit,
              unit: formatUnitLabelOrFallback(warning.unitLabel, locale),
            })}
          </span>
          <InfoHint
            className="mt-px"
            detail={t('truth.unreachableBundleDetail', {
              qty: warning.bundleQuantity,
              limit: warning.quantityLimit,
              quantity: warning.quantity,
              unit: formatUnitLabelOrFallback(warning.unitLabel, locale),
            })}
          />
        </p>
      ))}
    </div>
  )

  if (collapsible) {
    return (
      <section
        aria-label={t('shopping.verifiedSubtotalLabel')}
        className="a1-panel rounded-2xl text-ink"
      >
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-2xl px-4 py-2.5 text-left"
        >
          <span className="min-w-0">
            <span className="block truncate font-sans text-xs font-bold uppercase leading-4 tracking-[0.08em] text-berry-deep">
              {t('shopping.verifiedSubtotalLabel')}
            </span>
            <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              {formattedSubtotal ? (
                <span className="inline-flex items-baseline gap-1 font-display text-lg font-bold tracking-tight tabular-nums text-berry-deep">
                  {subtotalParts}
                </span>
              ) : (
                <span className="font-display text-lg font-bold text-ink">
                  {t('common.priceUnavailable')}
                </span>
              )}
              <span className="tabular-nums text-xs font-bold text-ink-2">{progressLabel}</span>
            </span>
          </span>
          <ChevronDown
            className={cn('h-4 w-4 shrink-0 text-ink-3 transition-transform', open && 'rotate-180')}
            aria-hidden="true"
          />
        </button>

        {open ? (
          <div id={panelId} className="space-y-3 border-t border-a1-gold-line-soft px-4 py-3">
            {progressBar}
            {notes}
          </div>
        ) : null}
      </section>
    )
  }

  return (
    <section
      aria-label={t('shopping.verifiedSubtotalLabel')}
      className="a1-panel rounded-2xl p-5 text-ink"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-sans text-xs font-bold uppercase leading-4 tracking-[0.08em] text-berry-deep">
          {t('shopping.verifiedSubtotalLabel')}
        </span>
        <span className="tabular-nums text-xs font-bold text-ink-2">{progressLabel}</span>
      </div>

      <div className="mt-2">
        {formattedSubtotal ? (
          <p className="inline-flex items-baseline gap-1 font-display text-3xl font-bold tracking-tight tabular-nums text-berry-deep">
            {subtotalParts}
          </p>
        ) : (
          <p className="font-display text-xl font-bold text-ink">{t('common.priceUnavailable')}</p>
        )}
      </div>

      <div className="mt-3">{progressBar}</div>
      <div className="mt-3">{notes}</div>
    </section>
  )
}
