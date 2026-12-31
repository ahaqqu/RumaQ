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
import { makeOffer } from '../fixtures/catalog-fixture-data'
import { createI18nInstance } from '../i18n'
import { CARD_MODE_STORAGE_KEY, setCardMode } from '../lib/card-mode'
import { createWebQueryClient } from '../lib/public-queries'
import { createAppRouter } from '../router'
import { assertNoSub12pxText } from '../test-assertions'
import { CompactOfferContent, storeChipLabel } from './CompactOfferParts'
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

  it('renders an image-less Favorit-style row with inline size, right price column and swipe add action', async () => {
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
    const sizeLabel = screen.getByText(/2 L/)
    expect(sizeLabel).toHaveClass('whitespace-nowrap')
    const titleRow = sizeLabel.parentElement as HTMLElement
    expect(titleRow).toHaveClass('flex', 'flex-wrap', 'items-baseline')
    expect(titleRow.contains(title)).toBe(true)
    const promoPrice = screen.getByText('Rp 34.900')
    expect(promoPrice).toHaveClass('sr-only')
    expect(promoPrice.parentElement).toHaveClass(
      'text-lg',
      'font-extrabold',
      'leading-none',
      'text-berry-deep'
    )
    const referencePrice = screen.getAllByText('Rp 48.900')[0]
    const referencePriceEl = referencePrice.closest('s')
    expect(referencePriceEl).not.toBeNull()
    expect(referencePriceEl).toHaveClass('text-xs')
    const discount = screen.getByText('-29%')
    expect(discount).toHaveClass('bg-gold-soft', 'text-xs')
    expect(discount.parentElement).toHaveClass(
      'w-[88px]',
      'shrink-0',
      'flex-col',
      'items-end',
      'self-stretch'
    )
    // Same expiry badge as the brochure card (owner refinement 2026-12-27).
    expect(screen.getByText('3 hari')).toHaveClass(
      'text-xs',
      'border-a1-gold-line-mid',
      'bg-a1-gold-wash-13',
      'text-gold-ink',
      'font-bold'
    )

    // The add-to-Shopping action lives in a left-swipe tray, mirroring Belanja
    // delete; the tray is off-canvas until the row is swiped or the action focused.
    const addButton = screen.getByRole('button', { name: 'Tambah ke Belanja' })
    expect(addButton).toHaveAttribute('aria-pressed', 'false')
    expect(addButton).toHaveClass(
      'min-h-[44px]',
      'flex-1',
      'flex-col',
      'bg-gold-soft',
      'text-gold-ink',
      'hover:bg-gold-soft-hover'
    )
    // Add-to-Shopping is not destructive: no berry/red paint and no
    // semi-transparent hover wash over the row behind it.
    expect(addButton).not.toHaveClass('bg-berry-soft', 'text-berry-deep')
    expect(addButton.className).not.toMatch(/hover:bg-\S+\/\d+/)
    expect(addButton.querySelector('svg.lucide-shopping-basket')).not.toBeNull()
    expect(addButton.querySelector('svg.lucide-shopping-basket')).toHaveClass('h-4', 'w-4')
    expect(addButton).toHaveTextContent('Belanja')
    const tray = addButton.closest('[data-swipe-actions]') as HTMLElement | null
    expect(tray).not.toBeNull()
    expect(tray).toHaveAttribute('role', 'group')
    expect(tray).toHaveAttribute('aria-label', 'Aksi kartu promo')
    expect(tray).toHaveStyle({ width: '90px' })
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

  it('moves discount under the price and orders left chips store, member, then Termurah last', async () => {
    const Wrapper = await createWrapper()
    render(
      <Wrapper>
        <OfferTile
          offer={OFFER_MEMBER_DUAL}
          cardMode="compact"
          enabledPublicStoreCount={2}
          isCheapestAcrossStores
        />
      </Wrapper>
    )
    const discount = screen.getByText(/^-\d+%$/)
    const termurah = screen.getByText('Termurah')
    const member = screen.getByText('Member')
    const storeChip = screen.getByText('Super Indo').parentElement as HTMLElement
    const row = termurah.parentElement as HTMLElement
    expect(row).toHaveClass('flex', 'flex-wrap')
    expect(termurah.parentElement).toBe(row)
    expect(member.parentElement).toBe(row)
    expect(storeChip.parentElement).toBe(row)
    expect(row.contains(discount)).toBe(false)
    expect(discount.parentElement).toHaveClass(
      'w-[88px]',
      'shrink-0',
      'flex-col',
      'items-end',
      'self-stretch'
    )
    expect(
      storeChip.compareDocumentPosition(member) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(member.compareDocumentPosition(termurah) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('renders the pressed swipe action and keeps multi-buy, member and footer rules in compact mode', async () => {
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
      'min-h-[44px]',
      'flex-1',
      'flex-col',
      'bg-emerald-soft',
      'text-emerald-ink',
      'hover:bg-emerald-soft-hover'
    )
    expect(pressed.className).not.toMatch(/hover:bg-\S+\/\d+/)
    expect(pressed.querySelector('svg.lucide-check')).not.toBeNull()
    expect(pressed.querySelector('svg.lucide-check')).toHaveClass('h-4', 'w-4')
    expect(pressed).toHaveTextContent('Di Belanja')
    expect(pressed.closest('a')).toBeNull()
    expect(screen.getByRole('group', { name: 'Aksi kartu promo' })).toContainElement(pressed)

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
    // Store identity is now a Favorit-style chip in the left fact row inside
    // the product link, with Termurah last.
    const storeBadge = screen.getByText('Super Indo')
    const storeBadgeRoot = storeBadge.parentElement as HTMLElement
    expect(storeBadgeRoot).toHaveClass(
      'max-w-full',
      'gap-1',
      'px-1.5',
      'py-0.5',
      'rounded-full',
      'border-a1-gold-line-mid',
      'bg-surface-2'
    )
    expect(storeBadge.closest('a')).not.toBeNull()
    expect(screen.queryByTestId('offer-tile-aside')).not.toBeInTheDocument()
    const termurah = screen.getByText('Termurah')
    expect(termurah.closest('a')).not.toBeNull()
    expect(termurah.parentElement).toBe(storeBadgeRoot.parentElement)
    expect(
      storeBadgeRoot.compareDocumentPosition(termurah) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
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
    expect(screen.queryByText('Super Indo')).not.toBeInTheDocument()
    expect(screen.queryByText('Termurah')).not.toBeInTheDocument()
    expect(screen.queryByTestId('offer-tile-aside')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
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
    expect(screen.getByText('Rp 35.500').parentElement).toHaveClass(
      'text-lg',
      'font-extrabold',
      'leading-none',
      'text-berry-deep'
    )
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

  it('keeps condition chips in the left fact row, never in the 88px aside', async () => {
    const Wrapper = await createWrapper()
    const { container } = render(
      <Wrapper>
        <OfferTile
          offer={OFFER_MULTI_BUY}
          asOf="2026-12-01"
          cardMode="compact"
          enabledPublicStoreCount={2}
          isCheapestAcrossStores
        />
      </Wrapper>
    )
    const storeChip = screen.getByText('Super Indo').parentElement as HTMLElement
    const beli = screen.getByText('Beli 2')
    const expiry = screen.getByTestId('expiry-badge')
    const termurah = screen.getByText('Termurah')
    const row = termurah.parentElement as HTMLElement
    expect(row).toHaveClass('flex', 'flex-wrap')
    expect(row.contains(beli)).toBe(true)

    const priceRoot = screen.getByText('Rp 30.000').parentElement as HTMLElement
    expect(priceRoot).toHaveClass('text-lg', 'text-berry-deep')
    const aside = priceRoot.parentElement?.parentElement as HTMLElement
    expect(aside).toHaveClass('w-[88px]')
    expect(aside.contains(beli)).toBe(false)

    expect(screen.queryByTestId('offer-per-unit')).not.toBeInTheDocument()
    expect(storeChip.compareDocumentPosition(beli) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(beli.compareDocumentPosition(expiry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(expiry.compareDocumentPosition(termurah) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    assertNoSub12pxText(container)
  })

  it('shows Khusus member → Beli N → Maks N together for non-members in compact mode', async () => {
    const Wrapper = await createWrapper()
    const offer = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001066',
      productId: '01930000-0000-7000-8000-000000002066',
      memberRequired: true,
      multiBuyQuantity: 2,
      multiBuyTotal: true,
      quantityLimit: 4,
      prices: [{ basis: 'member', amount: '36990' }],
      referenceBasis: null,
      referenceAmount: null,
    })
    window.localStorage.setItem('rumaq:is-member', 'false')
    const { container } = render(
      <Wrapper>
        <OfferTile offer={offer} asOf="2026-12-01" cardMode="compact" />
      </Wrapper>
    )
    const memberOnly = screen.getByText('Khusus member')
    const beli = screen.getByText('Beli 2')
    const limit = screen.getByText('Maks 4')
    const expiry = screen.getByTestId('expiry-badge')
    expect(screen.queryByTestId('offer-per-unit')).not.toBeInTheDocument()
    expect(memberOnly.compareDocumentPosition(beli) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(beli.compareDocumentPosition(limit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(limit.compareDocumentPosition(expiry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // The limit chip is the one shared card contract — no surface opt-out
    // (owner decision 2026-12-30), short copy without dot or unit.
    expect(limit).not.toHaveTextContent('pcs')
    assertNoSub12pxText(container)
  })

  it('shows Maks N on compact rows without any opt-in, even for unreachable bundles', async () => {
    const Wrapper = await createWrapper()
    const unreachable = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001067',
      productId: '01930000-0000-7000-8000-000000002067',
      multiBuyQuantity: 5,
      multiBuyTotal: true,
      quantityLimit: 4,
      prices: [{ basis: 'shelf', amount: '15000' }],
      referenceBasis: null,
      referenceAmount: null,
    })
    const { container } = render(
      <Wrapper>
        <CompactOfferContent
          offer={unreachable}
          title={<span>Indomie Mi Instan Kuah Spesial</span>}
          locale="id"
          asOf="2026-12-01"
          showStore={false}
        />
      </Wrapper>
    )
    const beli = screen.getByText('Beli 5')
    const limit = screen.getByText('Maks 4')
    const expiry = screen.getByTestId('expiry-badge')
    expect(screen.queryByTestId('offer-per-unit')).not.toBeInTheDocument()
    expect(beli.compareDocumentPosition(limit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(limit.compareDocumentPosition(expiry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    assertNoSub12pxText(container)
  })

  it('shows PWP instead of Maks N on compact PWP rows', async () => {
    const Wrapper = await createWrapper()
    const pwpOffer = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001069',
      productId: '01930000-0000-7000-8000-000000002069',
      quantityLimit: 14,
      pwpMinSpendIdr: 120000,
    })
    const { container } = render(
      <Wrapper>
        <OfferTile offer={pwpOffer} asOf="2026-12-01" cardMode="compact" />
      </Wrapper>
    )
    expect(screen.getByText('PWP')).toBeInTheDocument()
    expect(screen.queryByText('Maks 14')).not.toBeInTheDocument()
    assertNoSub12pxText(container)
  })

  it('renders Min beli N for per-unit promos in compact rows', async () => {
    const Wrapper = await createWrapper()
    const minBuy = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001068',
      productId: '01930000-0000-7000-8000-000000002068',
      multiBuyQuantity: 2,
      multiBuyTotal: false,
      prices: [{ basis: 'shelf', amount: '15000' }],
      referenceBasis: null,
      referenceAmount: null,
    })
    const { container } = render(
      <Wrapper>
        <OfferTile offer={minBuy} asOf="2026-12-01" cardMode="compact" />
      </Wrapper>
    )
    expect(screen.getByText('Min beli 2')).toBeInTheDocument()
    expect(screen.queryByText('Beli 2')).not.toBeInTheDocument()
    expect(screen.queryByTestId('offer-per-unit')).not.toBeInTheDocument()
    assertNoSub12pxText(container)
  })

  it('renders store chips with the shared short retailer label, never a truncated or branch label', async () => {
    const Wrapper = await createWrapper()
    const verboseBranch = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001299',
      productId: OFFER_SANIA.product.id,
      storeName: 'Superindo (Jabodetabek-Palembang)',
      retailerName: 'Superindo',
      retailerSlug: 'superindo',
    })
    const { unmount } = render(
      <Wrapper>
        <OfferTile
          offer={verboseBranch}
          asOf="2026-12-01"
          cardMode="compact"
          enabledPublicStoreCount={2}
        />
      </Wrapper>
    )
    const chipLabel = screen.getByText('Super Indo')
    expect(chipLabel).toBeInTheDocument()
    expect(chipLabel).toHaveClass('whitespace-nowrap')
    expect(chipLabel).not.toHaveClass('truncate')
    expect(screen.queryByText('Super Indo…')).not.toBeInTheDocument()
    expect(screen.queryByText('Superindo (Jabodetabek-Palembang)')).not.toBeInTheDocument()
    unmount()

    // Branch text on storeName never reaches the chip when retailerName exists.
    const branchOnlyStore = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001298',
      productId: OFFER_SANIA.product.id,
      storeName: 'Superindo Surabaya',
      retailerName: 'Superindo',
      retailerSlug: 'superindo',
    })
    const second = render(
      <Wrapper>
        <OfferTile
          offer={branchOnlyStore}
          asOf="2026-12-01"
          cardMode="compact"
          enabledPublicStoreCount={2}
        />
      </Wrapper>
    )
    expect(screen.getByText('Super Indo')).toBeInTheDocument()
    expect(screen.queryByText('Superindo Surabaya')).not.toBeInTheDocument()
    second.unmount()

    // Missing retailerName falls back to a retailer-only label: slug prefix or
    // explicit parenthetical/separator location suffixes stripped from storeName.
    expect(storeChipLabel({ storeName: 'Superindo (Jabodetabek-Palembang)' })).toBe('Superindo')
    expect(storeChipLabel({ storeName: 'Superindo - Jakarta' })).toBe('Superindo')
    expect(storeChipLabel({ storeName: 'Superindo – Jakarta' })).toBe('Superindo')
    expect(storeChipLabel({ storeName: 'Superindo — Jakarta' })).toBe('Superindo')
    expect(storeChipLabel({ storeName: 'Superindo · Jakarta' })).toBe('Superindo')
    expect(storeChipLabel({ storeName: 'Superindo, Jakarta' })).toBe('Superindo')
    expect(storeChipLabel({ storeName: 'Hijrahfood Meatshop (Jabodetabek & Bandung)' })).toBe(
      'Hijrahfood Meatshop'
    )
    expect(storeChipLabel({ storeName: 'Hijrahfood Meatshop' })).toBe('Hijrahfood Meatshop')
    expect(storeChipLabel({ storeName: 'Super Indo' })).toBe('Super Indo')
    // A bare space-separated suffix cannot be told apart from a legitimate
    // multi-word retailer name without a slug, so every word is kept.
    expect(storeChipLabel({ storeName: 'Superindo Surabaya' })).toBe('Superindo Surabaya')
    expect(storeChipLabel({ storeName: 'Indomaret' })).toBe('Indomaret')
    // Slug present: match the storeName prefix (including multi-word slug) or humanize.
    expect(storeChipLabel({ storeName: 'Superindo Surabaya', retailerSlug: 'superindo' })).toBe(
      'Superindo'
    )
    expect(storeChipLabel({ storeName: 'Superindo, Jakarta', retailerSlug: 'superindo' })).toBe(
      'Superindo'
    )
    expect(storeChipLabel({ storeName: 'Super Indo Surabaya', retailerSlug: 'super-indo' })).toBe(
      'Super Indo'
    )
    expect(storeChipLabel({ storeName: 'Super Indo Surabaya', retailerSlug: 'superindo' })).toBe(
      'Super Indo'
    )
    expect(storeChipLabel({ storeName: 'Any Branch', retailerSlug: 'super-indo' })).toBe(
      'Super Indo'
    )
    expect(
      storeChipLabel({
        storeName: 'Superindo - Jakarta',
        retailerName: null,
        retailerSlug: 'superindo',
      })
    ).toBe('Superindo')
    expect(storeChipLabel({ retailerName: '  Superindo  ', storeName: 'Lain' })).toBe('Superindo')
    expect(storeChipLabel({})).toBe('')
  })
})
