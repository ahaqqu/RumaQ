import postgres, { type Sql, type TransactionSql } from 'postgres'
import type {
  CanonicalPackLabelWire,
  CanonicalSizeUnitWire,
  SuggestedSplitSkuWire,
} from '../../contract'

// The canonicalizations table's only SQL home (architecture rule R3).
export type CanonicalizationsSql = Sql
export type CanonicalizationsTx = TransactionSql
export type CanonicalizationsSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export interface ExtractionItemCanonicalizationRow {
  id: string
  extractionItemId: string
  providerCallId: string
  promptVersionId: string
  canonicalBrand: string | null
  canonicalName: string
  canonicalVariant: string | null
  sizeValue: number | null
  sizeUnit: CanonicalSizeUnitWire | null
  packCount: number
  sizeLabel: string | null
  packLabel: CanonicalPackLabelWire | null
  form: string | null
  isMultiSizeBundle: boolean
  suggestedSplitSkus: SuggestedSplitSkuWire[]
  notes: string | null
  createdAt: Date
}

export interface CanonicalizationItemContextRow {
  extractionItemId: string
  revisionId: string
  campaignPageId: string
  tileNo: number
  rawName: string
  retailerId: string
  sourceTileId: string | null
  sourceTileDisposition: string | null
}

function mapCanonicalizationRow(row: unknown): ExtractionItemCanonicalizationRow {
  const r = row as {
    id: string
    extraction_item_id: string
    provider_call_id: string
    prompt_version_id: string
    canonical_brand: string | null
    canonical_name: string
    canonical_variant: string | null
    size_value: string | number | null
    size_unit: CanonicalSizeUnitWire | null
    pack_count: number
    size_label: string | null
    pack_label: CanonicalPackLabelWire | null
    form: string | null
    is_multi_size_bundle: boolean
    suggested_split_skus: SuggestedSplitSkuWire[] | string
    notes: string | null
    created_at: Date
  }
  const splitSkus =
    typeof r.suggested_split_skus === 'string'
      ? (JSON.parse(r.suggested_split_skus) as SuggestedSplitSkuWire[])
      : (r.suggested_split_skus ?? [])
  return {
    id: r.id,
    extractionItemId: r.extraction_item_id,
    providerCallId: r.provider_call_id,
    promptVersionId: r.prompt_version_id,
    canonicalBrand: r.canonical_brand,
    canonicalName: r.canonical_name,
    canonicalVariant: r.canonical_variant,
    sizeValue: r.size_value === null ? null : Number(r.size_value),
    sizeUnit: r.size_unit,
    packCount: Number(r.pack_count),
    sizeLabel: r.size_label,
    packLabel: r.pack_label,
    form: r.form,
    isMultiSizeBundle: Boolean(r.is_multi_size_bundle),
    suggestedSplitSkus: Array.isArray(splitSkus) ? splitSkus : [],
    notes: r.notes,
    createdAt: new Date(r.created_at),
  }
}

export async function insertExtractionItemCanonicalization(
  sql: CanonicalizationsSqlOrTx,
  row: {
    id: string
    extractionItemId: string
    providerCallId: string
    promptVersionId: string
    canonicalBrand: string | null
    canonicalName: string
    canonicalVariant: string | null
    sizeValue: number | null
    sizeUnit: CanonicalSizeUnitWire | null
    packCount: number
    sizeLabel: string | null
    packLabel: CanonicalPackLabelWire | null
    form: string | null
    isMultiSizeBundle: boolean
    suggestedSplitSkus: SuggestedSplitSkuWire[]
    notes: string | null
  }
): Promise<ExtractionItemCanonicalizationRow> {
  const rows = await sql`
    insert into app.extraction_item_canonicalizations (
      id, extraction_item_id, provider_call_id, prompt_version_id,
      canonical_brand, canonical_name, canonical_variant,
      size_value, size_unit, pack_count, size_label, pack_label, form,
      is_multi_size_bundle, suggested_split_skus, notes
    ) values (
      ${row.id}::uuid,
      ${row.extractionItemId}::uuid,
      ${row.providerCallId}::uuid,
      ${row.promptVersionId}::uuid,
      ${row.canonicalBrand},
      ${row.canonicalName},
      ${row.canonicalVariant},
      ${row.sizeValue}::numeric,
      ${row.sizeUnit},
      ${row.packCount}::int,
      ${row.sizeLabel},
      ${row.packLabel},
      ${row.form},
      ${row.isMultiSizeBundle},
      ${sql.json(row.suggestedSplitSkus as unknown as postgres.JSONValue)}::jsonb,
      ${row.notes}
    )
    returning id, extraction_item_id, provider_call_id, prompt_version_id,
              canonical_brand, canonical_name, canonical_variant,
              size_value, size_unit, pack_count, size_label, pack_label, form,
              is_multi_size_bundle, suggested_split_skus, notes, created_at`
  return mapCanonicalizationRow(rows[0])
}

export async function findLatestCanonicalizationByExtractionItem(
  sql: CanonicalizationsSqlOrTx,
  extractionItemId: string
): Promise<ExtractionItemCanonicalizationRow | null> {
  const rows = await sql`
    select id, extraction_item_id, provider_call_id, prompt_version_id,
           canonical_brand, canonical_name, canonical_variant,
           size_value, size_unit, pack_count, size_label, pack_label, form,
           is_multi_size_bundle, suggested_split_skus, notes, created_at
    from app.extraction_item_canonicalizations
    where extraction_item_id = ${extractionItemId}::uuid
    order by created_at desc, id desc
    limit 1`
  return rows[0] ? mapCanonicalizationRow(rows[0]) : null
}

export async function listLatestCanonicalizationsByExtractionItems(
  sql: CanonicalizationsSqlOrTx,
  extractionItemIds: string[]
): Promise<ExtractionItemCanonicalizationRow[]> {
  if (extractionItemIds.length === 0) return []
  const rows = await sql`
    select distinct on (extraction_item_id)
           id, extraction_item_id, provider_call_id, prompt_version_id,
           canonical_brand, canonical_name, canonical_variant,
           size_value, size_unit, pack_count, size_label, pack_label, form,
           is_multi_size_bundle, suggested_split_skus, notes, created_at
    from app.extraction_item_canonicalizations
    where extraction_item_id = any(${extractionItemIds}::uuid[])
    order by extraction_item_id, created_at desc, id desc`
  return rows.map(mapCanonicalizationRow)
}

export async function listCanonicalizationItemContexts(
  sql: CanonicalizationsSqlOrTx,
  extractionItemIds: string[]
): Promise<CanonicalizationItemContextRow[]> {
  if (extractionItemIds.length === 0) return []
  const rows = await sql`
    select
      ei.id as extraction_item_id,
      cp.campaign_revision_id as revision_id,
      ei.campaign_page_id,
      ei.tile_no,
      ei.raw_name,
      ss.retailer_id,
      st.id as source_tile_id,
      st.disposition::text as source_tile_disposition
    from app.extraction_items ei
    join app.campaign_pages cp on cp.id = ei.campaign_page_id
    join app.campaign_revisions cr on cr.id = cp.campaign_revision_id
    join app.campaigns c on c.id = cr.campaign_id
    join app.store_sources ss on ss.id = c.store_source_id
    left join app.source_tiles st
      on st.page_id = ei.campaign_page_id and st.tile_no = ei.tile_no
    where ei.id = any(${extractionItemIds}::uuid[])`
  return rows.map((raw) => {
    const r = raw as {
      extraction_item_id: string
      revision_id: string
      campaign_page_id: string
      tile_no: number
      raw_name: string
      retailer_id: string
      source_tile_id: string | null
      source_tile_disposition: string | null
    }
    return {
      extractionItemId: r.extraction_item_id,
      revisionId: r.revision_id,
      campaignPageId: r.campaign_page_id,
      tileNo: Number(r.tile_no),
      rawName: r.raw_name,
      retailerId: r.retailer_id,
      sourceTileId: r.source_tile_id,
      sourceTileDisposition: r.source_tile_disposition,
    }
  })
}
