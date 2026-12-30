import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { ChevronRight, LoaderCircle, Search, WifiOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  COMPACT_CARD_TITLE_CLASS,
  CompactOfferContent,
  CompactOfferTitleRow,
  resolveCompactOfferPricing,
} from '../../components/CompactOfferParts'
import { SwipeDeleteAction } from '../../components/SwipeDeleteAction'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { useIsMember } from '../../lib/member-preference'
import { formatProductDescriptor, formatProductTitle } from '../../lib/truth-formatters'
import { useSwipeReveal } from '../../lib/use-swipe-reveal'
import type { WatchContentState } from './watch-offer-preview'

const DEFAULT_WATCH_SWIPE_REVEAL_WIDTH = 90
const WATCH_TITLE_CLASS = COMPACT_CARD_TITLE_CLASS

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
function resolveBestOffer(offers: PublicOfferDto[], isMember: boolean): PublicOfferDto | null {
  return offers.reduce<PublicOfferDto | null>((current, offer) => {
    const amount = Number(resolveCompactOfferPricing(offer, isMember).amount ?? Number.NaN)
    if (!Number.isFinite(amount)) return current
    const currentAmount = current
      ? Number(resolveCompactOfferPricing(current, isMember).amount ?? Number.NaN)
      : Number.POSITIVE_INFINITY
    return Number.isFinite(currentAmount) && currentAmount <= amount ? current : offer
  }, null)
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
  enabledPublicStoreCount = 1,
  onDelete,
}: {
  content: ProductWatchContent
  locale: AppLocale
  /** Same ≥2-store rule as OfferTile: the store chip hides in single-store scopes. */
  enabledPublicStoreCount?: number
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const swipe = useSwipeReveal(DEFAULT_WATCH_SWIPE_REVEAL_WIDTH)
  const isMember = useIsMember()
  const best = resolveBestOffer(content.offers, isMember)
  const storeCount = new Set(content.offers.map((entry) => entry.storeSourceId)).size
  const showStore = enabledPublicStoreCount >= 2

  const titleNode = content.productId ? (
    <Link
      to="/products/$productId"
      params={{ productId: content.productId }}
      draggable={false}
      className={cn(
        "relative inline text-left hover:text-berry-deep after:absolute after:-inset-x-1 after:-inset-y-[13px] after:content-[''] focus-visible:outline-2 focus-visible:outline-berry",
        WATCH_TITLE_CLASS
      )}
    >
      <span className="break-words">{content.title}</span>
    </Link>
  ) : (
    <span className={cn('break-words', WATCH_TITLE_CLASS)}>{content.title}</span>
  )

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
          {content.state === 'ok' && best ? (
            <CompactOfferContent
              offer={best}
              title={titleNode}
              descriptor={content.subtitle}
              locale={locale}
              showStore={showStore}
              cheapestLabel={
                storeCount > 1 ? t('watchlist.cheapestFromStores', { count: storeCount }) : null
              }
            />
          ) : (
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <CompactOfferTitleRow title={titleNode} descriptor={content.subtitle} />
              <div className="mt-auto">
                {content.state !== 'ok' ? (
                  <WatchStatusLine state={content.state} />
                ) : (
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-3">
                    <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{t('watchlist.noMatchesInRegion')}</span>
                  </p>
                )}
              </div>
            </div>
          )}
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
  enabledPublicStoreCount = 1,
  onDelete,
}: {
  content: KeywordWatchContent
  locale: AppLocale
  /** Same ≥2-store rule as OfferTile: the store chip hides in single-store scopes. */
  enabledPublicStoreCount?: number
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
                  draggable={false}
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
                  <WatchOfferRow
                    key={offer.offerId}
                    offer={offer}
                    locale={locale}
                    enabledPublicStoreCount={enabledPublicStoreCount}
                  />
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
function WatchOfferRow({
  offer,
  locale,
  enabledPublicStoreCount,
}: {
  offer: PublicOfferDto
  locale: AppLocale
  enabledPublicStoreCount: number
}) {
  const title = formatProductTitle(offer.product)
  const descriptor = formatProductDescriptor(
    {
      sizeLabel: offer.product.sizeLabel,
      packLabel: offer.product.packLabel,
    },
    locale
  )

  return (
    <Link
      to="/products/$productId"
      params={{ productId: offer.product.id }}
      draggable={false}
      className="flex min-h-[44px] items-stretch gap-2.5 py-1.5 transition-colors hover:bg-surface-2/70 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-berry"
    >
      <CompactOfferContent
        offer={offer}
        title={<span className={cn('break-words', WATCH_TITLE_CLASS)}>{title}</span>}
        descriptor={descriptor}
        locale={locale}
        showStore={enabledPublicStoreCount >= 2}
      />
    </Link>
  )
}
