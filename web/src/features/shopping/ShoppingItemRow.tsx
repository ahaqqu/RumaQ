import { useEffect, useRef, useState } from 'react'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { Check, Edit3, Minus, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { InfoHint } from '../../components/InfoHint'
import { PriceDisplay } from '../../components/PriceDisplay'
import { FACT_CHIP_CLASS } from '../../components/fact-chip'
import { SwipeDeleteAction } from '../../components/SwipeDeleteAction'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { isPwpOffer } from '../../lib/offer-conditions'
import type { ShoppingSummaryLineResult } from '../../lib/shopping-summary'
import {
  computeMultiBuyPricing,
  formatIdr,
  formatUnitLabel,
  formatUnitLabelOrFallback,
} from '../../lib/truth-formatters'
import { useSwipeReveal } from '../../lib/use-swipe-reveal'
import type { ShoppingItemView } from './shopping-view'

export interface ShoppingItemRowProps {
  item: ShoppingItemView
  lineResult: ShoppingSummaryLineResult | undefined
  locale: AppLocale
  onEditCustom: (item: ShoppingItemView) => void
  onStepQuantity: (item: ShoppingItemView, delta: -1 | 1) => void
  onDeleteItem: (item: ShoppingItemView) => void
  onToggleChecked: (item: ShoppingItemView) => void
}

// Matches the default quantity stepper width (2 × 32px buttons + 24px value
// + 2px border). The row measures the real stepper so longer custom units stay
// fully covered when the delete action is revealed.
const DEFAULT_SWIPE_REVEAL_WIDTH = 90

// Exactly two styles on the shared line below the price (owner refinement
// 2026-12-30): the quiet gold `info` chip — the same card fact chip — for
// conditions (`Beli N · total`, `Khusus member`, `Bukan member`), and plain
// warn-ink `warning` text for promo-rule and status warnings (`Promo
// berakhir`, `Promo maksimal beli N barang`, shortfall, unreachable bundle).
const INFO_CHIP_CLASS = FACT_CHIP_CLASS
const WARNING_TEXT_CLASS = 'inline-flex items-center gap-0.5 text-xs font-semibold text-warn-ink'

export function ShoppingItemRow({
  item,
  lineResult,
  locale,
  onEditCustom,
  onStepQuantity,
  onDeleteItem,
  onToggleChecked,
}: ShoppingItemRowProps) {
  const { t } = useTranslation()
  const quantityGroupRef = useRef<HTMLDivElement>(null)
  const [swipeRevealWidth, setSwipeRevealWidth] = useState(DEFAULT_SWIPE_REVEAL_WIDTH)

  useEffect(() => {
    const group = quantityGroupRef.current
    if (!group) {
      return
    }
    const measure = () => {
      const width = Math.ceil(group.getBoundingClientRect().width)
      if (width > 0) {
        setSwipeRevealWidth((previous) => (previous === width ? previous : width))
      }
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(group)
    return () => observer.disconnect()
  }, [])

  const swipe = useSwipeReveal(swipeRevealWidth)
  // Stored generic `pcs` labels stay canonical in data; Indonesian UI reads `barang`.
  const unitLabel = formatUnitLabelOrFallback(item.unitLabel, locale)

  const isNonCurrent =
    item.kind !== 'custom' &&
    (item.status === 'expired' ||
      item.status === 'stale' ||
      item.status === 'withdrawn' ||
      item.status === 'hidden')

  const multiBuy =
    item.multiBuyQuantity && (item.shelfAmount ?? item.memberAmount)
      ? computeMultiBuyPricing(
          (item.shelfAmount ?? item.memberAmount)!,
          item.multiBuyQuantity,
          item.multiBuyTotal
        )
      : null

  // Row chips and status labels share one wrap line below the price (#1226).
  // Building each chip once here keeps the shared-line gate and the rendered
  // children in lockstep: the line renders exactly when a chip exists.
  const multiBuyChip =
    item.status === 'current' && multiBuy && item.multiBuyQuantity ? (
      <span className={INFO_CHIP_CLASS}>
        {t('truth.multiBuy', {
          qty: item.multiBuyQuantity,
          total: `Rp ${formatIdr(multiBuy.bundleTotalIdr, locale)}`,
        })}
      </span>
    ) : null
  const memberChip =
    item.status === 'current' && item.memberRequired ? (
      <span className={INFO_CHIP_CLASS}>{t('truth.memberOnly')}</span>
    ) : null
  const statusLabel = !isNonCurrent ? null : item.status === 'expired' ? (
    <span className={WARNING_TEXT_CLASS}>
      <span>{t('states.expired.shoppingBadge')}</span>
      <InfoHint detail={t('shopping.hintExpired')} />
    </span>
  ) : item.status === 'withdrawn' ? (
    <span className={WARNING_TEXT_CLASS}>
      <span>{t('states.withdrawn.shoppingBadge')}</span>
      <InfoHint detail={t('shopping.hintWithdrawn')} />
    </span>
  ) : (
    <span className={WARNING_TEXT_CLASS}>
      <span>{t('states.stale.badge')}</span>
      <InfoHint detail={t('shopping.hintStale')} />
    </span>
  )
  const unreachableBundle = item.status === 'current' && lineResult?.unreachableBundle === true
  const isExcludedMemberOnly = lineResult?.pricedStatus === 'excluded-member-only'
  const pwpMinSpendIdr = isPwpOffer(item.pwpMinSpendIdr) ? item.pwpMinSpendIdr : null
  const isPwpMinSpendUnmet =
    item.status === 'current' &&
    pwpMinSpendIdr !== null &&
    pwpMinSpendIdr > 0 &&
    lineResult?.pwpMinSpendUnmet === true &&
    lineResult.pwpStoreTotalIdr !== null &&
    lineResult.pwpShortfallIdr !== null
  const overflowWarning =
    item.status === 'current' &&
    lineResult &&
    !unreachableBundle &&
    lineResult.limitOverflowQuantity > 0 &&
    item.quantityLimit ? (
      <span className={WARNING_TEXT_CLASS}>
        <span>
          {t('truth.quantityOverflowShort', {
            limit: item.quantityLimit,
            unit: unitLabel,
          })}
        </span>
        <InfoHint
          detail={
            lineResult.pricedQuantity >= item.quantityLimit
              ? t('truth.quantityOverflow', {
                  quantity: item.quantity,
                  limit: item.quantityLimit,
                  over: lineResult.limitOverflowQuantity,
                  unit: unitLabel,
                })
              : lineResult.pricedQuantity > 0
                ? t('truth.quantityOverflowPartial', {
                    quantity: item.quantity,
                    limit: item.quantityLimit,
                    pricedQuantity: lineResult.pricedQuantity,
                    over: lineResult.limitOverflowQuantity,
                    unit: unitLabel,
                  })
                : t('truth.quantityOverflowUnpriced', {
                    quantity: item.quantity,
                    limit: item.quantityLimit,
                    over: lineResult.limitOverflowQuantity,
                    unit: unitLabel,
                  })
          }
        />
      </span>
    ) : null
  // PWP offers always show the shared `PWP` condition chip instead of
  // `Maks N barang`, so the minimum-spend warning always has visible
  // context (owner preview feedback 2026-12-30).
  const pwpChip =
    item.status === 'current' && pwpMinSpendIdr !== null ? (
      <span className={INFO_CHIP_CLASS}>{t('truth.pwpBadgeShort')}</span>
    ) : null
  const pwpMinSpendWarning =
    isPwpMinSpendUnmet &&
    pwpMinSpendIdr !== null &&
    lineResult?.pwpStoreTotalIdr != null &&
    lineResult.pwpShortfallIdr != null ? (
      <span className={WARNING_TEXT_CLASS}>
        <span>
          {t('truth.pwpMinSpendUnmetShort', {
            amount: `Rp ${formatIdr(String(pwpMinSpendIdr), locale)}`,
          })}
        </span>
        <InfoHint
          detail={t('truth.pwpMinSpendUnmetDetail', {
            current: `Rp ${formatIdr(lineResult.pwpStoreTotalIdr, locale)}`,
            shortfall: `Rp ${formatIdr(lineResult.pwpShortfallIdr, locale)}`,
            min: `Rp ${formatIdr(String(pwpMinSpendIdr), locale)}`,
          })}
        />
      </span>
    ) : null
  // Proactive per-transaction cap as an info chip while the quantity is still
  // within it; once the shopper exceeds the limit the overflow warning above
  // states the same cap, so both never render together (owner refinement
  // 2026-12-30). PWP offers never render this chip — their cap stays in the
  // overflow warning and the PWP chip is the condition chip.
  const maxBuyChip =
    item.status === 'current' &&
    pwpMinSpendIdr === null &&
    item.quantityLimit !== null &&
    item.quantityLimit >= 1 &&
    !overflowWarning ? (
      <span className={INFO_CHIP_CLASS}>
        {t('truth.maxBuyChip', { limit: item.quantityLimit })}
      </span>
    ) : null
  const shortfallWarning =
    item.status === 'current' &&
    lineResult &&
    !unreachableBundle &&
    lineResult.multiBuyUnpricedQuantity > 0 &&
    item.multiBuyQuantity ? (
      <span className={WARNING_TEXT_CLASS}>
        <span>
          {t('truth.multiBuyShortfallShort', {
            over: lineResult.multiBuyUnpricedQuantity,
            unit: unitLabel,
            qty: item.multiBuyQuantity,
          })}
        </span>
        <InfoHint
          detail={
            lineResult.pricedQuantity > 0
              ? t('truth.multiBuyShortfallDetailPartial', {
                  quantity: item.quantity,
                  qty: item.multiBuyQuantity,
                  pricedQuantity: lineResult.pricedQuantity,
                  over: lineResult.multiBuyUnpricedQuantity,
                  unit: unitLabel,
                })
              : t('truth.multiBuyShortfallDetailNone', {
                  quantity: item.quantity,
                  qty: item.multiBuyQuantity,
                  over: lineResult.multiBuyUnpricedQuantity,
                  unit: unitLabel,
                })
          }
        />
      </span>
    ) : null
  const unreachableBundleWarning =
    unreachableBundle && item.multiBuyQuantity && item.quantityLimit ? (
      <span className={WARNING_TEXT_CLASS}>
        <span>
          {t('truth.unreachableBundleShort', {
            qty: item.multiBuyQuantity,
            limit: item.quantityLimit,
            unit: unitLabel,
          })}
        </span>
        <InfoHint
          detail={t('truth.unreachableBundleDetail', {
            qty: item.multiBuyQuantity,
            limit: item.quantityLimit,
            quantity: item.quantity,
            unit: unitLabel,
          })}
        />
      </span>
    ) : null

  const trimmedUnit = formatUnitLabel(item.unitLabel, locale)
  const quantityNumeric = `${item.quantity}`
  const quantityWithUnit = trimmedUnit ? `${quantityNumeric} ${trimmedUnit}` : quantityNumeric
  // Only custom rows echo the saved unit next to the stepper value (#1137),
  // matching the quantity text used in the WhatsApp export.
  const quantityText = item.kind === 'custom' ? quantityWithUnit : quantityNumeric

  return (
    <li
      ref={swipe.rowRef}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && swipe.swipeOpen) {
          swipe.closeSwipe()
        }
      }}
      className={cn(
        'relative overflow-clip transition-colors',
        item.checked && 'rounded-xl bg-surface-2/80'
      )}
    >
      <div
        className={cn(
          'relative grid touch-pan-y grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2.5 gap-y-1 py-1.5 transition-colors sm:flex sm:items-center sm:justify-between sm:gap-3',
          item.checked && 'opacity-80'
        )}
        {...swipe.handlers}
      >
        <button
          type="button"
          aria-pressed={item.checked}
          aria-label={`${item.checked ? t('shopping.markUnchecked') : t('shopping.markChecked')} ${item.name}`}
          onClick={() => onToggleChecked(item)}
          className={cn(
            'relative inline-flex h-[22px] w-[22px] shrink-0 self-center items-center justify-center rounded-full border-2 transition-colors after:absolute after:-inset-[13px] after:content-[""]',
            item.checked
              ? 'border-emerald-ink bg-emerald-ink text-white'
              : 'border-line-control bg-surface text-transparent hover:border-emerald-ink'
          )}
        >
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <div
          className={cn(
            'min-w-0 flex-1 space-y-0.5 sm:space-y-1',
            item.kind === 'custom' && !item.note && 'self-center'
          )}
        >
          <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[15.5px] font-extrabold leading-[1.18] tracking-tight text-ink">
            {item.kind !== 'custom' && item.productId ? (
              <Link
                to="/products/$productId"
                params={{ productId: item.productId }}
                draggable={false}
                className={cn(
                  'relative inline text-left hover:text-berry-deep after:absolute after:-inset-x-1 after:-inset-y-[13px] after:content-[""]',
                  item.checked && 'line-through text-ink-2'
                )}
              >
                <span className="break-words">{item.name}</span>
              </Link>
            ) : item.kind === 'custom' ? (
              <button
                type="button"
                onClick={() => onEditCustom(item)}
                className={cn(
                  'relative inline-flex w-fit min-w-[44px] items-center gap-1.5 text-left hover:text-berry-deep after:absolute after:-inset-x-1 after:-inset-y-[13px] after:content-[""]',
                  item.checked && 'line-through text-ink-2'
                )}
              >
                <span className="break-words">{item.name}</span>
                <Edit3 className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden="true" />
              </button>
            ) : (
              <p className="break-words">{item.name}</p>
            )}
            {item.kind !== 'custom' && item.sizeLabel ? (
              <span className="whitespace-nowrap text-xs font-medium text-ink-3">
                {item.sizeLabel}
              </span>
            ) : null}
          </div>

          {item.kind !== 'custom' ? (
            <>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
                <PriceDisplay
                  amount={
                    isNonCurrent
                      ? item.lastSeenPrice
                      : item.status === 'current'
                        ? lineResult?.lineSubtotalIdr
                        : null
                  }
                  locale={locale}
                  size="lg"
                  muted={isNonCurrent || item.checked || isExcludedMemberOnly || isPwpMinSpendUnmet}
                />
              </div>
              {isNonCurrent ||
              memberChip ||
              multiBuyChip ||
              pwpChip ||
              maxBuyChip ||
              isExcludedMemberOnly ||
              pwpMinSpendWarning ||
              overflowWarning ||
              shortfallWarning ||
              unreachableBundleWarning ? (
                <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
                  {/* Info chips follow the product-card contract: Member →
                      Beli N → PWP/Maks N; warnings follow after them. */}
                  {memberChip}
                  {multiBuyChip}
                  {pwpChip}
                  {maxBuyChip}
                  {isExcludedMemberOnly ? (
                    <span className={WARNING_TEXT_CLASS}>
                      {t('shopping.memberNotIncluded')}
                      <InfoHint detail={t('shopping.memberNotIncludedHint')} />
                    </span>
                  ) : null}
                  {pwpMinSpendWarning}
                  {statusLabel}
                  {overflowWarning}
                  {shortfallWarning}
                  {unreachableBundleWarning}
                </div>
              ) : null}
            </>
          ) : null}

          {item.note ? <p className="text-xs font-medium text-ink-2">{item.note}</p> : null}
        </div>

        <div className="flex max-w-full items-center justify-end self-center">
          <div
            ref={quantityGroupRef}
            role="group"
            aria-label={`${t('shopping.quantityLabel')} ${quantityWithUnit}`}
            className="inline-flex max-w-full items-center rounded-xl border border-line-control bg-surface"
          >
            <button
              type="button"
              disabled={item.quantity <= 1}
              onClick={() => onStepQuantity(item, -1)}
              aria-label={`${t('shopping.decreaseQty')} ${item.name}`}
              className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-l-xl text-ink hover:bg-surface-2 disabled:opacity-40 after:absolute after:-inset-1.5 after:content-['']"
            >
              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <span
              aria-hidden="true"
              className="min-w-[1.5rem] break-words text-center tabular-nums text-xs font-extrabold leading-none text-ink"
            >
              {quantityText}
            </span>
            <button
              type="button"
              onClick={() => onStepQuantity(item, 1)}
              aria-label={`${t('shopping.increaseQty')} ${item.name}`}
              className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-r-xl text-ink hover:bg-surface-2 after:absolute after:-inset-1.5 after:content-['']"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <SwipeDeleteAction
        revealWidth={swipeRevealWidth}
        reveal={swipe.reveal}
        swipeOpen={swipe.swipeOpen}
        dragging={swipe.dragReveal !== null}
        groupLabel={t('shopping.swipeActionsLabel')}
        deleteLabel={`${t('common.delete')} ${item.name}`}
        onDelete={() => {
          swipe.closeSwipe()
          onDeleteItem(item)
        }}
        onFocusOpen={() => swipe.setSwipeOpen(true)}
      />
    </li>
  )
}
