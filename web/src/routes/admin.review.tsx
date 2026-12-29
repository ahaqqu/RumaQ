import { useEffect, useRef } from 'react'
import { createFileRoute, useNavigate, useRouterState } from '@tanstack/react-router'
import { useAppShell } from '../components/AppShellContext'
import { AdminReviewPage } from '../features/admin-concept'
import { LiveAdminReviewPage } from '../features/admin-review'
import {
  validateAdminReviewSearch,
  type AdminReviewSearch,
} from '../features/admin-review/review-search'
import { isFixturesEnabled } from '../lib/fixture-mode'
import { asOptionalUuid } from '../lib/search-params'

export type { AdminReviewSearch } from '../features/admin-review/review-search'

function AdminReviewRouteComponent() {
  const { activeFixture } = useAppShell()
  const rawSearch = useRouterState({
    select: (s) => s.location.search as Record<string, unknown> | undefined,
  })
  const rawRevisionId = rawSearch?.revisionId
  const canonicalRevisionId =
    rawRevisionId === undefined ? undefined : asOptionalUuid(rawRevisionId)
  const navigate = useNavigate()
  const canonicalRevisionTargetRef = useRef<string | null>(null)

  // Canonicalize an invalid raw ?revisionId= once on direct load so the
  // address matches the validated route search actually rendered. Comparing
  // the raw value to its validated form (not the committed route match) keeps
  // valid transitions from being reverted while the next match is loading.
  // Runs with replace/no-scroll and preserves history state, hash, and ambient
  // params.
  useEffect(() => {
    if (rawRevisionId === undefined || rawRevisionId === canonicalRevisionId) {
      canonicalRevisionTargetRef.current = null
      return
    }
    const targetKey = `${String(rawRevisionId)}:${canonicalRevisionId ?? ''}`
    // One replace per invalid target: guards StrictMode's double effect run.
    if (canonicalRevisionTargetRef.current === targetKey) {
      return
    }
    canonicalRevisionTargetRef.current = targetKey
    void navigate({
      to: '/admin/review',
      replace: true,
      search: (prev: AdminReviewSearch & Record<string, unknown>) => ({
        ...prev,
        revisionId: canonicalRevisionId,
      }),
      hash: true,
      state: true,
      resetScroll: false,
      hashScrollIntoView: false,
    })
  }, [canonicalRevisionId, navigate, rawRevisionId])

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
  validateSearch: validateAdminReviewSearch,
  component: AdminReviewRouteComponent,
})
