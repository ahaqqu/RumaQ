import { Link } from '@tanstack/react-router'
import { AlertTriangle, Archive, Ban, Check, Edit3, Minus, Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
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
      className={cn(
        'flex flex-col gap-3 py-3 transition-colors sm:flex-row sm:items-center sm:justify-between',
        item.checked && 'rounded-xl bg-surface-2/80 px-3 opacity-80'
      )}
    >
      <div className="min-w-0 flex-1 space-y-1">
        {item.kind !== 'custom' && item.productId ? (
          <Link
            to="/products/$productId"
            params={{ productId: item.productId }}
            className={cn(
              'inline-flex min-h-[44px] items-center font-bold text-ink hover:text-berry-deep',
              item.checked && 'line-through text-ink-2'
            )}
          >
            <span>{item.name}</span>
          </Link>
        ) : item.kind === 'custom' ? (
          <button
            type="button"
            onClick={() => onEditCustom(item)}
            className={cn(
              'inline-flex min-h-[44px] items-center gap-1.5 text-left font-bold text-ink hover:text-berry-deep',
              item.checked && 'line-through text-ink-2'
            )}
          >
            <span>{item.name}</span>
            <Edit3 className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden="true" />
          </button>
        ) : (
          <p className={cn('font-bold text-ink', item.checked && 'line-through text-ink-2')}>
            {item.name}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {item.sizeLabel ? <span className="font-medium text-ink-3">{item.sizeLabel}</span> : null}

          {item.kind === 'custom' ? (
            <span className="font-semibold text-ink-3">{t('common.priceUnavailable')}</span>
          ) : isNonCurrent ? (
            <>
              {item.lastSeenPrice ? (
                <PriceDisplay amount={item.lastSeenPrice} locale={locale} size="sm" muted />
              ) : (
                <span className="font-semibold text-ink-3">{t('common.priceUnavailable')}</span>
              )}
              {item.status === 'expired' ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2.5 py-0.5 font-bold text-warn-ink">
                  <Archive className="h-3 w-3" aria-hidden="true" />
                  <span>{t('states.expired.shoppingBadge')}</span>
                </span>
              ) : item.status === 'withdrawn' ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-danger-soft px-2.5 py-0.5 font-bold text-danger">
                  <Ban className="h-3 w-3" aria-hidden="true" />
                  <span>{t('states.withdrawn.shoppingBadge')}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2.5 py-0.5 font-bold text-warn-ink">
                  <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                  <span>{t('states.stale.badge')}</span>
                </span>
              )}
            </>
          ) : item.status === 'current' ? (
            <>
              {lineResult?.lineSubtotalIdr ? (
                <PriceDisplay
                  amount={lineResult.lineSubtotalIdr}
                  locale={locale}
                  size="sm"
                  muted={item.checked}
                />
              ) : (
                <span className="font-semibold text-ink-3">{t('common.priceUnavailable')}</span>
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
              {item.quantityLimit ? (
                <span className="rounded-full bg-warn-soft px-2 py-0.5 font-bold text-warn-ink">
                  {t('truth.quantityLimit', {
                    limit: item.quantityLimit,
                    unit: item.unitLabel ?? 'pcs',
                  })}
                </span>
              ) : null}
            </>
          ) : (
            <span className="font-semibold text-ink-3">{t('common.priceUnavailable')}</span>
          )}
        </div>

        {lineResult && item.status === 'current' && item.kind !== 'custom' ? (
          <>
            {lineResult.limitOverflowQuantity > 0 ? (
              <p className="text-xs font-semibold text-warn-ink">
                {t('truth.quantityOverflow', {
                  over: lineResult.limitOverflowQuantity,
                  unit: item.unitLabel ?? 'pcs',
                })}
              </p>
            ) : null}
            {lineResult.multiBuyUnpricedQuantity > 0 && item.multiBuyQuantity ? (
              <p className="text-xs font-semibold text-warn-ink">
                {t('truth.multiBuyShortfall', {
                  over: lineResult.multiBuyUnpricedQuantity,
                  unit: item.unitLabel ?? 'pcs',
                  qty: item.multiBuyQuantity,
                })}
              </p>
            ) : null}
          </>
        ) : null}

        {item.note ? <p className="text-xs font-medium text-ink-2">{item.note}</p> : null}
      </div>

      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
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
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-l-xl text-ink hover:bg-surface-2 disabled:opacity-40"
          >
            <Minus className="h-4 w-4" aria-hidden="true" />
          </button>
          <span
            aria-hidden="true"
            className="min-w-[2.25rem] break-words text-center tabular-nums text-sm font-extrabold text-ink"
          >
            {quantityText}
          </span>
          <button
            type="button"
            onClick={() => onStepQuantity(item, 1)}
            aria-label={`${t('shopping.increaseQty')} ${item.name}`}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-r-xl text-ink hover:bg-surface-2"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => onDeleteItem(item)}
          aria-label={`${t('common.delete')} ${item.name}`}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink-2 hover:border-berry/40 hover:bg-berry-soft hover:text-berry-deep"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          aria-pressed={item.checked}
          aria-label={`${item.checked ? t('shopping.markUnchecked') : t('shopping.markChecked')} ${item.name}`}
          onClick={() => onToggleChecked(item)}
          className={cn(
            'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border-2 transition-colors',
            item.checked
              ? 'border-emerald-ink bg-emerald-ink text-white'
              : 'border-line-control bg-surface text-transparent hover:border-emerald-ink'
          )}
        >
          <Check className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </li>
  )
}
