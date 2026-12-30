import { createFileRoute } from '@tanstack/react-router'
import { PasarPage } from '../features/pasar/PasarPage'
import { isJabodetabekAreaCode, type JabodetabekAreaCode } from '../lib/pasar-area'
import { asOptionalSearchString } from '../lib/search-params'

export interface PasarSearchState {
  area?: JabodetabekAreaCode
}

export function validatePasarSearch(raw: Record<string, unknown>): PasarSearchState {
  const candidate = asOptionalSearchString(raw.area)
  return { area: isJabodetabekAreaCode(candidate) ? candidate : undefined }
}

function PasarRouteComponent() {
  const search = Route.useSearch()
  return <PasarPage search={search} />
}

export const Route = createFileRoute('/pasar/')({
  validateSearch: validatePasarSearch,
  component: PasarRouteComponent,
})
