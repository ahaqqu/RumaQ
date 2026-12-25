import { beforeAll, describe, expect, test } from 'bun:test'
import { describePg, pgDb, type TestDatabase } from '../../../test-support/pg'
import {
  DEFAULT_HOUSEHOLD_NAME,
  isKnownHouseholdModuleKey,
  isShippedHouseholdModuleKey,
  isValidPurgeConfirmation,
  newId,
} from '../../domain'
import { withTenant, type TenantActor } from '../../platform/db'
import {
  HouseholdForbiddenRoleError,
  HouseholdModuleDisabledError,
  HouseholdModuleNotFoundError,
  HouseholdPurgeConfirmationError,
  HouseholdVersionConflictError,
  assertModuleEnabled,
  createHouseholdModuleRegistry,
  emptyHouseholdModuleRegistry,
  ensurePersonalHousehold,
  exportHouseholdModule,
  getHouseholdOverview,
  purgeHouseholdModule,
  setModuleEnabled,
  type HouseholdModuleHandler,
} from './index'

async function seedUser(db: TestDatabase, id: string): Promise<void> {
  await db.migrator`insert into private.users (id) values (${id}::uuid)`
}

function actor(userId: string, role = ''): TenantActor {
  return { userId, role, requestId: 'req-households-test' }
}

async function pgErrorCode(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    return 'ok'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

interface FakePantryItem {
  id: string
  name: string
  quantity: number
  note: string
}

function createFakePantryStore() {
  const rowsByHousehold = new Map<string, FakePantryItem[]>()
  let purgeCalls = 0
  let exportReadOnlyVerified = false
  let exportRepeatableReadVerified = false
  let probeWriteOnExport = false

  const handler: HouseholdModuleHandler = {
    key: 'pantry',
    async countRows(_tx, householdId) {
      return (rowsByHousehold.get(householdId) ?? []).length
    },
    async exportData(tx, householdId) {
      if (probeWriteOnExport) {
        await tx`select set_config('rumaq.probe', '1', true)`
        await tx`insert into private.households (id, name) values (${newId()}::uuid, 'Illegal')`
      }
      const modeRows = await tx`show transaction_read_only`
      exportReadOnlyVerified = String(modeRows[0].transaction_read_only) === 'on'
      const isoRows = await tx`show transaction_isolation`
      exportRepeatableReadVerified = String(isoRows[0].transaction_isolation) === 'repeatable read'
      return { items: [...(rowsByHousehold.get(householdId) ?? [])] }
    },
    async purgeData(_tx, householdId) {
      purgeCalls += 1
      const existing = rowsByHousehold.get(householdId) ?? []
      rowsByHousehold.delete(householdId)
      return { deletedCount: existing.length }
    },
  }

  return {
    handler,
    rowsByHousehold,
    getPurgeCalls: () => purgeCalls,
    wasExportReadOnly: () => exportReadOnlyVerified,
    wasExportRepeatableRead: () => exportRepeatableReadVerified,
    setProbeWriteOnExport: (value: boolean) => {
      probeWriteOnExport = value
    },
  }
}

describe('domain/households pure validation helpers', () => {
  test('module key guards and purge confirmation checks', () => {
    expect(isKnownHouseholdModuleKey('pantry')).toBe(true)
    expect(isKnownHouseholdModuleKey('receipts')).toBe(true)
    expect(isKnownHouseholdModuleKey('tasks')).toBe(true)
    expect(isKnownHouseholdModuleKey('calendar')).toBe(true)
    expect(isKnownHouseholdModuleKey('documents')).toBe(true)
    expect(isKnownHouseholdModuleKey('unknown')).toBe(false)

    expect(isShippedHouseholdModuleKey('pantry')).toBe(true)
    expect(isShippedHouseholdModuleKey('receipts')).toBe(false)
    expect(isShippedHouseholdModuleKey('unknown')).toBe(false)

    expect(isValidPurgeConfirmation('pantry', 'pantry', 'pantry')).toBe(true)
    expect(isValidPurgeConfirmation('pantry', 'pantry', '  Pantry  ')).toBe(true)
    expect(isValidPurgeConfirmation('pantry', 'receipts', 'pantry')).toBe(false)
    expect(isValidPurgeConfirmation('pantry', 'pantry', 'delete pantry')).toBe(false)
    expect(isValidPurgeConfirmation('receipts', 'receipts', 'receipts')).toBe(false)
  })
})

describePg('core/households lifecycle, RBAC, RLS, and privacy-safe audit', () => {
  const db = () => pgDb()
  const ownerId = newId()
  const adminId = newId()
  const memberId = newId()
  const otherUserId = newId()
  const concurrentUserId = newId()
  const secretItemName = 'Susu UHTra rahasia rumah tangga'
  const secretItemNote = 'Jangan sampai muncul di audit_events'

  beforeAll(async () => {
    for (const id of [ownerId, adminId, memberId, otherUserId, concurrentUserId]) {
      await seedUser(db(), id)
    }
  })

  test('lazy ensurePersonalHousehold is idempotent and safe under concurrent calls', async () => {
    const d = db()
    const results = await Promise.all([
      d.app.begin((tx) =>
        withTenant(tx, actor(concurrentUserId), (t) => ensurePersonalHousehold(t, concurrentUserId))
      ),
      d.app.begin((tx) =>
        withTenant(tx, actor(concurrentUserId), (t) => ensurePersonalHousehold(t, concurrentUserId))
      ),
      d.app.begin((tx) =>
        withTenant(tx, actor(concurrentUserId), (t) => ensurePersonalHousehold(t, concurrentUserId))
      ),
    ])

    const ids = new Set(results.map((r) => r.id))
    expect(ids.size).toBe(1)
    expect(results[0].name).toBe(DEFAULT_HOUSEHOLD_NAME)
    expect(results[0].role).toBe('owner')

    const countRows = await d.migrator`
      select count(*)::int as n
      from private.household_members
      where user_id = ${concurrentUserId}::uuid`
    expect(countRows[0].n).toBe(1)
  })

  test('empty registry hides unshipped modules and rejects mutations with not found', async () => {
    const d = db()
    const emptyRegistry = emptyHouseholdModuleRegistry()
    const overview = await getHouseholdOverview(d.app, actor(ownerId), emptyRegistry)
    expect(overview.household.name).toBe(DEFAULT_HOUSEHOLD_NAME)
    expect(overview.household.role).toBe('owner')
    expect(overview.modules).toEqual([])

    await expect(
      setModuleEnabled(d.app, emptyRegistry, {
        moduleKey: 'pantry',
        enabled: true,
        actor: actor(ownerId),
      })
    ).rejects.toBeInstanceOf(HouseholdModuleNotFoundError)
  })

  test('full module lifecycle: default-off, enable, disable retains data, export while disabled, purge, and privacy-safe audit', async () => {
    const d = db()
    const store = createFakePantryStore()
    const registry = createHouseholdModuleRegistry([store.handler])

    const overview0 = await getHouseholdOverview(d.app, actor(ownerId), registry)
    const householdId = overview0.household.id
    expect(overview0.modules).toEqual([
      {
        moduleKey: 'pantry',
        enabled: false,
        enabledAt: null,
        disabledAt: null,
        retainedItemCount: 0,
        version: 0,
      },
    ])

    // Default-off: missing row fails closed.
    await expect(
      d.app.begin((tx) =>
        withTenant(tx, actor(ownerId), (t) => assertModuleEnabled(t, householdId, 'pantry'))
      )
    ).rejects.toBeInstanceOf(HouseholdModuleDisabledError)

    // Enable with expectedVersion 0 -> version 1.
    const enabled = await setModuleEnabled(d.app, registry, {
      moduleKey: 'pantry',
      enabled: true,
      expectedVersion: 0,
      actor: actor(ownerId),
    })
    expect(enabled.enabled).toBe(true)
    expect(enabled.enabledAt).not.toBeNull()
    expect(enabled.disabledAt).toBeNull()
    expect(enabled.version).toBe(1)

    // Enabled passes operational guard.
    await expect(
      d.app.begin((tx) =>
        withTenant(tx, actor(ownerId), (t) => assertModuleEnabled(t, householdId, 'pantry'))
      )
    ).resolves.toBeUndefined()

    // Stale expectedVersion conflicts.
    await expect(
      setModuleEnabled(d.app, registry, {
        moduleKey: 'pantry',
        enabled: false,
        expectedVersion: 0,
        actor: actor(ownerId),
      })
    ).rejects.toBeInstanceOf(HouseholdVersionConflictError)

    // Seed sensitive pantry data in the stub store.
    store.rowsByHousehold.set(householdId, [
      { id: newId(), name: secretItemName, quantity: 2, note: secretItemNote },
      { id: newId(), name: 'Beras 5kg', quantity: 1, note: 'Lemari bawah' },
    ])

    // Disable retains data (never calls purgeData) and preserves enabledAt.
    const disabled = await setModuleEnabled(d.app, registry, {
      moduleKey: 'pantry',
      enabled: false,
      expectedVersion: 1,
      actor: actor(ownerId),
    })
    expect(disabled.enabled).toBe(false)
    expect(disabled.enabledAt).toBe(enabled.enabledAt)
    expect(disabled.disabledAt).not.toBeNull()
    expect(disabled.retainedItemCount).toBe(2)
    expect(disabled.version).toBe(2)
    expect(store.getPurgeCalls()).toBe(0)

    // Disabled row fails closed.
    await expect(
      d.app.begin((tx) =>
        withTenant(tx, actor(ownerId), (t) => assertModuleEnabled(t, householdId, 'pantry'))
      )
    ).rejects.toBeInstanceOf(HouseholdModuleDisabledError)

    // Export works while disabled and runs inside a PostgreSQL read-only transaction.
    const exported = await exportHouseholdModule(d.app, registry, {
      moduleKey: 'pantry',
      actor: actor(ownerId),
    })
    expect(store.wasExportReadOnly()).toBe(true)
    expect(store.wasExportRepeatableRead()).toBe(true)
    expect(exported.schemaVersion).toBe(1)
    expect(exported.moduleKey).toBe('pantry')
    expect(exported.householdId).toBe(householdId)
    expect((exported.data.items as FakePantryItem[]).length).toBe(2)

    // Verify Postgres itself blocks writes during exportData (25006).
    store.setProbeWriteOnExport(true)
    const exportWriteCode = await pgErrorCode(() =>
      exportHouseholdModule(d.app, registry, {
        moduleKey: 'pantry',
        actor: actor(ownerId),
      })
    )
    expect(exportWriteCode).toBe('25006')
    store.setProbeWriteOnExport(false)

    // Purge confirmation check rejects wrong key/text.
    await expect(
      purgeHouseholdModule(d.app, registry, {
        moduleKey: 'pantry',
        confirmModuleKey: 'pantry',
        confirmText: 'nope',
        actor: actor(ownerId),
      })
    ).rejects.toBeInstanceOf(HouseholdPurgeConfirmationError)
    expect(store.getPurgeCalls()).toBe(0)

    // Purge works while disabled with case-insensitive trimmed confirmation.
    const purgeDisabled = await purgeHouseholdModule(d.app, registry, {
      moduleKey: 'pantry',
      confirmModuleKey: 'pantry',
      confirmText: '  Pantry ',
      actor: actor(ownerId),
    })
    expect(purgeDisabled.deletedCount).toBe(2)
    expect(purgeDisabled.enabled).toBe(false)
    expect(store.getPurgeCalls()).toBe(1)

    // Re-enable, seed 1 item, purge with default disableAfterPurge (false) -> stays enabled.
    await setModuleEnabled(d.app, registry, {
      moduleKey: 'pantry',
      enabled: true,
      expectedVersion: 2,
      actor: actor(ownerId),
    })
    store.rowsByHousehold.set(householdId, [
      { id: newId(), name: 'Telur', quantity: 10, note: 'Kulkas' },
    ])
    const purgeKeptEnabled = await purgeHouseholdModule(d.app, registry, {
      moduleKey: 'pantry',
      confirmModuleKey: 'pantry',
      confirmText: 'pantry',
      actor: actor(ownerId),
    })
    expect(purgeKeptEnabled.deletedCount).toBe(1)
    expect(purgeKeptEnabled.enabled).toBe(true)

    // Purge with disableAfterPurge: true disables the module atomically.
    const purgeAndDisable = await purgeHouseholdModule(d.app, registry, {
      moduleKey: 'pantry',
      confirmModuleKey: 'pantry',
      confirmText: 'pantry',
      disableAfterPurge: true,
      actor: actor(ownerId),
    })
    expect(purgeAndDisable.deletedCount).toBe(0)
    expect(purgeAndDisable.enabled).toBe(false)

    // Privacy-safe audit receipts contain ONLY keys, booleans, versions, and counts.
    const auditRows = await d.migrator`
      select action, subject_type, subject_id, before, after
      from private.audit_events
      where subject_id = ${householdId}::uuid
      order by recorded_at asc, id asc`
    const actions = auditRows.map((r) => String(r.action))
    expect(actions).toEqual([
      'household_module.enabled',
      'household_module.disabled',
      'household_module.exported',
      'household_module.purged',
      'household_module.enabled',
      'household_module.purged',
      'household_module.purged',
    ])
    const serializedAudit = JSON.stringify(auditRows)
    expect(serializedAudit).not.toContain(secretItemName)
    expect(serializedAudit).not.toContain(secretItemNote)
    expect(serializedAudit).not.toContain('Beras 5kg')
    expect(serializedAudit).not.toContain('Telur')
  })

  test('RBAC: member can read/export but cannot toggle or purge; admin can manage', async () => {
    const d = db()
    const store = createFakePantryStore()
    const registry = createHouseholdModuleRegistry([store.handler])

    const ownerOverview = await getHouseholdOverview(d.app, actor(ownerId), registry)
    const householdId = ownerOverview.household.id

    await d.migrator`
      insert into private.household_members (household_id, user_id, role)
      values
        (${householdId}::uuid, ${adminId}::uuid, 'admin'),
        (${householdId}::uuid, ${memberId}::uuid, 'member')`

    // Member sees household overview and can export.
    const memberOverview = await getHouseholdOverview(d.app, actor(memberId), registry)
    expect(memberOverview.household.id).toBe(householdId)
    expect(memberOverview.household.role).toBe('member')

    const memberExport = await exportHouseholdModule(d.app, registry, {
      moduleKey: 'pantry',
      actor: actor(memberId),
    })
    expect(memberExport.householdId).toBe(householdId)

    // Member cannot toggle or purge.
    await expect(
      setModuleEnabled(d.app, registry, {
        moduleKey: 'pantry',
        enabled: true,
        actor: actor(memberId),
      })
    ).rejects.toBeInstanceOf(HouseholdForbiddenRoleError)

    await expect(
      purgeHouseholdModule(d.app, registry, {
        moduleKey: 'pantry',
        confirmModuleKey: 'pantry',
        confirmText: 'pantry',
        actor: actor(memberId),
      })
    ).rejects.toBeInstanceOf(HouseholdForbiddenRoleError)

    // Admin can toggle and purge.
    const adminEnabled = await setModuleEnabled(d.app, registry, {
      moduleKey: 'pantry',
      enabled: true,
      actor: actor(adminId),
    })
    expect(adminEnabled.enabled).toBe(true)

    const adminPurged = await purgeHouseholdModule(d.app, registry, {
      moduleKey: 'pantry',
      confirmModuleKey: 'pantry',
      confirmText: 'pantry',
      disableAfterPurge: true,
      actor: actor(adminId),
    })
    expect(adminPurged.enabled).toBe(false)
  })

  test('concurrent role demotion blocks setModuleEnabled and purgeHouseholdModule with 403 forbidden_role', async () => {
    const d = db()
    const store = createFakePantryStore()
    const registry = createHouseholdModuleRegistry([store.handler])
    const raceAdminId = newId()
    await seedUser(d, raceAdminId)

    const ownerOverview = await getHouseholdOverview(d.app, actor(ownerId), registry)
    const householdId = ownerOverview.household.id
    await d.migrator`
      insert into private.household_members (household_id, user_id, role)
      values (${householdId}::uuid, ${raceAdminId}::uuid, 'admin')`
    store.rowsByHousehold.set(householdId, [
      { id: newId(), name: 'Item protected from demoted admin', quantity: 1, note: 'keep' },
    ])

    // 1. Concurrent demotion while purgeHouseholdModule awaits lockMemberRole.
    let releaseDemotion!: () => void
    let demotionStarted!: () => void
    const started = new Promise<void>((resolve) => {
      demotionStarted = resolve
    })
    const release = new Promise<void>((resolve) => {
      releaseDemotion = resolve
    })

    const demotionTx = d.migrator.begin(async (tx) => {
      await tx`
        update private.household_members
        set role = 'member'
        where household_id = ${householdId}::uuid
          and user_id = ${raceAdminId}::uuid`
      demotionStarted()
      await release
    })

    await started
    const purgePromise = purgeHouseholdModule(d.app, registry, {
      moduleKey: 'pantry',
      confirmModuleKey: 'pantry',
      confirmText: 'pantry',
      disableAfterPurge: false,
      actor: actor(raceAdminId),
    })
    // Wait until the purge tx is blocked on the membership row lock, then commit demotion.
    await new Promise((resolve) => setTimeout(resolve, 100))
    releaseDemotion()
    await demotionTx

    await expect(purgePromise).rejects.toBeInstanceOf(HouseholdForbiddenRoleError)
    expect(store.getPurgeCalls()).toBe(0)
    expect((store.rowsByHousehold.get(householdId) ?? []).length).toBe(1)

    // 2. Concurrent demotion while setModuleEnabled awaits lockMemberRole.
    await d.migrator`
      update private.household_members
      set role = 'admin'
      where household_id = ${householdId}::uuid
        and user_id = ${raceAdminId}::uuid`

    let releaseDemotion2!: () => void
    let demotionStarted2!: () => void
    const started2 = new Promise<void>((resolve) => {
      demotionStarted2 = resolve
    })
    const release2 = new Promise<void>((resolve) => {
      releaseDemotion2 = resolve
    })

    const demotionTx2 = d.migrator.begin(async (tx) => {
      await tx`
        update private.household_members
        set role = 'member'
        where household_id = ${householdId}::uuid
          and user_id = ${raceAdminId}::uuid`
      demotionStarted2()
      await release2
    })

    await started2
    const togglePromise = setModuleEnabled(d.app, registry, {
      moduleKey: 'pantry',
      enabled: true,
      actor: actor(raceAdminId),
    })
    await new Promise((resolve) => setTimeout(resolve, 100))
    releaseDemotion2()
    await demotionTx2

    await expect(togglePromise).rejects.toBeInstanceOf(HouseholdForbiddenRoleError)
    expect(store.getPurgeCalls()).toBe(0)
  })

  test('RLS, grants, and check constraints fail closed at PostgreSQL', async () => {
    const d = db()
    const ownerOverview = await getHouseholdOverview(
      d.app,
      actor(ownerId),
      emptyHouseholdModuleRegistry()
    )
    const householdA = ownerOverview.household.id
    const otherOverview = await getHouseholdOverview(
      d.app,
      actor(otherUserId),
      emptyHouseholdModuleRegistry()
    )
    const householdB = otherOverview.household.id
    expect(householdA).not.toBe(householdB)

    // Cross-household read returns 0 rows.
    const seenByOther = await d.app.begin((tx) =>
      withTenant(
        tx,
        actor(otherUserId),
        (t) =>
          t`select module_key from private.household_modules where household_id = ${householdA}::uuid`
      )
    )
    expect(seenByOther.length).toBe(0)

    // Cross-household insert/update refused with 42501 / 0 rows.
    const crossInsert = await pgErrorCode(() =>
      d.app.begin((tx) =>
        withTenant(
          tx,
          actor(otherUserId),
          (t) =>
            t`insert into private.household_modules (household_id, module_key, enabled, enabled_at)
              values (${householdA}::uuid, 'pantry', true, now())`
        )
      )
    )
    expect(crossInsert).toBe('42501')

    // Plain member cannot directly INSERT/UPDATE household_modules via SQL.
    const memberInsert = await pgErrorCode(() =>
      d.app.begin((tx) =>
        withTenant(
          tx,
          actor(memberId),
          (t) =>
            t`insert into private.household_modules (household_id, module_key, enabled, enabled_at)
              values (${householdA}::uuid, 'receipts', true, now())`
        )
      )
    )
    expect(memberInsert).toBe('42501')

    const memberUpdated = await d.app.begin((tx) =>
      withTenant(
        tx,
        actor(memberId),
        (t) =>
          t`update private.household_modules set enabled = true, enabled_at = now()
            where household_id = ${householdA}::uuid and module_key = 'pantry'
            returning module_key`
      )
    )
    expect(memberUpdated.length).toBe(0)

    // No DELETE grant on private.household_modules for rumaq_app.
    const deleteCode = await pgErrorCode(() =>
      d.app.begin((tx) =>
        withTenant(
          tx,
          actor(ownerId),
          (t) => t`delete from private.household_modules where household_id = ${householdA}::uuid`
        )
      )
    )
    expect(deleteCode).toBe('42501')

    // rumaq_readonly fails closed on private.household_modules.
    expect(
      await pgErrorCode(() => d.readonly`select 1 from private.household_modules limit 1`)
    ).toBe('42501')

    // Check constraints reject invalid state.
    expect(
      await pgErrorCode(
        () =>
          d.migrator`insert into private.household_modules (household_id, module_key, enabled, enabled_at)
            values (${householdB}::uuid, 'pantry', true, null)`
      )
    ).toBe('23514')

    expect(
      await pgErrorCode(
        () =>
          d.migrator`insert into private.household_modules (household_id, module_key, enabled)
            values (${householdB}::uuid, 'bogus', false)`
      )
    ).toBe('23514')

    expect(
      await pgErrorCode(
        () => d.migrator`insert into private.households (id, name) values (${newId()}::uuid, '   ')`
      )
    ).toBe('23514')
  })
})
