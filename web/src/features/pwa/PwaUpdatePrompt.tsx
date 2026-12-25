import { RefreshCw, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useRegisterSW } from 'virtual:pwa-register/react'

/**
 * Non-blocking, WCAG 2.2 AA prompt-to-update toast (`registerType: 'prompt'`).
 * Waits for explicit user confirmation before posting SKIP_WAITING and reloading.
 */
export function PwaUpdatePrompt() {
  const { t } = useTranslation()
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW()

  if (!needRefresh) {
    return null
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="pwa-update-prompt"
      className="fixed bottom-[calc(80px+env(safe-area-inset-bottom))] right-4 z-50 flex max-w-sm items-center gap-2.5 rounded-2xl border border-line-2 bg-surface px-4 py-2.5 text-sm font-semibold text-ink shadow-lg"
    >
      <RefreshCw className="h-4 w-4 shrink-0 text-berry" aria-hidden="true" />
      <span className="min-w-0 flex-1">{t('pwa.updateAvailable')}</span>
      <button
        type="button"
        onClick={() => {
          void updateServiceWorker(true)
        }}
        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-berry px-3.5 text-xs font-bold text-white hover:bg-berry-deep"
      >
        {t('pwa.reload')}
      </button>
      <button
        type="button"
        onClick={() => setNeedRefresh(false)}
        aria-label={t('common.close')}
        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-ink-2 hover:bg-surface-2 hover:text-ink"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}
