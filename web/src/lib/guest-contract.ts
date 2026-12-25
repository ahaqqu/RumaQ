import type { AppLocale } from '../i18n'

export const GUEST_STORE_KEY = 'rumaq:v2:guest:v1'
export const GUEST_STORE_EVENT = 'rumaq:guest-store-changed'

export interface GuestWatchItem {
  localId: string
  kind: 'product' | 'keyword'
  productId?: string
  keyword?: string
  keywordNormalized?: string
  displaySnapshot?: {
    brand: string | null
    name: string
    sizeLabel: string | null
  }
  addedAt: string
}

export interface GuestShoppingItem {
  localId: string
  kind: 'offer' | 'product' | 'custom'
  offerId?: string
  productId?: string | null
  customLabel?: string
  displaySnapshot?: {
    brand: string | null
    name: string
    storeName: string | null
    sizeLabel: string | null
    lastSeenPrice?: string | null
  }
  quantity: number
  unitLabel: string | null
  checked: boolean
  note: string | null
  addedAt: string
}

export interface GuestStoreV1 {
  schemaVersion: 1
  locale: AppLocale
  retailerRegionId: string | null
  watchlistItems: GuestWatchItem[]
  shoppingList: {
    updatedAt: string
    items: GuestShoppingItem[]
  }
}

export interface PersonalStoragePort {
  read(): GuestStoreV1
  write(next: GuestStoreV1): boolean
  clear(): boolean
  hasData(): boolean
}

export function createEmptyGuestStore(locale: AppLocale = 'id'): GuestStoreV1 {
  return {
    schemaVersion: 1,
    locale,
    retailerRegionId: null,
    watchlistItems: [],
    shoppingList: {
      updatedAt: new Date(0).toISOString(),
      items: [],
    },
  }
}

/**
 * Locale of the active document, used as the implicit fallback when seeding a missing
 * guest store so a write on an English page does not persist `locale: 'id'` (#1079).
 * Stays `'id'` during SSR (no window/document) and when an explicit `fallbackLocale` is passed.
 */
export function activeGuestLocale(): AppLocale {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return 'id'
  }
  return document.documentElement.lang === 'en' ? 'en' : 'id'
}

export function readGuestStoreSafe(fallbackLocale: AppLocale = activeGuestLocale()): GuestStoreV1 {
  if (typeof window === 'undefined') {
    return createEmptyGuestStore(fallbackLocale)
  }
  try {
    const raw = window.localStorage.getItem(GUEST_STORE_KEY)
    if (!raw) {
      return createEmptyGuestStore(fallbackLocale)
    }
    const parsed = JSON.parse(raw) as Partial<GuestStoreV1> | null
    if (!parsed || parsed.schemaVersion !== 1) {
      return createEmptyGuestStore(fallbackLocale)
    }
    return {
      schemaVersion: 1,
      locale: parsed.locale === 'en' ? 'en' : 'id',
      retailerRegionId:
        typeof parsed.retailerRegionId === 'string' ? parsed.retailerRegionId : null,
      watchlistItems: Array.isArray(parsed.watchlistItems) ? parsed.watchlistItems : [],
      shoppingList: {
        updatedAt:
          typeof parsed.shoppingList?.updatedAt === 'string'
            ? parsed.shoppingList.updatedAt
            : new Date(0).toISOString(),
        items: Array.isArray(parsed.shoppingList?.items) ? parsed.shoppingList.items : [],
      },
    }
  } catch {
    return createEmptyGuestStore(fallbackLocale)
  }
}

export function writeGuestStoreSafe(next: GuestStoreV1): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  try {
    window.localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(next))
    window.dispatchEvent(new CustomEvent(GUEST_STORE_EVENT))
    return true
  } catch {
    return false
  }
}

export function clearGuestStoreSafe(): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  try {
    window.localStorage.removeItem(GUEST_STORE_KEY)
    window.dispatchEvent(new CustomEvent(GUEST_STORE_EVENT))
    return true
  } catch {
    return false
  }
}

export function hasGuestStoreData(store: GuestStoreV1): boolean {
  return store.watchlistItems.length > 0 || store.shoppingList.items.length > 0
}

export const defaultPersonalStoragePort: PersonalStoragePort = {
  read: () => readGuestStoreSafe(),
  write: (next) => writeGuestStoreSafe(next),
  clear: () => clearGuestStoreSafe(),
  hasData: () => hasGuestStoreData(readGuestStoreSafe()),
}
