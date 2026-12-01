import { createFileRoute } from '@tanstack/react-router'
import { HomePage } from '../features/catalog/HomePage'

export const Route = createFileRoute('/')({
  component: HomePage,
})
