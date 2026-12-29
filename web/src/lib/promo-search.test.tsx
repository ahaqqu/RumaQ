import { act, cleanup, render, screen } from '@testing-library/react'
import { defaultParseSearch, defaultStringifySearch } from '@tanstack/react-router'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { validateAdminReviewSearch } from '../features/admin-review/review-search'
import { validateCampaignDetailSearch } from '../routes/campaigns.$campaignId'
import { validateHomeSearch } from '../routes/index'
import { validatePromosSearch } from '../routes/promos'
import { appStringifySearch } from '../router'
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

describe('router search serializer (#1136)', () => {
  const UUID_V7 = '01930000-0000-7000-8000-000000008001'

  it('leaves canonical numeric strings unquoted and keeps every other string quoted', () => {
    expect(appStringifySearch({ q: '123' })).toBe('?q=123')
    expect(appStringifySearch({ q: '555' })).toBe('?q=555')
    expect(appStringifySearch({ q: '0' })).toBe('?q=0')
    expect(appStringifySearch({ q: '-3' })).toBe('?q=-3')
    expect(appStringifySearch({ q: '1.5' })).toBe('?q=1.5')
    expect(appStringifySearch({ q: '1e3' })).toBe('?q=%221e3%22')
    expect(appStringifySearch({ q: '1.0' })).toBe('?q=%221.0%22')
    expect(appStringifySearch({ q: '01' })).toBe('?q=%2201%22')
    expect(appStringifySearch({ q: '+2' })).toBe('?q=%22%2B2%22')
    expect(appStringifySearch({ q: 'true' })).toBe('?q=%22true%22')
    expect(appStringifySearch({ q: 'null' })).toBe('?q=%22null%22')
    expect(appStringifySearch({ q: 'zzzz' })).toBe('?q=zzzz')
    expect(appStringifySearch({ q: '123', sort: 'price_asc' })).toBe('?q=123&sort=price_asc')
    // Non-string values keep the default encoding.
    expect(appStringifySearch({ page: 2 })).toBe('?page=2')
    expect(appStringifySearch({})).toBe('')
  })

  it('round-trips a numeric /promos query through the default parser and validator', () => {
    const parsed = defaultParseSearch('?q=123')
    expect(parsed).toEqual({ q: 123 })
    const validated = validatePromosSearch(parsed as Record<string, unknown>)
    expect(validated.q).toBe('123')
    expect(appStringifySearch(validated)).toBe('?q=123')
    expect(validatePromosSearch({ q: 555 }).q).toBe('555')
    expect(appStringifySearch(validatePromosSearch({ q: 555 }))).toBe('?q=555')
  })

  it('leaves every other validateSearch route byte-identical to the default serializer', () => {
    const cases = [
      {
        route: '/',
        search: { date: '2026-12-26', from: undefined, to: undefined },
        validate: validateHomeSearch,
      },
      {
        route: '/campaigns/$campaignId',
        search: { view: 'brochure', page: 2, bbox: '0.1,0.2,0.5,0.6' },
        validate: validateCampaignDetailSearch,
      },
      {
        route: '/admin/review',
        search: { revisionId: UUID_V7 },
        validate: validateAdminReviewSearch,
      },
      {
        route: '/promos (non-numeric)',
        search: {
          q: 'sania',
          region: undefined,
          store: undefined,
          date: '2026-12-01',
          sort: 'price_asc',
          category: 'sembako',
        },
        validate: validatePromosSearch,
      },
    ] as const
    for (const testCase of cases) {
      const defaultUrl = defaultStringifySearch(testCase.search as Record<string, unknown>)
      const typedUrl = appStringifySearch(testCase.search)
      expect(typedUrl, testCase.route).toBe(defaultUrl)
      const parsed = defaultParseSearch(typedUrl)
      const validated = testCase.validate(parsed as Record<string, unknown>)
      expect(validated, testCase.route).toEqual(testCase.search)
      expect(appStringifySearch(validated), testCase.route).toBe(typedUrl)
    }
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
