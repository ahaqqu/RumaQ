import type { QueryClient } from '@tanstack/react-query'
import { apiRequest } from '../../lib/api-client'
import { clearGuestStoreSafe } from '../../lib/guest-contract'
import { clearSignedInHint } from '../../lib/session-hint'
import { clearImportDismissedForSession } from './guestSnapshotAdapter'

export interface SignOutShellTarget {
  resetSessionState: () => void
}

export interface PerformClientSignOutOptions {
  queryClient: QueryClient
  shell: SignOutShellTarget
  clearGuestData: boolean
}

/**
 * Terminates the server session and clears client account cache, session hints,
 * and ephemeral AppShell preferences. Preserves guest localStorage
 * (`rumaq:v2:guest:v1`) unless `clearGuestData` is explicitly true (shared device).
 */
export async function performClientSignOut({
  queryClient,
  shell,
  clearGuestData,
}: PerformClientSignOutOptions): Promise<void> {
  await apiRequest({
    method: 'post',
    path: '/account/logout',
  })
  // Clear hint before queryClient.clear() so active observers gated on hasSignedInHint()
  // do not immediately re-fetch /account/me after cache eviction.
  clearSignedInHint()
  clearImportDismissedForSession()
  shell.resetSessionState()
  if (clearGuestData) {
    clearGuestStoreSafe()
  }
  queryClient.clear()
}
