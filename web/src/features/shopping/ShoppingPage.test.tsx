import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { OFFER_MULTI_BUY, OFFER_SANIA } from '../../fixtures/catalog-fixtures'
import { buildOffersDto, makeOffer } from '../../fixtures/catalog-fixture-data'
import type { AppLocale } from '../../i18n'
import { GUEST_STORE_KEY, writeGuestStore } from '../../lib/guest-store'
import { setMemberPreference } from '../../lib/member-preference'
import { clearSignedInHint, setSignedInHint } from '../../lib/session-hint'
import { computeShoppingSummary } from '../../lib/shopping-summary'
import { formatShoppingListForWhatsApp } from './WhatsAppExport'
import { jsonResponse, renderShopping } from './shopping-test-helpers'

function expandSummary() {
  fireEvent.click(
    screen.getByRole('button', {
      name: /Perkiraan total terverifikasi|Verified estimated subtotal/,
    })
  )
}

describe('ShoppingPage & WhatsAppExport', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    clearSignedInHint()
    window.localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('opens with the Belanja segment selected and keeps the guest segment a link group, not a tablist (#997, #1319)', async () => {
    await renderShopping('/shopping')

    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    expect(segment).toBeInTheDocument()
    const belanja = screen.getByRole('link', { name: 'Belanja' })
    const favorit = screen.getByRole('link', { name: 'Favorit' })
    expect(belanja).toHaveAttribute('aria-current', 'page')
    expect(favorit).not.toHaveAttribute('aria-current')
    expect(belanja.getAttribute('href')).toBe('/shopping')
    expect(favorit.getAttribute('href')).toBe('/watchlist')
    // Stok is hidden for guests (hidden, not gated — #1319).
    expect(screen.queryByRole('link', { name: 'Stok' })).not.toBeInTheDocument()
    expect(within(segment).getAllByRole('link')).toHaveLength(2)
    expect(segment).toHaveClass('grid', 'grid-cols-2')
    expect(segment).not.toHaveClass('grid-cols-3')
    // Decorative icons lead each label without changing accessible names (#1250).
    for (const [link, iconClass, label] of [
      [belanja, 'lucide-shopping-bag', 'Belanja'],
      [favorit, 'lucide-heart', 'Favorit'],
    ] as const) {
      const icon = link.querySelector(`svg.${iconClass}`)
      expect(icon, `${label} icon`).not.toBeNull()
      expect(icon).toHaveAttribute('aria-hidden', 'true')
      expect(icon).toHaveClass('h-3.5', 'w-3.5', 'shrink-0')
      expect(icon?.nextElementSibling).toHaveClass('min-w-0', 'truncate')
      expect(icon?.nextElementSibling).toHaveTextContent(label)
    }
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
    expect(screen.queryByRole('button', { name: 'Buat baru' })).not.toBeInTheDocument()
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
      if (url.includes('/account/household')) {
        return jsonResponse({
          household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
          modules: [],
        })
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
    const switcher = await screen.findByRole('region', { name: 'Pilih daftar belanja' })
    const defaultButton = within(switcher).getByRole('button', { name: /Belanja/ })
    expect(defaultButton).toHaveAttribute('aria-pressed', 'true')
    expect(defaultButton).toHaveClass('min-h-[44px]')
    expect(defaultButton.querySelector('span')).toHaveClass('truncate')
    expect(screen.queryByRole('button', { name: 'Buat daftar baru' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Buat baru' })).not.toBeInTheDocument()
    const signedHeading = screen.getByRole('heading', { level: 1, name: 'Daftar Belanja' })
    const signedHeader = signedHeading.closest('header')
    expect(signedHeader).not.toBeNull()
    expect(signedHeader).toHaveClass('sr-only', 'sm:not-sr-only')
    expect(signedHeading.parentElement).toHaveClass('sr-only', 'sm:not-sr-only')
    const toggle = screen.getByRole('button', { name: 'Tampilkan semua daftar' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    const createButton = within(switcher).getByRole('button', { name: 'Buat baru' })
    expect(createButton).toBeVisible()
    expect(createButton).toHaveClass(
      'a1-secondary-cta',
      'min-h-[44px]',
      'w-full',
      'rounded-xl',
      'px-2',
      'text-xs',
      'font-bold',
      'text-a1-cream'
    )
    expect(createButton).not.toHaveClass('a1-gold-cta')
    expect(createButton.querySelector('svg')).toBeInTheDocument()
    expect(createButton).toHaveTextContent('Buat baru')
    expect(createButton).not.toHaveClass('sr-only')
    expect(screen.queryByText(/Tersimpan di perangkat ini/)).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('renders partial-total fixture with verified subtotal, expired retention, and never Rp0', async () => {
    await renderShopping('/shopping?fixture=partial-total')

    expect(screen.getByText('Rp 78.700')).toBeInTheDocument()
    expandSummary()
    expect(
      screen.getByText('+ 2 barang tanpa harga terverifikasi (belum termasuk)')
    ).toBeInTheDocument()
    expect(screen.getByText('Promo berakhir')).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Harga yang ditampilkan adalah harga terakhir sebelum promo berakhir (jika tersedia). Harga ini tidak termasuk dalam perkiraan total karena harga terkini di toko tidak diketahui.',
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
  })

  it('never breaks the checked/total count in a store group header (owner review 2026-12-27)', async () => {
    await renderShopping('/shopping?fixture=partial-total')
    expect(screen.getByText('Rp 78.700')).toBeInTheDocument()

    // The store title takes the remaining width and may wrap; the count can
    // neither shrink nor break, so a long name never splits it over two lines.
    const counts = Array.from(document.querySelectorAll('h2 + span.tabular-nums')) as HTMLElement[]
    expect(counts.length).toBeGreaterThanOrEqual(1)
    for (const count of counts) {
      expect(count).toHaveClass('shrink-0', 'whitespace-nowrap')
      expect((count.textContent ?? '').trim()).toMatch(/^\d+ \/ \d+$/)
      expect(count.previousElementSibling).toHaveClass('min-w-0', 'flex-1')
    }
    for (const heading of screen.getAllByRole('heading', { level: 2 })) {
      expect(heading.querySelector('svg')).toBeNull()
    }
  })

  it('enforces quantity-cap overflow, multi-buy bundle math, and member-only notice', async () => {
    const { unmount } = await renderShopping('/shopping?fixture=quantity-cap')
    expect(screen.getAllByText('Rp 69.800').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Jumlah melebihi maksimal').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText('Maks 2 barang')).not.toBeInTheDocument()
    expect(
      screen.getAllByRole('button', {
        name: 'Kamu beli 4 barang yang melebihi promo maksimal 2 barang. Perkiraan total hanya memasukkan harga promo untuk 2 barang. Harga 2 barang lainnya tidak diketahui dan tidak termasuk dalam total.',
      }).length
    ).toBeGreaterThanOrEqual(1)
    unmount()

    const multi = await renderShopping('/shopping?fixture=multi-buy')
    expect(screen.getAllByText('Rp 30.000').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Beli 2 · Rp 30.000')).toBeInTheDocument()
    multi.unmount()

    await renderShopping('/shopping?fixture=member')
    expect(screen.getAllByText('Rp 29.900').length).toBeGreaterThanOrEqual(1)
    expandSummary()
    expect(screen.getByText('Termasuk 1 barang harga member')).toBeInTheDocument()
  })

  it('calculates PWP minimum spend per store in the pwp fixture', async () => {
    await renderShopping('/shopping?fixture=pwp')

    expect(screen.getByText('PWP')).toBeInTheDocument()
    expect(screen.queryByText('Maks 14 barang')).not.toBeInTheDocument()
    expect(screen.getByText('Min belanja Rp 120.000 belum tercapai')).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Total belanja di toko ini Rp 94.900, kurang Rp 25.100 dari minimal Rp 120.000. Harga PWP belum termasuk dalam perkiraan total.',
      })
    ).toBeInTheDocument()
    expect(screen.getByText('Harga tidak tersedia')).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Tambah jumlah Head & Shoulders Shampoo Anti Dandruff Pump 680 ml',
      })
    )
    await waitFor(() => {
      expect(screen.queryByText('Min belanja Rp 120.000 belum tercapai')).not.toBeInTheDocument()
    })
    expect(screen.getByText('PWP')).toBeInTheDocument()
    expect(screen.queryByText('Maks 14 barang')).not.toBeInTheDocument()
    expect(screen.getAllByText('Rp 189.800').length).toBeGreaterThanOrEqual(1)
  })

  it('excludes member-only lines and updates live for a Non-member shopper (#1133)', async () => {
    window.localStorage.setItem('rumaq:is-member', 'false')
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(window.navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    await renderShopping('/shopping?fixture=member')
    const row = screen.getByText('Kraft Keju Cheddar Olahan 165 g').closest('li') as HTMLElement
    expect(within(row).getByText('Khusus member')).toBeInTheDocument()
    expect(within(row).getByText('Bukan member')).toBeInTheDocument()
    expect(
      within(row).getByRole('button', {
        name: 'Harga khusus member tidak termasuk dalam perkiraan total karena kamu bukan member.',
      })
    ).toBeInTheDocument()
    const price = within(row).getByText('29.900')
    expect(price.parentElement).toHaveClass('text-ink-2')
    expect(price.parentElement).not.toHaveClass('text-berry-deep')
    expect(screen.getAllByText('Harga tidak tersedia').length).toBeGreaterThanOrEqual(1)

    expandSummary()
    expect(
      screen.getByText('Khusus member: Rp 29.900 (1 barang) — belum termasuk')
    ).toBeInTheDocument()
    expect(screen.queryByText(/Termasuk 1 barang harga member/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: 'Tambah jumlah Kraft Keju Cheddar Olahan 165 g' })
    )
    await waitFor(() => {
      expect(within(row).getByText('59.800').parentElement).toHaveClass('text-ink-2')
    })
    expect(
      screen.getByText('Khusus member: Rp 59.800 (1 barang) — belum termasuk')
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Salin untuk WhatsApp/i }))
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1)
    })
    const exported = String(writeText.mock.calls[0]?.[0] ?? '')
    expect(exported).toContain(
      '- [ ] Kraft Keju Cheddar Olahan 165 g (2 barang) — Rp 59.800 · Khusus member (belum termasuk)'
    )
    expect(exported).toContain('Perkiraan total terverifikasi: Harga tidak tersedia')
    expect(exported).toContain('Khusus member: Rp 59.800 (1 barang) — belum termasuk')
    expect(exported).not.toContain('Harga member')
    expect(exported).not.toMatch(/Rp\s*0\b/)

    act(() => {
      setMemberPreference(true)
    })
    expect(screen.queryByText('Bukan member')).not.toBeInTheDocument()
    expect(screen.getByText('Termasuk 1 barang harga member')).toBeInTheDocument()
    expect(screen.getAllByText('Rp 59.800').length).toBeGreaterThanOrEqual(1)
  })

  it('renders English singular and plural item notes for 1 and 2 items (#1128)', async () => {
    const one = await renderShopping('/shopping?fixture=expired', 'en')
    expandSummary()
    expect(
      screen.getByText('+ 1 item without a verified price (not included yet)')
    ).toBeInTheDocument()
    expect(
      screen.queryByText('+ 1 items without a verified price (not included yet)')
    ).not.toBeInTheDocument()
    one.unmount()

    const two = await renderShopping('/shopping?fixture=partial-total', 'en')
    expandSummary()
    expect(
      screen.getByText('+ 2 items without a verified price (not included yet)')
    ).toBeInTheDocument()
    two.unmount()

    await renderShopping('/shopping?fixture=member', 'en')
    expandSummary()
    expect(screen.getByText('Includes 1 item at member price')).toBeInTheDocument()
    expect(screen.queryByText('Includes 1 items at member price')).not.toBeInTheDocument()
  })

  it('keeps Indonesian singular item notes unchanged (#1128)', async () => {
    await renderShopping('/shopping?fixture=expired')
    expandSummary()

    expect(
      screen.getByText('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
    ).toBeInTheDocument()
  })

  it('renders Harga tidak tersedia (never Rp0) when all items are expired or unpriced', async () => {
    await renderShopping('/shopping?fixture=expired')

    expect(screen.getByText('Promo berakhir')).toBeInTheDocument()
    expect(screen.getAllByText('Harga tidak tersedia').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
  })

  it('supports adding & editing custom items, moving checked items to Done, and WhatsApp export', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/offers')) {
        return jsonResponse(buildOffersDto([]))
      }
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

    await waitFor(() => {
      expect(screen.getByText('Garam Dapur')).toBeInTheDocument()
    })
    expect(screen.queryByPlaceholderText('mis. gula pasir')).not.toBeInTheDocument()

    // Non-empty lists add through the FAB add-item modal (owner refinement
    // 2026-12-28): catalog search first, with own-item free text as fallback.
    fireEvent.click(screen.getByRole('button', { name: 'Tambah barang' }))
    const addDialog = await screen.findByRole('dialog', { name: 'Tambah barang' })
    const gulaInput = within(addDialog).getByPlaceholderText(
      'Cari merek, nama produk, atau ketik barang sendiri…'
    )
    fireEvent.change(gulaInput, { target: { value: 'Gula Pasir' } })
    const customFallback = within(addDialog).getByRole('button', {
      name: 'Tambah “Gula Pasir” sebagai barang sendiri',
    })
    expect(customFallback.querySelector('svg')).toHaveClass('text-berry-deep')
    fireEvent.click(customFallback)

    await waitFor(() => {
      expect(screen.getByText('Garam Dapur')).toBeInTheDocument()
      expect(screen.getByText('Gula Pasir')).toBeInTheDocument()
      // The dialog stays open for another item and clears the search input.
      expect(screen.getByRole('dialog', { name: 'Tambah barang' })).toBeInTheDocument()
      expect(gulaInput).toHaveValue('')
    })
    expect(
      within(addDialog).queryByRole('button', {
        name: 'Tambah “Gula Pasir” sebagai barang sendiri',
      })
    ).not.toBeInTheDocument()
    const closeAddDialog = within(addDialog).getByTestId('shopping-add-item-close')
    expect(closeAddDialog).toHaveTextContent('Tutup')
    fireEvent.click(closeAddDialog)
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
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
    expect(exportedText).toContain('Harga tidak tersedia')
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
    expect(input).toHaveClass('min-h-[44px]', 'outline-none')
    expect(input).not.toHaveClass('focus-visible:outline-gold')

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
    expect(requested.some((url) => url.includes('/account/household'))).toBe(false)
    expect(screen.queryByRole('link', { name: /Stok Dapur/i })).not.toBeInTheDocument()
  })

  it('keeps only the create-list action on Shopping and hides the Stok segment when Pantry is off', async () => {
    setSignedInHint()
    const requested: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      requested.push(url)
      if (url === '/account/me') {
        return jsonResponse({ user_id: 'u-pantry', email: 'pantry@example.com', roles: [] })
      }
      if (url === '/account/household') {
        return jsonResponse({
          household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
          modules: [],
        })
      }
      if (url.includes('/account/lists')) {
        return jsonResponse({
          lists: [
            {
              id: 'list-pantry',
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
    await screen.findByRole('button', { name: /Belanja/ })
    fireEvent.click(screen.getByRole('button', { name: 'Tampilkan semua daftar' }))
    const createButton = screen.getByRole('button', { name: 'Buat baru' })
    expect(createButton).toBeVisible()
    expect(screen.queryByRole('link', { name: /Stok Dapur|Pantry/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Stok' })).not.toBeInTheDocument()
    expect(requested.some((url) => url === '/account/household')).toBe(true)
    expect(requested.some((url) => url.includes('/account/household/pantry'))).toBe(false)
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

  it('leads with store items, keeps the summary collapsed, and opens the catalog add composer from the FAB', async () => {
    await renderShopping('/shopping?fixture=partial-total')

    const firstList = screen.getAllByRole('list')[0]
    const summary = screen.getByRole('region', { name: 'Perkiraan total terverifikasi' })
    const summaryToggle = screen.getByRole('button', { name: /Perkiraan total terverifikasi/ })
    const addFab = screen.getByRole('button', { name: 'Tambah barang' })

    expect(
      firstList.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(summary.compareDocumentPosition(addFab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(summaryToggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText('mis. gula pasir')).not.toBeInTheDocument()
    expect(addFab).toBeVisible()

    fireEvent.click(summaryToggle)
    expect(summaryToggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('progressbar')).toBeInTheDocument()

    fireEvent.click(addFab)
    const searchInput = await screen.findByRole('combobox', { name: 'Cari produk promo' })
    expect(searchInput).toHaveAttribute('id', 'shopping-add-item-search')
    expect(searchInput).toHaveAttribute(
      'placeholder',
      'Cari merek, nama produk, atau ketik barang sendiri…'
    )
  })

  it('searches the promo catalog in the add modal and adds the offer to the guest shopping list', async () => {
    writeGuestStore({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [],
      shoppingList: {
        updatedAt: '2026-12-01T00:00:00.000Z',
        items: [
          {
            localId: 'guest-existing-custom',
            kind: 'custom',
            customLabel: 'Garam Lokal',
            quantity: 1,
            unitLabel: null,
            checked: false,
            note: null,
            addedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      },
    })

    await renderShopping('/shopping?fixture=one')
    expect(screen.getByText('Garam Lokal')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Tambah barang' }))
    const dialog = await screen.findByRole('dialog', { name: 'Tambah barang' })
    const search = within(dialog).getByRole('combobox', { name: 'Cari produk promo' })
    fireEvent.change(search, { target: { value: 'Sania' } })

    const option = await within(dialog).findByRole('option', {
      name: /Sania Minyak Goreng Pouch/,
    })
    expect(
      within(dialog).getByRole('button', { name: 'Tambah “Sania” sebagai barang sendiri' })
    ).toBeInTheDocument()
    fireEvent.mouseDown(option)

    await waitFor(() => {
      const parsed = JSON.parse(window.localStorage.getItem(GUEST_STORE_KEY) as string)
      const added = parsed.shoppingList.items.find(
        (item: { offerId?: string }) => item.offerId === OFFER_SANIA.offerId
      )
      expect(added).toBeTruthy()
      expect(added.unitLabel).toBe('pcs')
    })
    // The dialog stays open for multiple adds and marks the added offer in place.
    expect(screen.getByRole('dialog', { name: 'Tambah barang' })).toBeInTheDocument()
    const existingOption = await within(dialog).findByRole('option', {
      name: /Sania Minyak Goreng Pouch/,
    })
    expect(existingOption).toHaveAttribute('aria-disabled', 'true')
    expect(within(existingOption).getByText('Sudah ada')).toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Tambah “Sania” sebagai barang sendiri' })
    ).toBeInTheDocument()
    expect(screen.getAllByText(/Sania Minyak Goreng Pouch/).length).toBeGreaterThan(0)

    fireEvent.click(within(dialog).getByTestId('shopping-add-item-close'))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    await waitFor(() => {
      expect(screen.getByRole('group', { name: 'Jumlah 1 barang' })).toBeInTheDocument()
    })
  })

  it('shows the Member tag in the add picker for member-visible prices in Member view (#1285)', async () => {
    setMemberPreference(true)
    await renderShopping('/shopping?fixture=member')
    fireEvent.click(screen.getByRole('button', { name: 'Tambah barang' }))
    const dialog = await screen.findByRole('dialog', { name: 'Tambah barang' })
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Cari produk promo' }), {
      target: { value: 'e' },
    })

    const memberOnly = await within(dialog).findByRole('option', {
      name: /Kraft Keju Cheddar Olahan/,
    })
    const dual = within(dialog).getByRole('option', { name: /Susu UHT Full Cream/ })
    const bundle = within(dialog).getByRole('option', { name: /Tepung Terigu Serbaguna/ })

    expect(within(memberOnly).getByText('Member')).toBeInTheDocument()
    expect(within(memberOnly).queryByText('Khusus member')).not.toBeInTheDocument()
    expect(within(dual).getByText('Member')).toBeInTheDocument()
    expect(within(dual).getByTestId('catalog-option-price')).toHaveTextContent('18.900')
    expect(within(dual).getByTestId('catalog-option-price')).not.toHaveTextContent('21.900')

    const bundleMeta = within(bundle).getByTestId('catalog-option-meta')
    expect(within(bundleMeta).getByText('Member')).toBeInTheDocument()
    expect(within(bundle).queryByText('Khusus member')).not.toBeInTheDocument()
    expect(within(bundleMeta).getByText('Maks 4')).toBeInTheDocument()
    expect(within(bundle).queryByTestId('offer-per-unit')).not.toBeInTheDocument()
    const bundleText = bundleMeta.textContent ?? ''
    // Member tag follows the store chip and leads the condition chips: Beli N then Maks N.
    expect(bundleText.indexOf('Member')).toBeLessThan(bundleText.indexOf('Beli 2'))
    expect(bundleText.indexOf('Beli 2')).toBeLessThan(bundleText.indexOf('Maks 4'))
    expect(bundleText).not.toContain('/pcs')
  })

  it('keeps the Khusus member chip and shelf price for non-members in the add picker (#1285)', async () => {
    setMemberPreference(false)
    await renderShopping('/shopping?fixture=member')
    fireEvent.click(screen.getByRole('button', { name: 'Tambah barang' }))
    const dialog = await screen.findByRole('dialog', { name: 'Tambah barang' })
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Cari produk promo' }), {
      target: { value: 'e' },
    })

    const memberOnly = await within(dialog).findByRole('option', {
      name: /Kraft Keju Cheddar Olahan/,
    })
    const dual = within(dialog).getByRole('option', { name: /Susu UHT Full Cream/ })
    const bundle = within(dialog).getByRole('option', { name: /Tepung Terigu Serbaguna/ })

    expect(within(memberOnly).getByText('Khusus member')).toBeInTheDocument()
    expect(within(memberOnly).queryByText('Member')).not.toBeInTheDocument()
    expect(within(memberOnly).getByTestId('catalog-option-price')).toHaveTextContent('29.900')
    expect(within(dual).queryByText('Khusus member')).not.toBeInTheDocument()
    expect(within(dual).queryByText('Member')).not.toBeInTheDocument()
    expect(within(dual).getByTestId('catalog-option-price')).toHaveTextContent('21.900')

    const bundleMeta = within(bundle).getByTestId('catalog-option-meta')
    expect(within(bundleMeta).getByText('Khusus member')).toBeInTheDocument()
    expect(within(bundleMeta).getByText('Beli 2')).toBeInTheDocument()
    expect(within(bundleMeta).getByText('Maks 4')).toBeInTheDocument()
    expect(within(bundle).queryByText('Member')).not.toBeInTheDocument()
    expect(within(bundle).queryByTestId('offer-per-unit')).not.toBeInTheDocument()
    const bundleText = bundleMeta.textContent ?? ''
    // Fixed order: Khusus member → Beli N → Maks N.
    expect(bundleText.indexOf('Khusus member')).toBeLessThan(bundleText.indexOf('Beli 2'))
    expect(bundleText.indexOf('Beli 2')).toBeLessThan(bundleText.indexOf('Maks 4'))
  })

  it('adds a catalog offer to the currently selected account list for signed-in shoppers', async () => {
    setSignedInHint()
    const defaultId = 'list-default-catalog'
    const weeklyId = 'list-weekly-catalog'
    const posted: Array<{ url: string; body: unknown }> = []
    const customItem = (listId: string) => ({
      id: `custom-${listId}`,
      listId,
      kind: 'custom',
      offerId: null,
      productId: null,
      customLabel: 'Garam',
      quantity: 1,
      unitLabel: null,
      checked: false,
      note: null,
      version: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    })
    let lists: Array<{
      id: string
      name: string
      isDefault: boolean
      source: string
      version: number
      createdAt: string
      updatedAt: string
      items: Array<Record<string, unknown>>
    }> = [
      {
        id: defaultId,
        name: 'Belanja',
        isDefault: true,
        source: 'manual',
        version: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        items: [customItem(defaultId)],
      },
      {
        id: weeklyId,
        name: 'Mingguan',
        isDefault: false,
        source: 'manual',
        version: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        items: [customItem(weeklyId)],
      },
    ]

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (url === '/account/me') {
        return jsonResponse({ user_id: 'u-catalog-list', email: 'u@example.com', roles: [] })
      }
      if (url === '/account/household') {
        return jsonResponse({
          household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
          modules: [],
        })
      }
      if (url.startsWith('/account/lists') && method === 'GET') {
        return jsonResponse({ lists })
      }
      if (url.includes('/api/v1/offers')) {
        return jsonResponse(buildOffersDto([OFFER_SANIA, OFFER_MULTI_BUY]))
      }
      if (url === `/account/lists/${weeklyId}/items` && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        posted.push({ url, body })
        const added = {
          id: 'item-weekly-sania',
          listId: weeklyId,
          kind: 'offer',
          offerId: OFFER_SANIA.offerId,
          productId: OFFER_SANIA.product.id,
          customLabel: null,
          quantity: 1,
          unitLabel: (body.unitLabel as string | null | undefined) ?? null,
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
        lists = lists.map((list) =>
          list.id === weeklyId ? { ...list, items: [added, ...list.items] } : list
        )
        return jsonResponse({ item: added }, 201)
      }
      throw new Error(`Unexpected fetch: ${method} ${url}`)
    })

    await renderShopping('/shopping')

    const switcher = await screen.findByRole('region', { name: 'Pilih daftar belanja' })
    fireEvent.click(within(switcher).getByRole('button', { name: /Mingguan/ }))

    fireEvent.click(screen.getByRole('button', { name: 'Tambah barang' }))
    const dialog = await screen.findByRole('dialog', { name: 'Tambah barang' })
    expect(dialog).not.toHaveTextContent('Cari produk promo untuk Mingguan')
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Cari produk promo' }), {
      target: { value: 'Sania' },
    })
    const option = await within(dialog).findByRole('option', {
      name: /Sania Minyak Goreng Pouch/,
    })
    const bundleOption = within(dialog).getByRole('option', {
      name: /Mi Instan Goreng Special/,
    })
    expect(within(bundleOption).getByText('Beli 2')).toBeInTheDocument()
    expect(within(bundleOption).queryByTestId('offer-per-unit')).not.toBeInTheDocument()
    const bundleOptionMeta = within(bundleOption).getByTestId('catalog-option-meta')
    expect(bundleOptionMeta).not.toHaveTextContent('/pcs')
    expect(bundleOptionMeta).toHaveClass('flex-wrap')
    const productRow = within(option).getByTestId('catalog-option-product')
    expect(productRow).toHaveClass('line-clamp-2')
    expect(productRow).toContainElement(within(option).getByText(/2 L/))
    const mergedRow = within(option).getByTestId('catalog-option-merged')
    expect(mergedRow).toHaveClass('items-center')
    const metaRow = within(option).getByTestId('catalog-option-meta')
    const optionStoreChip = within(metaRow).getByText('Super Indo').parentElement
    expect(optionStoreChip).toHaveClass('rounded-full', 'border-a1-gold-line-mid', 'bg-surface-2')
    expect(mergedRow).toContainElement(metaRow)
    expect(within(option).queryByTestId('expiry-badge')).not.toBeInTheDocument()
    const priceRow = within(option).getByTestId('catalog-option-price')
    expect(mergedRow).toContainElement(priceRow)
    expect(priceRow).toHaveTextContent('34.900')
    expect(within(priceRow).getByText('-29%')).toBeInTheDocument()
    const action = within(option).getByTestId('catalog-option-action')
    expect(mergedRow).toContainElement(action)
    expect(action.querySelector('svg')).toBeInTheDocument()
    fireEvent.mouseDown(option)

    await waitFor(() => {
      expect(posted).toHaveLength(1)
    })
    expect(posted[0]?.url).toBe(`/account/lists/${weeklyId}/items`)
    expect(posted[0]?.body).toEqual({
      kind: 'offer',
      offerId: OFFER_SANIA.offerId,
      productId: OFFER_SANIA.product.id,
      quantity: 1,
      unitLabel: 'pcs',
    })
    expect(screen.getByRole('dialog', { name: 'Tambah barang' })).toBeInTheDocument()
    const addedOption = await within(dialog).findByRole('option', {
      name: /Sania Minyak Goreng Pouch/,
    })
    expect(addedOption).toHaveAttribute('aria-disabled', 'true')
    expect(within(addedOption).getByText('Sudah ada')).toBeInTheDocument()
    expect(screen.getAllByText(/Sania Minyak Goreng Pouch/).length).toBeGreaterThan(0)

    fireEvent.click(within(dialog).getByTestId('shopping-add-item-close'))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    // Signed-in rows keep the canonical 'pcs' unit in stored data (A2), while
    // the Indonesian UI maps it to the generic `barang` label (#1315).
    await waitFor(() => {
      expect(screen.getByRole('group', { name: 'Jumlah 1 barang' })).toBeInTheDocument()
    })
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
    expect(text).toContain('- [x] Garam Halus (1 barang) — (Harga tidak tersedia)')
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
      {
        ...bundleBase,
        id: 'unreachable',
        name: 'Indomie Unreachable',
        quantity: 5,
        multiBuyQuantity: 5,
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
      '- [ ] Indomie Mi Instan Goreng Special 5×85 g (1 barang) — (1 barang di luar paket Beli 2 — harga satuan tidak diketahui)'
    )
    expect(id).toContain(
      '- [ ] Indomie Remainder (3 barang) — Rp 30.000 · + 1 barang di luar paket Beli 2 — harga satuan tidak diketahui'
    )
    expect(id).toContain(
      '- [ ] Sania Cap (4 barang) — Rp 69.800 · + 2 barang melebihi batas promo — harga di luar promo tidak diketahui'
    )
    expect(id).toContain(
      '- [ ] Kopi Bundle (5 barang) — Rp 30.000 · + 1 barang melebihi batas promo — harga di luar promo tidak diketahui · + 1 barang di luar paket Beli 3 — harga satuan tidak diketahui'
    )
    expect(id).toContain(
      '- [ ] Indomie Unreachable (5 barang) — (5 barang — paket Beli 5 melebihi Maks 4, harga tidak tersedia)'
    )
    expect(id).toContain('+ 2 barang tanpa harga terverifikasi (belum termasuk)')
    expect(id).toContain('+ 3 barang dihitung sebagian (harga sisanya belum termasuk)')
    expect(id).not.toContain('di luar paket Beli 5')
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
    expect(en).toContain(
      '- [ ] Indomie Unreachable (5 pcs) — (5 pcs — Buy 5 bundle exceeds max 4, price unavailable)'
    )
    expect(en).toContain('+ 2 items without verified price (not included)')
    expect(en).toContain('+ 3 items partially priced (the rest is not included yet)')
    expect(en).not.toContain('outside the Buy 5 bundle')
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
    expect(exportedText).toContain('- [ ] Ikan Shisamo (1 barang)')
    expect(exportedText).toContain('- [ ] Mama Koko Santan (2 barang)')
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
      if (url.includes('/account/household')) {
        return jsonResponse({
          household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
          modules: [],
        })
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
    expect(exportedText).toContain('- [ ] Just Fry French Fries (1 barang)')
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
    expect(screen.queryByText('Promo berakhir')).not.toBeInTheDocument()
    first.unmount()

    // When hasMore is false and offer is absent, it DOES infer 'expired'
    hasMoreValue = false
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).not.toBeNull()
    await renderShopping('/shopping')
    await waitFor(() => {
      expect(screen.getByText('Promo berakhir')).toBeInTheDocument()
    })
  })
})
