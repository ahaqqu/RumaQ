import * as v from 'valibot'
import { createOidcProvider } from '../../platform/auth/oidc'
import { EnvError, parseEnv, readUnitEnv } from '../../platform/config'
import { readinessReport } from '../../platform/db/migrate'
import { closeDatabase, createDatabase } from '../../platform/db'
import { serveHttp } from '../../platform/http'
import { createLogger, type Logger } from '../../platform/log'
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
  // 404. No other key pairs with it.
  RUMAQ_INGEST_TOKEN_HASH: v.optional(v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/))),
  // The public origin the Origin guard compares against behind the TLS
  // proxy (W1): scheme://host[:port], origin form. Optional — a direct
  // loopback run needs none; the proxy unit sets it. Normalized to its
  // origin at wiring (a path or query is dropped, never compared).
  RUMAQ_PUBLIC_ORIGIN: v.optional(v.pipe(v.string(), v.url())),
  // Optional base URL for public brochure/offer evidence assets. When
  // absent, public DTOs return evidence[].url = null and web-api boots cleanly.
  RUMAQ_PUBLIC_EVIDENCE_BASE_URL: v.optional(v.pipe(v.string(), v.url())),
})

export type WebApiEnvInput = Record<string, string | undefined>

export interface WebApiHandle {
  port: number
  url: string
  stop(): Promise<void>
  done: Promise<void>
}

export async function start(env: WebApiEnvInput): Promise<WebApiHandle> {
  const parsed = parseEnv(webApiEnv, env)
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
    internal:
      parsed.RUMAQ_INGEST_TOKEN_HASH !== undefined
        ? { tokenHash: parsed.RUMAQ_INGEST_TOKEN_HASH }
        : undefined,
    webDistDir,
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
