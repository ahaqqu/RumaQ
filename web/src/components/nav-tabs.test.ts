import { describe, expect, it } from 'vite-plus/test'
import { NAV_TABS, resolveActiveTab } from './nav-tabs'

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
