import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { buildFixtureMarketBenchmarkDetail, getCatalogFixture } from '../../fixtures'
import { PASAR_AREA_STORAGE_KEY, clearPasarArea } from '../../lib/pasar-area'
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

    // Brosur bottom tab remains active (#1340 tab label)
    const nav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    expect(within(nav).getByRole('link', { name: 'Brosur' })).toHaveAttribute(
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

  it('shows localized not-found panel for malformed or overlong (>80 char) slugs without calling API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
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

    const overlongSlug = 'a'.repeat(81)
    const overlongView = await renderCatalogRoute(`/pasar/${overlongSlug}`, { locale: 'id' })
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Komoditas tidak ditemukan' })
    ).toBeInTheDocument()
    const benchmarkCalls = fetchSpy.mock.calls.filter(([input]) =>
      String(input).includes('/api/v1/market-benchmarks/')
    )
    expect(benchmarkCalls).toHaveLength(0)
    overlongView.unmount()

    await renderCatalogRoute('/pasar/komoditas-tidak-ada?fixture=one', { locale: 'en' })
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Commodity not found' })
    ).toBeInTheDocument()
    expect(document.title).toBe('Commodity Not Found — RumaQ')
  })

  it('never leaks previous commodity placeholder data across slug navigation (M1)', async () => {
    const byArea = getCatalogFixture('one').marketBenchmarksByArea
    const chiliDetail = buildFixtureMarketBenchmarkDetail(byArea, {
      slug: 'cabai-merah-keriting',
      area: 'dki-jakarta',
      days: 30,
    })!
    const eggDetail = buildFixtureMarketBenchmarkDetail(byArea, {
      slug: 'telur-ayam-ras',
      area: 'dki-jakarta',
      days: 30,
    })!

    let resolveEgg!: (res: Response) => void
    const eggPromise = new Promise<Response>((resolve) => {
      resolveEgg = resolve
    })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/market-benchmarks/cabai-merah-keriting')) {
        return new Response(JSON.stringify(chiliDetail), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url.includes('/api/v1/market-benchmarks/telur-ayam-ras')) {
        return eggPromise
      }
      return new Response(JSON.stringify({ error: 'not_found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      })
    })

    const { router } = await renderCatalogRoute('/pasar/cabai-merah-keriting', { locale: 'id' })
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Cabai Merah Keriting' })
    ).toBeInTheDocument()

    await act(async () => {
      await router.navigate({
        to: '/pasar/$slug',
        params: { slug: 'telur-ayam-ras' },
      })
    })

    // While telur-ayam-ras is pending, previous commodity must NOT stay rendered
    expect(
      screen.queryByRole('heading', { level: 1, name: 'Cabai Merah Keriting' })
    ).not.toBeInTheDocument()

    resolveEgg(
      new Response(JSON.stringify(eggDetail), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    )
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Telur Ayam Ras' })
    ).toBeInTheDocument()
  })

  it('does not overwrite cleared pasar-area storage when staying on ?area= (L1)', async () => {
    await renderCatalogRoute('/pasar/cabai-merah-keriting?fixture=one&area=kota-depok', {
      locale: 'id',
    })
    await screen.findByRole('heading', { level: 1, name: 'Cabai Merah Keriting' })
    await waitFor(() =>
      expect(window.localStorage.getItem(PASAR_AREA_STORAGE_KEY)).toBe('kota-depok')
    )

    act(() => clearPasarArea())
    expect(window.localStorage.getItem(PASAR_AREA_STORAGE_KEY)).toBeNull()
  })
})
