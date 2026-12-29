import type { PublicOfferDto } from '../fixtures/catalog-fixtures'
import { computeMultiBuyPricing } from './truth-formatters'

export type OfferBundleBasis = 'bundle-total' | 'per-unit' | 'unknown'

export interface OfferConditionFacts {
  /** null when multiBuyQuantity is null or < 2. */
  bundle: { quantity: number; basis: OfferBundleBasis } | null
  /** Per-unit amount for a bundle-total offer, derived from the DISPLAYED amount. */
  perUnitAmount: string | null
  memberRequired: boolean
  quantityLimit: number | null
  /** Beli N exceeds the per-transaction limit: the promo cannot be reached (#1127). */
  unreachableBundle: boolean
}

export type OfferConditionChip =
  | { kind: 'bundle'; quantity: number } // Beli N            → home.multiBuyChip        (existing)
  | { kind: 'min-buy'; quantity: number } // Min. beli N       → home.multiBuyMinChip     (new)
  | { kind: 'per-unit'; amount: string } // Rp 18.495/pcs     → home.perUnitSuffix + Spoken (new)
  | { kind: 'member-only' } // Khusus member     → truth.memberOnly         (existing)
  | { kind: 'limit'; limit: number } // Maks. 4 pcs       → truth.quantityLimitShort (new)

/**
 * Derives the condition facts for an offer from the amount the shopper actually
 * sees. Per-unit is honest: it is only computed for a known bundle total from a
 * displayed amount, and suppressed when Beli N exceeds the per-transaction limit.
 */
export function deriveOfferConditionFacts(
  offer: Pick<
    PublicOfferDto,
    'multiBuyQuantity' | 'multiBuyTotal' | 'quantityLimit' | 'memberRequired'
  >,
  displayedAmount: string | null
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
  const quantityLimit = offer.quantityLimit ?? null
  const unreachableBundle =
    quantity !== null && quantityLimit !== null && quantityLimit >= 1 && quantity > quantityLimit
  const perUnitAmount =
    bundle !== null &&
    bundle.basis === 'bundle-total' &&
    !unreachableBundle &&
    displayedAmount !== null
      ? (computeMultiBuyPricing(displayedAmount, bundle.quantity, true)?.perUnitIdr ?? null)
      : null

  return {
    bundle,
    perUnitAmount,
    memberRequired: offer.memberRequired,
    quantityLimit,
    unreachableBundle,
  }
}

/**
 * Fixed-order additive condition chips: Beli N + per-unit (or Min. beli N),
 * then Khusus member, then Maks. N when the surface opts in.
 */
export function deriveOfferConditionChips(
  facts: OfferConditionFacts,
  options: { isMember: boolean; includeQuantityLimit: boolean }
): OfferConditionChip[] {
  const chips: OfferConditionChip[] = []

  if (facts.bundle) {
    if (facts.bundle.basis === 'per-unit') {
      chips.push({ kind: 'min-buy', quantity: facts.bundle.quantity })
    } else {
      chips.push({ kind: 'bundle', quantity: facts.bundle.quantity })
      if (facts.perUnitAmount !== null && !facts.unreachableBundle) {
        chips.push({ kind: 'per-unit', amount: facts.perUnitAmount })
      }
    }
  }

  if (facts.memberRequired && !options.isMember) {
    chips.push({ kind: 'member-only' })
  }

  if (options.includeQuantityLimit && facts.quantityLimit !== null && facts.quantityLimit >= 1) {
    chips.push({ kind: 'limit', limit: facts.quantityLimit })
  }

  return chips
}
