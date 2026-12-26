import { act, render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { CARD_MODE_STORAGE_KEY, setCardMode, useCardMode } from './card-mode'

function CardModeProbe() {
  const mode = useCardMode()
  return <span data-testid="card-mode">{mode}</span>
}

describe('device-local card mode preference (#1105)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.clear()
  })

  it('defaults to the image card mode when nothing is stored', () => {
    render(<CardModeProbe />)
    expect(screen.getByTestId('card-mode')).toHaveTextContent('image')
  })

  it('persists compact mode and reflects the change in mounted consumers', () => {
    render(<CardModeProbe />)
    expect(screen.getByTestId('card-mode')).toHaveTextContent('image')

    act(() => setCardMode('compact'))
    expect(window.localStorage.getItem(CARD_MODE_STORAGE_KEY)).toBe('compact')
    expect(screen.getByTestId('card-mode')).toHaveTextContent('compact')

    act(() => setCardMode('image'))
    expect(window.localStorage.getItem(CARD_MODE_STORAGE_KEY)).toBe('image')
    expect(screen.getByTestId('card-mode')).toHaveTextContent('image')
  })

  it('starts compact when compact is already stored', () => {
    window.localStorage.setItem(CARD_MODE_STORAGE_KEY, 'compact')
    render(<CardModeProbe />)
    expect(screen.getByTestId('card-mode')).toHaveTextContent('compact')
  })

  it('syncs a mode change written by another tab via the storage event', () => {
    render(<CardModeProbe />)
    expect(screen.getByTestId('card-mode')).toHaveTextContent('image')

    act(() => {
      window.localStorage.setItem(CARD_MODE_STORAGE_KEY, 'compact')
      window.dispatchEvent(
        new StorageEvent('storage', { key: CARD_MODE_STORAGE_KEY, newValue: 'compact' })
      )
    })
    expect(screen.getByTestId('card-mode')).toHaveTextContent('compact')

    act(() => {
      window.localStorage.setItem(CARD_MODE_STORAGE_KEY, 'image')
      window.dispatchEvent(
        new StorageEvent('storage', { key: CARD_MODE_STORAGE_KEY, newValue: 'image' })
      )
    })
    expect(screen.getByTestId('card-mode')).toHaveTextContent('image')
  })

  it('ignores storage events for unrelated keys and unknown stored values', () => {
    render(<CardModeProbe />)
    act(() => {
      window.localStorage.setItem('rumaq:other', 'compact')
      window.dispatchEvent(new StorageEvent('storage', { key: 'rumaq:other', newValue: 'compact' }))
    })
    expect(screen.getByTestId('card-mode')).toHaveTextContent('image')

    window.localStorage.setItem(CARD_MODE_STORAGE_KEY, 'grid')
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: CARD_MODE_STORAGE_KEY, newValue: 'grid' })
      )
    })
    expect(screen.getByTestId('card-mode')).toHaveTextContent('image')
  })

  it('falls back to an in-memory value when localStorage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })

    render(<CardModeProbe />)
    expect(screen.getByTestId('card-mode')).toHaveTextContent('image')

    act(() => setCardMode('compact'))
    expect(screen.getByTestId('card-mode')).toHaveTextContent('compact')
  })

  it('uses the image mode as the SSR snapshot even when compact is stored', () => {
    window.localStorage.setItem(CARD_MODE_STORAGE_KEY, 'compact')
    expect(renderToStaticMarkup(<CardModeProbe />)).toContain('>image<')
  })
})
