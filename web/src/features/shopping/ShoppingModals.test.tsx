import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance } from '../../i18n'
import { ShoppingModals, type ShoppingModalsProps } from './ShoppingModals'
import {
  SHOPPING_LIST_NAME_MAX_LENGTH,
  type AccountList,
  type ShoppingItemView,
} from './shopping-view'

const customList: AccountList = {
  id: 'list-custom-1',
  name: 'Mingguan',
  isDefault: false,
  source: 'manual',
  version: 1,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  items: [],
}

function typeInto(input: HTMLElement, text: string) {
  fireEvent.change(input, { target: { value: '' } })
  let typed = ''
  for (const char of text) {
    typed += char
    fireEvent.change(input, { target: { value: typed } })
    expect(input).toHaveValue(typed)
  }
}

function renderModals(overrides: Partial<ShoppingModalsProps> = {}, locale: 'id' | 'en' = 'id') {
  const onCreateList = vi.fn()
  const onRenameList = vi.fn()
  const props: ShoppingModalsProps = {
    locale,
    clearAllOpen: false,
    onCloseClearAll: vi.fn(),
    onConfirmClearAll: vi.fn(),
    editingItem: null,
    onCloseEditingItem: vi.fn(),
    onSaveCustomEdit: vi.fn(),
    createListOpen: false,
    onCloseCreateList: vi.fn(),
    onCreateList,
    addItemOpen: false,
    regionId: null,
    existingOfferIds: new Set<string>(),
    onCloseAddItem: vi.fn(),
    onAddCatalogOffer: async () => true,
    onAddCustomItem: async () => true,
    addItemError: null,
    renamingList: null,
    onCloseRenamingList: vi.fn(),
    onRenameList,
    deletingList: null,
    onCloseDeletingList: vi.fn(),
    onConfirmDeleteList: vi.fn(),
    ...overrides,
  }
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={createI18nInstance(locale)}>
        <ShoppingModals {...props} />
      </I18nextProvider>
    </QueryClientProvider>
  )
  return { onCreateList, onRenameList, unmount: rendered.unmount }
}

describe('ShoppingModals shopping-list name limits', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('caps new list names at the UI limit and normalizes whitespace before saving', () => {
    const { onCreateList } = renderModals({ createListOpen: true })
    const input = screen.getByRole('textbox', { name: 'Buat daftar baru' })

    expect(input).toHaveAttribute('maxLength', String(SHOPPING_LIST_NAME_MAX_LENGTH))
    expect(screen.getByText(`Maks ${SHOPPING_LIST_NAME_MAX_LENGTH} karakter`)).toHaveAttribute(
      'id',
      'create-list-name-hint'
    )

    fireEvent.change(input, { target: { value: '  Belanja   Mingguan  ' } })
    fireEvent.submit(input.closest('form')!)
    expect(onCreateList).toHaveBeenCalledWith('Belanja Mingguan')

    fireEvent.change(input, { target: { value: 'x'.repeat(40) } })
    fireEvent.submit(input.closest('form')!)
    expect(onCreateList).toHaveBeenLastCalledWith('x'.repeat(SHOPPING_LIST_NAME_MAX_LENGTH))
  })

  it('caps renamed list names with the same limit', () => {
    const { onRenameList } = renderModals({ renamingList: customList })
    const input = screen.getByRole('textbox', { name: 'Ubah nama daftar' })

    expect(input).toHaveAttribute('maxLength', String(SHOPPING_LIST_NAME_MAX_LENGTH))
    expect(screen.getByText(`Maks ${SHOPPING_LIST_NAME_MAX_LENGTH} karakter`)).toHaveAttribute(
      'id',
      'rename-list-name-hint'
    )

    fireEvent.change(input, { target: { value: '  Belanja   Bulanan  ' } })
    fireEvent.submit(input.closest('form')!)
    expect(onRenameList).toHaveBeenCalledWith('Belanja Bulanan')
  })

  it('keeps raw canonical unit text in the edit input, localises only the placeholder, and submits edited units verbatim', () => {
    const editingItem: ShoppingItemView = {
      id: 'item-1',
      kind: 'custom',
      offerId: null,
      productId: null,
      name: 'Telur Ayam',
      brand: null,
      sizeLabel: null,
      storeName: null,
      quantity: 2,
      unitLabel: 'pcs',
      checked: false,
      note: null,
      status: 'current',
      shelfAmount: null,
      memberAmount: null,
      memberRequired: false,
      multiBuyQuantity: null,
      multiBuyTotal: null,
      quantityLimit: null,
      pwpMinSpendIdr: null,
      lastSeenPrice: null,
    }
    const onSaveCustomEdit = vi.fn()
    const { unmount } = renderModals({ editingItem, onSaveCustomEdit }, 'id')
    const unitInput = screen.getByLabelText('Satuan (opsional)')
    expect(unitInput).toHaveValue('pcs')
    expect(unitInput).toHaveAttribute('placeholder', 'barang / kg')
    typeInto(unitInput, 'pcs')
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }))
    expect(onSaveCustomEdit).toHaveBeenLastCalledWith(expect.objectContaining({ unitLabel: 'pcs' }))
    unmount()

    const idBarang = renderModals({ editingItem, onSaveCustomEdit }, 'id')
    const barangInput = screen.getByLabelText('Satuan (opsional)')
    typeInto(barangInput, 'barang')
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }))
    expect(onSaveCustomEdit).toHaveBeenLastCalledWith(
      expect.objectContaining({ unitLabel: 'barang' })
    )
    idBarang.unmount()

    const en = renderModals({ editingItem, onSaveCustomEdit }, 'en')
    const enUnitInput = screen.getByLabelText('Unit (optional)')
    expect(enUnitInput).toHaveValue('pcs')
    expect(enUnitInput).toHaveAttribute('placeholder', 'pcs / kg')
    typeInto(enUnitInput, 'pcs')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSaveCustomEdit).toHaveBeenLastCalledWith(expect.objectContaining({ unitLabel: 'pcs' }))
    en.unmount()
  })
})
