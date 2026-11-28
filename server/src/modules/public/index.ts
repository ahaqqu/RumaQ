import { Hono } from 'hono'
import { describeRoute, resolver } from 'hono-openapi'
import * as v from 'valibot'
import type { Logger } from '../../platform/log'

export function publicRoutes({ ready }: { log: Logger; ready: () => Promise<boolean> }): Hono {
  const app = new Hono()
  app.get(
    '/healthz',
    describeRoute({
      description: 'Liveness probe. The process answers without consulting any dependency.',
      responses: {
        200: {
          description: 'The process is alive.',
          content: {
            'application/json': {
              schema: resolver(v.object({ status: v.literal('ok') })),
            },
          },
        },
      },
    }),
    (c) => c.json({ status: 'ok' })
  )
  // R4a extends /readyz with the privilege-shape and migration-head assertions (design §4.5).
  app.get(
    '/readyz',
    describeRoute({
      description: 'Readiness probe. Answers with the outcome of the injected readiness check.',
      responses: {
        200: {
          description: 'Every dependency the process needs is available.',
          content: {
            'application/json': {
              schema: resolver(v.object({ status: v.literal('ready') })),
            },
          },
        },
        503: {
          description: 'At least one dependency is unavailable.',
          content: {
            'application/json': {
              schema: resolver(v.object({ status: v.literal('unavailable') })),
            },
          },
        },
      },
    }),
    async (c) => {
      let isReady = false
      try {
        isReady = await ready()
      } catch {
        isReady = false
      }
      return isReady ? c.json({ status: 'ready' }) : c.json({ status: 'unavailable' }, 503)
    }
  )
  return app
}
