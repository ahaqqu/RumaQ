import * as v from 'valibot'
import { isPinned, listRetentionCandidates } from '../../core/evidence'
import { reverifyPinnedAssets, createWorkerLoop, logSink } from '../../modules/worker'
import type { MaintenanceSpec } from '../../modules/worker'
import { EnvError, parseEnv, readUnitEnv } from '../../platform/config'
import { closeDatabase, createDatabase } from '../../platform/db'
import { createLogger } from '../../platform/log'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import { runRetention } from '../../platform/storage/retention'

export const workerEnv = v.strictObject({
  RUMAQ_LOG_LEVEL: v.optional(v.picklist(['debug', 'info', 'warn', 'error']), 'info'),
  // The outbox loop's primary duty (plan-R7, A1 amendment): the database is
  // always required — an R7 worker cannot even start without it.
  RUMAQ_DATABASE_URL: v.pipe(v.string(), v.url()),
  RUMAQ_OUTBOX_POLL_INTERVAL_MS: v.optional(v.pipe(v.string(), v.regex(/^\d{1,7}$/)), '2000'),
  RUMAQ_OUTBOX_LEASE_SECONDS: v.optional(v.pipe(v.string(), v.regex(/^\d{1,5}$/)), '30'),
  RUMAQ_OUTBOX_BATCH_LIMIT: v.optional(v.pipe(v.string(), v.regex(/^\d{1,4}$/)), '20'),
  // The poison cap (W2): how many leased delivery attempts an event gets
  // before the sweep dead-letters it. Zero is unrepresentable — a zero
  // ceiling would dead-letter every event on the first sweep.
  RUMAQ_OUTBOX_MAX_ATTEMPTS: v.optional(v.pipe(v.string(), v.regex(/^[1-9]\d{0,2}$/)), '5'),
  RUMAQ_RETENTION_ENABLED: v.optional(v.picklist(['true', 'false']), 'false'),
  RUMAQ_RETENTION_GRACE_DAYS: v.optional(v.pipe(v.string(), v.regex(/^\d{1,4}$/)), '90'),
  RUMAQ_RETENTION_BATCH_LIMIT: v.optional(v.pipe(v.string(), v.regex(/^\d{1,4}$/)), '100'),
  RUMAQ_RETENTION_INTERVAL_MS: v.optional(v.pipe(v.string(), v.regex(/^\d{1,8}$/)), '86400000'),
  RUMAQ_REVERIFY_INTERVAL_MS: v.optional(v.pipe(v.string(), v.regex(/^\d{1,8}$/)), '86400000'),
  RUMAQ_REVERIFY_BATCH_LIMIT: v.optional(v.pipe(v.string(), v.regex(/^\d{1,4}$/)), '100'),
  RUMAQ_R2_ENDPOINT: v.optional(v.pipe(v.string(), v.url())),
  RUMAQ_R2_PUBLIC_BUCKET: v.optional(v.pipe(v.string(), v.minLength(1))),
  RUMAQ_R2_PRIVATE_BUCKET: v.optional(v.pipe(v.string(), v.minLength(1))),
  RUMAQ_R2_ACCESS_KEY_ID: v.optional(v.pipe(v.string(), v.minLength(1))),
  RUMAQ_R2_SECRET_ACCESS_KEY: v.optional(v.pipe(v.string(), v.minLength(1))),
})

// The storage-maintenance env contract, checked after the schema parse (a
// strictObject already rejects anything not listed above; this narrows the
// optional fields into the typed config the maintenance block uses —
// mutual exclusivity: enabled requires the five R2 keys, disabled allows
// none of them; RUMAQ_DATABASE_URL is base-required and outside this
// contract since plan-R7).
interface StorageMaintenanceEnv {
  r2Endpoint: string
  r2PublicBucket: string
  r2PrivateBucket: string
  r2AccessKeyId: string
  r2SecretAccessKey: string
}

const MAINTENANCE_REQUIRED_KEYS = [
  'RUMAQ_R2_ENDPOINT',
  'RUMAQ_R2_PUBLIC_BUCKET',
  'RUMAQ_R2_PRIVATE_BUCKET',
  'RUMAQ_R2_ACCESS_KEY_ID',
  'RUMAQ_R2_SECRET_ACCESS_KEY',
] as const

const MAINTENANCE_DISABLED_KEYS = [
  ...MAINTENANCE_REQUIRED_KEYS,
  'RUMAQ_RETENTION_GRACE_DAYS',
  'RUMAQ_RETENTION_BATCH_LIMIT',
  'RUMAQ_RETENTION_INTERVAL_MS',
  'RUMAQ_REVERIFY_INTERVAL_MS',
  'RUMAQ_REVERIFY_BATCH_LIMIT',
] as const

function requiredMaintenanceValue(
  key: (typeof MAINTENANCE_REQUIRED_KEYS)[number],
  value: string | undefined,
  problems: string[]
): string {
  if (value === undefined) {
    problems.push(`${key}: required when RUMAQ_RETENTION_ENABLED=true`)
    return ''
  }
  return value
}

// Returns null when the storage-maintenance block is disabled (after
// refusing every storage/reverify variable); throws EnvError with named
// problems on any violation; returns the fully typed config when enabled.
// Presence is read from the raw env record, not the parsed output: the
// knob keys have schema defaults, so `parsed` cannot distinguish "handed
// to the unit" from "defaulted" (the R6 A1(2) pattern).
function checkStorageMaintenanceEnv(
  parsed: v.InferInput<typeof workerEnv>,
  rawEnv: Record<string, string | undefined>
): StorageMaintenanceEnv | null {
  if (parsed.RUMAQ_RETENTION_ENABLED !== 'true') {
    const problems = MAINTENANCE_DISABLED_KEYS.filter((key) => rawEnv[key] !== undefined).map(
      (key) => `${key}: not allowed for this unit (RUMAQ_RETENTION_ENABLED is not true)`
    )
    if (problems.length > 0) {
      throw new EnvError(problems)
    }
    return null
  }
  const problems: string[] = []
  const r2Endpoint = requiredMaintenanceValue(
    'RUMAQ_R2_ENDPOINT',
    rawEnv.RUMAQ_R2_ENDPOINT,
    problems
  )
  const r2PublicBucket = requiredMaintenanceValue(
    'RUMAQ_R2_PUBLIC_BUCKET',
    rawEnv.RUMAQ_R2_PUBLIC_BUCKET,
    problems
  )
  const r2PrivateBucket = requiredMaintenanceValue(
    'RUMAQ_R2_PRIVATE_BUCKET',
    rawEnv.RUMAQ_R2_PRIVATE_BUCKET,
    problems
  )
  const r2AccessKeyId = requiredMaintenanceValue(
    'RUMAQ_R2_ACCESS_KEY_ID',
    rawEnv.RUMAQ_R2_ACCESS_KEY_ID,
    problems
  )
  const r2SecretAccessKey = requiredMaintenanceValue(
    'RUMAQ_R2_SECRET_ACCESS_KEY',
    rawEnv.RUMAQ_R2_SECRET_ACCESS_KEY,
    problems
  )
  if (
    rawEnv.RUMAQ_R2_PUBLIC_BUCKET !== undefined &&
    rawEnv.RUMAQ_R2_PUBLIC_BUCKET === rawEnv.RUMAQ_R2_PRIVATE_BUCKET
  ) {
    problems.push(
      'RUMAQ_R2_PUBLIC_BUCKET: the public and private buckets must differ (the private namespace has no public URL)'
    )
  }
  if (problems.length > 0) {
    throw new EnvError(problems)
  }
  return {
    r2Endpoint,
    r2PublicBucket,
    r2PrivateBucket,
    r2AccessKeyId,
    r2SecretAccessKey,
  }
}

// The entrypoint builds the maintenance closures (wiring only): the
// retention pass gains the HEAD-skip dep (objectExists, wired to the
// storage port's exists), and the re-verify pass is the pinned-asset
// sweep. Both close over the one pool sql and the one R2 client.
function buildMaintenanceSpec(
  maintenanceEnv: StorageMaintenanceEnv,
  parsed: v.InferInput<typeof workerEnv>,
  sql: ReturnType<typeof createDatabase>
): MaintenanceSpec {
  const r2Config = {
    endpoint: maintenanceEnv.r2Endpoint,
    publicBucket: maintenanceEnv.r2PublicBucket,
    privateBucket: maintenanceEnv.r2PrivateBucket,
    accessKeyId: maintenanceEnv.r2AccessKeyId,
    secretAccessKey: maintenanceEnv.r2SecretAccessKey,
  }
  const client = createR2Client(r2Config)
  const storage = createR2Storage(client, r2Config)
  return {
    retentionIntervalMs: Number(parsed.RUMAQ_RETENTION_INTERVAL_MS),
    reverifyIntervalMs: Number(parsed.RUMAQ_REVERIFY_INTERVAL_MS),
    runRetentionPass: async () => {
      const before = new Date(Date.now() - Number(parsed.RUMAQ_RETENTION_GRACE_DAYS) * 86_400_000)
      return runRetention(
        client,
        r2Config,
        {
          listCandidates: (options) => listRetentionCandidates(sql, options),
          isPinned: (sha256Hex) => isPinned(sql, sha256Hex),
          objectExists: (candidate) =>
            storage.exists({ visibility: candidate.visibility, sha256Hex: candidate.sha256Hex }),
        },
        { before, limit: Number(parsed.RUMAQ_RETENTION_BATCH_LIMIT) }
      )
    },
    runReverifyPass: async () =>
      reverifyPinnedAssets(sql, storage, { limit: Number(parsed.RUMAQ_REVERIFY_BATCH_LIMIT) }),
  }
}

export interface WorkerHandle {
  stop(): Promise<void>
  done: Promise<void>
}

export async function start(env: Record<string, string | undefined>): Promise<WorkerHandle> {
  const parsed = parseEnv(workerEnv, env)
  const maintenanceEnv = checkStorageMaintenanceEnv(parsed, env)
  const log = createLogger({ level: parsed.RUMAQ_LOG_LEVEL, service: 'worker' })
  log.info('worker started')
  const sql = createDatabase(parsed.RUMAQ_DATABASE_URL)
  // The while-alive loop is the Phase 2 cadence (arch :257): one poll loop,
  // maintenance sweeps stamped against the injectable clock. The boot pass
  // rides the loop's first tick; a failed maintenance pass is caught per
  // tick inside the loop and retried after its interval — the boot no
  // longer hard-fails on maintenance, because delivery (the loop's primary
  // duty) must survive a transient R2 error.
  const maintenance =
    maintenanceEnv === null ? undefined : buildMaintenanceSpec(maintenanceEnv, parsed, sql)
  const loop = createWorkerLoop(
    {
      sql,
      sink: logSink(log),
      leaseSeconds: Number(parsed.RUMAQ_OUTBOX_LEASE_SECONDS),
      batchLimit: Number(parsed.RUMAQ_OUTBOX_BATCH_LIMIT),
      maxAttempts: Number(parsed.RUMAQ_OUTBOX_MAX_ATTEMPTS),
      log,
    },
    {
      pollIntervalMs: Number(parsed.RUMAQ_OUTBOX_POLL_INTERVAL_MS),
      now: () => Date.now(),
      maintenance,
    }
  )
  const runPromise = loop.run()
  let resolveDone!: () => void
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve
  })
  let stopPromise: Promise<void> | undefined
  const stop = async (): Promise<void> => {
    stopPromise ??= (async () => {
      process.removeListener('SIGTERM', onSigterm)
      loop.stop()
      await runPromise
      await closeDatabase(sql)
      log.info('worker stopped')
      resolveDone()
    })()
    return stopPromise
  }
  const onSigterm = (): void => {
    void stop()
  }
  process.on('SIGTERM', onSigterm)
  return { stop, done }
}

if (import.meta.main) {
  try {
    const handle = await start(readUnitEnv())
    await handle.done
    process.exit(0)
  } catch (error) {
    console.log(
      JSON.stringify({
        level: 'error',
        time: new Date().toISOString(),
        service: 'worker',
        msg: 'boot failed',
        problems: error instanceof EnvError ? error.problems : [String(error)],
      })
    )
    process.exit(1)
  }
}
