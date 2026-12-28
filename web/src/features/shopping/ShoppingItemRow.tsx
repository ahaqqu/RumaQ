import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Link } from '@tanstack/react-router'
import { Check, Edit3, Minus, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { InfoHint } from '../../components/InfoHint'
import { PriceDisplay } from '../../components/PriceDisplay'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import {
  computeMultiBuyPricing,
  formatIdr,
  type ShoppingSummaryLineResult,
} from '../../lib/truth-formatters'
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

const SWIPE_REVEAL_WIDTH = 84

interface SwipeGesture {
  pointerId: number
  startX: number
  startY: number
  startOpen: boolean
  horizontal: boolean
}

function clampReveal(value: number) {
  return Math.max(0, Math.min(SWIPE_REVEAL_WIDTH, value))
}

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
  const [swipeOpen, setSwipeOpen] = useState(false)
  const [dragReveal, setDragReveal] = useState<number | null>(null)
  const rowRef = useRef<HTMLLIElement>(null)
  const gestureRef = useRef<SwipeGesture | null>(null)
  const suppressClickRef = useRef(false)

  useEffect(() => {
    if (!swipeOpen) {
      return
    }
    const handleOutsidePointer = (event: PointerEvent) => {
      if (rowRef.current && !rowRef.current.contains(event.target as Node)) {
        setSwipeOpen(false)
      }
    }
    document.addEventListener('pointerdown', handleOutsidePointer)
    return () => document.removeEventListener('pointerdown', handleOutsidePointer)
  }, [swipeOpen])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return
    }
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startOpen: swipeOpen,
      horizontal: false,
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return
    }
    const dx = event.clientX - gesture.startX
    const dy = event.clientY - gesture.startY

    if (!gesture.horizontal) {
      if (Math.abs(dx) < 10 || Math.abs(dy) > Math.abs(dx) * 1.2) {
        if (Math.abs(dy) > 10) {
          gestureRef.current = null
          setDragReveal(null)
        }
        return
      }
      gesture.horizontal = true
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // Pointer capture is best-effort; the swipe still resolves on pointerup.
      }
    }

    const base = gesture.startOpen ? SWIPE_REVEAL_WIDTH : 0
    setDragReveal(clampReveal(base - dx))
  }

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return
    }
    const dx = event.clientX - gesture.startX
    const dy = event.clientY - gesture.startY
    const isHorizontalSwipe =
      gesture.horizontal || (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy) * 1.2)

    gestureRef.current = null
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // Ignore browsers that drop capture automatically.
    }

    if (!isHorizontalSwipe) {
      setDragReveal(null)
      return
    }

    const base = gesture.startOpen ? SWIPE_REVEAL_WIDTH : 0
    const endReveal = clampReveal(base - dx)
    setSwipeOpen(endReveal >= SWIPE_REVEAL_WIDTH * 0.4)
    setDragReveal(null)
    suppressClickRef.current = true
    window.setTimeout(() => {
      suppressClickRef.current = false
    }, 50)
  }

  const handlePointerCancel = () => {
    gestureRef.current = null
    setDragReveal(null)
  }

  const handleClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (swipeOpen) {
      // A tap on the row closes the revealed actions instead of activating the
      // item link/stepper underneath.
      event.preventDefault()
      event.stopPropagation()
      setSwipeOpen(false)
    }
  }

  const reveal = dragReveal ?? (swipeOpen ? SWIPE_REVEAL_WIDTH : 0)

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
      ref={rowRef}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && swipeOpen) {
          setSwipeOpen(false)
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
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={handlePointerCancel}
        onClickCapture={handleClickCapture}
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
          <div className="text-[15.5px] font-extrabold leading-[1.18] tracking-tight text-ink">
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
              <span className="ml-1.5 whitespace-nowrap text-xs font-medium text-ink-3">
                {item.sizeLabel}
              </span>
            ) : null}
          </div>

          {item.kind !== 'custom' ? (
            <>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
                {isNonCurrent ? (
                  <>
                    {item.lastSeenPrice ? (
                      <PriceDisplay amount={item.lastSeenPrice} locale={locale} size="lg" muted />
                    ) : (
                      <span className="text-sm font-semibold text-ink-2">
                        {t('common.priceUnavailable')}
                      </span>
                    )}
                    {item.status === 'expired' ? (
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
                    )}
                  </>
                ) : item.status === 'current' ? (
                  <>
                    {lineResult?.lineSubtotalIdr ? (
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
                    )}
                    {item.memberRequired ? (
                      <span className="rounded-full bg-berry-soft px-2 py-0.5 font-bold text-berry-deep">
                        {t('truth.memberOnly')}
                      </span>
                    ) : null}
                    {multiBuy && item.multiBuyQuantity ? (
                      <span className="rounded-full border border-a1-gold-line-soft bg-surface-2 px-2 py-0.5 font-bold text-ink-2">
                        {t('truth.multiBuy', {
                          qty: item.multiBuyQuantity,
                          total: `Rp ${formatIdr(multiBuy.bundleTotalIdr, locale)}`,
                        })}
                      </span>
                    ) : null}
                    {lineResult && lineResult.limitOverflowQuantity > 0 && item.quantityLimit ? (
                      <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-warn-ink">
                        <span>
                          {t('truth.quantityOverflowShort', {
                            limit: item.quantityLimit,
                            unit: item.unitLabel ?? 'pcs',
                          })}
                        </span>
                        <InfoHint
                          detail={t('truth.quantityOverflow', {
                            over: lineResult.limitOverflowQuantity,
                            unit: item.unitLabel ?? 'pcs',
                          })}
                        />
                      </span>
                    ) : null}
                    {lineResult &&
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
                        <InfoHint detail={t('truth.multiBuyShortfallDetail')} />
                      </span>
                    ) : null}
                  </>
                ) : (
                  <span className="text-sm font-semibold text-ink-2">
                    {t('common.priceUnavailable')}
                  </span>
                )}
              </div>
            </>
          ) : null}

          {item.note ? <p className="text-xs font-medium text-ink-2">{item.note}</p> : null}
        </div>

        <div className="flex max-w-full items-center justify-end self-center">
          <div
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

      <div
        role="group"
        aria-label={t('shopping.swipeActionsLabel')}
        data-swipe-actions
        className={cn(
          'absolute inset-y-0 right-0 z-10 flex w-[84px] overflow-hidden',
          dragReveal === null && 'transition-transform duration-200 ease-out',
          !swipeOpen && dragReveal === null && 'pointer-events-none'
        )}
        style={{ transform: `translateX(${SWIPE_REVEAL_WIDTH - reveal}px)` }}
        onFocus={() => setSwipeOpen(true)}
      >
        <button
          type="button"
          onClick={() => {
            setSwipeOpen(false)
            onDeleteItem(item)
          }}
          aria-label={`${t('common.delete')} ${item.name}`}
          className="flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 bg-berry-soft px-1 text-xs font-bold leading-none text-berry-deep transition-colors hover:bg-berry-soft/80"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          <span>{t('common.delete')}</span>
        </button>
      </div>
    </li>
  )
}
