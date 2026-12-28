import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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

function renderSwitcher(activeList: AccountList = defaultList) {
  const handlers = {
    onSelectList: vi.fn(),
    onRenameList: vi.fn(),
    onDeleteList: vi.fn(),
    onCreateList: vi.fn(),
  }
  render(
    <I18nextProvider i18n={createI18nInstance('id')}>
      <ShoppingListSwitcher
        lists={[defaultList, weeklyList]}
        activeList={activeList}
        {...handlers}
      />
    </I18nextProvider>
  )
  return handlers
}

describe('ShoppingListSwitcher compact selector (#1171)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('collapses list switching and keep the create-list action on the summary row', () => {
    const handlers = renderSwitcher()

    const trigger = screen.getByRole('button', { name: /Belanja/ })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('tab', { name: /Mingguan/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ubah nama daftar' })).not.toBeInTheDocument()

    const create = screen.getByRole('button', { name: 'Buat daftar baru' })
    expect(create).toHaveClass('a1-gold-cta', 'min-h-[44px]', 'min-w-[44px]')
    expect(create).not.toHaveClass('a1-secondary-cta')
    // The create label stays visible on phones; the icon alone was too quiet.
    expect(create).toHaveTextContent('Buat daftar baru')
    expect(create.querySelector('span')).not.toHaveClass('hidden')
    fireEvent.click(create)
    expect(handlers.onCreateList).toHaveBeenCalledTimes(1)

    fireEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByRole('tab')).toHaveLength(2)
  })

  it('styles the rename control as a dark outlined secondary button', () => {
    renderSwitcher()
    fireEvent.click(screen.getByRole('button', { name: /Belanja/ }))

    const rename = screen.getByRole('button', { name: 'Ubah nama daftar' })
    expect(rename).toHaveClass(
      'a1-secondary-cta',
      'min-h-[44px]',
      'rounded-xl',
      'px-3',
      'text-xs',
      'font-bold',
      'gap-1.5',
      'text-a1-cream'
    )
    expect(rename).not.toHaveClass('a1-gold-cta')
    expect(rename.querySelector('svg')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hapus daftar' })).not.toBeInTheDocument()
  })

  it('keeps the delete trigger soft berry on non-default lists and wires the callbacks', () => {
    const handlers = renderSwitcher(weeklyList)
    fireEvent.click(screen.getByRole('button', { name: /Mingguan/ }))

    const remove = screen.getByRole('button', { name: 'Hapus daftar' })
    expect(remove).toHaveClass('border-berry/20', 'bg-berry-soft', 'text-berry-deep')
    expect(remove).not.toHaveClass('a1-secondary-cta')
    expect(remove).not.toHaveClass('a1-gold-cta')

    fireEvent.click(screen.getByRole('tab', { name: /Belanja/ }))
    expect(handlers.onSelectList).toHaveBeenCalledWith(defaultList.id)
    // Selecting a list closes the disclosure; reopen to access list actions.
    fireEvent.click(screen.getByRole('button', { name: /Mingguan/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Ubah nama daftar' }))
    expect(handlers.onRenameList).toHaveBeenCalledWith(weeklyList)

    // List actions close the disclosure too.
    fireEvent.click(screen.getByRole('button', { name: /Mingguan/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Hapus daftar' }))
    expect(handlers.onDeleteList).toHaveBeenCalledWith(weeklyList)
  })
})
