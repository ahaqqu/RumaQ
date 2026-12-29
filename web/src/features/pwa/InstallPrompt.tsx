import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Plus, Share, Smartphone, X } from 'lucide-react'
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
 * Dismissible add-to-home-screen hint (#1142).
 *
 * Visible only from the 2nd visit and never in standalone/TWA mode. Chromium
 * uses the stored `beforeinstallprompt` event behind a "Pasang" CTA; iOS Safari
 * opens a 2-step instructions sheet. The first dismissal starts a 30-day
 * cool-off, the second is permanent (device-local).
 */
export function InstallPrompt({ surface }: InstallPromptProps) {
  const { t } = useTranslation()
  const isMounted = useHydrated()
  const { state, install, dismiss } = useInstallPrompt()
  const titleId = useId()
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
          aria-labelledby={titleId}
          data-testid={`pwa-install-prompt-${surface}`}
          className="a1-panel rounded-2xl p-4 text-ink"
        >
          <div className="flex items-start gap-3">
            <span
              aria-hidden="true"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gold-soft text-gold-ink"
            >
              <Smartphone className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2
                id={titleId}
                className="font-display text-[19px] font-bold leading-snug tracking-[-0.2px] text-ink"
              >
                {t('pwa.install.title')}
              </h2>
              <p className="mt-1 text-[13.5px] font-medium leading-relaxed text-ink-2">
                {t('pwa.install.body')}
              </p>
            </div>
            <button
              type="button"
              aria-label={t('pwa.install.dismiss')}
              data-testid={`pwa-install-dismiss-${surface}`}
              onClick={handleDismiss}
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line-control bg-surface text-ink-2 transition-colors hover:bg-surface-2"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid={`pwa-install-cta-${surface}`}
              onClick={handleInstall}
              className="a1-gold-cta inline-flex min-h-[44px] min-w-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-a1-espresso"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('pwa.install.cta')}</span>
            </button>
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
                  <button
                    type="button"
                    data-testid="pwa-install-ios-done"
                    onClick={() => setIosSheetOpen(false)}
                    className="a1-gold-cta inline-flex min-h-[44px] min-w-[44px] items-center rounded-xl px-4 text-sm font-bold text-a1-espresso"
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
