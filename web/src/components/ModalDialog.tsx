import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'

export interface ModalDialogProps {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  children: ReactNode
  className?: string
  closeDisabled?: boolean
  /**
   * `light` keeps the v1 white dialog (admin/editorial callers); `a1` upgrades
   * the panel to the porcelain A1 gradient with a gold hairline for dark A1
   * surfaces (#1163, #1164). Both keep the berry focus ring and light controls.
   */
  tone?: 'light' | 'a1'
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Accessible modal dialog with focus trapping, Escape dismissal, and trigger focus restoration.
 */
export function ModalDialog({
  open,
  onClose,
  title,
  description,
  children,
  className,
  closeDisabled = false,
  tone = 'light',
}: ModalDialogProps) {
  const { t } = useTranslation()
  const titleId = useId()
  const descId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!open || typeof document === 'undefined') {
      return
    }

    triggerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null

    const panel = panelRef.current
    if (panel) {
      const firstFocusable = panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
      if (firstFocusable) {
        firstFocusable.focus()
      } else {
        panel.focus()
      }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!closeDisabled) {
          event.preventDefault()
          onCloseRef.current()
        }
        return
      }
      if (event.key !== 'Tab' || !panelRef.current) {
        return
      }
      const focusables = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((el) => el.offsetParent !== null || el === document.activeElement)
      if (focusables.length === 0) {
        event.preventDefault()
        panelRef.current.focus()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (event.shiftKey) {
        if (
          document.activeElement === first ||
          !panelRef.current.contains(document.activeElement)
        ) {
          event.preventDefault()
          last.focus()
        }
      } else if (
        document.activeElement === last ||
        !panelRef.current.contains(document.activeElement)
      ) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      if (triggerRef.current && triggerRef.current.isConnected) {
        triggerRef.current.focus()
      }
    }
  }, [open, closeDisabled])

  if (!open) {
    return null
  }

  return (
    <div
      className={cn(
        'fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-[2px]',
        tone === 'a1' ? 'bg-[#0c0908]/70' : 'bg-dark/55'
      )}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !closeDisabled) {
          // Prevent the browser's default mousedown focus change so the unmount
          // cleanup can restore the trigger instead of the overlay/main taking focus.
          event.preventDefault()
          onClose()
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={cn(
          'max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-2xl p-5 text-ink',
          tone === 'a1'
            ? 'a1-panel border-a1-gold-line-strong'
            : 'border border-line-2 bg-surface shadow-xl',
          className
        )}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-lg font-bold leading-snug text-ink">
              {title}
            </h2>
            {description ? (
              <p id={descId} className="mt-1 text-sm text-ink-2">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            disabled={closeDisabled}
            onClick={onClose}
            aria-label={t('common.close')}
            className={cn(
              // Circular close control, matching the BrochureFullscreen
              // prev/next/close family (gold hairline, 44px circle): the A1
              // tone reuses the exact cream surface + espresso content, the
              // light tone keeps the neutral white surface.
              'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border disabled:opacity-50',
              tone === 'a1'
                ? 'border-a1-gold-line-strong bg-a1-cream text-a1-espresso transition-colors hover:bg-a1-cream-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a1-gold-hi'
                : 'border-line-control bg-surface text-ink transition-colors hover:bg-surface-2'
            )}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  )
}
