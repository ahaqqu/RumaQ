import type { Sql, TransactionSql } from 'postgres'
import type {
  BenchmarkSeriesRow,
  CommodityBaseUnit,
  CommodityCategoryGroup,
  CommodityRecord,
  DeterministicCommodityLink,
  JabodetabekAreaCode,
  MarketBenchmarkAreaCode,
  MarketBenchmarkQuarantineReason,
  MarketBenchmarkSanityStatus,
  MarketBenchmarkSourceCode,
  MarketBenchmarkTier,
  MarketBenchmarksVersionClock,
  MatchableProductRow,
  ProductCommodityLinkRow,
  UpsertMarketBenchmarkRow,
} from './types'

// The market-benchmarks tables' sole SQL home (architecture rule R3).
// Never names the current-offer pointer (R15) or exempt auth tables (R13).
export type MarketBenchmarkSql = Sql
export type MarketBenchmarkTx = TransactionSql
export type MarketBenchmarkSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export async function lockMarketBenchmarksIngestTx(tx: MarketBenchmarkTx): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtextextended('market_benchmarks_ingest', 0))`
}

export async function readTodayWibDateTx(tx: MarketBenchmarkSqlOrTx, now?: Date): Promise<string> {
  const nowInstant = now ? now.toISOString() : null
  const [row] = await tx`
    select (coalesce(${nowInstant}::timestamptz, now()) at time zone 'Asia/Jakarta')::date::text as today_wib`
  return String((row as { today_wib: string }).today_wib)
}

function mapCommodityRow(raw: unknown): CommodityRecord {
  const r = raw as {
    id: string
    slug: string
    display_name_id: string
    display_name_en: string
    category_group: CommodityCategoryGroup
    base_unit: CommodityBaseUnit
    het_idr: string | number | null
    hap_min_idr: string | number | null
    hap_max_idr: string | number | null
    regulation_ref: string | null
    plausible_min_idr: string | number
    plausible_max_idr: string | number
    sort_order: number
  }
  return {
    id: r.id,
    slug: r.slug,
    displayNameId: r.display_name_id,
    displayNameEn: r.display_name_en,
    categoryGroup: r.category_group,
    baseUnit: r.base_unit,
    hetIdr: r.het_idr === null ? null : Number(r.het_idr),
    hapMinIdr: r.hap_min_idr === null ? null : Number(r.hap_min_idr),
    hapMaxIdr: r.hap_max_idr === null ? null : Number(r.hap_max_idr),
    regulationRef: r.regulation_ref,
    plausibleMinIdr: Number(r.plausible_min_idr),
    plausibleMaxIdr: Number(r.plausible_max_idr),
    sortOrder: Number(r.sort_order),
  }
}

function mapBenchmarkSeriesRow(raw: unknown): BenchmarkSeriesRow {
  const r = raw as {
    id: string
    source_code: MarketBenchmarkSourceCode
    commodity_id: string
    area_code: MarketBenchmarkAreaCode
    market_tier: MarketBenchmarkTier
    observed_date: string
    price_idr: string | number
    prev_price_idr: string | number | null
    sanity_status: MarketBenchmarkSanityStatus
    quarantine_reason: MarketBenchmarkQuarantineReason | null
    source_url: string
  }
  return {
    id: r.id,
    sourceCode: r.source_code,
    commodityId: r.commodity_id,
    areaCode: r.area_code,
    marketTier: r.market_tier,
    observedDate: r.observed_date,
    priceIdr: Number(r.price_idr),
    prevPriceIdr: r.prev_price_idr === null ? null : Number(r.prev_price_idr),
    sanityStatus: r.sanity_status,
    quarantineReason: r.quarantine_reason,
    sourceUrl: r.source_url,
  }
}

export async function listCommoditiesTx(
  sqlOrTx: MarketBenchmarkSqlOrTx
): Promise<CommodityRecord[]> {
  const rows = await sqlOrTx`
    select
      id,
      slug,
      display_name_id,
      display_name_en,
      category_group,
      base_unit,
      het_idr,
      hap_min_idr,
      hap_max_idr,
      regulation_ref,
      plausible_min_idr,
      plausible_max_idr,
      sort_order
    from app.commodities
    order by sort_order asc, slug asc`
  return rows.map(mapCommodityRow)
}

export async function findCommodityBySlugTx(
  sqlOrTx: MarketBenchmarkSqlOrTx,
  slug: string
): Promise<CommodityRecord | null> {
  const [row] = await sqlOrTx`
    select
      id,
      slug,
      display_name_id,
      display_name_en,
      category_group,
      base_unit,
      het_idr,
      hap_min_idr,
      hap_max_idr,
      regulation_ref,
      plausible_min_idr,
      plausible_max_idr,
      sort_order
    from app.commodities
    where slug = ${slug}
    limit 1`
  return row ? mapCommodityRow(row) : null
}

export async function listRecentAcceptedBenchmarksForIngestTx(
  tx: MarketBenchmarkSqlOrTx,
  { minObservedDate, maxObservedDate }: { minObservedDate: string; maxObservedDate: string }
): Promise<BenchmarkSeriesRow[]> {
  const rows = await tx`
    select
      id,
      source_code,
      commodity_id,
      area_code,
      market_tier,
      observed_date::text as observed_date,
      price_idr,
      prev_price_idr,
      sanity_status,
      quarantine_reason,
      source_url
    from app.market_benchmarks
    where sanity_status = 'accepted'
      and observed_date between ${minObservedDate}::date and ${maxObservedDate}::date
    order by observed_date asc, source_code asc`
  return rows.map(mapBenchmarkSeriesRow)
}

export async function upsertMarketBenchmarksTx(
  tx: MarketBenchmarkTx,
  rows: readonly UpsertMarketBenchmarkRow[]
): Promise<void> {
  if (rows.length === 0) return

  // Deduplicate by unique key inside one batch (keep latest entry in sorted order)
  // so PostgreSQL ON CONFLICT DO UPDATE never hits the same row twice in one statement.
  const deduped = new Map<string, UpsertMarketBenchmarkRow>()
  for (const row of rows) {
    const key = `${row.sourceCode}|${row.commodityId}|${row.areaCode}|${row.marketTier}|${row.observedDate}`
    deduped.set(key, row)
  }

  const batch = [...deduped.values()]
  const ids = batch.map((r) => r.id)
  const sourceCodes = batch.map((r) => r.sourceCode)
  const commodityIds = batch.map((r) => r.commodityId)
  const areaCodes = batch.map((r) => r.areaCode)
  const marketTiers = batch.map((r) => r.marketTier)
  const observedDates = batch.map((r) => r.observedDate)
  const prices = batch.map((r) => r.priceIdr)
  const prevPrices = batch.map((r) => r.prevPriceIdr)
  const rawMins = batch.map((r) => r.sourceRawMinIdr)
  const rawMaxes = batch.map((r) => r.sourceRawMaxIdr)
  const sanityStatuses = batch.map((r) => r.sanityStatus)
  const quarantineReasons = batch.map((r) => r.quarantineReason)
  const sourceUrls = batch.map((r) => r.sourceUrl)

  await tx`
    insert into app.market_benchmarks (
      id,
      source_code,
      commodity_id,
      area_code,
      market_tier,
      observed_date,
      price_idr,
      prev_price_idr,
      source_raw_min_idr,
      source_raw_max_idr,
      sanity_status,
      quarantine_reason,
      source_url
    )
    select
      v.id,
      v.source_code,
      v.commodity_id,
      v.area_code,
      v.market_tier,
      v.observed_date,
      v.price_idr,
      v.prev_price_idr,
      v.source_raw_min_idr,
      v.source_raw_max_idr,
      v.sanity_status,
      v.quarantine_reason,
      v.source_url
    from unnest(
      ${ids}::uuid[],
      ${sourceCodes}::text[],
      ${commodityIds}::uuid[],
      ${areaCodes}::text[],
      ${marketTiers}::text[],
      ${observedDates}::date[],
      ${prices}::bigint[],
      ${prevPrices}::bigint[],
      ${rawMins}::bigint[],
      ${rawMaxes}::bigint[],
      ${sanityStatuses}::text[],
      ${quarantineReasons}::text[],
      ${sourceUrls}::text[]
    ) as v(
      id,
      source_code,
      commodity_id,
      area_code,
      market_tier,
      observed_date,
      price_idr,
      prev_price_idr,
      source_raw_min_idr,
      source_raw_max_idr,
      sanity_status,
      quarantine_reason,
      source_url
    )
    on conflict (source_code, commodity_id, area_code, market_tier, observed_date)
    do update set
      price_idr = excluded.price_idr,
      prev_price_idr = excluded.prev_price_idr,
      source_raw_min_idr = excluded.source_raw_min_idr,
      source_raw_max_idr = excluded.source_raw_max_idr,
      sanity_status = excluded.sanity_status,
      quarantine_reason = excluded.quarantine_reason,
      source_url = excluded.source_url,
      ingested_at = now()
    where (
      app.market_benchmarks.price_idr,
      app.market_benchmarks.prev_price_idr,
      app.market_benchmarks.source_raw_min_idr,
      app.market_benchmarks.source_raw_max_idr,
      app.market_benchmarks.sanity_status,
      app.market_benchmarks.quarantine_reason,
      app.market_benchmarks.source_url
    ) is distinct from (
      excluded.price_idr,
      excluded.prev_price_idr,
      excluded.source_raw_min_idr,
      excluded.source_raw_max_idr,
      excluded.sanity_status,
      excluded.quarantine_reason,
      excluded.source_url
    )`
}

export async function listMatchableProductsTx(
  tx: MarketBenchmarkSqlOrTx
): Promise<MatchableProductRow[]> {
  const rows = await tx`
    select
      id,
      name,
      brand,
      variant,
      form,
      size_value,
      size_unit,
      pack_count,
      pack_label,
      category_slug
    from app.products
    where merged_into_product_id is null
    order by id asc`
  return rows.map((raw) => {
    const r = raw as {
      id: string
      name: string
      brand: string | null
      variant: string | null
      form: string | null
      size_value: string | number | null
      size_unit: 'g' | 'ml' | 'pcs' | null
      pack_count: number
      pack_label: string | null
      category_slug: string | null
    }
    return {
      id: r.id,
      name: r.name,
      brand: r.brand,
      variant: r.variant,
      form: r.form,
      sizeValue: r.size_value === null ? null : Number(r.size_value),
      sizeUnit: r.size_unit,
      packCount: Number(r.pack_count),
      packLabel: r.pack_label,
      categorySlug: r.category_slug,
    }
  })
}

export async function syncDeterministicCommodityLinksTx(
  tx: MarketBenchmarkTx,
  links: readonly DeterministicCommodityLink[]
): Promise<number> {
  const matchedIds = links.map((l) => l.productId)

  if (matchedIds.length === 0) {
    await tx`
      delete from app.commodity_product_links
      where match_source = 'deterministic_rule'`
  } else {
    await tx`
      delete from app.commodity_product_links
      where match_source = 'deterministic_rule'
        and not (product_id = any(${matchedIds}::uuid[]))`

    const commodityIds = links.map((l) => l.commodityId)
    const multipliers = links.map((l) => l.unitMultiplier)

    await tx`
      insert into app.commodity_product_links (
        product_id,
        commodity_id,
        unit_multiplier,
        match_source
      )
      select
        v.product_id,
        v.commodity_id,
        v.unit_multiplier,
        'deterministic_rule'
      from unnest(
        ${matchedIds}::uuid[],
        ${commodityIds}::uuid[],
        ${multipliers}::numeric(10, 4)[]
      ) as v(product_id, commodity_id, unit_multiplier)
      on conflict (product_id) do update set
        commodity_id = excluded.commodity_id,
        unit_multiplier = excluded.unit_multiplier,
        updated_at = now()
      where app.commodity_product_links.match_source = 'deterministic_rule'
        and (
          app.commodity_product_links.commodity_id,
          app.commodity_product_links.unit_multiplier
        ) is distinct from (
          excluded.commodity_id,
          excluded.unit_multiplier
        )`
  }

  const [countRow] = await tx`
    select count(*)::int as total
    from app.commodity_product_links`
  return Number((countRow as { total: number }).total)
}

/**
 * Compact ETag version tag scoped to accepted market benchmarks and one product's
 * commodity link (including `updated_at`), keeping all market-benchmarks SQL inside
 * this repository without churning non-product public ETags.
 */
export async function readProductBenchmarkVersionTx(
  tx: MarketBenchmarkSqlOrTx,
  productId: string
): Promise<string> {
  const [row] = await tx`
    select
      coalesce(
        (select max(ingested_at)::text || ':' || count(*)::text
         from app.market_benchmarks
         where sanity_status = 'accepted'),
        '0'
      ) || '|' || coalesce(
        (select commodity_id::text || ':' || unit_multiplier::text || ':' || updated_at::text
         from app.commodity_product_links
         where product_id = ${productId}::uuid),
        'none'
      ) as bench_ver`
  return String((row as { bench_ver: string }).bench_ver)
}

export async function readMarketBenchmarksVersionClockTx(
  tx: MarketBenchmarkSqlOrTx,
  asOf?: string,
  now?: Date
): Promise<MarketBenchmarksVersionClock> {
  const asOfDate = asOf ?? null
  const nowInstant = now ? now.toISOString() : null
  const [row] = await tx`
    select
      coalesce(
        (select max(ingested_at)::text || ':' || count(*)::text
         from app.market_benchmarks
         where sanity_status = 'accepted'),
        '0'
      ) as bench_ver,
      coalesce(
        (select count(*)::text || ':' || coalesce(max(created_at)::text, '0')
         from app.commodities),
        '0'
      ) as comm_ver,
      (coalesce(${nowInstant}::timestamptz, now()) at time zone 'Asia/Jakarta')::date::text as jakarta_date,
      coalesce(
        ${asOfDate}::date,
        (coalesce(${nowInstant}::timestamptz, now()) at time zone 'Asia/Jakarta')::date
      )::text as effective_as_of,
      ((date_trunc('day', coalesce(${nowInstant}::timestamptz, now())
                          at time zone 'Asia/Jakarta') + interval '1 day')
        at time zone 'Asia/Jakarta') as next_transition`
  const r = row as {
    bench_ver: string
    comm_ver: string
    jakarta_date: string
    effective_as_of: string
    next_transition: Date
  }
  return {
    benchVer: r.bench_ver,
    commVer: r.comm_ver,
    jakartaDate: r.jakarta_date,
    effectiveAsOf: r.effective_as_of,
    nextTransitionAt: new Date(r.next_transition).toISOString(),
  }
}

// Public read query: NEVER selects source_raw_min_idr or source_raw_max_idr.
export async function listPublicAcceptedBenchmarksTx(
  tx: MarketBenchmarkSqlOrTx,
  {
    areaCode,
    effectiveAsOf,
    commodityIds,
    retailOnly = false,
  }: {
    areaCode: JabodetabekAreaCode
    effectiveAsOf: string
    commodityIds?: readonly string[]
    retailOnly?: boolean
  }
): Promise<BenchmarkSeriesRow[]> {
  if (commodityIds !== undefined && commodityIds.length === 0) {
    return []
  }

  const areas: JabodetabekAreaCode[] =
    areaCode === 'dki-jakarta' ? ['dki-jakarta'] : [areaCode, 'dki-jakarta']

  const rows = await tx`
    select
      id,
      source_code,
      commodity_id,
      area_code,
      market_tier,
      observed_date::text as observed_date,
      price_idr,
      prev_price_idr,
      sanity_status,
      quarantine_reason,
      source_url
    from app.market_benchmarks
    where sanity_status = 'accepted'
      and area_code = any(${areas}::text[])
      ${commodityIds !== undefined ? tx`and commodity_id = any(${[...commodityIds]}::uuid[])` : tx``}
      and observed_date between (${effectiveAsOf}::date - interval '7 days')::date
                            and ${effectiveAsOf}::date
      and (${!retailOnly}::boolean or market_tier = 'market_retail')
    order by observed_date asc, source_code asc`

  return rows.map(mapBenchmarkSeriesRow)
}

// Public read query: NEVER selects source_raw_min_idr or source_raw_max_idr.
export async function listPublicAcceptedCommodityHistoryTx(
  tx: MarketBenchmarkSqlOrTx,
  {
    areaCode,
    commodityId,
    minObservedDate,
    effectiveAsOf,
  }: {
    areaCode: JabodetabekAreaCode
    commodityId: string
    minObservedDate: string
    effectiveAsOf: string
  }
): Promise<BenchmarkSeriesRow[]> {
  const areas: JabodetabekAreaCode[] =
    areaCode === 'dki-jakarta' ? ['dki-jakarta'] : [areaCode, 'dki-jakarta']

  const rows = await tx`
    select
      id,
      source_code,
      commodity_id,
      area_code,
      market_tier,
      observed_date::text as observed_date,
      price_idr,
      prev_price_idr,
      sanity_status,
      quarantine_reason,
      source_url
    from app.market_benchmarks
    where sanity_status = 'accepted'
      and commodity_id = ${commodityId}::uuid
      and area_code = any(${areas}::text[])
      and observed_date between ${minObservedDate}::date and ${effectiveAsOf}::date
      and market_tier in ('market_retail', 'market_wholesale')
    order by observed_date asc, source_code asc`

  return rows.map(mapBenchmarkSeriesRow)
}

export async function listCommodityProductLinksTx(
  tx: MarketBenchmarkSqlOrTx,
  productIds: readonly string[]
): Promise<ProductCommodityLinkRow[]> {
  if (productIds.length === 0) return []
  const rows = await tx`
    select
      cpl.product_id,
      cpl.commodity_id,
      c.slug as commodity_slug,
      c.display_name_id as commodity_name_id,
      c.display_name_en as commodity_name_en,
      c.base_unit,
      c.het_idr,
      c.hap_min_idr,
      c.hap_max_idr,
      c.regulation_ref,
      cpl.unit_multiplier
    from app.commodity_product_links cpl
    join app.commodities c on c.id = cpl.commodity_id
    where cpl.product_id = any(${[...productIds]}::uuid[])`
  return rows.map((raw) => {
    const r = raw as {
      product_id: string
      commodity_id: string
      commodity_slug: string
      commodity_name_id: string
      commodity_name_en: string
      base_unit: CommodityBaseUnit
      het_idr: string | number | null
      hap_min_idr: string | number | null
      hap_max_idr: string | number | null
      regulation_ref: string | null
      unit_multiplier: string | number
    }
    return {
      productId: r.product_id,
      commodityId: r.commodity_id,
      commoditySlug: r.commodity_slug,
      commodityNameId: r.commodity_name_id,
      commodityNameEn: r.commodity_name_en,
      baseUnit: r.base_unit,
      hetIdr: r.het_idr === null ? null : Number(r.het_idr),
      hapMinIdr: r.hap_min_idr === null ? null : Number(r.hap_min_idr),
      hapMaxIdr: r.hap_max_idr === null ? null : Number(r.hap_max_idr),
      regulationRef: r.regulation_ref,
      unitMultiplier: Number(r.unit_multiplier),
    }
  })
}

export function isPostgresUniqueViolation(error: unknown): boolean {
  return (error as { code?: string }).code === '23505'
}
