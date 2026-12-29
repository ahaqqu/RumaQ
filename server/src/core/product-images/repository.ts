import type { Sql, TransactionSql } from 'postgres'

// The product_image_candidates table's only SQL home (architecture rule R3).
export type ProductImagesSql = Sql
export type ProductImagesTx = TransactionSql
export type ProductImagesSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export type ImageTargetType = 'product' | 'extraction_item'
export type ImageSource = 'open_food_facts' | 'gemini_search_grounding' | 'manual_upload'
export type BrandMatchStatus = 'matched' | 'unverified' | 'mismatch' | 'unbranded_illustrative'
export type ProductImageKind = 'exact_packshot' | 'illustrative_placeholder'
export type ImageCandidateStatus = 'pending' | 'selected' | 'rejected'

export interface ProductImageCandidateRow {
  id: string
  targetType: ImageTargetType
  productId: string | null
  extractionItemId: string | null
  sha256Hex: string
  source: ImageSource
  sourceUrl: string
  attribution: string
  sourceBrand: string | null
  brandMatchStatus: BrandMatchStatus
  imageKind: ProductImageKind
  width: number
  height: number
  status: ImageCandidateStatus
  providerCallId: string | null
  decidedBy: string | null
  decidedAt: Date | null
  decisionId: string | null
  createdAt: Date
}

function mapCandidateRow(row: unknown): ProductImageCandidateRow {
  const r = row as {
    id: string
    target_type: ImageTargetType
    product_id: string | null
    extraction_item_id: string | null
    sha256_hex: string
    source: ImageSource
    source_url: string
    attribution: string
    source_brand: string | null
    brand_match_status: BrandMatchStatus
    image_kind: ProductImageKind
    width: number
    height: number
    status: ImageCandidateStatus
    provider_call_id: string | null
    decided_by: string | null
    decided_at: Date | null
    decision_id: string | null
    created_at: Date
  }
  return {
    id: r.id,
    targetType: r.target_type,
    productId: r.product_id,
    extractionItemId: r.extraction_item_id,
    sha256Hex: r.sha256_hex,
    source: r.source,
    sourceUrl: r.source_url,
    attribution: r.attribution,
    sourceBrand: r.source_brand,
    brandMatchStatus: r.brand_match_status,
    imageKind: r.image_kind,
    width: Number(r.width),
    height: Number(r.height),
    status: r.status,
    providerCallId: r.provider_call_id,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at ? new Date(r.decided_at) : null,
    decisionId: r.decision_id,
    createdAt: new Date(r.created_at),
  }
}

export async function insertImageCandidate(
  sql: ProductImagesSqlOrTx,
  row: {
    id: string
    targetType: ImageTargetType
    productId: string | null
    extractionItemId: string | null
    sha256Hex: string
    source: ImageSource
    sourceUrl: string
    attribution: string
    sourceBrand: string | null
    brandMatchStatus: BrandMatchStatus
    imageKind: ProductImageKind
    width: number
    height: number
    status: ImageCandidateStatus
    providerCallId: string | null
    decidedBy?: string | null
    decidedAt?: Date | null
    decisionId?: string | null
  }
): Promise<ProductImageCandidateRow> {
  const rows = await sql`
    insert into app.product_image_candidates (
      id, target_type, product_id, extraction_item_id, sha256,
      source, source_url, attribution, source_brand, brand_match_status,
      image_kind, width, height, status, provider_call_id,
      decided_by, decided_at, decision_id
    ) values (
      ${row.id}::uuid,
      ${row.targetType},
      ${row.productId}::uuid,
      ${row.extractionItemId}::uuid,
      ${Buffer.from(row.sha256Hex, 'hex')}::bytea,
      ${row.source},
      ${row.sourceUrl},
      ${row.attribution},
      ${row.sourceBrand},
      ${row.brandMatchStatus},
      ${row.imageKind},
      ${row.width}::int,
      ${row.height}::int,
      ${row.status},
      ${row.providerCallId}::uuid,
      ${row.decidedBy ?? null}::uuid,
      ${row.decidedAt ?? null}::timestamptz,
      ${row.decisionId ?? null}::uuid
    )
    returning id, target_type, product_id, extraction_item_id, encode(sha256, 'hex') as sha256_hex,
              source, source_url, attribution, source_brand, brand_match_status,
              image_kind, width, height, status, provider_call_id,
              decided_by, decided_at, decision_id, created_at`
  return mapCandidateRow(rows[0])
}

export async function findImageCandidateById(
  sql: ProductImagesSqlOrTx,
  candidateId: string
): Promise<ProductImageCandidateRow | null> {
  const rows = await sql`
    select id, target_type, product_id, extraction_item_id, encode(sha256, 'hex') as sha256_hex,
           source, source_url, attribution, source_brand, brand_match_status,
           image_kind, width, height, status, provider_call_id,
           decided_by, decided_at, decision_id, created_at
    from app.product_image_candidates
    where id = ${candidateId}::uuid`
  return rows[0] ? mapCandidateRow(rows[0]) : null
}

export async function listImageCandidates(
  sql: ProductImagesSqlOrTx,
  target: { productId: string } | { extractionItemId: string },
  status?: ImageCandidateStatus
): Promise<ProductImageCandidateRow[]> {
  const rows =
    'productId' in target
      ? await sql`
          select id, target_type, product_id, extraction_item_id, encode(sha256, 'hex') as sha256_hex,
                 source, source_url, attribution, source_brand, brand_match_status,
                 image_kind, width, height, status, provider_call_id,
                 decided_by, decided_at, decision_id, created_at
          from app.product_image_candidates
          where product_id = ${target.productId}::uuid
            and (${status ?? null}::text is null or status = ${status ?? null})
          order by created_at asc, id asc`
      : await sql`
          select id, target_type, product_id, extraction_item_id, encode(sha256, 'hex') as sha256_hex,
                 source, source_url, attribution, source_brand, brand_match_status,
                 image_kind, width, height, status, provider_call_id,
                 decided_by, decided_at, decision_id, created_at
          from app.product_image_candidates
          where extraction_item_id = ${target.extractionItemId}::uuid
            and (${status ?? null}::text is null or status = ${status ?? null})
          order by created_at asc, id asc`
  return rows.map(mapCandidateRow)
}

export async function findSelectedImageCandidate(
  sql: ProductImagesSqlOrTx,
  productId: string
): Promise<ProductImageCandidateRow | null> {
  const rows = await sql`
    select id, target_type, product_id, extraction_item_id, encode(sha256, 'hex') as sha256_hex,
           source, source_url, attribution, source_brand, brand_match_status,
           image_kind, width, height, status, provider_call_id,
           decided_by, decided_at, decision_id, created_at
    from app.product_image_candidates
    where product_id = ${productId}::uuid
      and status = 'selected'
    order by decided_at desc
    limit 1`
  return rows[0] ? mapCandidateRow(rows[0]) : null
}

export async function findImageCandidateByTargetSha(
  sql: ProductImagesSqlOrTx,
  input: {
    targetType: ImageTargetType
    targetId: string
    sha256Hex: string
    source: ImageSource
  }
): Promise<ProductImageCandidateRow | null> {
  const rows =
    input.targetType === 'product'
      ? await sql`
          select id, target_type, product_id, extraction_item_id, encode(sha256, 'hex') as sha256_hex,
                 source, source_url, attribution, source_brand, brand_match_status,
                 image_kind, width, height, status, provider_call_id,
                 decided_by, decided_at, decision_id, created_at
          from app.product_image_candidates
          where product_id = ${input.targetId}::uuid
            and sha256 = ${Buffer.from(input.sha256Hex, 'hex')}::bytea
            and source = ${input.source}
          order by created_at asc
          limit 1`
      : await sql`
          select id, target_type, product_id, extraction_item_id, encode(sha256, 'hex') as sha256_hex,
                 source, source_url, attribution, source_brand, brand_match_status,
                 image_kind, width, height, status, provider_call_id,
                 decided_by, decided_at, decision_id, created_at
          from app.product_image_candidates
          where extraction_item_id = ${input.targetId}::uuid
            and sha256 = ${Buffer.from(input.sha256Hex, 'hex')}::bytea
            and source = ${input.source}
          order by created_at asc
          limit 1`
  return rows[0] ? mapCandidateRow(rows[0]) : null
}

export async function lockImageCandidate(
  tx: ProductImagesTx,
  candidateId: string
): Promise<ProductImageCandidateRow | null> {
  const rows = await tx`
    select id, target_type, product_id, extraction_item_id, encode(sha256, 'hex') as sha256_hex,
           source, source_url, attribution, source_brand, brand_match_status,
           image_kind, width, height, status, provider_call_id,
           decided_by, decided_at, decision_id, created_at
    from app.product_image_candidates
    where id = ${candidateId}::uuid
    for update`
  return rows[0] ? mapCandidateRow(rows[0]) : null
}

export async function decideImageCandidateRow(
  tx: ProductImagesTx,
  input: {
    candidateId: string
    status: 'selected' | 'rejected'
    decidedBy: string
    decisionId: string
  }
): Promise<ProductImageCandidateRow | null> {
  const rows = await tx`
    update app.product_image_candidates
    set status = ${input.status},
        decided_by = ${input.decidedBy}::uuid,
        decided_at = now(),
        decision_id = ${input.decisionId}::uuid
    where id = ${input.candidateId}::uuid
      and status = 'pending'
    returning id, target_type, product_id, extraction_item_id, encode(sha256, 'hex') as sha256_hex,
              source, source_url, attribution, source_brand, brand_match_status,
              image_kind, width, height, status, provider_call_id,
              decided_by, decided_at, decision_id, created_at`
  return rows[0] ? mapCandidateRow(rows[0]) : null
}

export async function rejectOtherPendingCandidates(
  tx: ProductImagesTx,
  input: {
    productId: string | null
    extractionItemId: string | null
    excludeCandidateId?: string
    decidedBy: string
    decisionId: string
  }
): Promise<void> {
  if (input.productId !== null) {
    await tx`
      update app.product_image_candidates
      set status = 'rejected',
          decided_by = ${input.decidedBy}::uuid,
          decided_at = now(),
          decision_id = ${input.decisionId}::uuid
      where product_id = ${input.productId}::uuid
        and status = 'pending'
        and (${input.excludeCandidateId ?? null}::uuid is null or id <> ${input.excludeCandidateId ?? null}::uuid)`
  }
  if (input.extractionItemId !== null) {
    await tx`
      update app.product_image_candidates
      set status = 'rejected',
          decided_by = ${input.decidedBy}::uuid,
          decided_at = now(),
          decision_id = ${input.decisionId}::uuid
      where extraction_item_id = ${input.extractionItemId}::uuid
        and status = 'pending'
        and (${input.excludeCandidateId ?? null}::uuid is null or id <> ${input.excludeCandidateId ?? null}::uuid)`
  }
}

export async function rejectPendingCandidatesForProductTx(
  tx: ProductImagesTx,
  input: { productId: string; decidedBy: string; decisionId: string }
): Promise<number> {
  const rows = await tx`
    update app.product_image_candidates
    set status = 'rejected',
        decided_by = ${input.decidedBy}::uuid,
        decided_at = now(),
        decision_id = ${input.decisionId}::uuid
    where product_id = ${input.productId}::uuid
      and status = 'pending'
    returning id`
  return rows.length
}

export async function updateProductImage(
  tx: ProductImagesTx,
  input: {
    productId: string
    sha256Hex: string
    imageKind: ProductImageKind
  }
): Promise<boolean> {
  const rows = await tx`
    update app.products
    set image_sha256 = ${Buffer.from(input.sha256Hex, 'hex')}::bytea,
        image_kind = ${input.imageKind}
    where id = ${input.productId}::uuid
      and merged_into_product_id is null
    returning id`
  return rows.length === 1
}

export async function clearProductImage(tx: ProductImagesTx, productId: string): Promise<boolean> {
  const rows = await tx`
    update app.products
    set image_sha256 = null,
        image_kind = null
    where id = ${productId}::uuid
      and merged_into_product_id is null
    returning id`
  return rows.length === 1
}
