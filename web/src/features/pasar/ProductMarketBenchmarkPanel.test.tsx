import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import { FIXTURE_SANIA_MARKET_BENCHMARK } from '../../fixtures/pasar-fixture-data'
import { createI18nInstance } from '../../i18n'
import { createWebQueryClient } from '../../lib/public-queries'
import { createAppRouter } from '../../router'
import { ProductMarketBenchmarkPanel } from './ProductMarketBenchmarkPanel'

async function renderPanel(props: {
  promoPriceIdr: number | null
  isNonCurrent?: boolean
  isPwp?: boolean
  isAmbiguousMultiBuy?: boolean
  isFallbackArea?: boolean
}) {
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: ['/products/test'] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance('id')
  const benchmark = {
    ...FIXTURE_SANIA_MARKET_BENCHMARK,
    isFallbackArea: props.isFallbackArea ?? false,
  }

  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <RouterContextProvider router={router}>
            <ProductMarketBenchmarkPanel
              benchmark={benchmark}
              area={props.isFallbackArea ? 'kota-depok' : 'dki-jakarta'}
              promoPriceIdr={props.promoPriceIdr}
              isNonCurrent={props.isNonCurrent ?? false}
              isPwp={props.isPwp ?? false}
              isAmbiguousMultiBuy={props.isAmbiguousMultiBuy ?? false}
              locale="id"
            />
          </RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
}

describe('ProductMarketBenchmarkPanel (#1276)', () => {
  afterEach(() => {
    cleanup()
  })

  it('shows rounded market benchmark, factual comparison pill, and jargon-free links', async () => {
    await renderPanel({ promoPriceIdr: 34900, isFallbackArea: true })

    expect(screen.getByText('Banding Harga Pasar')).toBeInTheDocument()
    expect(screen.getByText('Pasar Kota Depok:')).toBeInTheDocument()
    expect(screen.getByText('Rp 38.400')).toBeInTheDocument()
    expect(screen.getByText('Lebih hemat 9%')).toBeInTheDocument()
    expect(screen.getByText('Acuan DKI')).toBeInTheDocument()
    expect(screen.getByText('Minyak Goreng Kemasan (2 L) · Data pasar 29 Des')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Lihat pasar →' })).toHaveAttribute(
      'href',
      '/pasar/minyak-kemasan'
    )
    expect(screen.getByRole('link', { name: 'Tentang data' })).toHaveAttribute(
      'href',
      '/pasar/info'
    )
  })

  it('suppresses comparison pill for PWP, non-current, and ambiguous multi-buy offers', async () => {
    const baseline = await renderPanel({ promoPriceIdr: 34900 })
    const comparisonPill = screen.getByTestId('product-market-comparison')
    expect(comparisonPill.textContent).toMatch(/Lebih hemat|Di atas pasar|Setara harga pasar/i)
    baseline.unmount()

    const pwp = await renderPanel({ promoPriceIdr: 34900, isPwp: true })
    expect(screen.queryByTestId('product-market-comparison')).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Lebih hemat|Di atas pasar|Setara harga pasar/i)
    ).not.toBeInTheDocument()
    pwp.unmount()

    const expired = await renderPanel({ promoPriceIdr: 34900, isNonCurrent: true })
    expect(screen.queryByTestId('product-market-comparison')).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Lebih hemat|Di atas pasar|Setara harga pasar/i)
    ).not.toBeInTheDocument()
    expired.unmount()

    await renderPanel({ promoPriceIdr: 34900, isAmbiguousMultiBuy: true })
    expect(screen.queryByTestId('product-market-comparison')).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Lebih hemat|Di atas pasar|Setara harga pasar/i)
    ).not.toBeInTheDocument()
  })
})
