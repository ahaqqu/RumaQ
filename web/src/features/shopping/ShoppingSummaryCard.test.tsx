import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createI18nInstance, type AppLocale } from '../../i18n'
import { computeShoppingSummary, type ShoppingSummaryInput } from '../../lib/shopping-summary'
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

function renderCard(
  items: ShoppingSummaryInput[],
  locale: AppLocale = 'id',
  collapsible = false,
  isMember = true
) {
  const summary = computeShoppingSummary(items, { isMember })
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
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Jumlah tidak sesuai beli 2/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/Jumlah melebihi maksimal/)).not.toBeInTheDocument()
    expect(
      screen.getByText('+ 1 barang dihitung sebagian — harga sisanya belum termasuk')
    ).toBeInTheDocument()
    expect(
      screen.queryByText('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Kamu beli 3 barang untuk promo beli 2 barang. Perkiraan total hanya memasukkan harga promo untuk 2 barang. Harga 1 barang lainnya di luar paket tidak diketahui dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
  })

  it('uses the multi-buy shortfall copy when qty 1 of Beli 2 leaves the whole line unpriced', () => {
    renderCard([bundleInput({ quantity: 1 })])

    expect(screen.getByText('Harga tidak tersedia')).toBeInTheDocument()
    expect(
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Jumlah tidak sesuai beli 2/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/Jumlah melebihi maksimal/)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Kamu beli 1 barang untuk promo beli 2 barang. Perkiraan total tidak memasukkan harga 1 barang ini karena harga di luar paket atau total paket belum diketahui.',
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

    expect(screen.getByText(/Sania Cap: Jumlah melebihi maksimal/)).toBeInTheDocument()
    expect(screen.getByText(/Kopi Bundle: Jumlah melebihi maksimal/)).toBeInTheDocument()
    expect(screen.getByText(/Kopi Bundle: Jumlah tidak sesuai beli 3/)).toBeInTheDocument()
    expect(screen.queryByText(/Sania Cap: Jumlah tidak sesuai beli/)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Kamu beli 4 barang yang melebihi promo maksimal 2 barang. Perkiraan total hanya memasukkan harga promo untuk 2 barang. Harga 2 barang lainnya tidak diketahui dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Kamu beli 5 barang yang melebihi promo maksimal 4 barang. Perkiraan total hanya memasukkan harga 3 barang yang memenuhi aturan promo. Harga 1 barang yang melebihi batas tidak diketahui dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Kamu beli 5 barang untuk promo beli 3 barang. Perkiraan total hanya memasukkan harga promo untuk 3 barang. Harga 1 barang lainnya di luar paket tidak diketahui dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
  })

  it('shows one unreachable-bundle warning for Beli 5 / Maks 4 instead of overflow and shortfall', () => {
    renderCard([
      bundleInput({
        id: 'unreachable',
        name: 'Indomie Mi Instan Goreng Special 5×85 g',
        quantity: 5,
        multiBuyQuantity: 5,
        quantityLimit: 4,
      }),
    ])

    expect(screen.getByText('Harga tidak tersedia')).toBeInTheDocument()
    expect(
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Promo tidak bisa didapat/)
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Promo Beli 5 tidak bisa didapat karena batas maksimal 4 barang per transaksi. Harga 5 barang ini belum tersedia dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Jumlah melebihi maksimal/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Jumlah tidak sesuai beli/)).not.toBeInTheDocument()
    expect(
      screen.getByText('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
    ).toBeInTheDocument()
    expect(screen.queryByText(/barang dihitung sebagian/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
  })

  it('keeps the reachable Beli 2 / Maks 4 overflow warning at qty 5 with a partial-priced note', () => {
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
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Jumlah melebihi maksimal/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/Jumlah tidak sesuai beli/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Promo tidak bisa didapat/)).not.toBeInTheDocument()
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
      screen.queryByText(/Indomie Mi Instan Goreng Special 5×85 g: Jumlah tidak sesuai beli 2/)
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    expect(
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Jumlah tidak sesuai beli 2/)
    ).toBeInTheDocument()
  })

  it('renders the English multi-buy copy for remainder and shortfall', () => {
    const { unmount } = renderCard([bundleInput({ quantity: 3 })], 'en')
    expect(
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Quantity doesn't match Buy 2/)
    ).toBeInTheDocument()
    expect(screen.queryByText(/Quantity exceeds the max/)).not.toBeInTheDocument()
    expect(
      screen.getByText('+ 1 item partially priced — the rest is not included yet')
    ).toBeInTheDocument()
    unmount()

    renderCard([bundleInput({ quantity: 1 })], 'en')
    expect(
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Quantity doesn't match Buy 2/)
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
      screen.getByText(/Indomie Mi Instan Goreng Special 5×85 g: Promo unavailable/)
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: "The Buy 5 promo can't be reached because the limit is 4 pcs per transaction. The price of these 5 pcs is unknown and not included in the total.",
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Quantity exceeds the max/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Quantity doesn't match Buy/)).not.toBeInTheDocument()
  })

  it('separates excluded member-only lines from the Non-member subtotal (#1133)', () => {
    renderCard(
      [
        bundleInput({
          id: 'regular',
          name: 'Tisu 365',
          quantity: 1,
          shelfAmount: '10000',
          multiBuyQuantity: null,
          multiBuyTotal: null,
        }),
        bundleInput({
          id: 'member-only',
          name: 'Nata De Coco 365',
          quantity: 2,
          shelfAmount: null,
          memberAmount: '14900',
          memberRequired: true,
          multiBuyQuantity: null,
          multiBuyTotal: null,
        }),
      ],
      'id',
      false,
      false
    )

    expect(screen.getByText('Rp 10.000')).toBeInTheDocument()
    const excludedLine = screen.getByText('Khusus member: Rp 29.800 (1 barang) — belum termasuk')
    expect(excludedLine.closest('p')).toHaveClass('text-ink-2', 'tabular-nums')
    expect(excludedLine.closest('p')).not.toHaveClass('text-berry-deep')
    expect(screen.queryByText(/Termasuk 1 barang harga member/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
  })

  it('shows Harga tidak tersedia plus the excluded line when only member-only items exist', () => {
    renderCard(
      [
        bundleInput({
          id: 'member-only',
          name: 'Kraft Keju Cheddar Olahan 165 g',
          quantity: 1,
          shelfAmount: null,
          memberAmount: '29900',
          memberRequired: true,
          multiBuyQuantity: null,
          multiBuyTotal: null,
        }),
      ],
      'id',
      false,
      false
    )

    expect(screen.getByText('Harga tidak tersedia')).toBeInTheDocument()
    expect(
      screen.getByText('Khusus member: Rp 29.900 (1 barang) — belum termasuk')
    ).toBeInTheDocument()
    expect(screen.queryByText(/Termasuk/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
  })

  it('keeps Member totals unchanged and uses the reworded included note', () => {
    renderCard(
      [
        bundleInput({
          id: 'regular',
          name: 'Tisu 365',
          quantity: 1,
          shelfAmount: '10000',
          multiBuyQuantity: null,
          multiBuyTotal: null,
        }),
        bundleInput({
          id: 'member-only',
          name: 'Nata De Coco 365',
          quantity: 2,
          shelfAmount: null,
          memberAmount: '14900',
          memberRequired: true,
          multiBuyQuantity: null,
          multiBuyTotal: null,
        }),
      ],
      'id',
      false,
      true
    )

    expect(screen.getByText('Rp 39.800')).toBeInTheDocument()
    expect(screen.getByText('Termasuk 1 barang harga member')).toBeInTheDocument()
    expect(screen.queryByText(/Khusus member:/)).not.toBeInTheDocument()
  })

  it('renders the English excluded member-only line with singular and plural counts', () => {
    const { unmount } = renderCard(
      [
        bundleInput({
          id: 'regular',
          name: 'Tisu 365',
          quantity: 1,
          shelfAmount: '10000',
          multiBuyQuantity: null,
          multiBuyTotal: null,
        }),
        bundleInput({
          id: 'member-only',
          name: 'Nata De Coco 365',
          quantity: 2,
          shelfAmount: null,
          memberAmount: '14900',
          memberRequired: true,
          multiBuyQuantity: null,
          multiBuyTotal: null,
        }),
      ],
      'en',
      false,
      false
    )
    expect(screen.getByText('Member only: Rp 29,800 (1 item) — not included')).toBeInTheDocument()
    expect(screen.queryByText(/Includes 1 item/)).not.toBeInTheDocument()
    unmount()

    renderCard(
      [
        bundleInput({
          id: 'member-only-1',
          name: 'Nata De Coco 365',
          quantity: 2,
          shelfAmount: null,
          memberAmount: '14900',
          memberRequired: true,
          multiBuyQuantity: null,
          multiBuyTotal: null,
        }),
        bundleInput({
          id: 'member-only-2',
          name: 'Kraft Keju 165 g',
          quantity: 1,
          shelfAmount: null,
          memberAmount: '9900',
          memberRequired: true,
          multiBuyQuantity: null,
          multiBuyTotal: null,
        }),
      ],
      'en',
      false,
      false
    )
    expect(screen.getByText('Member only: Rp 39,700 (2 items) — not included')).toBeInTheDocument()
    expect(screen.getByText('Price unavailable')).toBeInTheDocument()
  })

  it('shows the PWP minimum-spend warning and keeps the excluded line out of the subtotal', () => {
    renderCard([
      bundleInput({
        id: 'pwp-1',
        name: 'Head & Shoulders Shampoo Anti Dandruff Pump 680 ml',
        quantity: 1,
        shelfAmount: '94900',
        multiBuyQuantity: null,
        multiBuyTotal: null,
        storeName: 'Superindo',
        pwpMinSpendIdr: 120000,
      }),
    ])

    expect(screen.getByText('Harga tidak tersedia')).toBeInTheDocument()
    expect(
      screen.getByText(
        /Head & Shoulders Shampoo Anti Dandruff Pump 680 ml: Min belanja Rp 120.000 belum tercapai/
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Total belanja di toko ini Rp 94.900, kurang Rp 25.100 dari minimal Rp 120.000. Harga PWP belum termasuk dalam perkiraan total.',
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/barang tanpa harga terverifikasi/)).not.toBeInTheDocument()
    expect(screen.queryByText(/barang dihitung sebagian/)).not.toBeInTheDocument()
  })
})
