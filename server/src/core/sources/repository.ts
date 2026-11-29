import type { Sql, TransactionSql } from 'postgres'

// The source registry's only SQL home (architecture rule R3). No tenant
// key on any registry table, but the state-change flows run through
// withTenant in the service: the state-events and audit triggers read the
// session GUCs. `SourcesSql` is a re-exported `Sql` type so the service
// needs no `postgres` import (only SQL homes may name it).
export type SourcesSql = Sql
export type SourcesTx = TransactionSql
export type SourcesSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

// The non-kernel vocabularies are text + CHECK in PostgreSQL (the
// household_members.role precedent); these types mirror the CHECKs.
export type SourceVisibility = 'public' | 'hidden'
export type SourceRunMode = 'disabled' | 'manual_only' | 'scheduled' | 'suspended'
export type CertificationState = 'uncertified' | 'certified' | 'recertification_required'

export interface SourceStateEventRow {
  storeSourceId: string
  seq: number
  changedColumn: string
  oldValue: string
  newValue: string
  actorUserId: string | null
  actorRole: string | null
  recordedAt: Date
}

export async function insertRetailer(
  sql: SourcesSqlOrTx,
  { id, slug, name }: { id: string; slug: string; name: string }
): Promise<void> {
  await sql`
    insert into app.retailers (id, slug, name)
    values (${id}::uuid, ${slug}, ${name})`
}

export async function insertRetailerRegion(
  sql: SourcesSqlOrTx,
  { id, retailerId, code, name }: { id: string; retailerId: string; code: string; name: string }
): Promise<void> {
  await sql`
    insert into app.retailer_regions (id, retailer_id, code, name)
    values (${id}::uuid, ${retailerId}::uuid, ${code}, ${name})`
}

export async function insertStoreSource(
  sql: SourcesSqlOrTx,
  row: {
    id: string
    retailerId: string
    regionId: string | null
    storeCode: string
    name: string
    pluginSlug: string
    runMode: SourceRunMode
    publicVisibility: SourceVisibility
    certificationState: CertificationState
  }
): Promise<void> {
  await sql`
    insert into app.store_sources
      (id, retailer_id, region_id, store_code, name, plugin_slug, run_mode, public_visibility, certification_state)
    values (
      ${row.id}::uuid,
      ${row.retailerId}::uuid,
      ${row.regionId}::uuid,
      ${row.storeCode},
      ${row.name},
      ${row.pluginSlug},
      ${row.runMode}::app.source_mode,
      ${row.publicVisibility},
      ${row.certificationState}
    )`
}

export interface StoreSourceState {
  id: string
  runMode: SourceRunMode
  publicVisibility: SourceVisibility
  certificationState: CertificationState
  version: number
}

export async function getStoreSource(
  sql: SourcesSqlOrTx,
  id: string
): Promise<StoreSourceState | null> {
  const rows = await sql`
    select id, run_mode, public_visibility, certification_state, version
    from app.store_sources
    where id = ${id}::uuid`
  const row = rows[0] as
    | {
        id: string
        run_mode: SourceRunMode
        public_visibility: SourceVisibility
        certification_state: CertificationState
        version: number
      }
    | undefined
  if (row === undefined) {
    return null
  }
  return {
    id: row.id,
    runMode: row.run_mode,
    publicVisibility: row.public_visibility,
    certificationState: row.certification_state,
    version: Number(row.version),
  }
}

// The update rides the guard trigger (the version bump) and the
// state-events trigger (the ledger row, which requires the session actor —
// withTenant has set it). False on zero rows: a stale expected version.
export async function updateStoreSourceVisibility(
  tx: SourcesSqlOrTx,
  {
    storeSourceId,
    to,
    expectedVersion,
  }: { storeSourceId: string; to: SourceVisibility; expectedVersion: number }
): Promise<boolean> {
  const rows = await tx`
    update app.store_sources
    set public_visibility = ${to}
    where id = ${storeSourceId}::uuid and version = ${expectedVersion}::int
    returning id`
  return rows.length === 1
}

export async function updateStoreSourceRunMode(
  tx: SourcesSqlOrTx,
  {
    storeSourceId,
    to,
    expectedVersion,
  }: { storeSourceId: string; to: SourceRunMode; expectedVersion: number }
): Promise<boolean> {
  const rows = await tx`
    update app.store_sources
    set run_mode = ${to}::app.source_mode
    where id = ${storeSourceId}::uuid and version = ${expectedVersion}::int
    returning id`
  return rows.length === 1
}

export async function listSourceStateEvents(
  sql: SourcesSqlOrTx,
  storeSourceId: string
): Promise<SourceStateEventRow[]> {
  const rows = await sql`
    select store_source_id, seq, changed_column, old_value, new_value, actor_user_id, actor_role, recorded_at
    from app.source_state_events
    where store_source_id = ${storeSourceId}::uuid
    order by seq asc`
  return rows.map((row) => {
    const r = row as {
      store_source_id: string
      seq: number
      changed_column: string
      old_value: string
      new_value: string
      actor_user_id: string | null
      actor_role: string | null
      recorded_at: Date
    }
    return {
      storeSourceId: r.store_source_id,
      seq: Number(r.seq),
      changedColumn: r.changed_column,
      oldValue: r.old_value,
      newValue: r.new_value,
      actorUserId: r.actor_user_id,
      actorRole: r.actor_role,
      recordedAt: new Date(r.recorded_at),
    }
  })
}
