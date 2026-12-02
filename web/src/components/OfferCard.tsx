import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Bookmark, Check, Package, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PublicOfferDto } from '../fixtures/catalog-fixtures'
import type { AppLocale } from '../i18n'
import { cn } from '../lib/cn'
import { formatPriceClaim, formatWibDateRange } from '../lib/truth-formatters'
import { ConditionBadges } from './ConditionBadges'

export interface OfferCardProps {
  offer: PublicOfferDto
  enabledPublicStoreCount?: number
  isCheapestAcrossStores?: boolean
  muted?: boolean
  inShopping?: boolean
  watched?: boolean
  onToggleShopping?: (offer: PublicOfferDto) => void
  onToggleWatch?: (offer: PublicOfferDto) => void
  className?: string
}

/**
 * Unified verified product offer card displaying brand first, canonical name,
 * explicit shelf/member prices and conditions, store claim, and >=44px action buttons.
 */
export function OfferCard({
  offer,
  enabledPublicStoreCount = 1,
  isCheapestAcrossStores = false,
  muted = false,
  inShopping = false,
  watched = false,
  onToggleShopping,
  onToggleWatch,
  className,
}: OfferCardProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'

  const primaryEvidence = offer.evidence.find((e) => e.url !== null) ?? offer.evidence[0] ?? null
  const imageUrl = primaryEvidence?.url ?? null
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null)
  const showImage = Boolean(imageUrl) && failedImageUrl !== imageUrl

  const descriptorParts = [
    offer.product.sizeLabel,
    offer.product.packLabel,
    offer.product.variant,
  ].filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
  const descriptor = descriptorParts.join(' · ')

  const storeLine = formatPriceClaim(
    enabledPublicStoreCount,
    isCheapestAcrossStores,
    offer.storeName,
    locale
  )
  const validityLine = formatWibDateRange(offer.validFrom, offer.validUntilInclusive, locale)
  const hasBrand = Boolean(offer.product.brand && offer.product.brand.trim().length > 0)
  const titleText = hasBrand ? `${offer.product.brand} ${offer.product.name}` : offer.product.name

  return (
    <article
      className={cn(
        'flex flex-col justify-between rounded-2xl border border-line-2 bg-surface p-4 shadow-xs transition-colors',
        muted && 'bg-surface-2',
        className
      )}
    >
      <div>
        <Link
          to="/products/$productId"
          params={{ productId: offer.product.id }}
          className="group block rounded-xl focus-visible:outline-2"
        >
          <div className="flex h-32 w-full items-center justify-center overflow-hidden rounded-xl bg-surface-2">
            {showImage && imageUrl ? (
              <img
                src={imageUrl}
                alt={titleText}
                loading="lazy"
                decoding="async"
                onError={() => setFailedImageUrl(imageUrl)}
                className="h-full w-full object-contain"
              />
            ) : (
              <div
                aria-label={t('common.imageUnavailable')}
                className="flex flex-col items-center justify-center gap-1.5 px-3 text-center text-ink-3"
              >
                <Package className="h-7 w-7" aria-hidden="true" />
                <span className="text-xs font-semibold">{t('common.imageUnavailable')}</span>
              </div>
            )}
          </div>

          <div className="mt-3 space-y-0.5">
            {hasBrand ? (
              <>
                <p className="line-clamp-1 text-[0.9375rem] font-extrabold tracking-tight text-ink group-hover:text-berry-deep">
                  {offer.product.brand}
                </p>
                <h3 className="line-clamp-2 text-sm font-semibold text-ink-2 group-hover:text-ink">
                  {offer.product.name}
                </h3>
              </>
            ) : (
              <h3 className="line-clamp-2 text-[0.9375rem] font-extrabold tracking-tight text-ink group-hover:text-berry-deep">
                {offer.product.name}
              </h3>
            )}
            {descriptor ? (
              <p className="line-clamp-1 text-xs font-medium text-ink-3">{descriptor}</p>
            ) : null}
          </div>
        </Link>

        <div className="mt-3">
          <ConditionBadges
            prices={offer.prices}
            memberRequired={offer.memberRequired}
            multiBuyQuantity={offer.multiBuyQuantity}
            multiBuyTotal={offer.multiBuyTotal}
            quantityLimit={offer.quantityLimit}
            referenceBasis={offer.referenceBasis}
            referenceAmount={offer.referenceAmount}
            muted={muted}
            locale={locale}
          />
        </div>
      </div>

      <div className="mt-3 border-t border-line pt-3">
        <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
          <span
            className={cn(
              'font-bold',
              enabledPublicStoreCount >= 2 && isCheapestAcrossStores
                ? 'rounded-full bg-emerald-soft px-2 py-0.5 text-emerald-ink'
                : 'text-ink-2'
            )}
          >
            {storeLine}
          </span>
          <span className="font-medium text-ink-3">{validityLine}</span>
        </div>

        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            disabled={muted || !onToggleShopping}
            onClick={() => onToggleShopping?.(offer)}
            aria-pressed={inShopping}
            className={cn(
              'inline-flex min-h-[44px] min-w-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
              inShopping
                ? 'bg-emerald text-white'
                : 'border border-line-control bg-surface text-ink hover:bg-surface-2'
            )}
          >
            {inShopping ? (
              <>
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('truth.inShopping')}</span>
              </>
            ) : (
              <>
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('truth.addToShoppingShort')}</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={!onToggleWatch}
            onClick={() => onToggleWatch?.(offer)}
            aria-pressed={watched}
            aria-label={watched ? t('truth.watchingProduct') : t('truth.watchProduct')}
            className={cn(
              'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50',
              watched
                ? 'border-gold-ink/30 bg-gold-soft text-gold-ink'
                : 'border-line-control bg-surface text-ink hover:bg-surface-2'
            )}
          >
            <Bookmark
              className={cn('h-4 w-4 shrink-0', watched && 'fill-current')}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">
              {watched ? t('truth.watchingProduct') : t('truth.watchProduct')}
            </span>
          </button>
        </div>
      </div>
    </article>
  )
}
