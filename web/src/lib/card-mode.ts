import { useSyncExternalStore } from 'react'

/**
 * Device-local product card display preference (#1105): the default image card
 * or the dense image-less compact list row. Works for guests and signed-in
 * shoppers alike; no account field exists for it yet.
 */
export type CardMode = 'image' | 'compact'

export const CARD_MODE_STORAGE_KEY = 'rumaq:card-mode'

const DEFAULT_CARD_MODE: CardMode = 'image'
const listeners = new Set<() => void>()
/** Keeps the caller's choice visible when localStorage is unavailable (private mode). */
let memoryFallback: CardMode = DEFAULT_CARD_MODE
/**
 * True after a write failed while reads may still succeed (quota exceeded, older
 * private-mode storage). While set, `memoryFallback` is authoritative so a stale
 * or missing stored value cannot revert the shopper's choice.
 */
let storageWriteFailed = false
/** One shared cross-tab listener, attached lazily while there is at least one subscriber. */
let stopStorageListener: (() => void) | null = null

function parseCardMode(raw: string | null): CardMode | null {
  return raw === 'image' || raw === 'compact' ? raw : null
}

function readCardMode(): CardMode {
  if (typeof window === 'undefined') {
    return DEFAULT_CARD_MODE
  }
  if (storageWriteFailed) {
    return memoryFallback
  }
  try {
    const stored = parseCardMode(window.localStorage.getItem(CARD_MODE_STORAGE_KEY))
    memoryFallback = stored ?? DEFAULT_CARD_MODE
    return memoryFallback
  } catch {
    return memoryFallback
  }
}

function onStorage(event: StorageEvent): void {
  if (event.key !== CARD_MODE_STORAGE_KEY && event.key !== null) {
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

export function setCardMode(mode: CardMode): void {
  memoryFallback = mode
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CARD_MODE_STORAGE_KEY, mode)
      storageWriteFailed = false
    } catch {
      // Reads can still work while writes are blocked (quota exceeded, private mode);
      // keep the in-memory choice authoritative until another tab writes or clears it.
      storageWriteFailed = true
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

export function clearCardMode(): void {
  memoryFallback = DEFAULT_CARD_MODE
  storageWriteFailed = false
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(CARD_MODE_STORAGE_KEY)
    } catch {
      // Keep the in-memory reset when storage is unavailable.
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

export function useCardMode(): CardMode {
  return useSyncExternalStore(subscribe, readCardMode, () => DEFAULT_CARD_MODE)
}
