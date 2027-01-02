import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import {
  FIXTURE_CAMPAIGN_CURRENT_ID,
  FIXTURE_REGION_JKT_ID,
  getCatalogFixture,
} from '../../fixtures/catalog-fixtures'
import { makeOffer } from '../../fixtures/catalog-fixture-data'
import { createI18nInstance } from '../../i18n'
import { CARD_MODE_STORAGE_KEY, setCardMode } from '../../lib/card-mode'
import { createWebQueryClient } from '../../lib/public-queries'
import { createAppRouter } from '../../router'
import { assertNoSub12pxText } from '../../test-assertions'

async function renderCatalogRoute(url: string, opts: { locale?: 'id' | 'en' } = {}) {
  const locale = opts.locale ?? 'id'
  window.history.replaceState(null, '', url)
  const queryClient = createWebQueryClient()
  const i18n = createI18nInstance(locale)
  const history = createMemoryHistory({ initialEntries: [url] })
  const router = createAppRouter({ queryClient, history })
  await router.load()

  return {
    queryClient,
    router,
    history,
    ...render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <AppShellProvider initialLocale={locale} initialRegionId={null}>
            <RouterProvider router={router} />
          </AppShellProvider>
        </I18nextProvider>
      </QueryClientProvider>
    ),
  }
}

function expectCompactTiles(container: HTMLElement, expectedCount: number) {
  const tiles = within(container).getAllByTestId('offer-tile')
  expect(tiles).toHaveLength(expectedCount)
  for (const tile of tiles) {
    expect(tile).toHaveAttribute('data-card-mode', 'compact')
    expect(tile.querySelector('img')).toBeNull()
    expect(tile.querySelector('svg.lucide-package')).toBeNull()
  }
  return tiles
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

describe('compact product card mode (#1105)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
    window.localStorage.clear()
  })

  it('switches Home grids to single-column compact rows while preserving order and content', async () => {
    window.localStorage.setItem(CARD_MODE_STORAGE_KEY, 'compact')
    await renderCatalogRoute('/?fixture=partial-total')

    const railHeading = await screen.findByRole('heading', { name: 'Diskon terbesar' })
    const railSection = railHeading.closest('section') as HTMLElement
    const railList = railSection.querySelector('div.grid') as HTMLElement
    expect(railList).toHaveClass('grid-cols-1', 'gap-2')
    expect(railList).not.toHaveClass('grid-cols-2')
    expect(railList).not.toHaveClass('overflow-x-auto')
    expect(railSection.querySelector('.overflow-x-auto')).toBeNull()

    const railTiles = expectCompactTiles(railSection, 2)
    expect(railTiles.map((tile) => tile.querySelector('strong')?.textContent)).toEqual([
      'Sania Minyak Goreng Pouch',
      'Ultra Milk Susu UHT Full Cream',
    ])
    for (const tile of railTiles) {
      expect(tile).not.toHaveClass('w-[192px]')
      const addButton = within(tile).getByRole('button', { name: 'Tambah ke Belanja' })
      expect(addButton).toHaveClass('min-h-[44px]', 'flex-1')
      expect(addButton.closest('[data-swipe-actions]')).not.toBeNull()
    }

    const newlyHeading = screen.getByRole('heading', { name: 'Terbaru' })
    const newlySection = newlyHeading.closest('section') as HTMLElement
    const newlyGrid = newlySection.querySelector('div.grid') as HTMLElement
    expect(newlyGrid).toHaveClass('grid-cols-1', 'gap-2')
    expect(newlyGrid).not.toHaveClass('grid-cols-2')
    const newlyTiles = expectCompactTiles(newlySection, 2)
    for (const tile of newlyTiles) {
      expect(within(tile).getByRole('button', { name: 'Tambah ke Belanja' })).toBeInTheDocument()
    }

    // All offers remain listed once across the two sections.
    expect(screen.getAllByTestId('offer-tile')).toHaveLength(4)
    assertNoSub12pxText(document.body)
  })

  it('keeps the same two-column Home grids for Diskon terbesar and Terbaru in the default image mode', async () => {
    await renderCatalogRoute('/?fixture=partial-total')

    const discountHeading = await screen.findByRole('heading', { name: 'Diskon terbesar' })
    const discountSection = discountHeading.closest('section') as HTMLElement
    const discountGrid = discountSection.querySelector('div.grid') as HTMLElement
    expect(discountGrid).toHaveClass('grid-cols-2', 'gap-3', 'max-[359px]:gap-2')
    expect(discountGrid).not.toHaveClass('grid-cols-1', 'overflow-x-auto', '-mx-4')
    const discountTiles = within(discountSection).getAllByTestId('offer-tile')
    expect(discountTiles).toHaveLength(2)
    for (const tile of discountTiles) {
      expect(tile).not.toHaveClass('w-[192px]', 'shrink-0', 'snap-start')
      expect(tile).not.toHaveAttribute('data-card-mode')
      expect(tile.querySelector('img, svg.lucide-package')).not.toBeNull()
    }

    const newlyHeading = screen.getByRole('heading', { name: 'Terbaru' })
    const newlyGrid = newlyHeading.closest('section')?.querySelector('div.grid') as HTMLElement
    expect(newlyGrid).toHaveClass('grid-cols-2')
    expect(newlyGrid).not.toHaveClass('grid-cols-1')
    expect(newlyGrid.className).toBe(discountGrid.className)
  })

  it('re-renders mounted Home cards live when the device preference changes', async () => {
    await renderCatalogRoute('/?fixture=one')

    const discountHeading = await screen.findByRole('heading', { name: 'Diskon terbesar' })
    const discountSection = discountHeading.closest('section') as HTMLElement
    expect(discountHeading.parentElement?.nextElementSibling).toHaveClass('grid-cols-2')
    expect(
      within(discountSection).getByTestId('offer-tile').querySelector('img, svg.lucide-package')
    ).not.toBeNull()

    act(() => setCardMode('compact'))

    const compactList = discountHeading.parentElement?.nextElementSibling as HTMLElement
    expect(compactList).toHaveClass('grid-cols-1')
    const compactTile = within(discountSection).getByTestId('offer-tile')
    expect(compactTile).toHaveAttribute('data-card-mode', 'compact')
    expect(compactTile).not.toHaveClass('w-[192px]')
    expect(compactTile.querySelector('img, svg.lucide-package')).toBeNull()

    act(() => setCardMode('image'))
    expect(discountHeading.parentElement?.nextElementSibling).toHaveClass('grid-cols-2')
    expect(discountHeading.parentElement?.nextElementSibling).not.toHaveClass('overflow-x-auto')
    expect(within(discountSection).getByTestId('offer-tile')).not.toHaveAttribute('data-card-mode')
  })

  it('uses single-column compact grids on /promos and keeps count, tiles and chips', async () => {
    window.localStorage.setItem(CARD_MODE_STORAGE_KEY, 'compact')
    await renderCatalogRoute('/promos?fixture=partial-total')

    expect(await screen.findByText('Menampilkan 4 dari 4 promo')).toBeInTheDocument()
    const firstTile = screen.getAllByTestId('offer-tile')[0] as HTMLElement
    const grid = firstTile.parentElement as HTMLElement
    expect(grid).toHaveClass('grid-cols-1', 'gap-2')
    expect(grid).not.toHaveClass('grid-cols-2')
    expectCompactTiles(grid, 4)
    expect(screen.getByRole('button', { name: 'Pilih tanggal' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Urutkan: Berakhir paling cepat' })
    ).toBeInTheDocument()
    assertNoSub12pxText(document.body)
  })

  it('keeps the /promos two-column grid in the default image mode', async () => {
    await renderCatalogRoute('/promos?fixture=partial-total')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    const firstTile = screen.getAllByTestId('offer-tile')[0] as HTMLElement
    const grid = firstTile.parentElement as HTMLElement
    expect(grid).toHaveClass('grid-cols-2', 'gap-3')
    expect(grid).not.toHaveClass('grid-cols-1')
    expect(firstTile.querySelector('img, svg.lucide-package')).not.toBeNull()
  })

  it('uses a single-column compact fallback grid on empty-search suggestions', async () => {
    window.localStorage.setItem(CARD_MODE_STORAGE_KEY, 'compact')
    const one = getCatalogFixture('one')
    const meta = one.offersByRegion[FIXTURE_REGION_JKT_ID].meta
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
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/v1/meta')) {
          return jsonResponse(one.meta)
        }
        if (url.includes('/api/v1/offers')) {
          return jsonResponse({
            items: [],
            pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
            meta: { ...meta, totalVerifiedInScope: 3 },
            fallback: {
              categorySlug: 'perawatan-mulut',
              totalVerifiedInScope: 3,
              items: [fallbackOffer],
            },
          })
        }
        return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })
      })
    )

    await renderCatalogRoute('/promos?q=sikat%20gigi')
    const heading = await screen.findByRole('heading', {
      name: 'Tidak ada “sikat gigi”. Perawatan Mulut lain yang sedang promo:',
    })
    const section = heading.closest('section') as HTMLElement
    const grid = section.querySelector('div.grid') as HTMLElement
    expect(grid).toHaveClass('grid-cols-1', 'gap-2')
    expect(grid).not.toHaveClass('grid-cols-2')
    expectCompactTiles(section, 1)
    expect(screen.getByText('Fixture Brand Pasta Gigi Herbal')).toBeInTheDocument()
  })

  it('uses a single-column compact items grid on the campaign Products tab', async () => {
    window.localStorage.setItem(CARD_MODE_STORAGE_KEY, 'compact')
    await renderCatalogRoute(
      `/campaigns/${FIXTURE_CAMPAIGN_CURRENT_ID}?fixture=partial-total&view=products`
    )

    const productsTab = await screen.findByRole('tab', { name: 'Produk (4)' })
    const itemsPanel = document.getElementById(
      productsTab.getAttribute('aria-controls') ?? ''
    ) as HTMLElement
    const tiles = expectCompactTiles(itemsPanel, 4)
    const grid = tiles[0]?.parentElement as HTMLElement
    expect(grid).toHaveClass('grid-cols-1', 'gap-2')
    expect(grid).not.toHaveClass('grid-cols-2')
    expect(within(itemsPanel).queryByTestId('campaign-items-pager')).not.toBeInTheDocument()
    for (const tile of tiles) {
      expect(within(tile).getByRole('button', { name: 'Tambah ke Belanja' })).toBeInTheDocument()
    }
    expect(within(itemsPanel).queryByText('Super Indo')).not.toBeInTheDocument()
  })

  it('keeps the campaign detail two-column items grid in the default image mode', async () => {
    await renderCatalogRoute(
      `/campaigns/${FIXTURE_CAMPAIGN_CURRENT_ID}?fixture=partial-total&view=products`
    )
    const productsTab = await screen.findByRole('tab', { name: 'Produk (4)' })
    const itemsPanel = document.getElementById(
      productsTab.getAttribute('aria-controls') ?? ''
    ) as HTMLElement
    const tiles = within(itemsPanel).getAllByTestId('offer-tile')
    expect(tiles).toHaveLength(4)
    const grid = tiles[0]?.parentElement as HTMLElement
    expect(grid).toHaveClass('grid-cols-2', 'gap-3')
    expect(grid).not.toHaveClass('grid-cols-1')
  })
})
