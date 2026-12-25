import { createFileRoute } from '@tanstack/react-router'
import { PromosPage, type PromosSearchState } from '../features/catalog/PromosPage'
import type { OfferSort } from '../lib/public-queries'

const VALID_SORTS: readonly OfferSort[] = [
  'ending_soon',
  'newest',
  'price_asc',
  'price_desc',
  'relevance',
]

/**
 * Reads an optional string search param. The router's default search parser
 * turns bare numeric params (`?q=365`) into numbers, so finite numbers are
 * stringified here rather than dropped — the router merges the validated
 * object over the raw search, so a dropped value would still leak through.
 */
function asOptionalString(value: unknown): string | undefined {
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' && Number.isFinite(value)
        ? String(value)
        : undefined
  if (text === undefined) {
    return undefined
  }
  const trimmed = text.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

export function validatePromosSearch(raw: Record<string, unknown>): PromosSearchState {
  const q = asOptionalString(raw.q)
  const region = asOptionalString(raw.region)
  const store = asOptionalString(raw.store)
  const rawDate = asOptionalString(raw.date)
  const date = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : undefined
  const rawSort = asOptionalString(raw.sort)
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

  // Return every key explicitly (undefined included): the router merges the
  // validated object over the raw search, and an omitted key would leave a
  // rejected raw value (e.g. `date=123` or `sort=123`) in place.
  return { q, region, store, date, sort: normalizedSort }
}

function PromosRouteComponent() {
  const search = Route.useSearch()
  return <PromosPage search={search} />
}

export const Route = createFileRoute('/promos')({
  validateSearch: validatePromosSearch,
  component: PromosRouteComponent,
})
