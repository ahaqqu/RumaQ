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
import { useCardMode, type CardMode } from '../lib/card-mode'
import { getDemoProductImage } from '../lib/demo-product-images'
import {
  computeOfferDiscountPercent,
  daysLeftUntil,
  formatIdr,
  formatProductDescriptor,
  formatProductTitle,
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
  /** Hide the per-card store footer when the surrounding surface already names the store. */
  showStoreFooter?: boolean
  /** Override the device card view (defaults to the useCardMode() preference, #1105). */
  cardMode?: CardMode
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
 * Prototype "pcard": image + discount/days badges, one combined Brand + Product title
 * (clamped to two lines, size/format on its own line), promo price with the approved
 * reference struck through, and the store footer (retailer short name + Termurah, hidden
 * while one store is enabled). A labelled 44px add-to-Belanja pill overlays the image
 * top-right (#1040): plus + "Belanja" idle, check + "Di Belanja" pressed, with the
 * accessible name "Tambah ke Belanja" / "Di Belanja" matching the product page (#1003).
 *
 * In the compact device view (#1105) the card becomes a dense full-width list row: no
 * image block, no illustrative badge and no overlay pill, keeping the combined title,
 * descriptor, price, condition badges, store footer and an in-flow labelled 44px add
 * button beside the text column.
 */
export function OfferTile({
  offer,
  asOf,
  enabledPublicStoreCount = 1,
  isCheapestAcrossStores = false,
  muted = false,
  inShopping = false,
  onToggleShopping,
  showStoreFooter = true,
  cardMode,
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
  const preferenceCardMode = useCardMode()
  const isCompact = (cardMode ?? preferenceCardMode) === 'compact'
  const { amount, showMemberTag } = resolveDisplayedPrice(offer, isMember)
  const referenceAmount =
    offer.referenceBasis && offer.referenceAmount ? offer.referenceAmount : null
  const discount =
    amount && referenceAmount ? computeOfferDiscountPercent(amount, referenceAmount) : null
  const daysLeft = daysLeftUntil(offer.validUntilInclusive, asOf)
  const productTitle = formatProductTitle(offer.product)
  const descriptor = formatProductDescriptor({
    sizeLabel: offer.product.sizeLabel,
    packLabel: offer.product.packLabel,
  })
  // Member-only pricing is already covered by the inline "Member" tag; keep the
  // member note only for non-members, and always surface multi-buy conditions.
  // Quantity-limit and PWP detail stay on the product page (ConditionBadges).
  const conditionLabel = offer.multiBuyQuantity
    ? t('home.multiBuyChip', { qty: offer.multiBuyQuantity })
    : offer.memberRequired && !isMember
      ? t('truth.memberOnly')
      : null

  if (isCompact) {
    return (
      <article
        data-testid="offer-tile"
        data-card-mode="compact"
        className={cn(
          'relative flex items-start gap-2 overflow-hidden rounded-[16px] border border-line bg-surface px-3 py-1 shadow-[0_2px_8px_rgba(33,28,25,0.04)]',
          muted && 'bg-surface-2',
          className
        )}
      >
        <Link
          to="/products/$productId"
          params={{ productId: offer.product.id }}
          className="flex min-w-0 flex-1 flex-col rounded-[12px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry"
        >
          {productTitle ? (
            <strong className="line-clamp-2 text-sm font-extrabold leading-[1.12] tracking-tight text-ink">
              {productTitle}
            </strong>
          ) : null}
          {descriptor ? (
            <span className="block break-words text-xs font-medium leading-none text-ink-3">
              {descriptor}
            </span>
          ) : null}

          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            <strong className="tabular-nums whitespace-nowrap text-[22px] font-extrabold leading-none tracking-tight text-berry-deep">
              {amount ? `Rp ${formatIdr(amount, locale)}` : t('common.priceUnavailable')}
            </strong>
            {amount && referenceAmount ? (
              <s className="tabular-nums whitespace-nowrap text-xs font-semibold text-ink-3">
                Rp {formatIdr(referenceAmount, locale)}
              </s>
            ) : null}
          </div>

          {showMemberTag || discount || daysLeft !== null ? (
            <div className="mt-0.5 flex flex-wrap items-center gap-1">
              {showMemberTag ? (
                <span className="rounded-md bg-berry-soft px-1.5 py-0.5 text-xs font-extrabold text-berry-deep">
                  {t('home.memberTag')}
                </span>
              ) : null}
              {discount ? (
                <span className="tabular-nums rounded-md bg-gold-soft px-1.5 py-0.5 text-xs font-extrabold text-gold-ink">
                  -{discount}%
                </span>
              ) : null}
              {daysLeft !== null ? <ExpiryBadge daysLeft={daysLeft} /> : null}
            </div>
          ) : null}

          {conditionLabel ? (
            <span className="mt-0.5 text-xs font-bold leading-none text-gold-ink">
              {conditionLabel}
            </span>
          ) : null}

          {showStoreFooter && enabledPublicStoreCount >= 2 ? (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
              <StoreBadge
                retailerSlug={offer.retailerSlug}
                retailerName={offer.retailerName}
                label={offer.retailerName}
                className="flex"
              />
              {isCheapestAcrossStores ? (
                <span className="rounded-full bg-emerald-soft px-2 py-0.5 text-xs font-bold text-emerald-ink">
                  {t('home.cheapest')}
                </span>
              ) : null}
            </div>
          ) : null}
        </Link>

        {onToggleShopping ? (
          <button
            type="button"
            aria-pressed={inShopping}
            aria-label={inShopping ? t('truth.inShopping') : t('truth.addToShopping')}
            onClick={() => onToggleShopping(offer)}
            className={cn(
              'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-[13px] border px-2 text-xs font-bold transition-colors',
              inShopping
                ? 'border-berry bg-berry text-white'
                : 'border-ink/10 bg-white/95 text-ink hover:bg-surface'
            )}
          >
            {inShopping ? (
              <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{inShopping ? t('truth.inShopping') : t('truth.addToShoppingShort')}</span>
          </button>
        ) : null}
      </article>
    )
  }

  return (
    <article
      data-testid="offer-tile"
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
          aria-label={inShopping ? t('truth.inShopping') : t('truth.addToShopping')}
          onClick={() => onToggleShopping(offer)}
          className={cn(
            'absolute right-2.5 top-2.5 z-10 inline-flex h-11 min-w-[44px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[13px] border px-2.5 text-xs font-bold shadow-[0_3px_10px_rgba(33,28,25,0.12)] transition-colors',
            inShopping
              ? 'border-berry bg-berry text-white'
              : 'border-ink/10 bg-white/95 text-ink hover:bg-surface'
          )}
        >
          {inShopping ? (
            <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{inShopping ? t('truth.inShopping') : t('truth.addToShoppingShort')}</span>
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
                alt={formatProductTitle(offer.product)}
                loading="lazy"
                decoding="async"
                onError={() => setFailedImageUrl(imageUrl)}
                className="h-full w-full object-cover object-top"
              />
              {isIllustrative ? (
                <span
                  data-testid="illustrative-photo-badge"
                  title={t('product.illustrativePhotoBadge')}
                  className="absolute bottom-1.5 left-1.5 rounded-md bg-dark/80 px-1.5 py-0.5 text-xs font-bold text-ink-on-dark"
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
          {productTitle ? (
            <strong className="line-clamp-2 text-[15.5px] font-extrabold leading-[1.18] tracking-tight text-ink">
              {productTitle}
            </strong>
          ) : null}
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
                <span className="rounded-md bg-berry-soft px-1.5 py-0.5 text-xs font-extrabold text-berry-deep">
                  {t('home.memberTag')}
                </span>
              ) : null}
              {discount ? (
                <span className="tabular-nums rounded-md bg-gold-soft px-1.5 py-0.5 text-xs font-extrabold text-gold-ink">
                  -{discount}%
                </span>
              ) : null}
              {daysLeft !== null ? <ExpiryBadge daysLeft={daysLeft} /> : null}
            </div>
          ) : null}

          {conditionLabel ? (
            <span className="mt-1.5 text-xs font-bold text-gold-ink">{conditionLabel}</span>
          ) : null}

          {/* Store footer: retailer short name + Termurah; hidden while one store is enabled. */}
          {showStoreFooter && enabledPublicStoreCount >= 2 ? (
            <div className="mt-auto flex flex-wrap items-center justify-between gap-1.5 pt-3">
              <StoreBadge
                retailerSlug={offer.retailerSlug}
                retailerName={offer.retailerName}
                label={offer.retailerName}
                className="flex"
              />
              {isCheapestAcrossStores ? (
                <span className="rounded-full bg-emerald-soft px-2 py-0.5 text-xs font-bold text-emerald-ink">
                  {t('home.cheapest')}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </Link>
    </article>
  )
}
