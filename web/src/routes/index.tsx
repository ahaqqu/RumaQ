import { createFileRoute } from '@tanstack/react-router'
import { HomePage } from '../features/catalog/HomePage'

export interface HomeSearchState {
  from?: string
  to?: string
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function validateHomeSearch(raw: Record<string, unknown>): HomeSearchState {
  const read = (value: unknown) => {
    const text = typeof value === 'string' ? value.trim() : ''
    return ISO_DATE.test(text) ? text : undefined
  }
  const from = read(raw.from)
  const to = read(raw.to)
  if (from === undefined && to === undefined) {
    return {}
  }
  if (from === undefined) {
    return { from: to, to }
  }
  if (to === undefined) {
    return { from }
  }
  // Keep the URL canonical: an inverted span is normalised, never rejected.
  return from <= to ? { from, to } : { from: to, to: from }
}

function HomeRouteComponent() {
  const search = Route.useSearch()
  return <HomePage search={search} />
}

export const Route = createFileRoute('/')({
  validateSearch: validateHomeSearch,
  component: HomeRouteComponent,
})
