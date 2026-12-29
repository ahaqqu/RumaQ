import { createFileRoute } from '@tanstack/react-router'
import { HomePage } from '../features/catalog/HomePage'
import { asOptionalStrictIsoDate } from '../lib/search-params'

export interface HomeSearchState {
  date?: string
  /** Legacy range keys: explicitly cleared so they never linger in the URL. */
  from?: undefined
  to?: undefined
}

export function validateHomeSearch(raw: Record<string, unknown>): HomeSearchState {
  // Legacy range links (`/?from=…&to=…`) normalise once to the single
  // `date`, preferring `to` — Home sent only `to ?? from` as asOf anyway.
  const date =
    asOptionalStrictIsoDate(raw.date) ??
    asOptionalStrictIsoDate(raw.to) ??
    asOptionalStrictIsoDate(raw.from)
  // Return every key explicitly (undefined included): the router merges the
  // validated object over the raw search, so omitted keys would leave raw
  // values (e.g. `/?date=123` or legacy `to`) in the URL.
  return { date, from: undefined, to: undefined }
}

function HomeRouteComponent() {
  const search = Route.useSearch()
  return <HomePage search={search} />
}

export const Route = createFileRoute('/')({
  validateSearch: validateHomeSearch,
  component: HomeRouteComponent,
})
