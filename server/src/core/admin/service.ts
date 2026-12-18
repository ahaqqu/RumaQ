import {
  newId,
  normalizeBrand,
  normalizeForm,
  normalizeName,
  normalizeVariant,
  parseSizeTuple,
  type CanonicalSizeUnit,
  type EvidenceBbox,
} from '../../domain'
import { withTenant } from '../../platform/db'
import type { StoragePort } from '../../platform/storage/port'
import { insertAuditEvent } from '../audit'
import {
  CampaignRevisionNotFoundError,
  CoverageIncompleteError,
  IllegalRevisionStateError,
  RevisionConflictError,
  findSourceTileById,
  getCampaignRevision,
  lockCampaignRevision,
  restoreSourceTileReview,
  updateCoverageState,
  updateSourceTileReview,
} from '../campaigns'
import {
  InvalidCategorySlugError,
  attachSuggestionToProduct,
  findSuggestionByExtractionItem,
  findSuggestionByProduct,
  leaveUncategorizedDecisionTx,
  listCategories,
  setCategoryDecisionTx,
} from '../categorization'
import {
  recordReviewTimeEntry,
  summarizeRevisionCosts,
  type ReviewQueue,
  type ReviewTimeEntryRow,
} from '../costs'
import { findExtractionItemById, findExtractionItemByPageAndTile } from '../extractions'
import { createProductAlias, evaluateItemMatch } from '../matching'
import {
  AcceptanceIncompleteError,
  IllegalOfferTransitionError,
  OfferVersionConflictError,
  acceptOfferVersion,
  attachProductToOfferVersion,
  countNonRejectedOffersForTile,
  findLatestOfferVersionForTile,
  findLatestPendingOfferVersionForTile,
  findOfferVersionDetail,
  insertOffer,
  insertOfferVersion,
  insertOfferVersionEvidence,
  insertOfferVersionPrice,
  insertOfferVersionRegion,
  listPendingOfferVersionIdsForTile,
  nextOfferSeq,
  nextSourceLine,
  rejectOfferVersion,
  submitOfferVersionForReview,
  updatePendingOfferVersionFields,
  type OfferVersionDetail,
  type PriceBasis,
  type ReferenceBasis,
} from '../offers'
import {
  ImageCandidateAlreadyDecidedError,
  ImageCandidateNotFoundError,
  ProductImageCandidateMismatchError,
  listImageCandidates,
  selectProductImageCandidateTx,
} from '../product-images'
import { findProductById, insertProduct, lockProductForUpdate } from '../products'
import {
  BatchNotFoundError,
  approvePublicationBatchTx,
  commitPublicationBatchTx,
  computePublicationManifestDiff,
  findAcceptedOfferItemsForRevision,
  getPublicationBatchById,
  insertPublicationBatch,
  lockPublicationBatch,
  type PublicationAction,
  type PublicationCommitResult,
  type PublicationItem,
  type PublicationManifestDiff,
} from '../publication'
import {
  TaskNotFoundError,
  TaskVersionConflictError,
  closeReviewTask,
  decideReviewTaskTx,
  findOpenReviewTask,
  findReviewTaskById,
  insertReviewDecision,
  insertReviewTask,
  listOpenReviewQueueCounts,
  listReviewDecisionsForTask,
  reopenReviewTaskTx,
  type ReviewActor,
  type ReviewQueueCounts,
} from '../review'
import {
  checkActiveAliasConflict,
  findBrochurePageById,
  findCampaignRevisionContext,
  findLatestExtractionItemForProduct,
  findRawExtractionById,
  findSourceTileForExtractionItem,
  findSplitLineMetadata,
  listAdminReviewRevisions,
  listHydratedIdentityCandidates,
  listPagesForRevision,
  queryAdminQueueTasks,
  queryCampaignRevisionQualityMetrics,
  queryOpenReviewQueueCountsByRevision,
  queryRevisionExclusions,
  type AdminReviewRevisionSummary,
  type AdminSql,
  type AdminTx,
  type QueueTaskSummaryRow,
} from './repository'

// --- Typed Domain/Admin Errors mapped to clean HTTP statuses in modules/admin ---

export class InvalidTaskSubjectError extends Error {
  readonly name = 'InvalidTaskSubjectError'

  constructor(message: string) {
    super(message)
  }
}

export class RevisionAlreadyCompleteError extends Error {
  readonly name = 'RevisionAlreadyCompleteError'

  constructor(revisionId: string) {
    super(`campaign revision ${revisionId} is already complete and cannot mutate tiles`)
  }
}

export class InvalidAdminInputError extends Error {
  readonly name = 'InvalidAdminInputError'

  constructor(message: string) {
    super(message)
  }
}

export class ProductNotFoundError extends Error {
  readonly name = 'ProductNotFoundError'

  constructor(productId: string) {
    super(`product ${productId} does not exist`)
  }
}

export class ProductNotResolvedError extends Error {
  readonly name = 'ProductNotResolvedError'

  constructor(taskId: string) {
    super(`task ${taskId} has no resolved product yet; complete identity review first`)
  }
}

export class AliasConflictError extends Error {
  readonly name = 'AliasConflictError'

  constructor(message: string) {
    super(message)
  }
}

export class BatchVersionConflictError extends Error {
  readonly name = 'BatchVersionConflictError'

  constructor(batchId: string, expectedVersion: number) {
    super(
      `publication batch ${batchId} moved concurrently: expected version ${expectedVersion} did not match`
    )
  }
}

// --- Helpers ---

function buildEvidenceUrl(baseUrl: string | null | undefined, sha256Hex: string): string | null {
  if (!baseUrl) return null
  const normalized = baseUrl.replace(/\/+$/, '')
  if (!normalized) return null
  return `${normalized}/public/${sha256Hex}`
}

function addOneDayIso(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y!, m! - 1, d! + 1))
  return dt.toISOString().slice(0, 10)
}

function formatSizeLabel(
  sizeValue: number | null,
  sizeUnit: CanonicalSizeUnit | null,
  sizeRaw: string | null
): string | null {
  if (sizeRaw && sizeRaw.trim()) return sizeRaw.trim()
  if (sizeValue !== null && sizeUnit !== null) return `${sizeValue} ${sizeUnit}`
  return null
}

// --- 1. Review Queues & Single-Task Workbench Hydration ---

export async function listAdminReviewQueues(
  sql: AdminSql,
  input: {
    queue?: ReviewQueue
    state?: 'open' | 'decided' | 'all'
    revisionId?: string
    limit?: number
  }
): Promise<{
  counts: ReviewQueueCounts
  tasks: QueueTaskSummaryRow[]
  revisions: AdminReviewRevisionSummary[]
}> {
  const [counts, tasks, revisions] = await Promise.all([
    input.revisionId
      ? queryOpenReviewQueueCountsByRevision(sql, input.revisionId)
      : listOpenReviewQueueCounts(sql),
    queryAdminQueueTasks(sql, input),
    listAdminReviewRevisions(sql),
  ])
  return { counts, tasks, revisions }
}

export async function getAdminReviewTaskDetail(
  sql: AdminSql,
  storage: StoragePort | undefined,
  input: { taskId: string; publicEvidenceBaseUrl?: string | null }
) {
  const task = await findReviewTaskById(sql, input.taskId)
  if (task === null) {
    throw new TaskNotFoundError(input.taskId)
  }

  const [decisions, availableCategories] = await Promise.all([
    listReviewDecisionsForTask(sql, input.taskId),
    listCategories(sql, 'v0.4'),
  ])

  let campaignContext: Awaited<ReturnType<typeof findCampaignRevisionContext>> = null
  let brochurePage: {
    pageId: string
    pageNo: number
    sha256Hex: string
    publicUrl: string | null
    sourceUrl: string | null
    mimeType: string
    attribution: string | null
  } | null = null
  let rawExtraction: {
    id: string
    rawResponseSha256Hex: string
    parseStatus: 'parsed' | 'invalid_json' | 'schema_failed'
    parseError: string | null
    createdAt: Date
    rawOcrText: string | null
    rawOcrJson: unknown | null
  } | null = null
  let sourceTile: Awaited<ReturnType<typeof findSourceTileById>> = null
  let extractionItem: Awaited<ReturnType<typeof findExtractionItemById>> = null
  let offer: OfferVersionDetail | null = null
  let splitLineItem: Awaited<ReturnType<typeof findSplitLineMetadata>> = null
  let identityCandidates: Awaited<ReturnType<typeof listHydratedIdentityCandidates>> = []
  let product: Awaited<ReturnType<typeof findProductById>> = null
  let categorySuggestion: Awaited<ReturnType<typeof findSuggestionByProduct>> = null
  let imageCandidates: Awaited<ReturnType<typeof listImageCandidates>> = []
  let publicationBatch: {
    id: string
    state: string
    version: number
    manifestHashHex: string
    preview: PublicationPreviewResult
  } | null = null

  if (task.subjectType === 'source_tile') {
    sourceTile = await findSourceTileById(sql, task.subjectId)
    if (sourceTile !== null) {
      const [revCtx, pageRow, itemRow, offerRow] = await Promise.all([
        findCampaignRevisionContext(sql, sourceTile.campaignRevisionId),
        findBrochurePageById(sql, sourceTile.pageId),
        findExtractionItemByPageAndTile(sql, {
          campaignPageId: sourceTile.pageId,
          tileNo: sourceTile.tileNo,
        }),
        findLatestOfferVersionForTile(sql, sourceTile.id),
      ])
      campaignContext = revCtx
      if (pageRow) {
        brochurePage = {
          pageId: pageRow.pageId,
          pageNo: pageRow.pageNo,
          sha256Hex: pageRow.sha256Hex,
          publicUrl: buildEvidenceUrl(input.publicEvidenceBaseUrl, pageRow.sha256Hex),
          sourceUrl: pageRow.sourceUrl,
          mimeType: pageRow.mimeType,
          attribution: pageRow.attribution,
        }
      }
      extractionItem = itemRow
      offer = offerRow
    }
  } else if (task.subjectType === 'raw_extraction') {
    const rawRow = await findRawExtractionById(sql, task.subjectId)
    if (rawRow) {
      const [revCtx, pageRow] = await Promise.all([
        findCampaignRevisionContext(sql, rawRow.revisionId),
        findBrochurePageById(sql, rawRow.campaignPageId),
      ])
      campaignContext = revCtx
      if (pageRow) {
        brochurePage = {
          pageId: pageRow.pageId,
          pageNo: pageRow.pageNo,
          sha256Hex: pageRow.sha256Hex,
          publicUrl: buildEvidenceUrl(input.publicEvidenceBaseUrl, pageRow.sha256Hex),
          sourceUrl: pageRow.sourceUrl,
          mimeType: pageRow.mimeType,
          attribution: pageRow.attribution,
        }
      }
      rawExtraction = {
        id: rawRow.id,
        rawResponseSha256Hex: rawRow.rawResponseSha256Hex,
        parseStatus: rawRow.parseStatus,
        parseError: rawRow.parseError,
        createdAt: rawRow.createdAt,
        rawOcrText: null,
        rawOcrJson: null,
      }
    }
  } else if (task.subjectType === 'extraction_item') {
    extractionItem = await findExtractionItemById(sql, task.subjectId)
    if (extractionItem) {
      const tileId = await findSourceTileForExtractionItem(sql, {
        campaignPageId: extractionItem.campaignPageId,
        tileNo: extractionItem.tileNo,
      })
      const [pageRow, tileRow, offerRow] = await Promise.all([
        findBrochurePageById(sql, extractionItem.campaignPageId),
        tileId ? findSourceTileById(sql, tileId) : Promise.resolve(null),
        tileId ? findLatestOfferVersionForTile(sql, tileId) : Promise.resolve(null),
      ])
      sourceTile = tileRow
      offer = offerRow
      if (pageRow) {
        campaignContext = await findCampaignRevisionContext(sql, pageRow.revisionId)
        brochurePage = {
          pageId: pageRow.pageId,
          pageNo: pageRow.pageNo,
          sha256Hex: pageRow.sha256Hex,
          publicUrl: buildEvidenceUrl(input.publicEvidenceBaseUrl, pageRow.sha256Hex),
          sourceUrl: pageRow.sourceUrl,
          mimeType: pageRow.mimeType,
          attribution: pageRow.attribution,
        }
      }
    }
  } else if (task.subjectType === 'offer_version') {
    offer = await findOfferVersionDetail(sql, task.subjectId)
    if (offer) {
      const [revCtx, tileRow, splitMeta] = await Promise.all([
        findCampaignRevisionContext(sql, offer.campaignRevisionId),
        findSourceTileById(sql, offer.sourceTileId),
        findSplitLineMetadata(sql, offer.id),
      ])
      campaignContext = revCtx
      sourceTile = tileRow
      splitLineItem = splitMeta
      if (tileRow) {
        const [pageRow, itemRow] = await Promise.all([
          findBrochurePageById(sql, tileRow.pageId),
          findExtractionItemByPageAndTile(sql, {
            campaignPageId: tileRow.pageId,
            tileNo: tileRow.tileNo,
          }),
        ])
        extractionItem = itemRow
        if (pageRow) {
          brochurePage = {
            pageId: pageRow.pageId,
            pageNo: pageRow.pageNo,
            sha256Hex: pageRow.sha256Hex,
            publicUrl: buildEvidenceUrl(input.publicEvidenceBaseUrl, pageRow.sha256Hex),
            sourceUrl: pageRow.sourceUrl,
            mimeType: pageRow.mimeType,
            attribution: pageRow.attribution,
          }
        }
      }
    }
  } else if (task.subjectType === 'product') {
    product = await findProductById(sql, task.subjectId)
    if (product) {
      const extLink = await findLatestExtractionItemForProduct(sql, product.id)
      if (extLink) {
        const [revCtx, pageRow, itemRow] = await Promise.all([
          findCampaignRevisionContext(sql, extLink.revisionId),
          findBrochurePageById(sql, extLink.campaignPageId),
          findExtractionItemById(sql, extLink.extractionItemId),
        ])
        campaignContext = revCtx
        extractionItem = itemRow
        if (pageRow) {
          brochurePage = {
            pageId: pageRow.pageId,
            pageNo: pageRow.pageNo,
            sha256Hex: pageRow.sha256Hex,
            publicUrl: buildEvidenceUrl(input.publicEvidenceBaseUrl, pageRow.sha256Hex),
            sourceUrl: pageRow.sourceUrl,
            mimeType: pageRow.mimeType,
            attribution: pageRow.attribution,
          }
        }
      }
    }
  } else if (task.subjectType === 'campaign_revision') {
    campaignContext = await findCampaignRevisionContext(sql, task.subjectId)
    const pages = await listPagesForRevision(sql, task.subjectId)
    const first = pages[0]
    if (first) {
      brochurePage = {
        pageId: first.pageId,
        pageNo: first.pageNo,
        sha256Hex: first.sha256Hex,
        publicUrl: buildEvidenceUrl(input.publicEvidenceBaseUrl, first.sha256Hex),
        sourceUrl: first.sourceUrl,
        mimeType: first.mimeType,
        attribution: first.attribution,
      }
    }
  } else if (task.subjectType === 'publication_batch') {
    const batch = await getPublicationBatchById(sql, task.subjectId)
    if (batch) {
      const items = Array.isArray(batch.manifest) ? (batch.manifest as PublicationItem[]) : []
      const preview = await buildPublicationPreview(sql, { items })
      publicationBatch = {
        id: batch.id,
        state: batch.state,
        version: batch.version,
        manifestHashHex: batch.manifestHashHex,
        preview,
      }
    }
  }

  // Load raw OCR JSON on demand from private R2 if available
  if (rawExtraction === null && extractionItem !== null) {
    const rawRow = await findRawExtractionById(sql, extractionItem.rawExtractionId)
    if (rawRow) {
      rawExtraction = {
        id: rawRow.id,
        rawResponseSha256Hex: rawRow.rawResponseSha256Hex,
        parseStatus: rawRow.parseStatus,
        parseError: rawRow.parseError,
        createdAt: rawRow.createdAt,
        rawOcrText: null,
        rawOcrJson: null,
      }
    }
  }
  if (rawExtraction !== null && storage !== undefined) {
    const bytes = await storage.getVerified({
      visibility: 'private',
      sha256Hex: rawExtraction.rawResponseSha256Hex,
    })
    if (bytes !== null) {
      const text = new TextDecoder().decode(bytes)
      rawExtraction.rawOcrText = text
      try {
        rawExtraction.rawOcrJson = JSON.parse(text) as unknown
      } catch {
        rawExtraction.rawOcrJson = null
      }
    }
  }

  // Hydrate product, identity candidates, category suggestions, and image candidates
  const resolvedProductId =
    product?.id ?? offer?.productId ?? extractionItem?.matchedProductId ?? null
  if (product === null && resolvedProductId !== null) {
    product = await findProductById(sql, resolvedProductId)
  }

  if (splitLineItem !== null) {
    const evalMatch = await evaluateItemMatch(sql, {
      rawName: splitLineItem.name,
      rawBrand: splitLineItem.brand,
      sizeRaw: splitLineItem.sizeRaw,
      sizeValue: splitLineItem.sizeValue,
      sizeUnit: splitLineItem.sizeUnit,
      packCount: splitLineItem.packCount,
      packLabel: splitLineItem.packLabel,
      form: splitLineItem.form,
      variant: splitLineItem.variant,
      retailerId: campaignContext?.retailerId ?? null,
    })
    const candidatesWithProd = await Promise.all(
      evalMatch.evaluatedCandidates.map(async (c, idx) => {
        const p = await findProductById(sql, c.productId)
        return {
          rank: idx + 1,
          productId: c.productId,
          name: p?.name ?? '',
          brand: p?.brand ?? null,
          sizeLabel: p?.sizeLabel ?? null,
          sizeValue: p?.sizeValue ?? null,
          sizeUnit: (p?.sizeUnit as CanonicalSizeUnit | null) ?? null,
          packCount: p?.packCount ?? 1,
          packLabel: p?.packLabel ?? null,
          form: p?.form ?? null,
          variant: p?.variant ?? null,
          categorySlug: p?.categorySlug ?? null,
          approved: p?.approvedBy !== null,
          trgmSimilarity: c.trgmSimilarity,
          aliasSimilarity: c.aliasSimilarity,
          blockingPassed: c.blockingPassed,
          blockingReasons: c.blockingReasons,
        }
      })
    )
    identityCandidates = candidatesWithProd
  } else if (extractionItem !== null) {
    identityCandidates = await listHydratedIdentityCandidates(sql, extractionItem.id)
  }

  if (resolvedProductId !== null) {
    categorySuggestion = await findSuggestionByProduct(sql, { productId: resolvedProductId })
  }
  if (categorySuggestion === null && extractionItem !== null) {
    categorySuggestion = await findSuggestionByExtractionItem(sql, {
      extractionItemId: extractionItem.id,
    })
  }

  const [prodImages, itemImages] = await Promise.all([
    resolvedProductId !== null
      ? listImageCandidates(sql, { productId: resolvedProductId })
      : Promise.resolve([]),
    extractionItem !== null
      ? listImageCandidates(sql, { extractionItemId: extractionItem.id })
      : Promise.resolve([]),
  ])
  const seenImgIds = new Set<string>()
  const mergedImages = [...prodImages, ...itemImages].filter((c) => {
    if (seenImgIds.has(c.id)) return false
    seenImgIds.add(c.id)
    return true
  })
  imageCandidates = mergedImages

  return {
    task: {
      id: task.id,
      queue: task.queue as ReviewQueue,
      subjectType: task.subjectType,
      subjectId: task.subjectId,
      state: task.state as 'open' | 'decided',
      version: task.version,
    },
    decisions: decisions.map((d) => ({
      id: d.id,
      decision: d.decision,
      actorUserId: d.actorUserId,
      expectedVersion: d.expectedVersion,
      before: d.before,
      after: d.after,
      recordedAt: d.recordedAt.toISOString(),
    })),
    campaignContext,
    brochurePage,
    rawExtraction: rawExtraction
      ? {
          ...rawExtraction,
          createdAt: rawExtraction.createdAt.toISOString(),
        }
      : null,
    sourceTile,
    extractionItem,
    offer,
    splitLineItem,
    identityCandidates,
    product: product
      ? {
          id: product.id,
          name: product.name,
          brand: product.brand,
          sizeLabel: product.sizeLabel,
          sizeValue: product.sizeValue,
          sizeUnit: product.sizeUnit,
          packCount: product.packCount,
          packLabel: product.packLabel,
          form: product.form,
          variant: product.variant,
          categorySlug: product.categorySlug,
          imageSha256Hex: product.imageSha256Hex,
          imageUrl: product.imageSha256Hex
            ? buildEvidenceUrl(input.publicEvidenceBaseUrl, product.imageSha256Hex)
            : null,
          imageKind: product.imageKind,
          approvedBy: product.approvedBy,
          approvedAt: product.approvedAt ? product.approvedAt.toISOString() : null,
          version: product.version,
        }
      : null,
    categorySuggestion: categorySuggestion
      ? {
          id: categorySuggestion.id,
          taxonomyVersion: categorySuggestion.taxonomyVersion,
          suggestedSlug: categorySuggestion.suggestedSlug,
          confidence: categorySuggestion.confidence,
          lowConfidence: categorySuggestion.lowConfidence,
          probabilities: categorySuggestion.probabilities,
          status: categorySuggestion.status,
        }
      : null,
    imageCandidates: imageCandidates.map((img) => ({
      id: img.id,
      targetType: img.targetType,
      productId: img.productId,
      extractionItemId: img.extractionItemId,
      sha256Hex: img.sha256Hex,
      url: buildEvidenceUrl(input.publicEvidenceBaseUrl, img.sha256Hex),
      source: img.source,
      sourceUrl: img.sourceUrl,
      attribution: img.attribution,
      sourceBrand: img.sourceBrand,
      brandMatchStatus: img.brandMatchStatus,
      imageKind: img.imageKind,
      width: img.width,
      height: img.height,
      status: img.status,
    })),
    publicationBatch,
    availableCategories,
  }
}

// --- 2. Extraction Decisions ---

export interface PriceEditInput {
  basis: PriceBasis
  amountIdr: number
  perUnitBasis?: string | null
}

export interface AcceptTileEdits {
  prices?: PriceEditInput[]
  memberRequired?: boolean
  originalPrice?: { amountIdr: number; referenceBasis?: ReferenceBasis } | null
  validFrom?: string
  validUntilInclusive?: string
  multiBuyQuantity?: number | null
  multiBuyTotal?: boolean | null
  quantityLimit?: number | null
  promoLabels?: string[]
  paymentOrChannelCondition?: string | null
  regionalNote?: string | null
  clearEvidenceBbox?: boolean
  evidenceBbox?: EvidenceBbox | null
}

export interface SplitLineInput {
  name: string
  brand?: string | null
  sizeRaw?: string | null
  sizeValue?: number | null
  sizeUnit?: CanonicalSizeUnit | null
  packCount?: number
  packLabel?: string | null
  form?: string | null
  variant?: string | null
  prices: PriceEditInput[]
  memberRequired?: boolean
  originalPrice?: { amountIdr: number; referenceBasis?: ReferenceBasis } | null
  validFrom?: string
  validUntilInclusive?: string
  multiBuyQuantity?: number | null
  multiBuyTotal?: boolean | null
  quantityLimit?: number | null
  promoLabels?: string[]
  paymentOrChannelCondition?: string | null
  regionalNote?: string | null
}

export type ExtractionDecisionInput =
  | {
      decision: 'accept_tile'
      expectedVersion: number
      edits?: AcceptTileEdits
    }
  | {
      decision: 'reject_tile'
      expectedVersion: number
      reasonCode: string
      notes?: string
    }
  | {
      decision: 'split_tile'
      expectedVersion: number
      lines: SplitLineInput[]
    }
  | {
      decision: 'request_reextract'
      expectedVersion: number
      reasonCode?: string
      notes?: string
    }

function resolveValidDuringForEdit(
  validFromInput: string | undefined,
  validUntilInput: string | undefined,
  fallbackFrom: string | null,
  fallbackUntil: string | null
): { lower: string; upper: string } | null {
  const from = validFromInput ?? fallbackFrom
  const until = validUntilInput ?? fallbackUntil
  if (from === null && until === null) return null
  if (from === null || until === null) {
    throw new InvalidAdminInputError(
      'both validFrom and validUntilInclusive are required when editing validity dates'
    )
  }
  if (from > until) {
    throw new InvalidAdminInputError(
      `validFrom (${from}) must be <= validUntilInclusive (${until})`
    )
  }
  return { lower: from, upper: addOneDayIso(until) }
}

export async function decideExtractionTask(
  sql: AdminSql,
  input: {
    taskId: string
    actor: ReviewActor
    body: ExtractionDecisionInput
  }
): Promise<{
  decisionId: string
  disposition: 'accepted' | 'rejected' | 'blocker'
  createdOffers?: Array<{
    offerId: string
    offerVersionId: string
    identityTaskId: string
    sourceLine: number
  }>
}> {
  const decisionId = newId()
  const preTask = await findReviewTaskById(sql, input.taskId)
  if (preTask === null) {
    throw new TaskNotFoundError(input.taskId)
  }
  if (preTask.queue !== 'extraction') {
    throw new InvalidTaskSubjectError(
      `task ${input.taskId} is in queue '${preTask.queue}', expected 'extraction'`
    )
  }

  if (input.body.decision === 'request_reextract') {
    if (preTask.subjectType !== 'source_tile' && preTask.subjectType !== 'raw_extraction') {
      throw new InvalidTaskSubjectError(
        `unsupported extraction subject_type '${preTask.subjectType}'`
      )
    }
    const reasonCode = input.body.reasonCode?.trim() || 'reextract_requested'
    const notes = input.body.notes ?? null
    const expectedVersion = input.body.expectedVersion
    await sql.begin((tx) =>
      withTenant(tx, input.actor, async (tx2) => {
        const tile =
          preTask.subjectType === 'source_tile'
            ? await findSourceTileById(tx2, preTask.subjectId)
            : null
        if (tile !== null) {
          const rev = await getCampaignRevision(tx2, tile.campaignRevisionId)
          if (rev?.coverageState === 'complete') {
            throw new RevisionAlreadyCompleteError(rev.id)
          }
        }
        await decideReviewTaskTx(tx2, {
          taskId: input.taskId,
          decision: 'request_reextract',
          expectedVersion,
          actor: input.actor,
          decisionId,
          before: tile ? { disposition: tile.disposition, reasonCode: tile.reasonCode } : null,
          after: { disposition: 'blocker', reasonCode, notes },
          effect: async (etx) => {
            if (tile !== null) {
              await updateSourceTileReview(etx, {
                tileId: tile.id,
                disposition: 'blocker',
                reasonCode,
                decisionId,
                decidedBy: input.actor.userId,
              })
            }
            await insertAuditEvent(etx, {
              action: 'review.extraction_request_reextract',
              subjectType: preTask.subjectType,
              subjectId: preTask.subjectId,
              requestId: input.actor.requestId,
              before: tile ? { disposition: tile.disposition, reasonCode: tile.reasonCode } : null,
              after: { disposition: 'blocker', reasonCode, decisionId },
            })
          },
        })
      })
    )
    return { decisionId, disposition: 'blocker' }
  }

  if (preTask.subjectType !== 'source_tile') {
    throw new InvalidTaskSubjectError(
      `extraction decision '${input.body.decision}' requires subject_type 'source_tile', got '${preTask.subjectType}'`
    )
  }

  const tileId = preTask.subjectId

  if (input.body.decision === 'split_tile') {
    const lines = input.body.lines
    if (lines.length === 0) {
      throw new InvalidAdminInputError('split_tile requires at least 1 line item')
    }
    const createdOffers: Array<{
      offerId: string
      offerVersionId: string
      identityTaskId: string
      sourceLine: number
    }> = []

    await sql.begin((tx) =>
      withTenant(tx, input.actor, async (tx2) => {
        const tile = await findSourceTileById(tx2, tileId)
        if (tile === null) {
          throw new InvalidTaskSubjectError(`source tile ${tileId} not found`)
        }
        const revCtx = await findCampaignRevisionContext(tx2, tile.campaignRevisionId)
        if (revCtx === null) {
          throw new CampaignRevisionNotFoundError(tile.campaignRevisionId)
        }
        if (revCtx.coverageState === 'complete') {
          throw new RevisionAlreadyCompleteError(revCtx.campaignRevisionId)
        }

        const [latestOffer, pageRow, itemRow] = await Promise.all([
          findLatestOfferVersionForTile(tx2, tileId),
          findBrochurePageById(tx2, tile.pageId),
          findExtractionItemByPageAndTile(tx2, {
            campaignPageId: tile.pageId,
            tileNo: tile.tileNo,
          }),
        ])
        let nextLine = await nextSourceLine(tx2, tileId)

        const splitLinesMeta: Array<{
          offerId: string
          offerVersionId: string
          identityTaskId: string
          sourceLine: number
          name: string
          brand: string | null
          sizeRaw: string | null
          sizeValue: number | null
          sizeUnit: CanonicalSizeUnit | null
          packCount: number
          packLabel: string | null
          form: string | null
          variant: string | null
        }> = []

        for (const line of lines) {
          const offerId = newId()
          const offerVersionId = newId()
          const identityTaskId = newId()
          const sourceLine = nextLine++
          const parsedSize = parseSizeTuple(
            {
              raw: line.sizeRaw ?? null,
              value: line.sizeValue ?? null,
              unit: line.sizeUnit ?? null,
              packCount: line.packCount ?? 1,
            },
            line.name
          )
          splitLinesMeta.push({
            offerId,
            offerVersionId,
            identityTaskId,
            sourceLine,
            name: line.name.trim(),
            brand: line.brand ?? null,
            sizeRaw: line.sizeRaw ?? null,
            sizeValue: line.sizeValue ?? parsedSize?.sizeValue ?? null,
            sizeUnit: line.sizeUnit ?? parsedSize?.sizeUnit ?? null,
            packCount: line.packCount ?? parsedSize?.packCount ?? 1,
            packLabel: line.packLabel ?? null,
            form: normalizeForm(line.form, line.name),
            variant: normalizeVariant(line.variant),
          })
        }

        await decideReviewTaskTx(tx2, {
          taskId: input.taskId,
          decision: 'split_tile',
          expectedVersion: input.body.expectedVersion,
          actor: input.actor,
          decisionId,
          before: { disposition: tile.disposition, reasonCode: tile.reasonCode },
          after: { disposition: 'accepted', splitLines: splitLinesMeta },
          effect: async (etx) => {
            await updateSourceTileReview(etx, {
              tileId,
              disposition: 'accepted',
              reasonCode: null,
              decisionId,
              decidedBy: input.actor.userId,
            })

            const pendingIds = await listPendingOfferVersionIdsForTile(etx, tileId)
            for (const ovId of pendingIds) {
              await rejectOfferVersion(etx, {
                offerVersionId: ovId,
                decidedBy: input.actor.userId,
                decisionId,
              })
            }

            if (itemRow !== null) {
              const openIdentity = await findOpenReviewTask(etx, {
                queue: 'identity',
                subjectType: 'extraction_item',
                subjectId: itemRow.id,
              })
              if (openIdentity !== null) {
                const closed = await closeReviewTask(etx, {
                  taskId: openIdentity.id,
                  expectedVersion: openIdentity.version,
                })
                if (closed) {
                  await insertReviewDecision(etx, {
                    id: newId(),
                    taskId: openIdentity.id,
                    decision: 'superseded_by_tile_split',
                    actorUserId: input.actor.userId,
                    expectedVersion: openIdentity.version,
                    before: { state: 'open' },
                    after: { splitDecisionId: decisionId },
                  })
                }
              }
            }

            const defaultRegions =
              latestOffer && latestOffer.regionIds.length > 0
                ? latestOffer.regionIds
                : revCtx.defaultRegionId !== null
                  ? [revCtx.defaultRegionId]
                  : []
            const defaultEvidence =
              latestOffer && latestOffer.evidenceSha256s.length > 0
                ? latestOffer.evidenceSha256s
                : pageRow !== null
                  ? [pageRow.sha256Hex]
                  : []

            for (let i = 0; i < lines.length; i++) {
              const line = lines[i]!
              const meta = splitLinesMeta[i]!
              if (line.prices.length === 0) {
                throw new InvalidAdminInputError(`split line ${i + 1} requires at least one price`)
              }

              const validDuring = resolveValidDuringForEdit(
                line.validFrom,
                line.validUntilInclusive,
                latestOffer?.validFrom ?? revCtx.validFrom,
                latestOffer?.validUntilInclusive ?? revCtx.validUntilInclusive
              )
              const hasShelf = line.prices.some((p) => p.basis === 'shelf')
              const hasMember = line.prices.some((p) => p.basis === 'member')
              const memberRequired = line.memberRequired ?? (hasMember && !hasShelf)

              await insertOffer(etx, {
                id: meta.offerId,
                sourceTileId: tileId,
                sourceLine: meta.sourceLine,
              })
              await insertOfferVersion(etx, {
                id: meta.offerVersionId,
                offerId: meta.offerId,
                offerSeq: 1,
                campaignRevisionId: tile.campaignRevisionId,
                productId: null,
                validDuring,
                memberRequired,
                multiBuyQuantity: line.multiBuyQuantity ?? null,
                multiBuyTotal: line.multiBuyTotal ?? null,
                quantityLimit: line.quantityLimit ?? null,
                referenceBasis: line.originalPrice
                  ? (line.originalPrice.referenceBasis ?? 'printed_original')
                  : null,
                referenceAmount: line.originalPrice ? line.originalPrice.amountIdr : null,
                promoLabels: line.promoLabels ?? [],
                paymentOrChannelCondition: line.paymentOrChannelCondition ?? null,
                regionalNote: line.regionalNote ?? null,
              })
              const seenBases = new Set<PriceBasis>()
              for (const price of line.prices) {
                if (seenBases.has(price.basis)) continue
                seenBases.add(price.basis)
                await insertOfferVersionPrice(etx, {
                  offerVersionId: meta.offerVersionId,
                  basis: price.basis,
                  amount: price.amountIdr,
                  perUnitBasis: price.perUnitBasis ?? null,
                })
              }
              for (const regionId of defaultRegions) {
                await insertOfferVersionRegion(etx, {
                  offerVersionId: meta.offerVersionId,
                  retailerRegionId: regionId,
                })
              }
              for (const sha of defaultEvidence) {
                await insertOfferVersionEvidence(etx, {
                  offerVersionId: meta.offerVersionId,
                  sha256: sha,
                })
              }
              await submitOfferVersionForReview(etx, {
                offerVersionId: meta.offerVersionId,
                expectedVersion: 1,
              })
              await insertReviewTask(etx, {
                id: meta.identityTaskId,
                queue: 'identity',
                subjectType: 'offer_version',
                subjectId: meta.offerVersionId,
                createdBy: input.actor.userId,
              })

              createdOffers.push({
                offerId: meta.offerId,
                offerVersionId: meta.offerVersionId,
                identityTaskId: meta.identityTaskId,
                sourceLine: meta.sourceLine,
              })
            }

            await insertAuditEvent(etx, {
              action: 'review.extraction_split_tile',
              subjectType: 'source_tile',
              subjectId: tileId,
              requestId: input.actor.requestId,
              before: { disposition: tile.disposition, reasonCode: tile.reasonCode },
              after: { decisionId, createdOffers },
            })
          },
        })
      })
    )

    return { decisionId, disposition: 'accepted', createdOffers }
  }

  if (input.body.decision === 'reject_tile') {
    const reasonCode = input.body.reasonCode.trim()
    if (!reasonCode) {
      throw new InvalidAdminInputError('reject_tile requires a non-empty reasonCode')
    }
    const notes = input.body.notes ?? null
    const expectedVersion = input.body.expectedVersion

    await sql.begin((tx) =>
      withTenant(tx, input.actor, async (tx2) => {
        const tile = await findSourceTileById(tx2, tileId)
        if (tile === null) {
          throw new InvalidTaskSubjectError(`source tile ${tileId} not found`)
        }
        const rev = await getCampaignRevision(tx2, tile.campaignRevisionId)
        if (rev?.coverageState === 'complete') {
          throw new RevisionAlreadyCompleteError(rev.id)
        }
        const itemRow = await findExtractionItemByPageAndTile(tx2, {
          campaignPageId: tile.pageId,
          tileNo: tile.tileNo,
        })

        await decideReviewTaskTx(tx2, {
          taskId: input.taskId,
          decision: 'reject_tile',
          expectedVersion,
          actor: input.actor,
          decisionId,
          before: { disposition: tile.disposition, reasonCode: tile.reasonCode },
          after: { disposition: 'rejected', reasonCode, notes },
          effect: async (etx) => {
            await updateSourceTileReview(etx, {
              tileId,
              disposition: 'rejected',
              reasonCode,
              decisionId,
              decidedBy: input.actor.userId,
            })

            const pendingIds = await listPendingOfferVersionIdsForTile(etx, tileId)
            for (const ovId of pendingIds) {
              await rejectOfferVersion(etx, {
                offerVersionId: ovId,
                decidedBy: input.actor.userId,
                decisionId,
              })
            }

            if (itemRow !== null) {
              const openIdentity = await findOpenReviewTask(etx, {
                queue: 'identity',
                subjectType: 'extraction_item',
                subjectId: itemRow.id,
              })
              if (openIdentity !== null) {
                const closed = await closeReviewTask(etx, {
                  taskId: openIdentity.id,
                  expectedVersion: openIdentity.version,
                })
                if (closed) {
                  await insertReviewDecision(etx, {
                    id: newId(),
                    taskId: openIdentity.id,
                    decision: 'closed_by_tile_rejection',
                    actorUserId: input.actor.userId,
                    expectedVersion: openIdentity.version,
                    before: { state: 'open' },
                    after: { tileDecisionId: decisionId, reasonCode },
                  })
                }
              }
            }

            await insertAuditEvent(etx, {
              action: 'review.extraction_reject_tile',
              subjectType: 'source_tile',
              subjectId: tileId,
              requestId: input.actor.requestId,
              before: { disposition: tile.disposition, reasonCode: tile.reasonCode },
              after: { disposition: 'rejected', reasonCode, decisionId },
            })
          },
        })
      })
    )
    return { decisionId, disposition: 'rejected' }
  }

  // accept_tile
  const edits = input.body.edits
  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const tile = await findSourceTileById(tx2, tileId)
      if (tile === null) {
        throw new InvalidTaskSubjectError(`source tile ${tileId} not found`)
      }
      const rev = await getCampaignRevision(tx2, tile.campaignRevisionId)
      if (rev?.coverageState === 'complete') {
        throw new RevisionAlreadyCompleteError(rev.id)
      }

      const [pendingOffer, itemRow] = await Promise.all([
        findLatestPendingOfferVersionForTile(tx2, tileId),
        findExtractionItemByPageAndTile(tx2, {
          campaignPageId: tile.pageId,
          tileNo: tile.tileNo,
        }),
      ])

      await decideReviewTaskTx(tx2, {
        taskId: input.taskId,
        decision: 'accept_tile',
        expectedVersion: input.body.expectedVersion,
        actor: input.actor,
        decisionId,
        before: {
          disposition: tile.disposition,
          reasonCode: tile.reasonCode,
          evidenceBbox: tile.evidenceBbox,
        },
        after: {
          disposition: 'accepted',
          edits: edits ?? null,
        },
        effect: async (etx) => {
          await updateSourceTileReview(etx, {
            tileId,
            disposition: 'accepted',
            reasonCode: null,
            decisionId,
            decidedBy: input.actor.userId,
            clearEvidenceBbox: edits?.clearEvidenceBbox,
            evidenceBbox: edits?.evidenceBbox ?? undefined,
          })

          let activeOfferVersionId = pendingOffer?.id ?? null
          let activeProductId = pendingOffer?.productId ?? null

          if (pendingOffer !== null && edits) {
            const hasDateEdit =
              edits.validFrom !== undefined || edits.validUntilInclusive !== undefined
            const nextValidDuring = hasDateEdit
              ? resolveValidDuringForEdit(
                  edits.validFrom,
                  edits.validUntilInclusive,
                  pendingOffer.validFrom,
                  pendingOffer.validUntilInclusive
                )
              : pendingOffer.validFrom && pendingOffer.validUntilInclusive
                ? {
                    lower: pendingOffer.validFrom,
                    upper: addOneDayIso(pendingOffer.validUntilInclusive),
                  }
                : null

            const nextReferenceBasis =
              edits.originalPrice !== undefined
                ? edits.originalPrice === null
                  ? null
                  : (edits.originalPrice.referenceBasis ?? 'printed_original')
                : pendingOffer.referenceBasis
            const nextReferenceAmount =
              edits.originalPrice !== undefined
                ? edits.originalPrice === null
                  ? null
                  : edits.originalPrice.amountIdr
                : pendingOffer.referenceAmount

            if (edits.prices !== undefined) {
              if (edits.prices.length === 0) {
                throw new InvalidAdminInputError('edits.prices must contain at least one price')
              }
              // offer_version_prices is INSERT-only for rumaq_app; reject prior version & create offer_seq+1
              await rejectOfferVersion(etx, {
                offerVersionId: pendingOffer.id,
                decidedBy: input.actor.userId,
                decisionId,
              })
              const nextSeq = await nextOfferSeq(etx, pendingOffer.offerId)
              const newVersionId = newId()
              const hasShelf = edits.prices.some((p) => p.basis === 'shelf')
              const hasMember = edits.prices.some((p) => p.basis === 'member')
              const nextMemberRequired =
                edits.memberRequired ?? (pendingOffer.memberRequired || (hasMember && !hasShelf))

              await insertOfferVersion(etx, {
                id: newVersionId,
                offerId: pendingOffer.offerId,
                offerSeq: nextSeq,
                campaignRevisionId: pendingOffer.campaignRevisionId,
                productId: pendingOffer.productId,
                validDuring: nextValidDuring,
                memberRequired: nextMemberRequired,
                multiBuyQuantity:
                  edits.multiBuyQuantity !== undefined
                    ? edits.multiBuyQuantity
                    : pendingOffer.multiBuyQuantity,
                multiBuyTotal:
                  edits.multiBuyTotal !== undefined
                    ? edits.multiBuyTotal
                    : pendingOffer.multiBuyTotal,
                quantityLimit:
                  edits.quantityLimit !== undefined
                    ? edits.quantityLimit
                    : pendingOffer.quantityLimit,
                referenceBasis: nextReferenceBasis,
                referenceAmount: nextReferenceAmount,
                promoLabels: edits.promoLabels ?? pendingOffer.promoLabels,
                multiBuy: pendingOffer.multiBuy,
                paymentOrChannelCondition:
                  edits.paymentOrChannelCondition !== undefined
                    ? edits.paymentOrChannelCondition
                    : pendingOffer.paymentOrChannelCondition,
                regionalNote:
                  edits.regionalNote !== undefined ? edits.regionalNote : pendingOffer.regionalNote,
                quantityLimitDetail: pendingOffer.quantityLimitDetail,
              })
              const seenBases = new Set<PriceBasis>()
              for (const p of edits.prices) {
                if (seenBases.has(p.basis)) continue
                seenBases.add(p.basis)
                await insertOfferVersionPrice(etx, {
                  offerVersionId: newVersionId,
                  basis: p.basis,
                  amount: p.amountIdr,
                  perUnitBasis: p.perUnitBasis ?? null,
                })
              }
              for (const rId of pendingOffer.regionIds) {
                await insertOfferVersionRegion(etx, {
                  offerVersionId: newVersionId,
                  retailerRegionId: rId,
                })
              }
              for (const sha of pendingOffer.evidenceSha256s) {
                await insertOfferVersionEvidence(etx, {
                  offerVersionId: newVersionId,
                  sha256: sha,
                })
              }
              await submitOfferVersionForReview(etx, {
                offerVersionId: newVersionId,
                expectedVersion: 1,
              })
              activeOfferVersionId = newVersionId
              activeProductId = pendingOffer.productId
            } else {
              await updatePendingOfferVersionFields(etx, {
                offerVersionId: pendingOffer.id,
                validDuring: hasDateEdit ? nextValidDuring : undefined,
                memberRequired: edits.memberRequired,
                multiBuyQuantity: edits.multiBuyQuantity,
                multiBuyTotal: edits.multiBuyTotal,
                quantityLimit: edits.quantityLimit,
                referenceBasis: edits.originalPrice !== undefined ? nextReferenceBasis : undefined,
                referenceAmount:
                  edits.originalPrice !== undefined ? nextReferenceAmount : undefined,
                promoLabels: edits.promoLabels,
                paymentOrChannelCondition: edits.paymentOrChannelCondition,
                regionalNote: edits.regionalNote,
              })
            }
          }

          if (activeOfferVersionId !== null && activeProductId !== null) {
            const openIdentity =
              itemRow !== null
                ? await findOpenReviewTask(etx, {
                    queue: 'identity',
                    subjectType: 'extraction_item',
                    subjectId: itemRow.id,
                  })
                : null
            if (openIdentity === null) {
              await acceptOfferVersion(etx, {
                offerVersionId: activeOfferVersionId,
                decidedBy: input.actor.userId,
              })
            }
          }

          await insertAuditEvent(etx, {
            action: 'review.extraction_accept_tile',
            subjectType: 'source_tile',
            subjectId: tileId,
            requestId: input.actor.requestId,
            before: {
              disposition: tile.disposition,
              reasonCode: tile.reasonCode,
              evidenceBbox: tile.evidenceBbox,
            },
            after: {
              disposition: 'accepted',
              clearEvidenceBbox: edits?.clearEvidenceBbox ?? false,
              decisionId,
            },
          })
        },
      })
    })
  )

  return { decisionId, disposition: 'accepted' }
}

export async function reopenExtractionTask(
  sql: AdminSql,
  input: {
    taskId: string
    actor: ReviewActor
    body: {
      expectedVersion: number
      notes?: string
    }
  }
): Promise<{
  decisionId: string
  taskId: string
  state: 'open'
  version: number
  restoredDisposition: 'quarantined' | 'accepted' | 'blocker' | null
  restoredReasonCode: string | null
}> {
  const task = await findReviewTaskById(sql, input.taskId)
  if (task === null) {
    throw new TaskNotFoundError(input.taskId)
  }
  if (task.queue !== 'extraction') {
    throw new InvalidTaskSubjectError(
      `task ${input.taskId} is in queue '${task.queue}', expected 'extraction'`
    )
  }
  if (task.state !== 'decided') {
    throw new TaskVersionConflictError(input.taskId, input.body.expectedVersion)
  }

  let decisionId = ''
  let restoredDisposition: 'quarantined' | 'accepted' | 'blocker' | null = null
  let restoredReasonCode: string | null = null

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const decisions = await listReviewDecisionsForTask(tx2, input.taskId)
      const latest = decisions[decisions.length - 1]
      if (latest?.decision !== 'request_reextract') {
        throw new InvalidAdminInputError(
          'only decided request_reextract extraction tasks can be reopened safely'
        )
      }

      let tile: Awaited<ReturnType<typeof findSourceTileById>> = null
      if (task.subjectType === 'source_tile') {
        tile = await findSourceTileById(tx2, task.subjectId)
        if (tile === null) {
          throw new InvalidTaskSubjectError(`source tile ${task.subjectId} not found`)
        }
        const rev = await getCampaignRevision(tx2, tile.campaignRevisionId)
        if (rev?.coverageState === 'complete') {
          throw new RevisionAlreadyCompleteError(rev.id)
        }
      } else if (task.subjectType !== 'raw_extraction') {
        throw new InvalidTaskSubjectError(
          `unsupported extraction subject_type '${task.subjectType}'`
        )
      }

      const beforeObj =
        latest.before !== null && typeof latest.before === 'object' && !Array.isArray(latest.before)
          ? (latest.before as Record<string, unknown>)
          : null
      const rawDisposition = beforeObj?.disposition
      restoredDisposition =
        tile === null
          ? null
          : rawDisposition === 'quarantined' ||
              rawDisposition === 'accepted' ||
              rawDisposition === 'blocker' ||
              rawDisposition === null
            ? rawDisposition
            : 'quarantined'
      const rawReasonCode = beforeObj?.reasonCode
      restoredReasonCode =
        tile === null
          ? null
          : typeof rawReasonCode === 'string' && rawReasonCode.trim()
            ? rawReasonCode.trim()
            : null

      const notes = input.body.notes ?? null
      const res = await reopenReviewTaskTx(tx2, {
        taskId: input.taskId,
        expectedVersion: input.body.expectedVersion,
        actor: input.actor,
        decision: 'reopen_task',
        before: {
          state: 'decided',
          ...(tile ? { disposition: tile.disposition, reasonCode: tile.reasonCode } : {}),
        },
        after: {
          state: 'open',
          restoredDisposition,
          restoredReasonCode,
          notes,
        },
        effect: async (etx, _taskRow, decId) => {
          if (tile) {
            await restoreSourceTileReview(etx, {
              tileId: tile.id,
              disposition: restoredDisposition,
              reasonCode: restoredReasonCode,
            })
          }
          await insertAuditEvent(etx, {
            action: 'review.extraction_reopened',
            subjectType: task.subjectType,
            subjectId: task.subjectId,
            requestId: input.actor.requestId,
            before: {
              state: 'decided',
              ...(tile ? { disposition: tile.disposition, reasonCode: tile.reasonCode } : {}),
            },
            after: {
              state: 'open',
              restoredDisposition,
              restoredReasonCode,
              decisionId: decId,
              notes,
            },
          })
        },
      })
      decisionId = res.decisionId
    })
  )

  return {
    decisionId,
    taskId: input.taskId,
    state: 'open' as const,
    version: input.body.expectedVersion + 1,
    restoredDisposition,
    restoredReasonCode,
  }
}

// --- 3. Strictly Single-Item Identity Decisions ---

export type IdentityInlineCategoryDecision =
  | { action: 'accept_suggested'; categorySlug?: string }
  | { action: 'set_category'; categorySlug: string }
  | { action: 'leave_uncategorized' }

export type IdentityDecisionInput =
  | {
      decision: 'create_and_approve_product'
      expectedVersion: number
      product: {
        name: string
        brand?: string | null
        sizeLabel?: string | null
        sizeValue?: number | null
        sizeUnit?: CanonicalSizeUnit | null
        packCount?: number
        packLabel?: string | null
        form?: string | null
        variant?: string | null
      }
      selectedImageCandidateId?: string | null
      categoryDecision?: IdentityInlineCategoryDecision
      createAlias?: boolean
    }
  | {
      decision: 'attach_existing_product'
      expectedVersion: number
      productId: string
      createAlias?: boolean
      retailerScopedAlias?: boolean
    }
  | {
      decision: 'reject_identity'
      expectedVersion: number
      reasonCode: string
      notes?: string
    }

export async function decideIdentityTask(
  sql: AdminSql,
  input: {
    taskId: string
    actor: ReviewActor
    body: IdentityDecisionInput
  }
): Promise<{
  decisionId: string
  productId: string | null
  offerVersionId: string
  offerAccepted: boolean
}> {
  const preTask = await findReviewTaskById(sql, input.taskId)
  if (preTask === null) {
    throw new TaskNotFoundError(input.taskId)
  }
  if (preTask.queue !== 'identity') {
    throw new InvalidTaskSubjectError(
      `task ${input.taskId} is in queue '${preTask.queue}', expected 'identity'`
    )
  }
  if (preTask.subjectType !== 'extraction_item' && preTask.subjectType !== 'offer_version') {
    throw new InvalidTaskSubjectError(
      `identity task ${input.taskId} has unsupported subject_type '${preTask.subjectType}'`
    )
  }

  const decisionId = newId()
  let resolvedProductId: string | null = null
  let resolvedOfferVersionId = ''
  let offerAccepted = false

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      let extractionItemId: string | null = null
      let rawAliasName = ''
      let aliasSizeValue: number | null = null
      let aliasSizeUnit: CanonicalSizeUnit | null = null
      let aliasPackCount = 1
      let aliasForm: string | null = null
      let aliasVariant: string | null = null
      let sourceTileId: string | null = null
      let offerVersion: OfferVersionDetail | null = null

      if (preTask.subjectType === 'extraction_item') {
        const item = await findExtractionItemById(tx2, preTask.subjectId)
        if (item === null) {
          throw new InvalidTaskSubjectError(`extraction_item ${preTask.subjectId} not found`)
        }
        extractionItemId = item.id
        rawAliasName = item.rawName
        aliasSizeValue = item.sizeValue
        aliasSizeUnit = item.sizeUnit
        aliasPackCount = item.packCount
        aliasForm = item.form
        aliasVariant = item.variant
        sourceTileId = await findSourceTileForExtractionItem(tx2, {
          campaignPageId: item.campaignPageId,
          tileNo: item.tileNo,
        })
        if (sourceTileId === null) {
          throw new InvalidTaskSubjectError(`source_tile for extraction_item ${item.id} not found`)
        }
        offerVersion = await findLatestPendingOfferVersionForTile(tx2, sourceTileId)
      } else {
        offerVersion = await findOfferVersionDetail(tx2, preTask.subjectId)
        if (offerVersion === null) {
          throw new InvalidTaskSubjectError(`offer_version ${preTask.subjectId} not found`)
        }
        sourceTileId = offerVersion.sourceTileId
        const splitMeta = await findSplitLineMetadata(tx2, offerVersion.id)
        if (splitMeta !== null) {
          rawAliasName = splitMeta.name
          aliasSizeValue = splitMeta.sizeValue
          aliasSizeUnit = splitMeta.sizeUnit
          aliasPackCount = splitMeta.packCount
          aliasForm = splitMeta.form
          aliasVariant = splitMeta.variant
        }
      }

      if (offerVersion === null || offerVersion.state !== 'pending_review') {
        throw new InvalidTaskSubjectError(
          `task ${input.taskId} has no pending_review offer_version to decide`
        )
      }
      resolvedOfferVersionId = offerVersion.id

      const tile = await findSourceTileById(tx2, sourceTileId)
      if (tile === null) {
        throw new InvalidTaskSubjectError(`source_tile ${sourceTileId} not found`)
      }
      const revCtx = await findCampaignRevisionContext(tx2, offerVersion.campaignRevisionId)
      if (revCtx === null) {
        throw new CampaignRevisionNotFoundError(offerVersion.campaignRevisionId)
      }

      if (input.body.decision === 'reject_identity') {
        const reasonCode = input.body.reasonCode.trim()
        if (!reasonCode) {
          throw new InvalidAdminInputError('reject_identity requires a non-empty reasonCode')
        }
        await decideReviewTaskTx(tx2, {
          taskId: input.taskId,
          decision: 'reject_identity',
          expectedVersion: input.body.expectedVersion,
          actor: input.actor,
          decisionId,
          before: { productId: offerVersion.productId, state: offerVersion.state },
          after: { reasonCode, notes: input.body.notes ?? null },
          effect: async (etx) => {
            await rejectOfferVersion(etx, {
              offerVersionId: offerVersion!.id,
              decidedBy: input.actor.userId,
              decisionId,
            })
            const remaining = await countNonRejectedOffersForTile(etx, tile.id)
            if (remaining === 0 && revCtx.coverageState !== 'complete') {
              await updateSourceTileReview(etx, {
                tileId: tile.id,
                disposition: 'rejected',
                reasonCode,
                decisionId,
                decidedBy: input.actor.userId,
              })
            }
            await insertAuditEvent(etx, {
              action: 'review.identity_reject',
              subjectType: preTask.subjectType,
              subjectId: preTask.subjectId,
              requestId: input.actor.requestId,
              before: { offerVersionId: offerVersion!.id, productId: offerVersion!.productId },
              after: { offerState: 'rejected', reasonCode, decisionId },
            })
          },
        })
        return
      }

      if (input.body.decision === 'attach_existing_product') {
        const targetProductId = input.body.productId
        const createAlias = input.body.createAlias === true
        const retailerScoped = input.body.retailerScopedAlias !== false
        const bodyData = input.body

        await decideReviewTaskTx(tx2, {
          taskId: input.taskId,
          decision: 'attach_existing_product',
          expectedVersion: bodyData.expectedVersion,
          actor: input.actor,
          decisionId,
          before: { productId: offerVersion.productId },
          after: { productId: targetProductId, createAlias },
          effect: async (etx) => {
            const targetProd = await lockProductForUpdate(etx, targetProductId)
            if (targetProd === null) {
              throw new ProductNotFoundError(targetProductId)
            }
            if (createAlias && rawAliasName.trim() !== '') {
              const retailerIdForAlias = retailerScoped ? revCtx.retailerId : null
              const normalizedAlias = normalizeName(rawAliasName)
              const existingAlias = await checkActiveAliasConflict(etx, {
                retailerId: retailerIdForAlias,
                normalizedAlias,
                sizeValue: aliasSizeValue,
                sizeUnit: aliasSizeUnit,
                packCount: aliasPackCount,
                form: normalizeForm(aliasForm),
                variant: normalizeVariant(aliasVariant),
              })
              if (existingAlias !== null && existingAlias.productId !== targetProductId) {
                throw new AliasConflictError(
                  `alias '${normalizedAlias}' is already active for product ${existingAlias.productId}`
                )
              }
              if (existingAlias === null) {
                await createProductAlias(etx, {
                  productId: targetProductId,
                  retailerId: retailerIdForAlias,
                  rawAlias: rawAliasName,
                  sizeValue: aliasSizeValue,
                  sizeUnit: aliasSizeUnit,
                  packCount: aliasPackCount,
                  form: aliasForm,
                  variant: aliasVariant,
                  approvedBy: input.actor.userId,
                  decisionId,
                })
              }
            }

            await attachProductToOfferVersion(etx, {
              offerVersionId: offerVersion!.id,
              productId: targetProductId,
            })
            if (tile.disposition === 'accepted') {
              await acceptOfferVersion(etx, {
                offerVersionId: offerVersion!.id,
                decidedBy: input.actor.userId,
              })
              offerAccepted = true
            }
            resolvedProductId = targetProductId

            await insertAuditEvent(etx, {
              action: 'review.identity_attach_existing_product',
              subjectType: preTask.subjectType,
              subjectId: preTask.subjectId,
              requestId: input.actor.requestId,
              before: { offerVersionId: offerVersion!.id, productId: offerVersion!.productId },
              after: {
                productId: targetProductId,
                createAlias,
                offerAccepted,
                decisionId,
              },
            })
          },
        })
        return
      }

      // create_and_approve_product (strictly single-item)
      const bodyData = input.body
      const newProductId = newId()
      const cleanName = bodyData.product.name.trim()
      if (!cleanName) {
        throw new InvalidAdminInputError('product.name must not be empty')
      }
      const cleanBrand = bodyData.product.brand?.trim() || null
      const normName = normalizeName(cleanName)
      const normBrand = normalizeBrand(cleanBrand)
      const sizeTuple = parseSizeTuple(
        {
          raw: bodyData.product.sizeLabel ?? null,
          value: bodyData.product.sizeValue ?? null,
          unit: bodyData.product.sizeUnit ?? null,
          packCount: bodyData.product.packCount ?? 1,
        },
        cleanName
      )
      const finalSizeValue = bodyData.product.sizeValue ?? sizeTuple?.sizeValue ?? null
      const finalSizeUnit = bodyData.product.sizeUnit ?? sizeTuple?.sizeUnit ?? null
      const finalPackCount = bodyData.product.packCount ?? sizeTuple?.packCount ?? 1
      const finalSizeLabel = formatSizeLabel(
        finalSizeValue,
        finalSizeUnit,
        bodyData.product.sizeLabel ?? null
      )
      const finalForm = normalizeForm(bodyData.product.form, cleanName)
      const finalVariant = normalizeVariant(bodyData.product.variant)

      await decideReviewTaskTx(tx2, {
        taskId: input.taskId,
        decision: 'create_and_approve_product',
        expectedVersion: bodyData.expectedVersion,
        actor: input.actor,
        decisionId,
        before: { productId: offerVersion.productId },
        after: {
          productId: newProductId,
          productName: cleanName,
          selectedImageCandidateId: bodyData.selectedImageCandidateId ?? null,
          categoryDecision: bodyData.categoryDecision ?? null,
        },
        effect: async (etx) => {
          await insertProduct(etx, {
            id: newProductId,
            name: cleanName,
            brand: cleanBrand,
            normalizedName: normName,
            normalizedBrand: normBrand,
            sizeLabel: finalSizeLabel,
            sizeValue: finalSizeValue,
            sizeUnit: finalSizeUnit,
            packCount: finalPackCount,
            packLabel: bodyData.product.packLabel?.trim() || null,
            form: finalForm,
            variant: finalVariant,
            categorySlug: null,
            approvedBy: input.actor.userId,
            approvedAt: new Date(),
          })

          if (bodyData.selectedImageCandidateId) {
            await selectProductImageCandidateTx(etx, {
              candidateId: bodyData.selectedImageCandidateId,
              productId: newProductId,
              expectedExtractionItemId: extractionItemId ?? undefined,
              actor: input.actor,
              explicitDecisionId: decisionId,
            })
          }

          if (bodyData.categoryDecision) {
            const cd = bodyData.categoryDecision
            if (cd.action === 'leave_uncategorized') {
              await leaveUncategorizedDecisionTx(etx, {
                productId: newProductId,
                actor: input.actor,
                explicitDecisionId: decisionId,
                extractionItemId,
              })
            } else if (cd.action === 'set_category') {
              await setCategoryDecisionTx(etx, {
                productId: newProductId,
                categorySlug: cd.categorySlug,
                actor: input.actor,
                explicitDecisionId: decisionId,
                extractionItemId,
              })
            } else {
              // accept_suggested
              let slug = cd.categorySlug?.trim() || null
              if (!slug && extractionItemId !== null) {
                const sug = await findSuggestionByExtractionItem(etx, { extractionItemId })
                slug = sug?.suggestedSlug ?? null
              }
              if (!slug) {
                throw new InvalidAdminInputError(
                  'categoryDecision.action=accept_suggested requires a pending category suggestion or categorySlug'
                )
              }
              await setCategoryDecisionTx(etx, {
                productId: newProductId,
                categorySlug: slug,
                actor: input.actor,
                explicitDecisionId: decisionId,
                extractionItemId,
              })
            }
          } else if (extractionItemId !== null) {
            const sug = await findSuggestionByExtractionItem(etx, { extractionItemId })
            if (sug && sug.productId === null) {
              await attachSuggestionToProduct(etx, {
                suggestionId: sug.id,
                productId: newProductId,
              })
            }
          }

          if (bodyData.createAlias && rawAliasName.trim() !== '') {
            const normalizedAlias = normalizeName(rawAliasName)
            const existingAlias = await checkActiveAliasConflict(etx, {
              retailerId: revCtx.retailerId,
              normalizedAlias,
              sizeValue: aliasSizeValue,
              sizeUnit: aliasSizeUnit,
              packCount: aliasPackCount,
              form: normalizeForm(aliasForm),
              variant: normalizeVariant(aliasVariant),
            })
            if (existingAlias === null) {
              await createProductAlias(etx, {
                productId: newProductId,
                retailerId: revCtx.retailerId,
                rawAlias: rawAliasName,
                sizeValue: aliasSizeValue,
                sizeUnit: aliasSizeUnit,
                packCount: aliasPackCount,
                form: aliasForm,
                variant: aliasVariant,
                approvedBy: input.actor.userId,
                decisionId,
              })
            }
          }

          await attachProductToOfferVersion(etx, {
            offerVersionId: offerVersion!.id,
            productId: newProductId,
          })
          if (tile.disposition === 'accepted') {
            await acceptOfferVersion(etx, {
              offerVersionId: offerVersion!.id,
              decidedBy: input.actor.userId,
            })
            offerAccepted = true
          }
          resolvedProductId = newProductId

          await insertAuditEvent(etx, {
            action: 'review.identity_create_and_approve_product',
            subjectType: 'product',
            subjectId: newProductId,
            requestId: input.actor.requestId,
            before: { offerVersionId: offerVersion!.id, productId: null },
            after: {
              productId: newProductId,
              name: cleanName,
              selectedImageCandidateId: bodyData.selectedImageCandidateId ?? null,
              categoryDecision: bodyData.categoryDecision ?? null,
              offerAccepted,
              decisionId,
            },
          })
        },
      })
    })
  )

  return {
    decisionId,
    productId: resolvedProductId,
    offerVersionId: resolvedOfferVersionId,
    offerAccepted,
  }
}

// --- 4. Category Decisions ---

export type CategoryDecisionInput =
  | { decision: 'set_category'; expectedVersion: number; categorySlug: string }
  | { decision: 'leave_uncategorized'; expectedVersion: number }

export async function decideCategoryTask(
  sql: AdminSql,
  input: { taskId: string; actor: ReviewActor; body: CategoryDecisionInput }
): Promise<{
  decisionId: string
  productId: string
  categorySlug: string | null
  suggestionStatus: 'accepted' | 'overridden' | 'rejected' | null
}> {
  const preTask = await findReviewTaskById(sql, input.taskId)
  if (preTask === null) {
    throw new TaskNotFoundError(input.taskId)
  }
  if (preTask.queue !== 'category') {
    throw new InvalidTaskSubjectError(
      `task ${input.taskId} is in queue '${preTask.queue}', expected 'category'`
    )
  }

  let resolvedProductId = ''
  let finalSlug: string | null = null
  let suggestionStatus: 'accepted' | 'overridden' | 'rejected' | null = null
  const decisionId = newId()

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      let productId: string | null = null
      let extractionItemId: string | null = null
      if (preTask.subjectType === 'product') {
        productId = preTask.subjectId
      } else if (preTask.subjectType === 'extraction_item') {
        extractionItemId = preTask.subjectId
        const item = await findExtractionItemById(tx2, preTask.subjectId)
        if (item === null) {
          throw new InvalidTaskSubjectError(`extraction_item ${preTask.subjectId} not found`)
        }
        productId = item.matchedProductId
        if (productId === null) {
          const tileId = await findSourceTileForExtractionItem(tx2, {
            campaignPageId: item.campaignPageId,
            tileNo: item.tileNo,
          })
          if (tileId) {
            const ov = await findLatestOfferVersionForTile(tx2, tileId)
            productId = ov?.productId ?? null
          }
        }
      } else {
        throw new InvalidTaskSubjectError(
          `category task ${input.taskId} has unsupported subject_type '${preTask.subjectType}'`
        )
      }

      if (productId === null) {
        throw new ProductNotResolvedError(input.taskId)
      }
      resolvedProductId = productId

      await decideReviewTaskTx(tx2, {
        taskId: input.taskId,
        decision: input.body.decision,
        expectedVersion: input.body.expectedVersion,
        actor: input.actor,
        decisionId,
        after:
          input.body.decision === 'set_category'
            ? { productId, categorySlug: input.body.categorySlug }
            : { productId, categorySlug: null },
        effect: async (etx) => {
          if (input.body.decision === 'set_category') {
            const res = await setCategoryDecisionTx(etx, {
              productId: productId!,
              categorySlug: input.body.categorySlug,
              actor: input.actor,
              explicitDecisionId: decisionId,
              extractionItemId,
            })
            finalSlug = input.body.categorySlug
            suggestionStatus = res.suggestionStatus
          } else {
            await leaveUncategorizedDecisionTx(etx, {
              productId: productId!,
              actor: input.actor,
              explicitDecisionId: decisionId,
              extractionItemId,
            })
            finalSlug = null
            suggestionStatus = 'rejected'
          }
        },
      })
    })
  )

  return {
    decisionId,
    productId: resolvedProductId,
    categorySlug: finalSlug,
    suggestionStatus,
  }
}

// --- 5. Campaign Revision Completion ---

export async function completeCampaignRevisionAdmin(
  sql: AdminSql,
  input: { revisionId: string; expectedVersion: number; actor: ReviewActor }
): Promise<{
  revisionId: string
  coverageState: 'complete'
  version: number
  decisionId: string
}> {
  let decisionId = ''
  let finalVersion = 0

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const rev = await lockCampaignRevision(tx2, input.revisionId)
      if (rev === null) {
        throw new CampaignRevisionNotFoundError(input.revisionId)
      }
      if (rev.version !== input.expectedVersion) {
        throw new RevisionConflictError(input.revisionId)
      }
      if (rev.coverageState !== 'discovered' && rev.coverageState !== 'capturing') {
        throw new IllegalRevisionStateError(
          input.revisionId,
          rev.coverageState,
          'discovered or capturing'
        )
      }
      const priorState = rev.coverageState
      try {
        let nextExpectedVersion = input.expectedVersion
        if (rev.coverageState === 'discovered') {
          const capturing = await updateCoverageState(tx2, {
            revisionId: input.revisionId,
            to: 'capturing',
            expectedVersion: nextExpectedVersion,
          })
          if (capturing === null) {
            throw new RevisionConflictError(input.revisionId)
          }
          nextExpectedVersion = capturing.version
        }
        const complete = await updateCoverageState(tx2, {
          revisionId: input.revisionId,
          to: 'complete',
          expectedVersion: nextExpectedVersion,
        })
        if (complete === null) {
          throw new RevisionConflictError(input.revisionId)
        }
        finalVersion = complete.version
      } catch (error) {
        if ((error as { code?: string }).code === '23514') {
          throw new CoverageIncompleteError(
            error instanceof Error ? error.message : `revision ${input.revisionId} cannot complete`
          )
        }
        throw error
      }

      const openTask = await findOpenReviewTask(tx2, {
        queue: 'coverage',
        subjectType: 'campaign_revision',
        subjectId: input.revisionId,
      })
      decisionId = newId()
      if (openTask !== null) {
        const closed = await closeReviewTask(tx2, {
          taskId: openTask.id,
          expectedVersion: openTask.version,
        })
        if (!closed) {
          throw new TaskVersionConflictError(openTask.id, openTask.version)
        }
        await insertReviewDecision(tx2, {
          id: decisionId,
          taskId: openTask.id,
          decision: 'complete_revision',
          actorUserId: input.actor.userId,
          expectedVersion: openTask.version,
          before: { coverageState: priorState, version: input.expectedVersion },
          after: { coverageState: 'complete', version: finalVersion },
        })
      } else {
        const taskId = newId()
        await insertReviewTask(tx2, {
          id: taskId,
          queue: 'coverage',
          subjectType: 'campaign_revision',
          subjectId: input.revisionId,
          createdBy: input.actor.userId,
        })
        await closeReviewTask(tx2, { taskId, expectedVersion: 1 })
        await insertReviewDecision(tx2, {
          id: decisionId,
          taskId,
          decision: 'complete_revision',
          actorUserId: input.actor.userId,
          expectedVersion: 1,
          before: { coverageState: priorState, version: input.expectedVersion },
          after: { coverageState: 'complete', version: finalVersion },
        })
      }

      await insertAuditEvent(tx2, {
        action: 'campaign_revision.completed',
        subjectType: 'campaign_revision',
        subjectId: input.revisionId,
        requestId: input.actor.requestId,
        before: { coverageState: priorState, version: input.expectedVersion },
        after: { coverageState: 'complete', version: finalVersion, decisionId },
      })
    })
  )

  return {
    revisionId: input.revisionId,
    coverageState: 'complete',
    version: finalVersion,
    decisionId,
  }
}

// --- 6. Review Time & Campaign Quality/Cost/Operations Report ---

export async function logAdminReviewTime(
  sql: AdminSql,
  input: {
    revisionId: string
    queue: ReviewQueue
    durationSeconds: number
    actor: ReviewActor
  }
): Promise<ReviewTimeEntryRow> {
  const rev = await getCampaignRevision(sql, input.revisionId)
  if (rev === null) {
    throw new CampaignRevisionNotFoundError(input.revisionId)
  }
  return sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const entry = await recordReviewTimeEntry(tx2, {
        revisionId: input.revisionId,
        reviewerUserId: input.actor.userId,
        queue: input.queue,
        durationSeconds: input.durationSeconds,
      })
      await insertAuditEvent(tx2, {
        action: 'review.time_logged',
        subjectType: 'campaign_revision',
        subjectId: input.revisionId,
        requestId: input.actor.requestId,
        after: {
          entryId: entry.id,
          queue: entry.queue,
          durationSeconds: entry.durationSeconds,
        },
      })
      return entry
    })
  )
}

export async function getCampaignRevisionReport(sql: AdminSql, revisionId: string) {
  const ctx = await findCampaignRevisionContext(sql, revisionId)
  if (ctx === null) {
    throw new CampaignRevisionNotFoundError(revisionId)
  }

  const [pages, quality, exclusions, costSummary] = await Promise.all([
    listPagesForRevision(sql, revisionId),
    queryCampaignRevisionQualityMetrics(sql, revisionId),
    queryRevisionExclusions(sql, [revisionId]),
    summarizeRevisionCosts(sql, revisionId),
  ])

  const acceptedOfferCount = quality.offerStateCounts.accepted
  const totalCostUsd = costSummary.totalCostUsd
  const costPerAcceptedOfferUsd =
    totalCostUsd !== null && acceptedOfferCount > 0
      ? Number((totalCostUsd / acceptedOfferCount).toFixed(6))
      : null
  const reviewMinutes = Number((costSummary.reviewTimeSeconds / 60).toFixed(2))

  return {
    campaign: {
      campaignId: ctx.campaignId,
      revisionId: ctx.campaignRevisionId,
      revisionNo: ctx.revisionNo,
      version: ctx.revisionVersion,
      coverageState: ctx.coverageState,
      title: ctx.title,
      validFrom: ctx.validFrom,
      validUntilInclusive: ctx.validUntilInclusive,
      discoveredPages: ctx.discoveredPages,
      capturedPages: pages.length,
      discoveredTiles: ctx.discoveredTiles,
      storeSourceId: ctx.storeSourceId,
      storeCode: ctx.storeCode,
      storeName: ctx.storeName,
      retailerId: ctx.retailerId,
      retailerSlug: ctx.retailerSlug,
      retailerName: ctx.retailerName,
    },
    quality: {
      rawExtractions: quality.rawExtractionCounts,
      tiles: quality.tileDispositionCounts,
      offers: quality.offerStateCounts,
      identityDispositions: quality.identityDispositionCounts,
      categoryCoverage: quality.categoryCoverage,
      imageCoverage: quality.imageCoverage,
      exclusions,
    },
    costs: {
      callCount: costSummary.callCount,
      succeededCalls: costSummary.succeededCalls,
      failedCalls: costSummary.failedCalls,
      unknownCostCallCount: costSummary.unknownCostCallCount,
      totalCostUsd,
      costPerAcceptedOfferUsd,
      inputTokens: costSummary.inputTokens,
      outputTokens: costSummary.outputTokens,
      thinkingTokens: costSummary.thinkingTokens,
      cachedInputTokens: costSummary.cachedInputTokens,
    },
    operations: {
      acceptedOfferCount,
      decisionCount: quality.decisionCount,
      reviewTimeSeconds: costSummary.reviewTimeSeconds,
      reviewMinutes,
      reviewTimeByQueue: costSummary.reviewTimeByQueue,
    },
  }
}

// --- 7. Publication Preview, Draft, Approve, Commit ---

export interface PublicationPreviewResult {
  additionsCount: number
  removalsCount: number
  correctionsCount: number
  additions: PublicationManifestDiff['additions']
  removals: PublicationManifestDiff['removals']
  corrections: PublicationManifestDiff['corrections']
  acceptedOfferCount: number
  validityWindow: { validFrom: string | null; validUntilInclusive: string | null }
  excludedItems: Array<{
    revisionId: string
    sourceTileId: string
    pageNo: number
    tileNo: number
    disposition: string
    reasonCode: string
    label: string
  }>
  totalCostUsd: number | null
  costPerAcceptedOfferUsd: number | null
  reviewTimeSeconds: number
  reviewMinutes: number
  blockers: string[]
}

export async function buildPublicationPreview(
  sql: AdminSql | AdminTx,
  input: { revisionId?: string; items: PublicationItem[] }
): Promise<PublicationPreviewResult> {
  const diff = await computePublicationManifestDiff(sql, input)
  const exclusions = await queryRevisionExclusions(sql, diff.revisionIds)
  const costSummaries = await Promise.all(
    diff.revisionIds.map((revId) => summarizeRevisionCosts(sql, revId))
  )

  let totalCostUsd: number | null = costSummaries.length > 0 ? 0 : null
  let reviewTimeSeconds = 0
  for (const cs of costSummaries) {
    reviewTimeSeconds += cs.reviewTimeSeconds
    if (cs.totalCostUsd === null) {
      totalCostUsd = null
    } else if (totalCostUsd !== null) {
      totalCostUsd = Number((totalCostUsd + cs.totalCostUsd).toFixed(6))
    }
  }

  const costPerAcceptedOfferUsd =
    totalCostUsd !== null && diff.acceptedOfferCount > 0
      ? Number((totalCostUsd / diff.acceptedOfferCount).toFixed(6))
      : null

  return {
    additionsCount: diff.additions.length,
    removalsCount: diff.removals.length,
    correctionsCount: diff.corrections.length,
    additions: diff.additions,
    removals: diff.removals,
    corrections: diff.corrections,
    acceptedOfferCount: diff.acceptedOfferCount,
    validityWindow: diff.validityWindow,
    excludedItems: exclusions,
    totalCostUsd,
    costPerAcceptedOfferUsd,
    reviewTimeSeconds,
    reviewMinutes: Number((reviewTimeSeconds / 60).toFixed(2)),
    blockers: diff.blockers,
  }
}

export async function draftPublicationBatchAdmin(
  sql: AdminSql,
  input: {
    revisionId?: string
    items?: PublicationItem[]
    withdrawOfferIds?: string[]
    actor: ReviewActor
  }
) {
  let items: PublicationItem[] = []
  if (input.items !== undefined) {
    items = [...input.items]
  } else if (input.revisionId !== undefined) {
    const rev = await getCampaignRevision(sql, input.revisionId)
    if (rev === null) {
      throw new CampaignRevisionNotFoundError(input.revisionId)
    }
    const publishItems = await findAcceptedOfferItemsForRevision(sql, input.revisionId)
    const withdrawItems: PublicationItem[] = (input.withdrawOfferIds ?? []).map((offerId) => ({
      offerId,
      offerVersionId: null,
      action: 'withdraw' as PublicationAction,
    }))
    items = [...publishItems, ...withdrawItems]
  } else {
    throw new InvalidAdminInputError('either revisionId or items must be provided')
  }

  const seenOffers = new Set<string>()
  for (const item of items) {
    if ((item.action === 'publish') !== (item.offerVersionId !== null)) {
      throw new InvalidAdminInputError(
        `invalid manifest item for offer ${item.offerId}: publish requires offerVersionId, withdraw requires null`
      )
    }
    if (seenOffers.has(item.offerId)) {
      throw new InvalidAdminInputError(`duplicate offerId ${item.offerId} in publication manifest`)
    }
    seenOffers.add(item.offerId)
  }

  const batchId = newId()
  const taskId = newId()
  let manifestHashHex = ''

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const inserted = await insertPublicationBatch(tx2, { id: batchId, manifest: items })
      manifestHashHex = inserted.manifestHashHex
      await insertReviewTask(tx2, {
        id: taskId,
        queue: 'publication',
        subjectType: 'publication_batch',
        subjectId: batchId,
        createdBy: input.actor.userId,
      })
      await insertAuditEvent(tx2, {
        action: 'publication_batch.drafted',
        subjectType: 'publication_batch',
        subjectId: batchId,
        requestId: input.actor.requestId,
        after: {
          batchId,
          manifestHashHex,
          itemCount: items.length,
          revisionId: input.revisionId ?? null,
        },
      })
    })
  )

  const preview = await buildPublicationPreview(sql, {
    revisionId: input.revisionId,
    items,
  })

  return {
    batch: {
      id: batchId,
      state: 'draft' as const,
      version: 1,
      manifestHashHex,
      items,
      reviewTaskId: taskId,
    },
    preview,
  }
}

export async function approvePublicationBatchAdmin(
  sql: AdminSql,
  input: { batchId: string; expectedVersion: number; actor: ReviewActor }
): Promise<{
  batchId: string
  state: 'approved'
  version: number
  manifestHashHex: string
  decisionId: string
}> {
  let manifestHashHex = ''
  let nextVersion = 0
  const decisionId = newId()

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const batch = await lockPublicationBatch(tx2, input.batchId)
      if (batch === null) {
        throw new BatchNotFoundError(input.batchId)
      }
      if (batch.version !== input.expectedVersion || batch.state !== 'draft') {
        throw new BatchVersionConflictError(input.batchId, input.expectedVersion)
      }
      manifestHashHex = batch.manifestHashHex
      const approved = await approvePublicationBatchTx(tx2, {
        batchId: input.batchId,
        approvedBy: input.actor.userId,
        expectedVersion: input.expectedVersion,
      })
      if (!approved) {
        throw new BatchVersionConflictError(input.batchId, input.expectedVersion)
      }
      // approvePublicationBatchTx updates the row twice (draft -> awaiting_approval -> approved)
      nextVersion = input.expectedVersion + 2

      const openTask = await findOpenReviewTask(tx2, {
        queue: 'publication',
        subjectType: 'publication_batch',
        subjectId: input.batchId,
      })
      if (openTask !== null) {
        await closeReviewTask(tx2, {
          taskId: openTask.id,
          expectedVersion: openTask.version,
        })
        await insertReviewDecision(tx2, {
          id: decisionId,
          taskId: openTask.id,
          decision: 'approve_publication_batch',
          actorUserId: input.actor.userId,
          expectedVersion: openTask.version,
          before: { state: 'draft', version: input.expectedVersion },
          after: { state: 'approved', version: nextVersion, manifestHashHex },
        })
      } else {
        const taskId = newId()
        await insertReviewTask(tx2, {
          id: taskId,
          queue: 'publication',
          subjectType: 'publication_batch',
          subjectId: input.batchId,
          createdBy: input.actor.userId,
        })
        await closeReviewTask(tx2, { taskId, expectedVersion: 1 })
        await insertReviewDecision(tx2, {
          id: decisionId,
          taskId,
          decision: 'approve_publication_batch',
          actorUserId: input.actor.userId,
          expectedVersion: 1,
          before: { state: 'draft', version: input.expectedVersion },
          after: { state: 'approved', version: nextVersion, manifestHashHex },
        })
      }

      await insertAuditEvent(tx2, {
        action: 'publication_batch.approved',
        subjectType: 'publication_batch',
        subjectId: input.batchId,
        requestId: input.actor.requestId,
        before: { state: 'draft', version: input.expectedVersion },
        after: { state: 'approved', version: nextVersion, manifestHashHex, decisionId },
      })
    })
  )

  return {
    batchId: input.batchId,
    state: 'approved',
    version: nextVersion,
    manifestHashHex,
    decisionId,
  }
}

export async function commitPublicationBatchAdmin(
  sql: AdminSql,
  input: {
    batchId: string
    expectedVersion: number
    expectedManifestHashHex: string
    actor: ReviewActor
  }
): Promise<PublicationCommitResult & { version: number; decisionId: string }> {
  let result!: PublicationCommitResult
  let nextVersion = 0
  const decisionId = newId()

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const batch = await lockPublicationBatch(tx2, input.batchId)
      if (batch === null) {
        throw new BatchNotFoundError(input.batchId)
      }
      if (batch.version !== input.expectedVersion) {
        throw new BatchVersionConflictError(input.batchId, input.expectedVersion)
      }
      result = await commitPublicationBatchTx(tx2, {
        batchId: input.batchId,
        expectedManifestHashHex: input.expectedManifestHashHex,
      })
      const afterBatch = await getPublicationBatchById(tx2, input.batchId)
      nextVersion = afterBatch?.version ?? input.expectedVersion

      const openTask = await findOpenReviewTask(tx2, {
        queue: 'publication',
        subjectType: 'publication_batch',
        subjectId: input.batchId,
      })
      if (openTask !== null) {
        await closeReviewTask(tx2, {
          taskId: openTask.id,
          expectedVersion: openTask.version,
        })
        await insertReviewDecision(tx2, {
          id: decisionId,
          taskId: openTask.id,
          decision: 'commit_publication_batch',
          actorUserId: input.actor.userId,
          expectedVersion: openTask.version,
          before: { state: batch.state, version: input.expectedVersion },
          after: {
            state: 'published',
            version: nextVersion,
            published: result.published,
            withdrawn: result.withdrawn,
          },
        })
      } else {
        const taskId = newId()
        await insertReviewTask(tx2, {
          id: taskId,
          queue: 'publication',
          subjectType: 'publication_batch',
          subjectId: input.batchId,
          createdBy: input.actor.userId,
        })
        await closeReviewTask(tx2, { taskId, expectedVersion: 1 })
        await insertReviewDecision(tx2, {
          id: decisionId,
          taskId,
          decision: 'commit_publication_batch',
          actorUserId: input.actor.userId,
          expectedVersion: 1,
          before: { state: batch.state, version: input.expectedVersion },
          after: {
            state: 'published',
            version: nextVersion,
            published: result.published,
            withdrawn: result.withdrawn,
          },
        })
      }

      await insertAuditEvent(tx2, {
        action: 'publication_batch.committed',
        subjectType: 'publication_batch',
        subjectId: input.batchId,
        requestId: input.actor.requestId,
        before: { state: batch.state, version: input.expectedVersion },
        after: {
          state: 'published',
          version: nextVersion,
          published: result.published,
          withdrawn: result.withdrawn,
          alreadyPublished: result.alreadyPublished,
          decisionId,
        },
      })
    })
  )

  return { ...result, version: nextVersion, decisionId }
}

// --- 8. Audited Bulk-Accept Revision ---

export interface BulkAcceptSkippedTask {
  taskId: string
  queue: string
  reason: string
}

export interface BulkAcceptRevisionResult {
  revisionId: string
  extractionAccepted: number
  extractionRejected: number
  identityCreated: number
  identityAttached: number
  categoryDecided: number
  skipped: BulkAcceptSkippedTask[]
  remainingOpen: number
}

function isExtractionBulkConflict(err: unknown): err is Error {
  return (
    err instanceof InvalidAdminInputError ||
    err instanceof InvalidTaskSubjectError ||
    err instanceof TaskVersionConflictError ||
    err instanceof AcceptanceIncompleteError ||
    err instanceof IllegalOfferTransitionError ||
    err instanceof OfferVersionConflictError
  )
}

function isIdentityBulkConflict(err: unknown): err is Error {
  return (
    err instanceof InvalidAdminInputError ||
    err instanceof InvalidTaskSubjectError ||
    err instanceof AliasConflictError ||
    err instanceof TaskVersionConflictError ||
    err instanceof ProductNotFoundError ||
    err instanceof InvalidCategorySlugError ||
    err instanceof AcceptanceIncompleteError ||
    err instanceof IllegalOfferTransitionError ||
    err instanceof OfferVersionConflictError ||
    err instanceof ImageCandidateAlreadyDecidedError ||
    err instanceof ImageCandidateNotFoundError ||
    err instanceof ProductImageCandidateMismatchError
  )
}

function isCategoryBulkConflict(err: unknown): err is Error {
  return (
    err instanceof ProductNotResolvedError ||
    err instanceof InvalidAdminInputError ||
    err instanceof InvalidTaskSubjectError ||
    err instanceof TaskVersionConflictError ||
    err instanceof InvalidCategorySlugError
  )
}

/**
 * Audited bulk-accept for a single campaign revision across open extraction,
 * identity, and category tasks (capped at maxTasks <= 100 to stay well under
 * nginx 60s timeout). Each item still executes through the existing atomic
 * per-task decision services, followed by one summary audit_events row.
 */
export async function bulkAcceptRevisionAdmin(
  sql: AdminSql,
  input: { revisionId: string; actor: ReviewActor; maxTasks?: number }
): Promise<BulkAcceptRevisionResult> {
  const rev = await getCampaignRevision(sql, input.revisionId)
  if (rev === null) {
    throw new CampaignRevisionNotFoundError(input.revisionId)
  }
  if (rev.coverageState === 'complete') {
    throw new RevisionAlreadyCompleteError(input.revisionId)
  }

  let budget = Math.max(1, Math.min(100, input.maxTasks ?? 100))
  let extractionAccepted = 0
  let extractionRejected = 0
  let identityCreated = 0
  let identityAttached = 0
  let categoryDecided = 0
  const skipped: BulkAcceptSkippedTask[] = []

  // Pass 1: extraction
  const extractionTasks = await queryAdminQueueTasks(sql, {
    queue: 'extraction',
    state: 'open',
    revisionId: input.revisionId,
    limit: Math.min(200, budget),
  })
  for (const task of extractionTasks) {
    if (budget <= 0) break
    if (task.subjectType !== 'source_tile') {
      skipped.push({
        taskId: task.id,
        queue: 'extraction',
        reason: `unsupported extraction subjectType '${task.subjectType}'`,
      })
      continue
    }
    try {
      const [tile, pendingOffer] = await Promise.all([
        findSourceTileById(sql, task.subjectId),
        findLatestPendingOfferVersionForTile(sql, task.subjectId),
      ])
      if (pendingOffer === null) {
        await decideExtractionTask(sql, {
          taskId: task.id,
          actor: input.actor,
          body: {
            decision: 'reject_tile',
            expectedVersion: task.version,
            reasonCode: tile?.reasonCode?.trim() || 'excluded_no_offer',
          },
        })
        extractionRejected += 1
      } else {
        await decideExtractionTask(sql, {
          taskId: task.id,
          actor: input.actor,
          body: {
            decision: 'accept_tile',
            expectedVersion: task.version,
          },
        })
        extractionAccepted += 1
      }
      budget -= 1
    } catch (err) {
      if (isExtractionBulkConflict(err)) {
        skipped.push({ taskId: task.id, queue: 'extraction', reason: err.message })
      } else {
        throw err
      }
    }
  }

  // Pass 2: identity
  if (budget > 0) {
    const identityTasks = await queryAdminQueueTasks(sql, {
      queue: 'identity',
      state: 'open',
      revisionId: input.revisionId,
      limit: Math.min(200, budget),
    })
    for (const task of identityTasks) {
      if (budget <= 0) break
      try {
        const detail = await getAdminReviewTaskDetail(sql, undefined, { taskId: task.id })
        const pendingImages = detail.imageCandidates.filter((c) => c.status === 'pending')
        const selectedImageCandidateId =
          pendingImages.find(
            (c) =>
              c.brandMatchStatus === 'matched' || c.brandMatchStatus === 'unbranded_illustrative'
          )?.id ?? pendingImages[0]?.id

        const categoryDecision = detail.categorySuggestion?.suggestedSlug
          ? {
              action: 'accept_suggested' as const,
              categorySlug: detail.categorySuggestion.suggestedSlug,
            }
          : { action: 'leave_uncategorized' as const }

        const top = detail.identityCandidates[0]
        if (
          top &&
          top.approved &&
          top.blockingPassed &&
          (top.trgmSimilarity >= 0.92 || (top.aliasSimilarity ?? 0) >= 0.92)
        ) {
          await decideIdentityTask(sql, {
            taskId: task.id,
            actor: input.actor,
            body: {
              decision: 'attach_existing_product',
              expectedVersion: detail.task.version,
              productId: top.productId,
              createAlias: true,
            },
          })
          identityAttached += 1
          budget -= 1
          continue
        }

        const split = detail.splitLineItem
        const ext = detail.extractionItem
        const name = (split ? split.name : ext?.normalizedName || ext?.rawName || '').trim()
        if (!name) {
          skipped.push({ taskId: task.id, queue: 'identity', reason: 'missing_product_name' })
          continue
        }
        const brand =
          (split ? split.brand : ext?.normalizedBrand || ext?.rawBrand || null)?.trim() || null
        const src = split ?? ext
        const sizeValue = src?.sizeValue ?? null
        const sizeUnit = src?.sizeUnit ?? null
        const sizeLabel =
          src?.sizeRaw?.trim() ||
          (sizeValue !== null && sizeUnit ? `${sizeValue} ${sizeUnit}` : null)
        const product = {
          name,
          brand,
          sizeValue,
          sizeUnit,
          sizeLabel,
          packCount: src?.packCount ?? 1,
          packLabel: src?.packLabel?.trim() || null,
          form: src?.form?.trim() || null,
          variant: src?.variant?.trim() || null,
        }

        await decideIdentityTask(sql, {
          taskId: task.id,
          actor: input.actor,
          body: {
            decision: 'create_and_approve_product',
            expectedVersion: detail.task.version,
            product,
            createAlias: true,
            ...(selectedImageCandidateId ? { selectedImageCandidateId } : {}),
            categoryDecision,
          },
        })
        identityCreated += 1
        budget -= 1
      } catch (err) {
        if (isIdentityBulkConflict(err)) {
          skipped.push({ taskId: task.id, queue: 'identity', reason: err.message })
        } else {
          throw err
        }
      }
    }
  }

  // Pass 3: category
  if (budget > 0) {
    const categoryTasks = await queryAdminQueueTasks(sql, {
      queue: 'category',
      state: 'open',
      revisionId: input.revisionId,
      limit: Math.min(200, budget),
    })
    for (const task of categoryTasks) {
      if (budget <= 0) break
      try {
        const detail = await getAdminReviewTaskDetail(sql, undefined, { taskId: task.id })
        if (detail.product === null) {
          skipped.push({ taskId: task.id, queue: 'category', reason: 'unresolved_product' })
          continue
        }
        if (detail.categorySuggestion?.suggestedSlug) {
          await decideCategoryTask(sql, {
            taskId: task.id,
            actor: input.actor,
            body: {
              decision: 'set_category',
              categorySlug: detail.categorySuggestion.suggestedSlug,
              expectedVersion: detail.task.version,
            },
          })
        } else {
          await decideCategoryTask(sql, {
            taskId: task.id,
            actor: input.actor,
            body: {
              decision: 'leave_uncategorized',
              expectedVersion: detail.task.version,
            },
          })
        }
        categoryDecided += 1
        budget -= 1
      } catch (err) {
        if (isCategoryBulkConflict(err)) {
          skipped.push({ taskId: task.id, queue: 'category', reason: err.message })
        } else {
          throw err
        }
      }
    }
  }

  const remainingOpen = (await queryOpenReviewQueueCountsByRevision(sql, input.revisionId))
    .totalOpen

  const result: BulkAcceptRevisionResult = {
    revisionId: input.revisionId,
    extractionAccepted,
    extractionRejected,
    identityCreated,
    identityAttached,
    categoryDecided,
    skipped,
    remainingOpen,
  }

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      await insertAuditEvent(tx2, {
        action: 'review.revision_bulk_accept',
        subjectType: 'campaign_revision',
        subjectId: input.revisionId,
        requestId: input.actor.requestId,
        after: result,
      })
    })
  )

  return result
}
