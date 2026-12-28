import { createFileRoute } from '@tanstack/react-router'
import { PromosPage } from '../features/catalog/PromosPage'
import { normalizePromoSearch, type PromosSearchState } from '../lib/promo-search'

export function validatePromosSearch(raw: Record<string, unknown>): PromosSearchState {
  return normalizePromoSearch(raw)
}

function PromosRouteComponent() {
  const search = Route.useSearch()
  return <PromosPage search={search} />
}

export const Route = createFileRoute('/promos')({
  validateSearch: validatePromosSearch,
  component: PromosRouteComponent,
})
