import { createFileRoute } from '@tanstack/react-router'
import {
  CampaignDetailPage,
  type CampaignDetailSearch,
} from '../features/catalog/CampaignDetailPage'

function validateCampaignDetailSearch(raw: Record<string, unknown>): CampaignDetailSearch {
  const view = raw.view === 'brochure' ? 'brochure' : raw.view === 'items' ? 'items' : undefined
  const parsedPage =
    typeof raw.page === 'number'
      ? raw.page
      : typeof raw.page === 'string' && /^\d+$/.test(raw.page)
        ? Number(raw.page)
        : undefined
  const page =
    parsedPage !== undefined && Number.isInteger(parsedPage) && parsedPage >= 1
      ? parsedPage
      : undefined

  return {
    ...(view ? { view } : {}),
    ...(page ? { page } : {}),
  }
}

function CampaignDetailRouteComponent() {
  const { campaignId } = Route.useParams()
  const search = Route.useSearch()
  return <CampaignDetailPage campaignId={campaignId} search={search} />
}

export const Route = createFileRoute('/campaigns/$campaignId')({
  validateSearch: validateCampaignDetailSearch,
  component: CampaignDetailRouteComponent,
})
