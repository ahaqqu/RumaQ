import { newId } from '../../domain'
import {
  claimOutboxBatch,
  completeOutboxDelivery,
  deadLetterPoisonedEvents,
} from '../../core/ingest'
import type { IngestSql, OutboxSink } from '../../core/ingest'
import { listPinnedAssets, verifyRegisteredAsset } from '../../core/evidence'
import type { Logger } from '../../platform/log'
import {
  EvidenceCorruptionError,
  type RetentionReport,
  type StoragePort,
} from '../../platform/storage/port'

// The worker audience's composition (plan-R7 Step 6): the leased delivery
// loop and the maintenance sweeps. No tables, no SQL — the loops' SQL lives
// in core/ingest and core/evidence; this module only sequences it.

export interface ReverifyReport {
  considered: number
  verified: number
  missing: number
  corrupted: { sha256Hex: string; error: string }[]
}

export interface MaintenanceSpec {
  retentionIntervalMs: number
  reverifyIntervalMs: number
  runRetentionPass(): Promise<RetentionReport>
  runReverifyPass(): Promise<ReverifyReport>
}

export interface WorkerLoopOptions {
  pollIntervalMs: number
  // Injectable clock, ms epoch — the cadence tests drive it.
  now(): number
  maintenance?: MaintenanceSpec
}

export interface WorkerLoop {
  // One delivery poll plus any due maintenance pass.
  tick(): Promise<void>
  // while (!stopped) { tick; sleep(pollIntervalMs) } — the Phase 2 cadence
  // (arch :257): no cron, no LISTEN/NOTIFY, no schedule table.
  run(): Promise<void>
  stop(): void
}

export function createWorkerLoop(
  deps: {
    sql: IngestSql
    sink: OutboxSink
    leaseSeconds: number
    batchLimit: number
    maxAttempts: number
    log: Logger
  },
  options: WorkerLoopOptions
): WorkerLoop {
  let stopped = false
  let runPromise: Promise<void> | null = null
  let wakeStop: (() => void) | null = null
  const stopSignal = new Promise<void>((resolve) => {
    wakeStop = resolve
  })
  // Both sweeps run on the first tick (the boot pass, Decided reading 18):
  // -Infinity means never run, so the first tick is due at any clock value;
  // after a pass (or a failed pass) the stamp is `now` and the next run
  // waits for its interval.
  let lastRetentionAt = Number.NEGATIVE_INFINITY
  let lastReverifyAt = Number.NEGATIVE_INFINITY

  const tick = async (): Promise<void> => {
    // The poison sweep runs before the claim (W2): an event that burned its
    // attempts ceiling is dead-lettered — logged as an error, observable in
    // the row state, re-drivable by a repair migration — instead of being
    // claimed again, so the queue drains past it.
    const poisoned = await deadLetterPoisonedEvents(deps.sql, { maxAttempts: deps.maxAttempts })
    for (const event of poisoned) {
      deps.log.error('outbox event dead-lettered after the attempts ceiling', {
        eventId: event.eventId,
        eventType: event.eventType,
        attempts: event.attempts,
      })
    }
    // The delivery poll: claim due rows under SKIP LOCKED with a fresh
    // fenced lease, deliver at-least-once, record the delivery under the
    // lease (the fence). A failed or crashed delivery leaves the row
    // leased; expiry redelivers. No backoff in Phase 2 — the lease is the
    // retry clock (bounded by the poison cap above).
    const events = await claimOutboxBatch(deps.sql, {
      leaseToken: newId(),
      leaseSeconds: deps.leaseSeconds,
      limit: deps.batchLimit,
      maxAttempts: deps.maxAttempts,
    })
    for (const event of events) {
      try {
        await deps.sink.deliver({
          eventId: event.eventId,
          eventType: event.eventType,
          payload: event.payload,
          attemptNo: event.attemptNo,
          leaseToken: event.leaseToken,
        })
        await completeOutboxDelivery(deps.sql, {
          eventId: event.eventId,
          attemptNo: event.attemptNo,
          leaseToken: event.leaseToken,
        })
      } catch (error) {
        deps.log.warn('outbox delivery failed; the lease expires and redelivers', {
          eventId: event.eventId,
          error,
        })
      }
    }

    const maintenance = options.maintenance
    if (maintenance === undefined) {
      return
    }
    const now = options.now()
    if (now - lastRetentionAt >= maintenance.retentionIntervalMs) {
      lastRetentionAt = now
      try {
        const report = await maintenance.runRetentionPass()
        deps.log.info('retention pass complete', {
          considered: report.considered,
          skippedPinned: report.skippedPinned,
          skippedMissing: report.skippedMissing,
          deleted: report.deleted,
          failures: report.failures.length,
        })
      } catch (error) {
        // A failed pass is logged and retried after the next interval —
        // it must not kill the delivery loop (the loop is the primary
        // duty; every pass is idempotent under the new semantics).
        deps.log.error('retention pass failed; retried after the next interval', { error })
      }
    }
    if (now - lastReverifyAt >= maintenance.reverifyIntervalMs) {
      lastReverifyAt = now
      try {
        const report = await maintenance.runReverifyPass()
        deps.log.info('re-verify pass complete', {
          considered: report.considered,
          verified: report.verified,
          missing: report.missing,
          corrupted: report.corrupted.length,
        })
        for (const entry of report.corrupted) {
          deps.log.error('pinned asset corrupted', {
            sha256Hex: entry.sha256Hex,
            error: entry.error,
          })
        }
        if (report.missing > 0) {
          deps.log.error('pinned objects missing behind surviving rows', {
            missing: report.missing,
          })
        }
      } catch (error) {
        deps.log.error('re-verify pass failed; retried after the next interval', { error })
      }
    }
  }

  const run = async (): Promise<void> => {
    runPromise ??= (async () => {
      while (!stopped) {
        try {
          await tick()
        } catch (error) {
          // A failed poll (a transient database outage) is logged and the
          // loop continues: any claim it made under an earlier lease simply
          // expires and redelivers — the delivery loop is the primary duty.
          deps.log.error('outbox poll failed; the lease clock redelivers', { error })
        }
        if (stopped) break
        // The poll sleep races the stop signal, so stop() ends run()
        // promptly even mid-interval.
        await Promise.race([
          new Promise<void>((resolve) => setTimeout(resolve, options.pollIntervalMs)),
          stopSignal,
        ])
      }
    })()
    return runPromise
  }

  return {
    tick,
    run,
    stop: () => {
      stopped = true
      wakeStop?.()
    },
  }
}

// The re-verify sweep's core, one asset at a time (Decided reading 20):
// verifyRegisteredAsset raises EvidenceCorruptionError on a mismatch and
// the sweep contains it per asset, so one corrupt object cannot stop the
// other checks. Missing objects are false; neither crashes the pass. A
// transient storage or database error is not corruption: it propagates so
// the caller's failed-pass catch logs it and retries after the interval.
export async function reverifyPinnedAssets(
  sql: IngestSql,
  storage: StoragePort,
  { limit }: { limit: number }
): Promise<ReverifyReport> {
  const pinned = await listPinnedAssets(sql, { limit })
  const report: ReverifyReport = {
    considered: pinned.length,
    verified: 0,
    missing: 0,
    corrupted: [],
  }
  for (const asset of pinned) {
    try {
      if (await verifyRegisteredAsset(sql, storage, asset.sha256Hex)) {
        report.verified += 1
      } else {
        report.missing += 1
      }
    } catch (error) {
      if (!(error instanceof EvidenceCorruptionError)) throw error
      report.corrupted.push({
        sha256Hex: asset.sha256Hex,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
  return report
}

// The Phase 2 default sink (built by the entrypoint when no consumer
// exists): the structured log line is the effect; the OutboxSink port's
// contract carries the exactly-once rule for the first consumer slice.
export function logSink(log: Logger): OutboxSink {
  return {
    deliver(delivery) {
      log.info('outbox delivered', {
        eventId: delivery.eventId,
        eventType: delivery.eventType,
        attemptNo: delivery.attemptNo,
      })
      return Promise.resolve()
    },
  }
}
