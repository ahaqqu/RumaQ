import { useSyncExternalStore } from 'react'
import { ApiError } from '../../../lib/api-client'

/** True when the browser reports no network connectivity. SSR-safe. */
export function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

/** True when a request failed because the network is offline (ApiError.isNetworkOffline). */
export function isNetworkOfflineError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.isNetworkOffline
  }
  // Hydrated/serialized error objects lose the class prototype; recognize the flag too.
  return (
    typeof error === 'object' &&
    error !== null &&
    'isNetworkOffline' in error &&
    (error as { isNetworkOffline?: unknown }).isNetworkOffline === true
  )
}

function subscribeOnlineStatus(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  window.addEventListener('online', onStoreChange)
  window.addEventListener('offline', onStoreChange)
  return () => {
    window.removeEventListener('online', onStoreChange)
    window.removeEventListener('offline', onStoreChange)
  }
}

/**
 * Reactive navigator connectivity (`navigator.onLine === false`), subscribed to
 * window online/offline events. The server/hydration snapshot is online so SSR
 * markup is deterministic.
 */
export function useNavigatorOffline(): boolean {
  return useSyncExternalStore(
    subscribeOnlineStatus,
    () => isNavigatorOffline(),
    () => false
  )
}

/**
 * Combined offline detection: the browser reports offline OR the supplied
 * request error is a network failure (`ApiError.isNetworkOffline`).
 */
export function useOfflineStatus(error?: unknown): boolean {
  const navigatorOffline = useNavigatorOffline()
  return navigatorOffline || isNetworkOfflineError(error)
}
