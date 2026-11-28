import { Hono } from 'hono'
import { internalRoutes } from '../../modules/internal'
import { publicRoutes } from '../../modules/public'
import type { ReadinessReport } from '../../platform/db/migrate'
import { createBaseApp } from '../../platform/http'
import type { Logger } from '../../platform/log'

export function buildWebApiApp({
  log,
  ready,
}: {
  log: Logger
  ready: () => Promise<ReadinessReport>
}): Hono {
  const app = createBaseApp({ log })
  app.route('/', publicRoutes({ ready }))
  return app
}

export function buildInternalApp({ log }: { log: Logger }): Hono {
  const app = createBaseApp({ log })
  app.route('/', internalRoutes())
  return app
}
