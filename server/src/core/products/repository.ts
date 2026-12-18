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
        image_sha256_hex: string | null
        image_kind: string | null
        approved_by: string | null
        approved_at: Date | null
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
    imageSha256Hex: r.image_sha256_hex,
    imageKind: r.image_kind,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at ? new Date(r.approved_at) : null,
    version: Number(r.version),
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
  }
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
  return mapProductRow(rows[0])
}

/** Lock a canonical product row FOR UPDATE; returns null when absent. */
export async function lockProductForUpdate(tx: ProductsTx, id: string): Promise<Product | null> {
  const rows = await tx`
    select id, name, brand, normalized_name, normalized_brand, size_label, size_value, size_unit,
           pack_count, pack_label, form, variant, category_slug,
           encode(image_sha256, 'hex') as image_sha256_hex, image_kind,
           approved_by, approved_at, version, created_at, updated_at
    from app.products
    where id = ${id}::uuid
    for update`
  return mapProductRow(rows[0])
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
}

/** Update mutable canonical display fields on `app.products` with optimistic version lock. */
export async function updateProductDisplayFieldsTx(
  tx: ProductsTx,
  input: UpdateProductDisplayFieldsInput
): Promise<Product | null> {
  const rows = await tx`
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
    returning id, name, brand, normalized_name, normalized_brand, size_label, size_value, size_unit,
              pack_count, pack_label, form, variant, category_slug,
              encode(image_sha256, 'hex') as image_sha256_hex, image_kind,
              approved_by, approved_at, version, created_at, updated_at`
  return mapProductRow(rows[0])
}
