import { beforeAll, describe, expect, test } from 'bun:test'
import type { Sql } from 'postgres'
import { describePg, pgDb, type TestDatabase } from '../../../test-support/pg'
import { withTenant, type TenantActor } from './index'

// The tenancy contract lived, not described (design §5.4 item 6, §4.5):
// real connections logged in as rumaq_app, rumaq_readonly and
// rumaq_migrator — never SET ROLE — with current_user asserted first where
// the design asks. Fixtures are seeded as the migrator, the table owner
// whom ENABLE (never FORCE) does not bind, with rumaq.user_id set where
// the creator-as-owner trigger needs it. Negative assertions check the
// SQLSTATE: 42501 at the policy, 23503 at the composite foreign key.
const u1 = '11111111-1111-4111-8111-111111111111'
const u2 = '22222222-2222-4222-8222-222222222222'
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const D = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e'
const E = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const p1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'

function actor(userId: string): TenantActor {
  return { userId }
}

async function currentUser(sql: Sql): Promise<string> {
  const rows = await sql`select current_user as who`
  return String(rows[0].who)
}

async function pgErrorCode(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    return 'ok'
  } catch (error) {
    const code = (error as { code?: string }).code
    return code ?? String(error)
  }
}

async function seedUser(db: TestDatabase, id: string): Promise<void> {
  await db.migrator`insert into private.users (id) values (${id})`
}

// The migrator owns the tables, so its own writes bypass the policies —
// ownership, not a bypass flag, is why fixtures may seed (test 10 records
// the point). The creator trigger binds every writer, so the session
// variable is set in the same transaction for it.
async function seedHousehold(db: TestDatabase, id: string, ownerId: string): Promise<void> {
  await db.migrator.begin(async (tx) => {
    await tx`select set_config('rumaq.user_id', ${ownerId}, true)`
    await tx`insert into private.households (id) values (${id})`
  })
}

// The app path: the household is created through withTenant inside
// sql.begin on the app connection, so the insert policy and the
// creator-as-owner trigger both fire exactly as a request would run them.
async function createHousehold(app: Sql, creator: TenantActor, id: string): Promise<void> {
  await app.begin(async (tx) =>
    withTenant(tx, creator, async (t) => {
      await t`insert into private.households (id) values (${id})`
    })
  )
}

describePg('the tenancy contract, lived as rumaq_app', () => {
  const db = () => pgDb()

  beforeAll(async () => {
    await seedUser(db(), u1)
    await seedUser(db(), u2)
  })

  test('no tenant context yields zero rows and an empty session view', async () => {
    const d = db()
    expect(await currentUser(d.app)).toBe('rumaq_app')
    expect(Number((await d.app`select count(*) as n from private.users`)[0].n)).toBe(0)
    expect(Number((await d.app`select count(*) as n from private.households`)[0].n)).toBe(0)
    expect(Number((await d.app`select count(*) as n from private.household_members`)[0].n)).toBe(0)
    expect(Number((await d.app`select count(*) as n from private.session_households`)[0].n)).toBe(0)
  })

  test('household A sees household A only', async () => {
    const d = db()
    expect(await currentUser(d.app)).toBe('rumaq_app')
    await createHousehold(d.app, actor(u1), A)
    const memberInsert = await pgErrorCode(() =>
      d.app.begin(async (tx) =>
        withTenant(
          tx,
          actor(u1),
          (t) =>
            t`insert into private.household_members (household_id, user_id, role) values (${A}, ${u2}, 'member')`
        )
      )
    )
    expect(memberInsert).toBe('ok')
    await createHousehold(d.app, actor(u2), B)
    const seenByU1 = await d.app.begin(async (tx) =>
      withTenant(
        tx,
        actor(u1),
        (t) => t`select distinct household_id as id from private.household_members order by id`
      )
    )
    expect(seenByU1.map((row) => String(row.id))).toEqual([A])
    const seenByU2 = await d.app.begin(async (tx) =>
      withTenant(
        tx,
        actor(u2),
        (t) => t`select distinct household_id as id from private.household_members order by id`
      )
    )
    expect(seenByU2.map((row) => String(row.id))).toEqual([A, B])
  })

  test('a cross-household insert is refused by the policy with 42501', async () => {
    const d = db()
    expect(await currentUser(d.app)).toBe('rumaq_app')
    const code = await pgErrorCode(() =>
      d.app.begin(async (tx) =>
        withTenant(
          tx,
          actor(u1),
          (t) =>
            t`insert into private.household_members (household_id, user_id, role) values (${B}, ${u1}, 'member')`
        )
      )
    )
    expect(code).toBe('42501')
  })

  test('the composite-key pattern rejects a cross-household parent reference with 23503', async () => {
    const d = db()
    expect(await currentUser(d.app)).toBe('rumaq_app')
    await d.migrator.unsafe(
      'create table private.tenancy_probe_parents (household_id uuid not null, id uuid not null, unique (household_id, id))'
    )
    await d.migrator.unsafe(
      'create table private.tenancy_probe_children (household_id uuid not null, parent_id uuid not null, foreign key (household_id, parent_id) references private.tenancy_probe_parents (household_id, id))'
    )
    await d.migrator.unsafe('grant select, insert on private.tenancy_probe_parents to rumaq_app')
    await d.migrator.unsafe('grant select, insert on private.tenancy_probe_children to rumaq_app')
    await d.migrator`insert into private.tenancy_probe_parents (household_id, id) values (${A}, ${p1})`
    const sameHousehold = await pgErrorCode(() =>
      d.app.begin(async (tx) =>
        withTenant(
          tx,
          actor(u1),
          (t) =>
            t`insert into private.tenancy_probe_children (household_id, parent_id) values (${A}, ${p1})`
        )
      )
    )
    expect(sameHousehold).toBe('ok')
    const crossHousehold = await pgErrorCode(() =>
      d.app.begin(async (tx) =>
        withTenant(
          tx,
          actor(u1),
          (t) =>
            t`insert into private.tenancy_probe_children (household_id, parent_id) values (${B}, ${p1})`
        )
      )
    )
    expect(crossHousehold).toBe('23503')
    // The harness's own afterAll runs first (bun declaration order) and
    // disposes the suite database, so an afterAll here could not reach a
    // live connection: the probe pair is dropped at the end of the probe
    // test instead, and the cloned database is discarded regardless.
    await d.migrator.unsafe('drop table if exists private.tenancy_probe_children cascade')
    await d.migrator.unsafe('drop table if exists private.tenancy_probe_parents cascade')
  })

  test('a household without an owner member cannot exist', async () => {
    const d = db()
    expect(await currentUser(d.app)).toBe('rumaq_app')
    await createHousehold(d.app, actor(u2), C)
    const owners = await d.migrator`
      select user_id, role from private.household_members where household_id = ${C}
    `
    expect(owners.length).toBe(1)
    expect(String(owners[0].role)).toBe('owner')
    expect(String(owners[0].user_id)).toBe(u2)
    const withoutContext = await pgErrorCode(
      () => d.app`insert into private.households (id) values (${E})`
    )
    expect(withoutContext).toBe('42501')
  })

  test('delete is restricted to owners and admins', async () => {
    const d = db()
    expect(await currentUser(d.app)).toBe('rumaq_app')
    const asMember = await d.app.begin(async (tx) =>
      withTenant(
        tx,
        actor(u2),
        (t) =>
          t`delete from private.household_members where household_id = ${A} and user_id = ${u2}`
      )
    )
    expect(asMember.count).toBe(0)
    const asOwner = await d.app.begin(async (tx) =>
      withTenant(
        tx,
        actor(u1),
        (t) =>
          t`delete from private.household_members where household_id = ${A} and user_id = ${u2}`
      )
    )
    expect(asOwner.count).toBe(1)
  })

  test('the version bump trigger fires on update', async () => {
    const d = db()
    expect(await currentUser(d.app)).toBe('rumaq_app')
    const first = await d.app.begin(async (tx) =>
      withTenant(
        tx,
        actor(u1),
        (t) =>
          t`update private.users set email = ${'u1@example.test'} where id = ${u1} returning version`
      )
    )
    expect(first[0].version).toBe(2)
    const second = await d.app.begin(async (tx) =>
      withTenant(
        tx,
        actor(u1),
        (t) =>
          t`update private.users set email = ${'u1-again@example.test'} where id = ${u1} returning version`
      )
    )
    expect(second[0].version).toBe(3)
  })

  test('withTenant refuses an operation without an actor', async () => {
    const d = db()
    expect(await currentUser(d.app)).toBe('rumaq_app')
    let fnRan = false
    let message = 'ok'
    await d.app
      .begin(async (tx) => {
        await withTenant(tx, { userId: '' }, async () => {
          fnRan = true
        })
      })
      .catch((error: unknown) => {
        message = error instanceof Error ? error.message : String(error)
      })
    expect(fnRan).toBe(false)
    expect(message).toContain('requires an actor')
    const withActor = await d.app.begin(async (tx) =>
      withTenant(
        tx,
        actor(u1),
        (t) => t`select household_id as id from private.session_households order by id`
      )
    )
    expect(withActor.map((row) => String(row.id))).toEqual([A])
  })

  test('the readonly role can neither read nor write the private schema', async () => {
    const d = db()
    expect(await currentUser(d.readonly)).toBe('rumaq_readonly')
    const role =
      await d.readonly`select rolname, rolsuper from pg_roles where rolname = current_user`
    expect(String(role[0].rolname)).toBe('rumaq_readonly')
    expect(role[0].rolsuper).toBe(false)
    const read = await pgErrorCode(() => d.readonly`select 1 from private.users limit 1`)
    expect(read).toBe('42501')
    const write = await pgErrorCode(
      () =>
        d.readonly`insert into private.household_members (household_id, user_id, role) values (${A}, ${u2}, 'member')`
    )
    expect(write).toBe('42501')
  })

  test('the migrator bypasses no rule the app role lives by — it owns the tables', async () => {
    const d = db()
    expect(await currentUser(d.migrator)).toBe('rumaq_migrator')
    await seedHousehold(db(), D, u2)
    const owners = await d.migrator`
      select user_id, role from private.household_members where household_id = ${D}
    `
    expect(owners.length).toBe(1)
    expect(String(owners[0].role)).toBe('owner')
    expect(String(owners[0].user_id)).toBe(u2)
  })

  // R5 closes the R4b review's C1 obligation (#786, comment 7244666394):
  // a role change is an owner/admin operation, enforced in the policies
  // (20261129000202) and proven here behaviourally. The fixture re-uses
  // household A (u1 its owner): the earlier delete test removed u2's
  // membership, so it is re-inserted as a plain member, and u3 joins as
  // a bare user. The suite shares one database, so each test leaves the
  // role state the next test's premise needs.
  describe('role changes are an owner/admin operation (R5, C1)', () => {
    const u3 = '33333333-3333-4333-8333-333333333333'

    beforeAll(async () => {
      await seedUser(db(), u3)
      await d_appSeedMember()
    })

    async function d_appSeedMember(): Promise<void> {
      await db().app.begin(async (tx) =>
        withTenant(
          tx,
          actor(u1),
          (t) =>
            t`insert into private.household_members (household_id, user_id, role) values (${A}, ${u2}, 'member')`
        )
      )
    }

    test('a plain member cannot promote themselves through members_update', async () => {
      const d = db()
      const promoted = await d.app.begin(async (tx) =>
        withTenant(
          tx,
          actor(u2),
          (t) =>
            t`update private.household_members set role = 'owner' where household_id = ${A} and user_id = ${u2} returning user_id`
        )
      )
      expect(promoted.length).toBe(0)
      const after = await d.migrator`
        select role from private.household_members where household_id = ${A} and user_id = ${u2}
      `
      expect(String(after[0].role)).toBe('member')
    })

    test('an owner can promote a member through members_update', async () => {
      const d = db()
      const promoted = await d.app.begin(async (tx) =>
        withTenant(
          tx,
          actor(u1),
          (t) =>
            t`update private.household_members set role = 'owner' where household_id = ${A} and user_id = ${u2} returning version`
        )
      )
      expect(promoted.length).toBe(1)
      expect(Number(promoted[0].version)).toBe(2)
      const after = await d.migrator`
        select role from private.household_members where household_id = ${A} and user_id = ${u2}
      `
      expect(String(after[0].role)).toBe('owner')
    })

    test('an admin can change roles through members_update', async () => {
      const d = db()
      // u1 (owner) grants u3 the admin role: an insert that carries a
      // role is a role change and stays an owner/admin act.
      await d.app.begin(async (tx) =>
        withTenant(
          tx,
          actor(u1),
          (t) =>
            t`insert into private.household_members (household_id, user_id, role) values (${A}, ${u3}, 'admin')`
        )
      )
      const promoted = await d.app.begin(async (tx) =>
        withTenant(
          tx,
          actor(u3),
          (t) =>
            t`update private.household_members set role = 'admin' where household_id = ${A} and user_id = ${u2} returning user_id`
        )
      )
      expect(promoted.length).toBe(1)
      // Test 5 invites u3 as a plain member; the (A, u3) row must be gone
      // for that insert to find no existing key.
      await d.migrator`delete from private.household_members where household_id = ${A} and user_id = ${u3}`
    })

    test('a plain member cannot grant owner or admin through members_insert', async () => {
      const d = db()
      // u2 is 'admin' after test 3's promotion; back to plain member for
      // this test's premise (the migrator owns the tables).
      await d.migrator`update private.household_members set role = 'member' where household_id = ${A} and user_id = ${u2}`
      const code = await pgErrorCode(() =>
        d.app.begin(async (tx) =>
          withTenant(
            tx,
            actor(u2),
            (t) =>
              t`insert into private.household_members (household_id, user_id, role) values (${A}, ${u3}, 'owner')`
          )
        )
      )
      expect(code).toBe('42501')
    })

    test('a plain member can still invite a plain member through members_insert', async () => {
      const d = db()
      const code = await pgErrorCode(() =>
        d.app.begin(async (tx) =>
          withTenant(
            tx,
            actor(u2),
            (t) =>
              t`insert into private.household_members (household_id, user_id, role) values (${A}, ${u3}, 'member')`
          )
        )
      )
      expect(code).toBe('ok')
    })

    test('the household root is updatable only by owners and admins', async () => {
      const d = db()
      const asMember = await d.app.begin(async (tx) =>
        withTenant(
          tx,
          actor(u2),
          (t) => t`update private.households set version = version where id = ${A} returning id`
        )
      )
      expect(asMember.length).toBe(0)
      const asOwner = await d.app.begin(async (tx) =>
        withTenant(
          tx,
          actor(u1),
          (t) =>
            t`update private.households set version = version where id = ${A} returning id, version`
        )
      )
      expect(asOwner.length).toBe(1)
      expect(Number(asOwner[0].version)).toBe(2)
    })
  })
})
