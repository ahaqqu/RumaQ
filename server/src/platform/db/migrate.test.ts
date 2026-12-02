import { afterAll, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import postgres from 'postgres'
import { adminUrl, describePg } from '../../../test-support/pg'
import { RunnerError, listMigrations, runMigrations } from './migrate'

// Scratch databases: the template clone (mirroring createTestDatabase's
// drop/create pair) carries the artifact's applied migrations and the grants, so
// the probe files are dated well above the artifact head (20990101...) and sort
// after it. Tests 9 and 10 need a bare database instead — the host paths the
// plan rehearses — and do their own admin setup.
const REAL_MIGRATIONS_DIR = join(import.meta.dir, '..', '..', '..', 'migrations')

const scratchNames: string[] = []
const scratchDirs: string[] = []
let counter = 0

function migratorUrlFor(name: string): string {
  const url = new URL(adminUrl())
  url.username = 'rumaq_migrator'
  url.password = 'test_migrator'
  url.pathname = `/${name}`
  return String(url)
}

function adminUrlFor(name: string): string {
  const url = new URL(adminUrl())
  url.pathname = `/${name}`
  return String(url)
}

async function freshDatabase(
  name: string,
  template = true
): Promise<{ migratorUrl: string; adminUrl: string }> {
  const admin = postgres(adminUrl(), { max: 1, idle_timeout: 5, onnotice() {} })
  try {
    await admin`drop database if exists ${admin(name)} with (force)`
    if (template) {
      await admin`create database ${admin(name)} template template_rumaq`
    } else {
      await admin`create database ${admin(name)}`
    }
  } finally {
    await admin.end({ timeout: 5 })
  }
  scratchNames.push(name)
  return { migratorUrl: migratorUrlFor(name), adminUrl: adminUrlFor(name) }
}

function migrationDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'rumaq-runner-'))
  scratchDirs.push(dir)
  // Every artifact carries the real migrations; the probes are dated above
  // the artifact head, so the ledger's real rows stay inside its known range.
  for (const file of listMigrations(REAL_MIGRATIONS_DIR)) {
    writeFileSync(join(dir, file.name), file.sql)
  }
  for (const [name, sql] of Object.entries(files)) {
    writeFileSync(join(dir, name), sql)
  }
  return dir
}

function client(url: string): postgres.Sql {
  return postgres(url, { max: 2, connect_timeout: 5, idle_timeout: 5, onnotice() {} })
}

async function dropScratchDatabases(): Promise<void> {
  const admin = postgres(adminUrl(), { max: 1, idle_timeout: 5, onnotice() {} })
  try {
    for (const name of scratchNames) {
      await admin`drop database if exists ${admin(name)} with (force)`
    }
  } finally {
    await admin.end({ timeout: 5 })
  }
}

describePg('the migration runner against a real PostgreSQL', () => {
  afterAll(async () => {
    await dropScratchDatabases()
    for (const dir of scratchDirs) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('applies pending files in name order and records name, checksum and duration', async () => {
    const db = await freshDatabase(`rumaq_runner_${process.pid}_${++counter}`)
    const ledger = client(db.migratorUrl)
    try {
      // The template clone arrives with the artifact's migrations applied.
      const [before] = await ledger`select count(*)::int as n from app.migrations`
      expect(before.n).toBe(listMigrations(REAL_MIGRATIONS_DIR).length)
    } finally {
      await ledger.end({ timeout: 5 })
    }
    const dir = migrationDir({
      '20990101000001_runner_probe_a.sql': 'create table app.runner_probe_a (id int);\n',
      '20990101000002_runner_probe_b.sql': 'create table app.runner_probe_b (id int);\n',
    })
    const result = await runMigrations(db.migratorUrl, { dir })
    expect(result.applied).toEqual([
      '20990101000001_runner_probe_a.sql',
      '20990101000002_runner_probe_b.sql',
    ])
    expect(result.pending).toEqual([
      '20990101000001_runner_probe_a.sql',
      '20990101000002_runner_probe_b.sql',
    ])
    expect(result.warnings).toEqual([])
    const sql = client(db.migratorUrl)
    try {
      const tables = await sql`
        select
          to_regclass('app.runner_probe_a') is not null as a,
          to_regclass('app.runner_probe_b') is not null as b
      `
      expect(tables[0].a).toBe(true)
      expect(tables[0].b).toBe(true)
      const rows = await sql`
        select name, checksum, applied_by from app.migrations
        where name like '2099010100000%' order by name
      `
      expect(rows.length).toBe(2)
      expect(rows[0].name).toBe('20990101000001_runner_probe_a.sql')
      expect(rows[0].applied_by).toBe('rumaq_migrator')
      expect(rows[0].checksum).toBe(
        createHash('sha256').update('create table app.runner_probe_a (id int);\n').digest('hex')
      )
      expect(rows[1].checksum).toBe(
        createHash('sha256').update('create table app.runner_probe_b (id int);\n').digest('hex')
      )
    } finally {
      await sql.end({ timeout: 5 })
    }
  })

  test('is a no-op at head and a second run applies nothing', async () => {
    const db = await freshDatabase(`rumaq_runner_${process.pid}_${++counter}`)
    const dir = migrationDir({
      '20990101000001_runner_probe_a.sql': 'create table app.runner_probe_a (id int);\n',
    })
    const first = await runMigrations(db.migratorUrl, { dir })
    expect(first.applied).toEqual(['20990101000001_runner_probe_a.sql'])
    const second = await runMigrations(db.migratorUrl, { dir })
    expect(second.applied).toEqual([])
    expect(second.warnings).toEqual([])
    expect(second.pending).toEqual([])
  })

  test('concurrent starts serialize on the lock', async () => {
    const db = await freshDatabase(`rumaq_runner_${process.pid}_${++counter}`)
    const dir = migrationDir({
      '20990101000001_runner_lock_probe.sql':
        'create table app.lock_probe (id int);\nselect pg_sleep(1);\n',
    })
    const [first, second] = await Promise.all([
      runMigrations(db.migratorUrl, { dir }),
      runMigrations(db.migratorUrl, { dir }),
    ])
    expect(first.applied.length + second.applied.length).toBe(1)
    const sql = client(db.migratorUrl)
    try {
      const rows = await sql`
        select name from app.migrations where name = '20990101000001_runner_lock_probe.sql'
      `
      // Without the lock the second run would read an empty probe ledger and
      // fail on the duplicate table; exactly one row proves the serialization.
      expect(rows.length).toBe(1)
    } finally {
      await sql.end({ timeout: 5 })
    }
  })

  test('warns and succeeds when the database is ahead (the rollback case)', async () => {
    const db = await freshDatabase(`rumaq_runner_${process.pid}_${++counter}`)
    const two = migrationDir({
      '20990101000001_runner_probe_a.sql': 'create table app.runner_probe_a (id int);\n',
      '20990101000002_runner_probe_b.sql': 'create table app.runner_probe_b (id int);\n',
    })
    await runMigrations(db.migratorUrl, { dir: two })
    const one = migrationDir({
      '20990101000001_runner_probe_a.sql': 'create table app.runner_probe_a (id int);\n',
    })
    const result = await runMigrations(db.migratorUrl, { dir: one })
    expect(result.applied).toEqual([])
    expect(result.warnings.length).toBe(1)
    expect(result.warnings[0]).toContain('20990101000002_runner_probe_b.sql')
    expect(result.ahead).toEqual(['20990101000002_runner_probe_b.sql'])
  })

  test('fails when an applied file is missing below the artifact head', async () => {
    const db = await freshDatabase(`rumaq_runner_${process.pid}_${++counter}`)
    const two = migrationDir({
      '20990101000001_runner_probe_a.sql': 'create table app.runner_probe_a (id int);\n',
      '20990101000002_runner_probe_b.sql': 'create table app.runner_probe_b (id int);\n',
    })
    await runMigrations(db.migratorUrl, { dir: two })
    const onlySecond = migrationDir({
      '20990101000002_runner_probe_b.sql': 'create table app.runner_probe_b (id int);\n',
    })
    const error = await runMigrations(db.migratorUrl, { dir: onlySecond }).catch((e) => e)
    expect(error).toBeInstanceOf(RunnerError)
    expect(error.message).toContain('20990101000001_runner_probe_a.sql')
  })

  test('fails on a checksum mismatch', async () => {
    const db = await freshDatabase(`rumaq_runner_${process.pid}_${++counter}`)
    const original = 'create table app.runner_probe_a (id int);\n'
    const two = migrationDir({
      '20990101000001_runner_probe_a.sql': original,
      '20990101000002_runner_probe_b.sql': 'create table app.runner_probe_b (id int);\n',
    })
    await runMigrations(db.migratorUrl, { dir: two })
    writeFileSync(
      join(two, '20990101000001_runner_probe_a.sql'),
      'create table app.runner_probe_a (id text);\n'
    )
    const error = await runMigrations(db.migratorUrl, { dir: two }).catch((e) => e)
    expect(error).toBeInstanceOf(RunnerError)
    expect(error.message).toContain('20990101000001_runner_probe_a.sql')
    expect(error.message).toContain(createHash('sha256').update(original).digest('hex'))
  })

  test('fails on an out-of-order pending file', async () => {
    const db = await freshDatabase(`rumaq_runner_${process.pid}_${++counter}`)
    const onlySecond = migrationDir({
      '20990101000002_runner_probe_b.sql': 'create table app.runner_probe_b (id int);\n',
    })
    await runMigrations(db.migratorUrl, { dir: onlySecond })
    const both = migrationDir({
      '20990101000001_runner_probe_a.sql': 'create table app.runner_probe_a (id int);\n',
      '20990101000002_runner_probe_b.sql': 'create table app.runner_probe_b (id int);\n',
    })
    const error = await runMigrations(db.migratorUrl, { dir: both }).catch((e) => e)
    expect(error).toBeInstanceOf(RunnerError)
    expect(error.message).toContain('20990101000001_runner_probe_a.sql')
    expect(error.message).toContain('20990101000002_runner_probe_b.sql')
  })

  test('a crash inside a file leaves no half-applied file and no ledger row', async () => {
    const db = await freshDatabase(`rumaq_runner_${process.pid}_${++counter}`)
    const dir = migrationDir({
      '20990101000001_runner_good.sql': 'create table app.order_probe (id int);\n',
      '20990101000002_runner_bad.sql':
        'create table app.crash_probe (id int);\ninsert into app.crash_probe values (1 / 0);\n',
    })
    const error = await runMigrations(db.migratorUrl, { dir }).catch((e) => e)
    expect(error).toBeInstanceOf(Error)
    const sql = client(db.migratorUrl)
    try {
      const [probe] = await sql`select to_regclass('app.crash_probe') as existing`
      expect(probe.existing).toBeNull()
      const rows = await sql`
        select name from app.migrations where name like '2099010100000%' order by name
      `
      expect(rows.map((row) => row.name)).toEqual(['20990101000001_runner_good.sql'])
    } finally {
      await sql.end({ timeout: 5 })
    }
  })

  test('the host path: migrations apply beside bootstrap-created schemas, with no database-level create', async () => {
    const db = await freshDatabase(`rumaq_runner_${process.pid}_${++counter}`, false)
    const admin = client(db.adminUrl)
    try {
      // The vps bootstrap, as the superuser: schemas, both extensions and the
      // usage grants. No `grant create on database` — the migrator holds none.
      await admin.unsafe(`
        create schema app authorization rumaq_migrator;
        create schema private authorization rumaq_migrator;
        create extension vector schema app;
        create extension pg_trgm schema app;
        grant usage on schema app, private to rumaq_app;
        grant usage on schema app to rumaq_readonly;
      `)
    } finally {
      await admin.end({ timeout: 5 })
    }
    const files = listMigrations(REAL_MIGRATIONS_DIR)
    const result = await runMigrations(db.migratorUrl, { dir: REAL_MIGRATIONS_DIR })
    expect(result.applied).toEqual(files.map((file) => file.name))
    const sql = client(db.migratorUrl)
    try {
      const [rows] = await sql`select count(*)::int as n from app.migrations`
      expect(rows.n).toBe(files.length)
      const [states] = await sql`select count(*)::int as n from app.state_transitions`
      expect(states.n).toBe(37)
    } finally {
      await sql.end({ timeout: 5 })
    }
  })

  test('a database without the bootstrap shape is refused, and nothing is created', async () => {
    const db = await freshDatabase(`rumaq_runner_${process.pid}_${++counter}`, false)
    const admin = client(db.adminUrl)
    try {
      // No app/private schemas; both extensions exist in the default schema
      // (the pre-flight asks only that they exist in pg_extension), and no
      // `create on database` grant to the migrator — the host shape without
      // the bootstrap's schema statements.
      await admin`create extension vector`
      await admin`create extension pg_trgm`
    } finally {
      await admin.end({ timeout: 5 })
    }
    const error = await runMigrations(db.migratorUrl, { dir: REAL_MIGRATIONS_DIR }).catch((e) => e)
    expect(error).toBeInstanceOf(RunnerError)
    expect(error.message).toContain('app')
    expect(error.message).toContain('private')
    expect(error.message).toContain('bootstrap')
    const sql = client(db.adminUrl)
    try {
      const [regs] = await sql`
        select
          to_regnamespace('app') is null as app_missing,
          to_regnamespace('private') is null as private_missing,
          to_regclass('app.migrations') is null as ledger_missing
      `
      expect(regs.app_missing).toBe(true)
      expect(regs.private_missing).toBe(true)
      expect(regs.ledger_missing).toBe(true)
    } finally {
      await sql.end({ timeout: 5 })
    }
  })
})
