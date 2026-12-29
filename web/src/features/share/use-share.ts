import { useCallback, useState } from 'react'
import type { SharePayload } from './share-payload'

interface ShareDataLike {
  title?: string
  text?: string
  url?: string
}

interface ShareCapableNavigator {
  share?: (data: ShareDataLike) => Promise<void> | void
  canShare?: (data?: ShareDataLike) => boolean
}

function getShareNavigator(): ShareCapableNavigator | null {
  if (typeof navigator === 'undefined') {
    return null
  }
  return navigator as unknown as ShareCapableNavigator
}

/** User dismissal of the native share sheet is a no-op, never a fallback trigger. */
export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AbortError'
  )
}

/** True when the browser exposes Web Share and accepts this payload. */
export function canNativeShare(payload: SharePayload): boolean {
  const nav = getShareNavigator()
  if (!nav || typeof nav.share !== 'function') {
    return false
  }
  if (typeof nav.canShare !== 'function') {
    return true
  }
  try {
    return Boolean(nav.canShare(payload))
  } catch {
    return false
  }
}

export interface UseShareController {
  /**
   * Call from the click handler directly (never after an await) so
   * `navigator.share` keeps the transient user activation. Opens the fallback
   * sheet when native sharing is unavailable, unsupported, or fails for a
   * reason other than AbortError.
   */
  share: (payload: SharePayload) => void
  sheetOpen: boolean
  sheetPayload: SharePayload | null
  closeSheet: () => void
}

/**
 * Web Share API controller with a fallback-sheet payload (#1139): synchronous
 * feature detection and `navigator.share` invocation in the click handler,
 * AbortError treated as a no-op, and the fallback sheet on unavailable or
 * non-abort failure.
 */
export function useShare(): UseShareController {
  const [sheetPayload, setSheetPayload] = useState<SharePayload | null>(null)

  const share = useCallback((payload: SharePayload) => {
    const nav = getShareNavigator()
    if (!nav || typeof nav.share !== 'function' || !canNativeShare(payload)) {
      setSheetPayload(payload)
      return
    }
    let result: Promise<void> | void
    try {
      // Synchronous call preserves the user gesture required by Web Share.
      result = nav.share(payload)
    } catch (error) {
      if (!isAbortError(error)) {
        setSheetPayload(payload)
      }
      return
    }
    void Promise.resolve(result).catch((error: unknown) => {
      if (!isAbortError(error)) {
        setSheetPayload(payload)
      }
    })
  }, [])

  const closeSheet = useCallback(() => setSheetPayload(null), [])

  return {
    share,
    sheetOpen: sheetPayload !== null,
    sheetPayload,
    closeSheet,
  }
}
