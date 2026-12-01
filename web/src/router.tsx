import type { QueryClient } from '@tanstack/react-query'
import { createRouter, type RouterHistory } from '@tanstack/react-router'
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
  return createRouter({
    routeTree,
    context: { queryClient },
    history,
    isServer,
    origin,
    scrollRestoration: !isServer,
  })
}

export type AppRouter = ReturnType<typeof createAppRouter>
