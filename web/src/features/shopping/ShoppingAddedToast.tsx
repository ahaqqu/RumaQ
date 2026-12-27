import { CheckCircle2 } from 'lucide-react'
import { useEffect, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import {
  SHOPPING_ADDED_TOAST_DURATION_MS,
  dismissShoppingAddedToast,
  getShoppingAddedToastToken,
  resetShoppingAddedToast,
  subscribeShoppingAddedToast,
} from '../../lib/shopping-toast'

/**
 * Root-mounted confirmation toast for adding an offer to Belanja (#1040).
 * Sits above the mobile bottom bar like the other shell toasts and dismisses
 * itself after `SHOPPING_ADDED_TOAST_DURATION_MS`; repeated adds replace the
 * toast and restart the timer.
 */
export function ShoppingAddedToast() {
  const { t } = useTranslation()
  const token = useSyncExternalStore(
    subscribeShoppingAddedToast,
    getShoppingAddedToastToken,
    () => null
  )

  useEffect(() => {
    if (token === null) {
      return
    }
    const timer = window.setTimeout(() => {
      dismissShoppingAddedToast(token)
    }, SHOPPING_ADDED_TOAST_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [token])

  // The toast is transient shell state: a host unmount drops it silently so the
  // store never carries a stale toast into the next mount.
  useEffect(() => resetShoppingAddedToast, [])

  if (token === null) {
    return null
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="shopping-added-toast"
      className="pointer-events-none fixed bottom-[calc(80px+env(safe-area-inset-bottom))] right-4 z-50 flex max-w-sm items-center gap-2.5 rounded-2xl border border-a1-gold-line-strong bg-a1-espresso px-4 py-3 text-sm font-semibold text-a1-cream shadow-[var(--a1-shadow-hero)]"
    >
      <CheckCircle2 className="h-5 w-5 shrink-0 text-a1-gold-hi" aria-hidden="true" />
      <span className="min-w-0 flex-1">{t('shopping.addedToast')}</span>
    </div>
  )
}
