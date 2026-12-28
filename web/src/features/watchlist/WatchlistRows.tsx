import { Link } from '@tanstack/react-router'
import { ChevronRight, LoaderCircle, Search, WifiOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ExpiryBadge } from '../../components/ExpiryBadge'
import { PriceDisplay } from '../../components/PriceDisplay'
import { StoreBadge } from '../../components/StoreBadge'
import { SwipeDeleteAction } from '../../components/SwipeDeleteAction'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import {
  computeOfferDiscountPercent,
  daysLeftUntil,
  formatProductDescriptor,
  formatProductTitle,
} from '../../lib/truth-formatters'
import { useSwipeReveal } from '../../lib/use-swipe-reveal'
import type { WatchContentState } from './watch-offer-preview'

const DEFAULT_WATCH_SWIPE_REVEAL_WIDTH = 90
// Home/Belanja Card Title token: 15.5px / 800, tight line-height.
const WATCH_TITLE_CLASS = 'text-[15.5px] font-extrabold leading-[1.18] tracking-tight text-ink'
// Keep the supermarket chip short: long branch/store labels stop at 10 chars
// plus an ellipsis (owner refinement 2026-12-28).
const STORE_CHIP_MAX_CHARS = 10

function truncateStoreChipLabel(name: string): string {
  const trimmed = name.trim()
  if (trimmed.length <= STORE_CHIP_MAX_CHARS) {
    return trimmed
  }
  return `${trimmed.slice(0, STORE_CHIP_MAX_CHARS).trimEnd()}…`
}

export interface ProductWatchContent {
  title: string
  subtitle?: string | null
  productId: string | null
  offers: PublicOfferDto[]
  state: WatchContentState
  deleteLabel: string
}

export interface KeywordWatchContent {
  keyword: string
  offers: PublicOfferDto[]
  /** Resolved match count; null hides the pill (still loading or unreachable). */
  matchCount: number | null
  state: WatchContentState
  deleteLabel: string
}

/** Cheapest offer for a watched product; product watches show this summary instead of a list. */
function resolveBestOffer(offers: PublicOfferDto[]): PublicOfferDto | null {
  return offers.reduce<PublicOfferDto | null>((current, offer) => {
    const amount = Number(offer.prices[0]?.amount ?? Number.NaN)
    if (!Number.isFinite(amount)) return current
    const currentAmount = current
      ? Number(current.prices[0]?.amount ?? Number.NaN)
      : Number.POSITIVE_INFINITY
    return Number.isFinite(currentAmount) && currentAmount <= amount ? current : offer
  }, null)
}

/** Home/Belanja-aligned meta row: supermarket chip, expiry, then the multi-store Termurah chip last. */
function WatchOfferFacts({ offer, offers }: { offer: PublicOfferDto; offers: PublicOfferDto[] }) {
  const { t } = useTranslation()
  const daysLeft = daysLeftUntil(offer.validUntilInclusive, null)
  const storeCount = new Set(offers.map((entry) => entry.storeSourceId)).size

  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
      <StoreBadge
        tone="a1"
        retailerSlug={offer.retailerSlug}
        retailerName={offer.retailerName}
        label={truncateStoreChipLabel(offer.storeName)}
        className="max-w-full gap-1 px-1.5 py-0.5"
      />
      {daysLeft !== null ? (
        <ExpiryBadge
          daysLeft={daysLeft}
          tone="gold"
          className="gap-0.5 px-1 shadow-[var(--a1-shadow-gold-pill)]"
        />
      ) : null}
      {storeCount > 1 ? (
        <span className="rounded-full bg-emerald-soft px-1.5 py-0.5 text-xs font-bold text-emerald-ink">
          {t('watchlist.cheapestFromStores', { count: storeCount })}
        </span>
      ) : null}
    </div>
  )
}

const WATCH_ASIDE_CLASS = 'flex w-[88px] shrink-0 flex-col items-end gap-1 self-stretch text-right'

/**
 * Compact right-hand aside: price, struck reference and the gold discount pill
 * grouped directly beneath it (owner refinement 2026-12-29: discount stays close
 * to the price instead of floating to the bottom). The fixed 88px width gives
 * the product title more room; the price drops to 18px so even `Rp 250.000`
 * fits comfortably.
 */
function WatchOfferAside({ offer, locale }: { offer: PublicOfferDto; locale: AppLocale }) {
  const amount = offer.prices[0]?.amount ?? null
  const referenceAmount =
    offer.referenceBasis && offer.referenceAmount ? offer.referenceAmount : null
  const discount =
    amount && referenceAmount ? computeOfferDiscountPercent(amount, referenceAmount) : null

  return (
    <div className={WATCH_ASIDE_CLASS}>
      <div className="flex flex-col items-end gap-0.5 pt-0.5">
        <PriceDisplay
          amount={amount}
          locale={locale}
          size="md"
          className="text-lg font-extrabold leading-none text-berry-deep"
        />
        {amount && referenceAmount ? (
          <PriceDisplay amount={referenceAmount} locale={locale} strikethrough />
        ) : null}
      </div>
      {discount ? (
        <span className="a1-gold-pill tabular-nums inline-flex items-center rounded-[7px] bg-gold-soft px-1.5 py-0.5 text-xs font-extrabold leading-[1.35]">
          -{discount}%
        </span>
      ) : null}
    </div>
  )
}

function WatchStatusLine({ state }: { state: WatchContentState }) {
  const { t } = useTranslation()
  if (state === 'offline') {
    return (
      <p className="flex items-start gap-1.5 text-xs font-semibold text-warn-ink">
        <WifiOff className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{t('watchlist.offlineMatchesNotice')}</span>
      </p>
    )
  }
  if (state === 'loading') {
    return (
      <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-2">
        <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
        <span>{t('states.loading.label')}</span>
      </p>
    )
  }
  if (state === 'error') {
    return (
      <p className="flex items-start gap-1.5 text-xs font-semibold text-danger">
        <WifiOff className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{t('states.error5xx.title')}</span>
      </p>
    )
  }
  return null
}

export function ProductWatchRow({
  content,
  locale,
  onDelete,
}: {
  content: ProductWatchContent
  locale: AppLocale
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const swipe = useSwipeReveal(DEFAULT_WATCH_SWIPE_REVEAL_WIDTH)
  const best = resolveBestOffer(content.offers)

  return (
    <li
      ref={swipe.rowRef}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && swipe.swipeOpen) {
          swipe.closeSwipe()
        }
      }}
      className="relative overflow-clip"
    >
      <article className="text-ink">
        <div className="flex touch-pan-y items-stretch gap-2.5 py-1.5" {...swipe.handlers}>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className={WATCH_TITLE_CLASS}>
              {content.productId ? (
                <Link
                  to="/products/$productId"
                  params={{ productId: content.productId }}
                  className="relative inline text-left hover:text-berry-deep after:absolute after:-inset-x-1 after:-inset-y-[13px] after:content-[''] focus-visible:outline-2 focus-visible:outline-berry"
                >
                  <span className="break-words">{content.title}</span>
                </Link>
              ) : (
                <span className="break-words">{content.title}</span>
              )}
              {content.subtitle ? (
                <span className="ml-1.5 whitespace-nowrap text-xs font-medium text-ink-3">
                  {content.subtitle}
                </span>
              ) : null}
            </div>

            <div className="mt-auto">
              {content.state !== 'ok' ? (
                <WatchStatusLine state={content.state} />
              ) : best ? (
                <WatchOfferFacts offer={best} offers={content.offers} />
              ) : (
                <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-3">
                  <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t('watchlist.noMatchesInRegion')}</span>
                </p>
              )}
            </div>
          </div>

          {content.state === 'ok' && best ? <WatchOfferAside offer={best} locale={locale} /> : null}
        </div>
      </article>

      <SwipeDeleteAction
        revealWidth={DEFAULT_WATCH_SWIPE_REVEAL_WIDTH}
        reveal={swipe.reveal}
        swipeOpen={swipe.swipeOpen}
        dragging={swipe.dragReveal !== null}
        groupLabel={t('watchlist.swipeActionsLabel')}
        deleteLabel={content.deleteLabel}
        onDelete={() => {
          swipe.closeSwipe()
          onDelete()
        }}
        onFocusOpen={() => swipe.setSwipeOpen(true)}
      />
    </li>
  )
}

export function KeywordWatchRow({
  content,
  locale,
  onDelete,
}: {
  content: KeywordWatchContent
  locale: AppLocale
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const swipe = useSwipeReveal(DEFAULT_WATCH_SWIPE_REVEAL_WIDTH)

  return (
    <li
      ref={swipe.rowRef}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && swipe.swipeOpen) {
          swipe.closeSwipe()
        }
      }}
      className="relative overflow-clip"
    >
      <article className="text-ink">
        <div className="touch-pan-y" {...swipe.handlers}>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1.5">
            <h3 className={cn('min-w-0 flex-1 truncate', WATCH_TITLE_CLASS, 'text-berry-deep')}>
              {content.keyword}
            </h3>
            {content.matchCount !== null ? (
              content.matchCount > 0 ? (
                <Link
                  to="/promos"
                  search={{ q: content.keyword }}
                  className="relative inline-flex w-fit shrink-0 items-center gap-1 rounded-full border border-emerald-ink/20 bg-emerald-soft px-2 py-0.5 text-xs font-bold text-emerald-ink transition-colors after:absolute after:inset-x-0 after:-inset-y-3 after:content-[''] hover:border-berry/30 hover:bg-berry-soft hover:text-berry-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry"
                >
                  <span className="tabular-nums whitespace-nowrap">
                    {t('watchlist.matchesCount', { count: content.matchCount })}
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </Link>
              ) : (
                <span className="inline-flex w-fit shrink-0 items-center rounded-full bg-surface-2 px-2 py-0.5 text-xs font-bold tabular-nums text-ink-3">
                  {t('watchlist.zeroKeywordMatches')}
                </span>
              )
            ) : null}
          </div>

          {content.state !== 'ok' ? (
            <div className="pb-1">
              <WatchStatusLine state={content.state} />
            </div>
          ) : content.offers.length > 0 ? (
            <div className="border-t border-a1-gold-line-soft">
              <div className="divide-y divide-a1-gold-line-soft/70">
                {content.offers.slice(0, 3).map((offer) => (
                  <WatchOfferRow key={offer.offerId} offer={offer} locale={locale} />
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </article>

      <SwipeDeleteAction
        revealWidth={DEFAULT_WATCH_SWIPE_REVEAL_WIDTH}
        reveal={swipe.reveal}
        swipeOpen={swipe.swipeOpen}
        dragging={swipe.dragReveal !== null}
        groupLabel={t('watchlist.swipeActionsLabel')}
        deleteLabel={content.deleteLabel}
        onDelete={() => {
          swipe.closeSwipe()
          onDelete()
        }}
        onFocusOpen={() => swipe.setSwipeOpen(true)}
      />
    </li>
  )
}

/** Matched-offer preview inside a keyword watch row, using Home/Belanja card tokens. */
function WatchOfferRow({ offer, locale }: { offer: PublicOfferDto; locale: AppLocale }) {
  const title = formatProductTitle(offer.product)
  const descriptor = formatProductDescriptor({
    sizeLabel: offer.product.sizeLabel,
    packLabel: offer.product.packLabel,
  })

  return (
    <Link
      to="/products/$productId"
      params={{ productId: offer.product.id }}
      className="flex min-h-[44px] items-stretch gap-2.5 py-1.5 transition-colors hover:bg-surface-2/70 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-berry"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className={WATCH_TITLE_CLASS}>
          <span className="break-words">{title}</span>
          {descriptor ? (
            <span className="ml-1.5 whitespace-nowrap text-xs font-medium text-ink-3">
              {descriptor}
            </span>
          ) : null}
        </div>
        <div className="mt-auto">
          <WatchOfferFacts offer={offer} offers={[offer]} />
        </div>
      </div>
      <WatchOfferAside offer={offer} locale={locale} />
    </Link>
  )
}
