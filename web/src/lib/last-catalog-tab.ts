import { useSyncExternalStore } from 'react'
import { resolveCatalogTabRoute, type CatalogTabRoute } from '../components/nav-tabs'

/**
 * Remembers which Katalog segment (`/campaigns`, `/pasar`) the shopper last
 * visited, so returning via the bottom Katalog tab resumes that segment
 * instead of resetting to `/campaigns`.
 */
export const LAST_CATALOG_TAB_STORAGE_KEY = 'rumaq:last-catalog-tab'
const DEFAULT_ROUTE: CatalogTabRoute = '/campaigns'
const listeners = new Set<() => void>()
let memoryRoute: CatalogTabRoute | null = null

function isCatalogTabRoute(value: string | null): value is CatalogTabRoute {
  return value === '/campaigns' || value === '/pasar'
}

function readLastCatalogTabRoute(): CatalogTabRoute {
  try {
    const stored = window.localStorage.getItem(LAST_CATALOG_TAB_STORAGE_KEY)
    if (isCatalogTabRoute(stored)) {
      return stored
    }
  } catch {
    // Storage can be unavailable (private mode); use the in-memory fallback.
  }
  return memoryRoute ?? DEFAULT_ROUTE
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === LAST_CATALOG_TAB_STORAGE_KEY) {
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function rememberCatalogTabRoute(pathname: string): CatalogTabRoute | null {
  const route = resolveCatalogTabRoute(pathname)
  if (!route) {
    return null
  }
  memoryRoute = route
  try {
    window.localStorage.setItem(LAST_CATALOG_TAB_STORAGE_KEY, route)
  } catch {
    // Keep the in-memory value when storage is unavailable.
  }
  for (const listener of listeners) {
    listener()
  }
  return route
}

export function clearLastCatalogTabRoute(): void {
  memoryRoute = null
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(LAST_CATALOG_TAB_STORAGE_KEY)
    } catch {
      // Keep the in-memory reset when storage is unavailable.
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

export function useLastCatalogTabRoute(): CatalogTabRoute {
  return useSyncExternalStore(subscribe, readLastCatalogTabRoute, () => DEFAULT_ROUTE)
}
