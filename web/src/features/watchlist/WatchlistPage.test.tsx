import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import {
  OFFER_BUNDLE_MEMBER_ONLY,
  OFFER_MEMBER_DUAL,
  OFFER_MEMBER_ONLY,
  OFFER_MULTI_BUY,
  OFFER_SANIA,
  OFFER_TILE_ONLY,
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

function metaPayload(enabledPublicStoreCount = 2) {
  return {
    asOf: '2026-12-01',
    nextTransitionAt: '2026-12-01T17:00:00.000Z',
    totalVerifiedInScope: 0,
    lastCheckedAt: '2026-12-01T02:15:00.000Z',
    enabledPublicStoreCount,
  }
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

  it('opens with the Favorit segment selected and keeps Belanja as the other guest segment (#997, #1319)', async () => {
    await renderWatchlist('/watchlist')

    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    expect(segment).toBeInTheDocument()
    const favorit = screen.getByRole('link', { name: 'Favorit' })
    const belanja = screen.getByRole('link', { name: 'Belanja' })
    expect(favorit).toHaveAttribute('aria-current', 'page')
    expect(belanja).not.toHaveAttribute('aria-current')
    expect(favorit.getAttribute('href')).toBe('/watchlist')
    expect(belanja.getAttribute('href')).toBe('/shopping')
    expect(screen.queryByRole('link', { name: 'Stok' })).not.toBeInTheDocument()
    expect(within(segment).getAllByRole('link')).toHaveLength(2)
    expect(segment).toHaveClass('grid', 'grid-cols-2')
    // The segment is a group of links, not a tablist.
    expect(screen.queryAllByRole('tablist')).toEqual([])
  })

  it('keeps the title in the accessibility tree on phones and puts the guest device line after the sections (#1161)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (new URL(url, 'http://localhost').pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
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
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
      throw new Error(`Unexpected fetch: ${url.pathname}`)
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
      if (new URL(url, 'http://localhost').pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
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

    // Watchlist controls keep 44x44 hit areas (#1038): the swipe-revealed
    // delete action and the clickable match-count pill for a matched keyword.
    const deleteButton = screen.getByRole('button', { name: 'Hapus Sania' })
    expect(deleteButton).toHaveClass(
      'min-h-[44px]',
      'bg-berry-soft',
      'text-berry-deep',
      'hover:bg-berry-soft-hover'
    )
    expect(deleteButton.className).not.toMatch(/hover:bg-\S+\/\d+/)
    expect(deleteButton.parentElement).toHaveAttribute('data-swipe-actions')
    expect(deleteButton.parentElement).toHaveStyle({ width: '90px' })
    const keywordCta = screen.getByRole('link', { name: '1 promo' })
    expect(keywordCta).toHaveClass(
      'relative',
      'after:absolute',
      'after:inset-x-0',
      'after:-inset-y-3',
      'bg-emerald-soft',
      'text-emerald-ink'
    )
    expect(keywordCta.querySelector('svg.lucide-chevron-right')).not.toBeNull()
    expect(keywordCta).not.toHaveClass('bg-berry')
    expect(keywordCta).not.toHaveClass('a1-berry-cta')
    expect(keywordCta).not.toHaveClass('a1-gold-cta')
    expect(keywordCta).toHaveAttribute('href', '/promos?q=Sania')
    // The inline "Lihat semua promo" CTA was removed from keyword rows; the
    // match-count pill itself is the promo link (owner refinement 2026-12-28).
    expect(screen.queryByText('Lihat semua promo')).not.toBeInTheDocument()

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

    // Duplicate keyword does not add a second item. Once the list is
    // non-empty, adding happens through the floating button's modal.
    expect(screen.queryByPlaceholderText('mis. minyak')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTitle('Tambah pantauan'))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByPlaceholderText('mis. minyak'), {
      target: { value: 'sania' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tambah' }))
    await waitFor(() => {
      expect(within(dialog).getByText(/sudah ada di daftar pantauanmu/i)).toBeInTheDocument()
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Batal' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Delete shows undo toast with Urungkan (Undo) and restores the keyword
    fireEvent.click(screen.getByRole('button', { name: /Hapus Sania/i }))
    await waitFor(() => {
      expect(screen.getByText('Pantauan dihapus')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: /Urungkan/i }))
    await waitFor(() => {
      expect(screen.getByText('Sania')).toBeInTheDocument()
    })
  })

  it('shows the guest device line on /watchlist when only a list item is saved (C4)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (new URL(url, 'http://localhost').pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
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
      if (new URL(url, 'http://localhost').pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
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
    // The empty state uses the shared 80px decorative Qila size (#1104) inside
    // the Home-hero medallion ring (owner refinement 2026-12-28).
    const emptyMascot = screen.getByTestId('watchlist-empty-mascot')
    expect(emptyMascot).toHaveClass(
      'h-20',
      'w-20',
      'rounded-full',
      'shadow-[var(--a1-shadow-medallion)]',
      '[--bg:var(--a1-qila-head)]',
      '[--surface-2:var(--a1-qila-disc)]'
    )
    expect(emptyMascot).toHaveAttribute('aria-hidden', 'true')
    const emptyQila = within(emptyMascot).getByTestId('qila-decoration')
    expect(emptyQila).toHaveAttribute('width', '80')
    expect(emptyQila).toHaveAttribute('height', '80')
    expect(emptyQila).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText(/Buka promo, pilih produk, lalu ketuk Favorit/)).toBeInTheDocument()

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
      if (new URL(url, 'http://localhost').pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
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
      if (new URL(url, 'http://localhost').pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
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
      if (new URL(url, 'http://localhost').pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
      if (url.includes('/account/me')) {
        return jsonResponse({
          user_id: '01930000-0000-7000-8000-000000000099',
          email: null,
          roles: [],
        })
      }
      if (url === '/account/household') {
        return jsonResponse({
          household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
          modules: [],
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
      'after:-inset-y-[13px]'
    )
    expect(
      screen.getAllByText('Sedang offline — kecocokan promo terbaru belum dapat diperiksa.').length
    ).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText('0 promo')).not.toBeInTheDocument()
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
      if (new URL(url, 'http://localhost').pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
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

  it('styles product and keyword watch rows like Home/Belanja cards with gold discount, clock expiry and struck reference price', async () => {
    const halfPrice = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001111',
      productId: OFFER_SANIA.product.id,
      product: OFFER_SANIA.product,
      prices: [{ basis: 'shelf', amount: '25000' }],
      referenceAmount: '50000',
      validUntilInclusive: '2026-12-04',
    })
    addGuestProductWatch({
      productId: halfPrice.product.id,
      displaySnapshot: {
        brand: halfPrice.product.brand,
        name: halfPrice.product.name,
        sizeLabel: halfPrice.product.sizeLabel,
      },
    })
    addGuestKeywordWatch('minyak goreng')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (new URL(url, 'http://localhost').pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
      if (url.includes('/api/v1/offers')) {
        return jsonResponse({
          items: [halfPrice],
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

    vi.setSystemTime(new Date('2026-12-03T03:00:00Z'))
    await renderWatchlist()

    const productHeading = await screen.findByRole('heading', { name: 'Produk dipantau' })
    const productSection = productHeading.closest('section') as HTMLElement
    await waitFor(() => {
      expect(within(productSection).getByText('Besok')).toBeInTheDocument()
    })

    const productDiscount = within(productSection).getByText('-50%')
    expect(productDiscount).toHaveClass('a1-gold-pill', 'bg-gold-soft', 'text-xs', 'font-extrabold')
    const productExpiry = within(productSection).getByTestId('expiry-badge')
    expect(productExpiry).toHaveTextContent('Besok')
    expect(productExpiry).toHaveClass(
      'border-a1-gold-line-mid',
      'bg-a1-gold-wash-13',
      'text-gold-ink',
      'shadow-[var(--a1-shadow-gold-pill)]'
    )
    expect(productExpiry.querySelector('.lucide-clock')).not.toBeNull()
    const productPrice = within(productSection).getByText('25.000')
    expect(productPrice.parentElement).toHaveClass(
      'text-lg',
      'font-extrabold',
      'leading-none',
      'text-berry-deep'
    )
    const productStruck = productSection.querySelector('s')
    expect(productStruck).not.toBeNull()
    expect(productStruck).toHaveTextContent('Rp 50.000')
    // Gold discount pill sits directly under the price in the fixed-width right
    // aside rather than floating to the bottom (owner refinement 2026-12-29).
    expect(productDiscount).not.toHaveClass('mt-auto')
    expect(productDiscount.parentElement).toHaveClass(
      'w-[88px]',
      'shrink-0',
      'flex-col',
      'items-end',
      'self-stretch'
    )
    const productStoreChip = within(productSection).getByText('Super Indo').parentElement
    expect(productStoreChip).toHaveClass('max-w-full', 'gap-1', 'px-1.5', 'py-0.5')
    expect(productStoreChip?.parentElement).toHaveClass('flex', 'flex-wrap')
    // Left meta chips still float to the bottom border of the row.
    expect(productStoreChip?.parentElement?.parentElement).toHaveClass('mt-auto')

    const keywordHeading = screen.getByRole('heading', { name: 'Kata kunci dipantau' })
    const keywordSection = keywordHeading.closest('section') as HTMLElement
    expect(within(keywordSection).getByText('-50%')).toHaveClass('a1-gold-pill', 'bg-gold-soft')
    const keywordExpiry = within(keywordSection).getByTestId('expiry-badge')
    expect(keywordExpiry).toHaveTextContent('Besok')
    expect(keywordExpiry.querySelector('.lucide-clock')).not.toBeNull()
    const keywordStruck = keywordSection.querySelector('s')
    expect(keywordStruck).not.toBeNull()
    expect(keywordStruck).toHaveTextContent('Rp 50.000')
    const keywordDiscount = within(keywordSection).getByText('-50%')
    expect(keywordDiscount).not.toHaveClass('mt-auto')
    expect(keywordDiscount.parentElement).toHaveClass(
      'w-[88px]',
      'shrink-0',
      'flex-col',
      'items-end',
      'self-stretch'
    )
    // Keyword preview rows receive the same enabledPublicStoreCount as the
    // product watch row above, so the ≥2-store chip shows here too (parity,
    // owner refinement 2026-12-30). Keyword titles use the same berry color as
    // the "Kata kunci dipantau" heading, and the match count is a clickable
    // link with the promos search query.
    const keywordStoreChip = within(keywordSection).getByText('Super Indo').parentElement
    expect(keywordStoreChip).toHaveClass('max-w-full', 'gap-1', 'px-1.5', 'py-0.5')
    const keywordTitle = within(keywordSection).getByRole('heading', { name: 'minyak goreng' })
    expect(keywordTitle).toHaveClass('text-berry-deep')
    const keywordMatchLink = within(keywordSection).getByRole('link', { name: '1 promo' })
    expect(keywordMatchLink).toHaveClass(
      'relative',
      'after:absolute',
      'after:-inset-y-3',
      'bg-emerald-soft',
      'text-emerald-ink'
    )
    expect(keywordMatchLink.querySelector('svg.lucide-chevron-right')).not.toBeNull()
    expect(keywordMatchLink.getAttribute('href')).toContain('q=minyak')
  })

  it('shows the same compact member and condition chips as Home on Favorit product and matched keyword rows', async () => {
    addGuestProductWatch({
      productId: OFFER_MEMBER_DUAL.product.id,
      displaySnapshot: {
        brand: OFFER_MEMBER_DUAL.product.brand,
        name: OFFER_MEMBER_DUAL.product.name,
        sizeLabel: OFFER_MEMBER_DUAL.product.sizeLabel,
      },
    })
    addGuestKeywordWatch('promo')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
      if (url.pathname === '/api/v1/offers') {
        const productId = url.searchParams.get('productId')
        const items =
          productId === OFFER_MEMBER_DUAL.product.id
            ? [OFFER_MEMBER_DUAL]
            : [OFFER_MEMBER_DUAL, OFFER_MULTI_BUY]
        return jsonResponse({
          items,
          pageInfo: { hasMore: false, nextCursor: null, limit: productId ? 5 : 3 },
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

    const productSection = (
      await screen.findByRole('heading', { name: 'Produk dipantau' })
    ).closest('section') as HTMLElement
    await waitFor(() => {
      expect(within(productSection).getByText('Member')).toBeInTheDocument()
    })
    // Member price is the primary price, matching the compact Home card.
    expect(within(productSection).getByText('18.900')).toBeInTheDocument()
    expect(within(productSection).getByText('Member')).toHaveClass(
      'inline-flex',
      'rounded-md',
      'bg-gold-soft',
      'text-gold-ink'
    )

    const keywordSection = screen
      .getByRole('heading', { name: 'Kata kunci dipantau' })
      .closest('section') as HTMLElement
    await waitFor(() => {
      expect(within(keywordSection).getByText('Beli 2')).toBeInTheDocument()
    })
    expect(within(keywordSection).getByText('Member')).toBeInTheDocument()
    expect(within(keywordSection).getByText('Beli 2')).toHaveClass(
      'inline-flex',
      'rounded-md',
      'bg-gold-soft',
      'text-gold-ink'
    )
  })

  it('shows Khusus member on Favorit when the shopper is not a member', async () => {
    window.localStorage.setItem('rumaq:is-member', 'false')
    addGuestProductWatch({
      productId: OFFER_MEMBER_ONLY.product.id,
      displaySnapshot: {
        brand: OFFER_MEMBER_ONLY.product.brand,
        name: OFFER_MEMBER_ONLY.product.name,
        sizeLabel: OFFER_MEMBER_ONLY.product.sizeLabel,
      },
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
      if (url.pathname === '/api/v1/offers') {
        return jsonResponse({
          items: [OFFER_MEMBER_ONLY],
          pageInfo: { hasMore: false, nextCursor: null, limit: 5 },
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

    const productSection = (
      await screen.findByRole('heading', { name: 'Produk dipantau' })
    ).closest('section') as HTMLElement
    await waitFor(() => {
      expect(within(productSection).getByText('Khusus member')).toBeInTheDocument()
    })
    expect(within(productSection).queryByText('Member')).not.toBeInTheDocument()
    expect(within(productSection).getByText('29.900')).toBeInTheDocument()
  })

  it('shows Khusus member, Beli N and Maks N chips in order on Favorit product and keyword preview rows (#1121)', async () => {
    window.localStorage.setItem('rumaq:is-member', 'false')
    addGuestProductWatch({
      productId: OFFER_BUNDLE_MEMBER_ONLY.product.id,
      displaySnapshot: {
        brand: OFFER_BUNDLE_MEMBER_ONLY.product.brand,
        name: OFFER_BUNDLE_MEMBER_ONLY.product.name,
        sizeLabel: OFFER_BUNDLE_MEMBER_ONLY.product.sizeLabel,
      },
    })
    addGuestKeywordWatch('promo')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
      if (url.pathname === '/api/v1/offers') {
        const limit = url.searchParams.get('productId') ? 5 : 3
        return jsonResponse({
          items: [OFFER_BUNDLE_MEMBER_ONLY],
          pageInfo: { hasMore: false, nextCursor: null, limit },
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

    vi.setSystemTime(new Date('2026-12-03T03:00:00Z'))
    await renderWatchlist()

    const productSection = (
      await screen.findByRole('heading', { name: 'Produk dipantau' })
    ).closest('section') as HTMLElement
    const keywordSection = screen
      .getByRole('heading', { name: 'Kata kunci dipantau' })
      .closest('section') as HTMLElement

    for (const section of [productSection, keywordSection]) {
      await waitFor(() => {
        expect(within(section).getByText('Beli 2')).toBeInTheDocument()
      })
      const memberOnly = within(section).getByText('Khusus member')
      const beli = within(section).getByText('Beli 2')
      const limit = within(section).getByText('Maks 4')
      const expiry = within(section).getByTestId('expiry-badge')

      // Member price stays the headline; per-unit pricing is never shown on cards.
      expect(within(section).getByText('36.990')).toBeInTheDocument()
      expect(within(section).queryByTestId('offer-per-unit')).not.toBeInTheDocument()
      expect(within(section).queryByText(/18\.495/)).not.toBeInTheDocument()
      expect(expiry).toHaveTextContent('Besok')
      expect(within(section).getAllByText('Maks 4')).toHaveLength(1)
      expect(within(section).queryByText(/Maks\./)).not.toBeInTheDocument()

      // Fixed additive order: Khusus member → Beli N → Maks N → expiry.
      expect(
        memberOnly.compareDocumentPosition(beli) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
      expect(beli.compareDocumentPosition(limit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(limit.compareDocumentPosition(expiry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('shows the shared short retailer name in the store chip and fits an Rp 250.000 price in the compact aside (owner refinement 2026-12-30)', async () => {
    const bigOffer = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001212',
      productId: OFFER_SANIA.product.id,
      product: OFFER_SANIA.product,
      storeName: 'Superindo (Jabodetabek-Palembang)',
      retailerName: 'Superindo',
      retailerSlug: 'superindo',
      prices: [{ basis: 'shelf', amount: '250000' }],
      referenceAmount: '300000',
      validUntilInclusive: '2026-12-29',
    })
    addGuestProductWatch({
      productId: bigOffer.product.id,
      displaySnapshot: {
        brand: bigOffer.product.brand,
        name: bigOffer.product.name,
        sizeLabel: bigOffer.product.sizeLabel,
      },
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (new URL(url, 'http://localhost').pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
      if (url.includes('/api/v1/offers')) {
        return jsonResponse({
          items: [bigOffer],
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

    const price = await screen.findByText('250.000')
    expect(price.parentElement).toHaveClass(
      'text-lg',
      'font-extrabold',
      'leading-none',
      'text-berry-deep'
    )
    expect(price.parentElement?.parentElement?.parentElement).toHaveClass('w-[88px]', 'shrink-0')
    expect(screen.getByText('Super Indo')).toBeInTheDocument()
    expect(screen.queryByText('Super Indo…')).not.toBeInTheDocument()
    expect(screen.queryByText('Superindo (Jabodetabek-Palembang)')).not.toBeInTheDocument()
    const chip = screen.getByText('Super Indo').parentElement
    expect(chip).toHaveClass('max-w-full', 'gap-1', 'px-1.5', 'py-0.5')
    expect(chip?.textContent).toBe('Super Indo')
  })

  it('renders English singular counts and hides availability when offers share one store (#1128)', async () => {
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
      if (url.pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload(1))
      }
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
    })
    expect(screen.queryByText('Available at 1 store')).not.toBeInTheDocument()
    expect(screen.queryByText('Tersedia di 1 toko')).not.toBeInTheDocument()
    // Single-store scope hides the store chip under the same ≥2 rule as cards.
    expect(screen.queryByText('Super Indo')).not.toBeInTheDocument()
    expect(screen.queryByText(/Termurah dari/)).not.toBeInTheDocument()
    expect(screen.queryByText('1 products')).not.toBeInTheDocument()
    expect(screen.queryByText('1 keywords')).not.toBeInTheDocument()
    expect(screen.queryByText('1 promos')).not.toBeInTheDocument()
  })

  it('shows Termurah dari N toko only across distinct stores (#1128)', async () => {
    const otherStoreTwin = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001014',
      productId: OFFER_SANIA.product.id,
      product: OFFER_SANIA.product,
      storeSourceId: '01930000-0000-7000-8000-000000000102',
      storeName: 'Indomaret',
      retailerName: 'Indomaret',
      retailerSlug: 'indomaret',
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
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (new URL(url, 'http://localhost').pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
      if (url.includes('/api/v1/offers')) {
        return jsonResponse({
          items: [OFFER_SANIA, otherStoreTwin],
          pageInfo: { hasMore: false, nextCursor: null, limit: 3 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 2,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 2,
          },
        })
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    await renderWatchlist()

    expect(await screen.findByText('Termurah dari 2 toko')).toBeInTheDocument()
    expect(screen.queryByText('Tersedia di 1 toko')).not.toBeInTheDocument()
    expect(screen.queryByText('Tersedia di 2 toko')).not.toBeInTheDocument()
    const termurahChip = screen.getByText('Termurah dari 2 toko')
    expect(termurahChip).toHaveClass('rounded-full', 'bg-emerald-soft', 'text-emerald-ink')
    expect(termurahChip.parentElement?.lastElementChild).toBe(termurahChip)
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
      if (url.pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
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
      expect(screen.getByText('0 promos')).toBeInTheDocument()
    })
  })

  it('shows the full API match total while previewing three guest keyword rows (#1125)', async () => {
    addGuestKeywordWatch('tisue')
    const offerCalls: URL[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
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
    expect(screen.getByRole('link', { name: '7 promo' })).toHaveAttribute('href', '/promos?q=tisue')
    const offerCall = offerCalls.find((url) => url.pathname === '/api/v1/offers')
    expect(offerCall?.searchParams.get('q')).toBe('tisue')
    expect(offerCall?.searchParams.get('limit')).toBe('3')
  })

  it('disables native dragging on inner watch links so a mouse swipe opens the delete tray (#1313)', async () => {
    addGuestProductWatch({
      productId: OFFER_SANIA.product.id,
      displaySnapshot: {
        brand: OFFER_SANIA.product.brand,
        name: OFFER_SANIA.product.name,
        sizeLabel: OFFER_SANIA.product.sizeLabel,
      },
    })
    addGuestKeywordWatch('minyak goreng')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
      if (url.pathname === '/api/v1/offers') {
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

    const productSection = (
      await screen.findByRole('heading', { name: 'Produk dipantau' })
    ).closest('section') as HTMLElement
    const keywordSection = (
      await screen.findByRole('heading', { name: 'Kata kunci dipantau' })
    ).closest('section') as HTMLElement

    // Native anchor dragging cancels the pointer stream before useSwipeReveal
    // can open the delete tray; every inner link stays clickable and named.
    const productTitleLink = await within(productSection).findByRole('link', {
      name: /Sania Minyak Goreng Pouch/,
    })
    expect(productTitleLink).toHaveAttribute('draggable', 'false')
    expect(productTitleLink).toHaveAttribute('href', `/products/${OFFER_SANIA.product.id}`)

    const keywordMatchLink = await within(keywordSection).findByRole('link', { name: '1 promo' })
    expect(keywordMatchLink).toHaveAttribute('draggable', 'false')
    expect(keywordMatchLink.getAttribute('href')).toContain('/promos')

    const previewLink = await within(keywordSection).findByRole('link', {
      name: /Sania Minyak Goreng Pouch/,
    })
    expect(previewLink).toHaveAttribute('draggable', 'false')
    expect(previewLink).toHaveAttribute('href', `/products/${OFFER_SANIA.product.id}`)
  })

  it('renders large guest keyword counts verbatim (#1125)', async () => {
    addGuestKeywordWatch('minyak goreng kemasan pouch 2 liter')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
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
      if (url.pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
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
      expect(screen.getByText('0 promo')).toBeInTheDocument()
    })
    expect(screen.queryByText('3 promo')).not.toBeInTheDocument()
  })

  it('hides the count while a guest keyword query is loading (#1125)', async () => {
    addGuestKeywordWatch('tisue')
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/meta') {
        return Promise.resolve(jsonResponse(metaPayload()))
      }
      return new Promise<Response>(() => {})
    })

    await renderWatchlist()

    expect(await screen.findByText('Memuat data promo…')).toBeInTheDocument()
    expect(screen.queryByText(/^\d+ promo$/)).not.toBeInTheDocument()
    expect(screen.queryByText('0 promo')).not.toBeInTheDocument()
  })

  it('hides the count when a guest keyword query fails (#1125)', async () => {
    addGuestKeywordWatch('tisue')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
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
    expect(screen.queryByText('0 promo')).not.toBeInTheDocument()
  })

  it('never claims the preview cap when the API total is missing (#1125)', async () => {
    addGuestKeywordWatch('unknown-more')
    addGuestKeywordWatch('unknown-done')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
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
    // Favorit is list-first: the empty state owns the only inline form, so the
    // old sticky top bar is gone and the floating add button is hidden until
    // the first watch exists.
    expect(form?.parentElement).not.toHaveClass('sticky')
    expect(input.closest('section')).toHaveTextContent('Belum ada pantauan')
    expect(document.querySelector('button[title="Tambah pantauan"]')).toBeNull()
  })

  it('opens the add-watch modal from the floating button on a non-empty list', async () => {
    addGuestKeywordWatch('Sania')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input), 'http://localhost')
      if (url.pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
      if (url.pathname === '/api/v1/offers') {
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
    await screen.findByText('Sania')
    expect(screen.queryByPlaceholderText('mis. minyak')).not.toBeInTheDocument()

    const fab = document.querySelector<HTMLButtonElement>('button[title="Tambah pantauan"]')
    expect(fab).not.toBeNull()
    fireEvent.click(fab!)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Tambah pantauan')).toBeInTheDocument()
    fireEvent.change(within(dialog).getByPlaceholderText('mis. minyak'), {
      target: { value: 'Gula pasir' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tambah' }))

    await waitFor(() => {
      expect(screen.getByText('Gula pasir')).toBeInTheDocument()
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('uses the English Favorit field label and placeholder in en (#1041)', async () => {
    await renderWatchlist('/watchlist', 'en')

    const input = screen.getByPlaceholderText('e.g. cooking oil')
    expect(input).toHaveAccessibleName('Add watch')
    expect(screen.getByText('Add watch', { selector: 'label' })).toBeVisible()
  })

  it('omits product thumbnails from product-watch and keyword-watch rows (owner refinement 2026-12-28)', async () => {
    setSignedInHint()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (new URL(url, 'http://localhost').pathname === '/api/v1/meta') {
        return jsonResponse(metaPayload())
      }
      if (url.includes('/account/me')) {
        return jsonResponse({
          user_id: '01930000-0000-7000-8000-000000000099',
          email: null,
          roles: [],
        })
      }
      if (url === '/account/household') {
        return jsonResponse({
          household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
          modules: [],
        })
      }
      if (url.includes('/account/watchlists')) {
        return jsonResponse(accountWatchlistPayload(OFFER_TILE_ONLY, OFFER_TILE_ONLY))
      }
      throw new Error(`Unexpected fetch call: ${url}`)
    })

    const { container } = await renderWatchlist()
    await waitFor(() => {
      expect(screen.getAllByText('Segitiga Biru Tepung Terigu Serbaguna').length).toBeGreaterThan(0)
      expect(screen.getByRole('heading', { name: 'Kata kunci dipantau' })).toBeInTheDocument()
    })
    // 44px thumbs made brochure evidence tiles unreadable; Favorit rows now
    // lead with text and never render product images or evidence badges. Scope
    // the icon check to the rows: the Stok segment carries its own Package
    // icon since #1250.
    expect(container.querySelectorAll('img')).toHaveLength(0)
    expect(screen.queryByTestId('watch-evidence-badge')).not.toBeInTheDocument()
    const watchSections = container.querySelectorAll(
      'section[aria-labelledby="watch-products-heading"], section[aria-labelledby="watch-keywords-heading"]'
    )
    expect(watchSections).toHaveLength(2)
    for (const section of watchSections) {
      expect(section.querySelector('svg.lucide-package')).toBeNull()
    }
  })
})
