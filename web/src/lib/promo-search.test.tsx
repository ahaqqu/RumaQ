import { act, cleanup, render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  LAST_PROMO_SEARCH_STORAGE_KEY,
  rememberPromoSearch,
  useLastPromoSearch,
} from './last-promo-search'
import { hasPromoSearch, normalizePromoSearch, promoScrollRestorationKey } from './promo-search'

function PromoSearchProbe() {
  const search = useLastPromoSearch()
  return <span data-testid="promo-search">{JSON.stringify(search)}</span>
}

describe('Promo search state normalization', () => {
  it('keeps valid filters and strips invalid or unrelated params', () => {
    const normalized = normalizePromoSearch({
      q: '  sania  ',
      region: '01930000-0000-7000-8000-000000000101',
      store: 'not-a-uuid',
      date: '2026-12-01',
      sort: 'relevance',
      category: 'sembako',
      fixture: 'partial-total',
      lang: 'en',
    })

    expect(normalized).toEqual({
      q: 'sania',
      region: '01930000-0000-7000-8000-000000000101',
      store: undefined,
      date: '2026-12-01',
      sort: undefined,
      category: 'sembako',
    })
    expect(hasPromoSearch(normalized)).toBe(true)
    expect(hasPromoSearch(normalizePromoSearch({ date: 'bad', category: 'snack' }))).toBe(false)
  })

  it('rejects impossible calendar dates and keeps valid/leap dates (#1247)', () => {
    expect(normalizePromoSearch({ date: '2026-02-31' }).date).toBeUndefined()
    expect(normalizePromoSearch({ date: '2026-02-29' }).date).toBeUndefined()
    expect(normalizePromoSearch({ date: '2026-04-31' }).date).toBeUndefined()
    expect(normalizePromoSearch({ date: '2026-13-01' }).date).toBeUndefined()
    expect(normalizePromoSearch({ date: '2026-12-01' }).date).toBe('2026-12-01')
    expect(normalizePromoSearch({ date: '2028-02-29' }).date).toBe('2028-02-29')
    const normalized = normalizePromoSearch({ date: '2026-02-31', fixture: 'one', lang: 'en' })
    expect(normalized.date).toBeUndefined()
    expect(normalized).not.toHaveProperty('fixture')
    expect(normalized).not.toHaveProperty('lang')
  })

  it('builds one canonical scroll key per filter/search state', () => {
    const key = promoScrollRestorationKey({ category: 'sembako', q: 'sania', sort: 'price_asc' })
    expect(key).toBe('/promos?q=sania&sort=price_asc&category=sembako')
    expect(
      promoScrollRestorationKey({ q: ' sania ', sort: 'price_asc', category: 'sembako' })
    ).toBe(key)
    expect(promoScrollRestorationKey({})).toBe('/promos')
    expect(promoScrollRestorationKey({ category: 'snack', fixture: 'one' })).toBe('/promos')
  })
})

describe('last Promo search persistence', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    rememberPromoSearch({})
    window.localStorage.clear()
  })

  it('defaults to empty on the server even when a filter is stored', () => {
    window.localStorage.setItem(
      LAST_PROMO_SEARCH_STORAGE_KEY,
      JSON.stringify({ category: 'sembako' })
    )
    expect(renderToStaticMarkup(<PromoSearchProbe />)).toContain('>{}</span>')
  })

  it('persists the normalized search and reflects it in mounted consumers', () => {
    render(<PromoSearchProbe />)
    expect(screen.getByTestId('promo-search')).toHaveTextContent('{}')

    act(() => {
      rememberPromoSearch({ category: 'sembako', q: '  sania  ', fixture: 'partial-total' })
    })
    expect(JSON.parse(window.localStorage.getItem(LAST_PROMO_SEARCH_STORAGE_KEY) ?? '{}')).toEqual({
      q: 'sania',
      category: 'sembako',
    })
    expect(screen.getByTestId('promo-search')).toHaveTextContent(
      JSON.stringify({ q: 'sania', category: 'sembako' })
    )

    act(() => {
      rememberPromoSearch({})
    })
    expect(window.localStorage.getItem(LAST_PROMO_SEARCH_STORAGE_KEY)).toBeNull()
    expect(screen.getByTestId('promo-search')).toHaveTextContent('{}')
  })

  it('starts with the stored valid search and ignores malformed storage', () => {
    window.localStorage.setItem(
      LAST_PROMO_SEARCH_STORAGE_KEY,
      JSON.stringify({ category: 'sembako', store: 'bad-id', fixture: 'one' })
    )
    const first = render(<PromoSearchProbe />)
    expect(screen.getByTestId('promo-search')).toHaveTextContent(
      JSON.stringify({ category: 'sembako' })
    )
    first.unmount()

    window.localStorage.setItem(LAST_PROMO_SEARCH_STORAGE_KEY, '{not json')
    render(<PromoSearchProbe />)
    expect(screen.getByTestId('promo-search')).toHaveTextContent('{}')
  })

  it('syncs a search written by another tab via the storage event', () => {
    render(<PromoSearchProbe />)
    expect(screen.getByTestId('promo-search')).toHaveTextContent('{}')

    act(() => {
      window.localStorage.setItem(
        LAST_PROMO_SEARCH_STORAGE_KEY,
        JSON.stringify({ q: 'susu', sort: 'price_asc' })
      )
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: LAST_PROMO_SEARCH_STORAGE_KEY,
          newValue: JSON.stringify({ q: 'susu', sort: 'price_asc' }),
        })
      )
    })
    expect(screen.getByTestId('promo-search')).toHaveTextContent(
      JSON.stringify({ q: 'susu', sort: 'price_asc' })
    )
  })

  it('falls back to an in-memory value when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })

    render(<PromoSearchProbe />)
    expect(screen.getByTestId('promo-search')).toHaveTextContent('{}')
    act(() => {
      rememberPromoSearch({ category: 'sembako' })
    })
    expect(screen.getByTestId('promo-search')).toHaveTextContent(
      JSON.stringify({ category: 'sembako' })
    )
  })
})
