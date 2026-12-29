import { useMemo, useSyncExternalStore } from 'react'
import { useRouter, useRouterState, type AnyRouter } from '@tanstack/react-router'
import {
  NAV_TABS,
  isProductDetailPath,
  resolveActiveTab,
  type NavTab,
} from '../components/nav-tabs'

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
 * Location key of the current history entry. Subscribing to it (not only the
 * pathname) keeps hooks in step with each pushed entry.
 */
function useLocationKey(): string | null {
  return useRouterState({
    select: (state) => readLocationKey(state.location.state),
  })
}

/** Origin pathname of the current history entry, or null on a direct load/reload. */
export function useNavOrigin(): string | null {
  return getNavOrigin(useLocationKey())
}

/** Bottom-tab label of the tab that owns `pathname`, or null outside the five families. */
export function resolveNavTabLabelKey(pathname: string): NavTab['labelKey'] | null {
  const tab = resolveActiveTab(pathname)
  return NAV_TABS.find((entry) => entry.to === tab)?.labelKey ?? null
}

/**
 * Label key for a recorded origin page. Product details have no tab of their
 * own — `resolveNavTabLabelKey('/products/...')` would fall back to the Promo
 * tab — so they get the generic Back label instead.
 */
export function resolveOriginLabelKey(pathname: string): NavTab['labelKey'] | 'common.back' {
  if (isProductDetailPath(pathname)) {
    return 'common.back'
  }
  return resolveNavTabLabelKey(pathname) ?? 'common.back'
}

export interface NavBackOptions {
  /** Fallback link target on a direct load with no in-app history (default `/promos`). */
  fallbackTo?: NavBackTarget
  /** Localized label for the fallback link; defaults to the `nav.promos` translation. */
  fallbackLabel?: string
}

export type NavBackTarget = '/promos' | '/campaigns'

export type NavBackAction =
  | { kind: 'history'; labelKey: NavTab['labelKey'] | 'common.back'; go: () => void }
  | { kind: 'link'; to: NavBackTarget; labelKey: 'nav.promos'; label?: string }

/**
 * Back action for a detail page. Opens a real history back when the entry was
 * pushed from an in-app page (labelled with that tab), a generic back when the
 * tab merely has an earlier in-app entry (reload), and a fallback link
 * (default `/promos`) otherwise.
 */
export function useNavBack(options?: NavBackOptions): NavBackAction {
  const router = useRouter()
  const locationKey = useLocationKey()
  // History depth is client-only: answer like the server during hydration, then
  // like the client, so a direct load's first paint matches its markup.
  const mounted = useSyncExternalStore(subscribeToNothing, isClient, isServer)
  const fallbackTo: NavBackTarget = options?.fallbackTo ?? '/promos'
  const fallbackLabel = options?.fallbackLabel

  return useMemo(() => {
    const origin = getNavOrigin(locationKey)
    if (origin !== null) {
      return {
        kind: 'history',
        labelKey: resolveOriginLabelKey(origin),
        go: () => router.history.back(),
      }
    }
    if (mounted && router.history.canGoBack()) {
      return { kind: 'history', labelKey: 'common.back', go: () => router.history.back() }
    }
    return {
      kind: 'link',
      to: fallbackTo,
      labelKey: 'nav.promos',
      ...(fallbackLabel ? { label: fallbackLabel } : {}),
    }
  }, [router, locationKey, mounted, fallbackTo, fallbackLabel])
}
