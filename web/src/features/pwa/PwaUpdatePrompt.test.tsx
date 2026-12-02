import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance } from '../../i18n'
import { PwaUpdatePrompt } from './PwaUpdatePrompt'

const mockState = vi.hoisted(() => ({
  needRefresh: false,
  setNeedRefresh: vi.fn(),
  updateServiceWorker: vi.fn(async () => {}),
}))

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({
    needRefresh: [mockState.needRefresh, mockState.setNeedRefresh] as const,
    offlineReady: [false, vi.fn()] as const,
    updateServiceWorker: mockState.updateServiceWorker,
  }),
}))

describe('PwaUpdatePrompt', () => {
  beforeEach(() => {
    mockState.needRefresh = false
    mockState.setNeedRefresh.mockReset()
    mockState.updateServiceWorker.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it('renders nothing when no update is waiting', () => {
    const i18n = createI18nInstance('id')
    render(
      <I18nextProvider i18n={i18n}>
        <PwaUpdatePrompt />
      </I18nextProvider>
    )
    expect(screen.queryByTestId('pwa-update-prompt')).not.toBeInTheDocument()
  })

  it('renders update toast with reload and dismiss actions when needRefresh is true', () => {
    mockState.needRefresh = true
    const i18n = createI18nInstance('id')
    render(
      <I18nextProvider i18n={i18n}>
        <PwaUpdatePrompt />
      </I18nextProvider>
    )

    expect(screen.getByRole('status')).toHaveTextContent('Versi baru tersedia')
    fireEvent.click(screen.getByRole('button', { name: 'Muat ulang' }))
    expect(mockState.updateServiceWorker).toHaveBeenCalledWith(true)

    fireEvent.click(screen.getByRole('button', { name: 'Tutup' }))
    expect(mockState.setNeedRefresh).toHaveBeenCalledWith(false)
  })
})
