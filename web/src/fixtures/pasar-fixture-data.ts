import type { JsonSuccessResponse } from '../lib/api-client'
import type { JabodetabekAreaCode } from '../lib/pasar-area'
import type { PublicProductDetailDto } from './catalog-fixture-data'

export type PublicMarketBenchmarksDto = JsonSuccessResponse<'/api/v1/market-benchmarks', 'get'>
export type PublicMarketBenchmarkCommodityDto = PublicMarketBenchmarksDto['commodities'][number]
export type PublicMarketBenchmarkDetailDto = JsonSuccessResponse<
  '/api/v1/market-benchmarks/{slug}',
  'get'
>
export type PublicMarketBenchmarkHistoryPointDto = PublicMarketBenchmarkDetailDto['history'][number]
export type PublicProductMarketBenchmarkDto = NonNullable<PublicProductDetailDto['marketBenchmark']>
export const MARKET_BENCHMARK_OBSERVED_DATE = '2026-12-29'
export const MARKET_BENCHMARK_AS_OF_DATE = '2026-12-30'
export const MARKET_BENCHMARK_NEXT_TRANSITION_AT = '2026-12-30T17:00:00.000Z'

export const FIXTURE_SANIA_MARKET_BENCHMARK: PublicProductMarketBenchmarkDto = {
  commoditySlug: 'minyak-kemasan',
  commodityNameId: 'Minyak Goreng Kemasan',
  commodityNameEn: 'Packaged Cooking Oil',
  baseUnit: 'L',
  unitMultiplier: 2,
  scaledRetailPriceIdr: 38400,
  baseRetailPriceIdr: 19200,
  observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
  sourceCode: 'pihps_bi',
  isFallbackArea: false,
  observedAreaCode: 'dki-jakarta',
  regulation: null,
}

const BASE_DKI_COMMODITIES: readonly PublicMarketBenchmarkCommodityDto[] = [
  {
    id: '01930000-0000-7000-8000-000000002021',
    slug: 'cabai-merah-keriting',
    displayNameId: 'Cabai Merah Keriting',
    displayNameEn: 'Curly Red Chili',
    categoryGroup: 'bumbu_sayur',
    baseUnit: 'kg',
    sortOrder: 10,
    retail: {
      priceIdr: 58420,
      prevPriceIdr: 64200,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'pihps_bi',
      median7dIdr: 62500,
      delta7dPct: -9.0,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: {
      priceIdr: 47500,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      retailSpreadPct: 23.0,
      delta7dPct: -8.2,
    },
    regulation: {
      hetIdr: null,
      hapMinIdr: 37000,
      hapMaxIdr: 55000,
      regulationRef: 'Perbadan No. 11/2023',
    },
  },
  {
    id: '01930000-0000-7000-8000-000000002010',
    slug: 'telur-ayam-ras',
    displayNameId: 'Telur Ayam Ras',
    displayNameEn: 'Broiler Chicken Eggs',
    categoryGroup: 'protein',
    baseUnit: 'kg',
    sortOrder: 20,
    retail: {
      priceIdr: 29450,
      prevPriceIdr: 30800,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'pihps_bi',
      median7dIdr: 30400,
      delta7dPct: -4.4,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: {
      priceIdr: 27600,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      retailSpreadPct: 6.7,
      delta7dPct: -3.5,
    },
    regulation: {
      hetIdr: 30000,
      hapMinIdr: null,
      hapMaxIdr: null,
      regulationRef: 'Perbadan No. 6/2024',
    },
  },
  {
    id: '01930000-0000-7000-8000-000000002015',
    slug: 'ikan-kembung',
    displayNameId: 'Ikan Kembung',
    displayNameEn: 'Indian Mackerel',
    categoryGroup: 'protein',
    baseUnit: 'kg',
    sortOrder: 25,
    retail: {
      priceIdr: 42500,
      prevPriceIdr: 44000,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'info_pangan_jakarta',
      median7dIdr: 43800,
      delta7dPct: -3.4,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: null,
    regulation: null,
  },
  {
    id: '01930000-0000-7000-8000-000000002019',
    slug: 'bawang-merah',
    displayNameId: 'Bawang Merah',
    displayNameEn: 'Shallots',
    categoryGroup: 'bumbu_sayur',
    baseUnit: 'kg',
    sortOrder: 30,
    retail: {
      priceIdr: 38250,
      prevPriceIdr: 41500,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'pihps_bi',
      median7dIdr: 40900,
      delta7dPct: -7.8,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: {
      priceIdr: 31200,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      retailSpreadPct: 22.6,
      delta7dPct: -5.4,
    },
    regulation: {
      hetIdr: null,
      hapMinIdr: 36500,
      hapMaxIdr: 41500,
      regulationRef: 'Perbadan No. 11/2023',
    },
  },
  {
    id: '01930000-0000-7000-8000-000000002001',
    slug: 'beras-medium',
    displayNameId: 'Beras Medium',
    displayNameEn: 'Medium Rice',
    categoryGroup: 'beras',
    baseUnit: 'kg',
    sortOrder: 50,
    retail: {
      priceIdr: 13450,
      prevPriceIdr: 13500,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'pihps_bi',
      median7dIdr: 13480,
      delta7dPct: -0.4,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: {
      priceIdr: 12200,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      retailSpreadPct: 10.2,
      delta7dPct: -0.2,
    },
    regulation: {
      hetIdr: 13500,
      hapMinIdr: null,
      hapMaxIdr: null,
      regulationRef: 'Perbadan No. 5/2024 (Zona 1)',
    },
  },
  {
    id: '01930000-0000-7000-8000-000000002002',
    slug: 'beras-premium',
    displayNameId: 'Beras Premium',
    displayNameEn: 'Premium Rice',
    categoryGroup: 'beras',
    baseUnit: 'kg',
    sortOrder: 60,
    retail: {
      priceIdr: 15400,
      prevPriceIdr: 15450,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'pihps_bi',
      median7dIdr: 15400,
      delta7dPct: -0.3,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: {
      priceIdr: 14100,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      retailSpreadPct: 9.2,
      delta7dPct: 0.0,
    },
    regulation: {
      hetIdr: 14900,
      hapMinIdr: null,
      hapMaxIdr: null,
      regulationRef: 'Perbadan No. 5/2024 (Zona 1)',
    },
  },
  {
    id: '01930000-0000-7000-8000-000000002004',
    slug: 'minyakita',
    displayNameId: 'Minyak Goreng MinyakKita',
    displayNameEn: 'MinyakKita Cooking Oil',
    categoryGroup: 'minyak_gula',
    baseUnit: 'L',
    sortOrder: 70,
    retail: {
      priceIdr: 16850,
      prevPriceIdr: 16750,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'pihps_bi',
      median7dIdr: 16800,
      delta7dPct: 0.6,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: null,
    regulation: {
      hetIdr: 15700,
      hapMinIdr: null,
      hapMaxIdr: null,
      regulationRef: 'Permendag No. 18/2024',
    },
  },
  {
    id: '01930000-0000-7000-8000-000000002006',
    slug: 'minyak-kemasan',
    displayNameId: 'Minyak Goreng Kemasan',
    displayNameEn: 'Packaged Cooking Oil',
    categoryGroup: 'minyak_gula',
    baseUnit: 'L',
    sortOrder: 80,
    retail: {
      priceIdr: 19200,
      prevPriceIdr: 19250,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'pihps_bi',
      median7dIdr: 19200,
      delta7dPct: -0.3,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: null,
    regulation: null,
  },
  {
    id: '01930000-0000-7000-8000-000000002007',
    slug: 'gula-pasir-lokal',
    displayNameId: 'Gula Pasir Lokal',
    displayNameEn: 'Local Granulated Sugar',
    categoryGroup: 'minyak_gula',
    baseUnit: 'kg',
    sortOrder: 90,
    retail: {
      priceIdr: 17400,
      prevPriceIdr: 17450,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'pihps_bi',
      median7dIdr: 17400,
      delta7dPct: -0.3,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: null,
    regulation: {
      hetIdr: null,
      hapMinIdr: 17500,
      hapMaxIdr: 17500,
      regulationRef: 'Perbadan No. 12/2024',
    },
  },
  {
    id: '01930000-0000-7000-8000-000000002020',
    slug: 'bawang-putih',
    displayNameId: 'Bawang Putih',
    displayNameEn: 'Garlic',
    categoryGroup: 'bumbu_sayur',
    baseUnit: 'kg',
    sortOrder: 100,
    retail: {
      priceIdr: 39600,
      prevPriceIdr: 37800,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'pihps_bi',
      median7dIdr: 37900,
      delta7dPct: 4.8,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: {
      priceIdr: 35800,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      retailSpreadPct: 10.6,
      delta7dPct: 4.2,
    },
    regulation: {
      hetIdr: null,
      hapMinIdr: 38000,
      hapMaxIdr: 40000,
      regulationRef: 'Perbadan No. 11/2023',
    },
  },
  {
    id: '01930000-0000-7000-8000-000000002023',
    slug: 'cabai-rawit-merah',
    displayNameId: 'Cabai Rawit Merah',
    displayNameEn: "Red Bird's Eye Chili",
    categoryGroup: 'bumbu_sayur',
    baseUnit: 'kg',
    sortOrder: 110,
    retail: {
      priceIdr: 64800,
      prevPriceIdr: 59000,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'pihps_bi',
      median7dIdr: 60100,
      delta7dPct: 9.8,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: {
      priceIdr: 54900,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      retailSpreadPct: 18.0,
      delta7dPct: 7.5,
    },
    regulation: {
      hetIdr: null,
      hapMinIdr: 40000,
      hapMaxIdr: 57000,
      regulationRef: 'Perbadan No. 11/2023',
    },
  },
  {
    id: '01930000-0000-7000-8000-000000002011',
    slug: 'daging-ayam-ras',
    displayNameId: 'Daging Ayam Ras Segar',
    displayNameEn: 'Fresh Broiler Chicken',
    categoryGroup: 'protein',
    baseUnit: 'kg',
    sortOrder: 120,
    retail: {
      priceIdr: 37800,
      prevPriceIdr: 38100,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'pihps_bi',
      median7dIdr: 38000,
      delta7dPct: -0.8,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: null,
    regulation: {
      hetIdr: null,
      hapMinIdr: 36000,
      hapMaxIdr: 40000,
      regulationRef: 'Perbadan No. 6/2024',
    },
  },
  {
    id: '01930000-0000-7000-8000-000000002013',
    slug: 'daging-sapi-murni',
    displayNameId: 'Daging Sapi Murni',
    displayNameEn: 'Pure Beef',
    categoryGroup: 'protein',
    baseUnit: 'kg',
    sortOrder: 130,
    retail: {
      priceIdr: 136400,
      prevPriceIdr: 136000,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'pihps_bi',
      median7dIdr: 136200,
      delta7dPct: 0.3,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: null,
    regulation: null,
  },
  {
    id: '01930000-0000-7000-8000-000000002028',
    slug: 'gas-lpg-3kg',
    displayNameId: 'Gas Elpiji 3 kg',
    displayNameEn: 'LPG 3 kg Cylinder',
    categoryGroup: 'energi_lain',
    baseUnit: 'tabung',
    sortOrder: 140,
    retail: {
      priceIdr: 20500,
      prevPriceIdr: 20500,
      observedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      sourceCode: 'info_pangan_jakarta',
      median7dIdr: 20500,
      delta7dPct: 0.0,
      isFallbackArea: false,
      observedAreaCode: 'dki-jakarta',
    },
    wholesale: null,
    regulation: null,
  },
]

const AREA_PRICE_OFFSETS: Record<JabodetabekAreaCode, number> = {
  'dki-jakarta': 0,
  'kota-depok': -400,
  'kota-bekasi': -300,
  'kota-bogor': -500,
  'kota-tangerang': -200,
}

export function buildMarketBenchmarksByArea(
  options: {
    empty?: boolean
    freshness?: PublicMarketBenchmarksDto['freshness']
  } = {}
): Record<JabodetabekAreaCode, PublicMarketBenchmarksDto> {
  const buildForArea = (area: JabodetabekAreaCode): PublicMarketBenchmarksDto => {
    if (options.empty) {
      return {
        area,
        asOfDate: MARKET_BENCHMARK_AS_OF_DATE,
        latestObservedDate: null,
        freshness: options.freshness ?? 'stale',
        nextTransitionAt: MARKET_BENCHMARK_NEXT_TRANSITION_AT,
        commodities: [],
      }
    }
    const offset = AREA_PRICE_OFFSETS[area]
    const commodities: PublicMarketBenchmarkCommodityDto[] = BASE_DKI_COMMODITIES.map((item) => {
      if (!item.retail) return item
      const isIpjExclusive = item.retail.sourceCode === 'info_pangan_jakarta'
      if (area !== 'dki-jakarta' && isIpjExclusive) {
        return {
          ...item,
          retail: {
            ...item.retail,
            isFallbackArea: true,
            observedAreaCode: 'dki-jakarta',
          },
          wholesale: null,
        }
      }
      return {
        ...item,
        retail: {
          ...item.retail,
          priceIdr: Math.max(1000, item.retail.priceIdr + offset),
          observedAreaCode: area,
          isFallbackArea: false,
        },
        wholesale: area === 'dki-jakarta' ? item.wholesale : null,
      }
    })
    return {
      area,
      asOfDate: MARKET_BENCHMARK_AS_OF_DATE,
      latestObservedDate: MARKET_BENCHMARK_OBSERVED_DATE,
      freshness: options.freshness ?? 'fresh',
      nextTransitionAt: MARKET_BENCHMARK_NEXT_TRANSITION_AT,
      commodities,
    }
  }

  return {
    'dki-jakarta': buildForArea('dki-jakarta'),
    'kota-depok': buildForArea('kota-depok'),
    'kota-bekasi': buildForArea('kota-bekasi'),
    'kota-bogor': buildForArea('kota-bogor'),
    'kota-tangerang': buildForArea('kota-tangerang'),
  }
}

function shiftFixtureIsoDate(isoDate: string, deltaDays: number): string {
  const [yStr, mStr, dStr] = isoDate.split('-')
  const ms = Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr)) + deltaDays * 86_400_000
  const d = new Date(ms)
  return `${String(d.getUTCFullYear()).padStart(4, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
}

// Deterministic realistic multi-week curve factors ending at 1.0 on the latest observed date.
const CURVE_OFFSETS: Readonly<Record<string, readonly number[]>> = {
  'cabai-merah-keriting': [0.92, 0.96, 1.03, 1.1, 1.14, 1.11, 1.06, 1.02, 1.0],
  'telur-ayam-ras': [0.97, 0.99, 1.02, 1.05, 1.06, 1.04, 1.02, 1.0],
  'bawang-merah': [0.95, 0.98, 1.04, 1.09, 1.08, 1.05, 1.02, 1.0],
  'cabai-rawit-merah': [0.82, 0.85, 0.88, 0.9, 0.93, 0.96, 0.99, 1.0],
  'bawang-putih': [0.91, 0.93, 0.94, 0.95, 0.97, 0.98, 0.99, 1.0],
}

export function buildFixtureMarketBenchmarkDetail(
  byArea: Record<JabodetabekAreaCode, PublicMarketBenchmarksDto>,
  opts: {
    slug: string
    area: JabodetabekAreaCode
    days: 7 | 30 | 90
  }
): PublicMarketBenchmarkDetailDto | null {
  const areaData = byArea[opts.area]
  const commodity = areaData.commodities.find((c) => c.slug === opts.slug)
  if (!commodity) {
    return null
  }
  const latestRetail = commodity.retail?.priceIdr ?? null
  const latestWholesale = commodity.wholesale?.priceIdr ?? null
  const endDate =
    commodity.retail?.observedDate ?? areaData.latestObservedDate ?? MARKET_BENCHMARK_OBSERVED_DATE

  const history: PublicMarketBenchmarkHistoryPointDto[] = []
  if (latestRetail !== null || latestWholesale !== null) {
    const curve = CURVE_OFFSETS[opts.slug] ?? [0.98, 0.99, 1.0, 1.01, 1.0, 0.99, 1.0]
    const totalSpan = opts.days - 1
    // Sample workdays (~5 out of 7 days) over the window, always including endDate.
    for (let offset = -totalSpan; offset <= 0; offset += 1) {
      const dateStr = shiftFixtureIsoDate(endDate, offset)
      const dow = new Date(`${dateStr}T00:00:00Z`).getUTCDay()
      if (offset !== 0 && (dow === 0 || dow === 6)) {
        continue
      }
      const progress = totalSpan === 0 ? 1 : (offset + totalSpan) / totalSpan
      const pos = progress * (curve.length - 1)
      const idx = Math.floor(pos)
      const frac = pos - idx
      const a = curve[idx] ?? 1
      const b = curve[Math.min(curve.length - 1, idx + 1)] ?? 1
      const factor = offset === 0 ? 1 : a + (b - a) * frac
      const wobble = offset === 0 ? 0 : ((Math.abs(offset) % 3) - 1) * 100

      history.push({
        observedDate: dateStr,
        retailPriceIdr:
          latestRetail !== null ? Math.max(1000, Math.round(latestRetail * factor + wobble)) : null,
        wholesalePriceIdr:
          latestWholesale !== null
            ? Math.max(1000, Math.round(latestWholesale * factor + wobble * 0.7))
            : null,
        isFallbackArea: Boolean(commodity.retail?.isFallbackArea),
      })
    }
  }

  return {
    area: areaData.area,
    asOfDate: areaData.asOfDate,
    latestObservedDate: areaData.latestObservedDate,
    freshness: areaData.freshness,
    nextTransitionAt: areaData.nextTransitionAt,
    days: opts.days,
    commodity,
    history,
  }
}
