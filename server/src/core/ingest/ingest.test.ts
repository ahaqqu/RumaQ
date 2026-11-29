import { describe, expect, test } from 'bun:test'
import postgres from 'postgres'
import { describePg, pgDb } from '../../../test-support/pg'
import { canonicalJson, sha256Hex } from '../../platform/crypto'
import { CLIENT_ID_PIPELINE, IdempotencyConflictError, ingestRunRequest } from './index'
import type { IngestRunInput } from './index'

const ROUTE = '/internal/v1/runs'

function input(idempotencyKey: string, pipelineReleaseRef = 'pipeline-test@1'): IngestRunInput {
  return {
    idempotencyKey,
    route: ROUTE,
    body: {
      commandKind: 'discover',
      pipelineReleaseRef,
      config: { z: 1, a: 2 },
    },
  }
}

// A second pool over the same database: the replay must cross "process"
// boundaries (a fresh connection sees the committed receipt).
function secondConnection(): postgres.Sql {
  const db = pgDb()
  return postgres(db.urls.app, { max: 2, connect_timeout: 5, idle_timeout: 5, onnotice() {} })
}

describe('the canonical request hash (pure)', () => {
  test('canonicalJson sorts object keys recursively', () => {
    expect(canonicalJson({ b: 2, a: { d: 4, c: [3, { f: 6, e: 5 }] } })).toBe(
      '{"a":{"c":[3,{"e":5,"f":6}],"d":4},"b":2}'
    )
  })

  test('key order never changes the hash — order differences are the same request, never a conflict', () => {
    const one = sha256Hex(ROUTE + '\n' + canonicalJson({ a: 1, b: 2 }))
    const two = sha256Hex(ROUTE + '\n' + canonicalJson({ b: 2, a: 1 }))
    expect(one).toBe(two)
  })

  test('a different body hashes differently', () => {
    const one = sha256Hex(ROUTE + '\n' + canonicalJson({ a: 1 }))
    const two = sha256Hex(ROUTE + '\n' + canonicalJson({ a: 2 }))
    expect(one).not.toBe(two)
  })

  test('undefined object values are dropped by the canonical form', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}')
  })
})

describePg('the idempotent ingest — gates 1-3 at the service layer', () => {
  test('gate 1 — a replay returns the stored receipt: same 201 body, one row everywhere, across connections', async () => {
    const db = pgDb()
    const first = await ingestRunRequest(db.app, input('gate-1'))
    expect(first.status).toBe(201)
    expect(first.body.status).toBe('queued')

    const again = await ingestRunRequest(db.app, input('gate-1'))
    expect(again.status).toBe(201)
    expect(again.body).toEqual(first.body)

    const other = secondConnection()
    try {
      const crossProcess = await ingestRunRequest(other, input('gate-1'))
      expect(crossProcess.status).toBe(201)
      expect(crossProcess.body).toEqual(first.body)
    } finally {
      await other.end({ timeout: 5 })
    }

    expect(Number((await db.app`select count(*) as n from app.pipeline_runs`)[0].n)).toBe(1)
    expect(
      Number(
        (await db.app`select count(*) as n from app.run_events where event_type = 'run.created'`)[0]
          .n
      )
    ).toBe(1)
    expect(
      Number(
        (
          await db.app`select count(*) as n from app.outbox_events where event_type = 'run.created'`
        )[0].n
      )
    ).toBe(1)
    expect(
      Number(
        (
          await db.app`select count(*) as n from app.ingest_requests where client_id = ${CLIENT_ID_PIPELINE} and idempotency_key = 'gate-1'`
        )[0].n
      )
    ).toBe(1)
  })

  test('gate 2 — the same key with a different body is a 409 conflict and writes nothing', async () => {
    const db = pgDb()
    // The suite database is shared across the gates: assert on deltas, not
    // absolute totals.
    const runsBefore = Number((await db.app`select count(*) as n from app.pipeline_runs`)[0].n)
    const first = await ingestRunRequest(db.app, input('gate-2'))
    expect(first.status).toBe(201)
    const runsAfterFirst = Number((await db.app`select count(*) as n from app.pipeline_runs`)[0].n)
    expect(runsAfterFirst).toBe(runsBefore + 1)

    const conflict = await ingestRunRequest(db.app, input('gate-2', 'pipeline-test@2')).catch(
      (e) => e
    )
    expect(conflict).toBeInstanceOf(IdempotencyConflictError)
    expect(Number((await db.app`select count(*) as n from app.pipeline_runs`)[0].n)).toBe(
      runsAfterFirst
    )
    expect(
      Number(
        (
          await db.app`select count(*) as n from app.ingest_requests where client_id = ${CLIENT_ID_PIPELINE} and idempotency_key = 'gate-2'`
        )[0].n
      )
    ).toBe(1)
  })

  test('gate 3a — in-flight: a duplicate waits on the unique index and replays the same receipt when the first commits', async () => {
    const db = pgDb()
    const other = secondConnection()
    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    let reached!: () => void
    const reachedRow = new Promise<void>((resolve) => {
      reached = resolve
    })
    try {
      const first = ingestRunRequest(db.app, input('gate-3a'), {
        afterIngestRow: async () => {
          reached()
          await hold
        },
      })
      await reachedRow

      const duplicate = ingestRunRequest(other, input('gate-3a'))
      // The duplicate's INSERT is blocked on the first transaction's
      // uncommitted primary-key entry — bounded probe, not a sleep-timing
      // assumption about completion.
      const outcome = await Promise.race([
        duplicate.then(
          () => 'completed' as const,
          () => 'completed' as const
        ),
        new Promise<'pending'>((resolve) => {
          setTimeout(() => resolve('pending'), 200)
        }),
      ])
      expect(outcome).toBe('pending')

      release()
      const [a, b] = await Promise.all([first, duplicate])
      expect(a.status).toBe(201)
      expect(b.status).toBe(201)
      expect(b.body).toEqual(a.body)
    } finally {
      release()
      await other.end({ timeout: 5 })
    }
  })

  test('gate 3b — a rolled-back first attempt persists nothing and the retry becomes the first', async () => {
    const db = pgDb()
    const count = async (table: string): Promise<number> =>
      Number((await db.app`select count(*) as n from app.${db.app(table)}`)[0].n)
    const runsBefore = await count('pipeline_runs')
    const eventsBefore = await count('run_events')
    const outboxBefore = await count('outbox_events')

    const boom = ingestRunRequest(db.app, input('gate-3b'), {
      afterIngestRow: async () => {
        throw new Error('crash after the ingest row')
      },
    })
    const error = await boom.catch((e) => e)
    expect(error.message).toBe('crash after the ingest row')

    // Nothing from the rolled-back attempt survives: the key has no row and
    // every table's total is unchanged (shared suite DB — deltas, not zeros).
    expect(
      Number(
        (
          await db.app`select count(*) as n from app.ingest_requests where client_id = ${CLIENT_ID_PIPELINE} and idempotency_key = 'gate-3b'`
        )[0].n
      )
    ).toBe(0)
    expect(await count('pipeline_runs')).toBe(runsBefore)
    expect(await count('run_events')).toBe(eventsBefore)
    expect(await count('outbox_events')).toBe(outboxBefore)

    const retry = await ingestRunRequest(db.app, input('gate-3b'))
    expect(retry.status).toBe(201)
    expect(
      Number(
        (
          await db.app`select count(*) as n from app.ingest_requests where client_id = ${CLIENT_ID_PIPELINE} and idempotency_key = 'gate-3b'`
        )[0].n
      )
    ).toBe(1)
    expect(await count('pipeline_runs')).toBe(runsBefore + 1)
    expect(await count('outbox_events')).toBe(outboxBefore + 1)
  })
})
