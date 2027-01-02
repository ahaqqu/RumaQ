import { act, cleanup, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  FULLSCREEN_COACH_STORAGE_KEY,
  clearFullscreenCoach,
  dismissFullscreenCoach,
  useFullscreenCoachDismissed,
} from './coach-marks'

function CoachProbe() {
  const dismissed = useFullscreenCoachDismissed()
  return <span data-testid="coach-dismissed">{String(dismissed)}</span>
}

function renderProbe() {
  return render(<CoachProbe />)
}

function readProbe(): string {
  return screen.getByTestId('coach-dismissed').textContent ?? ''
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  // Reset module memory (the write-failure fallback flag) between tests.
  clearFullscreenCoach()
  window.localStorage.clear()
})

describe('fullscreen coach-mark store', () => {
  it('reports dismissed when the storage key is set', () => {
    window.localStorage.setItem(FULLSCREEN_COACH_STORAGE_KEY, '1')
    renderProbe()
    expect(readProbe()).toBe('true')
  })

  it('reports not dismissed on a fresh device (key absent)', () => {
    renderProbe()
    expect(readProbe()).toBe('false')
  })

  it('treats a localStorage read failure as dismissed', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    renderProbe()
    expect(readProbe()).toBe('true')
  })

  it('keeps the dismissal in memory when the write throws (Safari private mode, #1361 A1)', () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    renderProbe()
    expect(readProbe()).toBe('false')

    act(() => dismissFullscreenCoach())

    // The write failed, so nothing persisted…
    expect(setItemSpy).toHaveBeenCalled()
    expect(window.localStorage.getItem(FULLSCREEN_COACH_STORAGE_KEY)).toBeNull()
    // …yet the hint stays dismissed instead of nagging on every re-render.
    expect(readProbe()).toBe('true')

    // The flag is not backed by a lucky read: after writes recover, the
    // dismissal still holds without a persisted key.
    setItemSpy.mockRestore()
    expect(readProbe()).toBe('true')
  })

  it('clearFullscreenCoach resets persisted and in-memory dismissal and notifies', () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    renderProbe()
    act(() => dismissFullscreenCoach())
    expect(readProbe()).toBe('true')

    setItemSpy.mockRestore()
    act(() => clearFullscreenCoach())

    // Covers the A1 regression too: the in-memory flag must reset so the
    // hint plays again after Clear local device data.
    expect(readProbe()).toBe('false')
    expect(window.localStorage.getItem(FULLSCREEN_COACH_STORAGE_KEY)).toBeNull()
  })

  it('re-reads the persisted key when a storage event arrives', () => {
    renderProbe()
    expect(readProbe()).toBe('false')

    act(() => {
      window.localStorage.setItem(FULLSCREEN_COACH_STORAGE_KEY, '1')
      window.dispatchEvent(new StorageEvent('storage'))
    })
    expect(readProbe()).toBe('true')

    act(() => {
      window.localStorage.removeItem(FULLSCREEN_COACH_STORAGE_KEY)
      window.dispatchEvent(new StorageEvent('storage'))
    })
    expect(readProbe()).toBe('false')
  })

  it('renders dismissed on the server snapshot (SSR never shows the hint)', () => {
    const html = renderToString(<CoachProbe />)
    expect(html).toContain('true')
  })
})
