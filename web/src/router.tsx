import type { QueryClient } from '@tanstack/react-query'
import { createRouter, type RouterHistory } from '@tanstack/react-router'
import { resolvePersonalTabRoute } from './components/nav-tabs'
import { trackNavOrigin } from './lib/nav-origin'
import { promoScrollRestorationKey } from './lib/promo-search'
import { routeTree } from './routeTree.gen'

export function createAppRouter({
  queryClient,
  history,
  isServer,
  origin,
}: {
  queryClient: QueryClient
  history?: RouterHistory
  isServer?: boolean
  origin?: string
}) {
  const router = createRouter({
    routeTree,
    context: { queryClient },
    history,
    isServer,
    origin,
    scrollRestoration: !isServer,
    // Personal Belanja segments and the filtered Promo explorer share one
    // scroll key across visits, so going Home and tapping the tab returns to
    // the same state at its scroll spot. Other routes keep TanStack's
    // per-history-entry key.
    getScrollRestorationKey: (location) =>
      resolvePersonalTabRoute(location.pathname) ??
      (location.pathname === '/promos'
        ? promoScrollRestorationKey(location.search as Record<string, unknown>)
        : (location.state as { __TSR_key?: string } | undefined)?.__TSR_key || location.href),
  })
  // Client-only, like scroll restoration: a detail page's back control needs to
  // know which in-app page its history entry was pushed from.
  if (!isServer) {
    trackNavOrigin(router)
  }
  return router
}

export type AppRouter = ReturnType<typeof createAppRouter>
