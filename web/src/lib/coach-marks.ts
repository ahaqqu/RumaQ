import { useSyncExternalStore } from 'react'

/**
 * One-time feature hints ("coach marks").
 *
 * `rumaq:coach:fullscreen` marks the fullscreen-brochure hint as seen: the
 * popover under the campaign detail's fullscreen button shows on the first
 * campaign visit and any dismissal — the "Mengerti" button, opening the
 * fullscreen brochure, or tapping anywhere else — is permanent, so a shopper
 * is never re-taught a feature they have already seen. Registered in
 * `LOCAL_DEVICE_STORAGE_KEYS` so Clear local device data removes it and the
 * hint plays once again. Storage failures are treated as dismissed: without
 * storage the hint would nag on every visit, which is worse than not teaching.
 */
export const FULLSCREEN_COACH_STORAGE_KEY = 'rumaq:coach:fullscreen'

const listeners = new Set<() => void>()

function readDismissed(): boolean {
  try {
    return window.localStorage.getItem(FULLSCREEN_COACH_STORAGE_KEY) !== null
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

function notify(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function dismissFullscreenCoach(): void {
  try {
    window.localStorage.setItem(FULLSCREEN_COACH_STORAGE_KEY, '1')
  } catch {
    // Storage can be unavailable (private mode); the in-memory flag still
    // hides the hint for this document.
  }
  notify()
}

export function clearFullscreenCoach(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(FULLSCREEN_COACH_STORAGE_KEY)
    } catch {
      // Storage can be unavailable (private mode).
    }
  }
  notify()
}

export function useFullscreenCoachDismissed(): boolean {
  return useSyncExternalStore(subscribe, readDismissed, () => true)
}
