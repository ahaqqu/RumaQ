import { useSyncExternalStore } from 'react'

/**
 * Local buying-mode preference: whether the shopper is treated as a store member.
 * Defaults to member so member pricing is the primary price, and stays a device
 * preference (no account field exists for it yet).
 */
export const MEMBER_PREFERENCE_STORAGE_KEY = 'rumaq:is-member'
const listeners = new Set<() => void>()

function readPreference(): boolean {
  try {
    const value = window.localStorage.getItem(MEMBER_PREFERENCE_STORAGE_KEY)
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
    window.localStorage.setItem(MEMBER_PREFERENCE_STORAGE_KEY, String(isMember))
  } catch {
    // Storage can be unavailable (private mode); keep the in-memory default.
  }
  for (const listener of listeners) {
    listener()
  }
}

export function clearMemberPreference(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(MEMBER_PREFERENCE_STORAGE_KEY)
    } catch {
      // Storage can be unavailable (private mode); the default member mode applies.
    }
  }
  for (const listener of listeners) {
    listener()
  }
}

export function useIsMember(): boolean {
  return useSyncExternalStore(subscribe, readPreference, () => true)
}
