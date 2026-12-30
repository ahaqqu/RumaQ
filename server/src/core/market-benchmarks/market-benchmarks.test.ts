import { expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { newId } from '../../domain'
import { IdempotencyConflictError } from '../ingest'
import {
  getPublicMarketBenchmarks,
  ingestMarketBenchmarks,
  listCommoditiesTx,
  readProductBenchmarkVersionTx,
  resolveProductMarketBenchmarksTx,
} from './index'

describePg('core/market-benchmarks PG17 integration', () => {
  const db = () => pgDb()

  test('seeds 28 canonical commodities readable by rumaq_readonly', async () => {
    const commodities = await listCommoditiesTx(db().readonly)
    expect(commodities).toHaveLength(28)
    const slugs = commodities.map((c) => c.slug)
    expect(slugs).toContain('beras-medium')
    expect(slugs).toContain('minyakita')
    expect(slugs).toContain('gas-lpg-3kg')
  })

  test('ingests observations idempotently, strips raw min/max from public reads, and serves rumaq_readonly', async () => {
    const d = db()
    const now = new Date('2026-12-30T05:00:00.000Z') // 12:00 WIB on 2026-12-30

    const saniaProductId = newId()
    const manualProductId = newId()
    const adminCommodityId = '01930000-0000-7000-8000-000000002010' // telur-ayam-ras

    await d.app`
      insert into app.products (id, name, brand, normalized_name, normalized_brand, size_value, size_unit, pack_count, category_slug)
      values
        (${saniaProductId}::uuid, 'Minyak Goreng Pouch', 'Sania', 'minyak goreng pouch', 'sania', 2000, 'ml', 1, 'minyak-goreng'),
        (${manualProductId}::uuid, 'Paket Bundling Sarapan', 'Custom', 'paket bundling sarapan', 'custom', 1000, 'g', 1, 'lainnya')`

    // Seed an admin-curated link to verify deterministic refresh preserves 'admin' links.
    await d.app`
      insert into app.commodity_product_links (product_id, commodity_id, unit_multiplier, match_source)
      values (${manualProductId}::uuid, ${adminCommodityId}::uuid, 1.0, 'admin')`

    const body = {
      sourceRunRef: 'test-run-1',
      observations: [
        {
          sourceCode: 'info_pangan_jakarta' as const,
          commoditySlug: 'minyakita',
          areaCode: 'dki-jakarta' as const,
          marketTier: 'market_retail' as const,
          observedDate: '2026-12-29',
          priceIdr: 16200,
          prevPriceIdr: 16000,
          sourceRawMinIdr: 2000,
          sourceRawMaxIdr: 450000,
          sourceUrl: 'https://infopangan.jakarta.go.id/api2/v1/public/master-data/commodities',
        },
        {
          sourceCode: 'pihps_bi' as const,
          commoditySlug: 'minyak-kemasan',
          areaCode: 'dki-jakarta' as const,
          marketTier: 'market_retail' as const,
          observedDate: '2026-12-29',
          priceIdr: 19500,
          prevPriceIdr: 19000,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan/WebSite/TabelHarga/GetGridDataDaerah',
        },
        {
          sourceCode: 'pihps_bi' as const,
          commoditySlug: 'minyak-kemasan',
          areaCode: 'kota-depok' as const,
          marketTier: 'market_retail' as const,
          observedDate: '2026-12-25',
          priceIdr: 19200,
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan/WebSite/TabelHarga/GetGridDataDaerah',
        },
        {
          sourceCode: 'info_pangan_jakarta' as const,
          commoditySlug: 'bawang-merah',
          areaCode: 'dki-jakarta' as const,
          marketTier: 'market_retail' as const,
          observedDate: '2026-12-29',
          priceIdr: 450000, // outside plausible band -> quarantined
          prevPriceIdr: null,
          sourceRawMinIdr: 35000,
          sourceRawMaxIdr: 450000,
          sourceUrl: 'https://infopangan.jakarta.go.id/api2/v1/public/master-data/commodities',
        },
      ],
    }

    const first = await ingestMarketBenchmarks(d.app, {
      idempotencyKey: 'bench-key-1',
      route: '/internal/v1/market-benchmarks/ingest',
      body,
      now,
    })
    expect(first.status).toBe(200)
    expect(first.body.acceptedCount).toBe(3)
    expect(first.body.quarantinedCount).toBe(1)
    expect(first.body.quarantined[0]?.reason).toBe('out_of_plausible_band')
    expect(first.body.linkedProductsCount).toBeGreaterThanOrEqual(2)

    // Idempotent replay returns identical body; different body with same key throws conflict.
    const replay = await ingestMarketBenchmarks(d.app, {
      idempotencyKey: 'bench-key-1',
      route: '/internal/v1/market-benchmarks/ingest',
      body,
      now,
    })
    expect(replay).toEqual(first)

    await expect(
      ingestMarketBenchmarks(d.app, {
        idempotencyKey: 'bench-key-1',
        route: '/internal/v1/market-benchmarks/ingest',
        body: { ...body, sourceRunRef: 'different-ref' },
        now,
      })
    ).rejects.toBeInstanceOf(IdempotencyConflictError)

    // Audit columns are persisted in DB, but never returned publicly.
    const rawAudit = await d.readonly`
      select source_raw_min_idr, source_raw_max_idr, sanity_status
      from app.market_benchmarks
      where commodity_id = '01930000-0000-7000-8000-000000002004'::uuid`
    expect(Number(rawAudit[0]!.source_raw_min_idr)).toBe(2000)
    expect(Number(rawAudit[0]!.source_raw_max_idr)).toBe(450000)

    // Admin link is preserved.
    const adminLinks = await d.readonly`
      select match_source, commodity_id::text
      from app.commodity_product_links
      where product_id = ${manualProductId}::uuid`
    expect(adminLinks[0]).toEqual({ match_source: 'admin', commodity_id: adminCommodityId })

    // Public read under rumaq_readonly: Depok gets city-native Minyak Kemasan (holiday_gap=4-7d -> 2026-12-25 is 5d old)
    // and DKI Jakarta fallback for MinyakKita!
    const depok = await getPublicMarketBenchmarks(d.readonly, {
      area: 'kota-depok',
      asOf: '2026-12-30',
      now,
    })
    expect(depok.data.freshness).toBe('fresh') // latestObservedDate across Depok includes fallback 2026-12-29
    const depokJson = JSON.stringify(depok.data)
    expect(depokJson).not.toContain('sourceRawMinIdr')
    expect(depokJson).not.toContain('sourceRawMaxIdr')

    const depokMinyakita = depok.data.commodities.find((c) => c.slug === 'minyakita')!
    expect(depokMinyakita.retail?.isFallbackArea).toBe(true)
    expect(depokMinyakita.retail?.observedAreaCode).toBe('dki-jakarta')
    expect(depokMinyakita.retail?.priceIdr).toBe(16200)

    const depokMinyakKemasan = depok.data.commodities.find((c) => c.slug === 'minyak-kemasan')!
    expect(depokMinyakKemasan.retail?.isFallbackArea).toBe(false)
    expect(depokMinyakKemasan.retail?.observedAreaCode).toBe('kota-depok')
    expect(depokMinyakKemasan.retail?.priceIdr).toBe(19200)

    // Quarantined bawang-merah is excluded from public reads.
    const depokBawang = depok.data.commodities.find((c) => c.slug === 'bawang-merah')!
    expect(depokBawang.retail).toBeNull()

    // Holiday gap (4-7d) and stale (>7d) check on asOf shift:
    const bekasiHoliday = await getPublicMarketBenchmarks(d.readonly, {
      area: 'kota-bekasi',
      asOf: '2027-01-03', // 5d after 2026-12-29
      now: new Date('2027-01-03T05:00:00.000Z'),
    })
    expect(bekasiHoliday.data.freshness).toBe('holiday_gap')

    const bekasiStale = await getPublicMarketBenchmarks(d.readonly, {
      area: 'kota-bekasi',
      asOf: '2027-01-07', // 9d after 2026-12-29 -> outside 7d window
      now: new Date('2027-01-07T05:00:00.000Z'),
    })
    expect(bekasiStale.data.freshness).toBe('stale')
    expect(bekasiStale.data.latestObservedDate).toBeNull()
    expect(bekasiStale.data.commodities.every((c) => c.retail === null)).toBe(true)

    // Product benchmark resolution under rumaq_readonly:
    const prodBenchMap = await d.readonly.begin('read only', (tx) =>
      resolveProductMarketBenchmarksTx(tx, {
        productIds: [saniaProductId],
        areaCode: 'dki-jakarta',
        effectiveAsOf: '2026-12-30',
      })
    )
    const saniaBench = prodBenchMap.get(saniaProductId)!
    expect(saniaBench.commoditySlug).toBe('minyak-kemasan')
    expect(saniaBench.unitMultiplier).toBe(2)
    expect(saniaBench.baseRetailPriceIdr).toBe(19500)
    expect(saniaBench.scaledRetailPriceIdr).toBe(39000)

    // A5: updating a product link bumps updated_at and changes readProductBenchmarkVersionTx.
    const verBefore = await readProductBenchmarkVersionTx(d.readonly, saniaProductId)
    await d.app`
      update app.products
      set size_value = 1000
      where id = ${saniaProductId}::uuid`
    await ingestMarketBenchmarks(d.app, {
      idempotencyKey: 'bench-key-link-update',
      route: '/internal/v1/market-benchmarks/ingest',
      body: {
        sourceRunRef: 'test-run-link-update',
        observations: [
          {
            sourceCode: 'pihps_bi',
            commoditySlug: 'minyak-kemasan',
            areaCode: 'dki-jakarta',
            marketTier: 'market_retail',
            observedDate: '2026-12-29',
            priceIdr: 19500,
            prevPriceIdr: 19000,
            sourceRawMinIdr: null,
            sourceRawMaxIdr: null,
            sourceUrl: 'HTTPS://www.bi.go.id/hargapangan/WebSite/TabelHarga/GetGridDataDaerah', // A7 uppercase HTTPS
          },
        ],
      },
      now,
    })
    const verAfter = await readProductBenchmarkVersionTx(d.readonly, saniaProductId)
    expect(verAfter).not.toBe(verBefore)
  })

  test('handles extreme stale/future dates without PG overflow (A2) and serializes concurrent ingests cleanly (A6)', async () => {
    const d = db()
    const now = new Date('2026-12-30T05:00:00.000Z')

    // A2: 0001-01-01 and 9999-12-31 must be counted cleanly without crashing PG date math.
    const extreme = await ingestMarketBenchmarks(d.app, {
      idempotencyKey: 'bench-key-extreme-dates',
      route: '/internal/v1/market-benchmarks/ingest',
      body: {
        sourceRunRef: 'extreme-dates',
        observations: [
          {
            sourceCode: 'info_pangan_jakarta',
            commoditySlug: 'minyakita',
            areaCode: 'dki-jakarta',
            marketTier: 'market_retail',
            observedDate: '0001-01-01',
            priceIdr: 15700,
            prevPriceIdr: null,
            sourceRawMinIdr: null,
            sourceRawMaxIdr: null,
            sourceUrl: 'https://infopangan.jakarta.go.id/api',
          },
          {
            sourceCode: 'info_pangan_jakarta',
            commoditySlug: 'minyakita',
            areaCode: 'dki-jakarta',
            marketTier: 'market_retail',
            observedDate: '9999-12-31',
            priceIdr: 15700,
            prevPriceIdr: null,
            sourceRawMinIdr: null,
            sourceRawMaxIdr: null,
            sourceUrl: 'https://infopangan.jakarta.go.id/api',
          },
        ],
      },
      now,
    })
    expect(extreme.status).toBe(200)
    expect(extreme.body.rejectedStaleCount).toBe(1)
    expect(extreme.body.rejectedFutureCount).toBe(1)
    expect(extreme.body.acceptedCount).toBe(0)

    // A6: Concurrent ingests with same key and distinct keys serialize via advisory lock without deadlocks.
    const sharedBody = {
      sourceRunRef: 'concurrent-shared',
      observations: [
        {
          sourceCode: 'pihps_bi' as const,
          commoditySlug: 'beras-medium',
          areaCode: 'kota-bogor' as const,
          marketTier: 'market_retail' as const,
          observedDate: '2026-12-29',
          priceIdr: 14000,
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan',
        },
      ],
    }
    const distinctBody = {
      sourceRunRef: 'concurrent-distinct',
      observations: [
        {
          sourceCode: 'pihps_bi' as const,
          commoditySlug: 'beras-premium',
          areaCode: 'kota-bogor' as const,
          marketTier: 'market_retail' as const,
          observedDate: '2026-12-29',
          priceIdr: 15500,
          prevPriceIdr: null,
          sourceRawMinIdr: null,
          sourceRawMaxIdr: null,
          sourceUrl: 'https://www.bi.go.id/hargapangan',
        },
      ],
    }
    const [r1, r2, r3] = await Promise.all([
      ingestMarketBenchmarks(d.app, {
        idempotencyKey: 'bench-concurrent-same',
        route: '/internal/v1/market-benchmarks/ingest',
        body: sharedBody,
        now,
      }),
      ingestMarketBenchmarks(d.app, {
        idempotencyKey: 'bench-concurrent-same',
        route: '/internal/v1/market-benchmarks/ingest',
        body: sharedBody,
        now,
      }),
      ingestMarketBenchmarks(d.app, {
        idempotencyKey: 'bench-concurrent-other',
        route: '/internal/v1/market-benchmarks/ingest',
        body: distinctBody,
        now,
      }),
    ])
    expect(r1).toEqual(r2)
    expect(r3.body.acceptedCount).toBe(1)
  })
})
