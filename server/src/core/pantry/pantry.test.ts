import { beforeAll, describe, expect, test } from 'bun:test'
import { describePg, pgDb, type TestDatabase } from '../../../test-support/pg'
import {
  MAX_PANTRY_ITEMS_PER_HOUSEHOLD,
  PANTRY_SOON_DAYS,
  PANTRY_URGENT_DAYS,
  comparePantryItemsForDisplay,
  computePantryExpiry,
  currentWibDate,
  newId,
} from '../../domain'
import { withTenant, type TenantActor } from '../../platform/db'
import {
  HouseholdModuleDisabledError,
  createHouseholdModuleRegistry,
  ensurePersonalHousehold,
  exportHouseholdModule,
  getHouseholdOverview,
  purgeHouseholdModule,
  setModuleEnabled,
} from '../households'
import {
  PantryInvalidInputError,
  PantryInvalidReferenceError,
  PantryItemNotFoundError,
  PantryLimitExceededError,
  PantryVersionConflictError,
  createPantryItem,
  deletePantryItem,
  listPantryItems,
  pantryModuleHandler,
  searchPantryCatalog,
  updatePantryItem,
} from './index'

async function seedUser(db: TestDatabase, id: string): Promise<void> {
  await db.migrator`insert into private.users (id) values (${id}::uuid)`
}

function actor(userId: string, role = ''): TenantActor {
  return { userId, role, requestId: 'req-pantry-test' }
}

async function pgErrorCode(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    return 'ok'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

async function seedProduct(
  db: TestDatabase,
  input: {
    id: string
    name: string
    brand?: string | null
    sizeLabel?: string | null
    categorySlug?: string | null
    approved?: boolean
    imageShaHex?: string | null
  }
): Promise<void> {
  const approverId = input.approved ? newId() : null
  const approvedAt = input.approved ? new Date() : null
  const brand = input.brand ?? null
  const imageSha = input.imageShaHex ? Buffer.from(input.imageShaHex, 'hex') : null
  const imageKind = imageSha ? 'exact_packshot' : null
  await db.migrator`
    insert into app.products (
      id,
      name,
      brand,
      normalized_name,
      normalized_brand,
      size_label,
      category_slug,
      taxonomy_version,
      image_sha256,
      image_kind,
      approved_by,
      approved_at
    )
    values (
      ${input.id}::uuid,
      ${input.name},
      ${brand},
      ${input.name.trim().toLowerCase()},
      ${brand === null ? '' : brand.trim().toLowerCase()},
      ${input.sizeLabel ?? null},
      ${input.categorySlug ?? null},
      'v0.4',
      ${imageSha}::bytea,
      ${imageKind},
      ${approverId}::uuid,
      ${approvedAt === null ? null : approvedAt.toISOString()}::timestamptz
    )`
}

describe('domain/pantry pure expiry and sorting rules (P3=B)', () => {
  test('two-tier WIB expiry urgency boundaries', () => {
    const asOf = '2026-12-25'
    expect(PANTRY_URGENT_DAYS).toBe(3)
    expect(PANTRY_SOON_DAYS).toBe(7)
    expect(MAX_PANTRY_ITEMS_PER_HOUSEHOLD).toBe(500)

    expect(computePantryExpiry(null, asOf)).toEqual({ status: 'undated', daysUntilExpiry: null })
    expect(computePantryExpiry('2026-12-15', asOf)).toEqual({
      status: 'expired',
      daysUntilExpiry: -10,
    })
    expect(computePantryExpiry('2026-12-24', asOf)).toEqual({
      status: 'expired',
      daysUntilExpiry: -1,
    })
    expect(computePantryExpiry('2026-12-25', asOf)).toEqual({
      status: 'expiring_urgent',
      daysUntilExpiry: 0,
    })
    expect(computePantryExpiry('2026-12-26', asOf)).toEqual({
      status: 'expiring_urgent',
      daysUntilExpiry: 1,
    })
    expect(computePantryExpiry('2026-12-28', asOf)).toEqual({
      status: 'expiring_urgent',
      daysUntilExpiry: 3,
    })
    expect(computePantryExpiry('2026-12-29', asOf)).toEqual({
      status: 'expiring_soon',
      daysUntilExpiry: 4,
    })
    expect(computePantryExpiry('2027-01-01', asOf)).toEqual({
      status: 'expiring_soon',
      daysUntilExpiry: 7,
    })
    expect(computePantryExpiry('2027-01-02', asOf)).toEqual({
      status: 'safe',
      daysUntilExpiry: 8,
    })
  })

  test('currentWibDate respects Asia/Jakarta midnight boundary', () => {
    expect(currentWibDate(new Date('2026-12-25T16:59:59Z'))).toBe('2026-12-25')
    expect(currentWibDate(new Date('2026-12-25T17:00:00Z'))).toBe('2026-12-26')
  })

  test('comparePantryItemsForDisplay sorts expired -> urgent -> soon -> safe -> undated, then updatedAt desc', () => {
    const items = [
      {
        id: 'u-old',
        expiryStatus: 'undated' as const,
        daysUntilExpiry: null,
        updatedAt: '2026-12-25T01:00:00Z',
      },
      {
        id: 's-10',
        expiryStatus: 'safe' as const,
        daysUntilExpiry: 10,
        updatedAt: '2026-12-25T02:00:00Z',
      },
      {
        id: 'soon-7',
        expiryStatus: 'expiring_soon' as const,
        daysUntilExpiry: 7,
        updatedAt: '2026-12-25T03:00:00Z',
      },
      {
        id: 'soon-4',
        expiryStatus: 'expiring_soon' as const,
        daysUntilExpiry: 4,
        updatedAt: '2026-12-25T01:00:00Z',
      },
      {
        id: 'urg-3',
        expiryStatus: 'expiring_urgent' as const,
        daysUntilExpiry: 3,
        updatedAt: '2026-12-25T05:00:00Z',
      },
      {
        id: 'urg-0',
        expiryStatus: 'expiring_urgent' as const,
        daysUntilExpiry: 0,
        updatedAt: '2026-12-25T01:00:00Z',
      },
      {
        id: 'exp-1',
        expiryStatus: 'expired' as const,
        daysUntilExpiry: -1,
        updatedAt: '2026-12-25T05:00:00Z',
      },
      {
        id: 'exp-5',
        expiryStatus: 'expired' as const,
        daysUntilExpiry: -5,
        updatedAt: '2026-12-25T01:00:00Z',
      },
      {
        id: 'u-new',
        expiryStatus: 'undated' as const,
        daysUntilExpiry: null,
        updatedAt: '2026-12-25T06:00:00Z',
      },
    ]
    items.sort(comparePantryItemsForDisplay)
    expect(items.map((i) => i.id)).toEqual([
      'exp-5',
      'exp-1',
      'urg-0',
      'urg-3',
      'soon-4',
      'soon-7',
      's-10',
      'u-new',
      'u-old',
    ])
  })
})

describePg('core/pantry RLS, DB invariants, CRUD, catalog search, cap, and lifecycle', () => {
  const db = () => pgDb()
  const registry = createHouseholdModuleRegistry([pantryModuleHandler])

  const ownerA = newId()
  const memberA = newId()
  const ownerB = newId()
  const noHouseholdUser = newId()
  const approvedProductId = newId()
  const unapprovedProductId = newId()
  const imageShaHex = 'aa'.repeat(32)
  let householdA = ''

  beforeAll(async () => {
    const d = db()
    await seedUser(d, ownerA)
    await seedUser(d, memberA)
    await seedUser(d, ownerB)
    await seedUser(d, noHouseholdUser)

    await d.migrator`
      insert into app.evidence_assets (
        sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at
      )
      values (
        ${Buffer.from(imageShaHex, 'hex')}::bytea,
        2048,
        'image/webp',
        'product_image',
        'public',
        'https://example.test/pantry-milk.webp',
        'fixture',
        now(),
        now()
      )
      on conflict do nothing`

    await seedProduct(d, {
      id: approvedProductId,
      name: 'Susu UHT Full Cream',
      brand: 'UltraPantryTest',
      sizeLabel: '1000 ml',
      categorySlug: 'susu-uht',
      approved: true,
      imageShaHex,
    })
    await seedProduct(d, {
      id: unapprovedProductId,
      name: 'Draft Susu UltraPantryTest',
      brand: 'UltraPantryTest',
      sizeLabel: '1000 ml',
      categorySlug: 'susu-uht',
      approved: false,
    })

    householdA = (
      await d.app.begin((tx) =>
        withTenant(tx, actor(ownerA), (t) => ensurePersonalHousehold(t, ownerA))
      )
    ).id
    await d.app.begin((tx) =>
      withTenant(tx, actor(ownerB), (t) => ensurePersonalHousehold(t, ownerB))
    )
    await d.migrator`
      insert into private.household_members (household_id, user_id, role)
      values (${householdA}::uuid, ${memberA}::uuid, 'member')`
  })

  test('private.pantry_items enforces CHECK constraints, composite FK, and rumaq_readonly fail-closed', async () => {
    const d = db()

    // rumaq_readonly fails closed on private.pantry_items (Design Decision 20).
    expect(await pgErrorCode(() => d.readonly`select 1 from private.pantry_items limit 1`)).toBe(
      '42501'
    )

    // Active item with quantity = 0 violates structural invariant.
    expect(
      await pgErrorCode(
        () =>
          d.migrator`
            insert into private.pantry_items (id, household_id, name, quantity, status, consumed_at)
            values (${newId()}::uuid, ${householdA}::uuid, 'Bad Active Zero', 0, 'active', null)`
      )
    ).toBe('23514')

    // Active item with non-null consumed_at violates CHECK.
    expect(
      await pgErrorCode(
        () =>
          d.migrator`
            insert into private.pantry_items (id, household_id, name, quantity, status, consumed_at)
            values (${newId()}::uuid, ${householdA}::uuid, 'Bad Active ConsumedAt', 1, 'active', now())`
      )
    ).toBe('23514')

    // Consumed item with null consumed_at violates CHECK.
    expect(
      await pgErrorCode(
        () =>
          d.migrator`
            insert into private.pantry_items (id, household_id, name, quantity, status, consumed_at)
            values (${newId()}::uuid, ${householdA}::uuid, 'Bad Consumed Null', 0, 'consumed', null)`
      )
    ).toBe('23514')

    // Invalid storage_location violates CHECK.
    expect(
      await pgErrorCode(
        () =>
          d.migrator`
            insert into private.pantry_items (id, household_id, name, storage_location)
            values (${newId()}::uuid, ${householdA}::uuid, 'Bad Location', 'garage')`
      )
    ).toBe('23514')

    // Unpaired taxonomy_version/category_slug violates CHECK.
    expect(
      await pgErrorCode(
        () =>
          d.migrator`
            insert into private.pantry_items (id, household_id, name, category_slug, taxonomy_version)
            values (${newId()}::uuid, ${householdA}::uuid, 'Unpaired Cat', 'susu-uht', null)`
      )
    ).toBe('23514')

    // Unknown category_slug fails composite FK.
    expect(
      await pgErrorCode(
        () =>
          d.migrator`
            insert into private.pantry_items (id, household_id, name, category_slug, taxonomy_version)
            values (${newId()}::uuid, ${householdA}::uuid, 'Bad Cat FK', 'not-a-real-bucket', 'v0.4')`
      )
    ).toBe('23503')
  })

  test('all operational pantry calls fail closed with module_disabled before enablement', async () => {
    const d = db()

    // User with no household at all -> module_disabled without creating a household.
    await expect(listPantryItems(d.app, { actor: actor(noHouseholdUser) })).rejects.toThrow(
      HouseholdModuleDisabledError
    )
    const noHhRows = await d.migrator`
      select 1 from private.household_members where user_id = ${noHouseholdUser}::uuid`
    expect(noHhRows.length).toBe(0)

    // User with household A (pantry default-off) -> module_disabled on all 5 ops.
    await expect(listPantryItems(d.app, { actor: actor(ownerA) })).rejects.toThrow(
      HouseholdModuleDisabledError
    )
    await expect(createPantryItem(d.app, { actor: actor(ownerA), name: 'Telur' })).rejects.toThrow(
      HouseholdModuleDisabledError
    )
    await expect(
      updatePantryItem(d.app, { actor: actor(ownerA), itemId: newId(), quantity: 2 })
    ).rejects.toThrow(HouseholdModuleDisabledError)
    await expect(
      deletePantryItem(d.app, { actor: actor(ownerA), itemId: newId() })
    ).rejects.toThrow(HouseholdModuleDisabledError)
    await expect(
      searchPantryCatalog(d.app, { actor: actor(ownerA), q: 'UltraPantryTest', limit: 10 })
    ).rejects.toThrow(HouseholdModuleDisabledError)
  })

  test('CRUD, approved catalog search, category inheritance, quantity state machine, optimistic concurrency, RLS, disable-retain, export, and purge', async () => {
    const d = db()
    const asOf = '2026-12-25'

    await setModuleEnabled(d.app, registry, {
      moduleKey: 'pantry',
      enabled: true,
      actor: actor(ownerA),
    })
    await setModuleEnabled(d.app, registry, {
      moduleKey: 'pantry',
      enabled: true,
      actor: actor(ownerB),
    })

    // Catalog search returns approved products only (never unapproved draft).
    const searchRes = await searchPantryCatalog(d.app, {
      actor: actor(memberA),
      q: 'UltraPantryTest',
      limit: 10,
      publicEvidenceBaseUrl: 'https://cdn.rumaq.invalid',
    })
    expect(searchRes.products.map((p) => p.id)).toEqual([approvedProductId])
    expect(searchRes.products[0]?.image?.url).toBe(
      `https://cdn.rumaq.invalid/public/${imageShaHex}`
    )

    // Linking unapproved product or invalid category fails with PantryInvalidReferenceError.
    await expect(
      createPantryItem(d.app, {
        actor: actor(ownerA),
        name: 'Draft Milk',
        productId: unapprovedProductId,
      })
    ).rejects.toThrow(PantryInvalidReferenceError)

    await expect(
      createPantryItem(d.app, {
        actor: actor(ownerA),
        name: 'Bad Cat Item',
        categorySlug: 'unknown-slug-xyz',
      })
    ).rejects.toThrow(PantryInvalidReferenceError)

    // Linked approved product inherits categorySlug + taxonomyVersion v0.4 and hydrates thumbnail.
    const milk = await createPantryItem(d.app, {
      actor: actor(ownerA),
      name: 'Susu Anak',
      productId: approvedProductId,
      quantity: 2,
      unitLabel: '  kotak  ',
      storageLocation: 'fridge',
      expiresOn: '2026-12-27', // +2d => expiring_urgent
      note: 'Rahasia Dapur Susu',
      asOf,
      publicEvidenceBaseUrl: 'https://cdn.rumaq.invalid',
    })
    expect(milk.categorySlug).toBe('susu-uht')
    expect(milk.taxonomyVersion).toBe('v0.4')
    expect(milk.unitLabel).toBe('kotak')
    expect(milk.expiryStatus).toBe('expiring_urgent')
    expect(milk.daysUntilExpiry).toBe(2)
    expect(milk.product?.name).toBe('Susu UHT Full Cream')
    expect(milk.product?.image?.url).toBe(`https://cdn.rumaq.invalid/public/${imageShaHex}`)
    expect(milk.version).toBe(1)

    const expiredItem = await createPantryItem(d.app, {
      actor: actor(memberA),
      name: 'Yogurt Lama',
      quantity: 0.5,
      unitLabel: 'cup',
      storageLocation: 'fridge',
      expiresOn: '2026-12-23', // -2d => expired
      asOf,
    })
    const soonItem = await createPantryItem(d.app, {
      actor: actor(ownerA),
      name: 'Roti Tawar',
      quantity: 1,
      storageLocation: 'pantry',
      expiresOn: '2026-12-30', // +5d => expiring_soon
      asOf,
    })
    const safeItem = await createPantryItem(d.app, {
      actor: actor(ownerA),
      name: 'Beras Pandan Wangi',
      quantity: 5,
      unitLabel: 'kg',
      storageLocation: 'pantry',
      expiresOn: '2027-06-01',
      asOf,
    })
    const undatedItem = await createPantryItem(d.app, {
      actor: actor(ownerA),
      name: 'Garam Laut',
      quantity: 1,
      storageLocation: 'other',
      asOf,
    })

    // List sorts expired -> urgent -> soon -> safe -> undated and computes exact summary counts.
    const listAll = await listPantryItems(d.app, {
      actor: actor(memberA),
      status: 'active',
      asOf,
      publicEvidenceBaseUrl: 'https://cdn.rumaq.invalid',
    })
    expect(listAll.items.map((i) => i.id)).toEqual([
      expiredItem.id,
      milk.id,
      soonItem.id,
      safeItem.id,
      undatedItem.id,
    ])
    expect(listAll.summary).toEqual({
      activeCount: 5,
      expiredCount: 1,
      expiringUrgentCount: 1,
      expiringSoonCount: 1,
      consumedCount: 0,
    })

    // Filter by location and search query (matches linked product brand).
    const filteredBrand = await listPantryItems(d.app, {
      actor: actor(ownerA),
      location: 'fridge',
      q: 'ultrapantrytest',
      asOf,
    })
    expect(filteredBrand.items.map((i) => i.id)).toEqual([milk.id])

    // Cross-household isolation: owner B cannot read, update, or delete household A's items.
    const listB = await listPantryItems(d.app, { actor: actor(ownerB), asOf })
    expect(listB.items).toEqual([])
    await expect(
      updatePantryItem(d.app, { actor: actor(ownerB), itemId: milk.id, quantity: 9 })
    ).rejects.toThrow(PantryItemNotFoundError)
    await expect(
      deletePantryItem(d.app, { actor: actor(ownerB), itemId: milk.id })
    ).rejects.toThrow(PantryItemNotFoundError)

    // Raw SQL RLS also blocks cross-household reads/writes for rumaq_app.
    const rawCross = await d.app.begin((tx) =>
      withTenant(
        tx,
        actor(ownerB),
        (t) => t`select id from private.pantry_items where id = ${milk.id}::uuid`
      )
    )
    expect(rawCross.length).toBe(0)

    // Concurrent PATCH with same expectedVersion: strictly 1 succeeds, 1 throws version_conflict.
    const concurrentResults = await Promise.allSettled([
      updatePantryItem(d.app, {
        actor: actor(ownerA),
        itemId: milk.id,
        quantity: 3,
        expectedVersion: 1,
        asOf,
      }),
      updatePantryItem(d.app, {
        actor: actor(memberA),
        itemId: milk.id,
        quantity: 4,
        expectedVersion: 1,
        asOf,
      }),
    ])
    const fulfilled = concurrentResults.filter((r) => r.status === 'fulfilled')
    const rejected = concurrentResults.filter((r) => r.status === 'rejected')
    expect(fulfilled.length).toBe(1)
    expect(rejected.length).toBe(1)
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(PantryVersionConflictError)
    const milkV2 = (
      fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof updatePantryItem>>>
    ).value
    expect(milkV2.version).toBe(2)

    // Stepping active item quantity to 0 auto-transitions to consumed with consumedAt set.
    const consumedMilk = await updatePantryItem(d.app, {
      actor: actor(ownerA),
      itemId: milk.id,
      quantity: 0,
      expectedVersion: milkV2.version,
      asOf,
    })
    expect(consumedMilk.status).toBe('consumed')
    expect(consumedMilk.quantity).toBe(0)
    expect(consumedMilk.consumedAt).not.toBeNull()
    expect(consumedMilk.version).toBe(3)

    // Setting active with explicit quantity <= 0 rejects with PantryInvalidInputError (400).
    await expect(
      updatePantryItem(d.app, {
        actor: actor(ownerA),
        itemId: milk.id,
        status: 'active',
        quantity: 0,
        expectedVersion: consumedMilk.version,
        asOf,
      })
    ).rejects.toThrow(PantryInvalidInputError)

    // Restocking consumed item without explicit quantity resets quantity to 1 and clears consumedAt.
    const restocked = await updatePantryItem(d.app, {
      actor: actor(ownerA),
      itemId: milk.id,
      status: 'active',
      expectedVersion: consumedMilk.version,
      asOf,
    })
    expect(restocked.status).toBe('active')
    expect(restocked.quantity).toBe(1)
    expect(restocked.consumedAt).toBeNull()
    expect(restocked.version).toBe(4)

    // Stale expectedVersion on DELETE rejects with PantryVersionConflictError.
    await expect(
      deletePantryItem(d.app, { actor: actor(ownerA), itemId: undatedItem.id, expectedVersion: 99 })
    ).rejects.toThrow(PantryVersionConflictError)
    await deletePantryItem(d.app, {
      actor: actor(ownerA),
      itemId: undatedItem.id,
      expectedVersion: undatedItem.version,
    })

    // Disabling retains all 4 remaining rows and blocks operational access.
    const disabledState = await setModuleEnabled(d.app, registry, {
      moduleKey: 'pantry',
      enabled: false,
      actor: actor(ownerA),
    })
    expect(disabledState.enabled).toBe(false)
    expect(disabledState.retainedItemCount).toBe(4)

    const overview = await getHouseholdOverview(d.app, actor(ownerA), registry)
    expect(overview.modules[0]).toMatchObject({
      moduleKey: 'pantry',
      enabled: false,
      retainedItemCount: 4,
    })

    await expect(listPantryItems(d.app, { actor: actor(ownerA) })).rejects.toThrow(
      HouseholdModuleDisabledError
    )

    // Export works while disabled and returns versioned sanitized items (no user IDs).
    const exported = await exportHouseholdModule(d.app, registry, {
      moduleKey: 'pantry',
      actor: actor(memberA),
    })
    const exportedItems = (
      exported.data as { schemaVersion: number; items: Array<Record<string, unknown>> }
    ).items
    expect((exported.data as { schemaVersion: number }).schemaVersion).toBe(1)
    expect(exportedItems.length).toBe(4)
    expect('createdByUserId' in exportedItems[0]!).toBe(false)
    expect(exportedItems.map((i) => i.name)).toContain('Susu Anak')

    // Purge while disabled deletes all 4 rows, keeps disabled, and writes counts-only audit receipt.
    const receipt = await purgeHouseholdModule(d.app, registry, {
      moduleKey: 'pantry',
      confirmModuleKey: 'pantry',
      confirmText: 'pantry',
      actor: actor(ownerA),
    })
    expect(receipt.deletedCount).toBe(4)
    expect(receipt.enabled).toBe(false)

    const auditRows = await d.migrator`
      select action, before::text as before_text, after::text as after_text
      from private.audit_events
      where subject_type = 'household_module'
        and subject_id = ${householdA}::uuid`
    expect(auditRows.length).toBeGreaterThanOrEqual(4)
    for (const row of auditRows) {
      const combined = `${row.before_text ?? ''} ${row.after_text ?? ''}`
      expect(combined).not.toContain('Susu Anak')
      expect(combined).not.toContain('Rahasia Dapur Susu')
      expect(combined).not.toContain('Yogurt Lama')
    }
  })

  test('enforces 500-item per-household cap atomically', async () => {
    const d = db()
    const capUser = newId()
    await seedUser(d, capUser)
    const capHousehold = (
      await d.app.begin((tx) =>
        withTenant(tx, actor(capUser), (t) => ensurePersonalHousehold(t, capUser))
      )
    ).id
    await setModuleEnabled(d.app, registry, {
      moduleKey: 'pantry',
      enabled: true,
      actor: actor(capUser),
    })

    const bulkRows = Array.from({ length: MAX_PANTRY_ITEMS_PER_HOUSEHOLD - 1 }, (_, i) => ({
      id: newId(),
      household_id: capHousehold,
      name: `Item ${i + 1}`,
      quantity: 1,
      storage_location: 'pantry',
      status: 'active',
    }))
    await d.migrator`
      insert into private.pantry_items ${d.migrator(
        bulkRows,
        'id',
        'household_id',
        'name',
        'quantity',
        'storage_location',
        'status'
      )}`

    const item500 = await createPantryItem(d.app, { actor: actor(capUser), name: 'Item 500' })
    expect(item500.name).toBe('Item 500')

    await expect(
      createPantryItem(d.app, { actor: actor(capUser), name: 'Item 501' })
    ).rejects.toThrow(PantryLimitExceededError)
  })

  test('PATCH state machine, sub-millesimal quantity guard, and deadlock-free concurrent disable/purge vs member create', async () => {
    const d = db()
    const asOf = '2026-12-25'
    const raceOwner = newId()
    const raceMember = newId()
    await seedUser(d, raceOwner)
    await seedUser(d, raceMember)
    const raceHousehold = (
      await d.app.begin((tx) =>
        withTenant(tx, actor(raceOwner), (t) => ensurePersonalHousehold(t, raceOwner))
      )
    ).id
    await d.migrator`
      insert into private.household_members (household_id, user_id, role)
      values (${raceHousehold}::uuid, ${raceMember}::uuid, 'member')`
    await setModuleEnabled(d.app, registry, {
      moduleKey: 'pantry',
      enabled: true,
      actor: actor(raceOwner),
    })

    // Sub-millesimal quantity (rounds to 0.000 in numeric(10,3)) is rejected with PantryInvalidInputError.
    await expect(
      createPantryItem(d.app, { actor: actor(raceOwner), name: 'Trace Salt', quantity: 0.0004 })
    ).rejects.toThrow(PantryInvalidInputError)

    const item = await createPantryItem(d.app, {
      actor: actor(raceOwner),
      name: 'Gula Pasir',
      quantity: 2,
      asOf,
    })

    await expect(
      updatePantryItem(d.app, {
        actor: actor(raceOwner),
        itemId: item.id,
        quantity: 0.0004,
        expectedVersion: item.version,
        asOf,
      })
    ).rejects.toThrow(PantryInvalidInputError)

    // status: 'consumed' with quantity > 0 rejects with 400.
    await expect(
      updatePantryItem(d.app, {
        actor: actor(raceOwner),
        itemId: item.id,
        status: 'consumed',
        quantity: 2,
        expectedVersion: item.version,
        asOf,
      })
    ).rejects.toThrow(PantryInvalidInputError)

    // status: 'consumed' without quantity forces quantity = 0 and sets consumedAt.
    const consumed = await updatePantryItem(d.app, {
      actor: actor(raceOwner),
      itemId: item.id,
      status: 'consumed',
      expectedVersion: item.version,
      asOf,
    })
    expect(consumed.status).toBe('consumed')
    expect(consumed.quantity).toBe(0)
    expect(consumed.consumedAt).not.toBeNull()

    // Updating quantity > 0 on a consumed item without status: 'active' rejects with 400.
    await expect(
      updatePantryItem(d.app, {
        actor: actor(raceOwner),
        itemId: item.id,
        quantity: 2,
        expectedVersion: consumed.version,
        asOf,
      })
    ).rejects.toThrow(PantryInvalidInputError)

    // Deterministic deadlock regression: member holds advisory lock (simulating pantry write)
    // while owner calls setModuleEnabled(false) (which holds FOR NO KEY UPDATE on households
    // and then waits for the advisory lock). Member INSERT takes FK FOR KEY SHARE on households
    // and must NOT deadlock (40P01) against FOR NO KEY UPDATE.
    const lockKey = `rumaq:household_module:${raceHousehold}:pantry`
    let releaseMember!: () => void
    const memberLocked = new Promise<void>((resolve) => {
      releaseMember = resolve
    })
    let memberCanInsert!: () => void
    const insertGate = new Promise<void>((resolve) => {
      memberCanInsert = resolve
    })

    const memberTx = d.app.begin((tx) =>
      withTenant(tx, actor(raceMember), async (t) => {
        await t`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`
        releaseMember()
        await insertGate
        await t`
          insert into private.pantry_items (id, household_id, name, quantity, status, created_by_user_id, updated_by_user_id)
          values (${newId()}::uuid, ${raceHousehold}::uuid, 'Concurrent Member Item', 1, 'active', ${raceMember}::uuid, ${raceMember}::uuid)`
      })
    )

    await memberLocked
    const disablePromise = setModuleEnabled(d.app, registry, {
      moduleKey: 'pantry',
      enabled: false,
      actor: actor(raceOwner),
    })
    // Give owner tx time to acquire FOR NO KEY UPDATE on households and block on advisory lock.
    await new Promise((r) => setTimeout(r, 80))
    memberCanInsert()

    const [memberRes, disableRes] = await Promise.allSettled([memberTx, disablePromise])
    expect(memberRes.status).toBe('fulfilled')
    expect(disableRes.status).toBe('fulfilled')
    if (disableRes.status === 'fulfilled') {
      expect(disableRes.value.enabled).toBe(false)
      expect(disableRes.value.retainedItemCount).toBe(2)
    }

    // Same check for purgeHouseholdModule vs concurrent member write while enabled.
    await setModuleEnabled(d.app, registry, {
      moduleKey: 'pantry',
      enabled: true,
      actor: actor(raceOwner),
    })
    let releaseMember2!: () => void
    const memberLocked2 = new Promise<void>((resolve) => {
      releaseMember2 = resolve
    })
    let memberCanInsert2!: () => void
    const insertGate2 = new Promise<void>((resolve) => {
      memberCanInsert2 = resolve
    })
    const memberTx2 = d.app.begin((tx) =>
      withTenant(tx, actor(raceMember), async (t) => {
        await t`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`
        releaseMember2()
        await insertGate2
        await t`
          insert into private.pantry_items (id, household_id, name, quantity, status, created_by_user_id, updated_by_user_id)
          values (${newId()}::uuid, ${raceHousehold}::uuid, 'Concurrent Purge Item', 1, 'active', ${raceMember}::uuid, ${raceMember}::uuid)`
      })
    )
    await memberLocked2
    const purgePromise = purgeHouseholdModule(d.app, registry, {
      moduleKey: 'pantry',
      confirmModuleKey: 'pantry',
      confirmText: 'pantry',
      actor: actor(raceOwner),
    })
    await new Promise((r) => setTimeout(r, 80))
    memberCanInsert2()

    const [memberRes2, purgeRes] = await Promise.allSettled([memberTx2, purgePromise])
    expect(memberRes2.status).toBe('fulfilled')
    expect(purgeRes.status).toBe('fulfilled')
    if (purgeRes.status === 'fulfilled') {
      expect(purgeRes.value.deletedCount).toBe(3)
    }
  })
})
