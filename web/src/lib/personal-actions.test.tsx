import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { OFFER_SANIA } from '../fixtures/catalog-fixtures'
import { accountMeQueryKey } from './account-queries'
import { GUEST_STORE_KEY, readGuestStoreSafe } from './guest-contract'
import { usePersonalActions } from './personal-actions'
import { createWebQueryClient } from './public-queries'
import {
  dismissShoppingAddedToast,
  getShoppingAddedToastState,
  getShoppingAddedToastToken,
} from './shopping-toast'
import {
  SESSION_HINT_COOKIE_NAME,
  clearSignedInHint,
  hasSignedInHint,
  setSignedInHint,
} from './session-hint'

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
    cleanup()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
    window.localStorage.clear()
    window.sessionStorage.clear()
    clearSignedInHint()
    dismissShoppingAddedToast()
    document.documentElement.lang = 'id'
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
    // Adding raises the confirmation toast (#1040)…
    expect(getShoppingAddedToastToken()).not.toBeNull()

    // …and removing never does.
    dismissShoppingAddedToast()
    fireEvent.click(screen.getByRole('button', { name: 'Toggle shopping' }))
    await waitFor(() => {
      expect(screen.getByTestId('in-shopping')).toHaveTextContent('no')
    })
    expect(readGuestStoreSafe().shoppingList.items).toHaveLength(0)
    expect(getShoppingAddedToastToken()).toBeNull()
  })

  it('does not raise the add toast when the guest localStorage write fails (B1)', async () => {
    const fetchSpy = vi.fn()
    globalThis.fetch = fetchSpy as unknown as typeof fetch
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })

    const qc = createWebQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <PersonalActionsHarness regionId={null} />
      </QueryClientProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Toggle shopping' }))
    await waitFor(() => {
      expect(setItemSpy).toHaveBeenCalled()
    })

    expect(fetchSpy).not.toHaveBeenCalled()
    expect(readGuestStoreSafe().shoppingList.items).toHaveLength(0)
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
    expect(getShoppingAddedToastToken()).toBeNull()
  })

  it('keeps the active English locale when a guest writes shopping or watch state (#1079)', async () => {
    document.documentElement.lang = 'en'
    const fetchSpy = vi.fn()
    globalThis.fetch = fetchSpy as unknown as typeof fetch
    const storedLocale = () =>
      (JSON.parse(window.localStorage.getItem(GUEST_STORE_KEY) as string) as { locale: string })
        .locale

    const qc = createWebQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <PersonalActionsHarness regionId={null} />
      </QueryClientProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Toggle shopping' }))
    await waitFor(() => {
      expect(screen.getByTestId('in-shopping')).toHaveTextContent('yes')
    })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(storedLocale()).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(getShoppingAddedToastToken()).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Toggle watch' }))
    await waitFor(() => {
      expect(screen.getByTestId('watched')).toHaveTextContent('yes')
    })
    expect(storedLocale()).toBe('en')
    expect(document.documentElement.lang).toBe('en')
  })

  it('reactively subscribes to account lists & watchlists when signed in and never falls back to guest localStorage', async () => {
    const listId = '01930000-0000-7000-8000-00000000aa01'
    const watchlistId = '01930000-0000-7000-8000-00000000bb01'
    let listItems: Array<Record<string, unknown>> = []
    let watchItems: Array<Record<string, unknown>> = []
    let postedListItemBody: unknown = null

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
        postedListItemBody = JSON.parse(String(init?.body ?? '{}'))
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
    // Signed-in offer adds carry the same canonical 'pcs' unit as guest rows.
    expect(postedListItemBody).toEqual({
      kind: 'offer',
      offerId: OFFER_SANIA.offerId,
      productId: OFFER_SANIA.product.id,
      quantity: 1,
      unitLabel: 'pcs',
    })
    await waitFor(() => {
      expect(getShoppingAddedToastToken()).not.toBeNull()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Toggle watch' }))
    await waitFor(() => {
      expect(screen.getByTestId('watched')).toHaveTextContent('yes')
    })

    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
  })

  it('resolves /account/me before mutating on cold session with hint cookie and never writes guest localStorage (G1)', async () => {
    const listId = '01930000-0000-7000-8000-00000000cc01'
    const watchlistId = '01930000-0000-7000-8000-00000000dd01'
    document.cookie = `${SESSION_HINT_COOKIE_NAME}=1; Path=/`
    expect(hasSignedInHint()).toBe(true)

    let releaseMe!: () => void
    const meDeferred = new Promise<void>((resolve) => {
      releaseMe = resolve
    })
    const calls: string[] = []

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      calls.push(`${method} ${url}`)

      if (url === '/account/me' && method === 'GET') {
        await meDeferred
        return new Response(
          JSON.stringify({
            user_id: '01930000-0000-7000-8000-000000009998',
            email: 'cold@rumaq.test',
            roles: ['member'],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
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
                items: [],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url === `/account/lists/${listId}/items` && method === 'POST') {
        return new Response(JSON.stringify({ item: { id: 'item-cold-1' } }), {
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
                items: [],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url === '/account/watchlists/items' && method === 'POST') {
        return new Response(JSON.stringify({ item: { id: 'watch-cold-1' }, created: true }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    }) as unknown as typeof fetch

    const qc = createWebQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <PersonalActionsHarness regionId={null} />
      </QueryClientProvider>
    )

    // Immediate tap while /account/me is still in-flight
    fireEvent.click(screen.getByRole('button', { name: 'Toggle shopping' }))
    fireEvent.click(screen.getByRole('button', { name: 'Toggle watch' }))

    // Guest localStorage must remain untouched while resolving
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()

    releaseMe()

    await waitFor(() => {
      expect(calls).toContain(`POST /account/lists/${listId}/items`)
      expect(calls).toContain('POST /account/watchlists/items')
    })
    await waitFor(() => {
      expect(getShoppingAddedToastToken()).not.toBeNull()
    })
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
  })

  it('does not raise the add toast when the account has no default list', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.startsWith('/account/lists')) {
        return new Response(JSON.stringify({ lists: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    }) as unknown as typeof fetch

    const qc = createWebQueryClient()
    qc.setQueryData(accountMeQueryKey, {
      user_id: '01930000-0000-7000-8000-000000009997',
      email: 'nolist@rumaq.test',
      roles: ['member'],
    })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => usePersonalActions(null), { wrapper })

    await result.current.toggleOfferInShopping(OFFER_SANIA)
    expect(getShoppingAddedToastToken()).toBeNull()
  })

  it('offers the move-list action in the add toast when the account has multiple lists', async () => {
    const defaultId = '01930000-0000-7000-8000-00000000ef01'
    const weeklyId = '01930000-0000-7000-8000-00000000ef02'
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url.startsWith('/account/lists') && method === 'GET') {
        return new Response(
          JSON.stringify({
            lists: [
              {
                id: defaultId,
                name: 'Belanja',
                isDefault: true,
                source: 'manual',
                version: 1,
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
                items: [],
              },
              {
                id: weeklyId,
                name: 'Mingguan',
                isDefault: false,
                source: 'manual',
                version: 1,
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
                items: [],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url === `/account/lists/${defaultId}/items` && method === 'POST') {
        return new Response(JSON.stringify({ item: { id: 'item-multi-1' } }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    }) as unknown as typeof fetch

    const qc = createWebQueryClient()
    qc.setQueryData(accountMeQueryKey, {
      user_id: '01930000-0000-7000-8000-000000009995',
      email: 'multi@rumaq.test',
      roles: ['member'],
    })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => usePersonalActions(null), { wrapper })

    await waitFor(() => {
      expect(result.current.shoppingLists).toHaveLength(2)
    })
    await result.current.toggleOfferInShopping(OFFER_SANIA)

    const toast = getShoppingAddedToastState()
    expect(toast).toMatchObject({
      kind: 'added',
      listName: 'Belanja',
      regionId: null,
      canMove: true,
    })
    expect(toast?.offer?.offerId).toBe(OFFER_SANIA.offerId)
  })

  it('does not raise the add toast when the add-item POST rejects (B2)', async () => {
    const listId = '01930000-0000-7000-8000-00000000ee01'
    let postAttempted = false
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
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
                items: [],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url === `/account/lists/${listId}/items` && method === 'POST') {
        postAttempted = true
        return new Response(JSON.stringify({ error: 'internal_error' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    }) as unknown as typeof fetch

    const qc = createWebQueryClient()
    qc.setQueryData(accountMeQueryKey, {
      user_id: '01930000-0000-7000-8000-000000009996',
      email: 'postfail@rumaq.test',
      roles: ['member'],
    })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => usePersonalActions(null), { wrapper })

    await expect(result.current.toggleOfferInShopping(OFFER_SANIA)).rejects.toThrow()
    expect(postAttempted).toBe(true)
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
    expect(getShoppingAddedToastToken()).toBeNull()
  })

  it('clears signed-in hint when /account/me returns 401 (G1)', async () => {
    setSignedInHint()
    document.cookie = `${SESSION_HINT_COOKIE_NAME}=1; Path=/`
    expect(hasSignedInHint()).toBe(true)

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/account/me') {
        return new Response(JSON.stringify({ error: 'unauthorized' }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    }) as unknown as typeof fetch

    const qc = createWebQueryClient()
    render(
      <QueryClientProvider client={qc}>
        <PersonalActionsHarness regionId={null} />
      </QueryClientProvider>
    )

    await waitFor(() => {
      expect(hasSignedInHint()).toBe(false)
    })
    expect(screen.getByTestId('signed-in')).toHaveTextContent('no')
  })

  it('does not silently fall back to guest localStorage when hinted /account/me errors (G1)', async () => {
    setSignedInHint()
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ error: 'internal_error' }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch

    const qc = createWebQueryClient()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    )
    const { result } = renderHook(() => usePersonalActions(null), { wrapper })

    // This /account/me failure rejects before any add mutation; the add-POST
    // rejection path itself is covered by the B2 case above.
    await expect(result.current.toggleOfferInShopping(OFFER_SANIA)).rejects.toThrow()
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
    expect(getShoppingAddedToastToken()).toBeNull()
  })
})
