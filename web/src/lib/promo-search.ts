import { resolveCategoryGroup, type CategoryGroupKey } from '../features/catalog/category-groups'
import type { OfferSort } from './public-queries'
import { asOptionalSearchString, asOptionalUuid } from './search-params'

export interface PromosSearchState {
  q?: string
  region?: string
  store?: string
  date?: string
  sort?: OfferSort
  category?: CategoryGroupKey
}

const VALID_SORTS: readonly OfferSort[] = [
  'ending_soon',
  'newest',
  'price_asc',
  'price_desc',
  'relevance',
]

const PROMO_SEARCH_PARAM_ORDER = ['q', 'region', 'store', 'date', 'sort', 'category'] as const

/**
 * Canonicalises the Promo explorer search state. Returns every key explicitly
 * (undefined included) so route validation overwrites rejected raw values; the
 * same rules run when the shell persists the last filter/search state.
 */
export function normalizePromoSearch(raw: Record<string, unknown>): PromosSearchState {
  const q = asOptionalSearchString(raw.q)
  const region = asOptionalUuid(raw.region)
  const store = asOptionalUuid(raw.store)
  const rawDate = asOptionalSearchString(raw.date)
  const date = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : undefined
  const rawSort = asOptionalSearchString(raw.sort)
  const category = resolveCategoryGroup(raw.category)
  const parsedSort =
    rawSort && (VALID_SORTS as readonly string[]).includes(rawSort)
      ? (rawSort as OfferSort)
      : undefined
  // Without a query there is no relevance ranking to offer; the default sort
  // is ending_soon. With a query the default is relevance, so an explicit
  // ending_soon (or any other choice) must survive in the URL.
  const sort = parsedSort === 'relevance' && !q ? undefined : parsedSort
  const defaultSort: OfferSort = q ? 'relevance' : 'ending_soon'
  const normalizedSort = sort && sort !== defaultSort ? sort : undefined

  return { q, region, store, date, sort: normalizedSort, category }
}

export function hasPromoSearch(search: PromosSearchState): boolean {
  return Object.values(search).some((value) => value !== undefined)
}

/**
 * Shared scroll-restoration key for `/promos`: the same filter/search state
 * always maps to one key, so going Home and tapping Promo again restores the
 * previous scroll position instead of starting a fresh history-entry key.
 */
export function promoScrollRestorationKey(raw: Record<string, unknown>): string {
  const search = normalizePromoSearch(raw)
  const params = new URLSearchParams()
  for (const key of PROMO_SEARCH_PARAM_ORDER) {
    const value = search[key]
    if (value !== undefined) {
      params.set(key, value)
    }
  }
  const query = params.toString()
  return query ? `/promos?${query}` : '/promos'
}
