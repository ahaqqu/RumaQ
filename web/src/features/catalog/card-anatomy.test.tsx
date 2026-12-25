import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import { FIXTURE_CAMPAIGN_CURRENT_ID } from '../../fixtures/catalog-fixtures'
import { createI18nInstance } from '../../i18n'
import { createWebQueryClient } from '../../lib/public-queries'
import { formatWibDateRange } from '../../lib/truth-formatters'
import { createAppRouter } from '../../router'

async function renderCatalogRoute(url: string) {
  window.history.replaceState(null, '', url)
  const queryClient = createWebQueryClient()
  const i18n = createI18nInstance('id')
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
          <AppShellProvider initialLocale="id" initialRegionId={null}>
            <RouterProvider router={router} />
          </AppShellProvider>
        </I18nextProvider>
      </QueryClientProvider>
    ),
  }
}

describe('one card anatomy and brochure card layout (M7, #1043)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
  })

  it('renders the brochure product tab with OfferTile cards and shows store, dates and the printed-price note once in the header', async () => {
    await renderCatalogRoute(`/campaigns/${FIXTURE_CAMPAIGN_CURRENT_ID}?fixture=partial-total`)

    const itemsHeading = await screen.findByRole('heading', { name: 'Daftar produk (4)' })
    const itemsPanel = itemsHeading.parentElement as HTMLElement
    const tiles = within(itemsPanel).getAllByTestId('offer-tile')
    expect(tiles).toHaveLength(4)
    for (const tile of tiles) {
      expect(tile).toHaveClass('rounded-[22px]')
    }

    // The removed OfferCard anatomy (rounded-2xl article, text "+ Belanja" button,
    // per-card store/dates/price note) no longer renders in the product tab.
    expect(itemsPanel.querySelector('article.rounded-2xl')).toBeNull()
    expect(within(itemsPanel).queryByText('+ Belanja')).not.toBeInTheDocument()
    expect(within(itemsPanel).queryByText('Harga tertera di brosur')).not.toBeInTheDocument()
    expect(within(itemsPanel).queryByText('Superindo')).not.toBeInTheDocument()
    expect(
      within(itemsPanel).queryByText(formatWibDateRange('2026-11-28', '2026-12-04', 'id'))
    ).not.toBeInTheDocument()
    // The tile action stays on every card.
    expect(within(itemsPanel).getAllByRole('button', { name: '+ Belanja' })).toHaveLength(4)

    const header = screen
      .getByRole('heading', { level: 1, name: 'Katalog Mingguan Superindo' })
      .closest('header') as HTMLElement
    expect(within(header).getAllByText('Superindo')).toHaveLength(1)
    expect(
      within(header).getAllByText(formatWibDateRange('2026-11-28', '2026-12-04', 'id'))
    ).toHaveLength(1)
    expect(within(header).getAllByText('Harga tertera di brosur')).toHaveLength(1)

    // Each repeated fact appears once on the page (in the header), not per card.
    expect(screen.getAllByText('Harga tertera di brosur')).toHaveLength(1)
    expect(screen.getAllByText(formatWibDateRange('2026-11-28', '2026-12-04', 'id'))).toHaveLength(
      1
    )
  })

  it('renders Home "Brosur Aktif" as the shared full-width campaign card in a single column', async () => {
    await renderCatalogRoute('/?fixture=one')

    const heading = await screen.findByRole('heading', { name: 'Brosur Aktif' })
    const section = heading.closest('section') as HTMLElement
    const grid = section.querySelector('div.grid') as HTMLElement
    expect(grid).toHaveClass('grid-cols-1')
    expect(grid).not.toHaveClass('grid-cols-2')
    expect(grid).not.toHaveClass('md:grid-cols-2')

    const cards = section.querySelectorAll('a[href^="/campaigns/"]')
    expect(cards).toHaveLength(1)
    const card = cards[0] as HTMLElement
    expect(card).toHaveAttribute('href', `/campaigns/${FIXTURE_CAMPAIGN_CURRENT_ID}`)
    // Shared /campaigns card anatomy, not the old half-width Home card.
    expect(card).toHaveClass('rounded-2xl')
    expect(card).not.toHaveClass('rounded-[20px]')
    expect(within(card).getByText('Katalog Mingguan Superindo')).toBeInTheDocument()
    expect(within(card).getByText('Aktif')).toBeInTheDocument()
    expect(within(card).getByText('1 produk')).toBeInTheDocument()
    expect(within(card).getByText('2 halaman')).toBeInTheDocument()
    expect(within(card).getByText('Lihat detail & brosur')).toBeInTheDocument()
    expect(within(card).getByText('Superindo')).toBeInTheDocument()
    expect(within(card).getByText('Sisa 3 hari')).toBeInTheDocument()
  })

  it('renders /campaigns in a single column with one active brochure and 2-up only when two are active', async () => {
    const single = await renderCatalogRoute('/campaigns?fixture=one')
    const singleHeading = await screen.findByRole('heading', { name: 'Aktif sekarang' })
    const singleSection = singleHeading.closest('section') as HTMLElement
    const singleGrid = singleSection.querySelector('div.grid') as HTMLElement
    expect(singleGrid).toHaveClass('grid-cols-1')
    expect(singleGrid).not.toHaveClass('md:grid-cols-2')
    expect(singleSection.querySelectorAll('a[href^="/campaigns/"]')).toHaveLength(1)
    single.unmount()

    await renderCatalogRoute('/campaigns?fixture=two-region')
    const heading = await screen.findByRole('heading', { name: 'Aktif sekarang' })
    const section = heading.closest('section') as HTMLElement
    const grid = section.querySelector('div.grid') as HTMLElement
    expect(grid).toHaveClass('grid-cols-1', 'md:grid-cols-2')
    expect(section.querySelectorAll('a[href^="/campaigns/"]')).toHaveLength(2)
  })
})
