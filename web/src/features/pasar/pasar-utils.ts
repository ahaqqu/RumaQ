import type {
  PublicMarketBenchmarkCommodityDto,
  PublicProductMarketBenchmarkDto,
} from '../../fixtures'
import type { AppLocale } from '../../i18n'
import type { JabodetabekAreaCode } from '../../lib/pasar-area'
import { formatIdr } from '../../lib/truth-formatters'

export type PasarCategoryFilter = 'all' | PublicMarketBenchmarkCommodityDto['categoryGroup']

export const PASAR_CATEGORY_ORDER: readonly PasarCategoryFilter[] = [
  'all',
  'beras',
  'minyak_gula',
  'bumbu_sayur',
  'protein',
  'energi_lain',
]

export type CommodityStatusKind =
  | 'unavailable'
  | 'pricey_easing'
  | 'pricey'
  | 'down'
  | 'up'
  | 'steady'

export interface CommodityStatusBadge {
  kind: CommodityStatusKind
  labelKey: `pasar.status.${CommodityStatusKind}`
  className: string
}

const STATUS_BADGE_MAP: Record<CommodityStatusKind, CommodityStatusBadge> = {
  unavailable: {
    kind: 'unavailable',
    labelKey: 'pasar.status.unavailable',
    className: 'bg-surface-2 text-ink-3',
  },
  pricey_easing: {
    kind: 'pricey_easing',
    labelKey: 'pasar.status.pricey_easing',
    className: 'bg-gold-soft text-gold-ink',
  },
  pricey: {
    kind: 'pricey',
    labelKey: 'pasar.status.pricey',
    className: 'bg-warn-soft text-warn-ink',
  },
  down: {
    kind: 'down',
    labelKey: 'pasar.status.down',
    className: 'bg-emerald-soft text-emerald-ink',
  },
  up: {
    kind: 'up',
    labelKey: 'pasar.status.up',
    className: 'bg-warn-soft text-warn-ink',
  },
  steady: {
    kind: 'steady',
    labelKey: 'pasar.status.steady',
    className: 'bg-surface-2 text-ink-2',
  },
}

const AREA_LABELS: Record<JabodetabekAreaCode, { id: string; en: string }> = {
  'dki-jakarta': { id: 'DKI Jakarta', en: 'DKI Jakarta' },
  'kota-depok': { id: 'Kota Depok', en: 'Depok' },
  'kota-bekasi': { id: 'Kota Bekasi', en: 'Bekasi' },
  'kota-bogor': { id: 'Kota Bogor', en: 'Bogor' },
  'kota-tangerang': { id: 'Kota Tangerang', en: 'Tangerang' },
}

const SOURCE_LABELS: Record<
  NonNullable<PublicMarketBenchmarkCommodityDto['retail']>['sourceCode'],
  { id: string; en: string }
> = {
  pihps_bi: { id: 'PIHPS BI', en: 'PIHPS BI' },
  info_pangan_jakarta: { id: 'Info Pangan Jakarta', en: 'Info Pangan Jakarta' },
  sp2kp_kemendag: { id: 'SP2KP Kemendag', en: 'SP2KP Kemendag' },
}

/** Rounds an IDR benchmark price to the nearest Rp 100 (minimum Rp 100). */
export function roundTo100(priceIdr: number): number {
  return Math.max(100, Math.round(priceIdr / 100) * 100)
}

export function getAreaLabel(area: JabodetabekAreaCode, locale: AppLocale): string {
  return AREA_LABELS[area][locale]
}

export function getSourceLabel(
  sourceCode: NonNullable<PublicMarketBenchmarkCommodityDto['retail']>['sourceCode'],
  locale: AppLocale
): string {
  return SOURCE_LABELS[sourceCode][locale]
}

export function getStatusBadgeDefinition(kind: CommodityStatusKind): CommodityStatusBadge {
  return STATUS_BADGE_MAP[kind]
}

/**
 * Derives ONE mutually exclusive consumer-friendly status pill for a commodity card
 * from its retail 7-day movement and government HET/HAP ceiling.
 */
export function deriveCommodityStatus(
  commodity: PublicMarketBenchmarkCommodityDto
): CommodityStatusBadge {
  const { retail, regulation } = commodity
  if (retail === null) {
    return STATUS_BADGE_MAP.unavailable
  }

  const ceilingIdr = regulation?.hapMaxIdr ?? regulation?.hetIdr ?? null
  const isAboveCeiling = ceilingIdr !== null && retail.priceIdr > ceilingIdr
  const isDown =
    retail.delta7dPct !== null
      ? retail.delta7dPct <= -3.0
      : retail.prevPriceIdr !== null && retail.priceIdr - retail.prevPriceIdr <= -500
  const isUp =
    retail.delta7dPct !== null
      ? retail.delta7dPct >= 3.0
      : retail.prevPriceIdr !== null && retail.priceIdr - retail.prevPriceIdr >= 500

  if (isAboveCeiling && isDown) {
    return STATUS_BADGE_MAP.pricey_easing
  }
  if (isAboveCeiling) {
    return STATUS_BADGE_MAP.pricey
  }
  if (isDown) {
    return STATUS_BADGE_MAP.down
  }
  if (isUp) {
    return STATUS_BADGE_MAP.up
  }
  return STATUS_BADGE_MAP.steady
}

export interface RetailPortions {
  quarterKg: number
  halfKg: number
}

/**
 * Computes practical ¼ kg & ½ kg retail estimates (rounded to nearest Rp 100)
 * strictly for per-kg spice/produce and protein commodities.
 */
export function computeRetailPortions(
  commodity: PublicMarketBenchmarkCommodityDto
): RetailPortions | null {
  if (
    commodity.retail === null ||
    commodity.baseUnit !== 'kg' ||
    (commodity.categoryGroup !== 'bumbu_sayur' && commodity.categoryGroup !== 'protein')
  ) {
    return null
  }
  return {
    quarterKg: roundTo100(commodity.retail.priceIdr * 0.25),
    halfKg: roundTo100(commodity.retail.priceIdr * 0.5),
  }
}

export interface PasarHeroSummary {
  downCount: number
  highCount: number
  availableCount: number
}

export function computePasarHeroSummary(
  commodities: readonly PublicMarketBenchmarkCommodityDto[]
): PasarHeroSummary {
  let downCount = 0
  let highCount = 0
  let availableCount = 0

  for (const commodity of commodities) {
    const status = deriveCommodityStatus(commodity)
    if (status.kind !== 'unavailable') {
      availableCount += 1
    }
    if (status.kind === 'down' || status.kind === 'pricey_easing') {
      downCount += 1
    }
    if (status.kind === 'pricey' || status.kind === 'pricey_easing') {
      highCount += 1
    }
  }

  return { downCount, highCount, availableCount }
}

/** Formats plain normal price guide (without HAP/HET/Perbadan regulatory jargon). */
export function formatPlainNormalGuide(
  regulation: PublicMarketBenchmarkCommodityDto['regulation'],
  baseUnit: PublicMarketBenchmarkCommodityDto['baseUnit'],
  locale: AppLocale
): string | null {
  if (!regulation) {
    return null
  }
  if (regulation.hapMinIdr !== null && regulation.hapMaxIdr !== null) {
    if (regulation.hapMinIdr === regulation.hapMaxIdr) {
      return `Rp ${formatIdr(regulation.hapMaxIdr, locale)}/${baseUnit}`
    }
    return `Rp ${formatIdr(regulation.hapMinIdr, locale)}–${formatIdr(regulation.hapMaxIdr, locale)}/${baseUnit}`
  }
  if (regulation.hetIdr !== null) {
    return `Rp ${formatIdr(regulation.hetIdr, locale)}/${baseUnit}`
  }
  return null
}

/** Compact IDR axis tick formatter for the Pasar price history SVG chart. */
export function formatCompactIdrTick(amountIdr: number, locale: AppLocale): string {
  if (amountIdr >= 1_000_000) {
    const millions = Math.round((amountIdr / 1_000_000) * 10) / 10
    const formatted = locale === 'id' ? String(millions).replace('.', ',') : String(millions)
    return locale === 'id' ? `Rp ${formatted}jt` : `Rp ${formatted}M`
  }
  if (amountIdr >= 1_000) {
    const thousands = Math.round((amountIdr / 1_000) * 10) / 10
    const formatted = locale === 'id' ? String(thousands).replace('.', ',') : String(thousands)
    return locale === 'id' ? `Rp ${formatted}rb` : `Rp ${formatted}k`
  }
  return `Rp ${formatIdr(amountIdr, locale)}`
}

export interface ProductMarketComparison {
  tone: 'emerald' | 'warn' | 'neutral'
  kind: 'below' | 'above' | 'near'
  percent: number
}

/**
 * Factual comparison against the scaled rounded-100 market benchmark.
 * Suppressed on non-current promos, PWP offers, or bundle/ambiguous multi-buy offers.
 */
export function computeProductMarketComparison(
  promoPriceIdr: number | null,
  benchmark: PublicProductMarketBenchmarkDto,
  options: {
    isNonCurrent: boolean
    isPwp: boolean
    isAmbiguousMultiBuy: boolean
  }
): ProductMarketComparison | null {
  if (
    options.isNonCurrent ||
    options.isPwp ||
    options.isAmbiguousMultiBuy ||
    promoPriceIdr === null ||
    !Number.isFinite(promoPriceIdr) ||
    promoPriceIdr <= 0
  ) {
    return null
  }

  const roundedMarket = roundTo100(benchmark.scaledRetailPriceIdr)
  if (!Number.isFinite(roundedMarket) || roundedMarket <= 0) {
    return null
  }

  const diffPct = ((promoPriceIdr - roundedMarket) / roundedMarket) * 100
  const absPct = Math.round(Math.abs(diffPct))

  if (diffPct <= -5 && absPct >= 1) {
    return { tone: 'emerald', kind: 'below', percent: absPct }
  }
  if (diffPct >= 5 && absPct >= 1) {
    return { tone: 'warn', kind: 'above', percent: absPct }
  }
  return { tone: 'neutral', kind: 'near', percent: absPct }
}
