import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance, type AppLocale } from '../../i18n'
import { ShareButton, resolveSharePayload, type ShareButtonProps } from './ShareButton'
import type { SharePayload } from './share-payload'

const PAYLOAD: SharePayload = {
  title: 'Sania Minyak Goreng Pouch',
  text: 'Sania Minyak Goreng Pouch\nRp 34.900 · Superindo\nBerlaku hingga Jumat, 4 Des 2026',
  url: 'https://rumaq.id/products/p1',
}

type ShareFn = (data: SharePayload) => Promise<void> | void
type CanShareFn = (data?: SharePayload) => boolean

function stubNavigatorShare(share?: ShareFn, canShare?: CanShareFn) {
  const target = navigator as unknown as Record<string, unknown>
  Object.defineProperty(target, 'share', { configurable: true, writable: true, value: share })
  Object.defineProperty(target, 'canShare', { configurable: true, writable: true, value: canShare })
}

function clearNavigatorShare() {
  const target = navigator as unknown as Record<string, unknown>
  delete target.share
  delete target.canShare
}

function stubClipboard(writeText?: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    writable: true,
    value: writeText ? { writeText } : undefined,
  })
}

function clearClipboard() {
  const target = navigator as unknown as Record<string, unknown>
  delete target.clipboard
}

function renderButton(props: Partial<ShareButtonProps> = {}, locale: AppLocale = 'id') {
  const i18n = createI18nInstance(locale)
  return render(
    <I18nextProvider i18n={i18n}>
      <ShareButton
        payload={PAYLOAD}
        label={locale === 'en' ? 'Share product' : 'Bagikan produk'}
        testId="share-button"
        {...props}
      />
    </I18nextProvider>
  )
}

describe('ShareButton (#1139)', () => {
  afterEach(() => {
    cleanup()
    clearNavigatorShare()
    clearClipboard()
    vi.restoreAllMocks()
  })

  it('renders a 44px Share2 button with the localized accessible name', () => {
    renderButton()
    const button = screen.getByRole('button', { name: 'Bagikan produk' })
    expect(button).toHaveAttribute('title', 'Bagikan produk')
    expect(button).toHaveClass('min-h-[44px]', 'min-w-[44px]', 'a1-secondary-cta')
    expect(button.querySelector('svg.lucide-share-2')).not.toBeNull()
    expect(button.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    cleanup()

    renderButton({ label: 'Share product' }, 'en')
    expect(screen.getByRole('button', { name: 'Share product' })).toBeInTheDocument()
  })

  it('resolves a lazy payload at click time and calls native share synchronously', () => {
    const share = vi.fn<ShareFn>().mockResolvedValue(undefined)
    stubNavigatorShare(share)
    const lazyPayload = vi.fn(() => ({ ...PAYLOAD, url: 'https://rumaq.id/products/p1?lang=en' }))
    renderButton({ payload: lazyPayload })
    expect(lazyPayload).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Bagikan produk' }))
    expect(lazyPayload).toHaveBeenCalledTimes(1)
    expect(share).toHaveBeenCalledTimes(1)
    expect(share).toHaveBeenCalledWith({
      ...PAYLOAD,
      url: 'https://rumaq.id/products/p1?lang=en',
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens the fallback sheet when native share is unavailable', () => {
    clearNavigatorShare()
    renderButton()
    fireEvent.click(screen.getByRole('button', { name: 'Bagikan produk' }))
    const dialog = screen.getByRole('dialog', { name: 'Bagikan' })
    expect(within(dialog).getByTestId('share-sheet')).toBeInTheDocument()
    expect(within(dialog).getByTestId('share-url')).toHaveValue(PAYLOAD.url)
  })

  it('copies the link from the fallback sheet and shows the copied status', async () => {
    clearNavigatorShare()
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubClipboard(writeText)
    renderButton()
    fireEvent.click(screen.getByRole('button', { name: 'Bagikan produk' }))
    const dialog = screen.getByRole('dialog', { name: 'Bagikan' })
    fireEvent.click(within(dialog).getByTestId('share-copy-link'))
    await waitFor(() =>
      expect(within(dialog).getByRole('status')).toHaveTextContent('Tautan disalin')
    )
    expect(writeText).toHaveBeenCalledWith(PAYLOAD.url)
  })

  it('resolves static and lazy payload sources', () => {
    expect(resolveSharePayload(PAYLOAD)).toBe(PAYLOAD)
    expect(resolveSharePayload(() => PAYLOAD)).toBe(PAYLOAD)
  })
})
