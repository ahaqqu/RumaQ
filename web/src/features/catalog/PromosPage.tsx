import { useMemo, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Calendar, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { EspressoSelect } from '../../components/EspressoSelect'
import { GlobalSearchBar } from '../../components/GlobalSearchBar'
import { OfferTile } from '../../components/OfferTile'
import { ScopeBar } from '../../components/ScopeBar'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { usePersonalActions } from '../../lib/personal-actions'
import {
  PROMO_WINDOW_DESCRIPTION_ID,
  publicMetaQueryOptions,
  publicOffersInfiniteQueryOptions,
  usePromoWindow,
  type OfferSort,
} from '../../lib/public-queries'
import { formatWibDate, formatWibDateRange } from '../../lib/truth-formatters'
import { DatePickerModal } from './DatePickerModal'
import { formatCategorySlugLabel, getCatalogCopy } from './catalog-copy'
import {
  getPrimaryOfferPriceNumber,
  getRetryAfterSeconds,
  isCheapestComparableOffer,
  resolveEffectiveRegionId,
  resolveLastCheckedAt,
  resolveRegionName,
  resolveStoreList,
} from './catalog-utils'

export interface PromosSearchState {
  q?: string
  region?: string
  store?: string
  date?: string
  sort?: OfferSort
}

export interface PromosPageProps {
  search: PromosSearchState
}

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
 * URL-backed Promo Explorer (/promos) with ScopeBar, category chips (including null-category items),
 * accessible WIB date picker modal, condition & sort filters, and cursor pagination.
 */
export function PromosPage({ search }: PromosPageProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)
  const navigate = useNavigate()
  const { regionId: shellRegionId, activeFixture } = useAppShell()

  const [dateModalOpen, setDateModalOpen] = useState(false)

  const metaQuery = useQuery({
    ...publicMetaQueryOptions(search.date),
    staleTime: activeFixture ? 0 : 60_000,
  })

  const rawSelectedRegion = search.region ?? shellRegionId
  const effectiveRegionId = resolveEffectiveRegionId(metaQuery.data, rawSelectedRegion)
  const hasQuery = Boolean(search.q && search.q.trim().length > 0)
  const defaultSort: OfferSort = hasQuery ? 'relevance' : 'ending_soon'
  const sort: OfferSort = search.sort ?? defaultSort

  const offersQuery = useInfiniteQuery({
    ...publicOffersInfiniteQueryOptions({
      regionId: rawSelectedRegion,
      storeSourceId: search.store,
      q: search.q,
      sort,
      asOf: search.date,
    }),
    staleTime: activeFixture ? 0 : 30_000,
  })

  const personal = usePersonalActions(effectiveRegionId)

  const updateSearch = (patch: Partial<PromosSearchState>) => {
    const merged: PromosSearchState = {
      ...search,
      ...patch,
    }
    const clean: PromosSearchState = {}
    if (merged.q && merged.q.trim().length > 0) clean.q = merged.q.trim()
    if (merged.region) clean.region = merged.region
    if (merged.store) clean.store = merged.store
    if (merged.date) clean.date = merged.date
    const mergedHasQuery = Boolean(merged.q && merged.q.trim().length > 0)
    const mergedDefaultSort: OfferSort = mergedHasQuery ? 'relevance' : 'ending_soon'
    if (merged.sort && merged.sort !== mergedDefaultSort) clean.sort = merged.sort

    void navigate({
      to: '/promos',
      search: clean,
    })
  }

  const handleResetFilters = () => {
    void navigate({
      to: '/promos',
      search: search.region ? { region: search.region } : {},
    })
  }

  const allLoadedItems = useMemo(
    () => offersQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [offersQuery.data]
  )
  const firstPage = offersQuery.data?.pages[0]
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
  const regionName = resolveRegionName(metaQuery.data, effectiveRegionId)
  // The scope line names the store the prices come from — the selected store, the single
  // store in scope, or all stores; the region goes in the scope line, never a hardcoded
  // retailer (UX_DESIGN_SYSTEM 5.1). A selected store resolves against the unscoped list:
  // the offers query sends storeSourceId verbatim, so the name must match it even when the
  // store sits outside the effective region. The single-store rule applies only when no
  // store is selected.
  const allStores = resolveStoreList(metaQuery.data, null)
  const scopedStore = search.store
    ? allStores.find((store) => store.id === search.store)
    : stores.length === 1
      ? stores[0]
      : undefined
  const scopeStoreName = scopedStore?.name ?? copy.promosAllStores

  // Client-side date filtering that extends the API query params (fixture mode).
  const visibleOffers = useMemo(() => {
    let filtered = allLoadedItems

    if (search.date && activeFixture) {
      const targetDate = search.date
      filtered = filtered.filter(
        (offer) => offer.validFrom <= targetDate && targetDate <= offer.validUntilInclusive
      )
    }

    return activeFixture ? sortOffersClientSide(filtered, sort) : filtered
  }, [activeFixture, allLoadedItems, search.date, sort])

  const hasActiveFilters = Boolean(
    (search.q && search.q.trim().length > 0) || search.store || search.date
  )

  const filterSummaryParts: string[] = []
  if (search.q) filterSummaryParts.push(search.q)
  if (search.date) filterSummaryParts.push(formatWibDate(search.date, locale))
  const activeFilterSummary = filterSummaryParts.join(' · ')

  // One removable chip per user-facing filter; the store select and sort
  // keep their own controls.
  const activeChips: Array<{ key: 'q' | 'date'; name: string }> = []
  if (search.q) activeChips.push({ key: 'q', name: search.q })
  if (search.date) activeChips.push({ key: 'date', name: formatWibDate(search.date, locale) })
  const removeChip = (key: 'q' | 'date') => {
    updateSearch(key === 'q' ? { q: undefined } : { date: undefined })
  }

  // An empty promo window (meta loaded, promoRange null) closes the picker
  // instead of offering days that cannot have promos; a set window names
  // itself in the date no-result state, but only when the date is the only
  // possible cause of the miss (not under a query or store miss).
  const { promoRange, dateNoWindow, disabledTriggerProps, noWindowMessage } = usePromoWindow(
    metaQuery.data
  )
  const dateNoResultNote =
    search.date && !search.q && !search.store && promoRange
      ? t('promos.noPromoOnDate', {
          date: formatWibDate(search.date, locale),
          range: formatWibDateRange(promoRange.from, promoRange.to, locale),
        })
      : undefined

  const isStaleFixture = activeFixture === 'stale'

  return (
    <div className="space-y-4">
      <header className="flex min-h-[44px] items-center">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-[2rem]">
          {t('promos.title')}
        </h1>
      </header>

      {/* The title scrolls away; the discovery field stays floating. */}
      <div className="sticky top-2 z-30 -mx-4 -mt-2 px-4">
        <GlobalSearchBar />
      </div>

      {isStaleFixture ? <StatusBanner status="stale" checkedAt={lastCheckedAt} /> : null}

      {/* Search + Filters */}
      <section
        aria-label={t('promos.title')}
        className="space-y-2 rounded-[24px] bg-[linear-gradient(145deg,#28221E,#1A1513)] p-4 text-ink-on-dark shadow-[0_16px_32px_rgba(27,22,20,0.18)]"
      >
        {/* Store + date + reset */}
        <div className="flex items-center gap-2">
          {stores.length > 1 ? (
            <EspressoSelect
              className="flex-1"
              ariaLabel={copy.promosStoreLabel}
              value={search.store ?? ''}
              onChange={(nextStore) => updateSearch({ store: nextStore || undefined })}
              options={[
                { value: '', label: copy.promosAllStores },
                ...stores.map((store) => ({ value: store.id, label: store.name })),
              ]}
            />
          ) : null}

          <button
            type="button"
            onClick={() => setDateModalOpen(true)}
            disabled={dateNoWindow}
            {...disabledTriggerProps}
            className={cn(
              'inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors',
              dateNoWindow
                ? 'cursor-not-allowed border-white/15 bg-white/[0.08] text-ink-muted-dark opacity-60'
                : search.date
                  ? 'border-gold/50 bg-gold/20 text-gold'
                  : 'border-white/15 bg-white/[0.08] text-ink-on-dark hover:bg-white/[0.14]'
            )}
          >
            <Calendar className="h-3.5 w-3.5 shrink-0 text-gold" aria-hidden="true" />
            <span>
              {search.date
                ? copy.promosActiveDateChip(formatWibDate(search.date, locale))
                : t('promos.pickDate')}
            </span>
          </button>
          {noWindowMessage ? (
            <span id={PROMO_WINDOW_DESCRIPTION_ID} className="sr-only">
              {noWindowMessage}
            </span>
          ) : null}
        </div>

        {activeChips.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            {activeChips.map((chip) => (
              <span
                key={chip.key}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-white/15 bg-white/[0.08] py-0.5 pl-3 pr-1 text-xs font-bold text-ink-on-dark"
              >
                <span className="truncate">{chip.name}</span>
                <button
                  type="button"
                  onClick={() => removeChip(chip.key)}
                  aria-label={t('promos.chips.remove', { name: chip.name })}
                  className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-ink-muted-dark transition-colors hover:text-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </span>
            ))}
            {activeChips.length >= 2 ? (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex min-h-[36px] items-center rounded-full border border-gold/50 px-3 text-xs font-bold text-gold transition-colors hover:bg-gold/20"
              >
                {t('promos.chips.clearAll')}
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Sort */}
        <EspressoSelect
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
      </section>

      {/* Results & 7-State Handling */}
      {/* The scope line renders once above every /promos state — loading, error, empty,
          no-filter-result, and the list — so the store, region, count, and freshness are
          always named. It waits for meta: before meta resolves the scope is unknown, and
          printing the fallback would claim "Semua toko · semua wilayah" for a moment. */}
      {metaQuery.data ? (
        <ScopeBar
          storeName={scopeStoreName}
          regionName={regionName}
          verifiedOfferCount={totalVerifiedInScope}
          lastCheckedAt={lastCheckedAt}
        />
      ) : null}

      {offersQuery.isPending ? (
        <StatePanel state="loading" skeletonCount={6} />
      ) : offersQuery.isError ? (
        <StatePanel
          state={classifyApiError(offersQuery.error)}
          retryAfterSeconds={getRetryAfterSeconds(offersQuery.error)}
          onRetry={() => void offersQuery.refetch()}
        />
      ) : visibleOffers.length === 0 ? (
        hasActiveFilters || totalVerifiedInScope > 0 ? (
          <div className="space-y-5">
            <StatePanel
              state="no-filter-result"
              query={activeFilterSummary}
              note={dateNoResultNote}
              suggestions={suggestions}
              onSelectSuggestion={(term) => updateSearch({ q: term, sort: undefined })}
              onResetFilters={handleResetFilters}
            />
            {fallback && fallback.items.length > 0 ? (
              <section aria-labelledby="promos-fallback-heading" className="space-y-3">
                <h2
                  id="promos-fallback-heading"
                  className="font-display text-lg font-bold text-ink"
                >
                  {t('promos.fallbackHeading', {
                    query: search.q?.trim() ?? '',
                    category: formatCategorySlugLabel(fallback.categorySlug),
                  })}
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  {fallback.items.map((offer) => (
                    <OfferTile
                      key={offer.offerId}
                      offer={offer}
                      asOf={search.date}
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
          {/* One-store scopes hide the tile footer (UX_DESIGN_SYSTEM 5.1); the page scope
              line above the results carries the store, region, count, and freshness. */}
          <p className="text-xs font-semibold text-ink-2">
            {t('common.showingCount', {
              shown: visibleOffers.length,
              total: totalVerifiedInScope,
            })}
          </p>

          <div className="grid grid-cols-2 gap-3">
            {visibleOffers.map((offer) => (
              <OfferTile
                key={offer.offerId}
                offer={offer}
                asOf={search.date}
                enabledPublicStoreCount={enabledStoreCount}
                isCheapestAcrossStores={isCheapestComparableOffer(visibleOffers, offer)}
                muted={isStaleFixture}
                inShopping={personal.isOfferInShopping(offer.offerId)}
                onToggleShopping={(item) => void personal.toggleOfferInShopping(item)}
              />
            ))}
          </div>

          {offersQuery.hasNextPage ? (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={offersQuery.isFetchingNextPage}
                onClick={() => void offersQuery.fetchNextPage()}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-6 text-sm font-bold text-ink hover:bg-surface-2 disabled:opacity-60"
              >
                {offersQuery.isFetchingNextPage ? copy.promosLoadingMore : t('common.loadMore')}
              </button>
            </div>
          ) : null}
        </div>
      )}

      <DatePickerModal
        open={dateModalOpen}
        selectedDate={search.date}
        referenceDate={firstMeta?.asOf ?? metaQuery.data?.asOf}
        minDate={promoRange?.from}
        maxDate={promoRange?.to}
        onSelectDate={(nextDate) => updateSearch({ date: nextDate })}
        onClose={() => setDateModalOpen(false)}
      />
    </div>
  )
}
