import { createFileRoute } from '@tanstack/react-router'
import { HomePage } from '../features/catalog/HomePage'

export interface HomeSearchState {
  date?: string
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function validateHomeSearch(raw: Record<string, unknown>): HomeSearchState {
  const read = (value: unknown) => {
    const text = typeof value === 'string' ? value.trim() : ''
    return ISO_DATE.test(text) ? text : undefined
  }
  // Legacy range links (`/?from=…&to=…`) normalise once to the single
  // `date`, preferring `to` — Home sent only `to ?? from` as asOf anyway.
  const date = read(raw.date) ?? read(raw.to) ?? read(raw.from)
  return date ? { date } : {}
}

function HomeRouteComponent() {
  const search = Route.useSearch()
  return <HomePage search={search} />
}

export const Route = createFileRoute('/')({
  validateSearch: validateHomeSearch,
  component: HomeRouteComponent,
})
