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
  defaultRegionId: string | null
  pageEvidenceSha256Hex: string
  coverageState: string
  revisionValidFrom: string | null
  revisionValidUntilInclusive: string | null
  sourceTileId: string | null
  sourceTileDisposition: string | null
  sourceTileReasonCode: string | null
  validatorWarnings: string[]
  itemNotes: string | null
}

export interface TileSplitContextRow {
  tileId: string
  revisionId: string
  coverageState: string
  pageId: string
  tileNo: number
  disposition: string | null
  reasonCode: string | null
  retailerId: string
  defaultRegionId: string | null
  pageEvidenceSha256Hex: string
  revisionValidFrom: string | null
  revisionValidUntilInclusive: string | null
  extractionItemId: string | null
  rawName: string | null
  validatorWarnings: string[]
  itemNotes: string | null
}

export interface MultiSizeCanonicalizationCandidateRow {
  extractionItemId: string
  sourceTileId: string
  rawName: string
  sourceTileDisposition: string | null
  sourceTileReasonCode: string | null
  validatorWarnings: string[]
  itemNotes: string | null
  canonicalization: ExtractionItemCanonicalizationRow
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
      ei.validator_warnings,
      ei.payload_json->>'notes' as item_notes,
      ss.retailer_id,
      ss.region_id as default_region_id,
      encode(cp.evidence_sha256, 'hex') as page_evidence_sha256_hex,
      cr.coverage_state::text as coverage_state,
      case when cr.valid_during is not null and not isempty(cr.valid_during) and not lower_inf(cr.valid_during)
           then lower(cr.valid_during)::text else null end as revision_valid_from,
      case when cr.valid_during is not null and not isempty(cr.valid_during) and not upper_inf(cr.valid_during)
           then (upper(cr.valid_during) - 1)::text else null end as revision_valid_until_inclusive,
      st.id as source_tile_id,
      st.disposition::text as source_tile_disposition,
      st.reason_code as source_tile_reason_code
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
      validator_warnings: string[] | null
      item_notes: string | null
      retailer_id: string
      default_region_id: string | null
      page_evidence_sha256_hex: string
      coverage_state: string
      revision_valid_from: string | null
      revision_valid_until_inclusive: string | null
      source_tile_id: string | null
      source_tile_disposition: string | null
      source_tile_reason_code: string | null
    }
    return {
      extractionItemId: r.extraction_item_id,
      revisionId: r.revision_id,
      campaignPageId: r.campaign_page_id,
      tileNo: Number(r.tile_no),
      rawName: r.raw_name,
      retailerId: r.retailer_id,
      defaultRegionId: r.default_region_id,
      pageEvidenceSha256Hex: r.page_evidence_sha256_hex,
      coverageState: r.coverage_state,
      revisionValidFrom: r.revision_valid_from,
      revisionValidUntilInclusive: r.revision_valid_until_inclusive,
      sourceTileId: r.source_tile_id,
      sourceTileDisposition: r.source_tile_disposition,
      sourceTileReasonCode: r.source_tile_reason_code,
      validatorWarnings: r.validator_warnings ?? [],
      itemNotes: r.item_notes,
    }
  })
}

export async function findTileSplitContext(
  sql: CanonicalizationsSqlOrTx,
  tileId: string
): Promise<TileSplitContextRow | null> {
  const rows = await sql`
    select
      st.id as tile_id,
      st.campaign_revision_id as revision_id,
      cr.coverage_state::text as coverage_state,
      st.page_id,
      st.tile_no,
      st.disposition::text as disposition,
      st.reason_code,
      ss.retailer_id,
      ss.region_id as default_region_id,
      encode(cp.evidence_sha256, 'hex') as page_evidence_sha256_hex,
      case when cr.valid_during is not null and not isempty(cr.valid_during) and not lower_inf(cr.valid_during)
           then lower(cr.valid_during)::text else null end as revision_valid_from,
      case when cr.valid_during is not null and not isempty(cr.valid_during) and not upper_inf(cr.valid_during)
           then (upper(cr.valid_during) - 1)::text else null end as revision_valid_until_inclusive,
      ei.id as extraction_item_id,
      ei.raw_name,
      ei.validator_warnings,
      ei.payload_json->>'notes' as item_notes
    from app.source_tiles st
    join app.campaign_revisions cr on cr.id = st.campaign_revision_id
    join app.campaigns c on c.id = cr.campaign_id
    join app.store_sources ss on ss.id = c.store_source_id
    join app.campaign_pages cp on cp.id = st.page_id and cp.campaign_revision_id = st.campaign_revision_id
    left join lateral (
      select ei2.id, ei2.raw_name, ei2.validator_warnings, ei2.payload_json
      from app.extraction_items ei2
      join app.raw_extractions re2 on re2.id = ei2.raw_extraction_id
      where ei2.campaign_page_id = st.page_id and ei2.tile_no = st.tile_no
      order by re2.created_at desc, ei2.created_at desc
      limit 1
    ) ei on true
    where st.id = ${tileId}::uuid`
  const r = rows[0] as
    | {
        tile_id: string
        revision_id: string
        coverage_state: string
        page_id: string
        tile_no: number
        disposition: string | null
        reason_code: string | null
        retailer_id: string
        default_region_id: string | null
        page_evidence_sha256_hex: string
        revision_valid_from: string | null
        revision_valid_until_inclusive: string | null
        extraction_item_id: string | null
        raw_name: string | null
        validator_warnings: string[] | null
        item_notes: string | null
      }
    | undefined
  if (!r) return null
  return {
    tileId: r.tile_id,
    revisionId: r.revision_id,
    coverageState: r.coverage_state,
    pageId: r.page_id,
    tileNo: Number(r.tile_no),
    disposition: r.disposition,
    reasonCode: r.reason_code,
    retailerId: r.retailer_id,
    defaultRegionId: r.default_region_id,
    pageEvidenceSha256Hex: r.page_evidence_sha256_hex,
    revisionValidFrom: r.revision_valid_from,
    revisionValidUntilInclusive: r.revision_valid_until_inclusive,
    extractionItemId: r.extraction_item_id,
    rawName: r.raw_name,
    validatorWarnings: r.validator_warnings ?? [],
    itemNotes: r.item_notes,
  }
}

export async function listMultiSizeCanonicalizationCandidatesForRevision(
  sql: CanonicalizationsSqlOrTx,
  revisionId: string
): Promise<MultiSizeCanonicalizationCandidateRow[]> {
  const rows = await sql`
    with latest_canon as (
      select distinct on (eic.extraction_item_id)
             eic.id, eic.extraction_item_id, eic.provider_call_id, eic.prompt_version_id,
             eic.canonical_brand, eic.canonical_name, eic.canonical_variant,
             eic.size_value, eic.size_unit, eic.pack_count, eic.size_label, eic.pack_label, eic.form,
             eic.is_multi_size_bundle, eic.suggested_split_skus, eic.notes, eic.created_at,
             ei.raw_name, ei.validator_warnings, ei.payload_json->>'notes' as item_notes,
             st.id as source_tile_id, st.disposition::text as source_tile_disposition, st.reason_code as source_tile_reason_code
      from app.extraction_item_canonicalizations eic
      join app.extraction_items ei on ei.id = eic.extraction_item_id
      join app.campaign_pages cp on cp.id = ei.campaign_page_id
      join app.source_tiles st on st.page_id = ei.campaign_page_id and st.tile_no = ei.tile_no
      where cp.campaign_revision_id = ${revisionId}::uuid
      order by eic.extraction_item_id, eic.created_at desc, eic.id desc
    )
    select *
    from latest_canon lc
    where lc.is_multi_size_bundle = true
      and (
        exists (
          select 1 from app.review_tasks rt
          where rt.state = 'open'
            and (
              (rt.subject_type = 'source_tile' and rt.subject_id = lc.source_tile_id)
              or (rt.subject_type = 'extraction_item' and rt.subject_id = lc.extraction_item_id)
            )
        )
      )`
  return rows.map((raw) => {
    const r = raw as {
      extraction_item_id: string
      source_tile_id: string
      raw_name: string
      source_tile_disposition: string | null
      source_tile_reason_code: string | null
      validator_warnings: string[] | null
      item_notes: string | null
    }
    return {
      extractionItemId: r.extraction_item_id,
      sourceTileId: r.source_tile_id,
      rawName: r.raw_name,
      sourceTileDisposition: r.source_tile_disposition,
      sourceTileReasonCode: r.source_tile_reason_code,
      validatorWarnings: r.validator_warnings ?? [],
      itemNotes: r.item_notes,
      canonicalization: mapCanonicalizationRow(raw),
    }
  })
}
