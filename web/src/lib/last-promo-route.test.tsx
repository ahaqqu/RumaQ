import { act, cleanup, render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  LAST_PROMO_ROUTE_STORAGE_KEY,
  rememberPromoRoute,
  useLastPromoProductId,
} from './last-promo-route'

function PromoRouteProbe() {
  const productId = useLastPromoProductId()
  return <span data-testid="promo-product">{productId ?? 'list'}</span>
}

describe('last Promo route persistence', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    rememberPromoRoute('/promos')
    window.localStorage.clear()
  })

  it('defaults to the Promo list on the server even when a detail is stored', () => {
    window.localStorage.setItem(LAST_PROMO_ROUTE_STORAGE_KEY, '/products/prod-1')
    expect(renderToStaticMarkup(<PromoRouteProbe />)).toContain('>list</span>')
  })

  it('remembers a product detail and clears it when Promo list is visited', () => {
    render(<PromoRouteProbe />)
    expect(screen.getByTestId('promo-product')).toHaveTextContent('list')

    act(() => {
      rememberPromoRoute('/products/prod-1')
    })
    expect(window.localStorage.getItem(LAST_PROMO_ROUTE_STORAGE_KEY)).toBe('/products/prod-1')
    expect(screen.getByTestId('promo-product')).toHaveTextContent('prod-1')

    act(() => {
      rememberPromoRoute('/promos')
    })
    expect(window.localStorage.getItem(LAST_PROMO_ROUTE_STORAGE_KEY)).toBeNull()
    expect(screen.getByTestId('promo-product')).toHaveTextContent('list')
  })

  it('ignores unrelated routes and malformed storage', () => {
    const { unmount } = render(<PromoRouteProbe />)
    act(() => {
      rememberPromoRoute('/products/prod-1')
      expect(rememberPromoRoute('/')).toBe('prod-1')
      expect(rememberPromoRoute('/shopping')).toBe('prod-1')
    })
    expect(screen.getByTestId('promo-product')).toHaveTextContent('prod-1')
    unmount()

    window.localStorage.setItem(LAST_PROMO_ROUTE_STORAGE_KEY, '/products/')
    render(<PromoRouteProbe />)
    expect(screen.getByTestId('promo-product')).toHaveTextContent('list')
  })

  it('syncs a route written by another tab via the storage event', () => {
    render(<PromoRouteProbe />)
    expect(screen.getByTestId('promo-product')).toHaveTextContent('list')

    act(() => {
      window.localStorage.setItem(LAST_PROMO_ROUTE_STORAGE_KEY, '/products/prod-other')
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: LAST_PROMO_ROUTE_STORAGE_KEY,
          newValue: '/products/prod-other',
        })
      )
    })
    expect(screen.getByTestId('promo-product')).toHaveTextContent('prod-other')
  })
})
