import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  OFFER_EXACT_PACKSHOT_WITH_BBOX,
  OFFER_ILLUSTRATIVE_WITH_BBOX,
  OFFER_LONG,
  OFFER_MEMBER_DUAL,
  OFFER_MULTI_BUY,
  OFFER_SANIA,
} from '../fixtures/catalog-fixtures'
import { createI18nInstance } from '../i18n'
import { CARD_MODE_STORAGE_KEY, setCardMode } from '../lib/card-mode'
import { createWebQueryClient } from '../lib/public-queries'
import { createAppRouter } from '../router'
import { assertNoSub12pxText } from '../test-assertions'
import { FACT_CHIP_CLASS } from './fact-chip'
import { OfferTile } from './OfferTile'

async function createWrapper(locale: 'id' | 'en' = 'id') {
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: ['/'] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance(locale)

  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <RouterContextProvider router={router}>{children}</RouterContextProvider>
        </I18nextProvider>
      </QueryClientProvider>
    )
  }
}

describe('OfferTile compact card mode (#1105)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.localStorage.clear()
  })

  it('renders an image-less list row with the shared text, price, badges and in-flow add pill', async () => {
    const Wrapper = await createWrapper()
    const onToggleShopping = vi.fn()

    const { container } = render(
      <Wrapper>
        <OfferTile
          offer={OFFER_EXACT_PACKSHOT_WITH_BBOX}
          asOf="2026-12-01"
          cardMode="compact"
          onToggleShopping={onToggleShopping}
        />
      </Wrapper>
    )

    const tile = screen.getByTestId('offer-tile')
    expect(tile).toHaveAttribute('data-card-mode', 'compact')
    expect(tile).toHaveClass('a1-panel', 'rounded-[16px]')

    // No image block of any kind — neither the packshot <img> nor the Package placeholder.
    expect(within(tile).queryByRole('img')).not.toBeInTheDocument()
    expect(tile.querySelector('img')).toBeNull()
    expect(tile.querySelector('svg.lucide-package')).toBeNull()

    // Combined Brand + Product title at the design-system Card Title token (15.5px/800),
    // not the smaller body size (owner refinement 2026-12-27).
    const title = screen.getByText('Sania Minyak Goreng Pouch')
    expect(title.tagName).toBe('STRONG')
    expect(title).toHaveClass('line-clamp-2', 'text-[15.5px]', 'font-extrabold', 'tracking-tight')
    expect(title).not.toHaveClass('text-sm', 'truncate')
    expect(screen.getByText(/2 L/)).toBeInTheDocument()
    const promoPrice = screen.getByText('Rp 34.900')
    expect(promoPrice).toHaveClass('sr-only')
    expect(promoPrice.parentElement).toHaveClass('text-[22px]', 'font-extrabold')
    const referencePrice = screen.getAllByText('Rp 48.900')[0]
    const referencePriceEl = referencePrice.closest('s')
    expect(referencePriceEl).not.toBeNull()
    expect(referencePriceEl).toHaveClass('text-xs')
    expect(screen.getByText('-29%')).toHaveClass('bg-gold-soft', 'text-xs')
    // Same expiry badge as the brochure card (owner refinement 2026-12-27).
    expect(screen.getByText('3 hari')).toHaveClass(
      'text-xs',
      'border-a1-gold-line-mid',
      'bg-a1-gold-wash-13',
      'text-gold-ink',
      'font-bold'
    )

    // The quiet porcelain add pill stays a sibling of the product link (never nested), at 44×44.
    const addButton = screen.getByRole('button', { name: 'Tambah ke Belanja' })
    expect(addButton).toHaveAttribute('aria-pressed', 'false')
    expect(addButton).toHaveClass(
      'h-11',
      'w-11',
      'min-h-[44px]',
      'min-w-[44px]',
      'shrink-0',
      'a1-card-add',
      'text-a1-espresso'
    )
    expect(addButton).not.toHaveClass('a1-gold-cta')
    expect(addButton).not.toHaveClass('border-transparent')
    expect(addButton).not.toHaveClass('absolute')
    expect(addButton.querySelector('svg.lucide-shopping-basket')).not.toBeNull()
    expect(addButton.querySelector('svg.lucide-shopping-basket')).toHaveClass('h-5', 'w-5')
    expect(addButton.querySelector('svg.lucide-shopping-basket')).not.toHaveClass('text-gold')
    expect(addButton.textContent).toBe('')
    expect(within(addButton).queryByText('Belanja')).not.toBeInTheDocument()
    expect(addButton.closest('a')).toBeNull()
    const productLink = tile.querySelector(
      'a[href="/products/01930000-0000-7000-8000-000000002011"]'
    )
    expect(productLink).not.toBeNull()
    expect(productLink?.contains(addButton)).toBe(false)
    expect(productLink?.contains(title)).toBe(true)

    assertNoSub12pxText(container)
    fireEvent.click(addButton)
    expect(onToggleShopping).toHaveBeenCalledWith(OFFER_EXACT_PACKSHOT_WITH_BBOX)
  })

  it('gives the compact row the same Card Title size as the image card', async () => {
    const Wrapper = await createWrapper()
    const offer = OFFER_EXACT_PACKSHOT_WITH_BBOX
    const { rerender } = render(
      <Wrapper>
        <OfferTile offer={offer} asOf="2026-12-01" cardMode="image" />
      </Wrapper>
    )
    const imageTitle = screen.getByTestId('offer-tile').querySelector('strong')
    expect(imageTitle).not.toBeNull()
    const imageTitleClass = imageTitle?.className ?? ''

    rerender(
      <Wrapper>
        <OfferTile offer={offer} asOf="2026-12-01" cardMode="compact" />
      </Wrapper>
    )
    const compactTitle = screen.getByTestId('offer-tile').querySelector('strong')
    expect(compactTitle).not.toBeNull()
    // One shared class: the product name must not shrink when the card view changes.
    expect(compactTitle?.className).toBe(imageTitleClass)
    expect(compactTitle).toHaveClass('text-[15.5px]', 'font-extrabold')
  })

  it('orders badge row chips: discount first, then Termurah, member tag and favorite', async () => {
    const Wrapper = await createWrapper()
    render(
      <Wrapper>
        <OfferTile
          offer={OFFER_MEMBER_DUAL}
          cardMode="compact"
          enabledPublicStoreCount={2}
          isCheapestAcrossStores
          watchKeyword="susu uht"
        />
      </Wrapper>
    )
    const discount = screen.getByText(/^-\d+%$/)
    const termurah = screen.getByText('Termurah')
    const member = screen.getByText('Member')
    const favorite = screen.getByTestId('offer-watch-keyword')
    const row = discount.parentElement as HTMLElement
    expect(termurah.parentElement).toBe(row)
    expect(member.parentElement).toBe(row)
    expect(favorite.parentElement).toBe(row)
    expect(
      discount.compareDocumentPosition(termurah) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(termurah.compareDocumentPosition(member) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(member.compareDocumentPosition(favorite) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('renders the keyword watch tag in image and compact variants with i18n copy and truncation', async () => {
    const Wrapper = await createWrapper()
    const { container, rerender } = render(
      <Wrapper>
        <OfferTile offer={OFFER_SANIA} watchKeyword="minyak goreng" />
      </Wrapper>
    )
    const imageTag = screen.getByTestId('offer-watch-keyword')
    expect(imageTag).toHaveTextContent('Favorit: minyak goreng')
    // The watch chip reuses the brochure card's fact chip verbatim (owner
    // refinement 2026-12-27): no berry — red is reserved for the price.
    expect(imageTag).toHaveClass(...FACT_CHIP_CLASS.split(' '), 'min-w-0', 'max-w-full')
    expect(imageTag).not.toHaveClass('bg-berry-soft', 'text-berry-deep')
    expect(imageTag.querySelector('svg')).toHaveClass('lucide-heart', 'h-3', 'w-3', 'shrink-0')
    expect(within(imageTag).getByText('Favorit: minyak goreng')).toHaveClass('min-w-0', 'truncate')
    assertNoSub12pxText(container)

    rerender(
      <Wrapper>
        <OfferTile
          offer={OFFER_SANIA}
          cardMode="compact"
          watchKeyword="minyak goreng kemasan pouch 2 liter"
        />
      </Wrapper>
    )
    expect(screen.getByTestId('offer-tile')).toHaveAttribute('data-card-mode', 'compact')
    expect(screen.getByTestId('offer-watch-keyword')).toHaveTextContent(
      'Favorit: minyak goreng kemasan pouch 2 liter'
    )
    expect(
      within(screen.getByTestId('offer-watch-keyword')).getByText(/minyak goreng/)
    ).toHaveClass('min-w-0', 'truncate')
    assertNoSub12pxText(container)

    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_SANIA} cardMode="compact" />
      </Wrapper>
    )
    expect(screen.queryByTestId('offer-watch-keyword')).not.toBeInTheDocument()

    const EnWrapper = await createWrapper('en')
    rerender(
      <EnWrapper>
        <OfferTile offer={OFFER_SANIA} cardMode="compact" watchKeyword="cooking oil" />
      </EnWrapper>
    )
    expect(screen.getByTestId('offer-watch-keyword')).toHaveTextContent('Watch: cooking oil')
  })

  it('renders the pressed add pill and keeps multi-buy, member and footer rules in compact mode', async () => {
    const Wrapper = await createWrapper()
    const onToggleShopping = vi.fn()

    const { container, rerender } = render(
      <Wrapper>
        <OfferTile
          offer={OFFER_SANIA}
          cardMode="compact"
          inShopping
          onToggleShopping={onToggleShopping}
        />
      </Wrapper>
    )
    const pressed = screen.getByRole('button', { name: 'Di Belanja' })
    expect(pressed).toHaveAttribute('aria-pressed', 'true')
    expect(pressed).toHaveClass(
      'a1-berry-cta',
      'border-a1-wash-on-dark-strong',
      'text-white',
      'h-11',
      'w-11',
      'min-h-[44px]',
      'min-w-[44px]'
    )
    expect(pressed).not.toHaveClass('bg-berry')
    expect(pressed.querySelector('svg.lucide-check')).not.toBeNull()
    expect(pressed.querySelector('svg.lucide-check')).toHaveClass('h-5', 'w-5')
    expect(pressed.querySelector('svg.lucide-check')).not.toHaveClass('text-a1-gold-hi')
    expect(pressed.textContent).toBe('')
    expect(within(pressed).queryByText('Di Belanja')).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <OfferTile
          offer={OFFER_MULTI_BUY}
          cardMode="compact"
          enabledPublicStoreCount={2}
          isCheapestAcrossStores
        />
      </Wrapper>
    )
    expect(screen.getByText('Beli 2')).toBeInTheDocument()
    // `Beli N` wears the brochure card's fact chip, same as the watch chip.
    expect(screen.getByText('Beli 2')).toHaveClass(...FACT_CHIP_CLASS.split(' '))
    expect(screen.getByText('Beli 2')).not.toHaveClass('bg-berry-soft', 'text-berry-deep')
    // Store identity floats on the right side of the compact row, outside the
    // product link, stacked under the add button.
    const aside = screen.getByTestId('offer-tile-aside')
    expect(aside).toHaveClass('items-end', 'self-stretch')
    const storeBadge = within(aside).getByText('Superindo')
    const storeBadgeRoot = storeBadge.parentElement as HTMLElement
    expect(storeBadgeRoot).toHaveClass('flex', 'max-w-[96px]')
    expect(storeBadge.closest('a')).toBeNull()
    // Termurah moved into the shared badge row under the price, directly after
    // the discount chip (never in the compact right-side aside).
    expect(within(aside).queryByText('Termurah')).not.toBeInTheDocument()
    const termurah = screen.getByText('Termurah')
    expect(termurah.closest('a')).not.toBeNull()
    expect(screen.queryByRole('img')).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <OfferTile
          offer={OFFER_ILLUSTRATIVE_WITH_BBOX}
          cardMode="compact"
          enabledPublicStoreCount={2}
          showStoreFooter={false}
        />
      </Wrapper>
    )
    // Compact rows stay image-less and never render the illustrative photo badge
    // (the badge is retired from OfferTile in both card modes).
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByTestId('illustrative-photo-badge')).not.toBeInTheDocument()
    expect(screen.queryByText('Superindo')).not.toBeInTheDocument()
    expect(screen.queryByText('Termurah')).not.toBeInTheDocument()
    expect(screen.queryByTestId('offer-tile-aside')).not.toBeInTheDocument()
    assertNoSub12pxText(container)
  })

  it('reads the device preference, honors a prop override, and keeps the image card intact', async () => {
    const Wrapper = await createWrapper()
    setCardMode('compact')

    const { container, rerender } = render(
      <Wrapper>
        <OfferTile offer={OFFER_LONG} asOf="2026-12-01" />
      </Wrapper>
    )
    expect(window.localStorage.getItem(CARD_MODE_STORAGE_KEY)).toBe('compact')
    expect(screen.getByTestId('offer-tile')).toHaveAttribute('data-card-mode', 'compact')
    expect(screen.getByText('Rp 35.500').parentElement).toHaveClass('text-[22px]')
    const compactExpiry = screen.getByTestId('expiry-badge')
    expect(compactExpiry).toHaveTextContent('3 hari')
    expect(compactExpiry).toHaveClass('text-xs', 'bg-a1-gold-wash-13', 'text-gold-ink', 'font-bold')
    assertNoSub12pxText(container)

    // Explicit prop override beats the stored preference.
    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_LONG} asOf="2026-12-01" cardMode="image" />
      </Wrapper>
    )
    const imageTile = screen.getByTestId('offer-tile')
    expect(imageTile).not.toHaveAttribute('data-card-mode')
    expect(imageTile).toHaveClass('a1-card', 'rounded-[20px]')
    // The image card keeps its media block (Package placeholder here: no packshot).
    expect(imageTile.querySelector('svg.lucide-package')).not.toBeNull()
    expect(screen.getByText('Rp 35.500').parentElement).toHaveClass('text-[22px]')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    const imageExpiry = within(imageTile).getByTestId('expiry-badge')
    expect(imageExpiry).toHaveTextContent('3 hari')
    expect(within(imageTile).getAllByTestId('expiry-badge')).toHaveLength(1)
    // Image cards keep the expiry badge in the badge row under the price
    // (owner refinement 2026-12-27); the media carries no expiry overlay.
    expect(imageExpiry).toHaveClass('bg-a1-gold-wash-13', 'font-bold', 'text-gold-ink')
    expect(imageExpiry.parentElement).toHaveClass('flex', 'flex-wrap', 'items-center', 'mt-[7px]')
    const media = imageTile.querySelector('a')?.firstElementChild
    expect(media?.contains(imageExpiry)).toBe(false)
  })

  it('renders short English expiry copy without Sisa or days left', async () => {
    const Wrapper = await createWrapper('en')
    const { rerender } = render(
      <Wrapper>
        <OfferTile offer={OFFER_SANIA} asOf="2026-12-01" cardMode="compact" />
      </Wrapper>
    )
    expect(screen.getByTestId('expiry-badge')).toHaveTextContent('3 days')
    expect(screen.queryByText(/Sisa|days left/)).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_SANIA} asOf="2026-12-03" cardMode="compact" />
      </Wrapper>
    )
    expect(screen.getByTestId('expiry-badge')).toHaveTextContent('Tomorrow')

    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_SANIA} asOf="2026-12-04" cardMode="compact" />
      </Wrapper>
    )
    expect(screen.getByTestId('expiry-badge')).toHaveTextContent('Today')
    expect(screen.queryByText(/Sisa|days left|Ends today/)).not.toBeInTheDocument()
  })

  it('keeps muted styling and optional action absence in compact mode', async () => {
    const Wrapper = await createWrapper()
    render(
      <Wrapper>
        <OfferTile offer={OFFER_SANIA} cardMode="compact" muted className="custom-row" />
      </Wrapper>
    )
    const tile = screen.getByTestId('offer-tile')
    expect(tile).toHaveClass('bg-surface-2', 'custom-row')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
