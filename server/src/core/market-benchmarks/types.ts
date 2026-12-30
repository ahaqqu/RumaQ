import type {
  CommodityBaseUnit,
  CommodityCategoryGroup,
  JabodetabekAreaCode,
  MarketBenchmarkAreaCode,
  MarketBenchmarkFreshness,
  MarketBenchmarkHistoryDays,
  MarketBenchmarkQuarantineReason,
  MarketBenchmarkSanityStatus,
  MarketBenchmarkSourceCode,
  MarketBenchmarkTier,
  PublicMarketBenchmarkCommodityWire,
  PublicMarketBenchmarkDetailResponseWire,
  PublicMarketBenchmarkHistoryPointWire,
  PublicMarketBenchmarkRegulationWire,
  PublicMarketBenchmarkRetailWire,
  PublicMarketBenchmarksResponseWire,
  PublicMarketBenchmarkWholesaleWire,
  PublicProductMarketBenchmarkWire,
} from '../../contract'

export type {
  CommodityBaseUnit,
  CommodityCategoryGroup,
  JabodetabekAreaCode,
  MarketBenchmarkAreaCode,
  MarketBenchmarkFreshness,
  MarketBenchmarkHistoryDays,
  MarketBenchmarkQuarantineReason,
  MarketBenchmarkSanityStatus,
  MarketBenchmarkSourceCode,
  MarketBenchmarkTier,
}

export interface CommodityRecord {
  id: string
  slug: string
  displayNameId: string
  displayNameEn: string
  categoryGroup: CommodityCategoryGroup
  baseUnit: CommodityBaseUnit
  hetIdr: number | null
  hapMinIdr: number | null
  hapMaxIdr: number | null
  regulationRef: string | null
  plausibleMinIdr: number
  plausibleMaxIdr: number
  sortOrder: number
}

export interface BenchmarkSeriesRow {
  id: string
  sourceCode: MarketBenchmarkSourceCode
  commodityId: string
  areaCode: MarketBenchmarkAreaCode
  marketTier: MarketBenchmarkTier
  observedDate: string
  priceIdr: number
  prevPriceIdr: number | null
  sanityStatus: MarketBenchmarkSanityStatus
  quarantineReason: MarketBenchmarkQuarantineReason | null
  sourceUrl: string
}

export interface UpsertMarketBenchmarkRow {
  id: string
  sourceCode: MarketBenchmarkSourceCode
  commodityId: string
  areaCode: MarketBenchmarkAreaCode
  marketTier: MarketBenchmarkTier
  observedDate: string
  priceIdr: number
  prevPriceIdr: number | null
  sourceRawMinIdr: number | null
  sourceRawMaxIdr: number | null
  sanityStatus: MarketBenchmarkSanityStatus
  quarantineReason: MarketBenchmarkQuarantineReason | null
  sourceUrl: string
}

export interface MatchableProductRow {
  id: string
  name: string
  brand: string | null
  variant: string | null
  form: string | null
  sizeValue: number | null
  sizeUnit: 'g' | 'ml' | 'pcs' | null
  packCount: number
  packLabel: string | null
  categorySlug: string | null
}

export interface DeterministicCommodityLink {
  productId: string
  commodityId: string
  unitMultiplier: number
}

export interface ProductCommodityLinkRow {
  productId: string
  commodityId: string
  commoditySlug: string
  commodityNameId: string
  commodityNameEn: string
  baseUnit: CommodityBaseUnit
  hetIdr: number | null
  hapMinIdr: number | null
  hapMaxIdr: number | null
  regulationRef: string | null
  unitMultiplier: number
}

export type PublicMarketBenchmarkRegulation = PublicMarketBenchmarkRegulationWire
export type PublicMarketBenchmarkRetail = PublicMarketBenchmarkRetailWire
export type PublicMarketBenchmarkWholesale = PublicMarketBenchmarkWholesaleWire
export type PublicMarketBenchmarkCommodity = PublicMarketBenchmarkCommodityWire
export type PublicMarketBenchmarksResponse = PublicMarketBenchmarksResponseWire
export type PublicMarketBenchmarkHistoryPoint = PublicMarketBenchmarkHistoryPointWire
export type PublicMarketBenchmarkDetailResponse = PublicMarketBenchmarkDetailResponseWire
export type PublicProductMarketBenchmark = PublicProductMarketBenchmarkWire

export interface MarketBenchmarkReadEnvelope<T> {
  data: T
  etag: string
  nextTransitionAt: string
}

export interface MarketBenchmarksVersionClock {
  benchVer: string
  commVer: string
  jakartaDate: string
  effectiveAsOf: string
  nextTransitionAt: string
}
