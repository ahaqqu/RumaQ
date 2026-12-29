import { useSyncExternalStore } from 'react'
import type { PublicHomeDto, PublicMetaDto, PublicOffersDto } from '../../fixtures'

/** Device-local key for the deliberate public promo snapshot (#1130, #1141). */
export const PUBLIC_SNAPSHOT_STORAGE_KEY = 'rumaq:pwa:public-snapshot:v1'

export const PUBLIC_SNAPSHOT_VERSION = 1

/** Hard ceiling for the serialized snapshot record (~512KB). */
export const PUBLIC_SNAPSHOT_MAX_BYTES = 512 * 1024

const DAY_MS = 24 * 60 * 60 * 1000
/** Asia/Jakarta is UTC+7 year-round (no DST). */
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000

export type PublicSnapshotSliceName = 'home' | 'meta' | 'offers'

export interface SnapshotSlice<T> {
  /** Device time when this slice was saved. */
  savedAt: string
  /** First WIB-midnight transition (capped at 24h) after `savedAt`. */
  freshUntil: string
  /**
   * Request date/range identity: `null` for a scope-less request (no date),
   * an ISO date (`YYYY-MM-DD`) for a single date, or `from..to` for an
   * inclusive range. A slice only matches the exact request identity.
   */
  requestAsOf: string | null
  data: T
}

export interface PublicSnapshotRecord {
  v: typeof PUBLIC_SNAPSHOT_VERSION
  regionId: string | null
  home: SnapshotSlice<PublicHomeDto> | null
  meta: SnapshotSlice<PublicMetaDto> | null
  offers: SnapshotSlice<PublicOffersDto> | null
}

export interface SnapshotProvenance {
  provenance: 'live' | 'snapshot'
  /**
   * Device save time of the slice currently served: the snapshot's `savedAt`
   * when serving a stored slice, or the successful fetch's save time while live.
   */
  servedSavedAt: string | null
}

/**
 * Canonical date/range identity persisted on a snapshot slice. Scope-less
 * requests map to `null`, a single date to itself, and a range to
 * `from..to`, so a default view never matches a date-filtered snapshot.
 */
export function snapshotRequestAsOf(asOf?: string | null, asOfTo?: string | null): string | null {
  if (typeof asOf !== 'string' || asOf.length === 0) return null
  if (typeof asOfTo !== 'string' || asOfTo.length === 0 || asOfTo === asOf) return asOf
  return `${asOf}..${asOfTo}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isIsoTimestamp(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value))
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function isPublicOfferShape(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (typeof value.offerId !== 'string' || value.offerId.length === 0) return false
  if (typeof value.validUntilInclusive !== 'string') return false
  if (!isRecord(value.product)) return false
  if (typeof value.product.id !== 'string' || typeof value.product.name !== 'string') return false
  if (!Array.isArray(value.prices)) return false
  return value.prices.every((price) => isRecord(price))
}

function isPublicCampaignShape(value: unknown): boolean {
  if (!isRecord(value)) return false
  return (
    typeof value.campaignId === 'string' &&
    typeof value.title === 'string' &&
    typeof value.status === 'string' &&
    typeof value.pageCount === 'number' &&
    typeof value.verifiedOfferCount === 'number'
  )
}

function isPublicMetaShape(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (typeof value.asOf !== 'string' || typeof value.nextTransitionAt !== 'string') return false
  if (typeof value.enabledPublicStoreCount !== 'number') return false
  if (
    value.promoRange !== null &&
    !(
      isRecord(value.promoRange) &&
      typeof value.promoRange.from === 'string' &&
      typeof value.promoRange.to === 'string'
    )
  ) {
    return false
  }
  if (!Array.isArray(value.retailers)) return false
  return value.retailers.every(
    (retailer) =>
      isRecord(retailer) &&
      typeof retailer.id === 'string' &&
      typeof retailer.slug === 'string' &&
      typeof retailer.name === 'string' &&
      Array.isArray(retailer.regions) &&
      Array.isArray(retailer.storeSources)
  )
}

function isPublicHomeShape(value: unknown): boolean {
  if (!isRecord(value)) return false
  const scope = value.scope
  if (!isRecord(scope)) return false
  if (!isNullableString(scope.regionId) || !isNullableString(scope.regionName)) return false
  if (typeof scope.enabledPublicStoreCount !== 'number') return false
  if (typeof scope.asOf !== 'string' || typeof scope.nextTransitionAt !== 'string') return false
  if (!isNullableString(scope.lastCheckedAt)) return false
  if (typeof scope.verifiedOfferCount !== 'number' || typeof scope.productCount !== 'number') {
    return false
  }
  if (!isNullableString(scope.validUntil)) return false
  for (const key of ['topDiscount', 'endingSoon', 'newlyApproved'] as const) {
    const list = value[key]
    if (!Array.isArray(list) || !list.every(isPublicOfferShape)) return false
  }
  return Array.isArray(value.campaigns) && value.campaigns.every(isPublicCampaignShape)
}

function isPublicOffersShape(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (!Array.isArray(value.items) || !value.items.every(isPublicOfferShape)) return false
  if (!isRecord(value.pageInfo) || typeof value.pageInfo.hasMore !== 'boolean') return false
  if (!isNullableString(value.pageInfo.nextCursor)) return false
  if (typeof value.pageInfo.limit !== 'number') return false
  const meta = value.meta
  if (!isRecord(meta)) return false
  return (
    typeof meta.asOf === 'string' &&
    typeof meta.nextTransitionAt === 'string' &&
    typeof meta.totalVerifiedInScope === 'number' &&
    isNullableString(meta.lastCheckedAt) &&
    typeof meta.enabledPublicStoreCount === 'number'
  )
}

function sliceDataValidator(slice: PublicSnapshotSliceName): (data: unknown) => boolean {
  switch (slice) {
    case 'meta':
      return isPublicMetaShape
    case 'home':
      return isPublicHomeShape
    case 'offers':
      return isPublicOffersShape
  }
}

function isNullableRequestAsOf(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && value.length > 0)
}

function parseSlice<T>(
  raw: unknown,
  validateData: (data: unknown) => boolean
): SnapshotSlice<T> | null {
  if (!isRecord(raw)) return null
  if (!isIsoTimestamp(raw.savedAt) || !isIsoTimestamp(raw.freshUntil)) return null
  if (!isNullableRequestAsOf(raw.requestAsOf)) return null
  if (!validateData(raw.data)) return null
  return {
    savedAt: raw.savedAt,
    freshUntil: raw.freshUntil,
    requestAsOf: raw.requestAsOf,
    data: raw.data as T,
  }
}

function parseRecord(raw: unknown): PublicSnapshotRecord | null {
  if (!isRecord(raw)) return null
  if (raw.v !== PUBLIC_SNAPSHOT_VERSION) return null
  if (!isNullableString(raw.regionId)) return null
  if (!('home' in raw) || !('meta' in raw) || !('offers' in raw)) return null
  const home = raw.home === null ? null : parseSlice<PublicHomeDto>(raw.home, isPublicHomeShape)
  if (raw.home !== null && home === null) return null
  const meta = raw.meta === null ? null : parseSlice<PublicMetaDto>(raw.meta, isPublicMetaShape)
  if (raw.meta !== null && meta === null) return null
  const offers =
    raw.offers === null ? null : parseSlice<PublicOffersDto>(raw.offers, isPublicOffersShape)
  if (raw.offers !== null && offers === null) return null
  return {
    v: PUBLIC_SNAPSHOT_VERSION,
    regionId: raw.regionId,
    home,
    meta,
    offers,
  }
}

function byteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length
  }
  return text.length
}

/**
 * First Asia/Jakarta midnight strictly after `savedAtMs`, with the freshness
 * window capped at 24 h (a save exactly at WIB midnight still expires at the
 * next WIB midnight, exactly 24 h later).
 */
export function nextWibMidnightAfter(savedAtMs: number): number {
  const wibMs = savedAtMs + WIB_OFFSET_MS
  const nextWibDayStart = (Math.floor(wibMs / DAY_MS) + 1) * DAY_MS
  return nextWibDayStart - WIB_OFFSET_MS
}

/**
 * Computes `freshUntil` for a slice saved at `savedAtMs`. The window ends at
 * the first WIB-midnight transition (or an earlier future server
 * `nextTransitionAt`, when supplied), capped at 24 h. A missing, invalid or
 * past `nextTransitionAt` is ignored so stale server metadata can never
 * shorten or extend the window unexpectedly.
 */
export function computeSnapshotFreshUntil(
  savedAtMs: number,
  nextTransitionAt?: string | null
): string {
  let freshUntilMs = Math.min(nextWibMidnightAfter(savedAtMs), savedAtMs + DAY_MS)
  if (typeof nextTransitionAt === 'string' && nextTransitionAt.length > 0) {
    const transitionMs = Date.parse(nextTransitionAt)
    if (Number.isFinite(transitionMs) && transitionMs > savedAtMs) {
      freshUntilMs = Math.min(freshUntilMs, transitionMs)
    }
  }
  return new Date(freshUntilMs).toISOString()
}

function extractNextTransitionAt(slice: PublicSnapshotSliceName, data: unknown): string | null {
  if (!isRecord(data)) return null
  if (slice === 'meta') {
    return typeof data.nextTransitionAt === 'string' ? data.nextTransitionAt : null
  }
  if (slice === 'home') {
    const scope = data.scope
    return isRecord(scope) && typeof scope.nextTransitionAt === 'string'
      ? scope.nextTransitionAt
      : null
  }
  const meta = data.meta
  return isRecord(meta) && typeof meta.nextTransitionAt === 'string' ? meta.nextTransitionAt : null
}

// Raw-string-keyed cache: online renders read the same serialized record over
// and over; comparing the stored raw string skips JSON.parse and deep shape
// validation until the stored value actually changes (#1130, #1141 review B3).
let cachedRaw: string | null | undefined
let cachedRecord: PublicSnapshotRecord | null = null

function resetSnapshotCache(): void {
  cachedRaw = undefined
  cachedRecord = null
}

/** Reads and validates the stored record; corrupt, oversized or unavailable data reads as null. */
export function readPublicSnapshotRecord(): PublicSnapshotRecord | null {
  if (typeof window === 'undefined') return null
  let raw: string | null
  try {
    raw = window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)
  } catch {
    return null
  }
  if (raw === cachedRaw) return cachedRecord
  cachedRaw = raw
  if (raw === null || raw.length === 0 || byteLength(raw) > PUBLIC_SNAPSHOT_MAX_BYTES) {
    cachedRecord = null
    return null
  }
  try {
    cachedRecord = parseRecord(JSON.parse(raw) as unknown)
  } catch {
    cachedRecord = null
  }
  return cachedRecord
}

export interface SnapshotWriteOptions {
  /** Request region for `home` / `offers`; ignored for the region-agnostic `meta` slice. */
  regionId?: string | null
  /** Request date anchor; combined with `asOfTo` into the persisted `requestAsOf` identity. */
  asOf?: string
  /** Inclusive request range end; combined with `asOf` into `requestAsOf`. */
  asOfTo?: string
  /** Injectable device clock (ms since epoch) for deterministic tests. */
  now?: number
}

/**
 * Writes one public slice (`meta`, `home` or `offers`) to the device snapshot.
 * A successful fetch for a different region starts a new record (keeping the
 * region-agnostic `meta` slice); the serialized record is capped at ~512KB.
 * Returns the slice's `savedAt` when persisted, or null when unavailable.
 */
export function writePublicSnapshotSlice(
  slice: PublicSnapshotSliceName,
  data: unknown,
  options: SnapshotWriteOptions = {}
): string | null {
  if (typeof window === 'undefined') return null
  const validate = sliceDataValidator(slice)
  if (!validate(data)) return null
  const nowMs = options.now ?? Date.now()
  if (!Number.isFinite(nowMs)) return null
  const savedAt = new Date(nowMs).toISOString()
  const freshUntil = computeSnapshotFreshUntil(nowMs, extractNextTransitionAt(slice, data))
  const requestAsOf = snapshotRequestAsOf(options.asOf, options.asOfTo)
  const nextSlice = { savedAt, freshUntil, requestAsOf, data } as SnapshotSlice<unknown>
  const existing = readPublicSnapshotRecord()
  const requestedRegion = slice === 'meta' ? undefined : (options.regionId ?? null)

  let nextRecord: PublicSnapshotRecord
  if (slice === 'meta') {
    nextRecord = {
      v: PUBLIC_SNAPSHOT_VERSION,
      regionId: existing?.regionId ?? options.regionId ?? null,
      home: existing?.home ?? null,
      meta: nextSlice as SnapshotSlice<PublicMetaDto>,
      offers: existing?.offers ?? null,
    }
  } else {
    const regionId = requestedRegion ?? null
    if (existing && existing.regionId === regionId) {
      nextRecord = {
        ...existing,
        [slice]: nextSlice as never,
      }
    } else {
      // Different region: discard the old region's home/offers; meta is global.
      nextRecord = {
        v: PUBLIC_SNAPSHOT_VERSION,
        regionId,
        home: null,
        meta: existing?.meta ?? null,
        offers: null,
        [slice]: nextSlice as never,
      }
    }
  }

  try {
    const serialized = JSON.stringify(nextRecord)
    if (byteLength(serialized) > PUBLIC_SNAPSHOT_MAX_BYTES) {
      return null
    }
    window.localStorage.setItem(PUBLIC_SNAPSHOT_STORAGE_KEY, serialized)
    cachedRaw = serialized
    cachedRecord = nextRecord
    return savedAt
  } catch {
    return null
  }
}

function sliceMatchesRegion(
  record: PublicSnapshotRecord,
  slice: PublicSnapshotSliceName,
  regionId: string | null | undefined
): boolean {
  // `meta` is fetched without a region parameter, so it is region-agnostic.
  if (slice === 'meta') return true
  return record.regionId === (regionId ?? null)
}

export interface SnapshotReadOptions {
  regionId?: string | null
  asOf?: string
  asOfTo?: string
  now?: number
}

function readSlice<T>(
  slice: PublicSnapshotSliceName,
  options: SnapshotReadOptions
): SnapshotSlice<T> | null {
  const record = readPublicSnapshotRecord()
  if (!record) return null
  if (!sliceMatchesRegion(record, slice, options.regionId)) return null
  const raw = record[slice] as SnapshotSlice<T> | null
  if (!raw) return null
  if (raw.requestAsOf !== snapshotRequestAsOf(options.asOf, options.asOfTo)) return null
  return raw
}

/**
 * Returns a still-fresh stored slice for a matching region, request date/range
 * identity and public shape. Aged slices (past `freshUntil`) never match;
 * callers must fall back to the offline panel instead of rendering stale tiles.
 */
export function readFreshPublicSnapshotSlice<T>(
  slice: PublicSnapshotSliceName,
  options: SnapshotReadOptions = {}
): SnapshotSlice<T> | null {
  const stored = readSlice<T>(slice, options)
  if (!stored) return null
  const nowMs = options.now ?? Date.now()
  if (!Number.isFinite(nowMs)) return null
  if (Date.parse(stored.freshUntil) <= nowMs) return null
  return stored
}

/**
 * Returns the stored slice's `savedAt` regardless of freshness so the offline
 * panel can show "Terakhir tersimpan" for an aged snapshot, or null when no
 * matching public slice exists.
 */
export function readPublicSnapshotSavedAt(
  slice: PublicSnapshotSliceName,
  options: SnapshotReadOptions = {}
): string | null {
  return readSlice(slice, options)?.savedAt ?? null
}

// ---------------------------------------------------------------------------
// Provenance store: live | snapshot + servedSavedAt, subscribed via
// useSyncExternalStore so banners stay SSR-safe and update in the same tab.
// ---------------------------------------------------------------------------

const DEFAULT_PROVENANCE: SnapshotProvenance = {
  provenance: 'live',
  servedSavedAt: null,
}

const provenanceByKey = new Map<string, SnapshotProvenance>()
const provenanceListeners = new Set<() => void>()
let snapshotGeneration = 0

export function snapshotProvenanceKey(queryKey: readonly unknown[] | string): string {
  return typeof queryKey === 'string' ? queryKey : JSON.stringify(queryKey)
}

function notifyProvenanceListeners(): void {
  for (const listener of provenanceListeners) {
    listener()
  }
}

function setProvenance(key: string, next: SnapshotProvenance | null): void {
  const previous = provenanceByKey.get(key)
  if (next === null) {
    if (previous === undefined) return
    provenanceByKey.delete(key)
  } else {
    if (
      previous &&
      previous.provenance === next.provenance &&
      previous.servedSavedAt === next.servedSavedAt
    ) {
      return
    }
    provenanceByKey.set(key, next)
  }
  notifyProvenanceListeners()
}

/**
 * Monotonic counter bumped by `clearPublicSnapshot()`, so a public fetch that
 * started before "Clear local device data" cannot repopulate the cleared
 * snapshot when it resolves.
 */
export function getPublicSnapshotGeneration(): number {
  return snapshotGeneration
}

export function getPublicSnapshotProvenance(key: string): SnapshotProvenance {
  return provenanceByKey.get(key) ?? DEFAULT_PROVENANCE
}

export function markPublicSnapshotLive(key: string, savedAt: string | null): void {
  setProvenance(key, { provenance: 'live', servedSavedAt: savedAt })
}

export function markPublicSnapshotServed(key: string, savedAt: string): void {
  setProvenance(key, { provenance: 'snapshot', servedSavedAt: savedAt })
}

/** Clears provenance after a failure with no usable snapshot (offline panel path). */
export function clearPublicSnapshotProvenance(key: string): void {
  setProvenance(key, null)
}

function subscribeProvenance(onStoreChange: () => void): () => void {
  provenanceListeners.add(onStoreChange)
  return () => {
    provenanceListeners.delete(onStoreChange)
  }
}

/**
 * SSR-safe provenance for one query key. Server/hydration renders read the
 * default `live` provenance so SSR markup never diverges from the client.
 */
export function usePublicSnapshotProvenance(key: string): SnapshotProvenance {
  return useSyncExternalStore(
    subscribeProvenance,
    () => getPublicSnapshotProvenance(key),
    () => DEFAULT_PROVENANCE
  )
}

/**
 * Resets in-memory provenance and storage for "Clear local device data".
 * Called by `clearLocalDeviceData()`; notifies mounted subscribers.
 */
export function clearPublicSnapshot(): void {
  snapshotGeneration += 1
  provenanceByKey.clear()
  resetSnapshotCache()
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(PUBLIC_SNAPSHOT_STORAGE_KEY)
    } catch {
      // Best-effort: storage may be unavailable.
    }
  }
  notifyProvenanceListeners()
}
