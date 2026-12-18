import { Maximize2, Package } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/cn'

export type ImagePreviewFit = 'app_card' | 'full_photo'
export type BrandMatchStatus = 'matched' | 'unverified' | 'mismatch' | 'unbranded_illustrative'

export function formatBrandMatchLabel(
  status: BrandMatchStatus,
  t: (key: string) => string
): { label: string; toneClass: string } {
  switch (status) {
    case 'matched':
      return { label: t('admin.brandMatchMatched'), toneClass: 'bg-emerald-soft text-emerald-ink' }
    case 'mismatch':
      return { label: t('admin.brandMatchMismatch'), toneClass: 'bg-danger-soft text-danger' }
    case 'unbranded_illustrative':
      return { label: t('admin.brandMatchUnbranded'), toneClass: 'bg-gold-soft text-gold-ink' }
    case 'unverified':
    default:
      return { label: t('admin.brandMatchUnverified'), toneClass: 'bg-warn-soft text-warn-ink' }
  }
}

export interface AppCardPhotoSlotProps {
  url: string | null | undefined
  alt: string
  imageKind?: string | null
  fit?: ImagePreviewFit
  onInspect?: () => void
  inspectAriaLabel?: string
  className?: string
}

/**
 * Bottom-left illustrative photo disclaimer matching OfferTile's public consumer card slot.
 */
export function IllustrativePhotoBadge() {
  const { t } = useTranslation()
  return (
    <span
      data-testid="illustrative-photo-badge"
      title={t('product.illustrativePhotoBadge')}
      className="pointer-events-none absolute bottom-1.5 left-1.5 rounded-md bg-dark/80 px-1.5 py-0.5 text-[10px] font-bold text-ink-on-dark"
    >
      {t('product.illustrativePhotoShort')}
    </span>
  )
}

/**
 * App-matched 4:3 product photo preview container (`rounded-[18px]`, `bg-surface-2`,
 * default `object-cover object-top`), with optional click-to-enlarge trigger and
 * illustrative disclaimer overlay.
 */
export function AppCardPhotoSlot({
  url,
  alt,
  imageKind,
  fit = 'app_card',
  onInspect,
  inspectAriaLabel,
  className,
}: AppCardPhotoSlotProps) {
  const isIllustrative = imageKind === 'illustrative_placeholder'
  const imgClassName = cn(
    'h-full w-full',
    fit === 'app_card' ? 'object-cover object-top' : 'object-contain'
  )

  return (
    <div
      className={cn(
        'relative aspect-[4/3] overflow-hidden rounded-[18px] border border-line bg-surface-2',
        className
      )}
    >
      {url ? (
        <>
          {onInspect ? (
            <button
              type="button"
              onClick={onInspect}
              aria-label={inspectAriaLabel}
              className="group block h-full w-full min-h-[44px] min-w-[44px] cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry"
            >
              <img
                src={url}
                alt={alt}
                className={cn(
                  imgClassName,
                  'transition-transform duration-150 group-hover:scale-[1.02]'
                )}
              />
            </button>
          ) : (
            <img src={url} alt={alt} className={imgClassName} />
          )}

          {isIllustrative ? <IllustrativePhotoBadge /> : null}

          {onInspect ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute right-1.5 top-1.5 inline-flex items-center rounded-md bg-dark/80 p-1 text-ink-on-dark"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </span>
          ) : null}
        </>
      ) : (
        <span className="grid h-full w-full place-items-center text-ink-3">
          <Package className="h-8 w-8" aria-hidden="true" />
        </span>
      )}
    </div>
  )
}
