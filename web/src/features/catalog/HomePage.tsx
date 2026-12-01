import { useState, useSyncExternalStore, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  BookOpen,
  Bookmark,
  Calendar,
  Search,
  ShieldCheck,
  ShoppingBasket,
  Tag,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { OfferCard } from '../../components/OfferCard'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import type { AppLocale } from '../../i18n'
import {
  accountMeQueryKey,
  accountWatchlistsQueryKey,
  type AccountMeDto,
  type AccountWatchlistsDto,
} from '../../lib/account-queries'
import {
  GUEST_STORE_EVENT,
  GUEST_STORE_KEY,
  defaultPersonalStoragePort,
  type GuestWatchItem,
} from '../../lib/guest-contract'
import { usePersonalActions } from '../../lib/personal-actions'
import { publicHomeQueryOptions, publicMetaQueryOptions } from '../../lib/public-queries'
import { formatWibDateRange, formatWibDateTime } from '../../lib/truth-formatters'
import { getCatalogCopy } from './catalog-copy'
import {
  getRetryAfterSeconds,
  hasComparableMultiStoreOffer,
  matchWatchedOffers,
  resolveEffectiveRegionId,
  resolveRegionList,
  resolveRegionName,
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

/**
 * Public Home explorer (/) with honest verified status hero, search, ending-soon & newly-approved
 * offers, active campaigns, and strict post-mount client-only watchlist matches.
 */
export function HomePage() {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { regionId, setRegionId, activeFixture, uncheckedShoppingCount } = useAppShell()
  const isClient = useIsClient()

  const [searchDraft, setSearchDraft] = useState('')

  const metaQuery = useQuery({
    ...publicMetaQueryOptions(),
    staleTime: activeFixture ? 0 : 60_000,
  })
  const homeQuery = useQuery({
    ...publicHomeQueryOptions({ regionId }),
    staleTime: activeFixture ? 0 : 30_000,
  })

  const effectiveRegionId = resolveEffectiveRegionId(metaQuery.data, regionId)
  const personal = usePersonalActions(effectiveRegionId)
  const guestWatchlistItems = useSyncExternalStore(
    subscribeGuestWatch,
    getGuestWatchSnapshot,
    () => EMPTY_WATCHLIST
  )

  const me = isClient
    ? (queryClient.getQueryData<AccountMeDto | null>(accountMeQueryKey) ?? null)
    : null
  const accountWatchlists =
    isClient && me
      ? queryClient.getQueryData<AccountWatchlistsDto>(accountWatchlistsQueryKey(effectiveRegionId))
      : undefined

  const activeWatchItems: readonly GuestWatchItem[] = isClient
    ? me && accountWatchlists
      ? accountWatchlists.watchlists.flatMap((wl) =>
          wl.items.map((item) => ({
            localId: item.id,
            kind: item.kind,
            productId: item.productId ?? undefined,
            keyword: item.keyword ?? undefined,
            keywordNormalized: item.keywordNormalized ?? undefined,
            addedAt: item.createdAt,
          }))
        )
      : guestWatchlistItems
    : EMPTY_WATCHLIST

  const regions = resolveRegionList(metaQuery.data)
  const regionName = resolveRegionName(
    metaQuery.data,
    effectiveRegionId,
    homeQuery.data?.scope.regionName
  )
  const scopeLabel = t('truth.scopeLine', {
    store: 'Superindo',
    region: regionName ?? t('nav.allRegions'),
  })

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = searchDraft.trim()
    void navigate({
      to: '/promos',
      search: {
        ...(trimmed ? { q: trimmed } : {}),
        ...(regionId ? { region: regionId } : {}),
      },
    })
  }

  const allHomeOffers = homeQuery.data
    ? [...homeQuery.data.endingSoon, ...homeQuery.data.newlyApproved]
    : []
  const enabledStoreCount =
    homeQuery.data?.scope.enabledPublicStoreCount ?? metaQuery.data?.enabledPublicStoreCount ?? 1
  const watchedOffers = isClient ? matchWatchedOffers(allHomeOffers, activeWatchItems) : []
  const isStaleFixture = activeFixture === 'stale'

  const primaryCampaign = homeQuery.data?.campaigns[0] ?? null
  const verifiedCount = homeQuery.data?.scope.verifiedOfferCount ?? 0
  const lastCheckedAt = homeQuery.data?.scope.lastCheckedAt ?? null

  return (
    <div className="space-y-6">
      {/* Scope & Search Header */}
      <section aria-label={t('nav.searchSubmit')} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line-2 bg-surface px-3 py-1.5 text-xs font-bold text-ink">
              <ShieldCheck className="h-4 w-4 text-emerald-ink" aria-hidden="true" />
              <span>{scopeLabel}</span>
            </span>
          </div>

          {regions.length > 1 ? (
            <div className="flex items-center gap-2">
              <label htmlFor="home-region-select" className="text-xs font-bold text-ink-2">
                {t('nav.regionLabel')}
              </label>
              <select
                id="home-region-select"
                value={regionId ?? ''}
                onChange={(event) => setRegionId(event.target.value || null)}
                className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink"
              >
                <option value="">{t('nav.allRegions')}</option>
                {regions.map((region) => (
                  <option key={region.id} value={region.id}>
                    {region.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        <form onSubmit={handleSearchSubmit} className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="home-search-input" className="sr-only">
            {t('nav.searchPlaceholder')}
          </label>
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-placeholder-dark"
              aria-hidden="true"
            />
            <input
              id="home-search-input"
              type="search"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              placeholder={t('nav.searchPlaceholder')}
              className="min-h-[48px] w-full rounded-xl bg-dark pl-10 pr-4 text-sm font-medium text-ink-on-dark placeholder:text-placeholder-dark"
            />
          </div>
          <button
            type="submit"
            className="inline-flex min-h-[48px] min-w-[44px] items-center justify-center rounded-xl bg-berry px-5 text-sm font-bold text-white transition-colors hover:bg-berry-deep"
          >
            {t('nav.searchSubmit')}
          </button>
        </form>
      </section>

      {/* Honest Verified Status Hero (--dark) */}
      <section
        aria-labelledby="home-hero-heading"
        className="rounded-2xl bg-dark p-5 text-ink-on-dark shadow-sm sm:p-6"
      >
        <p className="text-xs font-bold text-ink-muted-dark">{scopeLabel}</p>
        <h1
          id="home-hero-heading"
          className="mt-1.5 font-display text-2xl font-bold leading-tight tracking-tight tabular-nums text-ink-on-dark sm:text-[2rem]"
        >
          {t('home.verifiedOffersCount', { count: verifiedCount })}
        </h1>
        <p data-testid="verified-offer-count" className="mt-1.5 text-sm text-ink-muted-dark">
          {verifiedCount > 0 ? copy.homeHeroActiveStatus(verifiedCount) : copy.homeHeroEmptyStatus}
          {` · ${t('truth.onlyVerifiedShown')}`}
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold text-ink-muted-dark">
          {primaryCampaign?.validFrom && primaryCampaign.validUntilInclusive ? (
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-gold" aria-hidden="true" />
              <span>
                {t('truth.validRange', {
                  dateRange: formatWibDateRange(
                    primaryCampaign.validFrom,
                    primaryCampaign.validUntilInclusive,
                    locale
                  ),
                })}
              </span>
            </span>
          ) : null}
          <span>
            {lastCheckedAt
              ? t('truth.lastChecked', {
                  checkedAt: formatWibDateTime(lastCheckedAt, locale),
                })
              : t('truth.neverChecked')}
          </span>
        </div>

        <div className="mt-5 flex flex-wrap gap-2.5">
          <Link
            to="/promos"
            search={regionId ? { region: regionId } : undefined}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-berry px-4 text-sm font-bold text-white transition-colors hover:bg-berry-deep"
          >
            <Tag className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('home.seeAllPromos')}</span>
          </Link>
          <Link
            to="/campaigns"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-ink-muted-dark/35 bg-dark-2 px-4 text-sm font-bold text-ink-on-dark transition-colors hover:bg-dark-2/80"
          >
            <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('home.seeBrochures')}</span>
          </Link>
          {isClient ? (
            <Link
              to={uncheckedShoppingCount > 0 ? '/shopping' : '/watchlist'}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-ink-muted-dark/35 bg-dark-2 px-4 text-sm font-bold text-ink-on-dark transition-colors hover:bg-dark-2/80"
            >
              {uncheckedShoppingCount > 0 ? (
                <>
                  <ShoppingBasket className="h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
                  <span>
                    {copy.homeQuickShopping} ({uncheckedShoppingCount})
                  </span>
                </>
              ) : (
                <>
                  <Bookmark className="h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
                  <span>
                    {copy.homeQuickWatchlist}
                    {activeWatchItems.length > 0 ? ` (${activeWatchItems.length})` : ''}
                  </span>
                </>
              )}
            </Link>
          ) : null}
        </div>
      </section>

      {isStaleFixture ? (
        <StatusBanner status="stale" checkedAt={homeQuery.data?.scope.lastCheckedAt ?? null} />
      ) : null}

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
        homeQuery.data.endingSoon.length === 0 &&
        homeQuery.data.newlyApproved.length === 0 &&
        homeQuery.data.campaigns.length === 0 ? (
        <StatePanel
          state="empty"
          scopeLabel={scopeLabel}
          lastCheckedAt={homeQuery.data.scope.lastCheckedAt}
        />
      ) : homeQuery.data ? (
        <div className="space-y-8">
          {/* Segera Berakhir */}
          {homeQuery.data.endingSoon.length > 0 ? (
            <section aria-labelledby="home-ending-soon-heading" className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2
                  id="home-ending-soon-heading"
                  className="font-display text-xl font-bold tracking-tight text-ink"
                >
                  {t('home.endingSoon')}
                </h2>
                <Link
                  to="/promos"
                  search={{ sort: 'ending_soon', ...(regionId ? { region: regionId } : {}) }}
                  className="inline-flex min-h-[44px] items-center px-2 text-xs font-bold text-berry-deep hover:underline"
                >
                  {t('home.seeAllPromos')}
                </Link>
              </div>
              <div className="grid grid-cols-1 gap-4 min-[360px]:grid-cols-2 lg:grid-cols-3">
                {homeQuery.data.endingSoon.map((offer) => (
                  <OfferCard
                    key={offer.offerId}
                    offer={offer}
                    enabledPublicStoreCount={enabledStoreCount}
                    isCheapestAcrossStores={hasComparableMultiStoreOffer(
                      allHomeOffers,
                      offer.product.id
                    )}
                    muted={isStaleFixture}
                    inShopping={personal.isOfferInShopping(offer.offerId)}
                    watched={personal.isProductWatched(offer.product.id)}
                    onToggleShopping={(item) => void personal.toggleOfferInShopping(item)}
                    onToggleWatch={(item) => void personal.toggleProductWatch(item)}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {/* Baru Diverifikasi */}
          {homeQuery.data.newlyApproved.length > 0 ? (
            <section aria-labelledby="home-newly-approved-heading" className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2
                  id="home-newly-approved-heading"
                  className="font-display text-xl font-bold tracking-tight text-ink"
                >
                  {t('home.newlyApproved')}
                </h2>
                <Link
                  to="/promos"
                  search={{ sort: 'newest', ...(regionId ? { region: regionId } : {}) }}
                  className="inline-flex min-h-[44px] items-center px-2 text-xs font-bold text-berry-deep hover:underline"
                >
                  {t('home.seeAllPromos')}
                </Link>
              </div>
              <div className="grid grid-cols-1 gap-4 min-[360px]:grid-cols-2 lg:grid-cols-3">
                {homeQuery.data.newlyApproved.map((offer) => (
                  <OfferCard
                    key={`new-${offer.offerId}`}
                    offer={offer}
                    enabledPublicStoreCount={enabledStoreCount}
                    isCheapestAcrossStores={hasComparableMultiStoreOffer(
                      allHomeOffers,
                      offer.product.id
                    )}
                    muted={isStaleFixture}
                    inShopping={personal.isOfferInShopping(offer.offerId)}
                    watched={personal.isProductWatched(offer.product.id)}
                    onToggleShopping={(item) => void personal.toggleOfferInShopping(item)}
                    onToggleWatch={(item) => void personal.toggleProductWatch(item)}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {/* Dari Pantauanmu (strictly CSR-only after hydration, zero SSR leakage) */}
          {isClient && activeWatchItems.length > 0 ? (
            <section aria-labelledby="home-watchlist-heading" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2
                    id="home-watchlist-heading"
                    className="font-display text-xl font-bold tracking-tight text-ink"
                  >
                    {t('home.fromYourWatchlist')}
                  </h2>
                  <p className="text-xs text-ink-2">{copy.homeWatchlistSubtitle}</p>
                </div>
                <Link
                  to="/watchlist"
                  className="inline-flex min-h-[44px] items-center px-2 text-xs font-bold text-berry-deep hover:underline"
                >
                  {copy.homeManageWatchlist}
                </Link>
              </div>
              {watchedOffers.length > 0 ? (
                <div className="grid grid-cols-1 gap-4 min-[360px]:grid-cols-2 lg:grid-cols-3">
                  {watchedOffers.map((offer) => (
                    <OfferCard
                      key={`watch-${offer.offerId}`}
                      offer={offer}
                      enabledPublicStoreCount={enabledStoreCount}
                      isCheapestAcrossStores={hasComparableMultiStoreOffer(
                        allHomeOffers,
                        offer.product.id
                      )}
                      muted={isStaleFixture}
                      inShopping={personal.isOfferInShopping(offer.offerId)}
                      watched={personal.isProductWatched(offer.product.id)}
                      onToggleShopping={(item) => void personal.toggleOfferInShopping(item)}
                      onToggleWatch={(item) => void personal.toggleProductWatch(item)}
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

          {/* Kampanye & Brosur Aktif */}
          {homeQuery.data.campaigns.length > 0 ? (
            <section aria-labelledby="home-campaigns-heading" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2
                    id="home-campaigns-heading"
                    className="font-display text-xl font-bold tracking-tight text-ink"
                  >
                    {t('home.activeCampaigns')}
                  </h2>
                  <p className="text-xs text-ink-2">{copy.homeCampaignsSubtitle}</p>
                </div>
                <Link
                  to="/campaigns"
                  className="inline-flex min-h-[44px] items-center px-2 text-xs font-bold text-berry-deep hover:underline"
                >
                  {copy.homeSeeAllCampaigns}
                </Link>
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {homeQuery.data.campaigns.map((campaign) => (
                  <Link
                    key={campaign.campaignId}
                    to="/campaigns/$campaignId"
                    params={{ campaignId: campaign.campaignId }}
                    className="group flex items-start gap-4 rounded-2xl border border-line-2 bg-surface p-4 transition-colors hover:border-line-control"
                  >
                    <div className="flex h-20 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-surface-2">
                      {campaign.coverEvidence?.url ? (
                        <img
                          src={campaign.coverEvidence.url}
                          alt={campaign.title}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <BookOpen className="h-6 w-6 text-ink-3" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <span className="inline-flex rounded-full bg-emerald-soft px-2.5 py-0.5 text-xs font-bold text-emerald-ink">
                        {t('campaigns.statusCurrent')}
                      </span>
                      <h3 className="line-clamp-2 text-sm font-extrabold text-ink group-hover:text-berry-deep">
                        {campaign.title}
                      </h3>
                      <p className="text-xs font-semibold text-ink-2">{campaign.storeName}</p>
                      <p className="text-xs text-ink-3">
                        {campaign.validFrom && campaign.validUntilInclusive
                          ? formatWibDateRange(
                              campaign.validFrom,
                              campaign.validUntilInclusive,
                              locale
                            )
                          : ''}
                        {` · ${t('home.verifiedOffersCount', { count: campaign.verifiedOfferCount })}`}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
