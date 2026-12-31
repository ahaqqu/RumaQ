import type { PublicOfferDto } from '../fixtures/catalog-fixtures'

export type OfferBundleBasis = 'bundle-total' | 'per-unit' | 'unknown'

export interface OfferConditionFacts {
  /** null when multiBuyQuantity is null or < 2. */
  bundle: { quantity: number; basis: OfferBundleBasis } | null
  memberRequired: boolean
  quantityLimit: number | null
  /** Non-null marks a PWP/Tebus Murah offer; the numeric minimum is page-only detail. */
  pwpMinSpendIdr: number | null
}

/**
 * Offer fields that feed the shared card condition contract. Brochure cards
 * pass their full offer through this type, so a new condition field reaches
 * every card surface without a second chip list.
 */
export type OfferConditionFields = Pick<
  PublicOfferDto,
  'multiBuyQuantity' | 'multiBuyTotal' | 'quantityLimit' | 'memberRequired' | 'pwpMinSpendIdr'
>

export type OfferConditionChip =
  | { kind: 'member-only' } // Khusus member     → truth.memberOnly         (existing)
  | { kind: 'bundle'; quantity: number } // Beli N            → home.multiBuyChip        (existing)
  | { kind: 'min-buy'; quantity: number } // Min beli N        → home.multiBuyMinChip     (existing)
  | { kind: 'pwp' } // PWP               → truth.pwpBadgeShort
  | { kind: 'limit'; limit: number } // Maks 5            → truth.quantityLimitShort (existing)

/** Non-null means PWP; 0 means PWP without a known minimum spend. */
export function isPwpOffer(pwpMinSpendIdr: number | null | undefined): pwpMinSpendIdr is number {
  return pwpMinSpendIdr !== null && pwpMinSpendIdr !== undefined
}

/** Only positive limits are renderable per-transaction caps. */
export function hasQuantityLimit(
  quantityLimit: number | null | undefined
): quantityLimit is number {
  return quantityLimit !== null && quantityLimit !== undefined && quantityLimit >= 1
}

/**
 * Derives the condition facts for an offer: bundle basis, member gating, the
 * per-transaction quantity limit and PWP presence. PWP minimum/maximum detail
 * stays on the product page (`ConditionBadges`); cards show a compact PWP chip
 * instead of the PWP maximum (owner refinement 2026-12-30).
 */
export function deriveOfferConditionFacts(offer: OfferConditionFields): OfferConditionFacts {
  const quantity = offer.multiBuyQuantity
  const bundle =
    quantity !== null && quantity >= 2
      ? {
          quantity,
          basis:
            offer.multiBuyTotal === true
              ? ('bundle-total' as const)
              : offer.multiBuyTotal === false
                ? ('per-unit' as const)
                : ('unknown' as const),
        }
      : null

  return {
    bundle,
    memberRequired: offer.memberRequired,
    quantityLimit: offer.quantityLimit,
    pwpMinSpendIdr: offer.pwpMinSpendIdr,
  }
}

/**
 * Fixed-order condition chips, identical on every card surface: member first
 * (`Khusus member` for non-members — the inline `Member` tag renders before
 * these chips), then `Beli N` / `Min beli N`, then either `PWP` or `Maks N`
 * (no dot, no unit — owner refinement 2026-12-30). PWP offers replace `Maks N`
 * with the `PWP` chip because the numeric maximum belongs in product details;
 * all other card surfaces keep the `Maks N` chip. Home, Promo, brochure cards,
 * Favorit rows and the Belanja picker share this one contract (owner decision
 * 2026-12-30, replacing the Favorit-only `showQuantityLimit` opt-in from
 * #1121 and the per-unit text from #1132).
 */
export function deriveOfferConditionChips(
  facts: OfferConditionFacts,
  options: { isMember: boolean }
): OfferConditionChip[] {
  const chips: OfferConditionChip[] = []

  if (facts.memberRequired && !options.isMember) {
    chips.push({ kind: 'member-only' })
  }

  if (facts.bundle) {
    if (facts.bundle.basis === 'per-unit') {
      chips.push({ kind: 'min-buy', quantity: facts.bundle.quantity })
    } else {
      chips.push({ kind: 'bundle', quantity: facts.bundle.quantity })
    }
  }

  if (isPwpOffer(facts.pwpMinSpendIdr)) {
    chips.push({ kind: 'pwp' })
  } else if (hasQuantityLimit(facts.quantityLimit)) {
    chips.push({ kind: 'limit', limit: facts.quantityLimit })
  }

  return chips
}
