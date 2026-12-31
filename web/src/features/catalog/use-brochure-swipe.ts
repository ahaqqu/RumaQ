import {
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'

const SWIPE_START_THRESHOLD = 10
const SWIPE_NAVIGATE_THRESHOLD = 48
const SWIPE_RATIO = 1.2
const CLICK_SUPPRESS_MS = 120

interface BrochureSwipeGesture {
  pointerId: number
  startX: number
  startY: number
  horizontal: boolean
}

export interface BrochureSwipeOptions {
  onSwipeLeft: () => void
  onSwipeRight: () => void
  /** Targets matching this predicate never begin a page swipe. */
  shouldIgnoreTarget?: (target: Element | null) => boolean
}

export interface BrochureSwipeHandlers {
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerCancel: () => void
  onClickCapture: (event: ReactMouseEvent<HTMLElement>) => void
}

/**
 * Shared horizontal page-swipe gesture for the inline brochure and the
 * fullscreen lightbox. A swipe only starts after the pointer has moved
 * horizontally, so vertical page scrolling and ordinary taps (hotspots,
 * buttons) keep working. A resolved swipe suppresses the synthetic click that
 * follows pointer-up.
 */
export function useBrochureSwipe({
  onSwipeLeft,
  onSwipeRight,
  shouldIgnoreTarget,
}: BrochureSwipeOptions): BrochureSwipeHandlers {
  const callbacksRef = useRef({ onSwipeLeft, onSwipeRight, shouldIgnoreTarget })
  const gestureRef = useRef<BrochureSwipeGesture | null>(null)
  const suppressClickRef = useRef(false)
  const suppressClickTimerRef = useRef<number | null>(null)

  useEffect(() => {
    callbacksRef.current = { onSwipeLeft, onSwipeRight, shouldIgnoreTarget }
  }, [onSwipeLeft, onSwipeRight, shouldIgnoreTarget])

  useEffect(
    () => () => {
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current)
      }
    },
    []
  )

  const releaseCapture = (event: ReactPointerEvent<HTMLElement>) => {
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // Pointer capture is best-effort.
    }
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.isPrimary === false) {
      return
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return
    }
    if (gestureRef.current) {
      return
    }
    const target = event.target instanceof Element ? event.target : null
    if (callbacksRef.current.shouldIgnoreTarget?.(target)) {
      return
    }
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      horizontal: false,
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return
    }
    const dx = event.clientX - gesture.startX
    const dy = event.clientY - gesture.startY
    if (!gesture.horizontal) {
      if (Math.abs(dx) < SWIPE_START_THRESHOLD || Math.abs(dy) > Math.abs(dx) * SWIPE_RATIO) {
        return
      }
      gesture.horizontal = true
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // Pointer capture is best-effort; the swipe still resolves on pointerup.
      }
    }
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLElement>) => {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return
    }
    gestureRef.current = null
    releaseCapture(event)

    const dx = event.clientX - gesture.startX
    const dy = event.clientY - gesture.startY
    const isHorizontalSwipe =
      gesture.horizontal ||
      (Math.abs(dx) >= SWIPE_START_THRESHOLD * 2 && Math.abs(dx) > Math.abs(dy) * SWIPE_RATIO)

    if (!isHorizontalSwipe) {
      return
    }

    suppressClickRef.current = true
    if (suppressClickTimerRef.current !== null) {
      window.clearTimeout(suppressClickTimerRef.current)
    }
    suppressClickTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false
      suppressClickTimerRef.current = null
    }, CLICK_SUPPRESS_MS)

    if (Math.abs(dx) < SWIPE_NAVIGATE_THRESHOLD) {
      return
    }
    if (dx < 0) {
      callbacksRef.current.onSwipeLeft()
    } else {
      callbacksRef.current.onSwipeRight()
    }
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel: () => {
      gestureRef.current = null
    },
    onClickCapture: (event) => {
      if (suppressClickRef.current) {
        event.preventDefault()
        event.stopPropagation()
      }
    },
  }
}
