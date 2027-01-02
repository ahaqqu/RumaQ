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
import {
  hasPromoSearch,
  normalizePromoDateFilter,
  normalizePromoSearch,
  promoDateFilterAsOf,
  promoDateFilterLabel,
  promoDateFilterToSearch,
  promoScrollRestorationKey,
} from './promo-search'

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

  it('canonicalises the date/dateTo pair and drops broken range params (#1140)', () => {
    const range = normalizePromoSearch({ date: '2026-12-01', dateTo: '2026-12-10' })
    expect(range.date).toBe('2026-12-01')
    expect(range.dateTo).toBe('2026-12-10')
    expect(hasPromoSearch(range)).toBe(true)

    // dateTo without date is dropped: no start, no range.
    expect(normalizePromoSearch({ dateTo: '2026-12-10' })).toMatchObject({
      date: undefined,
      dateTo: undefined,
    })
    expect(normalizePromoSearch({ date: 'bad', dateTo: '2026-12-10' })).toMatchObject({
      date: undefined,
      dateTo: undefined,
    })

    // An invalid dateTo is dropped, keeping the valid single date.
    for (const badDateTo of ['2026-02-30', '2026-02-29', '2026-04-31', '2026-13-01', 'bad']) {
      expect(normalizePromoSearch({ date: '2026-12-01', dateTo: badDateTo })).toMatchObject({
        date: '2026-12-01',
        dateTo: undefined,
      })
    }

    // Equal bounds collapse to a single date.
    expect(normalizePromoSearch({ date: '2026-12-05', dateTo: '2026-12-05' })).toMatchObject({
      date: '2026-12-05',
      dateTo: undefined,
    })

    // Reversed bounds swap into canonical date <= dateTo order.
    const reversed = normalizePromoSearch({ date: '2026-12-10', dateTo: '2026-12-01' })
    expect(reversed.date).toBe('2026-12-01')
    expect(reversed.dateTo).toBe('2026-12-10')

    // An invalid date drops both keys even with a valid dateTo.
    expect(normalizePromoSearch({ date: '2026-02-31', dateTo: '2026-12-10' })).toMatchObject({
      date: undefined,
      dateTo: undefined,
    })
  })

  it('derives the active date filter, as-of anchor and compact/full labels (#1140)', () => {
    expect(normalizePromoDateFilter({ date: '2026-12-01' })).toEqual({
      kind: 'single',
      date: '2026-12-01',
    })
    expect(normalizePromoDateFilter({ date: '2026-12-10', dateTo: '2026-12-01' })).toEqual({
      kind: 'range',
      from: '2026-12-01',
      to: '2026-12-10',
    })
    expect(normalizePromoDateFilter({ date: '2026-12-01', dateTo: '2026-12-01' })).toEqual({
      kind: 'single',
      date: '2026-12-01',
    })
    expect(normalizePromoDateFilter({ dateTo: '2026-12-01' })).toBeUndefined()

    expect(promoDateFilterToSearch(undefined)).toEqual({ date: undefined, dateTo: undefined })
    expect(promoDateFilterToSearch({ kind: 'single', date: '2026-12-01' })).toEqual({
      date: '2026-12-01',
      dateTo: undefined,
    })
    expect(
      promoDateFilterToSearch({ kind: 'range', from: '2026-12-01', to: '2026-12-10' })
    ).toEqual({ date: '2026-12-01', dateTo: '2026-12-10' })
    expect(promoDateFilterAsOf(undefined)).toBeUndefined()
    expect(promoDateFilterAsOf({ kind: 'single', date: '2026-12-01' })).toBe('2026-12-01')
    expect(promoDateFilterAsOf({ kind: 'range', from: '2026-12-01', to: '2026-12-10' })).toBe(
      '2026-12-01'
    )

    expect(promoDateFilterLabel({ kind: 'single', date: '2026-11-28' }, 'id')).toBe(
      'Sabtu, 28 Nov 2026'
    )
    expect(
      promoDateFilterLabel({ kind: 'single', date: '2026-11-28' }, 'en', { year: false })
    ).toBe('Saturday 28 Nov')
    expect(
      promoDateFilterLabel({ kind: 'range', from: '2026-11-28', to: '2026-12-04' }, 'id')
    ).toBe('28 Nov – 4 Des 2026')
    expect(
      promoDateFilterLabel({ kind: 'range', from: '2026-11-28', to: '2026-12-04' }, 'en', {
        year: false,
      })
    ).toBe('28 Nov – 4 Dec')
    expect(
      promoDateFilterLabel({ kind: 'range', from: '2026-12-28', to: '2027-01-03' }, 'en')
    ).toBe('28 Dec 2026 – 3 Jan 2027')
  })

  it('orders date then dateTo canonically in the range scroll key (#1140)', () => {
    const key = '/promos?q=sania&date=2026-12-01&dateTo=2026-12-05&category=sembako'
    expect(
      promoScrollRestorationKey({
        category: 'sembako',
        dateTo: '2026-12-05',
        date: '2026-12-01',
        q: 'sania',
      })
    ).toBe(key)
    expect(
      promoScrollRestorationKey({
        q: 'sania',
        date: '2026-12-05',
        dateTo: '2026-12-01',
        category: 'sembako',
      })
    ).toBe(key)
    expect(promoScrollRestorationKey({ date: '2026-12-05', dateTo: '2026-12-01' })).toBe(
      '/promos?date=2026-12-01&dateTo=2026-12-05'
    )
    expect(promoScrollRestorationKey({ date: '2026-12-05', dateTo: '2026-12-05' })).toBe(
      '/promos?date=2026-12-05'
    )
    expect(promoScrollRestorationKey({ dateTo: '2026-12-05' })).toBe('/promos')
    expect(promoScrollRestorationKey({ date: '2026-12-01', dateTo: '2026-02-31' })).toBe(
      '/promos?date=2026-12-01'
    )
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

  it('round-trips a /promos date range through the parser and canonicalises reversed/equal pairs (#1140)', () => {
    const parsed = defaultParseSearch('?date=2026-12-01&dateTo=2026-12-05')
    const validated = validatePromosSearch(parsed as Record<string, unknown>)
    expect(validated.date).toBe('2026-12-01')
    expect(validated.dateTo).toBe('2026-12-05')
    expect(appStringifySearch(validated)).toBe('?date=2026-12-01&dateTo=2026-12-05')

    expect(
      appStringifySearch(validatePromosSearch({ date: '2026-12-05', dateTo: '2026-12-01' }))
    ).toBe('?date=2026-12-01&dateTo=2026-12-05')
    expect(
      appStringifySearch(validatePromosSearch({ date: '2026-12-05', dateTo: '2026-12-05' }))
    ).toBe('?date=2026-12-05')
    expect(appStringifySearch(validatePromosSearch({ dateTo: '2026-12-05' }))).toBe('')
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

describe('Campaign detail overlay search validation (#1350 A5)', () => {
  it('accepts fullscreen and popup only with a brochure view, valid bbox, and fullscreen', () => {
    const numeric = validateCampaignDetailSearch({ view: 'brochure', fullscreen: 1 })
    expect(numeric).toMatchObject({ view: 'brochure', fullscreen: 1 })
    expect(numeric.popup).toBeUndefined()

    const stringified = validateCampaignDetailSearch({
      view: 'brochure',
      bbox: '0.08,0.25,0.92,0.57',
      fullscreen: '1',
      popup: '1',
    })
    expect(stringified).toMatchObject({
      view: 'brochure',
      bbox: '0.08,0.25,0.92,0.57',
      fullscreen: 1,
      popup: 1,
    })
  })

  it('rejects fullscreen/popup outside their valid combinations', () => {
    // Absence is the brochure view (owner refinement 2027-01-02), so a bare
    // fullscreen=1 stays valid; only the product-list views reject it.
    expect(validateCampaignDetailSearch({ fullscreen: 1 }).fullscreen).toBe(1)
    expect(
      validateCampaignDetailSearch({ view: 'items', fullscreen: 1 }).fullscreen
    ).toBeUndefined()
    expect(
      validateCampaignDetailSearch({ view: 'brochure', fullscreen: 'yes' }).fullscreen
    ).toBeUndefined()
    expect(
      validateCampaignDetailSearch({
        view: 'brochure',
        fullscreen: 1,
        bbox: '0.08,0.25,0.92,0.57',
        popup: '0',
      }).popup
    ).toBeUndefined()
    expect(
      validateCampaignDetailSearch({
        view: 'brochure',
        fullscreen: 1,
        popup: 1,
      }).popup
    ).toBeUndefined()
    expect(
      validateCampaignDetailSearch({
        view: 'brochure',
        fullscreen: 1,
        bbox: '0.92,0.25,0.08,0.57',
        popup: 1,
      }).popup
    ).toBeUndefined()
    expect(
      validateCampaignDetailSearch({
        view: 'brochure',
        bbox: '0.08,0.25,0.92,0.57',
        popup: 1,
      }).popup
    ).toBeUndefined()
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

  it('persists a canonical range and drops broken dateTo state on round trip (#1140)', () => {
    rememberPromoSearch({ category: 'sembako', dateTo: '2026-12-05', date: '2026-12-01' })
    expect(JSON.parse(window.localStorage.getItem(LAST_PROMO_SEARCH_STORAGE_KEY) ?? '{}')).toEqual({
      date: '2026-12-01',
      dateTo: '2026-12-05',
      category: 'sembako',
    })

    rememberPromoSearch({ dateTo: '2026-12-05' })
    expect(window.localStorage.getItem(LAST_PROMO_SEARCH_STORAGE_KEY)).toBeNull()

    rememberPromoSearch({ date: '2026-12-05', dateTo: '2026-12-05' })
    const collapsed = JSON.parse(
      window.localStorage.getItem(LAST_PROMO_SEARCH_STORAGE_KEY) ?? '{}'
    ) as Record<string, unknown>
    expect(collapsed).toEqual({ date: '2026-12-05' })
    expect(collapsed).not.toHaveProperty('dateTo')

    rememberPromoSearch({ date: '2026-12-05', dateTo: '2026-12-01' })
    expect(JSON.parse(window.localStorage.getItem(LAST_PROMO_SEARCH_STORAGE_KEY) ?? '{}')).toEqual({
      date: '2026-12-01',
      dateTo: '2026-12-05',
    })
  })
})
