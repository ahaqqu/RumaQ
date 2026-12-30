import { useTranslation } from 'react-i18next'
import type { OfferConditionChip as OfferConditionChipData } from '../lib/offer-conditions'
import { FACT_CHIP_CLASS } from './fact-chip'

export interface OfferConditionChipProps {
  chip: OfferConditionChipData
}

/**
 * One card condition chip: `Khusus member`, `Beli N`/`Min beli N`, `PWP`
 * or `Maks N` all reuse the quiet fact chip, in that fixed order on every
 * card surface (Member → Beli N → PWP/Maks, owner refinement 2026-12-30; the
 * inline `Member` tag renders before these chips). Per-unit pricing is never
 * shown as a chip; PWP minimum/maximum detail is a product-page concern
 * (`ConditionBadges`), never a card chip.
 */
export function OfferConditionChip({ chip }: OfferConditionChipProps) {
  const { t } = useTranslation()

  return (
    <span className={FACT_CHIP_CLASS} title={chip.kind === 'pwp' ? t('truth.pwpBadge') : undefined}>
      {chip.kind === 'bundle'
        ? t('home.multiBuyChip', { qty: chip.quantity })
        : chip.kind === 'min-buy'
          ? t('home.multiBuyMinChip', { qty: chip.quantity })
          : chip.kind === 'member-only'
            ? t('truth.memberOnly')
            : chip.kind === 'pwp'
              ? t('truth.pwpBadgeShort')
              : t('truth.quantityLimitShort', { limit: chip.limit })}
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
