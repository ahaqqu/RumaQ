import type { Sql } from 'postgres'
import type { RetentionCandidate, RetentionOptions } from '../../platform/storage/port'

// The evidence tables' only SQL home (architecture rule R3). Evidence
// carries no tenant key, so no withTenant anywhere. `EvidenceSql` is a
// re-exported `Sql` type so the service and entrypoints need no `postgres`
// import (only SQL homes may name it).
export type EvidenceSql = Sql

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
  sql: EvidenceSql,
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
  sql: EvidenceSql,
  sha256Hex: string
): Promise<EvidenceAsset | null> {
  const rows = await sql`
    select sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at
    from app.evidence_assets
    where sha256 = ${Buffer.from(sha256Hex, 'hex')}::bytea`
  return rowToAsset(rows[0])
}

export async function insertPin(
  sql: EvidenceSql,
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
