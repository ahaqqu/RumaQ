import { createFileRoute } from '@tanstack/react-router'
import { CampaignsPage } from '../features/catalog/CampaignsPage'

export const Route = createFileRoute('/campaigns/')({
  component: CampaignsPage,
})
