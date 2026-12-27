import { describe, expect, it } from 'vite-plus/test'
import type { PantryItemDto } from '../../lib/pantry-queries'
import {
  buildProductDisplayName,
  comparePantryItemsForDisplay,
  formatCategorySlugLabel,
  formatPantryQuantity,
  isExpiringOrExpiredStatus,
  stepPantryQuantityDown,
  stepPantryQuantityUp,
} from './pantry-utils'

function makeItem(overrides: Partial<PantryItemDto>): PantryItemDto {
  return {
    id: 'item-1',
    householdId: 'hh-1',
    productId: null,
    product: null,
    name: 'Susu UHT',
    quantity: 1,
    unitLabel: 'kotak',
    storageLocation: 'fridge',
    categorySlug: null,
    taxonomyVersion: null,
    expiresOn: null,
    expiryStatus: 'undated',
    daysUntilExpiry: null,
    status: 'active',
    consumedAt: null,
    note: null,
    version: 1,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  }
}

describe('pantry-utils', () => {
  it('sorts items in P3=B order: expired -> urgent -> soon -> safe -> undated, then soonest expiry, then updatedAt desc', () => {
    const items = [
      makeItem({ id: 'undated', expiryStatus: 'undated', daysUntilExpiry: null }),
      makeItem({ id: 'safe', expiryStatus: 'safe', daysUntilExpiry: 14 }),
      makeItem({ id: 'soon-5', expiryStatus: 'expiring_soon', daysUntilExpiry: 5 }),
      makeItem({ id: 'soon-4', expiryStatus: 'expiring_soon', daysUntilExpiry: 4 }),
      makeItem({ id: 'urgent-2', expiryStatus: 'expiring_urgent', daysUntilExpiry: 2 }),
      makeItem({ id: 'urgent-0', expiryStatus: 'expiring_urgent', daysUntilExpiry: 0 }),
      makeItem({ id: 'expired-1', expiryStatus: 'expired', daysUntilExpiry: -1 }),
      makeItem({ id: 'expired-3', expiryStatus: 'expired', daysUntilExpiry: -3 }),
      makeItem({
        id: 'undated-newer',
        expiryStatus: 'undated',
        daysUntilExpiry: null,
        updatedAt: '2026-12-25T00:00:00.000Z',
      }),
    ]

    const sortedIds = [...items].sort(comparePantryItemsForDisplay).map((i) => i.id)
    expect(sortedIds).toEqual([
      'expired-3',
      'expired-1',
      'urgent-0',
      'urgent-2',
      'soon-4',
      'soon-5',
      'safe',
      'undated-newer',
      'undated',
    ])
  })

  it('handles steppers safely including 1 -> 0 consumption transition', () => {
    expect(stepPantryQuantityUp(1)).toBe(2)
    expect(stepPantryQuantityUp(0.5)).toBe(1.5)
    expect(stepPantryQuantityDown(2)).toBe(1)
    expect(stepPantryQuantityDown(1)).toBe(0)
    expect(stepPantryQuantityDown(0.5)).toBe(0)
  })

  it('formats quantities, categories, expiring predicate, and product names cleanly', () => {
    expect(formatPantryQuantity(1.5, 'id')).toBe('1,5')
    expect(formatPantryQuantity(1.5, 'en')).toBe('1.5')
    expect(formatCategorySlugLabel('susu-uht')).toBe('Susu UHT')
    expect(formatCategorySlugLabel('minyak-goreng')).toBe('Minyak Goreng')

    expect(isExpiringOrExpiredStatus('expired')).toBe(true)
    expect(isExpiringOrExpiredStatus('expiring_urgent')).toBe(true)
    expect(isExpiringOrExpiredStatus('expiring_soon')).toBe(true)
    expect(isExpiringOrExpiredStatus('safe')).toBe(false)
    expect(isExpiringOrExpiredStatus('undated')).toBe(false)

    expect(
      buildProductDisplayName({
        id: 'p1',
        brand: 'Sania',
        name: 'Minyak Goreng',
        sizeLabel: '2 L',
        packLabel: 'pouch',
        variant: null,
        categorySlug: 'minyak-goreng',
        image: null,
      })
    ).toBe('Sania Minyak Goreng')

    expect(
      buildProductDisplayName({
        id: 'p2',
        brand: 'Indomie',
        name: 'Indomie Goreng Original',
        sizeLabel: '85 g',
        packLabel: 'bungkus',
        variant: null,
        categorySlug: 'mi-instan-pasta',
        image: null,
      })
    ).toBe('Indomie Goreng Original')
  })
})
