import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Check, Heart, Package, ShoppingBasket } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PublicOfferDto } from '../fixtures/catalog-fixtures'
import type { AppLocale } from '../i18n'
import { cn } from '../lib/cn'
import { ExpiryBadge } from './ExpiryBadge'
import { FACT_CHIP_CLASS } from './fact-chip'
import { PriceDisplay } from './PriceDisplay'
import { StoreBadge } from './StoreBadge'
import { useIsMember } from '../lib/member-preference'
import { useCardMode, type CardMode } from '../lib/card-mode'
import { resolveCardImage } from '../lib/card-image'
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

/** Design-system "Card Title (Brand + Product)" token: `15.5px` / `800`. Shared by
 * the image card and the compact row so the product name never changes size with
 * the card view (owner refinement 2026-12-27: the compact title was too small). */
const CARD_TITLE_CLASS =
  'line-clamp-2 text-[15.5px] font-extrabold leading-[1.18] tracking-tight text-ink'

const ADD_BUTTON_CLASS = 'inline-flex shrink-0 items-center justify-center border p-0'

/** Layout per placement. The in-flow compact-row control is a visible 44×44
 * square. The control floating over the media is a 32×32 slab so the image
 * stays visible, with a transparent `::after` keeping the hit box at 44×44
 * (owner refinement 2026-12-27: 44×44 is the target, not the visual size).
 * `::after` is positioned against the padding box: 32px − 2×1px border = 30px,
 * so the 7px inset each side gives 30 + 14 = 44px (a 6px inset gave 42px). */
const ADD_BUTTON_LAYOUT = {
  row: 'h-11 w-11 min-h-[44px] min-w-[44px] rounded-[12px]',
  floating: 'h-8 w-8 rounded-[10px] after:absolute after:-inset-[7px]',
} as const

function addButtonClassName(inShopping: boolean, layout: keyof typeof ADD_BUTTON_LAYOUT): string {
  return cn(
    ADD_BUTTON_CLASS,
    ADD_BUTTON_LAYOUT[layout],
    inShopping
      ? 'a1-berry-cta border-a1-wash-on-dark-strong text-white'
      : 'a1-card-add text-a1-espresso'
  )
}

function AddToShoppingButton({
  inShopping,
  label,
  onClick,
  layout,
  className,
}: {
  inShopping: boolean
  label: string
  onClick: () => void
  layout: keyof typeof ADD_BUTTON_LAYOUT
  className?: string
}) {
  const iconClassName = 'h-5 w-5 shrink-0'
  return (
    <button
      type="button"
      aria-pressed={inShopping}
      aria-label={label}
      onClick={onClick}
      className={cn(addButtonClassName(inShopping, layout), className)}
    >
      {inShopping ? (
        <Check className={iconClassName} aria-hidden="true" />
      ) : (
        <ShoppingBasket className={iconClassName} aria-hidden="true" />
      )}
    </button>
  )
}

function CheapestBadge({ className }: { className?: string }) {
  const { t } = useTranslation()
  return (
    <span
      className={cn(
        'rounded-full bg-emerald-soft px-1.5 py-0.5 text-xs font-bold text-emerald-ink',
        className
      )}
    >
      {t('home.cheapest')}
    </span>
  )
}

function ConditionBadges({
  showMemberTag,
  watchKeyword,
  discount,
  showCheapest,
  daysLeft,
  conditionLabel,
  className,
}: {
  showMemberTag: boolean
  watchKeyword: string | null
  discount: number | null
  showCheapest: boolean
  daysLeft: number | null
  conditionLabel: string | null
  className?: string
}) {
  const { t } = useTranslation()
  if (
    !showMemberTag &&
    !watchKeyword &&
    !discount &&
    !showCheapest &&
    daysLeft === null &&
    !conditionLabel
  ) {
    return null
  }
  // Secondary facts share the brochure card's quiet fact chip and expiry
  // badge: berry is reserved for the price (owner refinement 2026-12-27).
  // Discount leads the row (closest to the price), followed by Termurah;
  // member/favorite/condition/expiry follow after them.
  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      {discount ? (
        <span className="a1-gold-pill tabular-nums inline-flex items-center rounded-[7px] bg-gold-soft px-1.5 py-0.5 text-xs font-extrabold leading-[1.35]">
          -{discount}%
        </span>
      ) : null}
      {showCheapest ? <CheapestBadge /> : null}
      {showMemberTag ? <span className={FACT_CHIP_CLASS}>{t('home.memberTag')}</span> : null}
      {watchKeyword ? (
        <span
          data-testid="offer-watch-keyword"
          title={t('home.watchKeywordTag', { keyword: watchKeyword })}
          className={cn(FACT_CHIP_CLASS, 'min-w-0 max-w-full gap-1')}
        >
          <Heart className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="min-w-0 truncate">
            {t('home.watchKeywordTag', { keyword: watchKeyword })}
          </span>
        </span>
      ) : null}
      {conditionLabel ? <span className={FACT_CHIP_CLASS}>{conditionLabel}</span> : null}
      {daysLeft !== null ? (
        <ExpiryBadge
          daysLeft={daysLeft}
          tone="gold"
          className="shadow-[var(--a1-shadow-gold-pill)]"
        />
      ) : null}
    </div>
  )
}

/**
 * A1 “Roast & Ember” pcard (#1161): a porcelain slab with a gold hairline and
 * gold/berry media gradient (evidence tiles instead render whole with
 * `object-contain` on `bg-surface-2` and carry no evidence/illustrative badge
 * — owner refinement 2026-12-27), the store badge (retailer accent on opaque
 * porcelain, hidden while one store is enabled) top-left over the media as
 * the only media overlay, an icon-only quiet porcelain add button
 * (`.a1-card-add`, espresso `ShoppingBasket`; berry selected state with white
 * `Check` when in shopping) drawn as a 32px slab over the media inside a
 * 44×44 hit box, berry 22px price with small `.rp` prefix and ink body text.
 * Under the price, one badge row carries the secondary facts in priority
 * order: discount pill first (closest chip after the price), then the
 * Termurah pill (when the offer is cheapest across multiple enabled stores),
 * then the member tag, keyword watch, `Beli N`/member condition and short
 * expiry badge, all in the brochure card's quiet style so berry stays
 * reserved for the price (owner refinement 2026-12-27). Combined Brand +
 * Product title (clamped to two lines, size/format on its own line) and
 * approved reference struck through. Shared across all public A1 surfaces;
 * dark ink on porcelain keeps it readable on the dark canvas.
 *
 * In the compact device view (#1105) the card becomes a dense full-width list
 * row: no image block and no overlay pill, keeping the combined title,
 * descriptor, price, condition badges (including discount, Termurah and
 * expiry under the price), an in-flow icon-only 44px add button and the store
 * badge under it on the right side of the row.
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

  // Card image order: exact packshot → evidence tile → illustrative image →
  // fixture-only demo packshot → placeholder. Failed URLs fall through to the
  // next candidate; evidence.url (the full brochure page) is never used.
  const [failedImageUrls, setFailedImageUrls] = useState<ReadonlySet<string>>(() => new Set())
  const cardImage = resolveCardImage(offer, failedImageUrls)
  const imageUrl = cardImage.url
  const showImage = cardImage.kind !== 'placeholder' && imageUrl !== null
  const isEvidenceTile = showImage && cardImage.kind === 'evidence-tile'
  const markImageFailed = () => {
    if (!imageUrl) return
    setFailedImageUrls((previous) => {
      if (previous.has(imageUrl)) return previous
      const next = new Set(previous)
      next.add(imageUrl)
      return next
    })
  }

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
  const showStore = showStoreFooter && enabledPublicStoreCount >= 2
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
          {productTitle ? <strong className={CARD_TITLE_CLASS}>{productTitle}</strong> : null}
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
            showCheapest={showStore && isCheapestAcrossStores}
            daysLeft={daysLeft}
            conditionLabel={conditionLabel}
            className="mt-0.5"
          />
        </Link>

        {onToggleShopping || showStore ? (
          <div
            data-testid="offer-tile-aside"
            className="flex shrink-0 flex-col items-end gap-1 self-stretch"
          >
            {onToggleShopping ? (
              <AddToShoppingButton
                inShopping={inShopping}
                label={addButtonLabel}
                onClick={() => onToggleShopping(offer)}
                layout="row"
              />
            ) : null}
            {showStore ? (
              <StoreBadge
                retailerSlug={offer.retailerSlug}
                retailerName={offer.retailerName}
                label={offer.retailerName}
                className="mt-auto flex max-w-[96px]"
              />
            ) : null}
          </div>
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
          layout="floating"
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
            isEvidenceTile ? 'bg-surface-2' : mediaTone
          )}
        >
          {showImage && imageUrl ? (
            <img
              src={imageUrl}
              alt={formatProductTitle(offer.product)}
              loading="lazy"
              decoding="async"
              onError={markImageFailed}
              className={
                isEvidenceTile
                  ? 'h-full w-full object-contain'
                  : 'h-full w-full object-cover object-top'
              }
            />
          ) : (
            <span className="grid h-full w-full place-items-center text-ink-3">
              <Package className="h-8 w-8" aria-hidden="true" />
            </span>
          )}
          {showStore ? (
            <StoreBadge
              retailerSlug={offer.retailerSlug}
              retailerName={offer.retailerName}
              label={offer.retailerName}
              tone="overlay"
              className="absolute left-2 top-2 z-[2] max-w-[calc(100%-4rem)] shadow-[var(--a1-shadow-gold-pill)]"
            />
          ) : null}
        </div>

        <div className="flex flex-1 flex-col p-2.5 pb-[11px] text-ink">
          {productTitle ? <strong className={CARD_TITLE_CLASS}>{productTitle}</strong> : null}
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

          {/* Secondary facts sit under the price, never above the product name.
              The expiry badge and discount pill live here (owner refinement
              2026-12-27); the media carries only the store badge overlay. */}
          <ConditionBadges
            showMemberTag={showMemberTag}
            watchKeyword={matchedKeyword}
            discount={discount}
            showCheapest={showStore && isCheapestAcrossStores}
            daysLeft={daysLeft}
            conditionLabel={conditionLabel}
            className="mt-[7px]"
          />
        </div>
      </Link>
    </article>
  )
}
