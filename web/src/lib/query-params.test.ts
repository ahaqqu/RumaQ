import { describe, expect, it } from 'vite-plus/test'
import {
  ROUTE_OWNED_SEARCH_KEYS,
  pickPreservedQueryParams,
  withPreservedQueryParams,
} from './query-params'

const REGION_ID = '01930000-0000-7000-8000-000000000101'

describe('route-owned and ambient query params (#1247)', () => {
  it('preserves ambient params and unknown extras while dropping route-owned keys', () => {
    const prev = {
      lang: 'en',
      fixture: 'partial-total',
      fixtureError: '429',
      errorMode: '500',
      regionId: REGION_ID,
      utm_source: 'preview',
      extra: 'keep',
      date: '2026-12-01',
      dateTo: '2026-12-05',
      from: '2026-12-01',
      to: '2026-12-02',
      q: 'sania',
      region: REGION_ID,
      store: 'store-1',
      sort: 'price_asc',
      category: 'sembako',
      view: 'brochure',
      page: 2,
      bbox: '0.1,0.2,0.5,0.6',
      revisionId: 'rev-1',
    }

    expect(pickPreservedQueryParams(prev)).toEqual({
      lang: 'en',
      fixture: 'partial-total',
      fixtureError: '429',
      errorMode: '500',
      regionId: REGION_ID,
      utm_source: 'preview',
      extra: 'keep',
    })
    for (const key of ROUTE_OWNED_SEARCH_KEYS) {
      expect(pickPreservedQueryParams(prev)).not.toHaveProperty(key)
    }
    // The range end belongs to the route just like `date` (#1140): ambient
    // preservation never leaks it across navigation.
    expect(ROUTE_OWNED_SEARCH_KEYS).toContain('dateTo')
    expect(pickPreservedQueryParams(prev)).not.toHaveProperty('dateTo')
  })

  it('omits undefined ambient entries and tolerates non-object input', () => {
    expect(pickPreservedQueryParams({ lang: undefined, fixture: 'one' })).toEqual({
      fixture: 'one',
    })
    expect(pickPreservedQueryParams(null)).toEqual({})
    expect(pickPreservedQueryParams('lang=en')).toEqual({})
    expect(pickPreservedQueryParams(['lang', 'en'])).toEqual({})
  })

  it('overlays destination-owned values after preserved ambient params without mutating prev', () => {
    const prev = {
      lang: 'en',
      fixture: 'partial-total',
      regionId: REGION_ID,
      utm_source: 'preview',
      q: 'old',
      date: '2026-12-01',
    }
    const snapshot = { ...prev }

    expect(withPreservedQueryParams(prev, { q: 'sania', category: 'sembako' })).toEqual({
      lang: 'en',
      fixture: 'partial-total',
      regionId: REGION_ID,
      utm_source: 'preview',
      q: 'sania',
      category: 'sembako',
    })
    expect(prev).toEqual(snapshot)
  })

  it('lets an explicit undefined value clear an ambient param and handles null next', () => {
    expect(withPreservedQueryParams({ lang: 'en', fixture: 'one' }, { lang: undefined })).toEqual({
      fixture: 'one',
    })
    expect(withPreservedQueryParams({ lang: 'en' }, null)).toEqual({ lang: 'en' })
    expect(withPreservedQueryParams({ lang: 'en' }, undefined)).toEqual({ lang: 'en' })
  })
})
