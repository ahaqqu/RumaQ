import { defaultParseSearch } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { renderPublicPage } from '../../entry-server'
import {
  FIXTURE_REGION_JKT_ID,
  FIXTURE_REGION_SBY_ID,
  FIXTURE_STORE_SBY_ID,
  OFFER_ILLUSTRATIVE_WITH_BBOX,
  OFFER_EXACT_PACKSHOT_WITH_BBOX,
  OFFER_LONG,
  OFFER_MEMBER_DUAL,
  OFFER_MULTI_BUY,
  OFFER_SANIA,
  OFFER_SANIA_INDOMARET,
  OFFER_TILE_ONLY,
  getCatalogFixture,
  type PublicCampaignDetailDto,
  type PublicHomeDto,
  type PublicOfferDto,
} from '../../fixtures/catalog-fixtures'
import { makeOffer } from '../../fixtures/catalog-fixture-data'
import { createI18nInstance } from '../../i18n'
import {
  accountListsQueryKey,
  accountMeQueryKey,
  accountWatchlistsQueryKey,
  type AccountListsDto,
} from '../../lib/account-queries'
import { setCardMode } from '../../lib/card-mode'
import { GUEST_STORE_KEY, writeGuestStoreSafe } from '../../lib/guest-contract'
import {
  createWebQueryClient,
  publicCampaignPageOffersQueryKey,
  publicCampaignQueryKey,
  publicCampaignsQueryKey,
  publicHomeQueryKey,
  publicMetaQueryKey,
  publicProductQueryKey,
} from '../../lib/public-queries'
import { formatWibDate, formatWibDateRange } from '../../lib/truth-formatters'
import { validatePromosSearch } from '../../routes/promos'
import { validateHomeSearch } from '../../routes/index'
import { validateCampaignDetailSearch } from '../../routes/campaigns.$campaignId'
import { assertNoSub12pxText } from '../../test-assertions'
import { IntersectionObserverStub } from '../../test-intersection-observer'
import { BrochureViewer } from './BrochureViewer'
import { DatePickerModal } from './DatePickerModal'
import { isCheapestComparableOffer, resolveCampaignRegionName } from './catalog-utils'
import { buildPagedCampaign, renderCatalogRoute } from './catalog-test-helpers'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeAccountProductItem(overrides: Record<string, unknown> = {}) {
  return {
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
      currentOfferCount: 0,
      currentOffers: [],
    },
    keywordMatch: null,
    ...overrides,
  }
}

function makeAccountKeywordItem(
  keyword: string,
  examples: unknown[] = [],
  overrides: Record<string, unknown> = {}
) {
  return {
    id: 'wli-kw-1',
    watchlistId: 'wl-acc-1',
    kind: 'keyword',
    productId: null,
    keyword,
    keywordNormalized: keyword.toLowerCase(),
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    productState: null,
    keywordMatch: { matchCount: examples.length, examples },
    ...overrides,
  }
}

function makeAccountWatchlistsPayload(items: unknown[]) {
  return {
    watchlists: [
      {
        id: 'wl-acc-1',
        name: 'Favorit Akun',
        isDefault: true,
        version: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        items,
      },
    ],
  }
}

function makeWatchOfferId(index: number) {
  return `01930000-0000-7000-8000-00000000${String(index).padStart(4, '0')}`
}

describe('P3-7 Public Explorer & Evidence routes', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    window.localStorage.clear()
    window.sessionStorage.clear()
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    })
    vi.unstubAllGlobals()
  })

  it('renders honest empty state on / with zero demo offers and never-checked status', async () => {
    await renderCatalogRoute('/?fixture=empty')
    expect(await screen.findByText('Belum ada promo terverifikasi saat ini')).toBeInTheDocument()
    expect(screen.getAllByText(/Belum ada pemeriksaan selesai/).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/Sania/)).not.toBeInTheDocument()
  })

  it('renders single offer on / with the store name and never Termurah', async () => {
    await renderCatalogRoute('/?fixture=one')
    expect((await screen.findAllByText('Sania Minyak Goreng Pouch')).length).toBeGreaterThanOrEqual(
      1
    )
    expect(screen.getAllByText('Super Indo').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/Termurah/)).not.toBeInTheDocument()
  })

  it('renders the shared expiry badge on Home tiles without bare units (#1009 C1)', async () => {
    await renderCatalogRoute('/?fixture=one')
    expect((await screen.findAllByText('3 hari')).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/\d+\s*(hr|d)\b/)).not.toBeInTheDocument()
  })

  it('adds to Belanja from the card, shows the pressed state and toast, and persists to guest store without importing P3-8', async () => {
    await renderCatalogRoute('/?fixture=one')
    const addBtns = await screen.findAllByRole('button', { name: 'Tambah ke Belanja' })
    expect(addBtns[0]).toHaveAttribute('aria-pressed', 'false')
    expect(addBtns[0].querySelector('svg.lucide-shopping-basket')).not.toBeNull()
    expect(addBtns[0].textContent).toBe('')
    expect(within(addBtns[0]).queryByText('Belanja')).not.toBeInTheDocument()
    fireEvent.click(addBtns[0])

    await waitFor(() => {
      const raw = window.localStorage.getItem(GUEST_STORE_KEY)
      expect(raw).toBeTruthy()
      const parsed = JSON.parse(raw as string)
      expect(parsed.shoppingList.items).toHaveLength(1)
      expect(parsed.shoppingList.items[0].offerId).toBe(OFFER_SANIA.offerId)
    })

    // Pressed state and confirmation toast (#1040).
    const pressedButton = await screen.findByRole('button', { name: 'Di Belanja' })
    expect(pressedButton).toHaveAttribute('aria-pressed', 'true')
    expect(pressedButton.querySelector('svg.lucide-check')).not.toBeNull()
    expect(pressedButton.textContent).toBe('')
    expect(within(pressedButton).queryByText('Di Belanja')).not.toBeInTheDocument()
    const toast = await screen.findByTestId('shopping-added-toast')
    expect(toast).toHaveAttribute('role', 'status')
    expect(toast).toHaveAttribute('aria-live', 'polite')
    expect(toast).toHaveTextContent('Ditambahkan ke Belanja')
  })

  it('keeps an English ?lang=en visit English after a guest add-to-Belanja (#1079)', async () => {
    await renderCatalogRoute('/?fixture=one&lang=en', { locale: 'en' })
    const addBtns = await screen.findAllByRole('button', { name: 'Add to Shopping' })
    expect(addBtns[0]).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(addBtns[0])

    await waitFor(() => {
      const raw = window.localStorage.getItem(GUEST_STORE_KEY)
      expect(raw).toBeTruthy()
      const parsed = JSON.parse(raw as string)
      expect(parsed.shoppingList.items).toHaveLength(1)
      expect(parsed.locale).toBe('en')
    })

    const pressedButton = await screen.findByRole('button', { name: 'In Shopping' })
    expect(pressedButton).toHaveAttribute('aria-pressed', 'true')
    expect(pressedButton.querySelector('svg.lucide-check')).not.toBeNull()
    expect(pressedButton.textContent).toBe('')
    expect(within(pressedButton).queryByText('In Shopping')).not.toBeInTheDocument()
    const toast = await screen.findByTestId('shopping-added-toast')
    expect(toast).toHaveTextContent('Added to Shopping')
    expect(document.documentElement.lang).toBe('en')
  })

  it('does not show the add toast when removing an offer from Belanja', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [],
      shoppingList: {
        updatedAt: '2026-12-01T00:00:00.000Z',
        items: [
          {
            localId: 'shop-seeded',
            kind: 'offer',
            offerId: OFFER_SANIA.offerId,
            productId: OFFER_SANIA.product.id,
            quantity: 1,
            unitLabel: 'pcs',
            checked: false,
            note: null,
            addedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      },
    })
    await renderCatalogRoute('/?fixture=one')
    const pressedButton = await screen.findByRole('button', { name: 'Di Belanja' })
    expect(pressedButton).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByTestId('shopping-added-toast')).not.toBeInTheDocument()

    fireEvent.click(pressedButton)
    await waitFor(() => {
      const parsed = JSON.parse(window.localStorage.getItem(GUEST_STORE_KEY) as string)
      expect(parsed.shoppingList.items).toHaveLength(0)
    })
    expect(await screen.findByRole('button', { name: 'Tambah ke Belanja' })).toBeInTheDocument()
    expect(screen.queryByTestId('shopping-added-toast')).not.toBeInTheDocument()
  })

  it('omits client-only watchlist section from SSR HTML (zero private data leakage)', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'w-1',
          kind: 'product',
          productId: OFFER_SANIA.product.id,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    const one = getCatalogFixture('one')
    const ssr = await renderPublicPage({
      url: '/',
      locale: 'id',
      dehydratedState: {
        mutations: [],
        queries: [
          {
            queryKey: ['public', 'home', { regionId: null, asOf: null }],
            queryHash: JSON.stringify(['public', 'home', { regionId: null, asOf: null }]),
            state: {
              data: one.homeByRegion[FIXTURE_REGION_JKT_ID],
              dataUpdateCount: 1,
              dataUpdatedAt: 0,
              error: null,
              errorUpdateCount: 0,
              errorUpdatedAt: 0,
              fetchFailureCount: 0,
              fetchFailureReason: null,
              fetchMeta: null,
              isInvalidated: false,
              status: 'success',
              fetchStatus: 'idle',
            },
          },
        ],
      },
      head: { title: 'RumaQ', description: 'Promo', canonicalPath: '/' },
      manifest: {},
    })

    expect(ssr.html).not.toContain('Dari Pantauanmu')
    expect(ssr.html).not.toContain('home-watchlist-heading')
    expect(ssr.html).not.toContain('Kelola favorit')
    expect(ssr.html).not.toContain('Buka Favorit')
  })

  it('handles /promos with null-category included in Semua, no-reference, member, multi-buy, quantity-cap, and no-filter-result reset', async () => {
    const { unmount } = await renderCatalogRoute('/promos?fixture=null-category')
    expect(await screen.findByText('365 Tisu Wajah Lembut')).toBeInTheDocument()
    expect(screen.getByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    expect(screen.queryByText('null')).not.toBeInTheDocument()
    unmount()

    // The shell owns global search now, so a no-result query arrives through the URL.
    await renderCatalogRoute('/promos?fixture=null-category&q=tidakadabarangini')
    expect(
      await screen.findByText(
        'Tidak ada promo untuk “tidakadabarangini”. Cek ejaannya atau coba kata kunci lain.'
      )
    ).toBeInTheDocument()

    // The query shows as a removable chip; removing it clears the filter.
    fireEvent.click(screen.getByRole('button', { name: 'Hapus filter tidakadabarangini' }))
    expect(await screen.findByText('365 Tisu Wajah Lembut')).toBeInTheDocument()
  })

  it('a q-only empty search shows the filter chip × as its only reset and clearing it restores results (#1049)', async () => {
    const { router } = await renderCatalogRoute(
      `/promos?fixture=null-category&region=${FIXTURE_REGION_JKT_ID}&q=tidakadabarangini`
    )
    expect(
      await screen.findByText(
        'Tidak ada promo untuk “tidakadabarangini”. Cek ejaannya atau coba kata kunci lain.'
      )
    ).toBeInTheDocument()
    // The chip × is the only reset here: the no-result panel drops its duplicate button.
    expect(
      screen.getAllByRole('button', { name: /^(Hapus filter|Hapus semua|Reset filter)/ })
    ).toHaveLength(1)
    const remove = screen.getByRole('button', { name: 'Hapus filter tidakadabarangini' })
    expect(screen.queryByRole('button', { name: 'Reset filter' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hapus semua' })).not.toBeInTheDocument()

    fireEvent.click(remove)
    expect(await screen.findByText('365 Tisu Wajah Lembut')).toBeInTheDocument()
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ region: FIXTURE_REGION_JKT_ID })
      expect(router.state.location.search).not.toHaveProperty('q')
    })
  })

  it('a store-only miss keeps the panel Reset filter button and clearing restores results (#1049)', async () => {
    const { router } = await renderCatalogRoute(
      `/promos?fixture=one&region=${FIXTURE_REGION_JKT_ID}&store=${FIXTURE_STORE_SBY_ID}`
    )
    expect(await screen.findByText('Tidak ada promo yang cocok')).toBeInTheDocument()
    // A store filter has no removable chip, so the panel button is the reset.
    expect(screen.queryByRole('button', { name: /^Hapus filter/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reset filter' }))
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ region: FIXTURE_REGION_JKT_ID })
      expect(router.state.location.search).not.toHaveProperty('store')
    })
  })

  it('a date-only empty search keeps the date chip × as its only reset and clearing it keeps the region (#1049)', async () => {
    const dateChipName = `Hapus filter ${formatWibDate('2026-12-20', 'id')}`
    const { router } = await renderCatalogRoute(
      `/promos?fixture=one&region=${FIXTURE_REGION_JKT_ID}&date=2026-12-20`
    )
    expect(
      await screen.findByText(
        /Tidak ada promo yang berlaku pada .* 20 Des 2026\. Promo berlaku 21 Nov – 16 Des 2026\./
      )
    ).toBeInTheDocument()
    // The date chip is the only filter-clearing control; no panel button or clear-all.
    expect(
      screen.getAllByRole('button', { name: /^(Hapus filter|Hapus semua|Reset filter)/ })
    ).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Reset filter' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hapus semua' })).not.toBeInTheDocument()
    const remove = screen.getByRole('button', { name: dateChipName })

    fireEvent.click(remove)
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ region: FIXTURE_REGION_JKT_ID })
      expect(router.state.location.search).not.toHaveProperty('date')
    })
  })

  it('a q+date empty search leaves removal to the chip bar — no duplicate panel reset (#1049)', async () => {
    const dateChipName = `Hapus filter ${formatWibDate('2026-12-20', 'id')}`
    const { router } = await renderCatalogRoute(
      `/promos?fixture=null-category&region=${FIXTURE_REGION_JKT_ID}&date=2026-12-20&q=tidakadabarangini`
    )
    expect(
      await screen.findByText(/Tidak ada promo untuk “tidakadabarangini” yang berlaku pada/)
    ).toBeInTheDocument()
    // The filter bar owns removal: two chip × buttons plus Hapus semua, and
    // the panel adds no duplicate Reset filter button.
    expect(screen.queryByRole('button', { name: 'Reset filter' })).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Hapus filter tidakadabarangini' })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: dateChipName })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus semua' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Hapus semua' }))
    expect(await screen.findByText('365 Tisu Wajah Lembut')).toBeInTheDocument()
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ region: FIXTURE_REGION_JKT_ID })
      expect(router.state.location.search).not.toHaveProperty('q')
      expect(router.state.location.search).not.toHaveProperty('date')
    })
    expect(screen.queryByRole('button', { name: 'Hapus semua' })).not.toBeInTheDocument()
  })

  it('renders no-reference, member, multi-buy, quantity-cap, and long fixtures cleanly on /promos', async () => {
    const { unmount } = await renderCatalogRoute('/promos?fixture=no-reference')
    expect(await screen.findByText('Topi Koki Beras Setra Ramos Premium')).toBeInTheDocument()
    expect(screen.queryByText(/-\d+%/)).not.toBeInTheDocument()
    unmount()

    const memberRender = await renderCatalogRoute('/promos?fixture=member')
    expect((await screen.findAllByText('Member')).length).toBeGreaterThanOrEqual(2)
    memberRender.unmount()

    const multiRender = await renderCatalogRoute('/promos?fixture=multi-buy')
    expect(await screen.findByText('Beli 2')).toBeInTheDocument()
    multiRender.unmount()

    const capRender = await renderCatalogRoute('/promos?fixture=quantity-cap')
    expect((await screen.findAllByText('Sania Minyak Goreng Pouch')).length).toBeGreaterThanOrEqual(
      1
    )
    // Quantity-limit detail left the tile (issue #1000); the product page owns it.
    expect(screen.queryByText('Maks 2 barang')).not.toBeInTheDocument()
    capRender.unmount()

    const longRender = await renderCatalogRoute('/promos?fixture=long')
    expect((await screen.findAllByText(/Rinso Molto Anti Noda/)).length).toBeGreaterThanOrEqual(12)
    longRender.unmount()
  })

  it('supports accessible DatePickerModal and Load more pagination on /promos', async () => {
    const one = getCatalogFixture('one')
    const baseOffers = one.offersByRegion[FIXTURE_REGION_JKT_ID]
    const page1 = {
      ...baseOffers,
      pageInfo: { hasMore: true, nextCursor: 'cursor-2', limit: 1 },
      meta: { ...baseOffers.meta, totalVerifiedInScope: 2 },
    }
    const page2 = {
      ...baseOffers,
      items: [OFFER_MEMBER_DUAL],
      pageInfo: { hasMore: false, nextCursor: null, limit: 1 },
      meta: { ...baseOffers.meta, totalVerifiedInScope: 2 },
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/v1/meta')) {
          return new Response(JSON.stringify(one.meta), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.includes('cursor=cursor-2')) {
          return new Response(JSON.stringify(page2), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response(JSON.stringify(page1), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      })
    )

    await renderCatalogRoute('/promos')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()

    const loadMore = screen.getByRole('button', { name: 'Muat lebih banyak' })
    // A1 action contract (owner decision 2026-12-27, ui-design refinement
    // 2027-01-01): the pagination control is a plain gold action CTA — no
    // hairline border — on the dark Promo canvas, never berry (selected-only).
    expect(loadMore).toHaveClass('a1-gold-cta', 'min-h-[44px]', 'min-w-[44px]', 'text-a1-espresso')
    expect(loadMore).not.toHaveClass('border-a1-wash-on-dark-strong')
    expect(loadMore).not.toHaveClass('bg-berry')
    expect(loadMore).not.toHaveClass('a1-berry-cta')
    fireEvent.click(loadMore)
    expect(await screen.findByText('Ultra Milk Susu UHT Full Cream')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Pilih tanggal' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Semua promo aktif' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('separates current, upcoming, and ended campaigns on /campaigns and enforces two-region filtering', async () => {
    const { unmount } = await renderCatalogRoute('/campaigns?fixture=partial-total')
    expect(await screen.findByRole('heading', { name: 'Aktif sekarang' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Akan datang' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Berakhir' })).toBeInTheDocument()
    unmount()

    const sbyRender = await renderCatalogRoute('/campaigns?fixture=two-region', {
      regionId: FIXTURE_REGION_SBY_ID,
    })
    expect(await screen.findByText('Katalog Mingguan Jawa Timur')).toBeInTheDocument()
    expect(screen.queryByText('Katalog Mingguan Superindo')).not.toBeInTheDocument()
    sbyRender.unmount()
  })

  it('hides the Brochures title, subtitle and scope visually on mobile only while keeping one accessible h1 (#1163)', async () => {
    const idRender = await renderCatalogRoute('/campaigns?fixture=partial-total')
    const heading = await screen.findByRole('heading', { level: 1, name: 'Brosur' })
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    const header = heading.closest('header') as HTMLElement
    // Owner review 2026-12-26: the whole header collapses below sm (same
    // pattern as the Promo tab), restored from sm up; the h1 stays in the
    // accessibility tree as the single page heading.
    expect(header).toHaveClass('sr-only', 'sm:not-sr-only', 'space-y-1.5')
    expect(heading).not.toHaveClass('sr-only', 'hidden')
    expect(heading).not.toHaveAttribute('aria-hidden')
    expect(heading).toHaveClass('text-a1-cream')

    const subtitle = within(header).getByText(
      'Telusuri brosur resmi beserta bukti halaman asli dan daftar produk terverifikasi.'
    )
    expect(subtitle).toBeInTheDocument()
    expect(subtitle).toHaveClass('text-sm', 'text-a1-cream-2', 'sm:mb-1.5')
    expect(subtitle).not.toHaveClass('hidden')
    expect(subtitle).not.toHaveAttribute('aria-hidden')

    const scopeLine = within(header).getByText(/Super Indo · /)
    expect(scopeLine).toBeInTheDocument()
    expect(scopeLine).toHaveClass('text-xs', 'font-semibold', 'text-a1-muted')
    expect(scopeLine).not.toHaveClass('sr-only')
    expect(document.querySelector('.a1-page-outer')).not.toBeNull()
    expect(document.querySelector('.a1-canvas')).not.toBeNull()
    idRender.unmount()

    const enRender = await renderCatalogRoute('/campaigns?fixture=partial-total', {
      locale: 'en',
    })
    const enHeading = await screen.findByRole('heading', {
      level: 1,
      name: 'Brochures',
    })
    const enHeader = enHeading.closest('header') as HTMLElement
    expect(enHeader).toHaveClass('sr-only', 'sm:not-sr-only')
    expect(enHeading).not.toHaveClass('sr-only')
    const enSubtitle = screen.getByText(
      'Explore official brochures with original page evidence and verified product lists.'
    )
    expect(enSubtitle).not.toHaveClass('sr-only', 'hidden')
    expect(enSubtitle).toHaveClass('text-a1-cream-2')
    enRender.unmount()
  })

  it('empty states never link to their own route: /campaigns drops the archive CTA, Home keeps it (#1049)', async () => {
    const campaignsRender = await renderCatalogRoute('/campaigns?fixture=empty')
    const campaignsHeading = await screen.findByText('Belum ada promo terverifikasi saat ini')
    const campaignsPanel = campaignsHeading.closest('section') as HTMLElement
    expect(campaignsPanel.querySelector('a[href^="/campaigns"]')).toBeNull()
    expect(
      within(campaignsPanel).queryByRole('link', { name: 'Lihat arsip brosur' })
    ).not.toBeInTheDocument()
    // Owner refinement 2027-01-01: the Favorit/Belanja CTAs are retired.
    expect(
      within(campaignsPanel).queryByRole('link', { name: 'Buka Favorit' })
    ).not.toBeInTheDocument()
    expect(
      within(campaignsPanel).queryByRole('link', { name: 'Buka Daftar Belanja' })
    ).not.toBeInTheDocument()
    campaignsRender.unmount()

    const homeRender = await renderCatalogRoute('/?fixture=empty')
    const homeHeading = await screen.findByText('Belum ada promo terverifikasi saat ini')
    const homePanel = homeHeading.closest('section') as HTMLElement
    // The archive link is now the empty state's single (gold) CTA.
    expect(within(homePanel).getByRole('link', { name: 'Lihat arsip brosur' })).toHaveAttribute(
      'href',
      '/campaigns?fixture=empty'
    )
    expect(within(homePanel).getByRole('link', { name: 'Lihat arsip brosur' })).toHaveClass(
      'a1-gold-cta'
    )
    expect(within(homePanel).queryByRole('link', { name: 'Buka Favorit' })).not.toBeInTheDocument()
    expect(
      within(homePanel).queryByRole('link', { name: 'Buka Daftar Belanja' })
    ).not.toBeInTheDocument()
    homeRender.unmount()
  })

  it('names the store short name and region once in the campaign header and card (#1068)', async () => {
    const base = getCatalogFixture('partial-total')
    const verboseStore = 'Superindo (Jabodetabek-Palembang)'
    const detail = {
      ...base.campaignDetail,
      campaign: {
        ...base.campaignDetail.campaign,
        storeName: verboseStore,
        retailerName: 'Superindo',
      },
    }
    const campaignId = detail.campaign.campaignId

    for (const locale of ['id', 'en'] as const) {
      const renderResult = await renderCatalogRoute(
        `/campaigns/${campaignId}?fixture=partial-total`,
        {
          locale,
          regionId: FIXTURE_REGION_JKT_ID,
          seedQueryClient: (qc) => {
            qc.setQueryData(publicMetaQueryKey(), base.meta)
            qc.setQueryData(publicCampaignQueryKey(campaignId, FIXTURE_REGION_JKT_ID), detail)
          },
        }
      )
      const header = (
        await screen.findByRole('heading', { level: 1, name: detail.campaign.title })
      ).closest('header') as HTMLElement
      expect(header).toHaveClass('a1-hero', 'p-5')
      expect(within(header).getAllByText('Super Indo')).toHaveLength(1)
      expect(within(header).getAllByText(/Jabodetabek-Palembang/)).toHaveLength(1)
      expect(within(header).queryByText(verboseStore)).not.toBeInTheDocument()
      expect(document.querySelector('.a1-page-outer')).not.toBeNull()
      expect(document.querySelector('.a1-canvas')).not.toBeNull()
      expect(screen.getByRole('tablist')).toHaveClass('a1-panel-dark')
      renderResult.unmount()
    }

    const one = getCatalogFixture('one')
    const verboseCampaign = {
      ...one.campaigns.items[0]!,
      storeName: verboseStore,
      retailerName: 'Superindo',
    }
    const campaignsRender = await renderCatalogRoute('/campaigns', {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), one.meta)
        qc.setQueryData(publicCampaignsQueryKey({ status: 'all' }), {
          ...one.campaigns,
          items: [verboseCampaign],
        })
      },
    })
    const card = await screen.findByRole('link', { name: /Katalog Mingguan Superindo/ })
    expect(within(card).getByText('Super Indo')).toBeInTheDocument()
    expect(within(card).queryByText(verboseStore)).not.toBeInTheDocument()
    campaignsRender.unmount()
  })

  it('renders /campaigns/:id upcoming/expired/stale/missing-image/withdrawn states and 404 screen', async () => {
    const upcomingRender = await renderCatalogRoute('/campaigns/c-up?fixture=upcoming')
    expect(await screen.findByText(/Brosur ini akan berlaku mulai/)).toBeInTheDocument()
    upcomingRender.unmount()

    const expiredRender = await renderCatalogRoute('/campaigns/c-exp?fixture=expired&view=products')
    // Owner refinement 2027-01-01: the ended note lives inside the hero and
    // the standalone banner is gone.
    expect(
      await screen.findByText(/Promo ini berakhir\. Ditampilkan sebagai arsip/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/Promo ini berakhir pada/)).not.toBeInTheDocument()
    expiredRender.unmount()

    const staleRender = await renderCatalogRoute('/campaigns/c-stale?fixture=stale&view=products')
    expect(await screen.findByText(/Data tidak lagi mutakhir/)).toBeInTheDocument()
    staleRender.unmount()

    const missingImgRender = await renderCatalogRoute(
      '/campaigns/c-img?fixture=missing-image&view=products'
    )
    // The brochure product tab renders the offer as an OfferTile; a missing product
    // image falls back to the package placeholder, never a broken <img>.
    expect(await screen.findByText('Bango Kecap Manis Refill')).toBeInTheDocument()
    const missingTiles = screen.getAllByTestId('offer-tile')
    expect(missingTiles.length).toBeGreaterThanOrEqual(1)
    expect(within(missingTiles[0]!).queryByRole('img')).not.toBeInTheDocument()
    // The official-source fallback lives in the Brochure tab; Products is the
    // default view and carries only the product list.
    fireEvent.click(screen.getByRole('tab', { name: 'Brosur' }))
    expect(
      (await screen.findAllByRole('link', { name: /Buka sumber resmi/i })).length
    ).toBeGreaterThanOrEqual(1)
    missingImgRender.unmount()

    const one = getCatalogFixture('one')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/v1/meta')) {
          return new Response(JSON.stringify(one.meta), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({ error: 'not_found' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        })
      })
    )
    const notFoundRender = await renderCatalogRoute(
      '/campaigns/01930000-0000-7000-8000-000000009999'
    )
    expect(await screen.findByText('Brosur tidak ditemukan')).toBeInTheDocument()
    notFoundRender.unmount()
  })

  it('supports keyboard ArrowLeft/ArrowRight navigation and zoom modal in BrochureViewer', () => {
    const onPageChange = vi.fn()
    const pages = [
      {
        pageId: 'p1',
        pageNo: 1,
        sha256Hex: 'a'.repeat(64),
        url: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        mimeType: 'image/svg+xml',
        sourceUrl: 'https://www.superindo.co.id/promosi',
        attribution: 'Superindo',
      },
      {
        pageId: 'p2',
        pageNo: 2,
        sha256Hex: 'b'.repeat(64),
        url: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        mimeType: 'image/svg+xml',
        sourceUrl: 'https://www.superindo.co.id/promosi',
        attribution: 'Superindo',
      },
    ]

    const { rerender } = render(
      <BrochureViewer
        campaignTitle="Katalog Mingguan"
        storeName="Superindo"
        retailerName="Superindo"
        pages={pages}
        officialSourceUrl="https://www.superindo.co.id/promosi"
        activePageNo={1}
        onPageChange={onPageChange}
      />
    )

    const viewer = screen.getByRole('region', { name: /Brosur asli/i })
    // Porcelain brochure section (owner refinement 2027-01-01).
    expect(viewer).toHaveClass('a1-panel')
    expect(viewer).not.toHaveClass('a1-panel-dark')
    fireEvent.keyDown(viewer, { key: 'ArrowRight' })
    expect(onPageChange).toHaveBeenCalledWith(2)

    rerender(
      <BrochureViewer
        campaignTitle="Katalog Mingguan"
        storeName="Superindo"
        retailerName="Superindo"
        pages={pages}
        officialSourceUrl="https://www.superindo.co.id/promosi"
        activePageNo={2}
        onPageChange={onPageChange}
      />
    )
    fireEvent.keyDown(viewer, { key: 'ArrowLeft' })
    expect(onPageChange).toHaveBeenCalledWith(1)

    // The toolbar (and its `Perbesar brosur` button) was retired; the viewer
    // opens fullscreen through the URL-backed `fullscreenRequested` prop.
    rerender(
      <BrochureViewer
        campaignTitle="Katalog Mingguan"
        storeName="Superindo"
        retailerName="Superindo"
        pages={pages}
        officialSourceUrl="https://www.superindo.co.id/promosi"
        activePageNo={2}
        onPageChange={onPageChange}
        fullscreenRequested
      />
    )
    const zoomDialog = screen.getByRole('dialog')
    expect(zoomDialog).toBeInTheDocument()
    expect(zoomDialog).toHaveAttribute('data-testid', 'brochure-fullscreen')
    expect(zoomDialog).toHaveClass('fixed', 'inset-0', 'z-[80]')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renders /products/:id with null category omitted, brochure link, withdrawn banner, and disabled add-to-shopping when non-current', async () => {
    const nullCatRender = await renderCatalogRoute('/products/p1?fixture=null-category')
    expect(await screen.findByText('Tisu Wajah Lembut')).toBeInTheDocument()
    expect(screen.queryByText('null')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Lihat brosur \(Halaman 1\)/i })).toBeInTheDocument()
    // No brand header on a product page: the top row is the back control, and the
    // first header in main is the identity card (owner refinement 2026-12-27).
    const main = document.querySelector('main#main-content') as HTMLElement
    expect(main.querySelector('header')).toHaveClass('a1-panel', 'text-ink')
    expect(main.querySelector('img[src="/logo-rumaq-v3.svg"]')).toBeNull()
    expect(within(main).queryByRole('link', { name: 'RumaQ' })).not.toBeInTheDocument()
    // A direct load has no page to go back to: the control links to Promo.
    const backLink = within(main).getByRole('link', { name: 'Promo' })
    expect(backLink).toHaveAttribute('href', '/promos?fixture=null-category')
    expect(backLink).toHaveClass('min-h-[44px]')
    nullCatRender.unmount()

    const withdrawnFixture = getCatalogFixture('expired')
    const withdrawnProduct = {
      ...withdrawnFixture.productDetail,
      status: 'withdrawn' as const,
    }
    await renderCatalogRoute(`/products/${withdrawnProduct.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), withdrawnFixture.meta)
        qc.setQueryData(publicProductQueryKey(withdrawnProduct.product.id), withdrawnProduct)
      },
    })
    expect(await screen.findByText(/Promo ini telah ditarik/)).toBeInTheDocument()
    // Owner refinement 2027-01-02: an offerless product drops the Belanja
    // button instead of disabling it — the banner explains why nothing can be
    // added — and both remaining actions match the active product's outline.
    expect(screen.queryByRole('button', { name: 'Belanja' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Favorit produk ini' })).toBeEnabled()
    expect(screen.getByRole('link', { name: 'Lihat promo aktif lainnya' })).toHaveClass(
      'a1-outline-cta-light'
    )
  })

  it('localises the product-detail category chip in id and en (#1086)', async () => {
    const base = getCatalogFixture('one')
    const seed = (qc: ReturnType<typeof createWebQueryClient>) => {
      qc.setQueryData(publicMetaQueryKey(), base.meta)
      qc.setQueryData(publicProductQueryKey(OFFER_SANIA.product.id), base.productDetail)
    }

    const idRender = await renderCatalogRoute(`/products/${OFFER_SANIA.product.id}`, {
      seedQueryClient: seed,
    })
    const idHeading = await screen.findByRole('heading', { level: 1 })
    const idHeader = idHeading.closest('header') as HTMLElement
    const categoryChip = within(idHeader).getByText('Minyak Goreng')
    const descriptor = within(idHeader).getByText('2 L · Pouch')
    expect(categoryChip).toBeInTheDocument()
    // Descriptor first, then the category chip on its own line below it.
    expect(categoryChip.parentElement).toBe(descriptor.parentElement)
    expect(categoryChip.parentElement).toHaveClass('mt-1.5', 'flex', 'flex-col', 'items-start')
    expect(
      descriptor.compareDocumentPosition(categoryChip) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    idRender.unmount()

    const enRender = await renderCatalogRoute(`/products/${OFFER_SANIA.product.id}`, {
      locale: 'en',
      seedQueryClient: seed,
    })
    const enHeading = await screen.findByRole('heading', { level: 1 })
    const enHeader = enHeading.closest('header') as HTMLElement
    expect(within(enHeader).getByText('Cooking Oil')).toBeInTheDocument()
    expect(within(enHeader).queryByText('Minyak Goreng')).not.toBeInTheDocument()
    enRender.unmount()
  })

  it('renders one h1 with the brand and no duplicate brand line for a brand-only product (#1070 B1)', async () => {
    const base = getCatalogFixture('one')
    const brandOnlyOffer = {
      ...OFFER_SANIA,
      product: {
        ...OFFER_SANIA.product,
        brand: 'Sania',
        name: 'Sania',
      },
    }
    const brandOnlyDetail = {
      ...base.productDetail,
      product: brandOnlyOffer.product,
      currentOffers: [brandOnlyOffer],
    }
    await renderCatalogRoute(`/products/${brandOnlyOffer.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicProductQueryKey(brandOnlyOffer.product.id), brandOnlyDetail)
      },
    })

    // Every page has exactly one h1; a brand-only product uses the brand as the h1
    // instead of rendering the brand twice or losing the heading (#1070 B1).
    const headings = await screen.findAllByRole('heading', { level: 1 })
    expect(headings).toHaveLength(1)
    expect(headings[0]).toHaveTextContent('Sania')
    const identityHeader = headings[0]?.closest('header')
    expect(identityHeader).not.toBeNull()
    expect(within(identityHeader as HTMLElement).getAllByText('Sania')).toHaveLength(1)
    expect(
      within(identityHeader as HTMLElement).queryByRole('button', { name: 'Favorit produk ini' })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Favorit produk ini' })).toBeInTheDocument()
  })

  it('renders a clean product h1 and descriptor for live names with raw pck codes (#1081)', async () => {
    const base = getCatalogFixture('one')
    const cases = [
      {
        brand: null,
        name: 'ikan shisamo pck',
        sizeLabel: '150GR',
        packLabel: 'pck',
        expectedHeading: 'Ikan Shisamo',
        expectedDescriptor: '150 g',
      },
      {
        brand: 'Mama Koko',
        name: 'santan pck',
        sizeLabel: '65ML',
        packLabel: 'pck',
        expectedHeading: 'Santan',
        expectedDescriptor: '65 ml',
      },
      {
        brand: 'Just Fry',
        name: 'french fries pck',
        sizeLabel: '900GR',
        packLabel: 'pck',
        expectedHeading: 'French Fries',
        expectedDescriptor: '900 g',
      },
      {
        brand: 'Bap',
        name: 'sirloin steak pck',
        sizeLabel: '200GR',
        packLabel: 'pck',
        expectedHeading: 'Sirloin Steak',
        expectedDescriptor: '200 g',
      },
    ]
    for (const item of cases) {
      const product = {
        ...OFFER_SANIA.product,
        brand: item.brand,
        name: item.name,
        sizeLabel: item.sizeLabel,
        packLabel: item.packLabel,
      }
      const offer = { ...OFFER_SANIA, product }
      const detail = {
        ...base.productDetail,
        product,
        currentOffers: [offer],
      }
      const rendered = await renderCatalogRoute(`/products/${product.id}`, {
        seedQueryClient: (qc) => {
          qc.setQueryData(publicMetaQueryKey(), base.meta)
          qc.setQueryData(publicProductQueryKey(product.id), detail)
        },
      })
      const headings = await screen.findAllByRole('heading', { level: 1 })
      expect(headings).toHaveLength(1)
      expect(headings[0]).toHaveTextContent(item.expectedHeading)
      const identityHeader = headings[0]?.closest('header') as HTMLElement
      expect(identityHeader).not.toBeNull()
      if (item.brand) {
        expect(within(identityHeader).getByText(item.brand)).toBeInTheDocument()
      }
      expect(within(identityHeader).getByText(item.expectedDescriptor)).toBeInTheDocument()
      expect(identityHeader.textContent).not.toMatch(/\bpck\b/i)
      expect(rendered.container.textContent).not.toMatch(/\bpck\b/i)
      rendered.unmount()
    }
  })

  it('renders the 12px placeholder caption and flips the watch icon button name with state', async () => {
    const base = getCatalogFixture('one')
    // A product with no packshot, brochure tile or illustrative image (Sania has a
    // fixture demo photo, which the hero now shows like the card does).
    const imagelessDetail = {
      ...base.productDetail,
      product: OFFER_MULTI_BUY.product,
      currentOffers: [OFFER_MULTI_BUY],
      lastKnownValidUntilInclusive: OFFER_MULTI_BUY.validUntilInclusive,
    }
    await renderCatalogRoute(`/products/${OFFER_MULTI_BUY.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicProductQueryKey(OFFER_MULTI_BUY.product.id), imagelessDetail)
      },
    })

    const caption = await screen.findByText('Gambar tidak tersedia')
    expect(caption).toHaveClass('text-xs')
    expect(caption.closest('header')?.querySelector('img')).toBeNull()

    // A1 dark product detail stage + porcelain identity card (#1163).
    expect(document.querySelector('.a1-page-outer')).not.toBeNull()
    expect(document.querySelector('.a1-canvas')).not.toBeNull()
    const identityHeader = screen
      .getByRole('heading', { level: 1 })
      .closest('header') as HTMLElement
    expect(identityHeader).toHaveClass('a1-panel', 'text-ink')

    // Belanja and Favorit share one 50/50 row outside the identity card, with
    // the same 48px quiet outline format (owner refinement 2027-01-01: this
    // page carries no gold — only a selected state turns berry).
    const addButton = screen.getByRole('button', { name: 'Belanja' })
    const watchButton = screen.getByRole('button', { name: 'Favorit produk ini' })
    expect(watchButton).toHaveAttribute('aria-pressed', 'false')
    expect(addButton).toHaveTextContent('Belanja')
    expect(watchButton).toHaveTextContent('Favorit')
    for (const className of [
      'min-h-[48px]',
      'rounded-xl',
      'gap-1.5',
      'px-3',
      'text-sm',
      'font-bold',
      'a1-outline-cta-light',
    ]) {
      expect(addButton).toHaveClass(className)
      expect(watchButton).toHaveClass(className)
    }
    expect(addButton.querySelector('svg.lucide-shopping-basket')).not.toBeNull()
    expect(watchButton.querySelector('svg.lucide-heart')).not.toBeNull()
    expect(watchButton.parentElement).toBe(addButton.parentElement)
    expect(watchButton.parentElement).toHaveClass('mt-3', 'grid', 'grid-cols-2', 'gap-2')
    expect(identityHeader).not.toContainElement(watchButton)
    expect(watchButton.querySelector('svg.lucide-bookmark')).toBeNull()

    fireEvent.click(watchButton)
    const watchedButton = await screen.findByRole('button', { name: 'Produk favorit' })
    expect(watchedButton).toHaveAttribute('aria-pressed', 'true')
    expect(watchedButton).toHaveTextContent('Favorit')
    expect(watchedButton).toHaveClass('a1-berry-cta', 'text-white')
    expect(watchedButton).not.toHaveClass('a1-gold-cta')
    expect(watchedButton.querySelector('svg')).toHaveClass('lucide-heart', 'fill-current')

    // Both active states use the berry selected CTA side by side.
    fireEvent.click(addButton)
    const inShoppingButton = await screen.findByRole('button', { name: 'Di Belanja' })
    expect(inShoppingButton).toHaveClass('a1-berry-cta', 'text-white')
    expect(inShoppingButton).not.toHaveClass('a1-gold-cta')
    expect(await screen.findByRole('button', { name: 'Produk favorit' })).toHaveClass(
      'a1-berry-cta',
      'text-white'
    )
  })

  it('shows no store chooser or offers heading for one offer and keeps the quantity-limit chip beside the price', async () => {
    const base = getCatalogFixture('one')
    await renderCatalogRoute(`/products/${OFFER_SANIA.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicProductQueryKey(OFFER_SANIA.product.id), base.productDetail)
      },
    })

    const priceSection = await screen.findByTestId('product-price-section')
    expect(within(priceSection).getByText('Maks 2 barang')).toBeInTheDocument()
    // #1317: the printed-basis note is retired from every public surface.
    expect(within(priceSection).queryByText('Harga tertera di brosur')).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Pilih toko' })).not.toBeInTheDocument()
    expect(screen.queryByText('Pilih toko')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Promo Terverifikasi Saat Ini' })
    ).not.toBeInTheDocument()
  })

  it('shows Pilih toko for two offers with the cheapest selected and swaps the price on tap', async () => {
    const base = getCatalogFixture('one')
    const indomaretOffer = {
      ...OFFER_SANIA_INDOMARET,
      retailerSlug: 'indomaret',
      retailerName: 'Indomaret',
    }
    const twoOfferDetail = {
      ...base.productDetail,
      product: OFFER_SANIA.product,
      currentOffers: [OFFER_SANIA, indomaretOffer],
      meta: { ...base.productDetail.meta, enabledPublicStoreCount: 2 },
    }
    await renderCatalogRoute(`/products/${OFFER_SANIA.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), { ...base.meta, enabledPublicStoreCount: 2 })
        qc.setQueryData(publicProductQueryKey(OFFER_SANIA.product.id), twoOfferDetail)
      },
    })

    const chooser = await screen.findByRole('group', { name: 'Pilih toko' })
    const indomaret = within(chooser).getByRole('button', { name: 'Indomaret' })
    const superindo = within(chooser).getByRole('button', { name: 'Super Indo' })
    expect(indomaret).toHaveClass('min-h-[44px]')
    expect(superindo).toHaveClass('min-h-[44px]')
    expect(indomaret).toHaveAttribute('aria-pressed', 'true')
    expect(superindo).toHaveAttribute('aria-pressed', 'false')

    const priceSection = screen.getByTestId('product-price-section')
    expect(priceSection).toHaveTextContent('Rp 33.900')
    // Store badge in the Home "Brosur Aktif" style, with "Termurah" as its own
    // emerald pill (owner refinement 2026-12-27).
    const cheapestBadgeLabel = within(priceSection).getAllByText('Indomaret')[1]
    expect(cheapestBadgeLabel).toHaveClass('min-w-0', 'whitespace-nowrap')
    expect(cheapestBadgeLabel).not.toHaveClass('truncate')
    expect(cheapestBadgeLabel?.parentElement).toHaveClass(
      'rounded-full',
      'border-a1-gold-line-mid',
      'bg-surface-2',
      'font-bold',
      'text-ink-2'
    )
    expect(within(priceSection).getByText('Termurah')).toHaveClass(
      'rounded-full',
      'bg-emerald-soft',
      'text-emerald-ink'
    )
    expect(within(priceSection).queryByText('Indomaret · Termurah')).not.toBeInTheDocument()

    fireEvent.click(superindo)

    expect(superindo).toHaveAttribute('aria-pressed', 'true')
    expect(indomaret).toHaveAttribute('aria-pressed', 'false')
    expect(priceSection).toHaveTextContent('Rp 34.900')
    expect(priceSection).not.toHaveTextContent('Rp 33.900')
    expect(within(priceSection).queryByText('Termurah')).not.toBeInTheDocument()
    const superindoBadgeLabel = within(priceSection).getAllByText('Super Indo')[1]
    expect(superindoBadgeLabel?.parentElement).toHaveClass('rounded-full', 'bg-surface-2')
  })

  it('gives product-detail secondary links 44px hit areas with a 12px text floor and keeps one brochure link (#1038)', async () => {
    const base = getCatalogFixture('one')
    await renderCatalogRoute(`/products/${OFFER_SANIA.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicProductQueryKey(OFFER_SANIA.product.id), base.productDetail)
      },
    })

    const brochureLink = await screen.findByRole('link', { name: /Lihat brosur \(Halaman 1\)/i })
    expect(brochureLink).toHaveClass('min-h-[44px]')
    // One brochure link only: the campaign-title link duplicated the brochure
    // destination and the official source page changes with each active
    // brochure, so both were removed from the product page (owner refinement
    // 2026-12-27).
    expect(
      screen.queryByRole('link', { name: 'Katalog Mingguan Superindo' })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Buka sumber resmi/i })).not.toBeInTheDocument()

    const reportButton = screen.getByTestId(`report-offer-button-${OFFER_SANIA.offerId}`)
    expect(reportButton).toHaveClass('min-h-[44px]', 'text-xs', 'font-extrabold', 'text-berry-deep')
    // Report sits inside the brochure-proof panel, directly under Lihat brosur.
    expect(reportButton.parentElement).toBe(brochureLink.parentElement)
    expect(reportButton.parentElement).toHaveClass('flex-col', 'items-start')
    expect(reportButton).toHaveClass('-mt-3')
    expect(
      brochureLink.compareDocumentPosition(reportButton) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    const main = document.querySelector('main#main-content') as HTMLElement
    expect(within(main).getAllByRole('link', { name: /brosur/i })).toHaveLength(1)

    // Nothing on the public product page drops below the 12px type floor.
    assertNoSub12pxText(document.querySelector<HTMLElement>('main#main-content'))
  })

  it('links the product brochure proof to the offer evidence page with its bbox in id and en (#1119)', async () => {
    const base = getCatalogFixture('one')
    const page5Offer = {
      ...OFFER_SANIA,
      evidence: [
        {
          ...OFFER_SANIA.evidence[0],
          sha256Hex: 'b34c57d5b3999a9e37bfbc6b9f9be50175c2a53286ba38f96defebdcf0e55916',
          bbox: [0.008, 0.298, 0.212, 0.427] as [number, number, number, number],
          pageNo: 5,
        },
      ],
    }
    const detail = { ...base.productDetail, currentOffers: [page5Offer] }
    const seed = (qc: ReturnType<typeof createWebQueryClient>) => {
      qc.setQueryData(publicMetaQueryKey(), base.meta)
      qc.setQueryData(publicProductQueryKey(page5Offer.product.id), detail)
    }

    const idView = await renderCatalogRoute(`/products/${page5Offer.product.id}`, {
      seedQueryClient: seed,
    })
    const idLink = await screen.findByRole('link', { name: /Lihat brosur \(Halaman 5\)/i })
    const idUrl = new URL(idLink.getAttribute('href') ?? '', 'http://localhost')
    expect(idUrl.pathname).toBe(`/campaigns/${page5Offer.campaignId}`)
    expect(idUrl.searchParams.get('view')).toBe('brochure')
    expect(idUrl.searchParams.get('page')).toBe('5')
    expect(idUrl.searchParams.get('bbox')).toBe('0.008,0.298,0.212,0.427')
    idView.unmount()

    const enView = await renderCatalogRoute(`/products/${page5Offer.product.id}`, {
      locale: 'en',
      seedQueryClient: seed,
    })
    const enLink = await screen.findByRole('link', { name: /View brochure \(Page 5\)/i })
    expect(
      new URL(enLink.getAttribute('href') ?? '', 'http://localhost').searchParams.get('page')
    ).toBe('5')
    enView.unmount()
  })

  it('falls back to brochure page 1 when evidence pageNo is missing or invalid, including empty evidence (#1119)', async () => {
    const base = getCatalogFixture('one')
    const cases: Array<{ name: string; evidence: PublicOfferDto['evidence'] }> = [
      {
        name: 'missing',
        evidence: [{ ...OFFER_SANIA.evidence[0], pageNo: null, bbox: [0.1, 0.2, 0.5, 0.6] }],
      },
      { name: 'zero', evidence: [{ ...OFFER_SANIA.evidence[0], pageNo: 0 }] },
      { name: 'negative', evidence: [{ ...OFFER_SANIA.evidence[0], pageNo: -1 }] },
      { name: 'nan', evidence: [{ ...OFFER_SANIA.evidence[0], pageNo: Number.NaN }] },
      { name: 'empty', evidence: [] },
    ]

    for (const item of cases) {
      const offer = { ...OFFER_SANIA, evidence: item.evidence }
      const detail = { ...base.productDetail, currentOffers: [offer] }
      const view = await renderCatalogRoute(`/products/${offer.product.id}`, {
        seedQueryClient: (qc) => {
          qc.setQueryData(publicMetaQueryKey(), base.meta)
          qc.setQueryData(publicProductQueryKey(offer.product.id), detail)
        },
      })
      const link = await screen.findByRole('link', { name: /Lihat brosur \(Halaman 1\)/i })
      const parsed = new URL(link.getAttribute('href') ?? '', 'http://localhost')
      expect(parsed.searchParams.get('view')).toBe('brochure')
      expect(parsed.searchParams.get('page')).toBe('1')
      if (item.name === 'missing') {
        expect(parsed.searchParams.get('bbox')).toBe('0.1,0.2,0.5,0.6')
      } else {
        expect(parsed.searchParams.get('bbox')).toBeNull()
      }
      view.unmount()
    }
  })

  it('uses the page-scoped evidence row for the brochure link when multiple rows exist (#1119)', async () => {
    const base = getCatalogFixture('one')
    const pageScopedBbox: [number, number, number, number] = [0.2, 0.3, 0.4, 0.5]
    const multiOffer = {
      ...OFFER_SANIA,
      evidence: [
        {
          ...OFFER_SANIA.evidence[0],
          url: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"></svg>',
          bbox: null,
          tileUrl: null,
          pageNo: null,
        },
        {
          ...OFFER_SANIA.evidence[0],
          sha256Hex: 'd6'.padStart(64, '0'),
          bbox: pageScopedBbox,
          tileUrl: 'data:image/svg+xml;utf8,<svg data-tile="multi"></svg>',
          pageNo: 6,
        },
      ],
    }
    const detail = { ...base.productDetail, currentOffers: [multiOffer] }
    await renderCatalogRoute(`/products/${multiOffer.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicProductQueryKey(multiOffer.product.id), detail)
      },
    })

    const link = await screen.findByRole('link', { name: /Lihat brosur \(Halaman 6\)/i })
    const parsed = new URL(link.getAttribute('href') ?? '', 'http://localhost')
    expect(parsed.searchParams.get('page')).toBe('6')
    expect(parsed.searchParams.get('bbox')).toBe('0.2,0.3,0.4,0.5')
    const proofTile = screen.getByRole('button', { name: 'Bukti brosur' })
    expect(within(proofTile).getByRole('img')).toHaveAttribute(
      'src',
      multiOffer.evidence[1].tileUrl
    )
  })

  it('derives the proof tile, crop fallback and zoom dialog from the page-scoped evidence row (#1192)', async () => {
    const base = getCatalogFixture('one')
    const firstBbox: [number, number, number, number] = [0.1, 0.2, 0.3, 0.4]
    const pageBbox: [number, number, number, number] = [0.2, 0.3, 0.4, 0.5]
    const multiOffer = {
      ...OFFER_SANIA,
      evidence: [
        {
          ...OFFER_SANIA.evidence[0],
          url: 'data:image/svg+xml;utf8,<svg data-row="first"></svg>',
          bbox: firstBbox,
          tileUrl: 'data:image/svg+xml;utf8,<svg data-tile="first"></svg>',
          pageNo: null,
        },
        {
          ...OFFER_SANIA.evidence[0],
          sha256Hex: 'd7'.padStart(64, '0'),
          url: 'data:image/svg+xml;utf8,<svg data-row="page"></svg>',
          bbox: pageBbox,
          tileUrl: 'data:image/svg+xml;utf8,<svg data-tile="page"></svg>',
          pageNo: 6,
        },
      ],
    }
    const detail = { ...base.productDetail, currentOffers: [multiOffer] }
    await renderCatalogRoute(`/products/${multiOffer.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicProductQueryKey(multiOffer.product.id), detail)
      },
    })

    const link = await screen.findByRole('link', { name: /Lihat brosur \(Halaman 6\)/i })
    const parsed = new URL(link.getAttribute('href') ?? '', 'http://localhost')
    expect(parsed.searchParams.get('page')).toBe('6')
    expect(parsed.searchParams.get('bbox')).toBe('0.2,0.3,0.4,0.5')

    const proofButton = screen.getByRole('button', { name: 'Bukti brosur' })
    const proofTile = within(proofButton).getByRole('img')
    expect(proofTile).toHaveAttribute('src', multiOffer.evidence[1].tileUrl)

    // A failing proof tile falls back to the page-scoped row's URL + bbox.
    fireEvent.error(proofTile)
    const crop = await screen.findByTestId(`offer-crop-preview-${multiOffer.offerId}`)
    expect(within(crop).getByRole('img')).toHaveAttribute('src', multiOffer.evidence[1].url)

    // The zoom dialog shows the same page-scoped crop.
    fireEvent.click(screen.getByRole('button', { name: 'Bukti brosur' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('img')).toHaveAttribute('src', multiOffer.evidence[1].url)
  })

  it('adds a secondary Choose list control on Product Detail when the account has multiple lists', async () => {
    const base = getCatalogFixture('one')
    const defaultListId = 'pd-list-default'
    const weeklyListId = 'pd-list-weekly'
    const lists: AccountListsDto['lists'] = [
      {
        id: defaultListId,
        name: 'Belanja',
        isDefault: true,
        source: 'manual',
        version: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        items: [
          {
            id: 'pd-item-1',
            listId: defaultListId,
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
          },
        ],
      },
      {
        id: weeklyListId,
        name: 'Mingguan',
        isDefault: false,
        source: 'manual',
        version: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
        items: [],
      },
    ]

    await renderCatalogRoute(`/products/${OFFER_SANIA.product.id}`, {
      regionId: FIXTURE_REGION_JKT_ID,
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(
          publicProductQueryKey(OFFER_SANIA.product.id, FIXTURE_REGION_JKT_ID),
          base.productDetail
        )
        qc.setQueryData(accountMeQueryKey, {
          user_id: '01930000-0000-7000-8000-000000000098',
          email: 'product-lists@example.com',
          roles: ['member'],
        })
        qc.setQueryData(accountListsQueryKey(FIXTURE_REGION_JKT_ID), { lists })
      },
    })

    await screen.findByTestId('product-price-section')
    expect(screen.getByRole('button', { name: 'Di Belanja' })).toBeInTheDocument()
    const chooseList = screen.getByRole('button', { name: 'Pilih daftar' })
    expect(chooseList).toHaveClass('a1-secondary-cta', 'min-h-[44px]')

    fireEvent.click(chooseList)
    const dialog = await screen.findByRole('dialog', { name: 'Pilih daftar' })
    expect(within(dialog).getByRole('button', { name: /Belanja/ })).toHaveTextContent('Sekarang')
    expect(within(dialog).getByRole('button', { name: /Mingguan/ })).toHaveTextContent('0 barang')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Batal' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('docks the sticky bar only after the price sentinel scrolls out of view', async () => {
    const base = getCatalogFixture('one')
    await renderCatalogRoute(`/products/${OFFER_SANIA.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicProductQueryKey(OFFER_SANIA.product.id), base.productDetail)
      },
    })

    await screen.findByTestId('product-price-section')
    expect(screen.queryByTestId('product-sticky-bar')).not.toBeInTheDocument()
    const observer = IntersectionObserverStub.instances.at(-1)
    expect(observer).toBeDefined()

    act(() => observer?.emit(true, 20))
    expect(screen.queryByTestId('product-sticky-bar')).not.toBeInTheDocument()

    act(() => observer?.emit(false, -20))
    const stickyBar = await screen.findByTestId('product-sticky-bar')
    expect(stickyBar).toHaveTextContent('Rp 34.900')
    // Porcelain A1 sticky bar: panel surface with gold hairline, berry-deep
    // price consistent with the product card (owner refinement 2026-12-29)
    // and a gold action CTA by default (selected state switches to berry + white).
    expect(stickyBar).toHaveClass('a1-panel', 'border-x-0', 'border-b-0')
    expect(stickyBar).not.toHaveClass('bg-a1-espresso/95')
    const stickyPrice = stickyBar.querySelector('span.sr-only')?.parentElement
    expect(stickyPrice).toHaveClass('text-berry-deep')
    expect(stickyPrice).not.toHaveClass('text-a1-gold-hi')
    const stickyAdd = within(stickyBar).getByRole('button', { name: 'Belanja' })
    expect(stickyAdd).toHaveAttribute('aria-pressed', 'false')
    // Owner refinement 2027-01-01: the product page carries no gold — the
    // sticky add defaults to the quiet porcelain outline.
    expect(stickyAdd).toHaveClass('a1-outline-cta-light')
    // The page's bottom padding grows by the bar's height while it is docked.
    const root = stickyBar.parentElement
    expect(root).toHaveClass('pb-14')

    fireEvent.click(stickyAdd)
    const stickySelected = await within(stickyBar).findByRole('button', { name: 'Di Belanja' })
    expect(stickySelected).toHaveAttribute('aria-pressed', 'true')
    expect(stickySelected).toHaveClass('a1-berry-cta', 'text-white')
    expect(stickySelected).not.toHaveClass('a1-gold-cta')

    act(() => observer?.emit(true, 20))
    expect(screen.queryByTestId('product-sticky-bar')).not.toBeInTheDocument()
    expect(root).not.toHaveClass('pb-14')
  })

  it('docks the sticky bar on scroll when the sentinel can never leave the top edge (#1085)', async () => {
    // 390×640 geometry: 715px document in a 640px viewport (75px scrollable),
    // with the price-block sentinel 268px down, so the observer can never report
    // it out above the top edge.
    const scrollHeightSpy = vi
      .spyOn(document.documentElement, 'scrollHeight', 'get')
      .mockReturnValue(715)
    const clientHeightSpy = vi
      .spyOn(document.documentElement, 'clientHeight', 'get')
      .mockReturnValue(640)
    let scrollY = 0
    const scrollYSpy = vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY)
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 268,
      top: 268,
      left: 0,
      right: 0,
      bottom: 268,
      width: 0,
      height: 0,
      toJSON: () => ({}),
    } as DOMRect)
    try {
      const base = getCatalogFixture('one')
      await renderCatalogRoute(`/products/${OFFER_SANIA.product.id}`, {
        seedQueryClient: (qc) => {
          qc.setQueryData(publicMetaQueryKey(), base.meta)
          qc.setQueryData(publicProductQueryKey(OFFER_SANIA.product.id), base.productDetail)
        },
      })

      await screen.findByTestId('product-price-section')
      expect(IntersectionObserverStub.instances).toHaveLength(0)
      expect(screen.queryByTestId('product-sticky-bar')).not.toBeInTheDocument()

      scrollY = 75
      act(() => {
        window.dispatchEvent(new Event('scroll'))
      })
      const stickyBar = await screen.findByTestId('product-sticky-bar')
      const stickyAdd = within(stickyBar).getByRole('button', { name: 'Belanja' })
      expect(stickyAdd).toHaveClass('min-h-[44px]')
      expect(stickyBar.parentElement).toHaveClass('pb-14')

      scrollY = 0
      act(() => {
        window.dispatchEvent(new Event('scroll'))
      })
      expect(screen.queryByTestId('product-sticky-bar')).not.toBeInTheDocument()
      expect(screen.getByTestId('product-price-section').parentElement).not.toHaveClass('pb-14')
    } finally {
      scrollHeightSpy.mockRestore()
      clientHeightSpy.mockRestore()
      scrollYSpy.mockRestore()
      rectSpy.mockRestore()
    }
  })

  it('re-evaluates the sticky trigger when the viewport is resized after mount (#1085)', async () => {
    let scrollHeight = 844
    let clientHeight = 844
    let scrollY = 0
    const scrollHeightSpy = vi
      .spyOn(document.documentElement, 'scrollHeight', 'get')
      .mockImplementation(() => scrollHeight)
    const clientHeightSpy = vi
      .spyOn(document.documentElement, 'clientHeight', 'get')
      .mockImplementation(() => clientHeight)
    const scrollYSpy = vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY)
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 268,
      top: 268,
      left: 0,
      right: 0,
      bottom: 268,
      width: 0,
      height: 0,
      toJSON: () => ({}),
    } as DOMRect)
    try {
      const base = getCatalogFixture('one')
      await renderCatalogRoute(`/products/${OFFER_SANIA.product.id}`, {
        seedQueryClient: (qc) => {
          qc.setQueryData(publicMetaQueryKey(), base.meta)
          qc.setQueryData(publicProductQueryKey(OFFER_SANIA.product.id), base.productDetail)
        },
      })

      await screen.findByTestId('product-price-section')
      // Loaded at 390×844: the document fits (maxScroll 0), so the observer
      // attaches and no bar is shown.
      const fittingObserver = IntersectionObserverStub.instances.at(-1)
      expect(fittingObserver).toBeDefined()
      act(() => fittingObserver?.emit(true, 268))
      expect(screen.queryByTestId('product-sticky-bar')).not.toBeInTheDocument()

      // Resized to 390×640: 75px scrollable with the sentinel at 268px, so the
      // trigger swaps from the observer to the scroll fallback.
      scrollHeight = 715
      clientHeight = 640
      act(() => {
        window.dispatchEvent(new Event('resize'))
      })
      scrollY = 75
      act(() => {
        window.dispatchEvent(new Event('scroll'))
      })
      const stickyBar = await screen.findByTestId('product-sticky-bar')
      expect(stickyBar.parentElement).toHaveClass('pb-14')
      expect(IntersectionObserverStub.instances).toHaveLength(1)

      // Resized back to a fitting viewport: the scroll listener detaches and a
      // fresh observer governs again, hiding the bar while the sentinel is visible.
      scrollHeight = 844
      clientHeight = 844
      scrollY = 0
      act(() => {
        window.dispatchEvent(new Event('resize'))
      })
      const resizedObserver = IntersectionObserverStub.instances.at(-1)
      expect(resizedObserver).not.toBe(fittingObserver)
      act(() => resizedObserver?.emit(true, 268))
      expect(screen.queryByTestId('product-sticky-bar')).not.toBeInTheDocument()

      // The short-page scroll listener was removed: a scroll event with the
      // short geometry restored cannot resurrect the bar through it.
      scrollHeight = 715
      clientHeight = 640
      scrollY = 75
      act(() => {
        window.dispatchEvent(new Event('scroll'))
      })
      expect(screen.queryByTestId('product-sticky-bar')).not.toBeInTheDocument()
    } finally {
      scrollHeightSpy.mockRestore()
      clientHeightSpy.mockRestore()
      scrollYSpy.mockRestore()
      rectSpy.mockRestore()
    }
  })

  it('never renders the sticky bar for an inactive offer', async () => {
    const base = getCatalogFixture('one')
    const withdrawnDetail = { ...base.productDetail, status: 'withdrawn' as const }
    await renderCatalogRoute(`/products/${OFFER_SANIA.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicProductQueryKey(OFFER_SANIA.product.id), withdrawnDetail)
      },
    })

    await screen.findByTestId('product-price-section')
    expect(IntersectionObserverStub.instances).toHaveLength(0)
    expect(screen.queryByTestId('product-sticky-bar')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Belanja' })).toBeDisabled()
    // Owner refinement 2027-01-01: the withdrawn StatusBanner is the single
    // inactive warning; the duplicated add-disabled note is gone.
    expect(
      screen.queryByText('Promo tidak aktif (tidak dapat ditambahkan ke Belanja)')
    ).not.toBeInTheDocument()
  })

  it('renders distinct offline, error-500, and error-429 states across public routes', async () => {
    const offlineRender = await renderCatalogRoute('/?fixture=offline')
    const offlineText = await screen.findByText('Kamu sedang offline')
    expect(offlineText.closest('section')).toHaveClass('a1-focus-light', 'bg-warn-soft')
    offlineRender.unmount()

    const err500Render = await renderCatalogRoute('/promos?fixture=error')
    const errorText = await screen.findByText('Server sedang mengalami gangguan')
    expect(errorText.closest('section')).toHaveClass('a1-focus-light', 'bg-danger-soft')
    err500Render.unmount()

    const err429Render = await renderCatalogRoute('/campaigns?fixture=error-429')
    expect(await screen.findByText('Terlalu banyak permintaan')).toBeInTheDocument()
    expect(screen.getByText(/30 detik/)).toBeInTheDocument()
    err429Render.unmount()
  })

  it('renders /privacy and /credits in both id and en', async () => {
    const privacyId = await renderCatalogRoute('/privacy', { locale: 'id' })
    expect(await screen.findByText('Kebijakan Privasi & Transparansi Data')).toBeInTheDocument()
    privacyId.unmount()

    const privacyEn = await renderCatalogRoute('/privacy', { locale: 'en' })
    expect(await screen.findByText('Privacy & Data Transparency')).toBeInTheDocument()
    privacyEn.unmount()

    const creditsId = await renderCatalogRoute('/credits', { locale: 'id' })
    expect(await screen.findByText('Kredit & Atribusi')).toBeInTheDocument()
    creditsId.unmount()

    const creditsEn = await renderCatalogRoute('/credits', { locale: 'en' })
    expect(await screen.findByText('Credits & Attribution')).toBeInTheDocument()
    creditsEn.unmount()
  })

  it('renders withdrawn banner on /campaigns/:id when campaign status is withdrawn', async () => {
    const base = getCatalogFixture('one')
    const withdrawnCampaign = {
      ...base.campaignDetail,
      status: 'withdrawn' as const,
      campaign: { ...base.campaignDetail.campaign, status: 'withdrawn' as const },
      offers: [],
    }
    await renderCatalogRoute(`/campaigns/${withdrawnCampaign.campaign.campaignId}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(
          publicCampaignQueryKey(withdrawnCampaign.campaign.campaignId),
          withdrawnCampaign
        )
      },
    })
    expect(await screen.findByText(/Promo ini telah ditarik/)).toBeInTheDocument()
  })

  it('badges only the lowest comparable shelf offer as Termurah across 2+ stores (A1 regression)', async () => {
    const cheapOffer = {
      ...OFFER_SANIA,
      offerId: 'offer-store-a',
      storeSourceId: 'store-a',
      storeName: 'Superindo',
      memberRequired: false,
      prices: [{ basis: 'shelf' as const, amount: '30000' }],
    }
    const expensiveOffer = {
      ...OFFER_SANIA,
      offerId: 'offer-store-b',
      storeSourceId: 'store-b',
      storeName: 'Pasar Segar',
      memberRequired: false,
      prices: [{ basis: 'shelf' as const, amount: '35000' }],
    }
    const memberOnlyOffer = {
      ...OFFER_SANIA,
      offerId: 'offer-store-c',
      storeSourceId: 'store-c',
      storeName: 'Toko Member',
      memberRequired: true,
      prices: [{ basis: 'member' as const, amount: '25000' }],
    }

    const combined = [cheapOffer, expensiveOffer, memberOnlyOffer]
    expect(isCheapestComparableOffer(combined, cheapOffer)).toBe(true)
    expect(isCheapestComparableOffer(combined, expensiveOffer)).toBe(false)
    expect(isCheapestComparableOffer(combined, memberOnlyOffer)).toBe(false)

    const base = getCatalogFixture('one')
    const baseOffers = base.offersByRegion[FIXTURE_REGION_JKT_ID]
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/v1/meta')) {
          return new Response(JSON.stringify({ ...base.meta, enabledPublicStoreCount: 3 }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response(
          JSON.stringify({
            ...baseOffers,
            items: combined,
            meta: { ...baseOffers.meta, totalVerifiedInScope: 3, enabledPublicStoreCount: 3 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      })
    )

    await renderCatalogRoute('/promos')
    // Termurah is a short emerald pill now, only on the lowest comparable offer (issue #1000).
    expect(await screen.findAllByText('Termurah')).toHaveLength(1)
    // At three stores the tile footer names the retailer (offer.retailerName); 'Pasar Segar'
    // and 'Toko Member' are storeName overrides the tile never reads, so they never appear.
    expect(screen.queryByText('Pasar Segar')).not.toBeInTheDocument()
    expect(screen.queryByText('Toko Member')).not.toBeInTheDocument()
  })

  it('reactively loads signed-in watchlists for Favorit and never falls back to guest localStorage (A2 regression)', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      // Match the explicit region scope so the guest store preference does not
      // override the region passed to the shell (#1246).
      retailerRegionId: FIXTURE_REGION_JKT_ID,
      watchlistItems: [
        {
          localId: 'guest-w-1',
          kind: 'product',
          productId: OFFER_MEMBER_DUAL.product.id,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    const twoOfferFixture = getCatalogFixture('two-region')
    const homePayload = twoOfferFixture.homeByRegion[FIXTURE_REGION_JKT_ID]

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(twoOfferFixture.meta)
      }
      if (url.includes('/api/v1/home')) {
        return jsonResponse(homePayload)
      }
      if (url.includes('/api/v1/offers')) {
        return jsonResponse({
          ...twoOfferFixture.offersByRegion[FIXTURE_REGION_JKT_ID],
          items: [OFFER_SANIA],
        })
      }
      if (url.includes('/account/watchlists')) {
        return jsonResponse(
          makeAccountWatchlistsPayload([
            makeAccountProductItem({
              productState: {
                exists: true,
                status: 'current',
                product: OFFER_SANIA.product,
                currentOfferCount: 1,
                currentOffers: [OFFER_SANIA],
              },
            }),
          ])
        )
      }
      if (url.includes('/account/lists')) {
        return jsonResponse({ lists: [] })
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    const render = await renderCatalogRoute('/', {
      regionId: FIXTURE_REGION_JKT_ID,
      seedQueryClient: (qc) => {
        qc.setQueryData(accountMeQueryKey, {
          user_id: '01930000-0000-7000-8000-000000000099',
          email: 'user@example.com',
          roles: [],
        })
      },
    })

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchIcon = watchHeading.previousElementSibling as SVGElement
    expect(watchIcon.tagName.toLowerCase()).toBe('svg')
    expect(watchIcon).toHaveAttribute('aria-hidden', 'true')
    expect(watchIcon).toHaveClass('lucide-heart', 'h-5', 'w-5', 'text-white')
    const watchSection = watchHeading.closest('section') as HTMLElement
    await waitFor(() => {
      expect(watchSection).toHaveTextContent('Sania Minyak Goreng Pouch')
    })
    expect(watchSection).not.toHaveTextContent('Ultra Milk Susu UHT Full Cream')
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')

    // Signed-in preview derives from the hydrated /account/watchlists payload:
    // no public offers fan-out and private watches never hit /api/v1/offers.
    const requestedUrls = fetchMock.mock.calls.map(([input]) => String(input))
    expect(requestedUrls.some((url) => url.includes('/api/v1/offers'))).toBe(false)
    expect(requestedUrls.some((url) => url.includes('/account/watchlists'))).toBe(true)

    // Home shares the account watchlists cache entry with WatchlistPage when
    // the region matches and no active date is set.
    expect(
      render.queryClient.getQueryData(
        accountWatchlistsQueryKey({ regionId: FIXTURE_REGION_JKT_ID })
      )
    ).toBeDefined()
  })

  it('derives signed-in Favorit preview from hydrated watchlist limits with region/date scope (#1165 A1)', async () => {
    const twoOfferFixture = getCatalogFixture('two-region')
    const baseHome = twoOfferFixture.homeByRegion[FIXTURE_REGION_JKT_ID]
    const homePayload: PublicHomeDto = {
      ...baseHome,
      topDiscount: [],
      endingSoon: [],
      newlyApproved: [OFFER_MEMBER_DUAL],
      campaigns: [],
    }

    const productOffers = Array.from({ length: 5 }, (_, index) =>
      makeOffer({
        offerId: makeWatchOfferId(2100 + index),
        productId: OFFER_SANIA.product.id,
        product: {
          ...OFFER_SANIA.product,
          name: index === 0 ? OFFER_SANIA.product.name : `Produk Favorit ${index + 1}`,
          brand: index === 0 ? OFFER_SANIA.product.brand : null,
        },
      })
    )
    const keywordExamples = [
      productOffers[0],
      makeOffer({
        offerId: makeWatchOfferId(2201),
        productId: makeWatchOfferId(2301),
        product: {
          ...OFFER_SANIA.product,
          id: makeWatchOfferId(2301),
          name: 'Produk Kata Kunci A',
          brand: null,
        },
      }),
      makeOffer({
        offerId: makeWatchOfferId(2202),
        productId: makeWatchOfferId(2302),
        product: {
          ...OFFER_SANIA.product,
          id: makeWatchOfferId(2302),
          name: 'Produk Kata Kunci B',
          brand: null,
        },
      }),
      makeOffer({
        offerId: makeWatchOfferId(2203),
        productId: makeWatchOfferId(2303),
        product: {
          ...OFFER_SANIA.product,
          id: makeWatchOfferId(2303),
          name: 'Produk Kata Kunci C',
          brand: null,
        },
      }),
    ]

    const requestedUrls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      requestedUrls.push(url)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(twoOfferFixture.meta)
      }
      if (url.includes('/api/v1/home')) {
        return jsonResponse(homePayload)
      }
      if (url.includes('/api/v1/offers')) {
        return jsonResponse({ error: 'signed-in preview must not fan out' }, 500)
      }
      if (url.includes('/account/watchlists')) {
        return jsonResponse(
          makeAccountWatchlistsPayload([
            makeAccountProductItem({
              productState: {
                exists: true,
                status: 'current',
                product: OFFER_SANIA.product,
                currentOfferCount: productOffers.length,
                currentOffers: productOffers,
              },
            }),
            makeAccountKeywordItem('goreng', keywordExamples, {
              matchCount: 9,
            }),
          ])
        )
      }
      if (url.includes('/account/lists')) {
        return jsonResponse({ lists: [] })
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    const render = await renderCatalogRoute('/?date=2026-12-01', {
      regionId: FIXTURE_REGION_JKT_ID,
      seedQueryClient: (qc) => {
        qc.setQueryData(accountMeQueryKey, {
          user_id: '01930000-0000-7000-8000-000000000099',
          email: 'user@example.com',
          roles: [],
        })
      },
    })

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    await waitFor(() => {
      expect(within(watchSection).getAllByTestId('offer-tile')).toHaveLength(6)
    })
    // Product watch: 5 hydrated currentOffers sliced to 4; keyword watch: 4
    // examples sliced to 3 (one upgrade of the product offer, two new).
    expect(within(watchSection).queryByText('Produk Favorit 5')).not.toBeInTheDocument()
    expect(within(watchSection).getByText('Produk Kata Kunci A')).toBeInTheDocument()
    expect(within(watchSection).getByText('Produk Kata Kunci B')).toBeInTheDocument()
    expect(within(watchSection).queryByText('Produk Kata Kunci C')).not.toBeInTheDocument()
    expect(within(watchSection).queryAllByTestId('offer-watch-keyword')).toHaveLength(0)

    // No public offers query is issued for signed-in Favorit; the account
    // watchlists request carries the active region and date.
    expect(requestedUrls.some((url) => url.includes('/api/v1/offers'))).toBe(false)
    const watchlistsUrls = requestedUrls.filter((url) => url.includes('/account/watchlists'))
    const watchlistsUrl = watchlistsUrls.find(
      (url) => new URL(url, 'http://localhost').searchParams.get('asOf') === '2026-12-01'
    )
    expect(watchlistsUrl).toBeDefined()
    const watchlistsParams = new URL(watchlistsUrl as string, 'http://localhost').searchParams
    expect(watchlistsParams.get('regionId')).toBe(FIXTURE_REGION_JKT_ID)
    expect(watchlistsParams.get('asOf')).toBe('2026-12-01')
    expect(
      render.queryClient.getQueryData(
        accountWatchlistsQueryKey({ regionId: FIXTURE_REGION_JKT_ID, asOf: '2026-12-01' })
      )
    ).toBeDefined()
  })

  it('bounds guest Favorit fan-out to 6 remote queries, prioritizes products, and links to Favorit for skipped items (#1165 A1)', async () => {
    const keywordItems = Array.from({ length: 6 }, (_, index) => ({
      localId: `kw-${index + 1}`,
      kind: 'keyword' as const,
      keyword: `kw-${index + 1}`,
      keywordNormalized: `kw-${index + 1}`,
      addedAt: `2026-12-01T00:00:0${index}.000Z`,
    }))
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        ...keywordItems,
        {
          localId: 'prod-watch',
          kind: 'product',
          productId: OFFER_SANIA.product.id,
          addedAt: '2026-12-01T00:00:09.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    const base = getCatalogFixture('two-region')
    const baseHome = base.homeByRegion[FIXTURE_REGION_JKT_ID]
    const homePayload: PublicHomeDto = {
      ...baseHome,
      topDiscount: [],
      endingSoon: [],
      newlyApproved: [OFFER_MEMBER_DUAL],
      campaigns: [],
    }
    const fetchedOffersUrls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(base.meta)
      }
      if (url.includes('/api/v1/home')) {
        return jsonResponse(homePayload)
      }
      if (url.includes('/api/v1/offers')) {
        fetchedOffersUrls.push(url)
        const requestUrl = new URL(url, 'http://localhost')
        return jsonResponse({
          ...base.offersByRegion[FIXTURE_REGION_JKT_ID],
          items:
            requestUrl.searchParams.get('productId') === OFFER_SANIA.product.id
              ? [OFFER_SANIA]
              : [],
        })
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    await renderCatalogRoute('/', { regionId: FIXTURE_REGION_JKT_ID })

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    expect(
      await within(watchSection).findByText('Sania Minyak Goreng Pouch', { selector: 'strong' })
    ).toBeInTheDocument()
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')
    expect(
      within(watchSection).getByText(/Sebagian favorit belum diperiksa di sini/)
    ).toBeInTheDocument()
    const manageLinks = within(watchSection).getAllByRole('link', { name: 'Kelola favorit' })
    expect(manageLinks.length).toBeGreaterThanOrEqual(1)
    for (const link of manageLinks) {
      expect(link).toHaveAttribute('href', '/watchlist')
    }

    expect(fetchedOffersUrls).toHaveLength(6)
    const params = fetchedOffersUrls.map((url) => new URL(url, 'http://localhost').searchParams)
    expect(
      params.filter((param) => param.get('productId') === OFFER_SANIA.product.id)
    ).toHaveLength(1)
    expect(
      params.filter((param) => param.get('productId') === OFFER_SANIA.product.id)[0]?.get('limit')
    ).toBe('4')
    const searchedKeywords = params
      .filter((param) => param.get('q') !== null)
      .map((param) => param.get('q'))
    expect(searchedKeywords).toEqual(['kw-1', 'kw-2', 'kw-3', 'kw-4', 'kw-5'])
    expect(params.some((param) => param.get('q') === 'kw-6')).toBe(false)
    for (const param of params.filter((entry) => entry.get('q') !== null)) {
      expect(param.get('limit')).toBe('3')
    }
  })

  it('shows a guest keyword watch match returned by the offer query outside the Home rails (#1120)', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'kw-tisue',
          kind: 'keyword',
          keyword: 'tisue',
          keywordNormalized: 'tisue',
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    const base = getCatalogFixture('two-region')
    const baseHome = base.homeByRegion[FIXTURE_REGION_JKT_ID]
    const homePayload: PublicHomeDto = {
      ...baseHome,
      topDiscount: [],
      endingSoon: [],
      newlyApproved: [OFFER_MEMBER_DUAL],
      campaigns: [],
    }
    const offersRequests: URL[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(base.meta)
      }
      if (url.includes('/api/v1/home')) {
        return jsonResponse(homePayload)
      }
      if (url.includes('/api/v1/offers')) {
        offersRequests.push(new URL(url, 'http://localhost'))
        return jsonResponse({
          ...base.offersByRegion[FIXTURE_REGION_JKT_ID],
          items: [OFFER_SANIA],
        })
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    await renderCatalogRoute('/', { regionId: FIXTURE_REGION_JKT_ID })

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    expect(
      await within(watchSection).findByText('Sania Minyak Goreng Pouch', { selector: 'strong' })
    ).toBeInTheDocument()
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')
    expect(offersRequests).toHaveLength(1)
    expect(offersRequests[0]?.searchParams.get('q')).toBe('tisue')
    expect(offersRequests[0]?.searchParams.get('limit')).toBe('3')
  })

  it('shows the Favorit no-match message only when every checked watch returns no offers (#1120)', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'prod-missing',
          kind: 'product',
          productId: OFFER_SANIA.product.id,
          addedAt: '2026-12-01T00:00:05.000Z',
        },
        {
          localId: 'kw-missing',
          kind: 'keyword',
          keyword: 'tidak-ada',
          keywordNormalized: 'tidak-ada',
          addedAt: '2026-12-01T00:00:04.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    const base = getCatalogFixture('two-region')
    const baseHome = base.homeByRegion[FIXTURE_REGION_JKT_ID]
    const homePayload: PublicHomeDto = {
      ...baseHome,
      topDiscount: [],
      endingSoon: [],
      newlyApproved: [OFFER_MEMBER_DUAL],
      campaigns: [],
    }
    const offersRequests: URL[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(base.meta)
      }
      if (url.includes('/api/v1/home')) {
        return jsonResponse(homePayload)
      }
      if (url.includes('/api/v1/offers')) {
        offersRequests.push(new URL(url, 'http://localhost'))
        return jsonResponse({ ...base.offersByRegion[FIXTURE_REGION_JKT_ID], items: [] })
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    await renderCatalogRoute('/', { regionId: FIXTURE_REGION_JKT_ID })

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    expect(
      await within(watchSection).findByText('Belum ada promo cocok untuk favoritmu saat ini.')
    ).toBeInTheDocument()
    expect(offersRequests).toHaveLength(2)
    expect(offersRequests.map((url) => url.searchParams.get('productId'))).toContain(
      OFFER_SANIA.product.id
    )
    expect(offersRequests.map((url) => url.searchParams.get('q'))).toContain('tidak-ada')
  })

  it('shows the capped notice instead of no-match when unchecked guest watches exist (#1120)', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: Array.from({ length: 7 }, (_, index) => ({
        localId: `kw-${index + 1}`,
        kind: 'keyword' as const,
        keyword: `kw-${index + 1}`,
        keywordNormalized: `kw-${index + 1}`,
        addedAt: `2026-12-01T00:00:0${index}.000Z`,
      })),
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    const base = getCatalogFixture('two-region')
    const baseHome = base.homeByRegion[FIXTURE_REGION_JKT_ID]
    const homePayload: PublicHomeDto = {
      ...baseHome,
      topDiscount: [],
      endingSoon: [],
      newlyApproved: [OFFER_MEMBER_DUAL],
      campaigns: [],
    }
    const offersRequests: URL[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(base.meta)
      }
      if (url.includes('/api/v1/home')) {
        return jsonResponse(homePayload)
      }
      if (url.includes('/api/v1/offers')) {
        offersRequests.push(new URL(url, 'http://localhost'))
        return jsonResponse({ ...base.offersByRegion[FIXTURE_REGION_JKT_ID], items: [] })
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    await renderCatalogRoute('/', { regionId: FIXTURE_REGION_JKT_ID })

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    expect(
      await within(watchSection).findByText(/Sebagian favorit belum diperiksa di sini/)
    ).toBeInTheDocument()
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')
    expect(offersRequests).toHaveLength(6)
    const manageLinks = within(watchSection).getAllByRole('link', { name: 'Kelola favorit' })
    expect(manageLinks.length).toBeGreaterThanOrEqual(1)
    for (const link of manageLinks) {
      expect(link).toHaveAttribute('href', '/watchlist')
    }
  })

  it('keeps a local Favorit match from the top-discount rail while offline (#1120)', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'kw-sania',
          kind: 'keyword',
          keyword: 'minyak goreng',
          keywordNormalized: 'minyak goreng',
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: false,
    })

    const base = getCatalogFixture('two-region')
    const baseHome = base.homeByRegion[FIXTURE_REGION_JKT_ID]
    const homePayload: PublicHomeDto = {
      ...baseHome,
      topDiscount: [OFFER_SANIA],
      endingSoon: [OFFER_MEMBER_DUAL],
      newlyApproved: [],
      campaigns: [],
    }
    const offersRequests: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(base.meta)
      }
      if (url.includes('/api/v1/home')) {
        return jsonResponse(homePayload)
      }
      if (url.includes('/api/v1/offers')) {
        offersRequests.push(url)
        return jsonResponse({ ...base.offersByRegion[FIXTURE_REGION_JKT_ID], items: [] })
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    await renderCatalogRoute('/', { regionId: FIXTURE_REGION_JKT_ID })

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    expect(
      await within(watchSection).findByText('Sania Minyak Goreng Pouch', { selector: 'strong' })
    ).toBeInTheDocument()
    expect(
      within(watchSection).getByText(
        'Sedang offline — kecocokan promo terbaru belum dapat diperiksa.'
      )
    ).toBeInTheDocument()
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')
    expect(offersRequests).toEqual([])
  })

  it('shows a retryable error strip instead of no-match when a guest Favorit query fails (#1165 A2)', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'guest-w-error',
          kind: 'product',
          productId: OFFER_SANIA.product.id,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    const base = getCatalogFixture('two-region')
    const baseHome = base.homeByRegion[FIXTURE_REGION_JKT_ID]
    const homePayload: PublicHomeDto = {
      ...baseHome,
      topDiscount: [],
      endingSoon: [],
      newlyApproved: [OFFER_MEMBER_DUAL],
      campaigns: [],
    }
    let offersAttempt = 0
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(base.meta)
      }
      if (url.includes('/api/v1/home')) {
        return jsonResponse(homePayload)
      }
      if (url.includes('/api/v1/offers')) {
        offersAttempt += 1
        if (offersAttempt === 1) {
          return jsonResponse({ error: 'internal_error' }, 500)
        }
        return jsonResponse({
          ...base.offersByRegion[FIXTURE_REGION_JKT_ID],
          items: [OFFER_SANIA],
        })
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    await renderCatalogRoute('/', { regionId: FIXTURE_REGION_JKT_ID })

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    const alert = await within(watchSection).findByRole('alert')
    expect(alert).toHaveTextContent('Server sedang mengalami gangguan')
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')

    fireEvent.click(within(alert).getByRole('button', { name: 'Coba lagi' }))
    expect(
      await within(watchSection).findByText('Sania Minyak Goreng Pouch', { selector: 'strong' })
    ).toBeInTheDocument()
    expect(within(watchSection).queryByRole('alert')).not.toBeInTheDocument()
    expect(offersAttempt).toBe(2)
  })

  it('shows an offline Favorit notice without no-match and keeps local matches (#1165 A2)', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'kw-missing',
          kind: 'keyword',
          keyword: 'tidak-ada-di-fixture',
          keywordNormalized: 'tidak-ada-di-fixture',
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: false,
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    await renderCatalogRoute('/?fixture=partial-total')

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    expect(
      await within(watchSection).findByText(
        'Sedang offline — kecocokan promo terbaru belum dapat diperiksa.'
      )
    ).toBeInTheDocument()
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')
    expect(within(watchSection).queryByRole('alert')).not.toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('shows signed-in Favorit loading and retryable error states before watch items are known (#1165 A2)', async () => {
    const base = getCatalogFixture('two-region')
    const baseHome = base.homeByRegion[FIXTURE_REGION_JKT_ID]
    const homePayload: PublicHomeDto = {
      ...baseHome,
      topDiscount: [],
      endingSoon: [],
      newlyApproved: [OFFER_MEMBER_DUAL],
      campaigns: [],
    }
    let resolveWatchlists!: (response: Response) => void
    const watchlistsPromise = new Promise<Response>((resolve) => {
      resolveWatchlists = resolve
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(base.meta)
      }
      if (url.includes('/api/v1/home')) {
        return jsonResponse(homePayload)
      }
      if (url.includes('/account/watchlists')) {
        return watchlistsPromise
      }
      if (url.includes('/account/lists')) {
        return jsonResponse({ lists: [] })
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    await renderCatalogRoute('/', {
      regionId: FIXTURE_REGION_JKT_ID,
      seedQueryClient: (qc) => {
        qc.setQueryData(accountMeQueryKey, {
          user_id: '01930000-0000-7000-8000-000000000099',
          email: 'user@example.com',
          roles: [],
        })
      },
    })

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    const loading = await within(watchSection).findByRole('status')
    expect(loading).toHaveAttribute('aria-busy', 'true')
    expect(loading).toHaveTextContent('Memuat data promo…')
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')
    expect(watchSection).not.toHaveTextContent('Sebagian favorit belum diperiksa di sini')

    await act(async () => {
      resolveWatchlists(jsonResponse({ error: 'internal_error' }, 500))
    })

    const alert = await within(watchSection).findByRole('alert')
    expect(alert).toHaveTextContent('Server sedang mengalami gangguan')
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')

    // Retry refetches the account watchlists query and renders hydrated offers.
    let retryResolve!: (response: Response) => void
    const retryPromise = new Promise<Response>((resolve) => {
      retryResolve = resolve
    })
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) return jsonResponse(base.meta)
      if (url.includes('/api/v1/home')) return jsonResponse(homePayload)
      if (url.includes('/account/watchlists')) return retryPromise
      if (url.includes('/account/lists')) return jsonResponse({ lists: [] })
      return jsonResponse({ error: 'unexpected' }, 404)
    })
    fireEvent.click(within(alert).getByRole('button', { name: 'Coba lagi' }))
    await act(async () => {
      retryResolve(
        jsonResponse(
          makeAccountWatchlistsPayload([
            makeAccountProductItem({
              productState: {
                exists: true,
                status: 'current',
                product: OFFER_SANIA.product,
                currentOfferCount: 1,
                currentOffers: [OFFER_SANIA],
              },
            }),
          ])
        )
      )
    })
    expect(
      await within(watchSection).findByText('Sania Minyak Goreng Pouch', { selector: 'strong' })
    ).toBeInTheDocument()
    expect(within(watchSection).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows an offline notice for signed-in Favorit when the account watchlists request fails offline (#1165 A2)', async () => {
    const base = getCatalogFixture('two-region')
    const baseHome = base.homeByRegion[FIXTURE_REGION_JKT_ID]
    const homePayload: PublicHomeDto = {
      ...baseHome,
      topDiscount: [],
      endingSoon: [],
      newlyApproved: [OFFER_MEMBER_DUAL],
      campaigns: [],
    }
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: false,
    })
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) return jsonResponse(base.meta)
      if (url.includes('/api/v1/home')) return jsonResponse(homePayload)
      if (url.includes('/account/watchlists')) throw new TypeError('Failed to fetch')
      if (url.includes('/account/lists')) return jsonResponse({ lists: [] })
      return jsonResponse({ error: 'unexpected' }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    await renderCatalogRoute('/', {
      regionId: FIXTURE_REGION_JKT_ID,
      seedQueryClient: (qc) => {
        qc.setQueryData(accountMeQueryKey, {
          user_id: '01930000-0000-7000-8000-000000000099',
          email: 'user@example.com',
          roles: [],
        })
      },
    })

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    expect(
      await within(watchSection).findByText(
        'Sedang offline — kecocokan promo terbaru belum dapat diperiksa.'
      )
    ).toBeInTheDocument()
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')
    expect(within(watchSection).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('loads a watched product absent from the featured home arrays via /api/v1/offers and places Favorit first', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'guest-w-sania',
          kind: 'product',
          productId: OFFER_SANIA.product.id,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    const base = getCatalogFixture('two-region')
    const baseHome = base.homeByRegion[FIXTURE_REGION_JKT_ID]
    const homePayload: PublicHomeDto = {
      ...baseHome,
      topDiscount: [OFFER_MEMBER_DUAL],
      endingSoon: [],
      newlyApproved: [OFFER_LONG],
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(base.meta)
      }
      if (url.includes('/api/v1/home')) {
        return jsonResponse(homePayload)
      }
      if (url.includes('/api/v1/offers')) {
        const requestUrl = new URL(url, 'http://localhost')
        return jsonResponse({
          ...base.offersByRegion[FIXTURE_REGION_JKT_ID],
          items:
            requestUrl.searchParams.get('productId') === OFFER_SANIA.product.id
              ? [OFFER_SANIA]
              : [],
        })
      }
      return jsonResponse({ error: 'unexpected' }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    await renderCatalogRoute('/')

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    expect(
      await within(watchSection).findByText('Sania Minyak Goreng Pouch', { selector: 'strong' })
    ).toBeInTheDocument()
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')
    expect(within(watchSection).queryByTestId('offer-watch-keyword')).not.toBeInTheDocument()
    expect(
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)
    ).toEqual(['Favorit', 'Diskon terbesar', 'Terbaru', 'Brosur Aktif'])

    const watchGrid = watchSection.querySelector('div.grid') as HTMLElement
    const newlySection = (await screen.findByRole('heading', { name: 'Terbaru' })).closest(
      'section'
    ) as HTMLElement
    const newlyGrid = newlySection.querySelector('div.grid') as HTMLElement
    expect(watchGrid.className).toBe(newlyGrid.className)
    expect(watchGrid).toHaveClass('grid-cols-2', 'gap-3', 'max-[359px]:gap-2')

    expect(
      fetchMock.mock.calls.some(([input]) => {
        const url = String(input)
        return (
          url.includes('/api/v1/offers') &&
          url.includes(`productId=${OFFER_SANIA.product.id}`) &&
          url.includes('limit=4')
        )
      })
    ).toBe(true)
  })

  it('loads watched keywords via /api/v1/offers, tags the card with the first matching keyword, and dedupes matches', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'kw-goreng',
          kind: 'keyword',
          keyword: 'goreng',
          keywordNormalized: 'goreng',
          addedAt: '2026-12-01T00:00:00.000Z',
        },
        {
          localId: 'kw-minyak',
          kind: 'keyword',
          keyword: 'minyak',
          keywordNormalized: 'minyak',
          addedAt: '2026-12-01T00:00:01.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    const base = getCatalogFixture('two-region')
    const baseHome = base.homeByRegion[FIXTURE_REGION_JKT_ID]
    const homePayload: PublicHomeDto = {
      ...baseHome,
      topDiscount: [],
      endingSoon: [],
      newlyApproved: [OFFER_MEMBER_DUAL],
    }
    const fetchedOffersUrls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/v1/meta')) {
          return jsonResponse(base.meta)
        }
        if (url.includes('/api/v1/home')) {
          return jsonResponse(homePayload)
        }
        if (url.includes('/api/v1/offers')) {
          fetchedOffersUrls.push(url)
          const requestUrl = new URL(url, 'http://localhost')
          const query = requestUrl.searchParams.get('q')
          return jsonResponse({
            ...base.offersByRegion[FIXTURE_REGION_JKT_ID],
            items: query === 'goreng' || query === 'minyak' ? [OFFER_SANIA] : [],
          })
        }
        return jsonResponse({ error: 'unexpected' }, 404)
      })
    )

    await renderCatalogRoute('/')

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    expect(
      await within(watchSection).findByText('Sania Minyak Goreng Pouch', { selector: 'strong' })
    ).toBeInTheDocument()
    expect(within(watchSection).getAllByTestId('offer-tile')).toHaveLength(1)
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')

    expect(within(watchSection).queryByTestId('offer-watch-keyword')).not.toBeInTheDocument()

    expect(fetchedOffersUrls).toHaveLength(2)
    const fetchedParams = fetchedOffersUrls.map((url) => new URL(url, 'http://localhost'))
    expect(fetchedParams.map((params) => params.searchParams.get('q')).sort()).toEqual([
      'goreng',
      'minyak',
    ])
    for (const params of fetchedParams) {
      expect(params.searchParams.get('limit')).toBe('3')
    }
  })

  it('renders Favorit in the same OfferTile grid as Diskon terbesar and Terbaru in image and compact modes', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'guest-w-fixture',
          kind: 'product',
          productId: OFFER_SANIA.product.id,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    await renderCatalogRoute('/?fixture=partial-total')

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    expect(
      await within(watchSection).findByText('Sania Minyak Goreng Pouch', { selector: 'strong' })
    ).toBeInTheDocument()
    const newlySection = (await screen.findByRole('heading', { name: 'Terbaru' })).closest(
      'section'
    ) as HTMLElement

    const discountSection = (
      await screen.findByRole('heading', { name: 'Diskon terbesar' })
    ).closest('section') as HTMLElement

    const imageWatchGrid = watchSection.querySelector('div.grid') as HTMLElement
    const imageNewlyGrid = newlySection.querySelector('div.grid') as HTMLElement
    const imageDiscountGrid = discountSection.querySelector('div.grid') as HTMLElement
    expect(imageWatchGrid.className).toBe(imageNewlyGrid.className)
    expect(imageDiscountGrid.className).toBe(imageNewlyGrid.className)
    expect(imageWatchGrid).toHaveClass('grid-cols-2', 'gap-3', 'max-[359px]:gap-2')

    act(() => setCardMode('compact'))
    const compactWatchGrid = watchSection.querySelector('div.grid') as HTMLElement
    const compactNewlyGrid = newlySection.querySelector('div.grid') as HTMLElement
    const compactDiscountGrid = discountSection.querySelector('div.grid') as HTMLElement
    expect(compactWatchGrid.className).toBe(compactNewlyGrid.className)
    expect(compactDiscountGrid.className).toBe(compactNewlyGrid.className)
    expect(compactWatchGrid).toHaveClass('grid-cols-1', 'gap-2')
    expect(within(watchSection).getByTestId('offer-tile')).toHaveAttribute(
      'data-card-mode',
      'compact'
    )
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent('Favorit')
    act(() => setCardMode('image'))
  })

  it('shows a loading state instead of the no-match copy while watch offer queries are pending', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'guest-w-pending',
          kind: 'product',
          productId: OFFER_SANIA.product.id,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    const base = getCatalogFixture('two-region')
    const baseHome = base.homeByRegion[FIXTURE_REGION_JKT_ID]
    const homePayload: PublicHomeDto = {
      ...baseHome,
      topDiscount: [],
      endingSoon: [],
      newlyApproved: [OFFER_MEMBER_DUAL],
    }
    let resolveOffers!: (response: Response) => void
    const offersPromise = new Promise<Response>((resolve) => {
      resolveOffers = resolve
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/v1/meta')) {
          return jsonResponse(base.meta)
        }
        if (url.includes('/api/v1/home')) {
          return jsonResponse(homePayload)
        }
        if (url.includes('/api/v1/offers')) {
          return offersPromise
        }
        return jsonResponse({ error: 'unexpected' }, 404)
      })
    )

    await renderCatalogRoute('/')

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    const loading = await within(watchSection).findByRole('status')
    expect(loading).toHaveAttribute('aria-busy', 'true')
    expect(loading).toHaveTextContent('Memuat data promo…')
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')

    await act(async () => {
      resolveOffers(
        jsonResponse({
          ...base.offersByRegion[FIXTURE_REGION_JKT_ID],
          items: [OFFER_SANIA],
        })
      )
    })
    expect(
      await within(watchSection).findByText('Sania Minyak Goreng Pouch', { selector: 'strong' })
    ).toBeInTheDocument()
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')
  })

  it('shows the watchlist no-match copy only after watch offer queries settle empty', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'guest-w-empty',
          kind: 'product',
          productId: OFFER_SANIA.product.id,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    const base = getCatalogFixture('two-region')
    const baseHome = base.homeByRegion[FIXTURE_REGION_JKT_ID]
    const homePayload: PublicHomeDto = {
      ...baseHome,
      topDiscount: [],
      endingSoon: [],
      newlyApproved: [OFFER_MEMBER_DUAL],
    }
    let resolveOffers!: (response: Response) => void
    const offersPromise = new Promise<Response>((resolve) => {
      resolveOffers = resolve
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/v1/meta')) {
          return jsonResponse(base.meta)
        }
        if (url.includes('/api/v1/home')) {
          return jsonResponse(homePayload)
        }
        if (url.includes('/api/v1/offers')) {
          return offersPromise
        }
        return jsonResponse({ error: 'unexpected' }, 404)
      })
    )

    await renderCatalogRoute('/')

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchSection = watchHeading.closest('section') as HTMLElement
    expect(await within(watchSection).findByRole('status')).toHaveTextContent('Memuat data promo…')
    expect(watchSection).not.toHaveTextContent('Belum ada promo cocok untuk favoritmu saat ini.')

    await act(async () => {
      resolveOffers(
        jsonResponse({
          ...base.offersByRegion[FIXTURE_REGION_JKT_ID],
          items: [],
        })
      )
    })
    expect(
      await within(watchSection).findByText('Belum ada promo cocok untuk favoritmu saat ini.')
    ).toBeInTheDocument()
    expect(within(watchSection).queryByRole('status')).not.toBeInTheDocument()
  })

  it('keeps Diskon terbesar first when there are no watch items', async () => {
    await renderCatalogRoute('/?fixture=partial-total')
    await screen.findByRole('heading', { name: 'Diskon terbesar' })
    expect(screen.queryByRole('heading', { name: 'Favorit' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 })[0]).toHaveTextContent('Diskon terbesar')
  })

  it('renders one merged brochure proof tile and hides the crop when bbox is null', async () => {
    const base = getCatalogFixture('one')
    const detailWithBbox = {
      status: 'current' as const,
      product: OFFER_ILLUSTRATIVE_WITH_BBOX.product,
      currentOffers: [OFFER_ILLUSTRATIVE_WITH_BBOX],
      lastKnownValidUntilInclusive: OFFER_ILLUSTRATIVE_WITH_BBOX.validUntilInclusive,
      meta: base.productDetail.meta,
    }

    const withBbox = await renderCatalogRoute(
      `/products/${OFFER_ILLUSTRATIVE_WITH_BBOX.product.id}`,
      {
        seedQueryClient: (qc) => {
          qc.setQueryData(publicMetaQueryKey(), base.meta)
          qc.setQueryData(
            publicProductQueryKey(OFFER_ILLUSTRATIVE_WITH_BBOX.product.id),
            detailWithBbox
          )
        },
      }
    )

    expect(await screen.findByTestId('product-illustrative-badge')).toHaveTextContent(
      'Foto ilustrasi'
    )
    expect(screen.getByRole('link', { name: /Lihat brosur \(Halaman 1\)/i })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Buka sumber resmi/i })).not.toBeInTheDocument()
    expect(screen.queryByText('Bukti produk dari potongan brosur')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Bukti produk dari potongan brosur/i })
    ).not.toBeInTheDocument()

    const proofTile = screen.getByRole('button', { name: 'Bukti brosur' })
    expect(proofTile).toBeInTheDocument()
    // No tile on this offer: the full-page crop fills the panel width, capped in
    // height so a tall crop cannot take over the screen (owner refinement
    // 2026-12-27: the old 72px crop was too small).
    const cropPreview = screen.getByTestId(
      `offer-crop-preview-${OFFER_ILLUSTRATIVE_WITH_BBOX.offerId}`
    )
    expect(cropPreview).toHaveClass('w-full')
    expect(cropPreview).toHaveStyle({ maxHeight: '220px' })

    fireEvent.click(proofTile)
    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByRole('heading', { name: 'Bukti produk dari potongan brosur' })
    ).toBeInTheDocument()
    withBbox.unmount()

    // When evidence.bbox is null, the crop tile is gracefully hidden
    await renderCatalogRoute(`/products/${OFFER_SANIA.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicProductQueryKey(OFFER_SANIA.product.id), base.productDetail)
      },
    })
    expect(
      await screen.findByRole('link', { name: /Lihat brosur \(Halaman 1\)/i })
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Bukti brosur' })).not.toBeInTheDocument()
    expect(screen.queryByText('Bukti produk dari potongan brosur')).not.toBeInTheDocument()
  })

  it('shows the brochure tile as the hero and as a full-width proof when there is no packshot', async () => {
    const base = getCatalogFixture('one')
    const tileOnlyDetail = {
      status: 'current' as const,
      product: OFFER_TILE_ONLY.product,
      currentOffers: [OFFER_TILE_ONLY],
      lastKnownValidUntilInclusive: OFFER_TILE_ONLY.validUntilInclusive,
      meta: base.productDetail.meta,
    }
    await renderCatalogRoute(`/products/${OFFER_TILE_ONLY.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicProductQueryKey(OFFER_TILE_ONLY.product.id), tileOnlyDetail)
      },
    })

    const tileUrl = OFFER_TILE_ONLY.evidence.find((entry) => entry.tileUrl)?.tileUrl
    expect(tileUrl).toBeTruthy()

    // Hero: the card's image order → the brochure tile instead of "Gambar tidak
    // tersedia" (owner refinement 2026-12-27).
    const identityHeader = (await screen.findByRole('heading', { level: 1 })).closest(
      'header'
    ) as HTMLElement
    const hero = within(identityHeader).getByRole('img')
    expect(hero).toHaveAttribute('src', tileUrl)
    expect(hero).toHaveClass('h-full', 'w-full', 'object-contain')
    expect(within(identityHeader).getByTestId('product-evidence-badge')).toHaveTextContent(
      'Dari brosur'
    )
    expect(screen.queryByText('Gambar tidak tersedia')).not.toBeInTheDocument()

    // Proof: the same brochure image fills the panel and opens the zoom dialog.
    const proofTile = screen.getByRole('button', { name: 'Bukti brosur' })
    const proofImage = within(proofTile).getByRole('img')
    expect(proofImage).toHaveAttribute('src', tileUrl)
    expect(proofImage).toHaveClass('aspect-[4/3]', 'w-full', 'object-contain')
    expect(
      screen.queryByTestId(`offer-crop-preview-${OFFER_TILE_ONLY.offerId}`)
    ).not.toBeInTheDocument()

    fireEvent.click(proofTile)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('img')).toHaveAttribute('src', tileUrl)

    // A hero image that fails to load steps down the card's order to the placeholder.
    fireEvent.error(hero)
    expect(screen.getByText('Gambar tidak tersedia')).toBeInTheDocument()
  })

  it('keeps the packshot as hero and steps down to the brochure tile, then the crop, on failure', async () => {
    const base = getCatalogFixture('one')
    const offer = OFFER_EXACT_PACKSHOT_WITH_BBOX
    const packshotDetail = {
      status: 'current' as const,
      product: offer.product,
      currentOffers: [offer],
      lastKnownValidUntilInclusive: offer.validUntilInclusive,
      meta: base.productDetail.meta,
    }
    await renderCatalogRoute(`/products/${offer.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicProductQueryKey(offer.product.id), packshotDetail)
      },
    })

    const identityHeader = (await screen.findByRole('heading', { level: 1 })).closest(
      'header'
    ) as HTMLElement
    const hero = within(identityHeader).getByRole('img')
    expect(hero).toHaveAttribute('src', offer.product.image?.url)
    expect(within(identityHeader).queryByTestId('product-evidence-badge')).not.toBeInTheDocument()

    // The proof shows the tile at full width, not the 72px page crop.
    const proofTile = screen.getByRole('button', { name: 'Bukti brosur' })
    const tileUrl = offer.evidence[0]?.tileUrl
    expect(within(proofTile).getByRole('img')).toHaveAttribute('src', tileUrl)
    expect(screen.queryByTestId(`offer-crop-preview-${offer.offerId}`)).not.toBeInTheDocument()

    // Hero: packshot → tile (same order as the card).
    fireEvent.error(hero)
    expect(within(identityHeader).getByRole('img')).toHaveAttribute('src', tileUrl)
    expect(within(identityHeader).getByTestId('product-evidence-badge')).toBeInTheDocument()
    expect(screen.queryByText('Gambar tidak tersedia')).not.toBeInTheDocument()

    // Proof: tile → full-page crop.
    fireEvent.error(within(proofTile).getByRole('img'))
    expect(screen.getByTestId(`offer-crop-preview-${offer.offerId}`)).toHaveClass('w-full')
    expect(within(proofTile).getByRole('img')).toHaveAttribute('src', offer.evidence[0]?.url)
  })

  it('sends the back control to the page the product was opened from, labelled with that tab', async () => {
    const base = getCatalogFixture('one')
    const productId = OFFER_SANIA.product.id
    const seedProduct = (qc: ReturnType<typeof createWebQueryClient>) => {
      qc.setQueryData(publicMetaQueryKey(), base.meta)
      qc.setQueryData(publicProductQueryKey(productId), base.productDetail)
    }

    const home = await renderCatalogRoute('/?fixture=one', { seedQueryClient: seedProduct })
    const homeTile = (await screen.findAllByTestId('offer-tile'))[0] as HTMLElement
    fireEvent.click(within(homeTile).getByRole('link', { name: /Sania Minyak Goreng Pouch/ }))

    // A real history back — the only navigation the router's scroll restoration
    // answers with the saved position — named after the tab it returns to.
    const homeBack = await screen.findByRole('button', { name: 'Beranda' })
    expect(homeBack).toHaveClass('min-h-[44px]')
    const productMain = screen.getByRole('main')
    expect(within(productMain).queryByRole('link', { name: 'Promo' })).not.toBeInTheDocument()

    // The detail belongs to Home: Beranda is selected and Promo still links the list (#1243).
    const homeNav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    expect(within(homeNav).getByRole('link', { name: 'Beranda' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    const homePromo = within(homeNav).getByRole('link', { name: 'Promo' })
    expect(homePromo).not.toHaveAttribute('aria-current', 'page')
    expect(homePromo).toHaveAttribute('href', '/promos?fixture=one')

    fireEvent.click(homeBack)
    await waitFor(() => expect(home.router.state.location.pathname).toBe('/'))
    expect((await screen.findAllByText('Sania Minyak Goreng Pouch')).length).toBeGreaterThanOrEqual(
      1
    )

    // Tapping Promo from Home opens the Promo list, never the detail again.
    const backHomeNav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    const backHomePromo = within(backHomeNav).getByRole('link', { name: 'Promo' })
    expect(backHomePromo).toHaveAttribute('href', '/promos?fixture=one')
    fireEvent.click(backHomePromo)
    await waitFor(() => expect(home.router.state.location.pathname).toBe('/promos'))
    expect(await screen.findByText('Cari & Filter Promo')).toBeInTheDocument()
    home.unmount()

    const promos = await renderCatalogRoute('/promos?fixture=one', { seedQueryClient: seedProduct })
    const promosTile = (await screen.findAllByTestId('offer-tile'))[0] as HTMLElement
    fireEvent.click(within(promosTile).getByRole('link', { name: /Sania Minyak Goreng Pouch/ }))

    const promosNav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    const promosPromo = within(promosNav).getByRole('link', { name: 'Promo' })
    expect(promosPromo).toHaveAttribute('aria-current', 'page')
    expect(promosPromo.getAttribute('href')).toMatch(/^\/promos/)
    expect(within(promosNav).getByRole('link', { name: 'Beranda' })).not.toHaveAttribute(
      'aria-current',
      'page'
    )

    const promosBack = await screen.findByRole('button', { name: 'Promo' })
    fireEvent.click(promosBack)
    await waitFor(() => expect(promos.router.state.location.pathname).toBe('/promos'))
  })

  it('keeps Katalog selected on a product opened from a campaign and returns to the campaign state (#1243)', async () => {
    const base = getCatalogFixture('partial-total')
    const campaignId = base.campaignDetail.campaign.campaignId
    const campaign = await renderCatalogRoute(
      `/campaigns/${campaignId}?fixture=partial-total&view=items`
    )
    const campaignTile = (await screen.findAllByTestId('offer-tile'))[0] as HTMLElement
    fireEvent.click(within(campaignTile).getAllByRole('link')[0])
    await waitFor(() => expect(campaign.router.state.location.pathname).toMatch(/^\/products\//))

    const nav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    expect(within(nav).getByRole('link', { name: 'Katalog' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    const promoLink = within(nav).getByRole('link', { name: 'Promo' })
    expect(promoLink).not.toHaveAttribute('aria-current', 'page')
    expect(promoLink).toHaveAttribute('href', '/promos?fixture=partial-total')

    const back = await screen.findByRole('button', { name: 'Katalog' })
    fireEvent.click(back)
    await waitFor(() =>
      expect(campaign.router.state.location.pathname).toBe(`/campaigns/${campaignId}`)
    )
    expect(campaign.router.state.location.search).toMatchObject({ view: 'items' })
    expect(await screen.findByRole('tab', { name: /^Produk/ })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    const restoredNav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    expect(within(restoredNav).getByRole('link', { name: 'Katalog' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(within(restoredNav).getByRole('link', { name: 'Katalog' })).toHaveAttribute(
      'href',
      '/campaigns?fixture=partial-total'
    )
  })

  it('keeps Belanja selected on a product opened from Watchlist and returns to Watchlist (#1243)', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'guest-watch-product',
          kind: 'product',
          productId: OFFER_SANIA.product.id,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })
    const watchlist = await renderCatalogRoute('/watchlist?fixture=partial-total')
    const productLink = await screen.findByRole('link', { name: /Sania Minyak Goreng Pouch/ })
    fireEvent.click(productLink)
    await waitFor(() => expect(watchlist.router.state.location.pathname).toMatch(/^\/products\//))

    const nav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    expect(within(nav).getByRole('link', { name: 'Belanja' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    const promoLink = within(nav).getByRole('link', { name: 'Promo' })
    expect(promoLink).not.toHaveAttribute('aria-current', 'page')
    expect(promoLink).toHaveAttribute('href', '/promos?fixture=partial-total')

    const back = (await screen.findAllByRole('button', { name: 'Belanja' })).find((button) =>
      button.querySelector('svg.lucide-arrow-left')
    )
    expect(back).toBeDefined()
    fireEvent.click(back as HTMLElement)
    await waitFor(() => expect(watchlist.router.state.location.pathname).toBe('/watchlist'))
    const restoredNav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    expect(within(restoredNav).getByRole('link', { name: 'Belanja' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(within(restoredNav).getByRole('link', { name: 'Belanja' })).toHaveAttribute(
      'href',
      '/watchlist?fixture=partial-total'
    )
  })

  it('offers a generic history back after a reload and a Promo link on a direct load', async () => {
    const base = getCatalogFixture('one')
    const productId = OFFER_SANIA.product.id
    const url = `/products/${productId}`
    const seedProduct = (qc: ReturnType<typeof createWebQueryClient>) => {
      qc.setQueryData(publicMetaQueryKey(), base.meta)
      qc.setQueryData(publicProductQueryKey(productId), base.productDetail)
    }

    // The entry sits after an in-app page, but the in-memory origin is gone: the
    // control still goes back, just without a tab name.
    const reloaded = await renderCatalogRoute(url, {
      historyEntries: ['/?fixture=empty', url],
      seedQueryClient: seedProduct,
    })
    const reloadedBack = await screen.findByRole('button', { name: 'Kembali' })
    fireEvent.click(reloadedBack)
    await waitFor(() => expect(reloaded.router.state.location.pathname).toBe('/'))
    reloaded.unmount()

    // First entry of the tab: nothing to go back to → the Promo link.
    const direct = await renderCatalogRoute(url, { seedQueryClient: seedProduct })
    const main = await screen.findByRole('main')
    expect(await within(main).findByRole('link', { name: 'Promo' })).toHaveAttribute(
      'href',
      '/promos'
    )
    expect(within(main).queryByRole('button', { name: /Kembali|Beranda/ })).not.toBeInTheDocument()
    direct.unmount()
  })

  it('renders tile highlight overlay in BrochureViewer when highlightBbox is set', () => {
    const pages = [
      {
        pageId: 'p1',
        pageNo: 1,
        sha256Hex: 'a'.repeat(64),
        url: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"></svg>',
        mimeType: 'image/svg+xml',
        sourceUrl: 'https://www.superindo.co.id/promosi',
        attribution: 'Superindo',
      },
    ]

    const { rerender } = render(
      <BrochureViewer
        campaignTitle="Katalog Mingguan"
        storeName="Superindo"
        retailerName="Superindo"
        pages={pages}
        officialSourceUrl="https://www.superindo.co.id/promosi"
        activePageNo={1}
        onPageChange={vi.fn()}
        highlightBbox={[0.1, 0.2, 0.5, 0.6]}
      />
    )
    expect(screen.getByTestId('brochure-tile-highlight')).toBeInTheDocument()

    rerender(
      <BrochureViewer
        campaignTitle="Katalog Mingguan"
        storeName="Superindo"
        retailerName="Superindo"
        pages={pages}
        officialSourceUrl="https://www.superindo.co.id/promosi"
        activePageNo={1}
        onPageChange={vi.fn()}
        highlightBbox={null}
      />
    )
    expect(screen.queryByTestId('brochure-tile-highlight')).not.toBeInTheDocument()
  })

  it('suppresses a prop-only highlight when highlightPageNo does not match the visible page (#1247)', () => {
    const makePage = (pageNo: number) => ({
      pageId: `p${pageNo}`,
      pageNo,
      sha256Hex: String(pageNo).padStart(64, '0'),
      url: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      mimeType: 'image/svg+xml',
      sourceUrl: 'https://www.superindo.co.id/promosi',
      attribution: 'Superindo',
    })

    const { rerender } = render(
      <BrochureViewer
        campaignTitle="Katalog Mingguan"
        storeName="Superindo"
        retailerName="Superindo"
        pages={[makePage(1), makePage(2)]}
        officialSourceUrl="https://www.superindo.co.id/promosi"
        activePageNo={2}
        onPageChange={vi.fn()}
        highlightBbox={[0.1, 0.2, 0.5, 0.6]}
        highlightPageNo={1}
      />
    )
    expect(screen.queryByTestId('brochure-tile-highlight')).not.toBeInTheDocument()

    rerender(
      <BrochureViewer
        campaignTitle="Katalog Mingguan"
        storeName="Superindo"
        retailerName="Superindo"
        pages={[makePage(1), makePage(2)]}
        officialSourceUrl="https://www.superindo.co.id/promosi"
        activePageNo={2}
        onPageChange={vi.fn()}
        highlightBbox={[0.1, 0.2, 0.5, 0.6]}
        highlightPageNo={2}
      />
    )
    expect(screen.getByTestId('brochure-tile-highlight')).toBeInTheDocument()
  })

  it('displays PWP badge with and without minSpendIdr and supports public issue report dialog including 429 handling', async () => {
    const base = getCatalogFixture('one')
    const pwpWithMin = {
      ...OFFER_SANIA,
      pwpMinSpendIdr: 50000,
    }
    const pwpNoMin = {
      ...OFFER_SANIA,
      offerId: '01930000-0000-7000-8000-000000003999',
      pwpMinSpendIdr: 0,
    }

    const pwpDetail = {
      ...base.productDetail,
      currentOffers: [pwpWithMin, pwpNoMin],
    }

    let return429 = true
    const capturedBodies: unknown[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === `/api/v1/offers/${pwpWithMin.offerId}/report` && init?.method === 'POST') {
          capturedBodies.push(JSON.parse(String(init.body ?? '{}')))
          if (return429) {
            return new Response(
              JSON.stringify({ error: 'too_many_requests', message: 'Rate limit exceeded' }),
              { status: 429, headers: { 'content-type': 'application/json' } }
            )
          }
          return new Response(
            JSON.stringify({
              reportId: 'rep-1',
              offerId: pwpWithMin.offerId,
              status: 'open',
              createdAt: '2026-12-21T00:00:00.000Z',
            }),
            { status: 201, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderCatalogRoute(`/products/${OFFER_SANIA.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicProductQueryKey(OFFER_SANIA.product.id), pwpDetail)
      },
    })

    const badges = await screen.findAllByTestId('pwp-badge')
    expect(badges).toHaveLength(1)
    expect(badges[0]).toHaveTextContent('Tebus Murah (PWP)')
    expect(badges[0]).toHaveTextContent('Min belanja Rp 50.000')

    // Open report modal and verify 429 error feedback
    fireEvent.click(screen.getByTestId(`report-offer-button-${pwpWithMin.offerId}`))
    expect(await screen.findByTestId('report-offer-dialog')).toBeInTheDocument()
    fireEvent.change(screen.getByTestId('report-offer-reason'), {
      target: { value: 'wrong_price' },
    })
    fireEvent.change(screen.getByTestId('report-offer-notes'), {
      target: { value: 'Harga berbeda di rak' },
    })
    fireEvent.click(screen.getByTestId('report-offer-submit'))
    expect(await screen.findByTestId('report-offer-error')).toHaveTextContent(
      'Terlalu banyak laporan'
    )

    // Retry with 201 success
    return429 = false
    fireEvent.click(screen.getByTestId('report-offer-submit'))
    expect(await screen.findByTestId('report-offer-success')).toHaveTextContent(
      'Terima kasih, laporan diterima'
    )
    expect(capturedBodies[1]).toEqual({
      reason: 'wrong_price',
      notes: 'Harga berbeda di rak',
      offerVersionId: pwpWithMin.offerVersionId,
    })
  })

  it('renders interactive brochure hotspots, groups split-tile variants, and opens the product popup in fullscreen (#964)', async () => {
    const base = getCatalogFixture('one')
    const sharedBbox: [number, number, number, number] = [0.1, 0.2, 0.5, 0.6]
    const pageSha = base.campaignDetail.pages[0].sha256Hex

    const variantA = {
      ...OFFER_SANIA,
      offerId: '01930000-0000-7000-8000-00000000aa01',
      product: {
        ...OFFER_SANIA.product,
        id: '01930000-0000-7000-8000-00000000ab01',
        name: 'Minyak Goreng 1L',
        sizeLabel: '1 L',
      },
      prices: [{ basis: 'shelf' as const, amount: '18900' }],
      pwpMinSpendIdr: 75000,
      evidence: [
        {
          ...OFFER_SANIA.evidence[0],
          sha256Hex: pageSha,
          bbox: sharedBbox,
        },
      ],
    }

    const variantB = {
      ...OFFER_SANIA,
      offerId: '01930000-0000-7000-8000-00000000aa02',
      product: {
        ...OFFER_SANIA.product,
        id: '01930000-0000-7000-8000-00000000ab02',
        name: 'Minyak Goreng 2L',
        sizeLabel: '2 L',
      },
      prices: [{ basis: 'shelf' as const, amount: '34900' }],
      evidence: [
        {
          ...OFFER_SANIA.evidence[0],
          sha256Hex: pageSha,
          bbox: [0.1004, 0.2002, 0.4998, 0.6001] as [number, number, number, number],
        },
      ],
    }

    const campaignId = base.campaignDetail.campaign.campaignId
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.startsWith(`/api/v1/campaigns/${campaignId}/pages/1/offers`)) {
          return new Response(
            JSON.stringify({
              campaignId,
              campaignRevisionId: base.campaignDetail.campaign.campaignRevisionId,
              pageId: base.campaignDetail.pages[0].pageId,
              pageNo: 1,
              offers: [variantA, variantB],
              meta: base.campaignDetail.meta,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderCatalogRoute(`/campaigns/${campaignId}?view=brochure&page=1`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicCampaignQueryKey(campaignId), {
          ...base.campaignDetail,
          offers: [variantA, variantB],
        })
      },
    })

    const viewer = screen.getByRole('region', { name: /Brosur asli/i })
    // Porcelain brochure section (owner refinement 2027-01-01).
    expect(viewer).toHaveClass('a1-panel')
    expect(viewer).not.toHaveClass('a1-panel-dark')
    const hotspot = await screen.findByTestId('brochure-hotspot-0.100,0.200,0.500,0.600')
    expect(hotspot).toHaveAttribute('aria-label', expect.stringContaining('2 varian'))

    // Click grouped hotspot -> shows both split variants, PWP badge & detail links
    fireEvent.click(hotspot)
    const panel = await screen.findByTestId('brochure-selected-product-panel')
    expect(panel).toHaveClass('text-left', 'text-ink')
    expect(panel).not.toHaveClass('a1-panel')
    const productCards = within(panel).getAllByRole('listitem')
    expect(productCards).toHaveLength(2)
    expect(productCards[0]).toHaveClass(
      'rounded-xl',
      'border',
      'border-a1-gold-line-mid',
      'bg-surface'
    )
    // One combined Brand + Product title row per offer; no separate brand row (#1097).
    expect(
      within(panel).getByRole('heading', { level: 4, name: 'Sania Minyak Goreng 1L' })
    ).toBeInTheDocument()
    expect(
      within(panel).getByRole('heading', { level: 4, name: 'Sania Minyak Goreng 2L' })
    ).toBeInTheDocument()
    expect(within(panel).queryByText('Sania')).not.toBeInTheDocument()
    expect(within(panel).getByText('PWP')).toBeInTheDocument()
    expect(panel.querySelectorAll('a[href^="/products/"]')).toHaveLength(2)

    // Zoom modal also displays clickable hotspots and selected product panel;
    // the fullscreen entry is the hero's ghost button (owner refinement
    // 2027-01-01 — the viewer toolbar was retired).
    fireEvent.click(screen.getByTestId('campaign-open-fullscreen'))
    expect(await screen.findByRole('dialog')).toHaveAttribute('data-testid', 'brochure-fullscreen')
    const zoomHotspot = await screen.findByTestId('brochure-zoom-hotspot-0.100,0.200,0.500,0.600')
    fireEvent.click(zoomHotspot)
    expect(
      within(screen.getByTestId('brochure-zoom-selected-product-panel')).getByRole('heading', {
        level: 4,
        name: 'Sania Minyak Goreng 1L',
      })
    ).toBeInTheDocument()

    // Close fullscreen; hotspots stay on (the Brosur interaktif toggle was
    // retired — interactive mode is always enabled).
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() =>
      expect(screen.queryByTestId('brochure-zoom-selected-product-panel')).not.toBeInTheDocument()
    )
    expect(screen.getByTestId('brochure-hotspot-0.100,0.200,0.500,0.600')).toBeInTheDocument()
  })

  it('keeps the public brochure view at the 12px text floor (#1038)', async () => {
    const base = getCatalogFixture('one')
    const campaignId = base.campaignDetail.campaign.campaignId
    const illustrativeOffer = OFFER_ILLUSTRATIVE_WITH_BBOX

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.startsWith(`/api/v1/campaigns/${campaignId}/pages/1/offers`)) {
          return new Response(
            JSON.stringify({
              campaignId,
              campaignRevisionId: base.campaignDetail.campaign.campaignRevisionId,
              pageId: base.campaignDetail.pages[0].pageId,
              pageNo: 1,
              offers: [illustrativeOffer],
              meta: base.campaignDetail.meta,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderCatalogRoute(`/campaigns/${campaignId}?view=brochure&page=1`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicCampaignQueryKey(campaignId), {
          ...base.campaignDetail,
          // Detail offers are paginated, so the brochure resolves this page's
          // hotspot through the per-page endpoint.
          pageInfo: { hasMore: true, nextCursor: 'cursor-page-2', limit: 1 },
        })
      },
    })

    const hotspot = await screen.findByTestId('brochure-hotspot-0.100,0.200,0.500,0.600')
    fireEvent.click(hotspot)

    // Brand-less offers show their product name alone in the combined title row (#1097).
    const selectedPanel = await screen.findByTestId('brochure-selected-product-panel')
    expect(
      within(selectedPanel).getByRole('heading', {
        level: 4,
        name: 'Ikan Fillet Pangasius/Dori',
      })
    ).toBeInTheDocument()
    // The retired illustrative badge no longer carries public brochure copy; the
    // selected product card still stays at the 12px floor (#1038 B1).
    expect(
      within(selectedPanel).queryByTestId('brochure-selected-illustrative-badge')
    ).not.toBeInTheDocument()
    assertNoSub12pxText(document.body)
  })

  it('keeps upcoming/withdrawn product facts but suppresses product-detail links on Products and brochure hotspots (A1)', async () => {
    for (const status of ['upcoming', 'withdrawn'] as const) {
      const { base, campaignId, detail, pageOffersPayload } = buildPagedCampaign(1)
      const statusDetail: PublicCampaignDetailDto = {
        ...detail,
        status,
        campaign: { ...detail.campaign, status },
      }
      const view = await renderCatalogRoute(`/campaigns/${campaignId}?view=brochure`, {
        seedQueryClient: (qc) => {
          qc.setQueryData(publicMetaQueryKey(), base.meta)
          qc.setQueryData(publicCampaignQueryKey(campaignId), statusDetail)
          qc.setQueryData(publicCampaignPageOffersQueryKey(campaignId, 1), pageOffersPayload(1))
        },
      })

      expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/1')
      fireEvent.click(screen.getByTestId('brochure-hotspot-0.100,0.200,0.500,0.600'))
      const inlinePanel = await screen.findByTestId('brochure-selected-product-panel')
      expect(within(inlinePanel).getByText('Sania Produk Halaman 1')).toBeInTheDocument()
      expect(inlinePanel.querySelectorAll('a[href^="/products/"]')).toHaveLength(0)

      fireEvent.click(screen.getByTestId('campaign-open-fullscreen'))
      expect(await screen.findByRole('dialog')).toHaveAttribute(
        'data-testid',
        'brochure-fullscreen'
      )
      fireEvent.click(await screen.findByTestId('brochure-zoom-hotspot-0.100,0.200,0.500,0.600'))
      const zoomPanel = await screen.findByTestId('brochure-zoom-selected-product-panel')
      expect(within(zoomPanel).getByText('Sania Produk Halaman 1')).toBeInTheDocument()
      expect(zoomPanel.querySelectorAll('a[href^="/products/"]')).toHaveLength(0)

      fireEvent.keyDown(document, { key: 'Escape' })
      await waitFor(() =>
        expect(screen.queryByTestId('brochure-fullscreen')).not.toBeInTheDocument()
      )
      fireEvent.click(screen.getByRole('tab', { name: 'Produk (1)' }))
      const productsTab = screen.getByRole('tab', { name: 'Produk (1)' })
      await waitFor(() => expect(productsTab).toHaveAttribute('aria-selected', 'true'))
      const productsPanel = document.getElementById(
        productsTab.getAttribute('aria-controls') ?? ''
      ) as HTMLElement
      expect(await within(productsPanel).findByText('Sania Produk Halaman 1')).toBeInTheDocument()
      expect(productsPanel.querySelectorAll('a[href^="/products/"]')).toHaveLength(0)
      view.unmount()
    }
  })

  it('keeps product-detail links for current and ended campaign offers (A1)', async () => {
    for (const status of ['current', 'ended'] as const) {
      const { base, campaignId, detail, pageOffersPayload } = buildPagedCampaign(1)
      const statusDetail: PublicCampaignDetailDto = {
        ...detail,
        status,
        campaign: { ...detail.campaign, status },
      }
      const view = await renderCatalogRoute(`/campaigns/${campaignId}?view=brochure`, {
        seedQueryClient: (qc) => {
          qc.setQueryData(publicMetaQueryKey(), base.meta)
          qc.setQueryData(publicCampaignQueryKey(campaignId), statusDetail)
          qc.setQueryData(publicCampaignPageOffersQueryKey(campaignId, 1), pageOffersPayload(1))
        },
      })

      expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/1')
      fireEvent.click(screen.getByTestId('brochure-hotspot-0.100,0.200,0.500,0.600'))
      const inlinePanel = await screen.findByTestId('brochure-selected-product-panel')
      expect(inlinePanel.querySelectorAll('a[href^="/products/"]')).toHaveLength(1)

      fireEvent.click(screen.getByTestId('campaign-open-fullscreen'))
      await screen.findByRole('dialog')
      fireEvent.click(await screen.findByTestId('brochure-zoom-hotspot-0.100,0.200,0.500,0.600'))
      const zoomPanel = await screen.findByTestId('brochure-zoom-selected-product-panel')
      expect(zoomPanel.querySelectorAll('a[href^="/products/"]')).toHaveLength(1)

      fireEvent.keyDown(document, { key: 'Escape' })
      await waitFor(() =>
        expect(screen.queryByTestId('brochure-fullscreen')).not.toBeInTheDocument()
      )
      fireEvent.click(screen.getByRole('tab', { name: 'Produk (1)' }))
      const productsTab = screen.getByRole('tab', { name: 'Produk (1)' })
      await waitFor(() => expect(productsTab).toHaveAttribute('aria-selected', 'true'))
      const productsPanel = document.getElementById(
        productsTab.getAttribute('aria-controls') ?? ''
      ) as HTMLElement
      expect(await within(productsPanel).findByText('Sania Produk Halaman 1')).toBeInTheDocument()
      expect(productsPanel.querySelectorAll('a[href^="/products/"]')).toHaveLength(1)
      view.unmount()
    }
  })

  it('lists all 15 page offers on Products and pages the Brochure through all 15 pages (#1046)', async () => {
    const base = getCatalogFixture('one')
    const campaignId = base.campaignDetail.campaign.campaignId
    const pageOffer = (pageNo: number, sha256Hex: string) =>
      makeOffer({
        offerId: `01930000-0000-7000-8000-0000000011${String(pageNo).padStart(2, '0')}`,
        productId: `01930000-0000-7000-8000-0000000021${String(pageNo).padStart(2, '0')}`,
        product: {
          ...OFFER_SANIA.product,
          id: `01930000-0000-7000-8000-0000000021${String(pageNo).padStart(2, '0')}`,
          name: `Produk Halaman ${pageNo}`,
        },
        evidence: [{ ...OFFER_SANIA.evidence[0], sha256Hex, bbox: [0.1, 0.2, 0.5, 0.6], pageNo }],
      })
    const pages = Array.from({ length: 15 }, (_, idx) => {
      const pageNo = idx + 1
      return {
        ...base.campaignDetail.pages[0],
        pageId: `01930000-0000-7000-8000-0000000091${String(pageNo).padStart(2, '0')}`,
        pageNo,
        sha256Hex: String(pageNo).padStart(64, '0'),
      }
    })
    const offers = pages.map((page) => pageOffer(page.pageNo, page.sha256Hex))
    const detail = {
      ...base.campaignDetail,
      campaign: { ...base.campaignDetail.campaign, pageCount: 15, verifiedOfferCount: 15 },
      pages,
      offers: offers.slice(0, 3),
      pageOfferCount: 15,
      pageInfo: { hasMore: true, nextCursor: 'cursor-page-4', limit: 3 },
    }
    const seed = (qc: ReturnType<typeof createWebQueryClient>) => {
      qc.setQueryData(publicMetaQueryKey(), base.meta)
      qc.setQueryData(publicCampaignQueryKey(campaignId), detail)
      pages.forEach((page, idx) => {
        qc.setQueryData(publicCampaignPageOffersQueryKey(campaignId, page.pageNo), {
          campaignId,
          campaignRevisionId: detail.campaign.campaignRevisionId,
          pageId: page.pageId,
          pageNo: page.pageNo,
          offers: [offers[idx]!],
          meta: detail.meta,
        })
      })
    }

    const first = await renderCatalogRoute(`/campaigns/${campaignId}?view=products`, {
      seedQueryClient: seed,
    })
    const productsTab = await screen.findByRole('tab', { name: 'Produk (15)' })
    const productsPanel = document.getElementById(
      productsTab.getAttribute('aria-controls') ?? ''
    ) as HTMLElement
    expect(productsTab).toHaveAttribute('aria-selected', 'true')
    expect(within(productsPanel).getAllByTestId('offer-tile')).toHaveLength(15)
    for (let pageNo = 1; pageNo <= 15; pageNo++) {
      expect(within(productsPanel).getByText(`Sania Produk Halaman ${pageNo}`)).toBeInTheDocument()
    }
    expect(within(productsPanel).queryByTestId('campaign-items-pager')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'Brosur (15)' }))
    expect(
      await screen.findByRole('region', { name: 'Brosur asli (15 halaman)' })
    ).toBeInTheDocument()
    const pageMarker = () => screen.getByTestId('campaign-brochure-pager-page')
    const prev = screen.getByTestId('campaign-brochure-pager-prev')
    const next = screen.getByTestId('campaign-brochure-pager-next')
    expect(pageMarker()).toHaveTextContent('1/15')
    expect(prev).toBeDisabled()
    expect(next).toBeEnabled()

    for (let pageNo = 2; pageNo <= 15; pageNo++) {
      fireEvent.click(next)
      await waitFor(() => expect(pageMarker()).toHaveTextContent(`${pageNo}/15`))
      await waitFor(() =>
        expect(first.router.state.location.search).toMatchObject({
          page: pageNo,
        })
      )
      if (pageNo < 15) {
        expect(prev).toBeEnabled()
        expect(next).toBeEnabled()
      }
    }
    expect(next).toBeDisabled()
    expect(prev).toBeEnabled()

    fireEvent.click(prev)
    await waitFor(() => expect(pageMarker()).toHaveTextContent('14/15'))
    await waitFor(() => expect(first.router.state.location.search).toMatchObject({ page: 14 }))
    first.unmount()

    // Out-of-range ?page= clamps to the last brochure page; prev returns to 14.
    const clamped = await renderCatalogRoute(`/campaigns/${campaignId}?page=99`, {
      seedQueryClient: seed,
    })
    expect(await screen.findByRole('tab', { name: 'Produk (15)' })).toBeInTheDocument()
    await waitFor(() => expect(clamped.router.state.location.search).toMatchObject({ page: 15 }))
    fireEvent.click(screen.getByRole('tab', { name: 'Brosur (15)' }))
    await waitFor(() => expect(pageMarker()).toHaveTextContent('15/15'))
    expect(screen.getByTestId('campaign-brochure-pager-next')).toBeDisabled()
    fireEvent.click(screen.getByTestId('campaign-brochure-pager-prev'))
    await waitFor(() => expect(pageMarker()).toHaveTextContent('14/15'))
    await waitFor(() => expect(clamped.router.state.location.search).toMatchObject({ page: 14 }))
    clamped.unmount()

    // English copy names the product and brochure counts too.
    await renderCatalogRoute(`/campaigns/${campaignId}`, {
      locale: 'en',
      seedQueryClient: seed,
    })
    expect(await screen.findByRole('tab', { name: 'Products (15)' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Brochure (15)' })).toBeInTheDocument()
  })

  it('shows a page-offers error with retry even when detail.offers has a matching fallback (#1046)', async () => {
    const { campaignId, pages, detail, pageOffersPayload, seedDetail } = buildPagedCampaign(2)
    let page2Requests = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.startsWith(`/api/v1/campaigns/${campaignId}/pages/2/offers`)) {
          page2Requests += 1
          if (page2Requests === 1) {
            return new Response(JSON.stringify({ error: 'internal_error', message: 'boom' }), {
              status: 500,
              headers: { 'content-type': 'application/json' },
            })
          }
          return new Response(JSON.stringify(pageOffersPayload(2)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    // detail.offers contains the page-2 offer, so fallbackPageOffers is non-empty:
    // the error must still win over rendering that partial fallback slice.
    expect(
      detail.offers.some((offer) =>
        offer.evidence.some((evidence) => evidence.sha256Hex === pages[1].sha256Hex)
      )
    ).toBe(true)

    const view = await renderCatalogRoute(`/campaigns/${campaignId}?page=2&view=products`, {
      seedQueryClient: (qc) => {
        seedDetail(qc)
        qc.setQueryData(publicCampaignPageOffersQueryKey(campaignId, 1), pageOffersPayload(1))
      },
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('Server sedang mengalami gangguan')
    expect(screen.queryByText('Sania Produk Halaman 2')).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Produk (2)' })).toBeInTheDocument()
    expect(page2Requests).toBe(1)

    fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }))
    expect(await screen.findByText('Sania Produk Halaman 2')).toBeInTheDocument()
    expect(await screen.findByRole('tab', { name: 'Produk (2)' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(page2Requests).toBe(2)
    view.unmount()
  })

  it('shows one honest no-offers notice regardless of campaign status (#1046, owner refinement 2027-01-02)', async () => {
    const current = buildPagedCampaign(2)
    const emptyPageDetail: PublicCampaignDetailDto = {
      ...current.detail,
      offers: [],
      pageOfferCount: 0,
    }
    const currentView = await renderCatalogRoute(`/campaigns/${current.campaignId}?view=products`, {
      seedQueryClient: (qc) => {
        current.seedDetail(qc, emptyPageDetail)
        for (const pageNo of [1, 2]) {
          qc.setQueryData(
            publicCampaignPageOffersQueryKey(current.campaignId, pageNo),
            current.pageOffersPayload(pageNo, [])
          )
        }
      },
    })
    expect(
      await screen.findByText('Belum ada promo aktif yang ditampilkan untuk brosur ini.')
    ).toBeInTheDocument()
    expect(await screen.findByRole('tab', { name: 'Produk (0)' })).toBeInTheDocument()
    currentView.unmount()

    // The retired "inactive brochure" notice claimed non-current brochures hide
    // their promos — they do not (offers stay readable for ended campaigns).
    const archivedDetail: PublicCampaignDetailDto = {
      ...emptyPageDetail,
      status: 'ended',
      campaign: { ...emptyPageDetail.campaign, status: 'ended' },
    }
    const archivedView = await renderCatalogRoute(
      `/campaigns/${current.campaignId}?view=products`,
      {
        seedQueryClient: (qc) => {
          current.seedDetail(qc, archivedDetail)
          for (const pageNo of [1, 2]) {
            qc.setQueryData(
              publicCampaignPageOffersQueryKey(current.campaignId, pageNo),
              current.pageOffersPayload(pageNo, [])
            )
          }
        },
      }
    )
    expect(
      await screen.findByText('Belum ada promo aktif yang ditampilkan untuk brosur ini.')
    ).toBeInTheDocument()
    expect(
      screen.queryByText(
        'Brosur ini tidak sedang aktif sehingga promonya tidak ditayangkan sebagai promo berlaku.'
      )
    ).not.toBeInTheDocument()
    archivedView.unmount()
  })

  it('shows the detail page count while page-offer queries are pending (#1046)', async () => {
    const { campaignId, detail, seedDetail } = buildPagedCampaign(2)
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {}))
    )
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?view=products`, {
      seedQueryClient: (qc) => seedDetail(qc, { ...detail, offers: [] }),
    })
    expect(await screen.findByRole('tab', { name: 'Produk (2)' })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Produk (0)' })).not.toBeInTheDocument()
    const loadingLabel = await screen.findByText('Memuat data promo…')
    expect(loadingLabel.closest('[aria-busy="true"]')).not.toBeNull()
    expect(screen.queryByTestId('offer-tile')).not.toBeInTheDocument()
    view.unmount()
  })

  it('drops ?page when paging back from page 2 to page 1 (#1046)', async () => {
    const { campaignId, seedDetail, pageOffersPayload } = buildPagedCampaign(2)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?view=brochure&page=2`, {
      seedQueryClient: (qc) => {
        seedDetail(qc)
        qc.setQueryData(publicCampaignPageOffersQueryKey(campaignId, 1), pageOffersPayload(1))
        qc.setQueryData(publicCampaignPageOffersQueryKey(campaignId, 2), pageOffersPayload(2))
      },
    })
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/2')
    fireEvent.click(screen.getByTestId('campaign-brochure-pager-prev'))
    await waitFor(() =>
      expect(screen.getByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/2')
    )
    await waitFor(() => {
      const search = view.router.state.location.search as { page?: number }
      expect(search.page).toBeUndefined()
    })
    view.unmount()
  })
})

describe('one date model, URL search, chips, promo window (#998/#1005)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('queries Home with search.date as asOf, normalises /?to=, and carries the date into the section Lihat semua link', async () => {
    const dated = await renderCatalogRoute('/?fixture=one&date=2026-12-01')
    expect((await screen.findAllByText('Sania Minyak Goreng Pouch')).length).toBeGreaterThanOrEqual(
      1
    )
    expect(dated.queryClient.getQueryState(publicHomeQueryKey(null, '2026-12-01'))).toMatchObject({
      status: 'success',
    })
    dated.unmount()

    // The hero's static "Lihat semua promo" pill is gone (#996); the date now
    // rides on the "Baru diverifikasi" section link. Give the payload a
    // newly-approved offer so that section renders.
    const one = getCatalogFixture('one')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/v1/meta')) {
          return new Response(JSON.stringify(one.meta), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.includes('/api/v1/home')) {
          const base = one.homeByRegion[FIXTURE_REGION_JKT_ID]
          return new Response(JSON.stringify({ ...base, newlyApproved: [OFFER_LONG] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })
      })
    )
    const withSections = await renderCatalogRoute('/?date=2026-12-01')
    const link = await screen.findByRole('link', { name: 'Lihat semua' })
    expect(link.getAttribute('href')).toContain('date=2026-12-01')
    // The short "See all" label still fills a 44x44 target (#1038 QA-F4).
    expect(link).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    withSections.unmount()

    // A legacy range link behaves as the single date it always was.
    const legacy = await renderCatalogRoute('/?fixture=one&to=2026-12-26')
    expect((await screen.findAllByText('Sania Minyak Goreng Pouch')).length).toBeGreaterThanOrEqual(
      1
    )
    expect(legacy.router.state.location.search).toMatchObject({ date: '2026-12-26' })
    expect(legacy.router.state.location.search).not.toHaveProperty('from')
    expect(legacy.queryClient.getQueryState(publicHomeQueryKey(null, '2026-12-26'))).toMatchObject({
      status: 'success',
    })
    legacy.unmount()
  })

  it('shows one removable chip per filter; removing one keeps the other; Hapus semua keeps the region', async () => {
    const { router, unmount } = await renderCatalogRoute(
      `/promos?fixture=null-category&region=${FIXTURE_REGION_JKT_ID}&date=2026-12-01&q=chips`
    )
    expect(await screen.findByText('chips')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus filter chips' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: `Hapus filter ${formatWibDate('2026-12-01', 'id')}`,
      })
    ).toBeInTheDocument()

    // Removing the date chip leaves the query chip (and region) in place.
    fireEvent.click(
      screen.getByRole('button', { name: `Hapus filter ${formatWibDate('2026-12-01', 'id')}` })
    )
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        q: 'chips',
        region: FIXTURE_REGION_JKT_ID,
      })
      expect(router.state.location.search).not.toHaveProperty('date')
    })
    expect(screen.getByRole('button', { name: 'Hapus filter chips' })).toBeInTheDocument()
    unmount()
  })

  it('Hapus semua clears both chips and keeps the region', async () => {
    const { router, unmount } = await renderCatalogRoute(
      `/promos?fixture=null-category&region=${FIXTURE_REGION_JKT_ID}&date=2026-12-01&q=chips`
    )
    expect(await screen.findByText('chips')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Hapus semua' }))
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ region: FIXTURE_REGION_JKT_ID })
      expect(router.state.location.search).not.toHaveProperty('q')
      expect(router.state.location.search).not.toHaveProperty('date')
    })
    expect(screen.queryByRole('button', { name: 'Hapus semua' })).not.toBeInTheDocument()
    unmount()
  })

  it('promoRange null disables the date trigger with the honest copy', async () => {
    const one = getCatalogFixture('one')
    const metaNoWindow = { ...one.meta, promoRange: null }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/v1/meta')) {
          return new Response(JSON.stringify(metaNoWindow), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response(JSON.stringify(one.offersByRegion[FIXTURE_REGION_JKT_ID]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      })
    )
    await renderCatalogRoute('/promos')
    const trigger = await screen.findByRole('button', { name: 'Pilih tanggal' })
    await waitFor(() => expect(trigger).toBeDisabled())
    expect(trigger).toHaveAttribute('title', 'Belum ada promo terjadwal')
    expect(trigger).toHaveAttribute('aria-describedby', 'date-no-window')
    expect(screen.getByText('Belum ada promo terjadwal')).toBeInTheDocument()
  })

  it('a date with no offers shows the no-result body naming the promo window', async () => {
    await renderCatalogRoute('/promos?fixture=one&date=2026-12-20')
    const body = await screen.findByText(
      /Tidak ada promo yang berlaku pada .* 20 Des 2026\. Promo berlaku 21 Nov – 16 Des 2026\./,
      {},
      { timeout: 3000 }
    )
    expect(body).toBeInTheDocument()
  })

  it('a query + date miss names both the query and the date without quoting the date', async () => {
    // 2026-12-01 has promos in the fixture; the combined body explains the
    // query miss on that date without the date-only promo-window sentence.
    await renderCatalogRoute('/promos?fixture=one&date=2026-12-01&q=zzz')
    expect(
      await screen.findByText(/Tidak ada promo untuk “zzz” yang berlaku pada .* 1 Des 2026\./)
    ).toBeInTheDocument()
    expect(screen.queryByText(/Promo berlaku/)).not.toBeInTheDocument()
  })

  it('shows the last-checked line in the /promos no-result panel in id and en (#1069)', async () => {
    const idRender = await renderCatalogRoute('/promos?fixture=one&q=zzzzqqq')
    expect(
      await screen.findByText(
        'Tidak ada promo untuk “zzzzqqq”. Cek ejaannya atau coba kata kunci lain.'
      )
    ).toBeInTheDocument()
    expect(screen.getByText('Terakhir diperiksa 1 Des 2026, 09.15 WIB')).toBeInTheDocument()
    // The query chip is the single reset; the panel adds no duplicate button (#1049).
    expect(screen.getByRole('button', { name: 'Hapus filter zzzzqqq' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reset filter' })).not.toBeInTheDocument()
    idRender.unmount()

    const enRender = await renderCatalogRoute('/promos?fixture=one&q=zzzzqqq', { locale: 'en' })
    expect(
      await screen.findByText('No promos for “zzzzqqq”. Check the spelling or try another keyword.')
    ).toBeInTheDocument()
    expect(screen.getByText('Last checked 1 Dec 2026, 09:15 WIB')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove filter zzzzqqq' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reset filters' })).not.toBeInTheDocument()
    enRender.unmount()
  })

  it('picker disables days outside the promo window, marks today, and has no range presets', () => {
    const i18n = createI18nInstance('id')
    // The modal reads the wall clock (todayJakarta()); pin it to a fixed
    // mid-month instant so today, the today±2 window and the rendered grid
    // month stay on one calendar page on every run (#1328 — from the real
    // clock, the +1d probe crossed into the next month on a month's last
    // day, and the grid renders the cursor month only, so the cell was
    // missing and the lookup threw).
    vi.useFakeTimers({ now: new Date('2027-01-15T10:00:00+07:00'), toFake: ['Date'] })
    // Under the pinned clock todayJakarta() is 2027-01-15; the probes below
    // derive from it exactly like the component does.
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
    const shiftIso = (days: number): string => {
      const date = new Date(`${today}T00:00:00Z`)
      date.setUTCDate(date.getUTCDate() + days)
      return date.toISOString().slice(0, 10)
    }
    const dayLabel = (iso: string): string =>
      new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        weekday: 'long',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(new Date(`${iso}T12:00:00Z`))

    render(
      <I18nextProvider i18n={i18n}>
        <DatePickerModal open minDate={shiftIso(-2)} maxDate={shiftIso(2)} onClose={() => {}} />
      </I18nextProvider>
    )
    // Today is inside the window: enabled and marked as today.
    const todayCell = screen.getByRole('button', { name: `${dayLabel(today)} (Hari ini)` })
    expect(todayCell).toBeEnabled()
    expect(todayCell).toHaveAttribute('aria-current', 'date')
    // A day outside the window renders disabled and cannot be selected.
    const outsideDay = screen.getByRole('button', { name: dayLabel(shiftIso(-10)) })
    expect(outsideDay).toBeDisabled()
    expect(outsideDay).toHaveAttribute('aria-disabled', 'true')
    // A day inside the window is selectable.
    expect(screen.getByRole('button', { name: dayLabel(shiftIso(1)) })).toBeEnabled()
    // The unified picker offers the Hari ini preset whenever today sits inside
    // the window (owner UI pass 2027-01-01); the today-marked grid cell is a
    // different element.
    expect(screen.getAllByRole('button', { name: /^Hari ini$/ })).toHaveLength(1)
  })

  it('picker opens on the window first month when today sits outside it', () => {
    const i18n = createI18nInstance('id')
    render(
      <I18nextProvider i18n={i18n}>
        <DatePickerModal open minDate="2027-03-01" maxDate="2027-03-10" onClose={() => {}} />
      </I18nextProvider>
    )
    expect(screen.getByText('Maret 2027')).toBeInTheDocument()
    // The header names the window in words (owner review 2027-01-01: labelled
    // so its purpose is explicit).
    expect(screen.getByText('Promo terbit: 1 Mar – 10 Mar 2027')).toBeInTheDocument()
  })

  it('picker re-anchors to the window first month when meta resolves after mount', async () => {
    // Cold load: the modal is mounted with the page while meta is pending,
    // and the window (1–10 Mar 2027) arrives after today is already outside
    // it. The picker must still open on March 2027 with enabled days.
    const one = getCatalogFixture('one')
    const metaFutureWindow = { ...one.meta, promoRange: { from: '2027-03-01', to: '2027-03-10' } }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/v1/meta')) {
          await new Promise((resolve) => setTimeout(resolve, 20))
          return new Response(JSON.stringify(metaFutureWindow), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response(JSON.stringify(one.offersByRegion[FIXTURE_REGION_JKT_ID]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      })
    )
    const { queryClient } = await renderCatalogRoute('/promos')
    const trigger = await screen.findByRole('button', { name: 'Pilih tanggal' })
    // The trigger is enabled while meta is still pending, too: click only
    // once the window (1–10 Mar 2027) has actually landed in the cache.
    await waitFor(() =>
      expect(queryClient.getQueryState(publicMetaQueryKey())).toMatchObject({ status: 'success' })
    )
    fireEvent.click(trigger)
    expect(screen.getByText('Maret 2027')).toBeInTheDocument()
    const dayLabel = (iso: string): string =>
      new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        weekday: 'long',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(new Date(`${iso}T12:00:00Z`))
    expect(screen.getByRole('button', { name: dayLabel('2027-03-01') })).toBeEnabled()
    expect(screen.getByRole('button', { name: dayLabel('2027-03-10') })).toBeEnabled()
  })

  it('a selected day outside the window renders muted, not selected, and stays disabled', () => {
    const i18n = createI18nInstance('id')
    const dayLabel = (iso: string): string =>
      new Intl.DateTimeFormat('id-ID', {
        timeZone: 'Asia/Jakarta',
        weekday: 'long',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(new Date(`${iso}T12:00:00Z`))
    render(
      <I18nextProvider i18n={i18n}>
        <DatePickerModal
          open
          selectedDate="2027-03-20"
          minDate="2027-03-01"
          maxDate="2027-03-10"
          onClose={() => {}}
        />
      </I18nextProvider>
    )
    const cell = screen.getByRole('button', { name: dayLabel('2027-03-20') })
    expect(cell).toBeDisabled()
    expect(cell).toHaveAttribute('aria-disabled', 'true')
    expect(cell).toHaveAttribute('aria-pressed', 'false')
    expect(cell).not.toHaveClass('bg-berry')
    expect(cell).toHaveClass('text-ink-3/60')
  })
})

describe('promos date-range mode (#1140)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    window.localStorage.clear()
    vi.unstubAllGlobals()
  })

  const dayButton = (iso: string, locale: 'id' | 'en' = 'id') =>
    screen.getByRole('button', {
      name: new RegExp(`^${formatWibDate(iso, locale)}( \\((Hari ini|Today)\\))?$`),
    })
  const todayJakarta = () =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
  const shiftIso = (iso: string, days: number) => {
    const date = new Date(`${iso}T00:00:00Z`)
    date.setUTCDate(date.getUTCDate() + days)
    return date.toISOString().slice(0, 10)
  }
  const modal = (props: Partial<Parameters<typeof DatePickerModal>[0]>) =>
    render(
      <I18nextProvider i18n={createI18nInstance('id')}>
        <DatePickerModal open onClose={() => {}} {...props} />
      </I18nextProvider>
    )

  // TODO(owner UI pass 2027-01-01): the single/range radiogroup and the modal
  // description are retired by the unified tap flow; rewrite this case for the
  // new apply rules (start-only = single date, start+end = range).
  it.skip('switches single/range with a radiogroup, applies only when complete, and shades the union (#1140)', () => {
    const onSelectDate = vi.fn()
    const onSelectRange = vi.fn()
    const onClose = vi.fn()
    modal({
      selectedDate: '2026-12-02',
      minDate: '2026-11-21',
      maxDate: '2026-12-16',
      onSelectDate,
      onSelectRange,
      onClose,
    })

    const group = screen.getByRole('radiogroup', { name: 'Mode tanggal' })
    const single = within(group).getByRole('radio', { name: 'Satu tanggal' })
    const range = within(group).getByRole('radio', { name: 'Rentang tanggal' })
    expect(single).toHaveAttribute('aria-checked', 'true')
    expect(single).toHaveAttribute('tabindex', '0')
    expect(range).toHaveAttribute('aria-checked', 'false')
    expect(range).toHaveAttribute('tabindex', '-1')
    expect(single).toHaveClass('min-h-[44px]')
    expect(range).toHaveClass('min-h-[44px]')
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(
      'Tampilkan promo yang aktif pada tanggal WIB tertentu.'
    )

    // Single mode is unchanged: selected day is a berry endpoint and the apply
    // button is the single-date one.
    const day2 = dayButton('2026-12-02')
    expect(day2).toHaveAttribute('aria-pressed', 'true')
    expect(day2).toHaveClass('a1-berry-cta', 'a1-berry-cta-active', 'text-white')
    expect(screen.getByRole('button', { name: 'Terapkan tanggal' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Terapkan rentang' })).not.toBeInTheDocument()

    // Arrow keys move between the radios and switch mode without applying.
    fireEvent.keyDown(single, { key: 'ArrowRight' })
    expect(range).toHaveAttribute('aria-checked', 'true')
    expect(range).toHaveAttribute('tabindex', '0')
    expect(single).toHaveAttribute('tabindex', '-1')
    expect(range).toHaveFocus()
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(
      'Tampilkan promo yang berlaku di rentang tanggal WIB.'
    )
    expect(onSelectDate).not.toHaveBeenCalled()
    expect(onSelectRange).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()

    // Single date becomes the pending range start.
    const status = screen.getByRole('status')
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status).toHaveAttribute('aria-atomic', 'true')
    expect(status).toHaveTextContent(
      `Mulai ${formatWibDate('2026-12-02', 'id')}. Pilih tanggal selesai.`
    )
    expect(day2).toHaveAttribute('aria-pressed', 'true')
    const apply = screen.getByRole('button', { name: 'Terapkan rentang' })
    expect(apply).toBeDisabled()
    expect(apply).toHaveAttribute('aria-disabled', 'true')
    expect(apply).toHaveAttribute('aria-describedby', status.id)
    expect(apply).toHaveClass('min-h-[44px]')

    // Tapping an end completes the range; interior days get gold wash, endpoints berry.
    fireEvent.click(dayButton('2026-12-05'))
    expect(status).toHaveTextContent(
      `Rentang dipilih: ${formatWibDateRange('2026-12-02', '2026-12-05', 'id')}`
    )
    expect(apply).toBeEnabled()
    expect(apply).not.toHaveAttribute('aria-disabled')
    expect(apply).not.toHaveAttribute('aria-describedby')
    const day3 = dayButton('2026-12-03')
    expect(day3).toHaveClass('bg-a1-gold-wash-14', 'text-a1-espresso')
    expect(day3).not.toHaveClass('a1-berry-cta')
    expect(day3).toHaveAttribute('aria-pressed', 'false')
    expect(day2).toHaveClass('a1-berry-cta', 'a1-berry-cta-active', 'text-white')
    expect(dayButton('2026-12-05')).toHaveClass('a1-berry-cta', 'a1-berry-cta-active', 'text-white')

    fireEvent.click(apply)
    expect(onSelectRange).toHaveBeenCalledWith({ from: '2026-12-02', to: '2026-12-05' })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSelectDate).not.toHaveBeenCalled()
  })

  it('applies the unified tap rules: equal clears, earlier swaps, complete tap restarts; start-only applies a single date (owner UI pass 2027-01-01)', () => {
    const onSelectDate = vi.fn()
    const onSelectRange = vi.fn()
    modal({
      minDate: '2026-12-01',
      maxDate: '2026-12-20',
      onSelectDate,
      onSelectRange,
    })
    const status = screen.getByRole('status')
    // With no draft the single-date apply is the visible label and is disabled.
    let apply = screen.getByRole('button', { name: 'Terapkan' })
    expect(status).toHaveTextContent('Pilih tanggal mulai.')
    expect(apply).toBeDisabled()

    // No start -> any tap sets the start and asks for an end (or a direct apply).
    fireEvent.click(dayButton('2026-12-10'))
    expect(status).toHaveTextContent(
      'Pilih tanggal selesai untuk rentang, atau terapkan langsung untuk satu tanggal.'
    )
    apply = screen.getByRole('button', { name: 'Terapkan' })
    expect(apply).toBeEnabled()

    // A start-only draft applies the single date.
    fireEvent.click(apply)
    expect(onSelectDate).toHaveBeenCalledWith('2026-12-10')
    expect(onSelectRange).not.toHaveBeenCalled()

    // Tapping the pending start clears the selection.
    fireEvent.click(dayButton('2026-12-10'))
    expect(status).toHaveTextContent('Pilih tanggal mulai.')
    expect(screen.getByRole('button', { name: 'Terapkan' })).toBeDisabled()

    // Tapping a day earlier than the start swaps the endpoints and completes.
    fireEvent.click(dayButton('2026-12-10'))
    fireEvent.click(dayButton('2026-12-05'))
    expect(status).toHaveTextContent(
      `Rentang dipilih: ${formatWibDateRange('2026-12-05', '2026-12-10', 'id')}`
    )
    apply = screen.getByRole('button', { name: 'Terapkan rentang' })
    expect(apply).toBeEnabled()
    expect(dayButton('2026-12-05')).toHaveAttribute('aria-pressed', 'true')
    expect(dayButton('2026-12-10')).toHaveAttribute('aria-pressed', 'true')
    expect(dayButton('2026-12-07')).toHaveClass('bg-a1-gold-wash-14', 'text-a1-espresso')

    // Tapping any day on a complete range starts a fresh selection.
    fireEvent.click(dayButton('2026-12-08'))
    expect(status).toHaveTextContent(
      'Pilih tanggal selesai untuk rentang, atau terapkan langsung untuk satu tanggal.'
    )
    expect(screen.getByRole('button', { name: 'Terapkan' })).toBeEnabled()
    expect(dayButton('2026-12-05')).toHaveAttribute('aria-pressed', 'false')
    expect(dayButton('2026-12-10')).toHaveAttribute('aria-pressed', 'false')
    expect(dayButton('2026-12-08')).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(dayButton('2026-12-12'))
    fireEvent.click(screen.getByRole('button', { name: 'Terapkan rentang' }))
    expect(onSelectRange).toHaveBeenCalledWith({ from: '2026-12-08', to: '2026-12-12' })
  })

  it('shades cross-month and cross-year range interiors on both months (#1140)', () => {
    modal({
      selectedRange: { from: '2026-11-28', to: '2027-01-03' },
      minDate: '2026-11-21',
      maxDate: '2027-01-10',
    })
    expect(screen.getByText('November 2026')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(
      `Rentang dipilih: ${formatWibDateRange('2026-11-28', '2027-01-03', 'id')}`
    )
    expect(dayButton('2026-11-28')).toHaveAttribute('aria-pressed', 'true')
    expect(dayButton('2026-11-28')).toHaveClass('a1-berry-cta', 'a1-berry-cta-active', 'text-white')
    expect(dayButton('2026-11-29')).toHaveClass('bg-a1-gold-wash-14', 'text-a1-espresso')
    expect(dayButton('2026-11-29')).not.toHaveClass('a1-berry-cta')

    fireEvent.click(screen.getByRole('button', { name: 'Bulan berikutnya' }))
    expect(screen.getByText('Desember 2026')).toBeInTheDocument()
    expect(dayButton('2026-12-01')).toHaveClass('bg-a1-gold-wash-14', 'text-a1-espresso')
    expect(dayButton('2026-12-31')).toHaveClass('bg-a1-gold-wash-14', 'text-a1-espresso')

    fireEvent.click(screen.getByRole('button', { name: 'Bulan berikutnya' }))
    expect(screen.getByText('Januari 2027')).toBeInTheDocument()
    expect(dayButton('2027-01-01')).toHaveClass('bg-a1-gold-wash-14', 'text-a1-espresso')
    expect(dayButton('2027-01-02')).toHaveClass('bg-a1-gold-wash-14', 'text-a1-espresso')
    const janEnd = dayButton('2027-01-03')
    expect(janEnd).toHaveAttribute('aria-pressed', 'true')
    expect(janEnd).toHaveClass('a1-berry-cta', 'a1-berry-cta-active', 'text-white')
    expect(dayButton('2027-01-04')).not.toHaveClass('bg-a1-gold-wash-14')
    expect(dayButton('2027-01-04')).toHaveAttribute('aria-pressed', 'false')
  })

  it('shows presets only when their full span is inside the promo window and applies immediately (#1140)', () => {
    const today = todayJakarta()
    const next7End = shiftIso(today, 6)
    const onSelectDate = vi.fn()
    const onSelectRange = vi.fn()
    const onClose = vi.fn()

    const full = modal({
      minDate: shiftIso(today, -2),
      maxDate: shiftIso(today, 10),
      onSelectDate,
      onSelectRange,
      onClose,
    })
    const todayPreset = screen.getByRole('button', { name: 'Hari ini' })
    const next7Preset = screen.getByRole('button', { name: '7 hari ke depan' })
    expect(todayPreset).toHaveClass('min-h-[44px]')
    expect(next7Preset).toHaveClass('min-h-[44px]')
    fireEvent.click(next7Preset)
    expect(onSelectRange).toHaveBeenCalledWith({ from: today, to: next7End })
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onSelectDate).not.toHaveBeenCalled()
    full.unmount()

    const short = modal({
      minDate: shiftIso(today, -1),
      maxDate: shiftIso(today, 2),
      onSelectDate,
      onSelectRange,
      onClose: vi.fn(),
    })
    expect(screen.getByRole('button', { name: 'Hari ini' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '7 hari ke depan' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Hari ini' }))
    expect(onSelectDate).toHaveBeenCalledWith(today)
    short.unmount()

    modal({
      minDate: shiftIso(today, -60),
      maxDate: shiftIso(today, -50),
    })
    expect(screen.queryByRole('button', { name: 'Hari ini' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '7 hari ke depan' })).not.toBeInTheDocument()
  })

  it('clears both keys or the single date from Semua promo aktif and closes (#1140)', () => {
    const onSelectDate = vi.fn()
    const onSelectRange = vi.fn()
    const onClose = vi.fn()
    const rangeView = modal({
      selectedRange: { from: '2026-12-01', to: '2026-12-05' },
      onSelectDate,
      onSelectRange,
      onClose,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Semua promo aktif' }))
    expect(onSelectRange).toHaveBeenCalledWith(undefined)
    expect(onSelectDate).toHaveBeenCalledWith(undefined)
    expect(onClose).toHaveBeenCalledTimes(1)
    rangeView.unmount()

    onSelectRange.mockClear()
    onSelectDate.mockClear()
    onClose.mockClear()
    modal({
      selectedDate: '2026-12-02',
      onSelectDate,
      onSelectRange,
      onClose,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Semua promo aktif' }))
    expect(onSelectDate).toHaveBeenCalledWith(undefined)
    expect(onSelectRange).toHaveBeenCalledWith(undefined)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('gives the Home modal the unified tap flow with a start-only apply (#1140, owner UI pass 2027-01-01)', async () => {
    const { router } = await renderCatalogRoute('/?fixture=one')
    fireEvent.click(await screen.findByRole('button', { name: 'Pilih tanggal' }))
    const dialog = screen.getByRole('dialog')
    // No mode switcher: one tap flow covers single dates and ranges. The
    // fixture window (21 Nov – 16 Des 2026) excludes today, so no presets.
    expect(within(dialog).queryByRole('radiogroup')).not.toBeInTheDocument()
    expect(
      within(dialog).queryByRole('button', { name: '7 hari ke depan' })
    ).not.toBeInTheDocument()
    const apply = within(dialog).getByRole('button', { name: 'Terapkan' })
    expect(apply).toBeDisabled()
    expect(apply.parentElement).toHaveClass('sticky')

    // A start-only draft applies the single date.
    fireEvent.click(dayButton('2026-11-28'))
    expect(apply).toBeEnabled()
    fireEvent.click(apply)
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ date: '2026-11-28' })
      expect(router.state.location.search).not.toHaveProperty('dateTo')
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('wires the Promos modal range through apply, chip, count, trigger and fixture overlap (#1140)', async () => {
    const { router } = await renderCatalogRoute(
      `/promos?fixture=one&region=${FIXTURE_REGION_JKT_ID}`
    )
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Pilih tanggal' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(dayButton('2026-11-28'))
    fireEvent.click(screen.getByRole('button', { name: 'Bulan berikutnya' }))
    fireEvent.click(dayButton('2026-12-04'))
    expect(within(dialog).getByRole('status')).toHaveTextContent(
      'Rentang dipilih: 28 Nov – 4 Des 2026'
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Terapkan rentang' }))
    await waitFor(() => {
      const search = router.state.location.search as Record<string, unknown>
      expect(search.date).toBe('2026-11-28')
      expect(search.dateTo).toBe('2026-12-04')
      expect(search.region).toBe(FIXTURE_REGION_JKT_ID)
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Slab trigger drops the year; the chip and count clause keep it.
    const trigger = await screen.findByRole('button', { name: '28 Nov – 4 Des' })
    expect(trigger).toHaveClass('min-h-[44px]')
    expect(
      screen.getByRole('button', { name: 'Hapus filter 28 Nov – 4 Des 2026' })
    ).toBeInTheDocument()
    expect(
      screen.getByText('Menampilkan 1 dari 1 promo pada 28 Nov – 4 Des 2026')
    ).toBeInTheDocument()
    // OfferTile asOf is the range start (28 Nov → 6 days left), not the clock.
    expect(screen.getByText('6 hari')).toBeInTheDocument()

    // Reopening hydrates both endpoints with an enabled range apply.
    fireEvent.click(trigger)
    const reopened = screen.getByRole('dialog')
    expect(dayButton('2026-11-28')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Bulan berikutnya' }))
    expect(dayButton('2026-12-04')).toHaveAttribute('aria-pressed', 'true')
    expect(within(reopened).getByRole('button', { name: 'Terapkan rentang' })).toBeEnabled()
    fireEvent.keyDown(reopened, { key: 'Escape' })

    // Chip × removes date and dateTo together and keeps the region.
    fireEvent.click(screen.getByRole('button', { name: 'Hapus filter 28 Nov – 4 Des 2026' }))
    await waitFor(() => {
      const search = router.state.location.search as Record<string, unknown>
      expect(search.date).toBeUndefined()
      expect(search.dateTo).toBeUndefined()
      expect(search.region).toBe(FIXTURE_REGION_JKT_ID)
    })
    expect(screen.getByRole('button', { name: 'Pilih tanggal' })).toBeInTheDocument()
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
  })

  it('shows the range no-result copy with one date chip and clears both keys (#1140)', async () => {
    const { router } = await renderCatalogRoute(
      `/promos?fixture=one&region=${FIXTURE_REGION_JKT_ID}&date=2026-12-05&dateTo=2026-12-10`
    )
    expect(
      await screen.findByText(
        'Tidak ada promo yang berlaku pada 5 Des – 10 Des 2026. Promo berlaku 21 Nov – 16 Des 2026.'
      )
    ).toBeInTheDocument()
    const chip = screen.getByRole('button', { name: 'Hapus filter 5 Des – 10 Des 2026' })
    expect(
      screen.getAllByRole('button', { name: /^(Hapus filter|Hapus semua|Reset filter)/ })
    ).toHaveLength(1)

    fireEvent.click(chip)
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    await waitFor(() => {
      const search = router.state.location.search as Record<string, unknown>
      expect(search.date).toBeUndefined()
      expect(search.dateTo).toBeUndefined()
      expect(search.region).toBe(FIXTURE_REGION_JKT_ID)
    })
  })

  it('matches inclusive fixture ranges: touching the last valid day matches, before/after do not (#1140)', async () => {
    const touching = await renderCatalogRoute(
      '/promos?fixture=one&date=2026-12-04&dateTo=2026-12-10'
    )
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '4 Des – 10 Des' })).toBeInTheDocument()
    touching.unmount()

    const before = await renderCatalogRoute('/promos?fixture=one&date=2026-11-21&dateTo=2026-11-27')
    expect(
      await screen.findByText(
        'Tidak ada promo yang berlaku pada 21 Nov – 27 Nov 2026. Promo berlaku 21 Nov – 16 Des 2026.'
      )
    ).toBeInTheDocument()
    before.unmount()

    await renderCatalogRoute('/promos?fixture=one&date=2026-12-05&dateTo=2026-12-16')
    expect(
      await screen.findByText(
        'Tidak ada promo yang berlaku pada 5 Des – 16 Des 2026. Promo berlaku 21 Nov – 16 Des 2026.'
      )
    ).toBeInTheDocument()
  })

  it('counts a range as one filter in chips and Hapus semua, and keeps it through search (#1140)', async () => {
    const { router } = await renderCatalogRoute(
      `/promos?fixture=one&q=sania&date=2026-11-28&dateTo=2026-12-04`
    )
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus filter sania' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Hapus filter 28 Nov – 4 Des 2026' })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus semua' })).toBeInTheDocument()

    const input = screen.getByLabelText('Cari merek atau nama produk…') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'minyak' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    await waitFor(() => {
      const search = router.state.location.search as Record<string, unknown>
      expect(search.q).toBe('minyak')
      expect(search.date).toBe('2026-11-28')
      expect(search.dateTo).toBe('2026-12-04')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Hapus filter 28 Nov – 4 Des 2026' }))
    await waitFor(() => {
      const search = router.state.location.search as Record<string, unknown>
      expect(search.q).toBe('minyak')
      expect(search.date).toBeUndefined()
      expect(search.dateTo).toBeUndefined()
    })
  })

  it('emits canonical param order on category/sort and modal apply updates (#1140)', async () => {
    const ownedOrder = (search: string) =>
      [...new URLSearchParams(search).keys()].filter((key) =>
        ['q', 'region', 'store', 'date', 'dateTo', 'sort', 'category'].includes(key)
      )

    const categoryView = await renderCatalogRoute(
      '/promos?fixture=partial-total&date=2026-11-28&dateTo=2026-12-04&sort=price_asc'
    )
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Kategori: Semua kategori' }))
    fireEvent.click(screen.getByRole('option', { name: 'Sembako' }))
    await waitFor(() => {
      const search = categoryView.router.state.location.search as Record<string, unknown>
      expect(search.category).toBe('sembako')
      expect(search.sort).toBe('price_asc')
    })
    expect(ownedOrder(categoryView.history.location.search)).toEqual([
      'date',
      'dateTo',
      'sort',
      'category',
    ])
    categoryView.unmount()

    const modalView = await renderCatalogRoute(
      '/promos?fixture=partial-total&q=sania&date=2026-11-28&dateTo=2026-12-04&sort=price_asc&category=sembako'
    )
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '28 Nov – 4 Des' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Terapkan rentang' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    await waitFor(() => {
      expect(ownedOrder(modalView.history.location.search)).toEqual([
        'q',
        'date',
        'dateTo',
        'sort',
        'category',
      ])
    })
  })
})

describe('Home Diskon terbesar section (#1002)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.unstubAllGlobals()
  })

  const smallerDiscount = makeOffer({
    offerId: '01930000-0000-7000-8000-000000001901',
    productId: '01930000-0000-7000-8000-000000002901',
    product: {
      id: '01930000-0000-7000-8000-000000002901',
      name: 'Bubuk Cuci Tahan Lama',
      brand: 'Rinso',
      sizeLabel: '770 g',
      packLabel: null,
      variant: null,
      categorySlug: 'deterjen',
      image: null,
    },
    prices: [{ basis: 'shelf', amount: '15000' }],
    referenceAmount: '20000', // 25%
  })
  const biggerDiscount = makeOffer({
    offerId: '01930000-0000-7000-8000-000000001902',
    productId: '01930000-0000-7000-8000-000000002902',
    product: {
      id: '01930000-0000-7000-8000-000000002902',
      name: 'Minyak Kelapa Murni',
      brand: 'Sania',
      sizeLabel: '1 L',
      packLabel: null,
      variant: null,
      categorySlug: 'minyak-goreng',
      image: null,
    },
    prices: [{ basis: 'shelf', amount: '10000' }],
    referenceAmount: '20000', // 50%
  })

  function seededHome(overrides: Partial<PublicHomeDto>) {
    const base = getCatalogFixture('one').homeByRegion[FIXTURE_REGION_JKT_ID]
    return { ...base, ...overrides }
  }

  it('renders topDiscount in the returned order under the Diskon terbesar heading, with no Top N meta', async () => {
    // The server order deliberately puts the SMALLER discount first: a
    // client-side re-sort would flip the section.
    const home = seededHome({ topDiscount: [smallerDiscount, biggerDiscount] })
    await renderCatalogRoute('/', {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), getCatalogFixture('one').meta)
        qc.setQueryData(publicHomeQueryKey(null, undefined), home)
      },
    })

    const railHeading = await screen.findByRole('heading', { name: 'Diskon terbesar' })
    const railSection = railHeading.closest('section') as HTMLElement
    const titles = within(railSection).getAllByText(
      /^(Rinso Bubuk Cuci Tahan Lama|Sania Minyak Kelapa Murni)$/
    )
    expect(titles.map((el) => el.textContent)).toEqual([
      'Rinso Bubuk Cuci Tahan Lama',
      'Sania Minyak Kelapa Murni',
    ])
    // The static Top N meta is gone for good.
    expect(screen.queryByText(/Top \d/)).not.toBeInTheDocument()
  })

  it('hides the Diskon terbesar section entirely when topDiscount is empty', async () => {
    const home = seededHome({
      topDiscount: [],
      endingSoon: [smallerDiscount],
      newlyApproved: [smallerDiscount],
    })
    await renderCatalogRoute('/', {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), getCatalogFixture('one').meta)
        qc.setQueryData(publicHomeQueryKey(null, undefined), home)
      },
    })

    // Other sections still render…
    expect(await screen.findByRole('heading', { name: 'Terbaru' })).toBeInTheDocument()
    // …but no section heading, and no section container at all.
    expect(screen.queryByRole('heading', { name: 'Diskon terbesar' })).not.toBeInTheDocument()
    expect(document.querySelector('[aria-labelledby="home-top-discount-heading"]')).toBeNull()
  })
})

describe('compact Home hero (#996)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
    window.localStorage.clear()
  })

  function seededHome(overrides: Partial<PublicHomeDto>) {
    const base = getCatalogFixture('one').homeByRegion[FIXTURE_REGION_JKT_ID]
    return { ...base, ...overrides }
  }

  it('renders the hero data lines: date chip, count h1, scope and last-checked proof', async () => {
    await renderCatalogRoute('/?fixture=one')

    // Line 1: the date chip names the action, and no clear control sits
    // inside the pill when no date is chosen.
    const dateChip = await screen.findByRole('button', { name: 'Pilih tanggal' })
    const datePill = dateChip.parentElement as HTMLElement
    expect(within(datePill).getAllByRole('button')).toHaveLength(1)

    // Line 2: the count phrase is the page's h1.
    expect(
      await screen.findByRole('heading', { level: 1, name: /^\d+ promo$/ })
    ).toBeInTheDocument()

    const hero = document.querySelector('[aria-labelledby="home-hero-heading"]') as HTMLElement
    // Line 3: the fixture's scope names the region.
    expect(await within(hero).findByText('Jabodetabek-Palembang')).toBeInTheDocument()

    // Line 4: only the last-checked segment (owner review: no validity segment).
    expect(await within(hero).findByText('Diperiksa 1 Des, 09.15 WIB')).toBeInTheDocument()
    expect(within(hero).queryByText(/Berlaku s\.d\./)).not.toBeInTheDocument()
  })

  it('marks each Home section heading with a larger decorative white icon directly beside the title without a chip box (#1161)', async () => {
    await renderCatalogRoute('/?fixture=partial-total')

    for (const [title, iconClass] of [
      ['Diskon terbesar', 'lucide-flame'],
      ['Terbaru', 'lucide-badge-check'],
      ['Brosur Aktif', 'lucide-book-open'],
    ] as const) {
      const heading = await screen.findByRole('heading', { name: title })
      const icon = heading.previousElementSibling as SVGElement
      expect(icon.tagName.toLowerCase()).toBe('svg')
      expect(icon).toHaveAttribute('aria-hidden', 'true')
      expect(icon).toHaveClass(iconClass, 'h-5', 'w-5', 'text-white')
      expect(icon.textContent).toBe('')
      // No bordered chip wrapper: the icon is a direct sibling of the h2 in the
      // heading row, with no chip border/background box.
      expect(icon.parentElement).toBe(heading.parentElement)
      expect(icon.parentElement).toHaveClass('flex', 'items-center', 'gap-2')
      expect(icon).not.toHaveClass('border')
      expect(icon.parentElement).not.toHaveClass('border')
    }
  })

  it('renders the decorative 80px Qila mascot inside the p-4 hero without exposing it to AT (#1090, #1104)', async () => {
    await renderCatalogRoute('/?fixture=one')

    expect(
      await screen.findByRole('heading', { level: 1, name: /^\d+ promo$/ })
    ).toBeInTheDocument()
    const hero = document.querySelector('[aria-labelledby="home-hero-heading"]') as HTMLElement
    // Normal card padding, same as the Promo slab and the other cards (#1090).
    expect(hero).toHaveClass('a1-hero', 'p-4')

    const mascot = within(hero).getByTestId('home-hero-mascot')
    expect(mascot).toHaveAttribute('aria-hidden', 'true')
    expect(mascot).toHaveClass('pointer-events-none', 'float-right', 'ml-2', 'h-20', 'w-20')
    expect(mascot).toHaveTextContent('')
    // Decorative only: the SVG adds no image/role to the accessibility tree.
    expect(within(hero).queryByRole('img')).not.toBeInTheDocument()
    const svg = mascot.querySelector('svg')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    expect(svg).toHaveAttribute('width', '80')
    expect(svg).toHaveAttribute('height', '80')

    // The 88px float margin box (80px mascot + 8px gap) flows the h1/scope/
    // proof lines beside it inside a flow-root block — not a fixed pr-14 —
    // and the actions row is a sibling below that block so it always starts
    // below the 80px mascot band.
    const heroMain = hero.querySelector('div.relative.z-10 > div.flow-root') as HTMLElement
    expect(heroMain).not.toBeNull()
    expect(heroMain).toHaveClass('flow-root')
    expect(heroMain).not.toHaveClass('pr-14')
    expect(heroMain.contains(mascot)).toBe(true)
    const heading = within(heroMain).getByRole('heading', { level: 1 })
    expect(mascot.nextElementSibling).toBe(heading)
    const actionsRow = heroMain.nextElementSibling as HTMLElement
    expect(actionsRow).not.toBeNull()
    expect(actionsRow).toHaveClass(
      'mt-3',
      'flex',
      'flex-wrap',
      'items-center',
      'justify-start',
      'gap-1.5'
    )
    expect(actionsRow).not.toHaveClass('justify-between')
    expect(actionsRow.contains(mascot)).toBe(false)
    expect(
      within(actionsRow).getByRole('button', { name: 'Pilih tanggal' }).parentElement?.parentElement
    ).toBe(actionsRow)
  })

  it('shows the compact chosen date and one clear control that returns to / without date (C4)', async () => {
    const dated = await renderCatalogRoute('/?fixture=one&date=2026-12-01')

    const clear = await screen.findByRole('button', { name: 'Semua promo aktif' })
    const datePill = clear.parentElement as HTMLElement
    expect(within(datePill).getAllByRole('button')).toHaveLength(2)
    const dateLabel = within(datePill).getByText('Selasa, 1 Des')
    expect(dateLabel).toBeInTheDocument()
    // Long full-weekday labels wrap inside the narrow 320px chip instead of
    // overflowing into the clear × (#1104 A1).
    expect(dateLabel).toHaveClass('min-w-0', 'text-balance', 'wrap-break-word')
    expect(dateLabel).not.toHaveClass('whitespace-nowrap')

    fireEvent.click(clear)
    await waitFor(() => expect(dated.router.state.location.search).not.toHaveProperty('date'))
    expect(dated.router.state.location.pathname).toBe('/')
  })

  it('keeps the hero quiet while /api/v1/home is pending — no count, scope or check claim (A1)', async () => {
    const one = getCatalogFixture('one')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/v1/meta')) {
          return new Response(JSON.stringify(one.meta), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Promise<Response>(() => {}) // home never resolves
      })
    )

    await renderCatalogRoute('/')
    // The chip renders at once; lines 2-4 wait for a loaded response, while a
    // neutral page-title h1 keeps the heading structure (web-qa a11y audit).
    expect(await screen.findByRole('button', { name: 'Pilih tanggal' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Beranda' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: /^\d+ promo$/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/Super ?Indo/i)).not.toBeInTheDocument()
    expect(screen.queryByText('Belum ada pemeriksaan selesai')).not.toBeInTheDocument()
  })

  it('keeps the hero quiet when /api/v1/home fails — the error panel speaks for itself (A1)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: 'internal_error' }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          })
      )
    )

    await renderCatalogRoute('/')
    expect(await screen.findByText('Server sedang mengalami gangguan')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Beranda' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: /^\d+ promo$/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/Super ?Indo/i)).not.toBeInTheDocument()
    expect(screen.queryByText('Belum ada pemeriksaan selesai')).not.toBeInTheDocument()
  })

  it('says so when never checked and never renders a validity segment', async () => {
    await renderCatalogRoute('/', {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), getCatalogFixture('one').meta)
        qc.setQueryData(
          publicHomeQueryKey(null, undefined),
          seededHome({ scope: { ...seededHome({}).scope, validUntil: null, lastCheckedAt: null } })
        )
      },
    })

    expect(await screen.findByText('Belum ada pemeriksaan selesai')).toBeInTheDocument()
    expect(screen.queryByText(/Berlaku s\.d\./)).not.toBeInTheDocument()
  })

  it('renders only the last-checked segment in the hero proof line (no validity segment)', async () => {
    await renderCatalogRoute('/', {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), getCatalogFixture('one').meta)
        qc.setQueryData(publicHomeQueryKey(null, undefined), seededHome({}))
      },
    })

    const hero = document.querySelector('[aria-labelledby="home-hero-heading"]') as HTMLElement
    expect(await within(hero).findByText('Diperiksa 1 Des, 09.15 WIB')).toBeInTheDocument()
    expect(within(hero).queryByText(/Berlaku s\.d\./)).not.toBeInTheDocument()
  })

  it('never repeats Belanja in the hero — the bottom tab carries the count (owner review 2026-12-27)', async () => {
    await renderCatalogRoute('/?fixture=one')
    expect(
      await screen.findByRole('heading', { level: 1, name: /^\d+ promo$/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Belanja \(\d+\)/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Favorit \(\d+\)/ })).not.toBeInTheDocument()
    cleanup()

    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [],
      shoppingList: {
        updatedAt: new Date().toISOString(),
        items: [
          {
            localId: 'hero-1',
            kind: 'custom',
            customLabel: 'Gula Pasir',
            quantity: 1,
            unitLabel: null,
            checked: false,
            note: null,
            addedAt: new Date().toISOString(),
          },
          {
            localId: 'hero-2',
            kind: 'custom',
            customLabel: 'Garam Dapur',
            quantity: 1,
            unitLabel: null,
            checked: false,
            note: null,
            addedAt: new Date().toISOString(),
          },
        ],
      },
    })

    await renderCatalogRoute('/?fixture=one')
    await screen.findByRole('heading', { level: 1, name: /^\d+ promo$/ })
    const hero = document.querySelector('[aria-labelledby="home-hero-heading"]') as HTMLElement
    expect(within(hero).queryByRole('link', { name: /Belanja \(\d+\)/ })).toBeNull()
    expect(hero.querySelector('a[href="/shopping"]')).toBeNull()
    expect(screen.queryByRole('link', { name: /Favorit \(\d+\)/ })).not.toBeInTheDocument()
  })

  it('shows Favorit (n) in the hero only when watch items exist and matches the Heart section icon', async () => {
    await renderCatalogRoute('/?fixture=one')
    expect(
      await screen.findByRole('heading', { level: 1, name: /^\d+ promo$/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Favorit \(\d+\)/ })).not.toBeInTheDocument()
    cleanup()

    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'hero-watch-1',
          kind: 'product',
          productId: OFFER_SANIA.product.id,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
        {
          localId: 'hero-watch-2',
          kind: 'keyword',
          keyword: 'minyak',
          keywordNormalized: 'minyak',
          addedAt: '2026-12-01T00:00:01.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })

    await renderCatalogRoute('/?fixture=one')
    const cta = await screen.findByRole('link', { name: 'Favorit (2)' })
    expect(cta).toHaveAttribute('href', '/watchlist?fixture=one')
    expect(cta).toHaveClass(
      'a1-gold-cta',
      'inline-flex',
      'min-h-[44px]',
      'min-w-[44px]',
      'shrink-0',
      'items-center',
      'gap-1',
      'rounded-full',
      'border',
      'border-a1-gold-line-strong',
      'px-2',
      'text-xs',
      'font-extrabold',
      'text-a1-espresso'
    )
    expect(cta).not.toHaveClass('a1-berry-cta')
    const icon = cta.querySelector('svg')
    expect(icon).toHaveClass('lucide-heart', 'h-3.5', 'w-3.5')
    expect(icon).not.toHaveClass('text-a1-gold-hi')
    expect(within(cta).getByText('Favorit (2)')).toHaveClass('whitespace-nowrap')

    const watchHeading = await screen.findByRole('heading', { name: 'Favorit' })
    const watchIcon = watchHeading.previousElementSibling as SVGElement
    expect(watchIcon.tagName.toLowerCase()).toBe('svg')
    expect(watchIcon).toHaveAttribute('aria-hidden', 'true')
    expect(watchIcon).toHaveClass('lucide-heart', 'h-5', 'w-5', 'text-white')
    expect(screen.queryByRole('link', { name: /Belanja \(\d+\)/ })).not.toBeInTheDocument()

    cleanup()
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'hero-watch-en',
          kind: 'product',
          productId: OFFER_SANIA.product.id,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })
    await renderCatalogRoute('/?fixture=one&lang=en', { locale: 'en' })
    expect(await screen.findByRole('link', { name: 'Watchlist (1)' })).toHaveAttribute(
      'href',
      '/watchlist?fixture=one&lang=en'
    )
  })

  it('orders date chip, Belanja and Favorit below the proof line with the CTAs in one group', async () => {
    writeGuestStoreSafe({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'hero-order-watch-1',
          kind: 'product',
          productId: OFFER_SANIA.product.id,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
        {
          localId: 'hero-order-watch-2',
          kind: 'keyword',
          keyword: 'minyak',
          keywordNormalized: 'minyak',
          addedAt: '2026-12-01T00:00:01.000Z',
        },
      ],
      shoppingList: {
        updatedAt: '2026-12-01T00:00:00.000Z',
        items: [
          {
            localId: 'hero-order-1',
            kind: 'custom',
            customLabel: 'Gula Pasir',
            quantity: 1,
            unitLabel: null,
            checked: false,
            note: null,
            addedAt: '2026-12-01T00:00:00.000Z',
          },
          {
            localId: 'hero-order-2',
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

    await renderCatalogRoute('/?fixture=one&date=2026-12-01')
    const hero = document.querySelector('[aria-labelledby="home-hero-heading"]') as HTMLElement
    const proof = await within(hero).findByText('Diperiksa 1 Des, 09.15 WIB')
    const actionsRow = hero.querySelector('div.mt-3.flex') as HTMLElement
    expect(actionsRow).not.toBeNull()
    expect(actionsRow).toHaveClass(
      'mt-3',
      'flex',
      'flex-wrap',
      'items-center',
      'justify-start',
      'gap-1.5'
    )
    expect(actionsRow).not.toHaveClass('justify-between')
    const heroMain = actionsRow.previousElementSibling as HTMLElement
    expect(heroMain).toHaveClass('flow-root')
    expect(heroMain).toContainElement(proof as HTMLElement)
    expect(actionsRow.contains(proof)).toBe(false)
    expect(
      proof.compareDocumentPosition(actionsRow) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    const dateButton = within(actionsRow).getByRole('button', { name: 'Selasa, 1 Des' })
    const datePill = dateButton.parentElement as HTMLElement
    expect(datePill.parentElement).toBe(actionsRow)
    // One row at iPhone 16 width (owner review 2026-12-27): the date chip is
    // the flexible item — it grows from its wrapped-label minimum and never
    // past its content width — so the pills keep their size beside it.
    expect(datePill).toHaveClass('grow', 'basis-0', 'min-w-min', 'max-w-max')
    expect(
      within(actionsRow).getByRole('button', { name: 'Semua promo aktif' })
    ).toBeInTheDocument()

    // No Belanja pill (owner review 2026-12-27): the bottom tab carries the
    // count, so only Favorit sits in the hero group.
    expect(within(actionsRow).queryByRole('link', { name: /Belanja \(\d+\)/ })).toBeNull()
    expect(actionsRow.querySelector('a[href^="/shopping"]')).toBeNull()
    const watchLink = within(actionsRow).getByRole('link', { name: 'Favorit (2)' })
    const group = watchLink.parentElement as HTMLElement
    expect(group).toHaveClass('flex', 'shrink-0', 'items-center', 'gap-1.5')
    expect(group.parentElement).toBe(actionsRow)
    expect(Array.from(group.children)).toEqual([watchLink])
    expect(datePill.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(watchLink).toHaveAttribute('href', '/watchlist?fixture=one')
    expect(watchLink.querySelector('svg')).toHaveClass('lucide-heart')
  })

  it('retires the three static hero actions and the repeated count line', async () => {
    await renderCatalogRoute('/?fixture=one')
    expect(
      await screen.findByRole('heading', { level: 1, name: /^\d+ promo$/ })
    ).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Lihat semua promo' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Lihat brosur' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Buka Favorit/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Buka Belanja/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/toko aktif/)).not.toBeInTheDocument()
    expect(screen.queryByText(/produk dalam promo/)).not.toBeInTheDocument()
  })

  it('falls back to the retailer short name when the API gives no region name', async () => {
    await renderCatalogRoute('/', {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), getCatalogFixture('one').meta)
        qc.setQueryData(
          publicHomeQueryKey(null, undefined),
          seededHome({
            scope: { ...seededHome({}).scope, regionName: null },
            // No campaign cards: the step-6 hero scope line still names the
            // single retailer (#1014 C1, closed by #1032).
            campaigns: [],
          })
        )
      },
    })

    // Scope the assertion to the hero: store badges elsewhere legitimately
    // carry the retailer name too. Await the mount first: the router paints
    // its first frame asynchronously.
    expect(
      await screen.findByRole('heading', { level: 1, name: /^\d+ promo$/ })
    ).toBeInTheDocument()
    const hero = document.querySelector('[aria-labelledby="home-hero-heading"]') as HTMLElement
    expect(await within(hero).findByText('Super Indo')).toBeInTheDocument()
    expect(within(hero).queryByText('Jabodetabek-Palembang')).not.toBeInTheDocument()
  })

  it('keeps the empty-state scope label as Semua wilayah when no region resolves (B2)', async () => {
    const one = getCatalogFixture('one')
    const base = one.homeByRegion[FIXTURE_REGION_JKT_ID]
    await renderCatalogRoute('/', {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), { ...one.meta, retailers: [] })
        qc.setQueryData(publicHomeQueryKey(null, undefined), {
          ...base,
          scope: {
            ...base.scope,
            regionName: null,
            verifiedOfferCount: 0,
            lastCheckedAt: null,
            validUntil: null,
          },
          topDiscount: [],
          endingSoon: [],
          newlyApproved: [],
          campaigns: [],
        })
      },
    })

    const heading = await screen.findByText('Belum ada promo terverifikasi saat ini')
    const panel = heading.closest('section') as HTMLElement
    expect(within(panel).getByText('Semua wilayah')).toBeInTheDocument()
  })

  it('does not name one retailer in the hero when meta has more than one active retailer (B2)', async () => {
    await renderCatalogRoute('/', {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), getCatalogFixture('two-region').meta)
        qc.setQueryData(
          publicHomeQueryKey(null, undefined),
          seededHome({ scope: { ...seededHome({}).scope, regionName: null } })
        )
      },
    })

    expect(
      await screen.findByRole('heading', { level: 1, name: /^\d+ promo$/ })
    ).toBeInTheDocument()
    const hero = document.querySelector('[aria-labelledby="home-hero-heading"]') as HTMLElement
    expect(within(hero).getByText('Semua wilayah')).toBeInTheDocument()
    expect(within(hero).queryByText('Super Indo')).not.toBeInTheDocument()
    expect(within(hero).queryByText('Indomaret')).not.toBeInTheDocument()
  })
})

describe('search relevance UI (#999)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.unstubAllGlobals()
  })

  function stubOffersApi(offersPayload: unknown) {
    const one = getCatalogFixture('one')
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return new Response(JSON.stringify(one.meta), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url.includes('/api/v1/offers')) {
        return new Response(JSON.stringify(offersPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  function emptyOffersMeta() {
    const one = getCatalogFixture('one')
    return one.offersByRegion[FIXTURE_REGION_JKT_ID].meta
  }

  it('offers Paling relevan first and selected by default only when q is set', async () => {
    const noQuery = await renderCatalogRoute('/promos?fixture=null-category')
    expect(await screen.findByText('365 Tisu Wajah Lembut')).toBeInTheDocument()
    const noQuerySort = screen.getByRole('button', { name: 'Urutkan: Berakhir paling cepat' })
    expect(noQuerySort).toHaveTextContent('Berakhir paling cepat')
    fireEvent.click(noQuerySort)
    expect(screen.queryByRole('option', { name: 'Paling relevan' })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Berakhir paling cepat' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    noQuery.unmount()

    const withQuery = await renderCatalogRoute('/promos?fixture=null-category&q=zzz')
    expect(
      await screen.findByText(
        'Tidak ada promo untuk “zzz”. Cek ejaannya atau coba kata kunci lain.'
      )
    ).toBeInTheDocument()
    const withQuerySort = screen.getByRole('button', { name: 'Urutkan: Paling relevan' })
    expect(withQuerySort).toHaveTextContent('Paling relevan')
    fireEvent.click(withQuerySort)
    expect(screen.getByRole('option', { name: 'Paling relevan' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    fireEvent.click(screen.getByRole('option', { name: 'Harga termurah dulu' }))
    await waitFor(() => {
      expect(withQuery.router.state.location.search).toMatchObject({
        q: 'zzz',
        sort: 'price_asc',
      })
    })
    withQuery.unmount()
  })

  it('keeps an explicit ending_soon sort in the URL when q is set', async () => {
    const { router, unmount } = await renderCatalogRoute(
      '/promos?fixture=null-category&q=zzz&sort=ending_soon'
    )
    expect(
      await screen.findByText(
        'Tidak ada promo untuk “zzz”. Cek ejaannya atau coba kata kunci lain.'
      )
    ).toBeInTheDocument()
    expect(router.state.location.search).toMatchObject({ q: 'zzz', sort: 'ending_soon' })
    const sortButton = screen.getByRole('button', { name: 'Urutkan: Berakhir paling cepat' })
    expect(sortButton).toHaveTextContent('Berakhir paling cepat')
    fireEvent.click(sortButton)
    fireEvent.click(screen.getByRole('option', { name: 'Paling relevan' }))
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ q: 'zzz' })
      expect(router.state.location.search).not.toHaveProperty('sort')
    })
    unmount()
  })

  it('shows the fallback heading with the query and category, then the fallback tiles', async () => {
    const meta = emptyOffersMeta()
    const fallbackOffer = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001399',
      productId: '01930000-0000-7000-8000-000000002399',
      product: {
        id: '01930000-0000-7000-8000-000000002399',
        name: 'Pasta Gigi Herbal',
        brand: 'Fixture Brand',
        sizeLabel: '100 g',
        packLabel: null,
        variant: null,
        categorySlug: 'perawatan-mulut',
        image: null,
      },
    })
    stubOffersApi({
      items: [],
      pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
      meta: { ...meta, totalVerifiedInScope: 3 },
      fallback: {
        categorySlug: 'perawatan-mulut',
        totalVerifiedInScope: 3,
        items: [fallbackOffer],
      },
    })

    await renderCatalogRoute('/promos?q=sikat%20gigi')
    const heading = await screen.findByRole('heading', {
      name: 'Tidak ada “sikat gigi”. Perawatan Mulut lain yang sedang promo:',
    })
    expect(heading).toBeInTheDocument()
    // A1 wave 2 (#1162): the fallback section heading is cream with a 20px
    // decorative white Tag icon directly beside it (no bordered chip box).
    expect(heading).toHaveClass('text-a1-cream')
    const fallbackIcon = heading.parentElement?.querySelector('svg.lucide-tag')
    expect(fallbackIcon).not.toBeNull()
    expect(fallbackIcon).toHaveClass('h-5', 'w-5', 'text-white')
    expect(fallbackIcon).toHaveAttribute('aria-hidden', 'true')
    expect(await screen.findByText('Fixture Brand Pasta Gigi Herbal')).toBeInTheDocument()
    expect(screen.queryByText('Coba kata kunci lain:')).not.toBeInTheDocument()
  })

  it('shows the English fallback heading with the localised category label (#1086)', async () => {
    const meta = emptyOffersMeta()
    const fallbackOffer = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001398',
      productId: '01930000-0000-7000-8000-000000002398',
      product: {
        id: '01930000-0000-7000-8000-000000002398',
        name: 'Pasta Gigi Herbal',
        brand: 'Fixture Brand',
        sizeLabel: '100 g',
        packLabel: null,
        variant: null,
        categorySlug: 'perawatan-mulut',
        image: null,
      },
    })
    stubOffersApi({
      items: [],
      pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
      meta: { ...meta, totalVerifiedInScope: 3 },
      fallback: {
        categorySlug: 'perawatan-mulut',
        totalVerifiedInScope: 3,
        items: [fallbackOffer],
      },
    })

    await renderCatalogRoute('/promos?q=sikat%20gigi&lang=en', { locale: 'en' })
    const heading = await screen.findByRole('heading', {
      name: 'No “sikat gigi”. Other Oral Care promos:',
    })
    expect(heading).toBeInTheDocument()
    expect(await screen.findByText('Fixture Brand Pasta Gigi Herbal')).toBeInTheDocument()
  })

  it('shows the suggestions row with labels, count units, and tapping a chip searches for that term', async () => {
    const meta = emptyOffersMeta()
    const fetchMock = stubOffersApi({
      items: [],
      pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
      meta: { ...meta, totalVerifiedInScope: 3 },
      suggestions: [
        { term: 'camilan', label: 'Camilan', count: 2 },
        { term: 'sampo', label: 'Sampo', count: 1 },
      ],
    })

    const { router } = await renderCatalogRoute('/promos?q=zzznomatch')
    expect(await screen.findByText('Coba kata kunci lain:')).toBeInTheDocument()
    const group = screen.getByRole('group', { name: 'Saran pencarian' })
    const camilanChip = within(group).getByRole('button', { name: 'Camilan, 2 promo' })
    expect(within(camilanChip).getByText('Camilan')).toBeInTheDocument()
    expect(within(camilanChip).getByText('2 promo')).toBeInTheDocument()
    const sampoChip = within(group).getByRole('button', { name: 'Sampo, 1 promo' })
    expect(within(sampoChip).getByText('1 promo')).toBeInTheDocument()

    fireEvent.click(sampoChip)
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ q: 'sampo' })
      expect(router.state.location.search).not.toHaveProperty('sort')
    })
    await waitFor(() => {
      const offerUrls = fetchMock.mock.calls
        .map(([input]) => String(input))
        .filter((url) => url.includes('/api/v1/offers'))
      expect(
        offerUrls.some((url) => url.includes('q=sampo') && url.includes('sort=relevance'))
      ).toBe(true)
    })
  })

  it('shows category recovery chips on a query miss, keeping the failed query out of the click', async () => {
    const meta = emptyOffersMeta()
    const fetchMock = stubOffersApi({
      items: [],
      pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
      meta: { ...meta, totalVerifiedInScope: 3 },
      suggestions: [{ term: 'tisue', label: 'Tisu', count: 7 }],
      suggestionCategories: [
        { slug: 'beras', count: 12 },
        { slug: 'snack', count: 9 },
        { slug: 'susu-uht', count: 5 },
        { slug: 'popok-perlengkapan-bayi', count: 2 },
      ],
    })

    const { router } = await renderCatalogRoute(
      '/promos?q=zzznomatch&date=2026-12-01&category=sembako'
    )
    const categoryGroup = await screen.findByRole('group', { name: 'Saran kategori' })
    expect(screen.getByText('Atau jelajah kategori:')).toBeInTheDocument()
    // Active group (sembako) is dropped; the cap is three; groups order by count.
    expect(within(categoryGroup).queryByRole('button', { name: /Sembako/ })).not.toBeInTheDocument()
    const categoryButtons = within(categoryGroup).getAllByRole('button')
    expect(categoryButtons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Camilan, 9 promo',
      'Susu & Olahan, 5 promo',
      'Bayi, 2 promo',
    ])

    fireEvent.click(categoryButtons[0]!)
    await waitFor(() => {
      const search = router.state.location.search as Record<string, unknown>
      expect(search.category).toBe('camilan')
      expect(search.date).toBe('2026-12-01')
      expect(search.q).toBeUndefined()
      expect(search.sort).toBeUndefined()
    })
    await waitFor(() => {
      const offerUrls = fetchMock.mock.calls
        .map(([input]) => String(input))
        .filter((url) => url.includes('/api/v1/offers'))
      expect(
        offerUrls.some(
          (url) =>
            url.includes('category=') &&
            url.includes('snack') &&
            url.includes('asOf=2026-12-01') &&
            !url.includes('q=')
        )
      ).toBe(true)
    })
  })

  it('counts results with a unit and optional query/date clauses (#1136)', async () => {
    const defaultView = await renderCatalogRoute('/promos?fixture=partial-total')
    expect(await screen.findByText('Menampilkan 4 dari 4 promo')).toBeInTheDocument()
    defaultView.unmount()

    const queryView = await renderCatalogRoute('/promos?fixture=partial-total&q=indomie')
    expect(
      await screen.findByText('Menampilkan 1 dari 1 promo untuk “indomie”')
    ).toBeInTheDocument()
    queryView.unmount()

    const dateView = await renderCatalogRoute('/promos?fixture=partial-total&date=2026-12-01')
    expect(
      await screen.findByText(
        /Menampilkan \d+ dari \d+ promo pada .* 1 Des 2026\.?$/ // date clause names the day
      )
    ).toBeInTheDocument()
    dateView.unmount()

    const enView = await renderCatalogRoute('/promos?fixture=partial-total&q=indomie', {
      locale: 'en',
    })
    expect(await screen.findByText('Showing 1 of 1 promo for “indomie”')).toBeInTheDocument()
    enView.unmount()
  })
})

describe('category search param (#1082)', () => {
  it('keeps a known category group key and drops unknown, numeric, or whitespace values', () => {
    expect(validatePromosSearch({ category: 'sembako' }).category).toBe('sembako')
    expect(validatePromosSearch({ category: 'lainnya' }).category).toBe('lainnya')
    expect(validatePromosSearch({ category: 'snack' }).category).toBeUndefined()
    expect(validatePromosSearch({ category: 123 }).category).toBeUndefined()
    expect(validatePromosSearch({ category: ' sembako ' }).category).toBeUndefined()
    expect(validatePromosSearch({ category: '' }).category).toBeUndefined()
    expect(validatePromosSearch({})).toHaveProperty('category', undefined)
  })
})

describe('numeric and non-string search params (#1080)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
  })

  it('coerces finite numeric q in the /promos validator and drops invalid numeric params', () => {
    expect(validatePromosSearch({ q: 365 }).q).toBe('365')
    expect(validatePromosSearch({ q: ' 365 ' }).q).toBe('365')
    expect(validatePromosSearch({ q: '   ' }).q).toBeUndefined()
    expect(validatePromosSearch({ date: 123 }).date).toBeUndefined()
    expect(validatePromosSearch({ sort: 123 }).sort).toBeUndefined()
    expect(validatePromosSearch({ region: 123 }).region).toBeUndefined()
    expect(validatePromosSearch({ store: 123 }).store).toBeUndefined()
  })

  it('renders /promos?q=365 as a string query without crashing to the error boundary', async () => {
    const { unmount } = await renderCatalogRoute('/promos?fixture=null-category&q=365')
    expect(await screen.findByText('365 Tisu Wajah Lembut')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus filter 365' })).toBeInTheDocument()
    expect(screen.queryByText(/Something went wrong/i)).not.toBeInTheDocument()
    unmount()
  })

  it('seeds the search bar from a numeric q and keeps the route merge contract', async () => {
    const { history, router } = await renderCatalogRoute('/promos?fixture=null-category&q=365')

    expect(await screen.findByText('365 Tisu Wajah Lembut')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus filter 365' })).toBeInTheDocument()
    const input = (await screen.findByLabelText('Cari merek atau nama produk…')) as HTMLInputElement
    expect(input.value).toBe('365')
    expect(screen.getByRole('button', { name: 'Hapus pencarian' })).toBeInTheDocument()
    expect(history.location.href).toContain('q=365')
    expect(history.location.href).not.toContain('%22')

    const merged = router.state.matches.at(-1)?.search as Record<string, unknown>
    expect(merged.q).toBe('365')
    expect(merged.date).toBeUndefined()
    expect(merged.sort).toBeUndefined()
  })

  it('drops invalid region and store params when submitting from the search bar while preserving q', async () => {
    const { history, router } = await renderCatalogRoute(
      '/promos?fixture=one&region=123&store=abc&q=365'
    )
    const input = (await screen.findByLabelText('Cari merek atau nama produk…')) as HTMLInputElement
    expect(input.value).toBe('365')

    fireEvent.change(input, { target: { value: 'susu' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))

    await waitFor(() => {
      const search = router.state.location.search as Record<string, unknown>
      expect(search.q).toBe('susu')
      expect(search.region).toBeUndefined()
      expect(search.store).toBeUndefined()
    })
    expect(history.location.search).not.toContain('region=')
    expect(history.location.search).not.toContain('store=')
    expect(history.location.search).not.toContain('undefined')
  })

  it('renders a no-result panel for a numeric-only miss like /promos?q=999999', async () => {
    await renderCatalogRoute('/promos?fixture=one&q=999999')
    expect(
      await screen.findByText(
        'Tidak ada promo untuk “999999”. Cek ejaannya atau coba kata kunci lain.'
      )
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus filter 999999' })).toBeInTheDocument()
  })

  it('ignores numeric date/sort garbage and whitespace q on /promos', async () => {
    const garbage = await renderCatalogRoute('/promos?fixture=one&date=123&sort=123')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Hapus filter/ })).not.toBeInTheDocument()
    const merged = garbage.router.state.matches.at(-1)?.search as Record<string, unknown>
    expect(merged.date).toBeUndefined()
    expect(merged.sort).toBeUndefined()
    garbage.unmount()

    await renderCatalogRoute('/promos?fixture=one&q=%20%20')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Hapus filter/ })).not.toBeInTheDocument()
  })

  it('drops numeric dates in the Home validator and ignores numeric date/from/to on /', async () => {
    expect(validateHomeSearch({ date: 123 }).date).toBeUndefined()
    expect(validateHomeSearch({ date: '2026-12-01' }).date).toBe('2026-12-01')

    const dateRender = await renderCatalogRoute('/?fixture=one&date=123')
    expect((await screen.findAllByText('Sania Minyak Goreng Pouch')).length).toBeGreaterThanOrEqual(
      1
    )
    dateRender.unmount()

    const legacy = await renderCatalogRoute('/?fixture=one&to=456&from=123')
    expect((await screen.findAllByText('Sania Minyak Goreng Pouch')).length).toBeGreaterThanOrEqual(
      1
    )
    await waitFor(() => {
      const url = new URL(legacy.history.location.href, 'http://localhost')
      expect(url.searchParams.get('fixture')).toBe('one')
      expect(url.searchParams.get('to')).toBeNull()
      expect(url.searchParams.get('from')).toBeNull()
    })
    legacy.unmount()
  })

  it('drops a numeric bbox on campaign detail instead of crashing', async () => {
    expect(validateCampaignDetailSearch({ bbox: 123 }).bbox).toBeUndefined()
    await renderCatalogRoute('/campaigns/c-up?fixture=upcoming&bbox=123')
    expect(await screen.findByText(/Brosur ini akan berlaku mulai/)).toBeInTheDocument()
  })

  it('normalizes Home and campaign detail search through TanStack parseSearch to match SSR (#1116)', () => {
    const homeCases = [
      { search: '?date="2026-12-26"', date: '2026-12-26' },
      { search: '?date=2026-12-26&date=2026-12-27', date: undefined },
      { search: '?date=%202026-12-26', date: '2026-12-26' },
      { search: '?date=123', date: undefined },
      { search: '?from=2026-12-25&to=2026-12-26', date: '2026-12-26' },
      { search: '?date=2026-02-31', date: undefined },
      { search: '?date=2026-02-29', date: undefined },
      { search: '?date=2028-02-29', date: '2028-02-29' },
      { search: '?date=2026-04-31', date: undefined },
    ] as const
    for (const testCase of homeCases) {
      expect(validateHomeSearch(defaultParseSearch(testCase.search)), testCase.search).toEqual({
        date: testCase.date,
        from: undefined,
        to: undefined,
      })
    }

    const campaignCases = [
      {
        search: '?view="brochure"&page="2"',
        expected: { view: 'brochure', page: 2, bbox: undefined },
      },
      {
        search: '?view=all',
        expected: { view: 'all', page: undefined, bbox: undefined },
      },
      {
        search: '?view=brochure&view=items',
        expected: { view: undefined, page: undefined, bbox: undefined },
      },
      {
        search: '?page=2.0',
        expected: { view: undefined, page: 2, bbox: undefined },
      },
      {
        search: '?page=%202',
        expected: { view: undefined, page: 2, bbox: undefined },
      },
      {
        search: '?page=1e1',
        expected: { view: undefined, page: 10, bbox: undefined },
      },
      {
        search: '?page=2.5',
        expected: { view: undefined, page: undefined, bbox: undefined },
      },
      {
        search: '?page=02',
        expected: { view: undefined, page: 2, bbox: undefined },
      },
      {
        search: '?page=2&page=3',
        expected: { view: undefined, page: undefined, bbox: undefined },
      },
      {
        search: '?bbox="0.1,0.2,0.5,0.6"',
        expected: { view: undefined, page: undefined, bbox: '0.1,0.2,0.5,0.6' },
      },
      {
        search: '?bbox=0.1,0.2,0.5,0.6&bbox=0.1,0.2,0.5,0.6',
        expected: { view: undefined, page: undefined, bbox: undefined },
      },
    ] as const
    for (const testCase of campaignCases) {
      expect(
        validateCampaignDetailSearch(defaultParseSearch(testCase.search)),
        testCase.search
      ).toEqual(testCase.expected)
    }
  })
})

describe('UUID region and store search params (#1098)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.unstubAllGlobals()
  })

  // Mirrors the API's Valibot `v.uuid()` rule (server/src/modules/public/schemas.ts)
  // rather than the frontend helper, so the test double is an independent oracle.
  const SERVER_UUID_PATTERN =
    /^(?:[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}|0{8}-0{4}-0{4}-0{4}-0{12}|f{8}-f{4}-f{4}-f{4}-f{12})$/iu

  function stubOffersApiWithUuidValidation() {
    const one = getCatalogFixture('one')
    const offersPayload = one.offersByRegion[FIXTURE_REGION_JKT_ID]
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return new Response(JSON.stringify(one.meta), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url.includes('/api/v1/offers')) {
        const params = new URL(url, 'http://localhost').searchParams
        const regionId = params.get('regionId')
        const storeSourceId = params.get('storeSourceId')
        if (
          (regionId && !SERVER_UUID_PATTERN.test(regionId)) ||
          (storeSourceId && !SERVER_UUID_PATTERN.test(storeSourceId))
        ) {
          return new Response(
            JSON.stringify({
              error: 'validation_error',
              issues: [{ message: 'Invalid UUID' }],
            }),
            {
              status: 400,
              headers: { 'content-type': 'application/json' },
            }
          )
        }
        return new Response(JSON.stringify(offersPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  function offerRequestUrls(fetchMock: ReturnType<typeof vi.fn>): string[] {
    return fetchMock.mock.calls
      .map(([input]) => String(input))
      .filter((url) => url.includes('/api/v1/offers'))
  }

  it('validates region/store UUID params in the /promos validator', () => {
    expect(
      validatePromosSearch({
        region: FIXTURE_REGION_JKT_ID,
        store: FIXTURE_STORE_SBY_ID,
      })
    ).toMatchObject({
      region: FIXTURE_REGION_JKT_ID,
      store: FIXTURE_STORE_SBY_ID,
    })
    expect(validatePromosSearch({ region: FIXTURE_REGION_JKT_ID.toUpperCase() }).region).toBe(
      FIXTURE_REGION_JKT_ID.toUpperCase()
    )
    expect(validatePromosSearch({ region: 123 }).region).toBeUndefined()
    expect(validatePromosSearch({ region: 'abc' }).region).toBeUndefined()
    expect(validatePromosSearch({ store: 123 }).store).toBeUndefined()
    expect(validatePromosSearch({ store: 'abc' }).store).toBeUndefined()
    expect(
      validatePromosSearch({ region: '11111111-1111-1111-1111-111111111111' }).region
    ).toBeUndefined()
    expect(
      validatePromosSearch({ store: '00000000-0000-0000-0000-000000000001' }).store
    ).toBeUndefined()
  })

  it('drops invalid region/store URL params instead of sending a 400 and showing the outage panel', async () => {
    for (const [param, value] of [
      ['region', '123'],
      ['store', '123'],
      ['region', 'abc'],
      ['store', 'abc'],
      ['region', '11111111-1111-1111-1111-111111111111'],
      ['store', '12345678-1234-1234-1234-123456789012'],
      ['region', '00000000-0000-0000-0000-000000000001'],
      ['store', '01930000-0000-0000-8000-000000000101'],
    ] as const) {
      const fetchMock = stubOffersApiWithUuidValidation()
      const { router, unmount } = await renderCatalogRoute(`/promos?${param}=${value}`)

      expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
      expect(screen.queryByText('Server sedang mengalami gangguan')).not.toBeInTheDocument()

      const offerUrls = offerRequestUrls(fetchMock)
      expect(offerUrls.length).toBeGreaterThan(0)
      for (const url of offerUrls) {
        expect(url).not.toContain('regionId=')
        expect(url).not.toContain('storeSourceId=')
      }

      const search = router.state.matches.at(-1)?.search as Record<string, unknown>
      expect(search[param]).toBeUndefined()

      unmount()
      cleanup()
      vi.unstubAllGlobals()
    }
  })

  it('keeps valid region and store UUID filters in the /promos API query', async () => {
    const fetchMock = stubOffersApiWithUuidValidation()
    const { router } = await renderCatalogRoute(
      `/promos?region=${FIXTURE_REGION_JKT_ID}&store=${FIXTURE_STORE_SBY_ID}`
    )

    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    expect(screen.queryByText('Server sedang mengalami gangguan')).not.toBeInTheDocument()

    const offerUrls = offerRequestUrls(fetchMock)
    expect(offerUrls.length).toBeGreaterThan(0)
    expect(offerUrls[0]).toContain(`regionId=${FIXTURE_REGION_JKT_ID}`)
    // The multi-toko filter rides the storeSourceIds list (a single store is
    // a one-element list).
    expect(offerUrls[0]).toContain(`storeSourceIds=${FIXTURE_STORE_SBY_ID}`)
    expect(router.state.matches.at(-1)?.search).toMatchObject({
      region: FIXTURE_REGION_JKT_ID,
      store: FIXTURE_STORE_SBY_ID,
    })
  })
})

describe('multi-store neutrality and region labels (P9-1)', () => {
  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.unstubAllGlobals()
  })

  it('CampaignsPage omits hardcoded retailer names when multiple retailers are active', async () => {
    const twoRegion = getCatalogFixture('two-region')
    await renderCatalogRoute('/campaigns', {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), twoRegion.meta)
        qc.setQueryData(
          publicCampaignsQueryKey({ regionId: null, status: 'all' }),
          twoRegion.campaigns
        )
      },
    })

    const heading = await screen.findByRole('heading', { level: 1, name: 'Brosur' })
    const header = heading.closest('header') as HTMLElement
    expect(within(header).getByText('Semua wilayah')).toBeInTheDocument()
    expect(within(header).queryByText(/Super ?Indo/i)).not.toBeInTheDocument()
    expect(within(header).queryByText(/^\s*·/)).not.toBeInTheDocument()
  })

  it('CampaignDetailPage shows the campaign store region instead of Semua wilayah in multi-region meta', async () => {
    const twoRegion = getCatalogFixture('two-region')
    const jktDetail = twoRegion.campaignDetail
    const sbyCampaign = twoRegion.campaigns.items.find(
      (c) => c.storeSourceId === FIXTURE_STORE_SBY_ID
    )!
    const sbyDetail: PublicCampaignDetailDto = {
      ...jktDetail,
      campaign: sbyCampaign,
    }

    const first = await renderCatalogRoute(`/campaigns/${jktDetail.campaign.campaignId}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), twoRegion.meta)
        qc.setQueryData(publicCampaignQueryKey(jktDetail.campaign.campaignId, null), jktDetail)
      },
    })
    const jktHeader = (
      await screen.findByRole('heading', { level: 1, name: jktDetail.campaign.title })
    ).closest('header') as HTMLElement
    expect(within(jktHeader).getByText('Jabodetabek-Palembang')).toBeInTheDocument()
    expect(within(jktHeader).queryByText('Semua wilayah')).not.toBeInTheDocument()
    first.unmount()
    cleanup()

    const second = await renderCatalogRoute(`/campaigns/${sbyCampaign.campaignId}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), twoRegion.meta)
        qc.setQueryData(publicCampaignQueryKey(sbyCampaign.campaignId, null), sbyDetail)
      },
    })
    const sbyHeader = (
      await screen.findByRole('heading', { level: 1, name: sbyCampaign.title })
    ).closest('header') as HTMLElement
    expect(within(sbyHeader).getByText('Surabaya-Jawa Timur')).toBeInTheDocument()
    expect(within(sbyHeader).queryByText('Semua wilayah')).not.toBeInTheDocument()
    second.unmount()
    cleanup()

    const hijrahCampaign = {
      ...jktDetail.campaign,
      campaignId: '01930000-0000-7000-8000-000000000901',
      storeSourceId: '01930000-0000-7000-8000-000000000202',
      storeName: 'Hijrahfood Meatshop (Jabodetabek & Bandung)',
      retailerId: '01930000-0000-7000-8000-000000000002',
      retailerSlug: 'hijrah-meatshop',
      retailerName: 'Hijrahfood Meatshop',
      title: 'Promo Daging Akhir Pekan',
    }
    const hijrahDetail: PublicCampaignDetailDto = {
      ...jktDetail,
      campaign: hijrahCampaign,
    }
    await renderCatalogRoute(`/campaigns/${hijrahCampaign.campaignId}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), twoRegion.meta)
        qc.setQueryData(publicCampaignQueryKey(hijrahCampaign.campaignId, null), hijrahDetail)
      },
    })
    const hijrahHeader = (
      await screen.findByRole('heading', { level: 1, name: hijrahCampaign.title })
    ).closest('header') as HTMLElement
    expect(within(hijrahHeader).getAllByText('Hijrahfood')).toHaveLength(1)
    expect(within(hijrahHeader).getByText('Jabodetabek & Bandung')).toBeInTheDocument()
    expect(within(hijrahHeader).queryByText('Semua wilayah')).not.toBeInTheDocument()
  })

  it('resolveCampaignRegionName returns null for a national store source with regionId null', () => {
    const base = getCatalogFixture('two-region')
    const nationalStoreId = '01930000-0000-7000-8000-000000000299'
    const meta = {
      ...base.meta,
      retailers: [
        ...base.meta.retailers,
        {
          id: '01930000-0000-7000-8000-000000000099',
          slug: 'national-grocer',
          name: 'National Grocer',
          regions: [],
          storeSources: [
            {
              id: nationalStoreId,
              regionId: null,
              storeCode: 'national-grocer-all',
              name: 'National Grocer',
              lastCheckedAt: null,
            },
          ],
        },
      ],
    }
    expect(
      resolveCampaignRegionName(
        meta,
        {
          storeSourceId: nationalStoreId,
          storeName: 'National Grocer',
          retailerName: 'National Grocer',
        },
        null
      )
    ).toBeNull()
  })

  it('ProductDetailPage archived fallback carries no Superindo label and allows watching', async () => {
    const expired = getCatalogFixture('expired')
    const product = expired.productDetail.product
    const archivedDetail = {
      ...expired.productDetail,
      status: 'expired' as const,
      currentOffers: [],
    }

    await renderCatalogRoute(`/products/${product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), expired.meta)
        qc.setQueryData(publicProductQueryKey(product.id, null), archivedDetail)
      },
    })

    expect(
      await screen.findByRole('heading', { level: 1, name: new RegExp(product.name) })
    ).toBeInTheDocument()
    expect(screen.queryByText(/super\s*indo/i)).not.toBeInTheDocument()

    const watchBtn = screen.getByRole('button', { name: 'Favorit produk ini' })
    fireEvent.click(watchBtn)
    await waitFor(() => {
      expect(watchBtn).toHaveAttribute('aria-pressed', 'true')
    })
    const stored = window.localStorage.getItem(GUEST_STORE_KEY) ?? ''
    expect(stored).not.toMatch(/superindo/i)
    expect(stored).toContain(product.id)
  })
})
