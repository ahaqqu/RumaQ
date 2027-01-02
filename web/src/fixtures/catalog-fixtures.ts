import type { JabodetabekAreaCode } from '../lib/pasar-area'
import type { ShoppingSummaryInput } from '../lib/shopping-summary'
import {
  AS_OF,
  CAMPAIGN_CURRENT,
  CAMPAIGN_ENDED,
  CAMPAIGN_SBY,
  CAMPAIGN_UPCOMING,
  DEFAULT_PARTIAL_SHOPPING,
  FIXTURE_CAMPAIGN_CURRENT_ID,
  FIXTURE_CAMPAIGN_ENDED_ID,
  FIXTURE_CAMPAIGN_LONG_ID,
  FIXTURE_CAMPAIGN_SBY_ID,
  FIXTURE_CAMPAIGN_UPCOMING_ID,
  FIXTURE_REGION_JKT_ID,
  FIXTURE_REGION_SBY_ID,
  FIXTURE_RETAILER_ID,
  FIXTURE_STORE_JKT_ID,
  FIXTURE_STORE_SBY_ID,
  LAST_CHECKED_AT,
  NEXT_TRANSITION_AT,
  OFFER_BUNDLE_LARGE,
  OFFER_BUNDLE_MEMBER_ONLY,
  OFFER_BUNDLE_UNREACHABLE,
  OFFER_EXACT_PACKSHOT_WITH_BBOX,
  OFFER_ENDED_CAMPAIGN,
  OFFER_ILLUSTRATIVE_WITH_BBOX,
  OFFER_LONG,
  OFFER_MEMBER_DUAL,
  OFFER_MEMBER_ONLY,
  OFFER_MISSING_IMAGE,
  OFFER_MULTI_BUY,
  OFFER_NO_REFERENCE,
  OFFER_NULL_CATEGORY,
  OFFER_PWP,
  OFFER_SANIA,
  OFFER_SANIA_INDOMARET,
  OFFER_SURABAYA,
  OFFER_TILE_ONLY,
  OFFER_TILE_WITH_ILLUSTRATIVE,
  STALE_CHECKED_AT,
  buildHome,
  buildMeta,
  buildOffersDto,
  makeEvidence,
  makeOffer,
  makeSampleTileDataUri,
  type PublicCampaignDetailDto,
  type PublicCampaignSummaryDto,
  type PublicCampaignsDto,
  type PublicHomeDto,
  type PublicMetaDto,
  type PublicOfferDto,
  type PublicOffersDto,
  type PublicProductDetailDto,
} from './catalog-fixture-data'
import {
  FIXTURE_SANIA_MARKET_BENCHMARK,
  buildFixtureMarketBenchmarkDetail,
  buildMarketBenchmarksByArea,
  type PublicMarketBenchmarkCommodityDto,
  type PublicMarketBenchmarkDetailDto,
  type PublicMarketBenchmarkHistoryPointDto,
  type PublicMarketBenchmarksDto,
  type PublicProductMarketBenchmarkDto,
} from './pasar-fixture-data'
import type { FixtureKey } from './types'

export {
  buildFixtureMarketBenchmarkDetail,
  FIXTURE_CAMPAIGN_CURRENT_ID,
  FIXTURE_CAMPAIGN_ENDED_ID,
  FIXTURE_CAMPAIGN_LONG_ID,
  FIXTURE_CAMPAIGN_SBY_ID,
  FIXTURE_CAMPAIGN_UPCOMING_ID,
  FIXTURE_REGION_JKT_ID,
  FIXTURE_REGION_SBY_ID,
  FIXTURE_RETAILER_ID,
  FIXTURE_STORE_JKT_ID,
  FIXTURE_STORE_SBY_ID,
  OFFER_BUNDLE_LARGE,
  OFFER_BUNDLE_MEMBER_ONLY,
  OFFER_BUNDLE_UNREACHABLE,
  OFFER_EXACT_PACKSHOT_WITH_BBOX,
  OFFER_ENDED_CAMPAIGN,
  OFFER_ILLUSTRATIVE_WITH_BBOX,
  OFFER_LONG,
  OFFER_MEMBER_DUAL,
  OFFER_MEMBER_ONLY,
  OFFER_MISSING_IMAGE,
  OFFER_MULTI_BUY,
  OFFER_NO_REFERENCE,
  OFFER_NULL_CATEGORY,
  OFFER_PWP,
  OFFER_SANIA,
  OFFER_SANIA_INDOMARET,
  OFFER_SURABAYA,
  OFFER_TILE_ONLY,
  OFFER_TILE_WITH_ILLUSTRATIVE,
}
export type {
  PublicCampaignDetailDto,
  PublicCampaignSummaryDto,
  PublicCampaignsDto,
  PublicHomeDto,
  PublicMarketBenchmarkCommodityDto,
  PublicMarketBenchmarkDetailDto,
  PublicMarketBenchmarkHistoryPointDto,
  PublicMarketBenchmarksDto,
  PublicMetaDto,
  PublicOfferDto,
  PublicOffersDto,
  PublicProductDetailDto,
  PublicProductMarketBenchmarkDto,
}

export interface CatalogFixtureSet {
  meta: PublicMetaDto
  homeByRegion: Record<string, PublicHomeDto>
  offersByRegion: Record<string, PublicOffersDto>
  campaigns: PublicCampaignsDto
  campaignDetail: PublicCampaignDetailDto
  productDetail: PublicProductDetailDto
  marketBenchmarksByArea: Record<JabodetabekAreaCode, PublicMarketBenchmarksDto>
  isStale: boolean
  shoppingItems: ShoppingSummaryInput[]
}

/** First-page category facet for fixtures: ignores the category filter, excludes null categories. */
export function fixtureCategoryCounts(
  items: readonly PublicOfferDto[]
): Array<{ slug: string; count: number }> {
  const counts = new Map<string, number>()
  for (const item of items) {
    const slug = item.product.categorySlug
    if (slug === null) continue
    counts.set(slug, (counts.get(slug) ?? 0) + 1)
  }
  return [...counts.entries()]
    .map(([slug, count]) => ({ slug, count }))
    .sort((a, b) => b.count - a.count || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
}

// Page 1's `a1…` hash matches the `makeOffer` default evidence so fixture offers belong to
// page 1. Nothing in the client correlates this page with `coverEvidence` (which uses `c1…`).
const DEFAULT_PAGE_1 = [
  {
    pageId: '01930000-0000-7000-8000-000000009001',
    ...makeEvidence('a1', true),
    pageNo: 1,
  },
]

function buildStandardSet(opts: {
  offers: PublicOfferDto[]
  campaigns: PublicCampaignSummaryDto[]
  campaignDetail?: PublicCampaignDetailDto
  productDetail?: PublicProductDetailDto
  productMarketBenchmark?: PublicProductDetailDto['marketBenchmark']
  marketBenchmarksByArea?: Record<JabodetabekAreaCode, PublicMarketBenchmarksDto>
  shoppingItems?: ShoppingSummaryInput[]
  lastCheckedAt?: string | null
  isStale?: boolean
}): CatalogFixtureSet {
  const checked = opts.lastCheckedAt !== undefined ? opts.lastCheckedAt : LAST_CHECKED_AT
  const primaryOffer = opts.offers[0] ?? OFFER_SANIA
  const primaryCampaign = opts.campaigns[0] ?? CAMPAIGN_CURRENT
  return {
    meta: buildMeta(false, checked),
    homeByRegion: {
      [FIXTURE_REGION_JKT_ID]: buildHome(opts.offers, opts.campaigns, { lastCheckedAt: checked }),
    },
    offersByRegion: {
      [FIXTURE_REGION_JKT_ID]: buildOffersDto(opts.offers, checked, 1),
    },
    campaigns: {
      items: opts.campaigns,
      pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
      meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
    },
    campaignDetail: opts.campaignDetail ?? {
      status: primaryCampaign.status,
      campaign: primaryCampaign,
      pages: DEFAULT_PAGE_1,
      offers: opts.offers,
      pageOfferCount: opts.offers.length,
      pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
      meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
    },
    productDetail: opts.productDetail ?? {
      status: 'current',
      product: primaryOffer.product,
      currentOffers: opts.offers.length > 0 ? [primaryOffer] : [],
      lastKnownValidUntilInclusive: primaryOffer.validUntilInclusive,
      marketBenchmark: opts.productMarketBenchmark ?? null,
      meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
    },
    marketBenchmarksByArea:
      opts.marketBenchmarksByArea ??
      buildMarketBenchmarksByArea({
        freshness: opts.isStale ? 'stale' : 'fresh',
      }),
    isStale: opts.isStale ?? false,
    shoppingItems: opts.shoppingItems ?? DEFAULT_PARTIAL_SHOPPING.slice(0, 1),
  }
}

export function getCatalogFixture(key: FixtureKey): CatalogFixtureSet {
  switch (key) {
    case 'empty':
      return buildStandardSet({
        offers: [],
        campaigns: [],
        lastCheckedAt: null,
        marketBenchmarksByArea: buildMarketBenchmarksByArea({ empty: true }),
        campaignDetail: {
          status: 'ended',
          campaign: CAMPAIGN_ENDED,
          pages: [],
          offers: [],
          pageOfferCount: 0,
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'expired',
          product: OFFER_SANIA.product,
          currentOffers: [],
          lastKnownValidUntilInclusive: '2026-11-28',
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        shoppingItems: [],
      })

    case 'one':
      return buildStandardSet({
        offers: [OFFER_SANIA],
        campaigns: [{ ...CAMPAIGN_CURRENT, verifiedOfferCount: 1 }],
        productMarketBenchmark: FIXTURE_SANIA_MARKET_BENCHMARK,
      })

    case 'long': {
      const longOffers = Array.from({ length: 12 }, (_, idx) =>
        idx === 0
          ? OFFER_LONG
          : makeOffer({
              offerId: `01930000-0000-7000-8000-0000000011${String(idx).padStart(2, '0')}`,
              productId: `01930000-0000-7000-8000-0000000021${String(idx).padStart(2, '0')}`,
              product: {
                ...OFFER_LONG.product,
                id: `01930000-0000-7000-8000-0000000021${String(idx).padStart(2, '0')}`,
                name: `${OFFER_LONG.product.name} Varian ${idx + 1}`,
              },
            })
      )
      return buildStandardSet({
        offers: longOffers,
        campaigns: [
          { ...CAMPAIGN_CURRENT, title: OFFER_LONG.campaignTitle, verifiedOfferCount: 12 },
        ],
        shoppingItems: longOffers.map((o, idx) => ({
          id: `long-${idx + 1}`,
          name: `${o.product.brand ?? ''} ${o.product.name}`.trim(),
          kind: 'offer',
          quantity: 1,
          unitLabel: 'pcs',
          status: 'current',
          shelfAmount: o.prices[0]?.amount ?? '38900',
          memberAmount: null,
          memberRequired: false,
          multiBuyQuantity: null,
          multiBuyTotal: null,
          quantityLimit: null,
        })),
      })
    }

    case 'missing-image':
      return buildStandardSet({
        offers: [OFFER_MISSING_IMAGE],
        campaigns: [{ ...CAMPAIGN_CURRENT, coverEvidence: null, verifiedOfferCount: 1 }],
        campaignDetail: {
          status: 'current',
          campaign: { ...CAMPAIGN_CURRENT, coverEvidence: null, verifiedOfferCount: 1 },
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009002',
              ...makeEvidence('b7', false),
              pageNo: 1,
            },
          ],
          offers: [OFFER_MISSING_IMAGE],
          pageOfferCount: 1,
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
      })

    case 'null-category':
      return buildStandardSet({
        offers: [OFFER_NULL_CATEGORY, OFFER_SANIA],
        campaigns: [CAMPAIGN_CURRENT],
        shoppingItems: DEFAULT_PARTIAL_SHOPPING.slice(0, 2),
      })

    case 'no-reference':
      return buildStandardSet({
        offers: [OFFER_NO_REFERENCE],
        campaigns: [CAMPAIGN_CURRENT],
      })

    case 'member':
      return buildStandardSet({
        offers: [OFFER_MEMBER_DUAL, OFFER_MEMBER_ONLY, OFFER_BUNDLE_MEMBER_ONLY],
        campaigns: [CAMPAIGN_CURRENT],
        productDetail: {
          status: 'current',
          product: OFFER_MEMBER_ONLY.product,
          currentOffers: [OFFER_MEMBER_ONLY],
          lastKnownValidUntilInclusive: OFFER_MEMBER_ONLY.validUntilInclusive,
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        shoppingItems: [
          {
            id: 'member-1',
            name: 'Kraft Keju Cheddar Olahan 165 g',
            kind: 'offer',
            quantity: 1,
            unitLabel: 'pcs',
            status: 'current',
            shelfAmount: null,
            memberAmount: '29900',
            memberRequired: true,
            multiBuyQuantity: null,
            multiBuyTotal: null,
            quantityLimit: null,
          },
        ],
      })

    case 'multi-buy':
      return buildStandardSet({
        offers: [OFFER_MULTI_BUY, OFFER_BUNDLE_LARGE, OFFER_BUNDLE_UNREACHABLE],
        campaigns: [CAMPAIGN_CURRENT],
        shoppingItems: [
          {
            id: 'multi-1',
            name: 'Indomie Mi Instan Goreng Special 5×85 g',
            kind: 'offer',
            quantity: 2,
            unitLabel: 'pcs',
            status: 'current',
            shelfAmount: '30000',
            memberAmount: null,
            memberRequired: false,
            multiBuyQuantity: 2,
            multiBuyTotal: true,
            quantityLimit: null,
          },
        ],
      })

    case 'quantity-cap':
      return buildStandardSet({
        offers: [OFFER_SANIA],
        campaigns: [CAMPAIGN_CURRENT],
        shoppingItems: [
          {
            id: 'cap-1',
            name: 'Sania Minyak Goreng Pouch 2 L',
            kind: 'offer',
            quantity: 4,
            unitLabel: 'pcs',
            status: 'current',
            shelfAmount: '34900',
            memberAmount: null,
            memberRequired: false,
            multiBuyQuantity: null,
            multiBuyTotal: null,
            quantityLimit: 2,
          },
        ],
      })

    case 'pwp':
      return buildStandardSet({
        offers: [OFFER_PWP],
        campaigns: [{ ...CAMPAIGN_CURRENT, verifiedOfferCount: 1 }],
        shoppingItems: [
          {
            id: 'pwp-1',
            name: 'Head & Shoulders Shampoo Anti Dandruff Pump 680 ml',
            kind: 'offer',
            quantity: 1,
            unitLabel: 'pcs',
            status: 'current',
            shelfAmount: '94900',
            memberAmount: null,
            memberRequired: false,
            multiBuyQuantity: null,
            multiBuyTotal: null,
            quantityLimit: 14,
            storeName: 'Superindo',
            pwpMinSpendIdr: 120000,
          },
        ],
      })

    case 'upcoming':
      return buildStandardSet({
        offers: [],
        campaigns: [CAMPAIGN_UPCOMING],
        campaignDetail: {
          status: 'upcoming',
          campaign: CAMPAIGN_UPCOMING,
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009003',
              ...makeEvidence('c2', true),
              pageNo: 1,
            },
          ],
          offers: [],
          pageOfferCount: 0,
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'expired',
          product: OFFER_SANIA.product,
          currentOffers: [],
          lastKnownValidUntilInclusive: '2026-11-28',
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        shoppingItems: [],
      })

    case 'expired':
      // The ended campaign keeps its published products readable (server
      // contract): the Products tab shows the offer muted, never an
      // "inactive brochure" notice.
      return buildStandardSet({
        offers: [],
        campaigns: [CAMPAIGN_ENDED],
        campaignDetail: {
          status: 'ended',
          campaign: CAMPAIGN_ENDED,
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009004',
              ...makeEvidence('c3', true),
              pageNo: 1,
            },
          ],
          offers: [OFFER_ENDED_CAMPAIGN],
          pageOfferCount: 1,
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'expired',
          product: OFFER_SANIA.product,
          currentOffers: [],
          lastKnownValidUntilInclusive: '2026-11-28',
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        shoppingItems: [DEFAULT_PARTIAL_SHOPPING[3]],
      })

    case 'stale':
      return buildStandardSet({
        offers: [],
        campaigns: [{ ...CAMPAIGN_ENDED, createdAt: STALE_CHECKED_AT }],
        lastCheckedAt: STALE_CHECKED_AT,
        isStale: true,
        campaignDetail: {
          status: 'ended',
          campaign: { ...CAMPAIGN_ENDED, createdAt: STALE_CHECKED_AT },
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009005',
              ...makeEvidence('c4', true),
              pageNo: 1,
            },
          ],
          // Same contract as `expired`: the ended campaign's products stay visible.
          offers: [
            {
              ...OFFER_ENDED_CAMPAIGN,
              evidence: [
                makeEvidence(
                  'c4',
                  true,
                  [0.1, 0.25, 0.85, 0.55],
                  makeSampleTileDataUri('C4 tile'),
                  1
                ),
              ],
            },
          ],
          pageOfferCount: 1,
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'expired',
          product: OFFER_SANIA.product,
          currentOffers: [],
          lastKnownValidUntilInclusive: '2026-11-20',
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        shoppingItems: [{ ...DEFAULT_PARTIAL_SHOPPING[3], id: 'stale-1', status: 'stale' }],
      })

    case 'two-region': {
      const jktOffers = [OFFER_SANIA, OFFER_SANIA_INDOMARET, OFFER_MEMBER_DUAL]
      return {
        meta: buildMeta(true, LAST_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome(jktOffers, [CAMPAIGN_CURRENT], {
            regionId: FIXTURE_REGION_JKT_ID,
            regionName: 'Jabodetabek-Palembang',
            enabledPublicStoreCount: 3,
          }),
          [FIXTURE_REGION_SBY_ID]: buildHome([OFFER_SURABAYA], [CAMPAIGN_SBY], {
            regionId: FIXTURE_REGION_SBY_ID,
            regionName: 'Surabaya-Jawa Timur',
            enabledPublicStoreCount: 3,
          }),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto(jktOffers, LAST_CHECKED_AT, 3),
          [FIXTURE_REGION_SBY_ID]: buildOffersDto([OFFER_SURABAYA], LAST_CHECKED_AT, 3),
        },
        campaigns: {
          items: [CAMPAIGN_CURRENT, CAMPAIGN_SBY],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'current',
          campaign: CAMPAIGN_CURRENT,
          pages: DEFAULT_PAGE_1,
          offers: jktOffers,
          pageOfferCount: jktOffers.length,
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'current',
          product: OFFER_SANIA.product,
          currentOffers: [OFFER_SANIA, OFFER_SANIA_INDOMARET],
          lastKnownValidUntilInclusive: OFFER_SANIA.validUntilInclusive,
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 3 },
        },
        marketBenchmarksByArea: buildMarketBenchmarksByArea(),
        isStale: false,
        shoppingItems: DEFAULT_PARTIAL_SHOPPING,
      }
    }

    case 'paged': {
      // Two-page brochure with a bbox-backed offer on each page: exercises
      // campaign pager/tab bbox clearing and page-scoped highlights (#1247).
      const page1Offer = makeOffer({
        offerId: '01930000-0000-7000-8000-000000001090',
        productId: '01930000-0000-7000-8000-000000002090',
        product: {
          id: '01930000-0000-7000-8000-000000002090',
          name: 'Minyak Goreng Pouch',
          brand: 'Sania',
          sizeLabel: '2 L',
          packLabel: 'Pouch',
          variant: null,
          categorySlug: 'minyak-goreng',
          image: null,
        },
        evidence: [makeEvidence('a1', true, [0.08, 0.25, 0.92, 0.57], null, 1)],
      })
      const page2Offer = makeOffer({
        offerId: '01930000-0000-7000-8000-000000001091',
        productId: '01930000-0000-7000-8000-000000002091',
        product: {
          id: '01930000-0000-7000-8000-000000002091',
          name: 'Susu UHT Full Cream',
          brand: 'Ultra Milk',
          sizeLabel: '1 L',
          packLabel: 'Kotak',
          variant: 'Plain',
          categorySlug: 'susu-uht',
          image: null,
        },
        evidence: [makeEvidence('d4', true, [0.1, 0.2, 0.5, 0.6], null, 2)],
      })
      const pagedOffers = [page1Offer, page2Offer]
      return buildStandardSet({
        offers: pagedOffers,
        campaigns: [CAMPAIGN_CURRENT],
        campaignDetail: {
          status: 'current',
          campaign: CAMPAIGN_CURRENT,
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009010',
              ...makeEvidence('a1', true),
              pageNo: 1,
            },
            {
              pageId: '01930000-0000-7000-8000-000000009011',
              ...makeEvidence('d4', true),
              pageNo: 2,
            },
          ],
          offers: pagedOffers,
          pageOfferCount: pagedOffers.length,
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'current',
          product: page1Offer.product,
          currentOffers: [page1Offer],
          lastKnownValidUntilInclusive: page1Offer.validUntilInclusive,
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
      })
    }

    case 'tile-proof':
      // Owner refinement 2026-12-27: no packshot — the offer's brochure tile is
      // both the product-page hero and the Bukti Brosur image.
      return buildStandardSet({
        offers: [OFFER_TILE_ONLY],
        campaigns: [CAMPAIGN_CURRENT, CAMPAIGN_UPCOMING, CAMPAIGN_ENDED],
      })

    case 'partial-total':
    case 'offline':
    case 'error':
    case 'missing-cost':
    default:
      return buildStandardSet({
        offers: [OFFER_SANIA, OFFER_MEMBER_DUAL, OFFER_MULTI_BUY, OFFER_NO_REFERENCE],
        campaigns: [CAMPAIGN_CURRENT, CAMPAIGN_UPCOMING, CAMPAIGN_ENDED],
        shoppingItems: DEFAULT_PARTIAL_SHOPPING,
      })
  }
}
