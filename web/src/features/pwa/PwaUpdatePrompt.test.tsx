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

describe('PwaUpdatePrompt', () => {
  beforeEach(() => {
    mockState.onNeedReload = undefined
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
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
