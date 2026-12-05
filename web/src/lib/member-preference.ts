import { useSyncExternalStore } from 'react'

/**
 * Local buying-mode preference: whether the shopper is treated as a store member.
 * Defaults to member so member pricing is the primary price, and stays a device
 * preference (no account field exists for it yet).
 */
const STORAGE_KEY = 'rumaq:is-member'
const listeners = new Set<() => void>()

function readPreference(): boolean {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY)
    return value === null ? true : value !== 'false'
  } catch {
    return true
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = () => listener()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function setMemberPreference(isMember: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(isMember))
  } catch {
    // Storage can be unavailable (private mode); keep the in-memory default.
  }
  for (const listener of listeners) {
    listener()
  }
}

export function useIsMember(): boolean {
  return useSyncExternalStore(subscribe, readPreference, () => true)
}
