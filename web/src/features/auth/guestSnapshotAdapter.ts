import type { GuestSnapshotDto } from '../../lib/account-queries'
import type { GuestStoreV1 } from '../../lib/guest-contract'

export const SESSION_IMPORT_DISMISSED_KEY = 'rumaq:v2:import-dismissed'
export const SESSION_IMPORT_DISMISSED_EVENT = 'rumaq:import-dismissed-changed'
export const PROFILE_SIGN_IN_DISMISSED_KEY = 'rumaq:v2:profile-signin-dismissed'
export const PROFILE_SIGN_IN_DISMISSED_EVENT = 'rumaq:profile-signin-dismissed-changed'
export const OPEN_IMPORT_PREVIEW_EVENT = 'rumaq:open-import-preview'

export {
  SESSION_HINT_COOKIE_NAME,
  SESSION_SIGNED_IN_HINT_EVENT,
  SESSION_SIGNED_IN_HINT_KEY,
  clearSignedInHint,
  hasSignedInHint,
  setSignedInHint,
  subscribeSignedInHint,
} from '../../lib/session-hint'

const MAX_IMPORT_ITEMS = 200
const MAX_KEYWORD_LENGTH = 80
const MAX_CUSTOM_LABEL_LENGTH = 160
const MAX_UNIT_LABEL_LENGTH = 40
const MAX_NOTE_LENGTH = 300
const MIN_QUANTITY = 0.001
const MAX_QUANTITY = 999999
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

function clampQuantity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 1
  }
  return Math.min(MAX_QUANTITY, Math.max(MIN_QUANTITY, value))
}

function sanitizeUnitLabel(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const sliced = value.trim().slice(0, MAX_UNIT_LABEL_LENGTH)
  return sliced.length > 0 ? sliced : null
}

function sanitizeNote(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  return value.slice(0, MAX_NOTE_LENGTH)
}

/**
 * Converts a local GuestStoreV1 object into a schema-compliant POST /account/import/preview
 * snapshot DTO matching server/src/modules/account/schemas.ts limits.
 */
export function toGuestSnapshotDto(store: GuestStoreV1): GuestSnapshotDto {
  const watchlist: NonNullable<GuestSnapshotDto['watchlist']> = []
  for (const item of store.watchlistItems) {
    if (watchlist.length >= MAX_IMPORT_ITEMS) {
      break
    }
    if (item.kind === 'product') {
      if (isValidUuid(item.productId)) {
        watchlist.push({ kind: 'product', productId: item.productId })
      }
    } else if (item.kind === 'keyword' && typeof item.keyword === 'string') {
      const keyword = item.keyword.trim().slice(0, MAX_KEYWORD_LENGTH)
      if (keyword.length > 0) {
        watchlist.push({ kind: 'keyword', keyword })
      }
    }
  }

  const shoppingList: NonNullable<GuestSnapshotDto['shoppingList']> = []
  for (const item of store.shoppingList.items) {
    if (shoppingList.length >= MAX_IMPORT_ITEMS) {
      break
    }
    const quantity = clampQuantity(item.quantity)
    const unitLabel = sanitizeUnitLabel(item.unitLabel)
    const checked = Boolean(item.checked)
    const note = sanitizeNote(item.note)

    if (item.kind === 'offer') {
      if (isValidUuid(item.offerId)) {
        shoppingList.push({
          kind: 'offer',
          offerId: item.offerId,
          productId: isValidUuid(item.productId) ? item.productId : null,
          quantity,
          unitLabel,
          checked,
          note,
        })
      }
    } else if (item.kind === 'product') {
      if (isValidUuid(item.productId)) {
        shoppingList.push({
          kind: 'product',
          productId: item.productId,
          quantity,
          unitLabel,
          checked,
          note,
        })
      }
    } else if (item.kind === 'custom') {
      const rawLabel = item.customLabel ?? item.displaySnapshot?.name ?? ''
      const label =
        typeof rawLabel === 'string' ? rawLabel.trim().slice(0, MAX_CUSTOM_LABEL_LENGTH) : ''
      if (label.length > 0) {
        shoppingList.push({
          kind: 'custom',
          customLabel: label,
          quantity,
          unitLabel,
          checked,
          note,
        })
      }
    }
  }

  return {
    schemaVersion: 1,
    settings: {
      locale: store.locale === 'en' ? 'en' : 'id',
      retailerRegionId: isValidUuid(store.retailerRegionId) ? store.retailerRegionId : null,
    },
    watchlist,
    shoppingList,
  }
}

interface SessionDismissal {
  read: () => boolean
  mark: () => void
  clear: () => void
  subscribe: (onStoreChange: () => void) => () => void
}

/**
 * One-shot `'1'` flag in sessionStorage, cleared on sign-out, with a window event so
 * mounted consumers re-read through useSyncExternalStore.
 */
function createSessionDismissal(key: string, eventName: string): SessionDismissal {
  return {
    read() {
      if (typeof window === 'undefined') {
        return false
      }
      try {
        return window.sessionStorage.getItem(key) === '1'
      } catch {
        return false
      }
    },
    mark() {
      if (typeof window === 'undefined') {
        return
      }
      try {
        window.sessionStorage.setItem(key, '1')
        window.dispatchEvent(new CustomEvent(eventName))
      } catch {
        // Ignore sessionStorage restrictions in private browsing.
      }
    },
    clear() {
      if (typeof window === 'undefined') {
        return
      }
      try {
        window.sessionStorage.removeItem(key)
        window.dispatchEvent(new CustomEvent(eventName))
      } catch {
        // Ignore sessionStorage restrictions in private browsing.
      }
    },
    subscribe(onStoreChange: () => void) {
      if (typeof window === 'undefined') {
        return () => {}
      }
      window.addEventListener(eventName, onStoreChange)
      return () => {
        window.removeEventListener(eventName, onStoreChange)
      }
    },
  }
}

const importDismissal = createSessionDismissal(
  SESSION_IMPORT_DISMISSED_KEY,
  SESSION_IMPORT_DISMISSED_EVENT
)
const profileSignInDismissal = createSessionDismissal(
  PROFILE_SIGN_IN_DISMISSED_KEY,
  PROFILE_SIGN_IN_DISMISSED_EVENT
)

export const isImportDismissedForSession = importDismissal.read
export const markImportDismissedForSession = importDismissal.mark
export const clearImportDismissedForSession = importDismissal.clear
export const subscribeImportDismissed = importDismissal.subscribe

export const isProfileSignInDismissedForSession = profileSignInDismissal.read
export const markProfileSignInDismissedForSession = profileSignInDismissal.mark
export const clearProfileSignInDismissedForSession = profileSignInDismissal.clear
export const subscribeProfileSignInDismissed = profileSignInDismissal.subscribe

/**
 * Triggers the mounted ImportPreviewHost to open the explicit import preview modal.
 */
export function dispatchOpenImportPreview(): void {
  if (typeof window === 'undefined') {
    return
  }
  window.dispatchEvent(new CustomEvent(OPEN_IMPORT_PREVIEW_EVENT))
}
