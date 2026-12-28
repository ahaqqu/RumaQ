import type { Sql, TransactionSql } from 'postgres'
import type { CanonicalSizeUnit, HardBlockReason } from '../../domain'

// The matching tables' only SQL home (architecture rule R3).
export type MatchingSql = Sql
export type MatchingTx = TransactionSql
export type MatchingSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export interface ProductCandidateRow {
  productId: string
  name: string
  brand: string | null
  normalizedName: string
  normalizedBrand: string
  sizeLabel: string | null
  sizeValue: number | null
  sizeUnit: CanonicalSizeUnit | null
  packCount: number
  packLabel: string | null
  form: string | null
  variant: string | null
  approved: boolean
  trgmSimilarity: number
  aliasSimilarity: number | null
  exactAliasMatch: boolean
}

export interface ProductAliasRow {
  id: string
  productId: string
  retailerId: string | null
  rawAlias: string
  normalizedAlias: string
  sizeValue: number | null
  sizeUnit: CanonicalSizeUnit | null
  packCount: number
  form: string | null
  variant: string | null
  approvedBy: string
  approvedAt: Date
  decisionId: string | null
  revokedAt: Date | null
  revokedBy: string | null
  createdAt: Date
}

export type IdentityMatchStage = 'raw_ocr' | 'canonicalized'

export interface IdentityMatchCandidateRow {
  id: string
  extractionItemId: string
  candidateProductId: string
  matchStage: IdentityMatchStage
  rank: number
  trgmSimilarity: number
  aliasSimilarity: number | null
  blockingPassed: boolean
  blockingReasons: HardBlockReason[]
  createdAt: Date
}

function mapCandidateRow(
  row: {
    id: string
    name: string
    brand: string | null
    normalized_name: string
    normalized_brand: string
    size_label: string | null
    size_value: string | number | null
    size_unit: CanonicalSizeUnit | null
    pack_count: number
    pack_label: string | null
    form: string | null
    variant: string | null
    approved_by: string | null
    trgm_similarity: number
    alias_similarity: number | null
  },
  exactAliasMatch: boolean
): ProductCandidateRow {
  return {
    productId: row.id,
    name: row.name,
    brand: row.brand,
    normalizedName: row.normalized_name,
    normalizedBrand: row.normalized_brand,
    sizeLabel: row.size_label,
    sizeValue: row.size_value === null ? null : Number(row.size_value),
    sizeUnit: row.size_unit,
    packCount: Number(row.pack_count),
    packLabel: row.pack_label,
    form: row.form,
    variant: row.variant,
    approved: row.approved_by !== null,
    trgmSimilarity: Number(row.trgm_similarity),
    aliasSimilarity: row.alias_similarity === null ? null : Number(row.alias_similarity),
    exactAliasMatch,
  }
}

function mapAliasRow(row: unknown): ProductAliasRow {
  const r = row as {
    id: string
    product_id: string
    retailer_id: string | null
    raw_alias: string
    normalized_alias: string
    size_value: string | number | null
    size_unit: CanonicalSizeUnit | null
    pack_count: number
    form: string | null
    variant: string | null
    approved_by: string
    approved_at: Date
    decision_id: string | null
    revoked_at: Date | null
    revoked_by: string | null
    created_at: Date
  }
  return {
    id: r.id,
    productId: r.product_id,
    retailerId: r.retailer_id,
    rawAlias: r.raw_alias,
    normalizedAlias: r.normalized_alias,
    sizeValue: r.size_value === null ? null : Number(r.size_value),
    sizeUnit: r.size_unit,
    packCount: Number(r.pack_count),
    form: r.form,
    variant: r.variant,
    approvedBy: r.approved_by,
    approvedAt: new Date(r.approved_at),
    decisionId: r.decision_id,
    revokedAt: r.revoked_at ? new Date(r.revoked_at) : null,
    revokedBy: r.revoked_by,
    createdAt: new Date(r.created_at),
  }
}

export async function findExactActiveAlias(
  sql: MatchingSqlOrTx,
  query: {
    retailerId: string | null
    normalizedAlias: string
    sizeValue: number | null
    sizeUnit: CanonicalSizeUnit | null
    packCount: number
    form: string | null
    variant: string | null
  }
): Promise<ProductCandidateRow | null> {
  const rows = await sql`
    select
      p.id,
      p.name,
      p.brand,
      p.normalized_name,
      p.normalized_brand,
      p.size_label,
      p.size_value,
      p.size_unit,
      p.pack_count,
      p.pack_label,
      p.form,
      p.variant,
      p.approved_by,
      least(1.0, greatest(0.0, app.similarity(btrim(p.normalized_brand || ' ' || p.normalized_name), ${query.normalizedAlias})))::real as trgm_similarity,
      1.0::real as alias_similarity
    from app.product_aliases pa
    join app.products p on p.id = pa.product_id
    where pa.revoked_at is null
      and p.merged_into_product_id is null
      and pa.normalized_alias = ${query.normalizedAlias}
      and pa.size_value is not distinct from ${query.sizeValue}::numeric
      and pa.size_unit is not distinct from ${query.sizeUnit}
      and pa.pack_count = ${query.packCount}::int
      and pa.form is not distinct from ${query.form}
      and pa.variant is not distinct from ${query.variant}
      and (pa.retailer_id = ${query.retailerId}::uuid or pa.retailer_id is null)
    order by (pa.retailer_id is not null) desc, pa.created_at desc
    limit 1`
  const row = rows[0] as Parameters<typeof mapCandidateRow>[0] | undefined
  return row ? mapCandidateRow(row, true) : null
}

/**
 * Single-SQL `pg_trgm` candidate retrieval (`similarity`/`word_similarity` >= 0.25,
 * top K=5) across `app.products` and active `app.product_aliases`.
 */
export async function searchTrigramCandidates(
  sql: MatchingSqlOrTx,
  query: {
    searchText: string
    aliasSearchText: string
    retailerId: string | null
    minSimilarity?: number
    limit?: number
  }
): Promise<ProductCandidateRow[]> {
  const minSimilarity = query.minSimilarity ?? 0.25
  const limit = query.limit ?? 5
  if (!query.searchText.trim()) return []

  const rows = await sql`
    with product_scores as (
      select
        p.id as product_id,
        least(
          1.0,
          greatest(
            0.0,
            app.similarity(btrim(p.normalized_brand || ' ' || p.normalized_name), ${query.searchText}),
            app.word_similarity(${query.searchText}, btrim(p.normalized_brand || ' ' || p.normalized_name))
          )
        )::real as trgm_similarity
      from app.products p
      where p.merged_into_product_id is null
    ),
    alias_scores as (
      select
        pa.product_id,
        max(
          least(
            1.0,
            greatest(
              0.0,
              app.similarity(pa.normalized_alias, ${query.aliasSearchText}),
              app.word_similarity(${query.aliasSearchText}, pa.normalized_alias)
            )
          )
        )::real as alias_similarity
      from app.product_aliases pa
      where pa.revoked_at is null
        and (pa.retailer_id = ${query.retailerId}::uuid or pa.retailer_id is null)
      group by pa.product_id
    )
    select
      p.id,
      p.name,
      p.brand,
      p.normalized_name,
      p.normalized_brand,
      p.size_label,
      p.size_value,
      p.size_unit,
      p.pack_count,
      p.pack_label,
      p.form,
      p.variant,
      p.approved_by,
      ps.trgm_similarity,
      als.alias_similarity
    from app.products p
    join product_scores ps on ps.product_id = p.id
    left join alias_scores als on als.product_id = p.id
    where p.merged_into_product_id is null
      and greatest(ps.trgm_similarity, coalesce(als.alias_similarity, 0::real)) >= ${minSimilarity}::real
    order by greatest(ps.trgm_similarity, coalesce(als.alias_similarity, 0::real)) desc, p.id asc
    limit ${limit}::int`

  return rows.map((r) => mapCandidateRow(r as Parameters<typeof mapCandidateRow>[0], false))
}

export async function insertIdentityMatchCandidate(
  sql: MatchingSqlOrTx,
  row: {
    id: string
    extractionItemId: string
    candidateProductId: string
    matchStage?: IdentityMatchStage
    rank: number
    trgmSimilarity: number
    aliasSimilarity: number | null
    blockingPassed: boolean
    blockingReasons: HardBlockReason[]
  }
): Promise<IdentityMatchCandidateRow> {
  const matchStage = row.matchStage ?? 'raw_ocr'
  const rows = await sql`
    insert into app.identity_match_candidates (
      id, extraction_item_id, candidate_product_id, match_stage, rank,
      trgm_similarity, alias_similarity, blocking_passed, blocking_reasons
    ) values (
      ${row.id}::uuid,
      ${row.extractionItemId}::uuid,
      ${row.candidateProductId}::uuid,
      ${matchStage},
      ${row.rank}::int,
      ${row.trgmSimilarity}::real,
      ${row.aliasSimilarity}::real,
      ${row.blockingPassed},
      ${row.blockingReasons}::text[]
    )
    returning id, extraction_item_id, candidate_product_id, match_stage, rank,
              trgm_similarity, alias_similarity, blocking_passed, blocking_reasons, created_at`
  const r = rows[0] as {
    id: string
    extraction_item_id: string
    candidate_product_id: string
    match_stage: IdentityMatchStage
    rank: number
    trgm_similarity: number
    alias_similarity: number | null
    blocking_passed: boolean
    blocking_reasons: HardBlockReason[]
    created_at: Date
  }
  return {
    id: r.id,
    extractionItemId: r.extraction_item_id,
    candidateProductId: r.candidate_product_id,
    matchStage: r.match_stage,
    rank: Number(r.rank),
    trgmSimilarity: Number(r.trgm_similarity),
    aliasSimilarity: r.alias_similarity === null ? null : Number(r.alias_similarity),
    blockingPassed: Boolean(r.blocking_passed),
    blockingReasons: r.blocking_reasons ?? [],
    createdAt: new Date(r.created_at),
  }
}

export async function hasIdentityMatchCandidatesForStage(
  sql: MatchingSqlOrTx,
  extractionItemId: string,
  matchStage: IdentityMatchStage
): Promise<boolean> {
  const rows = await sql`
    select exists (
      select 1
      from app.identity_match_candidates
      where extraction_item_id = ${extractionItemId}::uuid
        and match_stage = ${matchStage}
    ) as exists_flag`
  return (rows[0] as { exists_flag: boolean } | undefined)?.exists_flag === true
}

export async function listIdentityMatchCandidates(
  sql: MatchingSqlOrTx,
  extractionItemId: string,
  matchStage?: IdentityMatchStage
): Promise<IdentityMatchCandidateRow[]> {
  const rows =
    matchStage === undefined
      ? await sql`
          select id, extraction_item_id, candidate_product_id, match_stage, rank,
                 trgm_similarity, alias_similarity, blocking_passed, blocking_reasons, created_at
          from app.identity_match_candidates
          where extraction_item_id = ${extractionItemId}::uuid
          order by match_stage asc, rank asc`
      : await sql`
          select id, extraction_item_id, candidate_product_id, match_stage, rank,
                 trgm_similarity, alias_similarity, blocking_passed, blocking_reasons, created_at
          from app.identity_match_candidates
          where extraction_item_id = ${extractionItemId}::uuid
            and match_stage = ${matchStage}
          order by rank asc`
  return rows.map((raw) => {
    const r = raw as {
      id: string
      extraction_item_id: string
      candidate_product_id: string
      match_stage: IdentityMatchStage
      rank: number
      trgm_similarity: number
      alias_similarity: number | null
      blocking_passed: boolean
      blocking_reasons: HardBlockReason[]
      created_at: Date
    }
    return {
      id: r.id,
      extractionItemId: r.extraction_item_id,
      candidateProductId: r.candidate_product_id,
      matchStage: r.match_stage,
      rank: Number(r.rank),
      trgmSimilarity: Number(r.trgm_similarity),
      aliasSimilarity: r.alias_similarity === null ? null : Number(r.alias_similarity),
      blockingPassed: Boolean(r.blocking_passed),
      blockingReasons: r.blocking_reasons ?? [],
      createdAt: new Date(r.created_at),
    }
  })
}

export async function insertProductAlias(
  sql: MatchingSqlOrTx,
  row: {
    id: string
    productId: string
    retailerId: string | null
    rawAlias: string
    normalizedAlias: string
    sizeValue: number | null
    sizeUnit: CanonicalSizeUnit | null
    packCount: number
    form: string | null
    variant: string | null
    approvedBy: string
    decisionId: string
  }
): Promise<ProductAliasRow> {
  const rows = await sql`
    insert into app.product_aliases (
      id, product_id, retailer_id, raw_alias, normalized_alias,
      size_value, size_unit, pack_count, form, variant,
      approved_by, decision_id
    ) values (
      ${row.id}::uuid,
      ${row.productId}::uuid,
      ${row.retailerId}::uuid,
      ${row.rawAlias},
      ${row.normalizedAlias},
      ${row.sizeValue}::numeric,
      ${row.sizeUnit},
      ${row.packCount}::int,
      ${row.form},
      ${row.variant},
      ${row.approvedBy}::uuid,
      ${row.decisionId}::uuid
    )
    returning id, product_id, retailer_id, raw_alias, normalized_alias,
              size_value, size_unit, pack_count, form, variant,
              approved_by, approved_at, decision_id, revoked_at, revoked_by, created_at`
  return mapAliasRow(rows[0])
}

export async function listActiveProductAliasesForUpdate(
  tx: MatchingTx,
  productId: string
): Promise<ProductAliasRow[]> {
  const rows = await tx`
    select id, product_id, retailer_id, raw_alias, normalized_alias,
           size_value, size_unit, pack_count, form, variant,
           approved_by, approved_at, decision_id, revoked_at, revoked_by, created_at
    from app.product_aliases
    where product_id = ${productId}::uuid
      and revoked_at is null
    order by id asc
    for update`
  return rows.map(mapAliasRow)
}

export async function listProductAliasesWithRetailer(
  sql: MatchingSqlOrTx,
  productId: string
): Promise<Array<ProductAliasRow & { retailerName: string | null }>> {
  const rows = await sql`
    select pa.id, pa.product_id, pa.retailer_id, r.name as retailer_name,
           pa.raw_alias, pa.normalized_alias,
           pa.size_value, pa.size_unit, pa.pack_count, pa.form, pa.variant,
           pa.approved_by, pa.approved_at, pa.decision_id, pa.revoked_at, pa.revoked_by, pa.created_at
    from app.product_aliases pa
    left join app.retailers r on r.id = pa.retailer_id
    where pa.product_id = ${productId}::uuid
    order by (pa.revoked_at is not null) asc, pa.created_at desc, pa.id asc`
  return rows.map((raw) => {
    const r = raw as { retailer_name: string | null }
    return {
      ...mapAliasRow(raw),
      retailerName: r.retailer_name,
    }
  })
}

export async function markProductAliasRevoked(
  sql: MatchingSqlOrTx,
  { aliasId, revokedBy }: { aliasId: string; revokedBy: string }
): Promise<ProductAliasRow | null> {
  const rows = await sql`
    update app.product_aliases
    set revoked_at = now(),
        revoked_by = ${revokedBy}::uuid
    where id = ${aliasId}::uuid
      and revoked_at is null
    returning id, product_id, retailer_id, raw_alias, normalized_alias,
              size_value, size_unit, pack_count, form, variant,
              approved_by, approved_at, decision_id, revoked_at, revoked_by, created_at`
  return rows[0] ? mapAliasRow(rows[0]) : null
}
