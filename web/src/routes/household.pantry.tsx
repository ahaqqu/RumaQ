import { createFileRoute } from '@tanstack/react-router'
import { PantryPage } from '../features/pantry/PantryPage'

export const Route = createFileRoute('/household/pantry')({
  component: PantryPage,
})
