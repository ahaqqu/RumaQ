import { parseNumericAmount } from './truth-formatters'

export const SHOPPING_OTHER_STORE_KEY = '__other__'

/** Canonical store grouping key shared by summary math, store groups, and page chrome. */
export function shoppingStoreGroupKey(item: { storeName?: string | null }): string {
  return item.storeName?.trim() || SHOPPING_OTHER_STORE_KEY
}

export type ShoppingItemStatus =
  | 'current'
  | 'expired'
  | 'stale'
  | 'withdrawn'
  | 'hidden'
  | 'unknown'

export interface ShoppingSummaryInput {
  id: string
  name: string
  kind: 'offer' | 'product' | 'custom'
  quantity: number
  unitLabel?: string | null
  status: ShoppingItemStatus
  shelfAmount: string | null
  memberAmount: string | null
  memberRequired: boolean
  multiBuyQuantity: number | null
  multiBuyTotal: boolean | null
  quantityLimit: number | null
  /** Store grouping key; PWP minimum spend is evaluated per store (null = no store). */
  storeName?: string | null
  /** Non-null marks a PWP offer; 0 means PWP without a parsed minimum spend. */
  pwpMinSpendIdr?: number | null
}

export interface ShoppingOverflowWarning {
  itemId: string
  name: string
  quantity: number
  pricedQuantity: number
  overflowQuantity: number
  quantityLimit: number
  unitLabel: string | null
}

export interface ShoppingMultiBuyWarning {
  itemId: string
  name: string
  quantity: number
  pricedQuantity: number
  unpricedQuantity: number
  unitLabel: string | null
  bundleQuantity: number
}

/** A multi-buy bundle larger than the per-transaction limit can never be reached (#1126 R2). */
export interface ShoppingUnreachableBundleWarning {
  itemId: string
  name: string
  quantity: number
  unitLabel: string | null
  bundleQuantity: number
  quantityLimit: number
}

/** A PWP line whose store total has not reached the PWP minimum spend. */
export interface ShoppingPwpMinSpendWarning {
  itemId: string
  name: string
  quantity: number
  unitLabel: string | null
  pwpMinSpendIdr: number
  storeTotalIdr: string
  shortfallIdr: string
}

export type ShoppingLinePricedStatus =
  | 'included'
  | 'partially-priced'
  | 'unpriced'
  | 'excluded-member-only'
  | 'excluded-pwp'

export interface ShoppingSummaryLineResult {
  itemId: string
  lineSubtotalIdr: string | null
  pricedQuantity: number
  /** Total unpriced quantity: quantity-limit overflow plus multi-buy shortfall/remainder. */
  unpricedQuantity: number
  /** Quantity above the promotion's per-transaction quantity limit (#1167). */
  limitOverflowQuantity: number
  /** Quantity left outside a multi-buy bundle because the single-unit price is unknown (#1167). */
  multiBuyUnpricedQuantity: number
  /** True when the bundle exceeds the per-transaction limit, so no unit gets the promo price (#1126). */
  unreachableBundle: boolean
  /** True when the PWP minimum spend for its store has not been reached. */
  pwpMinSpendUnmet: boolean
  /** Eligible store total compared against `pwpMinSpendIdr`, null unless unmet. */
  pwpStoreTotalIdr: string | null
  /** Amount still needed to unlock the PWP price, null unless unmet. */
  pwpShortfallIdr: string | null
  usedMemberPrice: boolean
  /** Single owner of the line's treatment in the subtotal and notes (#1126 R1, #1133). */
  pricedStatus: ShoppingLinePricedStatus
}

export interface ShoppingSummaryResult {
  verifiedSubtotalIdr: string | null
  pricedItemCount: number
  /** Fully unpriced lines only (`pricedQuantity === 0`) (#1126 R1). */
  unpricedCount: number
  /** Lines with some priced quantity and some unpriced quantity from promo rules (#1126 R1). */
  partiallyPricedCount: number
  /** Included lines using a member-basis price (#1126 R1, re-scoped by #1133). */
  memberItemCount: number
  /** Member-only lines excluded from a Non-member total (#1133). */
  memberOnlyExcludedCount: number
  /** Sum of excluded member-only line subtotals, null when none (#1133). */
  memberOnlyExcludedTotalIdr: string | null
  /** Quantity-limit overflow only; multi-buy shortfalls live in `multiBuyWarnings` (#1167). */
  overflowWarnings: ShoppingOverflowWarning[]
  multiBuyWarnings: ShoppingMultiBuyWarning[]
  /** One dedicated warning replacing overflow and shortfall for unreachable bundles (#1126 R2). */
  unreachableBundleWarnings: ShoppingUnreachableBundleWarning[]
  /** PWP lines excluded from the subtotal until their store reaches the minimum spend. */
  pwpMinSpendWarnings: ShoppingPwpMinSpendWarning[]
  lines: ShoppingSummaryLineResult[]
}

interface UnpricedSummaryEntry {
  priced: false
  item: ShoppingSummaryInput
  line: ShoppingSummaryLineResult
}

interface PricedSummaryEntry {
  priced: true
  item: ShoppingSummaryInput
  qty: number
  storeKey: string
  linePricedSubtotal: number
  pricedQuantity: number
  limitOverflowQuantity: number
  multiBuyUnpricedQuantity: number
  overflowQty: number
  cap: number | null
  unreachableBundle: boolean
  excludedForNonMember: boolean
  usedMemberPrice: boolean
}

type SummaryEntry = UnpricedSummaryEntry | PricedSummaryEntry

interface PwpMinSpendShortfall {
  pwpMinSpendIdr: number
  storeTotalIdr: string
  shortfallIdr: string
}

function emptySummaryLine(item: ShoppingSummaryInput, qty: number): ShoppingSummaryLineResult {
  return {
    itemId: item.id,
    lineSubtotalIdr: null,
    pricedQuantity: 0,
    unpricedQuantity: qty,
    limitOverflowQuantity: 0,
    multiBuyUnpricedQuantity: 0,
    unreachableBundle: false,
    pwpMinSpendUnmet: false,
    pwpStoreTotalIdr: null,
    pwpShortfallIdr: null,
    usedMemberPrice: false,
    pricedStatus: 'unpriced',
  }
}

function resolvePwpMinSpendShortfall(
  item: ShoppingSummaryInput,
  pricedQuantity: number,
  storeTotalIdr: number,
  excludedForNonMember: boolean
): PwpMinSpendShortfall | null {
  const pwpMinSpendIdr = item.pwpMinSpendIdr ?? null
  if (
    excludedForNonMember ||
    pricedQuantity === 0 ||
    pwpMinSpendIdr === null ||
    pwpMinSpendIdr <= 0 ||
    storeTotalIdr >= pwpMinSpendIdr
  ) {
    return null
  }
  return {
    pwpMinSpendIdr,
    storeTotalIdr: String(storeTotalIdr),
    shortfallIdr: String(pwpMinSpendIdr - storeTotalIdr),
  }
}

/**
 * Canonical condition-aware shopping summary math shared by Shopping views and tests.
 * Never defaults unknown, expired, stale, withdrawn, or overflow quantities to Rp0.
 * Under a Non-member price type (`isMember: false`), member-only lines are priced
 * for disclosure but excluded from the verified subtotal and counted separately (#1133).
 */
export function computeShoppingSummary(
  items: ShoppingSummaryInput[],
  options: { isMember?: boolean } = {}
): ShoppingSummaryResult {
  const isMember = options.isMember ?? true
  let totalIdr = 0
  let pricedItemCount = 0
  let unpricedCount = 0
  let partiallyPricedCount = 0
  let memberItemCount = 0
  let memberOnlyExcludedCount = 0
  let memberOnlyExcludedTotalIdr = 0
  const overflowWarnings: ShoppingOverflowWarning[] = []
  const multiBuyWarnings: ShoppingMultiBuyWarning[] = []
  const unreachableBundleWarnings: ShoppingUnreachableBundleWarning[] = []
  const pwpMinSpendWarnings: ShoppingPwpMinSpendWarning[] = []
  const lines: ShoppingSummaryLineResult[] = []

  const entries: SummaryEntry[] = []
  const storeTotals = new Map<string, number>()

  for (const item of items) {
    const qty = Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 0

    if (item.kind === 'custom' || item.status !== 'current' || qty <= 0) {
      entries.push({
        priced: false,
        item,
        line: emptySummaryLine(item, qty),
      })
      continue
    }

    const shelfVal = parseNumericAmount(item.shelfAmount)
    const memberVal = parseNumericAmount(item.memberAmount)
    const selectedPrice =
      !item.memberRequired && shelfVal !== null ? shelfVal : (memberVal ?? shelfVal)
    const usedMemberPrice =
      selectedPrice !== null && (item.memberRequired || (shelfVal === null && memberVal !== null))

    if (selectedPrice === null) {
      entries.push({
        priced: false,
        item,
        line: emptySummaryLine(item, qty),
      })
      continue
    }

    const cap = item.quantityLimit !== null && item.quantityLimit > 0 ? item.quantityLimit : null
    const eligibleQty = cap !== null ? Math.min(qty, cap) : qty
    const overflowQty = qty - eligibleQty
    const unreachableBundle =
      item.multiBuyQuantity !== null &&
      item.multiBuyQuantity >= 2 &&
      cap !== null &&
      item.multiBuyQuantity > cap

    let linePricedSubtotal = 0
    let pricedQuantity = 0
    const limitOverflowQuantity = overflowQty
    let multiBuyUnpricedQuantity = 0

    if (item.multiBuyQuantity !== null && item.multiBuyQuantity >= 2) {
      if (item.multiBuyTotal === true) {
        const bundles = Math.floor(eligibleQty / item.multiBuyQuantity)
        const remainder = eligibleQty % item.multiBuyQuantity
        if (bundles > 0) {
          linePricedSubtotal = bundles * selectedPrice
          pricedQuantity = bundles * item.multiBuyQuantity
        }
        multiBuyUnpricedQuantity = remainder
      } else if (item.multiBuyTotal === false) {
        if (eligibleQty >= item.multiBuyQuantity) {
          linePricedSubtotal = eligibleQty * selectedPrice
          pricedQuantity = eligibleQty
        } else {
          multiBuyUnpricedQuantity = eligibleQty
        }
      } else {
        multiBuyUnpricedQuantity = eligibleQty
      }
    } else {
      linePricedSubtotal = eligibleQty * selectedPrice
      pricedQuantity = eligibleQty
    }

    const storeKey = shoppingStoreGroupKey(item)
    const excludedForNonMember = !isMember && item.memberRequired && pricedQuantity > 0
    if (pricedQuantity > 0 && !excludedForNonMember) {
      storeTotals.set(storeKey, (storeTotals.get(storeKey) ?? 0) + Math.round(linePricedSubtotal))
    }

    entries.push({
      priced: true,
      item,
      qty,
      storeKey,
      linePricedSubtotal,
      pricedQuantity,
      limitOverflowQuantity,
      multiBuyUnpricedQuantity,
      overflowQty,
      cap,
      unreachableBundle,
      excludedForNonMember,
      usedMemberPrice,
    })
  }

  for (const entry of entries) {
    const { item } = entry
    if (!entry.priced) {
      unpricedCount += 1
      lines.push(entry.line)
      continue
    }

    const {
      qty,
      storeKey,
      linePricedSubtotal,
      pricedQuantity,
      limitOverflowQuantity,
      multiBuyUnpricedQuantity,
      overflowQty,
      cap,
      unreachableBundle,
      excludedForNonMember,
      usedMemberPrice,
    } = entry

    const pwpShortfall = resolvePwpMinSpendShortfall(
      item,
      pricedQuantity,
      storeTotals.get(storeKey) ?? 0,
      excludedForNonMember
    )
    const pwpMinSpendUnmet = pwpShortfall !== null
    const pwpStoreTotalIdr = pwpShortfall?.storeTotalIdr ?? null
    const pwpShortfallIdr = pwpShortfall?.shortfallIdr ?? null

    if (unreachableBundle && cap !== null && item.multiBuyQuantity !== null) {
      // The overflow and shortfall copies are both false when no unit can get
      // the promo price (#1126 R2), so one dedicated warning replaces both.
      unreachableBundleWarnings.push({
        itemId: item.id,
        name: item.name,
        quantity: qty,
        unitLabel: item.unitLabel ?? null,
        bundleQuantity: item.multiBuyQuantity,
        quantityLimit: cap,
      })
    } else {
      if (overflowQty > 0 && cap !== null) {
        overflowWarnings.push({
          itemId: item.id,
          name: item.name,
          quantity: qty,
          pricedQuantity,
          overflowQuantity: overflowQty,
          quantityLimit: cap,
          unitLabel: item.unitLabel ?? null,
        })
      }

      if (multiBuyUnpricedQuantity > 0 && item.multiBuyQuantity !== null) {
        multiBuyWarnings.push({
          itemId: item.id,
          name: item.name,
          quantity: qty,
          pricedQuantity,
          unpricedQuantity: multiBuyUnpricedQuantity,
          unitLabel: item.unitLabel ?? null,
          bundleQuantity: item.multiBuyQuantity,
        })
      }
    }

    if (pwpShortfall !== null) {
      pwpMinSpendWarnings.push({
        itemId: item.id,
        name: item.name,
        quantity: qty,
        unitLabel: item.unitLabel ?? null,
        ...pwpShortfall,
      })
    }

    const unpricedFromRule = limitOverflowQuantity + multiBuyUnpricedQuantity
    let pricedStatus: ShoppingLinePricedStatus
    if (pricedQuantity > 0) {
      if (pwpMinSpendUnmet) {
        // The PWP promo price is disclosed (muted) but excluded until the store
        // total reaches its minimum spend, like an excluded member-only line.
        pricedStatus = 'excluded-pwp'
      } else if (excludedForNonMember) {
        // Member-only line for a Non-member: priced for disclosure, never in the total (#1133).
        pricedStatus = 'excluded-member-only'
        memberOnlyExcludedCount += 1
        memberOnlyExcludedTotalIdr += Math.round(linePricedSubtotal)
      } else {
        totalIdr += Math.round(linePricedSubtotal)
        pricedItemCount += 1
        if (unpricedFromRule > 0) {
          partiallyPricedCount += 1
          pricedStatus = 'partially-priced'
        } else {
          pricedStatus = 'included'
        }
        if (usedMemberPrice) {
          memberItemCount += 1
        }
      }
    } else {
      pricedStatus = 'unpriced'
      unpricedCount += 1
    }

    lines.push({
      itemId: item.id,
      lineSubtotalIdr: pricedQuantity > 0 ? String(Math.round(linePricedSubtotal)) : null,
      pricedQuantity,
      unpricedQuantity: unpricedFromRule,
      limitOverflowQuantity,
      multiBuyUnpricedQuantity,
      unreachableBundle,
      pwpMinSpendUnmet,
      pwpStoreTotalIdr,
      pwpShortfallIdr,
      usedMemberPrice,
      pricedStatus,
    })
  }

  return {
    verifiedSubtotalIdr: pricedItemCount > 0 ? String(totalIdr) : null,
    pricedItemCount,
    unpricedCount,
    partiallyPricedCount,
    memberItemCount,
    memberOnlyExcludedCount,
    memberOnlyExcludedTotalIdr:
      memberOnlyExcludedCount > 0 ? String(memberOnlyExcludedTotalIdr) : null,
    overflowWarnings,
    multiBuyWarnings,
    unreachableBundleWarnings,
    pwpMinSpendWarnings,
    lines,
  }
}
