import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from '../../../fixtures'
import { ApiError } from '../../../lib/api-client'
import {
  clearPublicSnapshot,
  markPublicSnapshotLive,
  markPublicSnapshotServed,
  snapshotProvenanceKey,
  writePublicSnapshotSlice,
} from '../../../lib/pwa/public-snapshot'
import { useOfflineSnapshotBanner } from './use-offline-snapshot-banner'

const SAVED_AT_MS = Date.parse('2026-12-01T02:15:00.000Z')
const SAVED_AT_ISO = '2026-12-01T02:15:00.000Z'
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
  cleanup()
  clearPublicSnapshot()
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('useOfflineSnapshotBanner', () => {
  it('derives banner, saved-time and load-more state from snapshot provenance', () => {
    const home = homeFixture()
    writePublicSnapshotSlice('home', home, {
      regionId: FIXTURE_REGION_JKT_ID,
      now: SAVED_AT_MS,
    })
    const { result, rerender } = renderHook(
      ({ allowSnapshot }: { allowSnapshot: boolean }) =>
        useOfflineSnapshotBanner({
          slice: 'home',
          queryKey: QUERY_KEY,
          regionId: FIXTURE_REGION_JKT_ID,
          data: home,
          dataUpdatedAt: SAVED_AT_MS,
          error: offlineError(),
          isFetching: false,
          allowSnapshot,
          refetch: vi.fn(),
          metaRefetch: vi.fn(),
        }),
      { initialProps: { allowSnapshot: true } }
    )

    expect(result.current.bannerSavedAt).toBe(new Date(SAVED_AT_MS).toISOString())
    expect(result.current.showBanner).toBe(true)
    expect(result.current.offlineSavedAt).toBe(SAVED_AT_ISO)
    expect(result.current.hideLoadMore).toBe(true)
    expect(result.current.offlineFilteredView).toBe(false)

    act(() => {
      markPublicSnapshotServed(snapshotProvenanceKey(QUERY_KEY), SAVED_AT_ISO)
    })
    expect(result.current.bannerSavedAt).toBe(SAVED_AT_ISO)
    expect(result.current.showBanner).toBe(true)

    // A non-snapshot-eligible filtered view goes offline-panel-only.
    rerender({ allowSnapshot: false })
    expect(result.current.offlineFilteredView).toBe(true)
    expect(result.current.showBanner).toBe(false)
  })

  it('refetches the owning query and shared meta query from retry', () => {
    const home = homeFixture()
    const refetch = vi.fn()
    const metaRefetch = vi.fn()
    const { result } = renderHook(() =>
      useOfflineSnapshotBanner({
        slice: 'home',
        queryKey: QUERY_KEY,
        regionId: FIXTURE_REGION_JKT_ID,
        data: home,
        dataUpdatedAt: SAVED_AT_MS,
        error: undefined,
        isFetching: true,
        refetch,
        metaRefetch,
      })
    )

    expect(result.current.retrying).toBe(true)
    expect(result.current.showBanner).toBe(false)
    act(() => result.current.retry())
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(metaRefetch).toHaveBeenCalledTimes(1)

    act(() => {
      markPublicSnapshotLive(snapshotProvenanceKey(QUERY_KEY), SAVED_AT_ISO)
    })
    expect(result.current.bannerSavedAt).toBe(SAVED_AT_ISO)
    expect(result.current.showBanner).toBe(false)
  })
})
