// Pure; no external imports (architecture rule R2).

export const MAX_LISTS_PER_USER = 20
export const MAX_ITEMS_PER_LIST = 200
export const MAX_ITEMS_PER_WATCHLIST = 200

export type PersonalLocale = 'id' | 'en'
export type WatchItemKind = 'product' | 'keyword'
export type ShoppingItemKind = 'offer' | 'product' | 'custom'
export type ShoppingConflictStrategy = 'create_separate_list' | 'merge_append'

/**
 * Normalizes a watchlist keyword for case- and whitespace-insensitive deduplication:
 * NFKC normalization, trim, Indonesian locale lowercase, and collapsed internal whitespace.
 */
export function normalizeWatchKeyword(raw: string): string {
  return raw.normalize('NFKC').trim().toLocaleLowerCase('id-ID').replace(/\s+/g, ' ')
}

export interface GuestWatchItemInput {
  kind: WatchItemKind
  productId?: string
  keyword?: string
}

export interface GuestShoppingItemInput {
  kind: ShoppingItemKind
  offerId?: string
  productId?: string | null
  customLabel?: string
  quantity?: number
  unitLabel?: string | null
  checked?: boolean
  note?: string | null
}

export interface GuestSnapshotInput {
  schemaVersion: 1
  settings?: {
    locale?: PersonalLocale
    retailerRegionId?: string | null
  }
  watchlist?: GuestWatchItemInput[]
  shoppingList?: GuestShoppingItemInput[]
}

export interface ExistingWatchKey {
  kind: WatchItemKind
  productId: string | null
  keywordNormalized: string | null
}

export interface ExistingShoppingKey {
  kind: ShoppingItemKind
  offerId: string | null
  productId: string | null
  customLabel: string | null
}

export interface WatchDiffAddProduct {
  kind: 'product'
  productId: string
}

export interface WatchDiffAddKeyword {
  kind: 'keyword'
  keyword: string
  keywordNormalized: string
}

export type WatchDiffAdd = WatchDiffAddProduct | WatchDiffAddKeyword

export interface ShoppingDiffAddOffer {
  kind: 'offer'
  offerId: string
  productId: string | null
  quantity: number
  unitLabel: string | null
  checked: boolean
  note: string | null
}

export interface ShoppingDiffAddProduct {
  kind: 'product'
  productId: string
  quantity: number
  unitLabel: string | null
  checked: boolean
  note: string | null
}

export interface ShoppingDiffAddCustom {
  kind: 'custom'
  customLabel: string
  quantity: number
  unitLabel: string | null
  checked: boolean
  note: string | null
}

export type ShoppingDiffAdd = ShoppingDiffAddOffer | ShoppingDiffAddProduct | ShoppingDiffAddCustom

export interface ImportDiffResult {
  settings: {
    hasExistingSettings: boolean
    wouldApplyLocale: PersonalLocale | null
    wouldApplyRegionId: string | null
    invalidRetailerRegionId: string | null
  }
  watchlist: {
    toAdd: WatchDiffAdd[]
    alreadyPresent: WatchDiffAdd[]
    invalidProductIds: string[]
    existingCount: number
    capacityRemaining: number
  }
  shoppingList: {
    toAdd: ShoppingDiffAdd[]
    alreadyPresent: ShoppingDiffAdd[]
    invalidOfferIds: string[]
    invalidProductIds: string[]
    serverDefaultItemCount: number
    guestItemCount: number
    hasMaterialConflict: boolean
    recommendedStrategy: ShoppingConflictStrategy
  }
}

/**
 * Computes a deterministic, read-only import diff between a guest snapshot
 * and existing account settings, watchlist items, and default shopping list items.
 */
export function computeImportDiff(input: {
  snapshot: GuestSnapshotInput
  existingSettings: { locale: PersonalLocale; retailerRegionId: string | null } | null
  existingWatchItems: ExistingWatchKey[]
  existingDefaultListItems: ExistingShoppingKey[]
  validRegionIds: Set<string>
  validProductIds: Set<string>
  validOfferIds: Set<string>
}): ImportDiffResult {
  const { snapshot, existingSettings, existingWatchItems, existingDefaultListItems } = input

  // 1. Settings diff (never overwrites an already-configured account setting)
  let invalidRetailerRegionId: string | null = null
  let wouldApplyRegionId: string | null = null
  const requestedRegion = snapshot.settings?.retailerRegionId
  if (typeof requestedRegion === 'string') {
    if (!input.validRegionIds.has(requestedRegion)) {
      invalidRetailerRegionId = requestedRegion
    } else if (existingSettings === null || existingSettings.retailerRegionId === null) {
      wouldApplyRegionId = requestedRegion
    }
  }
  const wouldApplyLocale: PersonalLocale | null =
    existingSettings === null && snapshot.settings?.locale !== undefined
      ? snapshot.settings.locale
      : null

  // 2. Watchlist diff
  const existingWatchProducts = new Set<string>()
  const existingWatchKeywords = new Set<string>()
  for (const w of existingWatchItems) {
    if (w.kind === 'product' && w.productId !== null) existingWatchProducts.add(w.productId)
    if (w.kind === 'keyword' && w.keywordNormalized !== null) {
      existingWatchKeywords.add(w.keywordNormalized)
    }
  }

  const seenGuestWatchProducts = new Set<string>()
  const seenGuestWatchKeywords = new Set<string>()
  const watchToAdd: WatchDiffAdd[] = []
  const watchAlreadyPresent: WatchDiffAdd[] = []
  const invalidWatchProductIds = new Set<string>()

  for (const item of snapshot.watchlist ?? []) {
    if (item.kind === 'product' && item.productId !== undefined) {
      if (!input.validProductIds.has(item.productId)) {
        invalidWatchProductIds.add(item.productId)
        continue
      }
      if (existingWatchProducts.has(item.productId) || seenGuestWatchProducts.has(item.productId)) {
        watchAlreadyPresent.push({ kind: 'product', productId: item.productId })
        continue
      }
      seenGuestWatchProducts.add(item.productId)
      watchToAdd.push({ kind: 'product', productId: item.productId })
    } else if (item.kind === 'keyword' && item.keyword !== undefined) {
      const normalized = normalizeWatchKeyword(item.keyword)
      if (normalized === '') continue
      const entry: WatchDiffAddKeyword = {
        kind: 'keyword',
        keyword: item.keyword.trim().replace(/\s+/g, ' '),
        keywordNormalized: normalized,
      }
      if (existingWatchKeywords.has(normalized) || seenGuestWatchKeywords.has(normalized)) {
        watchAlreadyPresent.push(entry)
        continue
      }
      seenGuestWatchKeywords.add(normalized)
      watchToAdd.push(entry)
    }
  }

  // 3. Shopping list diff (against default list)
  const existingOffers = new Set<string>()
  const existingProducts = new Set<string>()
  const existingCustoms = new Set<string>()
  for (const row of existingDefaultListItems) {
    if (row.kind === 'offer' && row.offerId !== null) existingOffers.add(row.offerId)
    if (row.kind === 'product' && row.productId !== null) existingProducts.add(row.productId)
    if (row.kind === 'custom' && row.customLabel !== null) {
      existingCustoms.add(normalizeWatchKeyword(row.customLabel))
    }
  }

  const seenGuestOffers = new Set<string>()
  const seenGuestProducts = new Set<string>()
  const seenGuestCustoms = new Set<string>()
  const shoppingToAdd: ShoppingDiffAdd[] = []
  const shoppingAlreadyPresent: ShoppingDiffAdd[] = []
  const invalidOfferIds = new Set<string>()
  const invalidShoppingProductIds = new Set<string>()

  for (const item of snapshot.shoppingList ?? []) {
    const quantity = item.quantity ?? 1
    const unitLabel = item.unitLabel ?? null
    const checked = item.checked ?? false
    const note = item.note ?? null

    if (item.kind === 'offer' && item.offerId !== undefined) {
      if (!input.validOfferIds.has(item.offerId)) {
        invalidOfferIds.add(item.offerId)
        continue
      }
      let safeProductId: string | null = item.productId ?? null
      if (safeProductId !== null && !input.validProductIds.has(safeProductId)) {
        invalidShoppingProductIds.add(safeProductId)
        safeProductId = null
      }
      const normalizedItem: ShoppingDiffAddOffer = {
        kind: 'offer',
        offerId: item.offerId,
        productId: safeProductId,
        quantity,
        unitLabel,
        checked,
        note,
      }
      if (existingOffers.has(item.offerId) || seenGuestOffers.has(item.offerId)) {
        shoppingAlreadyPresent.push(normalizedItem)
        continue
      }
      seenGuestOffers.add(item.offerId)
      shoppingToAdd.push(normalizedItem)
    } else if (item.kind === 'product' && typeof item.productId === 'string') {
      if (!input.validProductIds.has(item.productId)) {
        invalidShoppingProductIds.add(item.productId)
        continue
      }
      const normalizedItem: ShoppingDiffAddProduct = {
        kind: 'product',
        productId: item.productId,
        quantity,
        unitLabel,
        checked,
        note,
      }
      if (existingProducts.has(item.productId) || seenGuestProducts.has(item.productId)) {
        shoppingAlreadyPresent.push(normalizedItem)
        continue
      }
      seenGuestProducts.add(item.productId)
      shoppingToAdd.push(normalizedItem)
    } else if (item.kind === 'custom' && item.customLabel !== undefined) {
      const trimmed = item.customLabel.trim().replace(/\s+/g, ' ')
      const normalizedLabel = normalizeWatchKeyword(trimmed)
      if (normalizedLabel === '') continue
      const normalizedItem: ShoppingDiffAddCustom = {
        kind: 'custom',
        customLabel: trimmed,
        quantity,
        unitLabel,
        checked,
        note,
      }
      if (existingCustoms.has(normalizedLabel) || seenGuestCustoms.has(normalizedLabel)) {
        shoppingAlreadyPresent.push(normalizedItem)
        continue
      }
      seenGuestCustoms.add(normalizedLabel)
      shoppingToAdd.push(normalizedItem)
    }
  }

  const serverDefaultItemCount = existingDefaultListItems.length
  const guestItemCount = shoppingToAdd.length + shoppingAlreadyPresent.length
  const hasMaterialConflict = serverDefaultItemCount > 0 && guestItemCount > 0

  return {
    settings: {
      hasExistingSettings: existingSettings !== null,
      wouldApplyLocale,
      wouldApplyRegionId,
      invalidRetailerRegionId,
    },
    watchlist: {
      toAdd: watchToAdd,
      alreadyPresent: watchAlreadyPresent,
      invalidProductIds: [...invalidWatchProductIds],
      existingCount: existingWatchItems.length,
      capacityRemaining: Math.max(0, MAX_ITEMS_PER_WATCHLIST - existingWatchItems.length),
    },
    shoppingList: {
      toAdd: shoppingToAdd,
      alreadyPresent: shoppingAlreadyPresent,
      invalidOfferIds: [...invalidOfferIds],
      invalidProductIds: [...invalidShoppingProductIds],
      serverDefaultItemCount,
      guestItemCount,
      hasMaterialConflict,
      recommendedStrategy: hasMaterialConflict ? 'create_separate_list' : 'merge_append',
    },
  }
}
