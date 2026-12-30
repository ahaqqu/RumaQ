import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  LAST_CATALOG_TAB_STORAGE_KEY,
  clearLastCatalogTabRoute,
  rememberCatalogTabRoute,
  useLastCatalogTabRoute,
} from './last-catalog-tab'

describe('last-catalog-tab (#1276)', () => {
  afterEach(() => {
    clearLastCatalogTabRoute()
    window.localStorage.clear()
    vi.restoreAllMocks()
  })

  it('defaults to /campaigns and remembers /campaigns vs /pasar including /pasar/info and /pasar/:slug', () => {
    const { result } = renderHook(() => useLastCatalogTabRoute())
    expect(result.current).toBe('/campaigns')

    act(() => {
      expect(rememberCatalogTabRoute('/pasar')).toBe('/pasar')
    })
    expect(result.current).toBe('/pasar')
    expect(window.localStorage.getItem(LAST_CATALOG_TAB_STORAGE_KEY)).toBe('/pasar')

    act(() => {
      expect(rememberCatalogTabRoute('/campaigns/abc')).toBe('/campaigns')
    })
    expect(result.current).toBe('/campaigns')

    act(() => {
      expect(rememberCatalogTabRoute('/pasar/cabai-merah-keriting')).toBe('/pasar')
    })
    expect(result.current).toBe('/pasar')

    // Unrelated routes are ignored and do not clobber stored state.
    act(() => {
      expect(rememberCatalogTabRoute('/promos')).toBeNull()
    })
    expect(result.current).toBe('/pasar')

    act(() => clearLastCatalogTabRoute())
    expect(result.current).toBe('/campaigns')
    expect(window.localStorage.getItem(LAST_CATALOG_TAB_STORAGE_KEY)).toBeNull()
  })

  it('falls back to in-memory route if localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const { result } = renderHook(() => useLastCatalogTabRoute())
    act(() => {
      rememberCatalogTabRoute('/pasar/info')
    })
    expect(result.current).toBe('/pasar')
  })
})
