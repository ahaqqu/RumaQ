import { useMemo, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Calendar, Tag, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { EspressoMultiSelect } from '../../components/EspressoMultiSelect'
import { EspressoSelect } from '../../components/EspressoSelect'
import { GlobalSearchBar } from '../../components/GlobalSearchBar'
import { OfferTile } from '../../components/OfferTile'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { useCardMode } from '../../lib/card-mode'
import { useHydrated } from '../../lib/use-hydrated'
import { usePersonalActions } from '../../lib/personal-actions'
import {
  PROMO_WINDOW_DESCRIPTION_ID,
  isDefaultOffersSnapshotParams,
  publicMetaQueryOptions,
  publicOffersInfiniteQueryOptions,
  publicOffersQueryKey,
  usePromoWindow,
  type OfferSort,
} from '../../lib/public-queries'
import { OfflineSnapshotBanner, useOfflineSnapshotBanner } from '../pwa/offline-snapshot'
import {
  normalizePromoDateFilter,
  promoDateFilterAsOf,
  promoDateFilterLabel,
  promoDateFilterToSearch,
  type PromosSearchState,
} from '../../lib/promo-search'
import { withPreservedQueryParams } from '../../lib/query-params'
import { asOptionalUuidCsv } from '../../lib/search-params'
import { DatePickerModal } from './DatePickerModal'
import {
  CATEGORY_GROUPS,
  categorySlugsForGroup,
  groupForSlug,
  resolveCategoryGroup,
  type CategoryGroupKey,
} from './category-groups'
import { formatCategorySlugLabel, getCatalogCopy } from './catalog-copy'
import {
  getPrimaryOfferPriceNumber,
  getRetryAfterSeconds,
  isCheapestComparableOffer,
  resolveEffectiveRegionId,
  resolveLastCheckedAt,
  resolveStoreList,
} from './catalog-utils'

/** Reads a string filter from search state; non-string values read as ignored. */
function readOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/** Trims the query filter; missing, non-string and whitespace values read as empty. */
function readQuery(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

// A1 “Roast & Ember” Promo explorer controls (#1162): gold-hairline espresso
// selects/chips on the dark slab, with the Home gold date chip while a date
// is selected. Category uses an EspressoSelect (owner refinement 2026-12-27),
// so the active category is shown by the select and never duplicated as a
// removable chip.

export interface PromosPageProps {
  search: PromosSearchState
}

const EMPTY_PROMOS_SEARCH: PromosSearchState = {}

function sortOffersClientSide(offers: PublicOfferDto[], sort: OfferSort): PublicOfferDto[] {
  const copy = [...offers]
  switch (sort) {
    case 'price_asc':
      return copy.sort((a, b) => getPrimaryOfferPriceNumber(a) - getPrimaryOfferPriceNumber(b))
    case 'price_desc':
      return copy.sort((a, b) => getPrimaryOfferPriceNumber(b) - getPrimaryOfferPriceNumber(a))
    case 'newest':
      return copy.sort((a, b) => (b.decidedAt ?? '').localeCompare(a.decidedAt ?? ''))
    case 'ending_soon':
    default:
      return copy.sort((a, b) => a.validUntilInclusive.localeCompare(b.validUntilInclusive))
  }
}

/**
 * URL-backed Promo Explorer (/promos) with a compact date/sort filter slab, a
 * data-driven category dropdown, removable q/date filter chips, an accessible
 * WIB date picker modal, and cursor pagination.
 */
export function PromosPage({ search: routeSearch }: PromosPageProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)
  const navigate = useNavigate()
  const { regionId: shellRegionId, activeFixture } = useAppShell()
  const isCompactCards = useCardMode() === 'compact'
  const hydrated = useHydrated()
  // Direct /promos?q=… links are served from the static prerendered HTML,
  // which has no query params. Ignore the URL search during hydration so the
  // first client render matches the server DOM (no React #418), then apply it
  // right after hydration when the queries start (#1162).
  const search = hydrated ? routeSearch : EMPTY_PROMOS_SEARCH

  const [dateModalOpen, setDateModalOpen] = useState(false)

  // Normalise the router search once. The route validator returns every key
  // explicitly (undefined included), so the router merge overwrites rejected
  // raw values; these guards are defense in depth for direct component callers.
  const q = readQuery(search.q)
  const dateFilter = normalizePromoDateFilter({ date: search.date, dateTo: search.dateTo })
  const offerAsOf = promoDateFilterAsOf(dateFilter)
  const region = readOptionalString(search.region)
  // Multi-toko filter: the URL keeps a CSV of store-source UUIDs; an empty
  // list means every store.
  const storeIds = useMemo(
    () => (readOptionalString(search.store) ?? '').split(',').filter((id) => id.length > 0),
    [search.store]
  )
  const category = resolveCategoryGroup(search.category)
  const hasQuery = q.length > 0
  const defaultSort: OfferSort = hasQuery ? 'relevance' : 'ending_soon'
  const sort: OfferSort = typeof search.sort === 'string' ? search.sort : defaultSort

  const metaQuery = useQuery({
    ...publicMetaQueryOptions(offerAsOf, {
      asOfTo: dateFilter?.kind === 'range' ? dateFilter.to : undefined,
    }),
    staleTime: activeFixture ? 0 : 60_000,
    enabled: hydrated,
  })

  const rawSelectedRegion = region ?? shellRegionId
  const effectiveRegionId = resolveEffectiveRegionId(metaQuery.data, rawSelectedRegion)

  const offersParams = {
    regionId: rawSelectedRegion,
    storeSourceIds: storeIds.length > 0 ? storeIds : undefined,
    q: q || undefined,
    categorySlugs: category ? categorySlugsForGroup(category) : undefined,
    sort,
    asOf: offerAsOf,
    asOfTo: dateFilter?.kind === 'range' ? dateFilter.to : undefined,
  }
  const offersQuery = useInfiniteQuery({
    ...publicOffersInfiniteQueryOptions(offersParams),
    staleTime: activeFixture ? 0 : 30_000,
    enabled: hydrated,
  })
  const isDefaultOffersView = isDefaultOffersSnapshotParams(offersParams)
  const firstPage = offersQuery.data?.pages[0]
  // Snapshot tiles/banner are only for the default unfiltered Promos view;
  // offline with active filters (or a non-default view) keeps the offline panel.
  const {
    bannerSavedAt: offersBannerSavedAt,
    showBanner: showOfflineSnapshotBanner,
    offlineSavedAt: offersOfflineSavedAt,
    offlineFilteredView,
    hideLoadMore,
    retrying: promosSnapshotRetrying,
    retry: retryPromosSnapshot,
  } = useOfflineSnapshotBanner({
    slice: 'offers',
    queryKey: publicOffersQueryKey(offersParams),
    regionId: rawSelectedRegion,
    asOf: offersParams.asOf,
    asOfTo: offersParams.asOfTo,
    data: firstPage,
    dataUpdatedAt: offersQuery.dataUpdatedAt,
    error: offersQuery.isError ? offersQuery.error : undefined,
    isFetching: offersQuery.isFetching || metaQuery.isFetching,
    allowSnapshot: isDefaultOffersView,
    refetch: () => offersQuery.refetch(),
    metaRefetch: () => metaQuery.refetch(),
  })

  const personal = usePersonalActions(effectiveRegionId)

  const updateSearch = (patch: Partial<PromosSearchState>) => {
    const merged: PromosSearchState = {
      ...routeSearch,
      ...patch,
    }
    const clean: PromosSearchState = {}
    const mergedQ = readQuery(merged.q)
    if (mergedQ.length > 0) clean.q = mergedQ
    if (typeof merged.region === 'string' && merged.region) clean.region = merged.region
    // Multi-toko: the canonical CSV rule (valid UUID entries only, deduped,
    // order kept) lives in `asOptionalUuidCsv` — same helper as the route
    // validator, so one acceptance rule serves both (#1354 review B3).
    const cleanStore = asOptionalUuidCsv(readOptionalString(merged.store))
    if (cleanStore !== undefined) clean.store = cleanStore
    const mergedDate = promoDateFilterToSearch(
      normalizePromoDateFilter({ date: merged.date, dateTo: merged.dateTo })
    )
    if (mergedDate.date) clean.date = mergedDate.date
    if (mergedDate.dateTo) clean.dateTo = mergedDate.dateTo
    const mergedHasQuery = mergedQ.length > 0
    const mergedDefaultSort: OfferSort = mergedHasQuery ? 'relevance' : 'ending_soon'
    if (typeof merged.sort === 'string' && merged.sort !== mergedDefaultSort)
      clean.sort = merged.sort
    // Keep the canonical param order (q, region, store, date, dateTo, sort,
    // category): TanStack serializes keys in insertion order (#1140).
    const mergedCategory = resolveCategoryGroup(merged.category)
    if (mergedCategory) clean.category = mergedCategory

    void navigate({
      to: '/promos',
      search: (prev: PromosSearchState & Record<string, unknown>) =>
        withPreservedQueryParams(prev, clean),
    })
  }

  const handleResetFilters = () => {
    void navigate({
      to: '/promos',
      search: (prev: PromosSearchState & Record<string, unknown>) =>
        withPreservedQueryParams(prev, region ? { region } : {}),
    })
  }

  const allLoadedItems = useMemo(
    () => offersQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [offersQuery.data]
  )
  const firstMeta = firstPage?.meta
  const fallback = firstPage && firstPage.items.length === 0 ? firstPage.fallback : undefined
  const suggestions =
    firstPage && firstPage.items.length === 0 && !fallback ? firstPage.suggestions : undefined
  const totalVerifiedInScope = firstMeta?.totalVerifiedInScope ?? allLoadedItems.length
  const lastCheckedAt =
    firstMeta?.lastCheckedAt ?? resolveLastCheckedAt(metaQuery.data, effectiveRegionId)
  const enabledStoreCount =
    firstMeta?.enabledPublicStoreCount ?? metaQuery.data?.enabledPublicStoreCount ?? 1

  const stores = resolveStoreList(metaQuery.data, effectiveRegionId)
  // The slab date chip drops the year so the date + sort row keeps both controls
  // visible at 360px; the removable filter chip and the picker keep the full date.
  const dateLabel = dateFilter
    ? promoDateFilterLabel(dateFilter, locale, { year: false })
    : t('promos.pickDate')

  // Client-side date filtering that extends the API query params (fixture mode):
  // a single date matches offers containing that day; a range uses the §5.4
  // overlap predicate on inclusive bounds (#1140).
  const visibleOffers = useMemo(() => {
    let filtered = allLoadedItems
    const filter = normalizePromoDateFilter({ date: search.date, dateTo: search.dateTo })

    if (filter && activeFixture) {
      filtered = filtered.filter((offer) =>
        filter.kind === 'range'
          ? offer.validFrom <= filter.to && offer.validUntilInclusive >= filter.from
          : offer.validFrom <= filter.date && filter.date <= offer.validUntilInclusive
      )
    }

    return activeFixture ? sortOffersClientSide(filtered, sort) : filtered
  }, [activeFixture, allLoadedItems, search.date, search.dateTo, sort])

  const hasActiveFilters = Boolean(hasQuery || storeIds.length > 0 || dateFilter || category)

  // The category dropdown: sum per-slug first-page facets into curated groups,
  // show groups with offers, and always keep an active deep-link group
  // selectable even when it has 0 matches under other filters.
  const categoryCounts = firstPage?.categoryCounts
  const groupCounts = useMemo(() => {
    const counts = new Map<CategoryGroupKey, number>()
    for (const entry of categoryCounts ?? []) {
      const group = groupForSlug(entry.slug)
      if (!group) continue
      counts.set(group, (counts.get(group) ?? 0) + entry.count)
    }
    return counts
  }, [categoryCounts])
  const visibleGroups = CATEGORY_GROUPS.filter(
    (group) => (groupCounts.get(group.key) ?? 0) > 0 || group.key === category
  )
  // While the offers query is pending there is no facet data yet: render the
  // select with the data, like the result grid. Fewer than two non-empty
  // groups hide the select so a thin or uncategorised scope never shows a
  // one-option dropdown.
  const showCategorySelect =
    firstPage !== undefined && (visibleGroups.length >= 2 || category !== undefined)
  const categoryLabel = (key: CategoryGroupKey) => t(`promos.categories.${key}`)
  const selectCategory = (next: CategoryGroupKey | undefined) => {
    if (next === category) return
    updateSearch({ category: next })
  }

  // Category recovery chips on a query miss (#1136): group the relaxed
  // per-slug counts into curated groups, drop the active group, order by
  // count desc then CATEGORY_GROUPS order, and cap at three.
  const categorySuggestions = (() => {
    if (!firstPage || firstPage.items.length > 0 || fallback || !hasQuery) return undefined
    const counts = new Map<CategoryGroupKey, number>()
    for (const entry of firstPage.suggestionCategories ?? []) {
      const group = groupForSlug(entry.slug)
      if (!group || group === category) continue
      counts.set(group, (counts.get(group) ?? 0) + entry.count)
    }
    const ordered = CATEGORY_GROUPS.flatMap((group, order) => {
      const count = counts.get(group.key) ?? 0
      return count > 0 ? [{ category: group.key, count, order }] : []
    })
      .sort((a, b) => b.count - a.count || a.order - b.order)
      .slice(0, 3)
    if (ordered.length === 0) return undefined
    return ordered.map(({ category: key, count }) => ({
      category: key,
      label: categoryLabel(key),
      count,
    }))
  })()

  // One removable chip per text/date filter; the category select, store
  // select and sort keep their own controls, so the category is never
  // duplicated as a removable chip (owner refinement 2026-12-27).
  const activeChips: Array<{ key: 'q' | 'date'; name: string }> = []
  if (q) activeChips.push({ key: 'q', name: q })
  if (dateFilter) activeChips.push({ key: 'date', name: promoDateFilterLabel(dateFilter, locale) })
  const activeFilterCount = activeChips.length + (category ? 1 : 0)
  const removeChip = (key: 'q' | 'date') => {
    updateSearch(key === 'q' ? { q: undefined } : { date: undefined, dateTo: undefined })
  }

  // An empty promo window (meta loaded, promoRange null) closes the picker
  // instead of offering days that cannot have promos; StatePanel names the
  // window itself in a date-only miss (#1136).
  const { promoRange, dateNoWindow, disabledTriggerProps, noWindowMessage } = usePromoWindow(
    metaQuery.data
  )

  const resultCountParts = [
    t('promos.resultCount.base', {
      count: totalVerifiedInScope,
      shown: visibleOffers.length,
      total: totalVerifiedInScope,
    }),
  ]
  if (q) resultCountParts.push(t('promos.resultCount.queryClause', { query: q }))
  if (dateFilter) {
    resultCountParts.push(
      dateFilter.kind === 'range'
        ? t('promos.resultCount.rangeClause', {
            range: promoDateFilterLabel(dateFilter, locale),
          })
        : t('promos.resultCount.dateClause', {
            date: promoDateFilterLabel(dateFilter, locale),
          })
    )
  }
  const resultCountText = resultCountParts.join(' ')

  const isStaleFixture = activeFixture === 'stale'

  return (
    <div className="space-y-4">
      {/* Phones lead with the search field; the heading stays in the DOM and
          accessibility tree but is visually hidden below sm (#1114). */}
      <header className="sr-only sm:not-sr-only sm:mb-4 sm:flex sm:min-h-[44px] sm:items-center">
        <h1 className="font-display text-2xl font-bold tracking-tight text-a1-cream sm:text-[2rem]">
          {t('promos.title')}
        </h1>
      </header>

      {/* The title scrolls away; the discovery field stays floating. It shares
          the Home A1 sticky backdrop (`a1-searchwrap`). The 10px fade pad plus
          the 2px collapsed margin keeps the pill→slab gap at 12px (#1090). */}
      <div className="a1-searchwrap sticky top-0 z-30 -mx-4 -mt-4 mb-0.5 px-4 pb-2.5 pt-2 sm:-mt-2 sm:pt-0">
        <GlobalSearchBar />
      </div>

      {showOfflineSnapshotBanner && offersBannerSavedAt ? (
        <OfflineSnapshotBanner
          savedAt={offersBannerSavedAt}
          onRetry={retryPromosSnapshot}
          retrying={promosSnapshotRetrying}
        />
      ) : null}

      {isStaleFixture ? <StatusBanner status="stale" checkedAt={lastCheckedAt} /> : null}

      {/* Search + Filters — 12px below the search bar (#1090, was 24px in
          #1042): one compact gap shared with the Home hero. */}
      <section
        aria-label={t('promos.title')}
        className="a1-slab mt-0.5 space-y-2 rounded-[24px] p-4 text-a1-cream"
      >
        {stores.length > 1 ? (
          <EspressoMultiSelect
            ariaLabel={copy.promosStoreLabel}
            values={storeIds}
            onChange={(nextIds) =>
              updateSearch({ store: nextIds.length > 0 ? nextIds.join(',') : undefined })
            }
            options={stores.map((store) => ({ value: store.id, label: store.name }))}
            allLabel={copy.promosAllStores}
            selectedLabel={copy.promosStoresSelected}
          />
        ) : null}

        {/* One compact row: date trigger + sort side by side (#1042). At 320px
            the date keeps its intrinsic width and the sort label truncates;
            neither control wraps or overflows. */}
        <div className="flex items-center gap-2" data-testid="promos-filter-row">
          <button
            type="button"
            onClick={() => setDateModalOpen(true)}
            disabled={dateNoWindow}
            {...disabledTriggerProps}
            className={cn(
              'inline-flex min-h-[44px] min-w-0 max-w-[55%] shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold',
              dateNoWindow
                ? 'cursor-not-allowed border-a1-gold-line-soft bg-a1-wash-on-dark text-a1-muted opacity-60'
                : dateFilter
                  ? 'border-a1-gold-line-strong bg-a1-gold-wash-13 text-gold-soft hover:bg-a1-gold-wash-22'
                  : 'border-a1-gold-line-soft bg-a1-wash-on-dark text-a1-cream hover:bg-a1-wash-on-dark-strong'
            )}
          >
            <Calendar className="h-3.5 w-3.5 shrink-0 text-gold" aria-hidden="true" />
            <span className="truncate">{dateLabel}</span>
          </button>
          <EspressoSelect
            className="min-w-0 flex-1"
            ariaLabel={t('promos.sortLabel')}
            value={sort}
            onChange={(nextSort) => updateSearch({ sort: nextSort as OfferSort })}
            options={[
              ...(hasQuery ? [{ value: 'relevance', label: t('promos.sortRelevance') }] : []),
              { value: 'ending_soon', label: t('promos.sortEndingSoon') },
              { value: 'newest', label: t('promos.sortNewest') },
              { value: 'price_asc', label: t('promos.sortPriceAsc') },
              { value: 'price_desc', label: t('promos.sortPriceDesc') },
            ]}
          />
        </div>

        {noWindowMessage ? (
          <span id={PROMO_WINDOW_DESCRIPTION_ID} className="sr-only">
            {noWindowMessage}
          </span>
        ) : null}

        {showCategorySelect ? (
          <EspressoSelect
            className="w-full"
            ariaLabel={copy.promosCategoryLabel}
            value={category ?? ''}
            onChange={(next) => selectCategory(resolveCategoryGroup(next))}
            options={[
              { value: '', label: copy.promosAllCategories },
              ...visibleGroups.map((group) => ({
                value: group.key,
                label: categoryLabel(group.key),
              })),
            ]}
          />
        ) : null}

        {activeChips.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            {activeChips.map((chip) => (
              // The 44px wrapper gives the chip × a 44x44 hit area without
              // growing the visual pill (#1038).
              <span key={chip.key} className="inline-flex min-h-[44px] max-w-full items-center">
                <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-a1-gold-line-mid bg-a1-gold-wash-13 py-0.5 pl-3 pr-1 text-xs font-bold text-a1-cream">
                  <span className="truncate">{chip.name}</span>
                  <button
                    type="button"
                    onClick={() => removeChip(chip.key)}
                    aria-label={t('promos.chips.remove', { name: chip.name })}
                    className="grid h-11 w-11 shrink-0 -mx-2.5 -my-2.5 place-items-center rounded-full text-a1-muted transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </span>
              </span>
            ))}
            {activeFilterCount >= 2 ? (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex min-h-[44px] items-center rounded-full border border-a1-gold-line-strong bg-a1-gold-wash-13 px-3 text-xs font-bold text-a1-gold-hi transition-colors hover:bg-a1-gold-wash-22 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
              >
                {t('promos.chips.clearAll')}
              </button>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Results & 7-State Handling */}
      {offlineFilteredView ? (
        <StatePanel state="offline" onRetry={retryPromosSnapshot} />
      ) : offersQuery.isPending ? (
        <StatePanel state="loading" skeletonCount={6} />
      ) : offersQuery.isError ? (
        <StatePanel
          state={classifyApiError(offersQuery.error)}
          retryAfterSeconds={getRetryAfterSeconds(offersQuery.error)}
          onRetry={retryPromosSnapshot}
          lastSavedAt={
            isDefaultOffersView && classifyApiError(offersQuery.error) === 'offline'
              ? offersOfflineSavedAt
              : undefined
          }
        />
      ) : visibleOffers.length === 0 ? (
        hasActiveFilters || totalVerifiedInScope > 0 ? (
          <div className="space-y-5">
            <StatePanel
              state="no-filter-result"
              query={q}
              when={dateFilter}
              filtersActive={Boolean(storeIds.length > 0 || category)}
              window={promoRange}
              lastCheckedAt={lastCheckedAt}
              suggestions={suggestions}
              onSelectSuggestion={(term) => updateSearch({ q: term, sort: undefined })}
              categorySuggestions={categorySuggestions}
              onSelectCategorySuggestion={(nextCategory) =>
                updateSearch({
                  q: undefined,
                  category: resolveCategoryGroup(nextCategory),
                  sort: undefined,
                })
              }
              // No duplicate reset button on an empty search (#1049): the
              // filter bar owns filter removal (chip ×, plus Hapus semua when
              // two filters are active); the panel's button only covers
              // chip-less misses (e.g. a store- or category-only filter).
              onResetFilters={activeChips.length === 0 ? handleResetFilters : undefined}
            />
            {fallback && fallback.items.length > 0 ? (
              <section aria-labelledby="promos-fallback-heading" className="space-y-3">
                {/* A1 section heading: 20px white icon directly beside the cream
                    Fraunces title, no bordered chip box (wave 1 pattern). */}
                <div className="flex items-center gap-2">
                  <Tag className="h-5 w-5 shrink-0 text-white" aria-hidden="true" />
                  <h2
                    id="promos-fallback-heading"
                    className="min-w-0 font-display text-[clamp(17px,4.8vw,20px)] font-bold leading-[1.15] tracking-[-0.2px] text-a1-cream"
                  >
                    {t('promos.fallbackHeading', {
                      query: q,
                      category: formatCategorySlugLabel(fallback.categorySlug, locale),
                    })}
                  </h2>
                </div>
                <div
                  className={isCompactCards ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-3'}
                >
                  {fallback.items.map((offer) => (
                    <OfferTile
                      key={offer.offerId}
                      offer={offer}
                      asOf={offerAsOf}
                      enabledPublicStoreCount={enabledStoreCount}
                      isCheapestAcrossStores={isCheapestComparableOffer(fallback.items, offer)}
                      muted={isStaleFixture}
                      inShopping={personal.isOfferInShopping(offer.offerId)}
                      onToggleShopping={(item) => void personal.toggleOfferInShopping(item)}
                    />
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        ) : (
          <StatePanel state="empty" lastCheckedAt={lastCheckedAt} />
        )
      ) : (
        <div className="space-y-5">
          {/* One-store scopes hide the tile footer (UX_DESIGN_SYSTEM 5.1); the count
              line above the grid carries the shown/total result count. */}
          <p className="text-xs font-semibold text-a1-cream-2">{resultCountText}</p>

          <div className={isCompactCards ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-3'}>
            {visibleOffers.map((offer) => (
              <OfferTile
                key={offer.offerId}
                offer={offer}
                asOf={offerAsOf}
                enabledPublicStoreCount={enabledStoreCount}
                isCheapestAcrossStores={isCheapestComparableOffer(visibleOffers, offer)}
                muted={isStaleFixture}
                inShopping={personal.isOfferInShopping(offer.offerId)}
                onToggleShopping={(item) => void personal.toggleOfferInShopping(item)}
              />
            ))}
          </div>

          {offersQuery.hasNextPage && !hideLoadMore ? (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={offersQuery.isFetchingNextPage}
                onClick={() => void offersQuery.fetchNextPage()}
                className="a1-gold-cta inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl px-4 text-sm font-bold text-a1-espresso"
              >
                {offersQuery.isFetchingNextPage ? copy.promosLoadingMore : t('common.loadMore')}
              </button>
            </div>
          ) : null}
        </div>
      )}

      <DatePickerModal
        open={dateModalOpen}
        selectedDate={dateFilter?.kind === 'single' ? dateFilter.date : undefined}
        selectedRange={
          dateFilter?.kind === 'range' ? { from: dateFilter.from, to: dateFilter.to } : undefined
        }
        referenceDate={firstMeta?.asOf ?? metaQuery.data?.asOf}
        minDate={promoRange?.from}
        maxDate={promoRange?.to}
        onSelectDate={(nextDate) =>
          updateSearch(
            nextDate
              ? { date: nextDate, dateTo: undefined }
              : { date: undefined, dateTo: undefined }
          )
        }
        onSelectRange={(nextRange) =>
          updateSearch(
            nextRange
              ? { date: nextRange.from, dateTo: nextRange.to }
              : { date: undefined, dateTo: undefined }
          )
        }
        onClose={() => setDateModalOpen(false)}
      />
    </div>
  )
}
