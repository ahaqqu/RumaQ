import type { MiddlewareHandler } from 'hono'
import {
  SESSION_COOKIE,
  SESSION_HINT_COOKIE,
  cookieValueFrom,
  sessionHintCookie,
} from '../../modules/account/helpers'
import { isSessionHintPrivate } from '../../platform/http'

// Public/static routes never receive the legacy session-hint Set-Cookie,
// even when they answer no-store (service worker, probes, public API
// mutations). The #1150 fix is primarily the private-surface marker in
// platform/http; this path classification stays as defense-in-depth.
const PUBLIC_STATIC_PATH_PREFIXES = ['/api/v1/', '/assets/', '/workbox-', '/.well-known/'] as const
const PUBLIC_STATIC_PATHS: ReadonlySet<string> = new Set([
  '/healthz',
  '/readyz',
  '/sw.js',
  '/registerSW.js',
])

function normalizePath(rawPath: string): string {
  // Hono's c.req.path excludes the query, but keep the helper safe when
  // called with a raw path that carries a query or fragment.
  const pathOnly = rawPath.split(/[?#]/, 1)[0] ?? ''
  try {
    return decodeURIComponent(pathOnly)
  } catch {
    return pathOnly
  }
}

export function isPublicOrStaticPath(rawPath: string): boolean {
  const path = normalizePath(rawPath)
  return (
    PUBLIC_STATIC_PATHS.has(path) ||
    PUBLIC_STATIC_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))
  )
}

// Only explicitly private or non-stored responses may carry the session
// hint Set-Cookie; anything with a shared-cache directive, or with no cache
// header at all (health probes), is left untouched. Deny directives win on
// contradictory headers.
export function allowsSessionHintCookie(cacheControl: string | null): boolean {
  if (cacheControl === null) return false
  const directives = new Set(
    cacheControl
      .split(',')
      .map((part) => part.trim().split('=', 1)[0]?.trim().toLowerCase())
      .filter((directive): directive is string => directive !== undefined && directive !== '')
  )
  if (directives.has('public') || directives.has('s-maxage') || directives.has('immutable')) {
    return false
  }
  return directives.has('private') || directives.has('no-store')
}

// Legacy session transition (#1048 B1): sessions minted before the hint
// cookie shipped (#1027) carry only the HttpOnly session cookie. Re-plant
// the non-secret hint on successful private/non-cacheable responses for
// such a request so a returning signed-in user is recognised on their
// first private page load. Only routes that explicitly mark the response
// private (`privateNoStore()` or the CSR shell) are eligible, so new
// public routes default to no hint (#1150). Never attach it to
// public/static paths or cacheable responses: a shared cache could replay
// the stored Set-Cookie to another visitor; the path and cache-header
// checks stay as defense-in-depth. Skip 304s, responses that already
// set/clear the hint (login callback, logout), and error responses. Both
// cookies are session-scoped, so this bridge ends at browser restart.
export function legacySessionHintBridge({ secure }: { secure: boolean }): MiddlewareHandler {
  return async (c, next) => {
    const legacySession =
      cookieValueFrom(c.req.raw, SESSION_COOKIE) !== null &&
      cookieValueFrom(c.req.raw, SESSION_HINT_COOKIE) === null
    await next()
    if (!legacySession || c.res.status >= 400 || c.res.status === 304) return
    if (!isSessionHintPrivate(c)) return
    if (isPublicOrStaticPath(c.req.path)) return
    if (!allowsSessionHintCookie(c.res.headers.get('cache-control'))) return
    const setsHint = c.res.headers
      .getSetCookie()
      .some((value) => value.startsWith(`${SESSION_HINT_COOKIE}=`))
    if (!setsHint) {
      c.header('set-cookie', sessionHintCookie(secure), { append: true })
    }
  }
}
