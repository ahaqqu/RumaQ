import { useSyncExternalStore } from 'react'
import type { AppLocale } from '../i18n'
import type { GuestSnapshotDto } from './account-queries'
import {
  GUEST_STORE_EVENT,
  GUEST_STORE_KEY,
  activeGuestLocale,
  createEmptyGuestStore,
  hasGuestStoreData,
  type GuestShoppingItem,
  type GuestStoreV1,
  type GuestWatchItem,
} from './guest-contract'

export {
  GUEST_STORE_EVENT,
  GUEST_STORE_KEY,
  activeGuestLocale,
  createEmptyGuestStore,
  hasGuestStoreData,
  type GuestShoppingItem,
  type GuestStoreV1,
  type GuestWatchItem,
} from './guest-contract'

export const MAX_GUEST_WATCH_ITEMS = 200
export const MAX_GUEST_SHOPPING_ITEMS = 200
export const GUEST_IMPORT_TRIGGER_EVENT = 'rumaq:open-import-preview'

export type GuestStorageErrorKind = 'quota' | 'unavailable' | null

const STORAGE_ERROR_EVENT = 'rumaq:guest-storage-error'
const SERVER_SNAPSHOT: GuestStoreV1 = createEmptyGuestStore('id')

let cachedRawJson: string | null | undefined
let cachedFallbackLocale: AppLocale | undefined
let cachedParsedStore: GuestStoreV1 = SERVER_SNAPSHOT
let lastStorageError: GuestStorageErrorKind = null

function makeLocalId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function setStorageError(next: GuestStorageErrorKind): void {
  if (lastStorageError === next) {
    return
  }
  lastStorageError = next
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STORAGE_ERROR_EVENT))
  }
}

function classifyStorageError(error: unknown): Exclude<GuestStorageErrorKind, null> {
  if (
    error instanceof DOMException &&
    (error.name === 'QuotaExceededError' || error.code === 22 || error.code === 1014)
  ) {
    return 'quota'
  }
  if (error instanceof Error && /quota/i.test(error.message)) {
    return 'quota'
  }
  return 'unavailable'
}

/**
 * Normalizes a watchlist keyword identically to `server/src/domain/personal.ts`:
 * NFKC normalization, trim, Indonesian locale lowercase, and collapsed internal whitespace.
 */
export function normalizeWatchKeyword(raw: string): string {
  return raw.normalize('NFKC').trim().toLocaleLowerCase('id-ID').replace(/\s+/g, ' ')
}

function sanitizeWatchItem(raw: unknown): GuestWatchItem | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const obj = raw as Partial<GuestWatchItem>
  if (obj.kind !== 'product' && obj.kind !== 'keyword') {
    return null
  }
  const localId =
    typeof obj.localId === 'string' && obj.localId ? obj.localId : makeLocalId('watch')
  const addedAt =
    typeof obj.addedAt === 'string' && obj.addedAt ? obj.addedAt : new Date().toISOString()

  if (obj.kind === 'product') {
    if (typeof obj.productId !== 'string' || !obj.productId.trim()) {
      return null
    }
    return {
      localId,
      kind: 'product',
      productId: obj.productId,
      displaySnapshot: obj.displaySnapshot,
      addedAt,
    }
  }

  if (typeof obj.keyword !== 'string') {
    return null
  }
  const trimmed = obj.keyword.trim().replace(/\s+/g, ' ')
  const keywordNormalized = normalizeWatchKeyword(trimmed)
  if (!keywordNormalized) {
    return null
  }
  return {
    localId,
    kind: 'keyword',
    keyword: trimmed,
    keywordNormalized,
    addedAt,
  }
}

function sanitizeShoppingItem(raw: unknown): GuestShoppingItem | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const obj = raw as Partial<GuestShoppingItem>
  if (obj.kind !== 'offer' && obj.kind !== 'product' && obj.kind !== 'custom') {
    return null
  }
  if (obj.kind === 'offer' && (typeof obj.offerId !== 'string' || !obj.offerId)) {
    return null
  }
  if (obj.kind === 'product' && (typeof obj.productId !== 'string' || !obj.productId)) {
    return null
  }
  if (obj.kind === 'custom' && (typeof obj.customLabel !== 'string' || !obj.customLabel.trim())) {
    return null
  }

  const quantity =
    typeof obj.quantity === 'number' && Number.isFinite(obj.quantity) && obj.quantity >= 1
      ? Math.min(999, Math.floor(obj.quantity))
      : 1

  return {
    localId: typeof obj.localId === 'string' && obj.localId ? obj.localId : makeLocalId('shop'),
    kind: obj.kind,
    offerId: obj.offerId,
    productId: obj.productId ?? null,
    customLabel:
      typeof obj.customLabel === 'string' ? obj.customLabel.trim().replace(/\s+/g, ' ') : undefined,
    displaySnapshot: obj.displaySnapshot,
    quantity,
    unitLabel: typeof obj.unitLabel === 'string' ? obj.unitLabel : null,
    checked: Boolean(obj.checked),
    note: typeof obj.note === 'string' ? obj.note : null,
    addedAt:
      typeof obj.addedAt === 'string' && obj.addedAt ? obj.addedAt : new Date().toISOString(),
  }
}

function parseGuestStoreJson(
  raw: string | null,
  fallbackLocale: AppLocale = activeGuestLocale()
): GuestStoreV1 {
  if (!raw) {
    return createEmptyGuestStore(fallbackLocale)
  }
  try {
    const parsed = JSON.parse(raw) as Partial<GuestStoreV1> | null
    if (!parsed || parsed.schemaVersion !== 1) {
      return createEmptyGuestStore(fallbackLocale)
    }

    const watchlistItems: GuestWatchItem[] = []
    if (Array.isArray(parsed.watchlistItems)) {
      for (const item of parsed.watchlistItems) {
        const sanitized = sanitizeWatchItem(item)
        if (sanitized) {
          watchlistItems.push(sanitized)
        }
        if (watchlistItems.length >= MAX_GUEST_WATCH_ITEMS) {
          break
        }
      }
    }

    const shoppingItems: GuestShoppingItem[] = []
    if (Array.isArray(parsed.shoppingList?.items)) {
      for (const item of parsed.shoppingList.items) {
        const sanitized = sanitizeShoppingItem(item)
        if (sanitized) {
          shoppingItems.push(sanitized)
        }
        if (shoppingItems.length >= MAX_GUEST_SHOPPING_ITEMS) {
          break
        }
      }
    }

    return {
      schemaVersion: 1,
      locale: parsed.locale === 'en' ? 'en' : 'id',
      retailerRegionId:
        typeof parsed.retailerRegionId === 'string' && parsed.retailerRegionId.length > 0
          ? parsed.retailerRegionId
          : null,
      watchlistItems,
      shoppingList: {
        updatedAt:
          typeof parsed.shoppingList?.updatedAt === 'string'
            ? parsed.shoppingList.updatedAt
            : new Date(0).toISOString(),
        items: shoppingItems,
      },
    }
  } catch {
    return createEmptyGuestStore(fallbackLocale)
  }
}

/**
 * Safely reads the versioned guest store (`rumaq:v2:guest:v1`) from localStorage.
 * Never throws in SSR, private browsing, or when stored JSON is corrupt/outdated.
 */
export function readGuestStore(fallbackLocale: AppLocale = activeGuestLocale()): GuestStoreV1 {
  if (typeof window === 'undefined') {
    return createEmptyGuestStore(fallbackLocale)
  }
  try {
    const raw = window.localStorage.getItem(GUEST_STORE_KEY)
    return parseGuestStoreJson(raw, fallbackLocale)
  } catch {
    return createEmptyGuestStore(fallbackLocale)
  }
}

/**
 * Persists `GuestStoreV1` under `rumaq:v2:guest:v1` with quota/availability safety.
 * Enforces `<=200` watchlist and shopping item bounds and notifies listeners.
 */
export function writeGuestStore(next: GuestStoreV1): {
  ok: boolean
  error: GuestStorageErrorKind
} {
  if (typeof window === 'undefined') {
    return { ok: false, error: 'unavailable' }
  }

  const bounded: GuestStoreV1 = {
    schemaVersion: 1,
    locale: next.locale === 'en' ? 'en' : 'id',
    retailerRegionId: next.retailerRegionId ?? null,
    watchlistItems: next.watchlistItems.slice(0, MAX_GUEST_WATCH_ITEMS),
    shoppingList: {
      updatedAt: next.shoppingList.updatedAt || new Date().toISOString(),
      items: next.shoppingList.items.slice(0, MAX_GUEST_SHOPPING_ITEMS),
    },
  }

  try {
    const serialized = JSON.stringify(bounded)
    window.localStorage.setItem(GUEST_STORE_KEY, serialized)
    cachedRawJson = serialized
    cachedFallbackLocale = activeGuestLocale()
    cachedParsedStore = bounded
    setStorageError(null)
    window.dispatchEvent(new CustomEvent(GUEST_STORE_EVENT))
    return { ok: true, error: null }
  } catch (error) {
    const kind = classifyStorageError(error)
    setStorageError(kind)
    return { ok: false, error: kind }
  }
}

/**
 * Removes `rumaq:v2:guest:v1` from localStorage and notifies subscribers.
 */
export function clearGuestStore(): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  try {
    window.localStorage.removeItem(GUEST_STORE_KEY)
    cachedRawJson = null
    cachedFallbackLocale = undefined
    cachedParsedStore = SERVER_SNAPSHOT
    setStorageError(null)
    window.dispatchEvent(new CustomEvent(GUEST_STORE_EVENT))
    return true
  } catch (error) {
    setStorageError(classifyStorageError(error))
    return false
  }
}

/**
 * Returns true if the guest store holds at least one watchlist or shopping item.
 */
export function hasGuestData(store: GuestStoreV1 = readGuestStore()): boolean {
  return hasGuestStoreData(store)
}

/**
 * Subscribes to local guest store mutations (same-tab custom events and cross-tab `storage`).
 */
export function subscribeGuestStore(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  const handleChange = () => {
    cachedRawJson = undefined
    onStoreChange()
  }
  window.addEventListener(GUEST_STORE_EVENT, handleChange)
  window.addEventListener('storage', handleChange)
  return () => {
    window.removeEventListener(GUEST_STORE_EVENT, handleChange)
    window.removeEventListener('storage', handleChange)
  }
}

function getClientSnapshot(): GuestStoreV1 {
  if (typeof window === 'undefined') {
    return SERVER_SNAPSHOT
  }
  try {
    const raw = window.localStorage.getItem(GUEST_STORE_KEY)
    const fallbackLocale = activeGuestLocale()
    if (raw === cachedRawJson && fallbackLocale === cachedFallbackLocale) {
      return cachedParsedStore
    }
    cachedRawJson = raw
    cachedFallbackLocale = fallbackLocale
    cachedParsedStore = parseGuestStoreJson(raw, fallbackLocale)
    return cachedParsedStore
  } catch {
    return SERVER_SNAPSHOT
  }
}

function subscribeStorageError(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  window.addEventListener(STORAGE_ERROR_EVENT, onStoreChange)
  return () => {
    window.removeEventListener(STORAGE_ERROR_EVENT, onStoreChange)
  }
}

function getStorageErrorSnapshot(): GuestStorageErrorKind {
  return lastStorageError
}

/**
 * React hook reading `GuestStoreV1` via `useSyncExternalStore` (SSR-safe, zero setState-in-effect).
 */
export function useGuestStore(): {
  store: GuestStoreV1
  hasData: boolean
  storageError: GuestStorageErrorKind
} {
  const store = useSyncExternalStore(subscribeGuestStore, getClientSnapshot, () => SERVER_SNAPSHOT)
  const storageError = useSyncExternalStore(
    subscribeStorageError,
    getStorageErrorSnapshot,
    () => null
  )
  return {
    store,
    hasData: hasGuestStoreData(store),
    storageError,
  }
}

/**
 * Converts local `GuestStoreV1` into the `/account/import/preview` & `/account/import` payload shape.
 */
export function toGuestSnapshotPayload(store: GuestStoreV1 = readGuestStore()): GuestSnapshotDto {
  const watchlist: NonNullable<GuestSnapshotDto['watchlist']> = []
  for (const item of store.watchlistItems) {
    if (item.kind === 'product' && item.productId) {
      watchlist.push({ kind: 'product', productId: item.productId })
    } else if (item.kind === 'keyword' && item.keyword) {
      watchlist.push({ kind: 'keyword', keyword: item.keyword })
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
    } else if (item.kind === 'custom' && item.customLabel) {
      shoppingList.push({
        kind: 'custom',
        customLabel: item.customLabel,
        quantity: item.quantity,
        unitLabel: item.unitLabel,
        checked: item.checked,
        note: item.note,
      })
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

export type GuestMutationStatus = 'added' | 'duplicate' | 'invalid' | 'limit' | 'storage_error'

export function addGuestKeywordWatch(rawKeyword: string): {
  status: GuestMutationStatus
  store: GuestStoreV1
  addedItem?: GuestWatchItem
} {
  const cleaned = rawKeyword.trim().replace(/\s+/g, ' ')
  const normalized = normalizeWatchKeyword(cleaned)
  const current = readGuestStore()

  if (!normalized) {
    return { status: 'invalid', store: current }
  }

  const existing = current.watchlistItems.find(
    (item) => item.kind === 'keyword' && item.keywordNormalized === normalized
  )
  if (existing) {
    return { status: 'duplicate', store: current, addedItem: existing }
  }

  if (current.watchlistItems.length >= MAX_GUEST_WATCH_ITEMS) {
    return { status: 'limit', store: current }
  }

  const addedItem: GuestWatchItem = {
    localId: makeLocalId('watch'),
    kind: 'keyword',
    keyword: cleaned,
    keywordNormalized: normalized,
    addedAt: new Date().toISOString(),
  }

  const next: GuestStoreV1 = {
    ...current,
    watchlistItems: [addedItem, ...current.watchlistItems],
  }
  const writeRes = writeGuestStore(next)
  if (!writeRes.ok) {
    return { status: 'storage_error', store: current }
  }
  return { status: 'added', store: next, addedItem }
}

export function addGuestProductWatch(input: {
  productId: string
  displaySnapshot?: GuestWatchItem['displaySnapshot']
}): {
  status: GuestMutationStatus
  store: GuestStoreV1
  addedItem?: GuestWatchItem
} {
  const current = readGuestStore()
  if (!input.productId.trim()) {
    return { status: 'invalid', store: current }
  }

  const existing = current.watchlistItems.find(
    (item) => item.kind === 'product' && item.productId === input.productId
  )
  if (existing) {
    return { status: 'duplicate', store: current, addedItem: existing }
  }

  if (current.watchlistItems.length >= MAX_GUEST_WATCH_ITEMS) {
    return { status: 'limit', store: current }
  }

  const addedItem: GuestWatchItem = {
    localId: makeLocalId('watch'),
    kind: 'product',
    productId: input.productId,
    displaySnapshot: input.displaySnapshot,
    addedAt: new Date().toISOString(),
  }

  const next: GuestStoreV1 = {
    ...current,
    watchlistItems: [addedItem, ...current.watchlistItems],
  }
  const writeRes = writeGuestStore(next)
  if (!writeRes.ok) {
    return { status: 'storage_error', store: current }
  }
  return { status: 'added', store: next, addedItem }
}

export function removeGuestWatchItem(localId: string): {
  removed: GuestWatchItem | null
  store: GuestStoreV1
} {
  const current = readGuestStore()
  const removed = current.watchlistItems.find((item) => item.localId === localId) ?? null
  if (!removed) {
    return { removed: null, store: current }
  }
  const next: GuestStoreV1 = {
    ...current,
    watchlistItems: current.watchlistItems.filter((item) => item.localId !== localId),
  }
  const writeRes = writeGuestStore(next)
  if (!writeRes.ok) {
    return { removed: null, store: current }
  }
  return { removed, store: next }
}

export function restoreGuestWatchItem(item: GuestWatchItem): {
  ok: boolean
  store: GuestStoreV1
} {
  const current = readGuestStore()
  const alreadyPresent = current.watchlistItems.some((existing) => {
    if (existing.localId === item.localId) {
      return true
    }
    if (item.kind === 'product' && existing.kind === 'product') {
      return existing.productId === item.productId
    }
    if (item.kind === 'keyword' && existing.kind === 'keyword') {
      return existing.keywordNormalized === item.keywordNormalized
    }
    return false
  })
  if (alreadyPresent) {
    return { ok: true, store: current }
  }
  if (current.watchlistItems.length >= MAX_GUEST_WATCH_ITEMS) {
    return { ok: false, store: current }
  }
  const next: GuestStoreV1 = {
    ...current,
    watchlistItems: [item, ...current.watchlistItems],
  }
  const writeRes = writeGuestStore(next)
  return { ok: writeRes.ok, store: writeRes.ok ? next : current }
}

export function addGuestCustomShoppingItem(input: {
  customLabel: string
  quantity?: number
  unitLabel?: string | null
  note?: string | null
}): {
  status: Exclude<GuestMutationStatus, 'duplicate'>
  store: GuestStoreV1
  addedItem?: GuestShoppingItem
} {
  const cleaned = input.customLabel.trim().replace(/\s+/g, ' ')
  const current = readGuestStore()

  if (!cleaned) {
    return { status: 'invalid', store: current }
  }
  if (current.shoppingList.items.length >= MAX_GUEST_SHOPPING_ITEMS) {
    return { status: 'limit', store: current }
  }

  const nowIso = new Date().toISOString()
  const qty =
    typeof input.quantity === 'number' && Number.isFinite(input.quantity) && input.quantity >= 1
      ? Math.min(999, Math.floor(input.quantity))
      : 1

  const addedItem: GuestShoppingItem = {
    localId: makeLocalId('shop'),
    kind: 'custom',
    customLabel: cleaned,
    quantity: qty,
    unitLabel: input.unitLabel ?? null,
    checked: false,
    note: input.note ?? null,
    addedAt: nowIso,
  }

  const next: GuestStoreV1 = {
    ...current,
    shoppingList: {
      updatedAt: nowIso,
      items: [addedItem, ...current.shoppingList.items],
    },
  }
  const writeRes = writeGuestStore(next)
  if (!writeRes.ok) {
    return { status: 'storage_error', store: current }
  }
  return { status: 'added', store: next, addedItem }
}

/** Adds a catalog offer to the single guest shopping list; duplicate offers are skipped. */
export function addGuestOfferShoppingItem(input: {
  offerId: string
  productId?: string | null
  displaySnapshot?: GuestShoppingItem['displaySnapshot']
  quantity?: number
  unitLabel?: string | null
}): {
  status: GuestMutationStatus
  store: GuestStoreV1
  addedItem?: GuestShoppingItem
} {
  const offerId = input.offerId.trim()
  const current = readGuestStore()
  if (!offerId) {
    return { status: 'invalid', store: current }
  }
  if (current.shoppingList.items.some((item) => item.offerId === offerId)) {
    return { status: 'duplicate', store: current }
  }
  if (current.shoppingList.items.length >= MAX_GUEST_SHOPPING_ITEMS) {
    return { status: 'limit', store: current }
  }

  const nowIso = new Date().toISOString()
  const qty =
    typeof input.quantity === 'number' && Number.isFinite(input.quantity) && input.quantity >= 1
      ? Math.min(999, Math.floor(input.quantity))
      : 1
  const addedItem: GuestShoppingItem = {
    localId: makeLocalId('shop'),
    kind: 'offer',
    offerId,
    productId: input.productId ?? null,
    displaySnapshot: input.displaySnapshot,
    quantity: qty,
    unitLabel: input.unitLabel ?? null,
    checked: false,
    note: null,
    addedAt: nowIso,
  }
  const next: GuestStoreV1 = {
    ...current,
    shoppingList: {
      updatedAt: nowIso,
      items: [addedItem, ...current.shoppingList.items],
    },
  }
  const writeRes = writeGuestStore(next)
  if (!writeRes.ok) {
    return { status: 'storage_error', store: current }
  }
  return { status: 'added', store: next, addedItem }
}

export function updateGuestShoppingItem(
  localId: string,
  patch: {
    customLabel?: string
    quantity?: number
    unitLabel?: string | null
    checked?: boolean
    note?: string | null
  }
): { ok: boolean; store: GuestStoreV1 } {
  const current = readGuestStore()
  const target = current.shoppingList.items.find((item) => item.localId === localId)
  if (!target) {
    return { ok: false, store: current }
  }

  const nowIso = new Date().toISOString()
  const nextItems = current.shoppingList.items.map((item) => {
    if (item.localId !== localId) {
      return item
    }
    const nextLabel =
      item.kind === 'custom' && typeof patch.customLabel === 'string'
        ? patch.customLabel.trim().replace(/\s+/g, ' ') || item.customLabel
        : item.customLabel
    const nextQuantity =
      typeof patch.quantity === 'number' && Number.isFinite(patch.quantity) && patch.quantity >= 1
        ? Math.min(999, Math.floor(patch.quantity))
        : item.quantity

    return {
      ...item,
      customLabel: nextLabel,
      quantity: nextQuantity,
      unitLabel: patch.unitLabel !== undefined ? patch.unitLabel : item.unitLabel,
      checked: patch.checked !== undefined ? patch.checked : item.checked,
      note: patch.note !== undefined ? patch.note : item.note,
    }
  })

  const next: GuestStoreV1 = {
    ...current,
    shoppingList: {
      updatedAt: nowIso,
      items: nextItems,
    },
  }
  const writeRes = writeGuestStore(next)
  return { ok: writeRes.ok, store: writeRes.ok ? next : current }
}

export function removeGuestShoppingItem(localId: string): { ok: boolean; store: GuestStoreV1 } {
  const current = readGuestStore()
  const exists = current.shoppingList.items.some((item) => item.localId === localId)
  if (!exists) {
    return { ok: false, store: current }
  }
  const next: GuestStoreV1 = {
    ...current,
    shoppingList: {
      updatedAt: new Date().toISOString(),
      items: current.shoppingList.items.filter((item) => item.localId !== localId),
    },
  }
  const writeRes = writeGuestStore(next)
  return { ok: writeRes.ok, store: writeRes.ok ? next : current }
}

export function clearGuestShoppingList(): { ok: boolean; store: GuestStoreV1 } {
  const current = readGuestStore()
  const next: GuestStoreV1 = {
    ...current,
    shoppingList: {
      updatedAt: new Date().toISOString(),
      items: [],
    },
  }
  const writeRes = writeGuestStore(next)
  return { ok: writeRes.ok, store: writeRes.ok ? next : current }
}

export function setGuestPreferences(patch: {
  locale?: AppLocale
  retailerRegionId?: string | null
}): { ok: boolean; store: GuestStoreV1 } {
  const current = readGuestStore()
  const next: GuestStoreV1 = {
    ...current,
    locale: patch.locale ?? current.locale,
    retailerRegionId:
      patch.retailerRegionId !== undefined ? patch.retailerRegionId : current.retailerRegionId,
  }
  const writeRes = writeGuestStore(next)
  return { ok: writeRes.ok, store: writeRes.ok ? next : current }
}
