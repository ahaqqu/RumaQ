import { useEffect } from 'react'
import { Lightbulb } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { dismissFullscreenCoach } from '../../lib/coach-marks'

export interface FullscreenCoachMarkProps {
  /** The popover only renders when the fullscreen entry exists on the page. */
  open: boolean
}

/**
 * One-time, one-step hint (owner refinement 2027-01-02): a single porcelain
 * popover anchored under the campaign detail's fullscreen button that teaches
 * the fullscreen brochure mode. There is deliberately no next step — one
 * screen, one sentence, one "Mengerti" button, shown once per device. Any
 * dismissal ("Mengerti", opening the fullscreen brochure, or a tap anywhere
 * else) is permanent (`rumaq:coach:fullscreen`), so the shopper is never
 * re-taught a feature they have already seen.
 */
export function FullscreenCoachMark({ open }: FullscreenCoachMarkProps) {
  const { t } = useTranslation()

  // One dismissal path for the whole page: a tap anywhere outside the popover
  // (the fullscreen button keeps its own click, which dismisses through its
  // open handler). The capture listener observes without intercepting.
  useEffect(() => {
    if (!open || typeof document === 'undefined') {
      return
    }
    const onDocumentPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) {
        return
      }
      if (
        event.target.closest('[data-testid="fullscreen-coach-mark"]') ||
        event.target.closest('[data-testid="campaign-open-fullscreen"]')
      ) {
        return
      }
      dismissFullscreenCoach()
    }
    document.addEventListener('pointerdown', onDocumentPointerDown, true)
    return () => document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  }, [open])

  if (!open) {
    return null
  }

  return (
    <div
      role="status"
      data-testid="fullscreen-coach-mark"
      className="a1-panel absolute right-0 top-full z-30 mt-2 w-64 max-w-[calc(100vw-2.5rem)] rounded-xl p-3 text-left text-ink"
    >
      <p className="flex items-start gap-1.5 text-xs font-semibold leading-4 text-ink-2">
        <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-gold-ink" aria-hidden="true" />
        <span>{t('campaigns.fullscreenCoachBody')}</span>
      </p>
      <button
        type="button"
        data-testid="fullscreen-coach-dismiss"
        onClick={dismissFullscreenCoach}
        className="a1-gold-cta mt-2 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl px-3 text-xs font-bold text-a1-espresso"
      >
        {t('common.gotIt')}
      </button>
    </div>
  )
}
