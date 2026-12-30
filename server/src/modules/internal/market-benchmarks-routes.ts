import type { Hono } from 'hono'
import { describeRoute, resolver } from 'hono-openapi'
import * as v from 'valibot'
import {
  idempotencyKeySchema,
  ingestMarketBenchmarksRequestSchema,
  ingestMarketBenchmarksResponseSchema,
} from '../../contract'
import { IdempotencyConflictError } from '../../core/ingest'
import { ingestMarketBenchmarks } from '../../core/market-benchmarks'
import { errorResponse, requireDeps, type InternalEnv, type InternalRouteDeps } from './helpers'

export function mountMarketBenchmarkRoutes(
  app: Hono<InternalEnv>,
  deps: InternalRouteDeps | undefined
): void {
  app.post(
    '/internal/v1/market-benchmarks/ingest',
    describeRoute({
      description:
        'Idempotently ingest official Jabodetabek pasar price benchmark observations (PIHPS BI, Info Pangan Jakarta, SP2KP), enforce automated fail-closed sanity gates, and refresh deterministic commodity-product links.',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Ingest summary (or replayed identical receipt).',
          content: {
            'application/json': { schema: resolver(ingestMarketBenchmarksResponseSchema) },
          },
        },
        400: errorResponse('Missing Idempotency-Key or invalid request body.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        409: errorResponse('The Idempotency-Key was already used with a different request body.'),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      const idempotencyKey = c.req.header('idempotency-key')
      if (
        idempotencyKey === undefined ||
        !v.safeParse(idempotencyKeySchema, idempotencyKey).success
      ) {
        return c.json({ error: 'bad_request' }, 400)
      }
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json({ error: 'bad_request' }, 400)
      }
      const parsed = v.safeParse(ingestMarketBenchmarksRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      try {
        const result = await ingestMarketBenchmarks(sql, {
          idempotencyKey,
          route: '/internal/v1/market-benchmarks/ingest',
          body: parsed.output,
        })
        return c.json(result.body, result.status as 200)
      } catch (error) {
        if (error instanceof IdempotencyConflictError) {
          return c.json({ error: 'idempotency_conflict' }, 409)
        }
        throw error
      }
    }
  )
}
