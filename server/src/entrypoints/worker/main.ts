import * as v from 'valibot'
import { listRetentionCandidates, isPinned } from '../../core/evidence'
import { EnvError, parseEnv, readUnitEnv } from '../../platform/config'
import { closeDatabase, createDatabase } from '../../platform/db'
import { createLogger } from '../../platform/log'
import { createR2Client } from '../../platform/storage/r2'
import { runRetention } from '../../platform/storage/retention'

export const workerEnv = v.strictObject({
  RUMAQ_LOG_LEVEL: v.optional(v.picklist(['debug', 'info', 'warn', 'error']), 'info'),
  RUMAQ_RETENTION_ENABLED: v.optional(v.picklist(['true', 'false']), 'false'),
  RUMAQ_RETENTION_GRACE_DAYS: v.optional(v.pipe(v.string(), v.regex(/^\d{1,4}$/)), '90'),
  RUMAQ_RETENTION_BATCH_LIMIT: v.optional(v.pipe(v.string(), v.regex(/^\d{1,4}$/)), '100'),
  RUMAQ_DATABASE_URL: v.optional(v.pipe(v.string(), v.url())),
  RUMAQ_R2_ENDPOINT: v.optional(v.pipe(v.string(), v.url())),
  RUMAQ_R2_PUBLIC_BUCKET: v.optional(v.pipe(v.string(), v.minLength(1))),
  RUMAQ_R2_PRIVATE_BUCKET: v.optional(v.pipe(v.string(), v.minLength(1))),
  RUMAQ_R2_ACCESS_KEY_ID: v.optional(v.pipe(v.string(), v.minLength(1))),
  RUMAQ_R2_SECRET_ACCESS_KEY: v.optional(v.pipe(v.string(), v.minLength(1))),
})

// The retention env contract, checked after the schema parse (a strictObject
// already rejects anything not listed above; this narrows the optional
// fields into the typed config the retention block uses — mutual
// exclusivity: enabled requires all six, disabled allows none of them).
interface RetentionEnv {
  databaseUrl: string
  r2Endpoint: string
  r2PublicBucket: string
  r2PrivateBucket: string
  r2AccessKeyId: string
  r2SecretAccessKey: string
}

const RETENTION_REQUIRED_KEYS = [
  'RUMAQ_DATABASE_URL',
  'RUMAQ_R2_ENDPOINT',
  'RUMAQ_R2_PUBLIC_BUCKET',
  'RUMAQ_R2_PRIVATE_BUCKET',
  'RUMAQ_R2_ACCESS_KEY_ID',
  'RUMAQ_R2_SECRET_ACCESS_KEY',
] as const

const RETENTION_DISABLED_KEYS = [
  ...RETENTION_REQUIRED_KEYS,
  'RUMAQ_RETENTION_GRACE_DAYS',
  'RUMAQ_RETENTION_BATCH_LIMIT',
] as const

function requiredRetentionValue(
  key: (typeof RETENTION_REQUIRED_KEYS)[number],
  value: string | undefined,
  problems: string[]
): string {
  if (value === undefined) {
    problems.push(`${key}: required when RUMAQ_RETENTION_ENABLED=true`)
    return ''
  }
  return value
}

// Returns null when retention is disabled (after refusing every retention
// variable); throws EnvError with named problems on any violation; returns
// the fully typed config when enabled. Presence is read from the raw env
// record, not the parsed output: the grace/batch keys have schema defaults,
// so `parsed` cannot distinguish "handed to the unit" from "defaulted".
function checkRetentionEnv(
  parsed: v.InferInput<typeof workerEnv>,
  rawEnv: Record<string, string | undefined>
): RetentionEnv | null {
  if (parsed.RUMAQ_RETENTION_ENABLED !== 'true') {
    const problems = RETENTION_DISABLED_KEYS.filter((key) => rawEnv[key] !== undefined).map(
      (key) => `${key}: not allowed for this unit (RUMAQ_RETENTION_ENABLED is not true)`
    )
    if (problems.length > 0) {
      throw new EnvError(problems)
    }
    return null
  }
  const problems: string[] = []
  const databaseUrl = requiredRetentionValue(
    'RUMAQ_DATABASE_URL',
    rawEnv.RUMAQ_DATABASE_URL,
    problems
  )
  const r2Endpoint = requiredRetentionValue('RUMAQ_R2_ENDPOINT', rawEnv.RUMAQ_R2_ENDPOINT, problems)
  const r2PublicBucket = requiredRetentionValue(
    'RUMAQ_R2_PUBLIC_BUCKET',
    rawEnv.RUMAQ_R2_PUBLIC_BUCKET,
    problems
  )
  const r2PrivateBucket = requiredRetentionValue(
    'RUMAQ_R2_PRIVATE_BUCKET',
    rawEnv.RUMAQ_R2_PRIVATE_BUCKET,
    problems
  )
  const r2AccessKeyId = requiredRetentionValue(
    'RUMAQ_R2_ACCESS_KEY_ID',
    rawEnv.RUMAQ_R2_ACCESS_KEY_ID,
    problems
  )
  const r2SecretAccessKey = requiredRetentionValue(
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
    databaseUrl,
    r2Endpoint,
    r2PublicBucket,
    r2PrivateBucket,
    r2AccessKeyId,
    r2SecretAccessKey,
  }
}

export interface WorkerHandle {
  stop(): Promise<void>
  done: Promise<void>
}

export async function start(env: Record<string, string | undefined>): Promise<WorkerHandle> {
  const parsed = parseEnv(workerEnv, env)
  const retentionEnv = checkRetentionEnv(parsed, env)
  const log = createLogger({ level: parsed.RUMAQ_LOG_LEVEL, service: 'worker' })
  log.info('worker started')
  if (retentionEnv !== null) {
    // One retention pass at boot (no scheduler in Phase 2 — the cadence and
    // the pinned-asset re-verify sweep are the R7 worker slice). A failed
    // pass rejects start(): the process exits 1 and systemd restarts the
    // unit — fail closed, never a silent no-op.
    const r2Config = {
      endpoint: retentionEnv.r2Endpoint,
      publicBucket: retentionEnv.r2PublicBucket,
      privateBucket: retentionEnv.r2PrivateBucket,
      accessKeyId: retentionEnv.r2AccessKeyId,
      secretAccessKey: retentionEnv.r2SecretAccessKey,
    }
    const sql = createDatabase(retentionEnv.databaseUrl)
    try {
      const client = createR2Client(r2Config)
      const before = new Date(Date.now() - Number(parsed.RUMAQ_RETENTION_GRACE_DAYS) * 86_400_000)
      const report = await runRetention(
        client,
        r2Config,
        {
          listCandidates: (options) => listRetentionCandidates(sql, options),
          isPinned: (sha256Hex) => isPinned(sql, sha256Hex),
        },
        { before, limit: Number(parsed.RUMAQ_RETENTION_BATCH_LIMIT) }
      )
      log.info('retention pass complete', {
        considered: report.considered,
        skippedPinned: report.skippedPinned,
        deleted: report.deleted,
        failures: report.failures.length,
      })
    } finally {
      await closeDatabase(sql)
    }
  }
  let resolveDone!: () => void
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve
  })
  let stopPromise: Promise<void> | undefined
  const stop = async (): Promise<void> => {
    stopPromise ??= (async () => {
      process.removeListener('SIGTERM', onSigterm)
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
