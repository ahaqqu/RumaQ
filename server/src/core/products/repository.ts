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
  sizeLabel: string | null
  packLabel: string | null
  variant: string | null
  categorySlug: string | null
  version: number
  createdAt: Date
  updatedAt: Date
}

export interface InsertProductInput {
  id: string
  name: string
  brand?: string | null
  sizeLabel?: string | null
  packLabel?: string | null
  variant?: string | null
  categorySlug?: string | null
}

/** Insert a canonical product display row into `app.products`. */
export async function insertProduct(
  sql: ProductsSqlOrTx,
  input: InsertProductInput
): Promise<void> {
  await sql`
    insert into app.products
      (id, name, brand, size_label, pack_label, variant, category_slug)
    values (
      ${input.id}::uuid,
      ${input.name},
      ${input.brand ?? null},
      ${input.sizeLabel ?? null},
      ${input.packLabel ?? null},
      ${input.variant ?? null},
      ${input.categorySlug ?? null}
    )`
}

/** Look up a product display row by UUID; returns null when absent. */
export async function findProductById(sql: ProductsSqlOrTx, id: string): Promise<Product | null> {
  const rows = await sql`
    select id, name, brand, size_label, pack_label, variant, category_slug, version, created_at, updated_at
    from app.products
    where id = ${id}::uuid`
  const row = rows[0] as
    | {
        id: string
        name: string
        brand: string | null
        size_label: string | null
        pack_label: string | null
        variant: string | null
        category_slug: string | null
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
    sizeLabel: row.size_label,
    packLabel: row.pack_label,
    variant: row.variant,
    categorySlug: row.category_slug,
    version: Number(row.version),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  }
}
