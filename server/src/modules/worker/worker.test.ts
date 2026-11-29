import { afterAll, beforeAll, expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import { createLogger, noopLogger, type Logger } from '../../platform/log'
import { createR2Client, createR2Storage, sha256Hex } from '../../platform/storage/r2'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { appendOutboxEvent, ingestRunRequest } from '../../core/ingest'
import type { OutboxSink } from '../../core/ingest'
import { pinAsset, registerVerifiedAsset } from '../../core/evidence'
import {
  createWorkerLoop,
  logSink,
  reverifyPinnedAssets,
  type ReverifyReport,
  type WorkerLoop,
} from './index'

let fake: FakeS3
let config: R2StorageConfig

beforeAll(async () => {
  fake = await startFakeS3()
  config = {
    endpoint: fake.url,
    publicBucket: 'evidence-public-test',
    privateBucket: 'evidence-private-test',
    accessKeyId: 'test-access-key-id',
    secretAccessKey: 'test-secret-access-key',
  }
})

afterAll(() => {
  return fake.stop()
})

// The crash-point harness: a sink that is idempotent on eventId (one
// domain effect per event) with an optional first-attempt crash.
function faultSink(effects: string[], crashOnFirst: boolean): OutboxSink {
  let crashed = false
  return {
    async deliver(delivery) {
      if (effects.includes(delivery.eventId)) {
        return // the effect already happened for this event — never twice
      }
      effects.push(delivery.eventId)
      if (crashOnFirst && !crashed) {
        crashed = true
        throw new Error('crash after the external effect')
      }
    },
  }
}

async function seedProbeEvent(
  db: ReturnType<typeof pgDb>,
  id: string,
  eventType: string,
  payload: Record<string, unknown> = {}
): Promise<void> {
  await appendOutboxEvent(db.app, {
    id,
    eventType,
    payload,
    availableAt: new Date(),
  })
}

describePg('gate 4 — crash after the external effect', () => {
  test('the effect is applied once across a crash, a lease expiry and a redelivery; the delivery records on the last attempt', async () => {
    const db = pgDb()
    const seeded = await ingestRunRequest(db.app, {
      idempotencyKey: 'worker-gate-4',
      route: '/internal/v1/runs',
      body: {
        commandKind: 'discover',
        pipelineReleaseRef: 'pipeline-test@1',
        config: {},
      },
    })
    const runId = seeded.body.runId
    const seededEvent =
      await db.app`select id from app.outbox_events where payload->>'runId' = ${runId}`
    const eventId = String(seededEvent[0].id)

    const effects: string[] = []
    const loop = createWorkerLoop(
      {
        sql: db.app,
        sink: faultSink(effects, true),
        leaseSeconds: 30,
        batchLimit: 10,
        maxAttempts: 5,
        log: noopLogger,
      },
      { pollIntervalMs: 0, now: () => 0 }
    )
    // First tick: the claim (attempts 1), the effect, the crash — no
    // completion; the row stays leased.
    await loop.tick()
    expect(effects).toEqual([eventId])
    let row =
      await db.app`select attempts, delivered_at from app.outbox_events where id = ${eventId}::uuid`
    expect(Number(row[0].attempts)).toBe(1)
    expect(row[0].delivered_at).toBeNull()

    // The lease expires; the next tick redelivers: same event id, no second
    // effect, the completion records on attempt 2.
    await db.migrator`
      update app.outbox_events set lease_until = now() - interval '1 second' where id = ${eventId}::uuid`
    await loop.tick()
    expect(effects).toEqual([eventId]) // one domain effect, exactly
    row =
      await db.app`select attempts, delivered_at from app.outbox_events where id = ${eventId}::uuid`
    expect(Number(row[0].attempts)).toBe(2)
    expect(row[0].delivered_at).not.toBeNull()
    const deliveries =
      await db.app`select attempt_no from app.outbox_deliveries where event_id = ${eventId}::uuid`
    expect(deliveries.map((d) => Number(d.attempt_no))).toEqual([2])
  })
})

describePg('the lease expiry redelivers with one domain effect', () => {
  test('a lost fence (expired before completion) rolls the delivery record back; the redelivery records attempt 2', async () => {
    const db = pgDb()
    const eventId = '00000000-0000-4000-8000-000000004001'
    await seedProbeEvent(db, eventId, 'probe.lease-expiry', { probe: 'lease-expiry' })

    const effects: string[] = []
    let expiryInjected = false
    const sink: OutboxSink = {
      async deliver(delivery) {
        if (!effects.includes(delivery.eventId)) {
          effects.push(delivery.eventId)
        }
        if (!expiryInjected) {
          expiryInjected = true
          // The lease dies between the claim and the completion: the fence
          // update then matches zero rows and the delivery record rolls back.
          await db.migrator`
            update app.outbox_events set lease_until = now() - interval '1 second'
            where id = ${delivery.eventId}::uuid`
        }
      },
    }
    const loop = createWorkerLoop(
      { sql: db.app, sink, leaseSeconds: 30, batchLimit: 10, maxAttempts: 5, log: noopLogger },
      { pollIntervalMs: 0, now: () => 0 }
    )
    await loop.tick()
    // The effect was applied; the completion lost the fence: no delivery row.
    expect(effects).toEqual([eventId])
    let deliveries =
      await db.app`select attempt_no from app.outbox_deliveries where event_id = ${eventId}::uuid`
    expect(deliveries.length).toBe(0)
    let row =
      await db.app`select attempts, delivered_at from app.outbox_events where id = ${eventId}::uuid`
    expect(Number(row[0].attempts)).toBe(1)
    expect(row[0].delivered_at).toBeNull()

    // Redelivery on expiry: the idempotent sink applies no second effect.
    await loop.tick()
    expect(effects).toEqual([eventId])
    row =
      await db.app`select attempts, delivered_at from app.outbox_events where id = ${eventId}::uuid`
    expect(Number(row[0].attempts)).toBe(2)
    expect(row[0].delivered_at).not.toBeNull()
    deliveries =
      await db.app`select attempt_no from app.outbox_deliveries where event_id = ${eventId}::uuid`
    expect(deliveries.map((d) => Number(d.attempt_no))).toEqual([2])
  })
})

describePg('the cadence: tick-driven maintenance on an injectable clock', () => {
  test('the first tick runs both passes (the boot pass); ticks within the interval run none; a past-interval clock runs them again; delivery polls run every tick', async () => {
    const db = pgDb()
    let clock = 0
    let delivered = 0
    const sink: OutboxSink = {
      deliver: async () => {
        delivered += 1
      },
    }
    const passes = { retention: 0, reverify: 0 }
    const loop = createWorkerLoop(
      { sql: db.app, sink, leaseSeconds: 30, batchLimit: 10, maxAttempts: 5, log: noopLogger },
      {
        pollIntervalMs: 0,
        now: () => clock,
        maintenance: {
          retentionIntervalMs: 86_400_000,
          reverifyIntervalMs: 86_400_000,
          runRetentionPass: async () => {
            passes.retention += 1
            return { considered: 0, skippedPinned: 0, skippedMissing: 0, deleted: 0, failures: [] }
          },
          runReverifyPass: async () => {
            passes.reverify += 1
            return { considered: 0, verified: 0, missing: 0, corrupted: [] }
          },
        },
      }
    )

    // One due event per tick: the delivery poll runs on every tick even
    // when the maintenance sweeps do not.
    await seedProbeEvent(db, '00000000-0000-4000-8000-000000004011', 'probe.cadence-1')
    await loop.tick()
    expect(passes).toEqual({ retention: 1, reverify: 1 }) // the boot pass
    expect(delivered).toBe(1)

    await seedProbeEvent(db, '00000000-0000-4000-8000-000000004012', 'probe.cadence-2')
    clock += 1000
    await loop.tick()
    expect(passes).toEqual({ retention: 1, reverify: 1 }) // within the interval: none
    expect(delivered).toBe(2)

    await seedProbeEvent(db, '00000000-0000-4000-8000-000000004013', 'probe.cadence-3')
    clock += 86_400_000
    await loop.tick()
    expect(passes).toEqual({ retention: 2, reverify: 2 }) // past 24h: both again
    expect(delivered).toBe(3)
  })

  test('stop() ends run(): a stop-after-first-delivery closure terminates the loop', async () => {
    const db = pgDb()
    await seedProbeEvent(db, '00000000-0000-4000-8000-000000004003', 'probe.stop')
    let loop: WorkerLoop | undefined
    let delivered = 0
    const sink: OutboxSink = {
      async deliver() {
        delivered += 1
        loop?.stop()
      },
    }
    loop = createWorkerLoop(
      { sql: db.app, sink, leaseSeconds: 30, batchLimit: 10, maxAttempts: 5, log: noopLogger },
      { pollIntervalMs: 1, now: () => 0 }
    )
    const done = loop.run()
    const outcome = await Promise.race([
      done.then(() => 'ended' as const),
      new Promise<'timeout'>((resolve) => {
        setTimeout(() => resolve('timeout'), 5000)
      }),
    ])
    expect(outcome).toBe('ended')
    expect(delivered).toBe(1)
  })
})

describePg('the default log sink delivers and logs', () => {
  test('tick() with logSink emits the structured delivery line captured by the logger', async () => {
    const db = pgDb()
    const lines: string[] = []
    const logger: Logger = createLogger({
      level: 'info',
      service: 'worker-test',
      write: (line) => lines.push(line),
    })
    await seedProbeEvent(db, '00000000-0000-4000-8000-000000004004', 'probe.log-sink')
    const loop = createWorkerLoop(
      {
        sql: db.app,
        sink: logSink(logger),
        leaseSeconds: 30,
        batchLimit: 10,
        maxAttempts: 5,
        log: logger,
      },
      { pollIntervalMs: 0, now: () => 0 }
    )
    await loop.tick()
    const delivery = lines.find((line) => line.includes('outbox delivered'))
    expect(delivery).toBeDefined()
    expect(delivery).toContain('00000000-0000-4000-8000-000000004004')
    expect(delivery).toContain('probe.log-sink')
  })
})

describePg('the poison cap (W2): the queue drains past a permanently-failing event', () => {
  test('a sink that always throws for one event stops receiving it after the ceiling; the good event delivers; the dead-letter is logged as an error', async () => {
    const db = pgDb()
    const poisonId = '00000000-0000-4000-8000-000000004021'
    const goodId = '00000000-0000-4000-8000-000000004022'
    await seedProbeEvent(db, poisonId, 'probe.poison')
    await seedProbeEvent(db, goodId, 'probe.good')
    const lines: string[] = []
    const logger: Logger = createLogger({
      level: 'error',
      service: 'worker-test',
      write: (line) => lines.push(line),
    })
    const effects: string[] = []
    const sink: OutboxSink = {
      async deliver(delivery) {
        if (delivery.eventId === poisonId) {
          throw new Error('poison: the consumer rejects this event forever')
        }
        if (!effects.includes(delivery.eventId)) {
          effects.push(delivery.eventId)
        }
      },
    }
    const loop = createWorkerLoop(
      { sql: db.app, sink, leaseSeconds: 30, batchLimit: 10, maxAttempts: 3, log: logger },
      { pollIntervalMs: 0, now: () => 0 }
    )
    // Ticks 1-3: each claims the poison (its lease expired by hand between
    // ticks — the lease is the retry clock) and the sink throws; the warn
    // is caught per event, the good event completes on the first tick.
    for (let round = 0; round < 3; round++) {
      if (round > 0) {
        await db.migrator`
          update app.outbox_events set lease_until = now() - interval '1 second'
          where id = ${poisonId}::uuid`
      }
      await loop.tick()
    }
    expect(effects).toEqual([goodId])
    let row =
      await db.app`select attempts, dead_lettered_at, delivered_at from app.outbox_events where id = ${poisonId}::uuid`
    expect(Number(row[0].attempts)).toBe(3)
    expect(row[0].dead_lettered_at).toBeNull()
    // Tick 4: the sweep dead-letters the poison before the claim and the
    // error log names it; the row is terminal, never delivered.
    await db.migrator`
      update app.outbox_events set lease_until = now() - interval '1 second'
      where id = ${poisonId}::uuid`
    await loop.tick()
    row =
      await db.app`select attempts, dead_lettered_at, delivered_at from app.outbox_events where id = ${poisonId}::uuid`
    expect(Number(row[0].attempts)).toBe(3)
    expect(row[0].dead_lettered_at).not.toBeNull()
    expect(row[0].delivered_at).toBeNull()
    expect(lines.some((line) => line.includes('dead-lettered') && line.includes(poisonId))).toBe(
      true
    )
    // Tick 5: silence — the poison is never claimed again.
    await loop.tick()
    row = await db.app`select attempts from app.outbox_events where id = ${poisonId}::uuid`
    expect(Number(row[0].attempts)).toBe(3)
    const deliveries =
      await db.app`select count(*) as n from app.outbox_deliveries where event_id = ${poisonId}::uuid`
    expect(Number(deliveries[0].n)).toBe(0)
  })
})

describePg('the re-verify sweep contains corruption per asset', () => {
  test('a corrupt pinned object is reported corrupted; the healthy pinned asset still verifies', async () => {
    const db = pgDb()
    const storage = createR2Storage(createR2Client(config), config)
    const healthy = new TextEncoder().encode('rumaq-r7-reverify-healthy\n')
    const corrupt = new TextEncoder().encode('rumaq-r7-reverify-corrupt\n')
    for (const bytes of [healthy, corrupt]) {
      await registerVerifiedAsset(db.app, storage, {
        bytes,
        mimeType: 'image/webp',
        kind: 'brochure-page',
        visibility: 'private',
      })
      await pinAsset(db.app, {
        sha256Hex: sha256Hex(bytes),
        ownerType: 'campaign_page',
        ownerId: '00000000-0000-4000-8000-000000000005',
      })
    }
    fake.corrupt(
      'evidence-private-test',
      `private/${sha256Hex(corrupt)}`,
      new TextEncoder().encode('overwritten')
    )

    const report = await reverifyPinnedAssets(db.app, storage, { limit: 100 })
    expect(report.considered).toBe(2)
    expect(report.verified).toBe(1)
    expect(report.missing).toBe(0)
    expect(report.corrupted.length).toBe(1)
    expect(report.corrupted[0].sha256Hex).toBe(sha256Hex(corrupt))
    // Restore the object so the fake stays clean for sibling suites.
    fake.corrupt('evidence-private-test', `private/${sha256Hex(corrupt)}`, corrupt)
  })

  test('a transient storage error rejects the pass — no corrupted entry is fabricated', async () => {
    const db = pgDb()
    const storage = createR2Storage(createR2Client(config), config)
    const bytes = new TextEncoder().encode('rumaq-r7-reverify-transient\n')
    await registerVerifiedAsset(db.app, storage, {
      bytes,
      mimeType: 'image/webp',
      kind: 'brochure-page',
      visibility: 'private',
    })
    await pinAsset(db.app, {
      sha256Hex: sha256Hex(bytes),
      ownerType: 'campaign_page',
      ownerId: '00000000-0000-4000-8000-000000000006',
    })
    // An outage is not corruption: the generic error must propagate out of
    // the pass (the caller's failed-pass catch logs it and retries after
    // the interval), never be filed under `corrupted`.
    const flaky: StoragePort = {
      ...storage,
      verifyAsset: async () => {
        throw new Error('transient storage outage')
      },
    }
    let report: ReverifyReport | undefined
    let thrown: unknown
    try {
      report = await reverifyPinnedAssets(db.app, flaky, { limit: 100 })
    } catch (error) {
      thrown = error
    }
    expect((thrown as Error | undefined)?.message).toBe('transient storage outage')
    expect(report).toBeUndefined()
  })
})
