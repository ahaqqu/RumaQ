import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { OFFER_SANIA } from '../fixtures/catalog-fixtures'
import { createWebQueryClient } from './public-queries'
import { moveAccountOfferToList } from './shopping-list-move'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeOfferItem(listId: string, id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    listId,
    kind: 'offer',
    offerId: OFFER_SANIA.offerId,
    productId: OFFER_SANIA.product.id,
    customLabel: null,
    quantity: 1,
    unitLabel: null,
    checked: false,
    note: null,
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    offerStatus: 'current',
    offer: OFFER_SANIA,
    currentPrices: OFFER_SANIA.prices,
    productState: null,
    ...overrides,
  }
}

function makeList(
  id: string,
  name: string,
  isDefault: boolean,
  items: Array<Record<string, unknown>> = []
) {
  return {
    id,
    name,
    isDefault,
    source: 'manual',
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    items,
  }
}

describe('moveAccountOfferToList', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('moves an offer from the default list into the selected list and preserves quantity', async () => {
    const defaultId = 'list-default-move'
    const weeklyId = 'list-weekly-move'
    let lists = [
      makeList(defaultId, 'Belanja', true, [
        makeOfferItem(defaultId, 'item-default-1', { quantity: 2, unitLabel: 'pcs' }),
      ]),
      makeList(weeklyId, 'Mingguan', false),
    ]
    const postBodies: unknown[] = []
    const deletedUrls: string[] = []

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url === '/account/lists' && method === 'GET') {
        return jsonResponse({ lists })
      }
      if (url === `/account/lists/${weeklyId}/items` && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        postBodies.push(body)
        const added = makeOfferItem(weeklyId, 'item-weekly-1', {
          quantity: body.quantity,
          unitLabel: body.unitLabel ?? null,
        })
        lists = lists.map((list) => (list.id === weeklyId ? { ...list, items: [added] } : list))
        return jsonResponse({ item: added }, 201)
      }
      if (url.startsWith(`/account/lists/${defaultId}/items/`) && method === 'DELETE') {
        deletedUrls.push(url)
        const itemId = url.split('/').at(-1)
        lists = lists.map((list) =>
          list.id === defaultId
            ? { ...list, items: list.items.filter((item) => item.id !== itemId) }
            : list
        )
        return new Response(null, { status: 204 })
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`)
    }) as unknown as typeof fetch

    const queryClient = createWebQueryClient()
    const result = await moveAccountOfferToList({
      queryClient,
      regionId: null,
      offer: OFFER_SANIA,
      targetListId: weeklyId,
    })

    expect(result).toEqual({ listId: weeklyId, listName: 'Mingguan', action: 'moved' })
    expect(postBodies).toEqual([
      {
        kind: 'offer',
        offerId: OFFER_SANIA.offerId,
        productId: OFFER_SANIA.product.id,
        quantity: 2,
        unitLabel: 'pcs',
      },
    ])
    expect(deletedUrls).toEqual([`/account/lists/${defaultId}/items/item-default-1`])
  })

  it('adds an offer to the target list when it is not in any list yet', async () => {
    const defaultId = 'list-default-add'
    const weeklyId = 'list-weekly-add'
    const lists = [makeList(defaultId, 'Belanja', true), makeList(weeklyId, 'Mingguan', false)]
    const calls: string[] = []

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      calls.push(`${method} ${url}`)
      if (url === '/account/lists' && method === 'GET') {
        return jsonResponse({ lists })
      }
      if (url === `/account/lists/${weeklyId}/items` && method === 'POST') {
        return jsonResponse({ item: makeOfferItem(weeklyId, 'item-weekly-2') }, 201)
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`)
    }) as unknown as typeof fetch

    const queryClient = createWebQueryClient()
    const result = await moveAccountOfferToList({
      queryClient,
      regionId: null,
      offer: OFFER_SANIA,
      targetListId: weeklyId,
    })

    expect(result).toEqual({ listId: weeklyId, listName: 'Mingguan', action: 'added' })
    expect(calls).toContain(`POST /account/lists/${weeklyId}/items`)
    expect(calls.some((call) => call.startsWith('DELETE'))).toBe(false)
  })

  it('is a no-op when the offer is already only in the target list', async () => {
    const defaultId = 'list-default-same'
    const weeklyId = 'list-weekly-same'
    const lists = [
      makeList(defaultId, 'Belanja', true),
      makeList(weeklyId, 'Mingguan', false, [makeOfferItem(weeklyId, 'item-weekly-3')]),
    ]
    const calls: string[] = []

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      calls.push(`${method} ${url}`)
      if (url === '/account/lists' && method === 'GET') {
        return jsonResponse({ lists })
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`)
    }) as unknown as typeof fetch

    const queryClient = createWebQueryClient()
    const result = await moveAccountOfferToList({
      queryClient,
      regionId: null,
      offer: OFFER_SANIA,
      targetListId: weeklyId,
    })

    expect(result).toEqual({ listId: weeklyId, listName: 'Mingguan', action: 'unchanged' })
    expect(calls).toEqual(['GET /account/lists'])
  })

  it('is a no-op when the target already has the offer even if another list also has it', async () => {
    const defaultId = 'list-default-both'
    const weeklyId = 'list-weekly-both'
    const lists = [
      makeList(defaultId, 'Belanja', true, [makeOfferItem(defaultId, 'item-default-both')]),
      makeList(weeklyId, 'Mingguan', false, [makeOfferItem(weeklyId, 'item-weekly-both')]),
    ]
    const calls: string[] = []

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      calls.push(`${method} ${url}`)
      if (url === '/account/lists' && method === 'GET') {
        return jsonResponse({ lists })
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`)
    }) as unknown as typeof fetch

    const queryClient = createWebQueryClient()
    const result = await moveAccountOfferToList({
      queryClient,
      regionId: null,
      offer: OFFER_SANIA,
      targetListId: weeklyId,
    })

    expect(result).toEqual({ listId: weeklyId, listName: 'Mingguan', action: 'unchanged' })
    expect(calls).toEqual(['GET /account/lists'])
  })

  it('rejects without posting when the target list no longer exists', async () => {
    const lists = [makeList('list-default-missing', 'Belanja', true)]
    const calls: string[] = []

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      calls.push(`${method} ${url}`)
      if (url === '/account/lists' && method === 'GET') {
        return jsonResponse({ lists })
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`)
    }) as unknown as typeof fetch

    const queryClient = createWebQueryClient()
    await expect(
      moveAccountOfferToList({
        queryClient,
        regionId: null,
        offer: OFFER_SANIA,
        targetListId: 'missing-list',
      })
    ).rejects.toThrow('Shopping list not found')
    expect(calls).toEqual(['GET /account/lists'])
  })
})
