import type { Sql, TransactionSql } from 'postgres'
import type { PersonalLocale, ShoppingItemKind, WatchItemKind } from '../../domain'

// Sole SQL home for private.{user_settings, watchlists, watchlist_items, lists, list_items}
// (architecture rule R3). Keeps R13/R15 separation from auth and current-offer pointer tables.
export type PersonalSql = Sql
export type PersonalTx = TransactionSql
export type PersonalSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export type ListSource = 'manual' | 'guest_import'

export interface UserSettingsRow {
  userId: string
  locale: PersonalLocale
  retailerRegionId: string | null
  version: number
  createdAt: Date
  updatedAt: Date
}

export interface WatchlistRow {
  id: string
  userId: string
  name: string
  isDefault: boolean
  version: number
  createdAt: Date
  updatedAt: Date
}

export interface WatchlistItemRow {
  id: string
  userId: string
  watchlistId: string
  kind: WatchItemKind
  productId: string | null
  keyword: string | null
  keywordNormalized: string | null
  version: number
  createdAt: Date
  updatedAt: Date
}

export interface ShoppingListRow {
  id: string
  userId: string
  name: string
  isDefault: boolean
  source: ListSource
  version: number
  createdAt: Date
  updatedAt: Date
}

export interface ShoppingListItemRow {
  id: string
  userId: string
  listId: string
  kind: ShoppingItemKind
  offerId: string | null
  productId: string | null
  customLabel: string | null
  quantity: number
  unitLabel: string | null
  checked: boolean
  note: string | null
  version: number
  createdAt: Date
  updatedAt: Date
}

function mapUserSettings(r: Record<string, unknown>): UserSettingsRow {
  return {
    userId: String(r.user_id),
    locale: r.locale as PersonalLocale,
    retailerRegionId: r.retailer_region_id === null ? null : String(r.retailer_region_id),
    version: Number(r.version),
    createdAt: new Date(r.created_at as string | Date),
    updatedAt: new Date(r.updated_at as string | Date),
  }
}

function mapWatchlist(r: Record<string, unknown>): WatchlistRow {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    name: String(r.name),
    isDefault: Boolean(r.is_default),
    version: Number(r.version),
    createdAt: new Date(r.created_at as string | Date),
    updatedAt: new Date(r.updated_at as string | Date),
  }
}

function mapWatchlistItem(r: Record<string, unknown>): WatchlistItemRow {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    watchlistId: String(r.watchlist_id),
    kind: r.kind as WatchItemKind,
    productId: r.product_id === null ? null : String(r.product_id),
    keyword: r.keyword === null ? null : String(r.keyword),
    keywordNormalized: r.keyword_normalized === null ? null : String(r.keyword_normalized),
    version: Number(r.version),
    createdAt: new Date(r.created_at as string | Date),
    updatedAt: new Date(r.updated_at as string | Date),
  }
}

function mapList(r: Record<string, unknown>): ShoppingListRow {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    name: String(r.name),
    isDefault: Boolean(r.is_default),
    source: r.source as ListSource,
    version: Number(r.version),
    createdAt: new Date(r.created_at as string | Date),
    updatedAt: new Date(r.updated_at as string | Date),
  }
}

function mapListItem(r: Record<string, unknown>): ShoppingListItemRow {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    listId: String(r.list_id),
    kind: r.kind as ShoppingItemKind,
    offerId: r.offer_id === null ? null : String(r.offer_id),
    productId: r.product_id === null ? null : String(r.product_id),
    customLabel: r.custom_label === null ? null : String(r.custom_label),
    quantity: Number(r.quantity),
    unitLabel: r.unit_label === null ? null : String(r.unit_label),
    checked: Boolean(r.checked),
    note: r.note === null ? null : String(r.note),
    version: Number(r.version),
    createdAt: new Date(r.created_at as string | Date),
    updatedAt: new Date(r.updated_at as string | Date),
  }
}

export async function lockUserRow(tx: PersonalTx, userId: string): Promise<void> {
  await tx`select id from private.users where id = ${userId}::uuid for update`
}

export async function findAccountProfile(
  tx: PersonalTx,
  userId: string
): Promise<{ id: string; email: string | null } | null> {
  const rows = await tx`
    select id, email
    from private.users
    where id = ${userId}::uuid`
  const row = rows[0] as { id: string; email: string | null } | undefined
  return row ?? null
}

// Reference existence checks against app.* public catalog tables
export async function findExistingRegionIds(
  tx: PersonalTx,
  regionIds: string[]
): Promise<Set<string>> {
  if (regionIds.length === 0) return new Set()
  const rows = await tx`
    select id from app.retailer_regions where id = any(${regionIds}::uuid[])`
  return new Set(rows.map((r) => String((r as { id: string }).id)))
}

export async function findExistingProductIds(
  tx: PersonalTx,
  productIds: string[]
): Promise<Set<string>> {
  if (productIds.length === 0) return new Set()
  const rows = await tx`
    select id from app.products
    where id = any(${productIds}::uuid[])
      and merged_into_product_id is null`
  return new Set(rows.map((r) => String((r as { id: string }).id)))
}

export async function findExistingOfferIds(
  tx: PersonalTx,
  offerIds: string[]
): Promise<Set<string>> {
  if (offerIds.length === 0) return new Set()
  const rows = await tx`
    select id from app.offers where id = any(${offerIds}::uuid[])`
  return new Set(rows.map((r) => String((r as { id: string }).id)))
}

// Settings
export async function findUserSettings(
  tx: PersonalTx,
  userId: string
): Promise<UserSettingsRow | null> {
  const rows = await tx`
    select user_id, locale, retailer_region_id, version, created_at, updated_at
    from private.user_settings
    where user_id = ${userId}::uuid`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapUserSettings(row) : null
}

export async function insertUserSettings(
  tx: PersonalTx,
  input: { userId: string; locale: PersonalLocale; retailerRegionId: string | null }
): Promise<UserSettingsRow | null> {
  const rows = await tx`
    insert into private.user_settings (user_id, locale, retailer_region_id)
    values (${input.userId}::uuid, ${input.locale}, ${input.retailerRegionId}::uuid)
    on conflict (user_id) do nothing
    returning user_id, locale, retailer_region_id, version, created_at, updated_at`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapUserSettings(row) : null
}

export async function updateUserSettings(
  tx: PersonalTx,
  input: {
    userId: string
    locale: PersonalLocale
    retailerRegionId: string | null
    expectedVersion?: number
  }
): Promise<UserSettingsRow | null> {
  const rows =
    input.expectedVersion !== undefined
      ? await tx`
          update private.user_settings
          set locale = ${input.locale},
              retailer_region_id = ${input.retailerRegionId}::uuid
          where user_id = ${input.userId}::uuid
            and version = ${input.expectedVersion}::int
          returning user_id, locale, retailer_region_id, version, created_at, updated_at`
      : await tx`
          update private.user_settings
          set locale = ${input.locale},
              retailer_region_id = ${input.retailerRegionId}::uuid
          where user_id = ${input.userId}::uuid
          returning user_id, locale, retailer_region_id, version, created_at, updated_at`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapUserSettings(row) : null
}

// Watchlists
export async function listWatchlists(tx: PersonalTx, userId: string): Promise<WatchlistRow[]> {
  const rows = await tx`
    select id, user_id, name, is_default, version, created_at, updated_at
    from private.watchlists
    where user_id = ${userId}::uuid
    order by is_default desc, created_at asc, id asc`
  return rows.map((r) => mapWatchlist(r as Record<string, unknown>))
}

export async function findDefaultWatchlist(
  tx: PersonalTx,
  userId: string
): Promise<WatchlistRow | null> {
  const rows = await tx`
    select id, user_id, name, is_default, version, created_at, updated_at
    from private.watchlists
    where user_id = ${userId}::uuid and is_default = true`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapWatchlist(row) : null
}

export async function lockWatchlist(
  tx: PersonalTx,
  userId: string,
  watchlistId: string
): Promise<WatchlistRow | null> {
  const rows = await tx`
    select id, user_id, name, is_default, version, created_at, updated_at
    from private.watchlists
    where user_id = ${userId}::uuid and id = ${watchlistId}::uuid
    for update`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapWatchlist(row) : null
}

export async function insertDefaultWatchlistIfMissing(
  tx: PersonalTx,
  input: { id: string; userId: string; name: string }
): Promise<WatchlistRow> {
  await tx`
    insert into private.watchlists (id, user_id, name, is_default)
    values (${input.id}::uuid, ${input.userId}::uuid, ${input.name}, true)
    on conflict (user_id) where is_default = true do nothing`
  const existing = await findDefaultWatchlist(tx, input.userId)
  if (!existing) {
    throw new Error('failed to ensure default watchlist')
  }
  return existing
}

export async function listWatchlistItems(
  tx: PersonalTx,
  userId: string
): Promise<WatchlistItemRow[]> {
  const rows = await tx`
    select id, user_id, watchlist_id, kind, product_id, keyword, keyword_normalized, version, created_at, updated_at
    from private.watchlist_items
    where user_id = ${userId}::uuid
    order by created_at asc, id asc`
  return rows.map((r) => mapWatchlistItem(r as Record<string, unknown>))
}

export async function listWatchlistItemsByWatchlist(
  tx: PersonalTx,
  watchlistId: string
): Promise<WatchlistItemRow[]> {
  const rows = await tx`
    select id, user_id, watchlist_id, kind, product_id, keyword, keyword_normalized, version, created_at, updated_at
    from private.watchlist_items
    where watchlist_id = ${watchlistId}::uuid
    order by created_at asc, id asc`
  return rows.map((r) => mapWatchlistItem(r as Record<string, unknown>))
}

export async function countWatchlistItems(tx: PersonalTx, watchlistId: string): Promise<number> {
  const rows = await tx`
    select count(*)::int as cnt
    from private.watchlist_items
    where watchlist_id = ${watchlistId}::uuid`
  return Number((rows[0] as { cnt: number }).cnt)
}

export async function findWatchlistProductItem(
  tx: PersonalTx,
  watchlistId: string,
  productId: string
): Promise<WatchlistItemRow | null> {
  const rows = await tx`
    select id, user_id, watchlist_id, kind, product_id, keyword, keyword_normalized, version, created_at, updated_at
    from private.watchlist_items
    where watchlist_id = ${watchlistId}::uuid and product_id = ${productId}::uuid`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapWatchlistItem(row) : null
}

export async function findWatchlistKeywordItem(
  tx: PersonalTx,
  watchlistId: string,
  keywordNormalized: string
): Promise<WatchlistItemRow | null> {
  const rows = await tx`
    select id, user_id, watchlist_id, kind, product_id, keyword, keyword_normalized, version, created_at, updated_at
    from private.watchlist_items
    where watchlist_id = ${watchlistId}::uuid and keyword_normalized = ${keywordNormalized}`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapWatchlistItem(row) : null
}

export async function insertWatchlistProductItem(
  tx: PersonalTx,
  input: { id: string; userId: string; watchlistId: string; productId: string }
): Promise<WatchlistItemRow | null> {
  const rows = await tx`
    insert into private.watchlist_items (id, user_id, watchlist_id, kind, product_id)
    values (${input.id}::uuid, ${input.userId}::uuid, ${input.watchlistId}::uuid, 'product', ${input.productId}::uuid)
    on conflict (watchlist_id, product_id) where product_id is not null do nothing
    returning id, user_id, watchlist_id, kind, product_id, keyword, keyword_normalized, version, created_at, updated_at`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapWatchlistItem(row) : null
}

export async function insertWatchlistKeywordItem(
  tx: PersonalTx,
  input: {
    id: string
    userId: string
    watchlistId: string
    keyword: string
    keywordNormalized: string
  }
): Promise<WatchlistItemRow | null> {
  const rows = await tx`
    insert into private.watchlist_items (id, user_id, watchlist_id, kind, keyword, keyword_normalized)
    values (
      ${input.id}::uuid,
      ${input.userId}::uuid,
      ${input.watchlistId}::uuid,
      'keyword',
      ${input.keyword},
      ${input.keywordNormalized}
    )
    on conflict (watchlist_id, keyword_normalized) where keyword_normalized is not null do nothing
    returning id, user_id, watchlist_id, kind, product_id, keyword, keyword_normalized, version, created_at, updated_at`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapWatchlistItem(row) : null
}

export async function deleteWatchlistItem(
  tx: PersonalTx,
  userId: string,
  itemId: string
): Promise<boolean> {
  const rows = await tx`
    delete from private.watchlist_items
    where user_id = ${userId}::uuid and id = ${itemId}::uuid
    returning id`
  return rows.length > 0
}

// Shopping lists
export async function listShoppingLists(
  tx: PersonalTx,
  userId: string
): Promise<ShoppingListRow[]> {
  const rows = await tx`
    select id, user_id, name, is_default, source, version, created_at, updated_at
    from private.lists
    where user_id = ${userId}::uuid
    order by is_default desc, created_at asc, id asc`
  return rows.map((r) => mapList(r as Record<string, unknown>))
}

export async function findDefaultList(
  tx: PersonalTx,
  userId: string
): Promise<ShoppingListRow | null> {
  const rows = await tx`
    select id, user_id, name, is_default, source, version, created_at, updated_at
    from private.lists
    where user_id = ${userId}::uuid and is_default = true`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapList(row) : null
}

export async function findListById(
  tx: PersonalTx,
  userId: string,
  listId: string
): Promise<ShoppingListRow | null> {
  const rows = await tx`
    select id, user_id, name, is_default, source, version, created_at, updated_at
    from private.lists
    where user_id = ${userId}::uuid and id = ${listId}::uuid`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapList(row) : null
}

export async function lockList(
  tx: PersonalTx,
  userId: string,
  listId: string
): Promise<ShoppingListRow | null> {
  const rows = await tx`
    select id, user_id, name, is_default, source, version, created_at, updated_at
    from private.lists
    where user_id = ${userId}::uuid and id = ${listId}::uuid
    for update`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapList(row) : null
}

export async function countUserLists(tx: PersonalTx, userId: string): Promise<number> {
  const rows = await tx`
    select count(*)::int as cnt
    from private.lists
    where user_id = ${userId}::uuid`
  return Number((rows[0] as { cnt: number }).cnt)
}

export async function insertDefaultListIfMissing(
  tx: PersonalTx,
  input: { id: string; userId: string; name: string }
): Promise<ShoppingListRow> {
  await tx`
    insert into private.lists (id, user_id, name, is_default, source)
    values (${input.id}::uuid, ${input.userId}::uuid, ${input.name}, true, 'manual')
    on conflict (user_id) where is_default = true do nothing`
  const existing = await findDefaultList(tx, input.userId)
  if (!existing) {
    throw new Error('failed to ensure default list')
  }
  return existing
}

export async function insertList(
  tx: PersonalTx,
  input: { id: string; userId: string; name: string; source: ListSource }
): Promise<ShoppingListRow> {
  const rows = await tx`
    insert into private.lists (id, user_id, name, is_default, source)
    values (${input.id}::uuid, ${input.userId}::uuid, ${input.name}, false, ${input.source})
    returning id, user_id, name, is_default, source, version, created_at, updated_at`
  return mapList(rows[0] as Record<string, unknown>)
}

export async function updateListName(
  tx: PersonalTx,
  input: { userId: string; listId: string; name: string; expectedVersion?: number }
): Promise<ShoppingListRow | null> {
  const rows =
    input.expectedVersion !== undefined
      ? await tx`
          update private.lists
          set name = ${input.name}
          where user_id = ${input.userId}::uuid
            and id = ${input.listId}::uuid
            and version = ${input.expectedVersion}::int
          returning id, user_id, name, is_default, source, version, created_at, updated_at`
      : await tx`
          update private.lists
          set name = ${input.name}
          where user_id = ${input.userId}::uuid
            and id = ${input.listId}::uuid
          returning id, user_id, name, is_default, source, version, created_at, updated_at`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapList(row) : null
}

export async function deleteList(tx: PersonalTx, userId: string, listId: string): Promise<boolean> {
  const rows = await tx`
    delete from private.lists
    where user_id = ${userId}::uuid and id = ${listId}::uuid and is_default = false
    returning id`
  return rows.length > 0
}

export async function listShoppingListItems(
  tx: PersonalTx,
  userId: string
): Promise<ShoppingListItemRow[]> {
  const rows = await tx`
    select id, user_id, list_id, kind, offer_id, product_id, custom_label, quantity, unit_label, checked, note, version, created_at, updated_at
    from private.list_items
    where user_id = ${userId}::uuid
    order by created_at asc, id asc`
  return rows.map((r) => mapListItem(r as Record<string, unknown>))
}

export async function listShoppingListItemsByList(
  tx: PersonalTx,
  listId: string
): Promise<ShoppingListItemRow[]> {
  const rows = await tx`
    select id, user_id, list_id, kind, offer_id, product_id, custom_label, quantity, unit_label, checked, note, version, created_at, updated_at
    from private.list_items
    where list_id = ${listId}::uuid
    order by created_at asc, id asc`
  return rows.map((r) => mapListItem(r as Record<string, unknown>))
}

export async function countListItems(tx: PersonalTx, listId: string): Promise<number> {
  const rows = await tx`
    select count(*)::int as cnt
    from private.list_items
    where list_id = ${listId}::uuid`
  return Number((rows[0] as { cnt: number }).cnt)
}

export async function findListItem(
  tx: PersonalTx,
  userId: string,
  listId: string,
  itemId: string
): Promise<ShoppingListItemRow | null> {
  const rows = await tx`
    select id, user_id, list_id, kind, offer_id, product_id, custom_label, quantity, unit_label, checked, note, version, created_at, updated_at
    from private.list_items
    where user_id = ${userId}::uuid and list_id = ${listId}::uuid and id = ${itemId}::uuid`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapListItem(row) : null
}

export async function insertListItem(
  tx: PersonalTx,
  input: {
    id: string
    userId: string
    listId: string
    kind: ShoppingItemKind
    offerId: string | null
    productId: string | null
    customLabel: string | null
    quantity: number
    unitLabel: string | null
    checked: boolean
    note: string | null
  }
): Promise<ShoppingListItemRow> {
  const rows = await tx`
    insert into private.list_items (
      id, user_id, list_id, kind, offer_id, product_id, custom_label, quantity, unit_label, checked, note
    )
    values (
      ${input.id}::uuid,
      ${input.userId}::uuid,
      ${input.listId}::uuid,
      ${input.kind},
      ${input.offerId}::uuid,
      ${input.productId}::uuid,
      ${input.customLabel},
      ${input.quantity}::numeric,
      ${input.unitLabel},
      ${input.checked}::boolean,
      ${input.note}
    )
    returning id, user_id, list_id, kind, offer_id, product_id, custom_label, quantity, unit_label, checked, note, version, created_at, updated_at`
  return mapListItem(rows[0] as Record<string, unknown>)
}

export async function updateListItem(
  tx: PersonalTx,
  input: {
    userId: string
    listId: string
    itemId: string
    customLabel: string | null
    quantity: number
    unitLabel: string | null
    checked: boolean
    note: string | null
    expectedVersion?: number
  }
): Promise<ShoppingListItemRow | null> {
  const rows =
    input.expectedVersion !== undefined
      ? await tx`
          update private.list_items
          set custom_label = ${input.customLabel},
              quantity = ${input.quantity}::numeric,
              unit_label = ${input.unitLabel},
              checked = ${input.checked}::boolean,
              note = ${input.note}
          where user_id = ${input.userId}::uuid
            and list_id = ${input.listId}::uuid
            and id = ${input.itemId}::uuid
            and version = ${input.expectedVersion}::int
          returning id, user_id, list_id, kind, offer_id, product_id, custom_label, quantity, unit_label, checked, note, version, created_at, updated_at`
      : await tx`
          update private.list_items
          set custom_label = ${input.customLabel},
              quantity = ${input.quantity}::numeric,
              unit_label = ${input.unitLabel},
              checked = ${input.checked}::boolean,
              note = ${input.note}
          where user_id = ${input.userId}::uuid
            and list_id = ${input.listId}::uuid
            and id = ${input.itemId}::uuid
          returning id, user_id, list_id, kind, offer_id, product_id, custom_label, quantity, unit_label, checked, note, version, created_at, updated_at`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapListItem(row) : null
}

export async function deleteListItem(
  tx: PersonalTx,
  userId: string,
  listId: string,
  itemId: string
): Promise<boolean> {
  const rows = await tx`
    delete from private.list_items
    where user_id = ${userId}::uuid and list_id = ${listId}::uuid and id = ${itemId}::uuid
    returning id`
  return rows.length > 0
}
