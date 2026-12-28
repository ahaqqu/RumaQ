import postgres, { type Sql, type TransactionSql } from 'postgres'
import type {
  CanonicalSizeUnit,
  EvidenceBbox,
  ExtractionDisposition,
  IdentityDisposition,
} from '../../domain'

// The extractions tables' only SQL home (architecture rule R3).
export type ExtractionsSql = Sql
export type ExtractionsTx = TransactionSql
export type ExtractionsSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export type RawExtractionParseStatus = 'parsed' | 'invalid_json' | 'schema_failed'

export interface RawExtractionRow {
  id: string
  campaignPageId: string
  revisionId: string
  runId: string
  promptVersionId: string
  modelReleaseId: string
  pipelineReleaseId: string
  rawResponseSha256Hex: string
  parseStatus: RawExtractionParseStatus
  parseError: string | null
  createdAt: Date
}

export interface ExtractionItemRow {
  id: string
  rawExtractionId: string
  campaignPageId: string
  tileNo: number
  rawName: string
  normalizedName: string
  rawBrand: string | null
  normalizedBrand: string
  sizeRaw: string | null
  sizeValue: number | null
  sizeUnit: CanonicalSizeUnit | null
  packCount: number
  packLabel: string | null
  form: string | null
  variant: string | null
  shelfPriceIdr: number | null
  originalPriceIdr: number | null
  memberPriceIdr: number | null
  validFrom: string | null
  validUntil: string | null
  expectedDisposition: ExtractionDisposition
  validatorWarnings: string[]
  identityDisposition: IdentityDisposition
  matchedProductId: string | null
  evidenceBbox: EvidenceBbox | null
  payloadJson: unknown
  createdAt: Date
}

export interface PageIngestContext {
  pageEvidenceSha256Hex: string
  retailerId: string
  defaultRegionId: string | null
  revisionCoverValidity: {
    rawText: string
    validFrom: string
    validUntilInclusive: string
  } | null
  extractedCoverValidity: {
    rawText: string
    validFrom: string
    validUntilInclusive: string
  } | null
}

export async function findPageIngestContext(
  sql: ExtractionsSqlOrTx,
  { revisionId, campaignPageId }: { revisionId: string; campaignPageId: string }
): Promise<PageIngestContext | null> {
  const rows = await sql`
    select
      encode(cp.evidence_sha256, 'hex') as page_evidence_sha256_hex,
      ss.retailer_id,
      ss.region_id as default_region_id,
      cr.title as revision_title,
      case when cr.valid_during is not null and not isempty(cr.valid_during) and not lower_inf(cr.valid_during)
           then lower(cr.valid_during)::text else null end as revision_valid_from,
      case when cr.valid_during is not null and not isempty(cr.valid_during) and not upper_inf(cr.valid_during)
           then (upper(cr.valid_during) - 1)::text else null end as revision_valid_until_inclusive
    from app.campaign_pages cp
    join app.campaign_revisions cr on cr.id = cp.campaign_revision_id
    join app.campaigns c on c.id = cr.campaign_id
    join app.store_sources ss on ss.id = c.store_source_id
    where cp.campaign_revision_id = ${revisionId}::uuid
      and cp.id = ${campaignPageId}::uuid`
  const r = rows[0] as
    | {
        page_evidence_sha256_hex: string
        retailer_id: string
        default_region_id: string | null
        revision_title: string | null
        revision_valid_from: string | null
        revision_valid_until_inclusive: string | null
      }
    | undefined
  if (!r) return null

  const revisionCoverValidity =
    r.revision_valid_from !== null &&
    r.revision_valid_until_inclusive !== null &&
    r.revision_valid_from <= r.revision_valid_until_inclusive
      ? {
          rawText: r.revision_title?.trim() || 'campaign_revision',
          validFrom: r.revision_valid_from,
          validUntilInclusive: r.revision_valid_until_inclusive,
        }
      : null

  const priorRows = await sql`
    select
      ei.valid_from::text as valid_from,
      ei.valid_until::text as valid_until,
      coalesce(
        nullif(btrim(ei.payload_json->'validDates'->>'literalText'), ''),
        'page_' || cp.page_no::text
      ) as raw_text
    from app.extraction_items ei
    join app.campaign_pages cp on cp.id = ei.campaign_page_id
    where cp.campaign_revision_id = ${revisionId}::uuid
      and ei.valid_from is not null
      and ei.valid_until is not null
      and ei.valid_from <= ei.valid_until
    order by
      (cp.page_no = 1) desc,
      (ei.payload_json->'validDates'->>'source' = 'campaign_cover') desc,
      (ei.payload_json->'validDates'->>'source' = 'page_header') desc,
      cp.page_no asc,
      ei.tile_no asc
    limit 1`
  const pr = priorRows[0] as
    | {
        valid_from: string
        valid_until: string
        raw_text: string
      }
    | undefined

  const extractedCoverValidity = pr
    ? {
        rawText: pr.raw_text,
        validFrom: pr.valid_from,
        validUntilInclusive: pr.valid_until,
      }
    : null

  return {
    pageEvidenceSha256Hex: r.page_evidence_sha256_hex,
    retailerId: r.retailer_id,
    defaultRegionId: r.default_region_id,
    revisionCoverValidity,
    extractedCoverValidity,
  }
}

export async function findBestRevisionValidityWindow(
  sql: ExtractionsSqlOrTx,
  revisionId: string
): Promise<{
  validFrom: string
  validUntilInclusive: string
  source: 'campaign_revision' | 'cover_page' | 'most_common_item'
} | null> {
  // 1. campaign_revisions.valid_during
  const revRows = await sql`
    select
      case when cr.valid_during is not null and not isempty(cr.valid_during) and not lower_inf(cr.valid_during)
           then lower(cr.valid_during)::text else null end as valid_from,
      case when cr.valid_during is not null and not isempty(cr.valid_during) and not upper_inf(cr.valid_during)
           then (upper(cr.valid_during) - 1)::text else null end as valid_until
    from app.campaign_revisions cr
    where cr.id = ${revisionId}::uuid`
  const rev = revRows[0] as { valid_from: string | null; valid_until: string | null } | undefined
  if (rev?.valid_from && rev?.valid_until && rev.valid_from <= rev.valid_until) {
    return {
      validFrom: rev.valid_from,
      validUntilInclusive: rev.valid_until,
      source: 'campaign_revision',
    }
  }

  // 2. Cover / page-1 printed validity
  const coverRows = await sql`
    select
      ei.valid_from::text as valid_from,
      ei.valid_until::text as valid_until
    from app.extraction_items ei
    join app.campaign_pages cp on cp.id = ei.campaign_page_id
    where cp.campaign_revision_id = ${revisionId}::uuid
      and ei.valid_from is not null
      and ei.valid_until is not null
      and ei.valid_from <= ei.valid_until
      and (
        cp.page_no = 1
        or ei.payload_json->'validDates'->>'source' in ('campaign_cover', 'page_header')
      )
    order by
      (cp.page_no = 1) desc,
      (ei.payload_json->'validDates'->>'source' = 'campaign_cover') desc,
      (ei.payload_json->'validDates'->>'source' = 'page_header') desc,
      cp.page_no asc,
      ei.tile_no asc
    limit 1`
  const cover = coverRows[0] as { valid_from: string; valid_until: string } | undefined
  if (cover) {
    return {
      validFrom: cover.valid_from,
      validUntilInclusive: cover.valid_until,
      source: 'cover_page',
    }
  }

  // 3. Most-common valid extraction_items date range in revision
  const modeRows = await sql`
    select
      ei.valid_from::text as valid_from,
      ei.valid_until::text as valid_until,
      count(*)::int as cnt
    from app.extraction_items ei
    join app.campaign_pages cp on cp.id = ei.campaign_page_id
    where cp.campaign_revision_id = ${revisionId}::uuid
      and ei.valid_from is not null
      and ei.valid_until is not null
      and ei.valid_from <= ei.valid_until
    group by ei.valid_from, ei.valid_until
    order by cnt desc, ei.valid_from asc, ei.valid_until asc
    limit 1`
  const mode = modeRows[0] as { valid_from: string; valid_until: string; cnt: number } | undefined
  if (mode) {
    return {
      validFrom: mode.valid_from,
      validUntilInclusive: mode.valid_until,
      source: 'most_common_item',
    }
  }

  return null
}

export async function insertRawExtraction(
  sql: ExtractionsSqlOrTx,
  row: {
    id: string
    campaignPageId: string
    revisionId: string
    runId: string
    promptVersionId: string
    modelReleaseId: string
    pipelineReleaseId: string
    rawResponseSha256Hex: string
    parseStatus: RawExtractionParseStatus
    parseError: string | null
  }
): Promise<RawExtractionRow> {
  const rows = await sql`
    insert into app.raw_extractions (
      id, campaign_page_id, revision_id, run_id,
      prompt_version_id, model_release_id, pipeline_release_id,
      raw_response_sha256, parse_status, parse_error
    ) values (
      ${row.id}::uuid,
      ${row.campaignPageId}::uuid,
      ${row.revisionId}::uuid,
      ${row.runId}::uuid,
      ${row.promptVersionId}::uuid,
      ${row.modelReleaseId}::uuid,
      ${row.pipelineReleaseId}::uuid,
      ${Buffer.from(row.rawResponseSha256Hex, 'hex')}::bytea,
      ${row.parseStatus},
      ${row.parseError}
    )
    returning id, campaign_page_id, revision_id, run_id,
              prompt_version_id, model_release_id, pipeline_release_id,
              encode(raw_response_sha256, 'hex') as raw_response_sha256_hex,
              parse_status, parse_error, created_at`
  const r = rows[0] as {
    id: string
    campaign_page_id: string
    revision_id: string
    run_id: string
    prompt_version_id: string
    model_release_id: string
    pipeline_release_id: string
    raw_response_sha256_hex: string
    parse_status: RawExtractionParseStatus
    parse_error: string | null
    created_at: Date
  }
  return {
    id: r.id,
    campaignPageId: r.campaign_page_id,
    revisionId: r.revision_id,
    runId: r.run_id,
    promptVersionId: r.prompt_version_id,
    modelReleaseId: r.model_release_id,
    pipelineReleaseId: r.pipeline_release_id,
    rawResponseSha256Hex: r.raw_response_sha256_hex,
    parseStatus: r.parse_status,
    parseError: r.parse_error,
    createdAt: new Date(r.created_at),
  }
}

export async function insertExtractionItem(
  sql: ExtractionsSqlOrTx,
  row: {
    id: string
    rawExtractionId: string
    campaignPageId: string
    tileNo: number
    rawName: string
    normalizedName: string
    rawBrand: string | null
    normalizedBrand: string
    sizeRaw: string | null
    sizeValue: number | null
    sizeUnit: CanonicalSizeUnit | null
    packCount: number
    packLabel: string | null
    form: string | null
    variant: string | null
    shelfPriceIdr: number | null
    originalPriceIdr: number | null
    memberPriceIdr: number | null
    validFrom: string | null
    validUntil: string | null
    expectedDisposition: ExtractionDisposition
    validatorWarnings: string[]
    identityDisposition: IdentityDisposition
    matchedProductId: string | null
    evidenceBbox: EvidenceBbox | null
    payloadJson: unknown
  }
): Promise<ExtractionItemRow> {
  const rows = await sql`
    insert into app.extraction_items (
      id, raw_extraction_id, campaign_page_id, tile_no,
      raw_name, normalized_name, raw_brand, normalized_brand,
      size_raw, size_value, size_unit, pack_count, pack_label, form, variant,
      shelf_price_idr, original_price_idr, member_price_idr,
      valid_from, valid_until, expected_disposition, validator_warnings,
      identity_disposition, matched_product_id, evidence_bbox, payload_json
    ) values (
      ${row.id}::uuid,
      ${row.rawExtractionId}::uuid,
      ${row.campaignPageId}::uuid,
      ${row.tileNo}::int,
      ${row.rawName},
      ${row.normalizedName},
      ${row.rawBrand},
      ${row.normalizedBrand},
      ${row.sizeRaw},
      ${row.sizeValue}::numeric,
      ${row.sizeUnit},
      ${row.packCount}::int,
      ${row.packLabel},
      ${row.form},
      ${row.variant},
      ${row.shelfPriceIdr}::int,
      ${row.originalPriceIdr}::int,
      ${row.memberPriceIdr}::int,
      ${row.validFrom}::date,
      ${row.validUntil}::date,
      ${row.expectedDisposition},
      ${row.validatorWarnings}::text[],
      ${row.identityDisposition},
      ${row.matchedProductId}::uuid,
      ${row.evidenceBbox}::real[],
      ${sql.json(row.payloadJson as postgres.JSONValue)}::jsonb
    )
    returning id, raw_extraction_id, campaign_page_id, tile_no,
              raw_name, normalized_name, raw_brand, normalized_brand,
              size_raw, size_value, size_unit, pack_count, pack_label, form, variant,
              shelf_price_idr, original_price_idr, member_price_idr,
              valid_from::text, valid_until::text, expected_disposition, validator_warnings,
              identity_disposition, matched_product_id, evidence_bbox, payload_json, created_at`
  const r = rows[0] as {
    id: string
    raw_extraction_id: string
    campaign_page_id: string
    tile_no: number
    raw_name: string
    normalized_name: string
    raw_brand: string | null
    normalized_brand: string
    size_raw: string | null
    size_value: string | number | null
    size_unit: CanonicalSizeUnit | null
    pack_count: number
    pack_label: string | null
    form: string | null
    variant: string | null
    shelf_price_idr: number | null
    original_price_idr: number | null
    member_price_idr: number | null
    valid_from: string | null
    valid_until: string | null
    expected_disposition: ExtractionDisposition
    validator_warnings: string[]
    identity_disposition: IdentityDisposition
    matched_product_id: string | null
    evidence_bbox: number[] | null
    payload_json: unknown
    created_at: Date
  }
  return {
    id: r.id,
    rawExtractionId: r.raw_extraction_id,
    campaignPageId: r.campaign_page_id,
    tileNo: Number(r.tile_no),
    rawName: r.raw_name,
    normalizedName: r.normalized_name,
    rawBrand: r.raw_brand,
    normalizedBrand: r.normalized_brand,
    sizeRaw: r.size_raw,
    sizeValue: r.size_value === null ? null : Number(r.size_value),
    sizeUnit: r.size_unit,
    packCount: Number(r.pack_count),
    packLabel: r.pack_label,
    form: r.form,
    variant: r.variant,
    shelfPriceIdr: r.shelf_price_idr === null ? null : Number(r.shelf_price_idr),
    originalPriceIdr: r.original_price_idr === null ? null : Number(r.original_price_idr),
    memberPriceIdr: r.member_price_idr === null ? null : Number(r.member_price_idr),
    validFrom: r.valid_from,
    validUntil: r.valid_until,
    expectedDisposition: r.expected_disposition,
    validatorWarnings: r.validator_warnings ?? [],
    identityDisposition: r.identity_disposition,
    matchedProductId: r.matched_product_id,
    evidenceBbox:
      Array.isArray(r.evidence_bbox) && r.evidence_bbox.length === 4
        ? [
            Number(r.evidence_bbox[0]),
            Number(r.evidence_bbox[1]),
            Number(r.evidence_bbox[2]),
            Number(r.evidence_bbox[3]),
          ]
        : null,
    payloadJson: r.payload_json,
    createdAt: new Date(r.created_at),
  }
}

function mapExtractionItemRow(row: unknown): ExtractionItemRow {
  const r = row as {
    id: string
    raw_extraction_id: string
    campaign_page_id: string
    tile_no: number
    raw_name: string
    normalized_name: string
    raw_brand: string | null
    normalized_brand: string
    size_raw: string | null
    size_value: string | number | null
    size_unit: CanonicalSizeUnit | null
    pack_count: number
    pack_label: string | null
    form: string | null
    variant: string | null
    shelf_price_idr: number | null
    original_price_idr: number | null
    member_price_idr: number | null
    valid_from: string | null
    valid_until: string | null
    expected_disposition: ExtractionDisposition
    validator_warnings: string[]
    identity_disposition: IdentityDisposition
    matched_product_id: string | null
    evidence_bbox: number[] | null
    payload_json: unknown
    created_at: Date
  }
  return {
    id: r.id,
    rawExtractionId: r.raw_extraction_id,
    campaignPageId: r.campaign_page_id,
    tileNo: Number(r.tile_no),
    rawName: r.raw_name,
    normalizedName: r.normalized_name,
    rawBrand: r.raw_brand,
    normalizedBrand: r.normalized_brand,
    sizeRaw: r.size_raw,
    sizeValue: r.size_value === null ? null : Number(r.size_value),
    sizeUnit: r.size_unit,
    packCount: Number(r.pack_count),
    packLabel: r.pack_label,
    form: r.form,
    variant: r.variant,
    shelfPriceIdr: r.shelf_price_idr === null ? null : Number(r.shelf_price_idr),
    originalPriceIdr: r.original_price_idr === null ? null : Number(r.original_price_idr),
    memberPriceIdr: r.member_price_idr === null ? null : Number(r.member_price_idr),
    validFrom: r.valid_from,
    validUntil: r.valid_until,
    expectedDisposition: r.expected_disposition,
    validatorWarnings: r.validator_warnings ?? [],
    identityDisposition: r.identity_disposition,
    matchedProductId: r.matched_product_id,
    evidenceBbox:
      Array.isArray(r.evidence_bbox) && r.evidence_bbox.length === 4
        ? [
            Number(r.evidence_bbox[0]),
            Number(r.evidence_bbox[1]),
            Number(r.evidence_bbox[2]),
            Number(r.evidence_bbox[3]),
          ]
        : null,
    payloadJson: r.payload_json,
    createdAt: new Date(r.created_at),
  }
}

export async function findExtractionItemById(
  sql: ExtractionsSqlOrTx,
  itemId: string
): Promise<ExtractionItemRow | null> {
  const rows = await sql`
    select id, raw_extraction_id, campaign_page_id, tile_no,
           raw_name, normalized_name, raw_brand, normalized_brand,
           size_raw, size_value, size_unit, pack_count, pack_label, form, variant,
           shelf_price_idr, original_price_idr, member_price_idr,
           valid_from::text, valid_until::text, expected_disposition, validator_warnings,
           identity_disposition, matched_product_id, evidence_bbox, payload_json, created_at
    from app.extraction_items
    where id = ${itemId}::uuid`
  return rows[0] ? mapExtractionItemRow(rows[0]) : null
}

export async function findExtractionItemByPageAndTile(
  sql: ExtractionsSqlOrTx,
  { campaignPageId, tileNo }: { campaignPageId: string; tileNo: number }
): Promise<ExtractionItemRow | null> {
  const rows = await sql`
    select ei.id, ei.raw_extraction_id, ei.campaign_page_id, ei.tile_no,
           ei.raw_name, ei.normalized_name, ei.raw_brand, ei.normalized_brand,
           ei.size_raw, ei.size_value, ei.size_unit, ei.pack_count, ei.pack_label, ei.form, ei.variant,
           ei.shelf_price_idr, ei.original_price_idr, ei.member_price_idr,
           ei.valid_from::text, ei.valid_until::text, ei.expected_disposition, ei.validator_warnings,
           ei.identity_disposition, ei.matched_product_id, ei.evidence_bbox, ei.payload_json, ei.created_at
    from app.extraction_items ei
    join app.raw_extractions re on re.id = ei.raw_extraction_id
    where ei.campaign_page_id = ${campaignPageId}::uuid
      and ei.tile_no = ${tileNo}::int
    order by re.created_at desc, ei.created_at desc
    limit 1`
  return rows[0] ? mapExtractionItemRow(rows[0]) : null
}

export async function filterUncachedProductEnrichment(
  sql: ExtractionsSqlOrTx,
  productIds: string[],
  taxonomyVersion = 'v0.4'
): Promise<{
  uncategorizedProductIds: string[]
  productIdsNeedingImageEnrichment: string[]
}> {
  const uniqueIds = [...new Set(productIds)]
  if (uniqueIds.length === 0) {
    return { uncategorizedProductIds: [], productIdsNeedingImageEnrichment: [] }
  }
  const catRows = await sql`
    select p.id
    from app.products p
    where p.id = any(${uniqueIds}::uuid[])
      and p.merged_into_product_id is null
      and p.category_slug is null
      and not exists (
        select 1 from app.category_suggestions cs
        where cs.product_id = p.id and cs.taxonomy_version = ${taxonomyVersion}
      )`
  const imgRows = await sql`
    select p.id
    from app.products p
    where p.id = any(${uniqueIds}::uuid[])
      and p.merged_into_product_id is null
      and p.image_sha256 is null
      and not exists (
        select 1 from app.product_image_candidates pic
        where pic.product_id = p.id and pic.status in ('pending', 'selected')
      )`
  return {
    uncategorizedProductIds: catRows.map((r) => String((r as { id: string }).id)),
    productIdsNeedingImageEnrichment: imgRows.map((r) => String((r as { id: string }).id)),
  }
}

export async function listExtractedPageNos(
  sql: ExtractionsSqlOrTx,
  revisionId: string
): Promise<number[]> {
  const rows = await sql`
    select distinct cp.page_no
    from app.raw_extractions re
    join app.campaign_pages cp on cp.id = re.campaign_page_id
    where re.revision_id = ${revisionId}::uuid
      and re.parse_status = 'parsed'
    order by cp.page_no asc`
  return rows.map((r) => Number((r as { page_no: number }).page_no))
}
