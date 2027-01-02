import type { JsonSuccessResponse } from '../lib/api-client'
import type { ShoppingSummaryInput } from '../lib/shopping-summary'
import { computeOfferDiscountPercent } from '../lib/truth-formatters'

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
export const FIXTURE_RETAILER_INDO_ID = '01930000-0000-7000-8000-000000000202'
export const FIXTURE_STORE_JKT_ID = '01930000-0000-7000-8000-000000000301'
export const FIXTURE_STORE_SBY_ID = '01930000-0000-7000-8000-000000000302'
export const FIXTURE_STORE_JKT2_ID = '01930000-0000-7000-8000-000000000303'
export const FIXTURE_CAMPAIGN_CURRENT_ID = '01930000-0000-7000-8000-000000000401'
export const FIXTURE_CAMPAIGN_UPCOMING_ID = '01930000-0000-7000-8000-000000000402'
export const FIXTURE_CAMPAIGN_ENDED_ID = '01930000-0000-7000-8000-000000000403'
export const FIXTURE_CAMPAIGN_SBY_ID = '01930000-0000-7000-8000-000000000404'
export const FIXTURE_CAMPAIGN_LONG_ID = '01930000-0000-7000-8000-000000000405'

export const BATCH_ID = '01930000-0000-7000-8000-000000000501'
export const AS_OF = '2026-12-01'
export const NEXT_TRANSITION_AT = '2026-12-01T17:00:00.000Z'
export const LAST_CHECKED_AT = '2026-12-01T02:15:00.000Z'
export const STALE_CHECKED_AT = '2026-11-20T02:15:00.000Z'

const SAMPLE_SVG_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 440"><rect width="320" height="440" fill="#FAF6F0"/><rect x="16" y="16" width="288" height="72" rx="12" fill="#211C19"/><text x="32" y="58" fill="#FAF6F0" font-family="sans-serif" font-size="22" font-weight="700">Superindo Promo</text><rect x="24" y="112" width="272" height="140" rx="12" fill="#FFFFFF" stroke="#DFD3C3"/><text x="40" y="156" fill="#211C19" font-family="sans-serif" font-size="18" font-weight="700">Sania Minyak Goreng 2L</text><text x="40" y="206" fill="#980942" font-family="sans-serif" font-size="28" font-weight="800">Rp 34.900</text></svg>'
  )

export function makeSampleTileDataUri(label: string): string {
  return (
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><rect width="160" height="120" fill="#FFF9F2"/><rect x="8" y="8" width="144" height="104" rx="10" fill="#FDE7B0" stroke="#CDA24A"/><text x="80" y="66" text-anchor="middle" fill="#211C19" font-family="sans-serif" font-size="14" font-weight="700">${label}</text></svg>`
    )
  )
}

const SAMPLE_ILLUSTRATIVE_SVG_DATA_URI = makeSampleTileDataUri('Ilustrasi')

export function makeEvidence(
  shaSuffix: string,
  hasImage = true,
  bbox: [number, number, number, number] | null = null,
  tileUrl: string | null = null,
  pageNo: number | null = null
) {
  return {
    sha256Hex: shaSuffix.padStart(64, '0'),
    url: hasImage ? SAMPLE_SVG_DATA_URI : null,
    mimeType: 'image/svg+xml',
    sourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
    attribution: 'Superindo Indonesia',
    bbox,
    tileUrl,
    pageNo,
  }
}

export function makeOffer(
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
      image: null,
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
    pwpMinSpendIdr: overrides.pwpMinSpendIdr ?? null,
    prices: overrides.prices ?? [{ basis: 'shelf', amount: '34900' }],
    regionIds: overrides.regionIds ?? [FIXTURE_REGION_JKT_ID],
    evidence: overrides.evidence ?? [makeEvidence('a1', true, null, null, 1)],
    decidedAt: overrides.decidedAt ?? LAST_CHECKED_AT,
  }
}

export const OFFER_SANIA = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001001',
  productId: '01930000-0000-7000-8000-000000002001',
  quantityLimit: 2,
})

/**
 * A published offer of the ended campaign. The public contract keeps offers
 * readable for ended campaigns (only withdrawn ones are skipped), so the
 * fixture's ended brochure carries its product list like the real API does.
 * Same product as OFFER_SANIA: its product page is the expired-archive view.
 */
export const OFFER_ENDED_CAMPAIGN = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001021',
  productId: '01930000-0000-7000-8000-000000002001',
  product: OFFER_SANIA.product,
  campaignId: FIXTURE_CAMPAIGN_ENDED_ID,
  campaignRevisionId: FIXTURE_CAMPAIGN_ENDED_ID,
  campaignTitle: 'Katalog Superindo Periode Lalu',
  validFrom: '2026-11-21',
  validUntil: '2026-11-29',
  validUntilInclusive: '2026-11-28',
  evidence: [
    makeEvidence('c3', true, [0.1, 0.25, 0.85, 0.55], makeSampleTileDataUri('C3 tile'), 1),
  ],
})

/** PWP preview fixture: 94.900 promo price gated by 120.000 minimum spend (Maks 14). */
export const OFFER_PWP = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001020',
  productId: '01930000-0000-7000-8000-000000002020',
  product: {
    id: '01930000-0000-7000-8000-000000002020',
    name: 'head shoulders shampoo anti dandruff pump cool menthol',
    brand: 'head & shoulders',
    sizeLabel: '680ML',
    packLabel: 'btl',
    variant: null,
    categorySlug: 'alat-mandi',
    image: null,
  },
  prices: [{ basis: 'shelf', amount: '94900' }],
  referenceAmount: '138790',
  quantityLimit: 14,
  pwpMinSpendIdr: 120000,
  evidence: [makeEvidence('a3')],
})

/** Preview twin: the same Sania pouch at a second supermarket with a lower shelf price. */
export const OFFER_SANIA_INDOMARET = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001010',
  productId: '01930000-0000-7000-8000-000000002001',
  storeSourceId: FIXTURE_STORE_JKT2_ID,
  storeName: 'Indomaret',
  retailerId: FIXTURE_RETAILER_INDO_ID,
  retailerSlug: 'indomaret',
  retailerName: 'Indomaret',
  campaignTitle: 'Katalog Mingguan Indomaret',
  prices: [{ basis: 'shelf', amount: '33900' }],
  referenceAmount: '45900',
  quantityLimit: 2,
  evidence: [makeEvidence('a2')],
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
    image: null,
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
    categorySlug: 'beras',
    image: null,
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
    categorySlug: 'susu-uht',
    image: null,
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
    categorySlug: 'keju-yogurt',
    image: null,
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
    categorySlug: 'mi-instan-pasta',
    image: null,
  },
  multiBuyQuantity: 2,
  multiBuyTotal: true,
  prices: [{ basis: 'shelf', amount: '30000' }],
  referenceBasis: null,
  referenceAmount: null,
})

export const OFFER_BUNDLE_MEMBER_ONLY = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001008',
  productId: '01930000-0000-7000-8000-000000002008',
  product: {
    id: '01930000-0000-7000-8000-000000002008',
    name: 'Tepung Terigu Serbaguna',
    brand: 'Segitiga Biru',
    sizeLabel: '1 kg',
    packLabel: 'Kantong',
    variant: null,
    categorySlug: 'tepung',
    image: null,
  },
  memberRequired: true,
  multiBuyQuantity: 2,
  multiBuyTotal: true,
  quantityLimit: 4,
  prices: [{ basis: 'member', amount: '36990' }],
  referenceBasis: 'printed_original',
  referenceAmount: '44990',
})

export const OFFER_BUNDLE_LARGE = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001009',
  productId: '01930000-0000-7000-8000-000000002009',
  product: {
    id: '01930000-0000-7000-8000-000000002009',
    name: 'Beras Pandan Wangi Premium',
    brand: 'Gajah',
    sizeLabel: '5 kg',
    packLabel: 'Karung',
    variant: null,
    categorySlug: 'beras',
    image: null,
  },
  multiBuyQuantity: 3,
  multiBuyTotal: true,
  prices: [{ basis: 'shelf', amount: '2999997' }],
  referenceBasis: null,
  referenceAmount: null,
})

export const OFFER_BUNDLE_UNREACHABLE = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001010',
  productId: '01930000-0000-7000-8000-000000002010',
  product: {
    id: '01930000-0000-7000-8000-000000002010',
    name: 'Mi Instan Kuah Spesial',
    brand: 'Indomie',
    sizeLabel: '5 × 75 g',
    packLabel: 'Multipack',
    variant: 'Kuah',
    categorySlug: 'mi-instan-pasta',
    image: null,
  },
  multiBuyQuantity: 5,
  multiBuyTotal: true,
  quantityLimit: 4,
  prices: [{ basis: 'shelf', amount: '15000' }],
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
    categorySlug: 'saus-kecap',
    image: null,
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
    categorySlug: 'cuci-baju',
    image: null,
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
    categorySlug: 'teh-kopi',
    image: null,
  },
  prices: [{ basis: 'shelf', amount: '16500' }],
  regionIds: [FIXTURE_REGION_SBY_ID],
})

export const OFFER_EXACT_PACKSHOT_WITH_BBOX = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001011',
  productId: '01930000-0000-7000-8000-000000002011',
  product: {
    id: '01930000-0000-7000-8000-000000002011',
    name: 'Minyak Goreng Pouch',
    brand: 'Sania',
    sizeLabel: '2 L',
    packLabel: 'Pouch',
    variant: null,
    categorySlug: 'minyak-goreng',
    image: {
      sha256Hex: 'd2'.padStart(64, '0'),
      url: '/demo/products/sania-minyak-goreng-2l.webp',
      mimeType: 'image/webp',
      attribution: 'Open Food Facts',
      kind: 'exact_packshot',
    },
  },
  evidence: [
    makeEvidence('a1', true, [0.08, 0.25, 0.92, 0.57], makeSampleTileDataUri('A1 tile'), 1),
  ],
})

export const OFFER_ILLUSTRATIVE_WITH_BBOX = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001012',
  productId: '01930000-0000-7000-8000-000000002012',
  product: {
    id: '01930000-0000-7000-8000-000000002012',
    name: 'Ikan Fillet Pangasius/Dori',
    brand: null,
    sizeLabel: null,
    packLabel: 'Pcs',
    variant: null,
    categorySlug: 'ikan-seafood',
    image: {
      sha256Hex: 'd3'.padStart(64, '0'),
      url: SAMPLE_ILLUSTRATIVE_SVG_DATA_URI,
      mimeType: 'image/svg+xml',
      attribution: 'Ilustrasi stok',
      kind: 'illustrative_placeholder',
    },
  },
  prices: [{ basis: 'member', amount: '12500' }],
  memberRequired: true,
  evidence: [makeEvidence('a2', true, [0.1, 0.2, 0.5, 0.6])],
})

/** No packshot and no illustrative image: the first evidence entry with tileUrl wins. */
export const OFFER_TILE_ONLY = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001013',
  productId: '01930000-0000-7000-8000-000000002013',
  product: {
    id: '01930000-0000-7000-8000-000000002013',
    name: 'Tepung Terigu Serbaguna',
    brand: 'Segitiga Biru',
    sizeLabel: '1 kg',
    packLabel: 'Kantong',
    variant: null,
    categorySlug: 'tepung',
    image: null,
  },
  prices: [{ basis: 'shelf', amount: '12500' }],
  referenceBasis: 'printed_original',
  referenceAmount: '15000',
  evidence: [
    makeEvidence('t0', true, null),
    makeEvidence('t1', true, [0.1, 0.2, 0.6, 0.7], makeSampleTileDataUri('T1 tile')),
  ],
})

/** Both an evidence tile and an illustrative image: the evidence tile wins. */
export const OFFER_TILE_WITH_ILLUSTRATIVE = makeOffer({
  offerId: '01930000-0000-7000-8000-000000001014',
  productId: '01930000-0000-7000-8000-000000002014',
  product: {
    id: '01930000-0000-7000-8000-000000002014',
    name: 'Mie Telur Kering',
    brand: null,
    sizeLabel: '200 g',
    packLabel: 'Bungkus',
    variant: null,
    categorySlug: 'mi-instan-pasta',
    image: {
      sha256Hex: 'd4'.padStart(64, '0'),
      url: SAMPLE_ILLUSTRATIVE_SVG_DATA_URI,
      mimeType: 'image/svg+xml',
      attribution: 'Ilustrasi stok',
      kind: 'illustrative_placeholder',
    },
  },
  prices: [{ basis: 'shelf', amount: '8500' }],
  referenceBasis: 'printed_original',
  referenceAmount: '11000',
  evidence: [makeEvidence('t2', true, [0.15, 0.2, 0.65, 0.75], makeSampleTileDataUri('T2 tile'))],
})

export const CAMPAIGN_CURRENT: PublicCampaignSummaryDto = {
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

export const CAMPAIGN_UPCOMING: PublicCampaignSummaryDto = {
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

export const CAMPAIGN_ENDED: PublicCampaignSummaryDto = {
  ...CAMPAIGN_CURRENT,
  campaignId: FIXTURE_CAMPAIGN_ENDED_ID,
  campaignRevisionId: FIXTURE_CAMPAIGN_ENDED_ID,
  sourceCampaignRef: 'superindo-weekly-2026-w47',
  title: 'Katalog Superindo Periode Lalu',
  validFrom: '2026-11-21',
  validUntil: '2026-11-29',
  validUntilInclusive: '2026-11-28',
  status: 'ended',
  // Non-current campaigns count every non-withdrawn published offer (server contract).
  verifiedOfferCount: 1,
}

export const CAMPAIGN_SBY: PublicCampaignSummaryDto = {
  ...CAMPAIGN_CURRENT,
  campaignId: FIXTURE_CAMPAIGN_SBY_ID,
  campaignRevisionId: FIXTURE_CAMPAIGN_SBY_ID,
  storeSourceId: FIXTURE_STORE_SBY_ID,
  storeName: 'Superindo Surabaya',
  sourceCampaignRef: 'superindo-jatim-2026-w48',
  title: 'Katalog Mingguan Jawa Timur',
  verifiedOfferCount: 1,
}

export function buildMeta(twoRegion: boolean, lastCheckedAt: string | null): PublicMetaDto {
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
        {
          id: FIXTURE_STORE_JKT2_ID,
          regionId: FIXTURE_REGION_JKT_ID,
          storeCode: 'indomaret-jkt',
          name: 'Indomaret',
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
    // The widest validity window across the fixture offers.
    promoRange: { from: '2026-11-21', to: '2026-12-16' },
    retailers: [
      {
        id: FIXTURE_RETAILER_ID,
        slug: 'superindo',
        name: 'Superindo',
        regions,
        storeSources: storeSources.filter((store) => store.id !== FIXTURE_STORE_JKT2_ID),
      },
      {
        id: FIXTURE_RETAILER_INDO_ID,
        slug: 'indomaret',
        name: 'Indomaret',
        regions,
        storeSources: storeSources.filter((store) => store.id === FIXTURE_STORE_JKT2_ID),
      },
    ],
  }
}

export function buildHome(
  offers: PublicOfferDto[],
  campaigns: PublicCampaignSummaryDto[],
  opts: {
    regionId?: string | null
    regionName?: string | null
    enabledPublicStoreCount?: number
    lastCheckedAt?: string | null
    productCount?: number
  } = {}
): PublicHomeDto {
  // The fixture mirrors the server contract: topDiscount is composed from
  // every offer by the card's discount rule (top 6), newlyApproved excludes
  // those offer ids so no offer shows twice on Home, and validUntil is the
  // latest inclusive end in scope.
  interface ScoredEntry {
    offer: PublicOfferDto
    percent: number
    saving: number
  }
  const rail = offers
    .map((offer) => {
      const price =
        offer.prices.find((p) => p.basis === 'shelf')?.amount ??
        offer.prices.find((p) => p.basis === 'member')?.amount ??
        null
      const reference = offer.referenceBasis ? offer.referenceAmount : null
      const percent = price && reference ? computeOfferDiscountPercent(price, reference) : null
      return { offer, percent, saving: percent !== null ? Number(reference) - Number(price) : 0 }
    })
    .filter((entry): entry is ScoredEntry => entry.percent !== null)
    .sort(
      (a, b) =>
        b.percent - a.percent ||
        b.saving - a.saving ||
        a.offer.offerId.localeCompare(b.offer.offerId)
    )
    .slice(0, 6)
    .map((entry) => entry.offer)
  const railIds = new Set(rail.map((offer) => offer.offerId))
  const validUntil = offers.reduce<string | null>(
    (max, offer) =>
      max === null || offer.validUntilInclusive > max ? offer.validUntilInclusive : max,
    null
  )
  return {
    scope: {
      regionId: opts.regionId ?? FIXTURE_REGION_JKT_ID,
      regionName: opts.regionName ?? 'Jabodetabek-Palembang',
      enabledPublicStoreCount: opts.enabledPublicStoreCount ?? 1,
      asOf: AS_OF,
      nextTransitionAt: NEXT_TRANSITION_AT,
      lastCheckedAt: opts.lastCheckedAt !== undefined ? opts.lastCheckedAt : LAST_CHECKED_AT,
      verifiedOfferCount: offers.length,
      productCount: opts.productCount ?? new Set(offers.map((offer) => offer.product.id)).size,
      validUntil,
    },
    topDiscount: rail,
    endingSoon: offers.slice(0, 6),
    newlyApproved: offers.filter((offer) => !railIds.has(offer.offerId)).slice(0, 6),
    campaigns,
  }
}

export function buildOffersDto(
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

export const DEFAULT_PARTIAL_SHOPPING: ShoppingSummaryInput[] = [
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
