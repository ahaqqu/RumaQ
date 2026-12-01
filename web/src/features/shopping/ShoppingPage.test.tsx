import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import { createI18nInstance } from '../../i18n'
import { createWebQueryClient } from '../../lib/public-queries'
import { computeShoppingSummary } from '../../lib/truth-formatters'
import { createAppRouter } from '../../router'
import { ShoppingPage } from './ShoppingPage'
import { formatShoppingListForWhatsApp } from './WhatsAppExport'

async function renderShopping(urlPath = '/shopping') {
  window.history.replaceState(null, '', urlPath)
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: [urlPath] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance('id')

  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <RouterContextProvider router={router}>
            <ShoppingPage />
          </RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

describe('ShoppingPage & WhatsAppExport', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('renders partial-total fixture with verified subtotal, expired retention, and never Rp0', async () => {
    await renderShopping('/shopping?fixture=partial-total')

    expect(screen.getByLabelText('Rp 78.700')).toBeInTheDocument()
    expect(
      screen.getByText('+ 2 item tanpa harga terverifikasi (belum termasuk)')
    ).toBeInTheDocument()
    expect(screen.getByText('Promo berakhir — perlu dicek ulang')).toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
  })

  it('enforces quantity-cap overflow, multi-buy bundle math, and member-only notice', async () => {
    const { unmount } = await renderShopping('/shopping?fixture=quantity-cap')
    expect(screen.getAllByLabelText('Rp 69.800').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/2 pcs melebihi batas promo/).length).toBeGreaterThanOrEqual(1)
    unmount()

    const multi = await renderShopping('/shopping?fixture=multi-buy')
    expect(screen.getAllByLabelText('Rp 30.000').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Beli 2 · Rp 30.000')).toBeInTheDocument()
    multi.unmount()

    await renderShopping('/shopping?fixture=member')
    expect(screen.getAllByLabelText('Rp 29.900').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Termasuk 1 item harga khusus member')).toBeInTheDocument()
  })

  it('renders Harga belum tersedia (never Rp0) when all items are expired or unpriced', async () => {
    await renderShopping('/shopping?fixture=expired')

    expect(screen.getByText('Promo berakhir — perlu dicek ulang')).toBeInTheDocument()
    expect(screen.getAllByText('Harga belum tersedia').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
  })

  it('supports adding & editing custom items, auto-sinking checked items, and WhatsApp export', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    await renderShopping('/shopping')

    const customInput = screen.getByPlaceholderText('Tambah barang sendiri…')
    fireEvent.change(customInput, { target: { value: 'Garam Dapur' } })
    fireEvent.click(screen.getByRole('button', { name: /Tambah barang/i }))

    fireEvent.change(customInput, { target: { value: 'Gula Pasir' } })
    fireEvent.click(screen.getByRole('button', { name: /Tambah barang/i }))

    await waitFor(() => {
      expect(screen.getByText('Garam Dapur')).toBeInTheDocument()
      expect(screen.getByText('Gula Pasir')).toBeInTheDocument()
    })

    // Edit custom item via modal (render-phase mirror draft)
    fireEvent.click(screen.getByRole('button', { name: 'Garam Dapur' }))
    const nameField = screen.getByLabelText('Nama barang') as HTMLInputElement
    expect(nameField.value).toBe('Garam Dapur')
    fireEvent.change(nameField, { target: { value: 'Garam Meja' } })
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }))

    await waitFor(() => {
      expect(screen.getByText('Garam Meja')).toBeInTheDocument()
    })

    // Check first item -> sinks to bottom & emits polite announcement
    fireEvent.click(screen.getByRole('button', { name: /Tandai selesai Garam Meja/i }))
    await waitFor(() => {
      expect(screen.getByText('Garam Meja dipindahkan ke bagian selesai')).toBeInTheDocument()
    })

    const listItems = screen.getAllByRole('listitem')
    expect(listItems[0]).toHaveTextContent('Gula Pasir')
    expect(listItems[1]).toHaveTextContent('Garam Meja')

    // Copy for WhatsApp explicitly marks unpriced items
    fireEvent.click(screen.getByRole('button', { name: /Salin untuk WhatsApp/i }))
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1)
    })
    const exportedText = String(writeText.mock.calls[0]?.[0] ?? '')
    expect(exportedText).toContain('harga belum tersedia')
    expect(exportedText).not.toMatch(/Rp\s*0\b/)
  })

  it('formatShoppingListForWhatsApp prints clean store sections and unpriced labels', () => {
    const items = [
      {
        id: '1',
        name: 'Sania Minyak Goreng 2 L',
        kind: 'offer' as const,
        quantity: 1,
        unitLabel: 'pcs',
        checked: false,
        status: 'current' as const,
        shelfAmount: '34900',
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
        note: null,
      },
      {
        id: '2',
        name: 'Garam Halus',
        kind: 'custom' as const,
        quantity: 1,
        unitLabel: 'pcs',
        checked: true,
        status: 'current' as const,
        shelfAmount: null,
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
        note: null,
      },
    ]
    const summary = computeShoppingSummary(items)
    const text = formatShoppingListForWhatsApp({
      listTitle: 'Daftar Belanja',
      groups: [
        { storeLabel: 'Superindo', items: [items[0]] },
        { storeLabel: 'Barang lainnya / Tanpa toko', items: [items[1]] },
      ],
      summary,
      locale: 'id',
    })
    expect(text).toContain('*Superindo*')
    expect(text).toContain('Rp 34.900')
    expect(text).toContain('- [x] Garam Halus (1 pcs) — (harga belum tersedia)')
    expect(text).toContain('Perkiraan total terverifikasi: Rp 34.900')
    expect(text).toContain('+ 1 item tanpa harga terverifikasi (belum termasuk)')
  })
})
