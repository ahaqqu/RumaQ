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
    fireEvent.keyDown(chartGroup, { key: 'ArrowLeft' })
    expect(readout).toHaveTextContent('28 Des')
    expect(readout).toHaveTextContent('Rp 60.100')

    fireEvent.keyDown(chartGroup, { key: 'Home' })
    expect(readout).toHaveTextContent('27 Des')
    expect(readout).toHaveTextContent('Rp 62.000')

    fireEvent.keyDown(chartGroup, { key: 'End' })
    expect(readout).toHaveTextContent('29 Des')
  })
})
