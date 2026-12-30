import { useEffect } from 'react'
import { useNavigate, useRouterState } from '@tanstack/react-router'

export interface RedirectOptions {
  to: '/shopping' | '/profile'
  /** Hash fragment without the leading `#`. */
  hash?: string
}

/**
 * Replaces the current location with `target` once `enabled` is true and the
 * router is not already there. Optional household routes use this to stay
 * hidden from guests and disabled modules instead of rendering a guard panel
 * (#1319).
 */
export function useRedirectWhen(enabled: boolean, target: RedirectOptions): void {
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const hash = useRouterState({ select: (s) => s.location.hash })
  const wantedHash = target.hash ?? ''

  useEffect(() => {
    if (!enabled) {
      return
    }
    if (pathname === target.to && hash === wantedHash) {
      return
    }
    void navigate({ to: target.to, hash: target.hash, replace: true })
  }, [enabled, hash, navigate, pathname, target.hash, target.to, wantedHash])
}
