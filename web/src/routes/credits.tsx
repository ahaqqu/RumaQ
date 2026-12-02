import { createFileRoute } from '@tanstack/react-router'
import { CreditsPage } from '../features/catalog/CreditsPage'

export const Route = createFileRoute('/credits')({
  component: CreditsPage,
})
