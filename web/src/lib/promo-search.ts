import type { AppLocale } from '../i18n'
import { resolveCategoryGroup, type CategoryGroupKey } from '../features/catalog/category-groups'
import type { OfferSort } from './public-queries'
import {
  asOptionalSearchString,
  asOptionalStrictIsoDate,
  asOptionalUuid,
  asOptionalUuidCsv,
} from './search-params'
import { formatWibDate, formatWibDateRange } from './truth-formatters'

export interface PromosSearchState {
  q?: string
  region?: string
  /** Comma-separated store-source UUIDs (multi-toko filter); absent = all stores. */
  store?: string
  /** Inclusive WIB start date (single date when `dateTo` is absent). */
  date?: string
  /** Inclusive WIB range end; always paired with `date` and greater than it (#1140). */
  dateTo?: string
  sort?: OfferSort
  category?: CategoryGroupKey
}

export type PromoDateFilter =
  | { kind: 'single'; date: string }
  | { kind: 'range'; from: string; to: string }

const VALID_SORTS: readonly OfferSort[] = [
  'ending_soon',
  'newest',
  'price_asc',
  'price_desc',
  'relevance',
]

const PROMO_SEARCH_PARAM_ORDER = [
  'q',
  'region',
  'store',
  'date',
  'dateTo',
  'sort',
  'category',
] as const

type DateFilterFields = Pick<PromosSearchState, 'date' | 'dateTo'>

/**
 * Canonicalises the `date`/`dateTo` pair (#1140):
 * - `dateTo` without a valid `date` is dropped (no start, no range);
 * - an invalid `dateTo` is dropped, keeping the single `date`;
 * - `dateTo === date` collapses to a single date (`dateTo` dropped);
 * - a reversed pair is swapped so the canonical URL always has `date <= dateTo`;
 * - an invalid `date` drops both keys.
 */
function canonicalDateFields(raw: { date: unknown; dateTo: unknown }): DateFilterFields {
  const date = asOptionalStrictIsoDate(raw.date)
  const dateTo = asOptionalStrictIsoDate(raw.dateTo)
  if (date === undefined) {
    return { date: undefined, dateTo: undefined }
  }
  if (dateTo === undefined || dateTo === date) {
    return { date, dateTo: undefined }
  }
  return dateTo < date ? { date: dateTo, dateTo: date } : { date, dateTo }
}

/** Resolves the active date filter (single date or inclusive range) from raw search state. */
export function normalizePromoDateFilter(
  raw: Record<string, unknown>
): PromoDateFilter | undefined {
  const { date, dateTo } = canonicalDateFields({ date: raw.date, dateTo: raw.dateTo })
  if (date === undefined) return undefined
  return dateTo !== undefined ? { kind: 'range', from: date, to: dateTo } : { kind: 'single', date }
}

/** Canonical search fields for a date filter; both keys are always explicit. */
export function promoDateFilterToSearch(filter: PromoDateFilter | undefined): DateFilterFields {
  if (filter === undefined) {
    return { date: undefined, dateTo: undefined }
  }
  return filter.kind === 'range'
    ? { date: filter.from, dateTo: filter.to }
    : { date: filter.date, dateTo: undefined }
}

/** The as-of anchor for the offers/meta query: single date or range start. */
export function promoDateFilterAsOf(filter: PromoDateFilter | undefined): string | undefined {
  if (filter === undefined) return undefined
  return filter.kind === 'range' ? filter.from : filter.date
}

/**
 * Formats the active date filter for display: full weekday date for a single
 * date, inclusive range (duplicate year omitted) for a range. Pass
 * `{ year: false }` for the compact slab trigger.
 */
export function promoDateFilterLabel(
  filter: PromoDateFilter,
  locale: AppLocale,
  options: { year?: boolean } = {}
): string {
  if (filter.kind === 'single') {
    return formatWibDate(filter.date, locale, options)
  }
  return formatWibDateRange(filter.from, filter.to, locale, options)
}

/**
 * Canonicalises the Promo explorer search state. Returns every key explicitly
 * (undefined included) so route validation overwrites rejected raw values; the
 * same rules run when the shell persists the last filter/search state.
 */
export function normalizePromoSearch(raw: Record<string, unknown>): PromosSearchState {
  const q = asOptionalSearchString(raw.q)
  const region = asOptionalUuid(raw.region)
  const store = asOptionalUuidCsv(raw.store)
  const { date, dateTo } = canonicalDateFields({ date: raw.date, dateTo: raw.dateTo })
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

  return { q, region, store, date, dateTo, sort: normalizedSort, category }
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
