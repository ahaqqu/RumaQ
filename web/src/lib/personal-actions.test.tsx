import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { OFFER_SANIA } from '../fixtures/catalog-fixtures'
import { accountMeQueryKey } from './account-queries'
import { GUEST_STORE_KEY, readGuestStoreSafe } from './guest-contract'
import { usePersonalActions } from './personal-actions'
import { createWebQueryClient } from './public-queries'

function PersonalActionsHarness({ regionId }: { regionId?: string | null }) {
  const actions = usePersonalActions(regionId)
  return (
    <div>
      <span data-testid="signed-in">{actions.isSignedIn ? 'yes' : 'no'}</span>
      <span data-testid="in-shopping">
        {actions.isOfferInShopping(OFFER_SANIA.offerId) ? 'yes' : 'no'}
      </span>
      <span data-testid="watched">
        {actions.isProductWatched(OFFER_SANIA.product.id) ? 'yes' : 'no'}
      </span>
      <button type="button" onClick={() => void actions.toggleOfferInShopping(OFFER_SANIA)}>
        Toggle shopping
      </button>
      <button type="button" onClick={() => void actions.toggleProductWatch(OFFER_SANIA)}>
        Toggle watch
      </button>
    </div>
  )
}

describe('usePersonalActions (A1 reactive account & guest isolation)', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('uses guest localStorage in guest mode with zero /account/* requests', async () => {
    const fetchSpy = vi.fn()
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    const qc = createWebQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <PersonalActionsHarness regionId={null} />
      </QueryClientProvider>
    )

    expect(screen.getByTestId('signed-in')).toHaveTextContent('no')
    expect(screen.getByTestId('in-shopping')).toHaveTextContent('no')

    fireEvent.click(screen.getByRole('button', { name: 'Toggle shopping' }))
    await waitFor(() => {
      expect(screen.getByTestId('in-shopping')).toHaveTextContent('yes')
    })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(readGuestStoreSafe().shoppingList.items).toHaveLength(1)
  })

  it('reactively subscribes to account lists & watchlists when signed in and never falls back to guest localStorage', async () => {
    const listId = '01930000-0000-7000-8000-00000000aa01'
    const watchlistId = '01930000-0000-7000-8000-00000000bb01'
    let listItems: Array<Record<string, unknown>> = []
    let watchItems: Array<Record<string, unknown>> = []

    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()

      if (url.startsWith('/account/lists') && method === 'GET') {
        return new Response(
          JSON.stringify({
            lists: [
              {
                id: listId,
                name: 'Belanja Utama',
                isDefault: true,
                source: 'manual',
                version: 1,
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
                items: listItems,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }

      if (url === `/account/lists/${listId}/items` && method === 'POST') {
        listItems = [
          {
            id: 'item-1',
            listId,
            kind: 'offer',
            offerId: OFFER_SANIA.offerId,
            productId: OFFER_SANIA.product.id,
            customLabel: null,
            quantity: 1,
            unitLabel: 'pcs',
            checked: false,
            note: null,
            version: 1,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
            offerStatus: 'current',
            offer: OFFER_SANIA,
            currentPrices: OFFER_SANIA.prices,
            productState: null,
          },
        ]
        return new Response(JSON.stringify({ item: listItems[0] }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        })
      }

      if (url.startsWith('/account/watchlists') && method === 'GET') {
        return new Response(
          JSON.stringify({
            watchlists: [
              {
                id: watchlistId,
                name: 'Favorit',
                isDefault: true,
                version: 1,
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
                items: watchItems,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }

      if (url === '/account/watchlists/items' && method === 'POST') {
        watchItems = [
          {
            id: 'watch-1',
            watchlistId,
            kind: 'product',
            productId: OFFER_SANIA.product.id,
            keyword: null,
            keywordNormalized: null,
            version: 1,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
            productState: null,
            keywordMatch: null,
          },
        ]
        return new Response(JSON.stringify({ item: watchItems[0], created: true }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        })
      }

      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    })

    globalThis.fetch = fetchSpy as unknown as typeof fetch

    const qc = createWebQueryClient()
    qc.setQueryData(accountMeQueryKey, {
      user_id: '01930000-0000-7000-8000-000000009999',
      email: 'user@rumaq.test',
      roles: ['member'],
    })

    render(
      <QueryClientProvider client={qc}>
        <PersonalActionsHarness regionId={null} />
      </QueryClientProvider>
    )

    expect(screen.getByTestId('signed-in')).toHaveTextContent('yes')

    // Click immediately even before initial GET settles; must not write to guest localStorage.
    fireEvent.click(screen.getByRole('button', { name: 'Toggle shopping' }))
    await waitFor(() => {
      expect(screen.getByTestId('in-shopping')).toHaveTextContent('yes')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Toggle watch' }))
    await waitFor(() => {
      expect(screen.getByTestId('watched')).toHaveTextContent('yes')
    })

    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
  })
})
