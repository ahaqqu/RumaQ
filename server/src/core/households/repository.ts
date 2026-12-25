import type { Sql, TransactionSql } from 'postgres'
import type { HouseholdMemberRole, ShippedHouseholdModuleKey } from '../../domain'

// Sole SQL home for private.{households, household_members, household_modules}
// (architecture rule R3).
export type HouseholdsSql = Sql
export type HouseholdsTx = TransactionSql
export type HouseholdsSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export interface HouseholdMembershipRow {
  id: string
  name: string
  role: HouseholdMemberRole
  version: number
  createdAt: Date
}

export interface HouseholdModuleRow {
  householdId: string
  moduleKey: ShippedHouseholdModuleKey
  enabled: boolean
  enabledAt: Date | null
  disabledAt: Date | null
  updatedByUserId: string | null
  version: number
  createdAt: Date
  updatedAt: Date
}

function mapHouseholdMembership(r: Record<string, unknown>): HouseholdMembershipRow {
  return {
    id: String(r.id),
    name: String(r.name),
    role: r.role as HouseholdMemberRole,
    version: Number(r.version),
    createdAt: new Date(r.created_at as string | Date),
  }
}

function mapHouseholdModule(r: Record<string, unknown>): HouseholdModuleRow {
  return {
    householdId: String(r.household_id),
    moduleKey: r.module_key as ShippedHouseholdModuleKey,
    enabled: Boolean(r.enabled),
    enabledAt: r.enabled_at === null ? null : new Date(r.enabled_at as string | Date),
    disabledAt: r.disabled_at === null ? null : new Date(r.disabled_at as string | Date),
    updatedByUserId: r.updated_by_user_id === null ? null : String(r.updated_by_user_id),
    version: Number(r.version),
    createdAt: new Date(r.created_at as string | Date),
    updatedAt: new Date(r.updated_at as string | Date),
  }
}

export async function lockUserRow(tx: HouseholdsTx, userId: string): Promise<void> {
  await tx`select id from private.users where id = ${userId}::uuid for no key update`
}

export async function lockHouseholdRow(
  tx: HouseholdsTx,
  householdId: string
): Promise<string | null> {
  const rows = await tx`
    select id
    from private.households
    where id = ${householdId}::uuid
    for no key update`
  const row = rows[0] as { id: string } | undefined
  return row ? String(row.id) : null
}

/**
 * Transaction-scoped advisory lock per `(householdId, moduleKey)`.
 * Works for all household member roles (including plain `member`, who cannot
 * `FOR UPDATE` `private.households` or `private.household_modules` under RLS)
 * and serializes module operational writes against disable/purge and item caps.
 * Lock order: `private.households` (if acquired by owner/admin) -> advisory lock
 * -> `private.household_modules` / module data tables.
 */
export async function acquireHouseholdModuleWriteLock(
  tx: HouseholdsTx,
  householdId: string,
  moduleKey: ShippedHouseholdModuleKey
): Promise<void> {
  const key = `rumaq:household_module:${householdId}:${moduleKey}`
  await tx`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`
}

/**
 * Re-reads and row-locks the actor's membership row inside an active write tx
 * so a concurrent demotion to `member` blocks or returns null under `members_update`
 * RLS (eliminating role-demotion TOCTOU in `setModuleEnabled` / `purgeHouseholdModule`).
 */
export async function lockMemberRole(
  tx: HouseholdsTx,
  householdId: string,
  userId: string
): Promise<HouseholdMemberRole | null> {
  const rows = await tx`
    select role
    from private.household_members
    where household_id = ${householdId}::uuid
      and user_id = ${userId}::uuid
    for share`
  const row = rows[0] as { role: HouseholdMemberRole } | undefined
  return row ? row.role : null
}

export async function findPrimaryHousehold(
  tx: HouseholdsTx,
  userId: string
): Promise<HouseholdMembershipRow | null> {
  const rows = await tx`
    select h.id, h.name, hm.role, h.version, h.created_at
    from private.household_members hm
    join private.households h on h.id = hm.household_id
    where hm.user_id = ${userId}::uuid
    order by
      case hm.role when 'owner' then 0 when 'admin' then 1 else 2 end,
      h.created_at asc,
      h.id asc
    limit 1`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapHouseholdMembership(row) : null
}

/**
 * Inserts a new household row. The existing `households_add_creator_as_owner`
 * SECURITY DEFINER trigger atomically adds the current `rumaq.user_id` as `owner`.
 * No RETURNING clause: PostgreSQL checks the SELECT RLS policy on RETURNING
 * before the AFTER INSERT trigger fires, so callers re-read via `findPrimaryHousehold`.
 */
export async function insertHousehold(
  tx: HouseholdsTx,
  input: { id: string; name: string }
): Promise<void> {
  await tx`
    insert into private.households (id, name)
    values (${input.id}::uuid, ${input.name})`
}

export async function listHouseholdModules(
  tx: HouseholdsTx,
  householdId: string
): Promise<HouseholdModuleRow[]> {
  const rows = await tx`
    select
      household_id,
      module_key,
      enabled,
      enabled_at,
      disabled_at,
      updated_by_user_id,
      version,
      created_at,
      updated_at
    from private.household_modules
    where household_id = ${householdId}::uuid
    order by module_key asc`
  return rows.map((r) => mapHouseholdModule(r as Record<string, unknown>))
}

export async function findHouseholdModule(
  tx: HouseholdsTx,
  householdId: string,
  moduleKey: ShippedHouseholdModuleKey,
  options?: { forUpdate?: boolean }
): Promise<HouseholdModuleRow | null> {
  const rows = options?.forUpdate
    ? await tx`
        select
          household_id,
          module_key,
          enabled,
          enabled_at,
          disabled_at,
          updated_by_user_id,
          version,
          created_at,
          updated_at
        from private.household_modules
        where household_id = ${householdId}::uuid
          and module_key = ${moduleKey}
        for update`
    : await tx`
        select
          household_id,
          module_key,
          enabled,
          enabled_at,
          disabled_at,
          updated_by_user_id,
          version,
          created_at,
          updated_at
        from private.household_modules
        where household_id = ${householdId}::uuid
          and module_key = ${moduleKey}`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapHouseholdModule(row) : null
}

export async function insertHouseholdModule(
  tx: HouseholdsTx,
  input: {
    householdId: string
    moduleKey: ShippedHouseholdModuleKey
    enabled: boolean
    updatedByUserId: string
  }
): Promise<HouseholdModuleRow | null> {
  const rows = await tx`
    insert into private.household_modules (
      household_id,
      module_key,
      enabled,
      enabled_at,
      disabled_at,
      updated_by_user_id
    )
    values (
      ${input.householdId}::uuid,
      ${input.moduleKey},
      ${input.enabled},
      case when ${input.enabled} then now() else null end,
      case when ${input.enabled} then null else now() end,
      ${input.updatedByUserId}::uuid
    )
    on conflict (household_id, module_key) do nothing
    returning
      household_id,
      module_key,
      enabled,
      enabled_at,
      disabled_at,
      updated_by_user_id,
      version,
      created_at,
      updated_at`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapHouseholdModule(row) : null
}

export async function updateHouseholdModuleEnabled(
  tx: HouseholdsTx,
  input: {
    householdId: string
    moduleKey: ShippedHouseholdModuleKey
    enabled: boolean
    updatedByUserId: string
    expectedVersion: number
  }
): Promise<HouseholdModuleRow | null> {
  const rows = input.enabled
    ? await tx`
        update private.household_modules
        set
          enabled = true,
          enabled_at = now(),
          disabled_at = null,
          updated_by_user_id = ${input.updatedByUserId}::uuid
        where household_id = ${input.householdId}::uuid
          and module_key = ${input.moduleKey}
          and version = ${input.expectedVersion}
        returning
          household_id,
          module_key,
          enabled,
          enabled_at,
          disabled_at,
          updated_by_user_id,
          version,
          created_at,
          updated_at`
    : await tx`
        update private.household_modules
        set
          enabled = false,
          disabled_at = now(),
          updated_by_user_id = ${input.updatedByUserId}::uuid
        where household_id = ${input.householdId}::uuid
          and module_key = ${input.moduleKey}
          and version = ${input.expectedVersion}
        returning
          household_id,
          module_key,
          enabled,
          enabled_at,
          disabled_at,
          updated_by_user_id,
          version,
          created_at,
          updated_at`
  const row = rows[0] as Record<string, unknown> | undefined
  return row ? mapHouseholdModule(row) : null
}
