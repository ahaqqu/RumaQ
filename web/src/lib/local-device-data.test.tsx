import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { PUBLIC_SNAPSHOT_STORAGE_KEY } from './pwa/public-snapshot'
import { CARD_MODE_STORAGE_KEY, setCardMode, useCardMode } from './card-mode'
import { FULLSCREEN_COACH_STORAGE_KEY } from './coach-marks'
import { GUEST_STORE_KEY } from './guest-contract'
import { addGuestKeywordWatch, readGuestStore } from './guest-store'
import {
  LAST_CATALOG_TAB_STORAGE_KEY,
  rememberCatalogTabRoute,
  useLastCatalogTabRoute,
} from './last-catalog-tab'
import {
  LAST_PROMO_SEARCH_STORAGE_KEY,
  rememberPromoSearch,
  useLastPromoSearch,
} from './last-promo-search'
import {
  LAST_PERSONAL_TAB_STORAGE_KEY,
  rememberPersonalTabRoute,
  useLastPersonalTabRoute,
} from './last-personal-tab'
import {
  LEGACY_LAST_PROMO_ROUTE_STORAGE_KEY,
  LOCAL_DEVICE_STORAGE_KEYS,
  clearLocalDeviceData,
} from './local-device-data'
import {
  MEMBER_PREFERENCE_STORAGE_KEY,
  setMemberPreference,
  useIsMember,
} from './member-preference'
import { PASAR_AREA_STORAGE_KEY, setPasarArea, usePasarArea } from './pasar-area'
import { PWA_INSTALL_DISMISSED_STORAGE_KEY, PWA_VISITS_STORAGE_KEY } from './pwa-install'

const UNRELATED_KEY = 'other-app:key'

function LocalDeviceProbe() {
  const cardMode = useCardMode()
  const isMember = useIsMember()
  const promoSearch = useLastPromoSearch()
  const personalTab = useLastPersonalTabRoute()
  const catalogTab = useLastCatalogTabRoute()
  const pasarArea = usePasarArea()
  return (
    <div>
      <span data-testid="card-mode">{cardMode}</span>
      <span data-testid="is-member">{String(isMember)}</span>
      <span data-testid="promo-search">{JSON.stringify(promoSearch)}</span>
      <span data-testid="personal-tab">{personalTab}</span>
      <span data-testid="catalog-tab">{catalogTab}</span>
      <span data-testid="pasar-area">{pasarArea}</span>
    </div>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  // Reset module memory between tests so cached values do not leak.
  clearLocalDeviceData()
  window.localStorage.clear()
})

describe('local device data clearing (#1249)', () => {
  it('removes every RumaQ-owned storage key and preserves unrelated keys', () => {
    addGuestKeywordWatch('Sania')
    window.localStorage.setItem(LAST_PROMO_SEARCH_STORAGE_KEY, JSON.stringify({ q: 'sania' }))
    window.localStorage.setItem(LAST_PERSONAL_TAB_STORAGE_KEY, '/watchlist')
    window.localStorage.setItem(LAST_CATALOG_TAB_STORAGE_KEY, '/pasar')
    window.localStorage.setItem(PASAR_AREA_STORAGE_KEY, 'kota-depok')
    window.localStorage.setItem(CARD_MODE_STORAGE_KEY, 'compact')
    window.localStorage.setItem(MEMBER_PREFERENCE_STORAGE_KEY, 'false')
    window.localStorage.setItem(PWA_VISITS_STORAGE_KEY, '3')
    window.localStorage.setItem(
      PWA_INSTALL_DISMISSED_STORAGE_KEY,
      JSON.stringify({ count: 1, at: 1_700_000_000_000 })
    )
    window.localStorage.setItem(PUBLIC_SNAPSHOT_STORAGE_KEY, '{"v":1}')
    window.localStorage.setItem(LEGACY_LAST_PROMO_ROUTE_STORAGE_KEY, '/products/prod-1')
    window.localStorage.setItem(UNRELATED_KEY, 'keep-me')

    expect([...LOCAL_DEVICE_STORAGE_KEYS]).toEqual([
      GUEST_STORE_KEY,
      LAST_PROMO_SEARCH_STORAGE_KEY,
      LAST_PERSONAL_TAB_STORAGE_KEY,
      LAST_CATALOG_TAB_STORAGE_KEY,
      PASAR_AREA_STORAGE_KEY,
      CARD_MODE_STORAGE_KEY,
      MEMBER_PREFERENCE_STORAGE_KEY,
      FULLSCREEN_COACH_STORAGE_KEY,
      PWA_VISITS_STORAGE_KEY,
      PWA_INSTALL_DISMISSED_STORAGE_KEY,
      PUBLIC_SNAPSHOT_STORAGE_KEY,
      LEGACY_LAST_PROMO_ROUTE_STORAGE_KEY,
    ])

    clearLocalDeviceData()

    for (const key of LOCAL_DEVICE_STORAGE_KEYS) {
      expect(window.localStorage.getItem(key), key).toBeNull()
    }
    expect(window.localStorage.getItem(UNRELATED_KEY)).toBe('keep-me')
  })

  it('resets mounted preference subscribers to their defaults without a reload', () => {
    act(() => {
      setCardMode('compact')
      setMemberPreference(false)
      rememberPromoSearch({ q: 'sania' })
      rememberPersonalTabRoute('/watchlist')
      rememberCatalogTabRoute('/pasar')
      setPasarArea('kota-depok')
    })
    addGuestKeywordWatch('Sania')
    window.localStorage.setItem(UNRELATED_KEY, 'keep-me')

    render(<LocalDeviceProbe />)
    expect(screen.getByTestId('card-mode')).toHaveTextContent('compact')
    expect(screen.getByTestId('is-member')).toHaveTextContent('false')
    expect(screen.getByTestId('promo-search')).toHaveTextContent('{"q":"sania"}')
    expect(screen.getByTestId('personal-tab')).toHaveTextContent('/watchlist')
    expect(screen.getByTestId('catalog-tab')).toHaveTextContent('/pasar')
    expect(screen.getByTestId('pasar-area')).toHaveTextContent('kota-depok')

    act(() => clearLocalDeviceData())

    expect(screen.getByTestId('card-mode')).toHaveTextContent('image')
    expect(screen.getByTestId('is-member')).toHaveTextContent('true')
    expect(screen.getByTestId('promo-search')).toHaveTextContent('{}')
    expect(screen.getByTestId('personal-tab')).toHaveTextContent('/shopping')
    expect(screen.getByTestId('catalog-tab')).toHaveTextContent('/campaigns')
    expect(screen.getByTestId('pasar-area')).toHaveTextContent('dki-jakarta')
    expect(readGuestStore().watchlistItems).toHaveLength(0)
    for (const key of LOCAL_DEVICE_STORAGE_KEYS) {
      expect(window.localStorage.getItem(key), key).toBeNull()
    }
    expect(window.localStorage.getItem(UNRELATED_KEY)).toBe('keep-me')
  })

  it('clears the card-mode write-failure fallback so mounted consumers return to image', () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })

    render(<LocalDeviceProbe />)
    act(() => setCardMode('compact'))
    expect(screen.getByTestId('card-mode')).toHaveTextContent('compact')

    setItemSpy.mockRestore()
    act(() => clearLocalDeviceData())

    expect(screen.getByTestId('card-mode')).toHaveTextContent('image')
    expect(window.localStorage.getItem(CARD_MODE_STORAGE_KEY)).toBeNull()
  })

  it('is a no-op without a window (SSR)', () => {
    vi.stubGlobal('window', undefined)
    expect(() => clearLocalDeviceData()).not.toThrow()
  })

  it('tolerates localStorage removeItem failures without throwing', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    expect(() => clearLocalDeviceData()).not.toThrow()
  })
})
