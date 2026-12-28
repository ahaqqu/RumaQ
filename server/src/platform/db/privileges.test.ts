import { expect, test } from 'bun:test'
import postgres from 'postgres'
import { describePg, pgDb } from '../../../test-support/pg'
import { RunnerError, assertPrivilegeShape } from './migrate'

// R4a's half of the privilege gate (design §5.4): only the migrator runs DDL,
// the readonly role cannot write, and the app role holds the privilege shape.
// Every negative assertion catches the error and checks SQLSTATE 42501.
describePg('the privilege shape on the R4a tables', () => {
  test('rumaq_app is neither superuser nor an owner, cannot bypass RLS and is not a member of the migrator', async () => {
    const db = pgDb()
    const [row] = await db.app`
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
    expect(row.superuser).toBe(false)
    expect(row.bypassrls).toBe(false)
    expect(row.owns_tables).toBe(false)
    expect(row.member_of_migrator).toBe(false)
    await assertPrivilegeShape(db.app)
  })

  test('assertPrivilegeShape throws naming a violated check', async () => {
    const db = pgDb()
    // The membership is cluster-wide, not per-database: revoke it in a
    // finally — dropping the database does not remove it, and every later
    // test would otherwise see a polluted role.
    const admin = postgres(db.urls.admin, { max: 1, idle_timeout: 5, onnotice() {} })
    try {
      await admin`grant rumaq_migrator to rumaq_app`
      const error = await assertPrivilegeShape(db.app).catch((e) => e)
      expect(error).toBeInstanceOf(RunnerError)
      expect(error.message).toContain('member_of_migrator')
    } finally {
      await admin`revoke rumaq_migrator from rumaq_app`
      await admin.end({ timeout: 5 })
    }
  })

  test('only the migrator runs DDL: alter table as rumaq_app is refused with 42501', async () => {
    const db = pgDb()
    const error = await db.app`alter table app.state_transitions add column probe int`.catch(
      (e) => e
    )
    expect(error.code).toBe('42501')
  })

  test('set role rumaq_migrator as rumaq_app is refused with 42501', async () => {
    const db = pgDb()
    const error = await db.app`set role rumaq_migrator`.catch((e) => e)
    expect(error.code).toBe('42501')
  })

  test('the app role cannot write the ledger or the state table', async () => {
    const db = pgDb()
    const insertLedger = await db.app`
      insert into app.migrations (name, checksum, duration_ms) values ('probe', 'x', 1)
    `.catch((e) => e)
    expect(insertLedger.code).toBe('42501')
    const insertStates = await db.app`
      insert into app.state_transitions (machine, from_state, to_state) values ('run', 'x', 'y')
    `.catch((e) => e)
    expect(insertStates.code).toBe('42501')
    const updateLedger = await db.app`update app.migrations set checksum = 'x'`.catch((e) => e)
    expect(updateLedger.code).toBe('42501')
  })

  test('the readonly role reads but cannot write', async () => {
    const db = pgDb()
    const [count] = await db.readonly`select count(*)::int as n from app.state_transitions`
    expect(count.n).toBe(43)
    const tickRows = await db.readonly`select count(*)::int as n from app.scheduled_tick_events`
    expect(tickRows[0].n).toBe(0)
    const tickInsertErr = await db.readonly`
      insert into app.scheduled_tick_events (
        id, store_source_id, store_code, status, exit_code, reason,
        duration_ms, pipeline_release_ref, recorded_at
      ) values (
        '01930000-0000-7000-8000-000000000991'::uuid,
        '01930000-0000-7000-8000-000000000201'::uuid,
        'superindo-jabodetabek-palembang',
        'ok', 0, 'ok', 100, 'test@1', now()
      )`.catch((e) => e)
    expect(tickInsertErr.code).toBe('42501')
    const error = await db.readonly`
      insert into app.state_transitions (machine, from_state, to_state) values ('run', 'x', 'y')
    `.catch((e) => e)
    expect(error.code).toBe('42501')
  })

  test('the readonly role has no usage on the private schema', async () => {
    const db = pgDb()
    const rows = await db.readonly`select 1 from pg_namespace where nspname = 'private'`
    expect(rows.length).toBe(1)
    const error = await db.readonly`create table private.probe (id int)`.catch((e) => e)
    expect(error.code).toBe('42501')
  })
})
