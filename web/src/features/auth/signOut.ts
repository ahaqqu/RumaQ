import type { QueryClient } from '@tanstack/react-query'
import { ApiError, apiRequest } from '../../lib/api-client'
import { clearSignedInHint } from '../../lib/session-hint'
import { clearImportDismissedForSession } from './guestSnapshotAdapter'

export interface SignOutShellTarget {
  resetSessionState: () => void
}

export interface PerformClientSignOutOptions {
  queryClient: QueryClient
  shell: SignOutShellTarget
}

/**
 * Terminates the server session and clears client account cache, session hints,
 * and ephemeral AppShell preferences. Local device data (guest store and device
 * preferences) is always preserved — clearing it is the separate "clear device
 * data" action on the Profile Privacy section (owner decision 2026-12-30: the
 * combined log-out-and-clear entry point was removed), so the guest data can
 * still be imported into the account on a later login.
 *
 * When `POST /account/logout` returns 401 (session already expired or revoked in
 * another tab), local cleanup still runs so the user is never stranded with stale
 * client state. Other failures (5xx/network) are rethrown.
 */
export async function performClientSignOut({
  queryClient,
  shell,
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
  shell.resetSessionState()
  queryClient.clear()
}
