import * as v from 'valibot'
import { httpsUrlSchema, isoDateSchema, uuidSchema } from './wire'

export function isValidIsoCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [yStr, mStr, dStr] = value.split('-')
  const y = Number(yStr)
  const m = Number(mStr)
  const d = Number(dStr)
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > 31) return false
  const probe = new Date(0)
  probe.setUTCFullYear(y, m - 1, d)
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d
}

function hasUniqueObservationKeys(observations: MarketBenchmarkObservationInput[]): boolean {
  const seen = new Set<string>()
  for (const obs of observations) {
    const key = `${obs.sourceCode}|${obs.commoditySlug}|${obs.areaCode}|${obs.marketTier}|${obs.observedDate}`
    if (seen.has(key)) return false
    seen.add(key)
  }
  return true
}

export const MARKET_BENCHMARK_SOURCE_CODES = [
  'pihps_bi',
  'info_pangan_jakarta',
  'sp2kp_kemendag',
] as const
export const marketBenchmarkSourceCodeSchema = v.picklist(MARKET_BENCHMARK_SOURCE_CODES)
export type MarketBenchmarkSourceCode = v.InferOutput<typeof marketBenchmarkSourceCodeSchema>

export const JABODETABEK_AREA_CODES = [
  'dki-jakarta',
  'kota-depok',
  'kota-bekasi',
  'kota-bogor',
  'kota-tangerang',
] as const
export const jabodetabekAreaCodeSchema = v.picklist(JABODETABEK_AREA_CODES)
export type JabodetabekAreaCode = v.InferOutput<typeof jabodetabekAreaCodeSchema>

export const MARKET_BENCHMARK_AREA_CODES = [...JABODETABEK_AREA_CODES, 'nasional'] as const
export const marketBenchmarkAreaCodeSchema = v.picklist(MARKET_BENCHMARK_AREA_CODES)
export type MarketBenchmarkAreaCode = v.InferOutput<typeof marketBenchmarkAreaCodeSchema>

export const MARKET_BENCHMARK_TIERS = [
  'market_retail',
  'market_wholesale',
  'modern_retail',
] as const
export const marketBenchmarkTierSchema = v.picklist(MARKET_BENCHMARK_TIERS)
export type MarketBenchmarkTier = v.InferOutput<typeof marketBenchmarkTierSchema>

export const COMMODITY_CATEGORY_GROUPS = [
  'beras',
  'minyak_gula',
  'bumbu_sayur',
  'protein',
  'energi_lain',
] as const
export const commodityCategoryGroupSchema = v.picklist(COMMODITY_CATEGORY_GROUPS)
export type CommodityCategoryGroup = v.InferOutput<typeof commodityCategoryGroupSchema>

export const COMMODITY_BASE_UNITS = ['kg', 'L', 'ekor', 'butir', 'tabung'] as const
export const commodityBaseUnitSchema = v.picklist(COMMODITY_BASE_UNITS)
export type CommodityBaseUnit = v.InferOutput<typeof commodityBaseUnitSchema>

export const MARKET_BENCHMARK_FRESHNESS_STATES = ['fresh', 'holiday_gap', 'stale'] as const
export const marketBenchmarkFreshnessSchema = v.picklist(MARKET_BENCHMARK_FRESHNESS_STATES)
export type MarketBenchmarkFreshness = v.InferOutput<typeof marketBenchmarkFreshnessSchema>

export const MARKET_BENCHMARK_SANITY_STATUSES = ['accepted', 'quarantined'] as const
export const marketBenchmarkSanityStatusSchema = v.picklist(MARKET_BENCHMARK_SANITY_STATUSES)
export type MarketBenchmarkSanityStatus = v.InferOutput<typeof marketBenchmarkSanityStatusSchema>

export const MARKET_BENCHMARK_QUARANTINE_REASONS = ['out_of_plausible_band', 'abrupt_jump'] as const
export const marketBenchmarkQuarantineReasonSchema = v.picklist(MARKET_BENCHMARK_QUARANTINE_REASONS)
export type MarketBenchmarkQuarantineReason = v.InferOutput<
  typeof marketBenchmarkQuarantineReasonSchema
>

export const commoditySlugSchema = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(80),
  v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
)
export type CommoditySlug = v.InferOutput<typeof commoditySlugSchema>

export const benchmarkObservedDateSchema = v.pipe(
  isoDateSchema,
  v.check(isValidIsoCalendarDate, 'observedDate must be a valid YYYY-MM-DD calendar date')
)

const positiveIdrIntSchema = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100_000_000))
const nonNegativeIdrIntSchema = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(0),
  v.maxValue(100_000_000)
)

// POST /internal/v1/market-benchmarks/ingest
export const marketBenchmarkObservationInputSchema = v.strictObject({
  sourceCode: marketBenchmarkSourceCodeSchema,
  commoditySlug: commoditySlugSchema,
  areaCode: marketBenchmarkAreaCodeSchema,
  marketTier: marketBenchmarkTierSchema,
  observedDate: benchmarkObservedDateSchema,
  priceIdr: positiveIdrIntSchema,
  prevPriceIdr: v.optional(v.nullable(positiveIdrIntSchema), null),
  sourceRawMinIdr: v.optional(v.nullable(nonNegativeIdrIntSchema), null),
  sourceRawMaxIdr: v.optional(v.nullable(nonNegativeIdrIntSchema), null),
  sourceUrl: httpsUrlSchema,
})
export type MarketBenchmarkObservationInput = v.InferOutput<
  typeof marketBenchmarkObservationInputSchema
>

export const ingestMarketBenchmarksRequestSchema = v.strictObject({
  sourceRunRef: v.optional(
    v.nullable(v.pipe(v.string(), v.minLength(1), v.maxLength(200), v.regex(/\S/))),
    null
  ),
  observations: v.pipe(
    v.array(marketBenchmarkObservationInputSchema),
    v.minLength(1),
    v.maxLength(1000),
    v.check(
      hasUniqueObservationKeys,
      'observations must not contain duplicate (sourceCode, commoditySlug, areaCode, marketTier, observedDate) keys'
    )
  ),
})
export type IngestMarketBenchmarksRequest = v.InferOutput<
  typeof ingestMarketBenchmarksRequestSchema
>

export const ingestMarketBenchmarksQuarantinedItemSchema = v.strictObject({
  sourceCode: marketBenchmarkSourceCodeSchema,
  commoditySlug: commoditySlugSchema,
  areaCode: marketBenchmarkAreaCodeSchema,
  marketTier: marketBenchmarkTierSchema,
  observedDate: benchmarkObservedDateSchema,
  reason: marketBenchmarkQuarantineReasonSchema,
})
export type IngestMarketBenchmarksQuarantinedItem = v.InferOutput<
  typeof ingestMarketBenchmarksQuarantinedItemSchema
>

export const ingestMarketBenchmarksResponseSchema = v.strictObject({
  receivedCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
  acceptedCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
  quarantinedCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
  rejectedFutureCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
  rejectedStaleCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
  unknownCommodityCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
  linkedProductsCount: v.pipe(v.number(), v.integer(), v.minValue(0)),
  quarantined: v.array(ingestMarketBenchmarksQuarantinedItemSchema),
})
export type IngestMarketBenchmarksResponse = v.InferOutput<
  typeof ingestMarketBenchmarksResponseSchema
>

// Public market benchmark DTOs (never include sourceRawMinIdr / sourceRawMaxIdr).
export const publicMarketBenchmarkRegulationSchema = v.object({
  hetIdr: v.nullable(v.number()),
  hapMinIdr: v.nullable(v.number()),
  hapMaxIdr: v.nullable(v.number()),
  regulationRef: v.nullable(v.string()),
})
export type PublicMarketBenchmarkRegulationWire = v.InferOutput<
  typeof publicMarketBenchmarkRegulationSchema
>

export const publicMarketBenchmarkRetailSchema = v.object({
  priceIdr: v.number(),
  prevPriceIdr: v.nullable(v.number()),
  observedDate: benchmarkObservedDateSchema,
  sourceCode: marketBenchmarkSourceCodeSchema,
  median7dIdr: v.nullable(v.number()),
  delta7dPct: v.nullable(v.number()),
  isFallbackArea: v.boolean(),
  observedAreaCode: jabodetabekAreaCodeSchema,
})
export type PublicMarketBenchmarkRetailWire = v.InferOutput<
  typeof publicMarketBenchmarkRetailSchema
>

export const publicMarketBenchmarkWholesaleSchema = v.object({
  priceIdr: v.number(),
  observedDate: benchmarkObservedDateSchema,
  retailSpreadPct: v.nullable(v.number()),
  delta7dPct: v.nullable(v.number()),
})
export type PublicMarketBenchmarkWholesaleWire = v.InferOutput<
  typeof publicMarketBenchmarkWholesaleSchema
>

export const publicMarketBenchmarkCommoditySchema = v.object({
  id: uuidSchema,
  slug: commoditySlugSchema,
  displayNameId: v.string(),
  displayNameEn: v.string(),
  categoryGroup: commodityCategoryGroupSchema,
  baseUnit: commodityBaseUnitSchema,
  sortOrder: v.number(),
  retail: v.nullable(publicMarketBenchmarkRetailSchema),
  wholesale: v.nullable(publicMarketBenchmarkWholesaleSchema),
  regulation: v.nullable(publicMarketBenchmarkRegulationSchema),
})
export type PublicMarketBenchmarkCommodityWire = v.InferOutput<
  typeof publicMarketBenchmarkCommoditySchema
>

export const MARKET_BENCHMARK_HISTORY_DAYS = [7, 30, 90] as const
export const marketBenchmarkHistoryDaysSchema = v.picklist(MARKET_BENCHMARK_HISTORY_DAYS)
export type MarketBenchmarkHistoryDays = v.InferOutput<typeof marketBenchmarkHistoryDaysSchema>

export const publicMarketBenchmarksResponseSchema = v.object({
  area: jabodetabekAreaCodeSchema,
  asOfDate: benchmarkObservedDateSchema,
  latestObservedDate: v.nullable(benchmarkObservedDateSchema),
  freshness: marketBenchmarkFreshnessSchema,
  nextTransitionAt: v.string(),
  commodities: v.array(publicMarketBenchmarkCommoditySchema),
})
export type PublicMarketBenchmarksResponseWire = v.InferOutput<
  typeof publicMarketBenchmarksResponseSchema
>

export const publicMarketBenchmarkHistoryPointSchema = v.object({
  observedDate: benchmarkObservedDateSchema,
  retailPriceIdr: v.nullable(v.number()),
  wholesalePriceIdr: v.nullable(v.number()),
  isFallbackArea: v.boolean(),
})
export type PublicMarketBenchmarkHistoryPointWire = v.InferOutput<
  typeof publicMarketBenchmarkHistoryPointSchema
>

export const publicMarketBenchmarkDetailResponseSchema = v.object({
  area: jabodetabekAreaCodeSchema,
  asOfDate: benchmarkObservedDateSchema,
  latestObservedDate: v.nullable(benchmarkObservedDateSchema),
  freshness: marketBenchmarkFreshnessSchema,
  nextTransitionAt: v.string(),
  days: marketBenchmarkHistoryDaysSchema,
  commodity: publicMarketBenchmarkCommoditySchema,
  history: v.array(publicMarketBenchmarkHistoryPointSchema),
})
export type PublicMarketBenchmarkDetailResponseWire = v.InferOutput<
  typeof publicMarketBenchmarkDetailResponseSchema
>

export const publicProductMarketBenchmarkSchema = v.object({
  commoditySlug: commoditySlugSchema,
  commodityNameId: v.string(),
  commodityNameEn: v.string(),
  baseUnit: commodityBaseUnitSchema,
  unitMultiplier: v.number(),
  scaledRetailPriceIdr: v.number(),
  baseRetailPriceIdr: v.number(),
  observedDate: benchmarkObservedDateSchema,
  sourceCode: marketBenchmarkSourceCodeSchema,
  isFallbackArea: v.boolean(),
  observedAreaCode: jabodetabekAreaCodeSchema,
  regulation: v.nullable(publicMarketBenchmarkRegulationSchema),
})
export type PublicProductMarketBenchmarkWire = v.InferOutput<
  typeof publicProductMarketBenchmarkSchema
>
