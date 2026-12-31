import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance, type AppLocale } from '../../i18n'
import { createWebQueryClient } from '../../lib/public-queries'
import { computeShoppingSummary } from '../../lib/shopping-summary'
import { createAppRouter } from '../../router'
import { assertNoSub12pxText } from '../../test-assertions'
import { ShoppingItemRow, type ShoppingItemRowProps } from './ShoppingItemRow'
import { toSummaryInput, type ShoppingItemView } from './shopping-view'

const INFO_CHIP_CLASSES = [
  'inline-flex',
  'items-center',
  'rounded-md',
  'border',
  'border-a1-gold-line-mid',
  'bg-gold-soft',
  'px-1.5',
  'py-0.5',
  'text-xs',
  'font-bold',
  'text-gold-ink',
] as const
const WARNING_TEXT_CLASSES = [
  'inline-flex',
  'items-center',
  'gap-0.5',
  'text-xs',
  'font-semibold',
  'text-warn-ink',
] as const

function customItem(overrides: Partial<ShoppingItemView> = {}): ShoppingItemView {
  return {
    id: 'custom-lpg',
    kind: 'custom',
    offerId: null,
    productId: null,
    name: 'Gas LPG 3kg',
    brand: null,
    sizeLabel: null,
    storeName: null,
    quantity: 2,
    unitLabel: 'tabung',
    checked: false,
    note: 'di warung',
    status: 'current',
    shelfAmount: null,
    memberAmount: null,
    memberRequired: false,
    multiBuyQuantity: null,
    multiBuyTotal: null,
    quantityLimit: null,
    pwpMinSpendIdr: null,
    lastSeenPrice: null,
    ...overrides,
  }
}

function offerItem(overrides: Partial<ShoppingItemView> = {}): ShoppingItemView {
  return {
    id: 'offer-sania',
    kind: 'offer',
    offerId: 'offer-sania-1',
    productId: 'prod-sania-1',
    name: 'Ikan Shisamo',
    brand: null,
    sizeLabel: '150 g',
    storeName: 'Superindo',
    quantity: 2,
    unitLabel: 'pcs',
    checked: false,
    note: null,
    status: 'current',
    shelfAmount: '25900',
    memberAmount: null,
    memberRequired: false,
    multiBuyQuantity: null,
    multiBuyTotal: null,
    quantityLimit: null,
    pwpMinSpendIdr: null,
    lastSeenPrice: '25900',
    ...overrides,
  }
}

async function renderRow(
  item: ShoppingItemView,
  locale: AppLocale = 'id',
  overrides: Partial<ShoppingItemRowProps> = {}
) {
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: ['/shopping'] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance(locale)

  const props: ShoppingItemRowProps = {
    item,
    lineResult: undefined,
    locale,
    onEditCustom: vi.fn(),
    onStepQuantity: vi.fn(),
    onDeleteItem: vi.fn(),
    onToggleChecked: vi.fn(),
    ...overrides,
  }

  const view = render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <RouterContextProvider router={router}>
          <ul>
            <ShoppingItemRow {...props} />
          </ul>
        </RouterContextProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )

  return { ...view, props }
}

describe('ShoppingItemRow (#1137)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.localStorage.clear()
  })

  it('shows the saved unit next to the quantity on custom item rows', async () => {
    const item = customItem()
    const { props, container } = await renderRow(item)
    assertNoSub12pxText(container)

    const quantityGroup = screen.getByRole('group', { name: 'Jumlah 2 tabung' })
    const quantityText = within(quantityGroup).getByText('2 tabung')
    // The group name already conveys the quantity and unit, so the visible
    // text stays out of the accessibility tree.
    expect(quantityText).toHaveAttribute('aria-hidden', 'true')

    expect(screen.getByRole('button', { name: 'Gas LPG 3kg' })).toBeInTheDocument()
    expect(screen.queryByText('Harga tidak tersedia')).not.toBeInTheDocument()
    expect(screen.getByText('di warung')).toBeInTheDocument()

    const decrease = screen.getByRole('button', { name: 'Kurangi jumlah Gas LPG 3kg' })
    const increase = screen.getByRole('button', { name: 'Tambah jumlah Gas LPG 3kg' })
    const deleteButton = screen.getByRole('button', { name: 'Hapus Gas LPG 3kg' })
    expect(deleteButton).toHaveClass(
      'min-h-[44px]',
      'bg-berry-soft',
      'text-berry-deep',
      'hover:bg-berry-soft-hover'
    )
    expect(deleteButton.className).not.toMatch(/hover:bg-\S+\/\d+/)
    expect(screen.getByRole('button', { name: 'Tandai selesai Gas LPG 3kg' })).toBeInTheDocument()

    fireEvent.click(decrease)
    fireEvent.click(increase)
    expect(props.onStepQuantity).toHaveBeenNthCalledWith(1, item, -1)
    expect(props.onStepQuantity).toHaveBeenNthCalledWith(2, item, 1)

    fireEvent.click(screen.getByRole('button', { name: 'Gas LPG 3kg' }))
    expect(props.onEditCustom).toHaveBeenCalledWith(item)
  })

  it('falls back to just the quantity when the custom unit is null, empty, or whitespace', async () => {
    for (const unitLabel of [null, '', '   ']) {
      const { unmount } = await renderRow(customItem({ unitLabel }))
      const quantityGroup = screen.getByRole('group', { name: 'Jumlah 2' })
      expect(within(quantityGroup).getByText('2')).toBeInTheDocument()
      expect(screen.queryByText(/tabung/)).not.toBeInTheDocument()
      unmount()
    }
  })

  it('keeps non-custom row quantity display unchanged while naming its quantity and unit', async () => {
    await renderRow(offerItem())

    const link = screen.getByRole('link', { name: 'Ikan Shisamo' })
    expect(link).toHaveAttribute('href', '/products/prod-sania-1')

    // Non-custom rows still show the bare number; the data unit lives in the
    // accessible name only.
    const quantityGroup = screen.getByRole('group', { name: 'Jumlah 2 barang' })
    expect(within(quantityGroup).getByText('2')).toBeInTheDocument()
    expect(within(quantityGroup).queryByText('2 barang')).not.toBeInTheDocument()
    expect(screen.queryByText(/2 barang/)).not.toBeInTheDocument()
    expect(screen.queryByText(/pcs/)).not.toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Kurangi jumlah Ikan Shisamo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tambah jumlah Ikan Shisamo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus Ikan Shisamo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tandai selesai Ikan Shisamo' })).toBeInTheDocument()
  })

  it('disables native dragging on the product link so a mouse swipe opens the delete tray (#1313)', async () => {
    await renderRow(offerItem())

    const link = screen.getByRole('link', { name: 'Ikan Shisamo' })
    // Native anchor dragging cancels the pointer stream before useSwipeReveal
    // can open the delete tray; the link stays clickable and keeps its name.
    expect(link).toHaveAttribute('draggable', 'false')
    expect(link).toHaveAttribute('href', '/products/prod-sania-1')
    expect(screen.getByRole('button', { name: 'Hapus Ikan Shisamo' })).toBeInTheDocument()
  })

  it('places Promo berakhir on its own line below the last-seen price', async () => {
    await renderRow(
      offerItem({
        status: 'expired',
        shelfAmount: null,
        lastSeenPrice: '25900',
      })
    )

    const status = screen.getByText('Promo berakhir')
    const statusLine = status.closest('div') as HTMLElement | null
    expect(statusLine).toHaveClass('mt-1', 'flex')
    const priceLine = statusLine?.previousElementSibling as HTMLElement | null
    expect(priceLine).not.toBeNull()
    expect(priceLine).toHaveTextContent('Rp 25.900')
    expect(priceLine).not.toBe(statusLine)
  })

  it('uses Promo ditarik and the promo-withdrawn hint for withdrawn rows (#1138)', async () => {
    await renderRow(
      offerItem({
        status: 'withdrawn',
        shelfAmount: null,
        lastSeenPrice: '25900',
      })
    )

    expect(screen.getByText('Promo ditarik')).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Harga yang ditampilkan adalah harga terakhir sebelum promo ditarik karena koreksi verifikasi (jika tersedia). Harga ini tidak berlaku dan tidak termasuk dalam perkiraan total.',
      })
    ).toBeInTheDocument()
  })

  it('places Khusus member on its own line below the price instead of inline', async () => {
    const item = offerItem({
      name: 'Brokoli Import',
      sizeLabel: '100 g',
      shelfAmount: null,
      memberAmount: '3990',
      memberRequired: true,
      quantity: 1,
    })
    await renderRow(item, 'id', {
      lineResult: computeShoppingSummary([toSummaryInput(item)]).lines[0],
    })

    const price = screen.getByText('3.990')
    const priceRow = price.parentElement?.parentElement as HTMLElement
    const memberChip = screen.getByText('Khusus member')
    const memberLine = memberChip.parentElement as HTMLElement
    expect(priceRow).toContainElement(price)
    expect(priceRow).not.toContainElement(memberChip)
    expect(memberLine).toHaveClass('mt-1', 'flex')
    expect(memberLine.parentElement).toBe(priceRow.parentElement)
    expect(memberChip).toHaveClass(...INFO_CHIP_CLASSES)
    expect(memberChip).not.toHaveClass('bg-berry-soft')
  })

  it('places the Sedaap multi-buy chip on a new line below the price, like Khusus member', async () => {
    const item = offerItem({
      name: 'Sedaap Mi Instant',
      sizeLabel: '71 g · Pack',
      shelfAmount: '8500',
      quantity: 3,
      multiBuyQuantity: 3,
      multiBuyTotal: true,
      memberRequired: true,
    })
    await renderRow(item, 'id', {
      lineResult: computeShoppingSummary([toSummaryInput(item)]).lines[0],
    })

    const price = screen.getByText('8.500')
    const priceRow = price.parentElement?.parentElement as HTMLElement
    const multiBuyChip = screen.getByText('Beli 3 · Rp 8.500')
    const memberChip = screen.getByText('Khusus member')
    const chipLine = multiBuyChip.parentElement as HTMLElement

    expect(priceRow).toContainElement(price)
    expect(priceRow).not.toContainElement(multiBuyChip)
    expect(priceRow).not.toContainElement(memberChip)
    expect(multiBuyChip).toHaveClass(...INFO_CHIP_CLASSES)
    expect(chipLine).toHaveClass('mt-1', 'flex', 'flex-wrap')
    expect(chipLine).toContainElement(memberChip)
    expect(chipLine.parentElement).toBe(priceRow.parentElement)
    // Info chips follow the card contract: Khusus member leads Beli N.
    expect(
      memberChip.compareDocumentPosition(multiBuyChip) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('keeps the quantity-limit overflow warning on the meta line below the price too', async () => {
    const item = offerItem({
      name: 'Sedaap Mi Instant',
      shelfAmount: '8500',
      quantity: 4,
      quantityLimit: 2,
    })
    await renderRow(item, 'id', {
      lineResult: computeShoppingSummary([toSummaryInput(item)]).lines[0],
    })

    const price = document.querySelector('.text-berry-deep') as HTMLElement
    const priceRow = price.parentElement as HTMLElement
    const warning = screen.getByText('Jumlah melebihi maksimal')
    expect(warning.parentElement).toHaveClass(...WARNING_TEXT_CLASSES)
    expect(screen.queryByText('Maks 2 barang')).not.toBeInTheDocument()
    expect(priceRow).toContainElement(price)
    expect(priceRow).toHaveClass('mt-0.5', 'flex', 'flex-wrap')
    expect(priceRow).not.toContainElement(warning)
    expect(warning.parentElement?.parentElement).toHaveClass('mt-1', 'flex', 'flex-wrap')
  })

  it('keeps the product name and size in a baseline wrap row with a nowrap size', async () => {
    await renderRow(offerItem({ name: 'Sirloin Meltique', sizeLabel: '200 g' }))

    const link = screen.getByRole('link', { name: 'Sirloin Meltique' })
    const size = screen.getByText('200 g')
    const titleRow = link.parentElement as HTMLElement | null
    expect(titleRow).not.toBeNull()
    expect(titleRow).toHaveClass('flex', 'flex-wrap', 'items-baseline')
    expect(titleRow?.contains(size)).toBe(true)
    expect(size).toHaveClass('whitespace-nowrap')
  })

  it('keeps the quantity group label without a unit for non-custom rows that have none', async () => {
    await renderRow(offerItem({ unitLabel: null }))

    const quantityGroup = screen.getByRole('group', { name: 'Jumlah 2' })
    expect(within(quantityGroup).getByText('2')).toBeInTheDocument()
  })

  it('uses the English quantity group label for custom item units', async () => {
    await renderRow(customItem(), 'en')

    const quantityGroup = screen.getByRole('group', { name: 'Quantity 2 tabung' })
    expect(within(quantityGroup).getByText('2 tabung')).toBeInTheDocument()
  })

  it('renders multi-buy shortfall and remainder labels separately from quantity-limit overflow (#1167)', async () => {
    const bundleBase = offerItem({
      id: 'offer-indomie',
      name: 'Indomie Mi Instan Goreng Special 5×85 g',
      shelfAmount: '30000',
      multiBuyQuantity: 2,
      multiBuyTotal: true,
      quantity: 1,
    })

    const shortfall = await renderRow(bundleBase, 'id', {
      lineResult: computeShoppingSummary([toSummaryInput(bundleBase)]).lines[0],
    })
    expect(screen.getByText('Jumlah tidak sesuai beli 2')).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Kamu beli 1 barang untuk promo beli 2 barang. Perkiraan total tidak memasukkan harga 1 barang ini karena harga di luar paket atau total paket belum diketahui.',
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Jumlah melebihi maksimal/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
    shortfall.unmount()

    const remainderItem = offerItem({ ...bundleBase, quantity: 3 })
    const remainder = await renderRow(remainderItem, 'id', {
      lineResult: computeShoppingSummary([toSummaryInput(remainderItem)]).lines[0],
    })
    expect(screen.getByText('Jumlah tidak sesuai beli 2')).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Kamu beli 3 barang untuk promo beli 2 barang. Perkiraan total hanya memasukkan harga promo untuk 2 barang. Harga 1 barang lainnya di luar paket tidak diketahui dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Jumlah melebihi maksimal/)).not.toBeInTheDocument()
    expect(screen.getAllByText(/Rp\s*30\.000/).length).toBeGreaterThanOrEqual(1)
    remainder.unmount()

    const limitItem = offerItem({
      ...bundleBase,
      multiBuyQuantity: null,
      multiBuyTotal: null,
      quantity: 3,
      quantityLimit: 2,
    })
    const limit = await renderRow(limitItem, 'id', {
      lineResult: computeShoppingSummary([toSummaryInput(limitItem)]).lines[0],
    })
    expect(screen.getByText('Jumlah melebihi maksimal')).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Kamu beli 3 barang yang melebihi promo maksimal 2 barang. Perkiraan total hanya memasukkan harga promo untuk 2 barang. Harga 1 barang lainnya tidak diketahui dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Jumlah tidak sesuai beli/)).not.toBeInTheDocument()
    expect(screen.queryByText('Maks 2 barang')).not.toBeInTheDocument()
    limit.unmount()

    const bothItem = offerItem({
      ...bundleBase,
      multiBuyQuantity: 3,
      quantity: 5,
      quantityLimit: 4,
    })
    const both = await renderRow(bothItem, 'id', {
      lineResult: computeShoppingSummary([toSummaryInput(bothItem)]).lines[0],
    })
    expect(screen.getByText('Jumlah melebihi maksimal')).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Kamu beli 5 barang yang melebihi promo maksimal 4 barang. Perkiraan total hanya memasukkan harga 3 barang yang memenuhi aturan promo. Harga 1 barang yang melebihi batas tidak diketahui dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
    expect(screen.getByText('Jumlah tidak sesuai beli 3')).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Kamu beli 5 barang untuk promo beli 3 barang. Perkiraan total hanya memasukkan harga promo untuk 3 barang. Harga 1 barang lainnya di luar paket tidak diketahui dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
    expect(screen.queryByText('Maks 4 barang')).not.toBeInTheDocument()
    both.unmount()

    const english = await renderRow(bundleBase, 'en', {
      lineResult: computeShoppingSummary([toSummaryInput(bundleBase)]).lines[0],
    })
    expect(screen.getByText("Quantity doesn't match Buy 2")).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: "You're buying 1 pcs for the buy-2 promo. The estimated total does not include these 1 pcs because the price outside the bundle or the bundle total is unknown.",
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Quantity exceeds the max/)).not.toBeInTheDocument()
    english.unmount()
  })

  it('shows one unreachable-bundle warning for Beli 5 / Maks 4 instead of overflow and shortfall (#1126)', async () => {
    const unreachableItem = offerItem({
      name: 'Indomie Mi Instan Goreng Special 5×85 g',
      shelfAmount: '30000',
      multiBuyQuantity: 5,
      multiBuyTotal: true,
      quantity: 5,
      quantityLimit: 4,
    })
    const unreachable = await renderRow(unreachableItem, 'id', {
      lineResult: computeShoppingSummary([toSummaryInput(unreachableItem)]).lines[0],
    })
    expect(screen.getByText('Promo tidak bisa didapat')).toBeInTheDocument()
    expect(screen.getByText('Maks 4 barang')).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Promo Beli 5 tidak bisa didapat karena batas maksimal 4 barang per transaksi. Harga 5 barang ini belum tersedia dan tidak termasuk dalam total.',
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Jumlah melebihi maksimal/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Jumlah tidak sesuai beli/)).not.toBeInTheDocument()
    expect(screen.queryByText(/melebihi batas promo/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Rp\s*0\b/)).not.toBeInTheDocument()
    unreachable.unmount()

    const english = await renderRow(unreachableItem, 'en', {
      lineResult: computeShoppingSummary([toSummaryInput(unreachableItem)]).lines[0],
    })
    expect(screen.getByText('Promo unavailable')).toBeInTheDocument()
    expect(screen.getByText('Max 4 items')).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: "The Buy 5 promo can't be reached because the limit is 4 pcs per transaction. The price of these 5 pcs is unknown and not included in the total.",
      })
    ).toBeInTheDocument()
    expect(screen.queryByText(/Quantity exceeds the max/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Quantity doesn't match Buy/)).not.toBeInTheDocument()
    english.unmount()

    const reachableItem = offerItem({
      name: '365 Facial Tissue',
      shelfAmount: '36990',
      multiBuyQuantity: 2,
      multiBuyTotal: true,
      quantity: 5,
      quantityLimit: 4,
    })
    await renderRow(reachableItem, 'id', {
      lineResult: computeShoppingSummary([toSummaryInput(reachableItem)]).lines[0],
    })
    expect(screen.getByText('Jumlah melebihi maksimal')).toBeInTheDocument()
    expect(screen.queryByText('Maks 4 barang')).not.toBeInTheDocument()
    expect(screen.queryByText(/Jumlah tidak sesuai beli/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Promo tidak bisa didapat/)).not.toBeInTheDocument()
    expect(screen.getAllByText(/Rp\s*73\.980/).length).toBeGreaterThanOrEqual(1)
  })

  it('renders excluded member-only rows with a muted price and a Non-member warning (#1133)', async () => {
    const item = offerItem({
      name: 'Kraft Keju Cheddar Olahan 165 g',
      sizeLabel: '165 g',
      shelfAmount: null,
      memberAmount: '29900',
      memberRequired: true,
      quantity: 1,
    })
    const lineResult = computeShoppingSummary([toSummaryInput(item)], { isMember: false }).lines[0]
    const first = await renderRow(item, 'id', { lineResult })

    const price = screen.getByText('29.900')
    expect(price.parentElement).toHaveClass('text-ink-2')
    expect(price.parentElement).not.toHaveClass('text-berry-deep')
    const chip = screen.getByText('Khusus member')
    expect(chip).toHaveClass(...INFO_CHIP_CLASSES)
    const note = screen.getByText('Bukan member')
    expect(note).toHaveClass(...WARNING_TEXT_CLASSES)
    expect(chip.parentElement).toContainElement(note)
    expect(
      screen.getByRole('button', {
        name: 'Harga khusus member tidak termasuk dalam perkiraan total karena kamu bukan member.',
      })
    ).toBeInTheDocument()
    first.unmount()

    const itemTwo = { ...item, quantity: 2 }
    const lineTwo = computeShoppingSummary([toSummaryInput(itemTwo)], {
      isMember: false,
    }).lines[0]
    const two = await renderRow(itemTwo, 'id', { lineResult: lineTwo })
    expect(screen.getByText('59.800').parentElement).toHaveClass('text-ink-2')
    two.unmount()

    const english = await renderRow(item, 'en', { lineResult })
    expect(screen.getByText('Non-member')).toBeInTheDocument()
    expect(screen.getByText('Member only')).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: "The members-only price is excluded from the estimated total because you're not a member.",
      })
    ).toBeInTheDocument()
    english.unmount()
  })

  it('always shows the PWP chip instead of Maks N barang and warns below minimum spend', async () => {
    const item = offerItem({
      name: 'Head & Shoulders Shampoo Anti Dandruff Pump 680 ml',
      shelfAmount: '94900',
      quantity: 1,
      quantityLimit: 14,
      pwpMinSpendIdr: 120000,
    })
    const unmet = await renderRow(item, 'id', {
      lineResult: computeShoppingSummary([toSummaryInput(item)]).lines[0],
    })

    expect(screen.getByText('PWP')).toHaveClass(...INFO_CHIP_CLASSES)
    expect(screen.queryByText('Maks 14 barang')).not.toBeInTheDocument()
    expect(screen.getByText('Min belanja Rp 120.000 belum tercapai').parentElement).toHaveClass(
      ...WARNING_TEXT_CLASSES
    )
    expect(
      screen.getByRole('button', {
        name: 'Total belanja di toko ini Rp 94.900, kurang Rp 25.100 dari minimal Rp 120.000. Harga PWP belum termasuk dalam perkiraan total.',
      })
    ).toBeInTheDocument()
    expect(screen.getByText('94.900').parentElement).toHaveClass('text-ink-2')
    unmet.unmount()

    const metItem = { ...item, quantity: 2 }
    await renderRow(metItem, 'id', {
      lineResult: computeShoppingSummary([toSummaryInput(metItem)]).lines[0],
    })
    expect(screen.getByText('PWP')).toHaveClass(...INFO_CHIP_CLASSES)
    expect(screen.queryByText('Maks 14 barang')).not.toBeInTheDocument()
    expect(screen.queryByText('Min belanja Rp 120.000 belum tercapai')).not.toBeInTheDocument()
    expect(screen.getByText('189.800').parentElement).not.toHaveClass('text-ink-2')
  })
})
