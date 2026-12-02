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
import type { AdminQueueItem } from '../../fixtures'

export interface BrochureEvidencePaneProps {
  item: AdminQueueItem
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
 * Interactive brochure evidence viewer for Admin Review concept:
 * supports client-side zoom, pan, 90-degree rotation, tile crop highlight overlay,
 * missing-image fallback, and official source attribution link.
 */
export function BrochureEvidencePane({ item }: BrochureEvidencePaneProps) {
  const { i18n, t } = useTranslation()
  const panLabels = PAN_LABELS[i18n.language === 'en' ? 'en' : 'id']
  const [mirroredItemId, setMirroredItemId] = useState(item.id)
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [imageError, setImageError] = useState(false)

  // Render-phase mirror: reset viewport state whenever a different queue item is selected.
  if (item.id !== mirroredItemId) {
    setMirroredItemId(item.id)
    setZoom(1)
    setRotation(0)
    setPan({ x: 0, y: 0 })
    setImageError(false)
  }

  const resetView = () => {
    setZoom(1)
    setRotation(0)
    setPan({ x: 0, y: 0 })
  }

  const showFallback = !item.evidenceImageUrl || imageError

  return (
    <section
      aria-label={item.campaignTitle}
      className="flex flex-col rounded-2xl border border-line-2 bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
        <div className="min-w-0">
          <p className="text-xs font-bold text-ink-3">
            {item.storeName} · {t('campaigns.pageCount', { count: item.pageNo })}
          </p>
          <h3 className="truncate font-display text-base font-bold text-ink">
            {item.campaignTitle}
          </h3>
        </div>

        <a
          href={item.officialSourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-berry-deep hover:bg-berry-softer"
        >
          <span>{t('common.openOfficialSource')}</span>
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>

      {/* Zoom / Pan / Rotate toolbar (>=44x44px hit targets) */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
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
          data-testid="admin-zoom-level"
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

      {/* Viewport with tile crop highlight */}
      <div className="mt-3 flex min-h-[300px] items-center justify-center overflow-hidden rounded-xl border border-line bg-surface-2 p-3">
        {showFallback ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <BookOpen className="h-10 w-10 text-ink-3" aria-hidden="true" />
            <p className="text-sm font-semibold text-ink-2">{t('common.imageUnavailable')}</p>
            <a
              href={item.officialSourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-dark px-4 text-xs font-bold text-ink-on-dark"
            >
              <span>{t('common.openOfficialSource')}</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        ) : (
          <div
            data-testid="admin-evidence-canvas"
            className="relative inline-block max-w-full transition-transform duration-150"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
            }}
          >
            <img
              src={item.evidenceImageUrl ?? undefined}
              alt={t('campaigns.brochureAlt', {
                store: item.storeName,
                title: item.campaignTitle,
                page: item.pageNo,
                total: item.pageNo,
              })}
              onError={() => setImageError(true)}
              className="block max-h-[420px] w-auto rounded-lg border border-line-2 bg-surface"
            />
            <div
              aria-hidden="true"
              data-testid="admin-tile-highlight"
              className="pointer-events-none absolute rounded-md border-2 border-berry bg-berry/15 shadow-xs"
              style={{
                left: `${item.tileBox.xPct}%`,
                top: `${item.tileBox.yPct}%`,
                width: `${item.tileBox.wPct}%`,
                height: `${item.tileBox.hPct}%`,
              }}
            />
          </div>
        )}
      </div>
    </section>
  )
}
