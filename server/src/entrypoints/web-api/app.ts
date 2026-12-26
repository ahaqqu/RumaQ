import { Hono } from 'hono'
import { internalRoutes } from '../../modules/internal'
import { publicRoutes } from '../../modules/public'
import { hasWebDist, webRoutes, type WebSsrLoaders } from '../../modules/public/web'
import { accountRoutes } from '../../modules/account'
import {
  SESSION_COOKIE,
  SESSION_HINT_COOKIE,
  cookieValueFrom,
  sessionHintCookie,
} from '../../modules/account/helpers'
import { adminRoutes } from '../../modules/admin'
import type { ProviderPort } from '../../platform/auth'
import type { ReadinessReport } from '../../platform/db/migrate'
import { createBaseApp, parseOrigin, sameOriginMutations } from '../../platform/http'
import type { Logger } from '../../platform/log'
import type { StoragePort } from '../../platform/storage/port'
import type { Sql } from '../../core/accounts'
import type { HouseholdModuleRegistry } from '../../core/households'

export interface WebApiInternal {
  readonly tokenHash: string
  readonly storage?: StoragePort
}

export function buildWebApiApp({
  log,
  ready,
  sql,
  provider,
  redirectUri,
  publicOrigin,
  publicEvidenceBaseUrl,
  oidcOrigin,
  internal,
  storage,
  webDistDir,
  webLoaders,
  householdModuleRegistry,
}: {
  log: Logger
  ready: () => Promise<ReadinessReport>
  sql: Sql
  provider: ProviderPort
  redirectUri: string
  // The deployment's public origin (W1): what the Origin guard compares
  // against behind the TLS proxy. Absent in local direct runs, where the
  // socket origin and the forwarded pair already answer.
  publicOrigin?: string
  publicEvidenceBaseUrl?: string
  oidcOrigin?: string
  internal?: WebApiInternal
  storage?: StoragePort
  webDistDir?: string
  // SSR data loaders (tests inject stubs; production reads PostgreSQL).
  webLoaders?: WebSsrLoaders
  householdModuleRegistry?: HouseholdModuleRegistry
}): Hono {
  const normalizedPublicOrigin = parseOrigin(publicOrigin)
  const normalizedEvidenceOrigin = parseOrigin(publicEvidenceBaseUrl)
  const normalizedOidcOrigin = parseOrigin(oidcOrigin)
  const app = createBaseApp({
    log,
    evidenceOrigin: normalizedEvidenceOrigin,
    oidcOrigin: normalizedOidcOrigin,
  })
  const effectiveStorage = storage ?? internal?.storage
  // R7 (Decided reading 11): the internal API mounts when its bearer hash
  // is present in the web-api env; absent → not mounted → the app's 404.
  // The mount precedes the Origin guard, which skips /internal/ paths
  // anyway (platform/http): bearer-token, loopback-only, no ambient
  // credential, so CSRF does not apply. The /internal/v1 prefix lives in
  // the module. The public/account mounts are untouched; the internal API
  // is bearer-token, never the session cookie (arch :287).
  if (internal !== undefined) {
    app.route(
      '/',
      internalRoutes({ sql, tokenHash: internal.tokenHash, storage: effectiveStorage })
    )
  }
  // Legacy session transition (#1048 B1): sessions minted before the hint
  // cookie shipped (#1027) carry only the HttpOnly session cookie. Re-plant
  // the non-secret hint on successful private/non-cacheable responses for
  // such a request so a returning signed-in user is recognised on their
  // first private page load. Never attach it to public/static routes or
  // cacheable responses (#1150): a shared cache could replay the stored
  // Set-Cookie to another visitor. Skip 304s, responses that already
  // set/clear the hint (login callback, logout), and error responses. Both
  // cookies are session-scoped, so this bridge ends at browser restart.
  const secureHintCookie =
    typeof redirectUri === 'string' ? redirectUri.startsWith('https://') : true
  app.use(async (c, next) => {
    const legacySession =
      cookieValueFrom(c.req.raw, SESSION_COOKIE) !== null &&
      cookieValueFrom(c.req.raw, SESSION_HINT_COOKIE) === null
    await next()
    if (!legacySession || c.res.status >= 400 || c.res.status === 304) return
    if (isPublicOrStaticPath(c.req.path)) return
    if (!allowsSessionHintCookie(c.res.headers.get('cache-control'))) return
    const setsHint = c.res.headers
      .getSetCookie()
      .some((value) => value.startsWith(`${SESSION_HINT_COOKIE}=`))
    if (!setsHint) {
      c.header('set-cookie', sessionHintCookie(secureHintCookie), { append: true })
    }
  })
  // R5's Origin rule sits in front of every route, whatever the
  // content type (platform/http; decided reading 13). The internal app
  // is bearer-token and mounts nothing.
  app.use(sameOriginMutations({ publicOrigin: normalizedPublicOrigin }))
  app.route('/', publicRoutes({ ready, sql, publicEvidenceBaseUrl, log }))
  app.route(
    '/',
    accountRoutes({
      log,
      sql,
      provider,
      redirectUri,
      publicEvidenceBaseUrl,
      householdModuleRegistry,
    })
  )
  app.route('/', adminRoutes({ sql, storage: effectiveStorage, publicEvidenceBaseUrl }))
  if (webDistDir !== undefined && hasWebDist(webDistDir)) {
    app.route(
      '/',
      webRoutes({
        sql,
        webDistDir,
        log,
        publicOrigin: normalizedPublicOrigin,
        publicEvidenceBaseUrl,
        loaders: webLoaders,
      })
    )
  }
  return app
}

const PUBLIC_STATIC_PATH_PREFIXES = ['/api/v1/', '/assets/', '/workbox-'] as const
const PUBLIC_STATIC_PATHS: ReadonlySet<string> = new Set([
  '/healthz',
  '/readyz',
  '/sw.js',
  '/registerSW.js',
])

function isPublicOrStaticPath(path: string): boolean {
  return (
    PUBLIC_STATIC_PATHS.has(path) ||
    PUBLIC_STATIC_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))
  )
}

// Only explicitly private or non-stored responses may carry the session
// hint Set-Cookie; anything with a shared-cache directive, or with no cache
// header at all (health probes), is left untouched.
function allowsSessionHintCookie(cacheControl: string | null): boolean {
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

export function buildInternalApp({
  log,
  deps,
}: {
  log: Logger
  deps?: Parameters<typeof internalRoutes>[0]
}): Hono {
  const app = createBaseApp({ log })
  app.route('/', internalRoutes(deps))
  return app
}
