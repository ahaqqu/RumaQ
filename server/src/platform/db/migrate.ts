import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import postgres, { type ISql, type Sql } from 'postgres'

// The in-artifact migration runner (design §6): lock, checksum, order,
// transaction, ledger — the five things this slice's tests prove against a
// real PostgreSQL. It ships as the migrate entrypoint; a oneshot unit runs
// it before every app start, including after a rollback, so the rules are
// written for an artifact whose migrations can be a subset of the ledger's:
//   1. an applied migration sorting above the artifact's own last file:
//      the database is ahead (a rollback) — warn, exit 0;
//   2. an applied migration missing locally at or below the artifact's
//      last file: a file was removed inside the known range — fail;
//   3. a checksum mismatch on a file the artifact has — fail;
//   4. a pending file sorting below an applied one — fail;
//   5. at head: a no-op of about a second — exit 0.
// No down migrations. Each pending file runs in one transaction with its
// ledger row, so a crash leaves no half-applied file and no row. A
// migration never contains CREATE EXTENSION; the runner names the missing
// one instead. Nothing non-transactional exists in Phase 2.

// Fixed, and distinct from the harness's cluster-setup lock (782001).
const MIGRATIONS_LOCK_KEY = 782002

export class RunnerError extends Error {
  readonly name = 'RunnerError'
}

function fail(message: string): never {
  throw new RunnerError(message)
}

export type MigrationFile = { name: string; checksum: string; sql: string }

// Lexicographic order is apply order (design §6): YYYYMMDDHHMMSS_slug.sql.
export function listMigrations(dir: string): MigrationFile[] {
  const names = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort()
  return names.map((name) => {
    const sql = readFileSync(join(dir, name), 'utf8')
    return { name, sql, checksum: createHash('sha256').update(sql).digest('hex') }
  })
}

export type LedgerRow = { name: string; checksum: string }

export type RunnerResult = {
  command: 'up' | 'status' | 'verify'
  head: string | null
  applied: string[]
  pending: string[]
  ahead: string[]
  warnings: string[]
}

const LEDGER_SQL = `
  create table if not exists app.migrations (
    name        text primary key,
    checksum    char(64) not null,
    applied_at  timestamptz not null default now(),
    duration_ms int not null,
    applied_by  text not null default current_user
  );
  grant select on app.migrations to rumaq_app, rumaq_readonly;
`

async function ensureExtensions(sql: ISql): Promise<void> {
  const rows = await sql`select extname from pg_extension where extname in ('vector', 'pg_trgm')`
  const have = new Set(rows.map((row) => row.extname))
  const missing = ['vector', 'pg_trgm'].filter((name) => !have.has(name))
  if (missing.length > 0) {
    fail(
      `missing extension(s): ${missing.join(', ')} — the bootstrap creates them; a migration may not`
    )
  }
}

async function ensureSchemas(sql: ISql): Promise<void> {
  const rows = await sql`
    select nspname, pg_get_userbyid(nspowner) = current_user as owned
    from pg_namespace where nspname in ('app', 'private')
  `
  const found = new Map(rows.map((row) => [row.nspname, row.owned]))
  const missing = ['app', 'private'].filter((name) => !found.has(name))
  if (missing.length > 0) {
    fail(
      `missing schema(s): ${missing.join(', ')} — the owner-run database bootstrap creates them; a migration may not`
    )
  }
  const foreign = [...found].filter(([, owned]) => owned !== true).map(([name]) => name)
  if (foreign.length > 0) {
    fail(
      `schema(s) not owned by the current user: ${foreign.join(', ')} — the bootstrap shape has rumaq_migrator own them`
    )
  }
}

async function readLedger(sql: ISql): Promise<LedgerRow[]> {
  const rows = await sql`select name, checksum from app.migrations order by name`
  return rows.map((row) => ({ name: row.name, checksum: row.checksum }))
}

// The comparison the #784 rules define. Read-only; shared by up and verify.
export function compareMigrations(
  files: MigrationFile[],
  ledger: LedgerRow[]
): { warnings: string[]; pending: string[]; problems: string[] } {
  const warnings: string[] = []
  const problems: string[] = []
  const head = files.length > 0 ? files[files.length - 1].name : null
  const byName = new Map(files.map((file) => [file.name, file]))
  const appliedNames = new Set(ledger.map((row) => row.name))
  for (const row of ledger) {
    const local = byName.get(row.name)
    if (local === undefined) {
      if (head === null || row.name > head) {
        warnings.push(
          `${row.name} is applied but not in this artifact (the database is ahead — a rollback); continuing`
        )
      } else {
        problems.push(
          `${row.name} is applied but missing from the artifact inside its known range (below ${head})`
        )
      }
    } else if (local.checksum !== row.checksum) {
      problems.push(
        `checksum mismatch on ${row.name}: the ledger records ${row.checksum}, the file hashes ${local.checksum}`
      )
    }
  }
  const pending = files.filter((file) => !appliedNames.has(file.name))
  const lastApplied = ledger.length > 0 ? ledger[ledger.length - 1].name : ''
  for (const file of pending) {
    if (file.name < lastApplied) {
      problems.push(`${file.name} sorts below the applied ${lastApplied} — out of order`)
    }
  }
  return { warnings, pending: pending.map((file) => file.name), problems }
}

export async function runMigrations(
  url: string,
  { dir, command = 'up' }: { dir: string; command?: 'up' | 'status' | 'verify' }
): Promise<RunnerResult> {
  const files = listMigrations(dir)
  const head = files.length > 0 ? files[files.length - 1].name : null
  const sql = postgres(url, {
    max: 2,
    connect_timeout: 2,
    idle_timeout: 5,
    onnotice() {},
    connection: { statement_timeout: 0 },
  })
  try {
    if (command === 'status') {
      const ledger = await readLedger(sql).catch(() => [] as LedgerRow[])
      const appliedNames = new Set(ledger.map((row) => row.name))
      return {
        command,
        head,
        applied: ledger.map((row) => row.name),
        pending: files.filter((file) => !appliedNames.has(file.name)).map((file) => file.name),
        ahead: [],
        warnings: [],
      }
    }
    const reserved = await sql.reserve()
    try {
      if (command === 'up') {
        await reserved`select pg_advisory_lock(${MIGRATIONS_LOCK_KEY})`
      }
      await ensureExtensions(reserved)
      await ensureSchemas(reserved)
      await reserved.unsafe(LEDGER_SQL)
      const currentLedger = await readLedger(reserved)
      const { warnings, pending, problems } = compareMigrations(files, currentLedger)
      if (command === 'verify') {
        if (problems.length > 0) fail(problems.join('; '))
        return {
          command,
          head,
          applied: currentLedger.map((r) => r.name),
          pending,
          ahead: [],
          warnings,
        }
      }
      if (problems.length > 0) fail(problems.join('; '))
      const appliedNow: string[] = []
      for (const file of files) {
        if (!pending.includes(file.name)) continue
        const startedAt = Date.now()
        await sql.begin(async (tx) => {
          await tx.unsafe(file.sql)
          await tx`insert into app.migrations (name, checksum, duration_ms) values (${file.name}, ${file.checksum}, ${Date.now() - startedAt})`
        })
        appliedNow.push(file.name)
      }
      return {
        command: 'up',
        head,
        applied: appliedNow,
        pending,
        ahead:
          warnings.length > 0
            ? currentLedger.filter((r) => !files.some((f) => f.name === r.name)).map((r) => r.name)
            : [],
        warnings,
      }
    } finally {
      if (command === 'up') {
        await reserved`select pg_advisory_unlock(${MIGRATIONS_LOCK_KEY})`.catch(() => {})
      }
      await reserved.release()
    }
  } finally {
    await sql.end({ timeout: 5 })
  }
}

export interface VerifyMigrationsReadOnlyOptions {
  /** Allow strictly-trailing pending migrations (every pending > lastApplied). Default: false. */
  allowTrailingPending?: boolean
  /** Reject applied migrations sorting above local head (unknown/rogue migrations). Default: true. */
  rejectAhead?: boolean
  /** Reject an empty app.migrations ledger (blank dump). Default: true. */
  requireNonEmptyLedger?: boolean
}

export type VerifyMigrationsReadOnlyResult = RunnerResult & {
  databaseHead: string | null
}

// Strictly read-only migration verification for restore drills and
// least-privilege callers (e.g. rumaq_readonly): runs inside a READ ONLY
// transaction with zero DDL, no schema-ownership check, and no advisory lock.
// Fails if required extensions are missing, if app.migrations cannot be read
// or is empty (when requireNonEmptyLedger is true), if compareMigrations reports
// any problem (missing in-range files, checksum mismatch, out-of-order), if
// unknown migrations exist ahead of the artifact head (when rejectAhead is
// true), or if any migration file is pending (unless allowTrailingPending is
// true).
export async function verifyMigrationsReadOnly(
  sql: Sql,
  dir: string,
  options: VerifyMigrationsReadOnlyOptions = {}
): Promise<VerifyMigrationsReadOnlyResult> {
  const allowTrailingPending = options.allowTrailingPending ?? false
  const rejectAhead = options.rejectAhead ?? true
  const requireNonEmptyLedger = options.requireNonEmptyLedger ?? true
  const files = listMigrations(dir)
  const head = files.length > 0 ? files[files.length - 1].name : null
  return sql.begin('read only', async (tx) => {
    await ensureExtensions(tx)
    const ledger = await readLedger(tx)
    if (requireNonEmptyLedger && ledger.length === 0) {
      fail('restore database has an empty migration ledger (0 applied migrations)')
    }
    const { warnings, pending, problems } = compareMigrations(files, ledger)
    if (problems.length > 0) fail(problems.join('; '))
    const fileNames = new Set(files.map((file) => file.name))
    const ahead = ledger.filter((row) => !fileNames.has(row.name)).map((row) => row.name)
    if (rejectAhead && ahead.length > 0) {
      fail(
        `restore database has ${ahead.length} unknown migration(s) ahead of artifact head: ${ahead.join(', ')}`
      )
    }
    if (!allowTrailingPending && pending.length > 0) {
      fail(`restore database has ${pending.length} pending migration(s): ${pending.join(', ')}`)
    }
    return {
      command: 'verify',
      head,
      databaseHead: ledger.at(-1)?.name ?? null,
      applied: ledger.map((row) => row.name),
      pending,
      ahead,
      warnings,
    }
  })
}

// The privilege shape the app role must have (design §5.4 item 6): not
// superuser, no BYPASSRLS, owns no table, is not a member of the owner
// role. Runs at every startup and in the tests; /readyz reports it.
export async function assertPrivilegeShape(sql: ISql): Promise<void> {
  const [row] = await sql`
    select
      r.rolsuper as superuser,
      r.rolbypassrls as bypassrls,
      exists (
        select 1 from pg_class c
        where c.relowner = (select oid from pg_roles where rolname = current_user)
          and c.relkind in ('r', 'p')
      ) as owns_tables,
      pg_has_role(current_user, 'rumaq_migrator', 'member') as member_of_migrator
    from pg_roles r
    where r.rolname = current_user
  `
  if (row === undefined)
    fail('the privilege shape cannot be read — no pg_roles row for the current user')
  const violated = Object.entries(row)
    .filter(([, value]) => value === true)
    .map(([key]) => key)
  if (violated.length > 0) {
    fail(`the app role violates the privilege shape: ${violated.join(', ')}`)
  }
}

// What /readyz reports (the #784 comment): the artifact's head and the
// database's head. A database ahead of the artifact is healthy (case 1 —
// a release keeps working on the newer schema); a database behind it is
// not (the migrate unit failed), and neither is an unreachable database
// or a mis-shaped role.
export type ReadinessChecks = {
  database: boolean
  privileges: boolean
  migrations: {
    artifactHead: string | null
    databaseHead: string | null
    ahead: boolean
    behind: boolean
  }
}
export type ReadinessReport = { ok: boolean; checks: ReadinessChecks }

export async function readinessReport(sql: ISql, dir: string): Promise<ReadinessReport> {
  let database = false
  try {
    await sql`select 1`
    database = true
  } catch {
    database = false
  }
  let privileges = false
  try {
    await assertPrivilegeShape(sql)
    privileges = true
  } catch {
    privileges = false
  }
  const artifactHead = listMigrations(dir).at(-1)?.name ?? null
  let databaseHead: string | null = null
  try {
    const [row] = await sql`select max(name) as head from app.migrations`
    databaseHead = row?.head ?? null
  } catch {
    databaseHead = null
  }
  const ahead = databaseHead !== null && (artifactHead === null || databaseHead > artifactHead)
  const behind = artifactHead !== null && (databaseHead === null || databaseHead < artifactHead)
  return {
    ok: database && privileges && !behind,
    checks: { database, privileges, migrations: { artifactHead, databaseHead, ahead, behind } },
  }
}
