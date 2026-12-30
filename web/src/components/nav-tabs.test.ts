import { describe, expect, it } from 'vite-plus/test'
import { NAV_TABS, isProductDetailPath, resolveActiveTab } from './nav-tabs'

describe('resolveActiveTab (design §2 mapping table)', () => {
  it('maps every route family to its tab, one case per branch', () => {
    const cases: ReadonlyArray<[pathname: string, expected: string | null]> = [
      ['/', '/'],
      ['/promos', '/promos'],
      ['/promos/', '/promos'],
      ['/promos/some-filter', '/promos'],
      ['/products', '/promos'],
      ['/products/p-123', '/promos'],
      ['/campaigns', '/campaigns'],
      ['/campaigns/c-9', '/campaigns'],
      ['/pasar', '/campaigns'],
      ['/pasar/info', '/campaigns'],
      ['/pasar/cabai-merah-keriting', '/campaigns'],
      ['/shopping', '/shopping'],
      ['/shopping/deep', '/shopping'],
      ['/watchlist', '/shopping'],
      ['/watchlist/deep', '/shopping'],
      ['/profile', '/profile'],
      ['/profile/details', '/profile'],
      ['/household', '/profile'],
      // Stok is the third Belanja segment (owner refinement 2026-12-27).
      ['/household/pantry', '/shopping'],
      ['/household/pantry/deep', '/shopping'],
      ['/privacy', null],
      ['/credits', null],
      ['/admin', null],
      ['/admin/review', null],
      ['/nowhere', null],
      // Prefix look-alikes must not leak onto a tab.
      ['/promosX', null],
      ['/productsX', null],
      ['/campaignsX', null],
      ['/pasarX', null],
      ['/shoppingX', null],
      ['/watchlistX', null],
      ['/profileX', null],
      ['/householdX', null],
      ['/household/pantryX', '/profile'],
      ['/homepage', null],
    ]

    for (const [pathname, expected] of cases) {
      expect(resolveActiveTab(pathname), pathname).toBe(expected)
    }
  })

  it('recognizes only the product-detail route family', () => {
    expect(isProductDetailPath('/products')).toBe(true)
    expect(isProductDetailPath('/products/p-123')).toBe(true)
    expect(isProductDetailPath('/products/p-123/deep')).toBe(true)
    expect(isProductDetailPath('/productsX')).toBe(false)
    expect(isProductDetailPath('/promos')).toBe(false)
    expect(isProductDetailPath('/campaigns/p-123')).toBe(false)
  })

  it('maps a product detail to the tab of the page it was opened from', () => {
    const cases: ReadonlyArray<[origin: string | null | undefined, expected: string | null]> = [
      ['/', '/'],
      ['/promos', '/promos'],
      ['/promos/some-filter', '/promos'],
      ['/campaigns', '/campaigns'],
      ['/campaigns/c-9', '/campaigns'],
      ['/shopping', '/shopping'],
      ['/shopping/deep', '/shopping'],
      ['/watchlist', '/shopping'],
      ['/watchlist/deep', '/shopping'],
      ['/household/pantry', '/shopping'],
      ['/profile', '/profile'],
      ['/household', '/profile'],
      // A known origin outside the five tab families selects no tab.
      ['/privacy', null],
      ['/credits', null],
      ['/admin/review', null],
      ['/nowhere', null],
      // A direct load/reload has no known origin: keep the Promo fallback.
      [null, '/promos'],
      [undefined, '/promos'],
    ]

    for (const [origin, expected] of cases) {
      expect(resolveActiveTab('/products/p-123', origin), String(origin)).toBe(expected)
    }

    // Non-detail routes ignore the origin.
    expect(resolveActiveTab('/', '/campaigns')).toBe('/')
    expect(resolveActiveTab('/campaigns/c-9', '/')).toBe('/campaigns')
  })

  it('exposes exactly the five labelled destinations in bar order', () => {
    expect(NAV_TABS.map((tab) => tab.to)).toEqual([
      '/',
      '/promos',
      '/campaigns',
      '/shopping',
      '/profile',
    ])
  })
})
