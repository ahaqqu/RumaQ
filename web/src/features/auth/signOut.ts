import type { QueryClient } from '@tanstack/react-query'
import { ApiError, apiRequest } from '../../lib/api-client'
import { clearGuestStoreSafe } from '../../lib/guest-contract'
import { clearSignedInHint } from '../../lib/session-hint'
import {
  clearImportDismissedForSession,
  clearProfileSignInDismissedForSession,
} from './guestSnapshotAdapter'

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
 *
 * When `POST /account/logout` returns 401 (session already expired or revoked in
 * another tab), local cleanup still runs so the user is never stranded with stale
 * client state or shared-device data. Other failures (5xx/network) are rethrown.
 */
export async function performClientSignOut({
  queryClient,
  shell,
  clearGuestData,
}: PerformClientSignOutOptions): Promise<void> {
  try {
    await apiRequest({
      method: 'post',
      path: '/account/logout',
    })
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 401)) {
      throw error
    }
  }
  // Clear hint before queryClient.clear() so active observers gated on hasSignedInHint()
  // do not immediately re-fetch /account/me after cache eviction.
  clearSignedInHint()
  clearImportDismissedForSession()
  clearProfileSignInDismissedForSession()
  shell.resetSessionState()
  if (clearGuestData) {
    clearGuestStoreSafe()
  }
  queryClient.clear()
}
