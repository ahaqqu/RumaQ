import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { BookOpen, Calendar, ChevronDown, ShoppingBasket, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { OfferTile } from '../../components/OfferTile'
import { StoreBadge } from '../../components/StoreBadge'
import { demoBrochureCover } from '../../lib/demo-brochures'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import { useAppShell } from '../../components/AppShellContext'
import type { AppLocale } from '../../i18n'
import { accountMeQueryOptions, accountWatchlistsQueryOptions } from '../../lib/account-queries'
import {
  GUEST_STORE_EVENT,
  GUEST_STORE_KEY,
  defaultPersonalStoragePort,
  type GuestWatchItem,
} from '../../lib/guest-contract'
import { usePersonalActions } from '../../lib/personal-actions'
import { publicHomeQueryOptions, publicMetaQueryOptions } from '../../lib/public-queries'
import {
  formatWibDate,
  formatWibDateRange,
  formatWibDayMonth,
  formatWibShortDateTime,
  daysLeftUntil,
} from '../../lib/truth-formatters'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import { ExpiryBadge } from '../../components/ExpiryBadge'
import { cn } from '../../lib/cn'
import { DatePickerModal } from './DatePickerModal'
import { getCatalogCopy } from './catalog-copy'
import {
  getRetryAfterSeconds,
  isCheapestComparableOffer,
  matchWatchedOffers,
  resolveRegionName,
  resolveRetailerShortName,
  useIsClient,
} from './catalog-utils'

const EMPTY_WATCHLIST: readonly GuestWatchItem[] = []
let cachedGuestWatchRaw: string | null | undefined
let cachedGuestWatchItems: readonly GuestWatchItem[] = EMPTY_WATCHLIST

function subscribeGuestWatch(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  const onChange = () => {
    cachedGuestWatchRaw = undefined
    onStoreChange()
  }
  window.addEventListener(GUEST_STORE_EVENT, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(GUEST_STORE_EVENT, onChange)
    window.removeEventListener('storage', onChange)
  }
}

function getGuestWatchSnapshot(): readonly GuestWatchItem[] {
  if (typeof window === 'undefined') {
    return EMPTY_WATCHLIST
  }
  try {
    const raw = window.localStorage.getItem(GUEST_STORE_KEY)
    if (raw === cachedGuestWatchRaw) {
      return cachedGuestWatchItems
    }
    cachedGuestWatchRaw = raw
    cachedGuestWatchItems = defaultPersonalStoragePort.read().watchlistItems
    return cachedGuestWatchItems
  } catch {
    return EMPTY_WATCHLIST
  }
}

function dedupeOffers(offers: PublicOfferDto[]): PublicOfferDto[] {
  const seen = new Set<string>()
  return offers.filter((offer) => {
    if (seen.has(offer.offerId)) {
      return false
    }
    seen.add(offer.offerId)
    return true
  })
}

function SectionHeading({ id, title, action }: { id: string; title: string; action?: ReactNode }) {
  return (
    <div className="mb-2.5 flex items-baseline justify-between gap-2.5">
      <h2 id={id} className="font-display text-[19px] font-bold tracking-tight text-ink">
        {title}
      </h2>
      {action}
    </div>
  )
}

export interface HomePageProps {
  search?: { date?: string }
}

/**
 * Prototype-aligned public home (v3 "editorial hangat"): espresso summary hero with a
 * date filter, a ranked promo row, and a two-column verified-offer feed.
 */
export function HomePage({ search = {} }: HomePageProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)
  const { regionId, activeFixture, uncheckedShoppingCount } = useAppShell()
  const navigate = useNavigate()
  const isClient = useIsClient()
  const [dateModalOpen, setDateModalOpen] = useState(false)

  const selectDate = (date?: string) => {
    void navigate({
      to: '/',
      search: date ? { date } : {},
    })
  }

  // The hero chip drops the year so the shared row still fits one line at
  // 360px with a date and the Belanja CTA (#1032 A2); the picker keeps the
  // full year.
  const dateLabel = search.date
    ? formatWibDate(search.date, locale, { year: false })
    : t('promos.pickDate')

  const metaQuery = useQuery({
    ...publicMetaQueryOptions(),
    staleTime: activeFixture ? 0 : 60_000,
  })
  const homeQuery = useQuery({
    ...publicHomeQueryOptions({ regionId, asOf: search.date }),
    staleTime: activeFixture ? 0 : 30_000,
  })

  // An empty promo window (meta loaded, promoRange null) closes the picker
  // instead of offering days that cannot have promos.
  const promoRange = metaQuery.data?.promoRange ?? null
  const dateNoWindow = metaQuery.data !== undefined && promoRange === null

  const personal = usePersonalActions(regionId)
  const guestWatchlistItems = useSyncExternalStore(
    subscribeGuestWatch,
    getGuestWatchSnapshot,
    () => EMPTY_WATCHLIST
  )

  const meQuery = useQuery({
    ...accountMeQueryOptions(),
    enabled: false,
  })
  const isSignedIn = isClient && (meQuery.data ?? null) !== null

  const accountWatchlistsQuery = useQuery({
    ...accountWatchlistsQueryOptions(null),
    enabled: isSignedIn,
  })

  const activeWatchItems: readonly GuestWatchItem[] = !isClient
    ? EMPTY_WATCHLIST
    : isSignedIn
      ? (accountWatchlistsQuery.data?.watchlists.flatMap((wl) =>
          wl.items.map((item) => ({
            localId: item.id,
            kind: item.kind,
            productId: item.productId ?? undefined,
            keyword: item.keyword ?? undefined,
            keywordNormalized: item.keywordNormalized ?? undefined,
            addedAt: item.createdAt,
          }))
        ) ?? EMPTY_WATCHLIST)
      : guestWatchlistItems

  const regionName = resolveRegionName(metaQuery.data, regionId, homeQuery.data?.scope.regionName)
  // Hero line 3 names the region when the API gives one, else the single
  // retailer short name from meta.retailers[] (#996, #1032 B2). The empty
  // panel keeps main's label: the region, else "Semua wilayah".
  const heroScopeLabel =
    regionName ?? resolveRetailerShortName(metaQuery.data) ?? t('nav.allRegions')
  const scopeLabel = regionName ?? t('nav.allRegions')

  const allHomeOffers = homeQuery.data
    ? dedupeOffers([...homeQuery.data.endingSoon, ...homeQuery.data.newlyApproved])
    : []
  const enabledStoreCount =
    homeQuery.data?.scope.enabledPublicStoreCount ?? metaQuery.data?.enabledPublicStoreCount ?? 1
  const watchedOffers = isClient ? matchWatchedOffers(allHomeOffers, activeWatchItems) : []
  const isStaleFixture = activeFixture === 'stale'

  const verifiedCount = homeQuery.data?.scope.verifiedOfferCount ?? 0
  const lastCheckedAt = homeQuery.data?.scope.lastCheckedAt ?? null
  const asOf = homeQuery.data?.scope.asOf ?? null
  const validUntil = homeQuery.data?.scope.validUntil ?? null

  // The "Diskon terbesar" rail is composed on the server from every current
  // offer in scope — render it exactly as returned, never padded.
  const topDiscount = homeQuery.data?.topDiscount ?? []
  return (
    <div className="space-y-4">
      {/* Espresso summary hero (#996): five lines in one compact card so the
          first deals land on the first screen. Line 1 (date) and line 5 (the
          one contextual action) share the top row. */}
      <section
        aria-labelledby="home-hero-heading"
        className="relative overflow-hidden rounded-[24px] bg-[linear-gradient(145deg,#28221E,#1A1513)] px-2 py-[7px] text-ink-on-dark shadow-[0_16px_32px_rgba(27,22,20,0.18)]"
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-8 -top-9 h-40 w-40 rounded-full bg-[radial-gradient(circle,rgba(245,166,23,0.24),transparent_70%)]"
        />
        <div className="relative z-10">
          {/* One line for both labels at 360px (#1032 A2); when even the
              compact pair cannot fit (320px), the CTA drops under the chip
              instead of squeezing either label onto two lines. */}
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <div className="inline-flex min-h-[44px] items-stretch overflow-hidden rounded-full border border-white/15 bg-white/[0.08]">
              <button
                type="button"
                onClick={() => setDateModalOpen(true)}
                disabled={dateNoWindow}
                title={dateNoWindow ? t('promos.dateNoWindow') : undefined}
                aria-describedby={dateNoWindow ? 'home-date-no-window' : undefined}
                className={cn(
                  'inline-flex min-h-[44px] min-w-[44px] items-center gap-1 px-2 text-xs font-bold transition-colors',
                  dateNoWindow
                    ? 'cursor-not-allowed text-ink-muted-dark opacity-60'
                    : 'text-ink-on-dark hover:bg-white/[0.14]'
                )}
              >
                <Calendar className="h-3.5 w-3.5 shrink-0 text-gold" aria-hidden="true" />
                <span className="whitespace-nowrap">{dateLabel}</span>
                {search.date === undefined ? (
                  <ChevronDown className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                ) : null}
              </button>
              {search.date !== undefined ? (
                <button
                  type="button"
                  onClick={() => selectDate(undefined)}
                  aria-label={t('promos.allActiveDates')}
                  className="grid min-h-[44px] w-11 shrink-0 place-items-center text-ink-muted-dark transition-colors hover:text-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            {dateNoWindow ? (
              <span id="home-date-no-window" className="sr-only">
                {t('promos.dateNoWindow')}
              </span>
            ) : null}
            {uncheckedShoppingCount > 0 ? (
              <Link
                to="/shopping"
                className="inline-flex min-h-[44px] items-center gap-1 rounded-full bg-berry px-2 text-xs font-extrabold text-white transition-colors hover:bg-berry-hi"
              >
                <ShoppingBasket className="h-3.5 w-3.5 shrink-0 text-gold" aria-hidden="true" />
                <span className="tabular-nums whitespace-nowrap">
                  {t('home.heroShoppingCta', { count: uncheckedShoppingCount })}
                </span>
              </Link>
            ) : null}
          </div>

          {/* Lines 2-4 describe a loaded response only (A1): while the home
              query is pending or failed, the hero claims no count, no scope
              and no check state — the panel below carries loading or the
              error on its own. */}
          {homeQuery.data ? (
            <>
              {/* Line 2: the full phrase is the h1, so the digits stop being
                  the largest type on the page. */}
              <h1
                id="home-hero-heading"
                data-testid="home-hero-count"
                className="mt-0.5 font-display text-[clamp(20px,6.2vw,23px)] font-bold leading-7 tracking-tight text-white"
              >
                <span className="tabular-nums">{verifiedCount}</span> {t('home.heroCountUnit')}
              </h1>

              {/* Line 3: scope — region name when the API gives one, else the
                  retailer short name alone. */}
              <p className="mt-0.5 text-[13px] font-medium leading-[17px] text-ink-muted-dark">
                {heroScopeLabel}
              </p>

              {/* Line 4: validity (dropped when null) and last check. */}
              <p className="mt-0.5 text-xs font-medium leading-[17px] text-ink-muted-dark">
                {validUntil !== null
                  ? `${t('home.validThrough', { date: formatWibDayMonth(validUntil, locale) })} · `
                  : ''}
                {lastCheckedAt !== null
                  ? t('home.lastCheckedShort', {
                      checkedAt: formatWibShortDateTime(lastCheckedAt, locale),
                    })
                  : t('truth.neverChecked')}
              </p>
            </>
          ) : (
            // A visible page-title h1 keeps the heading structure and the a11y
            // audit while no data claim is safe to print; the loading or error
            // panel below carries the state on its own.
            <h1
              id="home-hero-heading"
              className="mt-0.5 font-display text-[clamp(20px,6.2vw,23px)] font-bold leading-7 tracking-tight text-white"
            >
              {t('nav.tabs.home')}
            </h1>
          )}
        </div>
      </section>

      {isStaleFixture ? <StatusBanner status="stale" checkedAt={lastCheckedAt} /> : null}

      {homeQuery.isPending ? (
        <StatePanel state="loading" />
      ) : homeQuery.isError ? (
        <StatePanel
          state={classifyApiError(homeQuery.error)}
          retryAfterSeconds={getRetryAfterSeconds(homeQuery.error)}
          onRetry={() => void homeQuery.refetch()}
        />
      ) : homeQuery.data &&
        homeQuery.data.scope.verifiedOfferCount === 0 &&
        homeQuery.data.topDiscount.length === 0 &&
        homeQuery.data.endingSoon.length === 0 &&
        homeQuery.data.newlyApproved.length === 0 &&
        homeQuery.data.campaigns.length === 0 ? (
        <StatePanel
          state="empty"
          scopeLabel={scopeLabel}
          lastCheckedAt={homeQuery.data.scope.lastCheckedAt}
        />
      ) : homeQuery.data ? (
        <div className="space-y-7">
          {/* Diskon terbesar — server-composed horizontal rail */}
          {topDiscount.length > 0 ? (
            <section aria-labelledby="home-top-promos-heading">
              <SectionHeading id="home-top-promos-heading" title={t('home.topPromos')} />
              <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1">
                {topDiscount.map((offer) => (
                  <OfferTile
                    key={`top-${offer.offerId}`}
                    offer={offer}
                    asOf={asOf}
                    enabledPublicStoreCount={enabledStoreCount}
                    isCheapestAcrossStores={isCheapestComparableOffer(allHomeOffers, offer)}
                    muted={isStaleFixture}
                    inShopping={personal.isOfferInShopping(offer.offerId)}
                    onToggleShopping={(item) => void personal.toggleOfferInShopping(item)}
                    className="w-[192px] shrink-0 snap-start"
                  />
                ))}
              </div>
            </section>
          ) : null}

          {/* Baru Diverifikasi */}
          {homeQuery.data.newlyApproved.length > 0 ? (
            <section aria-labelledby="home-newly-approved-heading">
              <SectionHeading
                id="home-newly-approved-heading"
                title={t('home.newlyApproved')}
                action={
                  <Link
                    to="/promos"
                    search={{ sort: 'newest', ...(search.date ? { date: search.date } : {}) }}
                    className="inline-flex min-h-[44px] items-center text-xs font-extrabold text-berry hover:underline"
                  >
                    {t('home.seeAll')}
                  </Link>
                }
              />
              <div className="grid grid-cols-2 gap-3">
                {homeQuery.data.newlyApproved.map((offer) => (
                  <OfferTile
                    key={`new-${offer.offerId}`}
                    offer={offer}
                    asOf={asOf}
                    enabledPublicStoreCount={enabledStoreCount}
                    isCheapestAcrossStores={isCheapestComparableOffer(allHomeOffers, offer)}
                    muted={isStaleFixture}
                    inShopping={personal.isOfferInShopping(offer.offerId)}
                    onToggleShopping={(item) => void personal.toggleOfferInShopping(item)}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {/* Dari Pantauanmu (CSR-only after hydration) */}
          {isClient && activeWatchItems.length > 0 ? (
            <section aria-labelledby="home-watchlist-heading">
              <SectionHeading
                id="home-watchlist-heading"
                title={t('home.fromYourWatchlist')}
                action={
                  <Link
                    to="/watchlist"
                    className="inline-flex min-h-[44px] items-center text-xs font-extrabold text-berry hover:underline"
                  >
                    {copy.homeManageWatchlist}
                  </Link>
                }
              />
              {watchedOffers.length > 0 ? (
                <div className="grid grid-cols-2 gap-3">
                  {watchedOffers.map((offer) => (
                    <OfferTile
                      key={`watch-${offer.offerId}`}
                      offer={offer}
                      asOf={asOf}
                      enabledPublicStoreCount={enabledStoreCount}
                      isCheapestAcrossStores={isCheapestComparableOffer(allHomeOffers, offer)}
                      muted={isStaleFixture}
                      inShopping={personal.isOfferInShopping(offer.offerId)}
                      onToggleShopping={(item) => void personal.toggleOfferInShopping(item)}
                    />
                  ))}
                </div>
              ) : (
                <div className="rounded-2xl border border-line-2 bg-surface p-4 text-sm text-ink-2">
                  {t('home.noWatchlistMatch')}
                </div>
              )}
            </section>
          ) : null}

          {/* Kampanye & Brosur */}
          {homeQuery.data.campaigns.length > 0 ? (
            <section aria-labelledby="home-campaigns-heading">
              <SectionHeading
                id="home-campaigns-heading"
                title={t('home.activeCampaigns')}
                action={
                  <Link
                    to="/campaigns"
                    className="inline-flex min-h-[44px] items-center text-xs font-extrabold text-berry hover:underline"
                  >
                    {copy.homeSeeAllCampaigns}
                  </Link>
                }
              />
              <div className="grid grid-cols-2 gap-3">
                {homeQuery.data.campaigns.map((campaign) => (
                  <Link
                    key={campaign.campaignId}
                    to="/campaigns/$campaignId"
                    params={{ campaignId: campaign.campaignId }}
                    className="group flex flex-col overflow-hidden rounded-[20px] border border-line bg-surface shadow-[0_6px_16px_rgba(33,28,25,0.05)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry"
                  >
                    <div className="relative flex h-28 items-center justify-center overflow-hidden bg-dark">
                      {(demoBrochureCover(campaign.title) ?? campaign.coverEvidence?.url) ? (
                        <img
                          src={
                            (demoBrochureCover(campaign.title) ??
                              campaign.coverEvidence?.url) as string
                          }
                          alt={campaign.title}
                          loading="lazy"
                          className="h-full w-full object-cover object-top"
                        />
                      ) : (
                        <BookOpen className="h-7 w-7 text-ink-on-dark" aria-hidden="true" />
                      )}
                    </div>
                    <div className="flex flex-1 flex-col p-3">
                      <h3 className="line-clamp-2 font-display text-[15px] font-bold leading-tight text-ink group-hover:text-berry-deep">
                        {campaign.title}
                      </h3>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs font-medium text-ink-3">
                        <span>
                          {campaign.validFrom && campaign.validUntilInclusive
                            ? formatWibDateRange(
                                campaign.validFrom,
                                campaign.validUntilInclusive,
                                locale
                              )
                            : ''}
                        </span>
                        <span className="tabular-nums rounded-md bg-surface-2 px-1.5 py-0.5 text-xs font-bold text-ink-2">
                          {t('campaigns.itemCount', { count: campaign.verifiedOfferCount })}
                        </span>
                        {campaign.validUntilInclusive !== null &&
                        daysLeftUntil(campaign.validUntilInclusive, asOf) !== null ? (
                          <ExpiryBadge
                            daysLeft={daysLeftUntil(campaign.validUntilInclusive, asOf) as number}
                          />
                        ) : null}
                      </p>
                      <div className="mt-auto pt-3">
                        <StoreBadge
                          retailerSlug={campaign.retailerSlug}
                          retailerName={campaign.retailerName}
                          label={campaign.storeName}
                          className="w-fit"
                        />
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      <DatePickerModal
        open={dateModalOpen}
        selectedDate={search.date}
        referenceDate={homeQuery.data?.scope.asOf}
        minDate={promoRange?.from}
        maxDate={promoRange?.to}
        onSelectDate={selectDate}
        onClose={() => setDateModalOpen(false)}
      />
    </div>
  )
}
