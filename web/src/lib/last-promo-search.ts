import { useSyncExternalStore } from 'react'
import { hasPromoSearch, normalizePromoSearch, type PromosSearchState } from './promo-search'

/**
 * Remembers the last Promo explorer filter/search state (`category`, `q`,
 * `date`, `sort`, `store`, `region`), so leaving Promo for another bottom tab
 * and tapping Promo resumes the same filtered view. Device preference like
 * card mode; falls back to an in-memory value when storage is unavailable.
 */
export const LAST_PROMO_SEARCH_STORAGE_KEY = 'rumaq:last-promo-search'

const EMPTY_SEARCH: PromosSearchState = {}
const listeners = new Set<() => void>()
let memorySerialized = ''
let storageWriteFailed = false
let stopStorageListener: (() => void) | null = null
let cachedRaw: string | null | undefined
let cachedState: PromosSearchState = EMPTY_SEARCH

function serializePromoSearch(search: PromosSearchState): string {
  return hasPromoSearch(search) ? JSON.stringify(search) : ''
}

function parseSerialized(raw: string | null): PromosSearchState {
  if (!raw) {
    return EMPTY_SEARCH
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return EMPTY_SEARCH
    }
    const normalized = normalizePromoSearch(parsed as Record<string, unknown>)
    return hasPromoSearch(normalized) ? normalized : EMPTY_SEARCH
  } catch {
    return EMPTY_SEARCH
  }
}

function readRaw(): string | null {
  if (typeof window === 'undefined') {
    return null
  }
  if (storageWriteFailed) {
    return memorySerialized || null
  }
  try {
    const stored = window.localStorage.getItem(LAST_PROMO_SEARCH_STORAGE_KEY)
    memorySerialized = stored ?? ''
    return stored
  } catch {
    return memorySerialized || null
  }
}

function readLastPromoSearch(): PromosSearchState {
  const raw = readRaw()
  if (raw === cachedRaw) {
    return cachedState
  }
  const normalized = parseSerialized(raw)
  cachedRaw = raw
  cachedState = normalized
  return cachedState
}

function onStorage(event: StorageEvent): void {
  if (event.key !== LAST_PROMO_SEARCH_STORAGE_KEY && event.key !== null) {
    return
  }
  // Another tab wrote or cleared the key; storage is authoritative again.
  storageWriteFailed = false
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  listeners.add(listener)
  if (!stopStorageListener) {
    window.addEventListener('storage', onStorage)
    stopStorageListener = () => window.removeEventListener('storage', onStorage)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && stopStorageListener) {
      stopStorageListener()
      stopStorageListener = null
    }
  }
}

export function clearLastPromoSearch(): void {
  rememberPromoSearch({})
}

export function rememberPromoSearch(input: Record<string, unknown>): PromosSearchState {
  const normalized = normalizePromoSearch(input)
  const state = hasPromoSearch(normalized) ? normalized : EMPTY_SEARCH
  const serialized = serializePromoSearch(state)
  memorySerialized = serialized
  if (typeof window !== 'undefined') {
    try {
      if (serialized) {
        window.localStorage.setItem(LAST_PROMO_SEARCH_STORAGE_KEY, serialized)
      } else {
        window.localStorage.removeItem(LAST_PROMO_SEARCH_STORAGE_KEY)
      }
      storageWriteFailed = false
    } catch {
      // Reads can still work while writes are blocked (quota exceeded, private mode);
      // keep the in-memory state authoritative until another tab writes or clears it.
      storageWriteFailed = true
    }
  }
  cachedRaw = undefined
  for (const listener of listeners) {
    listener()
  }
  return state
}

export function useLastPromoSearch(): PromosSearchState {
  return useSyncExternalStore(subscribe, readLastPromoSearch, () => EMPTY_SEARCH)
}
