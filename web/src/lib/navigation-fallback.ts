/**
 * Service-worker navigation fallback denylist for `vite-plugin-pwa` (#1058).
 *
 * Workbox's `NavigationRoute` tests each pattern against `url.pathname + url.search`
 * and serves the precached Indonesian `index.html` shell to every navigation that
 * is not denied. A `?lang` navigation must reach the server so it can serve the
 * requested locale (falling back to `id` for invalid values); plain Indonesian
 * navigations keep the precached shell and offline support.
 */
export const NAVIGATION_FALLBACK_DENYLIST: RegExp[] = [
  /^\/api\//,
  /^\/account\//,
  /^\/internal\//,
  /^\/\.well-known\//,
  /^\/healthz$/,
  /^\/readyz$/,
  /^\/admin(\/|$)/,
  /^\/household(\/|$)/,
  /[?&]lang=/,
]

/** Matches Workbox's `NavigationRoute` check against `pathname + search`. */
export function isNavigationFallbackDenied(pathnameAndSearch: string): boolean {
  return NAVIGATION_FALLBACK_DENYLIST.some((pattern) => pattern.test(pathnameAndSearch))
}
