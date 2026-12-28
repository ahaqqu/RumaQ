import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Info } from 'lucide-react'

export interface InfoHintProps {
  /** Explanation shown in the tooltip and announced as the button label. */
  detail: string
  className?: string
}

/**
 * Compact clickable/hoverable info affordance (#shopping warnings). The visual
 * glyph stays small; the transparent hit area keeps a 44px touch target. The
 * tooltip renders in a portal so row overflow clipping never cuts it off.
 */
export function InfoHint({ detail, className }: InfoHintProps) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const pointerTypeRef = useRef<string | null>(null)
  const tooltipId = useId()
  const [pinned, setPinned] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [position, setPosition] = useState<{
    left: number
    top: number
    placement: 'above' | 'below'
  } | null>(null)
  const open = pinned || hovered || focused

  const updatePosition = () => {
    const button = buttonRef.current
    if (!button || typeof window === 'undefined') {
      return
    }
    const rect = button.getBoundingClientRect()
    const halfWidth = 116
    const left = Math.min(
      window.innerWidth - 8 - halfWidth,
      Math.max(8 + halfWidth, rect.left + rect.width / 2)
    )
    const placement = rect.top < 96 ? 'below' : 'above'
    setPosition({
      left,
      top: placement === 'below' ? rect.bottom + 6 : rect.top - 6,
      placement,
    })
  }

  useEffect(() => {
    if (!open) {
      return
    }
    updatePosition()
    const handlePointerDown = (event: PointerEvent) => {
      if (buttonRef.current && !buttonRef.current.contains(event.target as Node)) {
        setPinned(false)
        setHovered(false)
        setFocused(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPinned(false)
        setHovered(false)
        setFocused(false)
      }
    }
    const handleScrollOrResize = () => updatePosition()

    window.addEventListener('pointerdown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('scroll', handleScrollOrResize, true)
    window.addEventListener('resize', handleScrollOrResize)
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('scroll', handleScrollOrResize, true)
      window.removeEventListener('resize', handleScrollOrResize)
    }
  }, [open])

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={detail}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onMouseEnter={() => {
          if (pointerTypeRef.current !== 'touch' && pointerTypeRef.current !== 'pen') {
            setHovered(true)
          }
        }}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => {
          if (pointerTypeRef.current !== 'touch' && pointerTypeRef.current !== 'pen') {
            setFocused(true)
          }
        }}
        onBlur={() => {
          setFocused(false)
          setPinned(false)
          setHovered(false)
          pointerTypeRef.current = null
        }}
        onPointerDown={(event) => {
          pointerTypeRef.current = event.pointerType
          event.stopPropagation()
        }}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          const isTouch = pointerTypeRef.current === 'touch' || pointerTypeRef.current === 'pen'
          if (pinned) {
            setPinned(false)
            setFocused(false)
            if (isTouch) {
              setHovered(false)
            }
            buttonRef.current?.blur()
            return
          }
          updatePosition()
          setPinned(true)
        }}
        className={`relative inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-current after:absolute after:-inset-[14px] after:content-[""] ${className ?? ''}`}
      >
        <Info className="h-3 w-3" aria-hidden="true" />
      </button>
      {open && position && typeof document !== 'undefined'
        ? createPortal(
            <span
              id={tooltipId}
              role="tooltip"
              style={{ left: position.left, top: position.top }}
              className={`pointer-events-none fixed z-[60] w-max max-w-[232px] -translate-x-1/2 rounded-lg border border-a1-gold-line-strong bg-a1-espresso px-2.5 py-1.5 text-left text-xs font-medium leading-snug text-a1-cream shadow-[var(--a1-shadow-hero)] ${position.placement === 'above' ? '-translate-y-full' : ''}`}
            >
              {detail}
            </span>,
            document.body
          )
        : null}
    </>
  )
}
