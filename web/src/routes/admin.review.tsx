import { createFileRoute } from '@tanstack/react-router'
import { AdminReviewPage } from '../features/admin-concept'

export const Route = createFileRoute('/admin/review')({
  component: AdminReviewPage,
})
