import { Hono } from 'hono'
import { internalRoutes } from '../../modules/internal'
import { publicRoutes } from '../../modules/public'
import { hasWebDist, webRoutes } from '../../modules/public/web'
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
  // the non-secret hint on any successful response for such a request so a
  // returning signed-in user is recognised on their first page load. Skip
  // responses that already set/clear the hint (login callback, logout), and
  // leave the account module's own cookies untouched. Both cookies are
  // session-scoped, so this bridge ends at browser restart.
  const secureHintCookie =
    typeof redirectUri === 'string' ? redirectUri.startsWith('https://') : true
  app.use(async (c, next) => {
    const legacySession =
      cookieValueFrom(c.req.raw, SESSION_COOKIE) !== null &&
      cookieValueFrom(c.req.raw, SESSION_HINT_COOKIE) === null
    await next()
    if (!legacySession || c.res.status >= 400) return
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
      })
    )
  }
  return app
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
