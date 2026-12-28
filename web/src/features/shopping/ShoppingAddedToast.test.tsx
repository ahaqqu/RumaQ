import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { OFFER_SANIA } from '../../fixtures/catalog-fixtures'
import { createI18nInstance, type AppLocale } from '../../i18n'
import { accountListsQueryKey } from '../../lib/account-queries'
import { createWebQueryClient } from '../../lib/public-queries'
import {
  SHOPPING_ADDED_TOAST_ACTION_DURATION_MS,
  SHOPPING_ADDED_TOAST_DURATION_MS,
  dismissShoppingAddedToast,
  getShoppingAddedToastToken,
  resetShoppingAddedToast,
  showShoppingAddedToast,
  showShoppingAssignmentToast,
} from '../../lib/shopping-toast'
import { ShoppingAddedToast } from './ShoppingAddedToast'

function renderToast(locale: AppLocale = 'id') {
  const i18n = createI18nInstance(locale)
  const queryClient = createWebQueryClient()
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <ShoppingAddedToast />
      </I18nextProvider>
    </QueryClientProvider>
  )
  return { ...rendered, queryClient }
}

describe('ShoppingAddedToast (#1040)', () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    resetShoppingAddedToast()
  })

  it('announces a confirmed add politely and auto-dismisses after the duration', () => {
    vi.useFakeTimers()
    renderToast()
    expect(screen.queryByTestId('shopping-added-toast')).not.toBeInTheDocument()

    act(() => {
      showShoppingAddedToast()
    })
    const toast = screen.getByRole('status')
    expect(toast).toHaveAttribute('aria-live', 'polite')
    expect(toast).toHaveClass('pointer-events-none')
    expect(toast).toHaveTextContent('Ditambahkan ke Belanja')

    act(() => {
      vi.advanceTimersByTime(SHOPPING_ADDED_TOAST_DURATION_MS - 1)
    })
    expect(screen.getByTestId('shopping-added-toast')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.queryByTestId('shopping-added-toast')).not.toBeInTheDocument()
    expect(getShoppingAddedToastToken()).toBeNull()
  })

  it('keeps one toast at a time and restarts the timer on a repeated add', () => {
    vi.useFakeTimers()
    renderToast()
    act(() => {
      showShoppingAddedToast()
    })
    act(() => {
      vi.advanceTimersByTime(SHOPPING_ADDED_TOAST_DURATION_MS - 1000)
    })
    act(() => {
      showShoppingAddedToast()
    })
    act(() => {
      vi.advanceTimersByTime(SHOPPING_ADDED_TOAST_DURATION_MS - 1000)
    })
    expect(screen.getAllByTestId('shopping-added-toast')).toHaveLength(1)
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(screen.queryByTestId('shopping-added-toast')).not.toBeInTheDocument()
  })

  it('ignores a stale dismiss token from a replaced toast (C1)', () => {
    vi.useFakeTimers()
    renderToast()
    act(() => {
      showShoppingAddedToast()
    })
    const firstToken = getShoppingAddedToastToken()
    expect(firstToken).not.toBeNull()
    act(() => {
      showShoppingAddedToast()
    })
    const secondToken = getShoppingAddedToastToken()
    expect(secondToken).not.toBeNull()
    expect(secondToken).not.toBe(firstToken)

    act(() => {
      dismissShoppingAddedToast(firstToken ?? undefined)
    })
    expect(getShoppingAddedToastToken()).toBe(secondToken)
    expect(screen.getByTestId('shopping-added-toast')).toBeInTheDocument()

    act(() => {
      dismissShoppingAddedToast(secondToken ?? undefined)
    })
    expect(getShoppingAddedToastToken()).toBeNull()
    expect(screen.queryByTestId('shopping-added-toast')).not.toBeInTheDocument()
  })

  it('renders the English copy and drops the toast on dismiss or host unmount', () => {
    vi.useFakeTimers()
    const { unmount } = renderToast('en')
    act(() => {
      showShoppingAddedToast()
    })
    expect(screen.getByRole('status')).toHaveTextContent('Added to Shopping')

    act(() => {
      dismissShoppingAddedToast()
    })
    expect(screen.queryByTestId('shopping-added-toast')).not.toBeInTheDocument()
    expect(getShoppingAddedToastToken()).toBeNull()

    act(() => {
      showShoppingAddedToast()
    })
    expect(screen.getByTestId('shopping-added-toast')).toBeInTheDocument()
    unmount()
    expect(getShoppingAddedToastToken()).toBeNull()
  })

  it('keeps an actionable add toast longer and opens the list picker from its action', () => {
    vi.useFakeTimers()
    const { queryClient } = renderToast()
    const baseList = {
      source: 'manual' as const,
      version: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      items: [],
    }
    queryClient.setQueryData(accountListsQueryKey(null), {
      lists: [
        { ...baseList, id: 'list-default-toast', name: 'Belanja', isDefault: true },
        { ...baseList, id: 'list-weekly-toast', name: 'Mingguan', isDefault: false },
      ],
    })

    act(() => {
      showShoppingAddedToast({
        offer: OFFER_SANIA,
        listName: 'Belanja',
        regionId: null,
        canMove: true,
      })
    })
    const toast = screen.getByRole('status')
    expect(toast).toHaveTextContent('Ditambahkan ke Belanja')
    const action = screen.getByRole('button', { name: 'Pindah ke daftar lain' })
    expect(action).toHaveTextContent('Pindah daftar')
    expect(action).toHaveClass('pointer-events-auto', 'min-h-[44px]')

    act(() => {
      vi.advanceTimersByTime(SHOPPING_ADDED_TOAST_ACTION_DURATION_MS - 1)
    })
    expect(screen.getByTestId('shopping-added-toast')).toBeInTheDocument()

    fireEvent.click(action)
    expect(screen.queryByTestId('shopping-added-toast')).not.toBeInTheDocument()
    const dialog = screen.getByRole('dialog', { name: 'Pilih daftar' })
    expect(within(dialog).getByText('Belanja')).toBeInTheDocument()
    expect(within(dialog).getByText('Mingguan')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(SHOPPING_ADDED_TOAST_ACTION_DURATION_MS)
    })
    expect(screen.queryByTestId('shopping-added-toast')).not.toBeInTheDocument()
  })

  it('announces moved and named-list confirmations from the picker', () => {
    renderToast()

    act(() => {
      showShoppingAssignmentToast({ action: 'moved', listName: 'Mingguan' })
    })
    expect(screen.getByRole('status')).toHaveTextContent('Dipindahkan ke Mingguan')

    act(() => {
      showShoppingAssignmentToast({ action: 'added', listName: 'Mingguan' })
    })
    expect(screen.getByRole('status')).toHaveTextContent('Ditambahkan ke Mingguan')

    act(() => {
      showShoppingAssignmentToast({ action: 'unchanged', listName: 'Mingguan' })
    })
    expect(screen.getByRole('status')).toHaveTextContent('Ditambahkan ke Mingguan')
  })
})
