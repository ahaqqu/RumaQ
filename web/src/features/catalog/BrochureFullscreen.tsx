import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { BookOpen, ChevronLeft, ChevronRight, ExternalLink, Eye, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/cn'
import { useBrochureSwipe } from './use-brochure-swipe'

export interface BrochurePopupAnchor {
  left: number
  top: number
  right: number
  bottom: number
}

interface BrochurePopupPlacement {
  left: number
  top?: number
  bottom?: number
  width: number
  maxHeight: number
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const POPUP_MAX_WIDTH = 300
const POPUP_GAP = 8
const POPUP_EDGE = 8

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/**
 * Places the fullscreen product popup next to the selected tile without
 * covering it. Side placements use the full height beside the tile; when the
 * tile is too wide for either side, the popup opens above or below it.
 */
function computePopupPlacement(
  anchor: BrochurePopupAnchor,
  viewportWidth: number,
  viewportHeight: number
): BrochurePopupPlacement {
  const width = Math.min(POPUP_MAX_WIDTH, Math.max(0, viewportWidth - POPUP_EDGE * 2))
  const rightSpace = viewportWidth - anchor.right - POPUP_GAP - POPUP_EDGE
  const leftSpace = anchor.left - POPUP_GAP - POPUP_EDGE
  const tileCenter = (anchor.left + anchor.right) / 2
  const tileAboveMiddle = (anchor.top + anchor.bottom) / 2 < viewportHeight / 2

  if (rightSpace >= width) {
    const left = anchor.right + POPUP_GAP
    if (tileAboveMiddle) {
      const top = clamp(anchor.top, POPUP_EDGE, viewportHeight - POPUP_EDGE)
      return {
        left,
        top,
        width,
        maxHeight: Math.max(0, viewportHeight - top - POPUP_EDGE),
      }
    }
    const bottom = clamp(viewportHeight - anchor.bottom, POPUP_EDGE, viewportHeight - POPUP_EDGE)
    return {
      left,
      bottom,
      width,
      maxHeight: Math.max(0, viewportHeight - bottom - POPUP_EDGE),
    }
  }

  if (leftSpace >= width) {
    const left = anchor.left - POPUP_GAP - width
    if (tileAboveMiddle) {
      const top = clamp(anchor.top, POPUP_EDGE, viewportHeight - POPUP_EDGE)
      return {
        left,
        top,
        width,
        maxHeight: Math.max(0, viewportHeight - top - POPUP_EDGE),
      }
    }
    const bottom = clamp(viewportHeight - anchor.bottom, POPUP_EDGE, viewportHeight - POPUP_EDGE)
    return {
      left,
      bottom,
      width,
      maxHeight: Math.max(0, viewportHeight - bottom - POPUP_EDGE),
    }
  }

  const belowSpace = viewportHeight - anchor.bottom - POPUP_GAP - POPUP_EDGE
  const aboveSpace = anchor.top - POPUP_GAP - POPUP_EDGE
  const left = clamp(
    tileCenter - width / 2,
    POPUP_EDGE,
    Math.max(POPUP_EDGE, viewportWidth - width - POPUP_EDGE)
  )

  if (belowSpace >= aboveSpace) {
    const top = anchor.bottom + POPUP_GAP
    return {
      left,
      top,
      width,
      maxHeight: Math.max(0, viewportHeight - top - POPUP_EDGE),
    }
  }

  return {
    left,
    bottom: clamp(viewportHeight - anchor.top + POPUP_GAP, POPUP_EDGE, viewportHeight - POPUP_EDGE),
    width,
    maxHeight: Math.max(0, aboveSpace),
  }
}

export interface BrochureFullscreenProps {
  ariaLabel: string
  pageUrl: string | null
  pageAlt: string
  pageNo: number
  totalPages: number
  pageSourceUrl: string | null
  showImage: boolean
  onImageError: () => void
  hasPrev: boolean
  hasNext: boolean
  onPrev: () => void
  onNext: () => void
  onClose: () => void
  showHotspots: boolean
  hasHotspots: boolean
  onToggleHotspots: () => void
  hotspotOverlay: ReactNode
  popupContent: ReactNode | null
  popupAnchor: BrochurePopupAnchor | null
  /** Closes only the product popup; the fullscreen viewer stays open. */
  onClosePopup?: () => void
}

/**
 * Full-viewport brochure lightbox: the page image fills the screen with no
 * chrome taking layout space, the exit control is a small high-contrast button,
 * and horizontal swipes (or ArrowLeft/ArrowRight, or the edge arrows) step
 * between pages. Product hotspots stay interactive; the selected tile opens a
 * product popup placed beside the tile instead of covering it.
 */
export function BrochureFullscreen({
  ariaLabel,
  pageUrl,
  pageAlt,
  pageNo,
  totalPages,
  pageSourceUrl,
  showImage,
  onImageError,
  hasPrev,
  hasNext,
  onPrev,
  onNext,
  onClose,
  showHotspots,
  hasHotspots,
  onToggleHotspots,
  hotspotOverlay,
  popupContent,
  popupAnchor,
  onClosePopup,
}: BrochureFullscreenProps) {
  const { t } = useTranslation()
  const dialogRef = useRef<HTMLDivElement>(null)
  const onPrevRef = useRef(onPrev)
  const onNextRef = useRef(onNext)
  const onCloseRef = useRef(onClose)
  const [viewport, setViewport] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  })
  const swipeHandlers = useBrochureSwipe({
    onSwipeLeft: onNext,
    onSwipeRight: onPrev,
    shouldIgnoreTarget: (target) => target?.closest('[data-brochure-no-swipe]') != null,
  })

  useEffect(() => {
    onPrevRef.current = onPrev
  }, [onPrev])
  useEffect(() => {
    onNextRef.current = onNext
  }, [onNext])
  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const updateViewport = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight })
    }
    updateViewport()
    window.addEventListener('resize', updateViewport)
    return () => window.removeEventListener('resize', updateViewport)
  }, [])

  const handleBackdropClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!onClosePopup || !popupContent) {
      return
    }
    const target = event.target
    if (!(target instanceof Element)) {
      return
    }
    // The popup, its controls, toolbar controls and hotspots all handle their
    // own clicks. Anything else (the page image or the dark backdrop) is an
    // outside click that dismisses the product popup without closing the
    // fullscreen viewer.
    if (
      target.closest('[data-testid="brochure-zoom-popup"]') ||
      target.closest('[data-brochure-no-swipe]') ||
      target.closest('[data-testid^="brochure-zoom-hotspot-"]')
    ) {
      return
    }
    onClosePopup()
  }

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || typeof document === 'undefined') {
      return
    }
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousOverflow = document.body.style.overflow

    document.body.style.overflow = 'hidden'
    dialog.focus()

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onCloseRef.current()
        return
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        onPrevRef.current()
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        onNextRef.current()
        return
      }
      if (event.key !== 'Tab') {
        return
      }
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((element) => element.offsetParent !== null || element === document.activeElement)
      if (focusables.length === 0) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (event.shiftKey) {
        if (document.activeElement === first || !dialog.contains(document.activeElement)) {
          event.preventDefault()
          last.focus()
        }
      } else if (document.activeElement === last || !dialog.contains(document.activeElement)) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousOverflow
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus()
      }
    }
  }, [])

  const popupPlacement =
    popupContent && popupAnchor && viewport.width > 0 && viewport.height > 0
      ? computePopupPlacement(popupAnchor, viewport.width, viewport.height)
      : null

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      tabIndex={-1}
      data-testid="brochure-fullscreen"
      className="fixed inset-0 z-[80] flex touch-pan-y items-center justify-center overflow-hidden bg-a1-overlay text-a1-cream outline-none"
      {...swipeHandlers}
      onClick={handleBackdropClick}
    >
      {showImage && pageUrl ? (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <img
            src={pageUrl}
            alt=""
            className="h-full w-full scale-110 object-cover opacity-45 blur-2xl"
          />
        </div>
      ) : null}
      <div className="relative z-10 flex h-full w-full items-center justify-center">
        {showImage && pageUrl ? (
          <div className="relative inline-block max-w-full">
            <img
              src={pageUrl}
              alt={pageAlt}
              decoding="async"
              draggable={false}
              onDragStart={(event) => event.preventDefault()}
              onError={onImageError}
              className="block h-auto w-auto max-h-[100dvh] max-w-[100vw] select-none object-contain"
            />
            {hotspotOverlay}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 px-6 text-center text-a1-cream-2">
            <BookOpen className="h-10 w-10 text-gold" aria-hidden="true" />
            <p className="text-sm font-bold text-a1-cream">{t('common.imageUnavailable')}</p>
            {pageSourceUrl ? (
              <a
                href={pageSourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="a1-secondary-cta mt-1 inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-bold text-a1-cream"
              >
                <span>{t('common.openOfficialSource')}</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            ) : null}
          </div>
        )}
      </div>

      {hasHotspots ? (
        <button
          type="button"
          data-brochure-no-swipe
          data-testid="brochure-zoom-toggle-hotspots"
          aria-pressed={showHotspots}
          aria-label={
            showHotspots
              ? t('campaigns.productBoxesToggleOn')
              : t('campaigns.productBoxesToggleOff')
          }
          onClick={onToggleHotspots}
          className={cn(
            'absolute left-3 top-3 z-30 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold shadow-[var(--a1-shadow-panel)]',
            showHotspots
              ? 'a1-berry-cta border border-berry text-white'
              : 'a1-secondary-cta text-a1-cream'
          )}
        >
          <Eye className="h-4 w-4" aria-hidden="true" />
          <span>{t('campaigns.productBoxesToggle')}</span>
        </button>
      ) : null}

      <button
        type="button"
        data-brochure-no-swipe
        data-testid="brochure-fullscreen-close"
        onClick={onClose}
        aria-label={t('common.close')}
        className="absolute right-3 top-3 z-30 inline-flex h-11 w-11 items-center justify-center rounded-full border border-a1-gold-line-strong bg-a1-cream text-a1-espresso shadow-[var(--a1-shadow-panel)] transition-colors hover:bg-a1-cream-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a1-gold-hi"
      >
        <X className="h-5 w-5" aria-hidden="true" />
      </button>

      {totalPages > 1 ? (
        <>
          <button
            type="button"
            data-brochure-no-swipe
            data-testid="brochure-fullscreen-prev"
            disabled={!hasPrev}
            onClick={onPrev}
            aria-label={t('common.previous')}
            className="absolute left-2 top-1/2 z-30 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-a1-gold-line-strong bg-a1-espresso/85 text-a1-cream shadow-[var(--a1-shadow-panel)] backdrop-blur-sm transition-colors hover:bg-a1-espresso focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a1-gold-hi disabled:opacity-35"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            data-brochure-no-swipe
            data-testid="brochure-fullscreen-next"
            disabled={!hasNext}
            onClick={onNext}
            aria-label={t('common.next')}
            className="absolute right-2 top-1/2 z-30 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-a1-gold-line-strong bg-a1-espresso/85 text-a1-cream shadow-[var(--a1-shadow-panel)] backdrop-blur-sm transition-colors hover:bg-a1-espresso focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a1-gold-hi disabled:opacity-35"
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
          <div
            data-testid="brochure-fullscreen-page"
            className="pointer-events-none absolute bottom-4 left-1/2 z-30 -translate-x-1/2 rounded-full border border-a1-gold-line-mid bg-a1-espresso/85 px-3 py-1 text-xs font-bold text-a1-cream shadow-[var(--a1-shadow-panel)] backdrop-blur-sm"
          >
            {t('common.pageOf', { page: pageNo, total: totalPages })}
          </div>
        </>
      ) : null}

      {popupContent && popupPlacement ? (
        <div
          data-brochure-no-swipe
          data-testid="brochure-zoom-popup"
          className="fixed z-40 flex flex-col overflow-hidden rounded-2xl bg-surface shadow-[var(--a1-shadow-panel)]"
          style={popupPlacement as CSSProperties}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {onClosePopup ? (
            <button
              type="button"
              data-testid="brochure-zoom-popup-close"
              aria-label={t('common.close')}
              onClick={onClosePopup}
              className="absolute right-1.5 top-1.5 z-20 inline-flex h-11 w-11 items-center justify-center rounded-full border border-a1-gold-line-strong bg-a1-espresso text-a1-cream shadow-[var(--a1-shadow-add)] transition-colors hover:bg-a1-espresso-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          ) : null}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{popupContent}</div>
        </div>
      ) : null}
    </div>,
    document.body
  )
}
