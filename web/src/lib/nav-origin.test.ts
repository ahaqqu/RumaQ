import { createMemoryHistory } from '@tanstack/react-router'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createWebQueryClient } from './public-queries'
import { getNavOrigin, resolveNavTabLabelKey, resolveOriginLabelKey } from './nav-origin'
import { resolveActiveTab } from '../components/nav-tabs'
import { createAppRouter } from '../router'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

async function createLoadedRouter(entries: string[]) {
  const history = createMemoryHistory({ initialEntries: entries, initialIndex: entries.length - 1 })
  const router = createAppRouter({ queryClient: createWebQueryClient(), history })
  await router.load()
  // RouterProvider's Transitioner forwards history changes to the router; without
  // a mounted provider a POP would move the history but never load the entry.
  history.subscribe(router.load)
  return { router, history }
}

function currentKey(router: Awaited<ReturnType<typeof createLoadedRouter>>['router']) {
  return router.state.location.state.__TSR_key ?? null
}

describe('nav origin tracking', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('records the page a pushed entry came from, and follows back/forward', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'not_found' }, 404))
    )
    const { router, history } = await createLoadedRouter(['/', '/promos'])

    // Entries present at load have no in-app origin.
    expect(getNavOrigin(currentKey(router))).toBeNull()

    await router.navigate({ to: '/products/$productId', params: { productId: 'p1' } })
    const productKey = currentKey(router)
    expect(router.state.location.pathname).toBe('/products/p1')
    expect(getNavOrigin(productKey)).toBe('/promos')
    expect(history.canGoBack()).toBe(true)

    await router.navigate({ to: '/campaigns/$campaignId', params: { campaignId: 'c1' } })
    const campaignKey = currentKey(router)
    expect(getNavOrigin(campaignKey)).toBe('/products/p1')

    // Browser back to the product entry: history back from there must still land
    // on the entry it was pushed from, so the label stays "Promo".
    history.back()
    await vi.waitFor(() => expect(router.state.resolvedLocation?.pathname).toBe('/products/p1'))
    expect(currentKey(router)).toBe(productKey)
    expect(getNavOrigin(productKey)).toBe('/promos')

    // The initial entry was never pushed: no origin, only a generic back.
    history.back()
    await vi.waitFor(() => expect(router.state.resolvedLocation?.pathname).toBe('/promos'))
    expect(getNavOrigin(currentKey(router))).toBeNull()
  })

  it('gives a replaced entry no origin, so back never skips past a page the user saw', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'not_found' }, 404))
    )
    const { router } = await createLoadedRouter(['/'])

    await router.navigate({ to: '/products/$productId', params: { productId: 'p1' } })
    const pushedKey = currentKey(router)
    expect(getNavOrigin(pushedKey)).toBe('/')

    // A replace gets a fresh key at the same index: the old record must not answer.
    await router.navigate({
      to: '/products/$productId',
      params: { productId: 'p2' },
      replace: true,
    })
    const replacedKey = currentKey(router)
    expect(replacedKey).not.toBe(pushedKey)
    expect(getNavOrigin(replacedKey)).toBeNull()

    // Search-only changes stay on the same page: the record still names that page.
    await router.navigate({ to: '/promos', search: { q: 'susu' } })
    expect(getNavOrigin(currentKey(router))).toBe('/products/p2')
  })

  it('maps an origin pathname to the bottom tab that owns it', () => {
    expect(resolveNavTabLabelKey('/')).toBe('nav.tabs.home')
    expect(resolveNavTabLabelKey('/promos')).toBe('nav.tabs.promos')
    expect(resolveNavTabLabelKey('/campaigns/c1')).toBe('nav.tabs.catalog')
    expect(resolveNavTabLabelKey('/pasar')).toBe('nav.tabs.catalog')
    expect(resolveNavTabLabelKey('/pasar/info')).toBe('nav.tabs.catalog')
    expect(resolveNavTabLabelKey('/pasar/cabai-merah-keriting')).toBe('nav.tabs.catalog')
    expect(resolveNavTabLabelKey('/watchlist')).toBe('nav.tabs.shop')
    expect(resolveNavTabLabelKey('/household/pantry')).toBe('nav.tabs.shop')
    expect(resolveNavTabLabelKey('/privacy')).toBeNull()
  })

  it('labels product and non-tab origins as a generic Back and campaign/pasar origins as Catalog', () => {
    expect(resolveOriginLabelKey('/products/p1')).toBe('common.back')
    expect(resolveOriginLabelKey('/privacy')).toBe('common.back')
    expect(resolveOriginLabelKey('/campaigns/c1')).toBe('nav.tabs.catalog')
    expect(resolveOriginLabelKey('/campaigns')).toBe('nav.tabs.catalog')
    expect(resolveOriginLabelKey('/pasar')).toBe('nav.tabs.catalog')
    expect(resolveOriginLabelKey('/pasar/cabai-merah-keriting')).toBe('nav.tabs.catalog')
    expect(resolveOriginLabelKey('/promos')).toBe('nav.tabs.promos')
    expect(resolveOriginLabelKey('/')).toBe('nav.tabs.home')
  })

  it('resolves a product detail to the tab of the recorded origin, with a Promo fallback on direct load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'not_found' }, 404))
    )
    const sources: ReadonlyArray<[source: string, expected: string | null]> = [
      ['/', '/'],
      ['/promos', '/promos'],
      ['/campaigns/c1', '/campaigns'],
      ['/shopping', '/shopping'],
      ['/watchlist', '/shopping'],
      ['/household/pantry', '/shopping'],
      ['/profile', '/profile'],
      ['/privacy', null],
    ]

    for (const [source, expected] of sources) {
      const { router } = await createLoadedRouter([source])
      await router.navigate({ to: '/products/$productId', params: { productId: 'p1' } })
      const origin = getNavOrigin(currentKey(router))
      expect(origin, source).toBe(source)
      expect(resolveActiveTab('/products/p1', origin), source).toBe(expected)
    }

    // A direct load of a product detail has no recorded origin.
    const direct = await createLoadedRouter(['/products/p1'])
    const directKey = currentKey(direct.router)
    expect(getNavOrigin(directKey)).toBeNull()
    expect(resolveActiveTab('/products/p1', getNavOrigin(directKey))).toBe('/promos')
  })
})
