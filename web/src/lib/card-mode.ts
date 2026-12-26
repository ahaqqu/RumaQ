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

function parseCardMode(raw: string | null): CardMode | null {
  return raw === 'image' || raw === 'compact' ? raw : null
}

function readCardMode(): CardMode {
  if (typeof window === 'undefined') {
    return DEFAULT_CARD_MODE
  }
  try {
    const stored = parseCardMode(window.localStorage.getItem(CARD_MODE_STORAGE_KEY))
    memoryFallback = stored ?? DEFAULT_CARD_MODE
    return memoryFallback
  } catch {
    return memoryFallback
  }
}

function subscribe(listener: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === CARD_MODE_STORAGE_KEY || event.key === null) {
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function setCardMode(mode: CardMode): void {
  memoryFallback = mode
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(CARD_MODE_STORAGE_KEY, mode)
    } catch {
      // Storage can be unavailable (private mode); keep the in-memory value.
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

export function useCardMode(): CardMode {
  return useSyncExternalStore(subscribe, readCardMode, () => DEFAULT_CARD_MODE)
}
