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

function asOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function validatePromosSearch(raw: Record<string, unknown>): PromosSearchState {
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

  return {
    ...(q ? { q } : {}),
    ...(region ? { region } : {}),
    ...(store ? { store } : {}),
    ...(date ? { date } : {}),
    ...(sort && sort !== defaultSort ? { sort } : {}),
  }
}

function PromosRouteComponent() {
  const search = Route.useSearch()
  return <PromosPage search={search} />
}

export const Route = createFileRoute('/promos')({
  validateSearch: validatePromosSearch,
  component: PromosRouteComponent,
})
