import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import { OFFER_SANIA } from '../../fixtures/catalog-fixtures'
import { buildOffersDto, makeOffer } from '../../fixtures/catalog-fixture-data'
import { createI18nInstance, type AppLocale } from '../../i18n'
import { GUEST_STORE_KEY, writeGuestStore } from '../../lib/guest-store'
import { createWebQueryClient } from '../../lib/public-queries'
import { clearSignedInHint, setSignedInHint } from '../../lib/session-hint'
import { computeShoppingSummary } from '../../lib/truth-formatters'
import { createAppRouter } from '../../router'
import { ShoppingPage } from './ShoppingPage'
import { formatShoppingListForWhatsApp } from './WhatsAppExport'

async function renderShopping(urlPath = '/shopping', locale: AppLocale = 'id') {
  window.history.replaceState(null, '', urlPath)
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: [urlPath] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance(locale)

  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale={locale}>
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
    clearSignedInHint()
    window.localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('opens with the Belanja segment selected and keeps the segment a link group, not a tablist (#997)', async () => {
    await renderShopping('/shopping')

    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    expect(segment).toBeInTheDocument()
    const belanja = screen.getByRole('link', { name: 'Belanja' })
    const favorit = screen.getByRole('link', { name: 'Favorit' })
    expect(belanja).toHaveAttribute('aria-current', 'page')
    expect(favorit).not.toHaveAttribute('aria-current')
    expect(belanja.getAttribute('href')).toBe('/shopping')
    expect(favorit.getAttribute('href')).toBe('/watchlist')
    // The segment is a group of links, so no tablist exists on this page.
    expect(screen.queryAllByRole('tablist')).toEqual([])
  })

  it('keeps the title in the accessibility tree on phones and shows the create-list action for signed-in shoppers (#1161)', async () => {
    await renderShopping('/shopping')

    const guestHeading = screen.getByRole('heading', { level: 1, name: 'Daftar Belanja' })
    const guestHeader = guestHeading.closest('header')
    expect(guestHeader).not.toBeNull()
    expect(guestHeader).toHaveClass('sr-only', 'sm:not-sr-only')
    expect(guestHeading.parentElement).toHaveClass('sr-only', 'sm:not-sr-only')
    expect(
      screen.getByText('Ringkasan belanja berbasis harga promo terverifikasi yang sedang berlaku.')
    ).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Buat daftar baru' })).not.toBeInTheDocument()
    cleanup()
    window.localStorage.clear()

    writeGuestStore({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [],
      shoppingList: {
        updatedAt: '2026-12-01T00:00:00.000Z',
        items: [
          {
            localId: 'signed-in-hidden-guest-line',
            kind: 'custom',
            customLabel: 'Gula Pasir',
            quantity: 1,
            unitLabel: null,
            checked: false,
            note: null,
            addedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      },
    })
    setSignedInHint()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/account/me') {
        return jsonResponse({ user_id: 'u-shopping-header', email: null, roles: [] })
      }
      if (url.includes('/account/lists')) {
        return jsonResponse({
          lists: [
            {
              id: 'list-header',
              name: 'Belanja',
              isDefault: true,
              source: 'manual',
              version: 1,
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-01T00:00:00.000Z',
              items: [],
            },
          ],
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderShopping('/shopping')
    const createButton = await screen.findByRole('button', { name: 'Buat daftar baru' })
    const signedHeader = createButton.closest('header')
    const signedHeading = screen.getByRole('heading', { level: 1, name: 'Daftar Belanja' })
    expect(signedHeader).not.toBeNull()
    expect(signedHeader).toBe(signedHeading.closest('header'))
    expect(signedHeader).toHaveClass('flex')
    expect(signedHeader).not.toHaveClass('sr-only')
    expect(signedHeading.parentElement).toHaveClass('sr-only', 'sm:not-sr-only')
    expect(createButton).toBeVisible()
    expect(createButton).toHaveClass('ml-auto', 'sm:ml-0')
    expect(createButton).toHaveClass(
      'a1-gold-cta',
      'min-h-[44px]',
      'rounded-xl',
      'px-3.5',
      'text-xs',
      'font-bold',
      'text-a1-espresso'
    )
    expect(createButton).not.toHaveClass('a1-secondary-cta')
    expect(createButton.querySelector('svg')).toBeInTheDocument()
    expect(createButton).not.toHaveClass('sr-only')
    expect(screen.queryByText(/Tersimpan di perangkat ini/)).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('styles Shopping create/copy as gold action CTAs and the list-switcher rename as a secondary button (#1171)', async () => {
    setSignedInHint()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/account/me') {
        return jsonResponse({ user_id: 'u-shopping-cta', email: null, roles: [] })
      }
      if (url.includes('/account/lists')) {
        return jsonResponse({
          lists: [
            {
              id: 'list-1171-default',
              name: 'Belanja',
              isDefault: true,
              source: 'manual',
              version: 1,
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-01T00:00:00.000Z',
              items: [],
            },
            {
              id: 'list-1171-weekly',
              name: 'Mingguan',
              isDefault: false,
              source: 'manual',
              version: 1,
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-01T00:00:00.000Z',
              items: [],
            },
          ],
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderShopping('/shopping')

    const createButton = await screen.findByRole('button', { name: 'Buat daftar baru' })
    expect(createButton).toHaveClass('a1-gold-cta', 'min-h-[44px]', 'text-a1-espresso')
    expect(createButton).not.toHaveClass('a1-secondary-cta')

    const switcher = await screen.findByRole('region', { name: 'Pilih daftar belanja' })
    const weeklyTab = within(switcher).getByRole('tab', { name: /Mingguan/ })
    fireEvent.click(weeklyTab)
    const renameButton = await within(switcher).findByRole('button', { name: 'Ubah nama daftar' })
    expect(renameButton).toHaveClass(
      'a1-secondary-cta',
      'min-h-[44px]',
      'rounded-xl',
      'px-3',
      'text-xs',
      'font-bold',
      'gap-1.5',
      'text-a1-cream'
    )
    expect(renameButton).not.toHaveClass('a1-gold-cta')
    expect(renameButton.querySelector('svg')).toBeInTheDocument()

    const deleteButton = await within(switcher).findByRole('button', { name: 'Hapus daftar' })
    expect(deleteButton).toHaveClass('border-berry/20', 'bg-berry-soft', 'text-berry-deep')
    expect(deleteButton).not.toHaveClass('a1-secondary-cta')
  })

  it('renders partial-total fixture with verified subtotal, expired retention, and never Rp0', async () => {
    await renderShopping('/shopping?fixture=partial-total')

    expect(screen.getByText('Rp 78.700')).toBeInTheDocument()
    expect(
      screen.getByText('+ 2 barang tanpa harga terverifikasi (belum termasuk)')
    ).toBeInTheDocument()
    expect(screen.getByText('Promo berakhir — perlu dicek ulang')).toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
  })

  it('enforces quantity-cap overflow, multi-buy bundle math, and member-only notice', async () => {
    const { unmount } = await renderShopping('/shopping?fixture=quantity-cap')
    expect(screen.getAllByText('Rp 69.800').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/2 pcs melebihi batas promo/).length).toBeGreaterThanOrEqual(1)
    unmount()

    const multi = await renderShopping('/shopping?fixture=multi-buy')
    expect(screen.getAllByText('Rp 30.000').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Beli 2 · Rp 30.000')).toBeInTheDocument()
    multi.unmount()

    await renderShopping('/shopping?fixture=member')
    expect(screen.getAllByText('Rp 29.900').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Termasuk 1 barang harga khusus member')).toBeInTheDocument()
  })

  it('renders English singular and plural item notes for 1 and 2 items (#1128)', async () => {
    const one = await renderShopping('/shopping?fixture=expired', 'en')
    expect(
      screen.getByText('+ 1 item without a verified price (not included yet)')
    ).toBeInTheDocument()
    expect(
      screen.queryByText('+ 1 items without a verified price (not included yet)')
    ).not.toBeInTheDocument()
    one.unmount()

    const two = await renderShopping('/shopping?fixture=partial-total', 'en')
    expect(
      screen.getByText('+ 2 items without a verified price (not included yet)')
    ).toBeInTheDocument()
    two.unmount()

    await renderShopping('/shopping?fixture=member', 'en')
    expect(screen.getByText('Includes 1 item with member pricing')).toBeInTheDocument()
    expect(screen.queryByText('Includes 1 items with member pricing')).not.toBeInTheDocument()
  })

  it('keeps Indonesian singular item notes unchanged (#1128)', async () => {
    await renderShopping('/shopping?fixture=expired')

    expect(
      screen.getByText('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
    ).toBeInTheDocument()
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
      throw new Error(`Unexpected fetch: ${url}`)
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    await renderShopping('/shopping')

    const customInput = screen.getByPlaceholderText('mis. gula pasir')
    customInput.focus()
    fireEvent.change(customInput, { target: { value: 'Garam Dapur' } })
    fireEvent.click(screen.getByRole('button', { name: 'Tambah barang sendiri' }))

    // Hoisting the form keeps the same input mounted and focused across the
    // empty-to-list swap, so the mobile keyboard stays open (#1025).
    const keptInput = screen.getByPlaceholderText('mis. gula pasir')
    expect(keptInput).toBe(customInput)
    expect(customInput).toHaveFocus()
    fireEvent.change(keptInput, { target: { value: 'Gula Pasir' } })
    fireEvent.click(screen.getByRole('button', { name: 'Tambah barang sendiri' }))

    await waitFor(() => {
      expect(screen.getByText('Garam Dapur')).toBeInTheDocument()
      expect(screen.getByText('Gula Pasir')).toBeInTheDocument()
    })

    // Edit custom item via modal (render-phase mirror draft)
    fireEvent.click(screen.getByRole('button', { name: 'Garam Dapur' }))
    const nameField = screen.getByLabelText('Nama barang') as HTMLInputElement
    expect(nameField.value).toBe('Garam Dapur')
    expect(screen.getByLabelText('Satuan (opsional)')).toHaveAttribute('maxlength', '40')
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

  it('with 0 items hides the summary card and renders the empty title before the add-item input', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderShopping('/shopping')

    expect(
      screen.queryByRole('region', { name: 'Perkiraan total terverifikasi' })
    ).not.toBeInTheDocument()

    const emptyTitle = screen.getByText('Daftar belanjamu masih kosong')
    // The empty state uses the shared 80px decorative Qila size (#1104).
    const emptyQila = screen.getByTestId('qila-decoration')
    expect(emptyQila).toHaveAttribute('width', '80')
    expect(emptyQila).toHaveAttribute('height', '80')
    expect(emptyQila).toHaveAttribute('aria-hidden', 'true')
    const customInput = screen.getByPlaceholderText('mis. gula pasir')
    expect(
      emptyTitle.compareDocumentPosition(customInput) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    // The empty panel is the card; the nested form drops its own frame (#1025).
    const form = customInput.closest('form') as HTMLElement
    expect(form).not.toHaveClass('border')
    expect(form).not.toHaveClass('bg-surface')
    // The empty state ends in the shared "Lihat semua promo" CTA (#1049).
    const promosCta = screen.getByRole('link', { name: 'Lihat semua promo' })
    expect(promosCta).toHaveAttribute('href', '/promos')
    expect(promosCta).toHaveClass('a1-gold-cta', 'min-h-[44px]', 'text-a1-espresso')
    expect(promosCta.querySelector('svg')).toBeInTheDocument()
  })

  it('uses the shared A1 InputBar for adding an own item, matching the Favorit field', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      throw new Error(`Unexpected fetch: ${String(input)}`)
    })

    await renderShopping('/shopping')

    const input = screen.getByPlaceholderText('mis. gula pasir')
    const label = screen.getByText('Tambah barang sendiri', { selector: 'label' })
    expect(label).toBeVisible()
    expect(label).toHaveAttribute('for', 'shopping-custom-input')
    // Empty state renders the own-item field inside the porcelain panel (#1164).
    expect(label).toHaveClass('text-ink-2')
    expect(input).toHaveAccessibleName('Tambah barang sendiri')

    const form = input.closest('form')
    expect(form).not.toBeNull()
    expect(form).not.toHaveClass('border')
    expect(form).not.toHaveClass('bg-surface')
    expect(form?.querySelector('div.a1-search.min-h-\\[52px\\]')).not.toBeNull()
    expect(form?.querySelector('.lucide-shopping-basket')).not.toBeNull()
    expect(form?.querySelector('.lucide-search')).toBeNull()
    expect(input).toHaveClass('min-h-[44px]', 'focus-visible:outline-gold')

    const submit = screen.getByRole('button', { name: 'Tambah barang sendiri' })
    expect(submit).toHaveClass('h-11', 'w-11')
    expect(submit.querySelector('.lucide-plus')).not.toBeNull()
  })

  it('uses the English own-item field label and placeholder in en', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      throw new Error(`Unexpected fetch: ${String(input)}`)
    })

    await renderShopping('/shopping', 'en')

    const input = screen.getByPlaceholderText('e.g. sugar')
    expect(input).toHaveAccessibleName('Add your own item')
    expect(screen.getByText('Add your own item', { selector: 'label' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Add your own item' })).toHaveClass('h-11', 'w-11')
  })

  it('makes no GET /account/me request for a guest load (#1048)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      throw new Error(`Unexpected fetch: ${String(input)}`)
    })

    await renderShopping('/shopping')

    expect(screen.getByText('Daftar belanjamu masih kosong')).toBeInTheDocument()
    const requested = fetchSpy.mock.calls.map(([input]) => String(input))
    expect(requested.some((url) => url.includes('/account/me'))).toBe(false)
  })

  it('shows the guest device line only once the guest has saved something (#997)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      throw new Error(`Unexpected fetch: ${url}`)
    })

    // With nothing saved: no device line (the empty state teaches storage).
    await renderShopping('/shopping')
    expect(screen.queryByText(/Tersimpan di perangkat ini/)).not.toBeInTheDocument()
    cleanup()
    window.localStorage.clear()

    // One saved shopping item: the device line composes the three strings.
    writeGuestStore({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [],
      shoppingList: {
        updatedAt: new Date().toISOString(),
        items: [
          {
            localId: 'custom-test-gula',
            kind: 'custom',
            customLabel: 'Gula Pasir',
            quantity: 1,
            unitLabel: null,
            checked: false,
            note: null,
            addedAt: new Date().toISOString(),
          },
        ],
      },
    })

    await renderShopping('/shopping')
    expect(screen.getByText('Tersimpan di perangkat ini.')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Data favoritmu dan daftar belanjamu hanya tersimpan di perangkat ini. Login untuk sinkronisasi.'
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Tersimpan di perangkat ini/ })
    ).not.toBeInTheDocument()

    // The device line sits below the list and the copy/clear actions (#1161),
    // with the 24px top rhythm explicitly applied over the display:contents
    // non-empty wrapper (owner refinement 2026-12-27).
    const deviceLine = screen.getByText('Tersimpan di perangkat ini.').closest('p') as HTMLElement
    expect(deviceLine).toHaveClass('mt-6')
    const list = screen.getByRole('list')
    const copyButton = screen.getByRole('button', { name: 'Salin untuk WhatsApp' })
    const clearButton = screen.getByRole('button', { name: 'Hapus semua' })
    expect(copyButton).toHaveClass(
      'a1-gold-cta',
      'min-h-[44px]',
      'rounded-xl',
      'px-3.5',
      'text-sm',
      'font-bold',
      'text-a1-espresso'
    )
    expect(copyButton).not.toHaveClass('a1-secondary-cta')
    expect(copyButton.querySelector('svg')).toBeInTheDocument()
    expect(copyButton.querySelector('span')).toHaveClass('whitespace-nowrap')
    expect(clearButton).toHaveClass(
      'min-h-[44px]',
      'rounded-xl',
      'border-berry/20',
      'bg-berry-soft',
      'px-3.5',
      'text-sm',
      'font-bold',
      'text-berry-deep'
    )
    expect(clearButton.querySelector('span')).toHaveClass('whitespace-nowrap')
    expect(copyButton.parentElement).toHaveClass('gap-2')
    expect(list.compareDocumentPosition(deviceLine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(
      copyButton.compareDocumentPosition(deviceLine) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      clearButton.compareDocumentPosition(deviceLine) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('shows the guest device line for a guest with only a watch, and in English (C4)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/offers')) {
        return jsonResponse({
          items: [],
          pageInfo: { hasMore: false, nextCursor: null, limit: 3 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 0,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const watchOnly = {
      schemaVersion: 1 as const,
      locale: 'id' as const,
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'watch-only-1',
          kind: 'keyword' as const,
          keyword: 'minyak goreng',
          keywordNormalized: 'minyak goreng',
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    }

    // Only a watch is saved, no list items: /shopping still shows the line,
    // and the empty-state CTA comes first (#1161).
    writeGuestStore(watchOnly)
    await renderShopping('/shopping')
    expect(screen.getByText('Tersimpan di perangkat ini.')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Data favoritmu dan daftar belanjamu hanya tersimpan di perangkat ini. Login untuk sinkronisasi.'
      )
    ).toBeInTheDocument()
    const emptyDeviceLine = screen
      .getByText('Tersimpan di perangkat ini.')
      .closest('p') as HTMLElement
    expect(emptyDeviceLine).toHaveClass('mt-6')
    const promosCta = screen.getByRole('link', { name: 'Lihat semua promo' })
    expect(
      promosCta.compareDocumentPosition(emptyDeviceLine) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    cleanup()
    window.localStorage.clear()

    // The English sentence renders too.
    writeGuestStore({ ...watchOnly, locale: 'en' })
    await renderShopping('/shopping', 'en')
    expect(screen.getByText('Saved on this device.')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Your favorites and shopping list are saved on this device only. Log in to sync.'
      )
    ).toBeInTheDocument()
  })

  it('with 1 item shows the summary card and no empty card', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      throw new Error(`Unexpected fetch: ${url}`)
    })

    writeGuestStore({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [],
      shoppingList: {
        updatedAt: new Date().toISOString(),
        items: [
          {
            localId: 'custom-test-gula',
            kind: 'custom',
            customLabel: 'Gula Pasir',
            quantity: 1,
            unitLabel: null,
            checked: false,
            note: null,
            addedAt: new Date().toISOString(),
          },
        ],
      },
    })

    await renderShopping('/shopping')

    expect(
      screen.getByRole('region', { name: 'Perkiraan total terverifikasi' })
    ).toBeInTheDocument()
    expect(screen.queryByText('Daftar belanjamu masih kosong')).not.toBeInTheDocument()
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
    expect(text).toContain('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
  })

  it('formatShoppingListForWhatsApp names quantity-limit and multi-buy reasons distinctly in id and en (#1167)', () => {
    const bundleBase = {
      id: 'bundle',
      name: 'Indomie Mi Instan Goreng Special 5×85 g',
      kind: 'offer' as const,
      unitLabel: 'pcs',
      checked: false,
      status: 'current' as const,
      shelfAmount: '30000',
      memberAmount: null,
      memberRequired: false,
      multiBuyQuantity: 2,
      multiBuyTotal: true,
      quantityLimit: null,
      note: null,
    }
    const items = [
      { ...bundleBase, id: 'shortfall', quantity: 1 },
      { ...bundleBase, id: 'remainder', name: 'Indomie Remainder', quantity: 3 },
      {
        ...bundleBase,
        id: 'cap',
        name: 'Sania Cap',
        quantity: 4,
        shelfAmount: '34900',
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: 2,
      },
      {
        ...bundleBase,
        id: 'both',
        name: 'Kopi Bundle',
        quantity: 5,
        multiBuyQuantity: 3,
        quantityLimit: 4,
      },
    ]
    const summary = computeShoppingSummary(items)
    const format = (locale: AppLocale) =>
      formatShoppingListForWhatsApp({
        listTitle: 'Daftar Belanja',
        groups: [{ storeLabel: 'Superindo', items }],
        summary,
        locale,
      })

    const id = format('id')
    expect(id).toContain(
      '- [ ] Indomie Mi Instan Goreng Special 5×85 g (1 pcs) — (1 pcs di luar paket Beli 2 — harga satuan tidak diketahui)'
    )
    expect(id).toContain(
      '- [ ] Indomie Remainder (3 pcs) — Rp 30.000 · + 1 pcs di luar paket Beli 2 — harga satuan tidak diketahui'
    )
    expect(id).toContain(
      '- [ ] Sania Cap (4 pcs) — Rp 69.800 · + 2 pcs melebihi batas promo — harga di luar promo tidak diketahui'
    )
    expect(id).toContain(
      '- [ ] Kopi Bundle (5 pcs) — Rp 30.000 · + 1 pcs melebihi batas promo — harga di luar promo tidak diketahui · + 1 pcs di luar paket Beli 3 — harga satuan tidak diketahui'
    )
    expect(id).not.toMatch(/Rp\s*0\b/)

    const en = format('en')
    expect(en).toContain(
      '- [ ] Indomie Mi Instan Goreng Special 5×85 g (1 pcs) — (1 pcs outside the Buy 2 bundle — single-unit price unknown)'
    )
    expect(en).toContain(
      '- [ ] Indomie Remainder (3 pcs) — Rp 30,000 · + 1 pcs outside the Buy 2 bundle — single-unit price unknown'
    )
    expect(en).toContain(
      '- [ ] Sania Cap (4 pcs) — Rp 69,800 · + 2 pcs over promo limit — non-promo price unknown'
    )
    expect(en).toContain(
      '- [ ] Kopi Bundle (5 pcs) — Rp 30,000 · + 1 pcs over promo limit — non-promo price unknown · + 1 pcs outside the Buy 3 bundle — single-unit price unknown'
    )
    expect(en).not.toMatch(/Rp\s*0\b/)
  })

  it('renders clean guest names, size labels, aria labels, and WhatsApp copy from raw snapshots (#1092)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    const liveOffer = makeOffer({
      offerId: 'offer-guest-live-raw',
      productId: 'prod-guest-live-raw',
      storeName: 'Superindo',
      product: {
        id: 'prod-guest-live-raw',
        name: 'ikan shisamo pck',
        brand: null,
        sizeLabel: '150GR',
        packLabel: 'pck',
        variant: null,
        categorySlug: 'seafood',
        image: null,
      },
      prices: [{ basis: 'shelf', amount: '25900' }],
    })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/offers') {
        if (url.searchParams.get('productId') === liveOffer.product.id) {
          return jsonResponse(buildOffersDto([liveOffer]))
        }
        return jsonResponse(buildOffersDto([]))
      }
      throw new Error(`Unexpected fetch: ${url.pathname}`)
    })

    writeGuestStore({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [],
      shoppingList: {
        updatedAt: '2026-12-01T00:00:00.000Z',
        items: [
          {
            localId: 'guest-live-raw',
            kind: 'offer',
            offerId: liveOffer.offerId,
            productId: liveOffer.product.id,
            displaySnapshot: {
              brand: null,
              name: 'ikan shisamo pck',
              storeName: 'Superindo',
              sizeLabel: '150GR',
              lastSeenPrice: '25900',
            },
            quantity: 1,
            unitLabel: 'pcs',
            checked: false,
            note: null,
            addedAt: '2026-12-01T00:00:00.000Z',
          },
          {
            localId: 'guest-snap-raw',
            kind: 'offer',
            offerId: 'offer-guest-missing',
            productId: null,
            displaySnapshot: {
              brand: 'Mama Koko',
              name: 'santan pck',
              storeName: 'Superindo',
              sizeLabel: '65ML',
              lastSeenPrice: '5000',
            },
            quantity: 2,
            unitLabel: 'pcs',
            checked: false,
            note: null,
            addedAt: '2026-12-01T00:00:00.000Z',
          },
          {
            localId: 'guest-custom-clean',
            kind: 'custom',
            customLabel: 'Garam Dapur',
            quantity: 1,
            unitLabel: null,
            checked: false,
            note: null,
            addedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      },
    })

    await renderShopping('/shopping')

    await waitFor(() => {
      expect(screen.getByText('Ikan Shisamo')).toBeInTheDocument()
      expect(screen.getByText('Mama Koko Santan')).toBeInTheDocument()
    })
    expect(screen.getByText('150 g')).toBeInTheDocument()
    expect(screen.getByText('65 ml')).toBeInTheDocument()
    expect(screen.getByText('Garam Dapur')).toBeInTheDocument()
    expect(screen.queryByText(/pck/i)).not.toBeInTheDocument()

    expect(screen.getByRole('link', { name: 'Ikan Shisamo' })).toHaveAttribute(
      'href',
      `/products/${liveOffer.product.id}`
    )
    expect(screen.getByRole('button', { name: 'Kurangi jumlah Ikan Shisamo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tambah jumlah Ikan Shisamo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus Ikan Shisamo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tandai selesai Ikan Shisamo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus Mama Koko Santan' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /pck/i })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Salin untuk WhatsApp/i }))
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1)
    })
    const exportedText = String(writeText.mock.calls[0]?.[0] ?? '')
    expect(exportedText).toContain('- [ ] Ikan Shisamo (1 pcs)')
    expect(exportedText).toContain('- [ ] Mama Koko Santan (2 pcs)')
    expect(exportedText).toContain('- [ ] Garam Dapur (1)')
    expect(exportedText).not.toMatch(/pck/i)
  })

  it('renders clean account names and descriptors from raw hydrated products (#1092)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    setSignedInHint()

    const rawOffer = makeOffer({
      offerId: 'offer-account-raw',
      productId: 'prod-account-raw',
      storeName: 'Superindo',
      product: {
        id: 'prod-account-raw',
        name: 'french fries pck',
        brand: 'Just Fry',
        sizeLabel: '900GR',
        packLabel: 'pck',
        variant: null,
        categorySlug: 'frozen-food',
        image: null,
      },
      prices: [{ basis: 'shelf', amount: '19900' }],
    })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/account/me') {
        return jsonResponse({ user_id: 'u-1092', email: 'u1092@example.com', roles: [] })
      }
      if (url.startsWith('/account/lists')) {
        return jsonResponse({
          lists: [
            {
              id: 'list-default',
              name: 'Belanja',
              isDefault: true,
              source: 'manual',
              version: 1,
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-01T00:00:00.000Z',
              items: [
                {
                  id: 'item-account-raw',
                  listId: 'list-default',
                  kind: 'offer',
                  offerId: rawOffer.offerId,
                  productId: rawOffer.product.id,
                  customLabel: null,
                  quantity: 1,
                  unitLabel: 'pcs',
                  checked: false,
                  note: null,
                  version: 1,
                  createdAt: '2026-12-01T00:00:00.000Z',
                  updatedAt: '2026-12-01T00:00:00.000Z',
                  offerStatus: 'current',
                  offer: rawOffer,
                  currentPrices: rawOffer.prices,
                  productState: {
                    exists: true,
                    status: 'current',
                    product: rawOffer.product,
                    currentOfferCount: 1,
                    currentOffers: [rawOffer],
                  },
                },
                {
                  id: 'item-account-custom',
                  listId: 'list-default',
                  kind: 'custom',
                  offerId: null,
                  productId: null,
                  customLabel: 'Garam Dapur',
                  quantity: 1,
                  unitLabel: null,
                  checked: false,
                  note: null,
                  version: 1,
                  createdAt: '2026-12-01T00:00:00.000Z',
                  updatedAt: '2026-12-01T00:00:00.000Z',
                  offerStatus: null,
                  offer: null,
                  currentPrices: [],
                  productState: null,
                },
              ],
            },
          ],
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderShopping('/shopping')

    await waitFor(() => {
      expect(screen.getByText('Just Fry French Fries')).toBeInTheDocument()
    })
    expect(screen.getByText('900 g')).toBeInTheDocument()
    expect(screen.getByText('Garam Dapur')).toBeInTheDocument()
    expect(screen.queryByText(/pck/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus Just Fry French Fries' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /pck/i })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Salin untuk WhatsApp/i }))
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1)
    })
    const exportedText = String(writeText.mock.calls[0]?.[0] ?? '')
    expect(exportedText).toContain('- [ ] Just Fry French Fries (1 pcs)')
    expect(exportedText).toContain('- [ ] Garam Dapur (1)')
    expect(exportedText).not.toMatch(/pck/i)
  })

  it('hydrates guest catalog items with limit <= 50 and does not infer expired when pageInfo.hasMore is true', async () => {
    const missingOfferId = '01930000-0000-7000-8000-000000009999'
    writeGuestStore({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [],
      shoppingList: {
        updatedAt: '2026-12-01T00:00:00.000Z',
        items: [
          {
            localId: 'shop-live',
            kind: 'offer',
            offerId: OFFER_SANIA.offerId,
            productId: OFFER_SANIA.product.id,
            displaySnapshot: {
              brand: OFFER_SANIA.product.brand,
              name: OFFER_SANIA.product.name,
              storeName: OFFER_SANIA.storeName,
              sizeLabel: OFFER_SANIA.product.sizeLabel,
              lastSeenPrice: '34900',
            },
            quantity: 1,
            unitLabel: 'pcs',
            checked: false,
            note: null,
            addedAt: '2026-12-01T00:00:00.000Z',
          },
          {
            localId: 'shop-truncated',
            kind: 'offer',
            offerId: missingOfferId,
            productId: null,
            displaySnapshot: {
              brand: 'Tropicana',
              name: 'Minyak Jagung',
              storeName: 'Superindo',
              sizeLabel: '1 L',
              lastSeenPrice: '45000',
            },
            quantity: 1,
            unitLabel: 'pcs',
            checked: false,
            note: null,
            addedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      },
    })

    const requestedLimits: number[] = []
    let hasMoreValue = true
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/offers') {
        const limitParam = Number(url.searchParams.get('limit') ?? '0')
        requestedLimits.push(limitParam)
        const productIdParam = url.searchParams.get('productId')
        return jsonResponse({
          items: productIdParam === OFFER_SANIA.product.id ? [OFFER_SANIA] : [],
          pageInfo: {
            hasMore: productIdParam ? false : hasMoreValue,
            nextCursor: hasMoreValue && !productIdParam ? 'cursor-2' : null,
            limit: limitParam,
          },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 1,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        })
      }
      throw new Error(`Unexpected fetch: ${url.pathname}`)
    })

    const first = await renderShopping('/shopping')

    await waitFor(() => {
      expect(screen.getAllByText('Rp 34.900').length).toBeGreaterThanOrEqual(1)
    })
    expect(requestedLimits.length).toBeGreaterThanOrEqual(1)
    for (const lim of requestedLimits) {
      expect(lim).toBeGreaterThanOrEqual(1)
      expect(lim).toBeLessThanOrEqual(50)
    }

    // Truncated fallback (hasMore: true) must NOT falsely infer 'expired'
    expect(screen.queryByText('Promo berakhir — perlu dicek ulang')).not.toBeInTheDocument()
    first.unmount()

    // When hasMore is false and offer is absent, it DOES infer 'expired'
    hasMoreValue = false
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).not.toBeNull()
    await renderShopping('/shopping')
    await waitFor(() => {
      expect(screen.getByText('Promo berakhir — perlu dicek ulang')).toBeInTheDocument()
    })
  })
})
