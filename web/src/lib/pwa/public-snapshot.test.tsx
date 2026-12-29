import { act, cleanup, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  FIXTURE_REGION_JKT_ID,
  FIXTURE_REGION_SBY_ID,
  getCatalogFixture,
} from '../../fixtures/catalog-fixtures'
import {
  PUBLIC_SNAPSHOT_MAX_BYTES,
  PUBLIC_SNAPSHOT_STORAGE_KEY,
  PUBLIC_SNAPSHOT_VERSION,
  clearPublicSnapshot,
  computeSnapshotFreshUntil,
  getPublicSnapshotProvenance,
  markPublicSnapshotLive,
  markPublicSnapshotServed,
  nextWibMidnightAfter,
  readFreshPublicSnapshotSlice,
  readPublicSnapshotRecord,
  readPublicSnapshotSavedAt,
  snapshotProvenanceKey,
  snapshotRequestAsOf,
  usePublicSnapshotProvenance,
  writePublicSnapshotSlice,
  type PublicSnapshotRecord,
} from './public-snapshot'

const SAVED_AT_MS = Date.parse('2026-12-01T02:15:00.000Z') // 09:15 WIB
const FIRST_WIB_MIDNIGHT_MS = Date.parse('2026-12-01T17:00:00.000Z')

function fixtureSliceSet() {
  const set = getCatalogFixture('partial-total')
  return {
    meta: set.meta,
    home: set.homeByRegion[FIXTURE_REGION_JKT_ID],
    offers: set.offersByRegion[FIXTURE_REGION_JKT_ID],
  }
}

function storedRecord(): PublicSnapshotRecord | null {
  const raw = window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)
  return raw ? (JSON.parse(raw) as PublicSnapshotRecord) : null
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  clearPublicSnapshot()
  if (typeof window !== 'undefined') {
    window.localStorage.clear()
  }
  vi.restoreAllMocks()
})

describe('snapshot freshness window (#1130, #1141)', () => {
  it('expires at the first WIB-midnight transition after save', () => {
    expect(nextWibMidnightAfter(SAVED_AT_MS)).toBe(FIRST_WIB_MIDNIGHT_MS)
    expect(computeSnapshotFreshUntil(SAVED_AT_MS)).toBe('2026-12-01T17:00:00.000Z')
  })

  it('uses an earlier future server nextTransitionAt and ignores past/invalid values', () => {
    expect(computeSnapshotFreshUntil(SAVED_AT_MS, '2026-12-01T10:00:00.000Z')).toBe(
      '2026-12-01T10:00:00.000Z'
    )
    expect(computeSnapshotFreshUntil(SAVED_AT_MS, '2026-12-01T01:00:00.000Z')).toBe(
      '2026-12-01T17:00:00.000Z'
    )
    expect(computeSnapshotFreshUntil(SAVED_AT_MS, 'not-a-date')).toBe('2026-12-01T17:00:00.000Z')
  })

  it('caps freshness at 24 hours even when the next transition is further out', () => {
    const wibMidnightSavedAt = Date.parse('2026-12-01T17:00:00.000Z')
    expect(computeSnapshotFreshUntil(wibMidnightSavedAt, '2026-12-04T00:00:00.000Z')).toBe(
      '2026-12-02T17:00:00.000Z'
    )
    expect(nextWibMidnightAfter(wibMidnightSavedAt) - wibMidnightSavedAt).toBe(24 * 60 * 60 * 1000)
  })

  it('serves a slice until the exact WIB-midnight boundary, then treats it as aged', () => {
    const { home } = fixtureSliceSet()
    const savedAt = writePublicSnapshotSlice('home', home, {
      regionId: FIXTURE_REGION_JKT_ID,
      now: SAVED_AT_MS,
    })
    expect(savedAt).toBe('2026-12-01T02:15:00.000Z')

    expect(
      readFreshPublicSnapshotSlice('home', {
        regionId: FIXTURE_REGION_JKT_ID,
        now: FIRST_WIB_MIDNIGHT_MS - 1,
      })?.savedAt
    ).toBe('2026-12-01T02:15:00.000Z')
    expect(
      readFreshPublicSnapshotSlice('home', {
        regionId: FIXTURE_REGION_JKT_ID,
        now: FIRST_WIB_MIDNIGHT_MS,
      })
    ).toBeNull()
    expect(readPublicSnapshotSavedAt('home', { regionId: FIXTURE_REGION_JKT_ID })).toBe(
      '2026-12-01T02:15:00.000Z'
    )
  })
})

describe('snapshot record shape validation and size cap', () => {
  it('writes a v1 record with per-slice savedAt/freshUntil/requestAsOf/data', () => {
    const { home, meta, offers } = fixtureSliceSet()
    writePublicSnapshotSlice('meta', meta, { now: SAVED_AT_MS })
    writePublicSnapshotSlice('home', home, {
      regionId: FIXTURE_REGION_JKT_ID,
      now: SAVED_AT_MS,
    })
    writePublicSnapshotSlice('offers', offers, {
      regionId: FIXTURE_REGION_JKT_ID,
      now: SAVED_AT_MS,
    })

    const record = readPublicSnapshotRecord()
    expect(record).not.toBeNull()
    expect(record?.v).toBe(PUBLIC_SNAPSHOT_VERSION)
    expect(record?.regionId).toBe(FIXTURE_REGION_JKT_ID)
    expect(record?.meta?.savedAt).toBe('2026-12-01T02:15:00.000Z')
    expect(record?.meta?.freshUntil).toBe('2026-12-01T17:00:00.000Z')
    expect(record?.meta?.requestAsOf).toBeNull()
    expect(record?.home?.requestAsOf).toBeNull()
    expect(record?.offers?.requestAsOf).toBeNull()
    expect(record?.home?.data).toEqual(home)
    expect(record?.offers?.data).toEqual(offers)
  })

  it('ignores corrupt JSON, wrong versions and malformed slice shapes', () => {
    window.localStorage.setItem(PUBLIC_SNAPSHOT_STORAGE_KEY, '{not json')
    expect(readPublicSnapshotRecord()).toBeNull()

    window.localStorage.setItem(
      PUBLIC_SNAPSHOT_STORAGE_KEY,
      JSON.stringify({
        v: 2,
        regionId: null,
        home: null,
        meta: null,
        offers: null,
      })
    )
    expect(readPublicSnapshotRecord()).toBeNull()

    window.localStorage.clear()
    const { home } = fixtureSliceSet()
    const badHome = { ...home, topDiscount: 'not-an-array' }
    expect(readPublicSnapshotSavedAt('home', { regionId: null })).toBeNull()
    expect(
      writePublicSnapshotSlice('home', badHome, {
        regionId: FIXTURE_REGION_JKT_ID,
        now: SAVED_AT_MS,
      })
    ).toBeNull()
    expect(window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)).toBeNull()

    window.localStorage.setItem(
      PUBLIC_SNAPSHOT_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        regionId: null,
        home: {
          savedAt: 'not-a-date',
          freshUntil: '2026-12-01T17:00:00.000Z',
          requestAsOf: null,
          data: home,
        },
        meta: null,
        offers: null,
      })
    )
    expect(readPublicSnapshotRecord()).toBeNull()

    // Records written before `requestAsOf` existed cannot be matched safely.
    window.localStorage.setItem(
      PUBLIC_SNAPSHOT_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        regionId: null,
        home: {
          savedAt: '2026-12-01T02:15:00.000Z',
          freshUntil: '2026-12-01T17:00:00.000Z',
          data: home,
        },
        meta: null,
        offers: null,
      })
    )
    expect(readPublicSnapshotRecord()).toBeNull()
  })

  it('rejects payloads over the ~512KB cap without overwriting a valid record', () => {
    const { home } = fixtureSliceSet()
    const validSavedAt = writePublicSnapshotSlice('home', home, {
      regionId: FIXTURE_REGION_JKT_ID,
      now: SAVED_AT_MS,
    })
    expect(validSavedAt).not.toBeNull()

    const hugeHome = structuredClone(home)
    hugeHome.topDiscount = [
      {
        ...hugeHome.topDiscount[0]!,
        product: {
          ...hugeHome.topDiscount[0]!.product,
          name: 'x'.repeat(PUBLIC_SNAPSHOT_MAX_BYTES + 1024),
        },
      },
    ]
    expect(
      writePublicSnapshotSlice('home', hugeHome, {
        regionId: FIXTURE_REGION_JKT_ID,
        now: SAVED_AT_MS + 1000,
      })
    ).toBeNull()
    expect(storedRecord()?.home?.savedAt).toBe('2026-12-01T02:15:00.000Z')

    // Oversized raw storage (even valid JSON + padding) reads as null.
    const record = storedRecord()!
    const padded = JSON.stringify(record) + ' '.repeat(PUBLIC_SNAPSHOT_MAX_BYTES)
    window.localStorage.setItem(PUBLIC_SNAPSHOT_STORAGE_KEY, padded)
    expect(readPublicSnapshotRecord()).toBeNull()
  })
})

describe('snapshot region matching', () => {
  it('matches home/offers only for the same region and keeps meta region-agnostic', () => {
    const { home, meta, offers } = fixtureSliceSet()
    writePublicSnapshotSlice('meta', meta, { regionId: FIXTURE_REGION_JKT_ID, now: SAVED_AT_MS })
    writePublicSnapshotSlice('home', home, {
      regionId: FIXTURE_REGION_JKT_ID,
      now: SAVED_AT_MS,
    })
    writePublicSnapshotSlice('offers', offers, {
      regionId: FIXTURE_REGION_JKT_ID,
      now: SAVED_AT_MS,
    })

    expect(
      readFreshPublicSnapshotSlice('home', {
        regionId: FIXTURE_REGION_JKT_ID,
        now: SAVED_AT_MS + 1000,
      })?.data
    ).toEqual(home)
    expect(
      readFreshPublicSnapshotSlice('home', {
        regionId: FIXTURE_REGION_SBY_ID,
        now: SAVED_AT_MS + 1000,
      })
    ).toBeNull()
    expect(
      readFreshPublicSnapshotSlice('offers', {
        regionId: null,
        now: SAVED_AT_MS + 1000,
      })
    ).toBeNull()
    expect(
      readFreshPublicSnapshotSlice('meta', {
        regionId: FIXTURE_REGION_SBY_ID,
        now: SAVED_AT_MS + 1000,
      })?.data
    ).toEqual(meta)
  })

  it('starts a new region record on a different region and drops old region slices', () => {
    const { home, meta } = fixtureSliceSet()
    writePublicSnapshotSlice('meta', meta, { now: SAVED_AT_MS })
    writePublicSnapshotSlice('home', home, {
      regionId: FIXTURE_REGION_JKT_ID,
      now: SAVED_AT_MS,
    })

    const sbyHome = {
      ...home,
      scope: {
        ...home.scope,
        regionId: FIXTURE_REGION_SBY_ID,
        regionName: 'Surabaya-Jawa Timur',
      },
    }
    writePublicSnapshotSlice('home', sbyHome, {
      regionId: FIXTURE_REGION_SBY_ID,
      now: SAVED_AT_MS + 2000,
    })
    const record = readPublicSnapshotRecord()
    expect(record?.regionId).toBe(FIXTURE_REGION_SBY_ID)
    expect(record?.home?.data).toEqual(sbyHome)
    expect(record?.offers).toBeNull()
    // meta is region-agnostic and survives the region switch
    expect(record?.meta?.data).toEqual(meta)
    expect(
      readFreshPublicSnapshotSlice('home', {
        regionId: FIXTURE_REGION_JKT_ID,
        now: SAVED_AT_MS + 3000,
      })
    ).toBeNull()
  })
})

describe('snapshot request date/range identity (#1130 review A1)', () => {
  it('canonicalizes scope-less, single-date and range identities', () => {
    expect(snapshotRequestAsOf()).toBeNull()
    expect(snapshotRequestAsOf('')).toBeNull()
    expect(snapshotRequestAsOf('2026-12-01')).toBe('2026-12-01')
    expect(snapshotRequestAsOf('2026-12-01', '')).toBe('2026-12-01')
    expect(snapshotRequestAsOf('2026-12-01', '2026-12-05')).toBe('2026-12-01..2026-12-05')
    expect(snapshotRequestAsOf('2026-12-01', '2026-12-01')).toBe('2026-12-01')
  })

  it('persists requestAsOf and only serves the exact date/range request', () => {
    const { home, meta, offers } = fixtureSliceSet()
    const datedHome = { ...home, scope: { ...home.scope, asOf: '2026-12-01' } }
    writePublicSnapshotSlice('home', datedHome, {
      regionId: FIXTURE_REGION_JKT_ID,
      asOf: '2026-12-01',
      now: SAVED_AT_MS,
    })
    expect(readPublicSnapshotRecord()?.home?.requestAsOf).toBe('2026-12-01')
    // The default no-date view must never serve a date-filtered slice.
    expect(
      readFreshPublicSnapshotSlice('home', {
        regionId: FIXTURE_REGION_JKT_ID,
        now: SAVED_AT_MS + 1000,
      })
    ).toBeNull()
    expect(readPublicSnapshotSavedAt('home', { regionId: FIXTURE_REGION_JKT_ID })).toBeNull()
    expect(
      readFreshPublicSnapshotSlice('home', {
        regionId: FIXTURE_REGION_JKT_ID,
        asOf: '2026-12-02',
        now: SAVED_AT_MS + 1000,
      })
    ).toBeNull()
    expect(
      readFreshPublicSnapshotSlice('home', {
        regionId: FIXTURE_REGION_JKT_ID,
        asOf: '2026-12-01',
        asOfTo: '2026-12-05',
        now: SAVED_AT_MS + 1000,
      })
    ).toBeNull()
    expect(
      readFreshPublicSnapshotSlice('home', {
        regionId: FIXTURE_REGION_JKT_ID,
        asOf: '2026-12-01',
        now: SAVED_AT_MS + 1000,
      })?.data
    ).toEqual(datedHome)

    // Meta carries the same exact identity gate (region-agnostic).
    const datedMeta = { ...meta, asOf: '2026-12-01' }
    writePublicSnapshotSlice('meta', datedMeta, { asOf: '2026-12-01', now: SAVED_AT_MS })
    expect(readPublicSnapshotRecord()?.meta?.requestAsOf).toBe('2026-12-01')
    expect(
      readFreshPublicSnapshotSlice('meta', {
        regionId: FIXTURE_REGION_JKT_ID,
        now: SAVED_AT_MS + 1000,
      })
    ).toBeNull()
    expect(
      readFreshPublicSnapshotSlice('meta', {
        regionId: FIXTURE_REGION_JKT_ID,
        asOf: '2026-12-01',
        now: SAVED_AT_MS + 1000,
      })?.data
    ).toEqual(datedMeta)

    // A range identity is distinct from a single date with the same start.
    writePublicSnapshotSlice('offers', offers, {
      regionId: FIXTURE_REGION_JKT_ID,
      asOf: '2026-12-01',
      asOfTo: '2026-12-05',
      now: SAVED_AT_MS,
    })
    expect(readPublicSnapshotRecord()?.offers?.requestAsOf).toBe('2026-12-01..2026-12-05')
    expect(
      readFreshPublicSnapshotSlice('offers', {
        regionId: FIXTURE_REGION_JKT_ID,
        now: SAVED_AT_MS + 1000,
      })
    ).toBeNull()
    expect(
      readFreshPublicSnapshotSlice('offers', {
        regionId: FIXTURE_REGION_JKT_ID,
        asOf: '2026-12-01',
        now: SAVED_AT_MS + 1000,
      })
    ).toBeNull()
    expect(
      readFreshPublicSnapshotSlice('offers', {
        regionId: FIXTURE_REGION_JKT_ID,
        asOf: '2026-12-01',
        asOfTo: '2026-12-05',
        now: SAVED_AT_MS + 1000,
      })?.data
    ).toEqual(offers)
  })

  it('saves and reads a scope-less default slice only for scope-less requests', () => {
    const { home } = fixtureSliceSet()
    writePublicSnapshotSlice('home', home, {
      regionId: FIXTURE_REGION_JKT_ID,
      now: SAVED_AT_MS,
    })
    expect(readPublicSnapshotRecord()?.home?.requestAsOf).toBeNull()
    expect(
      readFreshPublicSnapshotSlice('home', {
        regionId: FIXTURE_REGION_JKT_ID,
        now: SAVED_AT_MS + 1000,
      })?.data
    ).toEqual(home)
    expect(
      readFreshPublicSnapshotSlice('home', {
        regionId: FIXTURE_REGION_JKT_ID,
        asOf: '2026-12-01',
        now: SAVED_AT_MS + 1000,
      })
    ).toBeNull()
    expect(
      readFreshPublicSnapshotSlice('home', {
        regionId: FIXTURE_REGION_JKT_ID,
        asOf: '2026-12-01',
        asOfTo: '2026-12-05',
        now: SAVED_AT_MS + 1000,
      })
    ).toBeNull()
  })
})

describe('snapshot parse/validate cache (#1130 review B3)', () => {
  function validRecordRaw(savedAt = '2026-12-01T02:15:00.000Z'): string {
    const { home } = fixtureSliceSet()
    return JSON.stringify({
      v: PUBLIC_SNAPSHOT_VERSION,
      regionId: FIXTURE_REGION_JKT_ID,
      home: {
        savedAt,
        freshUntil: '2026-12-01T17:00:00.000Z',
        requestAsOf: null,
        data: home,
      },
      meta: null,
      offers: null,
    })
  }

  it('reuses the parsed record while the raw localStorage string is unchanged', () => {
    const raw = validRecordRaw()
    const changedRaw = validRecordRaw('2026-12-01T03:00:00.000Z')
    window.localStorage.setItem(PUBLIC_SNAPSHOT_STORAGE_KEY, raw)
    const parseSpy = vi.spyOn(JSON, 'parse')

    const first = readPublicSnapshotRecord()
    expect(first?.home?.savedAt).toBe('2026-12-01T02:15:00.000Z')
    expect(readPublicSnapshotSavedAt('home', { regionId: FIXTURE_REGION_JKT_ID })).toBe(
      '2026-12-01T02:15:00.000Z'
    )
    expect(readPublicSnapshotRecord()).toBe(first)
    expect(parseSpy).toHaveBeenCalledTimes(1)

    window.localStorage.setItem(PUBLIC_SNAPSHOT_STORAGE_KEY, changedRaw)
    expect(readPublicSnapshotRecord()?.home?.savedAt).toBe('2026-12-01T03:00:00.000Z')
    expect(parseSpy).toHaveBeenCalledTimes(2)
  })

  it('caches corrupt raw results and revalidates after clear or raw changes', () => {
    const raw = validRecordRaw()
    window.localStorage.setItem(PUBLIC_SNAPSHOT_STORAGE_KEY, '{not json')
    const parseSpy = vi.spyOn(JSON, 'parse')

    expect(readPublicSnapshotRecord()).toBeNull()
    expect(readPublicSnapshotRecord()).toBeNull()
    expect(parseSpy).toHaveBeenCalledTimes(1)

    window.localStorage.setItem(PUBLIC_SNAPSHOT_STORAGE_KEY, raw)
    expect(readPublicSnapshotRecord()?.home?.savedAt).toBe('2026-12-01T02:15:00.000Z')
    expect(parseSpy).toHaveBeenCalledTimes(2)

    clearPublicSnapshot()
    window.localStorage.setItem(PUBLIC_SNAPSHOT_STORAGE_KEY, raw)
    expect(readPublicSnapshotRecord()?.home?.savedAt).toBe('2026-12-01T02:15:00.000Z')
    expect(parseSpy).toHaveBeenCalledTimes(3)
  })
})

describe('snapshot storage edge cases', () => {
  it('tolerates localStorage failures and SSR (no window)', () => {
    const { home } = fixtureSliceSet()
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    expect(readPublicSnapshotRecord()).toBeNull()
    expect(
      writePublicSnapshotSlice('home', home, {
        regionId: FIXTURE_REGION_JKT_ID,
        now: SAVED_AT_MS,
      })
    ).toBeNull()
    expect(readPublicSnapshotSavedAt('home', { regionId: FIXTURE_REGION_JKT_ID })).toBeNull()
    getItem.mockRestore()
    setItem.mockRestore()

    vi.stubGlobal('window', undefined)
    expect(readPublicSnapshotRecord()).toBeNull()
    expect(
      writePublicSnapshotSlice('home', home, {
        regionId: FIXTURE_REGION_JKT_ID,
        now: SAVED_AT_MS,
      })
    ).toBeNull()
    expect(readPublicSnapshotSavedAt('home', { regionId: FIXTURE_REGION_JKT_ID })).toBeNull()
  })
})

function ProvenanceProbe({ id }: { id: string }) {
  const provenance = usePublicSnapshotProvenance(id)
  return (
    <span data-testid="provenance">
      {`${provenance.provenance}:${provenance.servedSavedAt ?? 'none'}`}
    </span>
  )
}

describe('snapshot provenance store', () => {
  it('builds stable provenance keys from query keys', () => {
    expect(snapshotProvenanceKey(['public', 'home', { regionId: 'r', asOf: null }])).toBe(
      '["public","home",{"regionId":"r","asOf":null}]'
    )
    expect(snapshotProvenanceKey('direct-key')).toBe('direct-key')
  })

  it('exposes live|snapshot provenance and servedSavedAt through useSyncExternalStore', () => {
    render(<ProvenanceProbe id="home-key" />)
    expect(screen.getByTestId('provenance')).toHaveTextContent('live:none')

    act(() => {
      markPublicSnapshotServed('home-key', '2026-12-01T02:15:00.000Z')
    })
    expect(screen.getByTestId('provenance')).toHaveTextContent('snapshot:2026-12-01T02:15:00.000Z')
    expect(getPublicSnapshotProvenance('home-key')).toEqual({
      provenance: 'snapshot',
      servedSavedAt: '2026-12-01T02:15:00.000Z',
    })

    act(() => {
      markPublicSnapshotLive('home-key', '2026-12-01T03:00:00.000Z')
    })
    expect(screen.getByTestId('provenance')).toHaveTextContent('live:2026-12-01T03:00:00.000Z')

    act(() => {
      markPublicSnapshotServed('home-key', '2026-12-01T04:00:00.000Z')
      clearPublicSnapshot()
    })
    expect(screen.getByTestId('provenance')).toHaveTextContent('live:none')
  })

  it('reads the default live provenance during SSR even when the client store has a snapshot', () => {
    markPublicSnapshotServed('home-key', '2026-12-01T02:15:00.000Z')
    const html = renderToString(<ProvenanceProbe id="home-key" />)
    expect(html).toContain('live:none')
  })

  it('clears snapshot storage when the snapshot store resets', () => {
    const { home } = fixtureSliceSet()
    writePublicSnapshotSlice('home', home, {
      regionId: FIXTURE_REGION_JKT_ID,
      now: SAVED_AT_MS,
    })
    expect(window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)).not.toBeNull()
    clearPublicSnapshot()
    expect(window.localStorage.getItem(PUBLIC_SNAPSHOT_STORAGE_KEY)).toBeNull()
  })
})
