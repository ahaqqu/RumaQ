import { Hono } from 'hono'
import { internalRoutes } from '../../modules/internal'
import { publicRoutes } from '../../modules/public'
import { createBaseApp } from '../../platform/http'
import type { Logger } from '../../platform/log'

export function buildWebApiApp({
  log,
  ready,
}: {
  log: Logger
  ready: () => Promise<boolean>
}): Hono {
  const app = createBaseApp({ log })
  app.route('/', publicRoutes({ log, ready }))
  return app
}

export function buildInternalApp({ log }: { log: Logger }): Hono {
  const app = createBaseApp({ log })
  app.route('/', internalRoutes())
  return app
}
