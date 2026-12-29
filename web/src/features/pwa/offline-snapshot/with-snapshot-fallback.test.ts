import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { ApiError } from '../../../lib/api-client'
import {
  FIXTURE_REGION_JKT_ID,
  FIXTURE_REGION_SBY_ID,
  getCatalogFixture,
} from '../../../fixtures/catalog-fixtures'
import {
  PUBLIC_SNAPSHOT_STORAGE_KEY,
  clearPublicSnapshot,
  getPublicSnapshotProvenance,
  readPublicSnapshotSavedAt,
  snapshotProvenanceKey,
  writePublicSnapshotSlice,
} from './public-snapshot'
import { withPublicSnapshotFallback } from './with-snapshot-fallback'

const SAVED_AT_MS = Date.parse('2026-12-01T02:15:00.000Z')
const FIRST_WIB_MIDNIGHT_MS = Date.parse('2026-12-01T17:00:00.000Z')
const QUERY_KEY = ['public', 'home', { regionId: FIXTURE_REGION_JKT_ID, asOf: null }] as const

function offlineError(): ApiError {
  return new ApiError({
    message: 'Network request failed',
    status: 0,
    code: 'network_offline',
    isNetworkOffline: true,
  })
}

function homeFixture() {
  return getCatalogFixture('partial-total').homeByRegion[FIXTURE_REGION_JKT_ID]
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  clearPublicSnapshot()
  if (typeof window !== 'undefined') {
    window.localStorage.clear()
    window.history.replaceState({}, '', '/')
  }
  vi.restoreAllMocks()
})

describe('withPublicSnapshotFallback', () => {
  it('writes the slice on success and marks provenance live with the save time', async () => {
    const home = homeFixture()
    const run = vi.fn(async () => home)

    const result = await withPublicSnapshotFallback(
      {
        slice: 'home',
        regionId: FIXTURE_REGION_JKT_ID,
        queryKey: QUERY_KEY,
        now: SAVED_AT_MS,
      },
      run
    )

    expect(run).toHaveBeenCalledTimes(1)
    expect(result).toEqual(home)
    const stored = JSON.parse(window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)!)
    expect(stored.regionId).toBe(FIXTURE_REGION_JKT_ID)
    expect(stored.home.savedAt).toBe('2026-12-01T02:15:00.000Z')
    expect(stored.home.freshUntil).toBe('2026-12-01T17:00:00.000Z')
    expect(getPublicSnapshotProvenance(snapshotProvenanceKey(QUERY_KEY))).toEqual({
      provenance: 'live',
      servedSavedAt: '2026-12-01T02:15:00.000Z',
    })
  })

  it('serves a fresh matching slice on network offline failure and marks provenance snapshot', async () => {
    const home = homeFixture()
    await withPublicSnapshotFallback(
      {
        slice: 'home',
        regionId: FIXTURE_REGION_JKT_ID,
        queryKey: QUERY_KEY,
        now: SAVED_AT_MS,
      },
      async () => home
    )

    const result = await withPublicSnapshotFallback(
      {
        slice: 'home',
        regionId: FIXTURE_REGION_JKT_ID,
        queryKey: QUERY_KEY,
        now: SAVED_AT_MS + 60_000,
      },
      async () => {
        throw offlineError()
      }
    )

    expect(result).toEqual(home)
    expect(getPublicSnapshotProvenance(snapshotProvenanceKey(QUERY_KEY))).toEqual({
      provenance: 'snapshot',
      servedSavedAt: '2026-12-01T02:15:00.000Z',
    })
  })

  it('rethrows an aged snapshot and clears provenance (offline panel path)', async () => {
    const home = homeFixture()
    await withPublicSnapshotFallback(
      {
        slice: 'home',
        regionId: FIXTURE_REGION_JKT_ID,
        queryKey: QUERY_KEY,
        now: SAVED_AT_MS,
      },
      async () => home
    )

    await expect(
      withPublicSnapshotFallback(
        {
          slice: 'home',
          regionId: FIXTURE_REGION_JKT_ID,
          queryKey: QUERY_KEY,
          now: FIRST_WIB_MIDNIGHT_MS,
        },
        async () => {
          throw offlineError()
        }
      )
    ).rejects.toMatchObject({ isNetworkOffline: true })

    expect(getPublicSnapshotProvenance(snapshotProvenanceKey(QUERY_KEY))).toEqual({
      provenance: 'live',
      servedSavedAt: null,
    })
    expect(readPublicSnapshotSavedAt('home', { regionId: FIXTURE_REGION_JKT_ID })).toBe(
      '2026-12-01T02:15:00.000Z'
    )
  })

  it('rethrows on region mismatch or non-network server errors', async () => {
    const home = homeFixture()
    await withPublicSnapshotFallback(
      {
        slice: 'home',
        regionId: FIXTURE_REGION_JKT_ID,
        queryKey: QUERY_KEY,
        now: SAVED_AT_MS,
      },
      async () => home
    )

    await expect(
      withPublicSnapshotFallback(
        {
          slice: 'home',
          regionId: FIXTURE_REGION_SBY_ID,
          queryKey: ['public', 'home', 'sby'],
          now: SAVED_AT_MS + 1000,
        },
        async () => {
          throw offlineError()
        }
      )
    ).rejects.toMatchObject({ isNetworkOffline: true })

    await expect(
      withPublicSnapshotFallback(
        {
          slice: 'home',
          regionId: FIXTURE_REGION_JKT_ID,
          queryKey: QUERY_KEY,
          now: SAVED_AT_MS + 1000,
        },
        async () => {
          throw new ApiError({ message: 'boom', status: 500, code: 'internal_error' })
        }
      )
    ).rejects.toMatchObject({ status: 500 })
  })

  it('disables snapshot read/write while a ?fixture= key is active', async () => {
    vi.stubEnv('VITE_ENABLE_FIXTURES', 'true')
    const home = homeFixture()
    const savedAt = writePublicSnapshotSlice('home', home, {
      regionId: FIXTURE_REGION_JKT_ID,
      now: SAVED_AT_MS,
    })
    expect(savedAt).toBe('2026-12-01T02:15:00.000Z')
    const before = window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)

    window.history.replaceState({}, '', '/?fixture=partial-total')
    const fixtureResult = { ...home, scope: { ...home.scope, verifiedOfferCount: 99 } }
    const result = await withPublicSnapshotFallback(
      {
        slice: 'home',
        regionId: FIXTURE_REGION_JKT_ID,
        queryKey: ['fixture-run'],
        now: SAVED_AT_MS + 1000,
      },
      async () => fixtureResult
    )
    expect(result).toEqual(fixtureResult)
    expect(window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)).toBe(before)

    window.history.replaceState({}, '', '/?fixture=offline')
    await expect(
      withPublicSnapshotFallback(
        {
          slice: 'home',
          regionId: FIXTURE_REGION_JKT_ID,
          queryKey: QUERY_KEY,
          now: SAVED_AT_MS + 1000,
        },
        async () => {
          throw offlineError()
        }
      )
    ).rejects.toMatchObject({ isNetworkOffline: true })
  })

  it('bypasses snapshot entirely without a window (SSR)', async () => {
    vi.stubGlobal('window', undefined)
    const home = homeFixture()
    const run = vi.fn(async () => home)
    const result = await withPublicSnapshotFallback(
      { slice: 'home', regionId: FIXTURE_REGION_JKT_ID, queryKey: QUERY_KEY, now: SAVED_AT_MS },
      run
    )
    expect(result).toEqual(home)
    expect(run).toHaveBeenCalledTimes(1)
  })
})
