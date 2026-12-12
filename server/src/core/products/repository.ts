import type { Sql, TransactionSql } from 'postgres'

// The products table's only SQL home (architecture rule R3).
// `ProductsSql` is a re-exported `Sql` type so callers need no `postgres`
// import (only SQL homes may name it).
export type ProductsSql = Sql
export type ProductsTx = TransactionSql
export type ProductsSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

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
  imageSha256Hex: string | null
  imageKind: string | null
  approvedBy: string | null
  approvedAt: Date | null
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

/** Look up a product display row by UUID; returns null when absent. */
export async function findProductById(sql: ProductsSqlOrTx, id: string): Promise<Product | null> {
  const rows = await sql`
    select id, name, brand, normalized_name, normalized_brand, size_label, size_value, size_unit,
           pack_count, pack_label, form, variant, category_slug,
           encode(image_sha256, 'hex') as image_sha256_hex, image_kind,
           approved_by, approved_at, version, created_at, updated_at
    from app.products
    where id = ${id}::uuid`
  const row = rows[0] as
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
        image_sha256_hex: string | null
        image_kind: string | null
        approved_by: string | null
        approved_at: Date | null
        version: number
        created_at: Date
        updated_at: Date
      }
    | undefined
  if (row === undefined) {
    return null
  }
  return {
    id: row.id,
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
    categorySlug: row.category_slug,
    imageSha256Hex: row.image_sha256_hex,
    imageKind: row.image_kind,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at ? new Date(row.approved_at) : null,
    version: Number(row.version),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  }
}
