import { describe, expect, test } from 'bun:test'
import { canonicalJson, sha256Hex } from '../../platform/crypto'
import {
  buildEvidenceUrl,
  computePublicationEtag,
  mapCampaignSummary,
  mapHydratedOffer,
} from './public-helpers'
import type { RawCampaignRow, RawHydratedOfferRow, VersionClock } from './public-types'

const BASE = 'https://evidence.example.test'
const PAGE_SHA = 'a'.repeat(64)
const TILE_SHA = 'b'.repeat(64)
const OTHER_TILE_SHA = 'c'.repeat(64)

function makeClock(overrides: Partial<VersionClock> = {}): VersionClock {
  return {
    pubVer: '2026-12-27 00:00:00+00:1',
    visVer: '2026-12-27 00:00:00+00:1',
    tileVer: '0',
    prodVer: '2026-12-27 00:00:00+00:1',
    jakartaDate: '2026-12-27',
    effectiveAsOf: '2026-12-27',
    nextTransitionAt: '2026-12-27T17:00:00.000Z',
    ...overrides,
  }
}

function makeRawOffer(evidence: RawHydratedOfferRow['evidence']): RawHydratedOfferRow {
  return {
    offer_id: '00000000-0000-4000-8000-000000000001',
    offer_version_id: '00000000-0000-4000-8000-000000000002',
    published_by_batch_id: '00000000-0000-4000-8000-000000000003',
    campaign_id: '00000000-0000-4000-8000-000000000004',
    campaign_revision_id: '00000000-0000-4000-8000-000000000005',
    campaign_title: 'Promo Mingguan',
    store_source_id: '00000000-0000-4000-8000-000000000006',
    store_name: 'Superindo',
    retailer_id: '00000000-0000-4000-8000-000000000007',
    retailer_slug: 'superindo',
    retailer_name: 'Superindo',
    product_id: '00000000-0000-4000-8000-000000000008',
    product_name: 'Susu UHT',
    product_brand: 'Ultra',
    product_size_label: '1L',
    product_pack_label: null,
    product_variant: null,
    product_category_slug: 'beverages',
    product_image_sha256_hex: null,
    product_image_mime_type: null,
    product_image_attribution: null,
    product_image_kind: null,
    valid_from: '2026-12-01',
    valid_until: '2026-12-15',
    valid_until_inclusive: '2026-12-14',
    member_required: false,
    multi_buy_quantity: null,
    multi_buy_total: null,
    quantity_limit: null,
    reference_basis: null,
    reference_amount: null,
    pwp_min_spend_idr: null,
    promo_labels: [],
    payment_or_channel_condition: null,
    prices: [{ basis: 'shelf', amount: '18500' }],
    region_ids: [],
    evidence,
    decided_at: null,
  }
}

function pageEvidence(
  overrides: Partial<RawHydratedOfferRow['evidence'][number]> = {}
): RawHydratedOfferRow['evidence'][number] {
  return {
    sha256Hex: PAGE_SHA,
    mimeType: 'image/jpeg',
    sourceUrl: 'https://example.test/page-1',
    attribution: 'Retailer Flyer',
    bbox: [0.125, 0.25, 0.625, 0.75],
    tileSha256Hex: TILE_SHA,
    pageNo: 1,
    ...overrides,
  }
}

describe('evidence tile mapping', () => {
  test('maps a bound tile to the stored public evidence URL, identical in format to the page URL', () => {
    const offer = mapHydratedOffer(makeRawOffer([pageEvidence()]), BASE)
    expect(offer.evidence).toHaveLength(1)
    const ev = offer.evidence[0]!
    expect(ev.url).toBe(`${BASE}/public/${PAGE_SHA}`)
    expect(ev.tileUrl).toBe(buildEvidenceUrl(BASE, TILE_SHA))
    expect(ev.tileUrl).toBe(`${BASE}/public/${TILE_SHA}`)
    expect(ev.tileUrl).toStartWith(`${BASE}/public/`)
    expect(ev.tileUrl).not.toContain('/cdn-cgi/image/')
    expect(ev.bbox).toEqual([0.125, 0.25, 0.625, 0.75])
    expect(ev.pageNo).toBe(1)
  })

  test('maps missing or invalid pageNo metadata to null', () => {
    for (const pageNo of [null, 0, -1, 1.5, Number.NaN]) {
      const offer = mapHydratedOffer(
        makeRawOffer([pageEvidence({ pageNo: pageNo as number | null })]),
        BASE
      )
      expect(offer.evidence[0]?.pageNo).toBeNull()
    }
    const legacy = mapHydratedOffer(
      makeRawOffer([pageEvidence({ pageNo: undefined as unknown as number | null })]),
      BASE
    )
    expect(legacy.evidence[0]?.pageNo).toBeNull()
  })

  test('normalizes a trailing slash on the public evidence base URL', () => {
    const offer = mapHydratedOffer(makeRawOffer([pageEvidence()]), `${BASE}/`)
    expect(offer.evidence[0]?.tileUrl).toBe(`${BASE}/public/${TILE_SHA}`)
  })

  test('returns tileUrl null when the tile is unbound, even with a bbox', () => {
    const offer = mapHydratedOffer(makeRawOffer([pageEvidence({ tileSha256Hex: null })]), BASE)
    expect(offer.evidence[0]?.bbox).toEqual([0.125, 0.25, 0.625, 0.75])
    expect(offer.evidence[0]?.tileUrl).toBeNull()
  })

  test('returns tileUrl null when the public evidence base URL is absent or null', () => {
    expect(mapHydratedOffer(makeRawOffer([pageEvidence()]), null).evidence[0]?.tileUrl).toBeNull()
    expect(
      mapHydratedOffer(makeRawOffer([pageEvidence()]), undefined).evidence[0]?.tileUrl
    ).toBeNull()
    expect(mapHydratedOffer(makeRawOffer([pageEvidence()]), '').evidence[0]?.tileUrl).toBeNull()
  })

  test('keeps per-entry tiles and page numbers independent when evidence includes multiple pages', () => {
    const offer = mapHydratedOffer(
      makeRawOffer([
        pageEvidence({ tileSha256Hex: TILE_SHA, pageNo: 5 }),
        pageEvidence({
          sha256Hex: OTHER_TILE_SHA,
          sourceUrl: 'https://example.test/page-2',
          tileSha256Hex: null,
          pageNo: null,
        }),
      ]),
      BASE
    )
    expect(offer.evidence.map((ev) => ev.tileUrl)).toEqual([`${BASE}/public/${TILE_SHA}`, null])
    expect(offer.evidence.map((ev) => ev.pageNo)).toEqual([5, null])
  })

  test('cover evidence keeps bbox and tileUrl null', () => {
    const row: RawCampaignRow = {
      campaign_id: '00000000-0000-4000-8000-000000000004',
      campaign_revision_id: '00000000-0000-4000-8000-000000000005',
      store_source_id: '00000000-0000-4000-8000-000000000006',
      store_name: 'Superindo',
      retailer_id: '00000000-0000-4000-8000-000000000007',
      retailer_slug: 'superindo',
      retailer_name: 'Superindo',
      source_campaign_ref: 'promo-2026-12',
      title: 'Promo Mingguan',
      valid_from: '2026-12-01',
      valid_until: '2026-12-15',
      valid_until_inclusive: '2026-12-14',
      status: 'current',
      page_count: 1,
      verified_offer_count: 3,
      cover_sha256_hex: PAGE_SHA,
      cover_mime_type: 'image/jpeg',
      cover_source_url: 'https://example.test/page-1',
      cover_attribution: 'Retailer Flyer',
      created_at: new Date('2026-12-01T00:00:00.000Z'),
      created_at_key: '2026-12-01T00:00:00.000Z:00000000-0000-4000-8000-000000000004',
    }
    const summary = mapCampaignSummary(row, BASE)
    expect(summary.coverEvidence).toEqual({
      sha256Hex: PAGE_SHA,
      url: `${BASE}/public/${PAGE_SHA}`,
      mimeType: 'image/jpeg',
      sourceUrl: 'https://example.test/page-1',
      attribution: 'Retailer Flyer',
      bbox: null,
      tileUrl: null,
      pageNo: null,
    })
  })
})

describe('PWP public offer mapping', () => {
  test('maps a PWP label with no stored minimum to the zero sentinel', () => {
    const raw = makeRawOffer([])
    const offer = mapHydratedOffer(
      {
        ...raw,
        pwp_min_spend_idr: null,
        promo_labels: ['PWP', 'DISKON 30%'],
      },
      BASE
    )
    expect(offer.pwpMinSpendIdr).toBe(0)
  })

  test('maps a PWP channel cue with no stored minimum to the zero sentinel', () => {
    const raw = makeRawOffer([])
    const offer = mapHydratedOffer(
      {
        ...raw,
        pwp_min_spend_idr: null,
        payment_or_channel_condition: 'Tebus Murah di aplikasi My Super Indo',
      },
      BASE
    )
    expect(offer.pwpMinSpendIdr).toBe(0)
  })

  test('keeps explicit minima and leaves non-PWP offers null', () => {
    const raw = makeRawOffer([])
    expect(mapHydratedOffer({ ...raw, pwp_min_spend_idr: '120000' }, BASE).pwpMinSpendIdr).toBe(
      120000
    )
    expect(mapHydratedOffer({ ...raw, pwp_min_spend_idr: 0 }, BASE).pwpMinSpendIdr).toBe(0)
    expect(
      mapHydratedOffer({ ...raw, pwp_min_spend_idr: null, promo_labels: ['Diskon 30%'] }, BASE)
        .pwpMinSpendIdr
    ).toBeNull()
  })
})

describe('computePublicationEtag', () => {
  const route = 'GET:/api/v1/offers'
  const params = { regionId: null, asOf: '2026-12-27', limit: 20 }

  test('uses the v3| digest format with prodVer and differs from the v2| digest', () => {
    const clock = makeClock({ tileVer: 'f'.repeat(32) })
    const canonicalKey = `${route}|ev=${BASE}|${canonicalJson(params)}`
    const v3 = `W/"${sha256Hex(
      `v3|${clock.pubVer}|${clock.visVer}|${clock.tileVer}|${clock.prodVer}|${clock.jakartaDate}|${canonicalKey}`
    ).slice(0, 24)}"`
    const v2 = `W/"${sha256Hex(
      `v2|${clock.pubVer}|${clock.visVer}|${clock.tileVer}|${clock.jakartaDate}|${canonicalKey}`
    ).slice(0, 24)}"`
    const etag = computePublicationEtag(clock, route, params, BASE)
    expect(etag).toBe(v3)
    expect(etag).not.toBe(v2)
    expect(etag).toMatch(/^W\/"[0-9a-f]{24}"$/)
  })

  test('changes when product benchVer param changes without affecting non-benchmark routes', () => {
    const clock = makeClock()
    const before = computePublicationEtag(
      clock,
      'GET:/api/v1/products/01930000-0000-7000-8000-000000000001',
      { regionId: null, asOf: null, area: 'dki-jakarta', benchVer: '0|none' },
      BASE
    )
    const after = computePublicationEtag(
      clock,
      'GET:/api/v1/products/01930000-0000-7000-8000-000000000001',
      {
        regionId: null,
        asOf: null,
        area: 'dki-jakarta',
        benchVer: '2026-12-30 05:00:00+00:1|c1:2.0000:2026-12-30',
      },
      BASE
    )
    expect(after).not.toBe(before)
  })

  test('changes when prodVer changes (product category/name edit or merge)', () => {
    const before = computePublicationEtag(
      makeClock({ prodVer: '2026-12-27 00:00:00+00:1' }),
      route,
      params,
      BASE
    )
    const after = computePublicationEtag(
      makeClock({ prodVer: '2026-12-27 00:01:00+00:2' }),
      route,
      params,
      BASE
    )
    expect(after).not.toBe(before)
  })

  test('is stable for the same clock and inputs, and changes with route, params, or base URL', () => {
    const clock = makeClock({ tileVer: 'f'.repeat(32) })
    const baseline = computePublicationEtag(clock, route, params, BASE)
    expect(
      computePublicationEtag(makeClock({ tileVer: 'f'.repeat(32) }), route, params, BASE)
    ).toBe(baseline)
    expect(computePublicationEtag(clock, 'GET:/api/v1/home', params, BASE)).not.toBe(baseline)
    expect(computePublicationEtag(clock, route, { ...params, limit: 50 }, BASE)).not.toBe(baseline)
    expect(computePublicationEtag(clock, route, params, null)).not.toBe(baseline)
  })

  test('changes on tile bind, replace, and clear', () => {
    const unbound = computePublicationEtag(makeClock({ tileVer: '0' }), route, params, BASE)
    const bound = computePublicationEtag(
      makeClock({ tileVer: '1'.repeat(32) }),
      route,
      params,
      BASE
    )
    const replaced = computePublicationEtag(
      makeClock({ tileVer: '2'.repeat(32) }),
      route,
      params,
      BASE
    )
    const cleared = computePublicationEtag(makeClock({ tileVer: '0' }), route, params, BASE)
    expect(bound).not.toBe(unbound)
    expect(replaced).not.toBe(bound)
    expect(cleared).not.toBe(replaced)
    expect(cleared).toBe(unbound)
  })
})
