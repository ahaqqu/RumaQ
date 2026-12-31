import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { getCatalogFixture } from '../../fixtures'
import { PASAR_AREA_STORAGE_KEY, clearPasarArea } from '../../lib/pasar-area'
import { publicMarketBenchmarksQueryKey } from '../../lib/public-queries'
import { assertNoSub12pxText } from '../../test-assertions'
import { renderCatalogRoute } from '../catalog/catalog-test-helpers'

describe('PasarPage (/pasar) (#1276)', () => {
  afterEach(() => {
    cleanup()
    clearPasarArea()
    window.localStorage.clear()
    window.history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('renders Home-style hero, collapsed cards with Rata-rata pasar & Pasar induk, and jargon-free expanded details', async () => {
    const view = await renderCatalogRoute('/pasar?fixture=one', { locale: 'id' })

    const heroHeading = await screen.findByTestId('pasar-hero-heading')
    expect(heroHeading.textContent).toMatch(/\d+ bahan lagi turun/)
    expect(screen.getByTestId('pasar-hero-mascot')).toBeInTheDocument()
    expect(screen.getByText(/Data pasar 29 Des · Harga dibulatkan/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Cara baca' })).toHaveAttribute(
      'href',
      '/pasar/info?fixture=one'
    )

    // Bottom Brosur tab + Pasar segment both active (#1340 tab label)
    const nav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    expect(within(nav).getByRole('link', { name: 'Brosur' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    const segment = screen.getByRole('group', { name: 'Bagian Katalog' })
    expect(within(segment).getByRole('link', { name: 'Pasar' })).toHaveAttribute(
      'aria-current',
      'page'
    )

    // Collapsed Cabai Merah Keriting shows retail + Pasar induk + unified status pill, zero raw jargon
    const chiliCard = await screen.findByTestId('pasar-card-cabai-merah-keriting')
    expect(within(chiliCard).getByRole('link', { name: 'Cabai Merah Keriting' })).toHaveAttribute(
      'href',
      '/pasar/cabai-merah-keriting?fixture=one'
    )
    expect(within(chiliCard).getByText('Rp 58.400')).toBeInTheDocument()
    expect(within(chiliCard).getByText('Pasar induk Rp 47.500 / kg')).toBeInTheDocument()
    expect(within(chiliCard).getByText('Masih mahal · turun')).toBeInTheDocument()
    expect(chiliCard.textContent).not.toMatch(
      /PIHPS BI|Info Pangan|HAP|HET|Perbadan|dibanding minggu lalu/i
    )

    // Expand shows Beli eceran, plain Patokan normal, and Lihat grafik harga → (still jargon-free!)
    const toggle = within(chiliCard).getByRole('button', { name: 'Detail Cabai Merah Keriting' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(
      within(chiliCard).getByText(/Beli eceran: ¼ kg Rp 14\.600 · ½ kg Rp 29\.200/)
    ).toBeInTheDocument()
    expect(within(chiliCard).getByText('Patokan normal: Rp 37.000–55.000/kg')).toBeInTheDocument()
    expect(within(chiliCard).getByRole('link', { name: /Lihat grafik harga/ })).toHaveAttribute(
      'href',
      '/pasar/cabai-merah-keriting?fixture=one'
    )
    expect(chiliCard.textContent).not.toMatch(/PIHPS BI|Info Pangan|\bHAP\b|\bHET\b|Perbadan/i)
    assertNoSub12pxText(view.container)
  })

  it('filters by category pill and persists Jabodetabek area switch to Kota Depok with Acuan DKI fallback', async () => {
    await renderCatalogRoute('/pasar?fixture=one', { locale: 'id' })
    await screen.findByTestId('pasar-card-cabai-merah-keriting')

    fireEvent.click(screen.getByRole('button', { name: 'Beras' }))
    expect(screen.queryByTestId('pasar-card-cabai-merah-keriting')).not.toBeInTheDocument()
    expect(screen.getByTestId('pasar-card-beras-medium')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Semua' }))
    expect(await screen.findByTestId('pasar-card-cabai-merah-keriting')).toBeInTheDocument()

    const areaSelect = screen.getByTestId('pasar-area-select')
    fireEvent.change(areaSelect, { target: { value: 'kota-depok' } })

    const fallbackNotice = await screen.findByTestId('pasar-fallback-notice')
    expect(fallbackNotice).toHaveTextContent('Sebagian bahan memakai Acuan DKI Jakarta')
    expect(screen.getAllByText('Acuan DKI').length).toBeGreaterThanOrEqual(1)
    expect(window.localStorage.getItem('rumaq:pasar-area')).toBe('kota-depok')
  })

  it('renders holiday_gap, stale, empty, offline, 429, and 5xx truth states', async () => {
    const base = getCatalogFixture('one').marketBenchmarksByArea['dki-jakarta']

    const holidayView = await renderCatalogRoute('/pasar', {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMarketBenchmarksQueryKey({ area: 'dki-jakarta' }), {
          ...base,
          freshness: 'holiday_gap',
        })
      },
    })
    expect(await screen.findByText(/Hari ini pasar libur/)).toBeInTheDocument()
    holidayView.unmount()

    const staleView = await renderCatalogRoute('/pasar', {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMarketBenchmarksQueryKey({ area: 'dki-jakarta' }), {
          ...base,
          freshness: 'stale',
        })
      },
    })
    expect(await screen.findByText(/Data tidak lagi mutakhir/)).toBeInTheDocument()
    staleView.unmount()

    const emptyView = await renderCatalogRoute('/pasar?fixture=empty')
    expect(await screen.findByText('Belum ada promo terverifikasi saat ini')).toBeInTheDocument()
    emptyView.unmount()

    const offlineView = await renderCatalogRoute('/pasar?fixture=offline')
    expect(await screen.findByText('Kamu sedang offline')).toBeInTheDocument()
    offlineView.unmount()

    const error429View = await renderCatalogRoute('/pasar?fixture=error-429')
    expect(await screen.findByText('Terlalu banyak permintaan')).toBeInTheDocument()
    error429View.unmount()

    await renderCatalogRoute('/pasar?fixture=error')
    expect(await screen.findByText('Server sedang mengalami gangguan')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeInTheDocument()
    )
  })

  it('does not overwrite cleared pasar-area storage when staying on ?area= (L1)', async () => {
    await renderCatalogRoute('/pasar?fixture=one&area=kota-depok', { locale: 'id' })
    await screen.findByTestId('pasar-card-cabai-merah-keriting')
    await waitFor(() =>
      expect(window.localStorage.getItem(PASAR_AREA_STORAGE_KEY)).toBe('kota-depok')
    )

    act(() => clearPasarArea())
    expect(window.localStorage.getItem(PASAR_AREA_STORAGE_KEY)).toBeNull()
  })
})
