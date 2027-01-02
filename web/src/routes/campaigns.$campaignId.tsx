import { createFileRoute } from '@tanstack/react-router'
import { parseEvidenceBbox } from '../components/BrochureCropPreview'
import {
  CampaignDetailPage,
  type CampaignDetailSearch,
} from '../features/catalog/CampaignDetailPage'

function parseBboxSearchParam(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const parts = raw.split(',').map((segment) => Number(segment.trim()))
  const valid = parseEvidenceBbox(parts)
  return valid ? valid.join(',') : undefined
}

export function validateCampaignDetailSearch(raw: Record<string, unknown>): CampaignDetailSearch {
  // Owner refinement 2027-01-02: no `view` param is the brochure default;
  // `products` (or a legacy `all`/`items` deep link) selects the product list.
  const isBrochureView = raw.view === undefined || raw.view === 'brochure'
  const view =
    raw.view === 'brochure' || raw.view === 'products' || raw.view === 'all' || raw.view === 'items'
      ? raw.view
      : undefined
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
  const bbox = parseBboxSearchParam(raw.bbox)
  const fullscreen =
    isBrochureView && (raw.fullscreen === 1 || raw.fullscreen === '1') ? 1 : undefined
  const popup =
    fullscreen !== undefined && bbox !== undefined && (raw.popup === 1 || raw.popup === '1')
      ? 1
      : undefined

  // Return every key explicitly (undefined included): the router merges the
  // validated object over the raw search, so omitted keys would leave raw
  // non-string values (e.g. `bbox=123`) in place.
  return { view, page, bbox, fullscreen, popup }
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
