import { describe, expect, it } from 'bun:test'
import {
  classifyFreshness,
  evaluateIngestBatchGates,
  resolveAreaBenchmarks,
  resolveCommodityBenchmarkDetail,
  resolveProductBenchmarksFromRows,
} from './gates'
import type { BenchmarkSeriesRow, CommodityRecord, ProductCommodityLinkRow } from './types'

const COMMODITY_BAWANG: CommodityRecord = {
  id: '01930000-0000-7000-8000-000000002019',
  slug: 'bawang-merah',
  displayNameId: 'Bawang Merah',
  displayNameEn: 'Shallots',
  categoryGroup: 'bumbu_sayur',
  baseUnit: 'kg',
  hetIdr: null,
  hapMinIdr: 36500,
  hapMaxIdr: 41500,
  regulationRef: 'Perbadan No. 11/2023',
  plausibleMinIdr: 12000,
  plausibleMaxIdr: 120000,
  sortOrder: 190,
}

const COMMODITY_MINYAKITA: CommodityRecord = {
  id: '01930000-0000-7000-8000-000000002004',
  slug: 'minyakita',
  displayNameId: 'Minyak Goreng MinyakKita',
  displayNameEn: 'MinyakKita Cooking Oil',
  categoryGroup: 'minyak_gula',
  baseUnit: 'L',
  hetIdr: 15700,
  hapMinIdr: null,
  hapMaxIdr: null,
  regulationRef: 'Permendag No. 18/2024',
  plausibleMinIdr: 11000,
  plausibleMaxIdr: 28000,
  sortOrder: 40,
}

const COMMODITIES_BY_SLUG = new Map<string, CommodityRecord>([
  [COMMODITY_BAWANG.slug, COMMODITY_BAWANG],
  [COMMODITY_MINYAKITA.slug, COMMODITY_MINYAKITA],
])

describe('market-benchmarks sanity gates', () => {
  it('rejects future (> todayWib) and stale (> 14d) observations and counts unknown slugs', () => {
    const res = evaluateIngestBatchGates({
      todayWib: '2026-12-30',
      commoditiesBySlug: COMMODITIES_BY_SLUG,
      priorAccepted: [],
      observations: [
        {
          sourceCode: 'info_pangan_jakarta',
          commoditySlug: 'bawang-merah',
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-31',
          priceIdr: 40000,
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://infopangan.jakarta.go.id/api',
        },
        {
          sourceCode: 'info_pangan_jakarta',
          commoditySlug: 'bawang-merah',
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-15',
          priceIdr: 40000,
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://infopangan.jakarta.go.id/api',
        },
        {
          sourceCode: 'info_pangan_jakarta',
          commoditySlug: 'bawang-merah',
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-16',
          priceIdr: 40000,
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://infopangan.jakarta.go.id/api',
        },
        {
          sourceCode: 'info_pangan_jakarta',
          commoditySlug: 'not-a-commodity',
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 40000,
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://infopangan.jakarta.go.id/api',
        },
      ],
    })

    expect(res.receivedCount).toBe(4)
    expect(res.rejectedFutureCount).toBe(1)
    expect(res.rejectedStaleCount).toBe(1)
    expect(res.unknownCommodityCount).toBe(1)
    expect(res.acceptedCount).toBe(1)
    expect(res.persistedRows).toHaveLength(1)
    expect(res.persistedRows[0]!.observedDate).toBe('2026-12-16')
  })

  it('quarantines out-of-plausible-band prices while preserving audit raw min/max', () => {
    const res = evaluateIngestBatchGates({
      todayWib: '2026-12-30',
      commoditiesBySlug: COMMODITIES_BY_SLUG,
      priorAccepted: [],
      observations: [
        {
          sourceCode: 'info_pangan_jakarta',
          commoditySlug: 'bawang-merah',
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 450000,
          prevPriceIdr: null,
          sourceRawMinIdr: 2000,
          sourceRawMaxIdr: 450000,
          sourceUrl: 'https://infopangan.jakarta.go.id/api',
        },
        {
          sourceCode: 'info_pangan_jakarta',
          commoditySlug: 'minyakita',
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 16200,
          prevPriceIdr: 16000,
          sourceRawMinIdr: 2000,
          sourceRawMaxIdr: 25000,
          sourceUrl: 'https://infopangan.jakarta.go.id/api',
        },
      ],
    })

    expect(res.acceptedCount).toBe(1)
    expect(res.quarantinedCount).toBe(1)
    expect(res.quarantined).toEqual([
      {
        sourceCode: 'info_pangan_jakarta',
        commoditySlug: 'bawang-merah',
        areaCode: 'dki-jakarta',
        marketTier: 'market_retail',
        observedDate: '2026-12-29',
        reason: 'out_of_plausible_band',
      },
    ])
    const quarantinedRow = res.persistedRows.find((r) => r.sanityStatus === 'quarantined')!
    expect(quarantinedRow.sourceRawMinIdr).toBe(2000)
    expect(quarantinedRow.sourceRawMaxIdr).toBe(450000)
  })

  it('evaluates batches chronologically and quarantines unconfirmed >1.8x or <0.55x jumps', () => {
    const res = evaluateIngestBatchGates({
      todayWib: '2026-12-30',
      commoditiesBySlug: COMMODITIES_BY_SLUG,
      priorAccepted: [],
      // Reverse chronological order in input to prove internal chronological sort.
      observations: [
        {
          sourceCode: 'pihps_bi',
          commoditySlug: 'bawang-merah',
          areaCode: 'kota-depok',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 85000, // 85000 / 40000 = 2.125 > 1.8
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan',
        },
        {
          sourceCode: 'pihps_bi',
          commoditySlug: 'bawang-merah',
          areaCode: 'kota-depok',
          marketTier: 'market_retail',
          observedDate: '2026-12-28',
          priceIdr: 40000,
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan',
        },
      ],
    })

    expect(res.acceptedCount).toBe(1)
    expect(res.quarantinedCount).toBe(1)
    expect(res.quarantined[0]?.reason).toBe('abrupt_jump')
    expect(res.quarantined[0]?.observedDate).toBe('2026-12-29')
  })

  it('allows abrupt jump when confirmed by an independent source within ±2 days', () => {
    const res = evaluateIngestBatchGates({
      todayWib: '2026-12-30',
      commoditiesBySlug: COMMODITIES_BY_SLUG,
      priorAccepted: [
        {
          id: '01930000-0000-7000-8000-000000009001',
          sourceCode: 'info_pangan_jakarta',
          commodityId: COMMODITY_BAWANG.id,
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-28',
          priceIdr: 40000,
          prevPriceIdr: null,
          sanityStatus: 'accepted',
          quarantineReason: null,
          sourceUrl: 'https://infopangan.jakarta.go.id/api',
        },
      ],
      observations: [
        {
          sourceCode: 'info_pangan_jakarta',
          commoditySlug: 'bawang-merah',
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 80000, // 2.0x jump
          prevPriceIdr: 40000,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://infopangan.jakarta.go.id/api',
        },
        {
          sourceCode: 'pihps_bi',
          commoditySlug: 'bawang-merah',
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 78000, // second independent source confirms spike
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan',
        },
      ],
    })

    expect(res.acceptedCount).toBe(2)
    expect(res.quarantinedCount).toBe(0)
  })

  it('rejects false cross-source confirmation when the second source disagrees with candidate level (A1)', () => {
    const upwardRes = evaluateIngestBatchGates({
      todayWib: '2026-12-30',
      commoditiesBySlug: COMMODITIES_BY_SLUG,
      priorAccepted: [
        {
          id: '01930000-0000-7000-8000-000000009011',
          sourceCode: 'pihps_bi',
          commodityId: COMMODITY_BAWANG.id,
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-28',
          priceIdr: 40000,
          prevPriceIdr: null,
          sanityStatus: 'accepted',
          quarantineReason: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan',
        },
        {
          id: '01930000-0000-7000-8000-000000009012',
          sourceCode: 'info_pangan_jakarta',
          commodityId: COMMODITY_BAWANG.id,
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 55000, // steady 1.375x baseline above PIHPS, but >2x below 115000 typo
          prevPriceIdr: null,
          sanityStatus: 'accepted',
          quarantineReason: null,
          sourceUrl: 'https://infopangan.jakarta.go.id/api',
        },
      ],
      observations: [
        {
          sourceCode: 'pihps_bi',
          commoditySlug: 'bawang-merah',
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 115000, // 2.875x enumerator glitch
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan',
        },
      ],
    })
    expect(upwardRes.acceptedCount).toBe(0)
    expect(upwardRes.quarantinedCount).toBe(1)
    expect(upwardRes.quarantined[0]?.reason).toBe('abrupt_jump')

    const downwardRes = evaluateIngestBatchGates({
      todayWib: '2026-12-30',
      commoditiesBySlug: COMMODITIES_BY_SLUG,
      priorAccepted: [
        {
          id: '01930000-0000-7000-8000-000000009013',
          sourceCode: 'info_pangan_jakarta',
          commodityId: COMMODITY_BAWANG.id,
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-28',
          priceIdr: 40000,
          prevPriceIdr: null,
          sanityStatus: 'accepted',
          quarantineReason: null,
          sourceUrl: 'https://infopangan.jakarta.go.id/api',
        },
        {
          id: '01930000-0000-7000-8000-000000009014',
          sourceCode: 'pihps_bi',
          commodityId: COMMODITY_BAWANG.id,
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 30000, // 0.75x of 40000, but 2.5x higher than 12000 crash
          prevPriceIdr: null,
          sanityStatus: 'accepted',
          quarantineReason: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan',
        },
      ],
      observations: [
        {
          sourceCode: 'info_pangan_jakarta',
          commoditySlug: 'bawang-merah',
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 12000, // 0.30x crash
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://infopangan.jakarta.go.id/api',
        },
      ],
    })
    expect(downwardRes.acceptedCount).toBe(0)
    expect(downwardRes.quarantinedCount).toBe(1)
    expect(downwardRes.quarantined[0]?.reason).toBe('abrupt_jump')
  })

  it('supersedes stale DB cross-source values and evicts quarantined dates from seriesHistory (A3)', () => {
    const res = evaluateIngestBatchGates({
      todayWib: '2026-12-30',
      commoditiesBySlug: COMMODITIES_BY_SLUG,
      priorAccepted: [
        {
          id: '01930000-0000-7000-8000-000000009021',
          sourceCode: 'info_pangan_jakarta',
          commodityId: COMMODITY_BAWANG.id,
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-28',
          priceIdr: 40000,
          prevPriceIdr: null,
          sanityStatus: 'accepted',
          quarantineReason: null,
          sourceUrl: 'https://infopangan.jakarta.go.id/api',
        },
        {
          id: '01930000-0000-7000-8000-000000009022',
          sourceCode: 'pihps_bi',
          commodityId: COMMODITY_BAWANG.id,
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 78000, // stale DB row being corrected to 41000 in this batch
          prevPriceIdr: null,
          sanityStatus: 'accepted',
          quarantineReason: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan',
        },
      ],
      observations: [
        {
          sourceCode: 'pihps_bi',
          commoditySlug: 'bawang-merah',
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 41000, // supersedes stale 78000
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan',
        },
        {
          sourceCode: 'info_pangan_jakarta',
          commoditySlug: 'bawang-merah',
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 80000, // must NOT be confirmed by stale pre-overwrite 78000
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://infopangan.jakarta.go.id/api',
        },
      ],
    })
    expect(res.acceptedCount).toBe(1)
    expect(res.quarantinedCount).toBe(1)
    expect(res.quarantined[0]?.sourceCode).toBe('info_pangan_jakarta')
    expect(res.quarantined[0]?.reason).toBe('abrupt_jump')
  })
})

describe('market-benchmarks public area & product resolution', () => {
  it('classifies freshness as fresh (0-3d), holiday_gap (4-7d), and stale (>7d/null)', () => {
    expect(classifyFreshness('2026-12-30', '2026-12-30')).toBe('fresh')
    expect(classifyFreshness('2026-12-30', '2026-12-27')).toBe('fresh')
    expect(classifyFreshness('2026-12-30', '2026-12-26')).toBe('holiday_gap')
    expect(classifyFreshness('2026-12-30', '2026-12-23')).toBe('holiday_gap')
    expect(classifyFreshness('2026-12-30', '2026-12-22')).toBe('stale')
    expect(classifyFreshness('2026-12-30', null)).toBe('stale')
  })

  it('resolves Bodetabek city-native retail + wholesale and falls back to DKI Jakarta for IPJ-only commodities', () => {
    const acceptedRows: BenchmarkSeriesRow[] = [
      // Bawang Merah in Depok (PIHPS retail + wholesale across 2 days)
      {
        id: '1',
        sourceCode: 'pihps_bi',
        commodityId: COMMODITY_BAWANG.id,
        areaCode: 'kota-depok',
        marketTier: 'market_retail',
        observedDate: '2026-12-25',
        priceIdr: 40000,
        prevPriceIdr: null,
        sanityStatus: 'accepted',
        quarantineReason: null,
        sourceUrl: 'https://www.bi.go.id/hargapangan',
      },
      {
        id: '2',
        sourceCode: 'pihps_bi',
        commodityId: COMMODITY_BAWANG.id,
        areaCode: 'kota-depok',
        marketTier: 'market_retail',
        observedDate: '2026-12-29',
        priceIdr: 44000,
        prevPriceIdr: null,
        sanityStatus: 'accepted',
        quarantineReason: null,
        sourceUrl: 'https://www.bi.go.id/hargapangan',
      },
      {
        id: '3',
        sourceCode: 'pihps_bi',
        commodityId: COMMODITY_BAWANG.id,
        areaCode: 'kota-depok',
        marketTier: 'market_wholesale',
        observedDate: '2026-12-29',
        priceIdr: 35000,
        prevPriceIdr: null,
        sanityStatus: 'accepted',
        quarantineReason: null,
        sourceUrl: 'https://www.bi.go.id/hargapangan',
      },
      // MinyakKita only in DKI Jakarta (IPJ) + wholesale only in DKI (should NOT leak to Depok)
      {
        id: '4',
        sourceCode: 'info_pangan_jakarta',
        commodityId: COMMODITY_MINYAKITA.id,
        areaCode: 'dki-jakarta',
        marketTier: 'market_retail',
        observedDate: '2026-12-29',
        priceIdr: 16500,
        prevPriceIdr: 16200,
        sanityStatus: 'accepted',
        quarantineReason: null,
        sourceUrl: 'https://infopangan.jakarta.go.id/api',
      },
      {
        id: '5',
        sourceCode: 'pihps_bi',
        commodityId: COMMODITY_MINYAKITA.id,
        areaCode: 'dki-jakarta',
        marketTier: 'market_wholesale',
        observedDate: '2026-12-29',
        priceIdr: 14500,
        prevPriceIdr: null,
        sanityStatus: 'accepted',
        quarantineReason: null,
        sourceUrl: 'https://www.bi.go.id/hargapangan',
      },
    ]

    const depok = resolveAreaBenchmarks({
      commodities: [COMMODITY_MINYAKITA, COMMODITY_BAWANG],
      acceptedRows,
      area: 'kota-depok',
      asOfDate: '2026-12-30',
      nextTransitionAt: '2026-12-30T17:00:00.000Z',
    })

    expect(depok.area).toBe('kota-depok')
    expect(depok.freshness).toBe('fresh')
    expect(depok.latestObservedDate).toBe('2026-12-29')

    const minyak = depok.commodities.find((c) => c.slug === 'minyakita')!
    expect(minyak.retail).toEqual({
      priceIdr: 16500,
      prevPriceIdr: 16200,
      observedDate: '2026-12-29',
      sourceCode: 'info_pangan_jakarta',
      median7dIdr: 16500,
      delta7dPct: null, // < 2 observations
      isFallbackArea: true,
      observedAreaCode: 'dki-jakarta',
    })
    expect(minyak.wholesale).toBeNull()

    const bawang = depok.commodities.find((c) => c.slug === 'bawang-merah')!
    expect(bawang.retail).toEqual({
      priceIdr: 44000,
      prevPriceIdr: 40000,
      observedDate: '2026-12-29',
      sourceCode: 'pihps_bi',
      median7dIdr: 42000,
      delta7dPct: 10,
      isFallbackArea: false,
      observedAreaCode: 'kota-depok',
    })
    expect(bawang.wholesale).toEqual({
      priceIdr: 35000,
      observedDate: '2026-12-29',
      retailSpreadPct: 25.7,
      delta7dPct: null,
    })

    const links: ProductCommodityLinkRow[] = [
      {
        productId: '01930000-0000-7000-8000-000000005001',
        commodityId: COMMODITY_MINYAKITA.id,
        commoditySlug: COMMODITY_MINYAKITA.slug,
        commodityNameId: COMMODITY_MINYAKITA.displayNameId,
        commodityNameEn: COMMODITY_MINYAKITA.displayNameEn,
        baseUnit: 'L',
        hetIdr: COMMODITY_MINYAKITA.hetIdr,
        hapMinIdr: null,
        hapMaxIdr: null,
        regulationRef: COMMODITY_MINYAKITA.regulationRef,
        unitMultiplier: 2,
      },
    ]
    const productBench = resolveProductBenchmarksFromRows({
      links,
      acceptedRows,
      areaCode: 'kota-depok',
      asOfDate: '2026-12-30',
    }).get('01930000-0000-7000-8000-000000005001')!

    expect(productBench.scaledRetailPriceIdr).toBe(33000)
    expect(productBench.baseRetailPriceIdr).toBe(16500)
    expect(productBench.isFallbackArea).toBe(true)
    expect(productBench.observedAreaCode).toBe('dki-jakarta')
  })

  it('normalizes negative zero delta7dPct to +0 (B3)', () => {
    const res = resolveAreaBenchmarks({
      commodities: [COMMODITY_BAWANG],
      acceptedRows: [
        {
          id: '10',
          sourceCode: 'pihps_bi',
          commodityId: COMMODITY_BAWANG.id,
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-28',
          priceIdr: 100001,
          prevPriceIdr: null,
          sanityStatus: 'accepted',
          quarantineReason: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan',
        },
        {
          id: '11',
          sourceCode: 'pihps_bi',
          commodityId: COMMODITY_BAWANG.id,
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: '2026-12-29',
          priceIdr: 100000,
          prevPriceIdr: null,
          sanityStatus: 'accepted',
          quarantineReason: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan',
        },
      ],
      area: 'dki-jakarta',
      asOfDate: '2026-12-30',
      nextTransitionAt: '2026-12-30T17:00:00.000Z',
    })
    const delta = res.commodities[0]!.retail!.delta7dPct
    expect(delta).toBe(0)
    expect(Object.is(delta, -0)).toBe(false)
  })

  it('resolves 7/30/90d commodity detail history ascending with Bodetabek per-date DKI fallback and zero DKI wholesale leak', () => {
    const rows: BenchmarkSeriesRow[] = [
      // Out of 7d window (10 days before 2026-12-30) -> included in 30d, excluded from 7d
      {
        id: '20',
        sourceCode: 'pihps_bi',
        commodityId: COMMODITY_BAWANG.id,
        areaCode: 'kota-depok',
        marketTier: 'market_retail',
        observedDate: '2026-12-20',
        priceIdr: 39000,
        prevPriceIdr: null,
        sanityStatus: 'accepted',
        quarantineReason: null,
        sourceUrl: 'https://www.bi.go.id/hargapangan',
      },
      // Within 7d window: 2026-12-28 missing Depok native -> falls back to DKI retail, wholesale null
      {
        id: '21',
        sourceCode: 'info_pangan_jakarta',
        commodityId: COMMODITY_BAWANG.id,
        areaCode: 'dki-jakarta',
        marketTier: 'market_retail',
        observedDate: '2026-12-28',
        priceIdr: 41000,
        prevPriceIdr: null,
        sanityStatus: 'accepted',
        quarantineReason: null,
        sourceUrl: 'https://infopangan.jakarta.go.id/api',
      },
      {
        id: '22',
        sourceCode: 'pihps_bi',
        commodityId: COMMODITY_BAWANG.id,
        areaCode: 'dki-jakarta',
        marketTier: 'market_wholesale',
        observedDate: '2026-12-28',
        priceIdr: 34000,
        prevPriceIdr: null,
        sanityStatus: 'accepted',
        quarantineReason: null,
        sourceUrl: 'https://www.bi.go.id/hargapangan',
      },
      // Quarantined row on 2026-12-29 must be ignored
      {
        id: '23',
        sourceCode: 'pihps_bi',
        commodityId: COMMODITY_BAWANG.id,
        areaCode: 'kota-depok',
        marketTier: 'market_retail',
        observedDate: '2026-12-29',
        priceIdr: 999999,
        prevPriceIdr: null,
        sanityStatus: 'quarantined',
        quarantineReason: 'out_of_plausible_band',
        sourceUrl: 'https://www.bi.go.id/hargapangan',
      },
      // Accepted native Depok retail + wholesale on 2026-12-29
      {
        id: '24',
        sourceCode: 'pihps_bi',
        commodityId: COMMODITY_BAWANG.id,
        areaCode: 'kota-depok',
        marketTier: 'market_retail',
        observedDate: '2026-12-29',
        priceIdr: 43000,
        prevPriceIdr: 41000,
        sanityStatus: 'accepted',
        quarantineReason: null,
        sourceUrl: 'https://www.bi.go.id/hargapangan',
      },
      {
        id: '25',
        sourceCode: 'pihps_bi',
        commodityId: COMMODITY_BAWANG.id,
        areaCode: 'kota-depok',
        marketTier: 'market_wholesale',
        observedDate: '2026-12-29',
        priceIdr: 35500,
        prevPriceIdr: null,
        sanityStatus: 'accepted',
        quarantineReason: null,
        sourceUrl: 'https://www.bi.go.id/hargapangan',
      },
    ]

    const res7 = resolveCommodityBenchmarkDetail({
      commodity: COMMODITY_BAWANG,
      acceptedRows: rows,
      area: 'kota-depok',
      asOfDate: '2026-12-30',
      nextTransitionAt: '2026-12-30T17:00:00.000Z',
      days: 7,
    })

    expect(res7.days).toBe(7)
    expect(res7.history).toEqual([
      {
        observedDate: '2026-12-28',
        retailPriceIdr: 41000,
        wholesalePriceIdr: null,
        isFallbackArea: true,
      },
      {
        observedDate: '2026-12-29',
        retailPriceIdr: 43000,
        wholesalePriceIdr: 35500,
        isFallbackArea: false,
      },
    ])

    const res30 = resolveCommodityBenchmarkDetail({
      commodity: COMMODITY_BAWANG,
      acceptedRows: rows,
      area: 'kota-depok',
      asOfDate: '2026-12-30',
      nextTransitionAt: '2026-12-30T17:00:00.000Z',
      days: 30,
    })
    expect(res30.history.map((p) => p.observedDate)).toEqual([
      '2026-12-20',
      '2026-12-28',
      '2026-12-29',
    ])
  })
})
