import * as v from 'valibot'
import { verifyEvidenceAssetIntegrity } from '../../core/evidence'
import { getPublicMeta, queryPublicCampaigns, queryPublicOffers } from '../../core/publication'
import { EnvError, parseEnv, readUnitEnv } from '../../platform/config'
import { closeDatabase, createDatabase } from '../../platform/db'
import { verifyMigrationsReadOnly } from '../../platform/db/migrate'

export const restoreVerifyEnv = v.strictObject({
  RUMAQ_RESTORE_DATABASE_URL: v.pipe(
    v.string('must be a valid postgres URL'),
    v.url('must be a valid postgres URL')
  ),
  RUMAQ_MIGRATIONS_DIR: v.optional(v.string(), 'migrations'),
  RUMAQ_RESTORE_VERIFY_MODE: v.optional(
    v.picklist(['full', 'ledger-only'], "must be 'full' or 'ledger-only'"),
    'full'
  ),
})

export interface RestoreVerifyFullSummary {
  mode: 'full'
  migrateHead: string | null
  evidenceAssetCount: number
  publicStoreCount: number
  campaignCount: number
  offerCount: number
}

export interface RestoreVerifyLedgerSummary {
  mode: 'ledger-only'
  dumpHead: string | null
  artifactHead: string | null
  appliedCount: number
  trailingPending: string[]
}

export type RestoreVerifySummary = RestoreVerifyFullSummary | RestoreVerifyLedgerSummary

const FORBIDDEN_QUERY_PARAMS = new Set(['database', 'dbname', 'service', 'servicefile'])

export function formatErrorProblems(error: unknown): string[] {
  const raw = error instanceof EnvError ? error.problems : [String(error)]
  return raw.map((item) =>
    item
      .replace(/Received\s+"[^"]*"/gi, 'Received "[redacted]"')
      .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[redacted-url]')
  )
}

// Refuse non-Postgres protocols, libpq override query parameters, multi-segment
// paths, and empty/live database names so restore-verify can never accidentally
// run against production. Never echo raw URLs or credentials in error messages.
export function assertSafeRestoreDatabaseUrl(rawUrl: string): void {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error('RUMAQ_RESTORE_DATABASE_URL is not a valid URL')
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(
      `refusing non-postgres protocol '${parsed.protocol}' in RUMAQ_RESTORE_DATABASE_URL`
    )
  }
  for (const key of parsed.searchParams.keys()) {
    const normalized = key.trim().toLowerCase()
    if (FORBIDDEN_QUERY_PARAMS.has(normalized)) {
      throw new Error(
        `refusing forbidden query parameter '${normalized}' in RUMAQ_RESTORE_DATABASE_URL`
      )
    }
  }
  const rawPath = parsed.pathname.replace(/^\/+/, '').replace(/\/+$/, '')
  let dbName: string
  try {
    dbName = decodeURIComponent(rawPath).trim().toLowerCase()
  } catch {
    throw new Error('RUMAQ_RESTORE_DATABASE_URL contains an invalid database path')
  }
  if (rawPath.includes('/') || dbName.includes('/')) {
    throw new Error('refusing multi-segment database path in RUMAQ_RESTORE_DATABASE_URL')
  }
  if (dbName === '' || dbName === 'rumaq') {
    throw new Error(
      `refusing to run restore-verify against empty or live database name '${dbName || '(empty)'}'`
    )
  }
}

function todayWibDate(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

export async function start(
  env: Record<string, string | undefined>
): Promise<RestoreVerifySummary> {
  const parsed = parseEnv(restoreVerifyEnv, env)
  assertSafeRestoreDatabaseUrl(parsed.RUMAQ_RESTORE_DATABASE_URL)

  const mode = parsed.RUMAQ_RESTORE_VERIFY_MODE ?? 'full'
  const migrationsDir = parsed.RUMAQ_MIGRATIONS_DIR ?? 'migrations'
  const sql = createDatabase(parsed.RUMAQ_RESTORE_DATABASE_URL, { max: 2 })
  try {
    if (mode === 'ledger-only') {
      // Stage 1: verify raw dump ledger integrity read-only (zero DDL), tolerating
      // strictly-trailing pending migrations on main without running main-HEAD queries.
      const migrationResult = await verifyMigrationsReadOnly(sql, migrationsDir, {
        allowTrailingPending: true,
        rejectAhead: true,
        requireNonEmptyLedger: true,
      })
      return {
        mode: 'ledger-only',
        dumpHead: migrationResult.databaseHead,
        artifactHead: migrationResult.head,
        appliedCount: migrationResult.applied.length,
        trailingPending: migrationResult.pending,
      }
    }

    // 1. R4a: verify migration ledger and checksums read-only (zero DDL), with zero pending.
    const migrationResult = await verifyMigrationsReadOnly(sql, migrationsDir)

    // 2. R6: verify content-addressed evidence assets and pin/reference integrity.
    const integrity = await verifyEvidenceAssetIntegrity(sql)
    if (integrity.invalidAssetCount > 0 || integrity.brokenRefCount > 0) {
      throw new Error(
        `evidence asset integrity check failed: invalidAssetCount=${integrity.invalidAssetCount}, brokenRefCount=${integrity.brokenRefCount}`
      )
    }

    // 3. R9: verify public-read queries succeed and return consistent structures.
    const asOf = todayWibDate()
    const meta = await getPublicMeta(sql, { asOf })
    const campaigns = await queryPublicCampaigns(sql, { status: 'all', asOf })
    const offers = await queryPublicOffers(sql, { asOf })

    if (
      meta.data.asOf !== asOf ||
      campaigns.data.meta.asOf !== asOf ||
      offers.data.meta.asOf !== asOf ||
      !Array.isArray(meta.data.retailers) ||
      !Array.isArray(campaigns.data.items) ||
      !Array.isArray(offers.data.items) ||
      typeof meta.data.enabledPublicStoreCount !== 'number' ||
      !Number.isFinite(meta.data.enabledPublicStoreCount) ||
      typeof offers.data.meta.totalVerifiedInScope !== 'number' ||
      !Number.isFinite(offers.data.meta.totalVerifiedInScope)
    ) {
      throw new Error('public-read verification returned inconsistent payload shape')
    }

    return {
      mode: 'full',
      migrateHead: migrationResult.head,
      evidenceAssetCount: integrity.assetCount,
      publicStoreCount: meta.data.enabledPublicStoreCount,
      campaignCount: campaigns.data.items.length,
      offerCount: offers.data.meta.totalVerifiedInScope,
    }
  } finally {
    await closeDatabase(sql)
  }
}

if (import.meta.main) {
  try {
    const summary = await start(readUnitEnv())
    console.log(JSON.stringify(summary))
    process.exit(0)
  } catch (error) {
    console.error(
      JSON.stringify({
        level: 'error',
        time: new Date().toISOString(),
        service: 'restore-verify',
        msg: 'restore verification failed',
        problems: formatErrorProblems(error),
      })
    )
    process.exit(1)
  }
}
