import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { ApiError } from '../api-client'
import {
  FIXTURE_REGION_JKT_ID,
  FIXTURE_REGION_SBY_ID,
  getCatalogFixture,
} from '../../fixtures/catalog-fixtures'
import {
  PUBLIC_SNAPSHOT_STORAGE_KEY,
  clearPublicSnapshot,
  getPublicSnapshotProvenance,
  readFreshPublicSnapshotSlice,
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

function metaFixture() {
  return getCatalogFixture('partial-total').meta
}

function offersFixture() {
  return getCatalogFixture('partial-total').offersByRegion[FIXTURE_REGION_JKT_ID]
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
    expect(stored.home.requestAsOf).toBeNull()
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

  it('matches snapshots only for the exact request date/range identity', async () => {
    const home = homeFixture()
    await withPublicSnapshotFallback(
      {
        slice: 'home',
        regionId: FIXTURE_REGION_JKT_ID,
        asOf: '2026-12-01',
        queryKey: ['home', 'dated'],
        now: SAVED_AT_MS,
      },
      async () => home
    )
    const stored = JSON.parse(window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)!)
    expect(stored.home.requestAsOf).toBe('2026-12-01')

    // The default no-date request cannot serve a date-filtered Home slice.
    await expect(
      withPublicSnapshotFallback(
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
    ).rejects.toMatchObject({ isNetworkOffline: true })
    expect(readPublicSnapshotSavedAt('home', { regionId: FIXTURE_REGION_JKT_ID })).toBeNull()

    // A different date or a range with the same start still cannot match.
    await expect(
      withPublicSnapshotFallback(
        {
          slice: 'home',
          regionId: FIXTURE_REGION_JKT_ID,
          asOf: '2026-12-02',
          queryKey: ['home', 'other-date'],
          now: SAVED_AT_MS + 60_000,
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
          asOf: '2026-12-01',
          asOfTo: '2026-12-05',
          queryKey: ['home', 'range'],
          now: SAVED_AT_MS + 60_000,
        },
        async () => {
          throw offlineError()
        }
      )
    ).rejects.toMatchObject({ isNetworkOffline: true })

    // The exact dated request serves its snapshot and marks provenance.
    const result = await withPublicSnapshotFallback(
      {
        slice: 'home',
        regionId: FIXTURE_REGION_JKT_ID,
        asOf: '2026-12-01',
        queryKey: ['home', 'dated'],
        now: SAVED_AT_MS + 60_000,
      },
      async () => {
        throw offlineError()
      }
    )
    expect(result).toEqual(home)
    expect(getPublicSnapshotProvenance(snapshotProvenanceKey(['home', 'dated']))).toEqual({
      provenance: 'snapshot',
      servedSavedAt: '2026-12-01T02:15:00.000Z',
    })

    // Range identity is persisted and matched separately from its start date.
    const offers = offersFixture()
    await withPublicSnapshotFallback(
      {
        slice: 'offers',
        regionId: FIXTURE_REGION_JKT_ID,
        asOf: '2026-12-01',
        asOfTo: '2026-12-05',
        queryKey: ['offers', 'range'],
        now: SAVED_AT_MS,
      },
      async () => offers
    )
    expect(
      JSON.parse(window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)!).offers.requestAsOf
    ).toBe('2026-12-01..2026-12-05')
    expect(
      readFreshPublicSnapshotSlice('offers', {
        regionId: FIXTURE_REGION_JKT_ID,
        asOf: '2026-12-01',
        now: SAVED_AT_MS + 1000,
      })
    ).toBeNull()
    const rangeResult = await withPublicSnapshotFallback(
      {
        slice: 'offers',
        regionId: FIXTURE_REGION_JKT_ID,
        asOf: '2026-12-01',
        asOfTo: '2026-12-05',
        queryKey: ['offers', 'range'],
        now: SAVED_AT_MS + 1000,
      },
      async () => {
        throw offlineError()
      }
    )
    expect(rangeResult).toEqual(offers)
  })

  it('does not persist date/range-filtered meta into the shared meta slice', async () => {
    const meta = metaFixture()
    const datedMeta = { ...meta, asOf: '2026-12-05' }
    const rangeMeta = { ...meta, asOf: '2026-12-01' }

    // A scope-less default meta read persists the shared slice.
    await withPublicSnapshotFallback(
      { slice: 'meta', queryKey: ['meta', 'default'], now: SAVED_AT_MS },
      async () => meta
    )
    const before = window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)
    expect(JSON.parse(before!).meta.requestAsOf).toBeNull()

    // Date- and range-filtered meta reads succeed live but leave storage untouched.
    await expect(
      withPublicSnapshotFallback(
        {
          slice: 'meta',
          asOf: '2026-12-05',
          queryKey: ['meta', 'date'],
          now: SAVED_AT_MS + 1000,
        },
        async () => datedMeta
      )
    ).resolves.toEqual(datedMeta)
    expect(window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)).toBe(before)

    await expect(
      withPublicSnapshotFallback(
        {
          slice: 'meta',
          asOf: '2026-12-01',
          asOfTo: '2026-12-05',
          queryKey: ['meta', 'range'],
          now: SAVED_AT_MS + 2000,
        },
        async () => rangeMeta
      )
    ).resolves.toEqual(rangeMeta)
    expect(window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)).toBe(before)

    // Date-filtered meta cannot read the default slice offline.
    await expect(
      withPublicSnapshotFallback(
        {
          slice: 'meta',
          asOf: '2026-12-05',
          queryKey: ['meta', 'date'],
          now: SAVED_AT_MS + 3000,
        },
        async () => {
          throw offlineError()
        }
      )
    ).rejects.toMatchObject({ isNetworkOffline: true })

    // The default view still serves the default meta snapshot offline.
    await expect(
      withPublicSnapshotFallback(
        { slice: 'meta', queryKey: ['meta', 'default'], now: SAVED_AT_MS + 3000 },
        async () => {
          throw offlineError()
        }
      )
    ).resolves.toEqual(meta)

    // With no prior record, a date-filtered meta read writes nothing at all.
    clearPublicSnapshot()
    await withPublicSnapshotFallback(
      {
        slice: 'meta',
        asOf: '2026-12-05',
        queryKey: ['meta', 'date'],
        now: SAVED_AT_MS + 4000,
      },
      async () => datedMeta
    )
    expect(window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)).toBeNull()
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
