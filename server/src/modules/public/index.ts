import { Hono } from 'hono'
import { describeRoute, resolver } from 'hono-openapi'
import * as v from 'valibot'
import type { ReadinessReport } from '../../platform/db/migrate'

export function publicRoutes({ ready }: { ready: () => Promise<ReadinessReport> }): Hono {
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
      description:
        "Readiness probe. Reports the database, the app role's privilege shape, and the migration heads; a database ahead of the artifact is healthy (a rollback), a database behind it is not.",
      responses: {
        200: {
          description: 'Every dependency the process needs is available.',
          content: {
            'application/json': {
              schema: resolver(
                v.object({
                  status: v.literal('ready'),
                  checks: v.object({
                    database: v.boolean(),
                    privileges: v.boolean(),
                    migrations: v.object({
                      artifactHead: v.nullable(v.string()),
                      databaseHead: v.nullable(v.string()),
                      ahead: v.boolean(),
                      behind: v.boolean(),
                    }),
                  }),
                })
              ),
            },
          },
        },
        503: {
          description: 'At least one dependency is unavailable.',
          content: {
            'application/json': {
              schema: resolver(
                v.object({
                  status: v.literal('unavailable'),
                  checks: v.object({
                    database: v.boolean(),
                    privileges: v.boolean(),
                    migrations: v.object({
                      artifactHead: v.nullable(v.string()),
                      databaseHead: v.nullable(v.string()),
                      ahead: v.boolean(),
                      behind: v.boolean(),
                    }),
                  }),
                })
              ),
            },
          },
        },
      },
    }),
    async (c) => {
      let report
      try {
        report = await ready()
      } catch {
        report = {
          ok: false,
          checks: {
            database: false,
            privileges: false,
            migrations: { artifactHead: null, databaseHead: null, ahead: false, behind: false },
          },
        }
      }
      return report.ok
        ? c.json({ status: 'ready', checks: report.checks })
        : c.json({ status: 'unavailable', checks: report.checks }, 503)
    }
  )
  return app
}
