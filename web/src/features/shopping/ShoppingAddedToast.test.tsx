import { act, cleanup, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance, type AppLocale } from '../../i18n'
import {
  SHOPPING_ADDED_TOAST_DURATION_MS,
  dismissShoppingAddedToast,
  getShoppingAddedToastToken,
  resetShoppingAddedToast,
  showShoppingAddedToast,
} from '../../lib/shopping-toast'
import { ShoppingAddedToast } from './ShoppingAddedToast'

function renderToast(locale: AppLocale = 'id') {
  const i18n = createI18nInstance(locale)
  return render(
    <I18nextProvider i18n={i18n}>
      <ShoppingAddedToast />
    </I18nextProvider>
  )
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
})
