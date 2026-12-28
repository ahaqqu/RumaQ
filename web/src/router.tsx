import type { QueryClient } from '@tanstack/react-query'
import { createRouter, type RouterHistory } from '@tanstack/react-router'
import { trackNavOrigin } from './lib/nav-origin'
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
  })
  // Client-only, like scroll restoration: a detail page's back control needs to
  // know which in-app page its history entry was pushed from.
  if (!isServer) {
    trackNavOrigin(router)
  }
  return router
}

export type AppRouter = ReturnType<typeof createAppRouter>
