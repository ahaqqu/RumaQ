import { useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { accountMeQueryOptions } from './account-queries'
import { hasSignedInHint, subscribeSignedInHint } from './session-hint'

export interface SignedInAccountState {
  /** True only once the session hint is present and `/account/me` resolved a user. */
  isSignedIn: boolean
  /** True while a present session hint still awaits `/account/me`. */
  isPending: boolean
  /** True when `/account/me` failed with a non-401 error while the hint is present. */
  isError: boolean
  error: unknown
  refetch: () => void
}

/**
 * Shared signed-in check for shell chrome and optional household surfaces.
 * Requiring the session hint keeps cached `/account/me` data from outliving
 * sign-out when the hint clears before the query cache is evicted, and
 * `accountMeQueryOptions` skips GET `/account/me` without a hint, so guests
 * never emit `/account/*` requests.
 */
export function useSignedInAccount(): SignedInAccountState {
  const signedInHint = useSyncExternalStore(subscribeSignedInHint, hasSignedInHint, () => false)
  const meQuery = useQuery({
    ...accountMeQueryOptions(),
    enabled: signedInHint,
  })
  return {
    isSignedIn: signedInHint && (meQuery.data ?? null) !== null,
    isPending: signedInHint && meQuery.isPending,
    isError: signedInHint && meQuery.isError,
    error: meQuery.error,
    refetch: () => void meQuery.refetch(),
  }
}

/** Boolean-only convenience for shell chrome that only needs presence. */
export function useIsSignedInAccount(): boolean {
  return useSignedInAccount().isSignedIn
}
