import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import {
  FIXTURE_CAMPAIGN_CURRENT_ID,
  OFFER_SANIA,
  getCatalogFixture,
  type PublicCampaignDetailDto,
  type PublicOfferDto,
} from '../../fixtures/catalog-fixtures'
import { makeOffer } from '../../fixtures/catalog-fixture-data'
import { createI18nInstance } from '../../i18n'
import {
  createWebQueryClient,
  publicCampaignPageOffersQueryKey,
  publicCampaignQueryKey,
  publicMetaQueryKey,
} from '../../lib/public-queries'
import { formatWibDateRange } from '../../lib/truth-formatters'
import { createAppRouter } from '../../router'

async function renderCatalogRoute(
  url: string,
  opts: { seedQueryClient?: (qc: ReturnType<typeof createWebQueryClient>) => void } = {}
) {
  window.history.replaceState(null, '', url)
  const queryClient = createWebQueryClient()
  opts.seedQueryClient?.(queryClient)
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

function campaignDetailWithOffers(offers: PublicOfferDto[]): PublicCampaignDetailDto {
  return { ...getCatalogFixture('partial-total').campaignDetail, offers }
}

async function renderCampaignDetail(offers: PublicOfferDto[]) {
  const base = getCatalogFixture('partial-total')
  const detail = campaignDetailWithOffers(offers)
  const campaignId = detail.campaign.campaignId
  return renderCatalogRoute(`/campaigns/${campaignId}`, {
    seedQueryClient: (qc) => {
      qc.setQueryData(publicMetaQueryKey(), base.meta)
      qc.setQueryData(publicCampaignQueryKey(campaignId), detail)
      qc.setQueryData(publicCampaignPageOffersQueryKey(campaignId, 1), {
        campaignId,
        campaignRevisionId: detail.campaign.campaignRevisionId,
        pageId: detail.pages[0]?.pageId ?? '',
        pageNo: 1,
        offers,
        meta: detail.meta,
      })
    },
  })
}

function makeBasisOffer(opts: {
  offerId: string
  productId: string
  referenceBasis: 'printed_original' | 'dated_prior_approved' | null
  referenceAmount: string | null
  prices: PublicOfferDto['prices']
}): PublicOfferDto {
  return makeOffer({
    ...opts,
    product: {
      ...OFFER_SANIA.product,
      id: opts.productId,
      name: `Produk ${opts.offerId.slice(-4)}`,
    },
  })
}

describe('one card anatomy and brochure card layout (M7, #1043)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
  })

  it('renders the brochure product tab with OfferTile cards and shows store, dates and the printed-price note once in the header', async () => {
    await renderCatalogRoute(`/campaigns/${FIXTURE_CAMPAIGN_CURRENT_ID}?fixture=partial-total`)

    const itemsHeading = await screen.findByRole('heading', { name: 'Produk hal. 1/1 (4)' })
    const itemsPanel = itemsHeading.parentElement?.parentElement as HTMLElement
    const tiles = within(itemsPanel).getAllByTestId('offer-tile')
    expect(tiles).toHaveLength(4)
    for (const tile of tiles) {
      expect(tile).toHaveClass('rounded-[20px]')
    }

    // The removed OfferCard anatomy (rounded-2xl article, per-card store/dates/price
    // note) no longer renders in the product tab.
    expect(itemsPanel.querySelector('article.rounded-2xl')).toBeNull()
    expect(within(itemsPanel).queryByText('+ Belanja')).not.toBeInTheDocument()
    expect(within(itemsPanel).queryByText('Harga tertera di brosur')).not.toBeInTheDocument()
    expect(within(itemsPanel).queryByText('Superindo')).not.toBeInTheDocument()
    expect(
      within(itemsPanel).queryByText(formatWibDateRange('2026-11-28', '2026-12-04', 'id'))
    ).not.toBeInTheDocument()
    // The icon-only add-to-Belanja button (#1161) stays on every card with its
    // product-page accessible name and no visible label text.
    expect(within(itemsPanel).queryByText('Belanja')).not.toBeInTheDocument()
    const addButtons = within(itemsPanel).getAllByRole('button', { name: 'Tambah ke Belanja' })
    expect(addButtons).toHaveLength(4)
    for (const tile of tiles) {
      const addButton = within(tile).getByRole('button', { name: 'Tambah ke Belanja' })
      expect(addButton.querySelector('svg.lucide-shopping-basket')).not.toBeNull()
      expect(addButton.querySelector('svg.lucide-shopping-basket')).toHaveClass('h-5', 'w-5')
      expect(addButton.textContent).toBe('')
      expect(within(tile).queryByText('+ Belanja')).not.toBeInTheDocument()
    }

    const header = screen
      .getByRole('heading', { level: 1, name: 'Katalog Mingguan Superindo' })
      .closest('header') as HTMLElement
    expect(within(header).getAllByText('Superindo')).toHaveLength(1)
    expect(
      within(header).getAllByText(formatWibDateRange('2026-11-28', '2026-12-04', 'id'))
    ).toHaveLength(1)
    expect(within(header).getAllByText('Harga tertera di brosur')).toHaveLength(1)
    expect(within(header).queryByText('Harga terverifikasi sebelumnya')).not.toBeInTheDocument()

    // Each repeated fact appears once on the page (in the header), not per card.
    expect(screen.getAllByText('Harga tertera di brosur')).toHaveLength(1)
    expect(screen.getAllByText(formatWibDateRange('2026-11-28', '2026-12-04', 'id'))).toHaveLength(
      1
    )
  })

  it('explains dated_prior_approved discounts once in the header and only when a discount is computable', async () => {
    const datedPriorOffer = makeBasisOffer({
      offerId: '01930000-0000-7000-8000-000000001931',
      productId: '01930000-0000-7000-8000-000000002931',
      referenceBasis: 'dated_prior_approved',
      referenceAmount: '20000', // 25% off the 15000 shelf price
      prices: [{ basis: 'shelf', amount: '15000' }],
    })
    const printedNoDiscount = makeBasisOffer({
      offerId: '01930000-0000-7000-8000-000000001932',
      productId: '01930000-0000-7000-8000-000000002932',
      referenceBasis: 'printed_original',
      referenceAmount: '15000', // below the 20000 shelf price: no computable discount
      prices: [{ basis: 'shelf', amount: '20000' }],
    })
    const printedNoPrice = makeBasisOffer({
      offerId: '01930000-0000-7000-8000-000000001933',
      productId: '01930000-0000-7000-8000-000000002933',
      referenceBasis: 'printed_original',
      referenceAmount: '20000',
      prices: [],
    })

    await renderCampaignDetail([datedPriorOffer, printedNoDiscount, printedNoPrice])

    const header = (
      await screen.findByRole('heading', { level: 1, name: 'Katalog Mingguan Superindo' })
    ).closest('header') as HTMLElement
    // Only the dated_prior_approved offer shows a discount, so only its note renders, once.
    expect(within(header).getAllByText('Harga terverifikasi sebelumnya')).toHaveLength(1)
    expect(within(header).queryByText('Harga tertera di brosur')).not.toBeInTheDocument()
    expect(screen.getAllByText('Harga terverifikasi sebelumnya')).toHaveLength(1)
    expect(screen.queryByText('Harga tertera di brosur')).not.toBeInTheDocument()
    // The note explains a discount that is actually visible on that card.
    expect(screen.getAllByText('-25%')).toHaveLength(1)
  })

  it('shows both discount-basis notes once each when printed and dated_prior_approved offers carry discounts', async () => {
    const datedPriorOffer = makeBasisOffer({
      offerId: '01930000-0000-7000-8000-000000001941',
      productId: '01930000-0000-7000-8000-000000002941',
      referenceBasis: 'dated_prior_approved',
      referenceAmount: '20000',
      prices: [{ basis: 'shelf', amount: '15000' }],
    })

    await renderCampaignDetail([OFFER_SANIA, datedPriorOffer])

    const header = (
      await screen.findByRole('heading', { level: 1, name: 'Katalog Mingguan Superindo' })
    ).closest('header') as HTMLElement
    expect(within(header).getAllByText('Harga tertera di brosur')).toHaveLength(1)
    expect(within(header).getAllByText('Harga terverifikasi sebelumnya')).toHaveLength(1)
    expect(screen.getAllByText('Harga tertera di brosur')).toHaveLength(1)
    expect(screen.getAllByText('Harga terverifikasi sebelumnya')).toHaveLength(1)
  })

  it('renders no discount-basis note when no rendered offer has a computable discount', async () => {
    const printedNoDiscount = makeBasisOffer({
      offerId: '01930000-0000-7000-8000-000000001951',
      productId: '01930000-0000-7000-8000-000000002951',
      referenceBasis: 'printed_original',
      referenceAmount: '15000',
      prices: [{ basis: 'shelf', amount: '20000' }],
    })
    const datedPriorNoPrice = makeBasisOffer({
      offerId: '01930000-0000-7000-8000-000000001952',
      productId: '01930000-0000-7000-8000-000000002952',
      referenceBasis: 'dated_prior_approved',
      referenceAmount: '20000',
      prices: [],
    })

    await renderCampaignDetail([printedNoDiscount, datedPriorNoPrice])

    await screen.findByRole('heading', { level: 1, name: 'Katalog Mingguan Superindo' })
    expect(screen.queryByText('Harga tertera di brosur')).not.toBeInTheDocument()
    expect(screen.queryByText('Harga terverifikasi sebelumnya')).not.toBeInTheDocument()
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
    // Shared /campaigns card anatomy on the richer cream porcelain A1 treatment (#1161).
    expect(card).toHaveClass(
      'a1-brochure',
      'relative',
      'overflow-hidden',
      'rounded-2xl',
      'border-a1-gold-line-strong',
      'text-ink',
      'before:bg-gold'
    )
    expect(card).not.toHaveClass('rounded-[20px]')
    expect(card).not.toHaveClass('opacity-70')
    expect(card.tagName).toBe('A')
    // One link per card: the detail CTA is a styled span inside that link.
    expect(card.querySelectorAll('a')).toHaveLength(0)
    const title = within(card).getByText('Katalog Mingguan Superindo')
    expect(title).toHaveClass('text-ink', 'group-hover:text-gold-ink')
    // Home "Brosur Aktif" already names the section, so the a1 card omits the
    // current "Aktif" pill and its wrapper; the title starts at the top (#1161).
    expect(within(card).queryByText('Aktif')).not.toBeInTheDocument()
    expect(title.parentElement?.firstElementChild).toBe(title)

    // Espresso-framed cover tile with a gold border/ring and inset cover image.
    const cover = title.closest('div.flex.items-start.gap-4')?.firstElementChild as HTMLElement
    expect(cover).toHaveClass(
      'h-24',
      'w-20',
      'border-2',
      'border-a1-gold-line-strong',
      'bg-a1-espresso',
      'p-1',
      'shadow-[var(--a1-shadow-add)]'
    )
    expect(cover.querySelector('img')).toHaveClass('object-cover', 'rounded-[8px]')

    const itemCount = within(card).getByText('1 produk')
    expect(itemCount).toHaveClass(
      'border',
      'border-a1-gold-line-mid',
      'bg-gold-soft',
      'text-gold-ink',
      'shadow-[var(--a1-shadow-gold-pill)]'
    )
    expect(within(card).getByText('2 halaman')).toHaveClass(
      'rounded-md',
      'border',
      'border-a1-gold-line-mid',
      'bg-a1-gold-wash-13',
      'text-xs',
      'font-bold',
      'text-gold-ink'
    )
    // A1 metrics run left-aligned directly under the title/validity line in the
    // right text column, in order item count → page count → expiry (#1161).
    const metrics = itemCount.parentElement as HTMLElement
    const rightColumn = metrics.parentElement as HTMLElement
    const titleBlock = rightColumn.firstElementChild as HTMLElement
    const validityLine = titleBlock.querySelector('p') as HTMLElement
    expect(rightColumn).toHaveClass('min-w-0', 'flex-1')
    expect(titleBlock).toContainElement(title)
    expect(titleBlock).toContainElement(validityLine)
    expect(metrics).toHaveClass('mt-2', 'flex', 'flex-wrap', 'items-center')
    expect(metrics).not.toHaveClass('justify-end')
    expect(rightColumn).toContainElement(metrics)
    expect(
      validityLine.compareDocumentPosition(metrics) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(Array.from(metrics.children).map((el) => el.textContent?.trim())).toEqual([
      '1 produk',
      '2 halaman',
      '3 hari',
    ])
    const expiry = within(card).getByTestId('expiry-badge')
    expect(expiry).toHaveTextContent('3 hari')
    expect(expiry).toHaveClass(
      'border',
      'border-a1-gold-line-mid',
      'bg-a1-gold-wash-13',
      'font-bold',
      'text-gold-ink',
      'shadow-[var(--a1-shadow-gold-pill)]'
    )
    expect(expiry.querySelector('svg.lucide-clock')).toHaveClass('text-gold-ink')
    expect(expiry.parentElement).toBe(metrics)

    // Footer: store badge left, 44px espresso/gold-hairline secondary detail
    // CTA with cream content right (owner decision 2026-12-27).
    const footer = card.lastElementChild as HTMLElement
    expect(footer).toHaveClass('mt-4', 'border-t', 'border-a1-gold-line-mid', 'pt-3')
    expect(within(footer).getByText('Superindo').parentElement).toHaveClass(
      'border-a1-gold-line-mid',
      'bg-surface-2',
      'text-ink-2'
    )
    const detail = within(card).getByText('Lihat detail & brosur').parentElement as HTMLElement
    expect(detail).toHaveClass(
      'a1-secondary-cta',
      'ml-auto',
      'inline-flex',
      'min-h-[44px]',
      'items-center',
      'gap-1',
      'rounded-xl',
      'px-3',
      'font-extrabold',
      'text-a1-cream'
    )
    expect(detail).not.toHaveClass('bg-a1-espresso')
    expect(detail).not.toHaveClass('text-gold')
    expect(detail.querySelector('svg.lucide-chevron-right')).not.toBeNull()
  })

  it('keeps non-current status pills on Home A1 brochure cards', async () => {
    await renderCatalogRoute('/?fixture=partial-total')

    const heading = await screen.findByRole('heading', { name: 'Brosur Aktif' })
    const section = heading.closest('section') as HTMLElement
    const cards = Array.from(section.querySelectorAll('a[href^="/campaigns/"]')) as HTMLElement[]
    const active = cards.find((card) => within(card).queryByText('Katalog Mingguan Superindo'))
    const upcoming = cards.find((card) =>
      within(card).queryByText('Promo Akhir Tahun Superindo (Segera Berlaku)')
    )
    const ended = cards.find((card) => within(card).queryByText('Katalog Superindo Periode Lalu'))
    expect(active).toBeDefined()
    expect(upcoming).toBeDefined()
    expect(ended).toBeDefined()
    if (!active || !upcoming || !ended) {
      return
    }

    expect(within(active).queryByText('Aktif')).not.toBeInTheDocument()
    expect(within(upcoming).getByText(/Akan datang/)).toHaveClass('bg-gold-soft', 'text-gold-ink')
    expect(within(ended).getByText('Berakhir')).toHaveClass('bg-surface-2', 'text-ink-2')
  })

  it('renders /campaigns in a single column with one active brochure and 2-up only when two are active', async () => {
    const single = await renderCatalogRoute('/campaigns?fixture=one')
    const singleHeading = await screen.findByRole('heading', { name: 'Aktif sekarang' })
    const singleSection = singleHeading.closest('section') as HTMLElement
    const singleGrid = singleSection.querySelector('div.grid') as HTMLElement
    expect(singleGrid).toHaveClass('grid-cols-1')
    expect(singleGrid).not.toHaveClass('md:grid-cols-2')
    const singleCards = singleSection.querySelectorAll('a[href^="/campaigns/"]')
    expect(singleCards).toHaveLength(1)
    const a1Card = singleCards[0] as HTMLElement
    // /campaigns now uses the A1 porcelain brochure card like Home (#1163):
    // gold hairline, espresso-framed cover and gold detail pill. The section
    // heading already names the current status, so the A1 card omits the pill
    // and keeps left-aligned item count → page count → expiry chips.
    expect(a1Card).toHaveClass('a1-brochure', 'border-a1-gold-line-strong', 'text-ink')
    expect(a1Card).not.toHaveClass('bg-surface')
    expect(within(a1Card).queryByText('Aktif')).not.toBeInTheDocument()
    const a1ItemCount = within(a1Card).getByText('1 produk')
    expect(a1ItemCount).toHaveClass('bg-gold-soft', 'text-gold-ink', 'border-a1-gold-line-mid')
    expect(within(a1Card).getByText('2 halaman')).toHaveClass('text-gold-ink')
    const a1Metrics = a1ItemCount.parentElement as HTMLElement
    expect(a1Metrics).toHaveClass('mt-2', 'flex', 'flex-wrap', 'items-center')
    expect(a1Metrics).not.toHaveClass('justify-end')
    expect(Array.from(a1Metrics.children).map((el) => el.textContent?.trim())).toEqual([
      '1 produk',
      '2 halaman',
      '3 hari',
    ])
    const a1Expiry = within(a1Card).getByTestId('expiry-badge')
    expect(a1Expiry).toHaveTextContent('3 hari')
    expect(a1Expiry).toHaveClass(
      'border-a1-gold-line-mid',
      'bg-a1-gold-wash-13',
      'font-bold',
      'text-gold-ink'
    )
    const a1Detail = within(a1Card).getByText('Lihat detail & brosur').parentElement
    expect(a1Detail).toHaveClass('a1-secondary-cta', 'min-h-[44px]', 'text-a1-cream')
    expect(a1Detail).not.toHaveClass('bg-a1-espresso')
    expect(a1Detail).not.toHaveClass('text-gold')
    single.unmount()

    await renderCatalogRoute('/campaigns?fixture=two-region')
    const heading = await screen.findByRole('heading', { name: 'Aktif sekarang' })
    const section = heading.closest('section') as HTMLElement
    const grid = section.querySelector('div.grid') as HTMLElement
    expect(grid).toHaveClass('grid-cols-1', 'md:grid-cols-2')
    expect(section.querySelectorAll('a[href^="/campaigns/"]')).toHaveLength(2)
  })
})
