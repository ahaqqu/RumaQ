import type { GuestSnapshotDto } from '../../lib/account-queries'
import type { GuestStoreV1 } from '../../lib/guest-contract'

export const SESSION_IMPORT_DISMISSED_KEY = 'rumaq:v2:import-dismissed:v1'
export const SESSION_IMPORT_DISMISSED_EVENT = 'rumaq:import-dismissed-changed'
export const OPEN_IMPORT_PREVIEW_EVENT = 'rumaq:open-import-preview'

/**
 * Converts a local GuestStoreV1 object into the exact POST /account/import/preview snapshot DTO.
 */
export function toGuestSnapshotDto(store: GuestStoreV1): GuestSnapshotDto {
  const watchlist: NonNullable<GuestSnapshotDto['watchlist']> = []
  for (const item of store.watchlistItems) {
    if (item.kind === 'product' && item.productId) {
      watchlist.push({ kind: 'product', productId: item.productId })
    } else if (item.kind === 'keyword' && item.keyword && item.keyword.trim().length > 0) {
      watchlist.push({ kind: 'keyword', keyword: item.keyword.trim() })
    }
  }

  const shoppingList: NonNullable<GuestSnapshotDto['shoppingList']> = []
  for (const item of store.shoppingList.items) {
    if (item.kind === 'offer' && item.offerId) {
      shoppingList.push({
        kind: 'offer',
        offerId: item.offerId,
        productId: item.productId ?? null,
        quantity: item.quantity,
        unitLabel: item.unitLabel,
        checked: item.checked,
        note: item.note,
      })
    } else if (item.kind === 'product' && item.productId) {
      shoppingList.push({
        kind: 'product',
        productId: item.productId,
        quantity: item.quantity,
        unitLabel: item.unitLabel,
        checked: item.checked,
        note: item.note,
      })
    } else if (item.kind === 'custom') {
      const label = (item.customLabel ?? item.displaySnapshot?.name ?? '').trim()
      if (label.length > 0) {
        shoppingList.push({
          kind: 'custom',
          customLabel: label,
          quantity: item.quantity,
          unitLabel: item.unitLabel,
          checked: item.checked,
          note: item.note,
        })
      }
    }
  }

  return {
    schemaVersion: 1,
    settings: {
      locale: store.locale,
      retailerRegionId: store.retailerRegionId,
    },
    watchlist,
    shoppingList,
  }
}

export function isImportDismissedForSession(): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  try {
    return window.sessionStorage.getItem(SESSION_IMPORT_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

export function markImportDismissedForSession(): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.sessionStorage.setItem(SESSION_IMPORT_DISMISSED_KEY, '1')
    window.dispatchEvent(new CustomEvent(SESSION_IMPORT_DISMISSED_EVENT))
  } catch {
    // Ignore sessionStorage restrictions in private browsing.
  }
}

export function clearImportDismissedForSession(): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.sessionStorage.removeItem(SESSION_IMPORT_DISMISSED_KEY)
    window.dispatchEvent(new CustomEvent(SESSION_IMPORT_DISMISSED_EVENT))
  } catch {
    // Ignore sessionStorage restrictions in private browsing.
  }
}

export function subscribeImportDismissed(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  window.addEventListener(SESSION_IMPORT_DISMISSED_EVENT, onStoreChange)
  return () => {
    window.removeEventListener(SESSION_IMPORT_DISMISSED_EVENT, onStoreChange)
  }
}

/**
 * Triggers the mounted ImportPreviewHost to open the explicit import preview modal.
 */
export function dispatchOpenImportPreview(): void {
  if (typeof window === 'undefined') {
    return
  }
  window.dispatchEvent(new CustomEvent(OPEN_IMPORT_PREVIEW_EVENT))
}
