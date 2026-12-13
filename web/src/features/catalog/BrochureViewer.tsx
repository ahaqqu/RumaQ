import { useState, type KeyboardEvent } from 'react'
import { BookOpen, ChevronLeft, ChevronRight, ExternalLink, Maximize2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { parseEvidenceBbox } from '../../components/BrochureCropPreview'
import { ModalDialog } from '../../components/ModalDialog'
import type { PublicCampaignDetailDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { getCatalogCopy } from './catalog-copy'

export type BrochurePageDto = PublicCampaignDetailDto['pages'][number]

export interface BrochureViewerProps {
  campaignTitle: string
  storeName: string
  retailerName: string
  pages: readonly BrochurePageDto[]
  officialSourceUrl: string | null
  activePageNo: number
  onPageChange: (nextPageNo: number) => void
  highlightBbox?: readonly number[] | null
}

/**
 * Keyboard-complete original brochure viewer supporting lazy image loading, missing-image
 * fallback with direct official source link, ArrowLeft/ArrowRight navigation, and zoom modal.
 */
export function BrochureViewer({
  campaignTitle,
  storeName,
  retailerName,
  pages,
  officialSourceUrl,
  activePageNo,
  onPageChange,
  highlightBbox,
}: BrochureViewerProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)

  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(() => new Set())
  const [zoomOpen, setZoomOpen] = useState(false)
  const validBbox = parseEvidenceBbox(highlightBbox)

  const totalPages = pages.length
  const safeIndex = totalPages > 0 ? Math.min(Math.max(0, activePageNo - 1), totalPages - 1) : 0
  const currentPage = pages[safeIndex] ?? null
  const displayPageNo = currentPage?.pageNo ?? 1
  const pageSourceUrl = currentPage?.sourceUrl ?? officialSourceUrl
  const pageUrl = currentPage?.url ?? null
  const showImage = Boolean(pageUrl) && (!pageUrl || !failedUrls.has(pageUrl))

  const markFailed = (url: string) => {
    setFailedUrls((prev) => {
      if (prev.has(url)) return prev
      const next = new Set(prev)
      next.add(url)
      return next
    })
  }

  const goPrev = () => {
    if (safeIndex > 0) {
      onPageChange(safeIndex)
    }
  }

  const goNext = () => {
    if (safeIndex < totalPages - 1) {
      onPageChange(safeIndex + 2)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      goPrev()
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      goNext()
    }
  }

  if (totalPages === 0 || !currentPage) {
    return (
      <section
        aria-label={t('campaigns.tabBrochure', { pages: 0 })}
        className="rounded-2xl border border-line-2 bg-surface-2 p-6 text-center"
      >
        <BookOpen className="mx-auto h-8 w-8 text-ink-3" aria-hidden="true" />
        <p className="mt-2 text-sm font-semibold text-ink-2">{copy.campaignBrochureUnavailable}</p>
        {officialSourceUrl ? (
          <a
            href={officialSourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-berry-deep hover:bg-surface-2"
          >
            <span>{t('common.openOfficialSource')}</span>
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
          </a>
        ) : null}
      </section>
    )
  }

  const altText = t('campaigns.brochureAlt', {
    store: storeName,
    title: campaignTitle,
    page: displayPageNo,
    total: totalPages,
  })

  return (
    <section
      aria-label={t('campaigns.tabBrochure', { pages: totalPages })}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="space-y-3 rounded-2xl border border-line-2 bg-surface p-4 focus-visible:outline-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safeIndex <= 0}
            onClick={goPrev}
            aria-label={t('common.previous')}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">{t('common.previous')}</span>
          </button>

          <span className="px-2 text-xs font-bold tabular-nums text-ink">
            {t('common.pageOf', { page: displayPageNo, total: totalPages })}
          </span>

          <button
            type="button"
            disabled={safeIndex >= totalPages - 1}
            onClick={goNext}
            aria-label={t('common.next')}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span className="hidden sm:inline">{t('common.next')}</span>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          disabled={!showImage}
          onClick={() => setZoomOpen(true)}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Maximize2 className="h-4 w-4" aria-hidden="true" />
          <span>{t('campaigns.expandBrochure')}</span>
        </button>
      </div>

      <div className="flex min-h-[320px] items-center justify-center overflow-hidden rounded-xl border border-line bg-surface-2">
        {showImage && pageUrl ? (
          <div className="relative inline-block max-w-full">
            <img
              src={pageUrl}
              alt={altText}
              loading="lazy"
              decoding="async"
              onError={() => markFailed(pageUrl)}
              className="block max-h-[600px] w-auto object-contain"
            />
            {validBbox ? (
              <div
                aria-hidden="true"
                data-testid="brochure-tile-highlight"
                className="pointer-events-none absolute rounded-md border-2 border-berry bg-berry/15 shadow-xs"
                style={{
                  left: `${validBbox[0] * 100}%`,
                  top: `${validBbox[1] * 100}%`,
                  width: `${(validBbox[2] - validBbox[0]) * 100}%`,
                  height: `${(validBbox[3] - validBbox[1]) * 100}%`,
                }}
              />
            ) : null}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-ink-2">
            <BookOpen className="h-8 w-8 text-ink-3" aria-hidden="true" />
            <p className="text-sm font-bold text-ink">{t('common.imageUnavailable')}</p>
            {pageSourceUrl ? (
              <a
                href={pageSourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep"
              >
                <span>{t('common.openOfficialSource')}</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            ) : null}
          </div>
        )}
      </div>

      <p className="text-xs text-ink-3">{copy.campaignKeyboardHint}</p>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-ink-2">
        <span>{copy.campaignAttributionFooter(currentPage.attribution ?? retailerName)}</span>
        {pageSourceUrl ? (
          <a
            href={pageSourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-1.5 font-bold text-berry-deep hover:underline"
          >
            <span>{t('common.openOfficialSource')}</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        ) : null}
      </footer>

      <ModalDialog
        open={zoomOpen}
        onClose={() => setZoomOpen(false)}
        title={copy.campaignZoomDialogTitle}
        description={t('common.pageOf', { page: displayPageNo, total: totalPages })}
        className="max-w-4xl"
      >
        <div className="space-y-3" onKeyDown={handleKeyDown}>
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={safeIndex <= 0}
              onClick={goPrev}
              className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span>{t('common.previous')}</span>
            </button>
            <span className="text-xs font-bold tabular-nums text-ink">
              {t('common.pageOf', { page: displayPageNo, total: totalPages })}
            </span>
            <button
              type="button"
              disabled={safeIndex >= totalPages - 1}
              onClick={goNext}
              className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
            >
              <span>{t('common.next')}</span>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          {showImage && pageUrl ? (
            <div className="overflow-auto rounded-xl border border-line bg-surface-2 p-2 text-center">
              <div className="relative inline-block max-w-full">
                <img
                  src={pageUrl}
                  alt={altText}
                  className="mx-auto block max-h-[72dvh] w-auto object-contain"
                />
                {validBbox ? (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute rounded-md border-2 border-berry bg-berry/15 shadow-xs"
                    style={{
                      left: `${validBbox[0] * 100}%`,
                      top: `${validBbox[1] * 100}%`,
                      width: `${(validBbox[2] - validBbox[0]) * 100}%`,
                      height: `${(validBbox[3] - validBbox[1]) * 100}%`,
                    }}
                  />
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </ModalDialog>
    </section>
  )
}
