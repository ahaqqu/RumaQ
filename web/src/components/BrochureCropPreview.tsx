import { useState } from 'react'
import { cn } from '../lib/cn'

export type EvidenceBbox = readonly [number, number, number, number]

export interface PaddedCropBox {
  crop: [number, number, number, number]
  innerPct: {
    left: number
    top: number
    width: number
    height: number
  }
}

/**
 * Validates a normalized [x1, y1, x2, y2] bounding box in [0, 1].
 */
export function parseEvidenceBbox(raw: readonly number[] | null | undefined): EvidenceBbox | null {
  if (!raw || raw.length !== 4) {
    return null
  }
  const [x1, y1, x2, y2] = raw
  if (
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2)
  ) {
    return null
  }
  if (x1 < 0 || y1 < 0 || x2 > 1 || y2 > 1 || x2 <= x1 || y2 <= y1) {
    return null
  }
  return [x1, y1, x2, y2]
}

/**
 * Computes a padded crop window (default 12%, within 10-15% spec) around [x1, y1, x2, y2]
 * clamped to [0, 1], plus the inner tile highlight rectangle percentages inside the crop.
 */
export function computePaddedCropBox(
  bbox: readonly number[] | null | undefined,
  paddingRatio = 0.12
): PaddedCropBox | null {
  const valid = parseEvidenceBbox(bbox)
  if (!valid) {
    return null
  }
  const [x1, y1, x2, y2] = valid
  const bw = x2 - x1
  const bh = y2 - y1
  const padX = bw * paddingRatio
  const padY = bh * paddingRatio

  const cx1 = Math.max(0, x1 - padX)
  const cy1 = Math.max(0, y1 - padY)
  const cx2 = Math.min(1, x2 + padX)
  const cy2 = Math.min(1, y2 + padY)
  const cw = cx2 - cx1
  const ch = cy2 - cy1

  if (cw <= 0 || ch <= 0) {
    return null
  }

  return {
    crop: [cx1, cy1, cx2, cy2],
    innerPct: {
      left: ((x1 - cx1) / cw) * 100,
      top: ((y1 - cy1) / ch) * 100,
      width: (bw / cw) * 100,
      height: (bh / ch) * 100,
    },
  }
}

export interface BrochureCropPreviewProps {
  imageUrl: string | null | undefined
  bbox: readonly number[] | null | undefined
  alt: string
  paddingRatio?: number
  showHighlightFrame?: boolean
  className?: string
  testId?: string
  /** Caps the crop height; the width follows the crop's aspect ratio (centered). */
  maxHeightPx?: number
}

/**
 * Client-side zoomed crop preview around evidence.bbox on top of the existing brochure page
 * image ($0 extra R2 storage). Preserves natural aspect ratio without distortion.
 */
export function BrochureCropPreview({
  imageUrl,
  bbox,
  alt,
  paddingRatio = 0.12,
  showHighlightFrame = true,
  className,
  testId = 'brochure-crop-preview',
  maxHeightPx,
}: BrochureCropPreviewProps) {
  const [naturalAspect, setNaturalAspect] = useState<number>(0.71)
  const [failedUrl, setFailedUrl] = useState<string | null>(null)

  const padded = computePaddedCropBox(bbox, paddingRatio)
  if (!imageUrl || !padded || failedUrl === imageUrl) {
    return null
  }

  const [cx1, cy1, cx2, cy2] = padded.crop
  const cw = cx2 - cx1
  const ch = cy2 - cy1
  const cropAspectRatio = (cw * naturalAspect) / ch

  return (
    <div
      data-testid={testId}
      className={cn(
        'relative mx-auto w-full overflow-hidden rounded-lg border border-line bg-surface',
        className
      )}
      style={{
        aspectRatio: `${cropAspectRatio}`,
        ...(maxHeightPx
          ? {
              maxHeight: `${maxHeightPx}px`,
              maxWidth: `calc(${maxHeightPx}px * ${cropAspectRatio})`,
            }
          : {}),
      }}
    >
      <img
        src={imageUrl}
        alt={alt}
        loading="lazy"
        decoding="async"
        onLoad={(event) => {
          const { naturalWidth, naturalHeight } = event.currentTarget
          if (naturalWidth > 0 && naturalHeight > 0) {
            setNaturalAspect(naturalWidth / naturalHeight)
          }
        }}
        onError={() => setFailedUrl(imageUrl)}
        className="pointer-events-none absolute max-w-none select-none"
        style={{
          width: `${(1 / cw) * 100}%`,
          height: `${(1 / ch) * 100}%`,
          left: `${-(cx1 / cw) * 100}%`,
          top: `${-(cy1 / ch) * 100}%`,
        }}
      />
      {showHighlightFrame ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-sm border-2 border-berry/80 bg-berry/5"
          style={{
            left: `${padded.innerPct.left}%`,
            top: `${padded.innerPct.top}%`,
            width: `${padded.innerPct.width}%`,
            height: `${padded.innerPct.height}%`,
          }}
        />
      ) : null}
    </div>
  )
}
