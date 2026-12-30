import { useEffect } from 'react'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { withPreservedQueryParams } from './query-params'

export interface RedirectOptions {
  to: '/shopping' | '/profile'
  /** Hash fragment without the leading `#`. */
  hash?: string
}

/**
 * Replaces the current location with `target` when a target is set and the
 * router is not already there. Ambient query params from the current location
 * are preserved (#1247) so redirects keep `lang`, `regionId`, `fixture` and
 * unknown extras. Optional household routes use this to stay hidden from
 * guests and disabled modules instead of rendering a guard panel (#1319).
 */
export function useRedirectWhen(target: RedirectOptions | null): void {
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const hash = useRouterState({ select: (s) => s.location.hash })
  const targetTo = target?.to ?? null
  const targetHash = target?.hash
  const wantedHash = targetHash ?? ''

  useEffect(() => {
    if (targetTo === null) {
      return
    }
    if (pathname === targetTo && hash === wantedHash) {
      return
    }
    void navigate({
      to: targetTo,
      hash: targetHash,
      replace: true,
      search: (prev: Record<string, unknown>) => withPreservedQueryParams(prev),
    })
  }, [hash, navigate, pathname, targetHash, targetTo, wantedHash])
}
