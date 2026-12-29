import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { SearchPreservingLink } from './SearchPreservingLink'

const REGION_ID = '01930000-0000-7000-8000-000000000101'
const SOURCE_URL = `/promos?lang=en&fixture=one&regionId=${REGION_ID}&extra=keep&q=sania&category=sembako&view=brochure`

function makeRouter(initialUrl: string) {
  const rootRoute = createRootRoute({
    component: () => (
      <div>
        <SearchPreservingLink to="/promos" data-testid="bare">
          Bare
        </SearchPreservingLink>
        <SearchPreservingLink
          to="/products/$productId"
          params={{ productId: 'p1' }}
          search={{ q: 'override', foo: 'bar' }}
          data-testid="object"
        >
          Object
        </SearchPreservingLink>
        <SearchPreservingLink to="/promos" search={() => ({ q: 'fn' })} data-testid="fn">
          Fn
        </SearchPreservingLink>
        <SearchPreservingLink to="/promos" search={true} data-testid="current">
          Current
        </SearchPreservingLink>
      </div>
    ),
  })
  const promosRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/promos',
    component: () => null,
  })
  const productRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/products/$productId',
    component: () => null,
  })
  return createRouter({
    routeTree: rootRoute.addChildren([promosRoute, productRoute]),
    history: createMemoryHistory({ initialEntries: [initialUrl] }),
  })
}

function readHref(testId: string) {
  const element = document.querySelector(`[data-testid="${testId}"]`) as HTMLAnchorElement | null
  expect(element).not.toBeNull()
  const url = new URL(element?.getAttribute('href') ?? '', 'http://localhost')
  return {
    pathname: url.pathname,
    search: url.search,
    params: Object.fromEntries(url.searchParams.entries()),
  }
}

describe('SearchPreservingLink after hydration (#1247)', () => {
  afterEach(() => {
    cleanup()
  })

  it('merges ambient params for bare, object, function, and true search props', async () => {
    const router = makeRouter(SOURCE_URL)
    await router.load()
    render(<RouterProvider router={router} />)

    const bare = readHref('bare')
    expect(bare.pathname).toBe('/promos')
    expect(bare.params).toEqual({
      lang: 'en',
      fixture: 'one',
      regionId: REGION_ID,
      extra: 'keep',
    })

    const object = readHref('object')
    expect(object.pathname).toBe('/products/p1')
    expect(object.params).toEqual({
      lang: 'en',
      fixture: 'one',
      regionId: REGION_ID,
      extra: 'keep',
      q: 'override',
      foo: 'bar',
    })

    const fn = readHref('fn')
    expect(fn.pathname).toBe('/promos')
    expect(fn.params).toEqual({
      lang: 'en',
      fixture: 'one',
      regionId: REGION_ID,
      extra: 'keep',
      q: 'fn',
    })

    const current = readHref('current')
    expect(current.pathname).toBe('/promos')
    expect(current.params).toMatchObject({
      lang: 'en',
      fixture: 'one',
      regionId: REGION_ID,
      extra: 'keep',
      q: 'sania',
      category: 'sembako',
      view: 'brochure',
    })
  })
})
