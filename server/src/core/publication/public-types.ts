import type { JabodetabekAreaCode, PublicProductMarketBenchmark } from '../market-benchmarks'

export type OfferSort = 'ending_soon' | 'newest' | 'price_asc' | 'price_desc' | 'relevance'
export type CampaignStatusFilter = 'current' | 'upcoming' | 'ended' | 'all'
export type PublicCampaignStatus = 'current' | 'upcoming' | 'ended' | 'withdrawn'
export type PublicProductStatus = 'current' | 'expired' | 'withdrawn'
export type HydratedOfferStatus = 'current' | 'expired' | 'withdrawn' | 'hidden'
export type HydratedProductStatus = 'current' | 'expired' | 'withdrawn' | 'unknown'

export type PublicProductImageKind = 'exact_packshot' | 'illustrative_placeholder'

export interface PublicProductImage {
  sha256Hex: string
  url: string | null
  mimeType: string
  attribution: string | null
  kind: PublicProductImageKind
}

export interface PublicProductSummary {
  id: string
  name: string
  brand: string | null
  sizeLabel: string | null
  packLabel: string | null
  variant: string | null
  categorySlug: string | null
  image: PublicProductImage | null
}

export interface PublicPrice {
  basis: 'shelf' | 'member'
  amount: string
}

export interface PublicEvidenceRef {
  sha256Hex: string
  url: string | null
  mimeType: string
  sourceUrl: string | null
  attribution: string | null
  bbox: [number, number, number, number] | null
  tileUrl: string | null
  /** Campaign brochure page number when this evidence is the offer's source-tile page; null otherwise. */
  pageNo: number | null
}

export interface PublicOffer {
  offerId: string
  offerVersionId: string
  publishedByBatchId: string
  campaignId: string
  campaignRevisionId: string
  campaignTitle: string
  storeSourceId: string
  storeName: string
  retailerId: string
  retailerSlug: string
  retailerName: string
  product: PublicProductSummary
  validFrom: string
  validUntil: string
  validUntilInclusive: string
  memberRequired: boolean
  multiBuyQuantity: number | null
  multiBuyTotal: boolean | null
  quantityLimit: number | null
  referenceBasis: 'printed_original' | 'dated_prior_approved' | null
  referenceAmount: string | null
  /** Non-null marks a PWP offer; 0 means PWP without a known minimum spend. */
  pwpMinSpendIdr: number | null
  prices: PublicPrice[]
  regionIds: string[]
  evidence: PublicEvidenceRef[]
  decidedAt: string | null
}

export interface PublicCampaignSummary {
  campaignId: string
  campaignRevisionId: string
  storeSourceId: string
  storeName: string
  retailerId: string
  retailerSlug: string
  retailerName: string
  sourceCampaignRef: string
  title: string
  validFrom: string | null
  validUntil: string | null
  validUntilInclusive: string | null
  status: PublicCampaignStatus
  pageCount: number
  verifiedOfferCount: number
  coverEvidence: PublicEvidenceRef | null
  createdAt: string
}

export interface CampaignPageEvidence {
  pageId: string
  pageNo: number
  sha256Hex: string
  url: string | null
  mimeType: string
  sourceUrl: string | null
  attribution: string | null
}

export interface PageInfo {
  hasMore: boolean
  nextCursor: string | null
  limit: number
}

export interface PublicMetaPromoRange {
  /** Earliest valid_from over qualifying published offers, 'YYYY-MM-DD' inclusive. */
  from: string
  /** Latest valid_until_inclusive over qualifying published offers, 'YYYY-MM-DD' inclusive. */
  to: string
}

export interface PublicMetaResponse {
  asOf: string
  nextTransitionAt: string
  enabledPublicStoreCount: number
  /**
   * The overall promo window over qualifying published offers, independent of
   * any asOf (the window is a property of the publication, not of the day
   * being viewed). Null when no offer qualifies.
   */
  promoRange: PublicMetaPromoRange | null
  retailers: Array<{
    id: string
    slug: string
    name: string
    regions: Array<{ id: string; code: string; name: string }>
    storeSources: Array<{
      id: string
      regionId: string | null
      storeCode: string
      name: string
      lastCheckedAt: string | null
    }>
  }>
}

export interface PublicHomeResponse {
  scope: {
    regionId: string | null
    regionName: string | null
    enabledPublicStoreCount: number
    asOf: string
    nextTransitionAt: string
    lastCheckedAt: string | null
    verifiedOfferCount: number
    /** Distinct products covered by the verified offers in this scope. */
    productCount: number
    /**
     * Latest inclusive validity end among the current offers in this scope,
     * 'YYYY-MM-DD'. Null when the scope has no offer.
     */
    validUntil: string | null
  }
  /**
   * The current offers with the largest reference-backed discount in the
   * whole scope, at most 8, composed server-side. Never padded: fewer
   * eligible offers means a shorter list.
   */
  topDiscount: PublicOffer[]
  endingSoon: PublicOffer[]
  newlyApproved: PublicOffer[]
  campaigns: PublicCampaignSummary[]
}

export interface PublicOffersFallback {
  categorySlug: string
  /** Current verified offers in this category within the query's scope. */
  totalVerifiedInScope: number
  items: PublicOffer[]
}

export interface PublicOfferSuggestion {
  /** Lexicon query key; selecting the suggestion searches for this term. */
  term: string
  /** Curated human label shown in the suggestion chip (#1136). */
  label: string
  count: number
}

export interface PublicOfferCategoryCount {
  slug: string
  count: number
}

export interface PublicOffersResponse {
  items: PublicOffer[]
  pageInfo: PageInfo
  meta: {
    asOf: string
    nextTransitionAt: string
    totalVerifiedInScope: number
    lastCheckedAt: string | null
    enabledPublicStoreCount: number
  }
  /** Present only when `items` is empty, on the first page, and the query names a fallback category. */
  fallback?: PublicOffersFallback
  /** Present only when `items` is empty and there is no fallback: lexicon terms with live offers. */
  suggestions?: PublicOfferSuggestion[]
  /**
   * First page only: non-empty category slug counts for every active filter
   * except the category filter (uncategorised offers excluded). Present on
   * every first-page response, including when `items` is empty.
   */
  categoryCounts?: PublicOfferCategoryCount[]
  /**
   * Present only on an empty first page with an active query and no fallback:
   * non-empty category slug counts with both query and category relaxed
   * (date/range/store/region scope and other filters still applied;
   * uncategorised offers excluded). Recovery chips for a query miss (#1136).
   */
  suggestionCategories?: PublicOfferCategoryCount[]
}

export interface PublicCampaignsResponse {
  items: PublicCampaignSummary[]
  pageInfo: PageInfo
  meta: {
    asOf: string
    nextTransitionAt: string
  }
}

export interface PublicCampaignDetailResponse {
  status: PublicCampaignStatus
  campaign: PublicCampaignSummary
  pages: CampaignPageEvidence[]
  offers: PublicOffer[]
  /**
   * Distinct offers whose source tile belongs to one of this campaign's
   * publicly visible brochure pages, under the same region/validity filters as
   * the per-page offer endpoints. Counts the union those endpoints expose, not
   * the campaign summary's verified-offer count (which is not page-restricted).
   */
  pageOfferCount: number
  pageInfo: PageInfo
  meta: {
    asOf: string
    nextTransitionAt: string
  }
}

export interface PublicCampaignPageOffersResponse {
  campaignId: string
  campaignRevisionId: string
  pageId: string
  pageNo: number
  offers: PublicOffer[]
  meta: {
    asOf: string
    nextTransitionAt: string
  }
}

export interface PublicProductDetailResponse {
  status: PublicProductStatus
  product: PublicProductSummary
  currentOffers: PublicOffer[]
  lastKnownValidUntilInclusive: string | null
  marketBenchmark?: PublicProductMarketBenchmark | null
  meta: {
    asOf: string
    nextTransitionAt: string
    enabledPublicStoreCount: number
  }
}

export interface PublicReadEnvelope<T> {
  data: T
  etag: string
  nextTransitionAt: string
}

export interface QueryPublicOffersInput {
  regionId?: string
  storeSourceId?: string
  /**
   * Additional store sources for multi-store filtering: offers from any listed
   * store are returned. Combined (and deduped) with `storeSourceId`.
   */
  storeSourceIds?: readonly string[]
  campaignId?: string
  productId?: string
  q?: string
  /** Comma-separated taxonomy category slugs; offers in any listed category. */
  category?: string
  memberOnly?: boolean
  sort?: OfferSort
  asOf?: string
  /**
   * Inclusive WIB date range (`from` and `to`) for overlap matching (#1140).
   * When set, offers active on at least one day in the range are returned and
   * `asOf` is ignored as the anchor (the range start wins). A degenerate range
   * (`from === to`) behaves exactly like single-date `asOf`.
   */
  asOfRange?: { from: string; to: string }
  limit?: number
  cursor?: string
  now?: Date
  publicEvidenceBaseUrl?: string | null
}

export interface ResolvedPublicOfferState {
  offerId: string
  offerStatus: HydratedOfferStatus
  offer: PublicOffer | null
  currentPrices: PublicPrice[]
}

export interface ResolvedPublicProductState {
  productId: string
  exists: boolean
  status: HydratedProductStatus
  product: PublicProductSummary | null
  currentOfferCount: number
  currentOffers: PublicOffer[]
}

export interface KeywordMatchSummary {
  keyword: string
  matchCount: number
  examples: PublicOffer[]
}

export class InvalidCursorError extends Error {
  readonly name = 'InvalidCursorError'

  constructor(message = 'invalid cursor') {
    super(message)
  }
}

export interface DecodedCursor<S extends string> {
  s: S
  /** Relevance rank of the last item (0–2), present only for `relevance` cursors. */
  r?: number
  k: string
  id: string
}

export interface VersionClock {
  pubVer: string
  visVer: string
  tileVer: string
  prodVer: string
  jakartaDate: string
  effectiveAsOf: string
  nextTransitionAt: string
}

export type { JabodetabekAreaCode, PublicProductMarketBenchmark }

export type RawHydratedOfferRow = {
  offer_id: string
  offer_version_id: string
  published_by_batch_id: string
  campaign_id: string
  campaign_revision_id: string
  campaign_title: string
  store_source_id: string
  store_name: string
  retailer_id: string
  retailer_slug: string
  retailer_name: string
  product_id: string
  product_name: string
  product_brand: string | null
  product_size_label: string | null
  product_pack_label: string | null
  product_variant: string | null
  product_category_slug: string | null
  product_image_sha256_hex: string | null
  product_image_mime_type: string | null
  product_image_attribution: string | null
  product_image_kind: PublicProductImageKind | null
  valid_from: string
  valid_until: string
  valid_until_inclusive: string
  member_required: boolean
  multi_buy_quantity: number | null
  multi_buy_total: boolean | null
  quantity_limit: number | null
  reference_basis: 'printed_original' | 'dated_prior_approved' | null
  reference_amount: string | null
  pwp_min_spend_idr: string | number | null
  promo_labels: string[] | null
  payment_or_channel_condition: string | null
  prices: Array<{ basis: 'shelf' | 'member'; amount: string }>
  region_ids: string[]
  evidence: Array<{
    sha256Hex: string
    mimeType: string
    sourceUrl: string | null
    attribution: string | null
    bbox: number[] | null
    tileSha256Hex: string | null
    pageNo: number | null
  }>
  decided_at: Date | null
}

export type RawCampaignRow = {
  campaign_id: string
  campaign_revision_id: string
  store_source_id: string
  store_name: string
  retailer_id: string
  retailer_slug: string
  retailer_name: string
  source_campaign_ref: string
  title: string
  valid_from: string | null
  valid_until: string | null
  valid_until_inclusive: string | null
  status: PublicCampaignStatus
  page_count: number
  verified_offer_count: number
  cover_sha256_hex: string | null
  cover_mime_type: string | null
  cover_source_url: string | null
  cover_attribution: string | null
  created_at: Date
  created_at_key: string
}
