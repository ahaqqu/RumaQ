import type { Sql, TransactionSql } from 'postgres'
import type { PantryItemStatus, PantryStorageLocation } from '../../domain'

// Sole SQL home for private.pantry_items (architecture rule R3).
export type PantrySql = Sql
export type PantryTx = TransactionSql
export type PantrySqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export interface PantryItemRow {
  id: string
  householdId: string
  productId: string | null
  name: string
  quantity: number
  unitLabel: string | null
  storageLocation: PantryStorageLocation
  categorySlug: string | null
  taxonomyVersion: string | null
  expiresOn: string | null
  status: PantryItemStatus
  consumedAt: Date | null
  note: string | null
  createdByUserId: string | null
  updatedByUserId: string | null
  version: number
  createdAt: Date
  updatedAt: Date
}

function mapPantryItem(r: Record<string, unknown>): PantryItemRow {
  return {
    id: String(r.id),
    householdId: String(r.household_id),
    productId: r.product_id === null ? null : String(r.product_id),
    name: String(r.name),
    quantity: Number(r.quantity),
    unitLabel: r.unit_label === null ? null : String(r.unit_label),
    storageLocation: r.storage_location as PantryStorageLocation,
    categorySlug: r.category_slug === null ? null : String(r.category_slug),
    taxonomyVersion: r.taxonomy_version === null ? null : String(r.taxonomy_version),
    expiresOn: r.expires_on === null ? null : String(r.expires_on),
    status: r.status as PantryItemStatus,
    consumedAt: r.consumed_at === null ? null : new Date(r.consumed_at as string | Date),
    note: r.note === null ? null : String(r.note),
    createdByUserId: r.created_by_user_id === null ? null : String(r.created_by_user_id),
    updatedByUserId: r.updated_by_user_id === null ? null : String(r.updated_by_user_id),
    version: Number(r.version),
    createdAt: new Date(r.created_at as string | Date),
    updatedAt: new Date(r.updated_at as string | Date),
  }
}

export async function countPantryItems(tx: PantryTx, householdId: string): Promise<number> {
  const rows = await tx`
    select count(*)::int as cnt
    from private.pantry_items
    where household_id = ${householdId}::uuid`
  const row = rows[0] as { cnt: number } | undefined
  return row ? Number(row.cnt) : 0
}

export async function listPantryItemsForHousehold(
  tx: PantryTx,
  householdId: string
): Promise<PantryItemRow[]> {
  const rows = await tx`
    select
      id,
      household_id,
      product_id,
      name,
      quantity,
      unit_label,
      storage_location,
      category_slug,
      taxonomy_version,
      expires_on::text as expires_on,
      status,
      consumed_at,
      note,
      created_by_user_id,
      updated_by_user_id,
      version,
      created_at,
      updated_at
    from private.pantry_items
    where household_id = ${householdId}::uuid
    order by expires_on asc nulls last, updated_at desc, id desc`
  return rows.map((r) => mapPantryItem(r as Record<string, unknown>))
}

export async function listPantryItemsForExport(
  tx: PantryTx,
  householdId: string
): Promise<PantryItemRow[]> {
  const rows = await tx`
    select
      id,
      household_id,
      product_id,
      name,
      quantity,
      unit_label,
      storage_location,
      category_slug,
      taxonomy_version,
      expires_on::text as expires_on,
      status,
      consumed_at,
      note,
      created_by_user_id,
      updated_by_user_id,
      version,
      created_at,
      updated_at
    from private.pantry_items
    where household_id = ${householdId}::uuid
    order by created_at asc, id asc`
  return rows.map((r) => mapPantryItem(r as Record<string, unknown>))
}

export async function findPantryItemById(
  tx: PantryTx,
  householdId: string,
  itemId: string,
  options?: { forUpdate?: boolean }
): Promise<PantryItemRow | null> {
  const rows = options?.forUpdate
    ? await tx`
        select
          id,
          household_id,
          product_id,
          name,
          quantity,
          unit_label,
          storage_location,
          category_slug,
          taxonomy_version,
          expires_on::text as expires_on,
          status,
          consumed_at,
          note,
          created_by_user_id,
          updated_by_user_id,
          version,
          created_at,
          updated_at
        from private.pantry_items
        where household_id = ${householdId}::uuid
          and id = ${itemId}::uuid
        for update`
    : await tx`
        select
          id,
          household_id,
          product_id,
          name,
          quantity,
          unit_label,
          storage_location,
          category_slug,
          taxonomy_version,
          expires_on::text as expires_on,
          status,
          consumed_at,
          note,
          created_by_user_id,
          updated_by_user_id,
          version,
          created_at,
          updated_at
        from private.pantry_items
        where household_id = ${householdId}::uuid
          and id = ${itemId}::uuid`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapPantryItem(row) : null
}

export async function insertPantryItem(
  tx: PantryTx,
  input: {
    id: string
    householdId: string
    productId: string | null
    name: string
    quantity: number
    unitLabel: string | null
    storageLocation: PantryStorageLocation
    categorySlug: string | null
    taxonomyVersion: string | null
    expiresOn: string | null
    note: string | null
    createdByUserId: string
  }
): Promise<PantryItemRow> {
  const rows = await tx`
    insert into private.pantry_items (
      id,
      household_id,
      product_id,
      name,
      quantity,
      unit_label,
      storage_location,
      category_slug,
      taxonomy_version,
      expires_on,
      status,
      consumed_at,
      note,
      created_by_user_id,
      updated_by_user_id
    )
    values (
      ${input.id}::uuid,
      ${input.householdId}::uuid,
      ${input.productId}::uuid,
      ${input.name},
      ${input.quantity}::numeric,
      ${input.unitLabel},
      ${input.storageLocation},
      ${input.categorySlug},
      ${input.taxonomyVersion},
      ${input.expiresOn}::date,
      'active',
      null,
      ${input.note},
      ${input.createdByUserId}::uuid,
      ${input.createdByUserId}::uuid
    )
    returning
      id,
      household_id,
      product_id,
      name,
      quantity,
      unit_label,
      storage_location,
      category_slug,
      taxonomy_version,
      expires_on::text as expires_on,
      status,
      consumed_at,
      note,
      created_by_user_id,
      updated_by_user_id,
      version,
      created_at,
      updated_at`
  return mapPantryItem(rows[0] as Record<string, unknown>)
}

export async function updatePantryItem(
  tx: PantryTx,
  input: {
    householdId: string
    itemId: string
    expectedVersion: number
    productId: string | null
    name: string
    quantity: number
    unitLabel: string | null
    storageLocation: PantryStorageLocation
    categorySlug: string | null
    taxonomyVersion: string | null
    expiresOn: string | null
    status: PantryItemStatus
    consumedAt: Date | null
    note: string | null
    updatedByUserId: string
  }
): Promise<PantryItemRow | null> {
  const rows = await tx`
    update private.pantry_items
    set
      product_id = ${input.productId}::uuid,
      name = ${input.name},
      quantity = ${input.quantity}::numeric,
      unit_label = ${input.unitLabel},
      storage_location = ${input.storageLocation},
      category_slug = ${input.categorySlug},
      taxonomy_version = ${input.taxonomyVersion},
      expires_on = ${input.expiresOn}::date,
      status = ${input.status},
      consumed_at = ${input.consumedAt === null ? null : input.consumedAt.toISOString()}::timestamptz,
      note = ${input.note},
      updated_by_user_id = ${input.updatedByUserId}::uuid
    where household_id = ${input.householdId}::uuid
      and id = ${input.itemId}::uuid
      and version = ${input.expectedVersion}
    returning
      id,
      household_id,
      product_id,
      name,
      quantity,
      unit_label,
      storage_location,
      category_slug,
      taxonomy_version,
      expires_on::text as expires_on,
      status,
      consumed_at,
      note,
      created_by_user_id,
      updated_by_user_id,
      version,
      created_at,
      updated_at`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapPantryItem(row) : null
}

export async function deletePantryItem(
  tx: PantryTx,
  householdId: string,
  itemId: string,
  expectedVersion: number
): Promise<boolean> {
  const rows = await tx`
    delete from private.pantry_items
    where household_id = ${householdId}::uuid
      and id = ${itemId}::uuid
      and version = ${expectedVersion}
    returning id`
  return rows.length === 1
}

export async function deleteAllPantryItemsForHousehold(
  tx: PantryTx,
  householdId: string
): Promise<number> {
  const rows = await tx`
    delete from private.pantry_items
    where household_id = ${householdId}::uuid
    returning id`
  return rows.length
}
