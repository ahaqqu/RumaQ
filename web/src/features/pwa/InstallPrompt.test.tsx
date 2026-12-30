import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance } from '../../i18n'
import {
  PWA_INSTALL_COOLOFF_MS,
  PWA_INSTALL_DISMISSED_STORAGE_KEY,
  clearPwaInstallState,
  parsePwaInstallDismissal,
} from '../../lib/pwa-install'
import { clearLocalDeviceData } from '../../lib/local-device-data'
import { InstallPrompt, type InstallPromptSurface } from './InstallPrompt'
import {
  CHROME_UA,
  FIREFOX_UA,
  IPHONE_SAFARI_UA,
  createBeforeInstallPromptEvent,
  createInstallPromptTestEnv,
  seedVisits,
} from './install-prompt-test-utils'
import { initPwaInstallPrompt, resetPwaInstallPromptState } from './use-install-prompt'

const env = createInstallPromptTestEnv()

function renderPrompt(
  options: {
    locale?: 'id' | 'en'
    surface?: InstallPromptSurface
  } = {}
) {
  const { locale = 'id', surface = 'home' } = options
  const i18n = createI18nInstance(locale)
  return render(
    <I18nextProvider i18n={i18n}>
      <InstallPrompt surface={surface} />
    </I18nextProvider>
  )
}

function seedPastFirstDismissal(): void {
  seedVisits(1)
  window.localStorage.setItem(
    PWA_INSTALL_DISMISSED_STORAGE_KEY,
    JSON.stringify({ count: 1, at: Date.now() - PWA_INSTALL_COOLOFF_MS * 10 })
  )
}

beforeEach(() => {
  clearPwaInstallState()
  resetPwaInstallPromptState()
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  resetPwaInstallPromptState()
  clearPwaInstallState()
  window.localStorage.clear()
  env.teardown()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('InstallPrompt card + iOS sheet (#1142)', () => {
  it('renders nothing on the first visit, in standalone mode, or on unsupported browsers', () => {
    env.setup({ ua: CHROME_UA })
    const first = renderPrompt()
    expect(screen.queryByTestId('pwa-install-prompt-home')).not.toBeInTheDocument()
    first.unmount()

    cleanup()
    resetPwaInstallPromptState()
    env.resetMedia()
    env.setup({ ua: CHROME_UA, displayMode: 'standalone' })
    seedVisits(1)
    initPwaInstallPrompt()
    act(() => {
      window.dispatchEvent(createBeforeInstallPromptEvent())
    })
    const standalone = renderPrompt()
    expect(screen.queryByTestId('pwa-install-prompt-home')).not.toBeInTheDocument()
    standalone.unmount()

    cleanup()
    resetPwaInstallPromptState()
    env.resetMedia()
    env.setup({ ua: FIREFOX_UA })
    seedVisits(1)
    initPwaInstallPrompt()
    act(() => {
      window.dispatchEvent(createBeforeInstallPromptEvent())
    })
    renderPrompt()
    expect(screen.queryByTestId('pwa-install-prompt-home')).not.toBeInTheDocument()
  })

  it('renders the Chromium card on the 2nd visit and triggers the stored prompt', async () => {
    env.setup({ ua: CHROME_UA })
    seedVisits(1)
    initPwaInstallPrompt()
    const event = createBeforeInstallPromptEvent({ outcome: 'accepted' })
    act(() => {
      window.dispatchEvent(event)
    })

    renderPrompt({ surface: 'home' })

    const card = screen.getByTestId('pwa-install-prompt-home')
    expect(card).toBeVisible()
    expect(card).toHaveClass('a1-panel', 'rounded-2xl', 'p-3')
    expect(screen.getByRole('region', { name: 'Pasang RumaQ di Layar Utama' })).toBe(card)
    // Compact one-row form: the old heading and icon tile are gone; the title
    // copy survives only as the region's accessible name.
    expect(
      screen.queryByRole('heading', { name: 'Pasang RumaQ di Layar Utama' })
    ).not.toBeInTheDocument()
    expect(card.querySelector('.lucide-smartphone')).toBeNull()
    expect(
      screen.getByText('Buka lebih cepat dan tetap bisa lihat promo tersimpan saat sinyal hilang.')
    ).toHaveClass('text-[13px]')
    const dismiss = screen.getByRole('button', { name: 'Nanti saja' })
    expect(dismiss).toBeVisible()
    expect(dismiss).toHaveClass('relative', 'h-6', 'w-6')
    expect(dismiss).not.toHaveClass('h-11', 'w-11')
    expect(dismiss.className).toContain('after:-inset-2.5')
    const cta = screen.getByRole('button', { name: 'Pasang' })
    expect(cta).toBeVisible()
    expect(cta).toHaveClass('a1-secondary-cta', 'text-a1-cream')
    expect(cta.querySelector('.lucide-download')).not.toBeNull()

    await act(async () => {
      fireEvent.click(cta)
    })
    await waitFor(() => {
      expect(screen.queryByTestId('pwa-install-prompt-home')).not.toBeInTheDocument()
    })
    expect(event.prompt).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('records a dismissal and announces it when the native prompt is dismissed', async () => {
    env.setup({ ua: CHROME_UA })
    seedVisits(1)
    initPwaInstallPrompt()
    const event = createBeforeInstallPromptEvent({ outcome: 'dismissed' })
    act(() => {
      window.dispatchEvent(event)
    })

    renderPrompt({ surface: 'profile' })
    await act(async () => {
      fireEvent.click(screen.getByTestId('pwa-install-cta-profile'))
    })

    await waitFor(() => {
      expect(screen.queryByTestId('pwa-install-prompt-profile')).not.toBeInTheDocument()
    })
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Saran pemasangan disembunyikan.')
    expect(status).toHaveAttribute('data-testid', 'pwa-install-dismissed-status-profile')
    const stored = parsePwaInstallDismissal(
      window.localStorage.getItem(PWA_INSTALL_DISMISSED_STORAGE_KEY)
    )
    expect(stored?.count).toBe(1)
  })

  it('announces the hidden status when Chromium invalidates the stored prompt', async () => {
    env.setup({ ua: CHROME_UA })
    seedVisits(1)
    initPwaInstallPrompt()
    const invalidated = createBeforeInstallPromptEvent({
      prompt: () => Promise.reject(new Error('InvalidStateError')),
    })
    act(() => {
      window.dispatchEvent(invalidated)
    })

    renderPrompt({ surface: 'profile' })
    const card = screen.getByTestId('pwa-install-prompt-profile')
    expect(card).toBeVisible()

    await act(async () => {
      fireEvent.click(screen.getByTestId('pwa-install-cta-profile'))
    })
    await waitFor(() => {
      expect(screen.queryByTestId('pwa-install-prompt-profile')).not.toBeInTheDocument()
    })
    expect(screen.getByRole('status')).toHaveTextContent('Saran pemasangan disembunyikan.')
    expect(invalidated.prompt).toHaveBeenCalledTimes(1)
    expect(
      parsePwaInstallDismissal(window.localStorage.getItem(PWA_INSTALL_DISMISSED_STORAGE_KEY))
    ).toBeNull()
  })

  it('keeps the card retryable when prompt() throws synchronously, then clears the notice on accept', async () => {
    env.setup({ ua: CHROME_UA })
    seedVisits(1)
    initPwaInstallPrompt()
    let failOnce = true
    const retryable = createBeforeInstallPromptEvent({
      outcome: 'accepted',
      prompt: () => {
        if (failOnce) {
          failOnce = false
          throw new Error('prompt not ready')
        }
      },
    })
    act(() => {
      window.dispatchEvent(retryable)
    })

    renderPrompt({ surface: 'home' })
    const card = screen.getByTestId('pwa-install-prompt-home')
    const cta = screen.getByTestId('pwa-install-cta-home')

    await act(async () => {
      fireEvent.click(cta)
    })
    await waitFor(() => {
      expect(retryable.prompt).toHaveBeenCalledTimes(1)
    })
    expect(card).toBeVisible()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    await act(async () => {
      fireEvent.click(cta)
    })
    await waitFor(() => {
      expect(screen.queryByTestId('pwa-install-prompt-home')).not.toBeInTheDocument()
    })
    expect(retryable.prompt).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('dismisses with the compact 24px ×, records the permanent dismissal, and stays hidden on remount', () => {
    env.setup({ ua: CHROME_UA })
    seedVisits(1)
    initPwaInstallPrompt()
    act(() => {
      window.dispatchEvent(createBeforeInstallPromptEvent())
    })

    const { unmount } = renderPrompt({ surface: 'home' })
    const dismiss = screen.getByRole('button', { name: 'Nanti saja' })
    // 24px visual with the standard 44px hit box provided by the `after` pseudo.
    expect(dismiss).toHaveClass('relative', 'h-6', 'w-6')
    expect(dismiss).not.toHaveClass('h-11', 'w-11')
    expect(dismiss.className).toContain('after:absolute')
    expect(dismiss.className).toContain('after:-inset-2.5')
    expect(dismiss.className).toContain("after:content-['']")
    fireEvent.click(dismiss)

    expect(screen.queryByTestId('pwa-install-prompt-home')).not.toBeInTheDocument()
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Saran pemasangan disembunyikan.')
    expect(status).toHaveAttribute('data-testid', 'pwa-install-dismissed-status-home')
    expect(status).toHaveClass('sr-only')
    const stored = parsePwaInstallDismissal(
      window.localStorage.getItem(PWA_INSTALL_DISMISSED_STORAGE_KEY)
    )
    expect(stored?.count).toBe(1)
    expect(stored?.at).toEqual(expect.any(Number))

    unmount()
    cleanup()
    resetPwaInstallPromptState()
    initPwaInstallPrompt()
    renderPrompt({ surface: 'home' })
    expect(screen.queryByTestId('pwa-install-prompt-home')).not.toBeInTheDocument()
  })

  it('stays permanently hidden once dismissed, even long after the old cool-off window', () => {
    env.setup({ ua: CHROME_UA })
    seedPastFirstDismissal()
    initPwaInstallPrompt()
    act(() => {
      window.dispatchEvent(createBeforeInstallPromptEvent())
    })

    renderPrompt({ surface: 'home' })
    expect(screen.queryByTestId('pwa-install-prompt-home')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('opens the 2-step iOS instructions sheet from the card CTA', () => {
    env.setup({ ua: IPHONE_SAFARI_UA, standalone: false })
    seedVisits(1)
    initPwaInstallPrompt()

    renderPrompt({ surface: 'profile', locale: 'id' })
    const card = screen.getByTestId('pwa-install-prompt-profile')
    expect(card).toBeVisible()
    expect(screen.getByRole('button', { name: 'Nanti saja' })).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Pasang' }))
    const dialog = screen.getByRole('dialog', { name: 'Cara memasang di iPhone' })
    expect(dialog).toBeVisible()
    expect(screen.getByTestId('pwa-install-ios-sheet')).toBeVisible()
    expect(screen.getByText('Di Safari, ketuk tombol Bagikan.')).toBeVisible()
    expect(screen.getByText('Pilih “Tambahkan ke Layar Utama”, lalu ketuk “Tambah”.')).toBeVisible()

    const doneButton = screen.getByRole('button', { name: 'Mengerti' })
    expect(doneButton).toHaveClass('border-line-control', 'bg-surface', 'text-ink')
    expect(doneButton).not.toHaveClass('a1-gold-cta')
    fireEvent.click(doneButton)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByTestId('pwa-install-prompt-profile')).toBeVisible()
  })

  it('renders the English copy and English iOS sheet', () => {
    env.setup({ ua: IPHONE_SAFARI_UA, standalone: false })
    seedVisits(1)
    initPwaInstallPrompt()

    renderPrompt({ surface: 'home', locale: 'en' })
    const card = screen.getByRole('region', { name: 'Add RumaQ to your Home Screen' })
    expect(card).toBeVisible()
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(
      screen.getByText('Open faster and keep viewing saved promos when the signal drops.')
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Not now' })).toBeVisible()
    const installButton = screen.getByRole('button', { name: 'Install' })
    expect(installButton).toHaveClass('a1-secondary-cta', 'text-a1-cream')

    fireEvent.click(installButton)
    expect(screen.getByRole('dialog', { name: 'How to add on iPhone' })).toBeVisible()
    expect(screen.getByText('In Safari, tap the Share button.')).toBeVisible()
    expect(screen.getByText('Choose “Add to Home Screen”, then tap “Add”.')).toBeVisible()
    const doneButton = screen.getByRole('button', { name: 'Got it' })
    expect(doneButton).toBeVisible()
    expect(doneButton).toHaveClass('border-line-control', 'bg-surface', 'text-ink')
    expect(doneButton).not.toHaveClass('a1-gold-cta')
  })

  it('hides when Clear local device data resets the visit counter while mounted', () => {
    env.setup({ ua: IPHONE_SAFARI_UA, standalone: false })
    seedVisits(1)
    initPwaInstallPrompt()

    renderPrompt({ surface: 'profile' })
    expect(screen.getByTestId('pwa-install-prompt-profile')).toBeVisible()

    act(() => {
      clearLocalDeviceData()
    })
    expect(screen.queryByTestId('pwa-install-prompt-profile')).not.toBeInTheDocument()
  })

  it('SSR-renders nothing (client-only hint)', () => {
    const i18n = createI18nInstance('id')
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={i18n}>
        <InstallPrompt surface="home" />
      </I18nextProvider>
    )
    expect(html).toBe('')
  })
})
