import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance } from '../../i18n'
import {
  FULLSCREEN_COACH_STORAGE_KEY,
  clearFullscreenCoach,
  useFullscreenCoachDismissed,
} from '../../lib/coach-marks'
import { FullscreenCoachMark } from './FullscreenCoachMark'

/** Mirrors CampaignDetailPage's wiring: open while the store says not-dismissed. */
function CoachFixture() {
  const dismissed = useFullscreenCoachDismissed()
  return <FullscreenCoachMark open={!dismissed} />
}

function renderCoachMark() {
  return render(
    <I18nextProvider i18n={createI18nInstance('id')}>
      <CoachFixture />
    </I18nextProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  // Reset module memory (the write-failure fallback flag) between tests.
  clearFullscreenCoach()
  window.localStorage.clear()
})

describe('FullscreenCoachMark', () => {
  it('renders the hint body and the gold Mengerti button', () => {
    renderCoachMark()

    const popover = screen.getByTestId('fullscreen-coach-mark')
    expect(popover).toHaveAttribute('role', 'status')
    expect(
      screen.getByText(
        'Ketuk untuk membuka brosur layar penuh — geser kiri/kanan untuk pindah halaman.'
      )
    ).toBeInTheDocument()

    const dismiss = screen.getByTestId('fullscreen-coach-dismiss')
    expect(dismiss).toHaveTextContent('Mengerti')
    // The one gold CTA contract (§3.6) with the 44px touch floor.
    expect(dismiss).toHaveClass('a1-gold-cta')
    expect(dismiss).toHaveClass('min-h-[44px]')
  })

  it('clicking Mengerti dismisses and persists the store key', () => {
    renderCoachMark()
    expect(screen.getByTestId('fullscreen-coach-mark')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('fullscreen-coach-dismiss'))

    expect(screen.queryByTestId('fullscreen-coach-mark')).not.toBeInTheDocument()
    expect(window.localStorage.getItem(FULLSCREEN_COACH_STORAGE_KEY)).toBe('1')
  })

  it('a capture-phase pointerdown outside the popover dismisses', () => {
    renderCoachMark()
    expect(screen.getByTestId('fullscreen-coach-mark')).toBeInTheDocument()

    fireEvent.pointerDown(document.body)

    expect(screen.queryByTestId('fullscreen-coach-mark')).not.toBeInTheDocument()
    expect(window.localStorage.getItem(FULLSCREEN_COACH_STORAGE_KEY)).toBe('1')
  })

  it('a pointerdown inside the popover keeps it open', () => {
    renderCoachMark()
    expect(screen.getByTestId('fullscreen-coach-mark')).toBeInTheDocument()

    fireEvent.pointerDown(screen.getByTestId('fullscreen-coach-mark'))

    expect(screen.getByTestId('fullscreen-coach-mark')).toBeInTheDocument()
    expect(window.localStorage.getItem(FULLSCREEN_COACH_STORAGE_KEY)).toBeNull()
  })

  it('renders nothing once the store reports dismissed', () => {
    window.localStorage.setItem(FULLSCREEN_COACH_STORAGE_KEY, '1')

    renderCoachMark()

    expect(screen.queryByTestId('fullscreen-coach-mark')).not.toBeInTheDocument()
    expect(screen.queryByTestId('fullscreen-coach-dismiss')).not.toBeInTheDocument()
  })
})
