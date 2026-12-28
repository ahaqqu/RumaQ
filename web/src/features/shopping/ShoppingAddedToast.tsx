import { CheckCircle2, ListChecks } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ShoppingListPickerModal } from '../../components/ShoppingListPickerModal'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import {
  SHOPPING_ADDED_TOAST_ACTION_DURATION_MS,
  SHOPPING_ADDED_TOAST_DURATION_MS,
  dismissShoppingAddedToast,
  getShoppingAddedToastState,
  resetShoppingAddedToast,
  showShoppingAssignmentToast,
  subscribeShoppingAddedToast,
} from '../../lib/shopping-toast'

interface PickerState {
  offer: PublicOfferDto
  regionId: string | null
}

/**
 * Root-mounted confirmation toast for adding an offer to Belanja (#1040).
 * Sits above the mobile bottom bar like the other shell toasts and dismisses
 * itself after the regular or action duration; repeated adds replace the toast
 * and restart the timer. When the signed-in account has another list the toast
 * offers a picker to move the just-added offer to that list.
 */
export function ShoppingAddedToast() {
  const { t } = useTranslation()
  const [pickerState, setPickerState] = useState<PickerState | null>(null)
  const state = useSyncExternalStore(
    subscribeShoppingAddedToast,
    getShoppingAddedToastState,
    () => null
  )
  const token = state?.token ?? null
  const actionable = Boolean(state?.kind === 'added' && state.offer && state.canMove)

  useEffect(() => {
    if (token === null) {
      return
    }
    const timer = window.setTimeout(
      () => {
        dismissShoppingAddedToast(token)
      },
      actionable ? SHOPPING_ADDED_TOAST_ACTION_DURATION_MS : SHOPPING_ADDED_TOAST_DURATION_MS
    )
    return () => window.clearTimeout(timer)
  }, [actionable, token])

  // The toast is transient shell state: a host unmount drops it silently so the
  // store never carries a stale toast into the next mount.
  useEffect(() => resetShoppingAddedToast, [])

  const message =
    state === null
      ? null
      : state.kind === 'moved'
        ? t('shopping.movedToast', { list: state.listName ?? '' })
        : state.listName
          ? t('shopping.addedToastToList', { list: state.listName })
          : t('shopping.addedToast')

  const openPicker = () => {
    if (!state?.offer || token === null) {
      return
    }
    const offer = state.offer
    const regionId = state.regionId ?? null
    dismissShoppingAddedToast(token)
    setPickerState({ offer, regionId })
  }

  return (
    <>
      {state !== null ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="shopping-added-toast"
          className="pointer-events-none fixed inset-x-4 bottom-[calc(80px+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-sm flex-wrap items-center gap-x-2.5 gap-y-2 rounded-2xl border border-a1-gold-line-strong bg-a1-espresso px-4 py-3 text-sm font-semibold text-a1-cream shadow-[var(--a1-shadow-hero)]"
        >
          <CheckCircle2 className="h-5 w-5 shrink-0 text-a1-gold-hi" aria-hidden="true" />
          <span className="min-w-0 flex-1">{message}</span>
          {actionable ? (
            <button
              type="button"
              onClick={openPicker}
              aria-label={t('shopping.moveToListAria')}
              title={t('shopping.moveToListAria')}
              className="pointer-events-auto inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-a1-gold-line-strong bg-a1-wash-on-dark px-3 text-xs font-bold text-a1-gold-hi transition-colors hover:bg-a1-wash-on-dark-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
            >
              <ListChecks className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('shopping.moveToListAction')}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {pickerState ? (
        <ShoppingListPickerModal
          open
          offer={pickerState.offer}
          regionId={pickerState.regionId}
          onClose={() => setPickerState(null)}
          onCompleted={showShoppingAssignmentToast}
        />
      ) : null}
    </>
  )
}
