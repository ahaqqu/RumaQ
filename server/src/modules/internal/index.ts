import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import { describeRoute, resolver } from 'hono-openapi'
import * as v from 'valibot'
import {
  advanceRunRequestSchema,
  advanceRunResponseSchema,
  idempotencyKeySchema,
  ingestRunRequestSchema,
  ingestRunResponseSchema,
} from '../../contract'
import { advanceRun, RunNotFoundError, RunQuarantinedError } from '../../core/runs'
import { IllegalTransitionError } from '../../core/runs'
import { IdempotencyConflictError, ingestRunRequest } from '../../core/ingest'
import type { IngestSql } from '../../core/ingest'
import { digestsEqual, sha256Hex } from '../../platform/crypto'
import type { StoragePort } from '../../platform/storage/port'
import { mountDiscoveryRoutes } from './discovery-routes'
import { errorResponse } from './helpers'
import { mountMarketBenchmarkRoutes } from './market-benchmarks-routes'
import { mountPhase5Routes } from './phase5-routes'

export interface InternalDeps {
  readonly sql: IngestSql // the pool sql; both features' functions accept it
  readonly tokenHash: string // sha256 hex of the bearer token (env name only: RUMAQ_INGEST_TOKEN_HASH)
  readonly storage?: StoragePort
}

type InternalEnv = { Bindings: { peerIp?: string | null } }

// The loopback peers, as socket-peer addresses: never a header (plan-R7
// Decided reading 14) — serveHttp passes server.requestIP(request).address
// through Hono's env, and X-Forwarded-For and friends are never read.
const LOOPBACK_PEERS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])

function loopbackOnly(): MiddlewareHandler<InternalEnv> {
  return async (c, next) => {
    const peer = c.env?.peerIp
    // An absent peer refuses: fail closed — a dispatch without the socket
    // env (a direct app.fetch in a test, a proxy that hides the peer) is
    // not provably loopback, so it is not served.
    if (peer === null || peer === undefined || !LOOPBACK_PEERS.has(peer)) {
      return c.json({ error: 'loopback_only' }, 403)
    }
    return next()
  }
}

function bearerToken(tokenHash: string): MiddlewareHandler {
  return async (c, next) => {
    const authorization = c.req.header('authorization')
    const token =
      authorization !== undefined && authorization.startsWith('Bearer ')
        ? authorization.slice('Bearer '.length)
        : null
    // The presented token is hashed and compared against the env's hash
    // with a timing-safe comparison (digestsEqual); a wrong-length digest
    // refuses inside digestsEqual. The env holds the hash, never the token.
    if (token === null || token === '' || !digestsEqual(sha256Hex(token), tokenHash)) {
      return c.json({ error: 'unauthorized' }, 401)
    }
    return next()
  }
}

const RUN_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// The two internal routes (plan-R7 Decided reading 10), with the /internal/v1
// prefix built into the paths (arch :242). The wire-contract cut (M4): the
// request/response schemas now live in the kernel (contract/wire.ts) with
// frozen fixtures, and this module mounts them — the pipeline's vendored
// copy and the server validate one definition. When deps is undefined the
// routes still register (OpenAPI generation never executes handlers); a
// runtime call then fails through onError as a 500, and production always
// passes deps.
export function internalRoutes(deps: InternalDeps | undefined): Hono<InternalEnv> {
  const app = new Hono<InternalEnv>()
  const loopback = loopbackOnly()
  const bearer = deps !== undefined ? bearerToken(deps.tokenHash) : null

  app.use('/internal/*', async (c, next) => {
    if (deps === undefined) {
      throw new Error('the internal routes are wired without deps')
    }
    return loopback(c, next)
  })
  app.use('/internal/*', async (c, next) => {
    if (deps === undefined || bearer === null) {
      throw new Error('the internal routes are wired without deps')
    }
    return bearer(c, next)
  })

  // The idempotent ingest — all four gates' HTTP face. The Idempotency-Key
  // header is the only client input to the receipt; the request hash is
  // computed server-side over route + '\n' + canonicalJson(body).
  app.post(
    '/internal/v1/runs',
    describeRoute({
      description:
        'The idempotent ingest. One run per (client, Idempotency-Key): the receipt replays verbatim on the same key and body; a different body is a conflict. Bearer-token, loopback-only.',
      security: [{ bearer: [] }],
      responses: {
        201: {
          description: 'The run receipt — the first attempt or the replay.',
          content: {
            'application/json': { schema: resolver(ingestRunResponseSchema) },
          },
        },
        400: errorResponse('A missing Idempotency-Key, or an invalid body.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        409: errorResponse('The key was already used with a different request body.'),
      },
    }),
    async (c) => {
      if (deps === undefined) {
        throw new Error('the internal routes are wired without deps')
      }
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
      const parsed = v.safeParse(ingestRunRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      try {
        const result = await ingestRunRequest(deps.sql, {
          idempotencyKey,
          route: '/internal/v1/runs',
          body: parsed.output,
        })
        return c.json(result.body, result.status as 201)
      } catch (error) {
        if (error instanceof IdempotencyConflictError) {
          return c.json({ error: 'idempotency_conflict' }, 409)
        }
        throw error
      }
    }
  )

  // The checkpoint advance the quarantine gate needs, through the surface
  // the pipeline will use. Not idempotency-keyed: a retry either no-ops
  // through the state machine or succeeds (the run event log is its
  // durability record — Decided reading 21).
  app.post(
    '/internal/v1/runs/:runId/state',
    describeRoute({
      description:
        'The checkpoint advance. Not idempotency-keyed: a retry either no-ops through the state machine or succeeds; the run event log is the durability record. Every advance is refused while an artifact.corrupted event exists.',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'The run advanced; the new status is returned.',
          content: {
            'application/json': { schema: resolver(advanceRunResponseSchema) },
          },
        },
        400: errorResponse('The body is not `{ to: RunState }`.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('The run does not exist.'),
        409: errorResponse('The run is quarantined by an artifact.corrupted event.'),
        422: errorResponse('The state machine refused the transition.'),
      },
    }),
    async (c) => {
      if (deps === undefined) {
        throw new Error('the internal routes are wired without deps')
      }
      const runId = c.req.param('runId')
      if (!RUN_ID_RE.test(runId)) {
        return c.json({ error: 'not_found' }, 404)
      }
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json({ error: 'bad_request' }, 400)
      }
      const parsed = v.safeParse(advanceRunRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      try {
        const advanced = await advanceRun(deps.sql, { runId, to: parsed.output.to })
        return c.json({ runId: advanced.runId, status: advanced.status })
      } catch (error) {
        if (error instanceof RunNotFoundError) {
          return c.json({ error: 'not_found' }, 404)
        }
        if (error instanceof RunQuarantinedError) {
          return c.json({ error: 'run_quarantined' }, 409)
        }
        if (
          error instanceof IllegalTransitionError ||
          (error as { code?: string }).code === '23514'
        ) {
          return c.json({ error: 'illegal_transition' }, 422)
        }
        throw error
      }
    }
  )

  mountDiscoveryRoutes(
    app,
    deps === undefined ? undefined : { sql: deps.sql, storage: deps.storage }
  )
  mountPhase5Routes(app, deps === undefined ? undefined : { sql: deps.sql, storage: deps.storage })
  mountMarketBenchmarkRoutes(
    app,
    deps === undefined ? undefined : { sql: deps.sql, storage: deps.storage }
  )

  return app
}
