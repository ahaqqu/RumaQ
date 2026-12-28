import type { Sql, TransactionSql } from 'postgres'

// The products table's only SQL home (architecture rule R3).
// `ProductsSql` is a re-exported `Sql` type so callers need no `postgres`
// import (only SQL homes may name it).
export type ProductsSql = Sql
export type ProductsTx = TransactionSql
export type ProductsSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface Product {
  id: string
  name: string
  brand: string | null
  normalizedName: string
  normalizedBrand: string
  sizeLabel: string | null
  sizeValue: number | null
  sizeUnit: string | null
  packCount: number
  packLabel: string | null
  form: string | null
  variant: string | null
  categorySlug: string | null
  taxonomyVersion: string
  imageSha256Hex: string | null
  imageKind: string | null
  approvedBy: string | null
  approvedAt: Date | null
  mergedIntoProductId: string | null
  mergedAt: Date | null
  mergedBy: string | null
  version: number
  createdAt: Date
  updatedAt: Date
}

export interface InsertProductInput {
  id: string
  name: string
  brand?: string | null
  normalizedName?: string
  normalizedBrand?: string
  sizeLabel?: string | null
  sizeValue?: number | null
  sizeUnit?: 'g' | 'ml' | 'pcs' | null
  packCount?: number
  packLabel?: string | null
  form?: string | null
  variant?: string | null
  categorySlug?: string | null
  imageSha256Hex?: string | null
  imageKind?: 'exact_packshot' | 'illustrative_placeholder' | null
  approvedBy?: string | null
  approvedAt?: Date | null
}

/** Insert a canonical product display row into `app.products`. */
export async function insertProduct(
  sql: ProductsSqlOrTx,
  input: InsertProductInput
): Promise<void> {
  const normalizedName = (input.normalizedName ?? input.name).trim().toLowerCase()
  const normalizedBrand = (input.normalizedBrand ?? input.brand ?? '').trim().toLowerCase()
  const imageSha256 = input.imageSha256Hex == null ? null : Buffer.from(input.imageSha256Hex, 'hex')
  await sql`
    insert into app.products
      (id, name, brand, normalized_name, normalized_brand, size_label, size_value, size_unit,
       pack_count, pack_label, form, variant, category_slug, image_sha256, image_kind,
       approved_by, approved_at)
    values (
      ${input.id}::uuid,
      ${input.name},
      ${input.brand ?? null},
      ${normalizedName},
      ${normalizedBrand},
      ${input.sizeLabel ?? null},
      ${input.sizeValue ?? null}::numeric,
      ${input.sizeUnit ?? null},
      ${input.packCount ?? 1}::int,
      ${input.packLabel ?? null},
      ${input.form ?? null},
      ${input.variant ?? null},
      ${input.categorySlug ?? null},
      ${imageSha256}::bytea,
      ${input.imageKind ?? null},
      ${input.approvedBy ?? null}::uuid,
      ${input.approvedAt ?? null}::timestamptz
    )`
}

function mapProductRow(row: unknown): Product | null {
  const r = row as
    | {
        id: string
        name: string
        brand: string | null
        normalized_name: string
        normalized_brand: string
        size_label: string | null
        size_value: string | number | null
        size_unit: string | null
        pack_count: number
        pack_label: string | null
        form: string | null
        variant: string | null
        category_slug: string | null
        taxonomy_version: string
        image_sha256_hex: string | null
        image_kind: string | null
        approved_by: string | null
        approved_at: Date | null
        merged_into_product_id: string | null
        merged_at: Date | null
        merged_by: string | null
        version: number
        created_at: Date
        updated_at: Date
      }
    | undefined
  if (r === undefined) {
    return null
  }
  return {
    id: r.id,
    name: r.name,
    brand: r.brand,
    normalizedName: r.normalized_name,
    normalizedBrand: r.normalized_brand,
    sizeLabel: r.size_label,
    sizeValue: r.size_value === null ? null : Number(r.size_value),
    sizeUnit: r.size_unit,
    packCount: Number(r.pack_count),
    packLabel: r.pack_label,
    form: r.form,
    variant: r.variant,
    categorySlug: r.category_slug,
    taxonomyVersion: r.taxonomy_version,
    imageSha256Hex: r.image_sha256_hex,
    imageKind: r.image_kind,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at ? new Date(r.approved_at) : null,
    mergedIntoProductId: r.merged_into_product_id,
    mergedAt: r.merged_at ? new Date(r.merged_at) : null,
    mergedBy: r.merged_by,
    version: Number(r.version),
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
  }
}

/** Look up a product display row by UUID; returns null when absent. */
export async function findProductById(sql: ProductsSqlOrTx, id: string): Promise<Product | null> {
  const rows = await sql`
    select id, name, brand, normalized_name, normalized_brand, size_label, size_value, size_unit,
           pack_count, pack_label, form, variant, category_slug, taxonomy_version,
           encode(image_sha256, 'hex') as image_sha256_hex, image_kind,
           approved_by, approved_at, merged_into_product_id, merged_at, merged_by,
           version, created_at, updated_at
    from app.products
    where id = ${id}::uuid`
  return mapProductRow(rows[0])
}

/** Lock a canonical product row FOR UPDATE; returns null when absent. */
export async function lockProductForUpdate(tx: ProductsTx, id: string): Promise<Product | null> {
  const rows = await tx`
    select id, name, brand, normalized_name, normalized_brand, size_label, size_value, size_unit,
           pack_count, pack_label, form, variant, category_slug, taxonomy_version,
           encode(image_sha256, 'hex') as image_sha256_hex, image_kind,
           approved_by, approved_at, merged_into_product_id, merged_at, merged_by,
           version, created_at, updated_at
    from app.products
    where id = ${id}::uuid
    for update`
  return mapProductRow(rows[0])
}

/**
 * Lock multiple product rows in deterministic ascending UUID order to avoid deadlocks.
 * Uses `FOR NO KEY UPDATE` (not `FOR UPDATE`) so concurrent FK checks (`FOR KEY SHARE`)
 * from `addWatchlistItem` / `list_items` / `pantry_items` are not blocked before
 * `private.repoint_merged_product_personal_state` locks `private.watchlists`.
 */
export async function lockProductsForUpdate(tx: ProductsTx, ids: string[]): Promise<Product[]> {
  const sorted = [...new Set(ids)].sort()
  if (sorted.length === 0) return []
  const rows = await tx`
    select id, name, brand, normalized_name, normalized_brand, size_label, size_value, size_unit,
           pack_count, pack_label, form, variant, category_slug, taxonomy_version,
           encode(image_sha256, 'hex') as image_sha256_hex, image_kind,
           approved_by, approved_at, merged_into_product_id, merged_at, merged_by,
           version, created_at, updated_at
    from app.products
    where id = any(${sorted}::uuid[])
    order by id asc
    for no key update`
  return rows.map((r) => mapProductRow(r)!).filter(Boolean)
}

export interface UpdateProductDisplayFieldsInput {
  id: string
  expectedVersion: number
  brand: string | null
  name: string
  normalizedName: string
  normalizedBrand: string
  variant: string | null
  sizeValue: number | null
  sizeUnit: 'g' | 'ml' | 'pcs' | null
  packCount: number
  sizeLabel: string | null
  packLabel: string | null
  form: string | null
  categorySlug?: string | null
}

/** Update mutable canonical display fields on `app.products` with optimistic version lock. */
export async function updateProductDisplayFieldsTx(
  tx: ProductsTx,
  input: UpdateProductDisplayFieldsInput
): Promise<Product | null> {
  const rows =
    input.categorySlug !== undefined
      ? await tx`
          update app.products
          set brand = ${input.brand},
              name = ${input.name},
              normalized_name = ${input.normalizedName},
              normalized_brand = ${input.normalizedBrand},
              variant = ${input.variant},
              size_value = ${input.sizeValue}::numeric,
              size_unit = ${input.sizeUnit},
              pack_count = ${input.packCount}::int,
              size_label = ${input.sizeLabel},
              pack_label = ${input.packLabel},
              form = ${input.form},
              category_slug = ${input.categorySlug}
          where id = ${input.id}::uuid
            and version = ${input.expectedVersion}::int
            and merged_into_product_id is null
          returning id, name, brand, normalized_name, normalized_brand, size_label, size_value, size_unit,
                    pack_count, pack_label, form, variant, category_slug, taxonomy_version,
                    encode(image_sha256, 'hex') as image_sha256_hex, image_kind,
                    approved_by, approved_at, merged_into_product_id, merged_at, merged_by,
                    version, created_at, updated_at`
      : await tx`
          update app.products
          set brand = ${input.brand},
              name = ${input.name},
              normalized_name = ${input.normalizedName},
              normalized_brand = ${input.normalizedBrand},
              variant = ${input.variant},
              size_value = ${input.sizeValue}::numeric,
              size_unit = ${input.sizeUnit},
              pack_count = ${input.packCount}::int,
              size_label = ${input.sizeLabel},
              pack_label = ${input.packLabel},
              form = ${input.form}
          where id = ${input.id}::uuid
            and version = ${input.expectedVersion}::int
            and merged_into_product_id is null
          returning id, name, brand, normalized_name, normalized_brand, size_label, size_value, size_unit,
                    pack_count, pack_label, form, variant, category_slug, taxonomy_version,
                    encode(image_sha256, 'hex') as image_sha256_hex, image_kind,
                    approved_by, approved_at, merged_into_product_id, merged_at, merged_by,
                    version, created_at, updated_at`
  return mapProductRow(rows[0])
}

/**
 * Single atomic update on the merge target: backfills null `category_slug` /
 * null `image_sha256`+`image_kind` from source without overwriting non-null
 * values, and always bumps `version` by +1 (serializing concurrent merges
 * into the same target and invalidating public ETags).
 */
export async function backfillMergedTargetProductTx(
  tx: ProductsTx,
  input: {
    targetProductId: string
    expectedTargetVersion: number
    backfilledCategorySlug: string | null
    backfilledImageSha256Hex: string | null
    backfilledImageKind: string | null
  }
): Promise<Product | null> {
  const imageSha256 =
    input.backfilledImageSha256Hex == null
      ? null
      : Buffer.from(input.backfilledImageSha256Hex, 'hex')
  const rows = await tx`
    update app.products
    set category_slug = coalesce(category_slug, ${input.backfilledCategorySlug}),
        image_sha256  = coalesce(image_sha256, ${imageSha256}::bytea),
        image_kind    = coalesce(image_kind, ${input.backfilledImageKind})
    where id = ${input.targetProductId}::uuid
      and version = ${input.expectedTargetVersion}::int
      and merged_into_product_id is null
    returning id, name, brand, normalized_name, normalized_brand, size_label, size_value, size_unit,
              pack_count, pack_label, form, variant, category_slug, taxonomy_version,
              encode(image_sha256, 'hex') as image_sha256_hex, image_kind,
              approved_by, approved_at, merged_into_product_id, merged_at, merged_by,
              version, created_at, updated_at`
  return mapProductRow(rows[0])
}

/** Soft-retire a duplicate product by pointing it to its active merge target. */
export async function markProductMergedTx(
  tx: ProductsTx,
  input: {
    sourceProductId: string
    expectedSourceVersion: number
    targetProductId: string
    mergedBy: string
  }
): Promise<Product | null> {
  const rows = await tx`
    update app.products
    set merged_into_product_id = ${input.targetProductId}::uuid,
        merged_at = now(),
        merged_by = ${input.mergedBy}::uuid
    where id = ${input.sourceProductId}::uuid
      and version = ${input.expectedSourceVersion}::int
      and merged_into_product_id is null
    returning id, name, brand, normalized_name, normalized_brand, size_label, size_value, size_unit,
              pack_count, pack_label, form, variant, category_slug, taxonomy_version,
              encode(image_sha256, 'hex') as image_sha256_hex, image_kind,
              approved_by, approved_at, merged_into_product_id, merged_at, merged_by,
              version, created_at, updated_at`
  return mapProductRow(rows[0])
}

export interface PersonalStateRepointCounts {
  watchlistItemsRepointed: number
  watchlistItemsDeduped: number
  listItemsRepointed: number
  pantryItemsRepointed: number
}

/**
 * Invoke the narrow owner-owned SECURITY DEFINER function that repoints
 * private.{watchlist_items,list_items,pantry_items} across all tenants after
 * source has been soft-retired into target inside the same transaction.
 * Returns only aggregate integer counts — zero tenant identifiers or PII.
 */
export async function repointMergedProductPersonalStateTx(
  tx: ProductsTx,
  input: { sourceProductId: string; targetProductId: string }
): Promise<PersonalStateRepointCounts> {
  const rows = await tx`
    select watchlist_items_repointed, watchlist_items_deduped,
           list_items_repointed, pantry_items_repointed
    from private.repoint_merged_product_personal_state(
      ${input.sourceProductId}::uuid,
      ${input.targetProductId}::uuid
    )`
  const r = rows[0] as
    | {
        watchlist_items_repointed: number
        watchlist_items_deduped: number
        list_items_repointed: number
        pantry_items_repointed: number
      }
    | undefined
  return {
    watchlistItemsRepointed: Number(r?.watchlist_items_repointed ?? 0),
    watchlistItemsDeduped: Number(r?.watchlist_items_deduped ?? 0),
    listItemsRepointed: Number(r?.list_items_repointed ?? 0),
    pantryItemsRepointed: Number(r?.pantry_items_repointed ?? 0),
  }
}

export async function listMergedFromProductIds(
  sql: ProductsSqlOrTx,
  targetProductId: string
): Promise<string[]> {
  const rows = await sql`
    select id
    from app.products
    where merged_into_product_id = ${targetProductId}::uuid
    order by merged_at desc nulls last, id asc`
  return rows.map((r) => String((r as { id: string }).id))
}

function escapeLikePattern(token: string): string {
  return token.replace(/[\\%_]/g, '\\$&')
}

export interface AdminProductListRow extends Product {
  activeAliasCount: number
  totalOfferCount: number
}

/**
 * Paginated admin lookup on `app.products` with optional UUID/text/alias `q`,
 * `categorySlug` (supporting `'uncategorized'` for NULL), and `includeMerged`.
 * Does NOT touch the current-offer pointer (R15) — callers compose live/hidden counts
 * from `core/publication`.
 */
export async function listAdminProductsPage(
  sql: ProductsSqlOrTx,
  input: {
    q?: string
    categorySlug?: string
    includeMerged?: boolean
    page?: number
    limit?: number
  }
): Promise<{ items: AdminProductListRow[]; total: number; page: number; limit: number }> {
  const includeMerged = input.includeMerged === true
  const page = Math.max(1, input.page ?? 1)
  const limit = Math.max(1, Math.min(100, input.limit ?? 50))
  const offset = (page - 1) * limit

  const trimmedQ = input.q?.trim() ?? ''
  const isUuidQ = trimmedQ !== '' && UUID_RE.test(trimmedQ)
  const tokens =
    trimmedQ === '' || isUuidQ
      ? []
      : trimmedQ
          .split(/\s+/)
          .filter(Boolean)
          .map((t) => `%${escapeLikePattern(t)}%`)

  const mergedCond = includeMerged ? sql`true` : sql`p.merged_into_product_id is null`
  const categoryCond =
    input.categorySlug === undefined
      ? sql`true`
      : input.categorySlug === 'uncategorized'
        ? sql`p.category_slug is null`
        : sql`p.category_slug = ${input.categorySlug}`

  const textTokenCond = tokens.reduce(
    (acc, pat) =>
      sql`${acc} and (coalesce(p.brand, '') || ' ' || p.name || ' ' || coalesce(p.variant, '') || ' ' || coalesce(p.size_label, '')) ilike ${pat} escape '\\'`,
    sql`true`
  )
  const aliasTokenCond = tokens.reduce(
    (acc, pat) => sql`${acc} and pa.raw_alias ilike ${pat} escape '\\'`,
    sql`true`
  )
  const qCond = isUuidQ
    ? sql`p.id = ${trimmedQ}::uuid`
    : tokens.length > 0
      ? sql`((${textTokenCond}) or exists (
          select 1 from app.product_aliases pa
          where pa.product_id = p.id
            and pa.revoked_at is null
            and (${aliasTokenCond})
        ))`
      : sql`true`

  const [countRows, rows] = await Promise.all([
    sql`
      select count(*)::int as total
      from app.products p
      where ${mergedCond}
        and ${categoryCond}
        and ${qCond}`,
    sql`
      select
        p.id, p.name, p.brand, p.normalized_name, p.normalized_brand,
        p.size_label, p.size_value, p.size_unit, p.pack_count, p.pack_label,
        p.form, p.variant, p.category_slug, p.taxonomy_version,
        encode(p.image_sha256, 'hex') as image_sha256_hex, p.image_kind,
        p.approved_by, p.approved_at, p.merged_into_product_id, p.merged_at, p.merged_by,
        p.version, p.created_at, p.updated_at,
        (select count(*)::int from app.product_aliases pa
         where pa.product_id = p.id and pa.revoked_at is null) as active_alias_count,
        (select count(distinct ov.offer_id)::int from app.offer_versions ov
         where ov.product_id = p.id) as total_offer_count
      from app.products p
      where ${mergedCond}
        and ${categoryCond}
        and ${qCond}
      order by p.updated_at desc, p.id asc
      limit ${limit}::int
      offset ${offset}::int`,
  ])

  const items: AdminProductListRow[] = rows.map((raw) => {
    const prod = mapProductRow(raw)!
    const extra = raw as { active_alias_count: number; total_offer_count: number }
    return {
      ...prod,
      activeAliasCount: Number(extra.active_alias_count),
      totalOfferCount: Number(extra.total_offer_count),
    }
  })

  return {
    items,
    total: Number((countRows[0] as { total: number }).total),
    page,
    limit,
  }
}
