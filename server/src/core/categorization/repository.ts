import postgres, { type Sql, type TransactionSql } from 'postgres'

// The categorization & taxonomy tables' only SQL home (architecture rule R3).
export type CategorizationSql = Sql
export type CategorizationTx = TransactionSql
export type CategorizationSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export type CategorySuggestionStatus = 'pending' | 'accepted' | 'overridden' | 'rejected'
export type CategoryInputModality = 'text_only' | 'text_and_crop'

export interface TaxonomyVersionRow {
  version: string
  sha256Hex: string
  bucketCount: number
  createdAt: Date
}

export interface CategoryRow {
  taxonomyVersion: string
  slug: string
  criteria: string
  displayOrder: number
}

export interface CategorySuggestionRow {
  id: string
  productId: string | null
  extractionItemId: string | null
  taxonomyVersion: string
  suggestedSlug: string
  confidence: number
  lowConfidence: boolean
  probabilities: Record<string, number> | null
  inputModality: CategoryInputModality
  providerCallId: string | null
  status: CategorySuggestionStatus
  decidedBy: string | null
  decidedAt: Date | null
  decisionId: string | null
  createdAt: Date
}

function mapSuggestionRow(row: unknown): CategorySuggestionRow {
  const r = row as {
    id: string
    product_id: string | null
    extraction_item_id: string | null
    taxonomy_version: string
    suggested_slug: string
    confidence: string | number
    low_confidence: boolean
    probabilities: Record<string, number> | null
    input_modality: CategoryInputModality
    provider_call_id: string | null
    status: CategorySuggestionStatus
    decided_by: string | null
    decided_at: Date | null
    decision_id: string | null
    created_at: Date
  }
  return {
    id: r.id,
    productId: r.product_id,
    extractionItemId: r.extraction_item_id,
    taxonomyVersion: r.taxonomy_version,
    suggestedSlug: r.suggested_slug,
    confidence: Number(r.confidence),
    lowConfidence: Boolean(r.low_confidence),
    probabilities: r.probabilities,
    inputModality: r.input_modality ?? 'text_only',
    providerCallId: r.provider_call_id,
    status: r.status,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at ? new Date(r.decided_at) : null,
    decisionId: r.decision_id,
    createdAt: new Date(r.created_at),
  }
}

export async function findTaxonomyVersion(
  sql: CategorizationSqlOrTx,
  version = 'v0.4'
): Promise<TaxonomyVersionRow | null> {
  const rows = await sql`
    select version, encode(sha256, 'hex') as sha256_hex, bucket_count, created_at
    from app.taxonomy_versions
    where version = ${version}`
  const r = rows[0] as
    | { version: string; sha256_hex: string; bucket_count: number; created_at: Date }
    | undefined
  if (!r) return null
  return {
    version: r.version,
    sha256Hex: r.sha256_hex,
    bucketCount: Number(r.bucket_count),
    createdAt: new Date(r.created_at),
  }
}

export async function findCategoryBySlug(
  sql: CategorizationSqlOrTx,
  slug: string,
  taxonomyVersion = 'v0.4'
): Promise<CategoryRow | null> {
  const rows = await sql`
    select taxonomy_version, slug, criteria, display_order
    from app.categories
    where taxonomy_version = ${taxonomyVersion}
      and slug = ${slug}`
  const r = rows[0] as
    | { taxonomy_version: string; slug: string; criteria: string; display_order: number }
    | undefined
  if (!r) return null
  return {
    taxonomyVersion: r.taxonomy_version,
    slug: r.slug,
    criteria: r.criteria,
    displayOrder: Number(r.display_order),
  }
}

export async function listCategories(
  sql: CategorizationSqlOrTx,
  taxonomyVersion = 'v0.4'
): Promise<CategoryRow[]> {
  const rows = await sql`
    select taxonomy_version, slug, criteria, display_order
    from app.categories
    where taxonomy_version = ${taxonomyVersion}
    order by display_order asc`
  return rows.map((raw) => {
    const r = raw as {
      taxonomy_version: string
      slug: string
      criteria: string
      display_order: number
    }
    return {
      taxonomyVersion: r.taxonomy_version,
      slug: r.slug,
      criteria: r.criteria,
      displayOrder: Number(r.display_order),
    }
  })
}

export async function findProductCategoryState(
  sql: CategorizationSqlOrTx,
  { productId, taxonomyVersion = 'v0.4' }: { productId: string; taxonomyVersion?: string }
): Promise<{
  categorySlug: string | null
  mergedIntoProductId: string | null
  suggestion: CategorySuggestionRow | null
} | null> {
  const prodRows = await sql`
    select category_slug, merged_into_product_id
    from app.products
    where id = ${productId}::uuid`
  const prod = prodRows[0] as
    | { category_slug: string | null; merged_into_product_id: string | null }
    | undefined
  if (!prod) return null

  const sugRows = await sql`
    select id, product_id, extraction_item_id, taxonomy_version, suggested_slug,
           confidence, low_confidence, probabilities, input_modality, provider_call_id,
           status, decided_by, decided_at, decision_id, created_at
    from app.category_suggestions
    where product_id = ${productId}::uuid
      and taxonomy_version = ${taxonomyVersion}`
  return {
    categorySlug: prod.category_slug,
    mergedIntoProductId: prod.merged_into_product_id,
    suggestion: sugRows[0] ? mapSuggestionRow(sugRows[0]) : null,
  }
}

export async function findSuggestionByProduct(
  sql: CategorizationSqlOrTx,
  { productId, taxonomyVersion = 'v0.4' }: { productId: string; taxonomyVersion?: string }
): Promise<CategorySuggestionRow | null> {
  const rows = await sql`
    select id, product_id, extraction_item_id, taxonomy_version, suggested_slug,
           confidence, low_confidence, probabilities, input_modality, provider_call_id,
           status, decided_by, decided_at, decision_id, created_at
    from app.category_suggestions
    where product_id = ${productId}::uuid
      and taxonomy_version = ${taxonomyVersion}`
  return rows[0] ? mapSuggestionRow(rows[0]) : null
}

export async function findSuggestionByExtractionItem(
  sql: CategorizationSqlOrTx,
  {
    extractionItemId,
    taxonomyVersion = 'v0.4',
  }: { extractionItemId: string; taxonomyVersion?: string }
): Promise<CategorySuggestionRow | null> {
  const rows = await sql`
    select id, product_id, extraction_item_id, taxonomy_version, suggested_slug,
           confidence, low_confidence, probabilities, input_modality, provider_call_id,
           status, decided_by, decided_at, decision_id, created_at
    from app.category_suggestions
    where extraction_item_id = ${extractionItemId}::uuid
      and taxonomy_version = ${taxonomyVersion}
    order by created_at desc
    limit 1`
  return rows[0] ? mapSuggestionRow(rows[0]) : null
}

export async function insertCategorySuggestionIfAbsent(
  sql: CategorizationSqlOrTx,
  row: {
    id: string
    productId: string | null
    extractionItemId: string | null
    taxonomyVersion: string
    suggestedSlug: string
    confidence: number
    probabilities: Record<string, number> | null
    inputModality?: CategoryInputModality
    providerCallId: string | null
  }
): Promise<CategorySuggestionRow | null> {
  const inputModality = row.inputModality ?? 'text_only'
  if (row.productId !== null) {
    const rows = await sql`
      insert into app.category_suggestions (
        id, product_id, extraction_item_id, taxonomy_version,
        suggested_slug, confidence, probabilities, input_modality, provider_call_id, status
      ) values (
        ${row.id}::uuid,
        ${row.productId}::uuid,
        ${row.extractionItemId}::uuid,
        ${row.taxonomyVersion},
        ${row.suggestedSlug},
        ${row.confidence.toFixed(4)}::numeric,
        ${row.probabilities === null ? null : sql.json(row.probabilities as postgres.JSONValue)}::jsonb,
        ${inputModality},
        ${row.providerCallId}::uuid,
        'pending'
      )
      on conflict (product_id, taxonomy_version) where product_id is not null do nothing
      returning id, product_id, extraction_item_id, taxonomy_version, suggested_slug,
                confidence, low_confidence, probabilities, input_modality, provider_call_id,
                status, decided_by, decided_at, decision_id, created_at`
    return rows[0] ? mapSuggestionRow(rows[0]) : null
  }

  const rows = await sql`
    insert into app.category_suggestions (
      id, product_id, extraction_item_id, taxonomy_version,
      suggested_slug, confidence, probabilities, input_modality, provider_call_id, status
    ) values (
      ${row.id}::uuid,
      null,
      ${row.extractionItemId}::uuid,
      ${row.taxonomyVersion},
      ${row.suggestedSlug},
      ${row.confidence.toFixed(4)}::numeric,
      ${row.probabilities === null ? null : sql.json(row.probabilities as postgres.JSONValue)}::jsonb,
      ${inputModality},
      ${row.providerCallId}::uuid,
      'pending'
    )
    returning id, product_id, extraction_item_id, taxonomy_version, suggested_slug,
              confidence, low_confidence, probabilities, input_modality, provider_call_id,
              status, decided_by, decided_at, decision_id, created_at`
  return mapSuggestionRow(rows[0])
}

export async function decideSuggestionRow(
  tx: CategorizationTx,
  input: {
    suggestionId: string
    status: 'accepted' | 'overridden' | 'rejected'
    decidedBy: string
    decisionId: string
    attachProductId?: string | null
  }
): Promise<CategorySuggestionRow | null> {
  const rows = await tx`
    update app.category_suggestions
    set status = ${input.status},
        decided_by = ${input.decidedBy}::uuid,
        decided_at = now(),
        decision_id = ${input.decisionId}::uuid,
        product_id = coalesce(product_id, ${input.attachProductId ?? null}::uuid)
    where id = ${input.suggestionId}::uuid
      and status = 'pending'
    returning id, product_id, extraction_item_id, taxonomy_version, suggested_slug,
              confidence, low_confidence, probabilities, input_modality, provider_call_id,
              status, decided_by, decided_at, decision_id, created_at`
  return rows[0] ? mapSuggestionRow(rows[0]) : null
}

export async function attachSuggestionToProduct(
  tx: CategorizationTx,
  { suggestionId, productId }: { suggestionId: string; productId: string }
): Promise<void> {
  await tx`
    update app.category_suggestions
    set product_id = ${productId}::uuid
    where id = ${suggestionId}::uuid
      and product_id is null`
}

export async function rejectPendingSuggestionsForProductTx(
  tx: CategorizationTx,
  input: { productId: string; decidedBy: string; decisionId: string }
): Promise<number> {
  const rows = await tx`
    update app.category_suggestions
    set status = 'rejected',
        decided_by = ${input.decidedBy}::uuid,
        decided_at = now(),
        decision_id = ${input.decisionId}::uuid
    where product_id = ${input.productId}::uuid
      and status = 'pending'
    returning id`
  return rows.length
}

export async function updateProductCategorySlug(
  tx: CategorizationTx,
  { productId, categorySlug }: { productId: string; categorySlug: string | null }
): Promise<boolean> {
  const rows = await tx`
    update app.products
    set category_slug = ${categorySlug}
    where id = ${productId}::uuid
      and merged_into_product_id is null
    returning id`
  return rows.length === 1
}
