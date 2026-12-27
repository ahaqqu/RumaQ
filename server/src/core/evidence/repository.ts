import type { Sql, TransactionSql } from 'postgres'
import type { RetentionCandidate, RetentionOptions } from '../../platform/storage/port'

// The evidence tables' only SQL home (architecture rule R3). Evidence
// carries no tenant key, so no withTenant anywhere. `EvidenceSql` is a
// re-exported `Sql` type so the service and entrypoints need no `postgres`
// import (only SQL homes may name it); `EvidenceSqlOrTx` lets asset
// registration and lookup join a caller's transaction (e.g. the tile bind).
export type EvidenceSql = Sql
export type EvidenceSqlOrTx = Sql | TransactionSql

export interface EvidenceAsset {
  sha256Hex: string
  sizeBytes: number
  mimeType: string
  kind: string
  visibility: 'public' | 'private'
  sourceUrl: string | null
  attribution: string | null
  firstSeenAt: Date
  verifiedAt: Date
}

// The insert is deliberately one statement with on-conflict-do-nothing: the
// row is the verified claim (the service registers only after the adapter's
// read-back matched), so the same-content register is idempotent — null
// means the row already exists and the caller reads it back.
export async function insertAsset(
  sql: EvidenceSqlOrTx,
  asset: EvidenceAsset
): Promise<EvidenceAsset | null> {
  const rows = await sql`
    insert into app.evidence_assets
      (sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at)
    values (
      ${Buffer.from(asset.sha256Hex, 'hex')}::bytea,
      ${asset.sizeBytes}::bigint,
      ${asset.mimeType},
      ${asset.kind},
      ${asset.visibility},
      ${asset.sourceUrl},
      ${asset.attribution},
      ${asset.firstSeenAt}::timestamptz,
      ${asset.verifiedAt}::timestamptz
    )
    on conflict (sha256) do nothing
    returning sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at`
  return rowToAsset(rows[0])
}

export async function findAsset(
  sql: EvidenceSqlOrTx,
  sha256Hex: string
): Promise<EvidenceAsset | null> {
  const rows = await sql`
    select sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at
    from app.evidence_assets
    where sha256 = ${Buffer.from(sha256Hex, 'hex')}::bytea`
  return rowToAsset(rows[0])
}

export async function insertPin(
  sql: EvidenceSqlOrTx,
  { sha256Hex, ownerType, ownerId }: { sha256Hex: string; ownerType: string; ownerId: string }
): Promise<void> {
  await sql`
    insert into app.evidence_pins (sha256, owner_type, owner_id)
    values (
      ${Buffer.from(sha256Hex, 'hex')}::bytea,
      ${ownerType},
      ${ownerId}::uuid
    )
    on conflict do nothing`
}

export async function isPinned(sql: EvidenceSql, sha256Hex: string): Promise<boolean> {
  const rows = await sql`
    select exists (
      select 1 from app.evidence_pins p where p.sha256 = ${Buffer.from(sha256Hex, 'hex')}::bytea
    ) as pinned`
  return (rows[0] as { pinned: boolean } | undefined)?.pinned === true
}

// The retention selection (design §8 G4, plan Decided reading 2): private
// assets only (public evidence is the long-lived namespace), older than the
// grace cutoff, never pinned, oldest first, bounded by the batch limit.
export async function listRetentionCandidates(
  sql: EvidenceSql,
  { before, limit }: RetentionOptions
): Promise<RetentionCandidate[]> {
  const rows = await sql`
    select encode(a.sha256, 'hex') as sha256_hex, a.visibility
    from app.evidence_assets a
    where a.visibility = 'private'
      and a.verified_at < ${before}::timestamptz
      and not exists (select 1 from app.evidence_pins p where p.sha256 = a.sha256)
    order by a.verified_at asc
    limit ${limit}::int`
  return rows.map((row) => {
    const candidate = row as { sha256_hex: string; visibility: 'public' | 'private' }
    return { sha256Hex: candidate.sha256_hex, visibility: candidate.visibility }
  })
}

// The re-verify sweep's selection (R7's worker slice): every pinned asset,
// either visibility — pins, not visibility, spare an object from retention.
// distinct: one asset may carry many pins.
export async function listPinnedAssets(
  sql: EvidenceSql,
  { limit }: { limit: number }
): Promise<RetentionCandidate[]> {
  const rows = await sql`
    select distinct encode(a.sha256, 'hex') as sha256_hex, a.visibility
    from app.evidence_assets a
    where exists (select 1 from app.evidence_pins p where p.sha256 = a.sha256)
    limit ${limit}::int`
  return rows.map((row) => {
    const candidate = row as { sha256_hex: string; visibility: 'public' | 'private' }
    return { sha256Hex: candidate.sha256_hex, visibility: candidate.visibility }
  })
}

export interface EvidenceAssetIntegrityReport {
  assetCount: number
  invalidAssetCount: number
  brokenRefCount: number
}

// Read-only integrity verification for the V5 restore drill. Runs inside a
// READ ONLY transaction and checks content-addressed invariants on
// app.evidence_assets plus dangling sha256 references and logical owner
// references in app.evidence_pins (which carry no FK to their owners).
export async function verifyEvidenceAssetIntegrity(
  sql: EvidenceSql
): Promise<EvidenceAssetIntegrityReport> {
  return sql.begin('read only', async (tx) => {
    const [assetStats] = await tx`
      select
        count(*)::int as asset_count,
        count(*) filter (
          where sha256 is null
            or octet_length(sha256) <> 32
            or encode(sha256, 'hex') !~ '^[0-9a-f]{64}$'
            or size_bytes is null
            or size_bytes <= 0
            or mime_type is null
            or btrim(mime_type) = ''
            or mime_type not like '%/%'
            or kind is null
            or btrim(kind) = ''
            or (visibility = 'public' and (source_url is null or btrim(source_url) = ''))
        )::int as invalid_asset_count
      from app.evidence_assets`

    const [refStats] = await tx`
      select (
        (select count(*)
         from app.evidence_pins p
         where not exists (
           select 1 from app.evidence_assets a where a.sha256 = p.sha256
         )
         or (p.owner_type = 'campaign_page' and not exists (
           select 1 from app.campaign_pages cp where cp.id = p.owner_id
         ))
         or (p.owner_type = 'offer_version' and not exists (
           select 1 from app.offer_versions ov where ov.id = p.owner_id
         ))
         or (p.owner_type = 'product' and not exists (
           select 1 from app.products pr where pr.id = p.owner_id
         ))
         or (p.owner_type = 'raw_extraction' and not exists (
           select 1 from app.raw_extractions re where re.id = p.owner_id
         ))
         or (p.owner_type = 'source_tile' and not exists (
           select 1 from app.source_tiles st where st.id = p.owner_id
         ))
         or p.owner_type not in (
           'campaign_page', 'offer_version', 'product', 'raw_extraction', 'source_tile'
         ))
        + (select count(*)
           from app.campaign_pages cp
           where not exists (
             select 1 from app.evidence_assets a where a.sha256 = cp.evidence_sha256
           ))
        + (select count(*)
           from app.offer_version_evidence ove
           where not exists (
             select 1 from app.evidence_assets a where a.sha256 = ove.sha256
           ))
        + (select count(*)
           from app.products pr
           where pr.image_sha256 is not null
             and not exists (
               select 1 from app.evidence_assets a where a.sha256 = pr.image_sha256
             ))
        + (select count(*)
           from app.raw_extractions re
           where not exists (
             select 1 from app.evidence_assets a where a.sha256 = re.raw_response_sha256
           ))
        + (select count(*)
           from app.product_image_candidates pic
           where not exists (
             select 1 from app.evidence_assets a where a.sha256 = pic.sha256
           ))
        + (select count(*)
           from app.source_tiles st
           where st.tile_sha256 is not null
             and not exists (
               select 1 from app.evidence_assets a where a.sha256 = st.tile_sha256
             ))
      )::int as broken_ref_count`

    return {
      assetCount: Number(assetStats?.asset_count ?? 0),
      invalidAssetCount: Number(assetStats?.invalid_asset_count ?? 0),
      brokenRefCount: Number(refStats?.broken_ref_count ?? 0),
    }
  })
}

type AssetRow = {
  sha256: Uint8Array
  size_bytes: string | number
  mime_type: string
  kind: string
  visibility: 'public' | 'private'
  source_url: string | null
  attribution: string | null
  first_seen_at: Date
  verified_at: Date
}

function rowToAsset(row: unknown): EvidenceAsset | null {
  const asset = row as AssetRow | undefined
  if (asset === undefined) {
    return null
  }
  return {
    sha256Hex: Buffer.from(asset.sha256).toString('hex'),
    sizeBytes: Number(asset.size_bytes),
    mimeType: asset.mime_type,
    kind: asset.kind,
    visibility: asset.visibility,
    sourceUrl: asset.source_url,
    attribution: asset.attribution,
    firstSeenAt: new Date(asset.first_seen_at),
    verifiedAt: new Date(asset.verified_at),
  }
}
