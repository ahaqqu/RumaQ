import { useMemo, useState, type FormEvent } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { Calendar, Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { OfferCard } from '../../components/OfferCard'
import { ScopeBar } from '../../components/ScopeBar'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { usePersonalActions } from '../../lib/personal-actions'
import {
  publicMetaQueryOptions,
  publicOffersInfiniteQueryOptions,
  type OfferSort,
} from '../../lib/public-queries'
import { formatWibDate } from '../../lib/truth-formatters'
import { DatePickerModal } from './DatePickerModal'
import { formatCategorySlugLabel, getCatalogCopy } from './catalog-copy'
import {
  getPrimaryOfferPriceNumber,
  getRetryAfterSeconds,
  hasComparableMultiStoreOffer,
  resolveEffectiveRegionId,
  resolveLastCheckedAt,
  resolveRegionList,
  resolveRegionName,
  resolveStoreList,
} from './catalog-utils'

export type PromoConditionFilter = 'all' | 'shelf' | 'member' | 'multi_buy'
export const UNCATEGORIZED_FILTER_VALUE = '__uncategorized__'

export interface PromosSearchState {
  q?: string
  region?: string
  store?: string
  category?: string
  date?: string
  condition?: PromoConditionFilter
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
  const { regionId: shellRegionId, setRegionId: setShellRegionId, activeFixture } = useAppShell()

  const [queryDraft, setQueryDraft] = useState(search.q ?? '')
  const [mirroredQuery, setMirroredQuery] = useState(search.q ?? '')
  const [dateModalOpen, setDateModalOpen] = useState(false)

  if ((search.q ?? '') !== mirroredQuery) {
    setMirroredQuery(search.q ?? '')
    setQueryDraft(search.q ?? '')
  }

  const metaQuery = useQuery({
    ...publicMetaQueryOptions(search.date),
    staleTime: activeFixture ? 0 : 60_000,
  })

  const rawSelectedRegion = search.region ?? shellRegionId
  const effectiveRegionId = resolveEffectiveRegionId(metaQuery.data, rawSelectedRegion)
  const condition: PromoConditionFilter = search.condition ?? 'all'
  const sort: OfferSort = search.sort ?? 'ending_soon'

  const offersQuery = useInfiniteQuery({
    ...publicOffersInfiniteQueryOptions({
      regionId: rawSelectedRegion,
      storeSourceId: search.store,
      q: search.q,
      memberOnly: condition === 'member',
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
    if (merged.category) clean.category = merged.category
    if (merged.date) clean.date = merged.date
    if (merged.condition && merged.condition !== 'all') clean.condition = merged.condition
    if (merged.sort && merged.sort !== 'ending_soon') clean.sort = merged.sort

    void navigate({
      to: '/promos',
      search: clean,
    })
  }

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    updateSearch({ q: queryDraft.trim() || undefined })
  }

  const handleResetFilters = () => {
    setQueryDraft('')
    void navigate({
      to: '/promos',
      search: search.region ? { region: search.region } : {},
    })
  }

  const allLoadedItems = useMemo(
    () => offersQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [offersQuery.data]
  )
  const firstMeta = offersQuery.data?.pages[0]?.meta
  const totalVerifiedInScope = firstMeta?.totalVerifiedInScope ?? allLoadedItems.length
  const lastCheckedAt =
    firstMeta?.lastCheckedAt ?? resolveLastCheckedAt(metaQuery.data, effectiveRegionId)
  const enabledStoreCount =
    firstMeta?.enabledPublicStoreCount ?? metaQuery.data?.enabledPublicStoreCount ?? 1

  const regions = resolveRegionList(metaQuery.data)
  const stores = resolveStoreList(metaQuery.data, effectiveRegionId)
  const regionName = resolveRegionName(metaQuery.data, effectiveRegionId)
  const scopeLabel = t('truth.scopeLine', {
    store: 'Superindo',
    region: regionName ?? t('nav.allRegions'),
  })

  // Category chips derived from loaded offers; default "all" includes null categories.
  const { categories, hasUncategorized } = useMemo(() => {
    const slugSet = new Set<string>()
    let foundNull = false
    for (const offer of allLoadedItems) {
      if (offer.product.categorySlug) {
        slugSet.add(offer.product.categorySlug)
      } else {
        foundNull = true
      }
    }
    return {
      categories: Array.from(slugSet).sort(),
      hasUncategorized: foundNull,
    }
  }, [allLoadedItems])

  // Apply client-side filters that extend API query params (date in fixture mode, category, condition)
  const visibleOffers = useMemo(() => {
    let filtered = allLoadedItems

    if (search.date && activeFixture) {
      const targetDate = search.date
      filtered = filtered.filter(
        (offer) => offer.validFrom <= targetDate && targetDate <= offer.validUntilInclusive
      )
    }

    if (search.category === UNCATEGORIZED_FILTER_VALUE) {
      filtered = filtered.filter((offer) => offer.product.categorySlug === null)
    } else if (search.category) {
      filtered = filtered.filter((offer) => offer.product.categorySlug === search.category)
    }

    if (condition === 'shelf') {
      filtered = filtered.filter(
        (offer) => !offer.memberRequired && offer.prices.some((p) => p.basis === 'shelf')
      )
    } else if (condition === 'multi_buy') {
      filtered = filtered.filter(
        (offer) => offer.multiBuyQuantity !== null && offer.multiBuyQuantity >= 2
      )
    }

    return activeFixture ? sortOffersClientSide(filtered, sort) : filtered
  }, [activeFixture, allLoadedItems, condition, search.category, search.date, sort])

  const hasActiveFilters = Boolean(
    (search.q && search.q.trim().length > 0) ||
    search.store ||
    search.category ||
    search.date ||
    condition !== 'all'
  )

  const filterSummaryParts: string[] = []
  if (search.q) filterSummaryParts.push(search.q)
  if (search.date) filterSummaryParts.push(formatWibDate(search.date, locale))
  if (search.category === UNCATEGORIZED_FILTER_VALUE) {
    filterSummaryParts.push(t('common.uncategorized'))
  } else if (search.category) {
    filterSummaryParts.push(formatCategorySlugLabel(search.category))
  }
  const activeFilterSummary = filterSummaryParts.join(' · ')

  const isStaleFixture = activeFixture === 'stale'

  return (
    <div className="space-y-5">
      <header className="space-y-1.5">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-[2rem]">
          {t('promos.title')}
        </h1>
        <p className="text-sm text-ink-2">{t('promos.subtitle')}</p>
      </header>

      <ScopeBar
        regionName={regionName}
        verifiedOfferCount={totalVerifiedInScope}
        lastCheckedAt={lastCheckedAt}
      />

      {isStaleFixture ? <StatusBanner status="stale" checkedAt={lastCheckedAt} /> : null}

      {/* Search + Filters */}
      <section
        aria-label={t('promos.title')}
        className="space-y-3 rounded-2xl border border-line bg-surface p-4"
      >
        <form onSubmit={handleSearchSubmit} className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor="promos-search-input" className="sr-only">
            {t('nav.searchPlaceholder')}
          </label>
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-placeholder-dark"
              aria-hidden="true"
            />
            <input
              id="promos-search-input"
              type="search"
              value={queryDraft}
              onChange={(event) => setQueryDraft(event.target.value)}
              placeholder={t('nav.searchPlaceholder')}
              className="min-h-[44px] w-full rounded-xl bg-dark pl-10 pr-4 text-sm font-medium text-ink-on-dark placeholder:text-placeholder-dark"
            />
          </div>
          <button
            type="submit"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-berry px-5 text-sm font-bold text-white hover:bg-berry-deep"
          >
            {t('nav.searchSubmit')}
          </button>
          {hasActiveFilters ? (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              <span>{t('common.resetFilters')}</span>
            </button>
          ) : null}
        </form>

        {/* Region, Store, Date, Sort controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          {regions.length > 1 ? (
            <div className="flex items-center gap-1.5">
              <label htmlFor="promos-region-select" className="sr-only">
                {t('nav.regionLabel')}
              </label>
              <select
                id="promos-region-select"
                value={rawSelectedRegion ?? ''}
                onChange={(event) => {
                  const next = event.target.value || undefined
                  setShellRegionId(next ?? null)
                  updateSearch({ region: next, store: undefined })
                }}
                className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink"
              >
                <option value="">{copy.promosScopeAllRegions}</option>
                {regions.map((region) => (
                  <option key={region.id} value={region.id}>
                    {region.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {stores.length > 1 ? (
            <div className="flex items-center gap-1.5">
              <label htmlFor="promos-store-select" className="sr-only">
                {copy.promosStoreLabel}
              </label>
              <select
                id="promos-store-select"
                value={search.store ?? ''}
                onChange={(event) => updateSearch({ store: event.target.value || undefined })}
                className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink"
              >
                <option value="">{copy.promosAllStores}</option>
                {stores.map((store) => (
                  <option key={store.id} value={store.id}>
                    {store.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => setDateModalOpen(true)}
            className={cn(
              'inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 text-xs font-bold transition-colors',
              search.date
                ? 'border-berry bg-berry-soft text-berry-deep'
                : 'border-line-control bg-surface text-ink hover:bg-surface-2'
            )}
          >
            <Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {search.date
                ? copy.promosActiveDateChip(formatWibDate(search.date, locale))
                : t('promos.pickDate')}
            </span>
          </button>

          <div className="ml-auto flex items-center gap-2">
            <label htmlFor="promos-sort-select" className="text-xs font-bold text-ink-2">
              {t('promos.sortLabel')}
            </label>
            <select
              id="promos-sort-select"
              value={sort}
              onChange={(event) => updateSearch({ sort: event.target.value as OfferSort })}
              className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink"
            >
              <option value="ending_soon">{t('promos.sortEndingSoon')}</option>
              <option value="newest">{t('promos.sortNewest')}</option>
              <option value="price_asc">{t('promos.sortPriceAsc')}</option>
              <option value="price_desc">{t('promos.sortPriceDesc')}</option>
            </select>
          </div>
        </div>

        {/* Condition filter chips */}
        <div
          role="group"
          aria-label={copy.promosConditionLabel}
          className="flex flex-wrap items-center gap-2"
        >
          {(
            [
              { value: 'all', label: t('promos.conditionAll') },
              { value: 'shelf', label: t('promos.conditionShelf') },
              { value: 'member', label: t('promos.conditionMember') },
              { value: 'multi_buy', label: t('promos.conditionMultiBuy') },
            ] as const
          ).map((item) => {
            const active = condition === item.value
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                onClick={() => updateSearch({ condition: item.value })}
                className={cn(
                  'inline-flex min-h-[44px] items-center rounded-full border px-3.5 text-xs font-bold transition-colors',
                  active
                    ? 'border-berry bg-berry text-white'
                    : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                )}
              >
                {item.label}
              </button>
            )
          })}
        </div>

        {/* Category chips (default "Semua" includes null-category items cleanly) */}
        {categories.length > 0 || hasUncategorized || search.category ? (
          <div
            role="group"
            aria-label={copy.promosCategoryLabel}
            className="flex flex-wrap items-center gap-2 border-t border-line pt-3"
          >
            <button
              type="button"
              aria-pressed={!search.category}
              onClick={() => updateSearch({ category: undefined })}
              className={cn(
                'inline-flex min-h-[44px] items-center rounded-full border px-3.5 text-xs font-bold transition-colors',
                !search.category
                  ? 'border-dark bg-dark text-ink-on-dark'
                  : 'border-line-control bg-surface text-ink hover:bg-surface-2'
              )}
            >
              {t('common.allCategories')}
            </button>
            {categories.map((slug) => {
              const active = search.category === slug
              return (
                <button
                  key={slug}
                  type="button"
                  aria-pressed={active}
                  onClick={() => updateSearch({ category: slug })}
                  className={cn(
                    'inline-flex min-h-[44px] items-center rounded-full border px-3.5 text-xs font-bold transition-colors',
                    active
                      ? 'border-dark bg-dark text-ink-on-dark'
                      : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                  )}
                >
                  {formatCategorySlugLabel(slug)}
                </button>
              )
            })}
            {hasUncategorized || search.category === UNCATEGORIZED_FILTER_VALUE ? (
              <button
                type="button"
                aria-pressed={search.category === UNCATEGORIZED_FILTER_VALUE}
                onClick={() => updateSearch({ category: UNCATEGORIZED_FILTER_VALUE })}
                className={cn(
                  'inline-flex min-h-[44px] items-center rounded-full border px-3.5 text-xs font-bold transition-colors',
                  search.category === UNCATEGORIZED_FILTER_VALUE
                    ? 'border-dark bg-dark text-ink-on-dark'
                    : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                )}
              >
                {t('common.uncategorized')}
              </button>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Results & 7-State Handling */}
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
          <StatePanel
            state="no-filter-result"
            query={activeFilterSummary}
            scopeLabel={scopeLabel}
            onResetFilters={handleResetFilters}
          />
        ) : (
          <StatePanel state="empty" scopeLabel={scopeLabel} lastCheckedAt={lastCheckedAt} />
        )
      ) : (
        <div className="space-y-5">
          <p className="text-xs font-semibold text-ink-2">
            {t('common.showingCount', {
              shown: visibleOffers.length,
              total: totalVerifiedInScope,
            })}
          </p>

          <div className="grid grid-cols-1 gap-4 min-[360px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visibleOffers.map((offer) => (
              <OfferCard
                key={offer.offerId}
                offer={offer}
                enabledPublicStoreCount={enabledStoreCount}
                isCheapestAcrossStores={hasComparableMultiStoreOffer(
                  visibleOffers,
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
        onSelectDate={(nextDate) => updateSearch({ date: nextDate })}
        onClose={() => setDateModalOpen(false)}
      />
    </div>
  )
}
