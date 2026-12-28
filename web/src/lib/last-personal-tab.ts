import { useSyncExternalStore } from 'react'
import { resolvePersonalTabRoute, type PersonalTabRoute } from '../components/nav-tabs'

/**
 * Remembers which Belanja segment (`/shopping`, `/watchlist`, `/household/pantry`)
 * the shopper last visited, so returning via the bottom Belanja tab resumes that
 * segment instead of resetting to `/shopping`. Device preference like card mode
 * and member mode; falls back to `/shopping` when storage is unavailable.
 */
const STORAGE_KEY = 'rumaq:last-personal-tab'
const DEFAULT_ROUTE: PersonalTabRoute = '/shopping'
const listeners = new Set<() => void>()
let memoryRoute: PersonalTabRoute | null = null

function isPersonalTabRoute(value: string | null): value is PersonalTabRoute {
  return value === '/shopping' || value === '/watchlist' || value === '/household/pantry'
}

function readLastPersonalTabRoute(): PersonalTabRoute {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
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
    if (event.key === STORAGE_KEY) {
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
    window.localStorage.setItem(STORAGE_KEY, route)
  } catch {
    // Keep the in-memory value when storage is unavailable.
  }
  for (const listener of listeners) {
    listener()
  }
  return route
}

export function useLastPersonalTabRoute(): PersonalTabRoute {
  return useSyncExternalStore(subscribe, readLastPersonalTabRoute, () => DEFAULT_ROUTE)
}
