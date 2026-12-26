import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/cn'

const LIGHT_PAGER_BUTTON_CLASS =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-45'

const A1_PAGER_BUTTON_CLASS =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl border border-a1-gold-line-strong bg-a1-espresso px-3 text-xs font-bold text-gold shadow-[var(--a1-shadow-add)] transition-colors hover:border-gold hover:text-a1-gold-hi disabled:cursor-not-allowed disabled:opacity-45'

/** 0-based index of `activePageNo` clamped to a page list of `totalPages` entries. */
export function clampPageIndex(activePageNo: number, totalPages: number): number {
  return totalPages > 0 ? Math.min(Math.max(0, activePageNo - 1), totalPages - 1) : 0
}

/** 1-based page number `step` pages away from the clamped active page, or null at a bound. */
export function steppedPageNo(
  activePageNo: number,
  totalPages: number,
  step: -1 | 1
): number | null {
  const targetIndex = clampPageIndex(activePageNo, totalPages) + step
  if (targetIndex < 0 || targetIndex > totalPages - 1) {
    return null
  }
  return targetIndex + 1
}

export interface BrochurePagerProps {
  activePageNo: number
  totalPages: number
  onPageChange: (nextPageNo: number) => void
  /** Accessible name for the pager group (the desktop split shows two pagers at once). */
  ariaLabel: string
  /** Render the "page X / Y" indicator between the buttons (BrochureViewer). */
  showPageOf?: boolean
  /** Root test id; the prev/next buttons get `${testId}-prev` and `${testId}-next`. */
  testId?: string
  className?: string
  /**
   * `light` (default) keeps still-light tabs readable; `a1` renders the
   * espresso/gold controls on dark A1 canvases and viewer chrome (#1163).
   */
  tone?: 'light' | 'a1'
}

/**
 * Shared brochure prev/next pager: 44×44 targets, one 1-based step/clamp convention and
 * disabled bounds, used by the campaign product tab and the brochure viewer.
 */
export function BrochurePager({
  activePageNo,
  totalPages,
  onPageChange,
  ariaLabel,
  showPageOf = false,
  testId,
  className,
  tone = 'light',
}: BrochurePagerProps) {
  const { t } = useTranslation()
  const safeIndex = clampPageIndex(activePageNo, totalPages)
  const prevPageNo = steppedPageNo(activePageNo, totalPages, -1)
  const nextPageNo = steppedPageNo(activePageNo, totalPages, 1)
  const buttonClass = tone === 'a1' ? A1_PAGER_BUTTON_CLASS : LIGHT_PAGER_BUTTON_CLASS

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-testid={testId}
      className={className ?? 'flex items-center gap-1.5'}
    >
      <button
        type="button"
        data-testid={testId ? `${testId}-prev` : undefined}
        disabled={prevPageNo === null}
        onClick={() => {
          if (prevPageNo !== null) {
            onPageChange(prevPageNo)
          }
        }}
        aria-label={t('common.previous')}
        className={buttonClass}
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">{t('common.previous')}</span>
      </button>

      {showPageOf ? (
        <span
          className={cn(
            'px-2 text-xs font-bold tabular-nums',
            tone === 'a1' ? 'text-a1-cream' : 'text-ink'
          )}
        >
          {t('common.pageOf', { page: safeIndex + 1, total: totalPages })}
        </span>
      ) : null}

      <button
        type="button"
        data-testid={testId ? `${testId}-next` : undefined}
        disabled={nextPageNo === null}
        onClick={() => {
          if (nextPageNo !== null) {
            onPageChange(nextPageNo)
          }
        }}
        aria-label={t('common.next')}
        className={buttonClass}
      >
        <span className="hidden sm:inline">{t('common.next')}</span>
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}
