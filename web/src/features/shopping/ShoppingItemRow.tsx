import { useEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Check, Edit3, Minus, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { InfoHint } from '../../components/InfoHint'
import { PriceDisplay } from '../../components/PriceDisplay'
import { SwipeDeleteAction } from '../../components/SwipeDeleteAction'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import {
  computeMultiBuyPricing,
  formatIdr,
  type ShoppingSummaryLineResult,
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

  const trimmedUnit = item.unitLabel?.trim() || null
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
                {isNonCurrent ? (
                  item.lastSeenPrice ? (
                    <PriceDisplay amount={item.lastSeenPrice} locale={locale} size="lg" muted />
                  ) : (
                    <span className="text-sm font-semibold text-ink-2">
                      {t('common.priceUnavailable')}
                    </span>
                  )
                ) : item.status === 'current' ? (
                  lineResult?.lineSubtotalIdr ? (
                    <PriceDisplay
                      amount={lineResult.lineSubtotalIdr}
                      locale={locale}
                      size="lg"
                      muted={item.checked}
                    />
                  ) : (
                    <span className="text-sm font-semibold text-ink-2">
                      {t('common.priceUnavailable')}
                    </span>
                  )
                ) : (
                  <span className="text-sm font-semibold text-ink-2">
                    {t('common.priceUnavailable')}
                  </span>
                )}
              </div>
              {isNonCurrent ||
              (item.status === 'current' &&
                (Boolean(multiBuy && item.multiBuyQuantity) ||
                  item.memberRequired ||
                  Boolean(
                    lineResult && lineResult.limitOverflowQuantity > 0 && item.quantityLimit
                  ) ||
                  Boolean(
                    lineResult && lineResult.multiBuyUnpricedQuantity > 0 && item.multiBuyQuantity
                  ))) ? (
                <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
                  {item.status === 'current' && multiBuy && item.multiBuyQuantity ? (
                    <span className="rounded-full border border-a1-gold-line-soft bg-surface-2 px-2 py-0.5 font-bold text-ink-2">
                      {t('truth.multiBuy', {
                        qty: item.multiBuyQuantity,
                        total: `Rp ${formatIdr(multiBuy.bundleTotalIdr, locale)}`,
                      })}
                    </span>
                  ) : null}
                  {item.status === 'current' && item.memberRequired ? (
                    <span className="rounded-full bg-berry-soft px-2 py-0.5 text-xs font-bold text-berry-deep">
                      {t('truth.memberOnly')}
                    </span>
                  ) : null}
                  {isNonCurrent ? (
                    item.status === 'expired' ? (
                      <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-warn-ink">
                        <span>{t('states.expired.shoppingBadge')}</span>
                        <InfoHint detail={t('shopping.hintExpired')} />
                      </span>
                    ) : item.status === 'withdrawn' ? (
                      <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-danger">
                        <span>{t('states.withdrawn.shoppingBadge')}</span>
                        <InfoHint detail={t('shopping.hintWithdrawn')} />
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-warn-ink">
                        <span>{t('states.stale.badge')}</span>
                        <InfoHint detail={t('shopping.hintStale')} />
                      </span>
                    )
                  ) : null}
                  {item.status === 'current' &&
                  lineResult &&
                  lineResult.limitOverflowQuantity > 0 &&
                  item.quantityLimit ? (
                    <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-warn-ink">
                      <span>
                        {t('truth.quantityOverflowShort', {
                          limit: item.quantityLimit,
                          unit: item.unitLabel ?? 'pcs',
                        })}
                      </span>
                      <InfoHint
                        detail={
                          lineResult.pricedQuantity >= item.quantityLimit
                            ? t('truth.quantityOverflow', {
                                quantity: item.quantity,
                                limit: item.quantityLimit,
                                over: lineResult.limitOverflowQuantity,
                                unit: item.unitLabel ?? 'pcs',
                              })
                            : lineResult.pricedQuantity > 0
                              ? t('truth.quantityOverflowPartial', {
                                  quantity: item.quantity,
                                  limit: item.quantityLimit,
                                  pricedQuantity: lineResult.pricedQuantity,
                                  over: lineResult.limitOverflowQuantity,
                                  unit: item.unitLabel ?? 'pcs',
                                })
                              : t('truth.quantityOverflowUnpriced', {
                                  quantity: item.quantity,
                                  limit: item.quantityLimit,
                                  over: lineResult.limitOverflowQuantity,
                                  unit: item.unitLabel ?? 'pcs',
                                })
                        }
                      />
                    </span>
                  ) : null}
                  {item.status === 'current' &&
                  lineResult &&
                  lineResult.multiBuyUnpricedQuantity > 0 &&
                  item.multiBuyQuantity ? (
                    <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-warn-ink">
                      <span>
                        {t('truth.multiBuyShortfallShort', {
                          over: lineResult.multiBuyUnpricedQuantity,
                          unit: item.unitLabel ?? 'pcs',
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
                                unit: item.unitLabel ?? 'pcs',
                              })
                            : t('truth.multiBuyShortfallDetailNone', {
                                quantity: item.quantity,
                                qty: item.multiBuyQuantity,
                                over: lineResult.multiBuyUnpricedQuantity,
                                unit: item.unitLabel ?? 'pcs',
                              })
                        }
                      />
                    </span>
                  ) : null}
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
              className="min-w-[1.5rem] break-words text-center tabular-nums text-[11px] font-extrabold leading-none text-ink"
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
