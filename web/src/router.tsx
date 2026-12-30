import type { QueryClient } from '@tanstack/react-query'
import { createRouter, stringifySearchWith, type RouterHistory } from '@tanstack/react-router'
import { resolvePersonalTabRoute } from './components/nav-tabs'
import { trackNavOrigin } from './lib/nav-origin'
import { promoScrollRestorationKey } from './lib/promo-search'
import { routeTree } from './routeTree.gen'

// Numeric-looking spellings that JSON.parse rejects ("01", "+2", ".5").
const NUMERIC_SPELLING = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

/**
 * Narrow router-level search serializer (#1136). TanStack's default quotes any
 * string JSON.parse accepts, turning `?q=123` into `?q=%22123%22`. Leave only
 * canonical numeric strings unquoted (`'123'`, `'0'`, `'-3'`, `'1.5'`), which
 * round-trip through the default parser and the route validators; every other
 * string — `'1e3'`, `'1.0'`, `'01'`, `'true'`, `'null'`, JSON-like text —
 * keeps the default quoted form.
 */
export const appStringifySearch = stringifySearchWith(JSON.stringify, (value: string) => {
  let parsed: unknown
  try {
    parsed = JSON.parse(value)
  } catch {
    // Returning (not throwing) makes stringifySearchWith JSON-quote the raw
    // value; non-numeric non-JSON strings throw to stay unquoted like default.
    if (NUMERIC_SPELLING.test(value)) return value
    throw new SyntaxError('not JSON')
  }
  if (typeof parsed === 'number' && Number.isFinite(parsed) && String(parsed) === value) {
    throw new SyntaxError('canonical numeric string stays unquoted')
  }
  return parsed
})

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
    stringifySearch: appStringifySearch,
    scrollRestoration: !isServer,
    // Personal Belanja segments and the filtered Promo explorer share one
    // scroll key across visits, so going Home and tapping the tab returns to
    // the same state at its scroll spot. Other routes keep TanStack's
    // per-history-entry key.
    getScrollRestorationKey: (location) =>
      resolvePersonalTabRoute(location.pathname) ??
      (location.pathname === '/campaigns' || location.pathname === '/pasar'
        ? location.pathname
        : location.pathname === '/promos'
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
