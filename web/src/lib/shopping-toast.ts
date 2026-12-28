import type { PublicOfferDto } from '../fixtures/catalog-fixtures'

/**
 * Module store for the add-to-Belanja confirmation toast (#1040).
 *
 * `toggleOfferInShopping` in `personal-actions.ts` is the single choke point every
 * card surface (Home, Promos, campaign product tab, brochure zoom) and the product
 * page use, so the toast is raised there on a successful add and rendered once by
 * the root-mounted `ShoppingAddedToast` host — no per-page toast state.
 */
export const SHOPPING_ADDED_TOAST_DURATION_MS = 3000
/** Actionable toasts stay longer so the move-to-list target is easy to tap. */
export const SHOPPING_ADDED_TOAST_ACTION_DURATION_MS = 6000

export type ShoppingToastKind = 'added' | 'moved'

export interface ShoppingToastPayload {
  /** Added-to-default toast can offer a picker to move the offer to another list. */
  offer?: PublicOfferDto
  listName?: string | null
  regionId?: string | null
  canMove?: boolean
}

export interface ShoppingToastState extends ShoppingToastPayload {
  token: number
  kind: ShoppingToastKind
}

let activeToast: ShoppingToastState | null = null
let nextToken = 0
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function subscribeShoppingAddedToast(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getShoppingAddedToastToken(): number | null {
  return activeToast?.token ?? null
}

export function getShoppingAddedToastState(): ShoppingToastState | null {
  return activeToast
}

/** Show the confirmation toast, replacing/restarting any toast already on screen. */
export function showShoppingAddedToast(payload: ShoppingToastPayload = {}): void {
  nextToken += 1
  activeToast = { ...payload, token: nextToken, kind: 'added' }
  emit()
}

/** Confirmation after moving an offer to another list or adding from the picker. */
export function showShoppingMovedToast(listName: string): void {
  nextToken += 1
  activeToast = { token: nextToken, kind: 'moved', listName }
  emit()
}

/** Raises the right confirmation after a list-picker action; no-op when unchanged. */
export function showShoppingAssignmentToast(result: {
  action: 'added' | 'moved' | 'unchanged'
  listName: string
}): void {
  if (result.action === 'moved') {
    showShoppingMovedToast(result.listName)
    return
  }
  if (result.action === 'added') {
    showShoppingAddedToast({ listName: result.listName })
  }
}

/**
 * Hide the toast. Pass a `token` to dismiss only that toast, so a timer from a
 * replaced toast never closes the newer one.
 */
export function dismissShoppingAddedToast(token?: number): void {
  if (activeToast === null) {
    return
  }
  if (token !== undefined && token !== activeToast.token) {
    return
  }
  activeToast = null
  emit()
}

/** Drop the toast without notifying (host unmount cleanup). */
export function resetShoppingAddedToast(): void {
  activeToast = null
}
