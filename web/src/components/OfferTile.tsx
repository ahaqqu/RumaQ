import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Check, Package, ShoppingBasket, Tag } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PublicOfferDto } from '../fixtures/catalog-fixtures'
import type { AppLocale } from '../i18n'
import { cn } from '../lib/cn'
import { ExpiryBadge } from './ExpiryBadge'
import { PriceDisplay } from './PriceDisplay'
import { StoreBadge } from './StoreBadge'
import { useIsMember } from '../lib/member-preference'
import { useCardMode, type CardMode } from '../lib/card-mode'
import { getDemoProductImage } from '../lib/demo-product-images'
import {
  computeOfferDiscountPercent,
  daysLeftUntil,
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
  /** Keyword watch that surfaced this offer on Home; rendered as a compact badge. */
  watchKeyword?: string | null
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
 * Deterministic gold/berry media gradient per offer (A1 mockup alternates both
 * across a rail). Derived from the offer id so SSR and hydration pick the
 * same tone without passing an index down.
 */
function mediaToneFor(offerId: string): 'a1-media-gold' | 'a1-media-berry' {
  let parity = 0
  for (let index = 0; index < offerId.length; index += 1) {
    parity = (parity + offerId.charCodeAt(index)) % 2
  }
  return parity === 0 ? 'a1-media-gold' : 'a1-media-berry'
}

const ADD_BUTTON_CLASS =
  'inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[12px] border p-0 transition-colors'

function addButtonClassName(inShopping: boolean): string {
  return cn(
    ADD_BUTTON_CLASS,
    inShopping
      ? 'border-a1-wash-on-dark-strong bg-berry bg-[image:var(--a1-berry-cta)] text-white'
      : 'border-a1-gold-line-mid bg-a1-espresso text-a1-cream shadow-[var(--a1-shadow-add)] hover:bg-a1-espresso-2'
  )
}

function AddToShoppingButton({
  inShopping,
  label,
  onClick,
  className,
}: {
  inShopping: boolean
  label: string
  onClick: () => void
  className?: string
}) {
  const iconClassName = cn('h-5 w-5 shrink-0', inShopping ? 'text-a1-gold-hi' : 'text-gold')
  return (
    <button
      type="button"
      aria-pressed={inShopping}
      aria-label={label}
      onClick={onClick}
      className={cn(addButtonClassName(inShopping), className)}
    >
      {inShopping ? (
        <Check className={iconClassName} aria-hidden="true" />
      ) : (
        <ShoppingBasket className={iconClassName} aria-hidden="true" />
      )}
    </button>
  )
}

function ConditionBadges({
  showMemberTag,
  watchKeyword,
  discount,
  daysLeft,
  conditionLabel,
  isMemberCondition,
  className,
}: {
  showMemberTag: boolean
  watchKeyword: string | null
  discount: number | null
  daysLeft: number | null
  conditionLabel: string | null
  isMemberCondition: boolean
  className?: string
}) {
  const { t } = useTranslation()
  if (!showMemberTag && !watchKeyword && !discount && daysLeft === null && !conditionLabel) {
    return null
  }
  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      {showMemberTag ? (
        <span className="inline-flex items-center rounded-[7px] bg-berry-soft px-1.5 py-0.5 text-xs font-extrabold leading-[1.35] text-berry-deep">
          {t('home.memberTag')}
        </span>
      ) : null}
      {watchKeyword ? (
        <span
          data-testid="offer-watch-keyword"
          title={t('home.watchKeywordTag', { keyword: watchKeyword })}
          className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-[7px] bg-berry-soft px-1.5 py-0.5 text-xs font-extrabold leading-[1.35] text-berry-deep"
        >
          <Tag className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate">
            {t('home.watchKeywordTag', { keyword: watchKeyword })}
          </span>
        </span>
      ) : null}
      {discount ? (
        <span className="a1-gold-pill tabular-nums inline-flex items-center rounded-[7px] bg-gold-soft px-1.5 py-0.5 text-xs font-extrabold leading-[1.35]">
          -{discount}%
        </span>
      ) : null}
      {conditionLabel ? (
        <span
          className={cn(
            'inline-flex items-center rounded-[7px] px-1.5 py-0.5 text-xs font-extrabold leading-[1.35]',
            isMemberCondition ? 'bg-berry-soft text-berry-deep' : 'bg-gold-soft text-gold-ink'
          )}
        >
          {conditionLabel}
        </span>
      ) : null}
      {daysLeft !== null ? <ExpiryBadge daysLeft={daysLeft} /> : null}
    </div>
  )
}

/**
 * A1 “Roast & Ember” pcard (#1161): a porcelain slab with a gold hairline and
 * gold/berry media gradient, gold discount pill top-left, illustrative badge
 * bottom-left, icon-only 44px espresso add button (gold `ShoppingBasket`; berry
 * gradient + `a1-gold-hi` `Check` when pressed), berry 22px price with small
 * `.rp` prefix, mild warm-neutral `ExpiryBadge` and ink body text. Combined
 * Brand + Product title (clamped to two lines, size/format on its own line),
 * approved reference struck through, and the store footer (retailer short name
 * + Termurah, hidden while one store is enabled). Shared with still-light
 * surfaces; dark ink on porcelain keeps it readable until waves 2-4 restyle
 * them.
 *
 * In the compact device view (#1105) the card becomes a dense full-width list
 * row: no image block, no illustrative badge and no overlay pill, keeping the
 * combined title, descriptor, price, condition badges, store footer and an
 * in-flow icon-only 44px add button beside the text column.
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
  watchKeyword = null,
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
  const isMemberCondition = !offer.multiBuyQuantity && offer.memberRequired && !isMember
  const conditionLabel = offer.multiBuyQuantity
    ? t('home.multiBuyChip', { qty: offer.multiBuyQuantity })
    : isMemberCondition
      ? t('truth.memberOnly')
      : null
  const mediaTone = mediaToneFor(offer.offerId)
  const matchedKeyword = watchKeyword?.trim() ? watchKeyword.trim() : null
  const priceUnavailable = t('common.priceUnavailable')
  const addButtonLabel = inShopping ? t('truth.inShopping') : t('truth.addToShopping')

  if (isCompact) {
    return (
      <article
        data-testid="offer-tile"
        data-card-mode="compact"
        className={cn(
          'relative flex items-start gap-2 overflow-hidden rounded-[16px] px-3 py-1',
          muted ? 'border border-line bg-surface-2' : 'a1-panel',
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
            {amount ? (
              <PriceDisplay amount={amount} locale={locale} size="lg" />
            ) : (
              <span className="text-sm font-semibold text-ink-2">{priceUnavailable}</span>
            )}
            {amount && referenceAmount ? (
              <PriceDisplay amount={referenceAmount} locale={locale} strikethrough />
            ) : null}
          </div>

          <ConditionBadges
            showMemberTag={showMemberTag}
            watchKeyword={matchedKeyword}
            discount={discount}
            daysLeft={daysLeft}
            conditionLabel={conditionLabel}
            isMemberCondition={isMemberCondition}
            className="mt-0.5"
          />

          {showStoreFooter && enabledPublicStoreCount >= 2 ? (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-1.5">
              <StoreBadge
                retailerSlug={offer.retailerSlug}
                retailerName={offer.retailerName}
                label={offer.retailerName}
                className="flex"
              />
              {isCheapestAcrossStores ? (
                <span className="rounded-full bg-emerald-soft px-1.5 py-0.5 text-xs font-bold text-emerald-ink">
                  {t('home.cheapest')}
                </span>
              ) : null}
            </div>
          ) : null}
        </Link>

        {onToggleShopping ? (
          <AddToShoppingButton
            inShopping={inShopping}
            label={addButtonLabel}
            onClick={() => onToggleShopping(offer)}
          />
        ) : null}
      </article>
    )
  }

  return (
    <article
      data-testid="offer-tile"
      className={cn(
        'relative flex flex-col overflow-hidden rounded-[20px]',
        muted ? 'border border-line bg-surface-2' : 'a1-card',
        className
      )}
    >
      {onToggleShopping ? (
        <AddToShoppingButton
          inShopping={inShopping}
          label={addButtonLabel}
          onClick={() => onToggleShopping(offer)}
          className="absolute right-2 top-2 z-10"
        />
      ) : null}

      <Link
        to="/products/$productId"
        params={{ productId: offer.product.id }}
        className="flex flex-1 flex-col rounded-[20px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry"
      >
        <div
          className={cn(
            'relative flex aspect-[4/3] items-center justify-center overflow-hidden',
            mediaTone
          )}
        >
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
                  className="absolute bottom-2 left-2 rounded-md bg-dark/80 px-1.5 py-0.5 text-xs font-bold text-ink-on-dark"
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
          {discount ? (
            <span className="a1-gold-pill tabular-nums absolute left-2 top-2 z-[2] inline-flex items-center rounded-[9px] bg-gold-soft px-2 py-[3px] text-xs font-extrabold leading-[1.25] tracking-[0.01em]">
              -{discount}%
            </span>
          ) : null}
        </div>

        <div className="flex flex-1 flex-col p-2.5 pb-[11px] text-ink">
          {productTitle ? (
            <strong className="line-clamp-2 text-[15.5px] font-extrabold leading-[1.18] tracking-tight text-ink">
              {productTitle}
            </strong>
          ) : null}
          {descriptor ? (
            <span className="mt-0.5 block break-words text-xs font-semibold leading-[1.3] text-ink-3">
              {descriptor}
            </span>
          ) : null}

          <div className="mt-[7px] flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
            {amount ? (
              <PriceDisplay amount={amount} locale={locale} size="lg" />
            ) : (
              <span className="text-sm font-semibold text-ink-2">{priceUnavailable}</span>
            )}
            {amount && referenceAmount ? (
              <PriceDisplay amount={referenceAmount} locale={locale} strikethrough />
            ) : null}
          </div>

          {/* Secondary facts sit under the price, never above the product name. */}
          <ConditionBadges
            showMemberTag={showMemberTag}
            watchKeyword={matchedKeyword}
            discount={null}
            daysLeft={daysLeft}
            conditionLabel={conditionLabel}
            isMemberCondition={isMemberCondition}
            className="mt-[7px]"
          />

          {/* Store footer: retailer short name + Termurah; hidden while one store is enabled. */}
          {showStoreFooter && enabledPublicStoreCount >= 2 ? (
            <div className="mt-auto flex flex-wrap items-center justify-between gap-1 pt-2">
              <StoreBadge
                retailerSlug={offer.retailerSlug}
                retailerName={offer.retailerName}
                label={offer.retailerName}
                className="flex"
              />
              {isCheapestAcrossStores ? (
                <span className="rounded-full bg-emerald-soft px-1.5 py-0.5 text-xs font-bold text-emerald-ink">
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
