import { useMemo, useSyncExternalStore } from 'react'
import { useRouter, useRouterState, type AnyRouter } from '@tanstack/react-router'
import { NAV_TABS, resolveActiveTab, type NavTab } from '../components/nav-tabs'

const subscribeToNothing = () => () => {}
const isClient = () => true
const isServer = () => false

/** Pushed history entries only, keyed by their location key → source pathname. */
const origins = new Map<string, string>()
/** Oldest entries drop first, so a long session cannot grow the map without bound. */
const MAX_TRACKED_ORIGINS = 64

function readLocationKey(state: { key?: string; __TSR_key?: string } | undefined): string | null {
  return state?.__TSR_key ?? state?.key ?? null
}

/**
 * Remembers which pathname each pushed history entry was navigated from. A detail
 * page can then offer a real history back — the only navigation the router's
 * scroll restoration answers with the saved position — and name the tab it
 * returns to, even after back/forward. Replaced entries are skipped (they get a
 * fresh key): their predecessor is not the page the user came from. Memory only;
 * after a reload the origin is unknown and callers fall back to a generic back
 * or a plain link.
 */
export function trackNavOrigin(router: AnyRouter): void {
  router.subscribe('onBeforeLoad', ({ fromLocation, toLocation }) => {
    const toKey = readLocationKey(toLocation?.state)
    if (!fromLocation || !toKey || fromLocation.href === toLocation?.href) {
      return
    }
    const pushed = (toLocation?.state.__TSR_index ?? 0) > (fromLocation.state.__TSR_index ?? 0)
    if (!pushed) {
      return
    }
    const oldestKey = origins.keys().next().value
    if (origins.size >= MAX_TRACKED_ORIGINS && oldestKey !== undefined) {
      origins.delete(oldestKey)
    }
    origins.set(toKey, fromLocation.pathname)
  })
}

/** Pathname the entry `locationKey` was pushed from, or null on a direct load/replace. */
export function getNavOrigin(locationKey: string | null | undefined): string | null {
  return locationKey ? (origins.get(locationKey) ?? null) : null
}

/**
 * Origin pathname of the current history entry, or null on a direct load/reload.
 * Subscribing to the location key (not only the pathname) keeps `AppShell`'s
 * active tab in step with each pushed entry.
 */
export function useNavOrigin(): string | null {
  const locationKey = useRouterState({
    select: (state) => readLocationKey(state.location.state),
  })
  return getNavOrigin(locationKey)
}

/** Bottom-tab label of the tab that owns `pathname`, or null outside the five families. */
export function resolveNavTabLabelKey(pathname: string): NavTab['labelKey'] | null {
  const tab = resolveActiveTab(pathname)
  return NAV_TABS.find((entry) => entry.to === tab)?.labelKey ?? null
}

export type NavBackAction =
  | { kind: 'history'; labelKey: NavTab['labelKey'] | 'common.back'; go: () => void }
  | { kind: 'link'; labelKey: 'nav.promos' }

/**
 * Back action for a detail page. Opens a real history back when the entry was
 * pushed from an in-app page (labelled with that tab), a generic back when the
 * tab merely has an earlier in-app entry (reload), and a `/promos` link otherwise.
 */
export function useNavBack(): NavBackAction {
  const router = useRouter()
  const locationKey = useRouterState({
    select: (state) => readLocationKey(state.location.state),
  })
  // History depth is client-only: answer like the server during hydration, then
  // like the client, so a direct load's first paint matches its markup.
  const mounted = useSyncExternalStore(subscribeToNothing, isClient, isServer)

  return useMemo(() => {
    const origin = getNavOrigin(locationKey)
    if (origin !== null) {
      return {
        kind: 'history',
        labelKey: resolveNavTabLabelKey(origin) ?? 'common.back',
        go: () => router.history.back(),
      }
    }
    if (mounted && router.history.canGoBack()) {
      return { kind: 'history', labelKey: 'common.back', go: () => router.history.back() }
    }
    return { kind: 'link', labelKey: 'nav.promos' }
  }, [router, locationKey, mounted])
}
