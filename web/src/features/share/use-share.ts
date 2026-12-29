import { useCallback, useRef, useState } from 'react'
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

function errorName(error: unknown): string | null {
  if (typeof error !== 'object' || error === null || !('name' in error)) {
    return null
  }
  const name = (error as { name?: unknown }).name
  return typeof name === 'string' ? name : null
}

/** User dismissal of the native share sheet is a no-op, never a fallback trigger. */
export function isAbortError(error: unknown): boolean {
  return errorName(error) === 'AbortError'
}

/**
 * Web Share rejects or throws InvalidStateError when another share sheet is
 * already active; that is a no-op, not a reason to mount the fallback sheet.
 */
function isShareInProgressError(error: unknown): boolean {
  return errorName(error) === 'InvalidStateError'
}

function isIgnorableShareError(error: unknown): boolean {
  return isAbortError(error) || isShareInProgressError(error)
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
   * `navigator.share` keeps the transient user activation. Repeat taps while a
   * native share is pending are ignored; opens the fallback sheet when native
   * sharing is unavailable, unsupported, or fails for another reason.
   */
  share: (payload: SharePayload) => void
  sheetOpen: boolean
  sheetPayload: SharePayload | null
  closeSheet: () => void
}

/**
 * Web Share API controller with a fallback-sheet payload (#1139): synchronous
 * feature detection and `navigator.share` invocation in the click handler,
 * AbortError/InvalidStateError and repeat taps during an active share treated
 * as no-ops, and the fallback sheet on unavailable or other failures.
 */
export function useShare(): UseShareController {
  const [sheetPayload, setSheetPayload] = useState<SharePayload | null>(null)
  const shareInFlightRef = useRef(false)

  const share = useCallback((payload: SharePayload) => {
    if (shareInFlightRef.current) {
      return
    }
    const nav = getShareNavigator()
    if (!nav || typeof nav.share !== 'function' || !canNativeShare(payload)) {
      setSheetPayload(payload)
      return
    }
    shareInFlightRef.current = true
    let result: Promise<void> | void
    try {
      // Synchronous call preserves the user gesture required by Web Share.
      result = nav.share(payload)
    } catch (error) {
      shareInFlightRef.current = false
      if (!isIgnorableShareError(error)) {
        setSheetPayload(payload)
      }
      return
    }
    void Promise.resolve(result)
      .catch((error: unknown) => {
        if (!isIgnorableShareError(error)) {
          setSheetPayload(payload)
        }
      })
      .finally(() => {
        shareInFlightRef.current = false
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
