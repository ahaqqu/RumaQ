import { useSyncExternalStore } from 'react'

export const JABODETABEK_AREAS = [
  'dki-jakarta',
  'kota-depok',
  'kota-bekasi',
  'kota-bogor',
  'kota-tangerang',
] as const

export type JabodetabekAreaCode = (typeof JABODETABEK_AREAS)[number]

/**
 * Remembers the shopper's selected Jabodetabek city for `/pasar` benchmarks
 * and product detail market context. Defaults to `'dki-jakarta'` on SSR and
 * when storage is empty or unavailable.
 */
export const PASAR_AREA_STORAGE_KEY = 'rumaq:pasar-area'
export const DEFAULT_PASAR_AREA: JabodetabekAreaCode = 'dki-jakarta'
const listeners = new Set<() => void>()
let memoryArea: JabodetabekAreaCode | null = null

export function isJabodetabekAreaCode(value: unknown): value is JabodetabekAreaCode {
  return typeof value === 'string' && (JABODETABEK_AREAS as readonly string[]).includes(value)
}

function readPasarArea(): JabodetabekAreaCode {
  try {
    const stored = window.localStorage.getItem(PASAR_AREA_STORAGE_KEY)
    if (isJabodetabekAreaCode(stored)) {
      return stored
    }
  } catch {
    // Storage can be unavailable; use the in-memory fallback.
  }
  return memoryArea ?? DEFAULT_PASAR_AREA
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === PASAR_AREA_STORAGE_KEY) {
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function setPasarArea(area: JabodetabekAreaCode): void {
  let alreadyStored = memoryArea === area
  if (typeof window !== 'undefined') {
    try {
      alreadyStored = alreadyStored && window.localStorage.getItem(PASAR_AREA_STORAGE_KEY) === area
      if (!alreadyStored) {
        window.localStorage.setItem(PASAR_AREA_STORAGE_KEY, area)
      }
    } catch {
      // Keep the in-memory value when storage is unavailable.
    }
  }
  if (alreadyStored) {
    return
  }
  memoryArea = area
  for (const listener of listeners) {
    listener()
  }
}

export function clearPasarArea(): void {
  memoryArea = null
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(PASAR_AREA_STORAGE_KEY)
    } catch {
      // Keep the in-memory reset when storage is unavailable.
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

export function usePasarArea(): JabodetabekAreaCode {
  return useSyncExternalStore(subscribe, readPasarArea, () => DEFAULT_PASAR_AREA)
}
