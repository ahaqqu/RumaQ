import { act, cleanup, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance } from '../../i18n'
import { PWA_RELOAD_DELAY_MS, PwaUpdatePrompt } from './PwaUpdatePrompt'

const mockState = vi.hoisted(() => ({
  onNeedReload: undefined as (() => void) | undefined,
}))

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: (options?: { onNeedReload?: () => void }) => {
    mockState.onNeedReload = options?.onNeedReload
    return {
      needRefresh: [false, vi.fn()] as const,
      offlineReady: [false, vi.fn()] as const,
      updateServiceWorker: async () => {},
    }
  },
}))

function renderPrompt(reloadPage = vi.fn()) {
  const i18n = createI18nInstance('id')
  const result = render(
    <I18nextProvider i18n={i18n}>
      <PwaUpdatePrompt reloadPage={reloadPage} />
    </I18nextProvider>
  )
  return { reloadPage, ...result }
}

function setVisibilityState(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('PwaUpdatePrompt', () => {
  beforeEach(() => {
    mockState.onNeedReload = undefined
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    })
  })

  it('renders nothing until the service worker announces an update reload', () => {
    renderPrompt()
    expect(screen.queryByTestId('pwa-update-prompt')).not.toBeInTheDocument()
    expect(mockState.onNeedReload).toBeTypeOf('function')
  })

  it('announces the automatic reload and reloads once after the notice delay', () => {
    vi.useFakeTimers()
    const { reloadPage } = renderPrompt()

    act(() => {
      mockState.onNeedReload?.()
    })

    expect(screen.getByRole('status')).toHaveTextContent('Versi baru tersedia. Memuat ulang…')
    expect(reloadPage).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(PWA_RELOAD_DELAY_MS)
    })

    expect(reloadPage).toHaveBeenCalledTimes(1)
  })

  it('reloads once even when the service worker announces the update twice', () => {
    vi.useFakeTimers()
    const { reloadPage } = renderPrompt()

    act(() => {
      mockState.onNeedReload?.()
      mockState.onNeedReload?.()
    })

    act(() => {
      vi.advanceTimersByTime(PWA_RELOAD_DELAY_MS)
    })

    expect(reloadPage).toHaveBeenCalledTimes(1)

    act(() => {
      mockState.onNeedReload?.()
    })
    act(() => {
      vi.advanceTimersByTime(PWA_RELOAD_DELAY_MS)
    })

    expect(reloadPage).toHaveBeenCalledTimes(1)
  })

  it('defers the reload while an input is focused and reloads when it blurs', () => {
    vi.useFakeTimers()
    const input = document.createElement('input')
    document.body.appendChild(input)
    try {
      input.focus()
      const { reloadPage } = renderPrompt()

      act(() => {
        mockState.onNeedReload?.()
      })
      act(() => {
        vi.advanceTimersByTime(PWA_RELOAD_DELAY_MS)
      })

      expect(reloadPage).not.toHaveBeenCalled()

      act(() => {
        input.blur()
      })

      expect(reloadPage).toHaveBeenCalledTimes(1)
    } finally {
      input.remove()
    }
  })

  it('defers the reload while the tab is hidden and reloads when it becomes visible', () => {
    vi.useFakeTimers()
    setVisibilityState('hidden')
    const { reloadPage } = renderPrompt()

    act(() => {
      mockState.onNeedReload?.()
    })
    act(() => {
      vi.advanceTimersByTime(PWA_RELOAD_DELAY_MS)
    })

    expect(reloadPage).not.toHaveBeenCalled()

    act(() => {
      setVisibilityState('visible')
    })

    expect(reloadPage).toHaveBeenCalledTimes(1)
  })

  it('does not restart the countdown when a new reload callback is passed on rerender', () => {
    vi.useFakeTimers()
    const i18n = createI18nInstance('id')
    const firstReload = vi.fn()
    const secondReload = vi.fn()
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <PwaUpdatePrompt reloadPage={firstReload} />
      </I18nextProvider>
    )

    act(() => {
      mockState.onNeedReload?.()
    })
    act(() => {
      vi.advanceTimersByTime(PWA_RELOAD_DELAY_MS - 100)
    })
    rerender(
      <I18nextProvider i18n={i18n}>
        <PwaUpdatePrompt reloadPage={secondReload} />
      </I18nextProvider>
    )
    act(() => {
      vi.advanceTimersByTime(100)
    })

    expect(secondReload).toHaveBeenCalledTimes(1)
    expect(firstReload).not.toHaveBeenCalled()
  })

  it('cancels the pending reload when unmounted before the delay elapses', () => {
    vi.useFakeTimers()
    const { reloadPage, unmount } = renderPrompt()

    act(() => {
      mockState.onNeedReload?.()
    })
    unmount()

    act(() => {
      vi.advanceTimersByTime(PWA_RELOAD_DELAY_MS)
    })

    expect(reloadPage).not.toHaveBeenCalled()
  })
})
