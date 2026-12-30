// The market-benchmarks feature's only importable surface (architecture rule R11).
export {
  ingestMarketBenchmarks,
  getPublicMarketBenchmarks,
  getPublicMarketBenchmarkBySlug,
  refreshDeterministicCommodityLinksTx,
  resolveProductMarketBenchmarksTx,
  type IngestMarketBenchmarksInput,
  type IngestMarketBenchmarksResult,
} from './service'
export {
  listCommoditiesTx,
  readProductBenchmarkVersionTx,
  type MarketBenchmarkSql,
  type MarketBenchmarkSqlOrTx,
  type MarketBenchmarkTx,
} from './repository'
export {
  calendarDayDiff,
  classifyFreshness,
  evaluateIngestBatchGates,
  isStrictCalendarDate,
  resolveAreaBenchmarks,
  resolveCommodityBenchmarkDetail,
  resolveProductBenchmarksFromRows,
  shiftIsoDate,
} from './gates'
export {
  computeCompatibleUnitMultiplier,
  matchProductToCommodity,
  matchProductsToCommodities,
} from './matcher'
export type {
  BenchmarkSeriesRow,
  CommodityBaseUnit,
  CommodityCategoryGroup,
  CommodityRecord,
  DeterministicCommodityLink,
  JabodetabekAreaCode,
  MarketBenchmarkAreaCode,
  MarketBenchmarkFreshness,
  MarketBenchmarkHistoryDays,
  MarketBenchmarkQuarantineReason,
  MarketBenchmarkReadEnvelope,
  MarketBenchmarkSanityStatus,
  MarketBenchmarkSourceCode,
  MarketBenchmarkTier,
  MatchableProductRow,
  ProductCommodityLinkRow,
  PublicMarketBenchmarkCommodity,
  PublicMarketBenchmarkDetailResponse,
  PublicMarketBenchmarkHistoryPoint,
  PublicMarketBenchmarkRegulation,
  PublicMarketBenchmarkRetail,
  PublicMarketBenchmarksResponse,
  PublicMarketBenchmarkWholesale,
  PublicProductMarketBenchmark,
} from './types'
