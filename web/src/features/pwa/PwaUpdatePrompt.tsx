import { RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useRegisterSW } from 'virtual:pwa-register/react'

/** How long the update notice stays readable before the automatic reload. */
export const PWA_RELOAD_DELAY_MS = 1500

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false
  }
  if (target instanceof HTMLElement && target.isContentEditable) {
    return true
  }
  return EDITABLE_TAGS.has(target.tagName)
}

function shouldDeferReload(): boolean {
  return document.visibilityState === 'hidden' || isEditableElement(document.activeElement)
}

function reloadBrowser(): void {
  window.location.reload()
}

export interface PwaUpdatePromptProps {
  /** Override the browser reload; tests inject a spy. */
  reloadPage?: () => void
}

/**
 * Update notice for `registerType: 'autoUpdate'`.
 *
 * With `autoUpdate`, a new service worker calls `skipWaiting()` and claims open
 * clients. Supplying `onNeedReload` stops `useRegisterSW` from reloading the
 * page itself, so this component owns the single reload path (#1047): it
 * announces the reload via a polite status region, then reloads with no user tap.
 *
 * The reload is deferred while an editable element has focus or the tab is
 * hidden, and runs as soon as the user stops typing or returns to the tab.
 */
export function PwaUpdatePrompt({ reloadPage = reloadBrowser }: PwaUpdatePromptProps = {}) {
  const { t } = useTranslation()
  const [reloadPending, setReloadPending] = useState(false)
  const [noticeElapsed, setNoticeElapsed] = useState(false)
  const [reloadDeferred, setReloadDeferred] = useState(false)
  const reloadPageRef = useRef(reloadPage)
  const hasReloadedRef = useRef(false)

  useEffect(() => {
    reloadPageRef.current = reloadPage
  }, [reloadPage])

  const handleNeedReload = useCallback(() => {
    setReloadPending(true)
  }, [])

  // `useRegisterSW` captures `onNeedReload` in its first-render state initializer,
  // so the handler is a stable callback that only touches a stable setter.
  useRegisterSW({ onNeedReload: handleNeedReload })

  useEffect(() => {
    if (!reloadPending) {
      return
    }
    const timer = window.setTimeout(() => {
      setNoticeElapsed(true)
    }, PWA_RELOAD_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [reloadPending])

  useEffect(() => {
    if (!reloadPending) {
      return
    }
    const sync = () => {
      setReloadDeferred(shouldDeferReload())
    }
    const handleFocusChange = (event: FocusEvent) => {
      const next = event.type === 'focusin' ? event.target : event.relatedTarget
      setReloadDeferred(document.visibilityState === 'hidden' || isEditableElement(next))
    }
    sync()
    document.addEventListener('focusin', handleFocusChange)
    document.addEventListener('focusout', handleFocusChange)
    document.addEventListener('visibilitychange', sync)
    return () => {
      document.removeEventListener('focusin', handleFocusChange)
      document.removeEventListener('focusout', handleFocusChange)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [reloadPending])

  useEffect(() => {
    if (!reloadPending || !noticeElapsed || reloadDeferred || hasReloadedRef.current) {
      return
    }
    hasReloadedRef.current = true
    reloadPageRef.current()
  }, [reloadPending, noticeElapsed, reloadDeferred])

  if (!reloadPending) {
    return null
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="pwa-update-prompt"
      className="fixed bottom-[calc(80px+env(safe-area-inset-bottom))] right-4 z-50 flex max-w-sm items-center gap-2.5 rounded-2xl border border-a1-gold-line-strong bg-a1-espresso px-4 py-2.5 text-sm font-semibold text-a1-cream shadow-[var(--a1-shadow-hero)]"
    >
      <RefreshCw
        className="h-4 w-4 shrink-0 animate-spin text-a1-gold-hi motion-reduce:animate-none"
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1">{t('pwa.updateReloading')}</span>
    </div>
  )
}
