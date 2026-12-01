import { afterAll, beforeAll, expect, test } from 'bun:test'
import { describePg, pgDb, type TestDatabase } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  makeProduct,
  makePublishedOffer,
  makeSource,
} from '../../../test-support/fixtures/registry'
import {
  MAX_ITEMS_PER_LIST,
  MAX_ITEMS_PER_WATCHLIST,
  MAX_LISTS_PER_USER,
  newId,
} from '../../domain'
import { withTenant } from '../../platform/db'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import {
  LimitExceededError,
  VersionConflictError,
  addShoppingListItem,
  addWatchlistItem,
  commitGuestImport,
  createShoppingList,
  listUserShoppingListsWithItems,
  listUserWatchlistsWithItems,
  patchUserSettings,
  renameShoppingList,
} from './index'

async function pgErrorCode(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    return 'ok'
  } catch (error) {
    const code = (error as { code?: string }).code
    return code ?? String(error)
  }
}

async function seedUser(db: TestDatabase): Promise<string> {
  const id = newId()
  await db.migrator`insert into private.users (id, email) values (${id}::uuid, ${`${id}@test.invalid`})`
  return id
}

describePg('Option B personal schema RLS, composite FKs, and service invariants', () => {
  let fake: FakeS3
  let storage: StoragePort

  beforeAll(async () => {
    fake = await startFakeS3()
    const config: R2StorageConfig = {
      endpoint: fake.url,
      publicBucket: 'evidence-public-test',
      privateBucket: 'evidence-private-test',
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key',
    }
    storage = createR2Storage(createR2Client(config), config)
  })

  afterAll(() => fake.stop())

  test('rumaq_readonly has zero access to all 5 Option B tables (42501)', async () => {
    const d = pgDb()
    for (const table of [
      'private.user_settings',
      'private.watchlists',
      'private.watchlist_items',
      'private.lists',
      'private.list_items',
    ]) {
      const code = await pgErrorCode(() => d.readonly.unsafe(`select 1 from ${table} limit 1`))
      expect(code).toBe('42501')
    }
  })

  test('rumaq_app without withTenant fails closed with 42501 on inserts and sees 0 rows on selects', async () => {
    const d = pgDb()
    const userA = await seedUser(d)
    const wlId = newId()
    const listId = newId()
    await d.migrator`insert into private.watchlists (id, user_id, name, is_default) values (${wlId}::uuid, ${userA}::uuid, 'Favorit', true)`
    await d.migrator`insert into private.lists (id, user_id, name, is_default) values (${listId}::uuid, ${userA}::uuid, 'Belanja', true)`

    expect((await d.app`select count(*)::int as n from private.watchlists`)[0].n).toBe(0)
    expect((await d.app`select count(*)::int as n from private.lists`)[0].n).toBe(0)

    expect(
      await pgErrorCode(
        () => d.app`insert into private.user_settings (user_id) values (${userA}::uuid)`
      )
    ).toBe('42501')
    expect(
      await pgErrorCode(
        () =>
          d.app`insert into private.watchlists (id, user_id, name) values (${newId()}::uuid, ${userA}::uuid, 'X')`
      )
    ).toBe('42501')
    expect(
      await pgErrorCode(
        () =>
          d.app`insert into private.watchlist_items (id, user_id, watchlist_id, kind, keyword, keyword_normalized) values (${newId()}::uuid, ${userA}::uuid, ${wlId}::uuid, 'keyword', 'teh', 'teh')`
      )
    ).toBe('42501')
    expect(
      await pgErrorCode(
        () =>
          d.app`insert into private.lists (id, user_id, name) values (${newId()}::uuid, ${userA}::uuid, 'Y')`
      )
    ).toBe('42501')
    expect(
      await pgErrorCode(
        () =>
          d.app`insert into private.list_items (id, user_id, list_id, kind, custom_label) values (${newId()}::uuid, ${userA}::uuid, ${listId}::uuid, 'custom', 'Gula')`
      )
    ).toBe('42501')
  })

  test('cross-user isolation and composite FK 23503 enforcement as rumaq_app', async () => {
    const d = pgDb()
    const userA = await seedUser(d)
    const userB = await seedUser(d)

    // User B seeds settings, watchlist, watchlist item, list, list item
    const src = await makeSource(d)
    const prod = await makeProduct(d, { name: 'Kopi Tubruk' })
    await patchUserSettings(
      d.app,
      { userId: userB },
      { locale: 'en', retailerRegionId: src.regionId }
    )
    const bWatch = await addWatchlistItem(
      d.app,
      { userId: userB },
      { kind: 'product', productId: prod.productId }
    )
    const bLists = await listUserShoppingListsWithItems(d.app, { userId: userB })
    const bDefaultListId = bLists.lists[0].list.id
    const bListItem = await addShoppingListItem(
      d.app,
      { userId: userB },
      { listId: bDefaultListId, kind: 'custom', customLabel: 'Susu Kental' }
    )

    // User A cannot read, update, or delete User B's rows under RLS
    await d.app.begin((tx) =>
      withTenant(tx, { userId: userA }, async (tx2) => {
        const s =
          await tx2`select user_id from private.user_settings where user_id = ${userB}::uuid`
        expect(s.length).toBe(0)
        const wl =
          await tx2`select id from private.watchlists where id = ${bWatch.item.watchlistId}::uuid`
        expect(wl.length).toBe(0)
        const wi =
          await tx2`delete from private.watchlist_items where id = ${bWatch.item.id}::uuid returning id`
        expect(wi.length).toBe(0)
        const l =
          await tx2`update private.lists set name = 'Hacked' where id = ${bDefaultListId}::uuid returning id`
        expect(l.length).toBe(0)
        const li =
          await tx2`delete from private.list_items where id = ${bListItem.id}::uuid returning id`
        expect(li.length).toBe(0)
      })
    )

    // User A inserting into watchlist_items / list_items with User B's parent UUID
    // passes RLS WITH CHECK for userA, and is blocked at the composite FK with SQLSTATE 23503!
    const wlFkCode = await pgErrorCode(() =>
      d.app.begin((tx) =>
        withTenant(
          tx,
          { userId: userA },
          (tx2) => tx2`
            insert into private.watchlist_items (id, user_id, watchlist_id, kind, keyword, keyword_normalized)
            values (${newId()}::uuid, ${userA}::uuid, ${bWatch.item.watchlistId}::uuid, 'keyword', 'kopi', 'kopi')`
        )
      )
    )
    expect(wlFkCode).toBe('23503')

    const listFkCode = await pgErrorCode(() =>
      d.app.begin((tx) =>
        withTenant(
          tx,
          { userId: userA },
          (tx2) => tx2`
            insert into private.list_items (id, user_id, list_id, kind, custom_label)
            values (${newId()}::uuid, ${userA}::uuid, ${bDefaultListId}::uuid, 'custom', 'Injected')`
        )
      )
    )
    expect(listFkCode).toBe('23503')
  })

  test('triggers bump version and updated_at, and service enforces bounds & atomic rollback', async () => {
    const d = pgDb()
    const userId = await seedUser(d)

    // Version bumps on settings + lists
    const s1 = await patchUserSettings(d.app, { userId }, { locale: 'en' })
    expect(s1.version).toBe(1)
    const s2 = await patchUserSettings(d.app, { userId }, { locale: 'id', expectedVersion: 1 })
    expect(s2.version).toBe(2)
    await expect(
      patchUserSettings(d.app, { userId }, { locale: 'en', expectedVersion: 1 })
    ).rejects.toThrow(VersionConflictError)

    const { watchlists } = await listUserWatchlistsWithItems(d.app, { userId })
    expect(watchlists.length).toBe(1)
    expect(watchlists[0].watchlist.isDefault).toBe(true)

    const createdList = await createShoppingList(d.app, { userId }, { name: 'Bulanan' })
    expect(createdList.version).toBe(1)
    const renamed = await renameShoppingList(
      d.app,
      { userId },
      {
        listId: createdList.id,
        name: 'Bulanan Baru',
        expectedVersion: 1,
      }
    )
    expect(renamed.version).toBe(2)
    expect(renamed.updatedAt.getTime()).toBeGreaterThanOrEqual(createdList.updatedAt.getTime())

    // Enforce 20 lists/user cap (2 already exist: default + Bulanan Baru)
    for (let i = 2; i < MAX_LISTS_PER_USER; i++) {
      await createShoppingList(d.app, { userId }, { name: `List ${i}` })
    }
    await expect(createShoppingList(d.app, { userId }, { name: 'Over 20' })).rejects.toThrow(
      LimitExceededError
    )

    // Enforce 200 items/watchlist and atomic rollback on import overflow
    const overflowUser = await seedUser(d)
    for (let i = 0; i < MAX_ITEMS_PER_WATCHLIST; i++) {
      await addWatchlistItem(
        d.app,
        { userId: overflowUser },
        { kind: 'keyword', keyword: `kw-${i}` }
      )
    }
    await expect(
      addWatchlistItem(d.app, { userId: overflowUser }, { kind: 'keyword', keyword: 'kw-overflow' })
    ).rejects.toThrow(LimitExceededError)

    // Atomic import rollback: list import over 200 items rolls back watchlist/settings too
    const atomicUser = await seedUser(d)
    const published = await makePublishedOffer(d, storage, { offerSeed: 401 })
    const bigShoppingList = Array.from({ length: MAX_ITEMS_PER_LIST }, (_, idx) => ({
      kind: 'custom' as const,
      customLabel: `Existing-${idx}`,
    }))
    await commitGuestImport(
      d.app,
      { userId: atomicUser },
      {
        snapshot: { schemaVersion: 1, shoppingList: bigShoppingList },
        applySettings: false,
        importWatchlist: false,
        shoppingStrategy: 'merge_append',
      }
    )
    await expect(
      commitGuestImport(
        d.app,
        { userId: atomicUser },
        {
          snapshot: {
            schemaVersion: 1,
            settings: { locale: 'en' },
            watchlist: [{ kind: 'product', productId: published.productId }],
            shoppingList: [{ kind: 'custom', customLabel: 'Overflow Item' }],
          },
          applySettings: true,
          importWatchlist: true,
          shoppingStrategy: 'merge_append',
        }
      )
    ).rejects.toThrow(LimitExceededError)

    // Verify neither settings nor watchlist item was committed
    const afterSettings =
      await d.migrator`select count(*)::int as n from private.user_settings where user_id = ${atomicUser}::uuid`
    const afterWatch =
      await d.migrator`select count(*)::int as n from private.watchlist_items where user_id = ${atomicUser}::uuid`
    expect(afterSettings[0].n).toBe(0)
    expect(afterWatch[0].n).toBe(0)
  })
})
