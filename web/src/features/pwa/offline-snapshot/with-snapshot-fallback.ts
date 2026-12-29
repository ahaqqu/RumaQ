import { readFixtureFromLocation } from '../../../lib/fixture-mode'
import {
  clearPublicSnapshotProvenance,
  getPublicSnapshotGeneration,
  markPublicSnapshotLive,
  markPublicSnapshotServed,
  readFreshPublicSnapshotSlice,
  readPublicSnapshotSavedAt,
  snapshotProvenanceKey,
  writePublicSnapshotSlice,
  type PublicSnapshotSliceName,
} from './public-snapshot'
import { isNetworkOfflineError } from './use-online-status'

/**
 * The deliberate offline snapshot is disabled while `?fixture=` is active so
 * fixture-based specs (including `?fixture=offline`) stay deterministic and
 * never read or write device storage.
 */
export function isPublicSnapshotEnabled(): boolean {
  return typeof window !== 'undefined' && readFixtureFromLocation() === null
}

export interface PublicSnapshotFallbackOptions {
  slice: PublicSnapshotSliceName
  /** Request region for home/offers matching; omitted for the region-agnostic meta slice. */
  regionId?: string | null
  asOf?: string
  /** Query key of the owning query; also used as the provenance key. */
  queryKey: readonly unknown[] | string
  /** Injectable clock (ms since epoch) for tests. */
  now?: number
  /**
   * Set false for callers that read meta outside Home/Promos (e.g. Profile)
   * so a post-clear refetch cannot repopulate a wiped device snapshot.
   */
  persistSnapshot?: boolean
}

/**
 * Runs a public query, persisting successful payloads to the device snapshot
 * and serving a fresh matching slice when the network is offline. Aged
 * slices or region/shape mismatches rethrow so the page shows its offline
 * StatePanel instead of stale tiles. Fixture mode and SSR bypass the snapshot
 * entirely (no read, no write).
 */
export async function withPublicSnapshotFallback<T>(
  options: PublicSnapshotFallbackOptions,
  run: () => Promise<T>
): Promise<T> {
  if (!isPublicSnapshotEnabled()) {
    return run()
  }

  const provenanceKey = snapshotProvenanceKey(options.queryKey)
  const generation = getPublicSnapshotGeneration()
  try {
    const data = await run()
    // A clear-local-data during flight wins: never repopulate the just-cleared snapshot.
    if (getPublicSnapshotGeneration() === generation) {
      const nowMs = options.now ?? Date.now()
      if (options.persistSnapshot === false) {
        markPublicSnapshotLive(provenanceKey, null)
      } else {
        const savedAt = writePublicSnapshotSlice(options.slice, data, {
          regionId: options.regionId,
          now: nowMs,
        })
        markPublicSnapshotLive(provenanceKey, savedAt ?? new Date(nowMs).toISOString())
      }
    }
    return data
  } catch (error) {
    if (isNetworkOfflineError(error)) {
      const stored = readFreshPublicSnapshotSlice<T>(options.slice, {
        regionId: options.regionId,
        asOf: options.asOf,
        now: options.now,
      })
      if (stored) {
        markPublicSnapshotServed(provenanceKey, stored.savedAt)
        return stored.data
      }
    }
    clearPublicSnapshotProvenance(provenanceKey)
    throw error
  }
}

/**
 * Fixture-aware, SSR-safe reader for the stored slice's `savedAt` (even when
 * aged) used by the offline panel's "Terakhir tersimpan" line.
 */
export function readOfflineSnapshotSavedAt(
  slice: PublicSnapshotSliceName,
  options: { regionId?: string | null; asOf?: string } = {}
): string | null {
  if (!isPublicSnapshotEnabled()) {
    return null
  }
  return readPublicSnapshotSavedAt(slice, options)
}
