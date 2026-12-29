import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance, type AppLocale } from '../../../i18n'
import { formatWibShortDateTime } from '../../../lib/truth-formatters'
import { OfflineSnapshotBanner } from './OfflineSnapshotBanner'

const SAVED_AT = '2026-12-01T02:15:00.000Z'

function renderBanner(
  locale: AppLocale = 'id',
  props: Omit<Parameters<typeof OfflineSnapshotBanner>[0], 'savedAt'> = {}
) {
  const i18n = createI18nInstance(locale)
  return render(
    <I18nextProvider i18n={i18n}>
      <OfflineSnapshotBanner savedAt={SAVED_AT} {...props} />
    </I18nextProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('OfflineSnapshotBanner', () => {
  it.each(['id', 'en'] as const)(
    'renders the warn-soft status panel with saved time (%s)',
    (locale) => {
      renderBanner(locale)
      const banner = screen.getByRole('status')
      expect(banner).toHaveAttribute('data-testid', 'offline-snapshot-banner')
      expect(banner).toHaveAttribute('aria-live', 'polite')
      expect(banner).toHaveClass('bg-warn-soft', 'a1-focus-light', 'flex-wrap')
      expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
        locale === 'id' ? 'Kamu sedang offline' : "You're offline"
      )
      expect(banner).toHaveTextContent(formatWibShortDateTime(SAVED_AT, locale))
      expect(banner.querySelector('.lucide-wifi-off')).not.toBeNull()
    }
  )

  it('renders a 44px gold retry CTA and reports retrying state', () => {
    const onRetry = vi.fn()
    const { rerender } = renderBanner('id', { onRetry })
    const button = screen.getByRole('button', { name: 'Coba lagi' })
    expect(button).toHaveClass('a1-gold-cta', 'min-h-[44px]', 'min-w-[44px]')
    fireEvent.click(button)
    expect(onRetry).toHaveBeenCalledTimes(1)

    const i18n = createI18nInstance('id')
    rerender(
      <I18nextProvider i18n={i18n}>
        <OfflineSnapshotBanner savedAt={SAVED_AT} onRetry={onRetry} retrying />
      </I18nextProvider>
    )
    const checking = screen.getByRole('button', { name: 'Memeriksa koneksi…' })
    expect(checking).toBeDisabled()
    expect(checking).toHaveAttribute('aria-busy', 'true')
  })

  it('omits the retry control when no handler is supplied', () => {
    renderBanner('en')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})
