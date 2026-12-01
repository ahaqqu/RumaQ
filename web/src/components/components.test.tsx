import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { fireEvent, render, screen } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it, vi } from 'vite-plus/test'
import {
  OFFER_MEMBER_DUAL,
  OFFER_MEMBER_ONLY,
  OFFER_MISSING_IMAGE,
  OFFER_MULTI_BUY,
  OFFER_NO_REFERENCE,
  OFFER_NULL_CATEGORY,
  OFFER_SANIA,
} from '../fixtures/catalog-fixtures'
import { createI18nInstance } from '../i18n'
import { createWebQueryClient } from '../lib/public-queries'
import { createAppRouter } from '../router'
import { AppShellProvider } from './AppShellContext'
import { ConditionBadges } from './ConditionBadges'
import { ModalDialog } from './ModalDialog'
import { OfferCard } from './OfferCard'
import { PriceDisplay } from './PriceDisplay'
import { ScopeBar } from './ScopeBar'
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

async function createRouterWrapper() {
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: ['/'] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance('id')

  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <AppShellProvider initialLocale="id">
            <RouterContextProvider router={router}>{children}</RouterContextProvider>
          </AppShellProvider>
        </I18nextProvider>
      </QueryClientProvider>
    )
  }
}

describe('shared UI primitives', () => {
  it('PriceDisplay renders formatted IDR and never renders Rp0 for null', () => {
    const { rerender } = render(<PriceDisplay amount="34900" locale="id" />)
    expect(screen.getByLabelText('Rp 34.900')).toBeInTheDocument()

    rerender(<PriceDisplay amount={null} locale="id" />)
    expect(screen.getByText('Harga belum tersedia')).toBeInTheDocument()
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
    expect(screen.getByText('(Rp 15.000/pcs)')).toBeInTheDocument()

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

  it('OfferCard enforces truth claims, missing-image fallback, null-category omission, and action triggers', async () => {
    const Wrapper = await createRouterWrapper()
    const onToggleShopping = vi.fn()
    const onToggleWatch = vi.fn()

    const { rerender } = render(
      <Wrapper>
        <OfferCard
          offer={OFFER_SANIA}
          enabledPublicStoreCount={1}
          isCheapestAcrossStores
          onToggleShopping={onToggleShopping}
          onToggleWatch={onToggleWatch}
        />
      </Wrapper>
    )

    expect(screen.getByText('Sania')).toBeInTheDocument()
    expect(screen.getByText('Harga Superindo')).toBeInTheDocument()
    expect(screen.queryByText(/Termurah/)).not.toBeInTheDocument()
    expect(screen.getByText('Maks. 2 pcs/transaksi')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /\+ Belanja/i }))
    expect(onToggleShopping).toHaveBeenCalledWith(OFFER_SANIA)

    fireEvent.click(screen.getByRole('button', { name: /Pantau/i }))
    expect(onToggleWatch).toHaveBeenCalledWith(OFFER_SANIA)

    rerender(
      <Wrapper>
        <OfferCard offer={OFFER_MISSING_IMAGE} enabledPublicStoreCount={2} isCheapestAcrossStores />
      </Wrapper>
    )
    expect(screen.getByText('Gambar tidak tersedia')).toBeInTheDocument()
    expect(screen.getByText('Termurah dari 2 toko yang tercakup')).toBeInTheDocument()

    rerender(
      <Wrapper>
        <OfferCard offer={OFFER_NULL_CATEGORY} />
      </Wrapper>
    )
    expect(screen.queryByText('null')).not.toBeInTheDocument()
  })

  it('StatePanel and StatusBanner cover all 7 request and temporal truth states', async () => {
    const Wrapper = await createRouterWrapper()
    const onRetry = vi.fn()
    const onReset = vi.fn()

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
    expect(
      screen.getByText('Terakhir diperiksa: Belum ada pemeriksaan selesai')
    ).toBeInTheDocument()

    rerender(
      <Wrapper>
        <StatePanel state="no-filter-result" query="susu" onResetFilters={onReset} />
      </Wrapper>
    )
    expect(screen.getByText(/Tidak ada promo cocok untuk "susu"/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reset filter' }))
    expect(onReset).toHaveBeenCalledTimes(1)

    rerender(
      <Wrapper>
        <StatePanel state="offline" onRetry={onRetry} />
      </Wrapper>
    )
    expect(screen.getByText('Kamu sedang offline')).toBeInTheDocument()

    rerender(
      <Wrapper>
        <StatePanel state="error-429" retryAfterSeconds={30} onRetry={onRetry} />
      </Wrapper>
    )
    expect(screen.getByText('Terlalu banyak permintaan')).toBeInTheDocument()
    expect(screen.getByText(/30 detik/)).toBeInTheDocument()

    rerender(
      <Wrapper>
        <StatePanel state="error-5xx" onRetry={onRetry} />
      </Wrapper>
    )
    expect(screen.getByText('Server sedang mengalami gangguan')).toBeInTheDocument()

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
    expect(screen.getByText(/Penawaran ini telah ditarik/)).toBeInTheDocument()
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
  })

  it('ScopeBar displays verified count and never-checked fallback honestly', () => {
    render(
      <ScopeBar regionName="Jabodetabek-Palembang" verifiedOfferCount={0} lastCheckedAt={null} />
    )
    expect(
      screen.getByText(/Superindo · Jabodetabek-Palembang · 0 penawaran terverifikasi/)
    ).toBeInTheDocument()
    expect(screen.getByText(/Belum ada pemeriksaan selesai/)).toBeInTheDocument()
  })

  it('AppShell renders skip link and all 5 authoritative navigation destinations', async () => {
    renderWithRouter('/')
    expect(await screen.findByText('Lewati ke konten utama')).toBeInTheDocument()
    expect(screen.getAllByText('Beranda').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Promo').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Favorit').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Belanja').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Profil').length).toBeGreaterThanOrEqual(1)
  })
})
