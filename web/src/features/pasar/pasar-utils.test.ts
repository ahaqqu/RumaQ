import { describe, expect, it } from 'vite-plus/test'
import type {
  PublicMarketBenchmarkCommodityDto,
  PublicProductMarketBenchmarkDto,
} from '../../fixtures'
import {
  computePasarHeroSummary,
  computeProductMarketComparison,
  computeRetailPortions,
  deriveCommodityStatus,
  formatCompactIdrTick,
  formatPlainNormalGuide,
  getAreaLabel,
  getSourceLabel,
  roundTo100,
} from './pasar-utils'

function makeCommodity(
  overrides: Partial<PublicMarketBenchmarkCommodityDto> = {}
): PublicMarketBenchmarkCommodityDto {
  return {
    id: 'c-1',
    slug: 'cabai-merah-keriting',
    displayNameId: 'Cabai Merah Keriting',
    displayNameEn: 'Curly Red Chili',
    categoryGroup: 'bumbu_sayur',
    baseUnit: 'kg',
    sortOrder: 10,
    retail: {
      priceIdr: 45000,
      prevPriceIdr: 45000,
      observedDate: '2026-12-29',
      sourceCode: 'pihps_bi',
      median7dIdr: 45000,
      delta7dPct: 0,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: null,
    regulation: {
      hetIdr: null,
      hapMinIdr: 37000,
      hapMaxIdr: 55000,
      regulationRef: 'Perbadan No. 11/2023',
    },
    ...overrides,
  }
}

const SAMPLE_PRODUCT_BENCHMARK: PublicProductMarketBenchmarkDto = {
  commoditySlug: 'minyak-kemasan',
  commodityNameId: 'Minyak Goreng Kemasan',
  commodityNameEn: 'Packaged Cooking Oil',
  baseUnit: 'L',
  unitMultiplier: 2,
  scaledRetailPriceIdr: 38420,
  baseRetailPriceIdr: 19210,
  observedDate: '2026-12-29',
  sourceCode: 'pihps_bi',
  isFallbackArea: false,
  observedAreaCode: 'dki-jakarta',
  regulation: null,
}

describe('pasar-utils (#1276)', () => {
  it('rounds prices to nearest Rp 100 with a Rp 100 floor', () => {
    expect(roundTo100(58420)).toBe(58400)
    expect(roundTo100(29450)).toBe(29500)
    expect(roundTo100(40)).toBe(100)
  })

  it('derives all 6 mutually exclusive commodity status badges', () => {
    expect(deriveCommodityStatus(makeCommodity({ retail: null })).kind).toBe('unavailable')

    expect(
      deriveCommodityStatus(
        makeCommodity({
          retail: {
            ...makeCommodity().retail!,
            priceIdr: 58420,
            delta7dPct: -9.0,
          },
        })
      ).kind
    ).toBe('pricey_easing')

    expect(
      deriveCommodityStatus(
        makeCommodity({
          retail: {
            ...makeCommodity().retail!,
            priceIdr: 60000,
            delta7dPct: 1.0,
          },
        })
      ).kind
    ).toBe('pricey')

    expect(
      deriveCommodityStatus(
        makeCommodity({
          retail: {
            ...makeCommodity().retail!,
            priceIdr: 42000,
            delta7dPct: -3.0,
          },
        })
      ).kind
    ).toBe('down')

    expect(
      deriveCommodityStatus(
        makeCommodity({
          retail: {
            ...makeCommodity().retail!,
            priceIdr: 48000,
            delta7dPct: 3.5,
          },
        })
      ).kind
    ).toBe('up')

    // Fallback to prevPriceIdr >= 500 / <= -500 when delta7dPct is null
    expect(
      deriveCommodityStatus(
        makeCommodity({
          retail: {
            ...makeCommodity().retail!,
            priceIdr: 44000,
            prevPriceIdr: 44500,
            delta7dPct: null,
          },
        })
      ).kind
    ).toBe('down')

    expect(deriveCommodityStatus(makeCommodity()).kind).toBe('steady')
  })

  it('computes ¼ kg and ½ kg retail portions only for kg bumbu_sayur and protein items', () => {
    const chili = makeCommodity({
      retail: { ...makeCommodity().retail!, priceIdr: 58420 },
    })
    expect(computeRetailPortions(chili)).toEqual({ quarterKg: 14600, halfKg: 29200 })

    expect(
      computeRetailPortions(makeCommodity({ categoryGroup: 'beras', baseUnit: 'kg' }))
    ).toBeNull()
    expect(
      computeRetailPortions(makeCommodity({ categoryGroup: 'minyak_gula', baseUnit: 'L' }))
    ).toBeNull()
    expect(computeRetailPortions(makeCommodity({ retail: null }))).toBeNull()
  })

  it('summarizes hero counts across commodities', () => {
    const summary = computePasarHeroSummary([
      makeCommodity({
        retail: { ...makeCommodity().retail!, priceIdr: 58420, delta7dPct: -8.0 },
      }),
      makeCommodity({
        id: 'c-2',
        retail: { ...makeCommodity().retail!, priceIdr: 60000, delta7dPct: 0.5 },
      }),
      makeCommodity({
        id: 'c-3',
        retail: { ...makeCommodity().retail!, priceIdr: 42000, delta7dPct: -4.0 },
      }),
      makeCommodity({ id: 'c-4', retail: null }),
    ])
    expect(summary).toEqual({ downCount: 2, highCount: 2, availableCount: 3 })
  })

  it('formats jargon-free Patokan normal ranges and compact chart ticks', () => {
    expect(
      formatPlainNormalGuide(
        { hetIdr: null, hapMinIdr: 37000, hapMaxIdr: 55000, regulationRef: 'Perbadan No. 11/2023' },
        'kg',
        'id'
      )
    ).toBe('Rp 37.000–55.000/kg')
    expect(
      formatPlainNormalGuide(
        { hetIdr: 15700, hapMinIdr: null, hapMaxIdr: null, regulationRef: 'Permendag 18/2024' },
        'L',
        'id'
      )
    ).toBe('Rp 15.700/L')
    expect(formatPlainNormalGuide(null, 'kg', 'id')).toBeNull()

    expect(formatCompactIdrTick(45000, 'id')).toBe('Rp 45rb')
    expect(formatCompactIdrTick(45000, 'en')).toBe('Rp 45k')
    expect(formatCompactIdrTick(1500000, 'id')).toBe('Rp 1,5jt')
  })

  it('computes product market comparison and suppresses on non-current, PWP, or ambiguous multi-buy', () => {
    // 34.900 vs rounded 38.400 = -9.1% -> 9% lebih murah
    expect(
      computeProductMarketComparison(34900, SAMPLE_PRODUCT_BENCHMARK, {
        isNonCurrent: false,
        isPwp: false,
        isAmbiguousMultiBuy: false,
      })
    ).toEqual({ tone: 'emerald', kind: 'below', percent: 9 })

    expect(
      computeProductMarketComparison(42000, SAMPLE_PRODUCT_BENCHMARK, {
        isNonCurrent: false,
        isPwp: false,
        isAmbiguousMultiBuy: false,
      })
    ).toEqual({ tone: 'warn', kind: 'above', percent: 9 })

    expect(
      computeProductMarketComparison(38000, SAMPLE_PRODUCT_BENCHMARK, {
        isNonCurrent: false,
        isPwp: false,
        isAmbiguousMultiBuy: false,
      })
    ).toEqual({ tone: 'neutral', kind: 'near', percent: 1 })

    expect(
      computeProductMarketComparison(34900, SAMPLE_PRODUCT_BENCHMARK, {
        isNonCurrent: true,
        isPwp: false,
        isAmbiguousMultiBuy: false,
      })
    ).toBeNull()
    expect(
      computeProductMarketComparison(34900, SAMPLE_PRODUCT_BENCHMARK, {
        isNonCurrent: false,
        isPwp: true,
        isAmbiguousMultiBuy: false,
      })
    ).toBeNull()
    expect(
      computeProductMarketComparison(34900, SAMPLE_PRODUCT_BENCHMARK, {
        isNonCurrent: false,
        isPwp: false,
        isAmbiguousMultiBuy: true,
      })
    ).toBeNull()
  })

  it('maps area and source labels in both locales', () => {
    expect(getAreaLabel('kota-depok', 'id')).toBe('Kota Depok')
    expect(getAreaLabel('kota-depok', 'en')).toBe('Depok')
    expect(getSourceLabel('pihps_bi', 'id')).toBe('PIHPS BI')
    expect(getSourceLabel('info_pangan_jakarta', 'en')).toBe('Info Pangan Jakarta')
  })
})
