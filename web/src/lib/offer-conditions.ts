import type { PublicOfferDto } from '../fixtures/catalog-fixtures'

export type OfferBundleBasis = 'bundle-total' | 'per-unit' | 'unknown'

export interface OfferConditionFacts {
  /** null when multiBuyQuantity is null or < 2. */
  bundle: { quantity: number; basis: OfferBundleBasis } | null
  memberRequired: boolean
  quantityLimit: number | null
}

export type OfferConditionChip =
  | { kind: 'member-only' } // Khusus member     → truth.memberOnly         (existing)
  | { kind: 'bundle'; quantity: number } // Beli N            → home.multiBuyChip        (existing)
  | { kind: 'min-buy'; quantity: number } // Min. beli N       → home.multiBuyMinChip     (existing)
  | { kind: 'limit'; limit: number } // Maks 5            → truth.quantityLimitShort (existing)

/**
 * Derives the condition facts for an offer: bundle basis, member gating and
 * the per-transaction quantity limit. Per-unit pricing stays on the product
 * page (`ConditionBadges`); cards show the bundle condition without it
 * (owner decision 2026-12-30).
 */
export function deriveOfferConditionFacts(
  offer: Pick<
    PublicOfferDto,
    'multiBuyQuantity' | 'multiBuyTotal' | 'quantityLimit' | 'memberRequired'
  >
): OfferConditionFacts {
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
    quantityLimit: offer.quantityLimit ?? null,
  }
}

/**
 * Fixed-order condition chips, identical on every card surface: member first
 * (`Khusus member` for non-members — the inline `Member` tag renders before
 * these chips), then `Beli N` / `Min. beli N`, then `Maks N` (no dot, no
 * unit — owner refinement 2026-12-30). There is no surface opt-out: Home,
 * Promo, brochure cards, Favorit rows and the Belanja picker share this one
 * contract (owner decision 2026-12-30, replacing the Favorit-only
 * `showQuantityLimit` opt-in from #1121 and the per-unit text from #1132).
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

  if (facts.quantityLimit !== null && facts.quantityLimit >= 1) {
    chips.push({ kind: 'limit', limit: facts.quantityLimit })
  }

  return chips
}
