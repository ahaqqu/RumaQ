import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance, type AppLocale } from '../../i18n'
import { ShareSheet, type ShareSheetProps } from './ShareSheet'
import { buildWhatsAppShareUrl, type SharePayload } from './share-payload'

const PAYLOAD: SharePayload = {
  title: 'Sania Minyak Goreng Pouch',
  text: 'Sania Minyak Goreng Pouch\nRp 34.900 · Superindo\nBerlaku hingga Jumat, 4 Des 2026',
  url: 'https://rumaq.id/products/p1',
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

function renderSheet(props: Partial<ShareSheetProps> = {}, locale: AppLocale = 'id') {
  const i18n = createI18nInstance(locale)
  return render(
    <I18nextProvider i18n={i18n}>
      <ShareSheet open payload={PAYLOAD} onClose={vi.fn()} {...props} />
    </I18nextProvider>
  )
}

describe('ShareSheet (#1139)', () => {
  afterEach(() => {
    cleanup()
    clearClipboard()
    vi.restoreAllMocks()
  })

  it('renders the A1 porcelain dialog with WhatsApp, copy-link and readonly URL', () => {
    renderSheet()
    const dialog = screen.getByRole('dialog', { name: 'Bagikan' })
    expect(dialog).toHaveClass('a1-panel', 'border-a1-gold-line-strong')
    expect(dialog).toHaveTextContent(
      'Kirim tautan halaman ini lewat WhatsApp atau salin tautannya.'
    )
    const waLink = within(dialog).getByTestId('share-whatsapp-link')
    expect(waLink).toHaveAttribute('href', buildWhatsAppShareUrl(PAYLOAD))
    expect(decodeURIComponent((waLink.getAttribute('href') ?? '').split('text=')[1] ?? '')).toBe(
      `${PAYLOAD.text}\n${PAYLOAD.url}`
    )
    expect(waLink).toHaveTextContent('Bagikan ke WhatsApp')
    expect(waLink).toHaveClass('min-h-[44px]')
    const urlInput = within(dialog).getByLabelText('Tautan halaman')
    expect(urlInput).toHaveAttribute('readonly')
    expect(urlInput).toHaveValue(PAYLOAD.url)
    expect(within(dialog).getByTestId('share-copy-link')).toHaveTextContent('Salin tautan')
  })

  it('copies the canonical URL and announces the confirmation in role=status', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    stubClipboard(writeText)
    renderSheet()
    const dialog = screen.getByRole('dialog', { name: 'Bagikan' })
    expect(within(dialog).getByRole('status')).toHaveTextContent('')
    fireEvent.click(within(dialog).getByTestId('share-copy-link'))
    await waitFor(() => {
      expect(within(dialog).getByRole('status')).toHaveTextContent('Tautan disalin')
    })
    expect(writeText).toHaveBeenCalledWith(PAYLOAD.url)
  })

  it('shows the hoisted common.clipboardFailed copy when copying fails', async () => {
    stubClipboard(vi.fn().mockRejectedValue(new Error('denied')))
    renderSheet()
    const dialog = screen.getByRole('dialog', { name: 'Bagikan' })
    fireEvent.click(within(dialog).getByTestId('share-copy-link'))
    const error = await within(dialog).findByRole('alert')
    expect(error).toHaveTextContent('Tidak dapat menyalin ke clipboard.')
    expect(within(dialog).getByRole('status')).toHaveTextContent('')
  })

  it('shows the failure copy when the Clipboard API is missing', async () => {
    stubClipboard(undefined)
    renderSheet()
    fireEvent.click(screen.getByTestId('share-copy-link'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Tidak dapat menyalin ke clipboard.')
  })

  it('renders English copy and localises the failure message', async () => {
    stubClipboard(vi.fn().mockRejectedValue(new Error('denied')))
    renderSheet({}, 'en')
    const dialog = screen.getByRole('dialog', { name: 'Share' })
    expect(within(dialog).getByTestId('share-whatsapp-link')).toHaveTextContent('Share to WhatsApp')
    expect(within(dialog).getByLabelText('Page link')).toHaveValue(PAYLOAD.url)
    fireEvent.click(within(dialog).getByTestId('share-copy-link'))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Could not copy to clipboard.'
    )
  })

  it('portals the open sheet to document.body so ancestor stacking contexts cannot trap it', () => {
    const i18n = createI18nInstance('id')
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <div
          data-testid="stacking-host"
          style={{ position: 'relative', isolation: 'isolate', overflow: 'hidden' }}
        >
          <ShareSheet open payload={PAYLOAD} onClose={vi.fn()} />
        </div>
      </I18nextProvider>
    )
    const host = screen.getByTestId('stacking-host')
    const dialog = screen.getByRole('dialog', { name: 'Bagikan' })
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(dialog.closest('[data-testid="stacking-host"]')).toBeNull()
    expect(dialog.parentElement?.parentElement).toBe(document.body)
  })

  it('closes through ModalDialog and stays unmounted when closed or without a payload', () => {
    const onClose = vi.fn()
    const i18n = createI18nInstance('id')
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <ShareSheet open payload={PAYLOAD} onClose={onClose} />
      </I18nextProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Tutup' }))
    expect(onClose).toHaveBeenCalledTimes(1)

    rerender(
      <I18nextProvider i18n={i18n}>
        <ShareSheet open={false} payload={PAYLOAD} onClose={onClose} />
      </I18nextProvider>
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    rerender(
      <I18nextProvider i18n={i18n}>
        <ShareSheet open payload={null} onClose={onClose} />
      </I18nextProvider>
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
