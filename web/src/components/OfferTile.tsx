import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Check, Package, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PublicOfferDto } from '../fixtures/catalog-fixtures'
import type { AppLocale } from '../i18n'
import { cn } from '../lib/cn'
import { ExpiryBadge } from './ExpiryBadge'
import { StoreBadge } from './StoreBadge'
import { useIsMember } from '../lib/member-preference'
import { getDemoProductImage } from '../lib/demo-product-images'
import {
  computeOfferDiscountPercent,
  daysLeftUntil,
  dedupePackLabel,
  formatIdr,
  formatPriceClaim,
  stripLeadingBrand,
  titleCaseBrand,
} from '../lib/truth-formatters'

export interface OfferTileProps {
  offer: PublicOfferDto
  /** As-of date from the API scope; keeps "days left" anchored to the data, not the clock. */
  asOf?: string | null
  enabledPublicStoreCount?: number
  isCheapestAcrossStores?: boolean
  muted?: boolean
  inShopping?: boolean
  onToggleShopping?: (offer: PublicOfferDto) => void
  className?: string
}

function resolveDisplayedPrice(
  offer: PublicOfferDto,
  isMember: boolean
): { amount: string | null; showMemberTag: boolean } {
  const shelf = offer.prices.find((price) => price.basis === 'shelf')
  const member = offer.prices.find((price) => price.basis === 'member')
  if (isMember && member) {
    return { amount: member.amount, showMemberTag: true }
  }
  return { amount: shelf?.amount ?? member?.amount ?? null, showMemberTag: false }
}

/**
 * Prototype "pcard": image + discount/days badges, brand-first title, promo price with the
 * approved reference struck through, and the store claim. Watch toggling stays available
 * inline; shopping actions live on the product and promos surfaces.
 */
export function OfferTile({
  offer,
  asOf,
  enabledPublicStoreCount = 1,
  isCheapestAcrossStores = false,
  muted = false,
  inShopping = false,
  onToggleShopping,
  className,
}: OfferTileProps) {
  const { t, i18n } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'

  const productImage = offer.product.image ?? null
  // Canonical product packshot comes from product.image; fixture builds may use demo packshots.
  // Never fall back to full brochure pages as product card thumbnails.
  const demoImage = getDemoProductImage(offer.product.id)
  const imageUrl = productImage?.url ?? demoImage ?? null
  const isIllustrative = productImage?.kind === 'illustrative_placeholder'
  const [failedImageUrl, setFailedImageUrl] = useState<string | null>(null)
  const showImage = Boolean(imageUrl) && failedImageUrl !== imageUrl

  const isMember = useIsMember()
  const { amount, showMemberTag } = resolveDisplayedPrice(offer, isMember)
  const referenceAmount =
    offer.referenceBasis && offer.referenceAmount ? offer.referenceAmount : null
  const discount =
    amount && referenceAmount ? computeOfferDiscountPercent(amount, referenceAmount) : null
  const daysLeft = daysLeftUntil(offer.validUntilInclusive, asOf)
  const hasBrand = Boolean(offer.product.brand && offer.product.brand.trim().length > 0)
  const brandLabel = titleCaseBrand(offer.product.brand)
  const displayName = stripLeadingBrand(offer.product.name, offer.product.brand)
  const descriptor = [
    offer.product.sizeLabel,
    dedupePackLabel(offer.product.sizeLabel, offer.product.packLabel),
  ]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' · ')
  const storeClaim = formatPriceClaim(
    enabledPublicStoreCount,
    isCheapestAcrossStores,
    offer.storeName,
    locale
  )
  // Member-only pricing is already covered by the inline "Member" tag; keep the
  // member note only for non-members, and always surface multi-buy conditions.
  const conditionLabel = offer.multiBuyQuantity
    ? t('home.multiBuyChip', { qty: offer.multiBuyQuantity })
    : offer.memberRequired && !isMember
      ? t('truth.memberOnly')
      : null
  const quantityLimitLabel =
    offer.quantityLimit !== null && offer.quantityLimit >= 1
      ? t('truth.quantityLimit', { limit: offer.quantityLimit, unit: 'pcs' })
      : null

  return (
    <article
      className={cn(
        'relative flex flex-col overflow-hidden rounded-[22px] border border-line bg-surface shadow-[0_6px_18px_rgba(33,28,25,0.05)]',
        muted && 'bg-surface-2',
        className
      )}
    >
      {onToggleShopping ? (
        <button
          type="button"
          aria-pressed={inShopping}
          aria-label={inShopping ? t('truth.inShopping') : t('truth.addToShoppingShort')}
          onClick={() => onToggleShopping(offer)}
          className={cn(
            'absolute right-2.5 top-2.5 z-10 grid h-11 w-11 place-items-center rounded-[12px] border shadow-[0_3px_10px_rgba(33,28,25,0.12)] transition-colors',
            inShopping
              ? 'border-berry bg-berry text-white'
              : 'border-ink/10 bg-white/95 text-ink hover:bg-surface'
          )}
        >
          {inShopping ? (
            <Check className="h-[17px] w-[17px]" aria-hidden="true" />
          ) : (
            <Plus className="h-[17px] w-[17px]" aria-hidden="true" />
          )}
        </button>
      ) : null}

      <Link
        to="/products/$productId"
        params={{ productId: offer.product.id }}
        className="flex flex-1 flex-col rounded-[22px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry"
      >
        <div className="relative aspect-[4/3] overflow-hidden bg-surface-2">
          {showImage && imageUrl ? (
            <>
              <img
                src={imageUrl}
                alt={`${offer.product.brand ?? ''} ${offer.product.name}`.trim()}
                loading="lazy"
                decoding="async"
                onError={() => setFailedImageUrl(imageUrl)}
                className="h-full w-full object-cover object-top"
              />
              {isIllustrative ? (
                <span
                  data-testid="illustrative-photo-badge"
                  title={t('product.illustrativePhotoBadge')}
                  className="absolute bottom-1.5 left-1.5 rounded-md bg-dark/80 px-1.5 py-0.5 text-[10px] font-bold text-ink-on-dark"
                >
                  {t('product.illustrativePhotoShort')}
                </span>
              ) : null}
            </>
          ) : (
            <span className="grid h-full w-full place-items-center text-ink-3">
              <Package className="h-8 w-8" aria-hidden="true" />
            </span>
          )}
        </div>

        <div className="flex flex-1 flex-col p-3">
          {hasBrand ? (
            <strong className="block truncate text-[15.5px] font-extrabold leading-[1.18] tracking-tight text-ink">
              {brandLabel}
            </strong>
          ) : null}
          <span className="mt-1 line-clamp-2 text-xs font-semibold text-ink-2">{displayName}</span>
          {descriptor ? (
            <span className="mt-0.5 block text-xs font-medium text-ink-3">{descriptor}</span>
          ) : null}

          <div className="mt-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <strong className="tabular-nums whitespace-nowrap text-[22px] font-extrabold leading-none tracking-tight text-berry-deep">
              {amount ? `Rp ${formatIdr(amount, locale)}` : t('common.priceUnavailable')}
            </strong>
            {amount && referenceAmount ? (
              <s className="tabular-nums whitespace-nowrap text-xs font-semibold text-ink-3">
                Rp {formatIdr(referenceAmount, locale)}
              </s>
            ) : null}
          </div>

          {/* Secondary facts sit under the price, never above the product name. */}
          {showMemberTag || discount || daysLeft !== null ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {showMemberTag ? (
                <span className="rounded-md bg-berry-soft px-1.5 py-0.5 text-[10px] font-extrabold text-berry-deep">
                  {t('home.memberTag')}
                </span>
              ) : null}
              {discount ? (
                <span className="tabular-nums rounded-md bg-gold-soft px-1.5 py-0.5 text-[10px] font-extrabold text-gold-ink">
                  -{discount}%
                </span>
              ) : null}
              {daysLeft !== null ? <ExpiryBadge daysLeft={daysLeft} /> : null}
            </div>
          ) : null}

          {conditionLabel ? (
            <span className="mt-1.5 line-clamp-1 text-[10.5px] font-bold text-gold-ink">
              {conditionLabel}
            </span>
          ) : null}

          {quantityLimitLabel ? (
            <span className="mt-1.5 w-fit rounded-md bg-warn-soft px-1.5 py-0.5 text-[10px] font-bold text-warn-ink">
              {quantityLimitLabel}
            </span>
          ) : null}

          {offer.pwpMinSpendIdr !== null ? (
            <span
              data-testid="pwp-badge"
              className="mt-1.5 inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-md bg-berry-soft px-1.5 py-0.5 text-[10px] font-bold text-berry-deep"
            >
              <span>{t('truth.pwpBadge')}</span>
              {offer.pwpMinSpendIdr > 0 ? (
                <span className="font-semibold">
                  {` · ${t('truth.pwpMinSpend', { amount: `Rp ${formatIdr(offer.pwpMinSpendIdr, locale)}` })}`}
                </span>
              ) : null}
            </span>
          ) : null}

          <div className="mt-auto pt-3">
            <StoreBadge
              retailerSlug={offer.retailerSlug}
              retailerName={offer.retailerName}
              label={storeClaim}
              className="flex"
            />
          </div>
        </div>
      </Link>
    </article>
  )
}
