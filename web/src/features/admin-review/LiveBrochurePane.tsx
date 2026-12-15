import { useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  ExternalLink,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { BrochureCropPreview, parseEvidenceBbox } from '../../components/BrochureCropPreview'
import type { AdminTaskDetailDto } from '../../lib/admin-queries'

export interface LiveBrochurePaneProps {
  detail: AdminTaskDetailDto
  hideBboxPreview?: boolean
}

const MIN_ZOOM = 0.75
const MAX_ZOOM = 2.5
const ZOOM_STEP = 0.25
const PAN_STEP = 28

const PAN_LABELS = {
  id: {
    group: 'Geser gambar',
    left: 'Geser ke kiri',
    up: 'Geser ke atas',
    down: 'Geser ke bawah',
    right: 'Geser ke kanan',
  },
  en: {
    group: 'Pan image',
    left: 'Pan left',
    up: 'Pan up',
    down: 'Pan down',
    right: 'Pan right',
  },
} as const

/**
 * Interactive brochure proof viewer for live /admin/review tasks:
 * displays brochure page proof, official sourceUrl, zoom/pan/rotate controls,
 * Option A evidenceBbox highlight overlay, and zoomed crop preview.
 */
export function LiveBrochurePane({ detail, hideBboxPreview = false }: LiveBrochurePaneProps) {
  const { i18n, t } = useTranslation()
  const panLabels = PAN_LABELS[i18n.language === 'en' ? 'en' : 'id']

  const [mirroredTaskKey, setMirroredTaskKey] = useState(`${detail.task.id}:${detail.task.version}`)
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [imageError, setImageError] = useState(false)

  const currentTaskKey = `${detail.task.id}:${detail.task.version}`
  if (currentTaskKey !== mirroredTaskKey) {
    setMirroredTaskKey(currentTaskKey)
    setZoom(1)
    setRotation(0)
    setPan({ x: 0, y: 0 })
    setImageError(false)
  }

  const page = detail.brochurePage
  const ctx = detail.campaignContext
  const rawBbox = detail.sourceTile?.evidenceBbox ?? detail.extractionItem?.evidenceBbox ?? null
  const validBbox = hideBboxPreview ? null : parseEvidenceBbox(rawBbox)
  const pageUrl = page?.publicUrl ?? null
  const sourceUrl = page?.sourceUrl ?? null
  const showFallback = !pageUrl || imageError
  const storeName = ctx?.storeName ?? 'Supermarket'
  const campaignTitle = ctx?.title ?? detail.extractionItem?.rawName ?? detail.task.id
  const pageNo = page?.pageNo ?? 1

  const resetView = () => {
    setZoom(1)
    setRotation(0)
    setPan({ x: 0, y: 0 })
  }

  return (
    <section
      aria-label={campaignTitle}
      className="flex flex-col gap-3 rounded-2xl border border-line-2 bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <div className="min-w-0">
          <p className="text-xs font-bold text-ink-3">
            {storeName} · {t('campaigns.pageCount', { count: pageNo })}
            {detail.sourceTile ? ` · Tile #${detail.sourceTile.tileNo}` : ''}
          </p>
          <h2 className="truncate font-display text-base font-bold text-ink">{campaignTitle}</h2>
          {page?.attribution ? (
            <p className="text-[11px] font-medium text-ink-3">{page.attribution}</p>
          ) : null}
        </div>

        {sourceUrl ? (
          <a
            href={sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-berry-deep hover:bg-berry-softer"
          >
            <span>{t('common.openOfficialSource')}</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        ) : null}
      </div>

      {/* Zoom / Pan / Rotate toolbar (>=44x44px hit targets) */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))))}
          disabled={zoom <= MIN_ZOOM}
          aria-label={t('admin.zoomOut')}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-2.5 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
        >
          <ZoomOut className="h-4 w-4" aria-hidden="true" />
        </button>

        <span
          data-testid="live-admin-zoom-level"
          className="tabular-nums inline-flex min-h-[44px] items-center rounded-xl bg-surface-2 px-3 text-xs font-bold text-ink"
        >
          {Math.round(zoom * 100)}%
        </span>

        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))))}
          disabled={zoom >= MAX_ZOOM}
          aria-label={t('admin.zoomIn')}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-2.5 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
        >
          <ZoomIn className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => setRotation((r) => (r + 90) % 360)}
          aria-label={t('admin.rotate')}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2"
        >
          <RotateCw className="h-4 w-4" aria-hidden="true" />
          <span>{rotation}°</span>
        </button>

        <div className="flex items-center gap-1" role="group" aria-label={panLabels.group}>
          <button
            type="button"
            onClick={() => setPan((p) => ({ ...p, x: p.x + PAN_STEP }))}
            aria-label={panLabels.left}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setPan((p) => ({ ...p, y: p.y + PAN_STEP }))}
            aria-label={panLabels.up}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
          >
            <ArrowUp className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setPan((p) => ({ ...p, y: p.y - PAN_STEP }))}
            aria-label={panLabels.down}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
          >
            <ArrowDown className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => setPan((p) => ({ ...p, x: p.x - PAN_STEP }))}
            aria-label={panLabels.right}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
          >
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <button
          type="button"
          onClick={resetView}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface-2 px-3 text-xs font-bold text-ink hover:bg-line"
        >
          {t('admin.zoomReset')}
        </button>
      </div>

      {/* Full brochure page viewport + bbox highlight */}
      <div className="flex min-h-[280px] items-center justify-center overflow-hidden rounded-xl border border-line bg-surface-2 p-3">
        {showFallback ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <BookOpen className="h-10 w-10 text-ink-3" aria-hidden="true" />
            <p className="text-sm font-semibold text-ink-2">{t('common.imageUnavailable')}</p>
            {sourceUrl ? (
              <a
                href={sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-dark px-4 text-xs font-bold text-ink-on-dark"
              >
                <span>{t('common.openOfficialSource')}</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            ) : null}
          </div>
        ) : (
          <div
            data-testid="live-admin-evidence-canvas"
            className="relative inline-block max-w-full transition-transform duration-150"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
            }}
          >
            <img
              src={pageUrl ?? undefined}
              alt={t('campaigns.brochureAlt', {
                store: storeName,
                title: campaignTitle,
                page: pageNo,
                total: ctx?.discoveredPages ?? pageNo,
              })}
              onError={() => setImageError(true)}
              className="block max-h-[420px] w-auto rounded-lg border border-line-2 bg-surface lg:max-h-[540px]"
            />
            {validBbox ? (
              <div
                aria-hidden="true"
                data-testid="live-admin-tile-highlight"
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
        )}
      </div>

      {/* Option A Zoomed Crop Preview inside workbench */}
      {validBbox && !showFallback && pageUrl ? (
        <div className="space-y-1.5 rounded-xl border border-line bg-surface-2/60 p-3">
          <p className="text-xs font-extrabold uppercase tracking-wide text-ink-3">
            {t('admin.bboxZoomTitle')}
          </p>
          <BrochureCropPreview
            imageUrl={pageUrl}
            bbox={validBbox}
            alt={t('admin.bboxZoomTitle')}
            className="max-h-48 lg:max-h-64"
            testId="live-admin-bbox-crop"
          />
        </div>
      ) : null}
    </section>
  )
}
