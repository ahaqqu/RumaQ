import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'

// Quiet porcelain outline pager (owner refinement 2027-01-01): the pager lives
// on the porcelain brochure section, so it uses the light outline control
// instead of the espresso secondary CTA.
const A1_PAGER_BUTTON_CLASS =
  'a1-outline-cta-light inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl px-3 text-xs font-bold'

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
  /** Accessible name for the one pager group rendered by the active brochure viewer. */
  ariaLabel: string
  /** Root test id; the prev/next buttons get `${testId}-prev` and `${testId}-next`. */
  testId?: string
  className?: string
}

/**
 * Shared brochure prev/next pager: 44×44 targets, one 1-based step/clamp convention and
 * disabled bounds, used by the campaign brochure viewer.
 */
export function BrochurePager({
  activePageNo,
  totalPages,
  onPageChange,
  ariaLabel,
  testId,
  className,
}: BrochurePagerProps) {
  const { t } = useTranslation()
  const prevPageNo = steppedPageNo(activePageNo, totalPages, -1)
  const nextPageNo = steppedPageNo(activePageNo, totalPages, 1)
  const currentPageNo = totalPages > 0 ? clampPageIndex(activePageNo, totalPages) + 1 : activePageNo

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
        className={A1_PAGER_BUTTON_CLASS}
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">{t('common.previous')}</span>
      </button>

      <span
        data-testid={testId ? `${testId}-page` : undefined}
        aria-label={t('common.pageOf', { page: currentPageNo, total: totalPages })}
        className="min-w-9 px-1 text-center text-xs font-bold tabular-nums text-ink-2"
      >
        {t('common.pageRatio', { page: currentPageNo, total: totalPages })}
      </span>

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
        className={A1_PAGER_BUTTON_CLASS}
      >
        <span className="hidden sm:inline">{t('common.next')}</span>
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}
