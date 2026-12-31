import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { makeOffer } from '../fixtures/catalog-fixture-data'
import {
  FIXTURE_REGION_JKT_ID,
  FIXTURE_REGION_SBY_ID,
  OFFER_EXACT_PACKSHOT_WITH_BBOX,
  OFFER_ILLUSTRATIVE_WITH_BBOX,
  OFFER_MEMBER_DUAL,
  OFFER_MEMBER_ONLY,
  OFFER_MISSING_IMAGE,
  OFFER_LONG,
  OFFER_MULTI_BUY,
  OFFER_NO_REFERENCE,
  OFFER_NULL_CATEGORY,
  OFFER_SANIA,
  OFFER_TILE_ONLY,
  OFFER_TILE_WITH_ILLUSTRATIVE,
} from '../fixtures/catalog-fixtures'
import { createI18nInstance } from '../i18n'
import { GUEST_STORE_KEY, readGuestStoreSafe } from '../lib/guest-contract'
import { createWebQueryClient } from '../lib/public-queries'
import { SESSION_HINT_COOKIE_NAME, clearSignedInHint, setSignedInHint } from '../lib/session-hint'
import { createAppRouter } from '../router'
import { assertNoSub12pxText } from '../test-assertions'
import { AppShell, isA1DarkRoute } from './AppShell'
import { AppShellProvider, readExplicitUrlLocale, useAppShell } from './AppShellContext'
import { BrochureCropPreview, computePaddedCropBox } from './BrochureCropPreview'
import { ConditionBadges } from './ConditionBadges'
import { FACT_CHIP_CLASS } from './fact-chip'
import { ModalDialog } from './ModalDialog'
import { OfferTile } from './OfferTile'
import { PriceDisplay } from './PriceDisplay'
import { PromosCta } from './PromosCta'
import { QilaDecoration } from './QilaDecoration'
import { StatePanel, StatusBanner } from './StatePanel'

function renderWithRouter(uiPath = '/') {
  const queryClient = createWebQueryClient()
  const i18n = createI18nInstance('id')
  const history = createMemoryHistory({ initialEntries: [uiPath] })
  const router = createAppRouter({ queryClient, history })
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <RouterProvider router={router} />
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
}

async function createRouterWrapper(locale: 'id' | 'en' = 'id') {
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: ['/'] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance(locale)

  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <AppShellProvider initialLocale={locale}>
            <RouterContextProvider router={router}>{children}</RouterContextProvider>
          </AppShellProvider>
        </I18nextProvider>
      </QueryClientProvider>
    )
  }
}

function seedStoredLocale(locale: 'id' | 'en', retailerRegionId: string | null = null) {
  window.localStorage.setItem(
    GUEST_STORE_KEY,
    JSON.stringify({
      schemaVersion: 1,
      locale,
      retailerRegionId,
      watchlistItems: [],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    })
  )
}

describe('shared UI primitives', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.clear()
    window.sessionStorage.clear()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    clearSignedInHint()
  })

  it('PriceDisplay renders formatted IDR and never renders Rp0 for null', () => {
    const { rerender } = render(<PriceDisplay amount="34900" locale="id" />)
    expect(screen.getByText('Rp 34.900')).toBeInTheDocument()

    rerender(<PriceDisplay amount={null} locale="id" />)
    expect(screen.getByText('Harga tidak tersedia')).toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0/)).not.toBeInTheDocument()
  })

  it('ConditionBadges separates regular and member prices, formats multi-buy & limits, and omits discounts without reference', () => {
    const { container, rerender } = render(
      <ConditionBadges
        prices={OFFER_MEMBER_DUAL.prices}
        memberRequired={OFFER_MEMBER_DUAL.memberRequired}
        multiBuyQuantity={OFFER_MEMBER_DUAL.multiBuyQuantity}
        multiBuyTotal={OFFER_MEMBER_DUAL.multiBuyTotal}
        quantityLimit={OFFER_MEMBER_DUAL.quantityLimit}
        referenceBasis={OFFER_MEMBER_DUAL.referenceBasis}
        referenceAmount={OFFER_MEMBER_DUAL.referenceAmount}
        locale="id"
      />
    )
    expect(screen.getByText('Harga umum')).toBeInTheDocument()
    expect(screen.getByText('Harga member')).toBeInTheDocument()
    // #1317: the printed-basis note is retired from every public surface.
    expect(screen.queryByText('Harga tertera di brosur')).not.toBeInTheDocument()

    rerender(
      <ConditionBadges
        prices={OFFER_MEMBER_ONLY.prices}
        memberRequired={OFFER_MEMBER_ONLY.memberRequired}
        multiBuyQuantity={OFFER_MEMBER_ONLY.multiBuyQuantity}
        multiBuyTotal={OFFER_MEMBER_ONLY.multiBuyTotal}
        quantityLimit={OFFER_MEMBER_ONLY.quantityLimit}
        referenceBasis={OFFER_MEMBER_ONLY.referenceBasis}
        referenceAmount={OFFER_MEMBER_ONLY.referenceAmount}
        locale="id"
      />
    )
    expect(screen.getByText('Khusus member')).toBeInTheDocument()

    rerender(
      <ConditionBadges
        prices={OFFER_MULTI_BUY.prices}
        memberRequired={OFFER_MULTI_BUY.memberRequired}
        multiBuyQuantity={OFFER_MULTI_BUY.multiBuyQuantity}
        multiBuyTotal={OFFER_MULTI_BUY.multiBuyTotal}
        quantityLimit={OFFER_MULTI_BUY.quantityLimit}
        referenceBasis={OFFER_MULTI_BUY.referenceBasis}
        referenceAmount={OFFER_MULTI_BUY.referenceAmount}
        locale="id"
      />
    )
    expect(screen.getByText('Beli 2 · Rp 30.000')).toBeInTheDocument()
    expect(screen.queryByText(/\/barang/)).not.toBeInTheDocument()

    rerender(
      <ConditionBadges
        prices={OFFER_NO_REFERENCE.prices}
        memberRequired={OFFER_NO_REFERENCE.memberRequired}
        multiBuyQuantity={OFFER_NO_REFERENCE.multiBuyQuantity}
        multiBuyTotal={OFFER_NO_REFERENCE.multiBuyTotal}
        quantityLimit={OFFER_NO_REFERENCE.quantityLimit}
        referenceBasis={OFFER_NO_REFERENCE.referenceBasis}
        referenceAmount={OFFER_NO_REFERENCE.referenceAmount}
        locale="id"
      />
    )
    expect(container.querySelector('s')).toBeNull()
    expect(screen.queryByText(/-\d+%/)).not.toBeInTheDocument()
  })

  it('ConditionBadges uses Belanja fact chips in member → Beli N → PWP/Maks order (id/en)', () => {
    const factChipClasses = FACT_CHIP_CLASS.split(' ')
    const { rerender, unmount: unmountId } = render(
      <ConditionBadges
        prices={[{ basis: 'shelf', amount: '30000' }]}
        memberRequired
        multiBuyQuantity={2}
        multiBuyTotal
        quantityLimit={4}
        pwpMinSpendIdr={null}
        locale="id"
      />
    )
    const member = screen.getByText('Khusus member')
    const multiBuy = screen.getByText('Beli 2 · Rp 30.000')
    const multiBuyChip = multiBuy
    const limit = screen.getByText('Maks 4 barang')
    expect(member).toHaveClass(...factChipClasses)
    expect(multiBuyChip).toHaveClass(...factChipClasses)
    expect(limit).toHaveClass(...factChipClasses)
    expect(screen.queryByText(/\/barang/)).not.toBeInTheDocument()
    expect(
      member.compareDocumentPosition(multiBuyChip) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      multiBuyChip.compareDocumentPosition(limit) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(screen.queryByText(/pcs/i)).not.toBeInTheDocument()

    rerender(
      <ConditionBadges
        prices={[{ basis: 'shelf', amount: '30000' }]}
        memberRequired
        multiBuyQuantity={2}
        multiBuyTotal
        quantityLimit={2}
        pwpMinSpendIdr={75000}
        locale="id"
      />
    )
    const memberPwp = screen.getByText('Khusus member')
    const multiBuyPwp = screen.getByText('Beli 2 · Rp 30.000')
    const pwpBadge = screen.getByTestId('pwp-badge')
    expect(pwpBadge).toHaveClass(...factChipClasses)
    expect(pwpBadge).toHaveTextContent('Tebus Murah (PWP) · Min belanja Rp 75.000 · Maks 2 barang')
    expect(
      memberPwp.compareDocumentPosition(multiBuyPwp) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      multiBuyPwp.compareDocumentPosition(pwpBadge) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(screen.queryByText('Maks 2 barang')).not.toBeInTheDocument()
    unmountId()

    const enI18n = createI18nInstance('en')
    const { unmount } = render(
      <I18nextProvider i18n={enI18n}>
        <ConditionBadges
          prices={[{ basis: 'shelf', amount: '30000' }]}
          memberRequired={false}
          multiBuyQuantity={2}
          multiBuyTotal
          quantityLimit={2}
          pwpMinSpendIdr={75000}
          locale="en"
        />
      </I18nextProvider>
    )
    const enPwpBadge = screen.getByTestId('pwp-badge')
    expect(enPwpBadge).toHaveClass(...factChipClasses)
    expect(enPwpBadge).toHaveTextContent(
      'Purchase w/ Purchase (PWP) · Min spend Rp 75,000 · Max 2 items'
    )
    expect(screen.queryByText(/\/ea/)).not.toBeInTheDocument()
    expect(enPwpBadge).not.toHaveTextContent('pcs')
    unmount()
  })

  it('OfferTile enforces truth claims, missing-image fallback, null-category omission, and action triggers', async () => {
    const Wrapper = await createRouterWrapper()
    const onToggleShopping = vi.fn()

    const { container, rerender } = render(
      <Wrapper>
        <OfferTile
          offer={OFFER_SANIA}
          enabledPublicStoreCount={1}
          isCheapestAcrossStores
          onToggleShopping={onToggleShopping}
        />
      </Wrapper>
    )

    expect(screen.getByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    expect(screen.queryByText('Super Indo')).not.toBeInTheDocument()
    expect(screen.queryByText(/Termurah/)).not.toBeInTheDocument()
    // Quantity-limit detail left the tile (issue #1000); it lives on the product page.
    expect(screen.queryByText('Maks 2 barang')).not.toBeInTheDocument()

    // The add-to-Belanja control is a quiet icon-only porcelain secondary
    // button: espresso ShoppingBasket on `.a1-card-add` (owner refinement
    // 2026-12-27), accessible name matching the product page (#1003), and no
    // visible label text. Over the media it is drawn as a 32px slab so the
    // image stays readable, inside an unchanged 44×44 hit box provided by a
    // transparent `::after` (30px padding box + 2×7px inset = 44px).
    const addButton = screen.getByRole('button', { name: 'Tambah ke Belanja' })
    expect(addButton).toHaveAttribute('aria-pressed', 'false')
    expect(addButton).toHaveClass(
      'h-8',
      'w-8',
      'after:absolute',
      'after:-inset-[7px]',
      'shrink-0',
      'a1-card-add',
      'text-a1-espresso'
    )
    expect(addButton).not.toHaveClass('h-11', 'min-h-[44px]', 'a1-gold-cta', 'after:-inset-1.5')
    expect(addButton).not.toHaveClass('border-transparent')
    expect(addButton.querySelector('svg.lucide-shopping-basket')).not.toBeNull()
    expect(addButton.querySelector('svg.lucide-shopping-basket')).toHaveClass('h-5', 'w-5')
    expect(addButton.querySelector('svg.lucide-shopping-basket')).not.toHaveClass('text-gold')
    expect(addButton.textContent).toBe('')
    expect(within(addButton).queryByText('Belanja')).not.toBeInTheDocument()
    expect(within(addButton).queryByText('+ Belanja')).not.toBeInTheDocument()
    expect(screen.getByTestId('offer-tile')).toHaveClass('a1-card', 'rounded-[20px]')
    assertNoSub12pxText(container)
    fireEvent.click(addButton)
    expect(onToggleShopping).toHaveBeenCalledWith(OFFER_SANIA)

    // Pressed state: white Check on the berry selected state, announced via aria-pressed.
    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_SANIA} inShopping onToggleShopping={onToggleShopping} />
      </Wrapper>
    )
    const pressedButton = screen.getByRole('button', { name: 'Di Belanja' })
    expect(pressedButton).toHaveAttribute('aria-pressed', 'true')
    expect(pressedButton).toHaveClass(
      'a1-berry-cta',
      'border-a1-wash-on-dark-strong',
      'text-white',
      'h-8',
      'w-8',
      'after:absolute',
      'after:-inset-[7px]'
    )
    expect(pressedButton).not.toHaveClass('bg-berry')
    expect(pressedButton.querySelector('svg.lucide-check')).not.toBeNull()
    expect(pressedButton.querySelector('svg.lucide-check')).toHaveClass('h-5', 'w-5')
    expect(pressedButton.querySelector('svg.lucide-check')).not.toHaveClass('text-a1-gold-hi')
    expect(pressedButton.textContent).toBe('')
    expect(within(pressedButton).queryByText('Di Belanja')).not.toBeInTheDocument()
    assertNoSub12pxText(container)

    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_MISSING_IMAGE} enabledPublicStoreCount={2} isCheapestAcrossStores />
      </Wrapper>
    )
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    const twoStoreTile = screen.getByTestId('offer-tile')
    const twoStoreMedia = twoStoreTile.querySelector('a')?.firstElementChild as HTMLElement
    const storeBadge = screen.getByText('Super Indo')
    const storeBadgeRoot = storeBadge.parentElement as HTMLElement
    // Two or more stores: the store badge is the top-left media overlay.
    expect(storeBadgeRoot).toHaveClass('absolute', 'left-2', 'top-2', 'rounded-full')
    expect(twoStoreMedia.contains(storeBadgeRoot)).toBe(true)
    expect(screen.getByText('Termurah')).toBeInTheDocument()
    expect(twoStoreMedia.contains(screen.getByText('Termurah'))).toBe(false)
    expect(twoStoreTile).toBeInTheDocument()

    // The footer can be suppressed when the surrounding surface already names the store.
    rerender(
      <Wrapper>
        <OfferTile
          offer={OFFER_SANIA}
          enabledPublicStoreCount={2}
          isCheapestAcrossStores
          showStoreFooter={false}
        />
      </Wrapper>
    )
    expect(screen.queryByText('Super Indo')).not.toBeInTheDocument()
    expect(screen.queryByText('Termurah')).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_NULL_CATEGORY} />
      </Wrapper>
    )
    expect(screen.queryByText('null')).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <OfferTile offer={{ ...OFFER_SANIA, pwpMinSpendIdr: 75000, quantityLimit: 14 }} />
      </Wrapper>
    )
    expect(screen.queryByTestId('pwp-badge')).not.toBeInTheDocument()
    expect(screen.getByText('PWP')).toBeInTheDocument()
    expect(screen.queryByText('Maks 14')).not.toBeInTheDocument()
    expect(screen.queryByText('Maks 14 barang')).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <OfferTile offer={{ ...OFFER_SANIA, pwpMinSpendIdr: 0, quantityLimit: 14 }} />
      </Wrapper>
    )
    expect(screen.getByText('PWP')).toBeInTheDocument()
    expect(screen.queryByText('Maks 14')).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <ConditionBadges
          prices={[{ basis: 'shelf', amount: '34900' }]}
          memberRequired={false}
          multiBuyQuantity={null}
          multiBuyTotal={null}
          quantityLimit={2}
          pwpMinSpendIdr={75000}
          locale="id"
        />
      </Wrapper>
    )
    expect(screen.queryByText('Maks 2 barang')).not.toBeInTheDocument()
    expect(screen.getByTestId('pwp-badge')).toHaveTextContent(
      'Tebus Murah (PWP) · Min belanja Rp 75.000 · Maks 2 barang'
    )

    rerender(
      <Wrapper>
        <ConditionBadges
          prices={[{ basis: 'shelf', amount: '34900' }]}
          memberRequired={false}
          multiBuyQuantity={null}
          multiBuyTotal={null}
          quantityLimit={2}
          pwpMinSpendIdr={0}
          locale="id"
        />
      </Wrapper>
    )
    expect(screen.getByTestId('pwp-badge')).toHaveTextContent('Tebus Murah (PWP) · Maks 2 barang')
    expect(screen.queryByText(/Min belanja/)).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <ConditionBadges
          prices={[{ basis: 'shelf', amount: '34900' }]}
          memberRequired={false}
          multiBuyQuantity={null}
          multiBuyTotal={null}
          quantityLimit={2}
          pwpMinSpendIdr={null}
          locale="id"
        />
      </Wrapper>
    )
    expect(screen.getByText('Maks 2 barang')).toBeInTheDocument()
    expect(screen.queryByTestId('pwp-badge')).not.toBeInTheDocument()
  })

  it('StatePanel and StatusBanner cover all 7 request and temporal truth states', async () => {
    const Wrapper = await createRouterWrapper()
    const onRetry = vi.fn()
    const onReset = vi.fn()
    const expectGoldRetry = ({ mt4 = false }: { mt4?: boolean } = {}) => {
      const retry = screen.getByRole('button', { name: 'Coba lagi' })
      expect(retry).toHaveClass('a1-gold-cta', 'min-h-[44px]', 'gap-2', 'text-a1-espresso')
      if (mt4) {
        expect(retry).toHaveClass('mt-4')
      }
      expect(retry).not.toHaveClass('bg-dark')
      expect(retry).not.toHaveClass('bg-danger')
      expect(retry).not.toHaveClass('text-ink-on-dark')
      expect(retry.querySelector('svg')).not.toBeNull()
    }

    const { rerender } = render(
      <Wrapper>
        <StatePanel state="loading" />
      </Wrapper>
    )
    expect(screen.getByText('Memuat data promo…')).toBeInTheDocument()

    rerender(
      <Wrapper>
        <StatePanel state="empty" lastCheckedAt={null} />
      </Wrapper>
    )
    expect(screen.getByText('Belum ada promo terverifikasi saat ini')).toBeInTheDocument()
    // Empty states use the shared 80px decorative Qila size (#1104).
    const emptyMascot = screen.getByTestId('qila-decoration')
    expect(emptyMascot).toHaveAttribute('width', '80')
    expect(emptyMascot).toHaveAttribute('height', '80')
    expect(emptyMascot).toHaveAttribute('aria-hidden', 'true')
    expect(
      screen.getByText('Terakhir diperiksa: Belum ada pemeriksaan selesai')
    ).toBeInTheDocument()
    // The default empty state keeps all three entry CTAs.
    expect(screen.getByRole('link', { name: 'Buka Favorit' })).toHaveAttribute('href', '/watchlist')
    expect(screen.getByRole('link', { name: 'Buka Daftar Belanja' })).toHaveAttribute(
      'href',
      '/shopping'
    )
    expect(screen.getByRole('link', { name: 'Lihat arsip brosur' })).toHaveAttribute(
      'href',
      '/campaigns'
    )

    // A page already on /campaigns suppresses the self-link (#1049).
    rerender(
      <Wrapper>
        <StatePanel state="empty" lastCheckedAt={null} showCampaignsCta={false} />
      </Wrapper>
    )
    expect(screen.getByRole('link', { name: 'Buka Favorit' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Buka Daftar Belanja' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Lihat arsip brosur' })).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <StatePanel state="no-filter-result" query="susu" onResetFilters={onReset} />
      </Wrapper>
    )
    expect(
      screen.getByText('Tidak ada promo untuk “susu”. Cek ejaannya atau coba kata kunci lain.')
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reset filter' }))
    expect(onReset).toHaveBeenCalledTimes(1)

    // Suggestion chips stay at a 44px touch height (#1038) and show a label + unit pill (#1136).
    const onSelectSuggestion = vi.fn()
    rerender(
      <Wrapper>
        <StatePanel
          state="no-filter-result"
          query="zzz"
          suggestions={[{ term: 'tisue', label: 'Tisu', count: 7 }]}
          onSelectSuggestion={onSelectSuggestion}
          onResetFilters={onReset}
        />
      </Wrapper>
    )
    const suggestion = screen.getByRole('button', { name: 'Tisu, 7 promo' })
    expect(suggestion).toHaveClass('min-h-[44px]')
    expect(screen.getByText('7 promo')).toBeInTheDocument()
    fireEvent.click(suggestion)
    expect(onSelectSuggestion).toHaveBeenCalledWith('tisue')

    rerender(
      <Wrapper>
        <StatePanel state="offline" onRetry={onRetry} />
      </Wrapper>
    )
    expect(screen.getByText('Kamu sedang offline')).toBeInTheDocument()
    expectGoldRetry()

    rerender(
      <Wrapper>
        <StatePanel state="error-429" retryAfterSeconds={30} onRetry={onRetry} />
      </Wrapper>
    )
    expect(screen.getByText('Terlalu banyak permintaan')).toBeInTheDocument()
    expect(screen.getByText(/30 detik/)).toBeInTheDocument()
    expectGoldRetry({ mt4: true })

    rerender(
      <Wrapper>
        <StatePanel state="error-5xx" onRetry={onRetry} />
      </Wrapper>
    )
    expect(screen.getByText('Server sedang mengalami gangguan')).toBeInTheDocument()
    expectGoldRetry({ mt4: true })

    rerender(
      <Wrapper>
        <div className="space-y-2">
          <StatusBanner status="upcoming" date="2026-12-10" />
          <StatusBanner status="stale" checkedAt="2026-11-20T02:15:00.000Z" />
          <StatusBanner status="expired" date="2026-11-28" />
          <StatusBanner status="withdrawn" />
        </div>
      </Wrapper>
    )
    expect(screen.getByText(/berlaku mulai/)).toBeInTheDocument()
    expect(screen.getByText(/Data tidak lagi mutakhir/)).toBeInTheDocument()
    expect(screen.getByText(/Promo ini berakhir pada/)).toBeInTheDocument()
    expect(screen.getByText(/Promo ini telah ditarik/)).toBeInTheDocument()
  })

  it('QilaDecoration defaults to the shared 80px decorative size (#1104)', () => {
    render(<QilaDecoration />)
    const qila = screen.getByTestId('qila-decoration')
    expect(qila).toHaveAttribute('width', '80')
    expect(qila).toHaveAttribute('height', '80')
    expect(qila).toHaveAttribute('viewBox', '0 0 96 96')
    expect(qila).toHaveAttribute('aria-hidden', 'true')
    expect(qila).toHaveAttribute('focusable', 'false')
    expect(qila).toHaveTextContent('')
  })

  it('PromosCta keeps one button shape for empty states and an inline keyword variant (#1049)', async () => {
    const Wrapper = await createRouterWrapper()
    const { rerender } = render(
      <Wrapper>
        <PromosCta />
      </Wrapper>
    )
    const button = screen.getByRole('link', { name: 'Lihat semua promo' })
    expect(button).toHaveAttribute('href', '/promos')
    expect(button).toHaveClass('min-h-[44px]', 'min-w-[44px]', 'a1-gold-cta', 'text-a1-espresso')
    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')

    // The keyword card keeps the compact text link, shares the icon, and
    // forwards its term as /promos?q=… .
    rerender(
      <Wrapper>
        <PromosCta variant="inline" search={{ q: 'sania' }} />
      </Wrapper>
    )
    const inline = screen.getByRole('link', { name: 'Lihat semua promo' })
    expect(inline).toHaveAttribute('href', '/promos?q=sania')
    expect(inline).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    expect(inline).not.toHaveClass('bg-berry')
    expect(inline).not.toHaveClass('a1-berry-cta')
    expect(inline).not.toHaveClass('a1-gold-cta')
    expect(inline.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('shows the last-checked line in the no-filter-result state only when present (#1069)', async () => {
    const Wrapper = await createRouterWrapper()
    const onReset = vi.fn()
    const onSelectSuggestion = vi.fn()
    const baseProps = {
      state: 'no-filter-result' as const,
      query: 'zzz',
      filtersActive: true,
      suggestions: [{ term: 'tisue', label: 'Tisu', count: 4 }],
      onSelectSuggestion,
      onResetFilters: onReset,
    }
    const { rerender } = render(
      <Wrapper>
        <StatePanel {...baseProps} />
      </Wrapper>
    )
    expect(
      screen.getByText('Tidak ada promo cocok untuk “zzz” dengan filter yang dipilih.')
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tisu, 4 promo' })).toHaveClass('min-h-[44px]')
    expect(screen.getByRole('button', { name: 'Reset filter' })).toBeInTheDocument()
    expect(screen.queryByText(/Terakhir diperiksa/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Belum ada pemeriksaan selesai/)).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <StatePanel {...baseProps} lastCheckedAt="2026-12-01T02:15:00.000Z" />
      </Wrapper>
    )
    const lastChecked = screen.getByText('Terakhir diperiksa 1 Des 2026, 09.15 WIB')
    expect(lastChecked).toHaveClass('text-xs', 'font-semibold', 'text-ink-3')
    expect(screen.getByRole('button', { name: 'Tisu, 4 promo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset filter' })).toBeInTheDocument()
  })

  it('renders the five-case no-filter-result copy matrix from structured props (#1136)', async () => {
    const Wrapper = await createRouterWrapper('id')
    const { rerender } = render(
      <Wrapper>
        <StatePanel state="no-filter-result" query="  tisue  " />
      </Wrapper>
    )
    // 1. Query only: the query is quoted and no filter claim is made.
    expect(
      screen.getByText('Tidak ada promo untuk “tisue”. Cek ejaannya atau coba kata kunci lain.')
    ).toBeInTheDocument()
    expect(screen.queryByText(/filter yang dipilih/)).not.toBeInTheDocument()

    // 2. Filters only, no date.
    rerender(
      <Wrapper>
        <StatePanel state="no-filter-result" filtersActive />
      </Wrapper>
    )
    expect(
      screen.getByText('Tidak ada promo cocok dengan filter yang dipilih.')
    ).toBeInTheDocument()

    // 3. Date only, with and without the promo window.
    rerender(
      <Wrapper>
        <StatePanel
          state="no-filter-result"
          when={{ kind: 'single', date: '2026-12-20' }}
          window={{ from: '2026-11-21', to: '2026-12-16' }}
        />
      </Wrapper>
    )
    expect(
      screen.getByText(
        /Tidak ada promo yang berlaku pada .* 20 Des 2026\. Promo berlaku 21 Nov – 16 Des 2026\./
      )
    ).toBeInTheDocument()

    rerender(
      <Wrapper>
        <StatePanel state="no-filter-result" when={{ kind: 'single', date: '2026-12-20' }} />
      </Wrapper>
    )
    expect(
      screen.getByText(/Tidak ada promo yang berlaku pada .* 20 Des 2026\.$/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/Promo berlaku/)).not.toBeInTheDocument()

    // 4. Query + other non-date filters: the query is the only thing quoted.
    rerender(
      <Wrapper>
        <StatePanel state="no-filter-result" query="zzz" filtersActive />
      </Wrapper>
    )
    expect(
      screen.getByText('Tidak ada promo cocok untuk “zzz” dengan filter yang dipilih.')
    ).toBeInTheDocument()

    // 5. Query + date: the date stays outside the quotes.
    rerender(
      <Wrapper>
        <StatePanel
          state="no-filter-result"
          query="zzz"
          when={{ kind: 'single', date: '2026-12-20' }}
          filtersActive
        />
      </Wrapper>
    )
    expect(
      screen.getByText(/Tidak ada promo untuk “zzz” yang berlaku pada .* 20 Des 2026\./)
    ).toBeInTheDocument()
    // Panel remains a polite live region with an h2 under the page h1.
    expect(screen.getByRole('status')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Tidak ada promo yang cocok'
    )
  })

  it('renders the English no-filter-result copy matrix with plural units (#1136)', async () => {
    const Wrapper = await createRouterWrapper('en')
    const { rerender } = render(
      <Wrapper>
        <StatePanel state="no-filter-result" query="zzz" />
      </Wrapper>
    )
    expect(
      screen.getByText('No promos for “zzz”. Check the spelling or try another keyword.')
    ).toBeInTheDocument()

    rerender(
      <Wrapper>
        <StatePanel
          state="no-filter-result"
          query="zzz"
          when={{ kind: 'single', date: '2026-12-20' }}
        />
      </Wrapper>
    )
    expect(screen.getByText(/No promos for “zzz” running on .* 20 Dec 2026\./)).toBeInTheDocument()

    rerender(
      <Wrapper>
        <StatePanel
          state="no-filter-result"
          when={{ kind: 'range', from: '2026-12-28', to: '2027-01-05' }}
          window={{ from: '2026-11-21', to: '2027-01-16' }}
        />
      </Wrapper>
    )
    expect(
      screen.getByText(
        /No promos run on 28 Dec 2026 – 5 Jan 2027\. Promos run 21 Nov 2026 – 16 Jan 2027\./
      )
    ).toBeInTheDocument()
  })

  it('labels suggestion chips, pluralises counts, caps rows and drops echoing terms (#1136)', async () => {
    const Wrapper = await createRouterWrapper('en')
    const onSelectSuggestion = vi.fn()
    const onSelectCategory = vi.fn()
    const suggestions = [
      { term: 'sampo', label: 'Sampo', count: 2 },
      { term: 'tisue', label: 'Tisu', count: 7 },
      { term: 'keripik', label: 'Keripik', count: 1 },
      { term: 'sarden', label: 'Sarden', count: 3 },
      { term: 'baterai', label: 'Baterai', count: 5 },
    ]
    const { rerender } = render(
      <Wrapper>
        <StatePanel
          state="no-filter-result"
          query="zzz"
          suggestions={suggestions}
          onSelectSuggestion={onSelectSuggestion}
        />
      </Wrapper>
    )
    const keywordGroup = screen.getByRole('group', { name: 'Search suggestions' })
    expect(within(keywordGroup).getByText('Try another keyword:')).toBeInTheDocument()
    expect(within(keywordGroup).getAllByRole('button')).toHaveLength(4)
    const tisu = within(keywordGroup).getByRole('button', { name: 'Tisu, 7 promos' })
    expect(within(tisu).getByText('Tisu')).toBeInTheDocument()
    expect(within(tisu).getByText('7 promos')).toBeInTheDocument()
    expect(
      within(keywordGroup).getByRole('button', { name: 'Keripik, 1 promo' })
    ).toBeInTheDocument()
    expect(within(keywordGroup).queryByRole('button', { name: /Baterai/ })).not.toBeInTheDocument()
    fireEvent.click(tisu)
    expect(onSelectSuggestion).toHaveBeenCalledWith('tisue')

    // No echo: a suggestion equal to the normalised query is dropped, and an
    // empty group renders no label (fallback label uses the term).
    rerender(
      <Wrapper>
        <StatePanel
          state="no-filter-result"
          query="  SAMPO "
          suggestions={[
            { term: 'sampo', label: 'Sampo', count: 2 },
            { term: 'unlabelled', count: 1 },
          ]}
          onSelectSuggestion={onSelectSuggestion}
        />
      </Wrapper>
    )
    expect(screen.queryByRole('button', { name: /Sampo/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'unlabelled, 1 promo' })).toBeInTheDocument()

    rerender(
      <Wrapper>
        <StatePanel
          state="no-filter-result"
          query="sampo"
          suggestions={[{ term: 'sampo', label: 'Sampo', count: 2 }]}
          onSelectSuggestion={onSelectSuggestion}
        />
      </Wrapper>
    )
    expect(screen.queryByRole('group', { name: 'Search suggestions' })).not.toBeInTheDocument()
    expect(screen.queryByText('Try another keyword:')).not.toBeInTheDocument()

    // Both groups render: keywords cap at three, categories cap at three.
    rerender(
      <Wrapper>
        <StatePanel
          state="no-filter-result"
          query="zzz"
          suggestions={suggestions}
          onSelectSuggestion={onSelectSuggestion}
          categorySuggestions={[
            { category: 'sembako', label: 'Pantry Staples', count: 12 },
            { category: 'camilan', label: 'Snacks', count: 9 },
            { category: 'minuman', label: 'Drinks', count: 5 },
            { category: 'bayi', label: 'Baby', count: 2 },
          ]}
          onSelectCategorySuggestion={onSelectCategory}
        />
      </Wrapper>
    )
    expect(
      within(screen.getByRole('group', { name: 'Search suggestions' })).getAllByRole('button')
    ).toHaveLength(3)
    const categoryGroup = screen.getByRole('group', { name: 'Category suggestions' })
    expect(within(categoryGroup).getByText('Or browse a category:')).toBeInTheDocument()
    expect(within(categoryGroup).getAllByRole('button')).toHaveLength(3)
    expect(within(categoryGroup).queryByRole('button', { name: /Baby/ })).not.toBeInTheDocument()
    const sembako = within(categoryGroup).getByRole('button', {
      name: 'Pantry Staples, 12 promos',
    })
    fireEvent.click(sembako)
    expect(onSelectCategory).toHaveBeenCalledWith('sembako')
  })

  it('ModalDialog traps dialog semantics, closes on Escape, and restores trigger focus', () => {
    function DialogHarness() {
      const [open, setOpen] = useState(false)
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            Buka dialog
          </button>
          <ModalDialog open={open} onClose={() => setOpen(false)} title="Konfirmasi Tes">
            <button type="button">Aksi dalam</button>
          </ModalDialog>
        </div>
      )
    }

    render(<DialogHarness />)
    const trigger = screen.getByRole('button', { name: 'Buka dialog' })
    trigger.focus()
    fireEvent.click(trigger)

    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(trigger)

    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog')
    const overlay = dialog.parentElement
    expect(overlay).not.toBeNull()
    fireEvent.mouseDown(overlay!)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.activeElement).toBe(trigger)
  })

  it('AppShell renders skip link and all 5 authoritative navigation destinations', async () => {
    renderWithRouter('/')
    expect(await screen.findByText('Lewati ke konten utama')).toBeInTheDocument()
    // Labelled tabs (#997): the visible label is the accessible name when no
    // unchecked badge is shown (#1129). The /campaigns tab is the Katalog
    // umbrella (owner direction 2026-12-31): Brochure-first applies to
    // brochure-object copy, not the tab.
    for (const label of ['Beranda', 'Promo', 'Katalog', 'Belanja', 'Profil']) {
      expect(screen.getAllByRole('link', { name: label }).length).toBeGreaterThanOrEqual(1)
    }
    // The bar's chrome is capped at the 520px app column and centred (#1044),
    // so the inner grid no longer repeats the cap.
    const nav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    expect(nav).toHaveClass('a1-tabbar', 'mx-auto', 'w-full', 'max-w-[520px]')
    expect(nav.firstElementChild).not.toHaveClass('max-w-[520px]')
    // Selected cell: brand gold with espresso content (owner review
    // 2026-12-27) — the white content of the former berry cell is gone.
    const selected = within(nav).getByRole('link', { name: 'Beranda' })
    expect(selected).toHaveClass('a1-tab-active', 'text-a1-espresso')
    expect(selected).not.toHaveClass('text-white')
    // Belanja wears the plain bag glyph (#1218); the busy basket stays on the
    // offer cards' add buttons, not the tab bar.
    const belanja = within(nav).getByRole('link', { name: 'Belanja' })
    expect(belanja.querySelector('svg.lucide-shopping-bag')).not.toBeNull()
    expect(belanja.querySelector('svg.lucide-shopping-basket')).toBeNull()
    expect(document.querySelector('.a1-page-outer')).not.toBeNull()
    expect(document.querySelector('.a1-canvas')).not.toBeNull()
    const header = screen.getByRole('banner')
    expect(header).toHaveClass('a1-topbar')
    expect(header.querySelector('img[src="/logo-rumaq-v3.svg"]')).not.toBeNull()
  })

  it('AppShell includes the unchecked badge count in the Belanja accessible name without a duplicate image (#1129)', async () => {
    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        locale: 'id',
        retailerRegionId: null,
        watchlistItems: [],
        shoppingList: {
          updatedAt: '2026-12-01T00:00:00.000Z',
          items: [
            {
              localId: 'badge-1',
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
    )

    renderWithRouter('/')
    expect(await screen.findByText('Lewati ke konten utama')).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    // WCAG 2.5.3: the visible "1" and "Belanja" both appear in the name.
    const belanja = within(nav).getByRole('link', { name: 'Belanja, 1 belum selesai' })
    expect(belanja).toHaveAttribute('aria-label', 'Belanja, 1 belum selesai')
    expect(belanja).toHaveTextContent('1')
    // The badge text is decorative once the link name carries the count, so
    // assistive tech does not announce it twice.
    const badge = within(belanja).getByText('1')
    expect(badge).toHaveAttribute('aria-hidden', 'true')
    expect(badge).toHaveClass('a1-badge', 'text-xs')
    expect(within(belanja).queryByRole('img')).not.toBeInTheDocument()
    // Other tabs keep their short visible labels as names.
    expect(within(nav).getByRole('link', { name: 'Beranda' })).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'Profil' })).toBeInTheDocument()
  })

  it('AppShell wraps the Home global search in a labelled search landmark outside main (#1129)', async () => {
    renderWithRouter('/')
    expect(await screen.findByText('Lewati ke konten utama')).toBeInTheDocument()
    const search = screen.getByRole('search', { name: 'Pencarian' })
    expect(search).toHaveClass('a1-searchwrap')
    expect(within(search).getByLabelText('Cari merek atau nama produk…')).toBeInTheDocument()
    expect(within(search).getByRole('button', { name: 'Cari' })).toBeInTheDocument()
    // Exactly one main landmark; the search landmark is outside it (the Home
    // search lives in the shell chrome above <main>).
    const main = screen.getByRole('main')
    expect(screen.getAllByRole('main')).toHaveLength(1)
    expect(main).not.toContainElement(search)
  })

  it("A1 gold fills share the logo mark's brand gold ramp, and the bottom bar pins the colour switch (owner review 2026-12-27)", () => {
    const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
    // "One gold everywhere": both fill tokens use exactly the mark's two stops.
    const ramp = [
      ...read('public/logo-rumaq-v3.svg').matchAll(/stop-color="(#[0-9A-Fa-f]{6})"/g),
    ].map((match) => match[1].toLowerCase())
    expect(ramp).toHaveLength(2)
    const tokens = read('src/styles/tokens.css')
    for (const name of ['--a1-gold-button', '--a1-gold-pill']) {
      const value = tokens.match(new RegExp(`${name}:([^;]+);`))?.[1]?.toLowerCase() ?? ''
      expect(value).toContain(ramp[0])
      expect(value).toContain(ramp[1])
    }
    // Bar switch: the selected cell sits on the gold ramp and the unread-count
    // badge is berry with porcelain content. The selected-tab dot
    // (.a1-tab-active::after) is gone (#1218): the gold cell carries the state.
    const css = read('src/styles.css')
    expect(css).toMatch(
      /\.a1-tab-active::before,\s*\.a1-tab-active:hover::before\s*\{[^}]*background-image:\s*var\(--a1-gold-button\)/
    )
    expect(css).not.toMatch(/\.a1-tab-active::after/)
    expect(css).toMatch(
      /\.a1-badge\s*\{[^}]*background-image:\s*var\(--a1-berry-cta\);[^}]*color:\s*var\(--a1-cream\)/
    )
  })

  it('text fields show no border while typing on any surface (owner review 2026-12-27)', () => {
    const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')
    const css = read('src/styles.css')
    // The search bar keeps its resting hairline: no focus-within border or ring.
    expect(css).not.toMatch(/\.a1-search:focus-within/)
    expect(css).not.toMatch(/\.search-field:focus-visible/)
    // Every text-entry control opts out of the global ring, which stays on
    // buttons, links, checkboxes and native selects.
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2\.5px solid var\(--focus-ring/)
    expect(css).toMatch(
      /input:not\(\s*\[type='checkbox'\],[^)]*\)[^{]*:focus-visible\s*\{[^}]*outline:\s*none/
    )
    expect(read('src/styles/tokens.css')).not.toContain('--a1-shadow-search-focus')
  })

  it('AppShell home header keeps the brand lockup only — no Favorit or Profil tile and no tagline', async () => {
    renderWithRouter('/')
    expect(await screen.findByText('Lewati ke konten utama')).toBeInTheDocument()
    const header = screen.getByRole('banner')
    expect(header).toHaveClass('a1-topbar')
    expect(header.querySelector('img[src="/logo-rumaq-v3.svg"]')).not.toBeNull()
    expect(header.querySelectorAll('a')).toHaveLength(1)
    expect(header.querySelector('a[href="/watchlist"]')).toBeNull()
    expect(header.querySelector('a[href="/profile"]')).toBeNull()
    // Logo mark + wordmark only: the tagline is gone (#1090).
    expect(header.textContent?.trim()).toBe('RumaQ')
  })

  it('AppShell home lockup is a bare mark next to a cream wordmark — no tile, no trailing icon (owner review 2026-12-27)', async () => {
    renderWithRouter('/')
    expect(await screen.findByText('Lewati ke konten utama')).toBeInTheDocument()
    const link = within(screen.getByRole('banner')).getByRole('link', { name: 'RumaQ' })
    // The 40px mark sits straight on the canvas so it blends with the page.
    expect(link.querySelector('img[src="/logo-rumaq-v3.svg"]')).toHaveAttribute('width', '40')
    expect(link.querySelector('.a1-brand-tile')).toBeNull()
    expect(link.querySelector('svg')).toBeNull()
    const wordmark = link.querySelector('span > span')
    expect(wordmark).toHaveTextContent('RumaQ')
    expect(wordmark).toHaveClass('text-a1-cream')
    // The shipped mark is a solid gold house with an espresso five-point
    // star: the body is filled as well as stroked (nothing shows through the
    // centre) and the old sparkle and crescent paths are gone.
    const svg = readFileSync(resolve(process.cwd(), 'public/logo-rumaq-v3.svg'), 'utf8')
    expect(svg).toMatch(/fill="url\(#rq-gold\)"\s+stroke="url\(#rq-gold\)"/)
    expect(svg).toContain('fill="#211C19"')
    expect(svg).toContain('M48 29 L53.11 40.96')
    expect(svg).not.toContain('M46.1 34.2')
    expect(svg).not.toContain('A18 18 0 1 1')
  })

  it('AppShell marks Profil present and current on /profile', async () => {
    renderWithRouter('/profile')
    const profilTab = await screen.findByRole('link', { name: 'Profil' })
    expect(profilTab).toHaveAttribute('aria-current', 'page')
  })

  it('AppShell dark stage covers every public route while /admin* stays light (#1161, #1162, #1163, #1164)', async () => {
    for (const path of [
      '/',
      '/promos',
      '/promos/',
      '/promos/something',
      '/campaigns',
      '/campaigns/abc',
      '/products/p1',
      '/shopping',
      '/watchlist',
      '/profile',
      '/household',
      '/household/pantry',
      '/privacy',
      '/credits',
      '/no-such-route',
    ]) {
      expect(isA1DarkRoute(path), `${path} should be A1`).toBe(true)
    }
    for (const path of ['/admin', '/admin/review', '/admin/offers']) {
      expect(isA1DarkRoute(path), `${path} should stay light`).toBe(false)
    }

    // Only /admin* keeps the warm porcelain root now; the admin shell must not
    // receive the A1 outer stage or dark canvas.
    const admin = renderWithRouter('/admin')
    await screen.findByText('Lewati ke konten utama')
    expect(document.querySelector('.a1-page-outer')).toBeNull()
    expect(document.querySelector('.a1-canvas')).toBeNull()
    admin.unmount()
  })

  it('AppShell applies the A1 outer stage and canvas to wave-4 public pages (#1164)', async () => {
    renderWithRouter('/privacy')
    expect(
      await screen.findByRole('heading', { level: 1, name: /Privasi|Privacy/i })
    ).toBeInTheDocument()
    expect(document.querySelector('.a1-page-outer')).not.toBeNull()
    expect(document.querySelector('.a1-canvas')).not.toBeNull()
    const root = document.querySelector('.a1-page-outer')
    expect(root).toHaveClass('text-a1-cream')
    expect(root).not.toHaveClass('bg-bg')
  })

  it('ModalDialog tone="a1" uses the porcelain A1 panel while the default stays light', () => {
    const { rerender } = render(
      <ModalDialog open onClose={() => {}} title="A1 dialog" tone="a1">
        <button type="button">Aksi</button>
      </ModalDialog>
    )
    expect(screen.getByRole('dialog')).toHaveClass('a1-panel', 'text-ink')
    expect(screen.getByRole('dialog')).not.toHaveClass('bg-surface')

    rerender(
      <ModalDialog open onClose={() => {}} title="Light dialog">
        <button type="button">Aksi</button>
      </ModalDialog>
    )
    expect(screen.getByRole('dialog')).not.toHaveClass('a1-panel')
    expect(screen.getByRole('dialog')).toHaveClass('border-line-2', 'bg-surface')
  })

  it('ConditionBadges avoids dangling English preposition for undated dated_prior_approved (A3)', () => {
    const i18n = createI18nInstance('en')
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <ConditionBadges
          prices={[{ basis: 'shelf', amount: '34900' }]}
          memberRequired={false}
          multiBuyQuantity={null}
          multiBuyTotal={null}
          quantityLimit={null}
          referenceBasis="dated_prior_approved"
          referenceAmount="48900"
          locale="en"
        />
      </I18nextProvider>
    )
    expect(screen.getByText('Prior verified price')).toBeInTheDocument()
    expect(screen.queryByText(/^Verified price on$/)).not.toBeInTheDocument()

    rerender(
      <I18nextProvider i18n={i18n}>
        <ConditionBadges
          prices={[{ basis: 'shelf', amount: '34900' }]}
          memberRequired={false}
          multiBuyQuantity={null}
          multiBuyTotal={null}
          quantityLimit={null}
          referenceBasis="dated_prior_approved"
          referenceAmount="48900"
          referenceDate="2026-11-28"
          locale="en"
        />
      </I18nextProvider>
    )
    expect(screen.getByText('Verified price on Saturday, 28 Nov 2026')).toBeInTheDocument()
  })

  it('AppShellProvider syncs i18n with persisted guest locale post-mount and supports persistGuest: false (A2)', () => {
    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        locale: 'en',
        retailerRegionId: '01930000-0000-7000-8000-000000000102',
        watchlistItems: [],
        shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
      })
    )

    const i18n = createI18nInstance('id')
    function ShellHarness() {
      const { locale, regionId, setLanguage, setRegionId } = useAppShell()
      return (
        <div>
          <span data-testid="shell-locale">{locale}</span>
          <span data-testid="shell-region">{regionId ?? 'none'}</span>
          <span data-testid="i18n-lang">{i18n.language}</span>
          <button
            type="button"
            onClick={() => {
              setLanguage('id', { persistGuest: false })
              setRegionId('01930000-0000-7000-8000-000000000101', { persistGuest: false })
            }}
          >
            Update ephemeral
          </button>
        </div>
      )
    }

    render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id" initialRegionId={null}>
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )

    expect(screen.getByTestId('shell-locale')).toHaveTextContent('en')
    expect(screen.getByTestId('shell-region')).toHaveTextContent(
      '01930000-0000-7000-8000-000000000102'
    )
    expect(screen.getByTestId('i18n-lang')).toHaveTextContent('en')

    fireEvent.click(screen.getByRole('button', { name: 'Update ephemeral' }))
    expect(screen.getByTestId('shell-locale')).toHaveTextContent('id')
    expect(screen.getByTestId('shell-region')).toHaveTextContent(
      '01930000-0000-7000-8000-000000000101'
    )
    expect(screen.getByTestId('i18n-lang')).toHaveTextContent('id')

    const stored = JSON.parse(window.localStorage.getItem(GUEST_STORE_KEY) ?? '{}') as {
      locale?: string
      retailerRegionId?: string
    }
    expect(stored.locale).toBe('en')
    expect(stored.retailerRegionId).toBe('01930000-0000-7000-8000-000000000102')
  })

  it('gives an explicit ?lang= URL param precedence over a persisted guest locale (#1079)', () => {
    window.history.replaceState(null, '', '/promos?lang=en')
    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        locale: 'id',
        retailerRegionId: null,
        watchlistItems: [],
        shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
      })
    )

    const i18n = createI18nInstance('id')
    function ShellHarness() {
      const { locale } = useAppShell()
      return <span data-testid="shell-locale">{locale}</span>
    }

    render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="en">
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )

    expect(screen.getByTestId('shell-locale')).toHaveTextContent('en')
    expect(i18n.language).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    // The explicit URL visit does not rewrite the stored guest preference.
    expect(readGuestStoreSafe().locale).toBe('id')
  })

  it('persists and applies a later explicit setLocale after a ?lang= visit (#1079)', () => {
    window.history.replaceState(null, '', '/profile?lang=en')
    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        locale: 'id',
        retailerRegionId: null,
        watchlistItems: [],
        shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
      })
    )

    const i18n = createI18nInstance('id')
    function ShellHarness() {
      const { locale, setLocale } = useAppShell()
      return (
        <div>
          <span data-testid="shell-locale">{locale}</span>
          <button type="button" onClick={() => setLocale('id')}>
            Switch to Indonesian
          </button>
        </div>
      )
    }

    render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="en">
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )

    expect(screen.getByTestId('shell-locale')).toHaveTextContent('en')

    fireEvent.click(screen.getByRole('button', { name: 'Switch to Indonesian' }))
    expect(screen.getByTestId('shell-locale')).toHaveTextContent('id')
    expect(i18n.language).toBe('id')
    expect(document.documentElement.lang).toBe('id')

    const stored = JSON.parse(window.localStorage.getItem(GUEST_STORE_KEY) ?? '{}') as {
      locale?: string
    }
    expect(stored.locale).toBe('id')
  })

  it('readExplicitUrlLocale only recognises explicit en/id URL params (#1093)', () => {
    window.history.replaceState(null, '', '/promos')
    expect(readExplicitUrlLocale()).toBeNull()

    window.history.replaceState(null, '', '/promos?q=sikat&lang=en')
    expect(readExplicitUrlLocale()).toBe('en')

    window.history.replaceState(null, '', '/promos?lang=id')
    expect(readExplicitUrlLocale()).toBe('id')

    window.history.replaceState(null, '', '/promos?lang=xx')
    expect(readExplicitUrlLocale()).toBeNull()

    window.history.replaceState(null, '', '/promos?lang=EN')
    expect(readExplicitUrlLocale()).toBeNull()
  })

  it('keeps an explicit ?lang=en override after resetSessionState and still resets other session state (#1093)', () => {
    window.history.replaceState(null, '', '/profile?lang=en')
    seedStoredLocale('id')
    const i18n = createI18nInstance('en')

    function ShellHarness() {
      const {
        locale,
        regionId,
        uncheckedShoppingCount,
        setRegionId,
        setUncheckedShoppingCount,
        resetSessionState,
      } = useAppShell()
      return (
        <div>
          <span data-testid="shell-locale">{locale}</span>
          <span data-testid="shell-region">{regionId ?? 'none'}</span>
          <span data-testid="shell-count">{uncheckedShoppingCount}</span>
          <button
            type="button"
            onClick={() => {
              setRegionId('r-1', { persistGuest: false })
              setUncheckedShoppingCount(5)
            }}
          >
            Set session overrides
          </button>
          <button type="button" onClick={() => resetSessionState()}>
            Reset
          </button>
        </div>
      )
    }

    render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="en">
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )

    expect(screen.getByTestId('shell-locale')).toHaveTextContent('en')
    fireEvent.click(screen.getByRole('button', { name: 'Set session overrides' }))
    expect(screen.getByTestId('shell-region')).toHaveTextContent('r-1')
    expect(screen.getByTestId('shell-count')).toHaveTextContent('5')

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(screen.getByTestId('shell-locale')).toHaveTextContent('en')
    expect(i18n.language).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(screen.getByTestId('shell-region')).toHaveTextContent('none')
    expect(screen.getByTestId('shell-count')).toHaveTextContent('0')
    expect(window.location.search).toBe('?lang=en')
    expect(readGuestStoreSafe().locale).toBe('id')
  })

  it('keeps an explicit ?lang=id override over a persisted guest en locale after resetSessionState (#1093)', () => {
    window.history.replaceState(null, '', '/profile?lang=id')
    seedStoredLocale('en')
    const i18n = createI18nInstance('id')

    function ShellHarness() {
      const { locale, resetSessionState } = useAppShell()
      return (
        <div>
          <span data-testid="shell-locale">{locale}</span>
          <button type="button" onClick={() => resetSessionState()}>
            Reset
          </button>
        </div>
      )
    }

    render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )

    expect(screen.getByTestId('shell-locale')).toHaveTextContent('id')
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(screen.getByTestId('shell-locale')).toHaveTextContent('id')
    expect(i18n.language).toBe('id')
    expect(document.documentElement.lang).toBe('id')
    expect(window.location.search).toBe('?lang=id')
    expect(readGuestStoreSafe().locale).toBe('en')
  })

  it('guest setLocale clears the stale lang param via replaceState, preserves other URL parts and state, and stays on reload (#1093)', () => {
    const initialHistoryState = {
      __TSR_index: 3,
      __TSR_key: 'tsr-key-3',
      key: 'tsr-key-3',
      marker: 'keep',
    }
    window.history.replaceState(
      initialHistoryState,
      '',
      '/promos?q=sikat%20gigi&lang=en&sort=price_asc#hasil'
    )
    seedStoredLocale('id')
    const pushStateSpy = vi.spyOn(window.history, 'pushState')
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState')
    const i18n = createI18nInstance('en')

    function ShellHarness() {
      const { locale, setLocale, resetSessionState } = useAppShell()
      return (
        <div>
          <span data-testid="shell-locale">{locale}</span>
          <button type="button" onClick={() => setLocale('id')}>
            Switch to Indonesian
          </button>
          <button type="button" onClick={() => resetSessionState()}>
            Reset session
          </button>
        </div>
      )
    }

    render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="en">
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )

    expect(screen.getByTestId('shell-locale')).toHaveTextContent('en')
    replaceStateSpy.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'Switch to Indonesian' }))

    expect(screen.getByTestId('shell-locale')).toHaveTextContent('id')
    expect(i18n.language).toBe('id')
    expect(document.documentElement.lang).toBe('id')
    expect(pushStateSpy).not.toHaveBeenCalled()
    expect(replaceStateSpy).toHaveBeenCalledTimes(1)
    expect(replaceStateSpy.mock.calls[0]?.[0]).toEqual(initialHistoryState)
    const nextHref = String(replaceStateSpy.mock.calls[0]?.[2] ?? '')
    expect(nextHref).not.toContain('lang=')
    expect(nextHref).toContain('#hasil')
    expect(window.history.state).toEqual(initialHistoryState)
    const url = new URL(window.location.href)
    expect(url.pathname).toBe('/promos')
    expect(url.searchParams.get('lang')).toBeNull()
    expect(url.searchParams.get('q')).toBe('sikat gigi')
    expect(url.searchParams.get('sort')).toBe('price_asc')
    expect(url.hash).toBe('#hasil')
    expect(readGuestStoreSafe().locale).toBe('id')

    // Sign-out/reset after the URL-less choice keeps the persisted choice.
    fireEvent.click(screen.getByRole('button', { name: 'Reset session' }))
    expect(screen.getByTestId('shell-locale')).toHaveTextContent('id')
    expect(i18n.language).toBe('id')
    expect(window.history.state).toEqual(initialHistoryState)

    // Reloading the cleaned URL must not re-apply the stale `lang=en` override.
    cleanup()
    render(
      <I18nextProvider i18n={createI18nInstance('id')}>
        <AppShellProvider initialLocale="id">
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )
    expect(screen.getByTestId('shell-locale')).toHaveTextContent('id')
  })

  it('guest setLocale clears empty or invalid lang params while keeping the chosen locale (#1093)', () => {
    for (const search of ['?lang=', '?lang=xx']) {
      window.history.replaceState(null, '', `/promos${search}`)
      seedStoredLocale('id')
      const replaceStateSpy = vi.spyOn(window.history, 'replaceState')
      const i18n = createI18nInstance('id')

      function ShellHarness() {
        const { locale, setLocale } = useAppShell()
        return (
          <div>
            <span data-testid="shell-locale">{locale}</span>
            <button type="button" onClick={() => setLocale('en')}>
              Switch to English
            </button>
          </div>
        )
      }

      render(
        <I18nextProvider i18n={i18n}>
          <AppShellProvider initialLocale="id">
            <ShellHarness />
          </AppShellProvider>
        </I18nextProvider>
      )

      fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }))
      expect(screen.getByTestId('shell-locale')).toHaveTextContent('en')
      expect(new URLSearchParams(window.location.search).has('lang')).toBe(false)
      expect(readGuestStoreSafe().locale).toBe('en')
      expect(replaceStateSpy).toHaveBeenCalledTimes(1)

      cleanup()
      replaceStateSpy.mockRestore()
    }
  })

  it('setLocale leaves the URL and history state untouched when no lang param exists (#1093)', () => {
    const initialState = {
      __TSR_index: 1,
      __TSR_key: 'tsr-key-1',
      key: 'tsr-key-1',
      marker: 'keep',
    }
    window.history.replaceState(initialState, '', '/promos?q=x#h')
    seedStoredLocale('id')
    const replaceStateSpy = vi.spyOn(window.history, 'replaceState')
    const pushStateSpy = vi.spyOn(window.history, 'pushState')
    const i18n = createI18nInstance('id')

    function ShellHarness() {
      const { locale, setLocale } = useAppShell()
      return (
        <div>
          <span data-testid="shell-locale">{locale}</span>
          <button type="button" onClick={() => setLocale('en')}>
            Switch to English
          </button>
        </div>
      )
    }

    render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }))
    expect(screen.getByTestId('shell-locale')).toHaveTextContent('en')
    expect(replaceStateSpy).not.toHaveBeenCalled()
    expect(pushStateSpy).not.toHaveBeenCalled()
    expect(window.history.state).toEqual(initialState)
    const url = new URL(window.location.href)
    expect(url.pathname).toBe('/promos')
    expect(url.search).toBe('?q=x')
    expect(url.hash).toBe('#h')
    expect(readGuestStoreSafe().locale).toBe('en')
  })

  it('signed-in setLocale with persistGuest: false clears the stale lang param without writing guest storage (#1093)', () => {
    window.history.replaceState(null, '', '/profile?lang=en&tab=prefs#language')
    seedStoredLocale('en')
    const storedBefore = window.localStorage.getItem(GUEST_STORE_KEY)
    const i18n = createI18nInstance('en')

    function ShellHarness() {
      const { locale, setLocale } = useAppShell()
      return (
        <div>
          <span data-testid="shell-locale">{locale}</span>
          <button type="button" onClick={() => setLocale('id', { persistGuest: false })}>
            Switch to Indonesian
          </button>
        </div>
      )
    }

    render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="en">
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )

    expect(screen.getByTestId('shell-locale')).toHaveTextContent('en')
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Indonesian' }))

    expect(screen.getByTestId('shell-locale')).toHaveTextContent('id')
    expect(i18n.language).toBe('id')
    expect(document.documentElement.lang).toBe('id')
    const url = new URL(window.location.href)
    expect(url.pathname).toBe('/profile')
    expect(url.searchParams.get('lang')).toBeNull()
    expect(url.searchParams.get('tab')).toBe('prefs')
    expect(url.hash).toBe('#language')
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBe(storedBefore)
  })

  it('guest setRegionId clears a stale regionId param and beats the initial URL scope (#1246)', () => {
    window.history.replaceState(
      { __TSR_index: 2, marker: 'keep' },
      '',
      `/profile?regionId=${FIXTURE_REGION_JKT_ID}&tab=prefs#wilayah`
    )
    seedStoredLocale('id', FIXTURE_REGION_JKT_ID)
    const i18n = createI18nInstance('id')

    function ShellHarness() {
      const { regionId, setRegionId } = useAppShell()
      return (
        <div>
          <span data-testid="shell-region">{regionId ?? 'none'}</span>
          <button type="button" onClick={() => setRegionId(FIXTURE_REGION_SBY_ID)}>
            Switch to Surabaya
          </button>
          <button type="button" onClick={() => setRegionId(null)}>
            Clear region
          </button>
        </div>
      )
    }

    const first = render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id" initialRegionId={FIXTURE_REGION_JKT_ID}>
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )

    expect(screen.getByTestId('shell-region')).toHaveTextContent(FIXTURE_REGION_JKT_ID)
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Surabaya' }))

    expect(screen.getByTestId('shell-region')).toHaveTextContent(FIXTURE_REGION_SBY_ID)
    const url = new URL(window.location.href)
    expect(url.pathname).toBe('/profile')
    expect(url.searchParams.get('regionId')).toBeNull()
    expect(url.searchParams.get('tab')).toBe('prefs')
    expect(url.hash).toBe('#wilayah')
    expect(window.history.state.marker).toBe('keep')
    expect(readGuestStoreSafe().retailerRegionId).toBe(FIXTURE_REGION_SBY_ID)

    // Clearing the choice to "all regions" must not resurrect the stale
    // initial URL scope either.
    fireEvent.click(screen.getByRole('button', { name: 'Clear region' }))
    expect(screen.getByTestId('shell-region')).toHaveTextContent('none')
    expect(readGuestStoreSafe().retailerRegionId).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Surabaya' }))

    // Reloading the cleaned URL resolves the persisted guest region.
    first.unmount()
    window.history.replaceState(null, '', '/profile?tab=prefs#wilayah')
    render(
      <I18nextProvider i18n={createI18nInstance('id')}>
        <AppShellProvider initialLocale="id">
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )
    expect(screen.getByTestId('shell-region')).toHaveTextContent(FIXTURE_REGION_SBY_ID)
  })

  it('lets a persisted guest all-regions null beat the stale initial URL scope after navigation (#1246)', () => {
    window.history.replaceState(null, '', `/promos?regionId=${FIXTURE_REGION_JKT_ID}`)
    seedStoredLocale('id', null)
    const i18n = createI18nInstance('id')

    function ShellHarness() {
      const { regionId } = useAppShell()
      return <span data-testid="shell-region">{regionId ?? 'none'}</span>
    }

    render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id" initialRegionId={FIXTURE_REGION_JKT_ID}>
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )

    // The explicit URL scope wins while it is present.
    expect(screen.getByTestId('shell-region')).toHaveTextContent(FIXTURE_REGION_JKT_ID)

    // Once the URL param is gone, the guest's persisted all-regions choice must
    // win over the stale initial/SSR region fallback.
    act(() => {
      window.history.replaceState(null, '', '/promos')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(screen.getByTestId('shell-region')).toHaveTextContent('none')
    expect(readGuestStoreSafe().retailerRegionId).toBeNull()
  })

  it('re-derives the explicit URL override on popstate back/forward without a router history (#1093)', () => {
    window.history.replaceState(null, '', '/promos')
    seedStoredLocale('id')
    const i18n = createI18nInstance('id')

    function ShellHarness() {
      const { locale } = useAppShell()
      return <span data-testid="shell-locale">{locale}</span>
    }

    render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )

    expect(screen.getByTestId('shell-locale')).toHaveTextContent('id')
    act(() => {
      window.history.replaceState(null, '', '/promos?lang=en')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(screen.getByTestId('shell-locale')).toHaveTextContent('en')

    act(() => {
      window.history.replaceState(null, '', '/promos')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(screen.getByTestId('shell-locale')).toHaveTextContent('id')
  })

  it('re-derives the explicit URL override on client-side router navigation and falls back when removed (#1093)', () => {
    window.history.replaceState(null, '', '/promos')
    seedStoredLocale('en')
    const queryClient = createWebQueryClient()
    const history = createMemoryHistory({ initialEntries: ['/promos'] })
    const router = createAppRouter({ queryClient, history })
    const i18n = createI18nInstance('id')

    function ShellHarness() {
      const { locale } = useAppShell()
      return <span data-testid="shell-locale">{locale}</span>
    }

    render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id" router={router}>
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )

    // No URL param: the persisted guest locale wins.
    expect(screen.getByTestId('shell-locale')).toHaveTextContent('en')

    act(() => {
      history.replace('/promos?lang=id')
    })
    expect(screen.getByTestId('shell-locale')).toHaveTextContent('id')
    expect(i18n.language).toBe('id')

    act(() => {
      history.replace('/promos?q=promo')
    })
    expect(screen.getByTestId('shell-locale')).toHaveTextContent('en')
    expect(i18n.language).toBe('en')
  })

  it('clears a stale lang param through the router without a scroll reset or stale search (#1093)', async () => {
    window.history.replaceState(
      { __TSR_index: 0, __TSR_key: 'tsr-key', key: 'tsr-key', marker: 'keep' },
      '',
      '/privacy?lang=en&tab=prefs#section'
    )
    seedStoredLocale('id')
    const queryClient = createWebQueryClient()
    const router = createAppRouter({ queryClient })
    const i18n = createI18nInstance('en')
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})

    function ShellHarness() {
      const { locale, setLocale } = useAppShell()
      return (
        <div>
          <span data-testid="shell-locale">{locale}</span>
          <button type="button" onClick={() => setLocale('id')}>
            Switch to Indonesian
          </button>
        </div>
      )
    }

    const view = render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <AppShellProvider initialLocale="en" router={router}>
            <RouterProvider router={router} />
            <ShellHarness />
          </AppShellProvider>
        </I18nextProvider>
      </QueryClientProvider>
    )

    try {
      expect(await screen.findByText('Privacy & Data Transparency')).toBeInTheDocument()
      await waitFor(() => {
        expect(router.state.status).toBe('idle')
      })
      scrollToSpy.mockClear()

      expect(screen.getByTestId('shell-locale')).toHaveTextContent('en')
      fireEvent.click(screen.getByRole('button', { name: 'Switch to Indonesian' }))

      await waitFor(() => {
        expect(screen.getByTestId('shell-locale')).toHaveTextContent('id')
        expect(router.state.status).toBe('idle')
        expect(new URLSearchParams(window.location.search).get('lang')).toBeNull()
      })
      const routerSearch = new URLSearchParams(router.state.location.searchStr)
      expect(routerSearch.get('lang')).toBeNull()
      expect(routerSearch.get('tab')).toBe('prefs')
      expect(router.state.location.hash).toBe('section')
      const url = new URL(window.location.href)
      expect(url.pathname).toBe('/privacy')
      expect(url.searchParams.get('lang')).toBeNull()
      expect(url.searchParams.get('tab')).toBe('prefs')
      expect(url.hash).toBe('#section')
      expect(scrollToSpy).not.toHaveBeenCalled()
      expect(window.history.state.marker).toBe('keep')
      expect(window.history.state.__TSR_index).toBe(0)
      expect(readGuestStoreSafe().locale).toBe('id')
    } finally {
      view.unmount()
      router.history.destroy()
    }
  })

  it('OfferTile chooses the card image in packshot → evidence tile → illustrative → placeholder order', async () => {
    const Wrapper = await createRouterWrapper()

    const { rerender } = render(
      <Wrapper>
        <OfferTile offer={OFFER_EXACT_PACKSHOT_WITH_BBOX} />
      </Wrapper>
    )
    const exactImg = screen.getByRole('img', { name: /Sania Minyak Goreng Pouch/i })
    expect(exactImg).toHaveAttribute('src', '/demo/products/sania-minyak-goreng-2l.webp')
    expect(exactImg).toHaveClass('h-full', 'w-full', 'object-cover', 'object-top')
    expect(exactImg).not.toHaveClass('object-contain')
    expect(exactImg.parentElement).not.toHaveClass('bg-surface-2')
    expect(exactImg.parentElement?.className).toMatch(/a1-media-(gold|berry)/)
    expect(screen.queryByTestId('offer-evidence-badge')).not.toBeInTheDocument()
    expect(screen.queryByTestId('illustrative-photo-badge')).not.toBeInTheDocument()

    const tileOnlyTileUrl = OFFER_TILE_ONLY.evidence.find((entry) => entry.tileUrl)?.tileUrl
    expect(tileOnlyTileUrl).toBeTruthy()
    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_TILE_ONLY} />
      </Wrapper>
    )
    const tileImg = screen.getByRole('img', { name: /Tepung Terigu Serbaguna/i })
    expect(tileImg.getAttribute('src')).toBe(tileOnlyTileUrl)
    expect(tileImg.getAttribute('src')).not.toBe(OFFER_TILE_ONLY.evidence[0]?.url)
    expect(tileImg).toHaveClass('h-full', 'w-full', 'object-contain')
    expect(tileImg).not.toHaveClass('object-cover')
    expect(tileImg.parentElement).toHaveClass('bg-surface-2')
    expect(tileImg.parentElement).not.toHaveClass('a1-media-gold', 'a1-media-berry')
    // Evidence tiles carry no badge (owner refinement 2026-12-27): the
    // retired "Dari brosur" label and its test id must stay gone.
    expect(screen.queryByText('Dari brosur')).not.toBeInTheDocument()
    expect(screen.queryByTestId('offer-evidence-badge')).not.toBeInTheDocument()
    expect(screen.queryByTestId('illustrative-photo-badge')).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_TILE_WITH_ILLUSTRATIVE} />
      </Wrapper>
    )
    const tileWinsImg = screen.getByRole('img', { name: /Mie Telur Kering/i })
    expect(tileWinsImg.getAttribute('src')).toBe(OFFER_TILE_WITH_ILLUSTRATIVE.evidence[0]?.tileUrl)
    expect(tileWinsImg).toHaveClass('h-full', 'w-full', 'object-contain')
    expect(screen.queryByText('Dari brosur')).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_ILLUSTRATIVE_WITH_BBOX} />
      </Wrapper>
    )
    const illustrativeImg = screen.getByRole('img', { name: /Ikan Fillet Pangasius\/Dori/i })
    expect(illustrativeImg.getAttribute('src')).toBe(
      OFFER_ILLUSTRATIVE_WITH_BBOX.product.image?.url
    )
    expect(illustrativeImg.getAttribute('src')).not.toBe(
      OFFER_ILLUSTRATIVE_WITH_BBOX.evidence[0]?.url
    )
    expect(illustrativeImg).toHaveClass('h-full', 'w-full', 'object-cover', 'object-top')
    expect(screen.queryByTestId('offer-evidence-badge')).not.toBeInTheDocument()
    expect(screen.queryByTestId('illustrative-photo-badge')).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_MISSING_IMAGE} />
      </Wrapper>
    )
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByTestId('offer-evidence-badge')).not.toBeInTheDocument()
    expect(screen.getByTestId('offer-tile').querySelector('svg.lucide-package')).not.toBeNull()

    // Evidence with a full brochure page URL but no tileUrl or image renders the placeholder.
    expect(OFFER_NULL_CATEGORY.evidence[0]?.url).not.toBeNull()
    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_NULL_CATEGORY} />
      </Wrapper>
    )
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByTestId('offer-evidence-badge')).not.toBeInTheDocument()
  })

  it('OfferTile renders no evidence badge text in English either', async () => {
    const Wrapper = await createRouterWrapper('en')
    render(
      <Wrapper>
        <OfferTile offer={OFFER_TILE_ONLY} />
      </Wrapper>
    )
    expect(screen.getByRole('img', { name: /Tepung Terigu Serbaguna/i })).toHaveClass(
      'h-full',
      'w-full',
      'object-contain'
    )
    expect(screen.queryByText('From brochure')).not.toBeInTheDocument()
    expect(screen.queryByTestId('offer-evidence-badge')).not.toBeInTheDocument()
  })

  it('OfferTile falls through failed packshot and tile images to the next kind and then the placeholder', async () => {
    const Wrapper = await createRouterWrapper()
    const { rerender } = render(
      <Wrapper>
        <OfferTile offer={OFFER_EXACT_PACKSHOT_WITH_BBOX} />
      </Wrapper>
    )
    const packshot = screen.getByRole('img', { name: /Sania Minyak Goreng Pouch/i })
    expect(packshot).toHaveAttribute('src', '/demo/products/sania-minyak-goreng-2l.webp')
    fireEvent.error(packshot)
    const tileAfterPackshot = screen.getByRole('img', { name: /Sania Minyak Goreng Pouch/i })
    expect(tileAfterPackshot.getAttribute('src')).toBe(
      OFFER_EXACT_PACKSHOT_WITH_BBOX.evidence[0]?.tileUrl
    )
    expect(tileAfterPackshot).toHaveClass('h-full', 'w-full', 'object-contain')
    expect(tileAfterPackshot.parentElement).toHaveClass('bg-surface-2')
    expect(screen.queryByText('Dari brosur')).not.toBeInTheDocument()
    fireEvent.error(tileAfterPackshot)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByTestId('offer-evidence-badge')).not.toBeInTheDocument()
    expect(screen.getByTestId('offer-tile').querySelector('svg.lucide-package')).not.toBeNull()

    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_TILE_WITH_ILLUSTRATIVE} />
      </Wrapper>
    )
    const tileImg = screen.getByRole('img', { name: /Mie Telur Kering/i })
    expect(tileImg.getAttribute('src')).toBe(OFFER_TILE_WITH_ILLUSTRATIVE.evidence[0]?.tileUrl)
    fireEvent.error(tileImg)
    const illustrativeImg = screen.getByRole('img', { name: /Mie Telur Kering/i })
    expect(illustrativeImg.getAttribute('src')).toBe(
      OFFER_TILE_WITH_ILLUSTRATIVE.product.image?.url
    )
    expect(illustrativeImg).toHaveClass('h-full', 'w-full', 'object-cover', 'object-top')
    expect(illustrativeImg.parentElement?.className).toMatch(/a1-media-(gold|berry)/)
    expect(screen.queryByTestId('offer-evidence-badge')).not.toBeInTheDocument()
    fireEvent.error(illustrativeImg)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByTestId('offer-evidence-badge')).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_TILE_ONLY} />
      </Wrapper>
    )
    const tileOnlyImg = screen.getByRole('img', { name: /Tepung Terigu Serbaguna/i })
    fireEvent.error(tileOnlyImg)
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.queryByTestId('offer-evidence-badge')).not.toBeInTheDocument()
  })

  it('computePaddedCropBox adds 12% padding clamped to [0,1] and BrochureCropPreview hides for null bbox', () => {
    expect(computePaddedCropBox(null)).toBeNull()
    expect(computePaddedCropBox([0.5, 0.2, 0.3, 0.8])).toBeNull()
    expect(computePaddedCropBox([0, 0, 1.2, 1])).toBeNull()

    const padded = computePaddedCropBox([0.2, 0.2, 0.6, 0.6], 0.12)
    expect(padded).not.toBeNull()
    expect(padded!.crop[0]).toBeCloseTo(0.152, 4)
    expect(padded!.crop[1]).toBeCloseTo(0.152, 4)
    expect(padded!.crop[2]).toBeCloseTo(0.648, 4)
    expect(padded!.crop[3]).toBeCloseTo(0.648, 4)

    const { container, rerender } = render(
      <BrochureCropPreview imageUrl="data:image/svg+xml;utf8,<svg/>" bbox={null} alt="crop" />
    )
    expect(container).toBeEmptyDOMElement()

    rerender(
      <BrochureCropPreview
        imageUrl="data:image/svg+xml;utf8,<svg/>"
        bbox={[0.2, 0.2, 0.6, 0.6]}
        alt="crop"
      />
    )
    expect(screen.getByTestId('brochure-crop-preview')).toBeInTheDocument()
  })

  it('AppShellContext supports null shopping count fallback and resetSessionState (G3/G5)', () => {
    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        locale: 'id',
        retailerRegionId: null,
        watchlistItems: [],
        shoppingList: {
          updatedAt: '2026-12-01T00:00:00.000Z',
          items: [
            {
              localId: 'g-1',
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
    )

    const i18n = createI18nInstance('id')
    function ShellHarness() {
      const {
        locale,
        regionId,
        uncheckedShoppingCount,
        setLocale,
        setRegionId,
        setUncheckedShoppingCount,
        resetSessionState,
      } = useAppShell()
      return (
        <div>
          <span data-testid="loc">{locale}</span>
          <span data-testid="reg">{regionId ?? 'none'}</span>
          <span data-testid="cnt">{uncheckedShoppingCount}</span>
          <button
            type="button"
            onClick={() => {
              setLocale('en', { persistGuest: false })
              setRegionId('r-1', { persistGuest: false })
              setUncheckedShoppingCount(5)
            }}
          >
            Override
          </button>
          <button type="button" onClick={() => setUncheckedShoppingCount(null)}>
            Clear count
          </button>
          <button type="button" onClick={() => resetSessionState()}>
            Reset
          </button>
        </div>
      )
    }

    render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <ShellHarness />
        </AppShellProvider>
      </I18nextProvider>
    )

    expect(screen.getByTestId('cnt')).toHaveTextContent('1')
    fireEvent.click(screen.getByRole('button', { name: 'Override' }))
    expect(screen.getByTestId('loc')).toHaveTextContent('en')
    expect(screen.getByTestId('reg')).toHaveTextContent('r-1')
    expect(screen.getByTestId('cnt')).toHaveTextContent('5')

    fireEvent.click(screen.getByRole('button', { name: 'Clear count' }))
    expect(screen.getByTestId('cnt')).toHaveTextContent('1')

    fireEvent.click(screen.getByRole('button', { name: 'Override' }))
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(screen.getByTestId('loc')).toHaveTextContent('id')
    expect(screen.getByTestId('reg')).toHaveTextContent('none')
    expect(screen.getByTestId('cnt')).toHaveTextContent('1')
  })

  it('AppShell syncs bottom-nav shopping badge from signed-in default list when hint cookie is present (G5)', async () => {
    document.cookie = `${SESSION_HINT_COOKIE_NAME}=1; Path=/`
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/account/me') {
        return new Response(
          JSON.stringify({ user_id: 'u-badge', email: 'badge@rumaq.test', roles: ['user'] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url.startsWith('/account/lists')) {
        return new Response(
          JSON.stringify({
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
                  { id: 'i-1', checked: false },
                  { id: 'i-2', checked: true },
                  { id: 'i-3', checked: false },
                  { id: 'i-4', checked: false },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    })

    const Wrapper = await createRouterWrapper()
    render(
      <Wrapper>
        <AppShell>
          <div>Content</div>
        </AppShell>
      </Wrapper>
    )
    const shoppingNav = await screen.findByRole('link', { name: /^Belanja/ })
    await waitFor(() => {
      expect(shoppingNav).toHaveTextContent('3')
      expect(shoppingNav).toHaveAttribute('aria-label', 'Belanja, 3 belum selesai')
    })
  })

  it('AppShell points the Belanja tab at the remembered personal segment', async () => {
    window.localStorage.setItem('rumaq:last-personal-tab', '/watchlist')
    renderWithRouter('/')
    const nav = await screen.findByRole('navigation', { name: 'Navigasi bawah' })
    expect(within(nav).getByRole('link', { name: 'Belanja' })).toHaveAttribute('href', '/watchlist')
  })

  it('AppShell points the Promo tab at the remembered Promo filters and search', async () => {
    window.localStorage.setItem(
      'rumaq:last-promo-search',
      JSON.stringify({ category: 'sembako', q: 'sania', sort: 'price_asc' })
    )
    renderWithRouter('/')
    const nav = await screen.findByRole('navigation', { name: 'Navigasi bawah' })
    const href = within(nav).getByRole('link', { name: 'Promo' }).getAttribute('href') ?? ''
    const url = new URL(href, 'http://x')
    expect(url.pathname).toBe('/promos')
    expect(url.searchParams.get('category')).toBe('sembako')
    expect(url.searchParams.get('q')).toBe('sania')
    expect(url.searchParams.get('sort')).toBe('price_asc')
  })

  it('AppShell ignores a stale remembered product detail and keeps Promo on the list', async () => {
    window.localStorage.setItem('rumaq:last-promo-route', '/products/prod-detail-1')
    window.localStorage.setItem(
      'rumaq:last-promo-search',
      JSON.stringify({ category: 'sembako', q: 'sania' })
    )
    renderWithRouter('/')
    const nav = await screen.findByRole('navigation', { name: 'Navigasi bawah' })
    const promoLink = within(nav).getByRole('link', { name: 'Promo' })
    const url = new URL(promoLink.getAttribute('href') ?? '', 'http://x')
    expect(url.pathname).toBe('/promos')
    expect(url.searchParams.get('category')).toBe('sembako')
    expect(url.searchParams.get('q')).toBe('sania')
    expect(promoLink).not.toHaveAttribute('aria-current', 'page')
  })

  it('AppShell makes zero /account/* requests for pure guests without hint cookie (G1/G5)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    })

    const Wrapper = await createRouterWrapper()
    render(
      <Wrapper>
        <AppShell>
          <div>Content</div>
        </AppShell>
      </Wrapper>
    )
    await screen.findByRole('link', { name: 'Belanja' })
    const accountCalls = fetchSpy.mock.calls.filter(([input]) =>
      String(input).includes('/account/')
    )
    expect(accountCalls).toHaveLength(0)
  })

  it('AppShell applies signed-in account locale/region on mount and re-initialization without writing guest storage (S2)', async () => {
    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        locale: 'id',
        retailerRegionId: FIXTURE_REGION_JKT_ID,
        watchlistItems: [],
        shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
      })
    )
    setSignedInHint()
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/account/me') {
        return json({ user_id: 'u-sync', email: 'sync@rumaq.test', roles: ['user'] })
      }
      if (url === '/account/settings') {
        return json({
          locale: 'en',
          retailerRegionId: FIXTURE_REGION_SBY_ID,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.startsWith('/account/lists')) {
        return json({ lists: [] })
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    })

    function PreferenceProbe() {
      const { locale, regionId } = useAppShell()
      return (
        <div>
          <span data-testid="account-sync-locale">{locale}</span>
          <span data-testid="account-sync-region">{regionId ?? 'none'}</span>
        </div>
      )
    }

    const renderShell = async () => {
      const Wrapper = await createRouterWrapper()
      return render(
        <Wrapper>
          <AppShell>
            <div>Content</div>
          </AppShell>
          <PreferenceProbe />
        </Wrapper>
      )
    }

    const first = await renderShell()
    await waitFor(() => {
      expect(screen.getByTestId('account-sync-locale')).toHaveTextContent('en')
      expect(screen.getByTestId('account-sync-region')).toHaveTextContent(FIXTURE_REGION_SBY_ID)
      expect(document.documentElement.lang).toBe('en')
    })
    expect(fetchSpy.mock.calls.some(([input]) => String(input) === '/account/settings')).toBe(true)
    expect(readGuestStoreSafe()).toMatchObject({
      locale: 'id',
      retailerRegionId: FIXTURE_REGION_JKT_ID,
    })

    // Re-initialize the shell with a fresh query client, router, and i18n
    // instance, matching a reload/new tab that starts from the SSR `id` default.
    first.unmount()
    document.documentElement.lang = 'id'

    const second = await renderShell()
    await waitFor(() => {
      expect(screen.getByTestId('account-sync-locale')).toHaveTextContent('en')
      expect(screen.getByTestId('account-sync-region')).toHaveTextContent(FIXTURE_REGION_SBY_ID)
      expect(document.documentElement.lang).toBe('en')
    })
    expect(readGuestStoreSafe()).toMatchObject({
      locale: 'id',
      retailerRegionId: FIXTURE_REGION_JKT_ID,
    })
    second.unmount()
  })

  it('AppShell keeps guest preferences when the signed-in account settings are unsaved (version 0)', async () => {
    seedStoredLocale('en', FIXTURE_REGION_SBY_ID)
    setSignedInHint()
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/account/me') {
        return json({ user_id: 'u-unsaved', email: 'unsaved@rumaq.test', roles: ['user'] })
      }
      if (url === '/account/settings') {
        return json({ locale: 'id', retailerRegionId: null, version: 0, updatedAt: null })
      }
      if (url.startsWith('/account/lists')) {
        return json({ lists: [] })
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    })

    function PreferenceProbe() {
      const { locale, regionId } = useAppShell()
      return (
        <div>
          <span data-testid="account-unsaved-locale">{locale}</span>
          <span data-testid="account-unsaved-region">{regionId ?? 'none'}</span>
        </div>
      )
    }

    const Wrapper = await createRouterWrapper('en')
    render(
      <Wrapper>
        <AppShell>
          <div>Content</div>
        </AppShell>
        <PreferenceProbe />
      </Wrapper>
    )
    await waitFor(() => {
      expect(fetchSpy.mock.calls.some(([input]) => String(input) === '/account/settings')).toBe(
        true
      )
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByTestId('account-unsaved-locale')).toHaveTextContent('en')
    expect(screen.getByTestId('account-unsaved-region')).toHaveTextContent(FIXTURE_REGION_SBY_ID)
    expect(document.documentElement.lang).toBe('en')
    expect(readGuestStoreSafe()).toMatchObject({
      locale: 'en',
      retailerRegionId: FIXTURE_REGION_SBY_ID,
    })
  })

  it('ignores a saved signed-in account region that is not a valid UUID (#1246)', async () => {
    setSignedInHint()
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/account/me') {
        return json({ user_id: 'u-invalid-region', email: 'badregion@rumaq.test', roles: ['user'] })
      }
      if (url === '/account/settings') {
        return json({
          locale: 'en',
          retailerRegionId: 'not-a-uuid',
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.startsWith('/account/lists')) {
        return json({ lists: [] })
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    })

    function PreferenceProbe() {
      const { locale, regionId } = useAppShell()
      return (
        <div>
          <span data-testid="invalid-region-locale">{locale}</span>
          <span data-testid="invalid-region-region">{regionId ?? 'none'}</span>
        </div>
      )
    }

    const Wrapper = await createRouterWrapper()
    render(
      <Wrapper>
        <AppShell>
          <div>Content</div>
        </AppShell>
        <PreferenceProbe />
      </Wrapper>
    )
    await waitFor(() => {
      expect(screen.getByTestId('invalid-region-locale')).toHaveTextContent('en')
    })
    expect(screen.getByTestId('invalid-region-region')).toHaveTextContent('none')
    expect(fetchSpy.mock.calls.some(([input]) => String(input).includes('not-a-uuid'))).toBe(false)
  })

  it('keeps an explicit URL ?lang= over the saved signed-in account locale (S2)', async () => {
    window.history.replaceState(null, '', '/promos?lang=id')
    setSignedInHint()
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/account/me') {
        return json({ user_id: 'u-lang', email: 'lang@rumaq.test', roles: ['user'] })
      }
      if (url === '/account/settings') {
        return json({
          locale: 'en',
          retailerRegionId: FIXTURE_REGION_SBY_ID,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.startsWith('/account/lists')) {
        return json({ lists: [] })
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    })

    function PreferenceProbe() {
      const { locale, regionId } = useAppShell()
      return (
        <div>
          <span data-testid="url-override-locale">{locale}</span>
          <span data-testid="url-override-region">{regionId ?? 'none'}</span>
        </div>
      )
    }

    const Wrapper = await createRouterWrapper()
    render(
      <Wrapper>
        <AppShell>
          <div>Content</div>
        </AppShell>
        <PreferenceProbe />
      </Wrapper>
    )
    // Wait until the saved account region has been applied; the URL ?lang=id
    // must still win over the account locale `en`.
    await waitFor(() => {
      expect(screen.getByTestId('url-override-region')).toHaveTextContent(FIXTURE_REGION_SBY_ID)
    })
    expect(screen.getByTestId('url-override-locale')).toHaveTextContent('id')
    expect(document.documentElement.lang).toBe('id')
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
  })

  it('keeps an explicit URL ?regionId= over the saved signed-in account region (S2)', async () => {
    window.history.replaceState(null, '', `/?regionId=${FIXTURE_REGION_JKT_ID}`)
    setSignedInHint()
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/account/me') {
        return json({ user_id: 'u-region', email: 'region@rumaq.test', roles: ['user'] })
      }
      if (url === '/account/settings') {
        return json({
          locale: 'en',
          retailerRegionId: FIXTURE_REGION_SBY_ID,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.startsWith('/account/lists')) {
        return json({ lists: [] })
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    })

    function PreferenceProbe() {
      const { locale, regionId } = useAppShell()
      return (
        <div>
          <span data-testid="url-region-locale">{locale}</span>
          <span data-testid="url-region-region">{regionId ?? 'none'}</span>
        </div>
      )
    }

    const Wrapper = await createRouterWrapper()
    render(
      <Wrapper>
        <AppShell>
          <div>Content</div>
        </AppShell>
        <PreferenceProbe />
      </Wrapper>
    )
    // The saved account locale applies once settings resolve; the explicit
    // URL ?regionId= still wins over the saved account region.
    await waitFor(() => {
      expect(screen.getByTestId('url-region-locale')).toHaveTextContent('en')
    })
    expect(screen.getByTestId('url-region-region')).toHaveTextContent(FIXTURE_REGION_JKT_ID)
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
  })

  it('clears signed-in account preferences when the session hint clears without touching guest storage (S2)', async () => {
    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        locale: 'id',
        retailerRegionId: FIXTURE_REGION_JKT_ID,
        watchlistItems: [],
        shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
      })
    )
    setSignedInHint()
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/account/me') {
        return json({ user_id: 'u-signout', email: 'signout@rumaq.test', roles: ['user'] })
      }
      if (url === '/account/settings') {
        return json({
          locale: 'en',
          retailerRegionId: FIXTURE_REGION_SBY_ID,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.startsWith('/account/lists')) {
        return json({ lists: [] })
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    })

    function PreferenceProbe() {
      const { locale, regionId } = useAppShell()
      return (
        <div>
          <span data-testid="hint-clear-locale">{locale}</span>
          <span data-testid="hint-clear-region">{regionId ?? 'none'}</span>
        </div>
      )
    }

    const Wrapper = await createRouterWrapper()
    render(
      <Wrapper>
        <AppShell>
          <div>Content</div>
        </AppShell>
        <PreferenceProbe />
      </Wrapper>
    )
    await waitFor(() => {
      expect(screen.getByTestId('hint-clear-locale')).toHaveTextContent('en')
      expect(screen.getByTestId('hint-clear-region')).toHaveTextContent(FIXTURE_REGION_SBY_ID)
    })

    act(() => {
      clearSignedInHint()
    })

    await waitFor(() => {
      expect(screen.getByTestId('hint-clear-locale')).toHaveTextContent('id')
      expect(screen.getByTestId('hint-clear-region')).toHaveTextContent(FIXTURE_REGION_JKT_ID)
    })
    expect(document.documentElement.lang).toBe('id')
    expect(readGuestStoreSafe()).toMatchObject({
      locale: 'id',
      retailerRegionId: FIXTURE_REGION_JKT_ID,
    })
  })

  it('OfferTile clamps names, keeps size untruncated, floors text at 12px, and pins media framing (issue #1000)', async () => {
    const Wrapper = await createRouterWrapper()

    const { container, rerender } = render(
      <Wrapper>
        <OfferTile offer={OFFER_LONG} />
      </Wrapper>
    )

    // Card price contract (#1038 M2, fixed by #1014): the promo price is 22px
    // and the struck reference price sits at the 12px floor, visible at every
    // width (never hidden below 380px).
    const promoPrice = screen.getByText('Rp 35.500')
    expect(promoPrice).toHaveClass('sr-only')
    expect(promoPrice.parentElement).toHaveClass('text-[22px]', 'font-extrabold', 'text-berry-deep')
    const referencePrice = screen.getAllByText('Rp 52.900')[0]
    const referencePriceEl = referencePrice.closest('s')
    expect(referencePriceEl).not.toBeNull()
    expect(referencePriceEl).toHaveClass('text-xs')
    expect(referencePriceEl).not.toHaveClass('hidden')
    expect(referencePriceEl?.getAttribute('class') ?? '').not.toMatch(/380px/)

    // Combined Brand + Product title: clamped to two lines, never single-line truncated…
    const titleEl = screen.getByText(/^Rinso Molto Anti Noda Deterjen Cair Konsentrat/)
    expect(titleEl.tagName).toBe('STRONG')
    expect(titleEl).toHaveClass('line-clamp-2', 'text-[15.5px]', 'font-extrabold')
    expect(titleEl).not.toHaveClass('truncate')
    // …and size/format is a separate element that is never truncated. The
    // non-canonical pack label is dropped at render time (#1039).
    const sizeEl = screen.getByText('1.65 L')
    expect(sizeEl).not.toHaveClass('truncate')
    expect(sizeEl).not.toHaveClass('line-clamp-1')
    expect(sizeEl).not.toHaveClass('line-clamp-2')

    // One enabled store: the whole footer (store badge + Termurah) is hidden.
    expect(screen.queryByText('Super Indo')).not.toBeInTheDocument()
    expect(screen.queryByText('Termurah')).not.toBeInTheDocument()
    // Quantity-limit detail left the tile; the product page owns it.
    expect(screen.queryByText('Maks 3 barang')).not.toBeInTheDocument()
    assertNoSub12pxText(container)

    // Badge-bearing card (QA-F1 of QA run #1031): with an asOf inside the offer window
    // the expiry pill mounts and must also sit at the 12px floor, never text-[10px].
    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_LONG} asOf="2026-12-01" />
      </Wrapper>
    )
    const expiryBadge = screen.getByTestId('expiry-badge')
    expect(expiryBadge).toHaveTextContent('3 hari')
    // Same badge as the brochure card (owner refinement 2026-12-27): the A1
    // gold-washed tone with the gold-pill shadow.
    expect(expiryBadge).toHaveClass(
      'text-xs',
      'border',
      'border-a1-gold-line-mid',
      'bg-a1-gold-wash-13',
      'font-bold',
      'text-gold-ink',
      'shadow-[var(--a1-shadow-gold-pill)]'
    )
    expect(expiryBadge.querySelector('svg.lucide-clock')).toHaveClass('text-gold-ink')
    // The expiry and discount pills sit in the badge row under the price,
    // never on the media; with one store the media carries no overlay.
    const tile = screen.getByTestId('offer-tile')
    const discountPill = within(tile).getByText(/^-\d+%$/)
    expect(discountPill).toHaveClass('a1-gold-pill', 'bg-gold-soft', 'text-xs')
    expect(discountPill).not.toHaveClass('absolute', 'left-2', 'top-2')
    const media = tile.querySelector('a')?.firstElementChild as HTMLElement
    const badgeRow = expiryBadge.parentElement as HTMLElement
    expect(badgeRow).toHaveClass('flex', 'flex-wrap', 'items-center', 'mt-[7px]')
    expect(badgeRow.contains(discountPill)).toBe(true)
    expect(media.contains(expiryBadge)).toBe(false)
    expect(media.querySelector('.a1-gold-pill')).toBeNull()
    expect(media.querySelectorAll('.absolute')).toHaveLength(0)
    expect(
      screen.getByText('Rp 35.500').compareDocumentPosition(badgeRow) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(within(tile).getAllByTestId('expiry-badge')).toHaveLength(1)
    assertNoSub12pxText(container)

    // Two stores and the cheapest offer: the short name overlays the media
    // top-left while Termurah sits in the badge row directly after the
    // discount chip (owner refinement 2026-12-28).
    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_SANIA} enabledPublicStoreCount={2} isCheapestAcrossStores />
      </Wrapper>
    )
    const storeTile = screen.getByTestId('offer-tile')
    const storeMedia = storeTile.querySelector('a')?.firstElementChild as HTMLElement
    const storeBadge = screen.getByText('Super Indo')
    const storeBadgeRoot = storeBadge.parentElement as HTMLElement
    expect(storeBadgeRoot).toHaveClass('absolute', 'left-2', 'top-2', 'rounded-full')
    expect(storeMedia.contains(storeBadgeRoot)).toBe(true)
    const termurah = screen.getByText('Termurah')
    expect(termurah).toBeInTheDocument()
    expect(storeMedia.contains(termurah)).toBe(false)
    const storeDiscountPill = within(storeTile).getByText(/^-\d+%$/)
    expect(storeDiscountPill).toHaveClass('a1-gold-pill')
    expect(storeDiscountPill.parentElement).toBe(termurah.parentElement)
    expect(
      storeDiscountPill.compareDocumentPosition(termurah) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(storeMedia.contains(storeDiscountPill)).toBe(false)
    assertNoSub12pxText(container)

    // One enabled store again: no media overlay, no Termurah.
    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_SANIA} />
      </Wrapper>
    )
    expect(screen.queryByText('Super Indo')).not.toBeInTheDocument()
    expect(screen.queryByText('Termurah')).not.toBeInTheDocument()
    expect(
      screen
        .getByTestId('offer-tile')
        .querySelector('a')
        ?.firstElementChild?.querySelector('.absolute')
    ).toBeNull()
    assertNoSub12pxText(container)

    // Multi-buy keeps the Beli 2 chip so bundle totals never read as unit prices;
    // with two stores but not cheapest, the store badge overlays the media without Termurah.
    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_MULTI_BUY} enabledPublicStoreCount={2} />
      </Wrapper>
    )
    expect(screen.getByText('Beli 2')).toBeInTheDocument()
    expect(screen.queryByText('Termurah')).not.toBeInTheDocument()
    const multiBuyTile = screen.getByTestId('offer-tile')
    const multiBuyMedia = multiBuyTile.querySelector('a')?.firstElementChild as HTMLElement
    const multiBuyStoreBadge = screen.getByText('Super Indo')
    expect(multiBuyStoreBadge.parentElement).toHaveClass('absolute', 'left-2', 'top-2')
    expect(multiBuyMedia.contains(multiBuyStoreBadge.parentElement)).toBe(true)
    assertNoSub12pxText(container)

    // Illustrative packshot: the photo still renders without the retired
    // illustrative badge, and the store badge stays on the media overlay.
    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_ILLUSTRATIVE_WITH_BBOX} enabledPublicStoreCount={2} />
      </Wrapper>
    )
    expect(screen.getByRole('img', { name: /Ikan Fillet Pangasius\/Dori/i })).toBeInTheDocument()
    expect(screen.queryByTestId('illustrative-photo-badge')).not.toBeInTheDocument()
    const illustrativeStoreBadge = screen.getByText('Super Indo')
    expect(illustrativeStoreBadge.parentElement).toHaveClass('absolute', 'left-2', 'top-2')
    assertNoSub12pxText(container)

    // Media framing is pinned (D3 untouched): packshots keep object-cover object-top.
    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_EXACT_PACKSHOT_WITH_BBOX} />
      </Wrapper>
    )
    expect(screen.getByRole('img', { name: /Sania Minyak Goreng Pouch/i })).toHaveClass(
      'object-cover',
      'object-top'
    )
    assertNoSub12pxText(container)
  })

  it('OfferTile applies card hygiene for brand casing, repeated brands, packs and units (#1039)', async () => {
    const Wrapper = await createRouterWrapper()
    const baseProduct = OFFER_SANIA.product
    const { container, rerender } = render(
      <Wrapper>
        <OfferTile
          offer={{
            ...OFFER_SANIA,
            product: {
              ...baseProduct,
              id: '01930000-0000-7000-8000-000000002901',
              brand: 'chitato',
              name: 'chitato potato chips',
              sizeLabel: '115gr',
              packLabel: 'ikt',
              variant: null,
            },
          }}
        />
      </Wrapper>
    )
    expect(screen.getByText('Chitato Potato Chips')).toBeInTheDocument()
    expect(screen.getByText('115 g')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/ikt/i)
    expect(container.textContent).not.toMatch(/115gr/i)
    expect(container.textContent).not.toMatch(/chitato\s+chitato/i)

    // Repeated brand in the name, unnormalised unit and another cryptic pack code.
    rerender(
      <Wrapper>
        <OfferTile
          offer={{
            ...OFFER_SANIA,
            product: {
              ...baseProduct,
              id: '01930000-0000-7000-8000-000000002902',
              brand: 'naturally fresh',
              name: 'naturally fresh naturally fresh wortel',
              sizeLabel: '500GR',
              packLabel: 'drg',
              variant: null,
            },
          }}
        />
      </Wrapper>
    )
    expect(screen.getByText('Naturally Fresh Wortel')).toBeInTheDocument()
    expect(screen.getByText('500 g')).toBeInTheDocument()
    expect(container.textContent?.toLowerCase().match(/naturally fresh/g)).toHaveLength(1)
    expect(container.textContent).not.toMatch(/drg/i)
    expect(container.textContent).not.toMatch(/500GR/i)

    // Duplicate units never render twice; "Melon · 1 kg · kg" becomes "1 kg".
    rerender(
      <Wrapper>
        <OfferTile
          offer={{
            ...OFFER_SANIA,
            product: {
              ...baseProduct,
              id: '01930000-0000-7000-8000-000000002903',
              brand: null,
              name: 'Melon',
              sizeLabel: '1 kg',
              packLabel: 'kg',
              variant: 'Super',
            },
          }}
        />
      </Wrapper>
    )
    expect(screen.getByText('Melon')).toBeInTheDocument()
    expect(screen.getByText('1 kg')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/1 kg\s*·\s*kg/i)

    // "Pear Sweet · 100 g · 100g" keeps one unit only.
    rerender(
      <Wrapper>
        <OfferTile
          offer={{
            ...OFFER_SANIA,
            product: {
              ...baseProduct,
              id: '01930000-0000-7000-8000-000000002904',
              brand: null,
              name: 'Pear Sweet',
              sizeLabel: '100 g',
              packLabel: '100g',
              variant: null,
            },
          }}
        />
      </Wrapper>
    )
    expect(screen.getByText('Pear Sweet')).toBeInTheDocument()
    expect(screen.getByText('100 g')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/100g/i)

    // Canonical pack labels still render, restored to Title Case.
    rerender(
      <Wrapper>
        <OfferTile
          offer={{
            ...OFFER_SANIA,
            product: {
              ...baseProduct,
              id: '01930000-0000-7000-8000-000000002905',
              brand: 's26',
              name: 's26 susu',
              sizeLabel: '115gr',
              packLabel: 'pouch',
              variant: null,
            },
          }}
        />
      </Wrapper>
    )
    expect(screen.getByText('S26 Susu')).toBeInTheDocument()
    expect(screen.getByText('115 g · Pouch')).toBeInTheDocument()

    // Brand-only name renders one combined title line, never "Sania" twice (#1070 B1, #1097).
    rerender(
      <Wrapper>
        <OfferTile
          offer={{
            ...OFFER_SANIA,
            product: {
              ...baseProduct,
              id: '01930000-0000-7000-8000-000000002906',
              brand: 'Sania',
              name: 'sania',
              sizeLabel: '1 kg',
              packLabel: null,
              variant: null,
            },
          }}
        />
      </Wrapper>
    )
    expect(screen.getAllByText(/^Sania$/i)).toHaveLength(1)
    expect(container.textContent?.toLowerCase().match(/sania/g)).toHaveLength(1)
    expect(screen.getByText('1 kg')).toBeInTheDocument()
    assertNoSub12pxText(container)
  })

  it('OfferTile strips raw pck pack codes from the four live product names (#1081, #1097)', async () => {
    const Wrapper = await createRouterWrapper()
    const baseProduct = OFFER_SANIA.product
    const cases = [
      {
        id: '01930000-0000-7000-8000-000000002907',
        brand: null,
        name: 'ikan shisamo pck',
        sizeLabel: '150GR',
        packLabel: 'pck',
        expectedTitle: 'Ikan Shisamo',
        expectedDescriptor: '150 g',
      },
      {
        id: '01930000-0000-7000-8000-000000002908',
        brand: 'Mama Koko',
        name: 'santan pck',
        sizeLabel: '65ML',
        packLabel: 'pck',
        expectedTitle: 'Mama Koko Santan',
        expectedDescriptor: '65 ml',
      },
      {
        id: '01930000-0000-7000-8000-000000002909',
        brand: 'Just Fry',
        name: 'french fries pck',
        sizeLabel: '900GR',
        packLabel: 'pck',
        expectedTitle: 'Just Fry French Fries',
        expectedDescriptor: '900 g',
      },
      {
        id: '01930000-0000-7000-8000-000000002910',
        brand: 'Bap',
        name: 'sirloin steak pck',
        sizeLabel: '200GR',
        packLabel: 'pck',
        expectedTitle: 'Bap Sirloin Steak',
        expectedDescriptor: '200 g',
      },
    ]
    const { container, rerender } = render(
      <Wrapper>
        <OfferTile
          offer={{
            ...OFFER_SANIA,
            product: {
              ...baseProduct,
              id: cases[0].id,
              brand: cases[0].brand,
              name: cases[0].name,
              sizeLabel: cases[0].sizeLabel,
              packLabel: cases[0].packLabel,
              variant: null,
            },
          }}
        />
      </Wrapper>
    )
    for (const [index, item] of cases.entries()) {
      if (index > 0) {
        rerender(
          <Wrapper>
            <OfferTile
              offer={{
                ...OFFER_SANIA,
                product: {
                  ...baseProduct,
                  id: item.id,
                  brand: item.brand,
                  name: item.name,
                  sizeLabel: item.sizeLabel,
                  packLabel: item.packLabel,
                  variant: null,
                },
              }}
            />
          </Wrapper>
        )
      }
      expect(screen.getByText(item.expectedTitle)).toBeInTheDocument()
      expect(screen.getByText(item.expectedDescriptor)).toBeInTheDocument()
      expect(container.textContent).not.toMatch(/\bpck\b/i)
      assertNoSub12pxText(container)
    }
  })

  it('OfferTile renders one combined Brand + Product title in the primary style (#1097)', async () => {
    const Wrapper = await createRouterWrapper()
    const baseProduct = OFFER_SANIA.product
    const cases = [
      {
        id: '01930000-0000-7000-8000-000000002911',
        brand: '365',
        name: 'Facial Tissue',
        expectedTitle: '365 Facial Tissue',
      },
      {
        id: '01930000-0000-7000-8000-000000002912',
        brand: 'Prochiz',
        name: 'Keju',
        expectedTitle: 'Prochiz Keju',
      },
      {
        id: '01930000-0000-7000-8000-000000002913',
        brand: null,
        name: 'ikan shisamo pck',
        expectedTitle: 'Ikan Shisamo',
      },
      {
        id: '01930000-0000-7000-8000-000000002914',
        brand: 'Sania',
        name: 'sania',
        expectedTitle: 'Sania',
      },
      {
        id: '01930000-0000-7000-8000-000000002915',
        brand: 'Mama Koko',
        name: 'santan pck',
        expectedTitle: 'Mama Koko Santan',
      },
      {
        id: '01930000-0000-7000-8000-000000002916',
        brand: 'Just Fry',
        name: 'french fries pck',
        expectedTitle: 'Just Fry French Fries',
      },
      {
        id: '01930000-0000-7000-8000-000000002917',
        brand: 'Bap',
        name: 'sirloin steak pck',
        expectedTitle: 'Bap Sirloin Steak',
      },
    ]
    const { container, rerender } = render(
      <Wrapper>
        <OfferTile
          offer={{
            ...OFFER_SANIA,
            product: {
              ...baseProduct,
              id: cases[0].id,
              brand: cases[0].brand,
              name: cases[0].name,
              sizeLabel: null,
              packLabel: null,
              variant: null,
            },
          }}
        />
      </Wrapper>
    )
    for (const [index, item] of cases.entries()) {
      if (index > 0) {
        rerender(
          <Wrapper>
            <OfferTile
              offer={{
                ...OFFER_SANIA,
                product: {
                  ...baseProduct,
                  id: item.id,
                  brand: item.brand,
                  name: item.name,
                  sizeLabel: null,
                  packLabel: null,
                  variant: null,
                },
              }}
            />
          </Wrapper>
        )
      }
      const titleEl = screen.getByText(item.expectedTitle)
      expect(titleEl.tagName).toBe('STRONG')
      expect(titleEl).toHaveClass(
        'line-clamp-2',
        'text-[15.5px]',
        'font-extrabold',
        'leading-[1.18]',
        'tracking-tight',
        'text-ink'
      )
      expect(titleEl).not.toHaveClass('truncate')
      expect(container.textContent).not.toMatch(/\bpck\b/i)
      // The brand is never rendered on a separate line above the product name.
      if (item.brand && item.expectedTitle !== item.brand) {
        expect(screen.queryByText(item.brand)).not.toBeInTheDocument()
      }
      assertNoSub12pxText(container)
    }
  })

  it('OfferTile renders short final-day and tomorrow expiry copy without Sisa or a bare unit (#1009 C1)', async () => {
    const Wrapper = await createRouterWrapper()
    const { container, rerender } = render(
      <Wrapper>
        <OfferTile offer={OFFER_SANIA} asOf="2026-12-04" />
      </Wrapper>
    )
    const todayBadge = screen.getByTestId('expiry-badge')
    expect(todayBadge).toHaveTextContent('Hari ini')
    expect(todayBadge).toHaveClass('bg-warn-soft', 'font-bold', 'text-warn-ink')
    expect(todayBadge.querySelector('svg.lucide-clock')).toHaveClass('text-warn-ink')
    expect(screen.queryByText(/Sisa/)).not.toBeInTheDocument()
    expect(screen.queryByText(/\d+\s*(hr|d)\b/)).not.toBeInTheDocument()

    rerender(
      <Wrapper>
        <OfferTile offer={OFFER_SANIA} asOf="2026-12-03" />
      </Wrapper>
    )
    const tomorrowBadge = screen.getByTestId('expiry-badge')
    expect(tomorrowBadge).toHaveTextContent('Besok')
    expect(tomorrowBadge).toHaveClass(
      'border-a1-gold-line-mid',
      'bg-a1-gold-wash-13',
      'font-bold',
      'text-gold-ink'
    )
    expect(tomorrowBadge.querySelector('svg.lucide-clock')).toHaveClass('text-gold-ink')
    expect(screen.queryByText(/\d+\s*(hr|d)\b/)).not.toBeInTheDocument()
    expect(container.textContent).not.toMatch(/\b\d+\s*(hr|d)\b/)
  })

  it('OfferTile keeps the media clear when an image card has no discount and one store', async () => {
    const Wrapper = await createRouterWrapper()
    render(
      <Wrapper>
        <OfferTile offer={OFFER_NO_REFERENCE} asOf="2026-12-01" />
      </Wrapper>
    )
    const tile = screen.getByTestId('offer-tile')
    const expiryBadge = within(tile).getByTestId('expiry-badge')
    expect(expiryBadge).toHaveTextContent('3 hari')
    // Without a discount and with one store the media carries no overlay at
    // all: the expiry badge lives in the badge row under the price.
    const media = tile.querySelector('a')?.firstElementChild as HTMLElement
    expect(media.querySelector('.a1-gold-pill')).toBeNull()
    expect(media.querySelector('.absolute')).toBeNull()
    expect(media.contains(expiryBadge)).toBe(false)
    expect(expiryBadge.parentElement).toHaveClass('mt-[7px]')
    expect(within(tile).getAllByTestId('expiry-badge')).toHaveLength(1)
  })

  it('OfferTile badge-row chips reuse the brochure fact chip and keep berry for the price', async () => {
    const Wrapper = await createRouterWrapper()
    const factChipClasses = FACT_CHIP_CLASS.split(' ')
    const { container } = render(
      <Wrapper>
        <OfferTile offer={OFFER_MULTI_BUY} />
      </Wrapper>
    )
    const tile = screen.getByTestId('offer-tile')
    const multiBuy = within(tile).getByText('Beli 2')
    expect(multiBuy).toHaveClass(...factChipClasses)
    expect(multiBuy).not.toHaveClass('bg-berry-soft', 'text-berry-deep')
    // Berry stays on the promo price only.
    const berry = tile.querySelectorAll('.text-berry-deep')
    expect(berry).toHaveLength(1)
    expect(berry[0]?.textContent).toMatch(/Rp /)
    assertNoSub12pxText(container)
  })

  it('OfferTile never renders per-unit pricing on the card', async () => {
    const Wrapper = await createRouterWrapper()
    const { container } = render(
      <Wrapper>
        <OfferTile offer={OFFER_MULTI_BUY} asOf="2026-12-01" />
      </Wrapper>
    )
    const tile = screen.getByTestId('offer-tile')
    const bundle = within(tile).getByText('Beli 2')
    const expiry = within(tile).getByTestId('expiry-badge')
    expect(screen.queryByTestId('offer-per-unit')).not.toBeInTheDocument()
    expect(bundle).not.toHaveTextContent('Rp')
    expect(bundle.compareDocumentPosition(expiry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    assertNoSub12pxText(container)
  })

  it('OfferTile keeps the Member → Beli N → Maks chip order on every surface', async () => {
    const Wrapper = await createRouterWrapper()
    const factChipClasses = FACT_CHIP_CLASS.split(' ')
    const offer = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001061',
      productId: '01930000-0000-7000-8000-000000002061',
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
        <OfferTile offer={offer} asOf="2026-12-01" />
      </Wrapper>
    )
    const tile = screen.getByTestId('offer-tile')
    const memberOnly = within(tile).getByText('Khusus member')
    const bundle = within(tile).getByText('Beli 2')
    const limit = within(tile).getByText('Maks 4')
    expect(memberOnly).toHaveClass(...factChipClasses)
    expect(
      memberOnly.compareDocumentPosition(bundle) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(bundle.compareDocumentPosition(limit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // One shared card contract: the limit chip has no surface opt-out (owner
    // decision 2026-12-30), and the short copy carries no dot and no unit.
    expect(limit).not.toHaveTextContent('pcs')
    assertNoSub12pxText(container)
  })

  it('OfferTile renders Min beli N for per-unit promos and Beli N only for unknown basis', async () => {
    const Wrapper = await createRouterWrapper()
    const minBuy = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001062',
      productId: '01930000-0000-7000-8000-000000002062',
      multiBuyQuantity: 2,
      multiBuyTotal: false,
      prices: [{ basis: 'shelf', amount: '15000' }],
      referenceBasis: null,
      referenceAmount: null,
    })
    const first = render(
      <Wrapper>
        <OfferTile offer={minBuy} asOf="2026-12-01" />
      </Wrapper>
    )
    expect(screen.getByText('Min beli 2')).toBeInTheDocument()
    expect(screen.queryByText('Beli 2')).not.toBeInTheDocument()
    expect(screen.queryByTestId('offer-per-unit')).not.toBeInTheDocument()
    assertNoSub12pxText(first.container)
    first.unmount()

    const unknown = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001063',
      productId: '01930000-0000-7000-8000-000000002063',
      multiBuyQuantity: 2,
      multiBuyTotal: null,
      prices: [{ basis: 'shelf', amount: '30000' }],
      referenceBasis: null,
      referenceAmount: null,
    })
    const second = render(
      <Wrapper>
        <OfferTile offer={unknown} asOf="2026-12-01" />
      </Wrapper>
    )
    expect(screen.getByText('Beli 2')).toBeInTheDocument()
    expect(screen.queryByTestId('offer-per-unit')).not.toBeInTheDocument()
    assertNoSub12pxText(second.container)
  })

  it('OfferTile shows Maks N next to Beli N even for an unreachable bundle', async () => {
    const Wrapper = await createRouterWrapper()
    const unreachable = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001064',
      productId: '01930000-0000-7000-8000-000000002064',
      multiBuyQuantity: 5,
      multiBuyTotal: true,
      quantityLimit: 4,
      prices: [{ basis: 'shelf', amount: '15000' }],
      referenceBasis: null,
      referenceAmount: null,
    })
    const { container } = render(
      <Wrapper>
        <OfferTile offer={unreachable} asOf="2026-12-01" />
      </Wrapper>
    )
    const bundle = screen.getByText('Beli 5')
    const limit = screen.getByText('Maks 4')
    expect(screen.queryByTestId('offer-per-unit')).not.toBeInTheDocument()
    expect(bundle.compareDocumentPosition(limit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    assertNoSub12pxText(container)
  })

  it('OfferTile keeps the bundle chip across member and shelf headline prices', async () => {
    const Wrapper = await createRouterWrapper()
    const dualBundle = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001065',
      productId: '01930000-0000-7000-8000-000000002065',
      multiBuyQuantity: 2,
      multiBuyTotal: true,
      prices: [
        { basis: 'shelf', amount: '40000' },
        { basis: 'member', amount: '30000' },
      ],
      referenceBasis: null,
      referenceAmount: null,
    })
    const memberRender = render(
      <Wrapper>
        <OfferTile offer={dualBundle} asOf="2026-12-01" />
      </Wrapper>
    )
    expect(screen.getByText('Member')).toBeInTheDocument()
    expect(screen.getByText('Beli 2')).toBeInTheDocument()
    assertNoSub12pxText(memberRender.container)
    memberRender.unmount()

    window.localStorage.setItem('rumaq:is-member', 'false')
    const guestRender = render(
      <Wrapper>
        <OfferTile offer={dualBundle} asOf="2026-12-01" />
      </Wrapper>
    )
    expect(screen.queryByText('Member')).not.toBeInTheDocument()
    expect(screen.getByText('Beli 2')).toBeInTheDocument()
    assertNoSub12pxText(guestRender.container)
  })
})
