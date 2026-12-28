import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'

export interface SwipeDeleteActionProps {
  revealWidth: number
  reveal: number
  swipeOpen: boolean
  dragging: boolean
  groupLabel: string
  deleteLabel: string
  onDelete: () => void
  onFocusOpen: () => void
}

/**
 * Left-swipe delete tray shared by Belanja and Favorit rows. The tray is
 * exactly `revealWidth` wide and slides in from the row's right edge, so it
 * covers the underlying control (the Belanja quantity stepper) cleanly.
 */
export function SwipeDeleteAction({
  revealWidth,
  reveal,
  swipeOpen,
  dragging,
  groupLabel,
  deleteLabel,
  onDelete,
  onFocusOpen,
}: SwipeDeleteActionProps) {
  const { t } = useTranslation()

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
        onClick={onDelete}
        aria-label={deleteLabel}
        className="flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 bg-berry-soft px-1 text-xs font-bold leading-none text-berry-deep transition-colors hover:bg-berry-soft/80"
      >
        <Trash2 className="h-4 w-4" aria-hidden="true" />
        <span>{t('common.delete')}</span>
      </button>
    </div>
  )
}
