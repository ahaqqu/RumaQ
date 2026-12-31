import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance } from '../../i18n'
import { BrochureFullscreen, type BrochureFullscreenProps } from './BrochureFullscreen'

function makeProps(overrides: Partial<BrochureFullscreenProps> = {}): BrochureFullscreenProps {
  return {
    ariaLabel: 'Brosur layar penuh',
    pageUrl: null,
    pageAlt: 'Brosur halaman 1',
    pageNo: 1,
    totalPages: 2,
    pageSourceUrl: null,
    showImage: false,
    onImageError: vi.fn(),
    hasPrev: true,
    hasNext: true,
    onPrev: vi.fn(),
    onNext: vi.fn(),
    onClose: vi.fn(),
    showHotspots: true,
    hasHotspots: false,
    onToggleHotspots: vi.fn(),
    hotspotOverlay: null,
    popupContent: null,
    popupAnchor: null,
    ...overrides,
  }
}

function renderFullscreen(overrides: Partial<BrochureFullscreenProps> = {}) {
  const props = makeProps(overrides)
  const view = render(
    <I18nextProvider i18n={createI18nInstance('id')}>
      <BrochureFullscreen {...props} />
    </I18nextProvider>
  )
  return { props, ...view }
}

afterEach(() => {
  cleanup()
  document.body.style.overflow = ''
  vi.restoreAllMocks()
})

describe('BrochureFullscreen', () => {
  it('locks body scroll, focuses the dialog, and restores focus and scroll on close', () => {
    const opener = document.createElement('button')
    opener.textContent = 'Buka brosur'
    document.body.appendChild(opener)
    opener.focus()

    const { unmount } = renderFullscreen()
    const dialog = screen.getByTestId('brochure-fullscreen')
    expect(document.body.style.overflow).toBe('hidden')
    expect(dialog).toHaveFocus()

    unmount()
    expect(document.body.style.overflow).toBe('')
    expect(opener).toHaveFocus()
    opener.remove()
  })

  it('traps Tab and Shift+Tab inside the dialog', () => {
    // jsdom has no layout, so offsetParent is null for every element; the
    // dialog filters focusable controls by that property in real browsers.
    vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockReturnValue(document.body)
    renderFullscreen()
    const close = screen.getByTestId('brochure-fullscreen-close')
    const next = screen.getByTestId('brochure-fullscreen-next')

    next.focus()
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(close).toHaveFocus()

    close.focus()
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true })
    expect(next).toHaveFocus()
  })

  it('owns fullscreen ArrowLeft, ArrowRight and Escape once', () => {
    const onPrev = vi.fn()
    const onNext = vi.fn()
    const onClose = vi.fn()
    renderFullscreen({ onPrev, onNext, onClose })
    const dialog = screen.getByTestId('brochure-fullscreen')

    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    expect(onNext).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' })
    expect(onPrev).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes only the popup from its close button or the backdrop, never from popup clicks', async () => {
    const onClosePopup = vi.fn()
    renderFullscreen({
      totalPages: 1,
      onClosePopup,
      popupContent: <div data-testid="popup-content">Produk</div>,
      popupAnchor: { left: 100, top: 100, right: 200, bottom: 200 },
    })
    const dialog = screen.getByTestId('brochure-fullscreen')
    const popup = await screen.findByTestId('brochure-zoom-popup')

    fireEvent.click(screen.getByTestId('popup-content'))
    expect(onClosePopup).not.toHaveBeenCalled()

    fireEvent.click(screen.getByTestId('brochure-zoom-popup-close'))
    expect(onClosePopup).toHaveBeenCalledTimes(1)

    fireEvent.click(popup)
    expect(onClosePopup).toHaveBeenCalledTimes(1)

    fireEvent.click(dialog)
    expect(onClosePopup).toHaveBeenCalledTimes(2)
  })
})
