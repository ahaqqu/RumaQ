import { RefreshCw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useRegisterSW } from 'virtual:pwa-register/react'

/** How long the update notice stays readable before the automatic reload. */
export const PWA_RELOAD_DELAY_MS = 1000

function reloadBrowser(): void {
  window.location.reload()
}

export interface PwaUpdatePromptProps {
  /** Override the browser reload; tests inject a spy. */
  reloadPage?: () => void
}

/**
 * Non-blocking, WCAG 2.2 AA update notice for `registerType: 'autoUpdate'`.
 *
 * A new service worker calls `skipWaiting()` and claims open clients, so
 * `useRegisterSW` reloads the page as soon as it activates (#1047). `onNeedReload`
 * lets the page announce that reload briefly instead of resetting silently; it
 * then reloads on its own with no user tap.
 */
export function PwaUpdatePrompt({ reloadPage = reloadBrowser }: PwaUpdatePromptProps = {}) {
  const { t } = useTranslation()
  const [reloadPending, setReloadPending] = useState(false)

  useRegisterSW({
    onNeedReload() {
      setReloadPending(true)
    },
  })

  useEffect(() => {
    if (!reloadPending) {
      return
    }
    const timer = window.setTimeout(reloadPage, PWA_RELOAD_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [reloadPending, reloadPage])

  if (!reloadPending) {
    return null
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="pwa-update-prompt"
      className="fixed bottom-[calc(80px+env(safe-area-inset-bottom))] right-4 z-50 flex max-w-sm items-center gap-2.5 rounded-2xl border border-line-2 bg-surface px-4 py-2.5 text-sm font-semibold text-ink shadow-lg"
    >
      <RefreshCw
        className="h-4 w-4 shrink-0 animate-spin text-berry motion-reduce:animate-none"
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">{t('pwa.updateReloading')}</span>
    </div>
  )
}
