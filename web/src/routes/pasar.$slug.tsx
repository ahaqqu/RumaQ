import { createFileRoute } from '@tanstack/react-router'
import { PasarDetailPage } from '../features/pasar/PasarDetailPage'
import { isJabodetabekAreaCode, type JabodetabekAreaCode } from '../lib/pasar-area'
import type { MarketBenchmarkHistoryDays } from '../lib/public-queries'
import { asOptionalSearchString } from '../lib/search-params'

export interface PasarDetailSearchState {
  area?: JabodetabekAreaCode
  days?: MarketBenchmarkHistoryDays
}

export function validatePasarDetailSearch(raw: Record<string, unknown>): PasarDetailSearchState {
  const areaCandidate = asOptionalSearchString(raw.area)
  const area = isJabodetabekAreaCode(areaCandidate) ? areaCandidate : undefined

  const rawDays =
    typeof raw.days === 'number'
      ? raw.days
      : typeof raw.days === 'string' && /^(?:7|30|90)$/.test(raw.days.trim())
        ? Number(raw.days.trim())
        : undefined
  const days: MarketBenchmarkHistoryDays | undefined =
    rawDays === 7 || rawDays === 30 || rawDays === 90 ? rawDays : undefined

  return { area, days }
}

function PasarDetailRouteComponent() {
  const { slug } = Route.useParams()
  const search = Route.useSearch()
  return <PasarDetailPage slug={slug} search={search} />
}

export const Route = createFileRoute('/pasar/$slug')({
  validateSearch: validatePasarDetailSearch,
  component: PasarDetailRouteComponent,
})
