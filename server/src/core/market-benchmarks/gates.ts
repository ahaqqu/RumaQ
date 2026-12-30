import {
  isValidIsoCalendarDate,
  type IngestMarketBenchmarksQuarantinedItem,
  type MarketBenchmarkObservationInput,
} from '../../contract'
import { newId } from '../../domain'
import type {
  BenchmarkSeriesRow,
  CommodityRecord,
  JabodetabekAreaCode,
  MarketBenchmarkAreaCode,
  MarketBenchmarkFreshness,
  MarketBenchmarkHistoryDays,
  MarketBenchmarkSourceCode,
  MarketBenchmarkTier,
  ProductCommodityLinkRow,
  PublicMarketBenchmarkCommodity,
  PublicMarketBenchmarkDetailResponse,
  PublicMarketBenchmarkHistoryPoint,
  PublicMarketBenchmarkRegulation,
  PublicMarketBenchmarkRetail,
  PublicMarketBenchmarksResponse,
  PublicMarketBenchmarkWholesale,
  PublicProductMarketBenchmark,
  UpsertMarketBenchmarkRow,
} from './types'

export const INGEST_MAX_AGE_DAYS = 14
export const PUBLIC_ACTIVE_WINDOW_DAYS = 7
export const FRESH_MAX_AGE_DAYS = 3
export const JUMP_LOOKBACK_DAYS = 14
export const JUMP_UPPER_RATIO = 1.8
export const JUMP_LOWER_RATIO = 0.55
export const CROSS_SOURCE_CONFIRM_WINDOW_DAYS = 2

const MS_PER_DAY = 86_400_000

const SOURCE_PRIORITY_DKI: Record<MarketBenchmarkSourceCode, number> = {
  info_pangan_jakarta: 3,
  pihps_bi: 2,
  sp2kp_kemendag: 1,
}

const SOURCE_PRIORITY_BODETABEK: Record<MarketBenchmarkSourceCode, number> = {
  pihps_bi: 3,
  info_pangan_jakarta: 2,
  sp2kp_kemendag: 1,
}

export const isStrictCalendarDate = isValidIsoCalendarDate

function parseUtcDayMs(isoDate: string): number {
  const [yStr, mStr, dStr] = isoDate.split('-')
  return Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr))
}

/** Integer calendar day difference (`laterIso - earlierIso`). */
export function calendarDayDiff(laterIso: string, earlierIso: string): number {
  return Math.round((parseUtcDayMs(laterIso) - parseUtcDayMs(earlierIso)) / MS_PER_DAY)
}

export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const shifted = new Date(parseUtcDayMs(isoDate) + deltaDays * MS_PER_DAY)
  const y = String(shifted.getUTCFullYear()).padStart(4, '0')
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0')
  const d = String(shifted.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

type CandidateObservation = {
  commodity: CommodityRecord
  obs: MarketBenchmarkObservationInput
}

function seriesKey(
  sourceCode: MarketBenchmarkSourceCode,
  commodityId: string,
  areaCode: MarketBenchmarkAreaCode,
  marketTier: MarketBenchmarkTier
): string {
  return `${sourceCode}|${commodityId}|${areaCode}|${marketTier}`
}

function crossSourceKey(
  commodityId: string,
  areaCode: MarketBenchmarkAreaCode,
  marketTier: MarketBenchmarkTier
): string {
  return `${commodityId}|${areaCode}|${marketTier}`
}

function isWithinPlausibleBand(commodity: CommodityRecord, priceIdr: number): boolean {
  return priceIdr >= commodity.plausibleMinIdr && priceIdr <= commodity.plausibleMaxIdr
}

function confirmsJumpDirection(
  candidatePrice: number,
  priorPrice: number,
  otherPrice: number,
  ratio: number
): boolean {
  const levelDenom = Math.max(otherPrice, candidatePrice)
  if (levelDenom <= 0 || Math.abs(otherPrice - candidatePrice) / levelDenom > 0.3) {
    return false
  }
  if (ratio > JUMP_UPPER_RATIO) {
    // Upward jump confirmed only when the independent source both moved materially
    // above priorPrice AND agrees with candidatePrice within 30%.
    return otherPrice > priorPrice && otherPrice / priorPrice >= 1.35
  }
  // Downward jump confirmed symmetrically.
  return otherPrice < priorPrice && otherPrice / priorPrice <= 0.75
}

export interface EvaluatedBatchResult {
  receivedCount: number
  acceptedCount: number
  quarantinedCount: number
  rejectedFutureCount: number
  rejectedStaleCount: number
  unknownCommodityCount: number
  persistedRows: UpsertMarketBenchmarkRow[]
  quarantined: IngestMarketBenchmarksQuarantinedItem[]
}

function observationUniqueKey(
  sourceCode: MarketBenchmarkSourceCode,
  commodityId: string,
  areaCode: MarketBenchmarkAreaCode,
  marketTier: MarketBenchmarkTier,
  observedDate: string
): string {
  return `${sourceCode}|${commodityId}|${areaCode}|${marketTier}|${observedDate}`
}

/**
 * Evaluate all automated fail-closed ingest gates (Freshness, Plausible Band,
 * and Day-over-Day Jump with ±2d cross-source confirmation) in deterministic
 * chronological order.
 */
export function evaluateIngestBatchGates(input: {
  observations: readonly MarketBenchmarkObservationInput[]
  commoditiesBySlug: ReadonlyMap<string, CommodityRecord>
  priorAccepted: readonly BenchmarkSeriesRow[]
  todayWib: string
}): EvaluatedBatchResult {
  // Deduplicate defensively by unique tuple (keeping last in input order) so
  // direct callers never desync counts or history from persisted DB rows.
  const dedupedInput = new Map<string, MarketBenchmarkObservationInput>()
  for (const obs of input.observations) {
    const key = `${obs.sourceCode}|${obs.commoditySlug}|${obs.areaCode}|${obs.marketTier}|${obs.observedDate}`
    dedupedInput.set(key, obs)
  }

  const sorted = [...dedupedInput.values()].sort(
    (a, b) =>
      a.observedDate.localeCompare(b.observedDate) ||
      a.commoditySlug.localeCompare(b.commoditySlug) ||
      a.areaCode.localeCompare(b.areaCode) ||
      a.marketTier.localeCompare(b.marketTier) ||
      a.sourceCode.localeCompare(b.sourceCode)
  )

  let rejectedFutureCount = 0
  let rejectedStaleCount = 0
  let unknownCommodityCount = 0

  const candidates: CandidateObservation[] = []
  const batchCandidateKeys = new Set<string>()
  const batchCrossSourcePool = new Map<
    string,
    Array<{ sourceCode: MarketBenchmarkSourceCode; observedDate: string; priceIdr: number }>
  >()

  // Pass 1: filter unknown commodities and out-of-window freshness; index
  // plausible-band-passing observations so same-batch cross-source
  // confirmation is order-independent.
  for (const obs of sorted) {
    const commodity = input.commoditiesBySlug.get(obs.commoditySlug)
    if (commodity === undefined) {
      unknownCommodityCount += 1
      continue
    }
    if (!isStrictCalendarDate(obs.observedDate)) {
      rejectedStaleCount += 1
      continue
    }
    const ageDays = calendarDayDiff(input.todayWib, obs.observedDate)
    if (ageDays < 0) {
      rejectedFutureCount += 1
      continue
    }
    if (ageDays > INGEST_MAX_AGE_DAYS) {
      rejectedStaleCount += 1
      continue
    }

    candidates.push({ commodity, obs })
    batchCandidateKeys.add(
      observationUniqueKey(
        obs.sourceCode,
        commodity.id,
        obs.areaCode,
        obs.marketTier,
        obs.observedDate
      )
    )
    if (isWithinPlausibleBand(commodity, obs.priceIdr)) {
      const ck = crossSourceKey(commodity.id, obs.areaCode, obs.marketTier)
      const list = batchCrossSourcePool.get(ck) ?? []
      list.push({
        sourceCode: obs.sourceCode,
        observedDate: obs.observedDate,
        priceIdr: obs.priceIdr,
      })
      batchCrossSourcePool.set(ck, list)
    }
  }

  // Seed prior accepted map per series and cross-source map from DB history,
  // excluding any row superseded by the current batch so stale pre-overwrite
  // DB values cannot falsely confirm jumps.
  const seriesHistory = new Map<string, Array<{ observedDate: string; priceIdr: number }>>()
  const dbCrossSourcePool = new Map<
    string,
    Array<{ sourceCode: MarketBenchmarkSourceCode; observedDate: string; priceIdr: number }>
  >()

  for (const row of input.priorAccepted) {
    if (row.sanityStatus !== 'accepted') continue
    const sk = seriesKey(row.sourceCode, row.commodityId, row.areaCode, row.marketTier)
    const hist = seriesHistory.get(sk) ?? []
    hist.push({ observedDate: row.observedDate, priceIdr: row.priceIdr })
    seriesHistory.set(sk, hist)

    const rowKey = observationUniqueKey(
      row.sourceCode,
      row.commodityId,
      row.areaCode,
      row.marketTier,
      row.observedDate
    )
    if (batchCandidateKeys.has(rowKey)) continue

    const ck = crossSourceKey(row.commodityId, row.areaCode, row.marketTier)
    const cs = dbCrossSourcePool.get(ck) ?? []
    cs.push({
      sourceCode: row.sourceCode,
      observedDate: row.observedDate,
      priceIdr: row.priceIdr,
    })
    dbCrossSourcePool.set(ck, cs)
  }

  for (const hist of seriesHistory.values()) {
    hist.sort((a, b) => a.observedDate.localeCompare(b.observedDate))
  }

  const persistedRows: UpsertMarketBenchmarkRow[] = []
  const quarantined: IngestMarketBenchmarksQuarantinedItem[] = []
  let acceptedCount = 0
  let quarantinedCount = 0

  const evictSeriesDate = (sk: string, observedDate: string): void => {
    const hist = seriesHistory.get(sk)
    if (!hist) return
    const next = hist.filter((entry) => entry.observedDate !== observedDate)
    if (next.length !== hist.length) {
      seriesHistory.set(sk, next)
    }
  }

  // Pass 2: evaluate plausible-band + chronological day-over-day jump gate.
  for (const { commodity, obs } of candidates) {
    const sk = seriesKey(obs.sourceCode, commodity.id, obs.areaCode, obs.marketTier)

    if (!isWithinPlausibleBand(commodity, obs.priceIdr)) {
      evictSeriesDate(sk, obs.observedDate)
      quarantinedCount += 1
      quarantined.push({
        sourceCode: obs.sourceCode,
        commoditySlug: obs.commoditySlug,
        areaCode: obs.areaCode,
        marketTier: obs.marketTier,
        observedDate: obs.observedDate,
        reason: 'out_of_plausible_band',
      })
      persistedRows.push({
        id: newId(),
        sourceCode: obs.sourceCode,
        commodityId: commodity.id,
        areaCode: obs.areaCode,
        marketTier: obs.marketTier,
        observedDate: obs.observedDate,
        priceIdr: obs.priceIdr,
        prevPriceIdr: obs.prevPriceIdr,
        sourceRawMinIdr: obs.sourceRawMinIdr,
        sourceRawMaxIdr: obs.sourceRawMaxIdr,
        sanityStatus: 'quarantined',
        quarantineReason: 'out_of_plausible_band',
        sourceUrl: obs.sourceUrl,
      })
      continue
    }

    const hist = seriesHistory.get(sk) ?? []
    const prior = [...hist]
      .reverse()
      .find(
        (entry) =>
          entry.observedDate < obs.observedDate &&
          calendarDayDiff(obs.observedDate, entry.observedDate) <= JUMP_LOOKBACK_DAYS
      )

    let jumpQuarantined = false
    if (prior !== undefined) {
      const ratio = obs.priceIdr / prior.priceIdr
      if (ratio > JUMP_UPPER_RATIO || ratio < JUMP_LOWER_RATIO) {
        const ck = crossSourceKey(commodity.id, obs.areaCode, obs.marketTier)
        const confirmCandidates = [
          ...(dbCrossSourcePool.get(ck) ?? []),
          ...(batchCrossSourcePool.get(ck) ?? []),
        ]
        const confirmed = confirmCandidates.some(
          (other) =>
            other.sourceCode !== obs.sourceCode &&
            Math.abs(calendarDayDiff(obs.observedDate, other.observedDate)) <=
              CROSS_SOURCE_CONFIRM_WINDOW_DAYS &&
            confirmsJumpDirection(obs.priceIdr, prior.priceIdr, other.priceIdr, ratio)
        )
        if (!confirmed) {
          jumpQuarantined = true
        }
      }
    }

    if (jumpQuarantined) {
      evictSeriesDate(sk, obs.observedDate)
      quarantinedCount += 1
      quarantined.push({
        sourceCode: obs.sourceCode,
        commoditySlug: obs.commoditySlug,
        areaCode: obs.areaCode,
        marketTier: obs.marketTier,
        observedDate: obs.observedDate,
        reason: 'abrupt_jump',
      })
      persistedRows.push({
        id: newId(),
        sourceCode: obs.sourceCode,
        commodityId: commodity.id,
        areaCode: obs.areaCode,
        marketTier: obs.marketTier,
        observedDate: obs.observedDate,
        priceIdr: obs.priceIdr,
        prevPriceIdr: obs.prevPriceIdr,
        sourceRawMinIdr: obs.sourceRawMinIdr,
        sourceRawMaxIdr: obs.sourceRawMaxIdr,
        sanityStatus: 'quarantined',
        quarantineReason: 'abrupt_jump',
        sourceUrl: obs.sourceUrl,
      })
      continue
    }

    acceptedCount += 1
    const existingIdx = hist.findIndex((entry) => entry.observedDate === obs.observedDate)
    if (existingIdx >= 0) {
      hist[existingIdx] = { observedDate: obs.observedDate, priceIdr: obs.priceIdr }
    } else {
      hist.push({ observedDate: obs.observedDate, priceIdr: obs.priceIdr })
      hist.sort((a, b) => a.observedDate.localeCompare(b.observedDate))
    }
    seriesHistory.set(sk, hist)

    persistedRows.push({
      id: newId(),
      sourceCode: obs.sourceCode,
      commodityId: commodity.id,
      areaCode: obs.areaCode,
      marketTier: obs.marketTier,
      observedDate: obs.observedDate,
      priceIdr: obs.priceIdr,
      prevPriceIdr: obs.prevPriceIdr,
      sourceRawMinIdr: obs.sourceRawMinIdr,
      sourceRawMaxIdr: obs.sourceRawMaxIdr,
      sanityStatus: 'accepted',
      quarantineReason: null,
      sourceUrl: obs.sourceUrl,
    })
  }

  return {
    receivedCount: input.observations.length,
    acceptedCount,
    quarantinedCount,
    rejectedFutureCount,
    rejectedStaleCount,
    unknownCommodityCount,
    persistedRows,
    quarantined,
  }
}

function buildRegulationDto(
  commodity: Pick<CommodityRecord, 'hetIdr' | 'hapMinIdr' | 'hapMaxIdr' | 'regulationRef'>
): PublicMarketBenchmarkRegulation | null {
  if (
    commodity.hetIdr === null &&
    commodity.hapMinIdr === null &&
    commodity.hapMaxIdr === null &&
    commodity.regulationRef === null
  ) {
    return null
  }
  return {
    hetIdr: commodity.hetIdr,
    hapMinIdr: commodity.hapMinIdr,
    hapMaxIdr: commodity.hapMaxIdr,
    regulationRef: commodity.regulationRef,
  }
}

function computeMedianInt(prices: readonly number[]): number | null {
  if (prices.length === 0) return null
  const sorted = [...prices].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) {
    return sorted[mid]!
  }
  return Math.round((sorted[mid - 1]! + sorted[mid]!) / 2)
}

function computePctDelta(latest: number, baseline: number): number | null {
  if (baseline <= 0) return null
  const pct = Math.round(((latest - baseline) / baseline) * 1000) / 10
  return pct === 0 ? 0 : pct
}

function pickLatestBySourcePriority(
  rows: readonly BenchmarkSeriesRow[],
  priority: Readonly<Record<MarketBenchmarkSourceCode, number>>
): BenchmarkSeriesRow | null {
  if (rows.length === 0) return null
  const sorted = [...rows].sort((a, b) => {
    const dateCmp = b.observedDate.localeCompare(a.observedDate)
    if (dateCmp !== 0) return dateCmp
    return priority[b.sourceCode] - priority[a.sourceCode]
  })
  return sorted[0] ?? null
}

function resolveCommodityRetailAndWholesale(input: {
  commodityId: string
  acceptedRows: readonly BenchmarkSeriesRow[]
  area: JabodetabekAreaCode
  asOfDate: string
}): {
  retail: PublicMarketBenchmarkRetail | null
  wholesale: PublicMarketBenchmarkWholesale | null
} {
  const activeRows = input.acceptedRows.filter((row) => {
    if (row.commodityId !== input.commodityId || row.sanityStatus !== 'accepted') return false
    const age = calendarDayDiff(input.asOfDate, row.observedDate)
    return age >= 0 && age <= PUBLIC_ACTIVE_WINDOW_DAYS
  })

  const isDki = input.area === 'dki-jakarta'
  const nativeRetailRows = activeRows.filter(
    (row) => row.areaCode === input.area && row.marketTier === 'market_retail'
  )
  const dkiRetailRows = activeRows.filter(
    (row) => row.areaCode === 'dki-jakarta' && row.marketTier === 'market_retail'
  )

  let resolvedArea: JabodetabekAreaCode = input.area
  let isFallbackArea = false
  let chosenRetail: BenchmarkSeriesRow | null = null
  let retailPool: BenchmarkSeriesRow[] = []

  if (isDki) {
    chosenRetail = pickLatestBySourcePriority(dkiRetailRows, SOURCE_PRIORITY_DKI)
    retailPool = dkiRetailRows
  } else if (nativeRetailRows.length > 0) {
    chosenRetail = pickLatestBySourcePriority(nativeRetailRows, SOURCE_PRIORITY_BODETABEK)
    retailPool = nativeRetailRows
  } else if (dkiRetailRows.length > 0) {
    chosenRetail = pickLatestBySourcePriority(dkiRetailRows, SOURCE_PRIORITY_DKI)
    retailPool = dkiRetailRows
    resolvedArea = 'dki-jakarta'
    isFallbackArea = true
  }

  let retail: PublicMarketBenchmarkRetail | null = null
  if (chosenRetail !== null) {
    const retailSeries = retailPool
      .filter((row) => row.sourceCode === chosenRetail.sourceCode)
      .sort((a, b) => a.observedDate.localeCompare(b.observedDate))
    const seriesPrices = retailSeries.map((r) => r.priceIdr)
    const prevFromSeries =
      retailSeries.length >= 2 ? retailSeries[retailSeries.length - 2]!.priceIdr : null
    const delta7dPct =
      retailSeries.length >= 2
        ? computePctDelta(chosenRetail.priceIdr, retailSeries[0]!.priceIdr)
        : null

    retail = {
      priceIdr: chosenRetail.priceIdr,
      prevPriceIdr: chosenRetail.prevPriceIdr ?? prevFromSeries,
      observedDate: chosenRetail.observedDate,
      sourceCode: chosenRetail.sourceCode,
      median7dIdr: computeMedianInt(seriesPrices),
      delta7dPct,
      isFallbackArea,
      observedAreaCode: resolvedArea,
    }
  }

  // Wholesale comes strictly from city-native PIHPS BI tier=3; never fall back to DKI.
  const wholesaleSeries = activeRows
    .filter(
      (row) =>
        row.areaCode === input.area &&
        row.marketTier === 'market_wholesale' &&
        row.sourceCode === 'pihps_bi'
    )
    .sort((a, b) => a.observedDate.localeCompare(b.observedDate))

  let wholesale: PublicMarketBenchmarkWholesale | null = null
  if (wholesaleSeries.length > 0) {
    const latestWholesale = wholesaleSeries[wholesaleSeries.length - 1]!
    const wholesaleDelta7dPct =
      wholesaleSeries.length >= 2
        ? computePctDelta(latestWholesale.priceIdr, wholesaleSeries[0]!.priceIdr)
        : null
    const retailSpreadPct =
      retail !== null && !retail.isFallbackArea
        ? computePctDelta(retail.priceIdr, latestWholesale.priceIdr)
        : null

    wholesale = {
      priceIdr: latestWholesale.priceIdr,
      observedDate: latestWholesale.observedDate,
      retailSpreadPct,
      delta7dPct: wholesaleDelta7dPct,
    }
  }

  return { retail, wholesale }
}

export function classifyFreshness(
  asOfDate: string,
  latestObservedDate: string | null
): MarketBenchmarkFreshness {
  if (latestObservedDate === null) return 'stale'
  const age = calendarDayDiff(asOfDate, latestObservedDate)
  if (age < 0 || age > PUBLIC_ACTIVE_WINDOW_DAYS) return 'stale'
  if (age <= FRESH_MAX_AGE_DAYS) return 'fresh'
  return 'holiday_gap'
}

export function resolveAreaBenchmarks(input: {
  commodities: readonly CommodityRecord[]
  acceptedRows: readonly BenchmarkSeriesRow[]
  area: JabodetabekAreaCode
  asOfDate: string
  nextTransitionAt: string
}): PublicMarketBenchmarksResponse {
  let latestObservedDate: string | null = null

  const commodities: PublicMarketBenchmarkCommodity[] = [...input.commodities]
    .sort((a, b) => a.sortOrder - b.sortOrder || a.slug.localeCompare(b.slug))
    .map((commodity) => {
      const { retail, wholesale } = resolveCommodityRetailAndWholesale({
        commodityId: commodity.id,
        acceptedRows: input.acceptedRows,
        area: input.area,
        asOfDate: input.asOfDate,
      })

      if (
        retail !== null &&
        (latestObservedDate === null || retail.observedDate > latestObservedDate)
      ) {
        latestObservedDate = retail.observedDate
      }
      if (
        wholesale !== null &&
        (latestObservedDate === null || wholesale.observedDate > latestObservedDate)
      ) {
        latestObservedDate = wholesale.observedDate
      }

      return {
        id: commodity.id,
        slug: commodity.slug,
        displayNameId: commodity.displayNameId,
        displayNameEn: commodity.displayNameEn,
        categoryGroup: commodity.categoryGroup,
        baseUnit: commodity.baseUnit,
        sortOrder: commodity.sortOrder,
        retail,
        wholesale,
        regulation: buildRegulationDto(commodity),
      }
    })

  return {
    area: input.area,
    asOfDate: input.asOfDate,
    latestObservedDate,
    freshness: classifyFreshness(input.asOfDate, latestObservedDate),
    nextTransitionAt: input.nextTransitionAt,
    commodities,
  }
}

export function resolveCommodityBenchmarkDetail(input: {
  commodity: CommodityRecord
  acceptedRows: readonly BenchmarkSeriesRow[]
  area: JabodetabekAreaCode
  asOfDate: string
  nextTransitionAt: string
  days: MarketBenchmarkHistoryDays
}): PublicMarketBenchmarkDetailResponse {
  const { retail, wholesale } = resolveCommodityRetailAndWholesale({
    commodityId: input.commodity.id,
    acceptedRows: input.acceptedRows,
    area: input.area,
    asOfDate: input.asOfDate,
  })

  let latestObservedDate: string | null = null
  if (retail !== null) {
    latestObservedDate = retail.observedDate
  }
  if (
    wholesale !== null &&
    (latestObservedDate === null || wholesale.observedDate > latestObservedDate)
  ) {
    latestObservedDate = wholesale.observedDate
  }

  const historyStartDate = shiftIsoDate(input.asOfDate, -(input.days - 1))
  const byDate = new Map<string, BenchmarkSeriesRow[]>()
  for (const row of input.acceptedRows) {
    if (
      row.commodityId !== input.commodity.id ||
      row.sanityStatus !== 'accepted' ||
      row.observedDate < historyStartDate ||
      row.observedDate > input.asOfDate
    ) {
      continue
    }
    const existing = byDate.get(row.observedDate) ?? []
    existing.push(row)
    byDate.set(row.observedDate, existing)
  }

  const isDki = input.area === 'dki-jakarta'
  const sortedDates = [...byDate.keys()].sort((a, b) => a.localeCompare(b))
  const history: PublicMarketBenchmarkHistoryPoint[] = []

  for (const observedDate of sortedDates) {
    const dayRows = byDate.get(observedDate) ?? []
    const nativeRetailRows = dayRows.filter(
      (row) => row.areaCode === input.area && row.marketTier === 'market_retail'
    )
    const dkiRetailRows = dayRows.filter(
      (row) => row.areaCode === 'dki-jakarta' && row.marketTier === 'market_retail'
    )

    let chosenRetail: BenchmarkSeriesRow | null = null
    let isFallbackArea = false
    if (isDki) {
      chosenRetail = pickLatestBySourcePriority(dkiRetailRows, SOURCE_PRIORITY_DKI)
    } else if (nativeRetailRows.length > 0) {
      chosenRetail = pickLatestBySourcePriority(nativeRetailRows, SOURCE_PRIORITY_BODETABEK)
    } else if (dkiRetailRows.length > 0) {
      chosenRetail = pickLatestBySourcePriority(dkiRetailRows, SOURCE_PRIORITY_DKI)
      isFallbackArea = true
    }

    const wholesaleRow =
      dayRows.find(
        (row) =>
          row.areaCode === input.area &&
          row.marketTier === 'market_wholesale' &&
          row.sourceCode === 'pihps_bi'
      ) ?? null

    if (chosenRetail === null && wholesaleRow === null) {
      continue
    }

    history.push({
      observedDate,
      retailPriceIdr: chosenRetail?.priceIdr ?? null,
      wholesalePriceIdr: wholesaleRow?.priceIdr ?? null,
      isFallbackArea,
    })
  }

  return {
    area: input.area,
    asOfDate: input.asOfDate,
    latestObservedDate,
    freshness: classifyFreshness(input.asOfDate, latestObservedDate),
    nextTransitionAt: input.nextTransitionAt,
    days: input.days,
    commodity: {
      id: input.commodity.id,
      slug: input.commodity.slug,
      displayNameId: input.commodity.displayNameId,
      displayNameEn: input.commodity.displayNameEn,
      categoryGroup: input.commodity.categoryGroup,
      baseUnit: input.commodity.baseUnit,
      sortOrder: input.commodity.sortOrder,
      retail,
      wholesale,
      regulation: buildRegulationDto(input.commodity),
    },
    history,
  }
}

export function resolveProductBenchmarksFromRows(input: {
  links: readonly ProductCommodityLinkRow[]
  acceptedRows: readonly BenchmarkSeriesRow[]
  areaCode: JabodetabekAreaCode
  asOfDate: string
}): Map<string, PublicProductMarketBenchmark> {
  const result = new Map<string, PublicProductMarketBenchmark>()
  const cacheByCommodityId = new Map<string, PublicMarketBenchmarkRetail | null>()

  for (const link of input.links) {
    let retail = cacheByCommodityId.get(link.commodityId)
    if (retail === undefined) {
      retail = resolveCommodityRetailAndWholesale({
        commodityId: link.commodityId,
        acceptedRows: input.acceptedRows,
        area: input.areaCode,
        asOfDate: input.asOfDate,
      }).retail
      cacheByCommodityId.set(link.commodityId, retail)
    }
    if (retail === null) continue

    const scaledRetailPriceIdr = Math.max(1, Math.round(retail.priceIdr * link.unitMultiplier))
    result.set(link.productId, {
      commoditySlug: link.commoditySlug,
      commodityNameId: link.commodityNameId,
      commodityNameEn: link.commodityNameEn,
      baseUnit: link.baseUnit,
      unitMultiplier: link.unitMultiplier,
      scaledRetailPriceIdr,
      baseRetailPriceIdr: retail.priceIdr,
      observedDate: retail.observedDate,
      sourceCode: retail.sourceCode,
      isFallbackArea: retail.isFallbackArea,
      observedAreaCode: retail.observedAreaCode,
      regulation: buildRegulationDto({
        hetIdr: link.hetIdr,
        hapMinIdr: link.hapMinIdr,
        hapMaxIdr: link.hapMaxIdr,
        regulationRef: link.regulationRef,
      }),
    })
  }

  return result
}
