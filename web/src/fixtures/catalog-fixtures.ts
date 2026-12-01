import type { JsonSuccessResponse } from '../lib/api-client'
import type { ShoppingSummaryInput } from '../lib/truth-formatters'
import type { FixtureKey } from './types'

export type PublicMetaDto = JsonSuccessResponse<'/api/v1/meta', 'get'>
export type PublicHomeDto = JsonSuccessResponse<'/api/v1/home', 'get'>
export type PublicOffersDto = JsonSuccessResponse<'/api/v1/offers', 'get'>
export type PublicOfferDto = PublicOffersDto['items'][number]
export type PublicCampaignsDto = JsonSuccessResponse<'/api/v1/campaigns', 'get'>
export type PublicCampaignSummaryDto = PublicCampaignsDto['items'][number]
export type PublicCampaignDetailDto = JsonSuccessResponse<'/api/v1/campaigns/{id}', 'get'>
export type PublicProductDetailDto = JsonSuccessResponse<'/api/v1/products/{id}', 'get'>

export const FIXTURE_REGION_JKT_ID = '01930000-0000-7000-8000-000000000101'
export const FIXTURE_REGION_SBY_ID = '01930000-0000-7000-8000-000000000102'
export const FIXTURE_RETAILER_ID = '01930000-0000-7000-8000-000000000201'
export const FIXTURE_STORE_JKT_ID = '01930000-0000-7000-8000-000000000301'
export const FIXTURE_STORE_SBY_ID = '01930000-0000-7000-8000-000000000302'
export const FIXTURE_CAMPAIGN_CURRENT_ID = '01930000-0000-7000-8000-000000000401'
export const FIXTURE_CAMPAIGN_UPCOMING_ID = '01930000-0000-7000-8000-000000000402'
export const FIXTURE_CAMPAIGN_ENDED_ID = '01930000-0000-7000-8000-000000000403'
export const FIXTURE_CAMPAIGN_SBY_ID = '01930000-0000-7000-8000-000000000404'
export const FIXTURE_CAMPAIGN_LONG_ID = '01930000-0000-7000-8000-000000000405'

const BATCH_ID = '01930000-0000-7000-8000-000000000501'
const AS_OF = '2026-12-01'
const NEXT_TRANSITION_AT = '2026-12-01T17:00:00.000Z'
const LAST_CHECKED_AT = '2026-12-01T02:15:00.000Z'
const STALE_CHECKED_AT = '2026-11-20T02:15:00.000Z'

const SAMPLE_SVG_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 440"><rect width="320" height="440" fill="#FAF6F0"/><rect x="16" y="16" width="288" height="72" rx="12" fill="#211C19"/><text x="32" y="58" fill="#FAF6F0" font-family="sans-serif" font-size="22" font-weight="700">Superindo Promo</text><rect x="24" y="112" width="272" height="140" rx="12" fill="#FFFFFF" stroke="#DFD3C3"/><text x="40" y="156" fill="#211C19" font-family="sans-serif" font-size="18" font-weight="700">Sania Minyak Goreng 2L</text><text x="40" y="206" fill="#980942" font-family="sans-serif" font-size="28" font-weight="800">Rp 34.900</text></svg>'
  )

function makeEvidence(shaSuffix: string, hasImage = true) {
  return {
    sha256Hex: shaSuffix.padStart(64, '0'),
    url: hasImage ? SAMPLE_SVG_DATA_URI : null,
    mimeType: 'image/svg+xml',
    sourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
    attribution: 'Superindo Indonesia',
  }
}

function makeOffer(
  overrides: Partial<PublicOfferDto> & { offerId: string; productId: string }
): PublicOfferDto {
  return {
    offerId: overrides.offerId,
    offerVersionId: overrides.offerVersionId ?? `${overrides.offerId.slice(0, 34)}01`,
    publishedByBatchId: overrides.publishedByBatchId ?? BATCH_ID,
    campaignId: overrides.campaignId ?? FIXTURE_CAMPAIGN_CURRENT_ID,
    campaignRevisionId: overrides.campaignRevisionId ?? FIXTURE_CAMPAIGN_CURRENT_ID,
    campaignTitle: overrides.campaignTitle ?? 'Katalog Mingguan Superindo',
    storeSourceId: overrides.storeSourceId ?? FIXTURE_STORE_JKT_ID,
    storeName: overrides.storeName ?? 'Superindo',
    retailerId: FIXTURE_RETAILER_ID,
    retailerSlug: 'superindo',
    retailerName: 'Superindo',
    product: overrides.product ?? {
      id: overrides.productId,
      name: 'Minyak Goreng Pouch',
      brand: 'Sania',
      sizeLabel: '2 L',
      packLabel: 'Pouch',
      variant: null,
      categorySlug: 'minyak-goreng',
    },
    validFrom: overrides.validFrom ?? '2026-11-28',
    validUntil: overrides.validUntil ?? '2026-12-05',
    validUntilInclusive: overrides.validUntilInclusive ?? '2026-12-04',
    memberRequired: overrides.memberRequired ?? false,
    multiBuyQuantity: overrides.multiBuyQuantity ?? null,
    multiBuyTotal: overrides.multiBuyTotal ?? null,
    quantityLimit: overrides.quantityLimit ?? null,
    referenceBasis:
      overrides.referenceBasis !== undefined ? overrides.referenceBasis : 'printed_original',
    referenceAmount: overrides.referenceAmount !== undefined ? overrides.referenceAmount : '48900',
    prices: overrides.prices ?? [{ basis: 'shelf', amount: '34900' }],
    regionIds: overrides.regionIds ?? [FIXTURE_REGION_JKT_ID],
    evidence: overrides.evidence ?? [makeEvidence('a1')],
    decidedAt: overrides.decidedAt ?? LAST_CHECKED_AT,
  }
}

export const OFFER_SANIA = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001001',
  productId: '01930000-0000-7000-8000-000000002001',
  quantityLimit: 2,
})

export const OFFER_NULL_CATEGORY = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001002',
  productId: '01930000-0000-7000-8000-000000002002',
  product: {
    id: '01930000-0000-7000-8000-000000002002',
    name: 'Tisu Wajah Lembut',
    brand: '365',
    sizeLabel: '200 sheets',
    packLabel: 'Pack',
    variant: '2 Ply',
    categorySlug: null,
  },
  prices: [{ basis: 'shelf', amount: '11900' }],
  referenceBasis: 'printed_original',
  referenceAmount: '15900',
})

export const OFFER_NO_REFERENCE = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001003',
  productId: '01930000-0000-7000-8000-000000002003',
  product: {
    id: '01930000-0000-7000-8000-000000002003',
    name: 'Beras Setra Ramos Premium',
    brand: 'Topi Koki',
    sizeLabel: '5 kg',
    packLabel: 'Sak',
    variant: null,
    categorySlug: 'beras-pokok',
  },
  prices: [{ basis: 'shelf', amount: '74500' }],
  referenceBasis: null,
  referenceAmount: null,
})

export const OFFER_MEMBER_DUAL = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001004',
  productId: '01930000-0000-7000-8000-000000002004',
  product: {
    id: '01930000-0000-7000-8000-000000002004',
    name: 'Susu UHT Full Cream',
    brand: 'Ultra Milk',
    sizeLabel: '1 L',
    packLabel: 'Kotak',
    variant: 'Plain',
    categorySlug: 'susu-olahan',
  },
  memberRequired: false,
  prices: [
    { basis: 'shelf', amount: '21900' },
    { basis: 'member', amount: '18900' },
  ],
  referenceBasis: 'printed_original',
  referenceAmount: '24500',
})

export const OFFER_MEMBER_ONLY = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001005',
  productId: '01930000-0000-7000-8000-000000002005',
  product: {
    id: '01930000-0000-7000-8000-000000002005',
    name: 'Keju Cheddar Olahan',
    brand: 'Kraft',
    sizeLabel: '165 g',
    packLabel: 'Box',
    variant: null,
    categorySlug: 'susu-olahan',
  },
  memberRequired: true,
  prices: [{ basis: 'member', amount: '29900' }],
  referenceBasis: 'printed_original',
  referenceAmount: '36900',
})

export const OFFER_MULTI_BUY = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001006',
  productId: '01930000-0000-7000-8000-000000002006',
  product: {
    id: '01930000-0000-7000-8000-000000002006',
    name: 'Mi Instan Goreng Special',
    brand: 'Indomie',
    sizeLabel: '5 × 85 g',
    packLabel: 'Multipack',
    variant: 'Goreng',
    categorySlug: 'mie-instan',
  },
  multiBuyQuantity: 2,
  multiBuyTotal: true,
  prices: [{ basis: 'shelf', amount: '30000' }],
  referenceBasis: null,
  referenceAmount: null,
})

export const OFFER_MISSING_IMAGE = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001007',
  productId: '01930000-0000-7000-8000-000000002007',
  product: {
    id: '01930000-0000-7000-8000-000000002007',
    name: 'Kecap Manis Refill',
    brand: 'Bango',
    sizeLabel: '520 ml',
    packLabel: 'Pouch',
    variant: null,
    categorySlug: 'bumbu-masak',
  },
  prices: [{ basis: 'shelf', amount: '22500' }],
  evidence: [makeEvidence('b7', false)],
})

export const OFFER_LONG = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001008',
  productId: '01930000-0000-7000-8000-000000002008',
  campaignId: FIXTURE_CAMPAIGN_LONG_ID,
  campaignRevisionId: FIXTURE_CAMPAIGN_LONG_ID,
  campaignTitle:
    'Katalog Promo Akhir Pekan Super Hemat Kebutuhan Harian Keluarga Nusantara Edisi Desember 2026',
  product: {
    id: '01930000-0000-7000-8000-000000002008',
    name: 'Deterjen Cair Konsentrat Penghilang Noda Membandel Ekstra Lembut Wangi Bunga Sakura',
    brand: 'Rinso Molto Anti Noda',
    sizeLabel: '1.65 L',
    packLabel: 'Pouch Besar Isi Ulang',
    variant: 'Perfume Essence Pink Rose & Jasmine',
    categorySlug: 'perawatan-rumah',
  },
  prices: [
    { basis: 'shelf', amount: '38900' },
    { basis: 'member', amount: '35500' },
  ],
  quantityLimit: 3,
  referenceBasis: 'printed_original',
  referenceAmount: '52900',
})

export const OFFER_SURABAYA = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001009',
  productId: '01930000-0000-7000-8000-000000002009',
  campaignId: FIXTURE_CAMPAIGN_SBY_ID,
  campaignRevisionId: FIXTURE_CAMPAIGN_SBY_ID,
  campaignTitle: 'Katalog Mingguan Jawa Timur',
  storeSourceId: FIXTURE_STORE_SBY_ID,
  storeName: 'Superindo Surabaya',
  product: {
    id: '01930000-0000-7000-8000-000000002009',
    name: 'Kopi Bubuk Kapal Api Special Mix',
    brand: 'Kapal Api',
    sizeLabel: '10 × 24 g',
    packLabel: 'Bag',
    variant: 'Special Mix',
    categorySlug: 'minuman',
  },
  prices: [{ basis: 'shelf', amount: '16500' }],
  regionIds: [FIXTURE_REGION_SBY_ID],
})

const CAMPAIGN_CURRENT: PublicCampaignSummaryDto = {
  campaignId: FIXTURE_CAMPAIGN_CURRENT_ID,
  campaignRevisionId: FIXTURE_CAMPAIGN_CURRENT_ID,
  storeSourceId: FIXTURE_STORE_JKT_ID,
  storeName: 'Superindo',
  retailerId: FIXTURE_RETAILER_ID,
  retailerSlug: 'superindo',
  retailerName: 'Superindo',
  sourceCampaignRef: 'superindo-weekly-2026-w48',
  title: 'Katalog Mingguan Superindo',
  validFrom: '2026-11-28',
  validUntil: '2026-12-05',
  validUntilInclusive: '2026-12-04',
  status: 'current',
  pageCount: 2,
  verifiedOfferCount: 4,
  coverEvidence: makeEvidence('c1', true),
  createdAt: LAST_CHECKED_AT,
}

const CAMPAIGN_UPCOMING: PublicCampaignSummaryDto = {
  ...CAMPAIGN_CURRENT,
  campaignId: FIXTURE_CAMPAIGN_UPCOMING_ID,
  campaignRevisionId: FIXTURE_CAMPAIGN_UPCOMING_ID,
  sourceCampaignRef: 'superindo-weekly-2026-w50',
  title: 'Promo Akhir Tahun Superindo (Segera Berlaku)',
  validFrom: '2026-12-10',
  validUntil: '2026-12-17',
  validUntilInclusive: '2026-12-16',
  status: 'upcoming',
  verifiedOfferCount: 0,
}

const CAMPAIGN_ENDED: PublicCampaignSummaryDto = {
  ...CAMPAIGN_CURRENT,
  campaignId: FIXTURE_CAMPAIGN_ENDED_ID,
  campaignRevisionId: FIXTURE_CAMPAIGN_ENDED_ID,
  sourceCampaignRef: 'superindo-weekly-2026-w47',
  title: 'Katalog Superindo Periode Lalu',
  validFrom: '2026-11-21',
  validUntil: '2026-11-29',
  validUntilInclusive: '2026-11-28',
  status: 'ended',
  verifiedOfferCount: 0,
}

const CAMPAIGN_SBY: PublicCampaignSummaryDto = {
  ...CAMPAIGN_CURRENT,
  campaignId: FIXTURE_CAMPAIGN_SBY_ID,
  campaignRevisionId: FIXTURE_CAMPAIGN_SBY_ID,
  storeSourceId: FIXTURE_STORE_SBY_ID,
  storeName: 'Superindo Surabaya',
  sourceCampaignRef: 'superindo-jatim-2026-w48',
  title: 'Katalog Mingguan Jawa Timur',
  verifiedOfferCount: 1,
}

export interface CatalogFixtureSet {
  meta: PublicMetaDto
  homeByRegion: Record<string, PublicHomeDto>
  offersByRegion: Record<string, PublicOffersDto>
  campaigns: PublicCampaignsDto
  campaignDetail: PublicCampaignDetailDto
  productDetail: PublicProductDetailDto
  isStale: boolean
  shoppingItems: ShoppingSummaryInput[]
}

function buildMeta(twoRegion: boolean, lastCheckedAt: string | null): PublicMetaDto {
  const regions = twoRegion
    ? [
        { id: FIXTURE_REGION_JKT_ID, code: 'jkt-plm', name: 'Jabodetabek-Palembang' },
        { id: FIXTURE_REGION_SBY_ID, code: 'sby-jatim', name: 'Surabaya-Jawa Timur' },
      ]
    : [{ id: FIXTURE_REGION_JKT_ID, code: 'jkt-plm', name: 'Jabodetabek-Palembang' }]

  const storeSources = twoRegion
    ? [
        {
          id: FIXTURE_STORE_JKT_ID,
          regionId: FIXTURE_REGION_JKT_ID,
          storeCode: 'superindo-jkt',
          name: 'Superindo',
          lastCheckedAt,
        },
        {
          id: FIXTURE_STORE_SBY_ID,
          regionId: FIXTURE_REGION_SBY_ID,
          storeCode: 'superindo-sby',
          name: 'Superindo Surabaya',
          lastCheckedAt,
        },
      ]
    : [
        {
          id: FIXTURE_STORE_JKT_ID,
          regionId: FIXTURE_REGION_JKT_ID,
          storeCode: 'superindo-jkt',
          name: 'Superindo',
          lastCheckedAt,
        },
      ]

  return {
    asOf: AS_OF,
    nextTransitionAt: NEXT_TRANSITION_AT,
    enabledPublicStoreCount: storeSources.length,
    retailers: [
      {
        id: FIXTURE_RETAILER_ID,
        slug: 'superindo',
        name: 'Superindo',
        regions,
        storeSources,
      },
    ],
  }
}

function buildHome(
  offers: PublicOfferDto[],
  campaigns: PublicCampaignSummaryDto[],
  opts: {
    regionId?: string | null
    regionName?: string | null
    enabledPublicStoreCount?: number
    lastCheckedAt?: string | null
  } = {}
): PublicHomeDto {
  return {
    scope: {
      regionId: opts.regionId ?? FIXTURE_REGION_JKT_ID,
      regionName: opts.regionName ?? 'Jabodetabek-Palembang',
      enabledPublicStoreCount: opts.enabledPublicStoreCount ?? 1,
      asOf: AS_OF,
      nextTransitionAt: NEXT_TRANSITION_AT,
      lastCheckedAt: opts.lastCheckedAt !== undefined ? opts.lastCheckedAt : LAST_CHECKED_AT,
      verifiedOfferCount: offers.length,
    },
    endingSoon: offers.slice(0, 6),
    newlyApproved: offers.slice(0, 6),
    campaigns,
  }
}

function buildOffersDto(
  items: PublicOfferDto[],
  lastCheckedAt: string | null = LAST_CHECKED_AT,
  enabledPublicStoreCount = 1
): PublicOffersDto {
  return {
    items,
    pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
    meta: {
      asOf: AS_OF,
      nextTransitionAt: NEXT_TRANSITION_AT,
      totalVerifiedInScope: items.length,
      lastCheckedAt,
      enabledPublicStoreCount,
    },
  }
}

const DEFAULT_PARTIAL_SHOPPING: ShoppingSummaryInput[] = [
  {
    id: 'shop-1',
    name: 'Sania Minyak Goreng Pouch 2 L',
    kind: 'offer',
    quantity: 1,
    unitLabel: 'pcs',
    status: 'current',
    shelfAmount: '34900',
    memberAmount: null,
    memberRequired: false,
    multiBuyQuantity: null,
    multiBuyTotal: null,
    quantityLimit: 2,
  },
  {
    id: 'shop-2',
    name: 'Ultra Milk Full Cream 1 L',
    kind: 'offer',
    quantity: 2,
    unitLabel: 'pcs',
    status: 'current',
    shelfAmount: '21900',
    memberAmount: '18900',
    memberRequired: false,
    multiBuyQuantity: null,
    multiBuyTotal: null,
    quantityLimit: null,
  },
  {
    id: 'shop-3',
    name: 'Garam Meja Halus',
    kind: 'custom',
    quantity: 1,
    unitLabel: 'pcs',
    status: 'current',
    shelfAmount: null,
    memberAmount: null,
    memberRequired: false,
    multiBuyQuantity: null,
    multiBuyTotal: null,
    quantityLimit: null,
  },
  {
    id: 'shop-4',
    name: 'Susu Bubuk Periode Lalu',
    kind: 'offer',
    quantity: 1,
    unitLabel: 'pcs',
    status: 'expired',
    shelfAmount: '45000',
    memberAmount: null,
    memberRequired: false,
    multiBuyQuantity: null,
    multiBuyTotal: null,
    quantityLimit: null,
  },
]

export function getCatalogFixture(key: FixtureKey): CatalogFixtureSet {
  switch (key) {
    case 'empty':
      return {
        meta: buildMeta(false, null),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome([], [], { lastCheckedAt: null }),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto([], null, 1),
        },
        campaigns: {
          items: [],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'ended',
          campaign: CAMPAIGN_ENDED,
          pages: [],
          offers: [],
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
        isStale: false,
        shoppingItems: [],
      }

    case 'one':
      return {
        meta: buildMeta(false, LAST_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome(
            [OFFER_SANIA],
            [{ ...CAMPAIGN_CURRENT, verifiedOfferCount: 1 }]
          ),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto([OFFER_SANIA]),
        },
        campaigns: {
          items: [{ ...CAMPAIGN_CURRENT, verifiedOfferCount: 1 }],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'current',
          campaign: { ...CAMPAIGN_CURRENT, verifiedOfferCount: 1 },
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009001',
              pageNo: 1,
              ...makeEvidence('c1', true),
            },
          ],
          offers: [OFFER_SANIA],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'current',
          product: OFFER_SANIA.product,
          currentOffers: [OFFER_SANIA],
          lastKnownValidUntilInclusive: OFFER_SANIA.validUntilInclusive,
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        isStale: false,
        shoppingItems: [DEFAULT_PARTIAL_SHOPPING[0]],
      }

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
      return {
        meta: buildMeta(false, LAST_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome(longOffers, [
            { ...CAMPAIGN_CURRENT, title: OFFER_LONG.campaignTitle, verifiedOfferCount: 12 },
          ]),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto(longOffers),
        },
        campaigns: {
          items: [{ ...CAMPAIGN_CURRENT, title: OFFER_LONG.campaignTitle, verifiedOfferCount: 12 }],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'current',
          campaign: {
            ...CAMPAIGN_CURRENT,
            title: OFFER_LONG.campaignTitle,
            verifiedOfferCount: 12,
          },
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009001',
              pageNo: 1,
              ...makeEvidence('c1', true),
            },
          ],
          offers: longOffers,
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'current',
          product: OFFER_LONG.product,
          currentOffers: [OFFER_LONG],
          lastKnownValidUntilInclusive: OFFER_LONG.validUntilInclusive,
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        isStale: false,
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
      }
    }

    case 'missing-image':
      return {
        meta: buildMeta(false, LAST_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome(
            [OFFER_MISSING_IMAGE],
            [{ ...CAMPAIGN_CURRENT, coverEvidence: null, verifiedOfferCount: 1 }]
          ),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto([OFFER_MISSING_IMAGE]),
        },
        campaigns: {
          items: [{ ...CAMPAIGN_CURRENT, coverEvidence: null, verifiedOfferCount: 1 }],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'current',
          campaign: { ...CAMPAIGN_CURRENT, coverEvidence: null, verifiedOfferCount: 1 },
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009002',
              pageNo: 1,
              ...makeEvidence('b7', false),
            },
          ],
          offers: [OFFER_MISSING_IMAGE],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'current',
          product: OFFER_MISSING_IMAGE.product,
          currentOffers: [OFFER_MISSING_IMAGE],
          lastKnownValidUntilInclusive: OFFER_MISSING_IMAGE.validUntilInclusive,
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        isStale: false,
        shoppingItems: DEFAULT_PARTIAL_SHOPPING.slice(0, 1),
      }

    case 'null-category':
      return {
        meta: buildMeta(false, LAST_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome(
            [OFFER_NULL_CATEGORY, OFFER_SANIA],
            [CAMPAIGN_CURRENT]
          ),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto([OFFER_NULL_CATEGORY, OFFER_SANIA]),
        },
        campaigns: {
          items: [CAMPAIGN_CURRENT],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'current',
          campaign: CAMPAIGN_CURRENT,
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009001',
              pageNo: 1,
              ...makeEvidence('c1', true),
            },
          ],
          offers: [OFFER_NULL_CATEGORY, OFFER_SANIA],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'current',
          product: OFFER_NULL_CATEGORY.product,
          currentOffers: [OFFER_NULL_CATEGORY],
          lastKnownValidUntilInclusive: OFFER_NULL_CATEGORY.validUntilInclusive,
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        isStale: false,
        shoppingItems: DEFAULT_PARTIAL_SHOPPING.slice(0, 2),
      }

    case 'no-reference':
      return {
        meta: buildMeta(false, LAST_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome([OFFER_NO_REFERENCE], [CAMPAIGN_CURRENT]),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto([OFFER_NO_REFERENCE]),
        },
        campaigns: {
          items: [CAMPAIGN_CURRENT],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'current',
          campaign: CAMPAIGN_CURRENT,
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009001',
              pageNo: 1,
              ...makeEvidence('c1', true),
            },
          ],
          offers: [OFFER_NO_REFERENCE],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'current',
          product: OFFER_NO_REFERENCE.product,
          currentOffers: [OFFER_NO_REFERENCE],
          lastKnownValidUntilInclusive: OFFER_NO_REFERENCE.validUntilInclusive,
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        isStale: false,
        shoppingItems: DEFAULT_PARTIAL_SHOPPING.slice(0, 1),
      }

    case 'member':
      return {
        meta: buildMeta(false, LAST_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome(
            [OFFER_MEMBER_DUAL, OFFER_MEMBER_ONLY],
            [CAMPAIGN_CURRENT]
          ),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto([OFFER_MEMBER_DUAL, OFFER_MEMBER_ONLY]),
        },
        campaigns: {
          items: [CAMPAIGN_CURRENT],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'current',
          campaign: CAMPAIGN_CURRENT,
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009001',
              pageNo: 1,
              ...makeEvidence('c1', true),
            },
          ],
          offers: [OFFER_MEMBER_DUAL, OFFER_MEMBER_ONLY],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'current',
          product: OFFER_MEMBER_DUAL.product,
          currentOffers: [OFFER_MEMBER_DUAL],
          lastKnownValidUntilInclusive: OFFER_MEMBER_DUAL.validUntilInclusive,
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        isStale: false,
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
      }

    case 'multi-buy':
      return {
        meta: buildMeta(false, LAST_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome([OFFER_MULTI_BUY], [CAMPAIGN_CURRENT]),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto([OFFER_MULTI_BUY]),
        },
        campaigns: {
          items: [CAMPAIGN_CURRENT],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'current',
          campaign: CAMPAIGN_CURRENT,
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009001',
              pageNo: 1,
              ...makeEvidence('c1', true),
            },
          ],
          offers: [OFFER_MULTI_BUY],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'current',
          product: OFFER_MULTI_BUY.product,
          currentOffers: [OFFER_MULTI_BUY],
          lastKnownValidUntilInclusive: OFFER_MULTI_BUY.validUntilInclusive,
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        isStale: false,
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
      }

    case 'quantity-cap':
      return {
        meta: buildMeta(false, LAST_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome([OFFER_SANIA], [CAMPAIGN_CURRENT]),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto([OFFER_SANIA]),
        },
        campaigns: {
          items: [CAMPAIGN_CURRENT],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'current',
          campaign: CAMPAIGN_CURRENT,
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009001',
              pageNo: 1,
              ...makeEvidence('c1', true),
            },
          ],
          offers: [OFFER_SANIA],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'current',
          product: OFFER_SANIA.product,
          currentOffers: [OFFER_SANIA],
          lastKnownValidUntilInclusive: OFFER_SANIA.validUntilInclusive,
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        isStale: false,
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
      }

    case 'upcoming':
      return {
        meta: buildMeta(false, LAST_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome([], []),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto([]),
        },
        campaigns: {
          items: [CAMPAIGN_UPCOMING],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'upcoming',
          campaign: CAMPAIGN_UPCOMING,
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009003',
              pageNo: 1,
              ...makeEvidence('c2', true),
            },
          ],
          offers: [],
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
        isStale: false,
        shoppingItems: [],
      }

    case 'expired':
      return {
        meta: buildMeta(false, LAST_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome([], []),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto([]),
        },
        campaigns: {
          items: [CAMPAIGN_ENDED],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'ended',
          campaign: CAMPAIGN_ENDED,
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009004',
              pageNo: 1,
              ...makeEvidence('c3', true),
            },
          ],
          offers: [],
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
        isStale: false,
        shoppingItems: [DEFAULT_PARTIAL_SHOPPING[3]],
      }

    case 'stale':
      return {
        meta: buildMeta(false, STALE_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome([], [], { lastCheckedAt: STALE_CHECKED_AT }),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto([], STALE_CHECKED_AT, 1),
        },
        campaigns: {
          items: [{ ...CAMPAIGN_ENDED, createdAt: STALE_CHECKED_AT }],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'ended',
          campaign: { ...CAMPAIGN_ENDED, createdAt: STALE_CHECKED_AT },
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009005',
              pageNo: 1,
              ...makeEvidence('c4', true),
            },
          ],
          offers: [],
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
        isStale: true,
        shoppingItems: [
          {
            ...DEFAULT_PARTIAL_SHOPPING[3],
            id: 'stale-1',
            status: 'stale',
          },
        ],
      }

    case 'two-region':
      return {
        meta: buildMeta(true, LAST_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome([OFFER_SANIA, OFFER_MEMBER_DUAL], [CAMPAIGN_CURRENT], {
            regionId: FIXTURE_REGION_JKT_ID,
            regionName: 'Jabodetabek-Palembang',
            enabledPublicStoreCount: 2,
          }),
          [FIXTURE_REGION_SBY_ID]: buildHome([OFFER_SURABAYA], [CAMPAIGN_SBY], {
            regionId: FIXTURE_REGION_SBY_ID,
            regionName: 'Surabaya-Jawa Timur',
            enabledPublicStoreCount: 2,
          }),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto(
            [OFFER_SANIA, OFFER_MEMBER_DUAL],
            LAST_CHECKED_AT,
            2
          ),
          [FIXTURE_REGION_SBY_ID]: buildOffersDto([OFFER_SURABAYA], LAST_CHECKED_AT, 2),
        },
        campaigns: {
          items: [CAMPAIGN_CURRENT, CAMPAIGN_SBY],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'current',
          campaign: CAMPAIGN_CURRENT,
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009001',
              pageNo: 1,
              ...makeEvidence('c1', true),
            },
          ],
          offers: [OFFER_SANIA, OFFER_MEMBER_DUAL],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'current',
          product: OFFER_SANIA.product,
          currentOffers: [OFFER_SANIA],
          lastKnownValidUntilInclusive: OFFER_SANIA.validUntilInclusive,
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 2 },
        },
        isStale: false,
        shoppingItems: DEFAULT_PARTIAL_SHOPPING,
      }

    case 'partial-total':
    case 'offline':
    case 'error':
    case 'missing-cost':
    default:
      return {
        meta: buildMeta(false, LAST_CHECKED_AT),
        homeByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildHome(
            [OFFER_SANIA, OFFER_MEMBER_DUAL, OFFER_MULTI_BUY, OFFER_NO_REFERENCE],
            [CAMPAIGN_CURRENT, CAMPAIGN_UPCOMING, CAMPAIGN_ENDED]
          ),
        },
        offersByRegion: {
          [FIXTURE_REGION_JKT_ID]: buildOffersDto([
            OFFER_SANIA,
            OFFER_MEMBER_DUAL,
            OFFER_MULTI_BUY,
            OFFER_NO_REFERENCE,
          ]),
        },
        campaigns: {
          items: [CAMPAIGN_CURRENT, CAMPAIGN_UPCOMING, CAMPAIGN_ENDED],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        campaignDetail: {
          status: 'current',
          campaign: CAMPAIGN_CURRENT,
          pages: [
            {
              pageId: '01930000-0000-7000-8000-000000009001',
              pageNo: 1,
              ...makeEvidence('c1', true),
            },
          ],
          offers: [OFFER_SANIA, OFFER_MEMBER_DUAL, OFFER_MULTI_BUY, OFFER_NO_REFERENCE],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
        },
        productDetail: {
          status: 'current',
          product: OFFER_SANIA.product,
          currentOffers: [OFFER_SANIA],
          lastKnownValidUntilInclusive: OFFER_SANIA.validUntilInclusive,
          meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT, enabledPublicStoreCount: 1 },
        },
        isStale: false,
        shoppingItems: DEFAULT_PARTIAL_SHOPPING,
      }
  }
}
