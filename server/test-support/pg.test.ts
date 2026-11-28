import { expect, it } from 'bun:test'
import postgres, { type PostgresError } from 'postgres'
import { adminUrl, createTestDatabase, describePg, pgDb } from './pg'

// Reads the SQLSTATE of a statement that must fail, or '00000' when no error is
// thrown, so a refused statement and a successful one read the same way.
async function sqlstate(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn()
    return '00000'
  } catch (error) {
    return (error as PostgresError).code
  }
}

describePg('pg test-support', () => {
  it('current_user on each client is rumaq_migrator, rumaq_app, rumaq_readonly', async () => {
    const db = pgDb()
    const [migrator] = await db.migrator`select current_user`
    const [app] = await db.app`select current_user`
    const [readonly] = await db.readonly`select current_user`
    expect(migrator.current_user).toBe('rumaq_migrator')
    expect(app.current_user).toBe('rumaq_app')
    expect(readonly.current_user).toBe('rumaq_readonly')
  })

  it('server_version_num is at least 170000 and below 180000', async () => {
    const db = pgDb()
    const [row] = await db.migrator`select current_setting('server_version_num')::int as version`
    expect(row.version).toBeGreaterThanOrEqual(170000)
    expect(row.version).toBeLessThan(180000)
  })

  it('pg_extension has two rows with vector at 0.8.0', async () => {
    const db = pgDb()
    const rows = await db.migrator`
      select extname, extversion
      from pg_extension
      where extname in ('vector', 'pg_trgm')
      order by 1
    `
    expect(rows.map((row) => row.extname)).toEqual(['pg_trgm', 'vector'])
    expect(rows.find((row) => row.extname === 'vector')?.extversion).toBe('0.8.0')
  })

  it('rolsuper, rolbypassrls, rolcreaterole, rolcreatedb are all false for current_user', async () => {
    const db = pgDb()
    for (const client of [db.migrator, db.app, db.readonly]) {
      const [row] = await client`
        select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb
        from pg_roles
        where rolname = current_user
      `
      expect(row.rolsuper).toBe(false)
      expect(row.rolbypassrls).toBe(false)
      expect(row.rolcreaterole).toBe(false)
      expect(row.rolcreatedb).toBe(false)
    }
  })

  it('count(*) from pg_tables where tableowner = current_user is 0 on app and readonly', async () => {
    const db = pgDb()
    const [app] = await db.app`
      select count(*)::int as tables
      from pg_tables
      where tableowner = current_user
    `
    const [readonly] = await db.readonly`
      select count(*)::int as tables
      from pg_tables
      where tableowner = current_user
    `
    expect(app.tables).toBe(0)
    expect(readonly.tables).toBe(0)
  })

  it('migrator creates app.pg_probe and drops it', async () => {
    const db = pgDb()
    await db.migrator`create table app.pg_probe(id int)`
    await db.migrator`drop table app.pg_probe`
  })

  it('rumaq_readonly cannot read a table in private (42501)', async () => {
    const db = pgDb()
    await db.migrator`create table private.pg_probe_private(id int)`
    await db.migrator`insert into private.pg_probe_private values (1)`
    expect(await sqlstate(() => db.readonly`select count(*) from private.pg_probe_private`)).toBe(
      '42501'
    )
    await db.migrator`drop table private.pg_probe_private`
  })

  it('app and readonly cannot create tables, app cannot create schemas (42501)', async () => {
    const db = pgDb()
    expect(await sqlstate(() => db.app`create table app.pg_probe(id int)`)).toBe('42501')
    expect(await sqlstate(() => db.readonly`create table app.pg_probe(id int)`)).toBe('42501')
    expect(await sqlstate(() => db.app`create schema app_probe`)).toBe('42501')
  })

  it('app cannot set role rumaq_migrator (42501)', async () => {
    const db = pgDb()
    expect(await sqlstate(() => db.app`set role rumaq_migrator`)).toBe('42501')
  })

  it('migrator cannot create extension vector (42501)', async () => {
    const db = pgDb()
    // A database copied from template_rumaq already carries `vector`, so the
    // bare statement answers 42710 before any privilege check; it is dropped
    // and restored on this test's own copy so the refusal is the privilege.
    const admin = postgres(db.urls.admin, { max: 1, idle_timeout: 5, onnotice() {} })
    try {
      await admin`drop extension vector`
      expect(await sqlstate(() => db.migrator`create extension vector schema app`)).toBe('42501')
      await admin`create extension vector schema app`
    } finally {
      await admin.end({ timeout: 5 })
    }
  })

  it('createTestDatabase calls are isolated and drop removes the database', async () => {
    const first = await createTestDatabase()
    const second = await createTestDatabase()
    expect(first.name).not.toBe(second.name)
    await first.migrator`create table app.pg_probe(id int)`
    const [present] = await second.app`
      select count(*)::int as found
      from pg_tables
      where schemaname = 'app' and tablename = 'pg_probe'
    `
    expect(present.found).toBe(0)
    await first.drop()
    const admin = postgres(adminUrl(), { max: 1, idle_timeout: 5, onnotice() {} })
    try {
      const [gone] = await admin`
        select count(*)::int as found
        from pg_database
        where datname = ${first.name}
      `
      expect(gone.found).toBe(0)
    } finally {
      await admin.end({ timeout: 5 })
    }
    await second.drop()
  })
})
