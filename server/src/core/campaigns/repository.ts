import postgres, { type Sql, type TransactionSql } from 'postgres'
import type { CampaignRevisionState } from '../../contract'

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

export interface CampaignRevisionRow {
  id: string
  campaignId: string
  revisionNo: number
  coverageState: CampaignRevisionState
  discoveredPages: number
  discoveredTiles: number | null
  title: string | null
  version: number
}

function mapCampaignRevisionRow(row: {
  id: string
  campaign_id: string
  revision_no: number
  coverage_state: CampaignRevisionState
  discovered_pages: number
  discovered_tiles: number | null
  title: string | null
  version: number
}): CampaignRevisionRow {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    revisionNo: Number(row.revision_no),
    coverageState: row.coverage_state,
    discoveredPages: Number(row.discovered_pages),
    discoveredTiles: row.discovered_tiles === null ? null : Number(row.discovered_tiles),
    title: row.title,
    version: Number(row.version),
  }
}

export async function acquireCampaignRevisionLock(
  tx: CampaignsTx,
  { storeSourceId, sourceCampaignRef }: { storeSourceId: string; sourceCampaignRef: string }
): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtext(${storeSourceId}), hashtext(${sourceCampaignRef}))`
}

export async function findOrCreateCampaign(
  tx: CampaignsTx,
  {
    id,
    storeSourceId,
    sourceCampaignRef,
  }: { id: string; storeSourceId: string; sourceCampaignRef: string }
): Promise<string> {
  const existing = await tx`
    select id from app.campaigns
    where store_source_id = ${storeSourceId}::uuid
      and source_campaign_ref = ${sourceCampaignRef}`
  if (existing.length > 0) {
    return String((existing[0] as { id: string }).id)
  }
  const inserted = await tx`
    insert into app.campaigns (id, store_source_id, source_campaign_ref)
    values (${id}::uuid, ${storeSourceId}::uuid, ${sourceCampaignRef})
    on conflict (store_source_id, source_campaign_ref) do nothing
    returning id`
  if (inserted.length > 0) {
    return String((inserted[0] as { id: string }).id)
  }
  const raced = await tx`
    select id from app.campaigns
    where store_source_id = ${storeSourceId}::uuid
      and source_campaign_ref = ${sourceCampaignRef}`
  if (raced.length === 0) {
    throw new Error(
      `campaign for (${storeSourceId}, ${sourceCampaignRef}) was not found after conflict`
    )
  }
  return String((raced[0] as { id: string }).id)
}

export async function nextCampaignRevisionNo(tx: CampaignsTx, campaignId: string): Promise<number> {
  const rows = await tx`
    select coalesce(max(revision_no), 0)::int + 1 as next_no
    from app.campaign_revisions
    where campaign_id = ${campaignId}::uuid`
  return Number((rows[0] as { next_no: number }).next_no)
}

export async function getCampaignRevision(
  sql: CampaignsSqlOrTx,
  revisionId: string
): Promise<CampaignRevisionRow | null> {
  const rows = await sql`
    select id, campaign_id, revision_no, coverage_state, discovered_pages, discovered_tiles, title, version
    from app.campaign_revisions
    where id = ${revisionId}::uuid`
  const row = rows[0] as Parameters<typeof mapCampaignRevisionRow>[0] | undefined
  return row === undefined ? null : mapCampaignRevisionRow(row)
}

export interface CampaignRevisionDetail {
  revisionId: string
  campaignId: string
  storeSourceId: string
  sourceCampaignRef: string
  revisionNo: number
  title: string | null
  coverageState: CampaignRevisionState
  discoveredPages: number
  discoveredTiles: number | null
  validDuring: CampaignValidDuring | null
  manifest: Record<string, unknown>
  version: number
  pages: Array<{
    pageId: string
    pageNo: number
    sha256Hex: string
    mimeType: string
    sizeBytes: number
  }>
}

export async function getCampaignRevisionDetail(
  sql: CampaignsSqlOrTx,
  revisionId: string
): Promise<CampaignRevisionDetail | null> {
  const rows = await sql`
    select
      cr.id,
      cr.campaign_id,
      c.store_source_id,
      c.source_campaign_ref,
      cr.revision_no,
      cr.title,
      cr.coverage_state,
      cr.discovered_pages,
      cr.discovered_tiles,
      lower(cr.valid_during)::text as valid_from,
      upper(cr.valid_during)::text as valid_until,
      cr.manifest,
      cr.version
    from app.campaign_revisions cr
    join app.campaigns c on c.id = cr.campaign_id
    where cr.id = ${revisionId}::uuid`
  const r = rows[0] as
    | {
        id: string
        campaign_id: string
        store_source_id: string
        source_campaign_ref: string
        revision_no: number
        title: string | null
        coverage_state: CampaignRevisionState
        discovered_pages: number
        discovered_tiles: number | null
        valid_from: string | null
        valid_until: string | null
        manifest: unknown
        version: number
      }
    | undefined
  if (r === undefined) return null

  const pageRows = await sql`
    select
      cp.id as page_id,
      cp.page_no,
      encode(cp.evidence_sha256, 'hex') as sha256_hex,
      ea.mime_type,
      ea.size_bytes
    from app.campaign_pages cp
    join app.evidence_assets ea on ea.sha256 = cp.evidence_sha256
    where cp.campaign_revision_id = ${revisionId}::uuid
    order by cp.page_no asc`

  const parsedManifest =
    typeof r.manifest === 'string'
      ? (JSON.parse(r.manifest) as Record<string, unknown>)
      : ((r.manifest ?? {}) as Record<string, unknown>)

  return {
    revisionId: r.id,
    campaignId: r.campaign_id,
    storeSourceId: r.store_source_id,
    sourceCampaignRef: r.source_campaign_ref,
    revisionNo: Number(r.revision_no),
    title: r.title,
    coverageState: r.coverage_state,
    discoveredPages: Number(r.discovered_pages),
    discoveredTiles: r.discovered_tiles === null ? null : Number(r.discovered_tiles),
    validDuring:
      r.valid_from !== null && r.valid_until !== null
        ? { lower: r.valid_from, upper: r.valid_until }
        : null,
    manifest: parsedManifest,
    version: Number(r.version),
    pages: pageRows.map((raw) => {
      const p = raw as {
        page_id: string
        page_no: number
        sha256_hex: string
        mime_type: string
        size_bytes: string | number
      }
      return {
        pageId: p.page_id,
        pageNo: Number(p.page_no),
        sha256Hex: p.sha256_hex,
        mimeType: p.mime_type,
        sizeBytes: Number(p.size_bytes),
      }
    }),
  }
}

export async function lockCampaignRevision(
  tx: CampaignsTx,
  revisionId: string
): Promise<CampaignRevisionRow | null> {
  const rows = await tx`
    select id, campaign_id, revision_no, coverage_state, discovered_pages, discovered_tiles, title, version
    from app.campaign_revisions
    where id = ${revisionId}::uuid
    for update`
  const row = rows[0] as Parameters<typeof mapCampaignRevisionRow>[0] | undefined
  return row === undefined ? null : mapCampaignRevisionRow(row)
}

export interface CampaignPageRecord {
  id: string
  revisionId: string
  pageNo: number
  evidenceSha256Hex: string
  sizeBytes: number
  mimeType: string
}

export async function findCampaignPage(
  sql: CampaignsSqlOrTx,
  { revisionId, pageNo }: { revisionId: string; pageNo: number }
): Promise<CampaignPageRecord | null> {
  const rows = await sql`
    select
      cp.id,
      cp.campaign_revision_id,
      cp.page_no,
      encode(cp.evidence_sha256, 'hex') as evidence_sha256_hex,
      ea.size_bytes,
      ea.mime_type
    from app.campaign_pages cp
    join app.evidence_assets ea on ea.sha256 = cp.evidence_sha256
    where cp.campaign_revision_id = ${revisionId}::uuid
      and cp.page_no = ${pageNo}::int`
  const row = rows[0] as
    | {
        id: string
        campaign_revision_id: string
        page_no: number
        evidence_sha256_hex: string
        size_bytes: string | number
        mime_type: string
      }
    | undefined
  if (row === undefined) {
    return null
  }
  return {
    id: row.id,
    revisionId: row.campaign_revision_id,
    pageNo: Number(row.page_no),
    evidenceSha256Hex: row.evidence_sha256_hex,
    sizeBytes: Number(row.size_bytes),
    mimeType: row.mime_type,
  }
}

export async function countCampaignPages(
  sql: CampaignsSqlOrTx,
  revisionId: string
): Promise<number> {
  const rows = await sql`
    select count(*)::int as count
    from app.campaign_pages
    where campaign_revision_id = ${revisionId}::uuid`
  return Number((rows[0] as { count: number }).count)
}

export async function setDiscoveredTiles(
  tx: CampaignsTx,
  {
    revisionId,
    discoveredTiles,
    expectedVersion,
  }: { revisionId: string; discoveredTiles: number; expectedVersion: number }
): Promise<CampaignRevisionRow | null> {
  const rows = await tx`
    update app.campaign_revisions
    set discovered_tiles = ${discoveredTiles}::int
    where id = ${revisionId}::uuid and version = ${expectedVersion}::int
    returning id, campaign_id, revision_no, coverage_state, discovered_pages, discovered_tiles, title, version`
  const row = rows[0] as Parameters<typeof mapCampaignRevisionRow>[0] | undefined
  return row === undefined ? null : mapCampaignRevisionRow(row)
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
      ${sql.json(manifest as postgres.JSONValue)}::jsonb,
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
    reasonCode?: string | null
    evidenceBbox?: number[] | null
  }
): Promise<void> {
  await sql`
    insert into app.source_tiles
      (id, campaign_revision_id, page_id, tile_no, disposition, decision_id, decided_by, reason_code, evidence_bbox)
    values (
      ${row.id}::uuid,
      ${row.revisionId}::uuid,
      ${row.pageId}::uuid,
      ${row.tileNo}::int,
      ${row.disposition ?? null}::app.disposition,
      ${row.decisionId ?? null}::uuid,
      ${row.decidedBy ?? null}::uuid,
      ${row.reasonCode ?? null},
      ${row.evidenceBbox ?? null}::real[]
    )`
}

export interface SourceTileDetail {
  id: string
  campaignRevisionId: string
  pageId: string
  tileNo: number
  disposition: string | null
  reasonCode: string | null
  evidenceBbox: number[] | null
  decisionId: string | null
  decidedBy: string | null
}

export async function findSourceTileById(
  sql: CampaignsSqlOrTx,
  tileId: string
): Promise<SourceTileDetail | null> {
  const rows = await sql`
    select id, campaign_revision_id, page_id, tile_no, disposition::text as disposition,
           reason_code, evidence_bbox, decision_id, decided_by
    from app.source_tiles
    where id = ${tileId}::uuid`
  const r = rows[0] as
    | {
        id: string
        campaign_revision_id: string
        page_id: string
        tile_no: number
        disposition: string | null
        reason_code: string | null
        evidence_bbox: number[] | null
        decision_id: string | null
        decided_by: string | null
      }
    | undefined
  if (!r) return null
  return {
    id: r.id,
    campaignRevisionId: r.campaign_revision_id,
    pageId: r.page_id,
    tileNo: Number(r.tile_no),
    disposition: r.disposition,
    reasonCode: r.reason_code,
    evidenceBbox: Array.isArray(r.evidence_bbox) ? r.evidence_bbox.map(Number) : null,
    decisionId: r.decision_id,
    decidedBy: r.decided_by,
  }
}

export interface SourceTileBindingDetail extends SourceTileDetail {
  tileSha256Hex: string | null
}

// The tile upload route's lineage lookup: a page + tileNo resolves the
// source tile and its current evidence binding (null while unbound).
export async function findSourceTileByPageAndTileNo(
  sql: CampaignsSqlOrTx,
  { pageId, tileNo }: { pageId: string; tileNo: number }
): Promise<SourceTileBindingDetail | null> {
  const rows = await sql`
    select id, campaign_revision_id, page_id, tile_no, disposition::text as disposition,
           reason_code, evidence_bbox, decision_id, decided_by,
           encode(tile_sha256, 'hex') as tile_sha256_hex
    from app.source_tiles
    where page_id = ${pageId}::uuid
      and tile_no = ${tileNo}::int`
  const r = rows[0] as
    | {
        id: string
        campaign_revision_id: string
        page_id: string
        tile_no: number
        disposition: string | null
        reason_code: string | null
        evidence_bbox: number[] | null
        decision_id: string | null
        decided_by: string | null
        tile_sha256_hex: string | null
      }
    | undefined
  if (!r) return null
  return {
    id: r.id,
    campaignRevisionId: r.campaign_revision_id,
    pageId: r.page_id,
    tileNo: Number(r.tile_no),
    disposition: r.disposition,
    reasonCode: r.reason_code,
    evidenceBbox: Array.isArray(r.evidence_bbox) ? r.evidence_bbox.map(Number) : null,
    decisionId: r.decision_id,
    decidedBy: r.decided_by,
    tileSha256Hex: r.tile_sha256_hex,
  }
}

// Binds a verified evidence tile to its source tile. The pin trigger
// (source_tiles_pin_tile_evidence) claims the asset for retention in the
// same statement; the historical pin of a replaced crop stays.
export async function bindSourceTileTileSha(
  sql: CampaignsSqlOrTx,
  { tileId, sha256Hex }: { tileId: string; sha256Hex: string }
): Promise<boolean> {
  const rows = await sql`
    update app.source_tiles
    set tile_sha256 = ${Buffer.from(sha256Hex, 'hex')}::bytea
    where id = ${tileId}::uuid
    returning id`
  return rows.length === 1
}

export async function updateSourceTileReview(
  tx: CampaignsSqlOrTx,
  row: {
    tileId: string
    disposition: 'accepted' | 'rejected' | 'blocker' | 'quarantined'
    reasonCode: string | null
    decisionId: string
    decidedBy: string
    evidenceBbox?: number[] | null
    clearEvidenceBbox?: boolean
  }
): Promise<boolean> {
  const updateBbox = row.clearEvidenceBbox === true || row.evidenceBbox !== undefined
  const nextBbox = row.clearEvidenceBbox === true ? null : (row.evidenceBbox ?? null)
  const rows = await tx`
    update app.source_tiles
    set disposition = ${row.disposition}::app.disposition,
        reason_code = ${row.reasonCode},
        decision_id = ${row.decisionId}::uuid,
        decided_by = ${row.decidedBy}::uuid,
        evidence_bbox = case when ${updateBbox} then ${nextBbox}::real[] else evidence_bbox end,
        tile_sha256 = case when ${updateBbox} then null else tile_sha256 end
    where id = ${row.tileId}::uuid
    returning id`
  return rows.length === 1
}

export async function restoreSourceTileReview(
  tx: CampaignsSqlOrTx,
  row: {
    tileId: string
    disposition: 'accepted' | 'rejected' | 'blocker' | 'quarantined' | null
    reasonCode: string | null
  }
): Promise<boolean> {
  const rows = await tx`
    update app.source_tiles
    set disposition = ${row.disposition}::app.disposition,
        reason_code = ${row.reasonCode},
        decision_id = null,
        decided_by = null
    where id = ${row.tileId}::uuid
    returning id`
  return rows.length === 1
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

// The state and coverage triggers validate; null on zero rows (a stale
// expected version or missing revision).
export async function updateCoverageState(
  sql: CampaignsSqlOrTx,
  {
    revisionId,
    to,
    expectedVersion,
  }: { revisionId: string; to: CampaignRevisionState; expectedVersion: number }
): Promise<CampaignRevisionRow | null> {
  const rows = await sql`
    update app.campaign_revisions
    set coverage_state = ${to}::app.campaign_revision_state
    where id = ${revisionId}::uuid and version = ${expectedVersion}::int
    returning id, campaign_id, revision_no, coverage_state, discovered_pages, discovered_tiles, title, version`
  const row = rows[0] as Parameters<typeof mapCampaignRevisionRow>[0] | undefined
  return row === undefined ? null : mapCampaignRevisionRow(row)
}

export async function setCoverageState(
  sql: CampaignsSqlOrTx,
  {
    revisionId,
    to,
    expectedVersion,
  }: { revisionId: string; to: CampaignRevisionState; expectedVersion: number }
): Promise<boolean> {
  return (await updateCoverageState(sql, { revisionId, to, expectedVersion })) !== null
}

export interface SourceRevisionSummary {
  revisionId: string
  revisionNo: number
  sourceCampaignRef: string
  coverageState: 'capturing' | 'complete'
  discoveredPages: number
  extractedPageNos: number[]
  discoveredTiles: number | null
  pageSha256Hexes: string[]
  createdAt: Date
}

// Returns the latest non-failed revision (capturing | complete) per
// sourceCampaignRef for the store plus any open capturing revisions created
// in the last 14 days (deduped cleanly via SQL union).
export async function listSourceRevisionSummaries(
  sql: CampaignsSqlOrTx,
  storeSourceId: string
): Promise<SourceRevisionSummary[]> {
  const revisionRows = await sql`
    with latest_per_campaign as (
      select distinct on (c.id)
        cr.id as revision_id,
        cr.revision_no,
        c.source_campaign_ref,
        cr.coverage_state,
        cr.discovered_pages,
        cr.discovered_tiles,
        cr.created_at
      from app.campaign_revisions cr
      join app.campaigns c on c.id = cr.campaign_id
      where c.store_source_id = ${storeSourceId}::uuid
        and cr.coverage_state in ('capturing', 'complete')
      order by c.id, cr.revision_no desc
    ),
    recent_capturing as (
      select
        cr.id as revision_id,
        cr.revision_no,
        c.source_campaign_ref,
        cr.coverage_state,
        cr.discovered_pages,
        cr.discovered_tiles,
        cr.created_at
      from app.campaign_revisions cr
      join app.campaigns c on c.id = cr.campaign_id
      where c.store_source_id = ${storeSourceId}::uuid
        and cr.coverage_state = 'capturing'
        and cr.created_at >= now() - interval '14 days'
    )
    select revision_id, revision_no, source_campaign_ref, coverage_state,
           discovered_pages, discovered_tiles, created_at
    from latest_per_campaign
    union
    select revision_id, revision_no, source_campaign_ref, coverage_state,
           discovered_pages, discovered_tiles, created_at
    from recent_capturing
    order by created_at desc, source_campaign_ref asc, revision_no desc`

  if (revisionRows.length === 0) return []

  const revisionIds = revisionRows.map((row) =>
    String((row as { revision_id: string }).revision_id)
  )

  const [pageRows, extractedRows] = await Promise.all([
    sql`
      select
        cp.campaign_revision_id,
        encode(cp.evidence_sha256, 'hex') as sha256_hex
      from app.campaign_pages cp
      where cp.campaign_revision_id = any(${revisionIds}::uuid[])
      order by cp.campaign_revision_id asc, cp.page_no asc`,
    sql`
      select distinct
        re.revision_id,
        cp.page_no
      from app.raw_extractions re
      join app.campaign_pages cp on cp.id = re.campaign_page_id
      where re.revision_id = any(${revisionIds}::uuid[])
        and re.parse_status = 'parsed'
      order by re.revision_id asc, cp.page_no asc`,
  ])

  const pagesByRevision = new Map<string, string[]>()
  for (const raw of pageRows) {
    const r = raw as { campaign_revision_id: string; sha256_hex: string }
    const list = pagesByRevision.get(r.campaign_revision_id) ?? []
    list.push(r.sha256_hex)
    pagesByRevision.set(r.campaign_revision_id, list)
  }

  const extractedByRevision = new Map<string, number[]>()
  for (const raw of extractedRows) {
    const r = raw as { revision_id: string; page_no: number }
    const list = extractedByRevision.get(r.revision_id) ?? []
    list.push(Number(r.page_no))
    extractedByRevision.set(r.revision_id, list)
  }

  return revisionRows.map((raw) => {
    const r = raw as {
      revision_id: string
      revision_no: number
      source_campaign_ref: string
      coverage_state: 'capturing' | 'complete'
      discovered_pages: number
      discovered_tiles: number | null
      created_at: Date
    }
    return {
      revisionId: r.revision_id,
      revisionNo: Number(r.revision_no),
      sourceCampaignRef: r.source_campaign_ref,
      coverageState: r.coverage_state,
      discoveredPages: Number(r.discovered_pages),
      extractedPageNos: extractedByRevision.get(r.revision_id) ?? [],
      discoveredTiles: r.discovered_tiles === null ? null : Number(r.discovered_tiles),
      pageSha256Hexes: pagesByRevision.get(r.revision_id) ?? [],
      createdAt: new Date(r.created_at),
    }
  })
}
