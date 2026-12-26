import { createFileRoute } from '@tanstack/react-router'
import { resolveCategoryGroup } from '../features/catalog/category-groups'
import { PromosPage, type PromosSearchState } from '../features/catalog/PromosPage'
import type { OfferSort } from '../lib/public-queries'
import { asOptionalSearchString } from '../lib/search-params'

const VALID_SORTS: readonly OfferSort[] = [
  'ending_soon',
  'newest',
  'price_asc',
  'price_desc',
  'relevance',
]

export function validatePromosSearch(raw: Record<string, unknown>): PromosSearchState {
  const q = asOptionalSearchString(raw.q)
  const region = asOptionalSearchString(raw.region)
  const store = asOptionalSearchString(raw.store)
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

  // Return every key explicitly (undefined included): the router merges the
  // validated object over the raw search, and an omitted key would leave a
  // rejected raw value (e.g. `date=123` or `sort=123`) in place.
  return { q, region, store, date, sort: normalizedSort, category }
}

function PromosRouteComponent() {
  const search = Route.useSearch()
  return <PromosPage search={search} />
}

export const Route = createFileRoute('/promos')({
  validateSearch: validatePromosSearch,
  component: PromosRouteComponent,
})
