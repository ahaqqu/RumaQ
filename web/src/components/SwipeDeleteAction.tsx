import { Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { SwipeAction } from './SwipeAction'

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
    <SwipeAction
      revealWidth={revealWidth}
      reveal={reveal}
      swipeOpen={swipeOpen}
      dragging={dragging}
      groupLabel={groupLabel}
      label={t('common.delete')}
      ariaLabel={deleteLabel}
      icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
      onAction={onDelete}
      onFocusOpen={onFocusOpen}
      actionClassName="bg-berry-soft text-berry-deep hover:bg-berry-soft-hover"
    />
  )
}
