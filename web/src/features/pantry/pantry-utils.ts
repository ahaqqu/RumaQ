import type {
  PantryExpiryState,
  PantryItemDto,
  PantryProductSummaryDto,
} from '../../lib/pantry-queries'

const EXPIRY_STATE_RANK: Readonly<Record<PantryExpiryState, number>> = {
  expired: 0,
  expiring_urgent: 1,
  expiring_soon: 2,
  safe: 3,
  undated: 4,
}

/**
 * Matches server default display order (P3 = B):
 * expired -> expiring_urgent -> expiring_soon -> safe -> undated,
 * soonest expiry first within dated tiers, then updatedAt desc, then id desc.
 */
export function comparePantryItemsForDisplay(a: PantryItemDto, b: PantryItemDto): number {
  const rankDiff = EXPIRY_STATE_RANK[a.expiryStatus] - EXPIRY_STATE_RANK[b.expiryStatus]
  if (rankDiff !== 0) {
    return rankDiff
  }
  if (a.daysUntilExpiry !== null && b.daysUntilExpiry !== null) {
    const dayDiff = a.daysUntilExpiry - b.daysUntilExpiry
    if (dayDiff !== 0) {
      return dayDiff
    }
  }
  if (a.updatedAt > b.updatedAt) {
    return -1
  }
  if (a.updatedAt < b.updatedAt) {
    return 1
  }
  if (a.id > b.id) {
    return -1
  }
  if (a.id < b.id) {
    return 1
  }
  return 0
}

export function isExpiringOrExpiredStatus(status: PantryExpiryState): boolean {
  return status === 'expired' || status === 'expiring_urgent' || status === 'expiring_soon'
}

export function formatPantryQuantity(quantity: number, locale: 'id' | 'en'): string {
  const rounded = Math.round(quantity * 1000) / 1000
  return new Intl.NumberFormat(locale === 'id' ? 'id-ID' : 'en-US', {
    maximumFractionDigits: 3,
  }).format(rounded)
}

export function stepPantryQuantityUp(quantity: number): number {
  return Math.round((quantity + 1) * 1000) / 1000
}

/**
 * Stepping down from <= 1 produces 0 so the server transitions the active row to `consumed`.
 */
export function stepPantryQuantityDown(quantity: number): number {
  const next = Math.round((quantity - 1) * 1000) / 1000
  return next <= 0 ? 0 : next
}

export function formatCategorySlugLabel(slug: string): string {
  return slug
    .split('-')
    .filter((part) => part.length > 0)
    .map((part) => {
      if (part === 'uht') {
        return 'UHT'
      }
      return part.charAt(0).toUpperCase() + part.slice(1)
    })
    .join(' ')
}

export function buildProductDisplayName(product: PantryProductSummaryDto): string {
  const brand = product.brand?.trim()
  const name = product.name.trim()
  if (brand && !name.toLowerCase().startsWith(brand.toLowerCase())) {
    return `${brand} ${name}`
  }
  return name
}

export function inferUnitFromProduct(product: PantryProductSummaryDto): string | null {
  const candidate = product.packLabel?.trim()
  if (!candidate) {
    return null
  }
  return candidate.length <= 40 ? candidate : candidate.slice(0, 40)
}
