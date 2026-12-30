import * as v from 'valibot'
import { createOidcProvider } from '../../platform/auth/oidc'
import { EnvError, parseEnv, readUnitEnv } from '../../platform/config'
import { readinessReport } from '../../platform/db/migrate'
import { closeDatabase, createDatabase } from '../../platform/db'
import { serveHttp } from '../../platform/http'
import { createLogger, type Logger } from '../../platform/log'
import type { R2StorageConfig } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import { hasWebDist, preloadWebRenderer } from '../../modules/public/web'
import { buildWebApiApp } from './app'

export const webApiEnv = v.strictObject({
  RUMAQ_DATABASE_URL: v.pipe(v.string(), v.url()),
  RUMAQ_PORT: v.optional(v.pipe(v.string(), v.regex(/^\d{1,5}$/)), '8095'),
  RUMAQ_LOG_LEVEL: v.optional(v.picklist(['debug', 'info', 'warn', 'error']), 'info'),
  RUMAQ_MIGRATIONS_DIR: v.optional(v.string(), 'migrations'),
  RUMAQ_WEB_DIST_DIR: v.optional(v.pipe(v.string(), v.minLength(1)), 'web-dist'),
  // The OIDC client is public: AutQ registers RumaQ without a secret —
  // PKCE, the exact redirect and the nonce are the protection (plan-R5
  // PR-2; research-host-identity-prereqs). There is no client secret.
  RUMAQ_OIDC_ISSUER: v.pipe(v.string(), v.url()),
  RUMAQ_OIDC_CLIENT_ID: v.pipe(v.string(), v.minLength(1)),
  RUMAQ_OIDC_REDIRECT_URI: v.pipe(v.string(), v.url()),
  // The internal API's mount switch (plan-R7 Decided reading 13): the env
  // holds a lowercase sha256 hex of the bearer token, never the token.
  // Presence mounts internalRoutes; absence leaves /internal/* at the app's
  // 404. R2 upload credentials are accepted strictly when this key is set.
  RUMAQ_INGEST_TOKEN_HASH: v.optional(v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/))),
  // Optional bearer token hash for agentic admin review access (#1189).
  // Lowercase sha256 hex only; never the raw token. Absence disables Bearer
  // auth on /api/admin/* completely (cookie sessions remain unaffected).
  RUMAQ_ADMIN_AGENT_TOKEN_HASH: v.optional(v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/))),
  RUMAQ_R2_ENDPOINT: v.optional(v.pipe(v.string(), v.url())),
  RUMAQ_R2_PUBLIC_BUCKET: v.optional(v.pipe(v.string(), v.minLength(1))),
  RUMAQ_R2_PRIVATE_BUCKET: v.optional(v.pipe(v.string(), v.minLength(1))),
  RUMAQ_R2_ACCESS_KEY_ID: v.optional(v.pipe(v.string(), v.minLength(1))),
  RUMAQ_R2_SECRET_ACCESS_KEY: v.optional(v.pipe(v.string(), v.minLength(1))),
  // The public origin the Origin guard compares against behind the TLS
  // proxy (W1): scheme://host[:port], origin form. Optional — a direct
  // loopback run needs none; the proxy unit sets it. Normalized to its
  // origin at wiring (a path or query is dropped, never compared).
  RUMAQ_PUBLIC_ORIGIN: v.optional(v.pipe(v.string(), v.url())),
  // Optional base URL for public brochure/offer evidence assets. When
  // absent, public DTOs return evidence[].url = null and web-api boots cleanly.
  RUMAQ_PUBLIC_EVIDENCE_BASE_URL: v.optional(v.pipe(v.string(), v.url())),
  // Optional Android Digital Asset Links configuration for
  // /.well-known/assetlinks.json (#1222). Package name defaults to the
  // production Android ID; absent fingerprints leave the endpoint at 404.
  RUMAQ_ANDROID_PACKAGE_NAME: v.optional(
    v.pipe(v.string(), v.regex(/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/)),
    'com.ahaqqu.rumaq'
  ),
  RUMAQ_ANDROID_SHA256_CERT_FINGERPRINTS: v.optional(
    v.pipe(v.string(), v.regex(/^([0-9A-F]{2}:){31}[0-9A-F]{2}(,([0-9A-F]{2}:){31}[0-9A-F]{2})*$/))
  ),
})

const R2_KEYS = [
  'RUMAQ_R2_ENDPOINT',
  'RUMAQ_R2_PUBLIC_BUCKET',
  'RUMAQ_R2_PRIVATE_BUCKET',
  'RUMAQ_R2_ACCESS_KEY_ID',
  'RUMAQ_R2_SECRET_ACCESS_KEY',
] as const

// Phase 4 decision 1 (Option A): RUMAQ_R2_* is allowed on web-api strictly when
// RUMAQ_INGEST_TOKEN_HASH is set, as an all-or-none 5-tuple with distinct
// public/private buckets. RUMAQ_RETENTION_* remains permanently forbidden by
// webApiEnv strictObject.
function checkWebApiStorageEnv(
  parsed: v.InferInput<typeof webApiEnv>,
  rawEnv: WebApiEnvInput
): R2StorageConfig | undefined {
  const presentKeys = R2_KEYS.filter((key) => rawEnv[key] !== undefined)
  if (presentKeys.length === 0) {
    return undefined
  }
  if (parsed.RUMAQ_INGEST_TOKEN_HASH === undefined) {
    throw new EnvError(
      presentKeys.map(
        (key) => `${key}: not allowed for this unit (requires RUMAQ_INGEST_TOKEN_HASH)`
      )
    )
  }
  const problems: string[] = []
  for (const key of R2_KEYS) {
    if (rawEnv[key] === undefined) {
      problems.push(`${key}: required when RUMAQ_R2_* is configured`)
    }
  }
  if (
    parsed.RUMAQ_R2_PUBLIC_BUCKET !== undefined &&
    parsed.RUMAQ_R2_PUBLIC_BUCKET === parsed.RUMAQ_R2_PRIVATE_BUCKET
  ) {
    problems.push(
      'RUMAQ_R2_PUBLIC_BUCKET: the public and private buckets must differ (the private namespace has no public URL)'
    )
  }
  if (problems.length > 0) {
    throw new EnvError(problems)
  }
  return {
    endpoint: parsed.RUMAQ_R2_ENDPOINT!,
    publicBucket: parsed.RUMAQ_R2_PUBLIC_BUCKET!,
    privateBucket: parsed.RUMAQ_R2_PRIVATE_BUCKET!,
    accessKeyId: parsed.RUMAQ_R2_ACCESS_KEY_ID!,
    secretAccessKey: parsed.RUMAQ_R2_SECRET_ACCESS_KEY!,
  }
}

export type WebApiEnvInput = Record<string, string | undefined>

export interface WebApiHandle {
  port: number
  url: string
  stop(): Promise<void>
  done: Promise<void>
}

export async function start(env: WebApiEnvInput): Promise<WebApiHandle> {
  const parsed = parseEnv(webApiEnv, env)
  const r2Config = checkWebApiStorageEnv(parsed, env)
  const storage =
    r2Config === undefined ? undefined : createR2Storage(createR2Client(r2Config), r2Config)
  const log: Logger = createLogger({ level: parsed.RUMAQ_LOG_LEVEL, service: 'web-api' })
  const port = parsed.RUMAQ_PORT
  log.info('web-api starting', { port })
  const sql = createDatabase(parsed.RUMAQ_DATABASE_URL)
  // Discovery happens once, at boot: a wrong or unreachable issuer
  // fails the unit before it listens (plan-R5 PR-2).
  const provider = await createOidcProvider({
    issuer: parsed.RUMAQ_OIDC_ISSUER,
    clientId: parsed.RUMAQ_OIDC_CLIENT_ID,
  })
  const webDistDir = parsed.RUMAQ_WEB_DIST_DIR ?? 'web-dist'
  if (hasWebDist(webDistDir)) {
    await preloadWebRenderer(webDistDir)
  }
  const app = buildWebApiApp({
    log,
    ready: () => readinessReport(sql, parsed.RUMAQ_MIGRATIONS_DIR ?? 'migrations'),
    sql,
    provider,
    redirectUri: parsed.RUMAQ_OIDC_REDIRECT_URI,
    publicOrigin:
      parsed.RUMAQ_PUBLIC_ORIGIN === undefined
        ? undefined
        : new URL(parsed.RUMAQ_PUBLIC_ORIGIN).origin,
    publicEvidenceBaseUrl:
      parsed.RUMAQ_PUBLIC_EVIDENCE_BASE_URL === undefined
        ? undefined
        : parsed.RUMAQ_PUBLIC_EVIDENCE_BASE_URL.replace(/\/+$/, ''),
    oidcOrigin: new URL(parsed.RUMAQ_OIDC_ISSUER).origin,
    internal:
      parsed.RUMAQ_INGEST_TOKEN_HASH !== undefined
        ? { tokenHash: parsed.RUMAQ_INGEST_TOKEN_HASH, storage }
        : undefined,
    adminAgentTokenHash: parsed.RUMAQ_ADMIN_AGENT_TOKEN_HASH,
    storage,
    webDistDir,
    androidAssetLinks:
      parsed.RUMAQ_ANDROID_SHA256_CERT_FINGERPRINTS !== undefined
        ? {
            packageName: parsed.RUMAQ_ANDROID_PACKAGE_NAME ?? 'com.ahaqqu.rumaq',
            sha256CertFingerprints: Array.from(
              new Set(parsed.RUMAQ_ANDROID_SHA256_CERT_FINGERPRINTS.split(','))
            ),
          }
        : undefined,
  })
  const server = serveHttp(app, { port: Number(port) })
  let resolveDone!: () => void
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve
  })
  let stopPromise: Promise<void> | undefined
  const stop = async (): Promise<void> => {
    stopPromise ??= (async () => {
      process.removeListener('SIGTERM', onSigterm)
      await server.stop()
      await app.searchTerms.dispose()
      await app.rateLimits.dispose()
      await closeDatabase(sql)
      log.info('web-api stopped')
      resolveDone()
    })()
    return stopPromise
  }
  const onSigterm = (): void => {
    void stop()
  }
  process.on('SIGTERM', onSigterm)
  log.info('web-api listening', { port: server.port })
  return { port: server.port, url: server.url, stop, done }
}

if (import.meta.main) {
  try {
    const handle = await start(readUnitEnv())
    await handle.done
    process.exit(0)
  } catch (error) {
    console.log(
      JSON.stringify({
        level: 'error',
        time: new Date().toISOString(),
        service: 'web-api',
        msg: 'boot failed',
        problems: error instanceof EnvError ? error.problems : [String(error)],
      })
    )
    process.exit(1)
  }
}
