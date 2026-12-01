import { createFileRoute } from '@tanstack/react-router'
import {
  PromosPage,
  type PromoConditionFilter,
  type PromosSearchState,
} from '../features/catalog/PromosPage'
import type { OfferSort } from '../lib/public-queries'

const VALID_CONDITIONS: readonly PromoConditionFilter[] = ['all', 'shelf', 'member', 'multi_buy']
const VALID_SORTS: readonly OfferSort[] = ['ending_soon', 'newest', 'price_asc', 'price_desc']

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
  const category = asOptionalString(raw.category)
  const rawDate = asOptionalString(raw.date)
  const date = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : undefined
  const rawCondition = asOptionalString(raw.condition)
  const condition =
    rawCondition && (VALID_CONDITIONS as readonly string[]).includes(rawCondition)
      ? (rawCondition as PromoConditionFilter)
      : undefined
  const rawSort = asOptionalString(raw.sort)
  const sort =
    rawSort && (VALID_SORTS as readonly string[]).includes(rawSort)
      ? (rawSort as OfferSort)
      : undefined

  return {
    ...(q ? { q } : {}),
    ...(region ? { region } : {}),
    ...(store ? { store } : {}),
    ...(category ? { category } : {}),
    ...(date ? { date } : {}),
    ...(condition && condition !== 'all' ? { condition } : {}),
    ...(sort && sort !== 'ending_soon' ? { sort } : {}),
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
