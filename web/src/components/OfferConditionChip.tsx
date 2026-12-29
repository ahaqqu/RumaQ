import { useTranslation } from 'react-i18next'
import type { OfferConditionChip as OfferConditionChipData } from '../lib/offer-conditions'
import { FACT_CHIP_CLASS } from './fact-chip'
import { PriceDisplay } from './PriceDisplay'

export interface OfferConditionChipProps {
  chip: OfferConditionChipData
}

/**
 * One card condition chip: `Beli N`, `Min. beli N`, `Khusus member` and
 * `Maks. N` reuse the quiet fact chip; the per-unit is quiet 12px text right
 * after the bundle chip (small `Rp`, tabular, never berry and never in the
 * 88px price aside) with an `aria-hidden` visible suffix and an `sr-only`
 * spoken suffix ("per pcs" / "each").
 */
export function OfferConditionChip({ chip }: OfferConditionChipProps) {
  const { t } = useTranslation()

  if (chip.kind === 'per-unit') {
    return (
      <span
        data-testid="offer-per-unit"
        className="inline-flex flex-wrap items-baseline gap-x-0.5 text-xs font-semibold text-ink-2"
      >
        <PriceDisplay amount={chip.amount} size="sm" muted className="text-xs font-semibold" />
        <span aria-hidden="true">{t('home.perUnitSuffix')}</span>
        <span className="sr-only">{t('home.perUnitSpoken')}</span>
      </span>
    )
  }

  return (
    <span className={FACT_CHIP_CLASS}>
      {chip.kind === 'bundle'
        ? t('home.multiBuyChip', { qty: chip.quantity })
        : chip.kind === 'min-buy'
          ? t('home.multiBuyMinChip', { qty: chip.quantity })
          : chip.kind === 'member-only'
            ? t('truth.memberOnly')
            : t('truth.quantityLimitShort', { limit: chip.limit, unit: 'pcs' })}
    </span>
  )
}

export interface OfferConditionChipsProps {
  chips: readonly OfferConditionChipData[]
}

/** Renders derived condition chips in their fixed order. */
export function OfferConditionChips({ chips }: OfferConditionChipsProps) {
  return (
    <>
      {chips.map((chip) => (
        <OfferConditionChip key={chip.kind} chip={chip} />
      ))}
    </>
  )
}
