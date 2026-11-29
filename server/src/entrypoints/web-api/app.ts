import { Hono } from 'hono'
import { internalRoutes } from '../../modules/internal'
import { publicRoutes } from '../../modules/public'
import { accountRoutes } from '../../modules/account'
import type { ProviderPort } from '../../platform/auth'
import type { ReadinessReport } from '../../platform/db/migrate'
import { createBaseApp, sameOriginMutations } from '../../platform/http'
import type { Logger } from '../../platform/log'
import type { Sql } from '../../core/accounts'

export function buildWebApiApp({
  log,
  ready,
  sql,
  provider,
  redirectUri,
}: {
  log: Logger
  ready: () => Promise<ReadinessReport>
  sql: Sql
  provider: ProviderPort
  redirectUri: string
}): Hono {
  const app = createBaseApp({ log })
  // R5's Origin rule sits in front of every route, whatever the
  // content type (platform/http; decided reading 13). The internal app
  // is bearer-token and mounts nothing.
  app.use(sameOriginMutations())
  app.route('/', publicRoutes({ ready }))
  app.route('/', accountRoutes({ sql, provider, redirectUri }))
  return app
}

export function buildInternalApp({ log }: { log: Logger }): Hono {
  const app = createBaseApp({ log })
  app.route('/', internalRoutes())
  return app
}
