import type { Sql, TransactionSql } from 'postgres'
import type {
  CanonicalSizeUnit,
  EvidenceBbox,
  ExtractionDisposition,
  IdentityDisposition,
} from '../../domain'
import type { ReviewQueue } from '../costs'
import { extractNonPromoManifestFields } from '../non-promo-flags'
import type { ReviewQueueCounts } from '../review'

// The admin read-projections' SQL home (architecture rule R3).
// All current-offer pointer reads live in `core/publication/repository.ts` (R15).
export type AdminSql = Sql
export type AdminTx = TransactionSql
export type AdminSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export interface AdminReviewRevisionSummary {
  id: string
  campaignId: string
  sourceCampaignRef: string
  title: string
  storeSourceId: string
  storeName: string | null
  storeSourceVersion: number
  coverageState: string
  version: number
  pageCount: number
  openTaskCount: number
}

function taskRevisionJoinsSql(sql: AdminSqlOrTx) {
  return sql`
    left join app.source_tiles st
      on rt.subject_type = 'source_tile' and st.id = rt.subject_id
    left join app.raw_extractions re_raw
      on rt.subject_type = 'raw_extraction' and re_raw.id = rt.subject_id
    left join app.extraction_items ei_direct
      on rt.subject_type = 'extraction_item' and ei_direct.id = rt.subject_id
    left join app.campaign_pages cp_ei
      on cp_ei.id = ei_direct.campaign_page_id
    left join app.offer_versions ov_sub
      on rt.subject_type = 'offer_version' and ov_sub.id = rt.subject_id
    left join app.campaign_revisions cr_direct
      on rt.subject_type = 'campaign_revision' and cr_direct.id = rt.subject_id
  `
}

function resolvedTaskRevisionIdExpr(sql: AdminSqlOrTx) {
  return sql`coalesce(
    st.campaign_revision_id,
    re_raw.revision_id,
    cp_ei.campaign_revision_id,
    ov_sub.campaign_revision_id,
    cr_direct.id
  )`
}

function openReviewTaskRevisionsCte(sql: AdminSqlOrTx) {
  return sql`
    select
      rt.id as task_id,
      rt.queue,
      ${resolvedTaskRevisionIdExpr(sql)} as resolved_revision_id
    from app.review_tasks rt
    ${taskRevisionJoinsSql(sql)}
    where rt.state = 'open'
      and rt.queue in ('coverage', 'extraction', 'identity', 'category', 'publication')
  `
}

export interface QueueTaskSummaryRow {
  id: string
  queue: ReviewQueue
  subjectType: string
  subjectId: string
  state: 'open' | 'decided'
  version: number
  createdAt: Date
  title: string
  subtitle: string | null
  campaignRevisionId: string | null
  storeSourceId: string | null
  storeName: string | null
  pageNo: number | null
  tileNo: number | null
  disposition: string | null
  reasonCode: string | null
  identityDisposition: string | null
  warnings: string[]
  suggestedCategorySlug: string | null
  suggestedCategoryConfidence: number | null
}

export async function queryAdminQueueTasks(
  sql: AdminSqlOrTx,
  input: {
    queue?: ReviewQueue
    state?: 'open' | 'decided' | 'all'
    revisionId?: string
    limit?: number
  }
): Promise<QueueTaskSummaryRow[]> {
  const stateFilter = input.state ?? 'open'
  const limit = Math.max(1, Math.min(200, input.limit ?? 50))
  const rows = await sql`
    select
      rt.id,
      rt.queue,
      rt.subject_type,
      rt.subject_id,
      rt.state,
      rt.version,
      rt.created_at,
      -- Resolve campaign revision context across subject types
      ${resolvedTaskRevisionIdExpr(sql)} as resolved_revision_id,
      ss.id as store_source_id,
      ss.name as store_name,
      coalesce(cp_st.page_no, cp_raw.page_no, cp_ei.page_no, cp_ov.page_no) as page_no,
      coalesce(st.tile_no, ei_direct.tile_no, st_ov.tile_no) as tile_no,
      coalesce(st.disposition::text, st_ei.disposition::text, st_ov.disposition::text) as disposition,
      coalesce(st.reason_code, st_ei.reason_code, st_ov.reason_code) as reason_code,
      coalesce(ei_direct.identity_disposition, ei_st.identity_disposition) as identity_disposition,
      coalesce(ei_direct.validator_warnings, ei_st.validator_warnings, '{}'::text[]) as warnings,
      cs.suggested_slug as suggested_category_slug,
      cs.confidence as suggested_category_confidence,
      coalesce(
        ei_direct.raw_name,
        ei_st.raw_name,
        prod_sub.name,
        prod_ov.name,
        cr_direct.title,
        case when pb.id is not null then 'Publication batch ' || left(pb.id::text, 8) else null end,
        case when re_raw.id is not null then 'Raw extraction (' || re_raw.parse_status || ')' else null end,
        rt.subject_type || ' ' || left(rt.subject_id::text, 8)
      ) as title,
      coalesce(
        c.source_campaign_ref,
        prod_sub.brand,
        pb.state::text
      ) as subtitle
    from app.review_tasks rt
    ${taskRevisionJoinsSql(sql)}
    -- source_tile context
    left join app.campaign_pages cp_st
      on cp_st.id = st.page_id and cp_st.campaign_revision_id = st.campaign_revision_id
    left join lateral (
      select ei.raw_name, ei.identity_disposition, ei.validator_warnings, ei.id
      from app.extraction_items ei
      join app.raw_extractions re2 on re2.id = ei.raw_extraction_id
      where ei.campaign_page_id = st.page_id and ei.tile_no = st.tile_no
      order by re2.created_at desc, ei.created_at desc
      limit 1
    ) ei_st on rt.subject_type = 'source_tile'
    -- raw_extraction context
    left join app.campaign_pages cp_raw
      on cp_raw.id = re_raw.campaign_page_id and cp_raw.campaign_revision_id = re_raw.revision_id
    -- extraction_item context
    left join app.source_tiles st_ei
      on st_ei.page_id = ei_direct.campaign_page_id and st_ei.tile_no = ei_direct.tile_no
    -- offer_version context (e.g. split_tile identity tasks)
    left join app.offers o_sub
      on o_sub.id = ov_sub.offer_id
    left join app.source_tiles st_ov
      on st_ov.id = o_sub.source_tile_id
    left join app.campaign_pages cp_ov
      on cp_ov.id = st_ov.page_id and cp_ov.campaign_revision_id = st_ov.campaign_revision_id
    left join app.products prod_ov
      on prod_ov.id = ov_sub.product_id
    -- product subject
    left join app.products prod_sub
      on rt.subject_type = 'product' and prod_sub.id = rt.subject_id
    -- publication_batch subject
    left join app.publication_batches pb
      on rt.subject_type = 'publication_batch' and pb.id = rt.subject_id
    -- category suggestion (latest suggestion per subject + taxonomy v0.4)
    left join lateral (
      select cs1.suggested_slug, cs1.confidence
      from app.category_suggestions cs1
      where cs1.taxonomy_version = 'v0.4'
        and (
          (rt.subject_type = 'product' and cs1.product_id = rt.subject_id)
          or (rt.subject_type = 'extraction_item' and cs1.extraction_item_id = rt.subject_id)
        )
      order by cs1.created_at desc, cs1.id desc
      limit 1
    ) cs on true
    -- campaign + store source metadata
    left join app.campaign_revisions cr
      on cr.id = ${resolvedTaskRevisionIdExpr(sql)}
    left join app.campaigns c on c.id = cr.campaign_id
    left join app.store_sources ss on ss.id = c.store_source_id
    where rt.queue in ('coverage', 'extraction', 'identity', 'category', 'publication')
      and (${input.queue ?? null}::text is null or rt.queue = ${input.queue ?? null})
      and (${stateFilter}::text = 'all' or rt.state = ${stateFilter})
      and (
        ${input.revisionId ?? null}::uuid is null
        or cr.id = ${input.revisionId ?? null}::uuid
      )
    order by rt.created_at asc, rt.id asc
    limit ${limit}::int`

  return rows.map((raw) => {
    const r = raw as {
      id: string
      queue: ReviewQueue
      subject_type: string
      subject_id: string
      state: 'open' | 'decided'
      version: number
      created_at: Date
      resolved_revision_id: string | null
      store_source_id: string | null
      store_name: string | null
      page_no: number | null
      tile_no: number | null
      disposition: string | null
      reason_code: string | null
      identity_disposition: string | null
      warnings: string[] | null
      suggested_category_slug: string | null
      suggested_category_confidence: string | number | null
      title: string
      subtitle: string | null
    }
    return {
      id: r.id,
      queue: r.queue,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      state: r.state,
      version: Number(r.version),
      createdAt: new Date(r.created_at),
      title: r.title,
      subtitle: r.subtitle,
      campaignRevisionId: r.resolved_revision_id,
      storeSourceId: r.store_source_id,
      storeName: r.store_name,
      pageNo: r.page_no === null ? null : Number(r.page_no),
      tileNo: r.tile_no === null ? null : Number(r.tile_no),
      disposition: r.disposition,
      reasonCode: r.reason_code,
      identityDisposition: r.identity_disposition,
      warnings: r.warnings ?? [],
      suggestedCategorySlug: r.suggested_category_slug,
      suggestedCategoryConfidence:
        r.suggested_category_confidence === null ? null : Number(r.suggested_category_confidence),
    }
  })
}

export async function queryOpenReviewQueueCountsByRevision(
  sql: AdminSqlOrTx,
  revisionId: string
): Promise<ReviewQueueCounts> {
  const rows = await sql`
    with open_task_revisions as (
      ${openReviewTaskRevisionsCte(sql)}
    )
    select queue, count(*)::int as cnt
    from open_task_revisions
    where resolved_revision_id = ${revisionId}::uuid
    group by queue`
  const counts: ReviewQueueCounts = {
    coverage: 0,
    extraction: 0,
    identity: 0,
    category: 0,
    publication: 0,
    totalOpen: 0,
  }
  for (const raw of rows) {
    const r = raw as { queue: keyof Omit<ReviewQueueCounts, 'totalOpen'>; cnt: number }
    const n = Number(r.cnt)
    counts[r.queue] = n
    counts.totalOpen += n
  }
  return counts
}

export async function listAdminReviewRevisions(
  sql: AdminSqlOrTx
): Promise<AdminReviewRevisionSummary[]> {
  const rows = await sql`
    with recent_revisions as (
      select
        cr.id,
        cr.campaign_id,
        c.source_campaign_ref,
        coalesce(cr.title, c.source_campaign_ref) as title,
        ss.id as store_source_id,
        ss.name as store_name,
        ss.version as store_source_version,
        cr.coverage_state::text as coverage_state,
        cr.version,
        cr.created_at
      from app.campaign_revisions cr
      join app.campaigns c on c.id = cr.campaign_id
      left join app.store_sources ss on ss.id = c.store_source_id
      order by cr.created_at desc, cr.id desc
      limit 50
    ),
    page_counts as (
      select cp.campaign_revision_id as revision_id, count(*)::int as page_count
      from app.campaign_pages cp
      where cp.campaign_revision_id in (select id from recent_revisions)
      group by cp.campaign_revision_id
    ),
    open_task_revisions as (
      ${openReviewTaskRevisionsCte(sql)}
    ),
    open_task_counts as (
      select
        otr.resolved_revision_id as revision_id,
        count(*)::int as open_task_count
      from open_task_revisions otr
      where otr.resolved_revision_id in (select id from recent_revisions)
      group by otr.resolved_revision_id
    )
    select
      rr.id,
      rr.campaign_id,
      rr.source_campaign_ref,
      rr.title,
      rr.store_source_id,
      rr.store_name,
      rr.store_source_version,
      rr.coverage_state,
      rr.version,
      coalesce(pc.page_count, 0)::int as page_count,
      coalesce(otc.open_task_count, 0)::int as open_task_count
    from recent_revisions rr
    left join page_counts pc on pc.revision_id = rr.id
    left join open_task_counts otc on otc.revision_id = rr.id
    order by rr.created_at desc, rr.id desc`

  return rows.map((raw) => {
    const r = raw as {
      id: string
      campaign_id: string
      source_campaign_ref: string
      title: string
      store_source_id: string
      store_name: string | null
      store_source_version: number
      coverage_state: string
      version: number
      page_count: number
      open_task_count: number
    }
    return {
      id: r.id,
      campaignId: r.campaign_id,
      sourceCampaignRef: r.source_campaign_ref,
      title: r.title,
      storeSourceId: r.store_source_id,
      storeName: r.store_name,
      storeSourceVersion: Number(r.store_source_version),
      coverageState: r.coverage_state,
      version: Number(r.version),
      pageCount: Number(r.page_count),
      openTaskCount: Number(r.open_task_count),
    }
  })
}

export interface CampaignRevisionContextRow {
  campaignId: string
  campaignRevisionId: string
  revisionNo: number
  revisionVersion: number
  coverageState: string
  discoveredPages: number
  discoveredTiles: number | null
  title: string | null
  validFrom: string | null
  validUntilInclusive: string | null
  storeSourceId: string
  storeCode: string
  storeName: string
  publicVisibility: string
  runMode: string
  retailerId: string
  retailerSlug: string
  retailerName: string
  defaultRegionId: string | null
  sourceCaption: string | null
  sourcePermalink: string | null
}

export async function findCampaignRevisionContext(
  sql: AdminSqlOrTx,
  revisionId: string
): Promise<CampaignRevisionContextRow | null> {
  const rows = await sql`
    select
      c.id as campaign_id,
      c.source_campaign_ref,
      cr.id as campaign_revision_id,
      cr.revision_no,
      cr.version as revision_version,
      cr.coverage_state::text as coverage_state,
      cr.discovered_pages,
      cr.discovered_tiles,
      cr.title,
      cr.manifest,
      case when cr.valid_during is not null and not isempty(cr.valid_during)
           then lower(cr.valid_during)::text else null end as valid_from,
      case when cr.valid_during is not null and not isempty(cr.valid_during) and not upper_inf(cr.valid_during)
           then (upper(cr.valid_during) - 1)::text else null end as valid_until_inclusive,
      ss.id as store_source_id,
      ss.store_code,
      ss.name as store_name,
      ss.public_visibility,
      ss.run_mode::text as run_mode,
      ss.region_id as default_region_id,
      r.id as retailer_id,
      r.slug as retailer_slug,
      r.name as retailer_name
    from app.campaign_revisions cr
    join app.campaigns c on c.id = cr.campaign_id
    join app.store_sources ss on ss.id = c.store_source_id
    join app.retailers r on r.id = ss.retailer_id
    where cr.id = ${revisionId}::uuid`
  const row = rows[0] as
    | {
        campaign_id: string
        source_campaign_ref: string
        campaign_revision_id: string
        revision_no: number
        revision_version: number
        coverage_state: string
        discovered_pages: number
        discovered_tiles: number | null
        title: string | null
        manifest: unknown
        valid_from: string | null
        valid_until_inclusive: string | null
        store_source_id: string
        store_code: string
        store_name: string
        public_visibility: string
        run_mode: string
        default_region_id: string | null
        retailer_id: string
        retailer_slug: string
        retailer_name: string
      }
    | undefined
  if (!row) return null
  const manifestMeta = extractNonPromoManifestFields(row.manifest, row.source_campaign_ref)
  return {
    campaignId: row.campaign_id,
    campaignRevisionId: row.campaign_revision_id,
    revisionNo: Number(row.revision_no),
    revisionVersion: Number(row.revision_version),
    coverageState: row.coverage_state,
    discoveredPages: Number(row.discovered_pages),
    discoveredTiles: row.discovered_tiles === null ? null : Number(row.discovered_tiles),
    title: row.title,
    validFrom: row.valid_from,
    validUntilInclusive: row.valid_until_inclusive,
    storeSourceId: row.store_source_id,
    storeCode: row.store_code,
    storeName: row.store_name,
    publicVisibility: row.public_visibility,
    runMode: row.run_mode,
    defaultRegionId: row.default_region_id,
    retailerId: row.retailer_id,
    retailerSlug: row.retailer_slug,
    retailerName: row.retailer_name,
    sourceCaption: manifestMeta.caption,
    sourcePermalink: manifestMeta.permalink,
  }
}

export interface BrochurePageEvidenceRow {
  pageId: string
  revisionId: string
  pageNo: number
  sha256Hex: string
  sourceUrl: string | null
  mimeType: string
  attribution: string | null
}

export async function findBrochurePageById(
  sql: AdminSqlOrTx,
  pageId: string
): Promise<BrochurePageEvidenceRow | null> {
  const rows = await sql`
    select
      cp.id as page_id,
      cp.campaign_revision_id as revision_id,
      cp.page_no,
      encode(cp.evidence_sha256, 'hex') as sha256_hex,
      ea.source_url,
      ea.mime_type,
      ea.attribution
    from app.campaign_pages cp
    join app.evidence_assets ea on ea.sha256 = cp.evidence_sha256
    where cp.id = ${pageId}::uuid`
  const r = rows[0] as
    | {
        page_id: string
        revision_id: string
        page_no: number
        sha256_hex: string
        source_url: string | null
        mime_type: string
        attribution: string | null
      }
    | undefined
  if (!r) return null
  return {
    pageId: r.page_id,
    revisionId: r.revision_id,
    pageNo: Number(r.page_no),
    sha256Hex: r.sha256_hex,
    sourceUrl: r.source_url,
    mimeType: r.mime_type,
    attribution: r.attribution,
  }
}

export async function findRawExtractionById(sql: AdminSqlOrTx, rawExtractionId: string) {
  const rows = await sql`
    select id, campaign_page_id, revision_id, run_id,
           encode(raw_response_sha256, 'hex') as raw_response_sha256_hex,
           parse_status, parse_error, created_at
    from app.raw_extractions
    where id = ${rawExtractionId}::uuid`
  const r = rows[0] as
    | {
        id: string
        campaign_page_id: string
        revision_id: string
        run_id: string
        raw_response_sha256_hex: string
        parse_status: 'parsed' | 'invalid_json' | 'schema_failed'
        parse_error: string | null
        created_at: Date
      }
    | undefined
  if (!r) return null
  return {
    id: r.id,
    campaignPageId: r.campaign_page_id,
    revisionId: r.revision_id,
    runId: r.run_id,
    rawResponseSha256Hex: r.raw_response_sha256_hex,
    parseStatus: r.parse_status,
    parseError: r.parse_error,
    createdAt: new Date(r.created_at),
  }
}

export async function findLatestExtractionItemForProduct(
  sql: AdminSqlOrTx,
  productId: string
): Promise<{
  extractionItemId: string
  campaignPageId: string
  revisionId: string
  tileNo: number
} | null> {
  const rows = await sql`
    select
      ei.id as extraction_item_id,
      ei.campaign_page_id,
      cp.campaign_revision_id as revision_id,
      ei.tile_no
    from app.extraction_items ei
    join app.campaign_pages cp on cp.id = ei.campaign_page_id
    where ei.matched_product_id = ${productId}::uuid
    order by ei.created_at desc
    limit 1`
  const r = rows[0] as
    | {
        extraction_item_id: string
        campaign_page_id: string
        revision_id: string
        tile_no: number
      }
    | undefined
  if (!r) return null
  return {
    extractionItemId: r.extraction_item_id,
    campaignPageId: r.campaign_page_id,
    revisionId: r.revision_id,
    tileNo: Number(r.tile_no),
  }
}

export interface HydratedIdentityCandidateRow {
  rank: number
  productId: string
  name: string
  brand: string | null
  sizeLabel: string | null
  sizeValue: number | null
  sizeUnit: CanonicalSizeUnit | null
  packCount: number
  packLabel: string | null
  form: string | null
  variant: string | null
  categorySlug: string | null
  approved: boolean
  trgmSimilarity: number
  aliasSimilarity: number | null
  blockingPassed: boolean
  blockingReasons: string[]
}

export async function listHydratedIdentityCandidates(
  sql: AdminSqlOrTx,
  extractionItemId: string
): Promise<HydratedIdentityCandidateRow[]> {
  const rows = await sql`
    with preferred_stage as (
      select case
        when exists (
          select 1
          from app.identity_match_candidates
          where extraction_item_id = ${extractionItemId}::uuid
            and match_stage = 'canonicalized'
        ) then 'canonicalized'
        else 'raw_ocr'
      end as stage
    )
    select
      imc.rank,
      p.id as product_id,
      p.name,
      p.brand,
      p.size_label,
      p.size_value,
      p.size_unit,
      p.pack_count,
      p.pack_label,
      p.form,
      p.variant,
      p.category_slug,
      (p.approved_by is not null) as approved,
      imc.trgm_similarity,
      imc.alias_similarity,
      imc.blocking_passed,
      imc.blocking_reasons
    from app.identity_match_candidates imc
    join preferred_stage ps on ps.stage = imc.match_stage
    join app.products p on p.id = imc.candidate_product_id
    where imc.extraction_item_id = ${extractionItemId}::uuid
      and p.merged_into_product_id is null
    order by imc.rank asc`
  return rows.map((raw) => {
    const r = raw as {
      rank: number
      product_id: string
      name: string
      brand: string | null
      size_label: string | null
      size_value: string | number | null
      size_unit: CanonicalSizeUnit | null
      pack_count: number
      pack_label: string | null
      form: string | null
      variant: string | null
      category_slug: string | null
      approved: boolean
      trgm_similarity: number
      alias_similarity: number | null
      blocking_passed: boolean
      blocking_reasons: string[] | null
    }
    return {
      rank: Number(r.rank),
      productId: r.product_id,
      name: r.name,
      brand: r.brand,
      sizeLabel: r.size_label,
      sizeValue: r.size_value === null ? null : Number(r.size_value),
      sizeUnit: r.size_unit,
      packCount: Number(r.pack_count),
      packLabel: r.pack_label,
      form: r.form,
      variant: r.variant,
      categorySlug: r.category_slug,
      approved: Boolean(r.approved),
      trgmSimilarity: Number(r.trgm_similarity),
      aliasSimilarity: r.alias_similarity === null ? null : Number(r.alias_similarity),
      blockingPassed: Boolean(r.blocking_passed),
      blockingReasons: r.blocking_reasons ?? [],
    }
  })
}

export interface SplitLinePayload {
  offerId: string
  offerVersionId: string
  identityTaskId: string
  sourceLine: number
  name: string
  brand: string | null
  sizeRaw: string | null
  sizeValue: number | null
  sizeUnit: CanonicalSizeUnit | null
  packCount: number
  packLabel: string | null
  form: string | null
  variant: string | null
}

export async function findSplitLineMetadata(
  sql: AdminSqlOrTx,
  offerVersionId: string
): Promise<SplitLinePayload | null> {
  const rows = await sql`
    select rd.after
    from app.offer_versions ov
    join app.offers o on o.id = ov.offer_id
    join app.review_tasks rt
      on rt.subject_type = 'source_tile' and rt.subject_id = o.source_tile_id
    join app.review_decisions rd
      on rd.task_id = rt.id and rd.decision = 'split_tile'
    where ov.id = ${offerVersionId}::uuid
    order by rd.recorded_at desc
    limit 1`
  const r = rows[0] as { after: { splitLines?: SplitLinePayload[] } | null } | undefined
  const lines = r?.after?.splitLines
  if (!Array.isArray(lines)) return null
  return lines.find((line) => line.offerVersionId === offerVersionId) ?? null
}

export async function findSourceTileForExtractionItem(
  sql: AdminSqlOrTx,
  { campaignPageId, tileNo }: { campaignPageId: string; tileNo: number }
): Promise<string | null> {
  const rows = await sql`
    select id
    from app.source_tiles
    where page_id = ${campaignPageId}::uuid and tile_no = ${tileNo}::int
    limit 1`
  const r = rows[0] as { id: string } | undefined
  return r?.id ?? null
}

export async function queryRevisionExclusions(
  sql: AdminSqlOrTx,
  revisionIds: string[]
): Promise<
  Array<{
    revisionId: string
    sourceTileId: string
    pageNo: number
    tileNo: number
    disposition: string
    reasonCode: string
    label: string
  }>
> {
  if (revisionIds.length === 0) return []
  const rows = await sql`
    select
      st.campaign_revision_id as revision_id,
      st.id as source_tile_id,
      cp.page_no,
      st.tile_no,
      st.disposition::text as disposition,
      coalesce(st.reason_code, 'unspecified_exclusion') as reason_code,
      coalesce(ei.raw_name, 'Tile #' || st.tile_no::text) as label
    from app.source_tiles st
    join app.campaign_pages cp
      on cp.id = st.page_id and cp.campaign_revision_id = st.campaign_revision_id
    left join lateral (
      select ei2.raw_name
      from app.extraction_items ei2
      join app.raw_extractions re2 on re2.id = ei2.raw_extraction_id
      where ei2.campaign_page_id = st.page_id and ei2.tile_no = st.tile_no
      order by re2.created_at desc, ei2.created_at desc
      limit 1
    ) ei on true
    where st.campaign_revision_id = any(${revisionIds}::uuid[])
      and st.disposition in ('rejected', 'blocker', 'quarantined')
    order by cp.page_no asc, st.tile_no asc`
  return rows.map((raw) => {
    const r = raw as {
      revision_id: string
      source_tile_id: string
      page_no: number
      tile_no: number
      disposition: string
      reason_code: string
      label: string
    }
    return {
      revisionId: r.revision_id,
      sourceTileId: r.source_tile_id,
      pageNo: Number(r.page_no),
      tileNo: Number(r.tile_no),
      disposition: r.disposition,
      reasonCode: r.reason_code,
      label: r.label,
    }
  })
}

export async function queryCampaignRevisionQualityMetrics(sql: AdminSqlOrTx, revisionId: string) {
  const [rawRow, tileRow, offerRow, identityRow, catRow, imgRow, decisionRow] = await Promise.all([
    sql`
      select
        count(*)::int as total,
        count(*) filter (where parse_status = 'parsed')::int as parsed,
        count(*) filter (where parse_status = 'invalid_json')::int as invalid_json,
        count(*) filter (where parse_status = 'schema_failed')::int as schema_failed
      from app.raw_extractions
      where revision_id = ${revisionId}::uuid`,
    sql`
      select
        count(*)::int as total,
        count(*) filter (where disposition = 'accepted')::int as accepted,
        count(*) filter (where disposition = 'rejected')::int as rejected,
        count(*) filter (where disposition = 'blocker')::int as blocker,
        count(*) filter (where disposition = 'quarantined')::int as quarantined,
        count(*) filter (where disposition is null)::int as undecided
      from app.source_tiles
      where campaign_revision_id = ${revisionId}::uuid`,
    sql`
      select
        count(*)::int as total,
        count(*) filter (where state = 'draft')::int as draft,
        count(*) filter (where state = 'pending_review')::int as pending_review,
        count(*) filter (where state = 'accepted')::int as accepted,
        count(*) filter (where state = 'superseded')::int as superseded,
        count(*) filter (where state = 'rejected')::int as rejected
      from app.offer_versions
      where campaign_revision_id = ${revisionId}::uuid`,
    sql`
      select
        count(*) filter (where ei.identity_disposition = 'attach_existing_approved')::int as attach_existing_approved,
        count(*) filter (where ei.identity_disposition = 'new_product_requires_approval')::int as new_product_requires_approval,
        count(*) filter (where ei.identity_disposition = 'ambiguous_requires_review')::int as ambiguous_requires_review,
        count(*) filter (where ei.identity_disposition = 'multi_variant_quarantine')::int as multi_variant_quarantine
      from app.extraction_items ei
      join app.raw_extractions re on re.id = ei.raw_extraction_id
      where re.revision_id = ${revisionId}::uuid`,
    sql`
      select
        count(*)::int as accepted_offer_count,
        count(*) filter (where p.category_slug is not null)::int as categorized_count,
        count(*) filter (where p.category_slug is null)::int as uncategorized_count
      from app.offer_versions ov
      left join app.products p on p.id = ov.product_id
      where ov.campaign_revision_id = ${revisionId}::uuid
        and ov.state = 'accepted'`,
    sql`
      select
        count(*)::int as accepted_offer_count,
        count(*) filter (where p.image_kind = 'exact_packshot')::int as exact_packshot_count,
        count(*) filter (where p.image_kind = 'illustrative_placeholder')::int as illustrative_placeholder_count,
        count(*) filter (where p.image_sha256 is null)::int as missing_image_count
      from app.offer_versions ov
      left join app.products p on p.id = ov.product_id
      where ov.campaign_revision_id = ${revisionId}::uuid
        and ov.state = 'accepted'`,
    sql`
      select count(distinct rd.id)::int as decision_count
      from app.review_decisions rd
      join app.review_tasks rt on rt.id = rd.task_id
      left join app.source_tiles st on rt.subject_type = 'source_tile' and st.id = rt.subject_id
      left join app.raw_extractions re on rt.subject_type = 'raw_extraction' and re.id = rt.subject_id
      left join app.extraction_items ei on rt.subject_type = 'extraction_item' and ei.id = rt.subject_id
      left join app.campaign_pages cp_ei on cp_ei.id = ei.campaign_page_id
      left join app.offer_versions ov on rt.subject_type = 'offer_version' and ov.id = rt.subject_id
      where coalesce(
        st.campaign_revision_id,
        re.revision_id,
        cp_ei.campaign_revision_id,
        ov.campaign_revision_id,
        case when rt.subject_type = 'campaign_revision' then rt.subject_id else null end
      ) = ${revisionId}::uuid`,
  ])

  const rr = rawRow[0] as {
    total: number
    parsed: number
    invalid_json: number
    schema_failed: number
  }
  const tr = tileRow[0] as {
    total: number
    accepted: number
    rejected: number
    blocker: number
    quarantined: number
    undecided: number
  }
  const or = offerRow[0] as {
    total: number
    draft: number
    pending_review: number
    accepted: number
    superseded: number
    rejected: number
  }
  const ir = identityRow[0] as {
    attach_existing_approved: number
    new_product_requires_approval: number
    ambiguous_requires_review: number
    multi_variant_quarantine: number
  }
  const cr = catRow[0] as {
    accepted_offer_count: number
    categorized_count: number
    uncategorized_count: number
  }
  const imr = imgRow[0] as {
    accepted_offer_count: number
    exact_packshot_count: number
    illustrative_placeholder_count: number
    missing_image_count: number
  }
  const dr = decisionRow[0] as { decision_count: number }

  return {
    rawExtractionCounts: {
      total: Number(rr.total),
      parsed: Number(rr.parsed),
      invalidJson: Number(rr.invalid_json),
      schemaFailed: Number(rr.schema_failed),
    },
    tileDispositionCounts: {
      total: Number(tr.total),
      accepted: Number(tr.accepted),
      rejected: Number(tr.rejected),
      blocker: Number(tr.blocker),
      quarantined: Number(tr.quarantined),
      undecided: Number(tr.undecided),
    },
    offerStateCounts: {
      total: Number(or.total),
      draft: Number(or.draft),
      pendingReview: Number(or.pending_review),
      accepted: Number(or.accepted),
      superseded: Number(or.superseded),
      rejected: Number(or.rejected),
    },
    identityDispositionCounts: {
      attachExistingApproved: Number(ir.attach_existing_approved),
      newProductRequiresApproval: Number(ir.new_product_requires_approval),
      ambiguousRequiresReview: Number(ir.ambiguous_requires_review),
      multiVariantQuarantine: Number(ir.multi_variant_quarantine),
    },
    categoryCoverage: {
      acceptedOfferCount: Number(cr.accepted_offer_count),
      categorizedAcceptedOfferCount: Number(cr.categorized_count),
      uncategorizedAcceptedOfferCount: Number(cr.uncategorized_count),
    },
    imageCoverage: {
      acceptedOfferCount: Number(imr.accepted_offer_count),
      exactPackshotCount: Number(imr.exact_packshot_count),
      illustrativePlaceholderCount: Number(imr.illustrative_placeholder_count),
      missingImageCount: Number(imr.missing_image_count),
    },
    decisionCount: Number(dr.decision_count),
  }
}

export async function listPagesForRevision(
  sql: AdminSqlOrTx,
  revisionId: string
): Promise<BrochurePageEvidenceRow[]> {
  const rows = await sql`
    select
      cp.id as page_id,
      cp.campaign_revision_id as revision_id,
      cp.page_no,
      encode(cp.evidence_sha256, 'hex') as sha256_hex,
      ea.source_url,
      ea.mime_type,
      ea.attribution
    from app.campaign_pages cp
    join app.evidence_assets ea on ea.sha256 = cp.evidence_sha256
    where cp.campaign_revision_id = ${revisionId}::uuid
    order by cp.page_no asc`
  return rows.map((raw) => {
    const r = raw as {
      page_id: string
      revision_id: string
      page_no: number
      sha256_hex: string
      source_url: string | null
      mime_type: string
      attribution: string | null
    }
    return {
      pageId: r.page_id,
      revisionId: r.revision_id,
      pageNo: Number(r.page_no),
      sha256Hex: r.sha256_hex,
      sourceUrl: r.source_url,
      mimeType: r.mime_type,
      attribution: r.attribution,
    }
  })
}

export async function checkActiveAliasConflict(
  sql: AdminSqlOrTx,
  input: {
    retailerId: string | null
    normalizedAlias: string
    sizeValue: number | null
    sizeUnit: CanonicalSizeUnit | null
    packCount: number
    form: string | null
    variant: string | null
  }
): Promise<{ id: string; productId: string } | null> {
  const rows = await sql`
    select id, product_id
    from app.product_aliases
    where revoked_at is null
      and retailer_id is not distinct from ${input.retailerId}::uuid
      and normalized_alias = ${input.normalizedAlias}
      and size_value is not distinct from ${input.sizeValue}::numeric
      and size_unit is not distinct from ${input.sizeUnit}
      and pack_count = ${input.packCount}::int
      and form is not distinct from ${input.form}
      and variant is not distinct from ${input.variant}
    limit 1`
  const r = rows[0] as { id: string; product_id: string } | undefined
  return r ? { id: r.id, productId: r.product_id } : null
}

export type ExtractionHydrationRow = {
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

export interface CompactIdentityCandidateRow extends HydratedIdentityCandidateRow {
  imageSha256Hex: string | null
  hasOpenCategoryTask: boolean
}

export interface CompactCategorySuggestionRow {
  id: string
  taxonomyVersion: string
  suggestedSlug: string | null
  confidence: number
  lowConfidence: boolean
  inputModality: 'text_only' | 'text_and_crop'
  status: string
}

export interface CompactPendingImageCandidateRow {
  id: string
  sha256Hex: string
  brandMatchStatus: 'matched' | 'unverified' | 'mismatch' | 'unbranded_illustrative'
  imageKind: 'exact_packshot' | 'illustrative_placeholder'
  source: 'open_food_facts' | 'gemini_search_grounding' | 'manual_upload'
  width: number
  height: number
}

export interface CompactOfferPriceRow {
  basis: 'shelf' | 'member'
  amount: number
  perUnitBasis: string | null
}

export interface CompactIdentityTaskSeed {
  taskId: string
  subjectType: 'extraction_item' | 'offer_version'
  subjectId: string
  expectedVersion: number
  pageId: string
  pageNo: number
  pageSha256Hex: string
  pageMimeType: string
  sourceTileId: string
  tileNo: number
  sourceTileDisposition: string | null
  sourceTileReasonCode: string | null
  evidenceBbox: EvidenceBbox | null
  extractionItemId: string
  rawName: string
  identityDisposition: IdentityDisposition
  validatorWarnings: string[]
  hasOpenExtractionTask: boolean
  hasOpenItemCategoryTask: boolean
  offerVersionId: string | null
  offerVersionState: string | null
  sourceLine: number
  validFrom: string | null
  validUntilInclusive: string | null
  memberRequired: boolean
  referenceAmount: number | null
  regionCount: number
  evidenceCount: number
  prices: CompactOfferPriceRow[]
  splitLineItem: SplitLinePayload | null
  identityCandidates: CompactIdentityCandidateRow[]
  categorySuggestion: CompactCategorySuggestionRow | null
  pendingImageCandidates: CompactPendingImageCandidateRow[]
}

export async function queryCompactIdentityTasks(
  sql: AdminSqlOrTx,
  input: { revisionId: string; taskId?: string }
): Promise<CompactIdentityTaskSeed[]> {
  const seedRows = await sql`
    with base as (
      select
        rt.id as task_id,
        rt.subject_type,
        rt.subject_id,
        rt.version as expected_version,
        coalesce(st_ei.id, st_ov.id) as source_tile_id,
        coalesce(st_ei.tile_no, st_ov.tile_no) as tile_no,
        coalesce(st_ei.disposition::text, st_ov.disposition::text) as source_tile_disposition,
        coalesce(st_ei.reason_code, st_ov.reason_code) as source_tile_reason_code,
        coalesce(st_ei.evidence_bbox, st_ov.evidence_bbox, ei_direct.evidence_bbox, ei_ov.evidence_bbox) as evidence_bbox,
        coalesce(cp_ei.id, cp_ov.id) as page_id,
        coalesce(cp_ei.page_no, cp_ov.page_no) as page_no,
        encode(coalesce(cp_ei.evidence_sha256, cp_ov.evidence_sha256), 'hex') as page_sha256_hex,
        coalesce(ea_ei.mime_type, ea_ov.mime_type) as page_mime_type,
        coalesce(ei_direct.id, ei_ov.id) as extraction_item_id,
        coalesce(ei_direct.raw_name, ei_ov.raw_name) as raw_name,
        coalesce(ei_direct.identity_disposition, ei_ov.identity_disposition) as identity_disposition,
        coalesce(ei_direct.validator_warnings, ei_ov.validator_warnings, '{}'::text[]) as validator_warnings,
        coalesce(ov_sub.id, ov_ei.id) as offer_version_id,
        coalesce(ov_sub.state::text, ov_ei.state::text) as offer_version_state,
        coalesce(o_sub.source_line, ov_ei.source_line, 1) as source_line,
        case
          when coalesce(ov_sub.valid_during, ov_ei.valid_during) is not null
               and not isempty(coalesce(ov_sub.valid_during, ov_ei.valid_during))
            then lower(coalesce(ov_sub.valid_during, ov_ei.valid_during))::text
          else null
        end as valid_from,
        case
          when coalesce(ov_sub.valid_during, ov_ei.valid_during) is not null
               and not isempty(coalesce(ov_sub.valid_during, ov_ei.valid_during))
               and not upper_inf(coalesce(ov_sub.valid_during, ov_ei.valid_during))
            then (upper(coalesce(ov_sub.valid_during, ov_ei.valid_during)) - 1)::text
          else null
        end as valid_until_inclusive,
        coalesce(ov_sub.member_required, ov_ei.member_required, false) as member_required,
        coalesce(ov_sub.reference_amount, ov_ei.reference_amount) as reference_amount
      from app.review_tasks rt
      left join app.extraction_items ei_direct
        on rt.subject_type = 'extraction_item' and ei_direct.id = rt.subject_id
      left join app.campaign_pages cp_ei
        on cp_ei.id = ei_direct.campaign_page_id
      left join app.evidence_assets ea_ei
        on ea_ei.sha256 = cp_ei.evidence_sha256
      left join app.source_tiles st_ei
        on st_ei.page_id = ei_direct.campaign_page_id and st_ei.tile_no = ei_direct.tile_no
      left join lateral (
        select ov.id, ov.state, ov.valid_during, ov.member_required, ov.reference_amount, o.source_line
        from app.offers o
        join app.offer_versions ov on ov.offer_id = o.id
        where o.source_tile_id = st_ei.id
        order by (ov.state = 'pending_review') desc, o.source_line asc, ov.offer_seq desc
        limit 1
      ) ov_ei on rt.subject_type = 'extraction_item'
      left join app.offer_versions ov_sub
        on rt.subject_type = 'offer_version' and ov_sub.id = rt.subject_id
      left join app.offers o_sub
        on o_sub.id = ov_sub.offer_id
      left join app.source_tiles st_ov
        on st_ov.id = o_sub.source_tile_id
      left join app.campaign_pages cp_ov
        on cp_ov.id = st_ov.page_id and cp_ov.campaign_revision_id = st_ov.campaign_revision_id
      left join app.evidence_assets ea_ov
        on ea_ov.sha256 = cp_ov.evidence_sha256
      left join lateral (
        select ei.id, ei.raw_name, ei.identity_disposition, ei.validator_warnings, ei.evidence_bbox
        from app.extraction_items ei
        join app.raw_extractions re on re.id = ei.raw_extraction_id
        where ei.campaign_page_id = st_ov.page_id and ei.tile_no = st_ov.tile_no
        order by re.created_at desc, ei.created_at desc
        limit 1
      ) ei_ov on rt.subject_type = 'offer_version'
      where rt.state = 'open'
        and rt.queue = 'identity'
        and rt.subject_type in ('extraction_item', 'offer_version')
        and (${input.taskId ?? null}::uuid is null or rt.id = ${input.taskId ?? null}::uuid)
        and coalesce(cp_ei.campaign_revision_id, ov_sub.campaign_revision_id) = ${input.revisionId}::uuid
    )
    select
      b.*,
      exists (
        select 1 from app.review_tasks rt_ext
        where rt_ext.queue = 'extraction'
          and rt_ext.subject_type = 'source_tile'
          and rt_ext.subject_id = b.source_tile_id
          and rt_ext.state = 'open'
      ) as has_open_extraction_task,
      exists (
        select 1 from app.review_tasks rt_cat
        where rt_cat.queue = 'category'
          and rt_cat.subject_type = 'extraction_item'
          and rt_cat.subject_id = b.extraction_item_id
          and rt_cat.state = 'open'
      ) as has_open_item_category_task,
      coalesce(
        (select count(*)::int from app.offer_version_regions ovr where ovr.offer_version_id = b.offer_version_id),
        0
      ) as region_count,
      coalesce(
        (select count(*)::int from app.offer_version_evidence ove where ove.offer_version_id = b.offer_version_id),
        0
      ) as evidence_count
    from base b
    where b.source_tile_id is not null
      and b.extraction_item_id is not null
    order by b.page_no asc, b.tile_no asc, b.source_line asc, b.task_id asc`

  if (seedRows.length === 0) return []

  const offerVersionIds = [
    ...new Set(
      seedRows
        .map((r) => (r as { offer_version_id: string | null }).offer_version_id)
        .filter((id): id is string => id !== null)
    ),
  ]
  const extractionItemIds = [
    ...new Set(seedRows.map((r) => (r as { extraction_item_id: string }).extraction_item_id)),
  ]
  const splitTileIds = [
    ...new Set(
      seedRows
        .filter((r) => (r as { subject_type: string }).subject_type === 'offer_version')
        .map((r) => (r as { source_tile_id: string }).source_tile_id)
    ),
  ]

  const [priceRows, candidateRows, categoryRows, imageRows, splitDecisionRows] = await Promise.all([
    offerVersionIds.length > 0
      ? sql`
          select offer_version_id, basis::text as basis, amount, per_unit_basis
          from app.offer_version_prices
          where offer_version_id = any(${offerVersionIds}::uuid[])
          order by basis asc`
      : Promise.resolve([]),
    sql`
      with item_stage as (
        select
          extraction_item_id,
          case when bool_or(match_stage = 'canonicalized') then 'canonicalized' else 'raw_ocr' end as stage
        from app.identity_match_candidates
        where extraction_item_id = any(${extractionItemIds}::uuid[])
        group by extraction_item_id
      )
      select
        imc.extraction_item_id,
        imc.rank,
        p.id as product_id,
        p.name,
        p.brand,
        p.size_label,
        p.size_value,
        p.size_unit,
        p.pack_count,
        p.pack_label,
        p.form,
        p.variant,
        p.category_slug,
        encode(p.image_sha256, 'hex') as image_sha256_hex,
        (p.approved_by is not null) as approved,
        imc.trgm_similarity,
        imc.alias_similarity,
        imc.blocking_passed,
        imc.blocking_reasons,
        exists (
          select 1 from app.review_tasks rt_cat
          where rt_cat.queue = 'category'
            and rt_cat.subject_type = 'product'
            and rt_cat.subject_id = p.id
            and rt_cat.state = 'open'
        ) as has_open_category_task
      from app.identity_match_candidates imc
      join item_stage ist
        on ist.extraction_item_id = imc.extraction_item_id and ist.stage = imc.match_stage
      join app.products p on p.id = imc.candidate_product_id
      where imc.extraction_item_id = any(${extractionItemIds}::uuid[])
        and p.merged_into_product_id is null
      order by imc.extraction_item_id, imc.rank asc`,
    sql`
      select distinct on (extraction_item_id)
        id,
        extraction_item_id,
        taxonomy_version,
        suggested_slug,
        confidence,
        low_confidence,
        input_modality,
        status
      from app.category_suggestions
      where extraction_item_id = any(${extractionItemIds}::uuid[])
        and taxonomy_version = 'v0.4'
      order by extraction_item_id, created_at desc, id desc`,
    sql`
      select
        id,
        extraction_item_id,
        encode(sha256, 'hex') as sha256_hex,
        brand_match_status,
        image_kind,
        source,
        width,
        height
      from app.product_image_candidates
      where extraction_item_id = any(${extractionItemIds}::uuid[])
        and status = 'pending'
      order by
        extraction_item_id,
        case brand_match_status
          when 'matched' then 0
          when 'unbranded_illustrative' then 1
          when 'unverified' then 2
          else 3
        end asc,
        created_at asc,
        id asc`,
    splitTileIds.length > 0
      ? sql`
          select distinct on (rt.subject_id)
            rt.subject_id as source_tile_id,
            rd.after
          from app.review_tasks rt
          join app.review_decisions rd on rd.task_id = rt.id
          where rt.subject_type = 'source_tile'
            and rt.subject_id = any(${splitTileIds}::uuid[])
            and rd.decision = 'split_tile'
          order by rt.subject_id, rd.recorded_at desc`
      : Promise.resolve([]),
  ])

  const pricesByOfferVersion = new Map<string, CompactOfferPriceRow[]>()
  for (const raw of priceRows) {
    const r = raw as {
      offer_version_id: string
      basis: 'shelf' | 'member'
      amount: string | number
      per_unit_basis: string | null
    }
    const list = pricesByOfferVersion.get(r.offer_version_id) ?? []
    list.push({ basis: r.basis, amount: Number(r.amount), perUnitBasis: r.per_unit_basis })
    pricesByOfferVersion.set(r.offer_version_id, list)
  }

  const candidatesByItem = new Map<string, CompactIdentityCandidateRow[]>()
  for (const raw of candidateRows) {
    const r = raw as {
      extraction_item_id: string
      rank: number
      product_id: string
      name: string
      brand: string | null
      size_label: string | null
      size_value: string | number | null
      size_unit: CanonicalSizeUnit | null
      pack_count: number
      pack_label: string | null
      form: string | null
      variant: string | null
      category_slug: string | null
      image_sha256_hex: string | null
      approved: boolean
      trgm_similarity: number
      alias_similarity: number | null
      blocking_passed: boolean
      blocking_reasons: string[] | null
      has_open_category_task: boolean
    }
    const list = candidatesByItem.get(r.extraction_item_id) ?? []
    list.push({
      rank: Number(r.rank),
      productId: r.product_id,
      name: r.name,
      brand: r.brand,
      sizeLabel: r.size_label,
      sizeValue: r.size_value === null ? null : Number(r.size_value),
      sizeUnit: r.size_unit,
      packCount: Number(r.pack_count),
      packLabel: r.pack_label,
      form: r.form,
      variant: r.variant,
      categorySlug: r.category_slug,
      imageSha256Hex: r.image_sha256_hex,
      approved: Boolean(r.approved),
      trgmSimilarity: Number(r.trgm_similarity),
      aliasSimilarity: r.alias_similarity === null ? null : Number(r.alias_similarity),
      blockingPassed: Boolean(r.blocking_passed),
      blockingReasons: r.blocking_reasons ?? [],
      hasOpenCategoryTask: Boolean(r.has_open_category_task),
    })
    candidatesByItem.set(r.extraction_item_id, list)
  }

  const categoryByItem = new Map<string, CompactCategorySuggestionRow>()
  for (const raw of categoryRows) {
    const r = raw as {
      id: string
      extraction_item_id: string
      taxonomy_version: string
      suggested_slug: string | null
      confidence: string | number
      low_confidence: boolean
      input_modality: 'text_only' | 'text_and_crop'
      status: string
    }
    categoryByItem.set(r.extraction_item_id, {
      id: r.id,
      taxonomyVersion: r.taxonomy_version,
      suggestedSlug: r.suggested_slug,
      confidence: Number(r.confidence),
      lowConfidence: Boolean(r.low_confidence),
      inputModality: r.input_modality ?? 'text_only',
      status: r.status,
    })
  }

  const imagesByItem = new Map<string, CompactPendingImageCandidateRow[]>()
  for (const raw of imageRows) {
    const r = raw as {
      id: string
      extraction_item_id: string
      sha256_hex: string
      brand_match_status: 'matched' | 'unverified' | 'mismatch' | 'unbranded_illustrative'
      image_kind: 'exact_packshot' | 'illustrative_placeholder'
      source: 'open_food_facts' | 'gemini_search_grounding' | 'manual_upload'
      width: number
      height: number
    }
    const list = imagesByItem.get(r.extraction_item_id) ?? []
    list.push({
      id: r.id,
      sha256Hex: r.sha256_hex,
      brandMatchStatus: r.brand_match_status,
      imageKind: r.image_kind,
      source: r.source,
      width: Number(r.width),
      height: Number(r.height),
    })
    imagesByItem.set(r.extraction_item_id, list)
  }

  const splitLineByOfferVersion = new Map<string, SplitLinePayload>()
  for (const raw of splitDecisionRows) {
    const r = raw as { after: { splitLines?: SplitLinePayload[] } | null }
    const lines = r.after?.splitLines
    if (!Array.isArray(lines)) continue
    for (const line of lines) {
      if (line.offerVersionId) {
        splitLineByOfferVersion.set(line.offerVersionId, line)
      }
    }
  }

  return seedRows.map((raw) => {
    const r = raw as {
      task_id: string
      subject_type: 'extraction_item' | 'offer_version'
      subject_id: string
      expected_version: number
      page_id: string
      page_no: number
      page_sha256_hex: string
      page_mime_type: string
      source_tile_id: string
      tile_no: number
      source_tile_disposition: string | null
      source_tile_reason_code: string | null
      evidence_bbox: number[] | null
      extraction_item_id: string
      raw_name: string
      identity_disposition: IdentityDisposition
      validator_warnings: string[] | null
      has_open_extraction_task: boolean
      has_open_item_category_task: boolean
      offer_version_id: string | null
      offer_version_state: string | null
      source_line: number
      valid_from: string | null
      valid_until_inclusive: string | null
      member_required: boolean
      reference_amount: string | number | null
      region_count: number
      evidence_count: number
    }
    const bbox =
      Array.isArray(r.evidence_bbox) && r.evidence_bbox.length === 4
        ? ([
            Number(r.evidence_bbox[0]),
            Number(r.evidence_bbox[1]),
            Number(r.evidence_bbox[2]),
            Number(r.evidence_bbox[3]),
          ] as EvidenceBbox)
        : null
    return {
      taskId: r.task_id,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      expectedVersion: Number(r.expected_version),
      pageId: r.page_id,
      pageNo: Number(r.page_no),
      pageSha256Hex: r.page_sha256_hex,
      pageMimeType: r.page_mime_type,
      sourceTileId: r.source_tile_id,
      tileNo: Number(r.tile_no),
      sourceTileDisposition: r.source_tile_disposition,
      sourceTileReasonCode: r.source_tile_reason_code,
      evidenceBbox: bbox,
      extractionItemId: r.extraction_item_id,
      rawName: r.raw_name,
      identityDisposition: r.identity_disposition,
      validatorWarnings: r.validator_warnings ?? [],
      hasOpenExtractionTask: Boolean(r.has_open_extraction_task),
      hasOpenItemCategoryTask: Boolean(r.has_open_item_category_task),
      offerVersionId: r.offer_version_id,
      offerVersionState: r.offer_version_state,
      sourceLine: Number(r.source_line),
      validFrom: r.valid_from,
      validUntilInclusive: r.valid_until_inclusive,
      memberRequired: Boolean(r.member_required),
      referenceAmount: r.reference_amount === null ? null : Number(r.reference_amount),
      regionCount: Number(r.region_count),
      evidenceCount: Number(r.evidence_count),
      prices: r.offer_version_id ? (pricesByOfferVersion.get(r.offer_version_id) ?? []) : [],
      splitLineItem:
        r.subject_type === 'offer_version'
          ? (splitLineByOfferVersion.get(r.subject_id) ?? null)
          : null,
      identityCandidates: candidatesByItem.get(r.extraction_item_id) ?? [],
      categorySuggestion: categoryByItem.get(r.extraction_item_id) ?? null,
      pendingImageCandidates: imagesByItem.get(r.extraction_item_id) ?? [],
    }
  })
}

export interface RecentRevisionBaseRow {
  storeSourceId: string
  revisionId: string
  campaignId: string
  sourceCampaignRef: string
  revisionNo: number
  title: string | null
  coverageState: 'discovered' | 'capturing' | 'complete' | 'coverage_failed' | 'review_required'
  validFrom: string | null
  validUntilInclusive: string | null
  discoveredPages: number
  capturedPages: number
  extractedPages: number
  discoveredTiles: number | null
  openTaskCount: number
  createdAt: Date
}

export interface StoreRevisionsHealthResult {
  recentRevisionsByStore: Map<string, RecentRevisionBaseRow[]>
  openReviewTasksCountByStore: Map<string, number>
  stuckCapturingCountByStore: Map<string, number>
}

export async function listStoreRecentRevisionsForHealth(
  sql: AdminSqlOrTx,
  input: {
    storeSourceIds: string[]
    stuckCutoff: Date
    perStoreLimit?: number
  }
): Promise<StoreRevisionsHealthResult> {
  const recentRevisionsByStore = new Map<string, RecentRevisionBaseRow[]>()
  const openReviewTasksCountByStore = new Map<string, number>()
  const stuckCapturingCountByStore = new Map<string, number>()
  if (input.storeSourceIds.length === 0) {
    return {
      recentRevisionsByStore,
      openReviewTasksCountByStore,
      stuckCapturingCountByStore,
    }
  }
  const perStoreLimit = Math.max(1, Math.min(20, input.perStoreLimit ?? 5))

  const [revRows, storeTaskRows, stuckRows] = await Promise.all([
    sql`
      with ranked as (
        select
          c.store_source_id,
          cr.id as revision_id,
          cr.campaign_id,
          c.source_campaign_ref,
          cr.revision_no,
          cr.title,
          cr.coverage_state::text as coverage_state,
          case when cr.valid_during is not null and not isempty(cr.valid_during)
               then lower(cr.valid_during)::text else null end as valid_from,
          case when cr.valid_during is not null and not isempty(cr.valid_during) and not upper_inf(cr.valid_during)
               then (upper(cr.valid_during) - 1)::text else null end as valid_until_inclusive,
          cr.discovered_pages,
          cr.discovered_tiles,
          cr.created_at,
          row_number() over (
            partition by c.store_source_id
            order by cr.created_at desc, cr.id desc
          ) as rn
        from app.campaign_revisions cr
        join app.campaigns c on c.id = cr.campaign_id
        where c.store_source_id = any(${input.storeSourceIds}::uuid[])
      ),
      top_revs as (
        select * from ranked where rn <= ${perStoreLimit}::int
      ),
      captured_counts as (
        select cp.campaign_revision_id as revision_id, count(*)::int as captured_pages
        from app.campaign_pages cp
        where cp.campaign_revision_id in (select revision_id from top_revs)
        group by cp.campaign_revision_id
      ),
      extracted_counts as (
        select re.revision_id, count(distinct re.campaign_page_id)::int as extracted_pages
        from app.raw_extractions re
        where re.revision_id in (select revision_id from top_revs)
        group by re.revision_id
      ),
      open_task_revisions as (
        ${openReviewTaskRevisionsCte(sql)}
      ),
      open_task_counts as (
        select otr.resolved_revision_id as revision_id, count(*)::int as open_task_count
        from open_task_revisions otr
        where otr.resolved_revision_id in (select revision_id from top_revs)
        group by otr.resolved_revision_id
      )
      select
        tr.store_source_id,
        tr.revision_id,
        tr.campaign_id,
        tr.source_campaign_ref,
        tr.revision_no,
        tr.title,
        tr.coverage_state,
        tr.valid_from,
        tr.valid_until_inclusive,
        tr.discovered_pages,
        coalesce(cc.captured_pages, 0)::int as captured_pages,
        coalesce(ec.extracted_pages, 0)::int as extracted_pages,
        tr.discovered_tiles,
        coalesce(otc.open_task_count, 0)::int as open_task_count,
        tr.created_at
      from top_revs tr
      left join captured_counts cc on cc.revision_id = tr.revision_id
      left join extracted_counts ec on ec.revision_id = tr.revision_id
      left join open_task_counts otc on otc.revision_id = tr.revision_id
      order by tr.store_source_id asc, tr.created_at desc, tr.revision_id desc`,
    sql`
      with open_task_revisions as (
        ${openReviewTaskRevisionsCte(sql)}
      )
      select c.store_source_id, count(*)::int as open_task_count
      from open_task_revisions otr
      join app.campaign_revisions cr on cr.id = otr.resolved_revision_id
      join app.campaigns c on c.id = cr.campaign_id
      where c.store_source_id = any(${input.storeSourceIds}::uuid[])
      group by c.store_source_id`,
    sql`
      select c.store_source_id, count(*)::int as stuck_count
      from app.campaign_revisions cr
      join app.campaigns c on c.id = cr.campaign_id
      where c.store_source_id = any(${input.storeSourceIds}::uuid[])
        and cr.coverage_state = 'capturing'
        and cr.created_at < ${input.stuckCutoff.toISOString()}::timestamptz
      group by c.store_source_id`,
  ])

  for (const storeSourceId of input.storeSourceIds) {
    recentRevisionsByStore.set(storeSourceId, [])
    openReviewTasksCountByStore.set(storeSourceId, 0)
    stuckCapturingCountByStore.set(storeSourceId, 0)
  }

  for (const raw of revRows) {
    const r = raw as {
      store_source_id: string
      revision_id: string
      campaign_id: string
      source_campaign_ref: string
      revision_no: number
      title: string | null
      coverage_state: RecentRevisionBaseRow['coverageState']
      valid_from: string | null
      valid_until_inclusive: string | null
      discovered_pages: number
      captured_pages: number
      extracted_pages: number
      discovered_tiles: number | null
      open_task_count: number
      created_at: Date
    }
    const list = recentRevisionsByStore.get(r.store_source_id) ?? []
    list.push({
      storeSourceId: r.store_source_id,
      revisionId: r.revision_id,
      campaignId: r.campaign_id,
      sourceCampaignRef: r.source_campaign_ref,
      revisionNo: Number(r.revision_no),
      title: r.title,
      coverageState: r.coverage_state,
      validFrom: r.valid_from,
      validUntilInclusive: r.valid_until_inclusive,
      discoveredPages: Number(r.discovered_pages),
      capturedPages: Number(r.captured_pages),
      extractedPages: Number(r.extracted_pages),
      discoveredTiles: r.discovered_tiles === null ? null : Number(r.discovered_tiles),
      openTaskCount: Number(r.open_task_count),
      createdAt: new Date(r.created_at),
    })
    recentRevisionsByStore.set(r.store_source_id, list)
  }

  for (const raw of storeTaskRows) {
    const r = raw as { store_source_id: string; open_task_count: number }
    openReviewTasksCountByStore.set(r.store_source_id, Number(r.open_task_count))
  }

  for (const raw of stuckRows) {
    const r = raw as { store_source_id: string; stuck_count: number }
    stuckCapturingCountByStore.set(r.store_source_id, Number(r.stuck_count))
  }

  return {
    recentRevisionsByStore,
    openReviewTasksCountByStore,
    stuckCapturingCountByStore,
  }
}
