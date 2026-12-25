/**
 * Module store for the add-to-Belanja confirmation toast (#1040).
 *
 * `toggleOfferInShopping` in `personal-actions.ts` is the single choke point every
 * card surface (Home, Promos, campaign product tab, brochure zoom) and the product
 * page use, so the toast is raised there on a successful add and rendered once by
 * the root-mounted `ShoppingAddedToast` host — no per-page toast state.
 */
export const SHOPPING_ADDED_TOAST_DURATION_MS = 3000

let activeToken: number | null = null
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
  return activeToken
}

/** Show the confirmation toast, replacing/restarting any toast already on screen. */
export function showShoppingAddedToast(): void {
  nextToken += 1
  activeToken = nextToken
  emit()
}

/**
 * Hide the toast. Pass a `token` to dismiss only that toast, so a timer from a
 * replaced toast never closes the newer one.
 */
export function dismissShoppingAddedToast(token?: number): void {
  if (activeToken === null) {
    return
  }
  if (token !== undefined && token !== activeToken) {
    return
  }
  activeToken = null
  emit()
}

/** Drop the toast without notifying (host unmount cleanup). */
export function resetShoppingAddedToast(): void {
  activeToken = null
}
