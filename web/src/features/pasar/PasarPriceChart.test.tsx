import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { PublicMarketBenchmarkHistoryPointDto } from '../../fixtures'
import { createI18nInstance } from '../../i18n'
import { PasarPriceChart } from './PasarPriceChart'

const SAMPLE_HISTORY: readonly PublicMarketBenchmarkHistoryPointDto[] = [
  {
    observedDate: '2026-12-27',
    retailPriceIdr: 62000,
    wholesalePriceIdr: 50000,
    isFallbackArea: false,
  },
  {
    observedDate: '2026-12-28',
    retailPriceIdr: 60100,
    wholesalePriceIdr: 48800,
    isFallbackArea: false,
  },
  {
    observedDate: '2026-12-29',
    retailPriceIdr: 58420,
    wholesalePriceIdr: 47500,
    isFallbackArea: true,
  },
]

describe('PasarPriceChart (#1276)', () => {
  afterEach(() => {
    cleanup()
  })

  it('shows collecting-history message when fewer than 2 points exist', () => {
    const i18n = createI18nInstance('id')
    render(
      <I18nextProvider i18n={i18n}>
        <PasarPriceChart
          commodityName="Cabai Merah Keriting"
          history={[SAMPLE_HISTORY[0]!]}
          locale="id"
        />
      </I18nextProvider>
    )
    expect(screen.getByTestId('pasar-chart-empty')).toHaveTextContent(
      'Riwayat harga sedang dikumpulkan'
    )
  })

  it('renders retail & wholesale lines, min/max stats, and supports keyboard & pointer readout inspection', () => {
    const i18n = createI18nInstance('id')
    render(
      <I18nextProvider i18n={i18n}>
        <PasarPriceChart
          commodityName="Cabai Merah Keriting"
          history={SAMPLE_HISTORY}
          locale="id"
        />
      </I18nextProvider>
    )

    const readout = screen.getByTestId('pasar-chart-readout')
    expect(readout).toHaveTextContent('29 Des')
    expect(readout).toHaveTextContent('Rp 58.400')
    expect(readout).toHaveTextContent('Rp 47.500')
    expect(readout).toHaveTextContent('Acuan DKI')

    expect(screen.getByText('Terendah')).toBeInTheDocument()
    expect(screen.getByText('Tertinggi')).toBeInTheDocument()

    const chartGroup = screen.getByRole('group', {
      name: 'Grafik riwayat harga Cabai Merah Keriting',
    })
    expect(chartGroup).toHaveAttribute('aria-describedby', readout.getAttribute('id') ?? '')
    expect(readout).toHaveAttribute('aria-live', 'polite')
    expect(readout).toHaveAttribute('aria-atomic', 'true')

    fireEvent.keyDown(chartGroup, { key: 'ArrowLeft' })
    expect(readout).toHaveTextContent('28 Des')
    expect(readout).toHaveTextContent('Rp 60.100')

    fireEvent.keyDown(chartGroup, { key: 'ArrowRight' })
    expect(readout).toHaveTextContent('29 Des')

    fireEvent.keyDown(chartGroup, { key: 'Home' })
    expect(readout).toHaveTextContent('27 Des')
    expect(readout).toHaveTextContent('Rp 62.000')

    fireEvent.keyDown(chartGroup, { key: 'End' })
    expect(readout).toHaveTextContent('29 Des')
  })

  it('tiles 2-point Voronoi hit intervals across 100% of plot width without gap or overflow', () => {
    const i18n = createI18nInstance('id')
    render(
      <I18nextProvider i18n={i18n}>
        <PasarPriceChart
          commodityName="Cabai Merah Keriting"
          history={[SAMPLE_HISTORY[0]!, SAMPLE_HISTORY[2]!]}
          locale="id"
        />
      </I18nextProvider>
    )

    const hit0 = screen.getByTestId('pasar-chart-hit-2026-12-27')
    const hit1 = screen.getByTestId('pasar-chart-hit-2026-12-29')
    const x0 = Number(hit0.getAttribute('x'))
    const w0 = Number(hit0.getAttribute('width'))
    const x1 = Number(hit1.getAttribute('x'))
    const w1 = Number(hit1.getAttribute('width'))

    expect(x0).toBe(52)
    expect(x0 + w0).toBeCloseTo(x1, 5)
    expect(x1 + w1).toBe(348)
    expect(w0 + w1).toBe(296)
  })

  it('anchors selection by observedDate across history changes and resets to latest when absent', () => {
    const i18n = createI18nInstance('id')
    const widerHistory: readonly PublicMarketBenchmarkHistoryPointDto[] = [
      {
        observedDate: '2026-12-25',
        retailPriceIdr: 65000,
        wholesalePriceIdr: 52000,
        isFallbackArea: false,
      },
      {
        observedDate: '2026-12-26',
        retailPriceIdr: 63500,
        wholesalePriceIdr: 51000,
        isFallbackArea: false,
      },
      ...SAMPLE_HISTORY,
    ]
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <PasarPriceChart commodityName="Cabai Merah Keriting" history={widerHistory} locale="id" />
      </I18nextProvider>
    )

    const readout = screen.getByTestId('pasar-chart-readout')
    // Select 2026-12-28 (index 3 in widerHistory)
    fireEvent.click(screen.getByTestId('pasar-chart-hit-2026-12-28'))
    expect(readout).toHaveTextContent('28 Des')

    // Switch to narrower 3-point history containing 2026-12-28 at index 1 -> stays on 28 Des
    rerender(
      <I18nextProvider i18n={i18n}>
        <PasarPriceChart
          commodityName="Cabai Merah Keriting"
          history={SAMPLE_HISTORY}
          locale="id"
        />
      </I18nextProvider>
    )
    expect(readout).toHaveTextContent('28 Des')

    // Select 2026-12-27, then switch to history without 2026-12-27 -> resets to latest (29 Des)
    fireEvent.click(screen.getByTestId('pasar-chart-hit-2026-12-27'))
    expect(readout).toHaveTextContent('27 Des')
    rerender(
      <I18nextProvider i18n={i18n}>
        <PasarPriceChart
          commodityName="Cabai Merah Keriting"
          history={[SAMPLE_HISTORY[1]!, SAMPLE_HISTORY[2]!]}
          locale="id"
        />
      </I18nextProvider>
    )
    expect(readout).toHaveTextContent('29 Des')
  })

  it('draws sparse single-point dots and hides retail legend when no retail points exist', () => {
    const i18n = createI18nInstance('id')
    const sparseWholesaleOnly: readonly PublicMarketBenchmarkHistoryPointDto[] = [
      {
        observedDate: '2026-12-28',
        retailPriceIdr: null,
        wholesalePriceIdr: 48000,
        isFallbackArea: false,
      },
      {
        observedDate: '2026-12-29',
        retailPriceIdr: null,
        wholesalePriceIdr: null,
        isFallbackArea: false,
      },
    ]
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <PasarPriceChart
          commodityName="Cabai Merah Keriting"
          history={sparseWholesaleOnly}
          locale="id"
        />
      </I18nextProvider>
    )
    expect(screen.queryByText('Rata-rata pasar')).not.toBeInTheDocument()
    expect(screen.getByText('Pasar induk')).toBeInTheDocument()
    // Single wholesale dot stays visible even though active point (29 Des) has null prices
    expect(container.querySelectorAll('svg circle')).toHaveLength(1)
  })
})
