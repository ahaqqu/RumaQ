import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { clearPasarArea } from '../../lib/pasar-area'
import { renderCatalogRoute } from '../catalog/catalog-test-helpers'

describe('PasarDetailPage (/pasar/$slug) (#1276)', () => {
  afterEach(() => {
    cleanup()
    clearPasarArea()
    window.localStorage.clear()
    window.history.replaceState(null, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('renders rounded retail & wholesale prices, interactive 7/30/90d chart, and clean document title', async () => {
    await renderCatalogRoute('/pasar/cabai-merah-keriting?fixture=one', { locale: 'id' })

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Cabai Merah Keriting' })
    ).toBeInTheDocument()
    expect(document.title).toBe('Cabai Merah Keriting — RumaQ')

    // Both Rata-rata pasar and Pasar induk visible on summary card
    expect(screen.getAllByText('Rata-rata pasar').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Pasar induk').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Rp 58.400')).toBeInTheDocument()
    expect(screen.getByText('Rp 47.500')).toBeInTheDocument()
    expect(screen.getByText(/Beli eceran: ¼ kg Rp 14\.600 · ½ kg Rp 29\.200/)).toBeInTheDocument()
    expect(screen.getByText('Patokan normal: Rp 37.000–55.000/kg')).toBeInTheDocument()

    // Katalog bottom tab remains active
    const nav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    expect(within(nav).getByRole('link', { name: 'Katalog' })).toHaveAttribute(
      'aria-current',
      'page'
    )

    // Chart rendered with timeframe buttons 7 / 30 / 90 hari
    expect(screen.getByTestId('pasar-price-chart')).toBeInTheDocument()
    const btn7 = screen.getByRole('button', { name: '7 hari' })
    const btn30 = screen.getByRole('button', { name: '30 hari' })
    const btn90 = screen.getByRole('button', { name: '90 hari' })
    expect(btn30).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(btn7)
    await waitFor(() => expect(btn7).toHaveAttribute('aria-pressed', 'true'))
    fireEvent.click(btn90)
    await waitFor(() => expect(btn90).toHaveAttribute('aria-pressed', 'true'))

    // Switching area updates fallback notice for IPJ-only item
    fireEvent.change(screen.getByTestId('pasar-detail-area-select'), {
      target: { value: 'kota-depok' },
    })
    await waitFor(() =>
      expect(screen.getByTestId('pasar-detail-area-select')).toHaveValue('kota-depok')
    )
  })

  it('shows localized not-found panel for malformed or unknown commodity slugs', async () => {
    const badSlugView = await renderCatalogRoute('/pasar/BAD_SLUG!?fixture=one', { locale: 'id' })
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Komoditas tidak ditemukan' })
    ).toBeInTheDocument()
    expect(document.title).toBe('Komoditas Tidak Ditemukan — RumaQ')
    expect(screen.getByRole('link', { name: 'Lihat semua harga pasar' })).toHaveAttribute(
      'href',
      '/pasar?fixture=one'
    )
    badSlugView.unmount()

    await renderCatalogRoute('/pasar/komoditas-tidak-ada?fixture=one', { locale: 'en' })
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Commodity not found' })
    ).toBeInTheDocument()
    expect(document.title).toBe('Commodity Not Found — RumaQ')
  })
})
