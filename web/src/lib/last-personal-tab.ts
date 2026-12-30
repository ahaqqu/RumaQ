import { useSyncExternalStore } from 'react'
import { resolvePersonalTabRoute, type PersonalTabRoute } from '../components/nav-tabs'

/**
 * Remembers which Belanja segment (`/shopping`, `/watchlist`, `/household/pantry`)
 * the shopper last visited, so returning via the bottom Belanja tab resumes that
 * segment instead of resetting to `/shopping`. Device preference like card mode
 * and member mode; falls back to `/shopping` when storage is unavailable.
 */
export const LAST_PERSONAL_TAB_STORAGE_KEY = 'rumaq:last-personal-tab'
const DEFAULT_ROUTE: PersonalTabRoute = '/shopping'
const listeners = new Set<() => void>()
let memoryRoute: PersonalTabRoute | null = null

function isPersonalTabRoute(value: string | null): value is PersonalTabRoute {
  return value === '/shopping' || value === '/watchlist' || value === '/household/pantry'
}

function readLastPersonalTabRoute(): PersonalTabRoute {
  try {
    const stored = window.localStorage.getItem(LAST_PERSONAL_TAB_STORAGE_KEY)
    if (isPersonalTabRoute(stored)) {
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
    if (event.key === LAST_PERSONAL_TAB_STORAGE_KEY) {
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function rememberPersonalTabRoute(pathname: string): PersonalTabRoute | null {
  const route = resolvePersonalTabRoute(pathname)
  if (!route) {
    return null
  }
  memoryRoute = route
  try {
    window.localStorage.setItem(LAST_PERSONAL_TAB_STORAGE_KEY, route)
  } catch {
    // Keep the in-memory value when storage is unavailable.
  }
  for (const listener of listeners) {
    listener()
  }
  return route
}

export function clearLastPersonalTabRoute(): void {
  memoryRoute = null
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(LAST_PERSONAL_TAB_STORAGE_KEY)
    } catch {
      // Keep the in-memory reset when storage is unavailable.
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

export function useLastPersonalTabRoute(): PersonalTabRoute {
  return useSyncExternalStore(subscribe, readLastPersonalTabRoute, () => DEFAULT_ROUTE)
}

/**
 * Resolves the Belanja tab destination for a remembered personal segment.
 * `/household/pantry` is the optional Stok segment: when Stok is not visible
 * for the current visitor (#1319), fall back to `/shopping` instead of
 * pointing the tab at a hidden route that would bounce (or fail offline,
 * where `/household` is denied by the navigation fallback).
 */
export function resolvePersonalTabDestination(
  route: PersonalTabRoute,
  isStokVisible: boolean
): PersonalTabRoute {
  return route === '/household/pantry' && !isStokVisible ? '/shopping' : route
}
