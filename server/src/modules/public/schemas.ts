import * as v from 'valibot'
import {
  commoditySlugSchema,
  jabodetabekAreaCodeSchema,
  publicMarketBenchmarkDetailResponseSchema,
  publicMarketBenchmarksResponseSchema,
  publicProductMarketBenchmarkSchema,
} from '../../contract'
import { isStrictIsoDate } from '../../core/publication'

export const strictDateSchema = v.pipe(
  v.string(),
  v.check(isStrictIsoDate, 'must be a valid YYYY-MM-DD calendar date')
)

export const uuidSchema = v.pipe(v.string(), v.uuid())

const limitQuerySchema = v.optional(
  v.pipe(v.string(), v.regex(/^(?:[1-9]|[1-4]\d|50)$/, 'limit must be an integer between 1 and 50'))
)

const cursorQuerySchema = v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(512)))

const categoryQuerySchema = v.optional(
  v.pipe(
    v.string(),
    v.maxLength(512),
    v.regex(/^[a-z0-9-]+(,[a-z0-9-]+)*$/, 'category must be comma-separated taxonomy slugs')
  )
)

// Mirrors Valibot's `UUID_REGEX` (the `v.uuid()` check on `storeSourceId`)
// including its /iu flags: RFC 9562 version 1–8 and variant 8/9/a/b plus the
// nil and max UUIDs, upper or lower case. The single and CSV store params must
// share one acceptance rule — the client `isUuid`/`asOptionalUuidCsv`
// (`web/src/lib/search-params.ts`) passes an uppercase UUID through, so a
// lowercase-only CSV regex would 400 a URL the API accepted pre-#1354.
const uuidPattern =
  '(?:[\\da-f]{8}-[\\da-f]{4}-[1-8][\\da-f]{3}-[89ab][\\da-f]{3}-[\\da-f]{12}|0{8}-0{4}-0{4}-0{4}-0{12}|f{8}-f{4}-f{4}-f{4}-f{12})'

const storeIdsQuerySchema = v.optional(
  v.pipe(
    v.string(),
    v.maxLength(600),
    v.regex(
      new RegExp(`^${uuidPattern}(,${uuidPattern})*$`, 'iu'),
      'storeSourceIds must be comma-separated UUIDs'
    )
  )
)

export const idPathParamSchema = v.object({
  id: uuidSchema,
})

export const metaQuerySchema = v.object({
  asOf: v.optional(strictDateSchema),
})

export const homeQuerySchema = v.object({
  regionId: v.optional(uuidSchema),
  asOf: v.optional(strictDateSchema),
  asOfTo: v.optional(strictDateSchema),
})

export const offersQuerySchema = v.object({
  regionId: v.optional(uuidSchema),
  storeSourceId: v.optional(uuidSchema),
  storeSourceIds: storeIdsQuerySchema,
  campaignId: v.optional(uuidSchema),
  productId: v.optional(uuidSchema),
  q: v.optional(v.pipe(v.string(), v.maxLength(100))),
  category: categoryQuerySchema,
  memberOnly: v.optional(v.picklist(['true', 'false'])),
  sort: v.optional(v.picklist(['ending_soon', 'newest', 'price_asc', 'price_desc', 'relevance'])),
  asOf: v.optional(strictDateSchema),
  asOfTo: v.optional(strictDateSchema),
  limit: limitQuerySchema,
  cursor: cursorQuerySchema,
})

export const campaignsQuerySchema = v.object({
  regionId: v.optional(uuidSchema),
  storeSourceId: v.optional(uuidSchema),
  status: v.optional(v.picklist(['current', 'upcoming', 'ended', 'all'])),
  asOf: v.optional(strictDateSchema),
  limit: limitQuerySchema,
  cursor: cursorQuerySchema,
})

export const campaignDetailQuerySchema = v.object({
  regionId: v.optional(uuidSchema),
  asOf: v.optional(strictDateSchema),
  limit: limitQuerySchema,
  cursor: cursorQuerySchema,
})

export const campaignPageParamsSchema = v.object({
  id: uuidSchema,
  pageNo: v.pipe(v.string(), v.regex(/^[1-9]\d{0,3}$/, 'pageNo must be a positive integer')),
})

export const campaignPageOffersQuerySchema = v.object({
  regionId: v.optional(uuidSchema),
  asOf: v.optional(strictDateSchema),
})

export const productDetailQuerySchema = v.object({
  regionId: v.optional(uuidSchema),
  area: v.optional(jabodetabekAreaCodeSchema),
  asOf: v.optional(strictDateSchema),
})

export const marketBenchmarksQuerySchema = v.object({
  area: v.optional(jabodetabekAreaCodeSchema),
  asOf: v.optional(strictDateSchema),
})

export const marketBenchmarkSlugParamSchema = v.object({
  slug: commoditySlugSchema,
})

export const marketBenchmarkDetailQuerySchema = v.object({
  area: v.optional(jabodetabekAreaCodeSchema),
  days: v.optional(v.picklist(['7', '30', '90'])),
  asOf: v.optional(strictDateSchema),
})

export {
  publicMarketBenchmarkDetailResponseSchema,
  publicMarketBenchmarksResponseSchema,
  publicProductMarketBenchmarkSchema,
}

export const badRequestErrorSchema = v.object({
  error: v.string(),
  issues: v.optional(
    v.array(
      v.object({
        path: v.optional(v.string()),
        message: v.string(),
      })
    )
  ),
})

export const notFoundErrorSchema = v.object({
  error: v.literal('not_found'),
})

export const payloadTooLargeErrorSchema = v.object({
  error: v.literal('payload_too_large'),
})

export const tooManyRequestsErrorSchema = v.object({
  error: v.literal('too_many_requests'),
  message: v.optional(v.string()),
})

export const publicProductImageSchema = v.object({
  sha256Hex: v.string(),
  url: v.nullable(v.string()),
  mimeType: v.string(),
  attribution: v.nullable(v.string()),
  kind: v.picklist(['exact_packshot', 'illustrative_placeholder']),
})

export const publicProductSummarySchema = v.object({
  id: v.string(),
  name: v.string(),
  brand: v.nullable(v.string()),
  sizeLabel: v.nullable(v.string()),
  packLabel: v.nullable(v.string()),
  variant: v.nullable(v.string()),
  categorySlug: v.nullable(v.string()),
  image: v.nullable(publicProductImageSchema),
})

export const publicPriceSchema = v.object({
  basis: v.picklist(['shelf', 'member']),
  amount: v.string(),
})

export const publicEvidenceRefSchema = v.object({
  sha256Hex: v.string(),
  url: v.nullable(v.string()),
  mimeType: v.string(),
  sourceUrl: v.nullable(v.string()),
  attribution: v.nullable(v.string()),
  bbox: v.nullable(v.tuple([v.number(), v.number(), v.number(), v.number()])),
  tileUrl: v.nullable(v.string()),
  pageNo: v.nullable(v.number()),
})

export const publicOfferSchema = v.object({
  offerId: v.string(),
  offerVersionId: v.string(),
  publishedByBatchId: v.string(),
  campaignId: v.string(),
  campaignRevisionId: v.string(),
  campaignTitle: v.string(),
  storeSourceId: v.string(),
  storeName: v.string(),
  retailerId: v.string(),
  retailerSlug: v.string(),
  retailerName: v.string(),
  product: publicProductSummarySchema,
  validFrom: v.string(),
  validUntil: v.string(),
  validUntilInclusive: v.string(),
  memberRequired: v.boolean(),
  multiBuyQuantity: v.nullable(v.number()),
  multiBuyTotal: v.nullable(v.boolean()),
  quantityLimit: v.nullable(v.number()),
  referenceBasis: v.nullable(v.picklist(['printed_original', 'dated_prior_approved'])),
  referenceAmount: v.nullable(v.string()),
  pwpMinSpendIdr: v.nullable(v.number()),
  prices: v.array(publicPriceSchema),
  regionIds: v.array(v.string()),
  evidence: v.array(publicEvidenceRefSchema),
  decidedAt: v.nullable(v.string()),
})

export const publicCampaignStatusSchema = v.picklist(['current', 'upcoming', 'ended', 'withdrawn'])

export const publicCampaignSummarySchema = v.object({
  campaignId: v.string(),
  campaignRevisionId: v.string(),
  storeSourceId: v.string(),
  storeName: v.string(),
  retailerId: v.string(),
  retailerSlug: v.string(),
  retailerName: v.string(),
  sourceCampaignRef: v.string(),
  title: v.string(),
  validFrom: v.nullable(v.string()),
  validUntil: v.nullable(v.string()),
  validUntilInclusive: v.nullable(v.string()),
  status: publicCampaignStatusSchema,
  pageCount: v.number(),
  verifiedOfferCount: v.number(),
  coverEvidence: v.nullable(publicEvidenceRefSchema),
  createdAt: v.string(),
})

export const campaignPageEvidenceSchema = v.object({
  pageId: v.string(),
  pageNo: v.number(),
  sha256Hex: v.string(),
  url: v.nullable(v.string()),
  mimeType: v.string(),
  sourceUrl: v.nullable(v.string()),
  attribution: v.nullable(v.string()),
})

export const pageInfoSchema = v.object({
  hasMore: v.boolean(),
  nextCursor: v.nullable(v.string()),
  limit: v.number(),
})

export const publicMetaResponseSchema = v.object({
  asOf: v.string(),
  nextTransitionAt: v.string(),
  enabledPublicStoreCount: v.number(),
  promoRange: v.nullable(
    v.object({
      from: strictDateSchema,
      to: strictDateSchema,
    })
  ),
  retailers: v.array(
    v.object({
      id: v.string(),
      slug: v.string(),
      name: v.string(),
      regions: v.array(v.object({ id: v.string(), code: v.string(), name: v.string() })),
      storeSources: v.array(
        v.object({
          id: v.string(),
          regionId: v.nullable(v.string()),
          storeCode: v.string(),
          name: v.string(),
          lastCheckedAt: v.nullable(v.string()),
        })
      ),
    })
  ),
})

export const publicHomeResponseSchema = v.object({
  scope: v.object({
    regionId: v.nullable(v.string()),
    regionName: v.nullable(v.string()),
    enabledPublicStoreCount: v.number(),
    asOf: v.string(),
    nextTransitionAt: v.string(),
    lastCheckedAt: v.nullable(v.string()),
    verifiedOfferCount: v.number(),
    productCount: v.number(),
    validUntil: v.nullable(strictDateSchema),
  }),
  topDiscount: v.array(publicOfferSchema),
  endingSoon: v.array(publicOfferSchema),
  newlyApproved: v.array(publicOfferSchema),
  campaigns: v.array(publicCampaignSummarySchema),
})

export const publicOffersResponseSchema = v.object({
  items: v.array(publicOfferSchema),
  pageInfo: pageInfoSchema,
  meta: v.object({
    asOf: v.string(),
    nextTransitionAt: v.string(),
    totalVerifiedInScope: v.number(),
    lastCheckedAt: v.nullable(v.string()),
    enabledPublicStoreCount: v.number(),
  }),
  fallback: v.optional(
    v.object({
      categorySlug: v.string(),
      totalVerifiedInScope: v.number(),
      items: v.array(publicOfferSchema),
    })
  ),
  suggestions: v.optional(
    v.array(
      v.object({
        term: v.string(),
        label: v.string(),
        count: v.number(),
      })
    )
  ),
  categoryCounts: v.optional(
    v.array(
      v.object({
        slug: v.string(),
        count: v.number(),
      })
    )
  ),
  suggestionCategories: v.optional(
    v.array(
      v.object({
        slug: v.string(),
        count: v.number(),
      })
    )
  ),
})

export const publicCampaignsResponseSchema = v.object({
  items: v.array(publicCampaignSummarySchema),
  pageInfo: pageInfoSchema,
  meta: v.object({
    asOf: v.string(),
    nextTransitionAt: v.string(),
  }),
})

export const publicCampaignDetailResponseSchema = v.object({
  status: publicCampaignStatusSchema,
  campaign: publicCampaignSummarySchema,
  pages: v.array(campaignPageEvidenceSchema),
  offers: v.array(publicOfferSchema),
  // Union of every public brochure page's offer list, exact under the same
  // region/validity filters as GET /api/v1/campaigns/:id/pages/:pageNo/offers.
  pageOfferCount: v.number(),
  pageInfo: pageInfoSchema,
  meta: v.object({
    asOf: v.string(),
    nextTransitionAt: v.string(),
  }),
})

export const publicCampaignPageOffersResponseSchema = v.object({
  campaignId: v.string(),
  campaignRevisionId: v.string(),
  pageId: v.string(),
  pageNo: v.number(),
  offers: v.array(publicOfferSchema),
  meta: v.object({
    asOf: v.string(),
    nextTransitionAt: v.string(),
  }),
})

export const publicProductDetailResponseSchema = v.object({
  status: v.picklist(['current', 'expired', 'withdrawn']),
  product: publicProductSummarySchema,
  currentOffers: v.array(publicOfferSchema),
  lastKnownValidUntilInclusive: v.nullable(v.string()),
  marketBenchmark: v.optional(v.nullable(publicProductMarketBenchmarkSchema)),
  meta: v.object({
    asOf: v.string(),
    nextTransitionAt: v.string(),
    enabledPublicStoreCount: v.number(),
  }),
})

export const offerIdParamSchema = v.object({
  offerId: uuidSchema,
})

export const offerIssueReasonSchema = v.picklist([
  'wrong_price',
  'wrong_name',
  'wrong_image',
  'wrong_category',
  'expired_or_unavailable',
  'wrong_condition',
  'other',
])

export const reportOfferIssueBodySchema = v.strictObject({
  reason: offerIssueReasonSchema,
  notes: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(500)))),
  offerVersionId: v.optional(v.nullable(uuidSchema)),
})

export const reportOfferIssueResponseSchema = v.object({
  reportId: v.string(),
  offerId: v.string(),
  status: v.literal('open'),
  createdAt: v.string(),
})
