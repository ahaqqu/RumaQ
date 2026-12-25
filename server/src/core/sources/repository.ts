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

export interface StoreSourceRecord {
  id: string
  storeCode: string
  name: string
  pluginSlug: string
  retailerId: string
  retailerSlug: string
  retailerName: string
  regionId: string | null
  regionCode: string | null
  regionName: string | null
  runMode: SourceRunMode
  publicVisibility: SourceVisibility
  certificationState: CertificationState
  version: number
  createdAt: Date
}

export interface StoreCertificationRecord {
  id: string
  storeSourceId: string
  certifiedBy: string
  scope: string
  createdAt: Date
}

export interface StoreSourceWithCertificationRecord extends StoreSourceRecord {
  latestCertification: StoreCertificationRecord | null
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

// Acquires a row-level FOR UPDATE lock before checking certification_state,
// expectedVersion, or recording before-state in audit_events so READ COMMITTED
// EvalPlanQual cannot replay an UPDATE against stale pre-lock snapshots.
export async function lockStoreSource(tx: SourcesTx, id: string): Promise<StoreSourceState | null> {
  const rows = await tx`
    select id, run_mode, public_visibility, certification_state, version
    from app.store_sources
    where id = ${id}::uuid
    for update`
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

export async function findStoreSourceByCode(
  sql: SourcesSqlOrTx,
  storeCode: string
): Promise<StoreSourceRecord | null> {
  const rows = await sql`
    select
      ss.id,
      ss.store_code,
      ss.name,
      ss.plugin_slug,
      ss.retailer_id,
      r.slug as retailer_slug,
      r.name as retailer_name,
      ss.region_id,
      rr.code as region_code,
      rr.name as region_name,
      ss.run_mode,
      ss.public_visibility,
      ss.certification_state,
      ss.version,
      ss.created_at
    from app.store_sources ss
    join app.retailers r on r.id = ss.retailer_id
    left join app.retailer_regions rr on rr.id = ss.region_id
    where ss.store_code = ${storeCode}`
  const row = rows[0] as
    | {
        id: string
        store_code: string
        name: string
        plugin_slug: string
        retailer_id: string
        retailer_slug: string
        retailer_name: string
        region_id: string | null
        region_code: string | null
        region_name: string | null
        run_mode: SourceRunMode
        public_visibility: SourceVisibility
        certification_state: CertificationState
        version: number
        created_at: Date
      }
    | undefined
  if (row === undefined) {
    return null
  }
  return {
    id: row.id,
    storeCode: row.store_code,
    name: row.name,
    pluginSlug: row.plugin_slug,
    retailerId: row.retailer_id,
    retailerSlug: row.retailer_slug,
    retailerName: row.retailer_name,
    regionId: row.region_id,
    regionCode: row.region_code,
    regionName: row.region_name,
    runMode: row.run_mode,
    publicVisibility: row.public_visibility,
    certificationState: row.certification_state,
    version: Number(row.version),
    createdAt: new Date(row.created_at),
  }
}

// The update rides the guard trigger (the version bump) and the
// state-events trigger (the ledger row, which requires the session actor —
// withTenant has set it). False on zero rows: a stale expected version.
export async function listStoreSources(
  sql: SourcesSqlOrTx
): Promise<StoreSourceWithCertificationRecord[]> {
  const rows = await sql`
    select
      ss.id,
      ss.store_code,
      ss.name,
      ss.plugin_slug,
      ss.retailer_id,
      r.slug as retailer_slug,
      r.name as retailer_name,
      ss.region_id,
      rr.code as region_code,
      rr.name as region_name,
      ss.run_mode,
      ss.public_visibility,
      ss.certification_state,
      ss.version,
      ss.created_at,
      lc.id as cert_id,
      lc.store_source_id as cert_store_source_id,
      lc.certified_by as cert_certified_by,
      lc.scope as cert_scope,
      lc.created_at as cert_created_at
    from app.store_sources ss
    join app.retailers r on r.id = ss.retailer_id
    left join app.retailer_regions rr on rr.id = ss.region_id
    left join lateral (
      select sc.id, sc.store_source_id, sc.certified_by, sc.scope, sc.created_at
      from app.store_certifications sc
      where sc.store_source_id = ss.id
      order by sc.created_at desc, sc.id desc
      limit 1
    ) lc on true
    order by ss.store_code asc`
  return rows.map((raw) => {
    const row = raw as {
      id: string
      store_code: string
      name: string
      plugin_slug: string
      retailer_id: string
      retailer_slug: string
      retailer_name: string
      region_id: string | null
      region_code: string | null
      region_name: string | null
      run_mode: SourceRunMode
      public_visibility: SourceVisibility
      certification_state: CertificationState
      version: number
      created_at: Date
      cert_id: string | null
      cert_store_source_id: string | null
      cert_certified_by: string | null
      cert_scope: string | null
      cert_created_at: Date | null
    }
    return {
      id: row.id,
      storeCode: row.store_code,
      name: row.name,
      pluginSlug: row.plugin_slug,
      retailerId: row.retailer_id,
      retailerSlug: row.retailer_slug,
      retailerName: row.retailer_name,
      regionId: row.region_id,
      regionCode: row.region_code,
      regionName: row.region_name,
      runMode: row.run_mode,
      publicVisibility: row.public_visibility,
      certificationState: row.certification_state,
      version: Number(row.version),
      createdAt: new Date(row.created_at),
      latestCertification:
        row.cert_id !== null &&
        row.cert_store_source_id !== null &&
        row.cert_certified_by !== null &&
        row.cert_scope !== null &&
        row.cert_created_at !== null
          ? {
              id: row.cert_id,
              storeSourceId: row.cert_store_source_id,
              certifiedBy: row.cert_certified_by,
              scope: row.cert_scope,
              createdAt: new Date(row.cert_created_at),
            }
          : null,
    }
  })
}

export async function insertStoreCertification(
  tx: SourcesSqlOrTx,
  row: {
    id: string
    storeSourceId: string
    certifiedBy: string
    scope: string
  }
): Promise<StoreCertificationRecord> {
  const rows = await tx`
    insert into app.store_certifications (id, store_source_id, certified_by, scope)
    values (
      ${row.id}::uuid,
      ${row.storeSourceId}::uuid,
      ${row.certifiedBy}::uuid,
      ${row.scope}
    )
    returning id, store_source_id, certified_by, scope, created_at`
  const r = rows[0] as {
    id: string
    store_source_id: string
    certified_by: string
    scope: string
    created_at: Date
  }
  return {
    id: r.id,
    storeSourceId: r.store_source_id,
    certifiedBy: r.certified_by,
    scope: r.scope,
    createdAt: new Date(r.created_at),
  }
}

export async function updateStoreSourceCertificationState(
  tx: SourcesSqlOrTx,
  {
    storeSourceId,
    to,
    expectedVersion,
  }: { storeSourceId: string; to: CertificationState; expectedVersion: number }
): Promise<number | null> {
  const rows = await tx`
    update app.store_sources
    set certification_state = ${to}
    where id = ${storeSourceId}::uuid and version = ${expectedVersion}::int
    returning version`
  const row = rows[0] as { version: number } | undefined
  return row === undefined ? null : Number(row.version)
}

export async function updateStoreSourceVisibility(
  tx: SourcesSqlOrTx,
  {
    storeSourceId,
    to,
    expectedVersion,
  }: { storeSourceId: string; to: SourceVisibility; expectedVersion: number }
): Promise<number | null> {
  const rows = await tx`
    update app.store_sources
    set public_visibility = ${to}
    where id = ${storeSourceId}::uuid and version = ${expectedVersion}::int
    returning version`
  const row = rows[0] as { version: number } | undefined
  return row === undefined ? null : Number(row.version)
}

export async function updateStoreSourceRunMode(
  tx: SourcesSqlOrTx,
  {
    storeSourceId,
    to,
    expectedVersion,
  }: { storeSourceId: string; to: SourceRunMode; expectedVersion: number }
): Promise<number | null> {
  const rows = await tx`
    update app.store_sources
    set run_mode = ${to}::app.source_mode
    where id = ${storeSourceId}::uuid and version = ${expectedVersion}::int
    returning version`
  const row = rows[0] as { version: number } | undefined
  return row === undefined ? null : Number(row.version)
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
