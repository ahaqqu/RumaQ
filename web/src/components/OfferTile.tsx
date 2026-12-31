import { useState } from 'react'
import { SearchPreservingLink as Link } from './SearchPreservingLink'
import { Check, Package, ShoppingBasket } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PublicOfferDto } from '../fixtures/catalog-fixtures'
import type { AppLocale } from '../i18n'
import { cn } from '../lib/cn'
import { CompactOfferContent, resolveCompactOfferPricing } from './CompactOfferParts'
import { ExpiryBadge } from './ExpiryBadge'
import { FACT_CHIP_CLASS } from './fact-chip'
import { OfferConditionChips } from './OfferConditionChip'
import { PriceDisplay } from './PriceDisplay'
import {
  deriveOfferConditionChips,
  deriveOfferConditionFacts,
  type OfferConditionChip,
} from '../lib/offer-conditions'
import { StoreBadge } from './StoreBadge'
import { SwipeAction } from './SwipeAction'
import { useIsMember } from '../lib/member-preference'
import { useCardMode, type CardMode } from '../lib/card-mode'
import { useSwipeReveal } from '../lib/use-swipe-reveal'
import { resolveCardImage } from '../lib/card-image'
import { daysLeftUntil, formatProductDescriptor, formatProductTitle } from '../lib/truth-formatters'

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
  /**
   * Upcoming/withdrawn campaign offers keep their product facts on the card
   * but carry no product-detail navigation: the public product reader only
   * resolves current/ended offers, so a link would 404 (PR #1350 review A1).
   */
  productDetailLinkEnabled?: boolean
  className?: string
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
const COMPACT_SWIPE_REVEAL_WIDTH = 90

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
  discount,
  showCheapest,
  daysLeft,
  conditionChips,
  className,
}: {
  showMemberTag: boolean
  discount: number | null
  showCheapest: boolean
  daysLeft: number | null
  conditionChips: readonly OfferConditionChip[]
  className?: string
}) {
  const { t } = useTranslation()
  if (
    !showMemberTag &&
    !discount &&
    !showCheapest &&
    daysLeft === null &&
    conditionChips.length === 0
  ) {
    return null
  }
  // Secondary facts share the brochure card's quiet fact chip and expiry
  // badge: berry is reserved for the price (owner refinement 2026-12-27).
  // Discount leads the row (closest to the price), followed by Termurah;
  // member/condition/expiry follow after them.
  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)}>
      {discount ? (
        <span className="a1-gold-pill tabular-nums inline-flex items-center rounded-[7px] bg-gold-soft px-1.5 py-0.5 text-xs font-extrabold leading-[1.35]">
          -{discount}%
        </span>
      ) : null}
      {showCheapest ? <CheapestBadge /> : null}
      {showMemberTag ? <span className={FACT_CHIP_CLASS}>{t('home.memberTag')}</span> : null}
      <OfferConditionChips chips={conditionChips} />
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
 * then the member tag, condition chips (`Khusus member`, `Beli N`/`Min beli N`,
 * then `PWP` or `Maks N` — the same contract on every surface) and short expiry badge, all in the brochure
 * card's quiet style so berry stays reserved for the price (owner refinement
 * 2026-12-27). Combined Brand +
 * Product title (clamped to two lines, size/format on its own line) and
 * approved reference struck through. Shared across all public A1 surfaces;
 * dark ink on porcelain keeps it readable on the dark canvas.
 *
 * In the compact device view (#1105) the card becomes a dense full-width list
 * row following the Favorit compact row: no image block, combined title with
 * inline size/descriptor, a left fact row with the supermarket chip, expiry
 * and secondary conditions (Termurah last), and a fixed 88px right column with
 * the 18px price, struck reference and gold discount pill under the price.
 * The add-to-Shopping action is a left-swipe tray, mirroring Belanja delete.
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
  productDetailLinkEnabled = true,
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
  const compactSwipe = useSwipeReveal<HTMLElement>(COMPACT_SWIPE_REVEAL_WIDTH)
  const { amount, referenceAmount, discount, showMemberTag } = resolveCompactOfferPricing(
    offer,
    isMember
  )
  const daysLeft = daysLeftUntil(offer.validUntilInclusive, asOf)
  const productTitle = formatProductTitle(offer.product)
  const descriptor = formatProductDescriptor(
    {
      sizeLabel: offer.product.sizeLabel,
      packLabel: offer.product.packLabel,
    },
    locale
  )
  // Conditions follow the shared card contract: member-only, bundle/min-buy,
  // then PWP or Maks N. PWP offers show the compact PWP chip instead of the
  // numeric maximum; PWP detail stays on the product page.
  const conditionChips = deriveOfferConditionChips(deriveOfferConditionFacts(offer), {
    isMember,
  })
  const mediaTone = mediaToneFor(offer.offerId)
  const showStore = showStoreFooter && enabledPublicStoreCount >= 2
  const priceUnavailable = t('common.priceUnavailable')
  const addButtonLabel = inShopping ? t('truth.inShopping') : t('truth.addToShopping')

  if (isCompact) {
    const addActionLabel = inShopping ? t('truth.inShopping') : t('truth.addToShoppingShort')
    const addActionAriaLabel = inShopping ? t('truth.inShopping') : t('truth.addToShopping')
    const compactContent = (
      <CompactOfferContent
        offer={offer}
        title={productTitle ? <strong className={CARD_TITLE_CLASS}>{productTitle}</strong> : null}
        descriptor={descriptor}
        locale={locale}
        asOf={asOf}
        showStore={showStore}
        cheapestLabel={showStore && isCheapestAcrossStores ? t('home.cheapest') : null}
      />
    )
    return (
      <article
        ref={compactSwipe.rowRef}
        data-testid="offer-tile"
        data-card-mode="compact"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && compactSwipe.swipeOpen) {
            compactSwipe.closeSwipe()
          }
        }}
        className={cn(
          'relative overflow-clip rounded-[16px]',
          muted ? 'border border-line bg-surface-2' : 'a1-panel',
          className
        )}
      >
        <div
          className="flex touch-pan-y items-stretch gap-2.5 px-3 py-1.5"
          {...(onToggleShopping ? compactSwipe.handlers : {})}
        >
          {productDetailLinkEnabled ? (
            <Link
              to="/products/$productId"
              params={{ productId: offer.product.id }}
              draggable={false}
              className="flex min-w-0 flex-1 items-stretch gap-2.5 rounded-[12px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry"
            >
              {compactContent}
            </Link>
          ) : (
            <div className="flex min-w-0 flex-1 items-stretch gap-2.5 rounded-[12px]">
              {compactContent}
            </div>
          )}
        </div>

        {onToggleShopping ? (
          <SwipeAction
            revealWidth={COMPACT_SWIPE_REVEAL_WIDTH}
            reveal={compactSwipe.reveal}
            swipeOpen={compactSwipe.swipeOpen}
            dragging={compactSwipe.dragReveal !== null}
            groupLabel={t('home.cardSwipeActionsLabel')}
            label={addActionLabel}
            ariaLabel={addActionAriaLabel}
            pressed={inShopping}
            icon={
              inShopping ? (
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <ShoppingBasket className="h-4 w-4 shrink-0" aria-hidden="true" />
              )
            }
            onAction={() => {
              compactSwipe.closeSwipe()
              onToggleShopping(offer)
            }}
            onFocusOpen={() => compactSwipe.setSwipeOpen(true)}
            actionClassName={
              inShopping
                ? 'bg-emerald-soft text-emerald-ink hover:bg-emerald-soft-hover'
                : 'bg-gold-soft text-gold-ink hover:bg-gold-soft-hover'
            }
          />
        ) : null}
      </article>
    )
  }

  const cardContent = (
    <>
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
          discount={discount}
          showCheapest={showStore && isCheapestAcrossStores}
          daysLeft={daysLeft}
          conditionChips={conditionChips}
          className="mt-[7px]"
        />
      </div>
    </>
  )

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

      {productDetailLinkEnabled ? (
        <Link
          to="/products/$productId"
          params={{ productId: offer.product.id }}
          className="flex flex-1 flex-col rounded-[20px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry"
        >
          {cardContent}
        </Link>
      ) : (
        <div className="flex flex-1 flex-col rounded-[20px]">{cardContent}</div>
      )}
    </article>
  )
}
