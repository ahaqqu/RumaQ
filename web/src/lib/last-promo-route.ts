import { useSyncExternalStore } from 'react'

/**
 * Remembers the last route owned by the Promo bottom tab, including an open
 * product detail (`/products/:productId`). Leaving for another tab and tapping
 * Promo returns to the detail the shopper was viewing; visiting `/promos`
 * clears the detail so the tab resumes the Promo list.
 */
export const LAST_PROMO_ROUTE_STORAGE_KEY = 'rumaq:last-promo-route'

const PRODUCT_DETAIL_PATTERN = /^\/products\/([^/?#]+)$/
const listeners = new Set<() => void>()
let memoryProductId: string | null = null
let storageWriteFailed = false

function decodeProductId(pathname: string): string | null {
  const match = PRODUCT_DETAIL_PATTERN.exec(pathname)
  if (!match) {
    return null
  }
  try {
    const productId = decodeURIComponent(match[1])
    return productId.length > 0 ? productId : null
  } catch {
    return null
  }
}

function readStoredPathname(): string | null {
  if (typeof window === 'undefined') {
    return null
  }
  if (storageWriteFailed) {
    return memoryProductId ? `/products/${encodeURIComponent(memoryProductId)}` : null
  }
  try {
    return window.localStorage.getItem(LAST_PROMO_ROUTE_STORAGE_KEY)
  } catch {
    return memoryProductId ? `/products/${encodeURIComponent(memoryProductId)}` : null
  }
}

function readLastPromoProductId(): string | null {
  const stored = readStoredPathname()
  return stored ? decodeProductId(stored) : null
}

function notify() {
  for (const listener of listeners) {
    listener()
  }
}

function onStorage(event: StorageEvent): void {
  if (event.key !== LAST_PROMO_ROUTE_STORAGE_KEY && event.key !== null) {
    return
  }
  storageWriteFailed = false
  notify()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (typeof window !== 'undefined' && listeners.size === 1) {
    window.addEventListener('storage', onStorage)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage)
    }
  }
}

export function rememberPromoRoute(pathname: string): string | null {
  if (pathname === '/promos') {
    memoryProductId = null
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(LAST_PROMO_ROUTE_STORAGE_KEY)
        storageWriteFailed = false
      } catch {
        storageWriteFailed = true
      }
    }
    notify()
    return null
  }

  const productId = decodeProductId(pathname)
  if (!productId) {
    return memoryProductId
  }

  memoryProductId = productId
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        LAST_PROMO_ROUTE_STORAGE_KEY,
        `/products/${encodeURIComponent(productId)}`
      )
      storageWriteFailed = false
    } catch {
      storageWriteFailed = true
    }
  }
  notify()
  return productId
}

export function useLastPromoProductId(): string | null {
  return useSyncExternalStore(subscribe, readLastPromoProductId, () => null)
}
