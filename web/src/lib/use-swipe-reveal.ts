import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'

interface SwipeGesture {
  pointerId: number
  startX: number
  startY: number
  startOpen: boolean
  horizontal: boolean
}

function clampReveal(value: number, revealWidth: number) {
  return Math.max(0, Math.min(revealWidth, value))
}

/**
 * Shared left-swipe reveal gesture used by Belanja, Favorit and compact Home
 * rows. The caller owns the reveal width and renders the action tray with
 * `SwipeAction`/`SwipeDeleteAction`. The ref defaults to `<li>` for list rows;
 * compact Home cards pass their own row element type.
 */
export function useSwipeReveal<T extends HTMLElement = HTMLLIElement>(revealWidth: number) {
  const [swipeOpen, setSwipeOpen] = useState(false)
  const [dragReveal, setDragReveal] = useState<number | null>(null)
  const rowRef = useRef<T>(null)
  const gestureRef = useRef<SwipeGesture | null>(null)
  const suppressClickRef = useRef(false)

  useEffect(() => {
    if (!swipeOpen) {
      return
    }
    const handleOutsidePointer = (event: PointerEvent) => {
      if (rowRef.current && !rowRef.current.contains(event.target as Node)) {
        setSwipeOpen(false)
      }
    }
    document.addEventListener('pointerdown', handleOutsidePointer)
    return () => document.removeEventListener('pointerdown', handleOutsidePointer)
  }, [swipeOpen])

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return
    }
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startOpen: swipeOpen,
      horizontal: false,
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return
    }
    const dx = event.clientX - gesture.startX
    const dy = event.clientY - gesture.startY

    if (!gesture.horizontal) {
      if (Math.abs(dx) < 10 || Math.abs(dy) > Math.abs(dx) * 1.2) {
        if (Math.abs(dy) > 10) {
          gestureRef.current = null
          setDragReveal(null)
        }
        return
      }
      gesture.horizontal = true
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // Pointer capture is best-effort; the swipe still resolves on pointerup.
      }
    }

    const base = gesture.startOpen ? revealWidth : 0
    setDragReveal(clampReveal(base - dx, revealWidth))
  }

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current
    if (!gesture || gesture.pointerId !== event.pointerId) {
      return
    }
    const dx = event.clientX - gesture.startX
    const dy = event.clientY - gesture.startY
    const isHorizontalSwipe =
      gesture.horizontal || (Math.abs(dx) >= 36 && Math.abs(dx) > Math.abs(dy) * 1.2)

    gestureRef.current = null
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // Ignore browsers that drop capture automatically.
    }

    if (!isHorizontalSwipe) {
      setDragReveal(null)
      return
    }

    const base = gesture.startOpen ? revealWidth : 0
    const endReveal = clampReveal(base - dx, revealWidth)
    setSwipeOpen(endReveal >= revealWidth * 0.4)
    setDragReveal(null)
    suppressClickRef.current = true
    window.setTimeout(() => {
      suppressClickRef.current = false
    }, 50)
  }

  const handlePointerCancel = () => {
    gestureRef.current = null
    setDragReveal(null)
  }

  const handleClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (swipeOpen) {
      // A tap on the row closes the revealed actions instead of activating the
      // item link/stepper underneath.
      event.preventDefault()
      event.stopPropagation()
      setSwipeOpen(false)
    }
  }

  return {
    rowRef,
    swipeOpen,
    setSwipeOpen,
    closeSwipe: () => setSwipeOpen(false),
    dragReveal,
    reveal: dragReveal ?? (swipeOpen ? revealWidth : 0),
    handlers: {
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: finishPointer,
      onPointerCancel: handlePointerCancel,
      onClickCapture: handleClickCapture,
    },
  }
}
