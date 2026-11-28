import { afterAll, beforeAll, beforeEach, describe } from 'bun:test'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import postgres, { type Sql } from 'postgres'
import { listMigrations, runMigrations } from '../src/platform/db/migrate'

export type TestDatabase = {
  name: string
  urls: { admin: string; migrator: string; app: string; readonly: string }
  migrator: Sql
  app: Sql
  readonly: Sql
  drop(): Promise<void>
}

export function adminUrl(): string {
  const url = process.env.RUMAQ_TEST_PG_ADMIN_URL
  if (!url) {
    throw new Error('RUMAQ_TEST_PG_ADMIN_URL is unset or empty; run ./scripts/test.sh unit server')
  }
  return url
}

// Builds a role's URL from the admin URL: same host and port, swapped
// credentials and database.
function roleUrl(admin: string, user: string, password: string, database: string): string {
  const url = new URL(admin)
  url.username = user
  url.password = password
  url.pathname = `/${database}`
  return String(url)
}

// `CREATE EXTENSION vector` must run as the superuser — pgvector's control file
// has no `trusted` line (production: postgresql-17-pgvector 0.8.0-1), so it
// fails as `rumaq_migrator`. `pg_trgm` is trusted (`trusted = true`) and either
// role can create it. On the host the vps bootstrap pre-creates both. Never
// "fix" a failure here by granting superuser to the migrator.
//
// The bootstrap's shape exactly (design §6), as the superuser: schemas, both
// extensions, and the two schema-usage grants. Everything else — the enums,
// the state table, the ledger — is the real runner's, applied as
// `rumaq_migrator` against `rumaq_base` below, exactly as the oneshot unit
// will on the host. The stamp folds in every migration's name and checksum,
// so a migration change rebuilds the template.
const SETUP_SQL = `
create schema app authorization rumaq_migrator;
create schema private authorization rumaq_migrator;
create extension vector schema app;
create extension pg_trgm schema app;
grant usage on schema app, private to rumaq_app;
grant usage on schema app to rumaq_readonly;
`
const MIGRATIONS_DIR = join(import.meta.dir, '..', 'migrations')
const migrationStamp = listMigrations(MIGRATIONS_DIR)
  .map((file) => `${file.name}:${file.checksum}`)
  .join('\n')
const SETUP_STAMP = createHash('sha256').update(SETUP_SQL).update(migrationStamp).digest('hex')

const ROLES = [
  { name: 'rumaq_migrator', password: 'test_migrator' },
  { name: 'rumaq_app', password: 'test_app' },
  { name: 'rumaq_readonly', password: 'test_readonly' },
] as const

function roleSql(name: string, password: string): string {
  return `do $$
begin
  if not exists (select 1 from pg_roles where rolname = '${name}') then
    create role ${name} login nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  alter role ${name} with login password '${password}' nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
end
$$;`
}

let clusterPromise: Promise<void> | null = null

export function ensureTestCluster(): Promise<void> {
  clusterPromise ??= buildCluster()
  return clusterPromise
}

async function buildCluster(): Promise<void> {
  const admin = postgres(adminUrl(), { max: 1, idle_timeout: 5, onnotice() {} })
  try {
    await admin`select pg_advisory_lock(782001)`
    for (const role of ROLES) {
      await admin.unsafe(roleSql(role.name, role.password))
    }
    const [template] = await admin`
      select shobj_description(oid, 'pg_database') as comment
      from pg_database
      where datname = 'template_rumaq'
    `
    if (template?.comment === `rumaq-test-template:${SETUP_STAMP}`) {
      await admin`select pg_advisory_unlock(782001)`
      return
    }
    await admin.unsafe('drop database if exists template_rumaq with (force)')
    await admin.unsafe('drop database if exists rumaq_base with (force)')
    await admin.unsafe('create database rumaq_base')
    const baseUrl = new URL(adminUrl())
    baseUrl.pathname = '/rumaq_base'
    const base = postgres(baseUrl.href, { max: 1, idle_timeout: 5, onnotice() {} })
    try {
      await base.unsafe(SETUP_SQL)
    } finally {
      await base.end({ timeout: 5 })
    }
    const migratorUrl = roleUrl(adminUrl(), 'rumaq_migrator', 'test_migrator', 'rumaq_base')
    const result = await runMigrations(migratorUrl, { dir: MIGRATIONS_DIR, command: 'up' })
    if (result.applied.length !== listMigrations(MIGRATIONS_DIR).length) {
      throw new Error('the template build did not apply every migration')
    }
    await admin.unsafe('create database template_rumaq template rumaq_base')
    await admin.unsafe(`comment on database template_rumaq is 'rumaq-test-template:${SETUP_STAMP}'`)
    await admin`select pg_advisory_unlock(782001)`
  } finally {
    await admin.end({ timeout: 5 })
  }
}

let databaseCounter = 0

export async function createTestDatabase(): Promise<TestDatabase> {
  await ensureTestCluster()
  const name = `rumaq_test_${process.pid}_${++databaseCounter}`
  const admin = postgres(adminUrl(), { max: 1, idle_timeout: 5, onnotice() {} })
  try {
    await admin`drop database if exists ${admin(name)} with (force)`
    await admin`create database ${admin(name)} template template_rumaq`
  } finally {
    await admin.end({ timeout: 5 })
  }
  const adminUrlValue = adminUrl()
  const superuser = new URL(adminUrlValue)
  const [migratorRole, appRole, readonlyRole] = ROLES
  const urls = {
    admin: roleUrl(adminUrlValue, superuser.username, superuser.password, name),
    migrator: roleUrl(adminUrlValue, migratorRole.name, migratorRole.password, name),
    app: roleUrl(adminUrlValue, appRole.name, appRole.password, name),
    readonly: roleUrl(adminUrlValue, readonlyRole.name, readonlyRole.password, name),
  }
  const clientOptions = { max: 2, connect_timeout: 5, idle_timeout: 5, onnotice() {} }
  const migrator = postgres(urls.migrator, { ...clientOptions })
  const app = postgres(urls.app, { ...clientOptions })
  const readonly = postgres(urls.readonly, { ...clientOptions })
  async function drop(): Promise<void> {
    await migrator.end({ timeout: 5 })
    await app.end({ timeout: 5 })
    await readonly.end({ timeout: 5 })
    const adminForDrop = postgres(adminUrl(), { max: 1, idle_timeout: 5, onnotice() {} })
    try {
      await adminForDrop`drop database if exists ${adminForDrop(name)} with (force)`
    } finally {
      await adminForDrop.end({ timeout: 5 })
    }
  }
  return { name, urls, migrator, app, readonly, drop }
}

let suiteDatabase: TestDatabase | null = null

// Every PG-backed test lives inside a describePg; suites run one after another,
// so the single variable is safe.
export function describePg(name: string, body: () => void): void {
  describe(name, () => {
    beforeAll(async () => {
      suiteDatabase = await createTestDatabase()
    })
    beforeEach(() => {
      console.log('pg-backed test started')
    })
    afterAll(async () => {
      if (suiteDatabase) {
        await suiteDatabase.drop()
        suiteDatabase = null
      }
    })
    body()
  })
}

export function pgDb(): TestDatabase {
  if (!suiteDatabase) throw new Error('pgDb() called outside describePg')
  return suiteDatabase
}
