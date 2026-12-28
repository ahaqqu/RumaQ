import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance } from '../../i18n'
import { ShoppingListSwitcher } from './ShoppingListSwitcher'
import type { AccountList } from './shopping-view'

function makeList(overrides: Pick<AccountList, 'id' | 'name' | 'isDefault'>): AccountList {
  return {
    source: 'manual',
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    items: [],
    ...overrides,
  }
}

const defaultList = makeList({ id: 'list-default-1171', name: 'Belanja', isDefault: true })
const weeklyList = makeList({ id: 'list-weekly-1171', name: 'Mingguan', isDefault: false })

function renderSwitcher(
  activeList: AccountList = defaultList,
  lists: AccountList[] = [defaultList, weeklyList]
) {
  const handlers = {
    onSelectList: vi.fn(),
    onRenameList: vi.fn(),
    onDeleteList: vi.fn(),
    onCreateList: vi.fn(),
  }
  render(
    <I18nextProvider i18n={createI18nInstance('id')}>
      <ShoppingListSwitcher lists={lists} activeList={activeList} {...handlers} />
    </I18nextProvider>
  )
  return handlers
}

describe('ShoppingListSwitcher compact selector (#1171)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('shows up to three list tabs in one collapsed row and switches in one tap', () => {
    const handlers = renderSwitcher()

    const defaultTab = screen.getByRole('tab', { name: /Belanja/ })
    const weeklyTab = screen.getByRole('tab', { name: /Mingguan/ })
    expect(defaultTab).toHaveAttribute('aria-selected', 'true')
    expect(weeklyTab).toHaveAttribute('aria-selected', 'false')
    expect(defaultTab.parentElement).toHaveClass('flex-nowrap', 'overflow-hidden')
    expect(defaultTab).toHaveClass('min-w-0', 'flex-1', 'min-h-[44px]')
    expect(defaultTab.querySelector('span')).toHaveClass('truncate')
    expect(weeklyTab).toHaveClass('min-h-[44px]')
    expect(screen.queryByRole('button', { name: 'Buat baru' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ubah nama' })).not.toBeInTheDocument()

    const toggle = screen.getByRole('button', { name: 'Tampilkan semua daftar' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveClass('min-h-[44px]', 'min-w-[44px]')
    fireEvent.click(weeklyTab)
    expect(handlers.onSelectList).toHaveBeenCalledWith(weeklyList.id)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByRole('tab')).toHaveLength(2)
    const actions = screen.getByRole('group', { name: 'Opsi daftar' })
    expect(
      within(actions)
        .getAllByRole('button')
        .map((button) => button.textContent?.trim())
    ).toEqual(['Buat baru', 'Ubah nama', 'Hapus'])
    const create = screen.getByRole('button', { name: 'Buat baru' })
    expect(create).toHaveClass('a1-secondary-cta', 'min-h-[44px]', 'w-full')
    expect(create).not.toHaveClass('a1-gold-cta')
    expect(create).toHaveTextContent('Buat baru')
    expect(create.querySelector('svg')).toBeInTheDocument()
    fireEvent.click(create)
    expect(handlers.onCreateList).toHaveBeenCalledTimes(1)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
  })

  it('limits the collapsed row to three lists and keeps an active list outside the top three visible', () => {
    const monthlyList = makeList({ id: 'list-monthly-1171', name: 'Bulanan', isDefault: false })
    const holidayList = makeList({
      id: 'list-holiday-1171',
      name: 'Belanja Liburan Akhir Tahun Keluarga Besar',
      isDefault: false,
    })
    const lists = [defaultList, weeklyList, monthlyList, holidayList]
    renderSwitcher(holidayList, lists)

    expect(screen.getAllByRole('tab')).toHaveLength(3)
    expect(screen.queryByRole('tab', { name: /Bulanan/ })).not.toBeInTheDocument()
    const activeTab = screen.getByRole('tab', { name: /Belanja Liburan/ })
    expect(activeTab).toHaveAttribute('aria-selected', 'true')
    expect(activeTab.querySelector('span')).toHaveClass('truncate')

    fireEvent.click(screen.getByRole('button', { name: 'Tampilkan semua daftar' }))
    expect(screen.getAllByRole('tab')).toHaveLength(4)
    const monthlyTab = screen.getByRole('tab', { name: /Bulanan/ })
    expect(monthlyTab).toBeInTheDocument()
    expect(monthlyTab).toHaveClass('max-w-full')
    expect(monthlyTab.querySelector('span')).toHaveClass('truncate')
  })

  it('keeps the disclosure open when switching lists', () => {
    const handlers = renderSwitcher()
    const toggle = screen.getByRole('button', { name: 'Tampilkan semua daftar' })
    fireEvent.click(toggle)
    fireEvent.click(screen.getByRole('tab', { name: /Mingguan/ }))

    expect(handlers.onSelectList).toHaveBeenCalledWith(weeklyList.id)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
  })

  it('puts rename and delete beside create, disabling delete on the default list', () => {
    const handlers = renderSwitcher()
    fireEvent.click(screen.getByRole('button', { name: 'Tampilkan semua daftar' }))

    const rename = screen.getByRole('button', { name: 'Ubah nama' })
    const remove = screen.getByRole('button', { name: 'Hapus' })
    expect(rename).toHaveClass(
      'a1-secondary-cta',
      'min-h-[44px]',
      'w-full',
      'text-xs',
      'font-bold',
      'text-a1-cream'
    )
    expect(rename.querySelector('svg')).toBeInTheDocument()
    expect(remove).toBeDisabled()
    expect(remove).toHaveClass('border-berry/20', 'bg-berry-soft', 'text-berry-deep')
    expect(remove).toHaveAttribute('title', 'Daftar utama tidak dapat dihapus')
    fireEvent.click(remove)
    expect(handlers.onDeleteList).not.toHaveBeenCalled()

    fireEvent.click(rename)
    expect(handlers.onRenameList).toHaveBeenCalledWith(defaultList)
    expect(screen.getByRole('button', { name: 'Tampilkan semua daftar' })).toHaveAttribute(
      'aria-expanded',
      'false'
    )
  })

  it('enables delete for a custom active list', () => {
    const handlers = renderSwitcher(weeklyList)
    fireEvent.click(screen.getByRole('button', { name: 'Tampilkan semua daftar' }))

    const remove = screen.getByRole('button', { name: 'Hapus' })
    expect(remove).toBeEnabled()
    expect(remove).toHaveClass(
      'min-h-[44px]',
      'w-full',
      'text-xs',
      'font-bold',
      'border-berry/20',
      'bg-berry-soft',
      'text-berry-deep'
    )
    expect(remove.querySelector('svg')).toBeInTheDocument()
    fireEvent.click(remove)
    expect(handlers.onDeleteList).toHaveBeenCalledWith(weeklyList)
  })
})
