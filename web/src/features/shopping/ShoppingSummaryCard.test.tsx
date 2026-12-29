import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createI18nInstance, type AppLocale } from '../../i18n'
import { computeShoppingSummary, type ShoppingSummaryInput } from '../../lib/truth-formatters'
import { ShoppingSummaryCard } from './ShoppingSummaryCard'

function bundleInput(overrides: Partial<ShoppingSummaryInput> = {}): ShoppingSummaryInput {
  return {
    id: 'bundle-1',
    name: 'Indomie Mi Instan Goreng Special 5×85 g',
    kind: 'offer',
    quantity: 3,
    unitLabel: 'pcs',
    status: 'current',
    shelfAmount: '30000',
    memberAmount: null,
    memberRequired: false,
    multiBuyQuantity: 2,
    multiBuyTotal: true,
    quantityLimit: null,
    ...overrides,
  }
}

function renderCard(items: ShoppingSummaryInput[], locale: AppLocale = 'id', collapsible = false) {
  const summary = computeShoppingSummary(items)
  return render(
    <I18nextProvider i18n={createI18nInstance(locale)}>
      <ShoppingSummaryCard
        totalItems={items.length}
        checkedItems={0}
        summary={summary}
        locale={locale}
        collapsible={collapsible}
      />
    </I18nextProvider>
  )
}

describe('ShoppingSummaryCard (#1167)', () => {
  afterEach(() => {
    cleanup()
  })

  it('shows the multi-buy remainder copy for qty 3 of Beli 2 without a promo-limit warning', () => {
    renderCard([bundleInput({ quantity: 3 })])

    expect(
      screen.getByRole('region', { name: 'Perkiraan total terverifikasi' })
    ).toBeInTheDocument()
    expect(screen.getByText('Rp 30.000')).toBeInTheDocument()
    expect(
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Promo untuk beli 2/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/Promo maksimal/)).not.toBeInTheDocument()
    expect(
      screen.getByText('+ 1 barang dihitung sebagian — harga sisanya belum termasuk')
    ).toBeInTheDocument()
    expect(
      screen.queryByText('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Anda beli 3 pcs untuk promo beli 2 pcs. Perkiraan total hanya memasukkan harga 2 pcs yang promo. Harga 1 pcs lainnya di luar paket tidak diketahui dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
  })

  it('uses the multi-buy shortfall copy when qty 1 of Beli 2 leaves the whole line unpriced', () => {
    renderCard([bundleInput({ quantity: 1 })])

    expect(screen.getByText('Harga belum tersedia')).toBeInTheDocument()
    expect(
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Promo untuk beli 2/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/Promo maksimal/)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Anda beli 1 pcs untuk promo beli 2 pcs. Perkiraan total tidak memasukkan harga 1 pcs ini karena harga di luar paket atau total paket belum diketahui.',
      })
    ).toBeInTheDocument()
    expect(
      screen.getByText('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
    ).toBeInTheDocument()
    expect(screen.queryByText(/barang dihitung sebagian/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
  })

  it('renders the fully unpriced and partially priced notes together for a mixed list', () => {
    renderCard([
      bundleInput({ id: 'partial', quantity: 3 }),
      bundleInput({
        id: 'custom',
        kind: 'custom',
        name: 'Gula pasir',
        quantity: 1,
        shelfAmount: null,
        multiBuyQuantity: null,
        multiBuyTotal: null,
      }),
    ])

    expect(screen.getByText('Rp 30.000')).toBeInTheDocument()
    expect(
      screen.getByText('+ 1 barang dihitung sebagian — harga sisanya belum termasuk')
    ).toBeInTheDocument()
    expect(
      screen.getByText('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
    ).toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
  })

  it('keeps quantity-limit overflow and multi-buy reasons as separate warnings', () => {
    renderCard([
      bundleInput({
        id: 'cap-only',
        name: 'Sania Cap',
        quantity: 4,
        shelfAmount: '34900',
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: 2,
      }),
      bundleInput({
        id: 'both',
        name: 'Kopi Bundle',
        quantity: 5,
        multiBuyQuantity: 3,
        quantityLimit: 4,
      }),
    ])

    expect(screen.getByText(/Sania Cap: Promo maksimal 2 pcs/)).toBeInTheDocument()
    expect(screen.getByText(/Kopi Bundle: Promo maksimal 4 pcs/)).toBeInTheDocument()
    expect(screen.getByText(/Kopi Bundle: Promo untuk beli 3/)).toBeInTheDocument()
    expect(screen.queryByText(/Sania Cap: Promo untuk beli/)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Anda beli 4 pcs yang melebihi promo maksimal 2 pcs. Perkiraan total hanya memasukkan harga 2 pcs yang promo. Harga 2 pcs lainnya tidak diketahui dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Anda beli 5 pcs yang melebihi promo maksimal 4 pcs. Perkiraan total hanya memasukkan harga 3 pcs yang memenuhi aturan promo. Harga 1 pcs yang melebihi batas tidak diketahui dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Anda beli 5 pcs untuk promo beli 3 pcs. Perkiraan total hanya memasukkan harga 3 pcs yang promo. Harga 1 pcs lainnya di luar paket tidak diketahui dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
  })

  it('shows one unreachable-bundle warning for Beli 5 / Maks. 4 instead of overflow and shortfall', () => {
    renderCard([
      bundleInput({
        id: 'unreachable',
        name: 'Indomie Mi Instan Goreng Special 5×85 g',
        quantity: 5,
        multiBuyQuantity: 5,
        quantityLimit: 4,
      }),
    ])

    expect(screen.getByText('Harga belum tersedia')).toBeInTheDocument()
    expect(
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Beli 5 · melebihi Maks\. 4 pcs/)
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Promo Beli 5 tidak bisa didapat karena batas maksimal 4 pcs per transaksi. Harga 5 pcs ini belum tersedia dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Promo maksimal/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Promo untuk beli/)).not.toBeInTheDocument()
    expect(
      screen.getByText('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
    ).toBeInTheDocument()
    expect(screen.queryByText(/barang dihitung sebagian/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
  })

  it('keeps the reachable Beli 2 / Maks. 4 overflow warning at qty 5 with a partial-priced note', () => {
    renderCard([
      bundleInput({
        id: 'reachable',
        quantity: 5,
        multiBuyQuantity: 2,
        quantityLimit: 4,
      }),
    ])

    expect(screen.getByText('Rp 60.000')).toBeInTheDocument()
    expect(
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Promo maksimal 4 pcs/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/Promo untuk beli/)).not.toBeInTheDocument()
    expect(screen.queryByText(/melebihi Maks/)).not.toBeInTheDocument()
    expect(
      screen.getByText('+ 1 barang dihitung sebagian — harga sisanya belum termasuk')
    ).toBeInTheDocument()
    expect(
      screen.queryByText('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
    ).not.toBeInTheDocument()
  })

  it('collapses the full breakdown behind a compact row when collapsible', () => {
    renderCard([bundleInput({ quantity: 3 })], 'id', true)

    const toggle = screen.getByRole('button', { name: /Perkiraan total terverifikasi/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Rp 30.000')).toBeInTheDocument()
    expect(
      screen.queryByText(/Indomie Mi Instan Goreng Special 5×85 g: Promo untuk beli 2/)
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    expect(
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Promo untuk beli 2/)
    ).toBeInTheDocument()
  })

  it('renders the English multi-buy copy for remainder and shortfall', () => {
    const { unmount } = renderCard([bundleInput({ quantity: 3 })], 'en')
    expect(
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Promo for buying 2/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/Promo max/)).not.toBeInTheDocument()
    expect(
      screen.getByText('+ 1 item partially priced — the rest is not included yet')
    ).toBeInTheDocument()
    unmount()

    renderCard([bundleInput({ quantity: 1 })], 'en')
    expect(
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Promo for buying 2/)
    ).toBeInTheDocument()
    expect(screen.getByText('Price unavailable')).toBeInTheDocument()
    expect(
      screen.getByText('+ 1 item without a verified price (not included yet)')
    ).toBeInTheDocument()
    expect(screen.queryByText(/partially priced/)).not.toBeInTheDocument()
  })

  it('renders the English unreachable-bundle copy', () => {
    renderCard(
      [
        bundleInput({
          id: 'unreachable-en',
          quantity: 5,
          multiBuyQuantity: 5,
          quantityLimit: 4,
        }),
      ],
      'en'
    )

    expect(
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Buy 5 · exceeds max 4 pcs/)
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: "The Buy 5 promo can't be reached because the limit is 4 pcs per transaction. The price of these 5 pcs is unknown and not included in the total.",
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Promo max/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Promo for buying/)).not.toBeInTheDocument()
  })
})
