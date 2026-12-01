import type { JSONValue, Sql, TransactionSql } from 'postgres'

// The campaign tables' only SQL home (architecture rule R3). No tenant
// key on any campaign table; the coverage flow runs through withTenant in
// the service for the state and coverage triggers' session discipline.
// `CampaignsSql` is a re-exported `Sql` type so the service needs no
// `postgres` import (only SQL homes may name it).
export type CampaignsSql = Sql
export type CampaignsTx = TransactionSql
export type CampaignsSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export async function insertCampaign(
  sql: CampaignsSqlOrTx,
  {
    id,
    storeSourceId,
    sourceCampaignRef,
  }: { id: string; storeSourceId: string; sourceCampaignRef: string }
): Promise<void> {
  await sql`
    insert into app.campaigns (id, store_source_id, source_campaign_ref)
    values (${id}::uuid, ${storeSourceId}::uuid, ${sourceCampaignRef})`
}

export interface CampaignValidDuring {
  lower: string
  upper: string
}

export async function insertCampaignRevision(
  sql: CampaignsSqlOrTx,
  {
    id,
    campaignId,
    revisionNo,
    manifest,
    discoveredPages,
    discoveredTiles,
    title,
    validDuring,
  }: {
    id: string
    campaignId: string
    revisionNo: number
    manifest: unknown
    discoveredPages: number
    // The manifest's tile declaration (#814 W6): the completeness trigger
    // refuses a revision that has not declared one, so "every printed priced
    // tile is accounted" is a constraint against a declared number.
    discoveredTiles: number | null
    title?: string | null
    validDuring?: CampaignValidDuring | null
  }
): Promise<void> {
  const range =
    validDuring == null
      ? null
      : sql`daterange(${validDuring.lower}::date, ${validDuring.upper}::date, '[)')`
  await sql`
    insert into app.campaign_revisions
      (id, campaign_id, revision_no, manifest, coverage_state, discovered_pages, discovered_tiles, title, valid_during)
    values (
      ${id}::uuid,
      ${campaignId}::uuid,
      ${revisionNo}::int,
      ${sql.json(manifest as JSONValue)}::jsonb,
      'discovered'::app.campaign_revision_state,
      ${discoveredPages}::int,
      ${discoveredTiles ?? null}::int,
      ${title ?? null},
      ${range}
    )`
}

// The pin trigger rides this insert: the page's evidence is pinned for
// retention in the same statement (G4, plan Decided reading 9).
export async function insertCampaignPage(
  sql: CampaignsSqlOrTx,
  {
    id,
    revisionId,
    pageNo,
    evidenceSha256,
  }: { id: string; revisionId: string; pageNo: number; evidenceSha256: string }
): Promise<void> {
  await sql`
    insert into app.campaign_pages (id, campaign_revision_id, page_no, evidence_sha256)
    values (${id}::uuid, ${revisionId}::uuid, ${pageNo}::int, ${Buffer.from(evidenceSha256, 'hex')}::bytea)`
}

export async function insertSourceTile(
  sql: CampaignsSqlOrTx,
  row: {
    id: string
    revisionId: string
    pageId: string
    tileNo: number
    disposition?: string
    decisionId?: string
    decidedBy?: string
  }
): Promise<void> {
  await sql`
    insert into app.source_tiles (id, campaign_revision_id, page_id, tile_no, disposition, decision_id, decided_by)
    values (
      ${row.id}::uuid,
      ${row.revisionId}::uuid,
      ${row.pageId}::uuid,
      ${row.tileNo}::int,
      ${row.disposition ?? null}::app.disposition,
      ${row.decisionId ?? null}::uuid,
      ${row.decidedBy ?? null}::uuid
    )`
}

// The review surface: mutable only in disposition/decision_id/decided_by.
// The rejected-without-decision CHECK raises 23514.
export async function setTileDisposition(
  sql: CampaignsSqlOrTx,
  row: { tileId: string; disposition: string; decisionId?: string; decidedBy?: string }
): Promise<void> {
  await sql`
    update app.source_tiles
    set disposition = ${row.disposition}::app.disposition,
        decision_id = ${row.decisionId ?? null}::uuid,
        decided_by = ${row.decidedBy ?? null}::uuid
    where id = ${row.tileId}::uuid`
}

// The state and coverage triggers validate; false on zero rows (a stale
// expected version).
export async function setCoverageState(
  sql: CampaignsSqlOrTx,
  { revisionId, to, expectedVersion }: { revisionId: string; to: string; expectedVersion: number }
): Promise<boolean> {
  const rows = await sql`
    update app.campaign_revisions
    set coverage_state = ${to}::app.campaign_revision_state
    where id = ${revisionId}::uuid and version = ${expectedVersion}::int
    returning id`
  return rows.length === 1
}
