import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance, type AppLocale } from '../../i18n'
import { createWebQueryClient } from '../../lib/public-queries'
import { createAppRouter } from '../../router'
import { ShoppingItemRow, type ShoppingItemRowProps } from './ShoppingItemRow'
import type { ShoppingItemView } from './shopping-view'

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
    const { props } = await renderRow(item)

    const quantityGroup = screen.getByRole('group', { name: 'Jumlah 2 tabung' })
    const quantityText = within(quantityGroup).getByText('2 tabung')
    expect(quantityText).toHaveClass('tabular-nums', 'min-w-[2.25rem]', 'break-words')
    expect(quantityGroup).toHaveClass('max-w-full')

    expect(screen.getByRole('button', { name: 'Gas LPG 3kg' })).toBeInTheDocument()
    expect(screen.getByText('Harga belum tersedia')).toBeInTheDocument()
    expect(screen.getByText('di warung')).toBeInTheDocument()

    const decrease = screen.getByRole('button', { name: 'Kurangi jumlah Gas LPG 3kg' })
    const increase = screen.getByRole('button', { name: 'Tambah jumlah Gas LPG 3kg' })
    const remove = screen.getByRole('button', { name: 'Hapus Gas LPG 3kg' })
    const check = screen.getByRole('button', { name: 'Tandai selesai Gas LPG 3kg' })
    for (const button of [decrease, increase, remove, check]) {
      expect(button).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    }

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
    const quantityGroup = screen.getByRole('group', { name: 'Jumlah 2 pcs' })
    expect(within(quantityGroup).getByText('2')).toBeInTheDocument()
    expect(within(quantityGroup).queryByText('2 pcs')).not.toBeInTheDocument()
    expect(screen.queryByText(/2 pcs/)).not.toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Kurangi jumlah Ikan Shisamo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tambah jumlah Ikan Shisamo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus Ikan Shisamo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tandai selesai Ikan Shisamo' })).toBeInTheDocument()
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
})
