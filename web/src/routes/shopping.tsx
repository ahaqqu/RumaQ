import { createFileRoute } from '@tanstack/react-router'
import { ShoppingPage } from '../features/shopping/ShoppingPage'

export const Route = createFileRoute('/shopping')({
  component: ShoppingPage,
})
