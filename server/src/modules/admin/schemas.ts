import * as v from 'valibot'
import {
  campaignRevisionStateSchema,
  canonicalPackLabelSchema,
  categoryInputModalitySchema,
  runStateSchema,
  scheduledTickStatusSchema,
  sourceCertificationStateSchema,
  sourceModeSchema,
  sourceVisibilitySchema,
  suggestedSplitSkuSchema,
} from '../../contract'
import { isStrictIsoDate } from '../../core/publication'

export const uuidSchema = v.pipe(v.string(), v.uuid())

export const strictDateSchema = v.pipe(
  v.string(),
  v.check(isStrictIsoDate, 'must be a valid YYYY-MM-DD calendar date')
)

export const reviewQueueSchema = v.picklist([
  'coverage',
  'extraction',
  'identity',
  'category',
  'publication',
])

export const adminErrorSchema = v.object({
  error: v.string(),
  message: v.optional(v.string()),
  issues: v.optional(
    v.array(
      v.object({
        path: v.optional(v.string()),
        message: v.string(),
      })
    )
  ),
})

// --- Path & Query Params ---

export const taskIdParamSchema = v.object({
  taskId: uuidSchema,
})

export const productIdParamSchema = v.object({
  productId: uuidSchema,
})

export const sourceProductIdParamSchema = v.object({
  sourceProductId: uuidSchema,
})

export const adminProductsQuerySchema = v.object({
  q: v.optional(v.pipe(v.string(), v.maxLength(100))),
  categorySlug: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80))),
  includeMerged: v.optional(v.picklist(['true', 'false'])),
  page: v.optional(v.pipe(v.string(), v.regex(/^[1-9]\d{0,5}$/))),
  limit: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d{1,3}$/, 'limit must be an integer between 1 and 100'),
      v.check((val) => {
        const n = Number(val)
        return n >= 1 && n <= 100
      }, 'limit must be between 1 and 100')
    )
  ),
})

export const revisionIdParamSchema = v.object({
  revisionId: uuidSchema,
})

export const batchIdParamSchema = v.object({
  batchId: uuidSchema,
})

export const storeSourceIdParamSchema = v.object({
  storeSourceId: uuidSchema,
})

export const reviewQueuesQuerySchema = v.object({
  queue: v.optional(reviewQueueSchema),
  state: v.optional(v.picklist(['open', 'decided', 'all'])),
  revisionId: v.optional(uuidSchema),
  limit: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d{1,3}$/, 'limit must be an integer between 1 and 200'),
      v.check((val) => {
        const n = Number(val)
        return n >= 1 && n <= 200
      }, 'limit must be between 1 and 200')
    )
  ),
})

export const compactQueueQuerySchema = v.object({
  limit: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d{1,3}$/, 'limit must be an integer between 1 and 100'),
      v.check((val) => {
        const n = Number(val)
        return n >= 1 && n <= 100
      }, 'limit must be between 1 and 100')
    )
  ),
})

// --- Shared Sub-Schemas ---

const positiveIntVersionSchema = v.pipe(v.number(), v.integer(), v.minValue(1))

const priceBasisSchema = v.picklist(['shelf', 'member'])
const sizeUnitSchema = v.picklist(['g', 'ml', 'pcs'])
const imageKindSchema = v.picklist(['exact_packshot', 'illustrative_placeholder'])

const priceEditSchema = v.strictObject({
  basis: priceBasisSchema,
  amountIdr: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100_000_000)),
  perUnitBasis: v.optional(
    v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(40)))
  ),
})

const originalPriceEditSchema = v.strictObject({
  amountIdr: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100_000_000)),
  referenceBasis: v.optional(v.picklist(['printed_original', 'dated_prior_approved'])),
})

const bboxSchema = v.pipe(
  v.tuple([
    v.pipe(v.number(), v.finite(), v.minValue(0), v.maxValue(1)),
    v.pipe(v.number(), v.finite(), v.minValue(0), v.maxValue(1)),
    v.pipe(v.number(), v.finite(), v.minValue(0), v.maxValue(1)),
    v.pipe(v.number(), v.finite(), v.minValue(0), v.maxValue(1)),
  ]),
  v.check((b) => b[0] < b[2] && b[1] < b[3], 'evidenceBbox must satisfy x1 < x2 and y1 < y2')
)

// --- Request Bodies ---

const acceptTileEditsSchema = v.strictObject({
  prices: v.optional(v.pipe(v.array(priceEditSchema), v.minLength(1), v.maxLength(2))),
  memberRequired: v.optional(v.boolean()),
  originalPrice: v.optional(v.nullable(originalPriceEditSchema)),
  validFrom: v.optional(strictDateSchema),
  validUntilInclusive: v.optional(strictDateSchema),
  multiBuyQuantity: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(2)))),
  multiBuyTotal: v.optional(v.nullable(v.boolean())),
  quantityLimit: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1)))),
  promoLabels: v.optional(v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(120)))),
  paymentOrChannelCondition: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(240)))),
  regionalNote: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(240)))),
  clearEvidenceBbox: v.optional(v.boolean()),
  evidenceBbox: v.optional(v.nullable(bboxSchema)),
})

const splitLineBodySchema = v.strictObject({
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(240)),
  brand: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(120)))),
  sizeRaw: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(80)))),
  sizeValue: v.optional(v.nullable(v.pipe(v.number(), v.finite(), v.gtValue(0)))),
  sizeUnit: v.optional(v.nullable(sizeUnitSchema)),
  packCount: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1000))),
  packLabel: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(40)))),
  form: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(80)))),
  variant: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(120)))),
  prices: v.pipe(v.array(priceEditSchema), v.minLength(1), v.maxLength(2)),
  memberRequired: v.optional(v.boolean()),
  originalPrice: v.optional(v.nullable(originalPriceEditSchema)),
  validFrom: v.optional(strictDateSchema),
  validUntilInclusive: v.optional(strictDateSchema),
  multiBuyQuantity: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(2)))),
  multiBuyTotal: v.optional(v.nullable(v.boolean())),
  quantityLimit: v.optional(v.nullable(v.pipe(v.number(), v.integer(), v.minValue(1)))),
  promoLabels: v.optional(v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(120)))),
  paymentOrChannelCondition: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(240)))),
  regionalNote: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(240)))),
})

export const extractionDecisionBodySchema = v.variant('decision', [
  v.strictObject({
    decision: v.literal('accept_tile'),
    expectedVersion: positiveIntVersionSchema,
    edits: v.optional(acceptTileEditsSchema),
  }),
  v.strictObject({
    decision: v.literal('reject_tile'),
    expectedVersion: positiveIntVersionSchema,
    reasonCode: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
    notes: v.optional(v.pipe(v.string(), v.maxLength(500))),
  }),
  v.strictObject({
    decision: v.literal('split_tile'),
    expectedVersion: positiveIntVersionSchema,
    lines: v.pipe(v.array(splitLineBodySchema), v.minLength(1), v.maxLength(50)),
  }),
  v.strictObject({
    decision: v.literal('request_reextract'),
    expectedVersion: positiveIntVersionSchema,
    reasonCode: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80))),
    notes: v.optional(v.pipe(v.string(), v.maxLength(500))),
  }),
])

export const reopenTaskBodySchema = v.strictObject({
  expectedVersion: v.pipe(v.number(), v.integer(), v.minValue(1)),
  notes: v.optional(v.pipe(v.string(), v.maxLength(500))),
})

const inlineCategoryDecisionSchema = v.variant('action', [
  v.strictObject({
    action: v.literal('accept_suggested'),
    categorySlug: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80))),
  }),
  v.strictObject({
    action: v.literal('set_category'),
    categorySlug: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
  }),
  v.strictObject({
    action: v.literal('leave_uncategorized'),
  }),
])

export const identityDecisionBodySchema = v.variant('decision', [
  v.strictObject({
    decision: v.literal('create_and_approve_product'),
    expectedVersion: positiveIntVersionSchema,
    product: v.strictObject({
      name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(240)),
      brand: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(120)))),
      sizeLabel: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(80)))),
      sizeValue: v.optional(v.nullable(v.pipe(v.number(), v.finite(), v.gtValue(0)))),
      sizeUnit: v.optional(v.nullable(sizeUnitSchema)),
      packCount: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1000))),
      packLabel: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(40)))),
      form: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(80)))),
      variant: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(120)))),
    }),
    selectedImageCandidateId: v.optional(v.nullable(uuidSchema)),
    categoryDecision: v.optional(inlineCategoryDecisionSchema),
    createAlias: v.optional(v.boolean()),
  }),
  v.strictObject({
    decision: v.literal('attach_existing_product'),
    expectedVersion: positiveIntVersionSchema,
    productId: uuidSchema,
    createAlias: v.optional(v.boolean()),
    retailerScopedAlias: v.optional(v.boolean()),
  }),
  v.strictObject({
    decision: v.literal('reject_identity'),
    expectedVersion: positiveIntVersionSchema,
    reasonCode: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
    notes: v.optional(v.pipe(v.string(), v.maxLength(500))),
  }),
  v.strictObject({
    decision: v.literal('split_tile'),
    expectedVersion: positiveIntVersionSchema,
    lines: v.pipe(v.array(splitLineBodySchema), v.minLength(1), v.maxLength(50)),
  }),
])

export const categoryDecisionBodySchema = v.variant('decision', [
  v.strictObject({
    decision: v.literal('set_category'),
    expectedVersion: positiveIntVersionSchema,
    categorySlug: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
  }),
  v.strictObject({
    decision: v.literal('leave_uncategorized'),
    expectedVersion: positiveIntVersionSchema,
  }),
])

export const completeRevisionBodySchema = v.strictObject({
  expectedVersion: positiveIntVersionSchema,
})

export const bulkAcceptRevisionBodySchema = v.optional(
  v.strictObject({
    maxTasks: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100))),
  })
)

export const batchApproveSelectedBodySchema = v.strictObject({
  items: v.pipe(
    v.array(
      v.strictObject({
        taskId: uuidSchema,
        expectedVersion: positiveIntVersionSchema,
        selectedImageCandidateId: v.optional(v.nullable(uuidSchema)),
        categorySlug: v.optional(
          v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)))
        ),
      })
    ),
    v.minLength(1),
    v.maxLength(50)
  ),
})

export const patchAdminProductBodySchema = v.strictObject({
  expectedVersion: positiveIntVersionSchema,
  brand: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(200)))),
  name: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(300))),
  variant: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(200)))),
  sizeValue: v.optional(v.nullable(v.pipe(v.number(), v.finite(), v.gtValue(0)))),
  sizeUnit: v.optional(v.nullable(sizeUnitSchema)),
  packCount: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(10000))),
  sizeLabel: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(100)))),
  packLabel: v.optional(v.nullable(canonicalPackLabelSchema)),
  form: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(100)))),
  categorySlug: v.optional(
    v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)))
  ),
})

export const mergeAdminProductBodySchema = v.strictObject({
  targetProductId: uuidSchema,
  expectedSourceVersion: positiveIntVersionSchema,
  expectedTargetVersion: positiveIntVersionSchema,
  createAlias: v.optional(v.boolean()),
  notes: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(500)))),
})

const manifestItemBodySchema = v.strictObject({
  offerId: uuidSchema,
  offerVersionId: v.nullable(uuidSchema),
  action: v.picklist(['publish', 'withdraw']),
})

export const draftPublicationBatchBodySchema = v.strictObject({
  revisionId: v.optional(uuidSchema),
  items: v.optional(v.array(manifestItemBodySchema)),
  withdrawOfferIds: v.optional(v.array(uuidSchema)),
})

export const approvePublicationBatchBodySchema = v.strictObject({
  expectedVersion: positiveIntVersionSchema,
})

export const commitPublicationBatchBodySchema = v.strictObject({
  expectedVersion: positiveIntVersionSchema,
  expectedManifestHashHex: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
})

export const sourceVisibilityBodySchema = v.strictObject({
  publicVisibility: sourceVisibilitySchema,
  expectedVersion: positiveIntVersionSchema,
})

export const sourceCertifyBodySchema = v.strictObject({
  scope: v.pipe(
    v.string(),
    v.trim(),
    v.minLength(1, 'scope must not be empty'),
    v.maxLength(500, 'scope must be at most 500 characters')
  ),
  expectedVersion: positiveIntVersionSchema,
})

export const sourceRunModeBodySchema = v.strictObject({
  runMode: sourceModeSchema,
  expectedVersion: positiveIntVersionSchema,
})

export const reviewTimeBodySchema = v.strictObject({
  revisionId: uuidSchema,
  queue: reviewQueueSchema,
  durationSeconds: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(86_400)),
})

export const manualProductImageMetaSchema = v.object({
  imageKind: imageKindSchema,
  expectedVersion: v.pipe(
    v.string(),
    v.regex(/^[1-9]\d{0,9}$/, 'expectedVersion must be a positive integer')
  ),
  sourceUrl: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(500))),
  attribution: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(240))),
  sourceBrand: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(120))),
})

export const clearProductImageBodySchema = v.strictObject({
  expectedVersion: positiveIntVersionSchema,
})

// --- Response Schemas (for OpenAPI & typed web client) ---

export const queueCountsSchema = v.object({
  coverage: v.number(),
  extraction: v.number(),
  identity: v.number(),
  category: v.number(),
  publication: v.number(),
  totalOpen: v.number(),
})

export const queueTaskSummarySchema = v.object({
  id: v.string(),
  queue: reviewQueueSchema,
  subjectType: v.string(),
  subjectId: v.string(),
  state: v.picklist(['open', 'decided']),
  version: v.number(),
  createdAt: v.string(),
  summary: v.object({
    title: v.string(),
    subtitle: v.nullable(v.string()),
    campaignRevisionId: v.nullable(v.string()),
    storeSourceId: v.nullable(v.string()),
    storeName: v.nullable(v.string()),
    pageNo: v.nullable(v.number()),
    tileNo: v.nullable(v.number()),
    disposition: v.nullable(v.string()),
    reasonCode: v.nullable(v.string()),
    identityDisposition: v.nullable(v.string()),
    warnings: v.array(v.string()),
    suggestedCategorySlug: v.nullable(v.string()),
    suggestedCategoryConfidence: v.nullable(v.number()),
  }),
})

export const adminReviewRevisionSummarySchema = v.object({
  id: v.string(),
  campaignId: v.string(),
  sourceCampaignRef: v.string(),
  title: v.string(),
  storeSourceId: v.string(),
  storeName: v.nullable(v.string()),
  storeSourceVersion: v.number(),
  coverageState: v.string(),
  version: v.number(),
  pageCount: v.number(),
  openTaskCount: v.number(),
})

export const reviewQueuesResponseSchema = v.object({
  counts: queueCountsSchema,
  tasks: v.array(queueTaskSummarySchema),
  revisions: v.array(adminReviewRevisionSummarySchema),
})

const publicationDiffEntrySchema = v.object({
  offerId: v.string(),
  offerVersionId: v.nullable(v.string()),
  previousOfferVersionId: v.nullable(v.string()),
  productId: v.nullable(v.string()),
  productName: v.nullable(v.string()),
})

const codedExclusionSchema = v.object({
  revisionId: v.string(),
  sourceTileId: v.string(),
  pageNo: v.number(),
  tileNo: v.number(),
  disposition: v.string(),
  reasonCode: v.string(),
  label: v.string(),
})

export const publicationPreviewSchema = v.object({
  additionsCount: v.number(),
  removalsCount: v.number(),
  correctionsCount: v.number(),
  additions: v.array(publicationDiffEntrySchema),
  removals: v.array(publicationDiffEntrySchema),
  corrections: v.array(publicationDiffEntrySchema),
  acceptedOfferCount: v.number(),
  validityWindow: v.object({
    validFrom: v.nullable(v.string()),
    validUntilInclusive: v.nullable(v.string()),
  }),
  excludedItems: v.array(codedExclusionSchema),
  totalCostUsd: v.nullable(v.number()),
  costPerAcceptedOfferUsd: v.nullable(v.number()),
  reviewTimeSeconds: v.number(),
  reviewMinutes: v.number(),
  blockers: v.array(v.string()),
})

export const reviewTaskDetailResponseSchema = v.object({
  task: v.object({
    id: v.string(),
    queue: reviewQueueSchema,
    subjectType: v.string(),
    subjectId: v.string(),
    state: v.picklist(['open', 'decided']),
    version: v.number(),
  }),
  decisions: v.array(
    v.object({
      id: v.string(),
      decision: v.string(),
      actorUserId: v.string(),
      expectedVersion: v.number(),
      before: v.unknown(),
      after: v.unknown(),
      recordedAt: v.string(),
    })
  ),
  campaignContext: v.nullable(
    v.object({
      campaignId: v.string(),
      campaignRevisionId: v.string(),
      revisionNo: v.number(),
      revisionVersion: v.number(),
      coverageState: v.string(),
      discoveredPages: v.number(),
      discoveredTiles: v.nullable(v.number()),
      title: v.nullable(v.string()),
      validFrom: v.nullable(v.string()),
      validUntilInclusive: v.nullable(v.string()),
      storeSourceId: v.string(),
      storeCode: v.string(),
      storeName: v.string(),
      retailerId: v.string(),
      retailerSlug: v.string(),
      retailerName: v.string(),
      defaultRegionId: v.nullable(v.string()),
      sourceCaption: v.nullable(v.string()),
      sourcePermalink: v.nullable(v.string()),
    })
  ),
  brochurePage: v.nullable(
    v.object({
      pageId: v.string(),
      pageNo: v.number(),
      sha256Hex: v.string(),
      publicUrl: v.nullable(v.string()),
      sourceUrl: v.nullable(v.string()),
      mimeType: v.string(),
      attribution: v.nullable(v.string()),
    })
  ),
  rawExtraction: v.nullable(
    v.object({
      id: v.string(),
      rawResponseSha256Hex: v.string(),
      parseStatus: v.picklist(['parsed', 'invalid_json', 'schema_failed']),
      parseError: v.nullable(v.string()),
      createdAt: v.string(),
      rawOcrText: v.nullable(v.string()),
      rawOcrJson: v.unknown(),
    })
  ),
  sourceTile: v.nullable(
    v.object({
      id: v.string(),
      campaignRevisionId: v.string(),
      pageId: v.string(),
      tileNo: v.number(),
      disposition: v.nullable(v.string()),
      reasonCode: v.nullable(v.string()),
      evidenceBbox: v.nullable(v.array(v.number())),
      decisionId: v.nullable(v.string()),
      decidedBy: v.nullable(v.string()),
    })
  ),
  extractionItem: v.nullable(
    v.object({
      id: v.string(),
      rawExtractionId: v.string(),
      campaignPageId: v.string(),
      tileNo: v.number(),
      rawName: v.string(),
      normalizedName: v.string(),
      rawBrand: v.nullable(v.string()),
      normalizedBrand: v.string(),
      sizeRaw: v.nullable(v.string()),
      sizeValue: v.nullable(v.number()),
      sizeUnit: v.nullable(sizeUnitSchema),
      packCount: v.number(),
      packLabel: v.nullable(v.string()),
      form: v.nullable(v.string()),
      variant: v.nullable(v.string()),
      shelfPriceIdr: v.nullable(v.number()),
      originalPriceIdr: v.nullable(v.number()),
      memberPriceIdr: v.nullable(v.number()),
      validFrom: v.nullable(v.string()),
      validUntil: v.nullable(v.string()),
      expectedDisposition: v.string(),
      validatorWarnings: v.array(v.string()),
      identityDisposition: v.string(),
      matchedProductId: v.nullable(v.string()),
      evidenceBbox: v.nullable(v.array(v.number())),
      payloadJson: v.unknown(),
    })
  ),
  canonicalization: v.optional(
    v.nullable(
      v.object({
        id: v.string(),
        extractionItemId: v.string(),
        providerCallId: v.string(),
        promptVersionId: v.string(),
        brand: v.nullable(v.string()),
        name: v.string(),
        variant: v.nullable(v.string()),
        sizeValue: v.nullable(v.number()),
        sizeUnit: v.nullable(sizeUnitSchema),
        packCount: v.number(),
        sizeLabel: v.nullable(v.string()),
        packLabel: v.nullable(canonicalPackLabelSchema),
        form: v.nullable(v.string()),
        isMultiSizeBundle: v.boolean(),
        suggestedSplitSkus: v.array(suggestedSplitSkuSchema),
        notes: v.nullable(v.string()),
        createdAt: v.string(),
      })
    )
  ),
  offer: v.nullable(
    v.object({
      id: v.string(),
      offerId: v.string(),
      sourceTileId: v.string(),
      sourceLine: v.number(),
      offerSeq: v.number(),
      campaignRevisionId: v.string(),
      productId: v.nullable(v.string()),
      state: v.string(),
      validFrom: v.nullable(v.string()),
      validUntilInclusive: v.nullable(v.string()),
      memberRequired: v.boolean(),
      multiBuyQuantity: v.nullable(v.number()),
      multiBuyTotal: v.nullable(v.boolean()),
      quantityLimit: v.nullable(v.number()),
      referenceBasis: v.nullable(v.string()),
      referenceAmount: v.nullable(v.number()),
      promoLabels: v.array(v.string()),
      multiBuy: v.unknown(),
      paymentOrChannelCondition: v.nullable(v.string()),
      regionalNote: v.nullable(v.string()),
      quantityLimitDetail: v.unknown(),
      pwpMinSpendIdr: v.optional(v.nullable(v.number())),
      version: v.number(),
      prices: v.array(
        v.object({
          basis: priceBasisSchema,
          amount: v.number(),
          perUnitBasis: v.nullable(v.string()),
        })
      ),
      regionIds: v.array(v.string()),
      evidenceSha256s: v.array(v.string()),
    })
  ),
  splitLineItem: v.nullable(
    v.object({
      offerId: v.string(),
      offerVersionId: v.string(),
      identityTaskId: v.string(),
      sourceLine: v.number(),
      name: v.string(),
      brand: v.nullable(v.string()),
      sizeRaw: v.nullable(v.string()),
      sizeValue: v.nullable(v.number()),
      sizeUnit: v.nullable(sizeUnitSchema),
      packCount: v.number(),
      packLabel: v.nullable(v.string()),
      form: v.nullable(v.string()),
      variant: v.nullable(v.string()),
    })
  ),
  identityCandidates: v.array(
    v.object({
      rank: v.number(),
      productId: v.string(),
      name: v.string(),
      brand: v.nullable(v.string()),
      sizeLabel: v.nullable(v.string()),
      sizeValue: v.nullable(v.number()),
      sizeUnit: v.nullable(sizeUnitSchema),
      packCount: v.number(),
      packLabel: v.nullable(v.string()),
      form: v.nullable(v.string()),
      variant: v.nullable(v.string()),
      categorySlug: v.nullable(v.string()),
      approved: v.boolean(),
      trgmSimilarity: v.number(),
      aliasSimilarity: v.nullable(v.number()),
      blockingPassed: v.boolean(),
      blockingReasons: v.array(v.string()),
    })
  ),
  product: v.nullable(
    v.object({
      id: v.string(),
      name: v.string(),
      brand: v.nullable(v.string()),
      sizeLabel: v.nullable(v.string()),
      sizeValue: v.nullable(v.number()),
      sizeUnit: v.nullable(v.string()),
      packCount: v.number(),
      packLabel: v.nullable(v.string()),
      form: v.nullable(v.string()),
      variant: v.nullable(v.string()),
      categorySlug: v.nullable(v.string()),
      imageSha256Hex: v.nullable(v.string()),
      imageUrl: v.nullable(v.string()),
      imageKind: v.nullable(v.string()),
      approvedBy: v.nullable(v.string()),
      approvedAt: v.nullable(v.string()),
      version: v.number(),
    })
  ),
  categorySuggestion: v.nullable(
    v.object({
      id: v.string(),
      taxonomyVersion: v.string(),
      suggestedSlug: v.string(),
      confidence: v.number(),
      lowConfidence: v.boolean(),
      probabilities: v.nullable(v.record(v.string(), v.number())),
      inputModality: v.optional(categoryInputModalitySchema),
      status: v.picklist(['pending', 'accepted', 'overridden', 'rejected']),
    })
  ),
  imageCandidates: v.array(
    v.object({
      id: v.string(),
      targetType: v.picklist(['product', 'extraction_item']),
      productId: v.nullable(v.string()),
      extractionItemId: v.nullable(v.string()),
      sha256Hex: v.string(),
      url: v.nullable(v.string()),
      source: v.picklist(['open_food_facts', 'gemini_search_grounding', 'manual_upload']),
      sourceUrl: v.string(),
      attribution: v.string(),
      sourceBrand: v.nullable(v.string()),
      brandMatchStatus: v.picklist(['matched', 'unverified', 'mismatch', 'unbranded_illustrative']),
      imageKind: imageKindSchema,
      width: v.number(),
      height: v.number(),
      status: v.picklist(['pending', 'selected', 'rejected']),
    })
  ),
  publicationBatch: v.nullable(
    v.object({
      id: v.string(),
      state: v.string(),
      version: v.number(),
      manifestHashHex: v.string(),
      preview: publicationPreviewSchema,
    })
  ),
  availableCategories: v.array(
    v.object({
      taxonomyVersion: v.string(),
      slug: v.string(),
      criteria: v.string(),
      displayOrder: v.number(),
    })
  ),
})

export const extractionDecisionResponseSchema = v.object({
  decisionId: v.string(),
  disposition: v.picklist(['accepted', 'rejected', 'blocker']),
  createdOffers: v.optional(
    v.array(
      v.object({
        offerId: v.string(),
        offerVersionId: v.string(),
        identityTaskId: v.string(),
        sourceLine: v.number(),
      })
    )
  ),
})

export const reopenTaskResponseSchema = v.object({
  decisionId: v.string(),
  taskId: v.string(),
  state: v.literal('open'),
  version: v.number(),
  restoredDisposition: v.nullable(v.picklist(['accepted', 'rejected', 'blocker', 'quarantined'])),
  restoredReasonCode: v.nullable(v.string()),
})

export const identityDecisionResponseSchema = v.object({
  decisionId: v.string(),
  productId: v.nullable(v.string()),
  offerVersionId: v.string(),
  offerAccepted: v.boolean(),
  createdOffers: v.optional(
    v.array(
      v.object({
        offerId: v.string(),
        offerVersionId: v.string(),
        identityTaskId: v.string(),
        sourceLine: v.number(),
      })
    )
  ),
})

export const manualProductImageResponseSchema = v.object({
  decisionId: v.string(),
  productId: v.string(),
  productVersion: v.number(),
  sha256Hex: v.string(),
  url: v.nullable(v.string()),
  imageKind: imageKindSchema,
  width: v.number(),
  height: v.number(),
  mimeType: v.picklist(['image/jpeg', 'image/png', 'image/webp']),
})

export const clearProductImageResponseSchema = v.object({
  decisionId: v.nullable(v.string()),
  productId: v.string(),
  productVersion: v.number(),
  cleared: v.boolean(),
})

export const categoryDecisionResponseSchema = v.object({
  decisionId: v.string(),
  productId: v.string(),
  categorySlug: v.nullable(v.string()),
  suggestionStatus: v.nullable(v.picklist(['accepted', 'overridden', 'rejected'])),
})

export const completeRevisionResponseSchema = v.object({
  revisionId: v.string(),
  coverageState: v.literal('complete'),
  version: v.number(),
  decisionId: v.string(),
})

export const bulkAcceptRevisionResponseSchema = v.object({
  revisionId: v.string(),
  extractionAccepted: v.number(),
  extractionRejected: v.number(),
  identityCreated: v.number(),
  identityAttached: v.number(),
  categoryDecided: v.number(),
  skipped: v.array(
    v.object({
      taskId: v.string(),
      queue: v.string(),
      reason: v.string(),
    })
  ),
  remainingOpen: v.number(),
})

export const draftPublicationBatchResponseSchema = v.object({
  batch: v.object({
    id: v.string(),
    state: v.literal('draft'),
    version: v.number(),
    manifestHashHex: v.string(),
    items: v.array(manifestItemBodySchema),
    reviewTaskId: v.string(),
  }),
  preview: publicationPreviewSchema,
})

export const approvePublicationBatchResponseSchema = v.object({
  batchId: v.string(),
  state: v.literal('approved'),
  version: v.number(),
  manifestHashHex: v.string(),
  decisionId: v.string(),
})

export const commitPublicationBatchResponseSchema = v.object({
  batchId: v.string(),
  published: v.array(v.string()),
  withdrawn: v.array(v.string()),
  alreadyPublished: v.boolean(),
  version: v.number(),
  decisionId: v.string(),
})

export const sourceVisibilityResponseSchema = v.object({
  storeSourceId: v.string(),
  publicVisibility: sourceVisibilitySchema,
  version: v.number(),
})

export const storeCertificationSummarySchema = v.object({
  id: v.string(),
  certifiedBy: v.string(),
  scope: v.string(),
  createdAt: v.string(),
})

export const adminStoreSourceSchema = v.object({
  id: v.string(),
  storeCode: v.string(),
  name: v.string(),
  pluginSlug: v.string(),
  retailerId: v.string(),
  retailerSlug: v.string(),
  retailerName: v.string(),
  regionId: v.nullable(v.string()),
  regionCode: v.nullable(v.string()),
  regionName: v.nullable(v.string()),
  runMode: sourceModeSchema,
  publicVisibility: sourceVisibilitySchema,
  certificationState: sourceCertificationStateSchema,
  runnable: v.boolean(),
  version: v.number(),
  latestCertification: v.nullable(storeCertificationSummarySchema),
})

export const adminSourcesResponseSchema = v.object({
  sources: v.array(adminStoreSourceSchema),
})

export const sourceCertifyResponseSchema = v.object({
  storeSourceId: v.string(),
  certificationState: sourceCertificationStateSchema,
  version: v.number(),
  certification: storeCertificationSummarySchema,
})

export const sourceRunModeResponseSchema = v.object({
  storeSourceId: v.string(),
  runMode: sourceModeSchema,
  version: v.number(),
})

export const reviewTimeResponseSchema = v.object({
  entry: v.object({
    id: v.string(),
    revisionId: v.string(),
    reviewerUserId: v.string(),
    queue: reviewQueueSchema,
    durationSeconds: v.number(),
    recordedAt: v.string(),
  }),
})

export const campaignRevisionReportResponseSchema = v.object({
  campaign: v.object({
    campaignId: v.string(),
    revisionId: v.string(),
    revisionNo: v.number(),
    version: v.number(),
    coverageState: v.string(),
    title: v.nullable(v.string()),
    validFrom: v.nullable(v.string()),
    validUntilInclusive: v.nullable(v.string()),
    discoveredPages: v.number(),
    capturedPages: v.number(),
    discoveredTiles: v.nullable(v.number()),
    storeSourceId: v.string(),
    storeCode: v.string(),
    storeName: v.string(),
    retailerId: v.string(),
    retailerSlug: v.string(),
    retailerName: v.string(),
  }),
  quality: v.object({
    rawExtractions: v.object({
      total: v.number(),
      parsed: v.number(),
      invalidJson: v.number(),
      schemaFailed: v.number(),
    }),
    tiles: v.object({
      total: v.number(),
      accepted: v.number(),
      rejected: v.number(),
      blocker: v.number(),
      quarantined: v.number(),
      undecided: v.number(),
    }),
    offers: v.object({
      total: v.number(),
      draft: v.number(),
      pendingReview: v.number(),
      accepted: v.number(),
      superseded: v.number(),
      rejected: v.number(),
    }),
    identityDispositions: v.object({
      attachExistingApproved: v.number(),
      newProductRequiresApproval: v.number(),
      ambiguousRequiresReview: v.number(),
      multiVariantQuarantine: v.number(),
    }),
    categoryCoverage: v.object({
      acceptedOfferCount: v.number(),
      categorizedAcceptedOfferCount: v.number(),
      uncategorizedAcceptedOfferCount: v.number(),
    }),
    imageCoverage: v.object({
      acceptedOfferCount: v.number(),
      exactPackshotCount: v.number(),
      illustrativePlaceholderCount: v.number(),
      missingImageCount: v.number(),
    }),
    exclusions: v.array(codedExclusionSchema),
  }),
  costs: v.object({
    callCount: v.number(),
    succeededCalls: v.number(),
    failedCalls: v.number(),
    unknownCostCallCount: v.number(),
    totalCostUsd: v.nullable(v.number()),
    costPerAcceptedOfferUsd: v.nullable(v.number()),
    inputTokens: v.number(),
    outputTokens: v.number(),
    thinkingTokens: v.number(),
    cachedInputTokens: v.number(),
  }),
  operations: v.object({
    acceptedOfferCount: v.number(),
    decisionCount: v.number(),
    reviewTimeSeconds: v.number(),
    reviewMinutes: v.number(),
    reviewTimeByQueue: v.record(v.string(), v.number()),
  }),
})

export const compactReviewRowSchema = v.object({
  taskId: v.string(),
  subjectType: v.picklist(['extraction_item', 'offer_version']),
  subjectId: v.string(),
  expectedVersion: v.number(),
  pageNo: v.number(),
  tileNo: v.number(),
  sourceLine: v.number(),
  brochurePage: v.object({
    pageId: v.string(),
    pageNo: v.number(),
    sha256Hex: v.string(),
    publicUrl: v.nullable(v.string()),
    mimeType: v.string(),
  }),
  evidenceBbox: v.nullable(v.array(v.number())),
  rawName: v.string(),
  canonical: v.object({
    brand: v.nullable(v.string()),
    name: v.string(),
    variant: v.nullable(v.string()),
    sizeValue: v.nullable(v.number()),
    sizeUnit: v.nullable(sizeUnitSchema),
    packCount: v.number(),
    sizeLabel: v.nullable(v.string()),
    packLabel: v.nullable(v.string()),
    form: v.nullable(v.string()),
  }),
  prices: v.array(
    v.object({
      basis: priceBasisSchema,
      amount: v.number(),
      perUnitBasis: v.nullable(v.string()),
    })
  ),
  referenceAmount: v.nullable(v.number()),
  memberRequired: v.boolean(),
  recommendedAction: v.picklist(['create_and_approve_product', 'attach_existing_product']),
  recommendedProduct: v.nullable(
    v.object({
      id: v.string(),
      name: v.string(),
      brand: v.nullable(v.string()),
      sizeLabel: v.nullable(v.string()),
      packLabel: v.nullable(v.string()),
      variant: v.nullable(v.string()),
      form: v.nullable(v.string()),
      categorySlug: v.nullable(v.string()),
      imageSha256Hex: v.nullable(v.string()),
      imageUrl: v.nullable(v.string()),
      similarity: v.number(),
    })
  ),
  recommendedImageCandidateId: v.nullable(v.string()),
  imageCandidates: v.array(
    v.object({
      id: v.string(),
      sha256Hex: v.string(),
      url: v.nullable(v.string()),
      brandMatchStatus: v.picklist(['matched', 'unverified', 'mismatch', 'unbranded_illustrative']),
      imageKind: imageKindSchema,
      source: v.picklist(['open_food_facts', 'gemini_search_grounding', 'manual_upload']),
      width: v.number(),
      height: v.number(),
    })
  ),
  recommendedCategorySlug: v.nullable(v.string()),
  categoryConfidence: v.nullable(v.number()),
  categoryInputModality: v.nullable(categoryInputModalitySchema),
  cleanReadyReasons: v.array(v.string()),
})

export const compactReviewQueueResponseSchema = v.object({
  revisionId: v.string(),
  cleanReady: v.array(compactReviewRowSchema),
  needsAttentionCount: v.number(),
  counts: queueCountsSchema,
})

export const batchApproveSelectedResponseSchema = v.object({
  revisionId: v.string(),
  approved: v.array(
    v.object({
      taskId: v.string(),
      decisionId: v.string(),
      productId: v.string(),
      action: v.picklist(['created', 'attached']),
      offerAccepted: v.boolean(),
    })
  ),
  failed: v.array(
    v.object({
      taskId: v.string(),
      code: v.string(),
      message: v.string(),
    })
  ),
  remainingCleanReady: v.number(),
  remainingTotalOpen: v.number(),
})

export const patchAdminProductResponseSchema = v.object({
  product: v.object({
    id: v.string(),
    name: v.string(),
    brand: v.nullable(v.string()),
    sizeLabel: v.nullable(v.string()),
    sizeValue: v.nullable(v.number()),
    sizeUnit: v.nullable(v.string()),
    packCount: v.number(),
    packLabel: v.nullable(v.string()),
    form: v.nullable(v.string()),
    variant: v.nullable(v.string()),
    categorySlug: v.nullable(v.string()),
    taxonomyVersion: v.string(),
    imageSha256Hex: v.nullable(v.string()),
    imageUrl: v.nullable(v.string()),
    imageKind: v.nullable(v.string()),
    approvedBy: v.nullable(v.string()),
    approvedAt: v.nullable(v.string()),
    mergedIntoProductId: v.nullable(v.string()),
    mergedAt: v.nullable(v.string()),
    version: v.number(),
  }),
})

export const adminProductListItemSchema = v.object({
  id: v.string(),
  name: v.string(),
  brand: v.nullable(v.string()),
  sizeLabel: v.nullable(v.string()),
  sizeValue: v.nullable(v.number()),
  sizeUnit: v.nullable(v.string()),
  packCount: v.number(),
  packLabel: v.nullable(v.string()),
  form: v.nullable(v.string()),
  variant: v.nullable(v.string()),
  categorySlug: v.nullable(v.string()),
  taxonomyVersion: v.string(),
  imageSha256Hex: v.nullable(v.string()),
  imageUrl: v.nullable(v.string()),
  imageKind: v.nullable(v.string()),
  approvedBy: v.nullable(v.string()),
  approvedAt: v.nullable(v.string()),
  mergedIntoProductId: v.nullable(v.string()),
  mergedAt: v.nullable(v.string()),
  mergedBy: v.nullable(v.string()),
  version: v.number(),
  liveOfferCount: v.number(),
  hiddenOfferCount: v.number(),
  totalOfferCount: v.number(),
  activeAliasCount: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
})

export const adminProductsResponseSchema = v.object({
  items: v.array(adminProductListItemSchema),
  total: v.number(),
  page: v.number(),
  limit: v.number(),
})

export const adminProductAliasSchema = v.object({
  id: v.string(),
  retailerId: v.nullable(v.string()),
  retailerName: v.nullable(v.string()),
  rawAlias: v.string(),
  normalizedAlias: v.string(),
  sizeValue: v.nullable(v.number()),
  sizeUnit: v.nullable(v.string()),
  packCount: v.number(),
  form: v.nullable(v.string()),
  variant: v.nullable(v.string()),
  approvedBy: v.string(),
  approvedAt: v.string(),
  revokedAt: v.nullable(v.string()),
  createdAt: v.string(),
})

export const adminProductOfferSummarySchema = v.object({
  offerId: v.string(),
  offerVersionId: v.string(),
  offerState: v.string(),
  pointerStatus: v.picklist(['live', 'hidden', 'unpublished']),
  storeSourceId: v.string(),
  storeName: v.string(),
  campaignTitle: v.string(),
  validFrom: v.nullable(v.string()),
  validUntilInclusive: v.nullable(v.string()),
  prices: v.array(
    v.object({
      basis: priceBasisSchema,
      amount: v.number(),
      perUnitBasis: v.nullable(v.string()),
    })
  ),
})

export const adminProductDetailResponseSchema = v.object({
  product: v.object({
    id: v.string(),
    name: v.string(),
    brand: v.nullable(v.string()),
    normalizedName: v.string(),
    normalizedBrand: v.string(),
    sizeLabel: v.nullable(v.string()),
    sizeValue: v.nullable(v.number()),
    sizeUnit: v.nullable(v.string()),
    packCount: v.number(),
    packLabel: v.nullable(v.string()),
    form: v.nullable(v.string()),
    variant: v.nullable(v.string()),
    categorySlug: v.nullable(v.string()),
    taxonomyVersion: v.string(),
    imageSha256Hex: v.nullable(v.string()),
    imageUrl: v.nullable(v.string()),
    imageKind: v.nullable(v.string()),
    approvedBy: v.nullable(v.string()),
    approvedAt: v.nullable(v.string()),
    mergedIntoProductId: v.nullable(v.string()),
    mergedAt: v.nullable(v.string()),
    mergedBy: v.nullable(v.string()),
    version: v.number(),
    createdAt: v.string(),
    updatedAt: v.string(),
  }),
  counts: v.object({
    liveOfferCount: v.number(),
    hiddenOfferCount: v.number(),
    unpublishedAcceptedOfferCount: v.number(),
    pendingOfferCount: v.number(),
    totalOfferCount: v.number(),
    activeAliasCount: v.number(),
    mergedFromCount: v.number(),
  }),
  aliases: v.array(adminProductAliasSchema),
  recentOffers: v.array(adminProductOfferSummarySchema),
  mergedFromProductIds: v.array(v.string()),
  mergedIntoProduct: v.nullable(
    v.object({
      id: v.string(),
      name: v.string(),
      brand: v.nullable(v.string()),
      categorySlug: v.nullable(v.string()),
      version: v.number(),
    })
  ),
})

export const mergeAdminProductResponseSchema = v.object({
  sourceProductId: v.string(),
  targetProductId: v.string(),
  sourceVersion: v.number(),
  targetVersion: v.number(),
  mergedAt: v.string(),
  decisionId: v.string(),
  publicationBatchId: v.nullable(v.string()),
  repointed: v.object({
    liveOffersPublished: v.number(),
    hiddenOrNonPublicOffersRepointed: v.number(),
    unpublishedAcceptedOffersRepointed: v.number(),
    pendingOfferVersionsRepointed: v.number(),
    aliasesMigrated: v.number(),
    sourceAliasCreated: v.boolean(),
    imageCandidatesCloned: v.number(),
    imageCandidatesRejected: v.number(),
    categorySuggestionsRejected: v.number(),
    openProductTasksClosed: v.number(),
    watchlistItemsRepointed: v.number(),
    watchlistItemsDeduped: v.number(),
    listItemsRepointed: v.number(),
    pantryItemsRepointed: v.number(),
  }),
  backfilledOnTarget: v.object({
    categorySlug: v.nullable(v.string()),
    imageSha256Hex: v.nullable(v.string()),
  }),
  targetProduct: patchAdminProductResponseSchema.entries.product,
})

// --- Auto-Publish, Live Offers, and Issue Reports (#961) ---

export const offerIdParamSchema = v.object({
  offerId: uuidSchema,
})

export const reportIdParamSchema = v.object({
  reportId: uuidSchema,
})

export const autoPublishRevisionBodySchema = v.optional(
  v.strictObject({
    maxTasks: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(200))),
  })
)

export const autoPublishRevisionResponseSchema = v.object({
  revisionId: v.string(),
  publishedCount: v.number(),
  autoSplitCount: v.number(),
  validityBackfilledCount: v.number(),
  heldCount: v.number(),
  remainingCount: v.number(),
  batchId: v.nullable(v.string()),
  revisionCompleted: v.boolean(),
})

export const adminLiveOffersQuerySchema = v.object({
  status: v.optional(v.picklist(['live', 'hidden'])),
  q: v.optional(v.pipe(v.string(), v.maxLength(100))),
  storeSourceId: v.optional(uuidSchema),
  hasOpenReports: v.optional(v.picklist(['true', 'false'])),
  page: v.optional(v.pipe(v.string(), v.regex(/^[1-9]\d{0,5}$/))),
  limit: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d{1,3}$/, 'limit must be an integer between 1 and 100'),
      v.check((val) => {
        const n = Number(val)
        return n >= 1 && n <= 100
      }, 'limit must be between 1 and 100')
    )
  ),
})

export const adminLiveOfferRowSchema = v.object({
  offerId: v.string(),
  offerVersionId: v.string(),
  publishedByBatchId: v.string(),
  campaignId: v.string(),
  campaignRevisionId: v.string(),
  campaignTitle: v.string(),
  storeSourceId: v.string(),
  storeName: v.string(),
  retailerName: v.string(),
  productId: v.nullable(v.string()),
  productName: v.nullable(v.string()),
  productBrand: v.nullable(v.string()),
  productSizeLabel: v.nullable(v.string()),
  productCategorySlug: v.nullable(v.string()),
  validFrom: v.nullable(v.string()),
  validUntilInclusive: v.nullable(v.string()),
  memberRequired: v.boolean(),
  pwpMinSpendIdr: v.nullable(v.number()),
  promoLabels: v.array(v.string()),
  paymentOrChannelCondition: v.nullable(v.string()),
  regionalNote: v.nullable(v.string()),
  referenceBasis: v.nullable(v.string()),
  referenceAmount: v.nullable(v.number()),
  prices: v.array(
    v.object({
      basis: priceBasisSchema,
      amount: v.number(),
      perUnitBasis: v.nullable(v.string()),
    })
  ),
  openReportCount: v.number(),
  version: v.number(),
  decidedAt: v.nullable(v.string()),
  withdrawnAt: v.nullable(v.string()),
})

export const adminLiveOffersResponseSchema = v.object({
  items: v.array(adminLiveOfferRowSchema),
  total: v.number(),
  page: v.number(),
  limit: v.number(),
})

export const patchLiveOfferBodySchema = v.strictObject({
  prices: v.optional(v.pipe(v.array(priceEditSchema), v.minLength(1), v.maxLength(2))),
  validFrom: v.optional(strictDateSchema),
  validUntilInclusive: v.optional(strictDateSchema),
  pwpMinSpendIdr: v.optional(
    v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100_000_000)))
  ),
  promoLabels: v.optional(v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(120)))),
  paymentOrChannelCondition: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(240)))),
  regionalNote: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(240)))),
  memberRequired: v.optional(v.boolean()),
  originalPrice: v.optional(v.nullable(originalPriceEditSchema)),
})

export const patchLiveOfferResponseSchema = v.object({
  offerId: v.string(),
  previousOfferVersionId: v.string(),
  offerVersionId: v.string(),
  offerSeq: v.number(),
  batchId: v.string(),
})

export const hideLiveOfferBodySchema = v.optional(
  v.strictObject({
    notes: v.optional(v.pipe(v.string(), v.maxLength(500))),
  })
)

export const hideLiveOfferResponseSchema = v.object({
  offerId: v.string(),
  batchId: v.string(),
  withdrawn: v.literal(true),
})

export const restoreLiveOfferBodySchema = v.optional(
  v.strictObject({
    notes: v.optional(v.pipe(v.string(), v.maxLength(500))),
  })
)

export const restoreLiveOfferResponseSchema = v.object({
  offerId: v.string(),
  offerVersionId: v.string(),
  batchId: v.string(),
  restored: v.literal(true),
})

export const adminReportsQuerySchema = v.object({
  status: v.optional(v.picklist(['open', 'resolved', 'dismissed', 'all'])),
  offerId: v.optional(uuidSchema),
  page: v.optional(v.pipe(v.string(), v.regex(/^[1-9]\d{0,5}$/))),
  limit: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d{1,3}$/, 'limit must be an integer between 1 and 100'),
      v.check((val) => {
        const n = Number(val)
        return n >= 1 && n <= 100
      }, 'limit must be between 1 and 100')
    )
  ),
})

export const adminOfferIssueReportSchema = v.object({
  id: v.string(),
  offerId: v.string(),
  offerVersionId: v.nullable(v.string()),
  reason: v.picklist([
    'wrong_price',
    'wrong_name',
    'wrong_image',
    'wrong_category',
    'expired_or_unavailable',
    'wrong_condition',
    'other',
  ]),
  notes: v.nullable(v.string()),
  reporterUserId: v.nullable(v.string()),
  status: v.picklist(['open', 'resolved', 'dismissed']),
  resolvedBy: v.nullable(v.string()),
  resolvedAt: v.nullable(v.string()),
  createdAt: v.string(),
  productName: v.nullable(v.string()),
  productBrand: v.nullable(v.string()),
  storeName: v.nullable(v.string()),
  campaignTitle: v.nullable(v.string()),
})

export const adminReportsResponseSchema = v.object({
  items: v.array(adminOfferIssueReportSchema),
  total: v.number(),
  page: v.number(),
  limit: v.number(),
})

export const resolveReportBodySchema = v.strictObject({
  status: v.picklist(['resolved', 'dismissed']),
})

export const resolveReportResponseSchema = v.object({
  id: v.string(),
  offerId: v.string(),
  status: v.picklist(['open', 'resolved', 'dismissed']),
  resolvedBy: v.nullable(v.string()),
  resolvedAt: v.nullable(v.string()),
})

// --- Held Tiles Rescue List, Brochure Map & Rescue-Publish (#964) ---

export const sourceTileIdParamSchema = v.object({
  sourceTileId: uuidSchema,
})

export const revisionPageParamsSchema = v.object({
  revisionId: uuidSchema,
  pageNo: v.pipe(v.string(), v.regex(/^[1-9]\d{0,3}$/, 'pageNo must be a positive integer')),
})

export const heldTilesQuerySchema = v.object({
  reason: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80))),
  q: v.optional(v.pipe(v.string(), v.maxLength(100))),
  pageNo: v.optional(v.pipe(v.string(), v.regex(/^[1-9]\d{0,3}$/, 'pageNo must be positive'))),
  limit: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d{1,3}$/, 'limit must be an integer between 1 and 200'),
      v.check((val) => {
        const n = Number(val)
        return n >= 1 && n <= 200
      }, 'limit must be between 1 and 200')
    )
  ),
  offset: v.optional(
    v.pipe(v.string(), v.regex(/^\d{1,7}$/, 'offset must be a non-negative integer'))
  ),
})

export const adminHeldTileCategorySuggestionSchema = v.object({
  suggestedSlug: v.string(),
  confidence: v.number(),
  lowConfidence: v.boolean(),
  status: v.string(),
})

export const adminHeldTileImageCandidateSchema = v.object({
  id: v.string(),
  sha256Hex: v.string(),
  url: v.nullable(v.string()),
  source: v.string(),
  sourceUrl: v.string(),
  attribution: v.string(),
  brandMatchStatus: v.string(),
  imageKind: v.string(),
  status: v.string(),
})

export const adminHeldTileSchema = v.object({
  sourceTileId: v.string(),
  campaignRevisionId: v.string(),
  pageId: v.string(),
  pageNo: v.number(),
  tileNo: v.number(),
  disposition: v.string(),
  reasonCode: v.nullable(v.string()),
  validatorWarnings: v.array(v.string()),
  evidenceBbox: v.nullable(v.tuple([v.number(), v.number(), v.number(), v.number()])),
  pagePublicUrl: v.nullable(v.string()),
  pageSourceUrl: v.nullable(v.string()),
  rawName: v.nullable(v.string()),
  canonicalName: v.nullable(v.string()),
  canonicalBrand: v.nullable(v.string()),
  canonicalSizeLabel: v.nullable(v.string()),
  canonicalPackLabel: v.nullable(v.string()),
  canonicalVariant: v.nullable(v.string()),
  sizeValue: v.nullable(v.number()),
  sizeUnit: v.nullable(v.string()),
  packCount: v.nullable(v.number()),
  form: v.nullable(v.string()),
  shelfPriceIdr: v.nullable(v.number()),
  memberPriceIdr: v.nullable(v.number()),
  originalPriceIdr: v.nullable(v.number()),
  pwpMinSpendIdr: v.nullable(v.number()),
  memberRequired: v.boolean(),
  promoLabels: v.array(v.string()),
  paymentOrChannelCondition: v.nullable(v.string()),
  regionalNote: v.nullable(v.string()),
  validFrom: v.nullable(v.string()),
  validUntilInclusive: v.nullable(v.string()),
  campaignValidFrom: v.nullable(v.string()),
  campaignValidUntilInclusive: v.nullable(v.string()),
  isMultiSizeBundle: v.boolean(),
  suggestedSplitSkus: v.array(suggestedSplitSkuSchema),
  categorySuggestion: v.nullable(adminHeldTileCategorySuggestionSchema),
  topImageCandidate: v.nullable(adminHeldTileImageCandidateSchema),
  reviewTaskId: v.nullable(v.string()),
})

export const adminHeldTilesResponseSchema = v.object({
  total: v.number(),
  reasonCounts: v.record(v.string(), v.number()),
  items: v.array(adminHeldTileSchema),
})

export const adminRevisionPagesResponseSchema = v.object({
  revisionId: v.string(),
  campaignTitle: v.string(),
  coverageState: v.string(),
  sourceCaption: v.nullable(v.string()),
  sourcePermalink: v.nullable(v.string()),
  pages: v.array(
    v.object({
      pageId: v.string(),
      pageNo: v.number(),
      publicUrl: v.nullable(v.string()),
      sourceUrl: v.nullable(v.string()),
      attribution: v.nullable(v.string()),
      tileCount: v.number(),
      publishedCount: v.number(),
      heldCount: v.number(),
      pendingCount: v.number(),
    })
  ),
})

export const adminBrochureTileSchema = v.object({
  sourceTileId: v.string(),
  tileNo: v.number(),
  evidenceBbox: v.nullable(v.tuple([v.number(), v.number(), v.number(), v.number()])),
  status: v.picklist(['published', 'held', 'pending']),
  reasonCode: v.nullable(v.string()),
  validatorWarnings: v.array(v.string()),
  rawName: v.nullable(v.string()),
  canonicalName: v.nullable(v.string()),
  liveOffers: v.array(adminLiveOfferRowSchema),
  heldDetail: v.nullable(adminHeldTileSchema),
})

export const adminRevisionPageTilesResponseSchema = v.object({
  revisionId: v.string(),
  page: v.object({
    pageId: v.string(),
    pageNo: v.number(),
    publicUrl: v.nullable(v.string()),
    sourceUrl: v.nullable(v.string()),
    attribution: v.nullable(v.string()),
  }),
  tiles: v.array(adminBrochureTileSchema),
})

const rescuePriceEditSchema = v.strictObject({
  basis: priceBasisSchema,
  amountIdr: v.pipe(v.number(), v.integer(), v.minValue(100), v.maxValue(50_000_000)),
  perUnitBasis: v.optional(
    v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(40)))
  ),
})

const rescueOriginalPriceSchema = v.strictObject({
  amountIdr: v.pipe(v.number(), v.integer(), v.minValue(100), v.maxValue(50_000_000)),
  referenceBasis: v.optional(v.picklist(['printed_original', 'dated_prior_approved'])),
})

const rescueProductSchema = v.pipe(
  v.strictObject({
    name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(240)),
    brand: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(120)))),
    sizeValue: v.optional(v.nullable(v.pipe(v.number(), v.finite(), v.gtValue(0)))),
    sizeUnit: v.optional(v.nullable(sizeUnitSchema)),
    sizeLabel: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(80)))),
    packCount: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1000))),
    packLabel: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(40)))),
    form: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(80)))),
    variant: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(120)))),
    categorySlug: v.optional(
      v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)))
    ),
  }),
  v.check(
    (p) => (p.sizeValue != null) === (p.sizeUnit != null),
    'sizeValue and sizeUnit must be both null or both non-null'
  )
)

export const rescuePublishBodySchema = v.pipe(
  v.strictObject({
    productId: v.optional(uuidSchema),
    product: v.optional(rescueProductSchema),
    selectedImageCandidateId: v.optional(v.nullable(uuidSchema)),
    prices: v.pipe(v.array(rescuePriceEditSchema), v.minLength(1), v.maxLength(2)),
    validFrom: strictDateSchema,
    validUntilInclusive: strictDateSchema,
    memberRequired: v.optional(v.boolean()),
    originalPrice: v.optional(v.nullable(rescueOriginalPriceSchema)),
    pwpMinSpendIdr: v.optional(
      v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100_000_000)))
    ),
    promoLabels: v.optional(
      v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(120)))
    ),
    paymentOrChannelCondition: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(240)))),
    regionalNote: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(240)))),
  }),
  v.check(
    (b) => (b.productId !== undefined) !== (b.product !== undefined),
    'provide exactly one of productId or product'
  ),
  v.check((b) => b.validFrom <= b.validUntilInclusive, 'validFrom must be <= validUntilInclusive')
)

export const rescuePublishResponseSchema = v.object({
  offerId: v.string(),
  offerVersionId: v.string(),
  productId: v.string(),
  batchId: v.string(),
})

const rescueSplitLineSchema = v.pipe(
  v.strictObject({
    productId: v.optional(uuidSchema),
    name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(240)),
    brand: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(120)))),
    sizeValue: v.optional(v.nullable(v.pipe(v.number(), v.finite(), v.gtValue(0)))),
    sizeUnit: v.optional(v.nullable(sizeUnitSchema)),
    sizeLabel: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(80)))),
    packCount: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1000))),
    packLabel: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(40)))),
    form: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(80)))),
    variant: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(120)))),
    categorySlug: v.optional(
      v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)))
    ),
    prices: v.pipe(v.array(rescuePriceEditSchema), v.minLength(1), v.maxLength(2)),
    validFrom: strictDateSchema,
    validUntilInclusive: strictDateSchema,
    memberRequired: v.optional(v.boolean()),
    originalPrice: v.optional(v.nullable(rescueOriginalPriceSchema)),
    pwpMinSpendIdr: v.optional(
      v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100_000_000)))
    ),
    promoLabels: v.optional(
      v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(120)))
    ),
    paymentOrChannelCondition: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(240)))),
    regionalNote: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(240)))),
  }),
  v.check(
    (line) => (line.sizeValue != null) === (line.sizeUnit != null),
    'sizeValue and sizeUnit must be both null or both non-null'
  ),
  v.check(
    (line) => line.validFrom <= line.validUntilInclusive,
    'validFrom must be <= validUntilInclusive'
  )
)

export const rescueSplitPublishBodySchema = v.strictObject({
  lines: v.pipe(v.array(rescueSplitLineSchema), v.minLength(2), v.maxLength(20)),
})

export const rescueSplitPublishResponseSchema = v.object({
  batchId: v.string(),
  published: v.array(
    v.object({
      offerId: v.string(),
      offerVersionId: v.string(),
      productId: v.string(),
    })
  ),
})

// --- Non-Promo OCR Flags (Phase 9, P9-4b, #1184) ---

export const flagIdParamSchema = v.object({
  flagId: uuidSchema,
})

export const nonPromoFlagStatusSchema = v.picklist(['open', 'acknowledged', 'filter_updated'])

export const nonPromoDetectionSourceSchema = v.picklist(['auto_zero_tiles', 'admin_flag'])

export const adminNonPromoFlagsQuerySchema = v.object({
  status: v.optional(v.picklist(['open', 'acknowledged', 'filter_updated', 'all'])),
  storeCode: v.optional(
    v.pipe(
      v.string(),
      v.trim(),
      v.regex(/^[a-z0-9][a-z0-9-]{1,63}$/, 'storeCode must be a valid store code')
    )
  ),
  limit: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d{1,3}$/, 'limit must be an integer between 1 and 200'),
      v.check((val) => {
        const n = Number(val)
        return n >= 1 && n <= 200
      }, 'limit must be between 1 and 200')
    )
  ),
})

export const adminNonPromoFlagItemSchema = v.object({
  id: v.string(),
  storeSourceId: v.string(),
  storeCode: v.string(),
  storeName: v.string(),
  campaignRevisionId: v.string(),
  campaignTitle: v.string(),
  pageId: v.nullable(v.string()),
  sourceTileId: v.nullable(v.string()),
  sourceCampaignRef: v.string(),
  shortCode: v.nullable(v.string()),
  permalink: v.nullable(v.string()),
  caption: v.nullable(v.string()),
  matchedSignals: v.array(v.string()),
  detectionSource: nonPromoDetectionSourceSchema,
  spendUsd: v.nullable(v.number()),
  notes: v.nullable(v.string()),
  status: nonPromoFlagStatusSchema,
  flaggedBy: v.nullable(v.string()),
  resolvedBy: v.nullable(v.string()),
  resolvedAt: v.nullable(v.string()),
  createdAt: v.string(),
})

export const adminNonPromoFlagsResponseSchema = v.object({
  items: v.array(adminNonPromoFlagItemSchema),
  openCount: v.number(),
})

export const createNonPromoFlagBodySchema = v.strictObject({
  campaignRevisionId: uuidSchema,
  pageId: v.optional(v.nullable(uuidSchema)),
  sourceTileId: v.optional(v.nullable(uuidSchema)),
  notes: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(500)))),
})

export const createNonPromoFlagResponseSchema = v.object({
  ...adminNonPromoFlagItemSchema.entries,
  created: v.boolean(),
})

export const resolveNonPromoFlagBodySchema = v.strictObject({
  status: v.picklist(['acknowledged', 'filter_updated']),
  notes: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(500)))),
})

export const resolveNonPromoFlagResponseSchema = adminNonPromoFlagItemSchema

export const adminCategoriesResponseSchema = v.object({
  taxonomyVersion: v.string(),
  categories: v.array(
    v.object({
      slug: v.string(),
      criteria: v.string(),
      displayOrder: v.number(),
    })
  ),
})

// --- Pipeline Health & Run Diagnostics (#1193 Slice 1) ---

export const adminPipelineHealthQuerySchema = v.object({
  storeCode: v.optional(
    v.pipe(
      v.string(),
      v.trim(),
      v.regex(/^[a-z0-9][a-z0-9-]{1,63}$/, 'storeCode must be a valid store code')
    )
  ),
})

export const pipelineHealthAnomalyFlagSchema = v.picklist([
  'no_active_campaign',
  'no_recent_revision_7d',
  'partial_capture_stuck',
  'coverage_blocked',
  'open_non_promo_flags',
  'last_scheduled_failed',
  'last_run_non_terminal',
  'run_quarantined',
])

export { scheduledTickStatusSchema }

export const revisionHealthSummarySchema = v.object({
  revisionId: v.string(),
  campaignId: v.string(),
  sourceCampaignRef: v.string(),
  revisionNo: v.number(),
  title: v.nullable(v.string()),
  coverageState: campaignRevisionStateSchema,
  validFrom: v.nullable(v.string()),
  validUntilInclusive: v.nullable(v.string()),
  discoveredPages: v.number(),
  capturedPages: v.number(),
  extractedPages: v.number(),
  discoveredTiles: v.nullable(v.number()),
  openTaskCount: v.number(),
  heldCount: v.number(),
  liveOfferCount: v.number(),
  createdAt: v.string(),
})

export const runHealthSummarySchema = v.object({
  runId: v.string(),
  commandKind: v.picklist(['discover', 'extract', 'reprocess']),
  status: runStateSchema,
  pipelineReleaseRef: v.string(),
  revisionId: v.nullable(v.string()),
  quarantined: v.boolean(),
  createdAt: v.string(),
  latestEvent: v.nullable(
    v.object({
      seq: v.number(),
      eventType: v.string(),
      recordedAt: v.string(),
      payload: v.record(v.string(), v.unknown()),
    })
  ),
})

export const scheduledTickHealthSummarySchema = v.object({
  id: v.string(),
  status: scheduledTickStatusSchema,
  exitCode: v.number(),
  reason: v.string(),
  sentinelOrErrorCode: v.nullable(v.string()),
  errorMessage: v.nullable(v.string()),
  runModeObserved: v.nullable(sourceModeSchema),
  durationMs: v.number(),
  revisionsFound: v.number(),
  revisionsSkipped: v.number(),
  revisionsExtracted: v.number(),
  offersPublished: v.number(),
  tilesHeld: v.number(),
  nonPromoDetected: v.number(),
  spendUsd: v.number(),
  maxSpendUsd: v.nullable(v.number()),
  callsUsed: v.number(),
  pipelineReleaseRef: v.string(),
  recordedAt: v.string(),
})

export const pipelineHealthSourceSummarySchema = v.object({
  id: v.string(),
  storeCode: v.string(),
  name: v.string(),
  pluginSlug: v.string(),
  retailerId: v.string(),
  retailerSlug: v.string(),
  retailerName: v.string(),
  regionId: v.nullable(v.string()),
  regionCode: v.nullable(v.string()),
  regionName: v.nullable(v.string()),
  runMode: sourceModeSchema,
  publicVisibility: sourceVisibilitySchema,
  certificationState: sourceCertificationStateSchema,
  runnable: v.boolean(),
  version: v.number(),
})

export const storePipelineHealthSchema = v.object({
  source: pipelineHealthSourceSummarySchema,
  activeCampaignCount: v.number(),
  liveOfferCount: v.number(),
  openNonPromoFlagsCount: v.number(),
  openReviewTasksCount: v.number(),
  stuckCapturingCount: v.number(),
  latestRevision: v.nullable(revisionHealthSummarySchema),
  recentRevisions: v.array(revisionHealthSummarySchema),
  latestRuns: v.object({
    discover: v.nullable(runHealthSummarySchema),
    extract: v.nullable(runHealthSummarySchema),
    reprocess: v.nullable(runHealthSummarySchema),
  }),
  latestScheduledStatus: v.nullable(scheduledTickHealthSummarySchema),
  anomalyFlags: v.array(pipelineHealthAnomalyFlagSchema),
})

export const adminPipelineHealthResponseSchema = v.object({
  generatedAt: v.string(),
  asOfWibDate: v.string(),
  summary: v.object({
    totalStores: v.number(),
    healthyStores: v.number(),
    storesWithAnomalies: v.number(),
    totalAnomalies: v.number(),
  }),
  stores: v.array(storePipelineHealthSchema),
})
