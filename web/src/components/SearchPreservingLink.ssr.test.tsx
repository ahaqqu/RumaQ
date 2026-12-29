import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { SearchPreservingLink } from './SearchPreservingLink'

vi.mock('../lib/use-hydrated', () => ({
  useHydrated: () => false,
}))

const REGION_ID = '01930000-0000-7000-8000-000000000101'
const SOURCE_URL = `/promos?lang=en&fixture=one&regionId=${REGION_ID}&extra=keep&q=sania`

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
    params: Object.fromEntries(url.searchParams.entries()),
  }
}

describe('SearchPreservingLink hydration render (#1247)', () => {
  afterEach(() => {
    cleanup()
  })

  it('leaves the authored search untouched so static HTML hrefs stay canonical', async () => {
    const router = makeRouter(SOURCE_URL)
    await router.load()
    render(<RouterProvider router={router} />)

    expect(readHref('bare')).toEqual({ pathname: '/promos', params: {} })
    expect(readHref('object')).toEqual({
      pathname: '/products/p1',
      params: { foo: 'bar', q: 'override' },
    })
  })
})
