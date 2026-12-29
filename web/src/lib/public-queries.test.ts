import { describe, expect, it } from 'vite-plus/test'
import {
  isDefaultOffersSnapshotParams,
  publicHomeQueryOptions,
  publicMetaQueryOptions,
  publicOffersInfiniteQueryOptions,
  publicOffersQueryKey,
  publicOffersQueryOptions,
} from './public-queries'

describe('publicOffersQueryKey limit identity (#1165 A3)', () => {
  const base = { regionId: 'region-1', asOf: '2026-12-01', productId: 'product-1' }

  it('gives different cache keys to callers with different page sizes', () => {
    const home = publicOffersQueryKey({ ...base, limit: 4 })
    const watchlist = publicOffersQueryKey({ ...base, limit: 5 })
    const shopping = publicOffersQueryKey({ ...base, limit: 10 })

    expect(home).not.toEqual(watchlist)
    expect(home).not.toEqual(shopping)
    expect(watchlist).not.toEqual(shopping)

    const limitOf = (key: ReturnType<typeof publicOffersQueryKey>) =>
      (key[2] as { limit: number | null }).limit
    expect(limitOf(home)).toBe(4)
    expect(limitOf(watchlist)).toBe(5)
    expect(limitOf(shopping)).toBe(10)
  })

  it('keeps identical params on the same key and normalizes an absent limit to null', () => {
    expect(publicOffersQueryKey({ ...base, limit: 10 })).toEqual(
      publicOffersQueryKey({ ...base, limit: 10 })
    )
    expect(publicOffersQueryKey(base)).toEqual(publicOffersQueryKey({ ...base, limit: undefined }))
    expect((publicOffersQueryKey(base)[2] as { limit: number | null }).limit).toBeNull()
  })

  it('keeps cursor pages distinct from the first page while sharing the params key', () => {
    const paramsKey = publicOffersQueryKey({ ...base, limit: 10 })
    const first = publicOffersQueryOptions({ ...base, limit: 10 })
    const second = publicOffersQueryOptions({ ...base, limit: 10, cursor: 'cursor-2' })

    expect(first.queryKey).toEqual([...paramsKey, null])
    expect(second.queryKey).toEqual([...paramsKey, 'cursor-2'])
    expect(second.queryKey).not.toEqual(first.queryKey)
    expect(second.queryKey.slice(0, -1)).toEqual(first.queryKey.slice(0, -1))
  })

  it('includes limit in the infinite query cache key and page params stay distinct', () => {
    const home = publicOffersInfiniteQueryOptions({ ...base, limit: 4 })
    const shopping = publicOffersInfiniteQueryOptions({ ...base, limit: 10 })

    expect(home.queryKey).toEqual(publicOffersQueryKey({ ...base, limit: 4 }))
    expect(shopping.queryKey).toEqual(publicOffersQueryKey({ ...base, limit: 10 }))
    expect(home.queryKey).not.toEqual(shopping.queryKey)
    expect(home.initialPageParam).toBeUndefined()
  })
})

describe('publicOffersQueryKey date-range identity (#1140)', () => {
  const base = { regionId: 'region-1', asOf: '2026-12-01', limit: 20 }

  it('includes asOfTo in the cache key and normalizes absence to null', () => {
    const single = publicOffersQueryKey(base)
    const range = publicOffersQueryKey({ ...base, asOfTo: '2026-12-10' })

    expect(range).not.toEqual(single)
    expect((single[2] as { asOfTo: string | null }).asOfTo).toBeNull()
    expect((range[2] as { asOfTo: string | null }).asOfTo).toBe('2026-12-10')
    expect(publicOffersQueryKey({ ...base, asOfTo: '2026-12-10' })).toEqual(range)
    expect(publicOffersQueryKey({ ...base, asOfTo: '2026-12-11' })).not.toEqual(range)
    expect(publicOffersInfiniteQueryOptions({ ...base, asOfTo: '2026-12-10' }).queryKey).toEqual(
      range
    )
  })
})

describe('public read options networkMode and snapshot eligibility (#1130, #1141)', () => {
  it('forces public meta/home/offers reads to attempt the network while offline', () => {
    expect(publicMetaQueryOptions().networkMode).toBe('always')
    expect(publicHomeQueryOptions().networkMode).toBe('always')
    expect(publicOffersInfiniteQueryOptions().networkMode).toBe('always')
    expect(publicOffersQueryOptions().networkMode).toBe('always')
  })

  it('limits offers snapshot matching to the default unfiltered first page', () => {
    expect(isDefaultOffersSnapshotParams({})).toBe(true)
    expect(isDefaultOffersSnapshotParams({ regionId: 'r', sort: 'ending_soon' })).toBe(true)
    expect(isDefaultOffersSnapshotParams({ q: '   ' })).toBe(true)

    expect(isDefaultOffersSnapshotParams({ q: 'sania' })).toBe(false)
    expect(isDefaultOffersSnapshotParams({ storeSourceId: 's' })).toBe(false)
    expect(isDefaultOffersSnapshotParams({ categorySlugs: ['sembako'] })).toBe(false)
    expect(isDefaultOffersSnapshotParams({ asOf: '2026-12-01' })).toBe(false)
    expect(isDefaultOffersSnapshotParams({ asOf: '2026-12-01', asOfTo: '2026-12-05' })).toBe(false)
    expect(isDefaultOffersSnapshotParams({ campaignId: 'c' })).toBe(false)
    expect(isDefaultOffersSnapshotParams({ productId: 'p' })).toBe(false)
    expect(isDefaultOffersSnapshotParams({ memberOnly: true })).toBe(false)
    expect(isDefaultOffersSnapshotParams({ sort: 'price_asc' })).toBe(false)
    expect(isDefaultOffersSnapshotParams({ limit: 10 })).toBe(false)
  })
})
