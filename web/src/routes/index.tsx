import { createFileRoute } from '@tanstack/react-router'
import { HomePage } from '../features/catalog/HomePage'
import { normalizePromoDateFilter, promoDateFilterToSearch } from '../lib/promo-search'

export interface HomeSearchState {
  date?: string
  /** Inclusive range end paired with `date` (#1140); absent = single date. */
  dateTo?: string
  /** Legacy range keys: explicitly cleared so they never linger in the URL. */
  from?: undefined
  to?: undefined
}

export function validateHomeSearch(raw: Record<string, unknown>): HomeSearchState {
  // Legacy range links (`/?from=…&to=…`) normalise once to the single
  // `date`, preferring `to` — Home sent only `to ?? from` as asOf anyway.
  const filter = normalizePromoDateFilter({
    date: raw.date ?? raw.to ?? raw.from,
    dateTo: raw.dateTo,
  })
  // Return every key explicitly (undefined included): the router merges the
  // validated object over the raw search, so omitted keys would leave raw
  // values (e.g. `/?date=123` or legacy `to`) in the URL.
  return { ...promoDateFilterToSearch(filter), from: undefined, to: undefined }
}

function HomeRouteComponent() {
  const search = Route.useSearch()
  return <HomePage search={search} />
}

export const Route = createFileRoute('/')({
  validateSearch: validateHomeSearch,
  component: HomeRouteComponent,
})
