import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import {
  OFFER_MEMBER_DUAL,
  OFFER_MULTI_BUY,
  OFFER_SANIA,
  OFFER_TILE_ONLY,
  OFFER_TILE_WITH_ILLUSTRATIVE,
} from '../../fixtures/catalog-fixtures'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import { makeOffer } from '../../fixtures/catalog-fixture-data'
import { createI18nInstance, type AppLocale } from '../../i18n'
import {
  addGuestKeywordWatch,
  addGuestProductWatch,
  readGuestStore,
  writeGuestStore,
} from '../../lib/guest-store'
import { createWebQueryClient } from '../../lib/public-queries'
import { clearSignedInHint, setSignedInHint } from '../../lib/session-hint'
import { createAppRouter } from '../../router'
import { WatchlistPage } from './WatchlistPage'

async function renderWatchlist(urlPath = '/watchlist', locale: AppLocale = 'id') {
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
            <WatchlistPage />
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

function accountWatchlistPayload(productOffer: PublicOfferDto, keywordOffer: PublicOfferDto) {
  return {
    watchlists: [
      {
        id: 'wl-acc-1',
        name: 'Favorit Akun',
        isDefault: true,
        version: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        items: [
          {
            id: 'wli-prod-1',
            watchlistId: 'wl-acc-1',
            kind: 'product' as const,
            productId: productOffer.product.id,
            keyword: null,
            keywordNormalized: null,
            version: 1,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
            productState: {
              exists: true,
              status: 'current',
              product: productOffer.product,
              currentOfferCount: 1,
              currentOffers: [productOffer],
            },
            keywordMatch: null,
          },
          {
            id: 'wli-kw-1',
            watchlistId: 'wl-acc-1',
            kind: 'keyword' as const,
            productId: null,
            keyword: 'promo',
            keywordNormalized: 'promo',
            version: 1,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
            productState: null,
            keywordMatch: { matchCount: 1, examples: [keywordOffer] },
          },
        ],
      },
    ],
  }
}

describe('WatchlistPage', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
    window.localStorage.clear()
    window.sessionStorage.clear()
    clearSignedInHint()
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    })
  })

  it('opens with the Favorit segment selected and marks Belanja and Stok as the other segments (#997)', async () => {
    await renderWatchlist('/watchlist')

    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    expect(segment).toBeInTheDocument()
    const favorit = screen.getByRole('link', { name: 'Favorit' })
    const belanja = screen.getByRole('link', { name: 'Belanja' })
    const stok = screen.getByRole('link', { name: 'Stok' })
    expect(favorit).toHaveAttribute('aria-current', 'page')
    expect(belanja).not.toHaveAttribute('aria-current')
    expect(stok).not.toHaveAttribute('aria-current')
    expect(favorit.getAttribute('href')).toBe('/watchlist')
    expect(belanja.getAttribute('href')).toBe('/shopping')
    expect(stok.getAttribute('href')).toBe('/household/pantry')
    expect(within(segment).getAllByRole('link')).toHaveLength(3)
    // The segment is a group of links, not a tablist.
    expect(screen.queryAllByRole('tablist')).toEqual([])
  })

  it('keeps the title in the accessibility tree on phones and puts the guest device line after the sections (#1161)', async () => {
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
      throw new Error(`Unexpected fetch call: ${url}`)
    })
    writeGuestStore({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'watch-bottom-1',
          kind: 'keyword',
          keyword: 'Sania',
          keywordNormalized: 'sania',
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    await renderWatchlist()

    const heading = screen.getByRole('heading', { level: 1, name: 'Favorit & Pantauan' })
    const header = heading.closest('header') as HTMLElement
    expect(header).toHaveClass('sr-only', 'sm:not-sr-only')
    expect(
      screen.getByText('Pantau produk dan kata kunci yang penting untuk keluarga.')
    ).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    expect(segment.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    expect(await screen.findByText('Sania')).toBeInTheDocument()
    const keywordSection = screen
      .getByRole('heading', { name: 'Kata kunci dipantau' })
      .closest('section') as HTMLElement
    const deviceLine = screen.getByText('Tersimpan di perangkat ini.').closest('p') as HTMLElement
    // Watchlist lets the page's root rhythm provide the gap, so it never gets
    // the extra Shopping top margin (owner refinement 2026-12-27).
    expect(deviceLine).not.toHaveClass('mt-6')
    expect(
      keywordSection.compareDocumentPosition(deviceLine) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('makes no GET /account/me request for a guest load (#1048)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      throw new Error(`Unexpected fetch: ${String(input)}`)
    })

    await renderWatchlist()

    expect(screen.getByText('Belum ada pantauan')).toBeInTheDocument()
    // Favorit's empty state ends in the same PromosCta as Belanja (#1049).
    const promosCta = screen.getByRole('link', { name: 'Lihat semua promo' })
    expect(promosCta).toHaveAttribute('href', '/promos')
    expect(promosCta).toHaveClass('a1-gold-cta', 'min-h-[44px]', 'text-a1-espresso')
    expect(promosCta.querySelector('svg')).toBeInTheDocument()
    const requested = fetchSpy.mock.calls.map(([input]) => String(input))
    expect(requested.some((url) => url.includes('/account/me'))).toBe(false)
  })

  it('adds, deduplicates, deletes with undo in guest mode without push-alert toggles', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/offers')) {
        return jsonResponse({
          items: [OFFER_SANIA],
          pageInfo: { hasMore: false, nextCursor: null, limit: 3 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 1,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        })
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    await renderWatchlist()

    // The guest header has no Bell and opens no dialog (#997): a Bell promised
    // alerts that do not exist. The device line waits for a saved item.
    expect(
      screen.queryByRole('button', { name: /Tersimpan di perangkat ini/ })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText(/Tersimpan di perangkat ini/)).not.toBeInTheDocument()

    const input = screen.getByPlaceholderText('mis. minyak')
    fireEvent.change(input, { target: { value: '  Sania  ' } })
    fireEvent.click(screen.getByRole('button', { name: /Tambah pantauan/i }))

    await waitFor(() => {
      expect(screen.getByText('Sania')).toBeInTheDocument()
    })

    // Watchlist controls keep 44x44 hit areas (#1038): the keyword delete
    // button and the "Lihat semua promo" link under a matched keyword card.
    expect(screen.getByRole('button', { name: 'Hapus Sania' })).toHaveClass('h-11', 'w-11')
    const keywordCta = screen.getByRole('link', { name: 'Lihat semua promo' })
    expect(keywordCta).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    // The keyword card keeps the inline variant: same Search icon, not a
    // filled berry/gold button, still forwarding the watched term (#1049).
    expect(keywordCta.querySelector('svg')).toBeInTheDocument()
    expect(keywordCta).not.toHaveClass('bg-berry')
    expect(keywordCta).not.toHaveClass('a1-berry-cta')
    expect(keywordCta).not.toHaveClass('a1-gold-cta')
    expect(keywordCta).toHaveAttribute('href', '/promos?q=Sania')

    // Once something is saved, the static device line replaces the old popover
    // and sits below the watch sections and their CTA (#1161).
    expect(screen.getByText('Tersimpan di perangkat ini.')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Data favoritmu dan daftar belanjamu hanya tersimpan di perangkat ini. Login untuk sinkronisasi.'
      )
    ).toBeInTheDocument()
    const deviceLine = screen.getByText('Tersimpan di perangkat ini.').closest('p') as HTMLElement
    const keywordSection = screen
      .getByRole('heading', { name: 'Kata kunci dipantau' })
      .closest('section') as HTMLElement
    expect(
      keywordSection.compareDocumentPosition(deviceLine) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      keywordCta.compareDocumentPosition(deviceLine) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    // Duplicate keyword does not add a second item
    fireEvent.change(input, { target: { value: 'sania' } })
    fireEvent.click(screen.getByRole('button', { name: /Tambah pantauan/i }))
    await waitFor(() => {
      expect(screen.getByText(/sudah ada di daftar pantauanmu/i)).toBeInTheDocument()
    })

    // Delete shows undo toast and Undo restores the keyword
    fireEvent.click(screen.getByRole('button', { name: /Hapus Sania/i }))
    await waitFor(() => {
      expect(screen.getByText('Pantauan dihapus')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: /Batal/i }))
    await waitFor(() => {
      expect(screen.getByText('Sania')).toBeInTheDocument()
    })
  })

  it('shows the guest device line on /watchlist when only a list item is saved (C4)', async () => {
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
      throw new Error(`Unexpected fetch call: ${url}`)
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
            localId: 'list-only-1',
            kind: 'custom',
            customLabel: 'Gula',
            quantity: 1,
            unitLabel: null,
            checked: false,
            note: null,
            addedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      },
    })

    await renderWatchlist()
    expect(screen.getByText('Tersimpan di perangkat ini.')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Data favoritmu dan daftar belanjamu hanya tersimpan di perangkat ini. Login untuk sinkronisasi.'
      )
    ).toBeInTheDocument()
    const deviceLine = screen.getByText('Tersimpan di perangkat ini.').closest('p') as HTMLElement
    const promosCta = screen.getByRole('link', { name: 'Lihat semua promo' })
    expect(
      promosCta.compareDocumentPosition(deviceLine) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('empty state renders honest copy and staple chips that add a keyword once without duplicates', async () => {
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
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    await renderWatchlist()

    expect(screen.getByText('Belum ada pantauan')).toBeInTheDocument()
    // The empty state uses the shared 80px decorative Qila size (#1104).
    const emptyQila = screen.getByTestId('qila-decoration')
    expect(emptyQila).toHaveAttribute('width', '80')
    expect(emptyQila).toHaveAttribute('height', '80')
    expect(emptyQila).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText(/Buka promo, pilih produk, lalu ketuk Pantau/)).toBeInTheDocument()

    const chip = screen.getByRole('button', { name: '+ Minyak Goreng' })
    // Second tap lands before the re-render removes the chips; the shared
    // handler must still dedupe it to a single watch.
    fireEvent.click(chip)
    fireEvent.click(chip)

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /Hapus Minyak Goreng/i }).length).toBe(1)
    })
    expect(screen.queryByText('Belum ada pantauan')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '+ Minyak Goreng' })).not.toBeInTheDocument()
  })

  it('renders a brand-only product watch once with a descriptor-only subtitle and clean delete label (#1070 B1)', async () => {
    addGuestProductWatch({
      productId: OFFER_SANIA.product.id,
      displaySnapshot: {
        brand: 'Sania',
        name: 'sania',
        sizeLabel: '1 kg',
      },
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/offers')) {
        return jsonResponse({
          items: [],
          pageInfo: { hasMore: false, nextCursor: null, limit: 5 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 0,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        })
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    const { container } = await renderWatchlist()

    await waitFor(() => {
      expect(screen.getByText('Sania')).toBeInTheDocument()
    })
    // Brand-only name: one title line, descriptor-only subtitle, clean delete label.
    expect(screen.getAllByText(/^Sania$/i)).toHaveLength(1)
    expect(screen.getByText('1 kg')).toBeInTheDocument()
    expect(screen.queryByText(/Sania\s*·/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus Sania' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Hapus Sania Sania/i })).not.toBeInTheDocument()
    expect(container.textContent).not.toMatch(/Sania Sania/i)
  })

  it('renders combined Brand + Product titles with descriptor-only subtitles for guest watches (#1097)', async () => {
    addGuestProductWatch({
      productId: '01930000-0000-7000-8000-000000002931',
      displaySnapshot: { brand: '365', name: 'Facial Tissue', sizeLabel: '200 sheets' },
    })
    addGuestProductWatch({
      productId: '01930000-0000-7000-8000-000000002932',
      displaySnapshot: { brand: 'Prochiz', name: 'Keju', sizeLabel: '165 g' },
    })
    addGuestProductWatch({
      productId: '01930000-0000-7000-8000-000000002933',
      displaySnapshot: { brand: null, name: 'ikan shisamo pck', sizeLabel: '150GR' },
    })
    addGuestProductWatch({
      productId: '01930000-0000-7000-8000-000000002934',
      displaySnapshot: { brand: 'Mama Koko', name: 'santan pck', sizeLabel: '65ML' },
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/offers')) {
        return jsonResponse({
          items: [],
          pageInfo: { hasMore: false, nextCursor: null, limit: 5 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 0,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        })
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    await renderWatchlist()

    await waitFor(() => {
      expect(screen.getByText('365 Facial Tissue')).toBeInTheDocument()
    })
    expect(screen.getByText('Prochiz Keju')).toBeInTheDocument()
    expect(screen.getByText('Ikan Shisamo')).toBeInTheDocument()
    expect(screen.getByText('Mama Koko Santan')).toBeInTheDocument()
    // Subtitles carry size/descriptor only — the product name is never repeated.
    expect(screen.getByText('200 sheets')).toBeInTheDocument()
    expect(screen.getByText('165 g')).toBeInTheDocument()
    expect(screen.getByText('150 g')).toBeInTheDocument()
    expect(screen.getByText('65 ml')).toBeInTheDocument()
    expect(screen.queryByText(/Facial Tissue\s*·/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Keju\s*·/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus 365 Facial Tissue' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus Ikan Shisamo' })).toBeInTheDocument()
  })

  it('renders the combined title and descriptor-only subtitle on a signed-in product watch (#1097)', async () => {
    setSignedInHint()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({
          user_id: '01930000-0000-7000-8000-000000000099',
          email: null,
          roles: [],
        })
      }
      if (url.includes('/account/watchlists')) {
        return jsonResponse({
          watchlists: [
            {
              id: 'wl-acc-1',
              name: 'Favorit Akun',
              isDefault: true,
              version: 1,
              createdAt: '2026-12-01T00:00:00.000Z',
              updatedAt: '2026-12-01T00:00:00.000Z',
              items: [
                {
                  id: 'wli-prod-1',
                  watchlistId: 'wl-acc-1',
                  kind: 'product',
                  productId: OFFER_SANIA.product.id,
                  keyword: null,
                  keywordNormalized: null,
                  version: 1,
                  createdAt: '2026-12-01T00:00:00.000Z',
                  updatedAt: '2026-12-01T00:00:00.000Z',
                  productState: {
                    exists: true,
                    status: 'current',
                    product: OFFER_SANIA.product,
                    currentOfferCount: 1,
                    currentOffers: [OFFER_SANIA],
                  },
                  keywordMatch: null,
                },
              ],
            },
          ],
        })
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    await renderWatchlist()

    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    expect(screen.getByText('2 L · Pouch')).toBeInTheDocument()
    expect(screen.queryByText(/Minyak Goreng Pouch\s*·/i)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Hapus Sania Minyak Goreng Pouch' })
    ).toBeInTheDocument()
    // The old "Tersinkron ke akun" status banner is retired; the Favorit tab
    // itself is already the signed-in surface.
    expect(screen.queryByText('Tersinkron ke akun')).not.toBeInTheDocument()
  })

  it('shows honest offline notice for guest matches instead of fake zero counts', async () => {
    addGuestKeywordWatch('minyak goreng')
    addGuestProductWatch({
      productId: OFFER_SANIA.product.id,
      displaySnapshot: {
        brand: OFFER_SANIA.product.brand,
        name: OFFER_SANIA.product.name,
        sizeLabel: OFFER_SANIA.product.sizeLabel,
      },
    })

    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: false,
    })

    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))

    await renderWatchlist()

    expect(screen.getByText('minyak goreng')).toBeInTheDocument()
    expect(screen.getByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    expect(screen.getByText('2 L')).toBeInTheDocument()
    expect(screen.queryByText(/Minyak Goreng Pouch\s*·/)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Sania Minyak Goreng Pouch/ })).toHaveClass(
      'min-h-[44px]'
    )
    expect(
      screen.getAllByText('Sedang offline — kecocokan promo terbaru belum dapat diperiksa.').length
    ).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText('0 promo aktif')).not.toBeInTheDocument()
  })

  it('renders WIB expiry copy for the final day and the day before', async () => {
    addGuestProductWatch({
      productId: OFFER_SANIA.product.id,
      displaySnapshot: {
        brand: OFFER_SANIA.product.brand,
        name: OFFER_SANIA.product.name,
        sizeLabel: OFFER_SANIA.product.sizeLabel,
      },
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/offers')) {
        return jsonResponse({
          items: [OFFER_SANIA],
          pageInfo: { hasMore: false, nextCursor: null, limit: 3 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 1,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        })
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    // OFFER_SANIA ends 2026-12-04; 00.30 WIB that day is 17.30Z on 3 Dec, so
    // the UTC date is still 3 Dec while the WIB day is the final day.
    vi.setSystemTime(new Date('2026-12-03T17:30:00Z'))
    await renderWatchlist()
    await waitFor(() => {
      expect(screen.getByText('Hari ini')).toBeInTheDocument()
    })
    cleanup()

    // 10.00 WIB on 3 Dec is the day before.
    vi.setSystemTime(new Date('2026-12-03T03:00:00Z'))
    await renderWatchlist()
    await waitFor(() => {
      expect(screen.getByText('Besok')).toBeInTheDocument()
    })
  })

  it('renders English singular counts and one-store availability (#1128)', async () => {
    const sameStoreTwin = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001013',
      productId: OFFER_SANIA.product.id,
      product: OFFER_SANIA.product,
      storeSourceId: OFFER_SANIA.storeSourceId,
      storeName: OFFER_SANIA.storeName,
      prices: [{ basis: 'shelf', amount: '35900' }],
    })
    addGuestProductWatch({
      productId: OFFER_SANIA.product.id,
      displaySnapshot: {
        brand: OFFER_SANIA.product.brand,
        name: OFFER_SANIA.product.name,
        sizeLabel: OFFER_SANIA.product.sizeLabel,
      },
    })
    addGuestKeywordWatch('minyak goreng')
    writeGuestStore({ ...readGuestStore(), locale: 'en' })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/offers') {
        const limit = url.searchParams.get('productId') ? 5 : 3
        const items =
          url.searchParams.get('productId') !== null ? [OFFER_SANIA, sameStoreTwin] : [OFFER_SANIA]
        return jsonResponse({
          items,
          pageInfo: { hasMore: false, nextCursor: null, limit },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: items.length,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        })
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    await renderWatchlist('/watchlist', 'en')

    await waitFor(() => {
      expect(screen.getByText('1 product')).toBeInTheDocument()
      expect(screen.getByText('1 keyword')).toBeInTheDocument()
      expect(screen.getByText('1 promo')).toBeInTheDocument()
      expect(screen.getByText('Available at 1 store')).toBeInTheDocument()
    })
    expect(screen.queryByText('1 products')).not.toBeInTheDocument()
    expect(screen.queryByText('1 keywords')).not.toBeInTheDocument()
    expect(screen.queryByText('1 promos')).not.toBeInTheDocument()
  })

  it('renders English plural counts and keeps the zero-match copy (#1128)', async () => {
    addGuestProductWatch({
      productId: OFFER_SANIA.product.id,
      displaySnapshot: {
        brand: OFFER_SANIA.product.brand,
        name: OFFER_SANIA.product.name,
        sizeLabel: OFFER_SANIA.product.sizeLabel,
      },
    })
    addGuestProductWatch({
      productId: OFFER_MEMBER_DUAL.product.id,
      displaySnapshot: {
        brand: OFFER_MEMBER_DUAL.product.brand,
        name: OFFER_MEMBER_DUAL.product.name,
        sizeLabel: OFFER_MEMBER_DUAL.product.sizeLabel,
      },
    })
    addGuestKeywordWatch('minyak goreng')
    addGuestKeywordWatch('susu')
    writeGuestStore({ ...readGuestStore(), locale: 'en' })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/offers') {
        const q = url.searchParams.get('q')
        const limit = url.searchParams.get('productId') ? 5 : 3
        const items = q === 'minyak goreng' ? [OFFER_SANIA, OFFER_MEMBER_DUAL] : []
        return jsonResponse({
          items,
          pageInfo: { hasMore: false, nextCursor: null, limit },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: items.length,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        })
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    await renderWatchlist('/watchlist', 'en')

    await waitFor(() => {
      expect(screen.getByText('2 products')).toBeInTheDocument()
      expect(screen.getByText('2 keywords')).toBeInTheDocument()
      expect(screen.getByText('2 promos')).toBeInTheDocument()
      expect(screen.getByText('0 active promos')).toBeInTheDocument()
    })
  })

  it('shows the full API match total while previewing three guest keyword rows (#1125)', async () => {
    addGuestKeywordWatch('tisue')
    const offerCalls: URL[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      offerCalls.push(url)
      if (url.pathname === '/api/v1/offers') {
        return jsonResponse({
          items: [OFFER_SANIA, OFFER_MEMBER_DUAL, OFFER_MULTI_BUY],
          pageInfo: { hasMore: true, nextCursor: 'cursor-2', limit: 3 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 7,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        })
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    await renderWatchlist()

    expect(await screen.findByText('7 promo')).toBeInTheDocument()
    // The pill reflects the API total, not the 3-row preview cap.
    expect(screen.queryByText('3 promo')).not.toBeInTheDocument()
    expect(
      screen
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'))
        .filter((href): href is string => href !== null && href.startsWith('/products/'))
    ).toEqual([
      `/products/${OFFER_SANIA.product.id}`,
      `/products/${OFFER_MEMBER_DUAL.product.id}`,
      `/products/${OFFER_MULTI_BUY.product.id}`,
    ])
    expect(screen.getByRole('link', { name: 'Lihat semua promo' })).toHaveAttribute(
      'href',
      '/promos?q=tisue'
    )
    const offerCall = offerCalls.find((url) => url.pathname === '/api/v1/offers')
    expect(offerCall?.searchParams.get('q')).toBe('tisue')
    expect(offerCall?.searchParams.get('limit')).toBe('3')
  })

  it('renders large guest keyword counts verbatim (#1125)', async () => {
    addGuestKeywordWatch('minyak goreng kemasan pouch 2 liter')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/offers') {
        return jsonResponse({
          items: [OFFER_SANIA],
          pageInfo: { hasMore: true, nextCursor: 'cursor-2', limit: 3 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 12345,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        })
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    await renderWatchlist()

    expect(await screen.findByText('12345 promo')).toBeInTheDocument()
    expect(screen.queryByText('3 promo')).not.toBeInTheDocument()
  })

  it('counts only filtered fixture offers for guest keyword watches (#1125)', async () => {
    addGuestKeywordWatch('sania')
    window.history.replaceState(null, '', '/watchlist?fixture=partial-total')
    try {
      await renderWatchlist()
      expect(await screen.findByText('1 promo')).toBeInTheDocument()
      expect(screen.queryByText('4 promo')).not.toBeInTheDocument()
    } finally {
      window.history.replaceState(null, '', '/')
    }
  })

  it('keeps singular and zero guest keyword counts honest (#1125)', async () => {
    addGuestKeywordWatch('sania')
    addGuestKeywordWatch('tidakada')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/offers') {
        const q = url.searchParams.get('q')
        const items = q === 'sania' ? [OFFER_SANIA] : []
        return jsonResponse({
          items,
          pageInfo: { hasMore: false, nextCursor: null, limit: 3 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: items.length,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        })
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    await renderWatchlist()

    await waitFor(() => {
      expect(screen.getByText('1 promo')).toBeInTheDocument()
      expect(screen.getByText('0 promo aktif')).toBeInTheDocument()
    })
    expect(screen.queryByText('3 promo')).not.toBeInTheDocument()
  })

  it('hides the count while a guest keyword query is loading (#1125)', async () => {
    addGuestKeywordWatch('tisue')
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}))

    await renderWatchlist()

    expect(await screen.findByText('Memuat data promo…')).toBeInTheDocument()
    expect(screen.queryByText(/^\d+ promo$/)).not.toBeInTheDocument()
    expect(screen.queryByText('0 promo aktif')).not.toBeInTheDocument()
  })

  it('hides the count when a guest keyword query fails (#1125)', async () => {
    addGuestKeywordWatch('tisue')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/offers') {
        return new Response(JSON.stringify({ error: 'internal_error' }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    await renderWatchlist()

    expect(
      (await screen.findAllByText('Server sedang mengalami gangguan')).length
    ).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/^\d+ promo$/)).not.toBeInTheDocument()
    expect(screen.queryByText('0 promo aktif')).not.toBeInTheDocument()
  })

  it('never claims the preview cap when the API total is missing (#1125)', async () => {
    addGuestKeywordWatch('unknown-more')
    addGuestKeywordWatch('unknown-done')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/offers') {
        const incomplete = url.searchParams.get('q') === 'unknown-more'
        const items = incomplete
          ? [OFFER_SANIA, OFFER_MEMBER_DUAL, OFFER_MULTI_BUY]
          : [OFFER_SANIA, OFFER_MEMBER_DUAL]
        return jsonResponse({
          items,
          pageInfo: {
            hasMore: incomplete,
            nextCursor: incomplete ? 'cursor-2' : null,
            limit: 3,
          },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        })
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    await renderWatchlist()

    expect(await screen.findByText('2 promo')).toBeInTheDocument()
    expect(screen.getByText('unknown-more')).toBeInTheDocument()
    expect(screen.getByText('unknown-done')).toBeInTheDocument()
    // The incomplete page has no total: hide its pill instead of overclaiming 3.
    expect(screen.queryByText('3 promo')).not.toBeInTheDocument()
    expect(screen.getAllByText(/^\d+ promo$/)).toHaveLength(1)
  })

  it('labels the Favorit keyword field as a watch with a heart icon and a short placeholder (#1041, #1161)', async () => {
    await renderWatchlist('/watchlist')

    const input = screen.getByPlaceholderText('mis. minyak')
    const label = screen.getByText('Tambah pantauan', { selector: 'label' })
    expect(label).toBeVisible()
    expect(label).toHaveAttribute('for', 'watchlist-keyword-input')
    expect(input).toHaveAccessibleName('Tambah pantauan')

    const form = input.closest('form')
    expect(form).not.toBeNull()
    // Favorit uses one Heart icon everywhere, not a tag or magnifier (#1161).
    expect(form?.querySelector('.lucide-heart')).not.toBeNull()
    expect(form?.querySelector('.lucide-tag')).toBeNull()
    expect(form?.querySelector('.lucide-search')).toBeNull()
    // Shared A1 52px search pill with a 44px submit button (review 2026-12-24 M5; #1161).
    expect(form?.querySelector('div.a1-search.min-h-\\[52px\\]')).not.toBeNull()
    expect(input).toHaveClass('min-h-[44px]', 'outline-none')
    // No border while typing (owner review 2026-12-27): the field takes no ring.
    expect(input).not.toHaveClass('focus-visible:outline-gold')
    expect(screen.getByRole('button', { name: 'Tambah pantauan' })).toHaveClass('h-11', 'w-11')
    // The sticky wrapper is opaque so page content never scrolls visibly
    // through the label strip while the bar is pinned (#1065 B1, A1 in #1164).
    expect(form?.parentElement).toHaveClass('sticky', 'top-2', 'a1-sticky-bar')
  })

  it('uses the English Favorit field label and placeholder in en (#1041)', async () => {
    await renderWatchlist('/watchlist', 'en')

    const input = screen.getByPlaceholderText('e.g. cooking oil')
    expect(input).toHaveAccessibleName('Add watch')
    expect(screen.getByText('Add watch', { selector: 'label' })).toBeVisible()
  })

  it('uses evidence tiles with a compact brochure badge on product-watch and keyword-watch thumbs (#1006 A2)', async () => {
    setSignedInHint()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({
          user_id: '01930000-0000-7000-8000-000000000099',
          email: null,
          roles: [],
        })
      }
      if (url.includes('/account/watchlists')) {
        return jsonResponse(accountWatchlistPayload(OFFER_TILE_ONLY, OFFER_TILE_ONLY))
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    const { container } = await renderWatchlist()
    await waitFor(() => {
      expect(container.querySelectorAll('img')).toHaveLength(2)
    })

    const tileUrl = OFFER_TILE_ONLY.evidence.find((entry) => entry.tileUrl)?.tileUrl
    expect(tileUrl).toBeTruthy()
    const images = Array.from(container.querySelectorAll('img'))
    for (const image of images) {
      expect(image).toHaveAttribute('src', tileUrl)
      expect(image).toHaveAttribute('alt', '')
      expect(image).toHaveClass('h-full', 'w-full', 'object-contain')
      expect(image).not.toHaveClass('object-cover')
      expect(image.parentElement).toHaveClass('relative', 'bg-surface-2')
      expect(image.parentElement).not.toHaveClass('a1-media-gold')
    }
    expect(images[0]?.parentElement).toHaveClass('h-14', 'w-14', 'rounded-[14px]')
    expect(images[1]?.parentElement).toHaveClass('h-9', 'w-9', 'rounded-[10px]')

    const badges = screen.getAllByTestId('watch-evidence-badge')
    expect(badges).toHaveLength(2)
    for (const badge of badges) {
      expect(badge).toHaveAttribute('title', 'Dari brosur')
      expect(badge).toHaveTextContent('Dari brosur')
      expect(badge).toHaveClass('bg-a1-espresso', 'text-a1-cream')
      expect(badge.querySelector('.lucide-book-open')).not.toBeNull()
      expect(badge.querySelector('svg')).toHaveClass('h-2.5', 'w-2.5')
    }
  })

  it('falls through a failed watchlist tile to the next candidate and then the placeholder (#1006 A2)', async () => {
    setSignedInHint()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({
          user_id: '01930000-0000-7000-8000-000000000099',
          email: null,
          roles: [],
        })
      }
      if (url.includes('/account/watchlists')) {
        return jsonResponse(
          accountWatchlistPayload(OFFER_TILE_WITH_ILLUSTRATIVE, OFFER_TILE_WITH_ILLUSTRATIVE)
        )
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    const { container } = await renderWatchlist()
    await waitFor(() => {
      expect(container.querySelectorAll('img')).toHaveLength(2)
    })
    const tileUrl = OFFER_TILE_WITH_ILLUSTRATIVE.evidence[0]?.tileUrl
    const illustrativeUrl = OFFER_TILE_WITH_ILLUSTRATIVE.product.image?.url
    expect(tileUrl).toBeTruthy()
    expect(illustrativeUrl).toBeTruthy()
    expect(container.querySelectorAll('img')[0]).toHaveAttribute('src', tileUrl)
    expect(screen.getAllByTestId('watch-evidence-badge')).toHaveLength(2)

    const productTile = container.querySelectorAll('img')[0]!
    fireEvent.error(productTile)
    const afterTileError = container.querySelectorAll('img')
    expect(afterTileError).toHaveLength(2)
    const productIllustrative = afterTileError[0]!
    expect(productIllustrative).toHaveAttribute('src', illustrativeUrl)
    expect(productIllustrative).toHaveClass('h-full', 'w-full', 'object-cover', 'object-top')
    expect(productIllustrative.parentElement).toHaveClass('a1-media-gold')
    expect(
      productIllustrative.parentElement?.querySelector('[data-testid="watch-evidence-badge"]')
    ).toBeNull()
    expect(screen.getAllByTestId('watch-evidence-badge')).toHaveLength(1)

    fireEvent.error(productIllustrative)
    expect(container.querySelectorAll('img')).toHaveLength(1)
    const productCard = screen
      .getByRole('button', { name: /Hapus Mie Telur Kering/i })
      .closest('article') as HTMLElement
    expect(productCard.querySelector('svg.lucide-package')).not.toBeNull()
    expect(productCard.querySelector('[data-testid="watch-evidence-badge"]')).toBeNull()
    const remainingKeywordTile = container.querySelector('img')
    expect(remainingKeywordTile).toHaveAttribute('src', tileUrl)
    expect(remainingKeywordTile).toHaveClass('h-full', 'w-full', 'object-contain')
    expect(screen.getByTestId('watch-evidence-badge')).toHaveAttribute('title', 'Dari brosur')
  })
})
