import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

export interface SwipeActionProps {
  revealWidth: number
  reveal: number
  swipeOpen: boolean
  dragging: boolean
  groupLabel: string
  label: string
  ariaLabel: string
  icon: ReactNode
  onAction: () => void
  onFocusOpen: () => void
  pressed?: boolean
  actionClassName?: string
}

/**
 * Left-swipe action tray shared by Belanja/Favorit delete and compact Home
 * add-to-Shopping actions. The tray is exactly `revealWidth` wide and slides in
 * from the row's right edge.
 */
export function SwipeAction({
  revealWidth,
  reveal,
  swipeOpen,
  dragging,
  groupLabel,
  label,
  ariaLabel,
  icon,
  onAction,
  onFocusOpen,
  pressed,
  actionClassName,
}: SwipeActionProps) {
  return (
    <div
      role="group"
      aria-label={groupLabel}
      data-swipe-actions
      className={cn(
        'absolute inset-y-0 right-0 z-10 flex overflow-hidden',
        !dragging && 'transition-transform duration-200 ease-out',
        !swipeOpen && !dragging && 'pointer-events-none'
      )}
      style={{ width: `${revealWidth}px`, transform: `translateX(${revealWidth - reveal}px)` }}
      onFocus={onFocusOpen}
    >
      <button
        type="button"
        onClick={onAction}
        aria-label={ariaLabel}
        aria-pressed={pressed}
        className={cn(
          'flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 px-1 text-xs font-bold leading-none transition-colors',
          actionClassName
        )}
      >
        {icon}
        <span>{label}</span>
      </button>
    </div>
  )
}
