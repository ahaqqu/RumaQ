import {
  AlertOctagon,
  CalendarOff,
  CheckCircle2,
  Clock,
  Flame,
  Minus,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  ShoppingBasket,
  Trash2,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/cn'
import type { PantryItemDto } from '../../lib/pantry-queries'
import { formatUnitLabel } from '../../lib/truth-formatters'
import { formatCategorySlugLabel, formatPantryQuantity } from './pantry-utils'

export interface PantryExpiryBadgeProps {
  expiryStatus: PantryItemDto['expiryStatus']
  daysUntilExpiry: number | null
}

/**
 * Locked Owner Decision P3 = B: two-tier WIB expiry urgency badge with
 * WCAG 2.2 AA non-color cues (distinct icon + explicit text label + semantic color).
 */
export function PantryExpiryBadge({ expiryStatus, daysUntilExpiry }: PantryExpiryBadgeProps) {
  const { t } = useTranslation()

  if (expiryStatus === 'expired') {
    const count = Math.abs(daysUntilExpiry ?? 1)
    return (
      <span
        data-expiry-status="expired"
        className="inline-flex min-h-[26px] items-center gap-1 rounded-full border border-danger/35 bg-danger-soft px-2.5 py-0.5 text-xs font-extrabold tabular-nums text-danger"
      >
        <AlertOctagon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{t('pantry.expiry.expiredDaysAgo', { count })}</span>
      </span>
    )
  }

  if (expiryStatus === 'expiring_urgent') {
    const days = Math.max(0, daysUntilExpiry ?? 0)
    return (
      <span
        data-expiry-status="expiring_urgent"
        className="inline-flex min-h-[26px] items-center gap-1 rounded-full border border-warn-ink/50 bg-[#ffedd5] px-2.5 py-0.5 text-xs font-extrabold tabular-nums text-warn-ink"
      >
        <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          {days === 0
            ? t('pantry.expiry.urgentToday')
            : t('pantry.expiry.urgentDaysLeft', { count: days })}
        </span>
      </span>
    )
  }

  if (expiryStatus === 'expiring_soon') {
    const days = Math.max(0, daysUntilExpiry ?? 4)
    return (
      <span
        data-expiry-status="expiring_soon"
        className="inline-flex min-h-[26px] items-center gap-1 rounded-full border border-gold-ink/40 bg-gold-soft px-2.5 py-0.5 text-xs font-bold tabular-nums text-gold-ink"
      >
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{t('pantry.expiry.soonDaysLeft', { count: days })}</span>
      </span>
    )
  }

  if (expiryStatus === 'safe') {
    const days = Math.max(8, daysUntilExpiry ?? 8)
    return (
      <span
        data-expiry-status="safe"
        className="inline-flex min-h-[26px] items-center gap-1 rounded-full border border-emerald-ink/30 bg-emerald-soft px-2.5 py-0.5 text-xs font-bold tabular-nums text-emerald-ink"
      >
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{t('pantry.expiry.safeDaysLeft', { count: days })}</span>
      </span>
    )
  }

  return (
    <span
      data-expiry-status="undated"
      className="inline-flex min-h-[26px] items-center gap-1 rounded-full border border-line-2 bg-surface-2 px-2.5 py-0.5 text-xs font-semibold text-ink-2"
    >
      <CalendarOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{t('pantry.expiry.undated')}</span>
    </span>
  )
}

export interface PantryItemRowProps {
  item: PantryItemDto
  locale: 'id' | 'en'
  busy: boolean
  shoppingBusy: boolean
  onStepDown: (item: PantryItemDto) => void
  onStepUp: (item: PantryItemDto) => void
  onMarkConsumed: (item: PantryItemDto) => void
  onRestock: (item: PantryItemDto) => void
  onAddToShopping: (item: PantryItemDto) => void
  onEdit: (item: PantryItemDto) => void
  onDelete: (item: PantryItemDto) => void
}

export function PantryItemRow({
  item,
  locale,
  busy,
  shoppingBusy,
  onStepDown,
  onStepUp,
  onMarkConsumed,
  onRestock,
  onAddToShopping,
  onEdit,
  onDelete,
}: PantryItemRowProps) {
  const { t } = useTranslation()
  const isConsumed = item.status === 'consumed'
  const categoryLabel = item.categorySlug ? formatCategorySlugLabel(item.categorySlug) : null

  return (
    <li
      data-testid={`pantry-item-${item.id}`}
      className={cn(
        'a1-panel space-y-3 rounded-2xl p-4 text-ink transition-opacity',
        isConsumed && 'opacity-90'
      )}
    >
      <div className="flex items-start gap-3">
        {item.product?.image?.url ? (
          <img
            src={item.product.image.url}
            alt={item.product.name}
            className="h-12 w-12 shrink-0 rounded-xl border border-a1-gold-line-soft bg-surface-2 object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-a1-gold-line-soft bg-surface-2 text-ink-3"
          >
            <Package className="h-5 w-5" />
          </span>
        )}

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              className={cn(
                'min-w-0 wrap-break-word font-sans text-[15.5px] font-extrabold leading-snug text-ink',
                isConsumed && 'line-through decoration-ink-3'
              )}
            >
              {item.name}
            </h2>
            {isConsumed ? (
              <span className="inline-flex items-center rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-bold text-ink-2">
                {t('pantry.card.consumedLabel')}
              </span>
            ) : (
              <PantryExpiryBadge
                expiryStatus={item.expiryStatus}
                daysUntilExpiry={item.daysUntilExpiry}
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-ink-2">
            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-ink">
              {t(`pantry.locations.${item.storageLocation}`)}
            </span>
            {categoryLabel ? (
              <span className="rounded-full border border-line-2 bg-surface px-2 py-0.5 text-ink-2">
                {categoryLabel}
              </span>
            ) : null}
            {item.productId ? (
              <span className="rounded-full bg-berry-soft px-2 py-0.5 text-berry-deep">
                {t('pantry.card.catalogBadge')}
              </span>
            ) : null}
            {item.expiresOn && !isConsumed ? (
              <span className="tabular-nums text-ink-2">
                {t('pantry.expiry.dateLabel', { date: item.expiresOn })}
              </span>
            ) : null}
          </div>

          {item.note ? (
            <p className="wrap-break-word text-xs font-medium text-ink-2">{item.note}</p>
          ) : null}
        </div>
      </div>

      {/* Quantity steppers / status toggle row */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-a1-gold-line-soft pt-3">
        {isConsumed ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onRestock(item)}
            className="a1-gold-cta inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-extrabold text-a1-espresso disabled:opacity-50"
          >
            <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('pantry.card.restock')}</span>
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-xl border border-line-2 bg-surface">
              <button
                type="button"
                disabled={busy}
                onClick={() => onStepDown(item)}
                aria-label={t('pantry.card.decreaseQty', { name: item.name })}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-l-xl text-ink hover:bg-surface-2 disabled:opacity-50"
              >
                <Minus className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="min-w-[44px] px-2 text-center text-sm font-extrabold tabular-nums text-ink">
                {formatPantryQuantity(item.quantity, locale)}
                {formatUnitLabel(item.unitLabel, locale) ? (
                  <span className="ml-1 text-xs font-semibold text-ink-2">
                    {formatUnitLabel(item.unitLabel, locale)}
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => onStepUp(item)}
                aria-label={t('pantry.card.increaseQty', { name: item.name })}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-r-xl text-ink hover:bg-surface-2 disabled:opacity-50"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => onMarkConsumed(item)}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
            >
              {t('pantry.card.markConsumed')}
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={shoppingBusy}
            onClick={() => onAddToShopping(item)}
            className={cn(
              'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold disabled:opacity-50',
              isConsumed || item.expiryStatus === 'expired'
                ? 'border-a1-gold-line-strong bg-gold-soft text-gold-ink hover:bg-gold-soft/80'
                : 'border-line-control bg-surface text-ink hover:bg-surface-2'
            )}
          >
            <ShoppingBasket className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('pantry.card.addToShopping')}</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => onEdit(item)}
            aria-label={t('pantry.card.editAria', { name: item.name })}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2 disabled:opacity-50"
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => onDelete(item)}
            aria-label={t('pantry.card.deleteAria', { name: item.name })}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-danger/25 bg-danger-soft text-danger hover:bg-danger-soft/80 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </li>
  )
}
