import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { OFFER_SANIA } from '../fixtures/catalog-fixtures'
import { createI18nInstance } from '../i18n'
import { createWebQueryClient } from '../lib/public-queries'
import {
  ShoppingListPickerModal,
  type ShoppingListPickerModalProps,
} from './ShoppingListPickerModal'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeOfferItem(listId: string, id: string) {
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

function renderPicker(onCompleted?: ShoppingListPickerModalProps['onCompleted']) {
  const queryClient = createWebQueryClient()
  const i18n = createI18nInstance('id')

  function Harness() {
    const [open, setOpen] = useState(true)
    return (
      <ShoppingListPickerModal
        open={open}
        offer={OFFER_SANIA}
        regionId={null}
        onClose={() => setOpen(false)}
        onCompleted={onCompleted}
      />
    )
  }

  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <Harness />
      </I18nextProvider>
    </QueryClientProvider>
  )
}

describe('ShoppingListPickerModal', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    cleanup()
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('marks the current list and moves the offer to the picked list', async () => {
    const defaultId = 'list-default-picker'
    const weeklyId = 'list-weekly-picker'
    let lists = [
      makeList(defaultId, 'Belanja', true, [makeOfferItem(defaultId, 'item-default-picker')]),
      makeList(weeklyId, 'Mingguan', false),
    ]
    const calls: string[] = []

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      calls.push(`${method} ${url}`)
      if (url === '/account/lists' && method === 'GET') {
        return jsonResponse({ lists })
      }
      if (url === `/account/lists/${weeklyId}/items` && method === 'POST') {
        lists = lists.map((list) =>
          list.id === weeklyId
            ? { ...list, items: [makeOfferItem(weeklyId, 'item-weekly-picker')] }
            : list
        )
        return jsonResponse({ item: makeOfferItem(weeklyId, 'item-weekly-picker') }, 201)
      }
      if (url === `/account/lists/${defaultId}/items/item-default-picker` && method === 'DELETE') {
        lists = lists.map((list) => (list.id === defaultId ? { ...list, items: [] } : list))
        return new Response(null, { status: 204 })
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`)
    }) as unknown as typeof fetch

    const onCompleted = vi.fn()
    renderPicker(onCompleted)

    const dialog = await screen.findByRole('dialog', { name: 'Pilih daftar' })
    expect(dialog).toHaveTextContent('Sania Minyak Goreng Pouch')
    const defaultRow = await screen.findByRole('button', { name: /Belanja/ })
    expect(defaultRow).toHaveTextContent('1 barang')
    expect(defaultRow).toHaveTextContent('Sekarang')
    const weeklyRow = screen.getByRole('button', { name: /Mingguan/ })
    expect(weeklyRow).toHaveTextContent('0 barang')

    fireEvent.click(weeklyRow)

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(onCompleted).toHaveBeenCalledWith({
      listId: weeklyId,
      listName: 'Mingguan',
      action: 'moved',
    })
    expect(calls).toContain(`POST /account/lists/${weeklyId}/items`)
    expect(calls).toContain(`DELETE /account/lists/${defaultId}/items/item-default-picker`)
  })
})
