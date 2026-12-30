import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Plus, Share, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import { useHydrated } from '../../lib/use-hydrated'
import { useInstallPrompt } from './use-install-prompt'

export type InstallPromptSurface = 'home' | 'profile'

export interface InstallPromptProps {
  /**
   * Where the in-flow card is rendered: Profil (inline card near the guest /
   * account card) or Home (end of feed). Both are in-flow and never fixed.
   */
  surface: InstallPromptSurface
}

/**
 * Dismissible add-to-home-screen hint (#1142), compact one-row form (owner
 * refinement 2026-12-30: no header and no icon — it is only a hint).
 *
 * Visible only from the 2nd visit and never in standalone/TWA mode. Chromium
 * uses the stored `beforeinstallprompt` event behind a "Pasang" CTA; iOS Safari
 * opens a 2-step instructions sheet. Closing is permanent on the first
 * dismissal (device-local), so uninterested shoppers are never re-asked.
 */
export function InstallPrompt({ surface }: InstallPromptProps) {
  const { t } = useTranslation()
  const isMounted = useHydrated()
  const { state, install, dismiss } = useInstallPrompt()
  const [iosSheetOpen, setIosSheetOpen] = useState(false)
  const [hiddenNotice, setHiddenNotice] = useState(false)

  if (!isMounted) {
    return null
  }

  const showCard = state.state === 'chromium' || state.state === 'ios'
  if (!showCard && !hiddenNotice) {
    return null
  }

  const handleDismiss = () => {
    dismiss()
    setHiddenNotice(true)
  }

  const handleInstall = () => {
    setHiddenNotice(false)
    if (state.state === 'ios') {
      setIosSheetOpen(true)
      return
    }
    if (state.state !== 'chromium') {
      return
    }
    void install().then((outcome) => {
      if (outcome === 'dismissed' || outcome === 'unavailable') {
        setHiddenNotice(true)
      }
    })
  }

  const renderIosSheet = iosSheetOpen && state.state === 'ios' && typeof document !== 'undefined'

  return (
    <>
      {showCard ? (
        <section
          role="region"
          aria-label={t('pwa.install.title')}
          data-testid={`pwa-install-prompt-${surface}`}
          className="a1-panel rounded-2xl p-3 text-ink"
        >
          <div className="flex items-center gap-2.5">
            <p className="min-w-0 flex-1 text-[13px] font-medium leading-snug text-ink-2">
              {t('pwa.install.body')}
            </p>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-testid={`pwa-install-cta-${surface}`}
                onClick={handleInstall}
                className="a1-secondary-cta inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 rounded-xl px-3 text-sm font-bold text-a1-cream"
              >
                <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                {t('pwa.install.cta')}
              </button>
              {/* Compact close: 24px visual with the standard 44px hit box
                  through the `after` pseudo (owner refinement 2026-12-30). */}
              <button
                type="button"
                aria-label={t('pwa.install.dismiss')}
                data-testid={`pwa-install-dismiss-${surface}`}
                onClick={handleDismiss}
                className="relative inline-flex h-6 w-6 items-center justify-center rounded-lg text-ink-2 transition-colors after:absolute after:-inset-2.5 after:content-[''] hover:text-ink"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {hiddenNotice && !showCard ? (
        <p
          role="status"
          aria-live="polite"
          data-testid={`pwa-install-dismissed-status-${surface}`}
          className="sr-only"
        >
          {t('pwa.install.hiddenStatus')}
        </p>
      ) : null}

      {renderIosSheet
        ? createPortal(
            <ModalDialog
              open
              onClose={() => setIosSheetOpen(false)}
              title={t('pwa.install.ios.title')}
              tone="a1"
              className="max-w-md"
            >
              <div data-testid="pwa-install-ios-sheet" className="space-y-4">
                <ol className="space-y-3">
                  <li className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gold-soft text-sm font-bold text-gold-ink"
                    >
                      1
                    </span>
                    <p className="min-w-0 flex-1 text-sm font-semibold leading-relaxed text-ink">
                      {t('pwa.install.ios.step1')}
                    </p>
                    <Share className="mt-0.5 h-5 w-5 shrink-0 text-berry-deep" aria-hidden="true" />
                  </li>
                  <li className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gold-soft text-sm font-bold text-gold-ink"
                    >
                      2
                    </span>
                    <p className="min-w-0 flex-1 text-sm font-semibold leading-relaxed text-ink">
                      {t('pwa.install.ios.step2')}
                    </p>
                    <Plus className="mt-0.5 h-5 w-5 shrink-0 text-berry-deep" aria-hidden="true" />
                  </li>
                </ol>
                <div className="flex justify-end">
                  {/* Owner refinement 2026-12-30: "Selesai" only closes the
                      sheet — neutral outline, not the gold confirm. */}
                  <button
                    type="button"
                    data-testid="pwa-install-ios-done"
                    onClick={() => setIosSheetOpen(false)}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
                  >
                    {t('pwa.install.ios.done')}
                  </button>
                </div>
              </div>
            </ModalDialog>,
            document.body
          )
        : null}
    </>
  )
}
