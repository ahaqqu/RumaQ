import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import {
  AlertTriangle,
  BadgeCheck,
  BookOpen,
  Calendar,
  ChevronDown,
  ChevronRight,
  Flame,
  Heart,
  Info,
  Package,
  RefreshCw,
  ShieldCheck,
  WifiOff,
  type LucideIcon,
  X,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { OfferTile } from '../../components/OfferTile'
import { QilaMedallion } from '../../components/QilaDecoration'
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
import { withPreservedQueryParams } from '../../lib/query-params'
import { useHouseholdOverview } from '../../lib/household-queries'
import { useCardMode } from '../../lib/card-mode'
import {
  PROMO_WINDOW_DESCRIPTION_ID,
  publicHomeQueryKey,
  publicHomeQueryOptions,
  publicMetaQueryOptions,
  usePromoWindow,
} from '../../lib/public-queries'
import {
  normalizePromoDateFilter,
  promoDateFilterAsOf,
  promoDateFilterLabel,
  promoDateFilterToSearch,
  type PromoDateFilter,
} from '../../lib/promo-search'
import { OfflineSnapshotBanner, useOfflineSnapshotBanner } from '../pwa/offline-snapshot'
import { formatWibShortDateTime } from '../../lib/truth-formatters'
import { useHydrated } from '../../lib/use-hydrated'
import { cn } from '../../lib/cn'
import {
  accountWatchItems,
  deriveAccountWatchPreview,
  deriveGuestWatchPreview,
  planGuestWatchPreviewQueries,
  resolveWatchContentState,
  type WatchContentState,
  type WatchPreviewResult,
} from '../watchlist/watch-offer-preview'
import { CampaignCard } from './CampaignCard'
import { DatePickerModal } from './DatePickerModal'
import { InstallPrompt } from '../pwa'
import { getCatalogCopy } from './catalog-copy'
import {
  collectHomeOffers,
  dedupeOffers,
  getRetryAfterSeconds,
  isCheapestComparableOffer,
  resolveRegionName,
  resolveRetailerShortName,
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

const SECTION_LINK_CLASS =
  'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end gap-0.5 px-0.5 text-xs font-extrabold text-gold transition-colors hover:text-a1-gold-hi hover:underline hover:underline-offset-[3px]'

// 8px side padding (was 10px) so Favorit and Stok sit beside the date chip on
// one row at iPhone 16 width (owner review 2026-12-27).
const HERO_ACTION_PILL_CLASS =
  'a1-gold-cta inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center gap-1 rounded-full border border-a1-gold-line-strong px-2 text-xs font-extrabold text-a1-espresso'

function SectionHeading({
  id,
  title,
  icon: Icon,
  action,
}: {
  id: string
  title: string
  icon: LucideIcon
  action?: ReactNode
}) {
  return (
    <div className="mb-2.5 flex min-h-[44px] items-center gap-2">
      {/* A1 white section icon: decorative, larger directly beside the title
          with no bordered chip box; the heading keeps the accessible name. */}
      <Icon className="h-5 w-5 shrink-0 text-white" aria-hidden="true" />
      <h2
        id={id}
        className="mr-auto min-w-0 font-display text-[clamp(17px,4.8vw,20px)] font-bold leading-[1.15] tracking-[-0.2px] text-a1-cream"
      >
        {title}
      </h2>
      {action}
    </div>
  )
}

function WatchPreviewNotice({
  tone,
  message,
  onRetry,
  action,
}: {
  tone: 'warn' | 'danger' | 'neutral'
  message: string
  onRetry?: () => void
  action?: ReactNode
}) {
  const { t } = useTranslation()
  const Icon = tone === 'warn' ? WifiOff : tone === 'danger' ? AlertTriangle : Info
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold',
        tone === 'warn' && 'a1-focus-light border-warn-ink/30 bg-warn-soft text-warn-ink',
        tone === 'danger' && 'a1-focus-light border-danger/30 bg-danger-soft text-danger',
        tone === 'neutral' && 'border-a1-gold-line-mid bg-a1-wash-on-dark text-a1-cream-2'
      )}
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{message}</span>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink transition-colors hover:bg-surface-2"
        >
          <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('common.retry')}</span>
        </button>
      ) : null}
      {action}
    </div>
  )
}

export interface HomePageProps {
  search?: { date?: string; dateTo?: string }
}

/**
 * Prototype-aligned public home (v3 "editorial hangat"): espresso summary hero with a
 * date filter, a ranked promo row, and a two-column verified-offer feed.
 */
export function HomePage({ search = {} }: HomePageProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)
  const { regionId, activeFixture } = useAppShell()
  const navigate = useNavigate()
  const isClient = useHydrated()
  const isCompactCards = useCardMode() === 'compact'
  const offerGridClass = isCompactCards
    ? 'grid grid-cols-1 gap-2'
    : 'grid grid-cols-2 gap-3 max-[359px]:gap-2'
  const [dateModalOpen, setDateModalOpen] = useState(false)

  // The route validator returns every key explicitly, so the router merge
  // overwrites rejected raw values with undefined; these guards are defense
  // in depth for direct component callers.
  const dateFilter = normalizePromoDateFilter({
    date: typeof search.date === 'string' ? search.date : undefined,
    dateTo: typeof search.date === 'string' ? search.dateTo : undefined,
  })
  const activeDate = promoDateFilterAsOf(dateFilter)
  const activeDateTo = dateFilter?.kind === 'range' ? dateFilter.to : undefined

  const selectDateFilter = (filter: PromoDateFilter | undefined) => {
    void navigate({
      to: '/',
      search: (prev: { date?: string; dateTo?: string } & Record<string, unknown>) =>
        withPreservedQueryParams(prev, promoDateFilterToSearch(filter)),
    })
  }

  // The hero chip drops the year to stay compact (#1032 A2); a long weekday
  // label wraps inside the chip at 320px beside the mascot instead of
  // overflowing toward the clear control (#1104 A1). The picker keeps the full
  // year.
  const dateLabel = dateFilter
    ? promoDateFilterLabel(dateFilter, locale, { year: false })
    : t('promos.pickDate')

  const metaQuery = useQuery({
    ...publicMetaQueryOptions(activeDate, { asOfTo: activeDateTo }),
    staleTime: activeFixture ? 0 : 60_000,
  })
  const homeQuery = useQuery({
    ...publicHomeQueryOptions({ regionId, asOf: activeDate, asOfTo: activeDateTo }),
    staleTime: activeFixture ? 0 : 30_000,
  })
  const {
    bannerSavedAt: snapshotBannerSavedAt,
    showBanner: showOfflineSnapshotBanner,
    offlineSavedAt: homeOfflineSavedAt,
    retrying: homeSnapshotRetrying,
    retry: retryHomeSnapshot,
  } = useOfflineSnapshotBanner({
    slice: 'home',
    queryKey: publicHomeQueryKey(regionId, activeDate, activeDateTo),
    regionId,
    asOf: activeDate,
    asOfTo: activeDateTo,
    data: homeQuery.data,
    dataUpdatedAt: homeQuery.dataUpdatedAt,
    error: homeQuery.isError ? homeQuery.error : undefined,
    isFetching: homeQuery.isFetching || metaQuery.isFetching,
    refetch: () => homeQuery.refetch(),
    metaRefetch: () => metaQuery.refetch(),
  })

  // An empty promo window (meta loaded, promoRange null) closes the picker
  // instead of offering days that cannot have promos.
  const { promoRange, dateNoWindow, disabledTriggerProps, noWindowMessage } = usePromoWindow(
    metaQuery.data
  )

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

  // Shared household gate (#1319): requires the session hint, so pure guests
  // keep zero /account/me or /account/household requests (#1073).
  const { isModuleEnabled } = useHouseholdOverview()
  const isPantryEnabled = isModuleEnabled('pantry')

  // Signed-in watchlists share the WatchlistPage cache when region/date match
  // (#1165 A1); Home's Favorit preview derives from this hydrated payload.
  const accountWatchlistsQuery = useQuery({
    ...accountWatchlistsQueryOptions({ regionId, asOf: activeDate }),
    enabled: isSignedIn,
  })

  const activeWatchItems: readonly GuestWatchItem[] = !isClient
    ? EMPTY_WATCHLIST
    : isSignedIn
      ? accountWatchItems(accountWatchlistsQuery.data?.watchlists)
      : guestWatchlistItems

  // Every offer the Home payload carries — the top-discount rail as well as
  // ending-soon and newly-approved — so local watch matching and Termurah
  // comparison never ignore an offer outside the two rails (#1120).
  const allHomeOffers = collectHomeOffers(homeQuery.data)

  const navigatorOffline = typeof navigator !== 'undefined' && navigator.onLine === false
  const isWatchOffline =
    activeFixture === 'offline' ||
    navigatorOffline ||
    (homeQuery.isError && classifyApiError(homeQuery.error) === 'offline')

  // Guests match the Home payload locally, then issue a bounded fan-out of
  // remote preview queries (product watches first, capped) (#1165 A1).
  const guestWatchPlan =
    isClient && !isSignedIn
      ? planGuestWatchPreviewQueries({
          items: guestWatchlistItems,
          regionId,
          asOf: activeDate,
          offline: isWatchOffline,
        })
      : { specs: [], skippedCount: 0 }

  const watchQueries = useQueries({
    queries: guestWatchPlan.specs.map((spec) => ({ ...spec.options, enabled: spec.enabled })),
  })

  const watchPreview: WatchPreviewResult | null = !isClient
    ? null
    : isSignedIn
      ? deriveAccountWatchPreview({
          watchlists: accountWatchlistsQuery.data?.watchlists,
          watchItems: activeWatchItems,
          homeOffers: allHomeOffers,
        })
      : deriveGuestWatchPreview({
          watchItems: activeWatchItems,
          specs: guestWatchPlan.specs,
          results: watchQueries.map((query) => query.data),
          homeOffers: allHomeOffers,
          skippedCount: guestWatchPlan.skippedCount,
        })

  const enabledGuestWatchResults = watchQueries.filter(
    (_, index) => guestWatchPlan.specs[index]?.enabled
  )
  const failedGuestWatchQuery = enabledGuestWatchResults.find((query) => query.isError)
  const watchOffline = isSignedIn
    ? activeFixture === 'offline' ||
      navigatorOffline ||
      (accountWatchlistsQuery.isError &&
        classifyApiError(accountWatchlistsQuery.error) === 'offline')
    : isWatchOffline ||
      (failedGuestWatchQuery !== undefined &&
        classifyApiError(failedGuestWatchQuery.error) === 'offline')
  const watchState: WatchContentState = isSignedIn
    ? resolveWatchContentState({
        offline: watchOffline,
        pending: accountWatchlistsQuery.isPending,
        failed: accountWatchlistsQuery.isError,
      })
    : resolveWatchContentState({
        offline: watchOffline,
        pending: enabledGuestWatchResults.some((query) => query.isPending),
        failed: failedGuestWatchQuery !== undefined,
      })
  const retryWatchPreview = () => {
    if (isSignedIn) {
      void accountWatchlistsQuery.refetch()
      return
    }
    for (const query of watchQueries) {
      if (query.isError) {
        void query.refetch()
      }
    }
  }
  const watchSkippedCount = watchPreview?.skippedCount ?? 0
  const showWatchSection =
    isClient &&
    (activeWatchItems.length > 0 ||
      (isSignedIn && (accountWatchlistsQuery.isPending || accountWatchlistsQuery.isError)))

  const regionName = resolveRegionName(metaQuery.data, regionId, homeQuery.data?.scope.regionName)
  // Hero line 3 names the region when the API gives one, else the single
  // retailer short name from meta.retailers[] (#996, #1032 B2). The empty
  // panel keeps main's label: the region, else "Semua wilayah".
  const heroScopeLabel =
    regionName ?? resolveRetailerShortName(metaQuery.data) ?? t('nav.allRegions')
  const scopeLabel = regionName ?? t('nav.allRegions')

  const enabledStoreCount =
    homeQuery.data?.scope.enabledPublicStoreCount ?? metaQuery.data?.enabledPublicStoreCount ?? 1
  const watchedOffers = watchPreview?.offers ?? []
  const watchedComparisonOffers = dedupeOffers([...allHomeOffers, ...watchedOffers])
  const isStaleFixture = activeFixture === 'stale'

  const verifiedCount = homeQuery.data?.scope.verifiedOfferCount ?? 0
  const lastCheckedAt = homeQuery.data?.scope.lastCheckedAt ?? null
  const asOf = homeQuery.data?.scope.asOf ?? null
  const heroWatchCount = isClient ? activeWatchItems.length : 0
  const hasHeroActions = heroWatchCount > 0 || isPantryEnabled

  // The "Diskon terbesar" section is composed on the server from every current
  // offer in scope (top 6) — render it exactly as returned, never padded.
  const topDiscount = homeQuery.data?.topDiscount ?? []

  // Section order: Favorit (CSR, when watch items exist) → Diskon terbesar →
  // Terbaru → Brosur Aktif; each heading's larger gold icon marks its section
  // (decorative).

  return (
    <div className="space-y-[22px]">
      {/* A1 espresso summary hero (#996, #1161): berry-ribbon surface, gold
          border, Qila medallion. Normal card padding (p-4, #1090). The
          mascot, title, scope and proof sit in a flow-root block; the date
          chip and contextual actions sit below it, full width and left
          aligned, so the actions row always starts below the 80px mascot
          band. */}
      <section aria-labelledby="home-hero-heading" className="a1-hero p-4">
        <div className="relative z-10">
          <div className="flow-root">
            {/* Decorative Qila mascot (#1090, 80px #1104): floated into the
                content corner with an 8px left margin, now inside the A1 gold
                + berry medallion ring. Its 80px box ends at content y=80; the
                flow-root block contains the float so the actions row below
                always clears the full mascot band. The h1/scope/proof line
                boxes narrow beside its 88px margin box while they share that
                band. */}
            <QilaMedallion testId="home-hero-mascot" className="float-right ml-2" />
            {/* Lines 1-3 describe a loaded response only (A1): while the home
                query is pending or failed, the hero claims no count, no scope
                and no check state — the panel below carries loading or the
                error on its own. */}
            {homeQuery.data ? (
              <>
                {/* Line 1: the count phrase is the h1; the verified count is
                    the A1 gold number while the unit stays cream. */}
                <h1
                  id="home-hero-heading"
                  data-testid="home-hero-count"
                  className="mt-0.5 font-display text-[clamp(20px,6.2vw,23px)] font-bold leading-[1.24] tracking-[-0.3px] text-balance text-a1-cream"
                >
                  <span className="tabular-nums text-gold">{verifiedCount}</span>{' '}
                  {t('home.heroCountUnit')}
                </h1>

                {/* Line 2: scope — region name when the API gives one, else
                    the retailer short name alone. */}
                <p className="mt-0.5 text-[13px] font-semibold leading-[1.3] text-a1-cream-2">
                  {heroScopeLabel}
                </p>

                {/* Line 3: last check only (owner review: no validity segment). */}
                <p className="mt-1 flex items-start gap-1.5 text-xs font-semibold leading-[1.4] text-a1-muted">
                  <ShieldCheck
                    className="mt-px h-3.5 w-3.5 shrink-0 text-gold"
                    aria-hidden="true"
                  />
                  <span>
                    {lastCheckedAt !== null
                      ? t('home.lastCheckedShort', {
                          checkedAt: formatWibShortDateTime(lastCheckedAt, locale),
                        })
                      : t('truth.neverChecked')}
                  </span>
                </p>
              </>
            ) : (
              // A visible page-title h1 keeps the heading structure and the a11y
              // audit while no data claim is safe to print; the loading or error
              // panel below carries the state on its own.
              <h1
                id="home-hero-heading"
                className="mt-0.5 font-display text-[clamp(20px,6.2vw,23px)] font-bold leading-[1.24] tracking-[-0.3px] text-balance text-a1-cream"
              >
                {t('nav.tabs.home')}
              </h1>
            )}
          </div>

          {/* Actions row: the date chip and contextual CTAs share full hero
              width below the proof line, left aligned, on ONE row (owner
              review 2026-12-27 — dropping the CTAs to a second row wasted
              height on iPhone 16). The chip is the flexible item: it grows
              from its wrapped-label minimum and never past its content
              width, so the count pills keep their size and a long date wraps
              inside the 44px date button instead of pushing the group down
              (#1104 A1). The row still wraps as a last resort when even that
              minimum does not fit (320px, or a long English date). The pills
              sit in one nested group so they always drop together. */}
          <div className="mt-3 flex flex-wrap items-center justify-start gap-1.5">
            <div className="inline-flex min-h-[44px] min-w-min max-w-max grow basis-0 items-stretch overflow-hidden rounded-full border border-a1-gold-line-strong bg-a1-gold-wash-13">
              <button
                type="button"
                onClick={() => setDateModalOpen(true)}
                disabled={dateNoWindow}
                {...disabledTriggerProps}
                className={cn(
                  'inline-flex min-h-[44px] min-w-[44px] items-center gap-0.5 px-1.5 text-xs font-extrabold transition-colors',
                  dateNoWindow
                    ? 'cursor-not-allowed text-a1-muted opacity-60'
                    : 'text-gold-soft hover:bg-a1-gold-wash-22'
                )}
              >
                <Calendar className="h-3.5 w-3.5 shrink-0 text-gold" aria-hidden="true" />
                <span className="min-w-0 text-balance wrap-break-word">{dateLabel}</span>
                {activeDate === undefined ? (
                  <ChevronDown className="h-3 w-3 shrink-0 opacity-80" aria-hidden="true" />
                ) : null}
              </button>
              {activeDate !== undefined ? (
                <button
                  type="button"
                  onClick={() => selectDateFilter(undefined)}
                  aria-label={t('promos.allActiveDates')}
                  className="grid min-h-[44px] w-11 shrink-0 place-items-center text-gold-soft/80 transition-colors hover:bg-a1-gold-wash-22 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
            {noWindowMessage ? (
              <span id={PROMO_WINDOW_DESCRIPTION_ID} className="sr-only">
                {noWindowMessage}
              </span>
            ) : null}
            {/* No Belanja pill (owner review 2026-12-27): the bottom tab's
                unread badge already carries the shopping count. */}
            {hasHeroActions ? (
              <div className="flex shrink-0 items-center gap-1.5">
                {heroWatchCount > 0 ? (
                  <Link to="/watchlist" className={HERO_ACTION_PILL_CLASS}>
                    <Heart className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="tabular-nums whitespace-nowrap">
                      {t('home.heroWatchlistCta', { count: heroWatchCount })}
                    </span>
                  </Link>
                ) : null}
                {/* Pantry shortcut as a gold pill beside Favorit (owner review
                    2026-12-27), replacing the outlined row under the hero. */}
                {isPantryEnabled ? (
                  <Link to="/household/pantry" className={HERO_ACTION_PILL_CLASS}>
                    <Package className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="whitespace-nowrap">{t('pantry.shortcutHome')}</span>
                  </Link>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {showOfflineSnapshotBanner && snapshotBannerSavedAt ? (
        <OfflineSnapshotBanner
          savedAt={snapshotBannerSavedAt}
          onRetry={retryHomeSnapshot}
          retrying={homeSnapshotRetrying}
        />
      ) : null}

      {isStaleFixture ? <StatusBanner status="stale" checkedAt={lastCheckedAt} /> : null}

      {homeQuery.isPending ? (
        <StatePanel state="loading" />
      ) : homeQuery.isError ? (
        <StatePanel
          state={classifyApiError(homeQuery.error)}
          retryAfterSeconds={getRetryAfterSeconds(homeQuery.error)}
          onRetry={() => void homeQuery.refetch()}
          lastSavedAt={
            classifyApiError(homeQuery.error) === 'offline' ? homeOfflineSavedAt : undefined
          }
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
        <div className="space-y-[22px]">
          {/* Favorit — first when the shopper has watch items; same OfferTile
              grid and card props as Terbaru (CSR-only after
              hydration). */}
          {showWatchSection ? (
            <section aria-labelledby="home-watchlist-heading">
              <SectionHeading
                id="home-watchlist-heading"
                title={t('home.fromYourWatchlist')}
                icon={Heart}
                action={
                  <Link to="/watchlist" className={SECTION_LINK_CLASS}>
                    {copy.homeManageWatchlist}
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </Link>
                }
              />
              {watchState === 'loading' ? (
                <div
                  role="status"
                  aria-busy="true"
                  className="a1-panel flex items-center gap-2 rounded-2xl p-4 text-sm font-semibold text-ink-2"
                >
                  <span
                    aria-hidden="true"
                    className="skeleton-pulse h-4 w-4 shrink-0 rounded-full bg-ink/10"
                  />
                  <span>{t('states.loading.label')}</span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {watchState === 'offline' ? (
                    <WatchPreviewNotice tone="warn" message={t('watchlist.offlineMatchesNotice')} />
                  ) : null}
                  {watchState === 'error' ? (
                    <WatchPreviewNotice
                      tone="danger"
                      message={t('states.error5xx.title')}
                      onRetry={retryWatchPreview}
                    />
                  ) : null}
                  {watchedOffers.length > 0 ? (
                    <div className={offerGridClass}>
                      {watchedOffers.map((offer) => (
                        <OfferTile
                          key={`watch-${offer.offerId}`}
                          offer={offer}
                          asOf={asOf}
                          enabledPublicStoreCount={enabledStoreCount}
                          isCheapestAcrossStores={isCheapestComparableOffer(
                            watchedComparisonOffers,
                            offer
                          )}
                          muted={isStaleFixture}
                          inShopping={personal.isOfferInShopping(offer.offerId)}
                          onToggleShopping={(item) => void personal.toggleOfferInShopping(item)}
                        />
                      ))}
                    </div>
                  ) : watchState === 'ok' && watchSkippedCount === 0 ? (
                    <div className="a1-panel rounded-2xl p-4 text-sm text-ink-2">
                      {t('home.noWatchlistMatch')}
                    </div>
                  ) : null}
                  {watchSkippedCount > 0 && watchState === 'ok' ? (
                    <WatchPreviewNotice
                      tone="neutral"
                      message={t('home.watchlistPreviewCapped')}
                      action={
                        <Link to="/watchlist" className={SECTION_LINK_CLASS}>
                          {copy.homeManageWatchlist}
                          <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        </Link>
                      }
                    />
                  ) : null}
                </div>
              )}
            </section>
          ) : null}

          {/* Diskon terbesar — top 6 server-composed offers, same grid/card
              layout as Favorit and Terbaru (single-column in compact mode) */}
          {topDiscount.length > 0 ? (
            <section aria-labelledby="home-top-discount-heading">
              <SectionHeading
                id="home-top-discount-heading"
                title={t('home.topDiscount')}
                icon={Flame}
              />
              <div className={offerGridClass}>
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
                  />
                ))}
              </div>
            </section>
          ) : null}

          {/* Terbaru */}
          {homeQuery.data.newlyApproved.length > 0 ? (
            <section aria-labelledby="home-newly-approved-heading">
              <SectionHeading
                id="home-newly-approved-heading"
                title={t('home.newlyApproved')}
                icon={BadgeCheck}
                action={
                  <Link
                    to="/promos"
                    search={{ sort: 'newest', ...(activeDate ? { date: activeDate } : {}) }}
                    className={SECTION_LINK_CLASS}
                  >
                    {t('home.seeAll')}
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </Link>
                }
              />
              <div className={offerGridClass}>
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

          {/* Kampanye & Brosur */}
          {homeQuery.data.campaigns.length > 0 ? (
            <section aria-labelledby="home-campaigns-heading">
              <SectionHeading
                id="home-campaigns-heading"
                title={t('home.activeCampaigns')}
                icon={BookOpen}
                action={
                  <Link to="/campaigns" className={SECTION_LINK_CLASS}>
                    {copy.homeSeeAllCampaigns}
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  </Link>
                }
              />
              <div className="grid grid-cols-1 gap-3">
                {homeQuery.data.campaigns.map((campaign) => (
                  <CampaignCard key={campaign.campaignId} campaign={campaign} asOf={asOf} />
                ))}
              </div>
            </section>
          ) : null}

          {/* Install hint lives at the end of the feed, in-flow, never fixed
              (owner decision #1142; invariant 1 keeps above-the-fold pure). */}
          <InstallPrompt surface="home" />
        </div>
      ) : null}

      <DatePickerModal
        open={dateModalOpen}
        selectedDate={dateFilter?.kind === 'single' ? dateFilter.date : undefined}
        selectedRange={
          dateFilter?.kind === 'range' ? { from: dateFilter.from, to: dateFilter.to } : undefined
        }
        referenceDate={homeQuery.data?.scope.asOf}
        minDate={promoRange?.from}
        maxDate={promoRange?.to}
        onSelectDate={(nextDate) =>
          selectDateFilter(nextDate ? { kind: 'single', date: nextDate } : undefined)
        }
        onSelectRange={(nextRange) =>
          selectDateFilter(nextRange ? { kind: 'range', ...nextRange } : undefined)
        }
        onClose={() => setDateModalOpen(false)}
      />
    </div>
  )
}
