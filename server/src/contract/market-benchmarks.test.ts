import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as v from 'valibot'
import {
  ingestMarketBenchmarksRequestSchema,
  ingestMarketBenchmarksResponseSchema,
  jabodetabekAreaCodeSchema,
  publicMarketBenchmarksResponseSchema,
  publicProductMarketBenchmarkSchema,
  type IngestMarketBenchmarksRequest,
} from './market-benchmarks'

const FIXTURES_DIR = join(import.meta.dir, 'fixtures', 'internal')

function readJson(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, name), 'utf8'))
}

describe('market-benchmarks wire contract', () => {
  it('parses the frozen ingest request and response fixtures', () => {
    const reqParsed = v.safeParse(
      ingestMarketBenchmarksRequestSchema,
      readJson('market-benchmarks-ingest.request.json')
    )
    expect(reqParsed.success).toBe(true)

    const resParsed = v.safeParse(
      ingestMarketBenchmarksResponseSchema,
      readJson('market-benchmarks-ingest.response.json')
    )
    expect(resParsed.success).toBe(true)
  })

  it('rejects tampered ingest requests (extra keys, invalid date, non-https URL, zero price, empty batch)', () => {
    const base = readJson('market-benchmarks-ingest.request.json') as IngestMarketBenchmarksRequest

    expect(v.safeParse(ingestMarketBenchmarksRequestSchema, { ...base, extra: 1 }).success).toBe(
      false
    )
    expect(
      v.safeParse(ingestMarketBenchmarksRequestSchema, { ...base, observations: [] }).success
    ).toBe(false)

    const first = base.observations[0]!
    expect(
      v.safeParse(ingestMarketBenchmarksRequestSchema, {
        ...base,
        observations: [{ ...first, observedDate: '2026-02-30' }],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(ingestMarketBenchmarksRequestSchema, {
        ...base,
        observations: [{ ...first, sourceUrl: 'http://infopangan.jakarta.go.id/api' }],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(ingestMarketBenchmarksRequestSchema, {
        ...base,
        observations: [{ ...first, priceIdr: 0 }],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(ingestMarketBenchmarksRequestSchema, {
        ...base,
        observations: [{ ...first, commoditySlug: 'Bad_Slug!' }],
      }).success
    ).toBe(false)
    // Duplicate (sourceCode, commoditySlug, areaCode, marketTier, observedDate) key in one batch is refused.
    expect(
      v.safeParse(ingestMarketBenchmarksRequestSchema, {
        ...base,
        observations: [first, { ...first, priceIdr: first.priceIdr + 500 }],
      }).success
    ).toBe(false)
  })

  it('validates Jabodetabek area codes and rejects nasional on public endpoints', () => {
    for (const area of [
      'dki-jakarta',
      'kota-depok',
      'kota-bekasi',
      'kota-bogor',
      'kota-tangerang',
    ]) {
      expect(v.safeParse(jabodetabekAreaCodeSchema, area).success).toBe(true)
    }
    expect(v.safeParse(jabodetabekAreaCodeSchema, 'nasional').success).toBe(false)
  })

  it('validates public market benchmarks response and product benchmark schemas', () => {
    const pub = v.safeParse(publicMarketBenchmarksResponseSchema, {
      area: 'kota-depok',
      asOfDate: '2026-12-30',
      latestObservedDate: '2026-12-29',
      freshness: 'fresh',
      nextTransitionAt: '2026-12-30T17:00:00.000Z',
      commodities: [
        {
          id: '01930000-0000-7000-8000-000000002004',
          slug: 'minyakita',
          displayNameId: 'Minyak Goreng MinyakKita',
          displayNameEn: 'MinyakKita Cooking Oil',
          categoryGroup: 'minyak_gula',
          baseUnit: 'L',
          sortOrder: 40,
          retail: {
            priceIdr: 16200,
            prevPriceIdr: 16000,
            observedDate: '2026-12-29',
            sourceCode: 'info_pangan_jakarta',
            median7dIdr: 16100,
            delta7dPct: 1.3,
            isFallbackArea: true,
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
      ],
    })
    expect(pub.success).toBe(true)

    const prodBench = v.safeParse(publicProductMarketBenchmarkSchema, {
      commoditySlug: 'minyak-kemasan',
      commodityNameId: 'Minyak Goreng Kemasan',
      commodityNameEn: 'Packaged Cooking Oil',
      baseUnit: 'L',
      unitMultiplier: 2,
      scaledRetailPriceIdr: 38000,
      baseRetailPriceIdr: 19000,
      observedDate: '2026-12-29',
      sourceCode: 'pihps_bi',
      isFallbackArea: false,
      observedAreaCode: 'kota-depok',
      regulation: null,
    })
    expect(prodBench.success).toBe(true)
  })
})
