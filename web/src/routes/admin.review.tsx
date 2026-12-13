import { createFileRoute } from '@tanstack/react-router'
import { useAppShell } from '../components/AppShellContext'
import { AdminReviewPage } from '../features/admin-concept'
import { LiveAdminReviewPage } from '../features/admin-review'
import { isFixturesEnabled } from '../lib/fixture-mode'

function AdminReviewRouteComponent() {
  const { activeFixture } = useAppShell()
  const useFixtureConcept =
    isFixturesEnabled() &&
    activeFixture !== null &&
    activeFixture !== 'offline' &&
    activeFixture !== 'error'

  if (useFixtureConcept) {
    return <AdminReviewPage />
  }

  return <LiveAdminReviewPage />
}

export const Route = createFileRoute('/admin/review')({
  component: AdminReviewRouteComponent,
})
