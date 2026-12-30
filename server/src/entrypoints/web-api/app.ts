import { Hono } from 'hono'
import { internalRoutes } from '../../modules/internal'
import {
  createPublicRateLimits,
  createSearchTermRecorder,
  publicRoutes,
  type AndroidAssetLinksConfig,
  type PublicRateLimits,
  type PublicRateLimitsOptions,
  type SearchTermRecorder,
  type SearchTermRecorderOptions,
} from '../../modules/public'
import { hasWebDist, webRoutes, type WebSsrLoaders } from '../../modules/public/web'
import { createReportPreFilter } from '../../modules/public/report-rate-limit'
import { accountRoutes } from '../../modules/account'
import { adminRoutes } from '../../modules/admin'
import type { ProviderPort } from '../../platform/auth'
import type { ReadinessReport } from '../../platform/db/migrate'
import { createBaseApp, parseOrigin, sameOriginMutations } from '../../platform/http'
import type { Logger } from '../../platform/log'
import type { StoragePort } from '../../platform/storage/port'
import type { Sql } from '../../core/accounts'
import type { HouseholdModuleRegistry } from '../../core/households'
import { legacySessionHintBridge } from './session-hint'

export type { AndroidAssetLinksConfig }

// buildWebApiApp creates and owns the public limiter and the search-term
// recorder; the process entrypoint disposes both before closing the database,
// and tests can reach them through the returned app.
export type WebApiApp = Hono & {
  readonly rateLimits: PublicRateLimits
  readonly searchTerms: SearchTermRecorder
}

export type WebApiSearchTermOptions = Omit<SearchTermRecorderOptions, 'sql' | 'log'>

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
  adminAgentTokenHash,
  storage,
  webDistDir,
  webLoaders,
  householdModuleRegistry,
  androidAssetLinks,
  rateLimits: rateLimitsOptions,
  searchTerms: searchTermsOptions,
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
  adminAgentTokenHash?: string
  storage?: StoragePort
  webDistDir?: string
  // SSR data loaders (tests inject stubs; production reads PostgreSQL).
  webLoaders?: WebSsrLoaders
  householdModuleRegistry?: HouseholdModuleRegistry
  androidAssetLinks?: AndroidAssetLinksConfig
  // Public read/search/page limiter options (tests may inject a clock or
  // `{ mode: 'off' }`; production defaults to on with no clock override).
  rateLimits?: PublicRateLimitsOptions
  // Search-term recorder options (tests inject a clock/flush interval).
  searchTerms?: WebApiSearchTermOptions
}): WebApiApp {
  const normalizedPublicOrigin = parseOrigin(publicOrigin)
  const normalizedEvidenceOrigin = parseOrigin(publicEvidenceBaseUrl)
  const normalizedOidcOrigin = parseOrigin(oidcOrigin)
  const rateLimitLog = rateLimitsOptions?.log ?? log
  const rateLimits = createPublicRateLimits({
    ...rateLimitsOptions,
    log: rateLimitLog,
  })
  const searchTerms = createSearchTermRecorder({
    sql,
    log,
    ...searchTermsOptions,
  })
  const app = createBaseApp({
    log,
    evidenceOrigin: normalizedEvidenceOrigin,
    oidcOrigin: normalizedOidcOrigin,
  })
  // W5 §3.3: public limits sit in front of every route (and before the
  // Origin guard) so invalid-query floods are counted too; probes, assets,
  // account, admin API and internal paths are skipped by the policy. They are
  // mounted here, never inside publicRoutes()/webRoutes() — the SSR CSP
  // test harness composes those directly and must stay unlimited.
  app.use(rateLimits.middleware)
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
  // Legacy session transition (#1048 B1, #1150): re-plant the hint only on
  // responses whose route marked itself private (`privateNoStore()` or the
  // CSR shell); see session-hint.ts for the full guard.
  const secureHintCookie =
    typeof redirectUri === 'string' ? redirectUri.startsWith('https://') : true
  app.use(legacySessionHintBridge({ secure: secureHintCookie }))
  // R5's Origin rule sits in front of every route, whatever the
  // content type (platform/http; decided reading 13). The internal app
  // is bearer-token and mounts nothing.
  app.use(
    sameOriginMutations({
      publicOrigin: normalizedPublicOrigin,
      allowBearerAdmin: adminAgentTokenHash !== undefined,
    })
  )
  // PR-2's report pre-filter shares the report limiter instance owned by
  // createPublicRateLimits, so a report POST is counted exactly once.
  const reportPreFilter = createReportPreFilter({
    limiter: rateLimits.reportLimiter,
    log: rateLimitLog,
    now: rateLimitsOptions?.now,
  })
  app.route(
    '/',
    publicRoutes({
      ready,
      sql,
      publicEvidenceBaseUrl,
      log,
      androidAssetLinks,
      reportPreFilter,
      searchTerms,
    })
  )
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
  app.route(
    '/',
    adminRoutes({ sql, storage: effectiveStorage, publicEvidenceBaseUrl, adminAgentTokenHash })
  )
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
  // Non-enumerable so route/spec introspection sees only the Hono surface.
  Object.defineProperties(app, {
    rateLimits: { value: rateLimits, enumerable: false },
    searchTerms: { value: searchTerms, enumerable: false },
  })
  return app as WebApiApp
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
