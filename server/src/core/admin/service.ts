import {
  currentWibDate,
  formatCanonicalSizeLabel,
  isSafeToAutoSplit,
  isValidIdrAmount,
  multiBuyExceedsQuantityLimit,
  newId,
  normalizeBrand,
  normalizeForm,
  normalizeName,
  normalizeVariant,
  parseSizeTuple,
  type CanonicalSizeUnit,
  type EvidenceBbox,
} from '../../domain'
import type { CampaignRevisionState, RunState } from '../../contract'
import { canonicalJson, digestsEqual, sha256Hex } from '../../platform/crypto'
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
  executeSafeSplitForTileTx,
  findLatestCanonicalizationByExtractionItem,
  listLatestCanonicalizationsByExtractionItems,
  listMultiSizeCanonicalizationCandidatesForRevision,
  type ExtractionItemCanonicalizationRow,
} from '../canonicalizations'
import {
  InvalidCategorySlugError,
  attachSuggestionToProduct,
  decideSuggestionRow,
  findCategoryBySlug,
  findSuggestionByExtractionItem,
  findSuggestionByProduct,
  leaveUncategorizedDecisionTx,
  listCategories,
  rejectPendingSuggestionsForProductTx,
  setCategoryDecisionTx,
} from '../categorization'
import {
  queryRevisionCostSummary,
  recordReviewTimeEntry,
  summarizeRevisionCosts,
  type ReviewQueue,
  type ReviewTimeEntryRow,
} from '../costs'
import {
  campaignPageBelongsToRevision,
  countOpenNonPromoFlagsByStore,
  extractNonPromoManifestFields,
  findExistingNonPromoFlagByScope,
  findNonPromoFlagById,
  findRevisionMetaForNonPromoFlag,
  findSourceTileMetaForNonPromoFlag,
  insertNonPromoOcrFlag,
  listNonPromoOcrFlags,
  resolveNonPromoOcrFlagTx,
  type AdminNonPromoOcrFlagRow,
  type NonPromoFlagStatus,
} from '../non-promo-flags'
import {
  findBestRevisionValidityWindow,
  findExtractionItemById,
  findExtractionItemByPageAndTile,
} from '../extractions'
import {
  CLIENT_ID_PIPELINE,
  IdempotencyConflictError,
  findIngestRequest,
  insertIngestRequest,
} from '../ingest'
import {
  createProductAlias,
  evaluateItemMatch,
  insertProductAlias,
  listActiveProductAliasesForUpdate,
  listProductAliasesWithRetailer,
  markProductAliasRevoked,
} from '../matching'
import {
  AcceptanceIncompleteError,
  IllegalOfferTransitionError,
  OfferVersionConflictError,
  acceptOfferVersion,
  attachProductToOfferVersion,
  countNonRejectedOffersForTile,
  countOfferVersionsByStateForProduct,
  findAcceptedVersion,
  findLatestOfferVersionForTile,
  findLatestPendingOfferVersionForTile,
  findOfferByTileAndLine,
  findOfferVersionDetail,
  insertOffer,
  insertOfferVersion,
  insertOfferVersionEvidence,
  insertOfferVersionPrice,
  insertOfferVersionRegion,
  listActiveOfferIdsForProduct,
  listPendingAttachedOfferVersionsForRevision,
  listPendingMissingValidityOffersForRevision,
  listPendingOfferVersionIdsForTile,
  listRecentOffersForProduct,
  lockNonTerminalOfferVersionsForProduct,
  lockOfferVersion,
  lockTileForRescue,
  nextOfferSeq,
  nextSourceLine,
  rejectOfferVersion,
  repointPendingOfferVersionsTx,
  submitOfferVersionForReview,
  supersedeOfferVersionTx,
  updatePendingOfferVersionFields,
  type OfferVersionDetail,
  type PriceBasis,
  type ReferenceBasis,
} from '../offers'
import {
  ImageCandidateAlreadyDecidedError,
  ImageCandidateNotFoundError,
  ProductImageCandidateMismatchError,
  ProductVersionConflictError,
  findImageCandidateByTargetSha,
  insertImageCandidate,
  listImageCandidates,
  rejectPendingCandidatesForProductTx,
  selectProductImageCandidateTx,
} from '../product-images'
import {
  backfillMergedTargetProductTx,
  findProductById,
  insertProduct,
  listAdminProductsPage,
  listMergedFromProductIds,
  lockProductForUpdate,
  lockProductsForUpdate,
  markProductMergedTx,
  repointMergedProductPersonalStateTx,
  updateProductDisplayFieldsTx,
} from '../products'
import {
  BatchNotFoundError,
  VersionNotAcceptableError,
  approvePublicationBatchTx,
  commitPublicationBatchTx,
  computePublicationManifestDiff,
  countOfferPointersByProductIds,
  findAcceptedOfferItemsForRevision,
  findAcceptedOfferItemsNotLiveForRevision,
  getLiveOfferPointer,
  lockOfferPublicationPointerForUpdate,
  lockPublicationTargets,
  getPublicationBatchById,
  getRevisionPageTiles,
  hasLiveOfferForTile,
  insertPublicationBatch,
  listHeldTilesForRevision,
  listLiveOffersForAdmin,
  listOfferPointerStates,
  listRevisionPagesWithCounts,
  lockPublicationBatch,
  summarizeStorePublicationHealth,
  updatePublishedPointerPreservingWithdrawalTx,
  type AdminHeldTilesResult,
  type AdminLiveOfferRow,
  type AdminRevisionPageTilesResult,
  type AdminRevisionPagesResult,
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
  listOpenReviewTasksForSubject,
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
  listStoreRecentRevisionsForHealth,
  queryAdminQueueTasks,
  queryCampaignRevisionQualityMetrics,
  queryCompactIdentityTasks,
  queryOpenReviewQueueCountsByRevision,
  queryRevisionExclusions,
  type AdminReviewRevisionSummary,
  type AdminSql,
  type AdminTx,
  type CompactIdentityCandidateRow,
  type CompactIdentityTaskSeed,
  type QueueTaskSummaryRow,
} from './repository'
import {
  listLatestRunsByStoreCodes,
  listLatestScheduledTicksByStoreIds,
  type HealthRunCommandKind,
  type LatestRunHealthRow,
  type LatestScheduledTickRow,
} from '../runs'
import {
  SourceRegistryNotFoundError,
  getStoreSourceByCode,
  listSources,
  type CertificationState,
  type SourceRunMode,
  type SourceVisibility,
} from '../sources'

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

export class ProductAlreadyMergedError extends Error {
  readonly name = 'ProductAlreadyMergedError'

  constructor(productId: string, mergedIntoProductId: string, context?: string) {
    super(
      context ??
        `product ${productId} is already merged into ${mergedIntoProductId} and cannot be mutated`
    )
  }
}

export class ProductNotApprovedError extends Error {
  readonly name = 'ProductNotApprovedError'

  constructor(productId: string) {
    super(`target product ${productId} is not approved and cannot receive approved or live offers`)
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

export class OfferNotFoundError extends Error {
  readonly name = 'OfferNotFoundError'

  constructor(offerId: string) {
    super(`live offer ${offerId} was not found`)
  }
}

export class NothingToRestoreError extends Error {
  readonly name = 'NothingToRestoreError'

  constructor(offerId: string) {
    super(`offer ${offerId} has no withdrawn pointer to restore`)
  }
}

export class AutoPublishPreconditionError extends Error {
  readonly name = 'AutoPublishPreconditionError'

  constructor(message: string) {
    super(message)
  }
}

export class SourceTileNotFoundError extends Error {
  readonly name = 'SourceTileNotFoundError'

  constructor(sourceTileId: string) {
    super(`source tile ${sourceTileId} does not exist`)
  }
}

export class CampaignPageNotFoundError extends Error {
  readonly name = 'CampaignPageNotFoundError'

  constructor(revisionId: string, pageNo: number) {
    super(`page ${pageNo} for campaign revision ${revisionId} does not exist`)
  }
}

export class NonPromoFlagNotFoundError extends Error {
  readonly name = 'NonPromoFlagNotFoundError'

  constructor(flagId: string) {
    super(`non-promo OCR flag ${flagId} was not found`)
  }
}

export class NonPromoFlagAlreadyResolvedError extends Error {
  readonly name = 'NonPromoFlagAlreadyResolvedError'

  constructor(flagId: string, status: string) {
    super(`non-promo OCR flag ${flagId} is already ${status}`)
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

function formatCanonicalizationDto(row: ExtractionItemCanonicalizationRow | null) {
  if (row === null) return null
  return {
    id: row.id,
    extractionItemId: row.extractionItemId,
    providerCallId: row.providerCallId,
    promptVersionId: row.promptVersionId,
    brand: row.canonicalBrand,
    name: row.canonicalName,
    variant: row.canonicalVariant,
    sizeValue: row.sizeValue,
    sizeUnit: row.sizeUnit,
    packCount: row.packCount,
    sizeLabel: row.sizeLabel,
    packLabel: row.packLabel,
    form: row.form,
    isMultiSizeBundle: row.isMultiSizeBundle,
    suggestedSplitSkus: row.suggestedSplitSkus,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
  }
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

  const [prodImages, itemImages, canonicalizationRow] = await Promise.all([
    resolvedProductId !== null
      ? listImageCandidates(sql, { productId: resolvedProductId })
      : Promise.resolve([]),
    extractionItem !== null
      ? listImageCandidates(sql, { extractionItemId: extractionItem.id })
      : Promise.resolve([]),
    extractionItem !== null
      ? findLatestCanonicalizationByExtractionItem(sql, extractionItem.id)
      : Promise.resolve(null),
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
    canonicalization: formatCanonicalizationDto(canonicalizationRow),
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
          inputModality: categorySuggestion.inputModality,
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

function assertMultiBuyReachable(
  multiBuyQuantity: number | null | undefined,
  quantityLimit: number | null | undefined,
  labelPrefix = ''
): void {
  if (!multiBuyExceedsQuantityLimit(multiBuyQuantity, quantityLimit)) return
  const prefix = labelPrefix ? `${labelPrefix}: ` : ''
  throw new InvalidAdminInputError(
    `${prefix}multiBuyQuantity (${multiBuyQuantity}) must not exceed quantityLimit (${quantityLimit})`
  )
}

export interface CreatedSplitOffer {
  offerId: string
  offerVersionId: string
  identityTaskId: string
  sourceLine: number
}

async function splitSourceTileTx(
  tx2: AdminTx,
  input: {
    triggerTask: { id: string; queue: string; subjectType: string; subjectId: string }
    tileId: string
    expectedVersion: number
    lines: SplitLineInput[]
    actor: ReviewActor
    decisionId: string
  }
): Promise<CreatedSplitOffer[]> {
  if (input.lines.length === 0) {
    throw new InvalidAdminInputError('split_tile requires at least 1 line item')
  }

  const tile = await findSourceTileById(tx2, input.tileId)
  if (tile === null) {
    throw new InvalidTaskSubjectError(`source tile ${input.tileId} not found`)
  }
  const revCtx = await findCampaignRevisionContext(tx2, tile.campaignRevisionId)
  if (revCtx === null) {
    throw new CampaignRevisionNotFoundError(tile.campaignRevisionId)
  }
  if (revCtx.coverageState === 'complete') {
    throw new RevisionAlreadyCompleteError(revCtx.campaignRevisionId)
  }

  const [latestOffer, pageRow, itemRow] = await Promise.all([
    findLatestOfferVersionForTile(tx2, input.tileId),
    findBrochurePageById(tx2, tile.pageId),
    findExtractionItemByPageAndTile(tx2, {
      campaignPageId: tile.pageId,
      tileNo: tile.tileNo,
    }),
  ])
  let nextLine = await nextSourceLine(tx2, input.tileId)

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

  for (const line of input.lines) {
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
    const finalSizeValue = line.sizeValue ?? parsedSize?.sizeValue ?? null
    const finalSizeUnit = line.sizeUnit ?? parsedSize?.sizeUnit ?? null
    const finalPackCount = line.packCount ?? parsedSize?.packCount ?? 1
    splitLinesMeta.push({
      offerId,
      offerVersionId,
      identityTaskId,
      sourceLine,
      name: line.name.trim(),
      brand: line.brand?.trim() || null,
      sizeRaw:
        line.sizeRaw?.trim() ||
        formatCanonicalSizeLabel(finalSizeValue, finalSizeUnit, finalPackCount),
      sizeValue: finalSizeValue,
      sizeUnit: finalSizeUnit,
      packCount: finalPackCount,
      packLabel: line.packLabel?.trim() || null,
      form: line.form?.trim() || null,
      variant: line.variant?.trim() || null,
    })
  }

  const createdOffers: CreatedSplitOffer[] = []

  const applySplitEffect = async (etx: AdminTx): Promise<void> => {
    await updateSourceTileReview(etx, {
      tileId: input.tileId,
      disposition: 'accepted',
      reasonCode: null,
      decisionId: input.decisionId,
      decidedBy: input.actor.userId,
    })

    const pendingIds = await listPendingOfferVersionIdsForTile(etx, input.tileId)
    for (const ovId of pendingIds) {
      await rejectOfferVersion(etx, {
        offerVersionId: ovId,
        decidedBy: input.actor.userId,
        decisionId: input.decisionId,
      })
    }

    if (itemRow !== null) {
      const openIdentity = await findOpenReviewTask(etx, {
        queue: 'identity',
        subjectType: 'extraction_item',
        subjectId: itemRow.id,
      })
      if (openIdentity !== null && openIdentity.id !== input.triggerTask.id) {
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
            after: { splitDecisionId: input.decisionId },
          })
        }
      }
      await closeSiblingOpenCategoryTaskTx(etx, {
        extractionItemId: itemRow.id,
        excludeTaskId: input.triggerTask.id,
        decision: 'superseded_by_tile_split',
        actorUserId: input.actor.userId,
        after: { splitDecisionId: input.decisionId },
      })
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

    for (let i = 0; i < input.lines.length; i++) {
      const line = input.lines[i]!
      const meta = splitLinesMeta[i]!
      if (line.prices.length === 0) {
        throw new InvalidAdminInputError(`split line ${i + 1} requires at least one price`)
      }
      assertMultiBuyReachable(line.multiBuyQuantity, line.quantityLimit, `split line ${i + 1}`)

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
        sourceTileId: input.tileId,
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
      subjectId: input.tileId,
      requestId: input.actor.requestId,
      before: { disposition: tile.disposition, reasonCode: tile.reasonCode },
      after: {
        decisionId: input.decisionId,
        triggeredFromQueue: input.triggerTask.queue,
        triggeredTaskId: input.triggerTask.id,
        createdOffers,
      },
    })
  }

  if (input.triggerTask.queue === 'extraction') {
    await decideReviewTaskTx(tx2, {
      taskId: input.triggerTask.id,
      decision: 'split_tile',
      expectedVersion: input.expectedVersion,
      actor: input.actor,
      decisionId: input.decisionId,
      before: { disposition: tile.disposition, reasonCode: tile.reasonCode },
      after: { disposition: 'accepted', splitLines: splitLinesMeta },
      effect: applySplitEffect,
    })
  } else {
    const closedTrigger = await closeReviewTask(tx2, {
      taskId: input.triggerTask.id,
      expectedVersion: input.expectedVersion,
    })
    if (!closedTrigger) {
      throw new TaskVersionConflictError(input.triggerTask.id, input.expectedVersion)
    }
    await insertReviewDecision(tx2, {
      id: newId(),
      taskId: input.triggerTask.id,
      decision: 'superseded_by_tile_split',
      actorUserId: input.actor.userId,
      expectedVersion: input.expectedVersion,
      before: { state: 'open' },
      after: { splitDecisionId: input.decisionId },
    })

    // Always anchor the split_tile review_decisions row on the source_tile task
    // (reusing an open extraction task or creating+closing one inside the same tx)
    // so findSplitLineMetadata always resolves split line metadata cleanly.
    const openTileTask = await findOpenReviewTask(tx2, {
      queue: 'extraction',
      subjectType: 'source_tile',
      subjectId: input.tileId,
    })
    if (openTileTask !== null) {
      const closedTileTask = await closeReviewTask(tx2, {
        taskId: openTileTask.id,
        expectedVersion: openTileTask.version,
      })
      if (!closedTileTask) {
        throw new TaskVersionConflictError(openTileTask.id, openTileTask.version)
      }
      await insertReviewDecision(tx2, {
        id: input.decisionId,
        taskId: openTileTask.id,
        decision: 'split_tile',
        actorUserId: input.actor.userId,
        expectedVersion: openTileTask.version,
        before: { disposition: tile.disposition, reasonCode: tile.reasonCode },
        after: { disposition: 'accepted', splitLines: splitLinesMeta },
      })
    } else {
      const syntheticTileTaskId = newId()
      await insertReviewTask(tx2, {
        id: syntheticTileTaskId,
        queue: 'extraction',
        subjectType: 'source_tile',
        subjectId: input.tileId,
        createdBy: input.actor.userId,
      })
      await closeReviewTask(tx2, { taskId: syntheticTileTaskId, expectedVersion: 1 })
      await insertReviewDecision(tx2, {
        id: input.decisionId,
        taskId: syntheticTileTaskId,
        decision: 'split_tile',
        actorUserId: input.actor.userId,
        expectedVersion: 1,
        before: { disposition: tile.disposition, reasonCode: tile.reasonCode },
        after: { disposition: 'accepted', splitLines: splitLinesMeta },
      })
    }

    await applySplitEffect(tx2)
  }

  return createdOffers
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
  createdOffers?: CreatedSplitOffer[]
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
    const splitBody = input.body
    if (splitBody.lines.length === 0) {
      throw new InvalidAdminInputError('split_tile requires at least 1 line item')
    }
    let createdOffers: CreatedSplitOffer[] = []
    await sql.begin((tx) =>
      withTenant(tx, input.actor, async (tx2) => {
        createdOffers = await splitSourceTileTx(tx2, {
          triggerTask: preTask,
          tileId,
          expectedVersion: splitBody.expectedVersion,
          lines: splitBody.lines,
          actor: input.actor,
          decisionId,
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
              await closeSiblingOpenCategoryTaskTx(etx, {
                extractionItemId: itemRow.id,
                decision: 'closed_by_tile_rejection',
                actorUserId: input.actor.userId,
                after: { tileDecisionId: decisionId, reasonCode },
              })
            }

            if (reasonCode === 'non_promo_content') {
              const meta = await findRevisionMetaForNonPromoFlag(etx, tile.campaignRevisionId)
              if (meta !== null) {
                const costSummary = await queryRevisionCostSummary(etx, tile.campaignRevisionId)
                const manifestMeta = extractNonPromoManifestFields(
                  meta.manifest,
                  meta.sourceCampaignRef
                )
                await insertNonPromoOcrFlag(
                  etx,
                  {
                    id: newId(),
                    storeSourceId: meta.storeSourceId,
                    campaignRevisionId: tile.campaignRevisionId,
                    pageId: tile.pageId,
                    sourceTileId: tileId,
                    sourceCampaignRef: meta.sourceCampaignRef,
                    shortCode: manifestMeta.shortCode,
                    permalink: manifestMeta.permalink,
                    caption: manifestMeta.caption,
                    matchedSignals: manifestMeta.matchedSignals,
                    detectionSource: 'admin_flag',
                    spendUsd: costSummary.totalCostUsd,
                    notes,
                    flaggedBy: input.actor.userId,
                  },
                  { onConflictDoNothing: true }
                )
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

      if (pendingOffer !== null) {
        assertMultiBuyReachable(
          edits?.multiBuyQuantity !== undefined
            ? edits.multiBuyQuantity
            : pendingOffer.multiBuyQuantity,
          edits?.quantityLimit !== undefined ? edits.quantityLimit : pendingOffer.quantityLimit
        )
      }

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
            evidenceBbox: edits?.evidenceBbox,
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
                pwpMinSpendIdr: pendingOffer.pwpMinSpendIdr,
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
  | {
      decision: 'split_tile'
      expectedVersion: number
      lines: SplitLineInput[]
    }

export interface DecideIdentityTaskResult {
  decisionId: string
  productId: string | null
  offerVersionId: string
  offerAccepted: boolean
  createdOffers?: CreatedSplitOffer[]
}

async function decideIdentityTaskTx(
  tx2: AdminTx,
  input: {
    preTask: { id: string; queue: string; subjectType: string; subjectId: string }
    actor: ReviewActor
    body: IdentityDecisionInput
    decisionId: string
  }
): Promise<DecideIdentityTaskResult> {
  const { preTask, decisionId } = input

  if (input.body.decision === 'split_tile') {
    const splitBody = input.body
    if (splitBody.lines.length === 0) {
      throw new InvalidAdminInputError('split_tile requires at least 1 line item')
    }
    let tileId: string | null = null
    if (preTask.subjectType === 'extraction_item') {
      const item = await findExtractionItemById(tx2, preTask.subjectId)
      if (item === null) {
        throw new InvalidTaskSubjectError(`extraction_item ${preTask.subjectId} not found`)
      }
      tileId = await findSourceTileForExtractionItem(tx2, {
        campaignPageId: item.campaignPageId,
        tileNo: item.tileNo,
      })
    } else {
      const ov = await findOfferVersionDetail(tx2, preTask.subjectId)
      if (ov === null) {
        throw new InvalidTaskSubjectError(`offer_version ${preTask.subjectId} not found`)
      }
      tileId = ov.sourceTileId
    }
    if (tileId === null) {
      throw new InvalidTaskSubjectError(
        `source_tile for ${preTask.subjectType} ${preTask.subjectId} not found`
      )
    }

    const createdOffers = await splitSourceTileTx(tx2, {
      triggerTask: preTask,
      tileId,
      expectedVersion: splitBody.expectedVersion,
      lines: splitBody.lines,
      actor: input.actor,
      decisionId,
    })

    return {
      decisionId,
      productId: null,
      offerVersionId: createdOffers[0]?.offerVersionId ?? '',
      offerAccepted: false,
      createdOffers,
    }
  }

  let resolvedProductId: string | null = null
  let resolvedOfferVersionId = ''
  let offerAccepted = false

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
      `task ${preTask.id} has no pending_review offer_version to decide`
    )
  }
  resolvedOfferVersionId = offerVersion.id

  const tile = await findSourceTileById(tx2, sourceTileId)
  if (tile === null) {
    throw new InvalidTaskSubjectError(`source_tile ${sourceTileId} not found`)
  }
  if (extractionItemId === null) {
    const parentItem = await findExtractionItemByPageAndTile(tx2, {
      campaignPageId: tile.pageId,
      tileNo: tile.tileNo,
    })
    extractionItemId = parentItem?.id ?? null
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
      taskId: preTask.id,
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
        if (remaining === 0) {
          if (revCtx.coverageState !== 'complete') {
            await updateSourceTileReview(etx, {
              tileId: tile.id,
              disposition: 'rejected',
              reasonCode,
              decisionId,
              decidedBy: input.actor.userId,
            })
          }
          if (extractionItemId !== null) {
            await closeSiblingOpenCategoryTaskTx(etx, {
              extractionItemId,
              decision: 'closed_by_identity_rejection',
              actorUserId: input.actor.userId,
              after: { identityDecisionId: decisionId, reasonCode },
            })
          }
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
    return {
      decisionId,
      productId: resolvedProductId,
      offerVersionId: resolvedOfferVersionId,
      offerAccepted,
    }
  }

  if (input.body.decision === 'attach_existing_product') {
    const targetProductId = input.body.productId
    const createAlias = input.body.createAlias === true
    const retailerScoped = input.body.retailerScopedAlias !== false
    const bodyData = input.body

    await decideReviewTaskTx(tx2, {
      taskId: preTask.id,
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
        if (targetProd.mergedIntoProductId !== null) {
          throw new ProductAlreadyMergedError(targetProductId, targetProd.mergedIntoProductId)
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
    return {
      decisionId,
      productId: resolvedProductId,
      offerVersionId: resolvedOfferVersionId,
      offerAccepted,
    }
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
  const finalSizeLabel =
    bodyData.product.sizeLabel?.trim() ||
    formatCanonicalSizeLabel(finalSizeValue, finalSizeUnit, finalPackCount)
  const finalForm = bodyData.product.form?.trim() || null
  const finalVariant = bodyData.product.variant?.trim() || null

  await decideReviewTaskTx(tx2, {
    taskId: preTask.id,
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
          cloneForProduct: preTask.subjectType === 'offer_version',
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

  return {
    decisionId,
    productId: resolvedProductId,
    offerVersionId: resolvedOfferVersionId,
    offerAccepted,
  }
}

export async function decideIdentityTask(
  sql: AdminSql,
  input: {
    taskId: string
    actor: ReviewActor
    body: IdentityDecisionInput
  }
): Promise<DecideIdentityTaskResult> {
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
  let result!: DecideIdentityTaskResult
  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      result = await decideIdentityTaskTx(tx2, {
        preTask,
        actor: input.actor,
        body: input.body,
        decisionId,
      })
    })
  )
  return result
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

// --- 9. Compact Bulk-Approve Queue, Batch Approve & Product Repair (#932) ---

export type CleanReadyFailureCode =
  | 'extraction_open_or_warnings'
  | 'not_canonicalized'
  | 'needs_sku_split'
  | 'identity_ambiguous'
  | 'category_low_confidence'
  | 'photo_missing_or_unverified'
  | 'offer_incomplete'

export interface CompactCanonicalSummary {
  brand: string | null
  name: string
  variant: string | null
  sizeValue: number | null
  sizeUnit: CanonicalSizeUnit | null
  packCount: number
  sizeLabel: string | null
  packLabel: string | null
  form: string | null
}

export interface CompactReviewRow {
  taskId: string
  subjectType: 'extraction_item' | 'offer_version'
  subjectId: string
  expectedVersion: number
  pageNo: number
  tileNo: number
  sourceLine: number
  brochurePage: {
    pageId: string
    pageNo: number
    sha256Hex: string
    publicUrl: string | null
    mimeType: string
  }
  evidenceBbox: EvidenceBbox | null
  rawName: string
  canonical: CompactCanonicalSummary
  prices: Array<{ basis: 'shelf' | 'member'; amount: number; perUnitBasis: string | null }>
  referenceAmount: number | null
  memberRequired: boolean
  recommendedAction: 'create_and_approve_product' | 'attach_existing_product'
  recommendedProduct: {
    id: string
    name: string
    brand: string | null
    sizeLabel: string | null
    packLabel: string | null
    variant: string | null
    form: string | null
    categorySlug: string | null
    imageSha256Hex: string | null
    imageUrl: string | null
    similarity: number
  } | null
  recommendedImageCandidateId: string | null
  imageCandidates: Array<{
    id: string
    sha256Hex: string
    url: string | null
    brandMatchStatus: 'matched' | 'unverified' | 'mismatch' | 'unbranded_illustrative'
    imageKind: 'exact_packshot' | 'illustrative_placeholder'
    source: 'open_food_facts' | 'gemini_search_grounding' | 'manual_upload'
    width: number
    height: number
  }>
  recommendedCategorySlug: string | null
  categoryConfidence: number | null
  categoryInputModality: 'text_only' | 'text_and_crop' | null
  cleanReadyReasons: string[]
}

interface CleanReadyEvaluationResult {
  cleanReady: boolean
  failureReasons: CleanReadyFailureCode[]
  cleanReadyReasons: string[]
  recommendedAction: 'create_and_approve_product' | 'attach_existing_product'
  recommendedProduct: CompactIdentityCandidateRow | null
  recommendedProductSimilarity: number | null
  verifiedImages: CompactIdentityTaskSeed['pendingImageCandidates']
  recommendedCategorySlug: string | null
  canonical: CompactCanonicalSummary | null
}

function candidateEffectiveScore(c: CompactIdentityCandidateRow): number {
  return Math.max(c.trgmSimilarity, c.aliasSimilarity ?? 0)
}

function evaluateCompactCleanReady(input: {
  seed: CompactIdentityTaskSeed
  canonicalization: ExtractionItemCanonicalizationRow | null
  effectiveIdentityDisposition: string
  candidates: CompactIdentityCandidateRow[]
}): CleanReadyEvaluationResult {
  const { seed, canonicalization, effectiveIdentityDisposition, candidates } = input
  const failureReasons: CleanReadyFailureCode[] = []
  const cleanReadyReasons: string[] = []

  // C1: Zero OCR / extraction warnings
  if (
    seed.sourceTileDisposition === 'accepted' &&
    !seed.hasOpenExtractionTask &&
    seed.sourceTileReasonCode === null &&
    seed.validatorWarnings.length === 0
  ) {
    cleanReadyReasons.push('C1_ACCEPTED')
  } else {
    failureReasons.push('extraction_open_or_warnings')
  }

  // C2: Canonicalized and not a multi-size split candidate
  let canonical: CompactCanonicalSummary | null = null
  if (seed.subjectType === 'offer_version') {
    if (seed.splitLineItem !== null && seed.splitLineItem.name.trim() !== '') {
      const sl = seed.splitLineItem
      canonical = {
        brand: sl.brand,
        name: sl.name.trim(),
        variant: sl.variant,
        sizeValue: sl.sizeValue,
        sizeUnit: sl.sizeUnit,
        packCount: sl.packCount,
        sizeLabel:
          sl.sizeRaw?.trim() || formatCanonicalSizeLabel(sl.sizeValue, sl.sizeUnit, sl.packCount),
        packLabel: sl.packLabel,
        form: sl.form,
      }
      cleanReadyReasons.push('C2_SPLIT_CONCRETE_SKU')
    } else {
      failureReasons.push('not_canonicalized')
    }
  } else {
    if (canonicalization === null || canonicalization.canonicalName.trim() === '') {
      failureReasons.push('not_canonicalized')
    } else if (
      canonicalization.isMultiSizeBundle ||
      canonicalization.suggestedSplitSkus.length > 0 ||
      seed.identityDisposition === 'multi_variant_quarantine'
    ) {
      failureReasons.push('needs_sku_split')
    } else {
      canonical = {
        brand: canonicalization.canonicalBrand,
        name: canonicalization.canonicalName.trim(),
        variant: canonicalization.canonicalVariant,
        sizeValue: canonicalization.sizeValue,
        sizeUnit: canonicalization.sizeUnit,
        packCount: canonicalization.packCount,
        sizeLabel:
          canonicalization.sizeLabel?.trim() ||
          formatCanonicalSizeLabel(
            canonicalization.sizeValue,
            canonicalization.sizeUnit,
            canonicalization.packCount
          ),
        packLabel: canonicalization.packLabel,
        form: canonicalization.form,
      }
      cleanReadyReasons.push('C2_CANONICAL_SINGLE')
    }
  }

  // C3: Unambiguous identity
  let recommendedAction: 'create_and_approve_product' | 'attach_existing_product' =
    'create_and_approve_product'
  let recommendedProduct: CompactIdentityCandidateRow | null = null
  let recommendedProductSimilarity: number | null = null

  const sortedCandidates = [...candidates].sort((a, b) => a.rank - b.rank)
  const top = sortedCandidates[0]
  const topScore = top ? candidateEffectiveScore(top) : 0
  const hasCompetingSecond =
    top !== undefined &&
    sortedCandidates.some(
      (c) =>
        c.productId !== top.productId &&
        c.blockingPassed &&
        topScore - candidateEffectiveScore(c) <= 0.05 + 1e-9
    )

  if (
    top !== undefined &&
    top.approved &&
    top.blockingPassed &&
    topScore >= 0.92 &&
    !hasCompetingSecond
  ) {
    recommendedAction = 'attach_existing_product'
    recommendedProduct = top
    recommendedProductSimilarity = Number(topScore.toFixed(6))
    cleanReadyReasons.push('C3_CLEAN_ATTACH')
  } else if (
    effectiveIdentityDisposition === 'new_product_requires_approval' &&
    !sortedCandidates.some((c) => c.blockingPassed && candidateEffectiveScore(c) >= 0.7)
  ) {
    recommendedAction = 'create_and_approve_product'
    cleanReadyReasons.push('C3_CLEAN_NEW_PRODUCT')
  } else {
    failureReasons.push('identity_ambiguous')
  }

  // C4: High-confidence category (>= 0.80) or existing product already categorized
  let recommendedCategorySlug: string | null = null
  if (recommendedAction === 'attach_existing_product' && recommendedProduct !== null) {
    if (
      recommendedProduct.categorySlug !== null &&
      !seed.hasOpenItemCategoryTask &&
      !recommendedProduct.hasOpenCategoryTask
    ) {
      recommendedCategorySlug = recommendedProduct.categorySlug
      cleanReadyReasons.push('C4_PRODUCT_CATEGORIZED')
    } else {
      failureReasons.push('category_low_confidence')
    }
  } else {
    if (
      seed.categorySuggestion !== null &&
      !seed.categorySuggestion.lowConfidence &&
      seed.categorySuggestion.suggestedSlug !== null &&
      !seed.hasOpenItemCategoryTask
    ) {
      recommendedCategorySlug = seed.categorySuggestion.suggestedSlug
      cleanReadyReasons.push('C4_HIGH_CONF_CATEGORY')
    } else {
      failureReasons.push('category_low_confidence')
    }
  }

  // C5: Verified photo candidate present (OD3=A)
  const verifiedImages = seed.pendingImageCandidates.filter(
    (img) => img.brandMatchStatus === 'matched' || img.brandMatchStatus === 'unbranded_illustrative'
  )
  if (recommendedAction === 'attach_existing_product' && recommendedProduct !== null) {
    if (recommendedProduct.imageSha256Hex !== null) {
      cleanReadyReasons.push('C5_PRODUCT_HAS_PHOTO')
    } else {
      failureReasons.push('photo_missing_or_unverified')
    }
  } else {
    if (verifiedImages.length >= 1) {
      cleanReadyReasons.push('C5_VERIFIED_PHOTO')
    } else {
      failureReasons.push('photo_missing_or_unverified')
    }
  }

  // C6: Valid bounded offer prerequisites
  if (
    seed.offerVersionId !== null &&
    seed.offerVersionState === 'pending_review' &&
    seed.validFrom !== null &&
    seed.validUntilInclusive !== null &&
    seed.prices.length >= 1 &&
    seed.regionCount >= 1 &&
    seed.evidenceCount >= 1
  ) {
    cleanReadyReasons.push('C6_OFFER_COMPLETE')
  } else {
    failureReasons.push('offer_incomplete')
  }

  return {
    cleanReady: failureReasons.length === 0,
    failureReasons,
    cleanReadyReasons,
    recommendedAction,
    recommendedProduct,
    recommendedProductSimilarity,
    verifiedImages,
    recommendedCategorySlug,
    canonical,
  }
}

async function resolveCompactCandidatesForSeed(
  sql: AdminSql | AdminTx,
  seed: CompactIdentityTaskSeed,
  retailerId: string
): Promise<{
  effectiveIdentityDisposition: string
  candidates: CompactIdentityCandidateRow[]
}> {
  if (seed.subjectType !== 'offer_version' || seed.splitLineItem === null) {
    return {
      effectiveIdentityDisposition: seed.identityDisposition,
      candidates: seed.identityCandidates,
    }
  }

  const sl = seed.splitLineItem
  const evalMatch = await evaluateItemMatch(sql, {
    rawName: sl.name,
    rawBrand: sl.brand,
    sizeRaw: sl.sizeRaw,
    sizeValue: sl.sizeValue,
    sizeUnit: sl.sizeUnit,
    packCount: sl.packCount,
    packLabel: sl.packLabel,
    form: sl.form,
    variant: sl.variant,
    retailerId,
  })

  const candidates = await Promise.all(
    evalMatch.evaluatedCandidates.map(async (c, idx) => {
      const [prod, openCat] = await Promise.all([
        findProductById(sql, c.productId),
        findOpenReviewTask(sql, {
          queue: 'category',
          subjectType: 'product',
          subjectId: c.productId,
        }),
      ])
      return {
        rank: idx + 1,
        productId: c.productId,
        name: prod?.name ?? '',
        brand: prod?.brand ?? null,
        sizeLabel: prod?.sizeLabel ?? null,
        sizeValue: prod?.sizeValue ?? null,
        sizeUnit: (prod?.sizeUnit as CanonicalSizeUnit | null) ?? null,
        packCount: prod?.packCount ?? 1,
        packLabel: prod?.packLabel ?? null,
        form: prod?.form ?? null,
        variant: prod?.variant ?? null,
        categorySlug: prod?.categorySlug ?? null,
        imageSha256Hex: prod?.imageSha256Hex ?? null,
        approved: prod?.approvedBy !== null,
        trgmSimilarity: c.trgmSimilarity,
        aliasSimilarity: c.aliasSimilarity,
        blockingPassed: c.blockingPassed,
        blockingReasons: c.blockingReasons,
        hasOpenCategoryTask: openCat !== null,
      } satisfies CompactIdentityCandidateRow
    })
  )

  const effectiveDisposition =
    evalMatch.identityDisposition === 'attach_existing_approved'
      ? 'attach_existing_approved'
      : evalMatch.identityDisposition

  return { effectiveIdentityDisposition: effectiveDisposition, candidates }
}

export async function getCompactReviewQueue(
  sql: AdminSql | AdminTx,
  input: { revisionId: string; limit?: number; publicEvidenceBaseUrl?: string | null }
): Promise<{
  revisionId: string
  cleanReady: CompactReviewRow[]
  needsAttentionCount: number
  counts: ReviewQueueCounts
}> {
  const revCtx = await findCampaignRevisionContext(sql, input.revisionId)
  if (revCtx === null) {
    throw new CampaignRevisionNotFoundError(input.revisionId)
  }

  const limit = Math.max(1, Math.min(100, input.limit ?? 100))
  const [counts, seeds] = await Promise.all([
    queryOpenReviewQueueCountsByRevision(sql, input.revisionId),
    queryCompactIdentityTasks(sql, { revisionId: input.revisionId }),
  ])

  const extractionItemIds = [...new Set(seeds.map((s) => s.extractionItemId))]
  const canonRows = await listLatestCanonicalizationsByExtractionItems(sql, extractionItemIds)
  const canonByItemId = new Map<string, ExtractionItemCanonicalizationRow>()
  for (const row of canonRows) {
    canonByItemId.set(row.extractionItemId, row)
  }

  const cleanReadyAll: CompactReviewRow[] = []

  for (const seed of seeds) {
    const canon = canonByItemId.get(seed.extractionItemId) ?? null
    const { effectiveIdentityDisposition, candidates } = await resolveCompactCandidatesForSeed(
      sql,
      seed,
      revCtx.retailerId
    )
    const evalRes = evaluateCompactCleanReady({
      seed,
      canonicalization: canon,
      effectiveIdentityDisposition,
      candidates,
    })

    if (!evalRes.cleanReady || evalRes.canonical === null) {
      continue
    }

    const topImages = evalRes.verifiedImages.slice(0, 3)
    cleanReadyAll.push({
      taskId: seed.taskId,
      subjectType: seed.subjectType,
      subjectId: seed.subjectId,
      expectedVersion: seed.expectedVersion,
      pageNo: seed.pageNo,
      tileNo: seed.tileNo,
      sourceLine: seed.sourceLine,
      brochurePage: {
        pageId: seed.pageId,
        pageNo: seed.pageNo,
        sha256Hex: seed.pageSha256Hex,
        publicUrl: buildEvidenceUrl(input.publicEvidenceBaseUrl, seed.pageSha256Hex),
        mimeType: seed.pageMimeType,
      },
      evidenceBbox: seed.evidenceBbox,
      rawName: seed.rawName,
      canonical: evalRes.canonical,
      prices: seed.prices,
      referenceAmount: seed.referenceAmount,
      memberRequired: seed.memberRequired,
      recommendedAction: evalRes.recommendedAction,
      recommendedProduct: evalRes.recommendedProduct
        ? {
            id: evalRes.recommendedProduct.productId,
            name: evalRes.recommendedProduct.name,
            brand: evalRes.recommendedProduct.brand,
            sizeLabel: evalRes.recommendedProduct.sizeLabel,
            packLabel: evalRes.recommendedProduct.packLabel,
            variant: evalRes.recommendedProduct.variant,
            form: evalRes.recommendedProduct.form,
            categorySlug: evalRes.recommendedProduct.categorySlug,
            imageSha256Hex: evalRes.recommendedProduct.imageSha256Hex,
            imageUrl: evalRes.recommendedProduct.imageSha256Hex
              ? buildEvidenceUrl(
                  input.publicEvidenceBaseUrl,
                  evalRes.recommendedProduct.imageSha256Hex
                )
              : null,
            similarity: evalRes.recommendedProductSimilarity ?? 0,
          }
        : null,
      recommendedImageCandidateId: topImages[0]?.id ?? null,
      imageCandidates: topImages.map((img) => ({
        id: img.id,
        sha256Hex: img.sha256Hex,
        url: buildEvidenceUrl(input.publicEvidenceBaseUrl, img.sha256Hex),
        brandMatchStatus: img.brandMatchStatus,
        imageKind: img.imageKind,
        source: img.source,
        width: img.width,
        height: img.height,
      })),
      recommendedCategorySlug: evalRes.recommendedCategorySlug,
      categoryConfidence: seed.categorySuggestion?.confidence ?? null,
      categoryInputModality: seed.categorySuggestion?.inputModality ?? null,
      cleanReadyReasons: evalRes.cleanReadyReasons,
    })
  }

  const needsAttentionCount = Math.max(0, counts.totalOpen - cleanReadyAll.length)

  return {
    revisionId: input.revisionId,
    cleanReady: cleanReadyAll.slice(0, limit),
    needsAttentionCount,
    counts,
  }
}

export interface BatchApproveSelectedItemInput {
  taskId: string
  expectedVersion: number
  selectedImageCandidateId?: string | null
  categorySlug?: string | null
}

export interface BatchApproveSelectedResult {
  revisionId: string
  approved: Array<{
    taskId: string
    decisionId: string
    productId: string
    action: 'created' | 'attached'
    offerAccepted: boolean
  }>
  failed: Array<{
    taskId: string
    code: string
    message: string
  }>
  remainingCleanReady: number
  remainingTotalOpen: number
}

class BatchItemValidationError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

function classifyBatchApproveError(err: unknown): { code: string; message: string } {
  if (err instanceof BatchItemValidationError) {
    return { code: err.code, message: err.message }
  }
  if (err instanceof TaskNotFoundError) {
    return { code: 'task_not_found', message: err.message }
  }
  if (err instanceof TaskVersionConflictError) {
    return { code: 'version_conflict', message: err.message }
  }
  if (err instanceof AliasConflictError) {
    return { code: 'alias_conflict', message: err.message }
  }
  if (err instanceof InvalidCategorySlugError) {
    return { code: 'invalid_category_slug', message: err.message }
  }
  if (err instanceof ImageCandidateAlreadyDecidedError) {
    return { code: 'image_candidate_already_decided', message: err.message }
  }
  if (err instanceof ImageCandidateNotFoundError) {
    return { code: 'image_candidate_not_found', message: err.message }
  }
  if (err instanceof ProductImageCandidateMismatchError) {
    return { code: 'image_candidate_mismatch', message: err.message }
  }
  if (err instanceof ProductNotFoundError) {
    return { code: 'product_not_found', message: err.message }
  }
  if (
    err instanceof InvalidTaskSubjectError ||
    err instanceof InvalidAdminInputError ||
    err instanceof AcceptanceIncompleteError ||
    err instanceof IllegalOfferTransitionError ||
    err instanceof OfferVersionConflictError
  ) {
    return { code: 'invalid_state', message: err.message }
  }
  throw err
}

/**
 * Audited, partial-failure-tolerant batch approval of explicitly selected
 * Clean / Ready identity tasks (`1..50` items). Each item runs in its own
 * atomic transaction that re-checks C1–C6 before delegating to `decideIdentityTaskTx`.
 */
export async function batchApproveSelectedAdmin(
  sql: AdminSql,
  input: {
    revisionId: string
    actor: ReviewActor
    items: BatchApproveSelectedItemInput[]
  }
): Promise<BatchApproveSelectedResult> {
  if (input.items.length === 0 || input.items.length > 50) {
    throw new InvalidAdminInputError('batch-approve items must contain between 1 and 50 entries')
  }

  const revCtx = await findCampaignRevisionContext(sql, input.revisionId)
  if (revCtx === null) {
    throw new CampaignRevisionNotFoundError(input.revisionId)
  }
  if (revCtx.coverageState === 'complete') {
    throw new RevisionAlreadyCompleteError(input.revisionId)
  }

  const approved: BatchApproveSelectedResult['approved'] = []
  const failed: BatchApproveSelectedResult['failed'] = []
  const seenTaskIds = new Set<string>()

  for (const item of input.items) {
    if (seenTaskIds.has(item.taskId)) {
      failed.push({
        taskId: item.taskId,
        code: 'duplicate_task_id',
        message: `duplicate taskId ${item.taskId} in batch-approve payload`,
      })
      continue
    }
    seenTaskIds.add(item.taskId)

    try {
      const outcome = await sql.begin((tx) =>
        withTenant(tx, input.actor, async (tx2) => {
          const preTask = await findReviewTaskById(tx2, item.taskId)
          if (preTask === null) {
            throw new TaskNotFoundError(item.taskId)
          }
          if (preTask.queue !== 'identity') {
            throw new InvalidTaskSubjectError(
              `task ${item.taskId} is in queue '${preTask.queue}', expected 'identity'`
            )
          }
          if (
            preTask.subjectType !== 'extraction_item' &&
            preTask.subjectType !== 'offer_version'
          ) {
            throw new InvalidTaskSubjectError(
              `identity task ${item.taskId} has unsupported subject_type '${preTask.subjectType}'`
            )
          }
          if (preTask.state !== 'open' || preTask.version !== item.expectedVersion) {
            throw new TaskVersionConflictError(item.taskId, item.expectedVersion)
          }

          const seeds = await queryCompactIdentityTasks(tx2, {
            revisionId: input.revisionId,
            taskId: item.taskId,
          })
          const seed = seeds[0]
          if (seed === undefined) {
            throw new BatchItemValidationError(
              'wrong_revision',
              `task ${item.taskId} does not belong to revision ${input.revisionId}`
            )
          }

          const canon = await findLatestCanonicalizationByExtractionItem(tx2, seed.extractionItemId)
          const { effectiveIdentityDisposition, candidates } =
            await resolveCompactCandidatesForSeed(tx2, seed, revCtx.retailerId)
          const evalRes = evaluateCompactCleanReady({
            seed,
            canonicalization: canon,
            effectiveIdentityDisposition,
            candidates,
          })
          if (!evalRes.cleanReady || evalRes.canonical === null) {
            throw new BatchItemValidationError(
              'not_clean_ready',
              `task ${item.taskId} failed Clean/Ready check: ${evalRes.failureReasons.join(', ')}`
            )
          }

          const decisionId = newId()
          if (evalRes.recommendedAction === 'attach_existing_product') {
            if (evalRes.recommendedProduct === null) {
              throw new BatchItemValidationError(
                'not_clean_ready',
                `task ${item.taskId} has no recommended product to attach`
              )
            }
            const res = await decideIdentityTaskTx(tx2, {
              preTask,
              actor: input.actor,
              decisionId,
              body: {
                decision: 'attach_existing_product',
                expectedVersion: item.expectedVersion,
                productId: evalRes.recommendedProduct.productId,
                createAlias: true,
              },
            })
            return {
              taskId: item.taskId,
              decisionId: res.decisionId,
              productId: res.productId!,
              action: 'attached' as const,
              offerAccepted: res.offerAccepted,
            }
          }

          let selectedImageCandidateId = evalRes.verifiedImages[0]?.id ?? null
          if (item.selectedImageCandidateId) {
            const matchedCand = evalRes.verifiedImages.find(
              (c) => c.id === item.selectedImageCandidateId
            )
            if (!matchedCand) {
              throw new BatchItemValidationError(
                'invalid_image_candidate',
                `image candidate ${item.selectedImageCandidateId} is not a verified pending candidate for task ${item.taskId}`
              )
            }
            selectedImageCandidateId = matchedCand.id
          }
          if (!selectedImageCandidateId) {
            throw new BatchItemValidationError(
              'not_clean_ready',
              `task ${item.taskId} has no verified photo candidate`
            )
          }

          const categorySlug = item.categorySlug?.trim() || evalRes.recommendedCategorySlug
          if (!categorySlug) {
            throw new BatchItemValidationError(
              'not_clean_ready',
              `task ${item.taskId} has no resolved categorySlug`
            )
          }

          const res = await decideIdentityTaskTx(tx2, {
            preTask,
            actor: input.actor,
            decisionId,
            body: {
              decision: 'create_and_approve_product',
              expectedVersion: item.expectedVersion,
              product: {
                name: evalRes.canonical.name,
                brand: evalRes.canonical.brand,
                sizeLabel: evalRes.canonical.sizeLabel,
                sizeValue: evalRes.canonical.sizeValue,
                sizeUnit: evalRes.canonical.sizeUnit,
                packCount: evalRes.canonical.packCount,
                packLabel: evalRes.canonical.packLabel,
                form: evalRes.canonical.form,
                variant: evalRes.canonical.variant,
              },
              selectedImageCandidateId,
              categoryDecision: {
                action: 'accept_suggested',
                categorySlug,
              },
              createAlias: true,
            },
          })
          return {
            taskId: item.taskId,
            decisionId: res.decisionId,
            productId: res.productId!,
            action: 'created' as const,
            offerAccepted: res.offerAccepted,
          }
        })
      )
      approved.push(outcome)
    } catch (err) {
      const classified = classifyBatchApproveError(err)
      failed.push({ taskId: item.taskId, ...classified })
    }
  }

  const remainingSummary = await getCompactReviewQueue(sql, { revisionId: input.revisionId })

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      await insertAuditEvent(tx2, {
        action: 'review.batch_approve_selected',
        subjectType: 'campaign_revision',
        subjectId: input.revisionId,
        requestId: input.actor.requestId,
        after: {
          requestedCount: input.items.length,
          approvedCount: approved.length,
          failedCount: failed.length,
          approvedTaskIds: approved.map((a) => a.taskId),
          failed,
        },
      })
    })
  )

  return {
    revisionId: input.revisionId,
    approved,
    failed,
    remainingCleanReady: remainingSummary.cleanReady.length,
    remainingTotalOpen: remainingSummary.counts.totalOpen,
  }
}

export interface RecanonicalizeProductInput {
  expectedVersion: number
  brand?: string | null
  name?: string
  variant?: string | null
  sizeValue?: number | null
  sizeUnit?: CanonicalSizeUnit | null
  packCount?: number
  sizeLabel?: string | null
  packLabel?: string | null
  form?: string | null
  categorySlug?: string | null
}

function formatAdminPatchProduct(
  product: NonNullable<Awaited<ReturnType<typeof findProductById>>>,
  publicEvidenceBaseUrl?: string | null
) {
  return {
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
    taxonomyVersion: product.taxonomyVersion,
    imageSha256Hex: product.imageSha256Hex,
    imageUrl: product.imageSha256Hex
      ? buildEvidenceUrl(publicEvidenceBaseUrl, product.imageSha256Hex)
      : null,
    imageKind: product.imageKind,
    approvedBy: product.approvedBy,
    approvedAt: product.approvedAt ? product.approvedAt.toISOString() : null,
    mergedIntoProductId: product.mergedIntoProductId,
    mergedAt: product.mergedAt ? product.mergedAt.toISOString() : null,
    version: product.version,
  }
}

/**
 * Audited admin repair of mutable canonical display fields and optional
 * post-publish `categorySlug` on `app.products` (`PATCH /api/admin/products/:productId`).
 * Preserves `product_aliases`, `approved_by`, and photos while updating
 * `normalized_name` / `normalized_brand` and bumping `version` via `products_guard()`.
 */
export async function recanonicalizeProductAdmin(
  sql: AdminSql,
  input: {
    productId: string
    actor: ReviewActor
    body: RecanonicalizeProductInput
    publicEvidenceBaseUrl?: string | null
  }
) {
  const { body } = input
  const hasAnyEdit =
    body.brand !== undefined ||
    body.name !== undefined ||
    body.variant !== undefined ||
    body.sizeValue !== undefined ||
    body.sizeUnit !== undefined ||
    body.packCount !== undefined ||
    body.sizeLabel !== undefined ||
    body.packLabel !== undefined ||
    body.form !== undefined ||
    body.categorySlug !== undefined
  if (!hasAnyEdit) {
    throw new InvalidAdminInputError('at least one mutable product field must be provided')
  }

  let updatedProduct!: NonNullable<Awaited<ReturnType<typeof updateProductDisplayFieldsTx>>>

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const existing = await lockProductForUpdate(tx2, input.productId)
      if (existing === null) {
        throw new ProductNotFoundError(input.productId)
      }
      if (existing.mergedIntoProductId !== null) {
        throw new ProductAlreadyMergedError(input.productId, existing.mergedIntoProductId)
      }
      if (existing.version !== body.expectedVersion) {
        throw new ProductVersionConflictError(input.productId, body.expectedVersion)
      }

      if (body.categorySlug !== undefined && body.categorySlug !== null) {
        const category = await findCategoryBySlug(tx2, body.categorySlug, existing.taxonomyVersion)
        if (category === null) {
          throw new InvalidCategorySlugError(body.categorySlug, existing.taxonomyVersion)
        }
      }

      const nextName = body.name !== undefined ? body.name.trim() : existing.name
      if (!nextName) {
        throw new InvalidAdminInputError('product.name must not be empty')
      }
      const nextBrand = body.brand !== undefined ? body.brand?.trim() || null : existing.brand
      const nextVariant =
        body.variant !== undefined ? body.variant?.trim() || null : existing.variant
      const nextSizeValue = body.sizeValue !== undefined ? body.sizeValue : existing.sizeValue
      const nextSizeUnit =
        body.sizeUnit !== undefined
          ? body.sizeUnit
          : (existing.sizeUnit as CanonicalSizeUnit | null)
      const nextPackCount = body.packCount !== undefined ? body.packCount : existing.packCount
      const nextPackLabel =
        body.packLabel !== undefined ? body.packLabel?.trim() || null : existing.packLabel
      const nextForm = body.form !== undefined ? body.form?.trim() || null : existing.form

      if ((nextSizeValue === null) !== (nextSizeUnit === null)) {
        throw new InvalidAdminInputError(
          'sizeValue and sizeUnit must be both null or both non-null'
        )
      }
      if (nextSizeValue !== null && (!Number.isFinite(nextSizeValue) || nextSizeValue <= 0)) {
        throw new InvalidAdminInputError('sizeValue must be > 0')
      }
      if (!Number.isInteger(nextPackCount) || nextPackCount < 1) {
        throw new InvalidAdminInputError('packCount must be an integer >= 1')
      }

      const sizeChanged =
        body.sizeValue !== undefined || body.sizeUnit !== undefined || body.packCount !== undefined
      const nextSizeLabel =
        body.sizeLabel !== undefined
          ? body.sizeLabel?.trim() || null
          : sizeChanged
            ? formatCanonicalSizeLabel(nextSizeValue, nextSizeUnit, nextPackCount)
            : existing.sizeLabel

      const nextNormName = normalizeName(nextName)
      const nextNormBrand = normalizeBrand(nextBrand)

      const updated = await updateProductDisplayFieldsTx(tx2, {
        id: input.productId,
        expectedVersion: body.expectedVersion,
        brand: nextBrand,
        name: nextName,
        normalizedName: nextNormName,
        normalizedBrand: nextNormBrand,
        variant: nextVariant,
        sizeValue: nextSizeValue,
        sizeUnit: nextSizeUnit,
        packCount: nextPackCount,
        sizeLabel: nextSizeLabel,
        packLabel: nextPackLabel,
        form: nextForm,
        ...(body.categorySlug !== undefined ? { categorySlug: body.categorySlug } : {}),
      })
      if (updated === null) {
        throw new ProductVersionConflictError(input.productId, body.expectedVersion)
      }
      updatedProduct = updated

      if (body.categorySlug !== undefined) {
        const existingSuggestion = await findSuggestionByProduct(tx2, {
          productId: input.productId,
          taxonomyVersion: existing.taxonomyVersion,
        })
        const pendingSuggestion =
          existingSuggestion?.status === 'pending' ? existingSuggestion : null
        const openCategoryTask = await findOpenReviewTask(tx2, {
          queue: 'category',
          subjectType: 'product',
          subjectId: input.productId,
        })
        if (pendingSuggestion !== null || openCategoryTask !== null) {
          const decisionLabel =
            body.categorySlug === null
              ? 'leave_uncategorized'
              : pendingSuggestion && pendingSuggestion.suggestedSlug === body.categorySlug
                ? 'accept_category'
                : 'set_category'
          const decisionId = newId()
          if (openCategoryTask !== null) {
            const closed = await closeReviewTask(tx2, {
              taskId: openCategoryTask.id,
              expectedVersion: openCategoryTask.version,
            })
            if (!closed) {
              throw new TaskVersionConflictError(openCategoryTask.id, openCategoryTask.version)
            }
            await insertReviewDecision(tx2, {
              id: decisionId,
              taskId: openCategoryTask.id,
              decision: decisionLabel,
              actorUserId: input.actor.userId,
              expectedVersion: openCategoryTask.version,
              before: {
                categorySlug: existing.categorySlug,
                suggestedSlug: pendingSuggestion?.suggestedSlug ?? null,
              },
              after: { categorySlug: body.categorySlug },
            })
          } else {
            const taskId = newId()
            await insertReviewTask(tx2, {
              id: taskId,
              queue: 'category',
              subjectType: 'product',
              subjectId: input.productId,
              createdBy: input.actor.userId,
            })
            await closeReviewTask(tx2, { taskId, expectedVersion: 1 })
            await insertReviewDecision(tx2, {
              id: decisionId,
              taskId,
              decision: decisionLabel,
              actorUserId: input.actor.userId,
              expectedVersion: 1,
              before: {
                categorySlug: existing.categorySlug,
                suggestedSlug: pendingSuggestion?.suggestedSlug ?? null,
              },
              after: { categorySlug: body.categorySlug },
            })
          }
          if (pendingSuggestion !== null) {
            const nextStatus =
              body.categorySlug === null
                ? 'rejected'
                : pendingSuggestion.suggestedSlug === body.categorySlug
                  ? 'accepted'
                  : 'overridden'
            await decideSuggestionRow(tx2, {
              suggestionId: pendingSuggestion.id,
              status: nextStatus,
              decidedBy: input.actor.userId,
              decisionId,
            })
          }
        }
      }

      await insertAuditEvent(tx2, {
        action: 'product.recanonicalized',
        subjectType: 'product',
        subjectId: input.productId,
        requestId: input.actor.requestId,
        before: {
          version: existing.version,
          brand: existing.brand,
          name: existing.name,
          variant: existing.variant,
          sizeValue: existing.sizeValue,
          sizeUnit: existing.sizeUnit,
          packCount: existing.packCount,
          sizeLabel: existing.sizeLabel,
          packLabel: existing.packLabel,
          form: existing.form,
          categorySlug: existing.categorySlug,
          taxonomyVersion: existing.taxonomyVersion,
        },
        after: {
          version: updated.version,
          brand: updated.brand,
          name: updated.name,
          variant: updated.variant,
          sizeValue: updated.sizeValue,
          sizeUnit: updated.sizeUnit,
          packCount: updated.packCount,
          sizeLabel: updated.sizeLabel,
          packLabel: updated.packLabel,
          form: updated.form,
          categorySlug: updated.categorySlug,
          taxonomyVersion: updated.taxonomyVersion,
        },
      })
    })
  )

  return {
    product: formatAdminPatchProduct(updatedProduct, input.publicEvidenceBaseUrl),
  }
}

// --- 9b. Admin Product Lookup, Detail & Atomic Merge (#1194) ---

export async function listAdminProducts(
  sql: AdminSql,
  input: {
    q?: string
    categorySlug?: string
    includeMerged?: boolean
    page?: number
    limit?: number
    publicEvidenceBaseUrl?: string | null
  }
) {
  const pageResult = await listAdminProductsPage(sql, {
    q: input.q,
    categorySlug: input.categorySlug,
    includeMerged: input.includeMerged,
    page: input.page,
    limit: input.limit,
  })
  const pointerCounts = await countOfferPointersByProductIds(
    sql,
    pageResult.items.map((p) => p.id)
  )
  return {
    items: pageResult.items.map((p) => {
      const counts = pointerCounts.get(p.id) ?? { liveOfferCount: 0, hiddenOfferCount: 0 }
      return {
        id: p.id,
        name: p.name,
        brand: p.brand,
        sizeLabel: p.sizeLabel,
        sizeValue: p.sizeValue,
        sizeUnit: p.sizeUnit,
        packCount: p.packCount,
        packLabel: p.packLabel,
        form: p.form,
        variant: p.variant,
        categorySlug: p.categorySlug,
        taxonomyVersion: p.taxonomyVersion,
        imageSha256Hex: p.imageSha256Hex,
        imageUrl: p.imageSha256Hex
          ? buildEvidenceUrl(input.publicEvidenceBaseUrl, p.imageSha256Hex)
          : null,
        imageKind: p.imageKind,
        approvedBy: p.approvedBy,
        approvedAt: p.approvedAt ? p.approvedAt.toISOString() : null,
        mergedIntoProductId: p.mergedIntoProductId,
        mergedAt: p.mergedAt ? p.mergedAt.toISOString() : null,
        mergedBy: p.mergedBy,
        version: p.version,
        liveOfferCount: counts.liveOfferCount,
        hiddenOfferCount: counts.hiddenOfferCount,
        totalOfferCount: p.totalOfferCount,
        activeAliasCount: p.activeAliasCount,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      }
    }),
    total: pageResult.total,
    page: pageResult.page,
    limit: pageResult.limit,
  }
}

export async function getAdminProductDetail(
  sql: AdminSql,
  input: {
    productId: string
    publicEvidenceBaseUrl?: string | null
  }
) {
  const product = await findProductById(sql, input.productId)
  if (product === null) {
    throw new ProductNotFoundError(input.productId)
  }
  const [aliases, recentOfferRows, offerStateCounts, pointerCounts, mergedFromProductIds, target] =
    await Promise.all([
      listProductAliasesWithRetailer(sql, input.productId),
      listRecentOffersForProduct(sql, input.productId, 20),
      countOfferVersionsByStateForProduct(sql, input.productId),
      countOfferPointersByProductIds(sql, [input.productId]),
      listMergedFromProductIds(sql, input.productId),
      product.mergedIntoProductId ? findProductById(sql, product.mergedIntoProductId) : null,
    ])
  const recentPointerStates = await listOfferPointerStates(
    sql,
    recentOfferRows.map((o) => o.offerId)
  )
  const acceptedPointerStates = await listOfferPointerStates(sql, offerStateCounts.acceptedOfferIds)
  let unpublishedAcceptedOfferCount = 0
  for (const offerId of offerStateCounts.acceptedOfferIds) {
    if (!acceptedPointerStates.has(offerId)) {
      unpublishedAcceptedOfferCount += 1
    }
  }
  const counts = pointerCounts.get(input.productId) ?? { liveOfferCount: 0, hiddenOfferCount: 0 }
  const activeAliasCount = aliases.filter((a) => a.revokedAt === null).length

  return {
    product: {
      id: product.id,
      name: product.name,
      brand: product.brand,
      normalizedName: product.normalizedName,
      normalizedBrand: product.normalizedBrand,
      sizeLabel: product.sizeLabel,
      sizeValue: product.sizeValue,
      sizeUnit: product.sizeUnit,
      packCount: product.packCount,
      packLabel: product.packLabel,
      form: product.form,
      variant: product.variant,
      categorySlug: product.categorySlug,
      taxonomyVersion: product.taxonomyVersion,
      imageSha256Hex: product.imageSha256Hex,
      imageUrl: product.imageSha256Hex
        ? buildEvidenceUrl(input.publicEvidenceBaseUrl, product.imageSha256Hex)
        : null,
      imageKind: product.imageKind,
      approvedBy: product.approvedBy,
      approvedAt: product.approvedAt ? product.approvedAt.toISOString() : null,
      mergedIntoProductId: product.mergedIntoProductId,
      mergedAt: product.mergedAt ? product.mergedAt.toISOString() : null,
      mergedBy: product.mergedBy,
      version: product.version,
      createdAt: product.createdAt.toISOString(),
      updatedAt: product.updatedAt.toISOString(),
    },
    counts: {
      liveOfferCount: counts.liveOfferCount,
      hiddenOfferCount: counts.hiddenOfferCount,
      unpublishedAcceptedOfferCount,
      pendingOfferCount: offerStateCounts.pendingOfferCount,
      totalOfferCount: offerStateCounts.totalOfferCount,
      activeAliasCount,
      mergedFromCount: mergedFromProductIds.length,
    },
    aliases: aliases.map((a) => ({
      id: a.id,
      retailerId: a.retailerId,
      retailerName: a.retailerName,
      rawAlias: a.rawAlias,
      normalizedAlias: a.normalizedAlias,
      sizeValue: a.sizeValue,
      sizeUnit: a.sizeUnit,
      packCount: a.packCount,
      form: a.form,
      variant: a.variant,
      approvedBy: a.approvedBy,
      approvedAt: a.approvedAt.toISOString(),
      revokedAt: a.revokedAt ? a.revokedAt.toISOString() : null,
      createdAt: a.createdAt.toISOString(),
    })),
    recentOffers: recentOfferRows.map((o) => {
      const ptr = recentPointerStates.get(o.offerId)
      const pointerStatus: 'live' | 'hidden' | 'unpublished' = ptr
        ? ptr.withdrawnAt === null
          ? 'live'
          : 'hidden'
        : 'unpublished'
      return {
        offerId: o.offerId,
        offerVersionId: o.offerVersionId,
        offerState: o.offerState,
        pointerStatus,
        storeSourceId: o.storeSourceId,
        storeName: o.storeName,
        campaignTitle: o.campaignTitle,
        validFrom: o.validFrom,
        validUntilInclusive: o.validUntilInclusive,
        prices: o.prices,
      }
    }),
    mergedFromProductIds,
    mergedIntoProduct: target
      ? {
          id: target.id,
          name: target.name,
          brand: target.brand,
          categorySlug: target.categorySlug,
          version: target.version,
        }
      : null,
  }
}

export interface MergeProductsAdminInput {
  targetProductId: string
  expectedSourceVersion: number
  expectedTargetVersion: number
  createAlias?: boolean
  notes?: string | null
}

function buildSourceAliasText(name: string, brand: string | null): string {
  const normName = normalizeName(name)
  const normBrand = normalizeBrand(brand)
  if (!normBrand || !brand) return name
  const nameTokens = new Set(normName.split(' ').filter(Boolean))
  const brandTokens = normBrand.split(' ').filter(Boolean)
  const hasBrand = brandTokens.length > 0 && brandTokens.every((t) => nameTokens.has(t))
  return hasBrand ? name : `${brand} ${name}`.trim()
}

/**
 * Atomically merges a duplicate product (`sourceProductId`) into an active
 * survivor (`targetProductId`) in a single transaction (ahaqqu/RumaQ#1194).
 */
export async function mergeProductsAdmin(
  sql: AdminSql,
  input: {
    sourceProductId: string
    actor: ReviewActor
    body: MergeProductsAdminInput
    publicEvidenceBaseUrl?: string | null
  }
) {
  const { sourceProductId, body } = input
  const targetProductId = body.targetProductId
  if (sourceProductId === targetProductId) {
    throw new InvalidAdminInputError('sourceProductId and targetProductId must be distinct')
  }
  const createAlias = body.createAlias ?? true
  const notes = body.notes ?? null

  let resultPayload!: {
    sourceProductId: string
    targetProductId: string
    sourceVersion: number
    targetVersion: number
    mergedAt: string
    decisionId: string
    publicationBatchId: string | null
    repointed: {
      liveOffersPublished: number
      hiddenOrNonPublicOffersRepointed: number
      unpublishedAcceptedOffersRepointed: number
      pendingOfferVersionsRepointed: number
      aliasesMigrated: number
      sourceAliasCreated: boolean
      imageCandidatesCloned: number
      imageCandidatesRejected: number
      categorySuggestionsRejected: number
      openProductTasksClosed: number
      watchlistItemsRepointed: number
      watchlistItemsDeduped: number
      listItemsRepointed: number
      pantryItemsRepointed: number
    }
    backfilledOnTarget: {
      categorySlug: string | null
      imageSha256Hex: string | null
    }
    targetProduct: ReturnType<typeof formatAdminPatchProduct>
  }

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      // 1. Deterministic ascending-UUID locks on app.products
      const lockedProducts = await lockProductsForUpdate(tx2, [sourceProductId, targetProductId])
      const source = lockedProducts.find((p) => p.id === sourceProductId) ?? null
      const target = lockedProducts.find((p) => p.id === targetProductId) ?? null
      if (source === null) {
        throw new ProductNotFoundError(sourceProductId)
      }
      if (target === null) {
        throw new ProductNotFoundError(targetProductId)
      }

      // 2. Explicit already-merged / cycle checks BEFORE version checks
      if (source.mergedIntoProductId !== null) {
        throw new ProductAlreadyMergedError(sourceProductId, source.mergedIntoProductId)
      }
      if (target.mergedIntoProductId !== null) {
        throw new ProductAlreadyMergedError(
          targetProductId,
          target.mergedIntoProductId,
          `target product ${targetProductId} is already merged into ${target.mergedIntoProductId}; merge into its active survivor instead`
        )
      }

      // 3. Optimistic version checks
      if (source.version !== body.expectedSourceVersion) {
        throw new ProductVersionConflictError(sourceProductId, body.expectedSourceVersion)
      }
      if (target.version !== body.expectedTargetVersion) {
        throw new ProductVersionConflictError(targetProductId, body.expectedTargetVersion)
      }

      // 4. Deterministic ascending-offer locks for all non-terminal offers referencing source
      const activeOfferIds = await listActiveOfferIdsForProduct(tx2, sourceProductId)
      await lockPublicationTargets(tx2, activeOfferIds)
      const lockedVersions = await lockNonTerminalOfferVersionsForProduct(tx2, sourceProductId)

      const pendingVersionIds = lockedVersions
        .filter((v) => v.state === 'draft' || v.state === 'pending_review')
        .map((v) => v.id)
      const acceptedVersions = lockedVersions.filter((v) => v.state === 'accepted')

      // 5. Target approval check (never move approved/live offers onto an unapproved product)
      if (
        target.approvedAt === null &&
        (source.approvedAt !== null || acceptedVersions.length > 0)
      ) {
        throw new ProductNotApprovedError(targetProductId)
      }

      // 6. Close open review_tasks on source across all queues & record merge decision
      const openTasks = await listOpenReviewTasksForSubject(tx2, {
        subjectType: 'product',
        subjectId: sourceProductId,
      })
      const existingIdentityTask = openTasks.find((t) => t.queue === 'identity') ?? null
      const mergeDecisionId = newId()
      const decisionBefore = {
        sourceProductId,
        sourceVersion: source.version,
        targetProductId,
        targetVersion: target.version,
      }
      const decisionAfter = {
        mergedIntoProductId: targetProductId,
        notes,
      }

      if (existingIdentityTask !== null) {
        const closed = await closeReviewTask(tx2, {
          taskId: existingIdentityTask.id,
          expectedVersion: existingIdentityTask.version,
        })
        if (!closed) {
          throw new TaskVersionConflictError(existingIdentityTask.id, existingIdentityTask.version)
        }
        await insertReviewDecision(tx2, {
          id: mergeDecisionId,
          taskId: existingIdentityTask.id,
          decision: 'merge_product',
          actorUserId: input.actor.userId,
          expectedVersion: existingIdentityTask.version,
          before: decisionBefore,
          after: decisionAfter,
        })
      } else {
        const mergeTaskId = newId()
        await insertReviewTask(tx2, {
          id: mergeTaskId,
          queue: 'identity',
          subjectType: 'product',
          subjectId: sourceProductId,
          createdBy: input.actor.userId,
        })
        await closeReviewTask(tx2, { taskId: mergeTaskId, expectedVersion: 1 })
        await insertReviewDecision(tx2, {
          id: mergeDecisionId,
          taskId: mergeTaskId,
          decision: 'merge_product',
          actorUserId: input.actor.userId,
          expectedVersion: 1,
          before: decisionBefore,
          after: decisionAfter,
        })
      }

      let openProductTasksClosed = existingIdentityTask !== null ? 1 : 0
      for (const t of openTasks) {
        if (existingIdentityTask && t.id === existingIdentityTask.id) continue
        const closed = await closeReviewTask(tx2, {
          taskId: t.id,
          expectedVersion: t.version,
        })
        if (!closed) {
          throw new TaskVersionConflictError(t.id, t.version)
        }
        await insertReviewDecision(tx2, {
          id: newId(),
          taskId: t.id,
          decision: 'closed_by_product_merge',
          actorUserId: input.actor.userId,
          expectedVersion: t.version,
          before: decisionBefore,
          after: decisionAfter,
        })
        openProductTasksClosed += 1
      }

      // 7. Re-point offer versions (preserving immutability and withdrawal / non-public state)
      const pendingOfferVersionsRepointed = await repointPendingOfferVersionsTx(tx2, {
        offerVersionIds: pendingVersionIds,
        targetProductId,
      })

      const pointerStates = await listOfferPointerStates(
        tx2,
        acceptedVersions.map((v) => v.offerId)
      )
      const livePublishItems: PublicationItem[] = []
      let hiddenOrNonPublicOffersRepointed = 0
      let unpublishedAcceptedOffersRepointed = 0

      for (const ver of acceptedVersions) {
        const current = await findOfferVersionDetail(tx2, ver.id)
        if (current === null) {
          throw new OfferVersionConflictError(ver.id, ver.version)
        }
        const newSeq = await nextOfferSeq(tx2, ver.offerId)
        const newOfferVersionId = newId()
        const validDuring =
          current.validFrom !== null && current.validUntilInclusive !== null
            ? { lower: current.validFrom, upper: addOneDayIso(current.validUntilInclusive) }
            : null
        await insertOfferVersion(tx2, {
          id: newOfferVersionId,
          offerId: ver.offerId,
          offerSeq: newSeq,
          campaignRevisionId: current.campaignRevisionId,
          productId: targetProductId,
          validDuring,
          memberRequired: current.memberRequired,
          multiBuyQuantity: current.multiBuyQuantity,
          multiBuyTotal: current.multiBuyTotal,
          quantityLimit: current.quantityLimit,
          referenceBasis: current.referenceBasis,
          referenceAmount: current.referenceAmount,
          promoLabels: current.promoLabels,
          multiBuy: current.multiBuy,
          paymentOrChannelCondition: current.paymentOrChannelCondition,
          regionalNote: current.regionalNote,
          quantityLimitDetail: current.quantityLimitDetail,
          pwpMinSpendIdr: current.pwpMinSpendIdr,
        })
        for (const p of current.prices) {
          await insertOfferVersionPrice(tx2, {
            offerVersionId: newOfferVersionId,
            basis: p.basis,
            amount: p.amount,
            perUnitBasis: p.perUnitBasis,
          })
        }
        for (const rId of current.regionIds) {
          await insertOfferVersionRegion(tx2, {
            offerVersionId: newOfferVersionId,
            retailerRegionId: rId,
          })
        }
        for (const sha of current.evidenceSha256s) {
          await insertOfferVersionEvidence(tx2, {
            offerVersionId: newOfferVersionId,
            sha256: sha,
          })
        }
        await submitOfferVersionForReview(tx2, {
          offerVersionId: newOfferVersionId,
          expectedVersion: 1,
        })
        const superseded = await supersedeOfferVersionTx(tx2, {
          offerVersionId: ver.id,
          decidedAt: new Date(),
        })
        if (!superseded) {
          throw new OfferVersionConflictError(ver.id, ver.version)
        }
        await acceptOfferVersion(tx2, {
          offerVersionId: newOfferVersionId,
          decidedBy: input.actor.userId,
        })

        const ptr = pointerStates.get(ver.offerId)
        if (!ptr) {
          unpublishedAcceptedOffersRepointed += 1
        } else if (
          ptr.withdrawnAt === null &&
          ptr.coverageState === 'complete' &&
          ptr.publicVisibility === 'public' &&
          ptr.runMode !== 'disabled' &&
          ptr.runMode !== 'suspended'
        ) {
          livePublishItems.push({
            offerId: ver.offerId,
            offerVersionId: newOfferVersionId,
            action: 'publish',
          })
        } else {
          await updatePublishedPointerPreservingWithdrawalTx(tx2, {
            offerId: ver.offerId,
            offerVersionId: newOfferVersionId,
          })
          hiddenOrNonPublicOffersRepointed += 1
        }
      }

      let publicationBatchId: string | null = null
      let liveOffersPublished = 0
      if (livePublishItems.length > 0) {
        livePublishItems.sort((a, b) => a.offerId.localeCompare(b.offerId))
        const newBatchId = newId()
        const { manifestHashHex } = await insertPublicationBatch(tx2, {
          id: newBatchId,
          manifest: livePublishItems,
        })
        const approved = await approvePublicationBatchTx(tx2, {
          batchId: newBatchId,
          approvedBy: input.actor.userId,
          expectedVersion: 1,
        })
        if (!approved) {
          throw new BatchVersionConflictError(newBatchId, 1)
        }
        const committed = await commitPublicationBatchTx(tx2, {
          batchId: newBatchId,
          expectedManifestHashHex: manifestHashHex,
        })
        publicationBatchId = committed.batchId
        liveOffersPublished = livePublishItems.length
      }

      // 8. Migrate active aliases from source to target + optional source canonical alias
      const sourceAliases = await listActiveProductAliasesForUpdate(tx2, sourceProductId)
      let aliasesMigrated = 0
      for (const a of sourceAliases) {
        await markProductAliasRevoked(tx2, {
          aliasId: a.id,
          revokedBy: input.actor.userId,
        })
        const conflict = await checkActiveAliasConflict(tx2, {
          retailerId: a.retailerId,
          normalizedAlias: a.normalizedAlias,
          sizeValue: a.sizeValue,
          sizeUnit: a.sizeUnit,
          packCount: a.packCount,
          form: a.form,
          variant: a.variant,
        })
        if (conflict === null) {
          await insertProductAlias(tx2, {
            id: newId(),
            productId: targetProductId,
            retailerId: a.retailerId,
            rawAlias: a.rawAlias,
            normalizedAlias: a.normalizedAlias,
            sizeValue: a.sizeValue,
            sizeUnit: a.sizeUnit,
            packCount: a.packCount,
            form: a.form,
            variant: a.variant,
            approvedBy: input.actor.userId,
            decisionId: mergeDecisionId,
          })
          aliasesMigrated += 1
        }
      }

      let sourceAliasCreated = false
      if (createAlias) {
        const rawAlias = buildSourceAliasText(source.name, source.brand)
        const normalizedAlias = normalizeName(rawAlias)
        const aliasForm = normalizeForm(source.form)
        const aliasVariant = normalizeVariant(source.variant)
        if (normalizedAlias !== '') {
          const existingAlias = await checkActiveAliasConflict(tx2, {
            retailerId: null,
            normalizedAlias,
            sizeValue: source.sizeValue,
            sizeUnit: source.sizeUnit as CanonicalSizeUnit | null,
            packCount: source.packCount,
            form: aliasForm,
            variant: aliasVariant,
          })
          if (existingAlias !== null && existingAlias.productId !== targetProductId) {
            throw new AliasConflictError(
              `alias '${normalizedAlias}' is already active for product ${existingAlias.productId}`
            )
          }
          if (existingAlias === null) {
            await insertProductAlias(tx2, {
              id: newId(),
              productId: targetProductId,
              retailerId: null,
              rawAlias,
              normalizedAlias,
              sizeValue: source.sizeValue,
              sizeUnit: source.sizeUnit as CanonicalSizeUnit | null,
              packCount: source.packCount,
              form: aliasForm,
              variant: aliasVariant,
              approvedBy: input.actor.userId,
              decisionId: mergeDecisionId,
            })
            sourceAliasCreated = true
          }
        }
      }

      // 9. Image candidates & category suggestions
      const backfillImage = target.imageSha256Hex === null && source.imageSha256Hex !== null
      const backfilledImageSha256Hex = backfillImage ? source.imageSha256Hex : null
      const backfilledImageKind = backfillImage ? source.imageKind : null

      let imageCandidatesCloned = 0
      if (target.imageSha256Hex === null && !backfillImage) {
        const pendingCands = await listImageCandidates(
          tx2,
          { productId: sourceProductId },
          'pending'
        )
        for (const cand of pendingCands) {
          const dup = await findImageCandidateByTargetSha(tx2, {
            targetType: 'product',
            targetId: targetProductId,
            sha256Hex: cand.sha256Hex,
            source: cand.source,
          })
          if (dup === null) {
            await insertImageCandidate(tx2, {
              id: newId(),
              targetType: 'product',
              productId: targetProductId,
              extractionItemId: null,
              sha256Hex: cand.sha256Hex,
              source: cand.source,
              sourceUrl: cand.sourceUrl,
              attribution: cand.attribution,
              sourceBrand: cand.sourceBrand,
              brandMatchStatus: cand.brandMatchStatus,
              imageKind: cand.imageKind,
              width: cand.width,
              height: cand.height,
              status: 'pending',
              providerCallId: cand.providerCallId,
            })
            imageCandidatesCloned += 1
          }
        }
      }
      let imageCandidatesRejected = await rejectPendingCandidatesForProductTx(tx2, {
        productId: sourceProductId,
        decidedBy: input.actor.userId,
        decisionId: mergeDecisionId,
      })
      if (backfillImage) {
        imageCandidatesRejected += await rejectPendingCandidatesForProductTx(tx2, {
          productId: targetProductId,
          decidedBy: input.actor.userId,
          decisionId: mergeDecisionId,
        })
      }

      const backfillCategory =
        target.categorySlug === null &&
        source.categorySlug !== null &&
        target.taxonomyVersion === source.taxonomyVersion
      const backfilledCategorySlug = backfillCategory ? source.categorySlug : null

      const categorySuggestionsRejected = await rejectPendingSuggestionsForProductTx(tx2, {
        productId: sourceProductId,
        decidedBy: input.actor.userId,
        decisionId: mergeDecisionId,
      })
      if (backfillCategory && backfilledCategorySlug !== null) {
        const targetSuggestion = await findSuggestionByProduct(tx2, {
          productId: targetProductId,
          taxonomyVersion: target.taxonomyVersion,
        })
        const targetPendingSuggestion =
          targetSuggestion?.status === 'pending' ? targetSuggestion : null
        const targetOpenCategoryTask = await findOpenReviewTask(tx2, {
          queue: 'category',
          subjectType: 'product',
          subjectId: targetProductId,
        })
        if (targetPendingSuggestion !== null || targetOpenCategoryTask !== null) {
          const decisionLabel =
            targetPendingSuggestion &&
            targetPendingSuggestion.suggestedSlug === backfilledCategorySlug
              ? 'accept_category'
              : 'set_category'
          const targetCategoryDecisionId = newId()
          if (targetOpenCategoryTask !== null) {
            const closed = await closeReviewTask(tx2, {
              taskId: targetOpenCategoryTask.id,
              expectedVersion: targetOpenCategoryTask.version,
            })
            if (!closed) {
              throw new TaskVersionConflictError(
                targetOpenCategoryTask.id,
                targetOpenCategoryTask.version
              )
            }
            await insertReviewDecision(tx2, {
              id: targetCategoryDecisionId,
              taskId: targetOpenCategoryTask.id,
              decision: decisionLabel,
              actorUserId: input.actor.userId,
              expectedVersion: targetOpenCategoryTask.version,
              before: {
                categorySlug: target.categorySlug,
                suggestedSlug: targetPendingSuggestion?.suggestedSlug ?? null,
              },
              after: {
                categorySlug: backfilledCategorySlug,
                backfilledFromProductId: sourceProductId,
                mergeDecisionId,
              },
            })
            openProductTasksClosed += 1
          } else {
            const taskId = newId()
            await insertReviewTask(tx2, {
              id: taskId,
              queue: 'category',
              subjectType: 'product',
              subjectId: targetProductId,
              createdBy: input.actor.userId,
            })
            await closeReviewTask(tx2, { taskId, expectedVersion: 1 })
            await insertReviewDecision(tx2, {
              id: targetCategoryDecisionId,
              taskId,
              decision: decisionLabel,
              actorUserId: input.actor.userId,
              expectedVersion: 1,
              before: {
                categorySlug: target.categorySlug,
                suggestedSlug: targetPendingSuggestion?.suggestedSlug ?? null,
              },
              after: {
                categorySlug: backfilledCategorySlug,
                backfilledFromProductId: sourceProductId,
                mergeDecisionId,
              },
            })
          }
          if (targetPendingSuggestion !== null) {
            const nextStatus =
              targetPendingSuggestion.suggestedSlug === backfilledCategorySlug
                ? 'accepted'
                : 'overridden'
            await decideSuggestionRow(tx2, {
              suggestionId: targetPendingSuggestion.id,
              status: nextStatus,
              decidedBy: input.actor.userId,
              decisionId: targetCategoryDecisionId,
            })
          }
        }
      }

      // 10. Single atomic update on target (always bumps version) & soft-retire on source
      const updatedTarget = await backfillMergedTargetProductTx(tx2, {
        targetProductId,
        expectedTargetVersion: body.expectedTargetVersion,
        backfilledCategorySlug,
        backfilledImageSha256Hex,
        backfilledImageKind,
      })
      if (updatedTarget === null) {
        throw new ProductVersionConflictError(targetProductId, body.expectedTargetVersion)
      }

      const retiredSource = await markProductMergedTx(tx2, {
        sourceProductId,
        expectedSourceVersion: body.expectedSourceVersion,
        targetProductId,
        mergedBy: input.actor.userId,
      })
      if (retiredSource === null) {
        throw new ProductVersionConflictError(sourceProductId, body.expectedSourceVersion)
      }

      // 11. Repoint personal-state tables across all tenants via SECURITY DEFINER function
      const personalCounts = await repointMergedProductPersonalStateTx(tx2, {
        sourceProductId,
        targetProductId,
      })

      const repointed = {
        liveOffersPublished,
        hiddenOrNonPublicOffersRepointed,
        unpublishedAcceptedOffersRepointed,
        pendingOfferVersionsRepointed,
        aliasesMigrated,
        sourceAliasCreated,
        imageCandidatesCloned,
        imageCandidatesRejected,
        categorySuggestionsRejected,
        openProductTasksClosed,
        watchlistItemsRepointed: personalCounts.watchlistItemsRepointed,
        watchlistItemsDeduped: personalCounts.watchlistItemsDeduped,
        listItemsRepointed: personalCounts.listItemsRepointed,
        pantryItemsRepointed: personalCounts.pantryItemsRepointed,
      }
      const backfilledOnTarget = {
        categorySlug: backfilledCategorySlug,
        imageSha256Hex: backfilledImageSha256Hex,
      }

      // 12. Audit event
      await insertAuditEvent(tx2, {
        action: 'product.merged',
        subjectType: 'product',
        subjectId: sourceProductId,
        requestId: input.actor.requestId,
        before: {
          sourceProductId,
          sourceVersion: source.version,
          sourceName: source.name,
          sourceBrand: source.brand,
          sourceCategorySlug: source.categorySlug,
          targetProductId,
          targetVersion: target.version,
          targetCategorySlug: target.categorySlug,
        },
        after: {
          sourceProductId,
          sourceVersion: retiredSource.version,
          mergedIntoProductId: targetProductId,
          targetProductId,
          targetVersion: updatedTarget.version,
          decisionId: mergeDecisionId,
          publicationBatchId,
          createAlias,
          notes,
          repointed,
          backfilledOnTarget,
        },
      })

      resultPayload = {
        sourceProductId,
        targetProductId,
        sourceVersion: retiredSource.version,
        targetVersion: updatedTarget.version,
        mergedAt: retiredSource.mergedAt!.toISOString(),
        decisionId: mergeDecisionId,
        publicationBatchId,
        repointed,
        backfilledOnTarget,
        targetProduct: formatAdminPatchProduct(updatedTarget, input.publicEvidenceBaseUrl),
      }
    })
  )

  return resultPayload
}

// --- 10. Optimistic Auto-Publish & Live Post-Publish Management (#961) ---

const HARD_SAFETY_BLOCKER_CODES = new Set([
  'harga_mulai_unresolved_variant',
  'price_missing',
  'price_out_of_bounds',
  'unit_basis_conflict',
  'multi_buy_exceeds_quantity_limit',
])

function detectHardBlockerForTile(input: {
  tileReasonCode: string | null
  validatorWarnings: string[]
  identityDisposition: string | null
  isMultiSizeBundle: boolean
  isSplitChild: boolean
  prices: Array<{ amount: number }>
  validFrom: string | null
  validUntilInclusive: string | null
}): string | null {
  if (input.tileReasonCode === 'harga_mulai_unresolved_variant') {
    return 'harga_mulai_unresolved_variant'
  }
  if (input.validatorWarnings.includes('harga_mulai_unresolved_variant')) {
    return 'harga_mulai_unresolved_variant'
  }
  if (
    !input.isSplitChild &&
    (input.identityDisposition === 'multi_variant_quarantine' || input.isMultiSizeBundle)
  ) {
    return 'multi_variant_quarantine'
  }
  if (input.tileReasonCode && HARD_SAFETY_BLOCKER_CODES.has(input.tileReasonCode)) {
    return input.tileReasonCode
  }
  for (const w of input.validatorWarnings) {
    if (HARD_SAFETY_BLOCKER_CODES.has(w)) {
      return w
    }
  }
  if (input.prices.length === 0) {
    return 'price_missing'
  }
  if (input.prices.some((p) => !isValidIdrAmount(p.amount))) {
    return 'price_out_of_bounds'
  }
  if (input.validFrom === null || input.validUntilInclusive === null) {
    return 'missing_validity'
  }
  return null
}

async function detectHardBlockerForLoadedTile(
  sql: AdminSql,
  tile: NonNullable<Awaited<ReturnType<typeof findSourceTileById>>>,
  offer: {
    prices: Array<{ amount: number }>
    validFrom: string | null
    validUntilInclusive: string | null
  } | null,
  isSplitChild = false
): Promise<string | null> {
  const extItem = await findExtractionItemByPageAndTile(sql, {
    campaignPageId: tile.pageId,
    tileNo: tile.tileNo,
  })
  const canon = extItem ? await findLatestCanonicalizationByExtractionItem(sql, extItem.id) : null
  return detectHardBlockerForTile({
    tileReasonCode: tile.reasonCode,
    validatorWarnings: extItem?.validatorWarnings ?? [],
    identityDisposition: extItem?.identityDisposition ?? null,
    isMultiSizeBundle: canon?.isMultiSizeBundle ?? false,
    isSplitChild,
    prices: offer?.prices ?? [],
    validFrom: offer?.validFrom ?? null,
    validUntilInclusive: offer?.validUntilInclusive ?? null,
  })
}

// Pending attached offers are examined up to a multiple of the acceptance
// budget so skipped rows in one auto-publish call stay bounded while valid
// candidates behind a few skipped ones are still reached (#1205, #1316 B2).
const CANDIDATE_EXAMINATION_FACTOR = 5
const MAX_CANDIDATE_EXAMINATIONS = 1000

async function acceptPendingAttachedOffersForRevision(
  sql: AdminSql,
  input: {
    revisionId: string
    actor: ReviewActor
    actorKind: 'user' | 'system'
    maxCandidates: number
  }
): Promise<number> {
  const maxCandidates = Math.max(0, Math.min(200, input.maxCandidates))
  if (maxCandidates === 0) return 0
  // `maxCandidates` bounds accepted offers, not examined rows: a skipped
  // candidate must not starve valid ones later in the list (#1205). The
  // candidate query pre-filters stable blockers and takes a separate derived
  // examination limit so one call with `maxTasks: 1` cannot walk the whole
  // pending list (#1316 B2). Stop as soon as the acceptance budget is spent.
  const examinationLimit = Math.min(
    MAX_CANDIDATE_EXAMINATIONS,
    maxCandidates * CANDIDATE_EXAMINATION_FACTOR
  )
  const candidates = await listPendingAttachedOfferVersionsForRevision(sql, input.revisionId, {
    limit: examinationLimit,
  })
  let acceptedCount = 0
  for (const candidate of candidates) {
    if (acceptedCount >= maxCandidates) break
    const detail = await findOfferVersionDetail(sql, candidate.offerVersionId)
    if (detail === null || detail.state !== 'pending_review' || detail.productId === null) {
      continue
    }
    // The publication commit rejects a multi-buy bundle above the quantity
    // limit (#1282); accepting it here would complete the revision and then
    // fail the commit with 409. Leave it pending for manual review.
    if (multiBuyExceedsQuantityLimit(detail.multiBuyQuantity, detail.quantityLimit)) {
      continue
    }
    const tile = await findSourceTileById(sql, candidate.sourceTileId)
    if (tile === null || tile.disposition !== 'accepted') continue
    const blocker = await detectHardBlockerForLoadedTile(sql, tile, detail, false)
    if (blocker !== null) continue

    const accepted = await sql.begin((tx) =>
      withTenant(tx, input.actor, async (tx2) => {
        await lockTileForRescue(tx2, candidate.sourceTileId)
        const existingAccepted = await findAcceptedVersion(tx2, candidate.offerId)
        if (existingAccepted !== null) {
          return false
        }
        try {
          await acceptOfferVersion(tx2, {
            offerVersionId: candidate.offerVersionId,
            decidedBy: input.actor.userId,
          })
        } catch (err) {
          if (
            err instanceof AcceptanceIncompleteError ||
            err instanceof OfferVersionConflictError ||
            err instanceof IllegalOfferTransitionError ||
            (err as { code?: string }).code === '23505'
          ) {
            return false
          }
          throw err
        }
        await insertAuditEvent(tx2, {
          action: 'review.auto_publish_accept_pending_attached',
          actorKind: input.actorKind,
          subjectType: 'offer_version',
          subjectId: candidate.offerVersionId,
          requestId: input.actor.requestId,
          before: { state: 'pending_review' },
          after: {
            campaignRevisionId: input.revisionId,
            offerId: candidate.offerId,
            productId: detail.productId,
            state: 'accepted',
          },
        })
        return true
      })
    )
    if (accepted) acceptedCount += 1
  }
  return acceptedCount
}

export interface AutoPublishRevisionResult {
  revisionId: string
  publishedCount: number
  autoSplitCount: number
  validityBackfilledCount: number
  heldCount: number
  remainingCount: number
  batchId: string | null
  revisionCompleted: boolean
}

/**
 * Optimistic auto-publish pipeline for a single campaign revision (idempotent,
 * works on already-ingested AF3 revisions with zero extra OCR spend):
 *   1. Validity backfill from revision / cover page / mode of extraction items
 *   2. Safe auto-split for concrete multi-size canonicalizations
 *   3. Hard safety floor rejection (preserving reasonCode)
 *   4. Auto-accept valid tiles, attach/create products, accept top category,
 *      select verified image candidate (matched / unbranded_illustrative)
 *   5. When no actionable tasks remain, complete revision, accept blocker-free
 *      pending offers already attached to approved products, then atomically
 *      draft, approve, and commit a publication batch.
 */
async function closeSiblingOpenCategoryTaskTx(
  tx: AdminTx,
  input: {
    extractionItemId: string
    excludeTaskId?: string
    decision:
      | 'closed_by_tile_rejection'
      | 'closed_by_identity_rejection'
      | 'superseded_by_tile_split'
    actorUserId: string
    after: Record<string, unknown>
  }
): Promise<boolean> {
  const openCategory = await findOpenReviewTask(tx, {
    queue: 'category',
    subjectType: 'extraction_item',
    subjectId: input.extractionItemId,
  })
  if (openCategory === null || openCategory.id === input.excludeTaskId) {
    return false
  }
  const closed = await closeReviewTask(tx, {
    taskId: openCategory.id,
    expectedVersion: openCategory.version,
  })
  if (!closed) {
    return false
  }
  await insertReviewDecision(tx, {
    id: newId(),
    taskId: openCategory.id,
    decision: input.decision,
    actorUserId: input.actorUserId,
    expectedVersion: openCategory.version,
    before: { state: 'open' },
    after: input.after,
  })
  return true
}

async function closeOrphanTaskByAutoPublish(
  sql: AdminSql,
  input: {
    taskId: string
    queue: ReviewQueue
    subjectType: string
    subjectId: string
    actor: ReviewActor
    actorKind: 'user' | 'system'
    after: Record<string, unknown>
  }
): Promise<boolean> {
  let closed = false
  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const latest = await findReviewTaskById(tx2, input.taskId)
      if (latest === null || latest.state !== 'open') {
        return
      }
      const didClose = await closeReviewTask(tx2, {
        taskId: latest.id,
        expectedVersion: latest.version,
      })
      if (!didClose) {
        return
      }
      closed = true
      await insertReviewDecision(tx2, {
        id: newId(),
        taskId: latest.id,
        decision: 'closed_orphan_by_auto_publish',
        actorUserId: input.actor.userId,
        expectedVersion: latest.version,
        before: { state: 'open' },
        after: input.after,
      })
      await insertAuditEvent(tx2, {
        action: 'review.task_closed_orphan_by_auto_publish',
        actorKind: input.actorKind,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        requestId: input.actor.requestId,
        before: { taskId: latest.id, queue: input.queue, state: 'open' },
        after: { taskId: latest.id, queue: input.queue, ...input.after },
      })
    })
  )
  return closed
}

export async function autoPublishRevision(
  sql: AdminSql,
  input: {
    revisionId: string
    actor: ReviewActor
    actorKind?: 'user' | 'system'
    maxTasks?: number
  }
): Promise<AutoPublishRevisionResult> {
  const revCtx = await findCampaignRevisionContext(sql, input.revisionId)
  if (revCtx === null) {
    throw new CampaignRevisionNotFoundError(input.revisionId)
  }
  if (revCtx.publicVisibility !== 'public') {
    throw new AutoPublishPreconditionError(
      `store source ${revCtx.storeName} (${revCtx.storeCode}) is hidden; set visibility to public before publishing`
    )
  }
  if (revCtx.runMode === 'disabled' || revCtx.runMode === 'suspended') {
    throw new AutoPublishPreconditionError(
      `store source ${revCtx.storeName} (${revCtx.storeCode}) is ${revCtx.runMode}; enable it before publishing`
    )
  }

  const actorKind = input.actorKind ?? 'user'
  let budget = Math.max(1, Math.min(200, input.maxTasks ?? 100))
  let publishedCount = 0
  let autoSplitCount = 0
  let validityBackfilledCount = 0
  let heldCount = 0
  let batchId: string | null = null
  let revisionCompleted = revCtx.coverageState === 'complete'

  if (!revisionCompleted) {
    // 1. Validity backfill
    const bestValidity = await findBestRevisionValidityWindow(sql, input.revisionId)
    if (bestValidity !== null) {
      const missingValidityOffers = await listPendingMissingValidityOffersForRevision(
        sql,
        input.revisionId
      )
      if (missingValidityOffers.length > 0) {
        await sql.begin((tx) =>
          withTenant(tx, input.actor, async (tx2) => {
            for (const row of missingValidityOffers) {
              const updated = await updatePendingOfferVersionFields(tx2, {
                offerVersionId: row.offerVersionId,
                validDuring: {
                  lower: bestValidity.validFrom,
                  upper: addOneDayIso(bestValidity.validUntilInclusive),
                },
              })
              if (updated) {
                validityBackfilledCount += 1
              }
            }
            await insertAuditEvent(tx2, {
              action: 'review.auto_publish_validity_backfill',
              actorKind,
              subjectType: 'campaign_revision',
              subjectId: input.revisionId,
              requestId: input.actor.requestId,
              after: {
                source: bestValidity.source,
                validFrom: bestValidity.validFrom,
                validUntilInclusive: bestValidity.validUntilInclusive,
                backfilledCount: validityBackfilledCount,
              },
            })
          })
        )
      }
    }

    // 2. Safe auto-split backfill
    const multiSizeCandidates = await listMultiSizeCanonicalizationCandidatesForRevision(
      sql,
      input.revisionId
    )
    for (const cand of multiSizeCandidates) {
      if (budget <= 0) break
      const isSafe = isSafeToAutoSplit(cand.canonicalization, {
        reasonCode: cand.sourceTileReasonCode,
        warnings: cand.validatorWarnings,
        rawName: cand.rawName,
        notes: cand.itemNotes,
      })
      if (!isSafe) continue
      const splitRes = await sql.begin((tx) =>
        withTenant(tx, input.actor, (tx2) =>
          executeSafeSplitForTileTx(tx2, {
            tileId: cand.sourceTileId,
            suggestedSplitSkus: cand.canonicalization.suggestedSplitSkus,
            actor: input.actor,
            actorKind,
            fallbackValidFrom: bestValidity?.validFrom ?? null,
            fallbackValidUntilInclusive: bestValidity?.validUntilInclusive ?? null,
          })
        )
      )
      if (splitRes !== null) {
        autoSplitCount += 1
        budget -= 1
      }
    }

    // 3 & 4a. Process open extraction tasks
    if (budget > 0) {
      const extractionTasks = await queryAdminQueueTasks(sql, {
        queue: 'extraction',
        state: 'open',
        revisionId: input.revisionId,
        limit: Math.min(200, budget),
      })
      for (const task of extractionTasks) {
        if (budget <= 0) break
        if (task.subjectType !== 'source_tile') {
          await closeOrphanTaskByAutoPublish(sql, {
            taskId: task.id,
            queue: 'extraction',
            subjectType: task.subjectType,
            subjectId: task.subjectId,
            actor: input.actor,
            actorKind,
            after: { reason: 'unsupported_subject_type', subjectType: task.subjectType },
          })
          heldCount += 1
          budget -= 1
          continue
        }
        try {
          const [tile, pendingOffer] = await Promise.all([
            findSourceTileById(sql, task.subjectId),
            findLatestPendingOfferVersionForTile(sql, task.subjectId),
          ])
          if (tile === null) {
            await closeOrphanTaskByAutoPublish(sql, {
              taskId: task.id,
              queue: 'extraction',
              subjectType: task.subjectType,
              subjectId: task.subjectId,
              actor: input.actor,
              actorKind,
              after: { reason: 'source_tile_not_found' },
            })
            heldCount += 1
            budget -= 1
            continue
          }
          const blocker = await detectHardBlockerForLoadedTile(sql, tile, pendingOffer, false)

          if (blocker !== null) {
            await decideExtractionTask(sql, {
              taskId: task.id,
              actor: input.actor,
              body: {
                decision: 'reject_tile',
                expectedVersion: task.version,
                reasonCode: blocker,
                notes: 'auto-publish safety floor',
              },
            })
            heldCount += 1
          } else {
            await decideExtractionTask(sql, {
              taskId: task.id,
              actor: input.actor,
              body: {
                decision: 'accept_tile',
                expectedVersion: task.version,
              },
            })
          }
          budget -= 1
        } catch (err) {
          if (err instanceof TaskVersionConflictError) {
            continue
          }
          if (isExtractionBulkConflict(err)) {
            const latest = await findReviewTaskById(sql, task.id)
            if (latest === null || latest.state !== 'open') {
              continue
            }
            try {
              await decideExtractionTask(sql, {
                taskId: task.id,
                actor: input.actor,
                body: {
                  decision: 'reject_tile',
                  expectedVersion: latest.version,
                  reasonCode: 'auto_publish_conflict',
                  notes: err.message.slice(0, 500),
                },
              })
            } catch (holdErr) {
              if (holdErr instanceof TaskVersionConflictError) {
                continue
              }
              if (holdErr instanceof InvalidTaskSubjectError) {
                await closeOrphanTaskByAutoPublish(sql, {
                  taskId: task.id,
                  queue: 'extraction',
                  subjectType: task.subjectType,
                  subjectId: task.subjectId,
                  actor: input.actor,
                  actorKind,
                  after: {
                    reason: holdErr.name,
                    originalError: err.name,
                    message: err.message.slice(0, 500),
                  },
                })
              } else {
                throw holdErr
              }
            }
            heldCount += 1
            budget -= 1
          } else {
            throw err
          }
        }
      }
    }

    // 4b. Process open identity tasks
    if (budget > 0) {
      const identityTasks = await queryAdminQueueTasks(sql, {
        queue: 'identity',
        state: 'open',
        revisionId: input.revisionId,
        limit: Math.min(200, budget),
      })
      for (const task of identityTasks) {
        if (budget <= 0) break
        const holdIdentityTask = async (err: Error): Promise<boolean> => {
          const latest = await findReviewTaskById(sql, task.id)
          if (latest === null || latest.state !== 'open') {
            return false
          }
          const reasonCode =
            err instanceof AcceptanceIncompleteError
              ? 'acceptance_incomplete'
              : 'auto_publish_conflict'
          try {
            await decideIdentityTask(sql, {
              taskId: task.id,
              actor: input.actor,
              body: {
                decision: 'reject_identity',
                expectedVersion: latest.version,
                reasonCode,
                notes: err.message.slice(0, 500),
              },
            })
          } catch (holdErr) {
            if (holdErr instanceof TaskVersionConflictError) {
              return false
            }
            if (holdErr instanceof InvalidTaskSubjectError) {
              await closeOrphanTaskByAutoPublish(sql, {
                taskId: task.id,
                queue: 'identity',
                subjectType: task.subjectType,
                subjectId: task.subjectId,
                actor: input.actor,
                actorKind,
                after: {
                  reason: holdErr.name,
                  originalError: err.name,
                  message: err.message.slice(0, 500),
                },
              })
            } else {
              throw holdErr
            }
          }
          return true
        }

        try {
          const detail = await getAdminReviewTaskDetail(sql, undefined, { taskId: task.id })
          if (detail.offer === null || detail.offer.state !== 'pending_review') {
            await closeOrphanTaskByAutoPublish(sql, {
              taskId: task.id,
              queue: 'identity',
              subjectType: task.subjectType,
              subjectId: task.subjectId,
              actor: input.actor,
              actorKind,
              after: { offerState: detail.offer?.state ?? null },
            })
            heldCount += 1
            budget -= 1
            continue
          }
          const isSplitChild = detail.task.subjectType === 'offer_version'
          const blocker = detectHardBlockerForTile({
            tileReasonCode: detail.sourceTile?.reasonCode ?? null,
            validatorWarnings: detail.extractionItem?.validatorWarnings ?? [],
            identityDisposition: detail.extractionItem?.identityDisposition ?? null,
            isMultiSizeBundle: detail.canonicalization?.isMultiSizeBundle ?? false,
            isSplitChild,
            prices: detail.offer.prices,
            validFrom: detail.offer.validFrom,
            validUntilInclusive: detail.offer.validUntilInclusive,
          })
          if (blocker !== null) {
            await decideIdentityTask(sql, {
              taskId: task.id,
              actor: input.actor,
              body: {
                decision: 'reject_identity',
                expectedVersion: detail.task.version,
                reasonCode: blocker,
                notes: 'auto-publish safety floor',
              },
            })
            heldCount += 1
            budget -= 1
            continue
          }

          const top = detail.identityCandidates[0]
          if (
            top &&
            top.approved &&
            top.blockingPassed &&
            (top.trgmSimilarity >= 0.92 || (top.aliasSimilarity ?? 0) >= 0.92)
          ) {
            try {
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
            } catch (aliasErr) {
              if (aliasErr instanceof AliasConflictError) {
                const latest = await findReviewTaskById(sql, task.id)
                if (latest === null || latest.state !== 'open') {
                  continue
                }
                await decideIdentityTask(sql, {
                  taskId: task.id,
                  actor: input.actor,
                  body: {
                    decision: 'attach_existing_product',
                    expectedVersion: latest.version,
                    productId: top.productId,
                    createAlias: false,
                  },
                })
              } else {
                throw aliasErr
              }
            }
            budget -= 1
            continue
          }

          const split = detail.splitLineItem
          const canon = detail.canonicalization
          const ext = detail.extractionItem
          const name = (
            split?.name ??
            canon?.name ??
            ext?.normalizedName ??
            ext?.rawName ??
            ''
          ).trim()
          if (!name) {
            await decideIdentityTask(sql, {
              taskId: task.id,
              actor: input.actor,
              body: {
                decision: 'reject_identity',
                expectedVersion: detail.task.version,
                reasonCode: 'missing_product_name',
                notes: 'auto-publish safety floor',
              },
            })
            heldCount += 1
            budget -= 1
            continue
          }

          const brand =
            (
              split?.brand ??
              canon?.brand ??
              ext?.normalizedBrand ??
              ext?.rawBrand ??
              null
            )?.trim() || null
          const sizeValue = split?.sizeValue ?? canon?.sizeValue ?? ext?.sizeValue ?? null
          const sizeUnit = split?.sizeUnit ?? canon?.sizeUnit ?? ext?.sizeUnit ?? null
          const packCount = split?.packCount ?? canon?.packCount ?? ext?.packCount ?? 1
          const sizeLabel =
            split?.sizeRaw?.trim() ||
            canon?.sizeLabel?.trim() ||
            ext?.sizeRaw?.trim() ||
            formatCanonicalSizeLabel(sizeValue, sizeUnit, packCount)
          const packLabel =
            split?.packLabel?.trim() || canon?.packLabel?.trim() || ext?.packLabel?.trim() || null
          const form = split?.form?.trim() || canon?.form?.trim() || ext?.form?.trim() || null
          const variant =
            split?.variant?.trim() || canon?.variant?.trim() || ext?.variant?.trim() || null

          // Only pick extraction_item-scoped candidates for a brand-new product;
          // product-scoped candidates belong to an existing matched product.
          const pendingImages = detail.imageCandidates.filter(
            (c) => c.status === 'pending' && c.targetType === 'extraction_item'
          )
          let selectedImageCandidateId = pendingImages.find(
            (c) =>
              c.brandMatchStatus === 'matched' || c.brandMatchStatus === 'unbranded_illustrative'
          )?.id

          const suggestedSlug = detail.categorySuggestion?.suggestedSlug?.trim() || null
          let categoryDecision: IdentityInlineCategoryDecision = suggestedSlug
            ? { action: 'accept_suggested', categorySlug: suggestedSlug }
            : { action: 'leave_uncategorized' }
          let createAlias = true
          let expectedVersion = detail.task.version

          const productPayload = {
            name,
            brand,
            sizeValue,
            sizeUnit,
            sizeLabel,
            packCount,
            packLabel,
            form,
            variant,
          }

          let decided = false
          for (let attempt = 0; attempt < 4; attempt += 1) {
            try {
              await decideIdentityTask(sql, {
                taskId: task.id,
                actor: input.actor,
                body: {
                  decision: 'create_and_approve_product',
                  expectedVersion,
                  product: productPayload,
                  createAlias,
                  ...(selectedImageCandidateId ? { selectedImageCandidateId } : {}),
                  categoryDecision,
                },
              })
              decided = true
              break
            } catch (retryErr) {
              let changed = false
              if (
                retryErr instanceof InvalidCategorySlugError &&
                categoryDecision.action !== 'leave_uncategorized'
              ) {
                categoryDecision = { action: 'leave_uncategorized' }
                changed = true
              } else if (retryErr instanceof AliasConflictError && createAlias) {
                createAlias = false
                changed = true
              } else if (
                (retryErr instanceof ImageCandidateAlreadyDecidedError ||
                  retryErr instanceof ImageCandidateNotFoundError ||
                  retryErr instanceof ProductImageCandidateMismatchError) &&
                selectedImageCandidateId !== undefined
              ) {
                selectedImageCandidateId = undefined
                changed = true
              }
              if (!changed) {
                throw retryErr
              }
              const latest = await findReviewTaskById(sql, task.id)
              if (latest === null || latest.state !== 'open') {
                break
              }
              expectedVersion = latest.version
            }
          }
          if (decided) {
            budget -= 1
          }
        } catch (err) {
          if (err instanceof TaskVersionConflictError) {
            continue
          }
          if (err instanceof AcceptanceIncompleteError || isIdentityBulkConflict(err)) {
            if (await holdIdentityTask(err)) {
              heldCount += 1
              budget -= 1
            }
          } else {
            throw err
          }
        }
      }
    }

    // 4c. Process open category tasks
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
            await closeOrphanTaskByAutoPublish(sql, {
              taskId: task.id,
              queue: 'category',
              subjectType: task.subjectType,
              subjectId: task.subjectId,
              actor: input.actor,
              actorKind,
              after: { reason: 'product_not_resolved' },
            })
            heldCount += 1
            budget -= 1
            continue
          }
          if (detail.categorySuggestion?.suggestedSlug) {
            try {
              await decideCategoryTask(sql, {
                taskId: task.id,
                actor: input.actor,
                body: {
                  decision: 'set_category',
                  categorySlug: detail.categorySuggestion.suggestedSlug,
                  expectedVersion: detail.task.version,
                },
              })
            } catch (catErr) {
              if (catErr instanceof InvalidCategorySlugError) {
                const latest = await findReviewTaskById(sql, task.id)
                if (latest === null || latest.state !== 'open') {
                  continue
                }
                await decideCategoryTask(sql, {
                  taskId: task.id,
                  actor: input.actor,
                  body: {
                    decision: 'leave_uncategorized',
                    expectedVersion: latest.version,
                  },
                })
              } else {
                throw catErr
              }
            }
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
          budget -= 1
        } catch (err) {
          if (err instanceof TaskVersionConflictError) {
            continue
          }
          if (err instanceof ProductNotResolvedError || err instanceof InvalidTaskSubjectError) {
            await closeOrphanTaskByAutoPublish(sql, {
              taskId: task.id,
              queue: 'category',
              subjectType: task.subjectType,
              subjectId: task.subjectId,
              actor: input.actor,
              actorKind,
              after: { reason: err.name, message: err.message.slice(0, 500) },
            })
            heldCount += 1
            budget -= 1
          } else if (isCategoryBulkConflict(err)) {
            const latest = await findReviewTaskById(sql, task.id)
            if (latest === null || latest.state !== 'open') {
              continue
            }
            try {
              await decideCategoryTask(sql, {
                taskId: task.id,
                actor: input.actor,
                body: {
                  decision: 'leave_uncategorized',
                  expectedVersion: latest.version,
                },
              })
            } catch (fallbackErr) {
              if (fallbackErr instanceof TaskVersionConflictError) {
                continue
              }
              if (isCategoryBulkConflict(fallbackErr)) {
                await closeOrphanTaskByAutoPublish(sql, {
                  taskId: task.id,
                  queue: 'category',
                  subjectType: task.subjectType,
                  subjectId: task.subjectId,
                  actor: input.actor,
                  actorKind,
                  after: {
                    reason: fallbackErr.name,
                    originalError: err.name,
                    message: err.message.slice(0, 500),
                  },
                })
              } else {
                throw fallbackErr
              }
            }
            heldCount += 1
            budget -= 1
          } else {
            throw err
          }
        }
      }
    }
  }

  const openCounts = await queryOpenReviewQueueCountsByRevision(sql, input.revisionId)
  const remainingCount = openCounts.extraction + openCounts.identity + openCounts.category

  // 5. Complete revision & atomically publish newly accepted offers
  if (remainingCount === 0) {
    if (!revisionCompleted) {
      const latestRev = await getCampaignRevision(sql, input.revisionId)
      if (latestRev !== null && latestRev.coverageState !== 'complete') {
        await completeCampaignRevisionAdmin(sql, {
          revisionId: input.revisionId,
          expectedVersion: latestRev.version,
          actor: input.actor,
        })
        revisionCompleted = true
      } else if (latestRev?.coverageState === 'complete') {
        revisionCompleted = true
      }
    }

    if (budget > 0) {
      const acceptedPendingCount = await acceptPendingAttachedOffersForRevision(sql, {
        revisionId: input.revisionId,
        actor: input.actor,
        actorKind,
        maxCandidates: budget,
      })
      budget -= acceptedPendingCount
    }

    const unpublishedItems = await findAcceptedOfferItemsNotLiveForRevision(sql, input.revisionId)
    if (unpublishedItems.length > 0) {
      const freshCtx = await findCampaignRevisionContext(sql, input.revisionId)
      if (freshCtx === null) {
        throw new CampaignRevisionNotFoundError(input.revisionId)
      }
      if (freshCtx.publicVisibility !== 'public') {
        throw new AutoPublishPreconditionError(
          `store source ${freshCtx.storeName} (${freshCtx.storeCode}) is hidden; set visibility to public before publishing`
        )
      }
      if (freshCtx.runMode === 'disabled' || freshCtx.runMode === 'suspended') {
        throw new AutoPublishPreconditionError(
          `store source ${freshCtx.storeName} (${freshCtx.storeCode}) is ${freshCtx.runMode}; enable it before publishing`
        )
      }

      const newBatchId = newId()
      await sql.begin((tx) =>
        withTenant(tx, input.actor, async (tx2) => {
          const { manifestHashHex } = await insertPublicationBatch(tx2, {
            id: newBatchId,
            manifest: unpublishedItems,
          })
          const approved = await approvePublicationBatchTx(tx2, {
            batchId: newBatchId,
            approvedBy: input.actor.userId,
            expectedVersion: 1,
          })
          if (!approved) {
            throw new BatchVersionConflictError(newBatchId, 1)
          }
          const committed = await commitPublicationBatchTx(tx2, {
            batchId: newBatchId,
            expectedManifestHashHex: manifestHashHex,
          })
          publishedCount = committed.published.length
          batchId = committed.batchId

          const pubTaskId = newId()
          await insertReviewTask(tx2, {
            id: pubTaskId,
            queue: 'publication',
            subjectType: 'publication_batch',
            subjectId: newBatchId,
            createdBy: input.actor.userId,
          })
          await closeReviewTask(tx2, { taskId: pubTaskId, expectedVersion: 1 })
          await insertReviewDecision(tx2, {
            id: newId(),
            taskId: pubTaskId,
            decision: 'auto_publish_batch',
            actorUserId: input.actor.userId,
            expectedVersion: 1,
            before: { state: 'draft' },
            after: { state: 'published', publishedCount, batchId: newBatchId },
          })
        })
      )
    }
  }

  const result: AutoPublishRevisionResult = {
    revisionId: input.revisionId,
    publishedCount,
    autoSplitCount,
    validityBackfilledCount,
    heldCount,
    remainingCount,
    batchId,
    revisionCompleted,
  }

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      await insertAuditEvent(tx2, {
        action: 'review.revision_auto_publish',
        actorKind,
        subjectType: 'campaign_revision',
        subjectId: input.revisionId,
        requestId: input.actor.requestId,
        after: result,
      })
    })
  )

  return result
}

export async function autoPublishRevisionIdempotent(
  sql: AdminSql,
  input: {
    idempotencyKey: string
    route: string
    requestBody: unknown
    revisionId: string
    actor: ReviewActor
    maxTasks?: number
  }
): Promise<{ status: number; body: AutoPublishRevisionResult }> {
  const requestHash = Buffer.from(
    sha256Hex(input.route + '\n' + canonicalJson(input.requestBody)),
    'hex'
  )
  const requestHashHex = requestHash.toString('hex')

  const prior = await findIngestRequest(sql, {
    clientId: CLIENT_ID_PIPELINE,
    idempotencyKey: input.idempotencyKey,
  })
  if (prior !== null) {
    if (!digestsEqual(prior.requestHashHex, requestHashHex)) {
      throw new IdempotencyConflictError(input.idempotencyKey)
    }
    return {
      status: prior.responseStatus,
      body: prior.responseBody as AutoPublishRevisionResult,
    }
  }

  const body = await autoPublishRevision(sql, {
    revisionId: input.revisionId,
    actor: input.actor,
    actorKind: 'system',
    maxTasks: input.maxTasks,
  })

  try {
    await sql.begin(async (tx) => {
      await insertIngestRequest(tx, {
        clientId: CLIENT_ID_PIPELINE,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        route: input.route,
        body: input.requestBody,
        responseStatus: 200,
        responseBody: body,
        runId: null,
      })
    })
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      const stored = await findIngestRequest(sql, {
        clientId: CLIENT_ID_PIPELINE,
        idempotencyKey: input.idempotencyKey,
      })
      if (stored !== null) {
        if (!digestsEqual(stored.requestHashHex, requestHashHex)) {
          throw new IdempotencyConflictError(input.idempotencyKey)
        }
        return {
          status: stored.responseStatus,
          body: stored.responseBody as AutoPublishRevisionResult,
        }
      }
    }
    throw error
  }

  return { status: 200, body }
}

export async function listLiveOffersAdmin(
  sql: AdminSql,
  input: {
    status?: 'live' | 'hidden'
    q?: string
    storeSourceId?: string
    hasOpenReports?: boolean
    page?: number
    limit?: number
  }
): Promise<{ items: AdminLiveOfferRow[]; total: number; page: number; limit: number }> {
  return listLiveOffersForAdmin(sql, input)
}

export interface EditLiveOfferInput {
  prices?: PriceEditInput[]
  validFrom?: string
  validUntilInclusive?: string
  pwpMinSpendIdr?: number | null
  promoLabels?: string[]
  paymentOrChannelCondition?: string | null
  regionalNote?: string | null
  memberRequired?: boolean
  originalPrice?: { amountIdr: number; referenceBasis?: ReferenceBasis } | null
}

/**
 * Post-publish live offer edit: atomically creates offer_seq + 1 with updated
 * values, supersedes the previous accepted version, accepts the new version,
 * and commits a 1-item publication batch swapping the live pointer.
 */
export async function editLiveOfferAdmin(
  sql: AdminSql,
  input: {
    offerId: string
    actor: ReviewActor
    body: EditLiveOfferInput
  }
): Promise<{
  offerId: string
  previousOfferVersionId: string
  offerVersionId: string
  offerSeq: number
  batchId: string
}> {
  const { body } = input
  let previousOfferVersionId = ''
  let newOfferVersionId = ''
  let newSeq = 0
  let batchId = ''

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const livePtr = await getLiveOfferPointer(tx2, input.offerId)
      if (livePtr === null) {
        throw new OfferNotFoundError(input.offerId)
      }
      const locked = await lockOfferVersion(tx2, livePtr.offerVersionId)
      if (locked === null || locked.state !== 'accepted') {
        throw new OfferVersionConflictError(livePtr.offerVersionId, locked?.version ?? 0)
      }
      previousOfferVersionId = livePtr.offerVersionId
      const current = await findOfferVersionDetail(tx2, livePtr.offerVersionId)
      if (current === null) {
        throw new OfferNotFoundError(input.offerId)
      }
      assertMultiBuyReachable(
        current.multiBuyQuantity,
        current.quantityLimit,
        `offer ${input.offerId}`
      )

      const nextPrices: PriceEditInput[] =
        body.prices !== undefined
          ? body.prices
          : current.prices.map((p) => ({
              basis: p.basis,
              amountIdr: p.amount,
              perUnitBasis: p.perUnitBasis,
            }))
      if (nextPrices.length === 0) {
        throw new InvalidAdminInputError('prices must contain at least one price')
      }

      const hasDateEdit = body.validFrom !== undefined || body.validUntilInclusive !== undefined
      const nextValidDuring = hasDateEdit
        ? resolveValidDuringForEdit(
            body.validFrom,
            body.validUntilInclusive,
            current.validFrom,
            current.validUntilInclusive
          )
        : current.validFrom && current.validUntilInclusive
          ? { lower: current.validFrom, upper: addOneDayIso(current.validUntilInclusive) }
          : null

      if (nextValidDuring === null) {
        throw new InvalidAdminInputError('validFrom and validUntilInclusive are required')
      }

      const nextReferenceBasis =
        body.originalPrice !== undefined
          ? body.originalPrice === null
            ? null
            : (body.originalPrice.referenceBasis ?? 'printed_original')
          : current.referenceBasis
      const nextReferenceAmount =
        body.originalPrice !== undefined
          ? body.originalPrice === null
            ? null
            : body.originalPrice.amountIdr
          : current.referenceAmount
      const nextPwpMinSpendIdr =
        body.pwpMinSpendIdr !== undefined ? body.pwpMinSpendIdr : current.pwpMinSpendIdr

      newSeq = await nextOfferSeq(tx2, input.offerId)
      newOfferVersionId = newId()

      await insertOfferVersion(tx2, {
        id: newOfferVersionId,
        offerId: input.offerId,
        offerSeq: newSeq,
        campaignRevisionId: current.campaignRevisionId,
        productId: current.productId,
        validDuring: nextValidDuring,
        memberRequired:
          body.memberRequired !== undefined ? body.memberRequired : current.memberRequired,
        multiBuyQuantity: current.multiBuyQuantity,
        multiBuyTotal: current.multiBuyTotal,
        quantityLimit: current.quantityLimit,
        referenceBasis: nextReferenceBasis,
        referenceAmount: nextReferenceAmount,
        promoLabels: body.promoLabels !== undefined ? body.promoLabels : current.promoLabels,
        multiBuy: current.multiBuy,
        paymentOrChannelCondition:
          body.paymentOrChannelCondition !== undefined
            ? body.paymentOrChannelCondition
            : current.paymentOrChannelCondition,
        regionalNote: body.regionalNote !== undefined ? body.regionalNote : current.regionalNote,
        quantityLimitDetail: current.quantityLimitDetail,
        pwpMinSpendIdr: nextPwpMinSpendIdr,
      })

      const seenBases = new Set<PriceBasis>()
      for (const p of nextPrices) {
        if (seenBases.has(p.basis)) continue
        seenBases.add(p.basis)
        await insertOfferVersionPrice(tx2, {
          offerVersionId: newOfferVersionId,
          basis: p.basis,
          amount: p.amountIdr,
          perUnitBasis: p.perUnitBasis ?? null,
        })
      }
      for (const rId of current.regionIds) {
        await insertOfferVersionRegion(tx2, {
          offerVersionId: newOfferVersionId,
          retailerRegionId: rId,
        })
      }
      for (const sha of current.evidenceSha256s) {
        await insertOfferVersionEvidence(tx2, {
          offerVersionId: newOfferVersionId,
          sha256: sha,
        })
      }

      await submitOfferVersionForReview(tx2, {
        offerVersionId: newOfferVersionId,
        expectedVersion: 1,
      })

      // Supersede prior accepted version BEFORE accepting offer_seq + 1 to satisfy
      // unique partial index offer_versions_one_accepted and offer_versions_guard().
      const superseded = await supersedeOfferVersionTx(tx2, {
        offerVersionId: previousOfferVersionId,
        decidedAt: new Date(),
      })
      if (!superseded) {
        throw new OfferVersionConflictError(previousOfferVersionId, locked.version)
      }

      await acceptOfferVersion(tx2, {
        offerVersionId: newOfferVersionId,
        decidedBy: input.actor.userId,
      })

      const newBatchId = newId()
      const manifest: PublicationItem[] = [
        { offerId: input.offerId, offerVersionId: newOfferVersionId, action: 'publish' },
      ]
      const { manifestHashHex } = await insertPublicationBatch(tx2, {
        id: newBatchId,
        manifest,
      })
      const approved = await approvePublicationBatchTx(tx2, {
        batchId: newBatchId,
        approvedBy: input.actor.userId,
        expectedVersion: 1,
      })
      if (!approved) {
        throw new BatchVersionConflictError(newBatchId, 1)
      }
      const committed = await commitPublicationBatchTx(tx2, {
        batchId: newBatchId,
        expectedManifestHashHex: manifestHashHex,
      })
      batchId = committed.batchId

      await insertAuditEvent(tx2, {
        action: 'offer.live_edited',
        subjectType: 'offer',
        subjectId: input.offerId,
        requestId: input.actor.requestId,
        before: { offerVersionId: previousOfferVersionId, offerSeq: current.offerSeq },
        after: { offerVersionId: newOfferVersionId, offerSeq: newSeq, batchId },
      })
    })
  )

  return {
    offerId: input.offerId,
    previousOfferVersionId,
    offerVersionId: newOfferVersionId,
    offerSeq: newSeq,
    batchId,
  }
}

/**
 * Post-publish live offer hide: atomically commits a 1-item withdraw
 * publication batch via commitPublicationBatchTx and records an audit event.
 */
export async function hideLiveOfferAdmin(
  sql: AdminSql,
  input: { offerId: string; actor: ReviewActor; notes?: string }
): Promise<{ offerId: string; batchId: string; withdrawn: true }> {
  let batchId = ''
  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const newBatchId = newId()
      const manifest: PublicationItem[] = [
        { offerId: input.offerId, offerVersionId: null, action: 'withdraw' },
      ]
      const { manifestHashHex } = await insertPublicationBatch(tx2, {
        id: newBatchId,
        manifest,
      })
      const approved = await approvePublicationBatchTx(tx2, {
        batchId: newBatchId,
        approvedBy: input.actor.userId,
        expectedVersion: 1,
      })
      if (!approved) {
        throw new BatchVersionConflictError(newBatchId, 1)
      }
      const committed = await commitPublicationBatchTx(tx2, {
        batchId: newBatchId,
        expectedManifestHashHex: manifestHashHex,
      })
      batchId = committed.batchId

      await insertAuditEvent(tx2, {
        action: 'offer.live_hidden',
        subjectType: 'offer',
        subjectId: input.offerId,
        requestId: input.actor.requestId,
        after: { batchId, notes: input.notes ?? null },
      })
    })
  )

  return { offerId: input.offerId, batchId, withdrawn: true }
}

/**
 * Post-publish live offer restore: verifies the offer has a withdrawn pointer
 * pointing at an accepted offer_version, atomically commits a 1-item publish
 * publication batch via commitPublicationBatchTx (clearing withdrawn_at via
 * upsertPublishedPointer), and records an audit event.
 */
export async function restoreLiveOfferAdmin(
  sql: AdminSql,
  input: { offerId: string; actor: ReviewActor; notes?: string }
): Promise<{ offerId: string; offerVersionId: string; batchId: string; restored: true }> {
  let offerVersionId = ''
  let batchId = ''
  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const pointer = await lockOfferPublicationPointerForUpdate(tx2, input.offerId)
      if (pointer === null || pointer.withdrawnAt === null) {
        throw new NothingToRestoreError(input.offerId)
      }
      if (pointer.offerVersionState !== 'accepted') {
        throw new VersionNotAcceptableError(
          input.offerId,
          `version ${pointer.offerVersionId} is ${pointer.offerVersionState}, not accepted`
        )
      }
      offerVersionId = pointer.offerVersionId

      const newBatchId = newId()
      const manifest: PublicationItem[] = [
        { offerId: input.offerId, offerVersionId, action: 'publish' },
      ]
      const { manifestHashHex } = await insertPublicationBatch(tx2, {
        id: newBatchId,
        manifest,
      })
      const approved = await approvePublicationBatchTx(tx2, {
        batchId: newBatchId,
        approvedBy: input.actor.userId,
        expectedVersion: 1,
      })
      if (!approved) {
        throw new BatchVersionConflictError(newBatchId, 1)
      }
      const committed = await commitPublicationBatchTx(tx2, {
        batchId: newBatchId,
        expectedManifestHashHex: manifestHashHex,
      })
      batchId = committed.batchId

      await insertAuditEvent(tx2, {
        action: 'offer.live_restored',
        subjectType: 'offer',
        subjectId: input.offerId,
        requestId: input.actor.requestId,
        after: { offerVersionId, batchId, notes: input.notes ?? null },
      })
    })
  )

  return { offerId: input.offerId, offerVersionId, batchId, restored: true }
}

// ---------------------------------------------------------------------------
// Held Tiles Rescue List, Interactive Brochure Map & Rescue-Publish (#964)
// Preserves W5 source_tiles_complete_freeze: never inserts/updates source_tiles.
// ---------------------------------------------------------------------------

export async function listHeldTilesAdmin(
  sql: AdminSql,
  input: {
    revisionId: string
    reason?: string
    q?: string
    pageNo?: number
    limit?: number
    offset?: number
    publicEvidenceBaseUrl?: string | null
  }
): Promise<AdminHeldTilesResult> {
  const result = await listHeldTilesForRevision(sql, input)
  if (result === null) {
    throw new CampaignRevisionNotFoundError(input.revisionId)
  }
  return result
}

export async function listRevisionPagesAdmin(
  sql: AdminSql,
  input: {
    revisionId: string
    publicEvidenceBaseUrl?: string | null
  }
): Promise<AdminRevisionPagesResult> {
  const result = await listRevisionPagesWithCounts(sql, input)
  if (result === null) {
    throw new CampaignRevisionNotFoundError(input.revisionId)
  }
  return result
}

export async function getRevisionPageTilesAdmin(
  sql: AdminSql,
  input: {
    revisionId: string
    pageNo: number
    publicEvidenceBaseUrl?: string | null
  }
): Promise<AdminRevisionPageTilesResult> {
  const result = await getRevisionPageTiles(sql, input)
  if (result === null) {
    const rev = await getCampaignRevision(sql, input.revisionId)
    if (rev === null) {
      throw new CampaignRevisionNotFoundError(input.revisionId)
    }
    throw new CampaignPageNotFoundError(input.revisionId, input.pageNo)
  }
  return result
}

export interface RescueProductInput {
  name: string
  brand?: string | null
  sizeValue?: number | null
  sizeUnit?: CanonicalSizeUnit | null
  sizeLabel?: string | null
  packCount?: number
  packLabel?: string | null
  form?: string | null
  variant?: string | null
  categorySlug?: string | null
}

export interface RescueOfferFieldsInput {
  prices: PriceEditInput[]
  validFrom: string
  validUntilInclusive: string
  memberRequired?: boolean
  originalPrice?: { amountIdr: number; referenceBasis?: ReferenceBasis } | null
  pwpMinSpendIdr?: number | null
  promoLabels?: string[]
  paymentOrChannelCondition?: string | null
  regionalNote?: string | null
}

export interface RescuePublishTileInput extends RescueOfferFieldsInput {
  productId?: string
  product?: RescueProductInput
  selectedImageCandidateId?: string | null
}

export interface RescueSplitPublishLineInput extends RescueOfferFieldsInput {
  productId?: string
  name: string
  brand?: string | null
  sizeValue?: number | null
  sizeUnit?: CanonicalSizeUnit | null
  sizeLabel?: string | null
  packCount?: number
  packLabel?: string | null
  form?: string | null
  variant?: string | null
  categorySlug?: string | null
}

function validateRescueOfferFields(
  input: RescueOfferFieldsInput,
  labelPrefix = ''
): {
  validDuring: { lower: string; upper: string }
  memberRequired: boolean
  referenceBasis: ReferenceBasis | null
  referenceAmount: number | null
  pwpMinSpendIdr: number | null
  promoLabels: string[]
  paymentOrChannelCondition: string | null
  regionalNote: string | null
} {
  const prefix = labelPrefix ? `${labelPrefix}: ` : ''
  if (!Array.isArray(input.prices) || input.prices.length === 0) {
    throw new InvalidAdminInputError(`${prefix}prices must contain at least one price`)
  }
  for (const p of input.prices) {
    if (!isValidIdrAmount(p.amountIdr)) {
      throw new InvalidAdminInputError(
        `${prefix}price amountIdr (${p.amountIdr}) must be an integer between 100 and 50000000`
      )
    }
  }
  if (input.originalPrice !== undefined && input.originalPrice !== null) {
    if (!isValidIdrAmount(input.originalPrice.amountIdr)) {
      throw new InvalidAdminInputError(
        `${prefix}originalPrice.amountIdr (${input.originalPrice.amountIdr}) must be an integer between 100 and 50000000`
      )
    }
  }
  if (input.pwpMinSpendIdr !== undefined && input.pwpMinSpendIdr !== null) {
    if (
      !Number.isInteger(input.pwpMinSpendIdr) ||
      input.pwpMinSpendIdr < 0 ||
      input.pwpMinSpendIdr > 100_000_000
    ) {
      throw new InvalidAdminInputError(
        `${prefix}pwpMinSpendIdr must be an integer between 0 and 100000000`
      )
    }
  }
  const validDuring = resolveValidDuringForEdit(
    input.validFrom,
    input.validUntilInclusive,
    null,
    null
  )
  if (validDuring === null) {
    throw new InvalidAdminInputError(`${prefix}validFrom and validUntilInclusive are required`)
  }
  const hasShelf = input.prices.some((p) => p.basis === 'shelf')
  const hasMember = input.prices.some((p) => p.basis === 'member')
  return {
    validDuring,
    memberRequired: input.memberRequired ?? (hasMember && !hasShelf),
    referenceBasis: input.originalPrice
      ? (input.originalPrice.referenceBasis ?? 'printed_original')
      : null,
    referenceAmount: input.originalPrice ? input.originalPrice.amountIdr : null,
    pwpMinSpendIdr: input.pwpMinSpendIdr ?? null,
    promoLabels: input.promoLabels ?? [],
    paymentOrChannelCondition: input.paymentOrChannelCondition ?? null,
    regionalNote: input.regionalNote ?? null,
  }
}

async function resolveOrCreateApprovedProductTx(
  tx2: AdminTx,
  input: {
    productId?: string
    product?: RescueProductInput
    selectedImageCandidateId?: string | null
    extractionItemId: string | null
    cloneImageForProduct: boolean
    actor: ReviewActor
    labelPrefix?: string
  }
): Promise<string> {
  const prefix = input.labelPrefix ? `${input.labelPrefix}: ` : ''
  if (input.productId !== undefined) {
    const lockedProd = await lockProductForUpdate(tx2, input.productId)
    if (lockedProd === null) {
      throw new ProductNotFoundError(input.productId)
    }
    if (lockedProd.mergedIntoProductId !== null) {
      throw new ProductAlreadyMergedError(input.productId, lockedProd.mergedIntoProductId)
    }
    if (lockedProd.approvedAt === null) {
      throw new InvalidAdminInputError(
        `${prefix}product ${input.productId} is not approved and cannot be attached`
      )
    }
    return input.productId
  }

  if (!input.product) {
    throw new InvalidAdminInputError(`${prefix}either productId or product is required`)
  }
  const cleanName = input.product.name.trim()
  if (!cleanName) {
    throw new InvalidAdminInputError(`${prefix}product.name must not be empty`)
  }
  const hasSizeValue = input.product.sizeValue !== undefined && input.product.sizeValue !== null
  const hasSizeUnit = input.product.sizeUnit !== undefined && input.product.sizeUnit !== null
  if (hasSizeValue !== hasSizeUnit) {
    throw new InvalidAdminInputError(
      `${prefix}sizeValue and sizeUnit must be both null or both non-null`
    )
  }

  const cleanBrand = input.product.brand?.trim() || null
  const normName = normalizeName(cleanName)
  const normBrand = normalizeBrand(cleanBrand)
  const sizeTuple = parseSizeTuple(
    {
      raw: input.product.sizeLabel ?? null,
      value: input.product.sizeValue ?? null,
      unit: input.product.sizeUnit ?? null,
      packCount: input.product.packCount ?? 1,
    },
    cleanName
  )
  const finalSizeValue = input.product.sizeValue ?? sizeTuple?.sizeValue ?? null
  const finalSizeUnit = input.product.sizeUnit ?? sizeTuple?.sizeUnit ?? null
  const finalPackCount = input.product.packCount ?? sizeTuple?.packCount ?? 1
  const finalSizeLabel =
    input.product.sizeLabel?.trim() ||
    formatCanonicalSizeLabel(finalSizeValue, finalSizeUnit, finalPackCount)
  const finalForm = input.product.form?.trim() || null
  const finalVariant = input.product.variant?.trim() || null

  const newProductId = newId()
  await insertProduct(tx2, {
    id: newProductId,
    name: cleanName,
    brand: cleanBrand,
    normalizedName: normName,
    normalizedBrand: normBrand,
    sizeLabel: finalSizeLabel,
    sizeValue: finalSizeValue,
    sizeUnit: finalSizeUnit,
    packCount: finalPackCount,
    packLabel: input.product.packLabel?.trim() || null,
    form: finalForm,
    variant: finalVariant,
    categorySlug: null,
    approvedBy: input.actor.userId,
    approvedAt: new Date(),
  })

  if (input.selectedImageCandidateId) {
    await selectProductImageCandidateTx(tx2, {
      candidateId: input.selectedImageCandidateId,
      productId: newProductId,
      expectedExtractionItemId: input.extractionItemId ?? undefined,
      cloneForProduct: input.cloneImageForProduct,
      actor: input.actor,
    })
  }

  const cleanCategorySlug = input.product.categorySlug?.trim() || null
  if (cleanCategorySlug) {
    await setCategoryDecisionTx(tx2, {
      productId: newProductId,
      categorySlug: cleanCategorySlug,
      actor: input.actor,
      extractionItemId: input.extractionItemId,
    })
  }

  return newProductId
}

async function resolveTilePublishContextTx(
  tx2: AdminTx,
  sourceTileId: string
): Promise<{
  tile: NonNullable<Awaited<ReturnType<typeof findSourceTileById>>>
  revCtx: NonNullable<Awaited<ReturnType<typeof findCampaignRevisionContext>>>
  latestOffer: OfferVersionDetail | null
  defaultRegions: string[]
  defaultEvidence: string[]
  extractionItemId: string | null
}> {
  const tile = await findSourceTileById(tx2, sourceTileId)
  if (tile === null) {
    throw new SourceTileNotFoundError(sourceTileId)
  }
  const revCtx = await findCampaignRevisionContext(tx2, tile.campaignRevisionId)
  if (revCtx === null) {
    throw new CampaignRevisionNotFoundError(tile.campaignRevisionId)
  }
  if (revCtx.coverageState !== 'complete') {
    throw new AutoPublishPreconditionError(
      `campaign revision ${revCtx.campaignRevisionId} is ${revCtx.coverageState}, not complete; rescue-publish requires a complete revision`
    )
  }
  if (revCtx.publicVisibility !== 'public') {
    throw new AutoPublishPreconditionError(
      `store source ${revCtx.storeName} (${revCtx.storeCode}) is hidden; set visibility to public before publishing`
    )
  }
  if (revCtx.runMode === 'disabled' || revCtx.runMode === 'suspended') {
    throw new AutoPublishPreconditionError(
      `store source ${revCtx.storeName} (${revCtx.storeCode}) is ${revCtx.runMode}, which publishes nothing`
    )
  }
  if (await hasLiveOfferForTile(tx2, sourceTileId)) {
    throw new AutoPublishPreconditionError(
      `source tile ${sourceTileId} already has a live published offer; edit or hide the live offer instead`
    )
  }

  const [latestOffer, pageRow, extractionItem] = await Promise.all([
    findLatestOfferVersionForTile(tx2, sourceTileId),
    findBrochurePageById(tx2, tile.pageId),
    findExtractionItemByPageAndTile(tx2, {
      campaignPageId: tile.pageId,
      tileNo: tile.tileNo,
    }),
  ])

  const defaultRegions =
    latestOffer && latestOffer.regionIds.length > 0
      ? latestOffer.regionIds
      : revCtx.defaultRegionId !== null
        ? [revCtx.defaultRegionId]
        : []
  const evidenceSet = new Set<string>(latestOffer?.evidenceSha256s ?? [])
  if (pageRow?.sha256Hex) evidenceSet.add(pageRow.sha256Hex)
  const defaultEvidence = [...evidenceSet]

  if (defaultRegions.length === 0) {
    throw new InvalidAdminInputError(
      `source tile ${sourceTileId} has no target region; configure a store source region before publishing`
    )
  }
  if (defaultEvidence.length === 0) {
    throw new InvalidAdminInputError(
      `source tile ${sourceTileId} has no brochure page evidence asset`
    )
  }

  return {
    tile,
    revCtx,
    latestOffer,
    defaultRegions,
    defaultEvidence,
    extractionItemId: extractionItem?.id ?? null,
  }
}

export async function rescuePublishTileAdmin(
  sql: AdminSql,
  input: {
    sourceTileId: string
    actor: ReviewActor
    body: RescuePublishTileInput
  }
): Promise<{
  offerId: string
  offerVersionId: string
  productId: string
  batchId: string
}> {
  const { body } = input
  if (body.productId !== undefined && body.product !== undefined) {
    throw new InvalidAdminInputError('provide either productId or product, not both')
  }
  const fields = validateRescueOfferFields(body)

  let offerId = ''
  let offerVersionId = ''
  let productId = ''
  let batchId = ''

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      await lockTileForRescue(tx2, input.sourceTileId)
      const ctx = await resolveTilePublishContextTx(tx2, input.sourceTileId)

      productId = await resolveOrCreateApprovedProductTx(tx2, {
        productId: body.productId,
        product: body.product,
        selectedImageCandidateId: body.selectedImageCandidateId,
        extractionItemId: ctx.extractionItemId,
        cloneImageForProduct: false,
        actor: input.actor,
      })

      const existingOffer = await findOfferByTileAndLine(tx2, {
        sourceTileId: input.sourceTileId,
        sourceLine: 1,
      })
      if (existingOffer !== null) {
        offerId = existingOffer.id
      } else {
        offerId = newId()
        await insertOffer(tx2, {
          id: offerId,
          sourceTileId: input.sourceTileId,
          sourceLine: 1,
        })
      }

      const offerSeq = await nextOfferSeq(tx2, offerId)
      offerVersionId = newId()
      await insertOfferVersion(tx2, {
        id: offerVersionId,
        offerId,
        offerSeq,
        campaignRevisionId: ctx.tile.campaignRevisionId,
        productId,
        validDuring: fields.validDuring,
        memberRequired: fields.memberRequired,
        referenceBasis: fields.referenceBasis,
        referenceAmount: fields.referenceAmount,
        promoLabels: fields.promoLabels,
        paymentOrChannelCondition: fields.paymentOrChannelCondition,
        regionalNote: fields.regionalNote,
        pwpMinSpendIdr: fields.pwpMinSpendIdr,
      })

      const seenBases = new Set<PriceBasis>()
      for (const p of body.prices) {
        if (seenBases.has(p.basis)) continue
        seenBases.add(p.basis)
        await insertOfferVersionPrice(tx2, {
          offerVersionId,
          basis: p.basis,
          amount: p.amountIdr,
          perUnitBasis: p.perUnitBasis ?? null,
        })
      }
      for (const rId of ctx.defaultRegions) {
        await insertOfferVersionRegion(tx2, { offerVersionId, retailerRegionId: rId })
      }
      for (const sha of ctx.defaultEvidence) {
        await insertOfferVersionEvidence(tx2, { offerVersionId, sha256: sha })
      }

      await submitOfferVersionForReview(tx2, {
        offerVersionId,
        expectedVersion: 1,
      })

      const priorAccepted = await findAcceptedVersion(tx2, offerId)
      if (priorAccepted !== null) {
        const lockedPrior = await lockOfferVersion(tx2, priorAccepted.id)
        if (lockedPrior !== null && lockedPrior.state === 'accepted') {
          const superseded = await supersedeOfferVersionTx(tx2, {
            offerVersionId: priorAccepted.id,
            decidedAt: new Date(),
          })
          if (!superseded) {
            throw new OfferVersionConflictError(priorAccepted.id, lockedPrior.version)
          }
        }
      }

      await acceptOfferVersion(tx2, {
        offerVersionId,
        decidedBy: input.actor.userId,
      })

      const newBatchId = newId()
      const manifest: PublicationItem[] = [{ offerId, offerVersionId, action: 'publish' }]
      const { manifestHashHex } = await insertPublicationBatch(tx2, {
        id: newBatchId,
        manifest,
      })
      const approved = await approvePublicationBatchTx(tx2, {
        batchId: newBatchId,
        approvedBy: input.actor.userId,
        expectedVersion: 1,
      })
      if (!approved) {
        throw new BatchVersionConflictError(newBatchId, 1)
      }
      const committed = await commitPublicationBatchTx(tx2, {
        batchId: newBatchId,
        expectedManifestHashHex: manifestHashHex,
      })
      batchId = committed.batchId

      await insertAuditEvent(tx2, {
        action: 'admin.rescue_held_tile_publish',
        subjectType: 'source_tile',
        subjectId: input.sourceTileId,
        requestId: input.actor.requestId,
        after: {
          campaignRevisionId: ctx.tile.campaignRevisionId,
          offerId,
          offerVersionId,
          offerSeq,
          productId,
          batchId,
          priorAcceptedOfferVersionId: priorAccepted?.id ?? null,
        },
      })
    })
  )

  return { offerId, offerVersionId, productId, batchId }
}

export async function rescueSplitPublishTileAdmin(
  sql: AdminSql,
  input: {
    sourceTileId: string
    actor: ReviewActor
    lines: RescueSplitPublishLineInput[]
  }
): Promise<{
  batchId: string
  published: Array<{ offerId: string; offerVersionId: string; productId: string }>
}> {
  if (!Array.isArray(input.lines) || input.lines.length < 2 || input.lines.length > 20) {
    throw new InvalidAdminInputError('rescue-split-publish requires between 2 and 20 lines')
  }
  const validatedLines = input.lines.map((line, idx) => ({
    line,
    fields: validateRescueOfferFields(line, `line ${idx + 1}`),
  }))

  let batchId = ''
  const published: Array<{ offerId: string; offerVersionId: string; productId: string }> = []

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      await lockTileForRescue(tx2, input.sourceTileId)
      const ctx = await resolveTilePublishContextTx(tx2, input.sourceTileId)

      let lineCursor = await nextSourceLine(tx2, input.sourceTileId)
      const manifest: PublicationItem[] = []

      for (let i = 0; i < validatedLines.length; i++) {
        const { line, fields } = validatedLines[i]!
        const productId = await resolveOrCreateApprovedProductTx(tx2, {
          productId: line.productId,
          product:
            line.productId === undefined
              ? {
                  name: line.name,
                  brand: line.brand,
                  sizeValue: line.sizeValue,
                  sizeUnit: line.sizeUnit,
                  sizeLabel: line.sizeLabel,
                  packCount: line.packCount,
                  packLabel: line.packLabel,
                  form: line.form,
                  variant: line.variant,
                  categorySlug: line.categorySlug,
                }
              : undefined,
          extractionItemId: ctx.extractionItemId,
          cloneImageForProduct: false,
          actor: input.actor,
          labelPrefix: `line ${i + 1}`,
        })

        const offerId = newId()
        const offerVersionId = newId()
        await insertOffer(tx2, {
          id: offerId,
          sourceTileId: input.sourceTileId,
          sourceLine: lineCursor++,
        })
        await insertOfferVersion(tx2, {
          id: offerVersionId,
          offerId,
          offerSeq: 1,
          campaignRevisionId: ctx.tile.campaignRevisionId,
          productId,
          validDuring: fields.validDuring,
          memberRequired: fields.memberRequired,
          referenceBasis: fields.referenceBasis,
          referenceAmount: fields.referenceAmount,
          promoLabels: fields.promoLabels,
          paymentOrChannelCondition: fields.paymentOrChannelCondition,
          regionalNote: fields.regionalNote,
          pwpMinSpendIdr: fields.pwpMinSpendIdr,
        })

        const seenBases = new Set<PriceBasis>()
        for (const p of line.prices) {
          if (seenBases.has(p.basis)) continue
          seenBases.add(p.basis)
          await insertOfferVersionPrice(tx2, {
            offerVersionId,
            basis: p.basis,
            amount: p.amountIdr,
            perUnitBasis: p.perUnitBasis ?? null,
          })
        }
        for (const rId of ctx.defaultRegions) {
          await insertOfferVersionRegion(tx2, { offerVersionId, retailerRegionId: rId })
        }
        for (const sha of ctx.defaultEvidence) {
          await insertOfferVersionEvidence(tx2, { offerVersionId, sha256: sha })
        }

        await submitOfferVersionForReview(tx2, {
          offerVersionId,
          expectedVersion: 1,
        })
        await acceptOfferVersion(tx2, {
          offerVersionId,
          decidedBy: input.actor.userId,
        })

        published.push({ offerId, offerVersionId, productId })
        manifest.push({ offerId, offerVersionId, action: 'publish' })
      }

      const newBatchId = newId()
      const { manifestHashHex } = await insertPublicationBatch(tx2, {
        id: newBatchId,
        manifest,
      })
      const approved = await approvePublicationBatchTx(tx2, {
        batchId: newBatchId,
        approvedBy: input.actor.userId,
        expectedVersion: 1,
      })
      if (!approved) {
        throw new BatchVersionConflictError(newBatchId, 1)
      }
      const committed = await commitPublicationBatchTx(tx2, {
        batchId: newBatchId,
        expectedManifestHashHex: manifestHashHex,
      })
      batchId = committed.batchId

      await insertAuditEvent(tx2, {
        action: 'admin.rescue_held_tile_split_publish',
        subjectType: 'source_tile',
        subjectId: input.sourceTileId,
        requestId: input.actor.requestId,
        after: {
          campaignRevisionId: ctx.tile.campaignRevisionId,
          batchId,
          published,
        },
      })
    })
  )

  return { batchId, published }
}

// --- Non-Promo OCR Flags (Phase 9, P9-4b, #1184) ---

export async function listAdminNonPromoFlags(
  sql: AdminSql,
  input: {
    status?: NonPromoFlagStatus | 'all'
    storeCode?: string
    limit?: number
  }
): Promise<{ items: AdminNonPromoOcrFlagRow[]; openCount: number }> {
  return listNonPromoOcrFlags(sql, input)
}

export async function createAdminNonPromoFlag(
  sql: AdminSql,
  input: {
    campaignRevisionId: string
    pageId?: string | null
    sourceTileId?: string | null
    notes?: string | null
    actor: ReviewActor
  }
): Promise<{ flag: AdminNonPromoOcrFlagRow; created: boolean }> {
  let result!: { flag: AdminNonPromoOcrFlagRow; created: boolean }

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const meta = await findRevisionMetaForNonPromoFlag(tx2, input.campaignRevisionId)
      if (meta === null) {
        throw new CampaignRevisionNotFoundError(input.campaignRevisionId)
      }

      const sourceTileId = input.sourceTileId ?? null
      let pageId = input.pageId ?? null

      if (sourceTileId !== null) {
        const tileMeta = await findSourceTileMetaForNonPromoFlag(tx2, sourceTileId)
        if (tileMeta === null || tileMeta.campaignRevisionId !== input.campaignRevisionId) {
          throw new InvalidAdminInputError(
            `sourceTileId ${sourceTileId} does not belong to campaignRevisionId ${input.campaignRevisionId}`
          )
        }
        if (pageId !== null && tileMeta.pageId !== pageId) {
          throw new InvalidAdminInputError(
            `sourceTileId ${sourceTileId} does not belong to pageId ${pageId}`
          )
        }
        pageId = tileMeta.pageId
      } else if (pageId !== null) {
        const belongs = await campaignPageBelongsToRevision(tx2, {
          campaignRevisionId: input.campaignRevisionId,
          pageId,
        })
        if (!belongs) {
          throw new InvalidAdminInputError(
            `pageId ${pageId} does not belong to campaignRevisionId ${input.campaignRevisionId}`
          )
        }
      }

      const manifestMeta = extractNonPromoManifestFields(meta.manifest, meta.sourceCampaignRef)
      const costSummary = await queryRevisionCostSummary(tx2, input.campaignRevisionId)
      const flagId = newId()
      const inserted = await insertNonPromoOcrFlag(
        tx2,
        {
          id: flagId,
          storeSourceId: meta.storeSourceId,
          campaignRevisionId: input.campaignRevisionId,
          pageId,
          sourceTileId,
          sourceCampaignRef: meta.sourceCampaignRef,
          shortCode: manifestMeta.shortCode,
          permalink: manifestMeta.permalink,
          caption: manifestMeta.caption,
          matchedSignals: manifestMeta.matchedSignals,
          detectionSource: 'admin_flag',
          spendUsd: costSummary.totalCostUsd,
          notes: input.notes ?? null,
          flaggedBy: input.actor.userId,
        },
        { onConflictDoNothing: true }
      )

      if (inserted === null) {
        const existing = await findExistingNonPromoFlagByScope(tx2, {
          campaignRevisionId: input.campaignRevisionId,
          pageId,
          sourceTileId,
          detectionSource: 'admin_flag',
        })
        if (existing === null) {
          throw new Error('non-promo flag conflict occurred but existing row was not found')
        }
        result = { flag: existing, created: false }
        return
      }

      await insertAuditEvent(tx2, {
        action: 'review.non_promo_flagged',
        subjectType: 'non_promo_ocr_flag',
        subjectId: inserted.id,
        requestId: input.actor.requestId,
        after: {
          campaignRevisionId: inserted.campaignRevisionId,
          pageId: inserted.pageId,
          sourceTileId: inserted.sourceTileId,
          storeSourceId: inserted.storeSourceId,
          detectionSource: inserted.detectionSource,
        },
      })

      result = {
        flag: {
          ...inserted,
          storeCode: meta.storeCode,
          storeName: meta.storeName,
          campaignTitle: meta.title ?? meta.sourceCampaignRef,
        },
        created: true,
      }
    })
  )

  return result
}

export async function resolveAdminNonPromoFlag(
  sql: AdminSql,
  input: {
    flagId: string
    status: 'acknowledged' | 'filter_updated'
    notes?: string | null
    actor: ReviewActor
  }
): Promise<AdminNonPromoOcrFlagRow> {
  let updated!: AdminNonPromoOcrFlagRow

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const existing = await findNonPromoFlagById(tx2, input.flagId)
      if (existing === null) {
        throw new NonPromoFlagNotFoundError(input.flagId)
      }
      if (existing.status !== 'open') {
        throw new NonPromoFlagAlreadyResolvedError(input.flagId, existing.status)
      }
      const next = await resolveNonPromoOcrFlagTx(tx2, {
        flagId: input.flagId,
        status: input.status,
        notes: input.notes,
        resolvedBy: input.actor.userId,
      })
      if (next === null) {
        throw new NonPromoFlagAlreadyResolvedError(input.flagId, 'resolved')
      }
      await insertAuditEvent(tx2, {
        action: 'review.non_promo_resolved',
        subjectType: 'non_promo_ocr_flag',
        subjectId: input.flagId,
        requestId: input.actor.requestId,
        before: { status: existing.status, notes: existing.notes },
        after: { status: next.status, notes: next.notes },
      })
      updated = {
        ...next,
        storeCode: existing.storeCode,
        storeName: existing.storeName,
        campaignTitle: existing.campaignTitle,
      }
    })
  )

  return updated
}

export async function listAdminCategories(
  sql: AdminSql,
  taxonomyVersion = 'v0.4'
): Promise<{
  taxonomyVersion: string
  categories: Array<{ slug: string; criteria: string; displayOrder: number }>
}> {
  const rows = await listCategories(sql, taxonomyVersion)
  return {
    taxonomyVersion,
    categories: rows.map((row) => ({
      slug: row.slug,
      criteria: row.criteria,
      displayOrder: row.displayOrder,
    })),
  }
}

// --- Pipeline Health & Run Diagnostics (#1193 Slice 1) ---

export const PIPELINE_HEALTH_ANOMALY_FLAGS = [
  'no_active_campaign',
  'no_recent_revision_7d',
  'partial_capture_stuck',
  'coverage_blocked',
  'open_non_promo_flags',
  'last_scheduled_failed',
  'last_run_non_terminal',
  'run_quarantined',
] as const

export type PipelineHealthAnomalyFlag = (typeof PIPELINE_HEALTH_ANOMALY_FLAGS)[number]

export type ScheduledTickStatus =
  | 'ok'
  | 'noop'
  | 'skipped'
  | 'paused_mid_run'
  | 'error'
  | 'sentinel'
  | 'auto_publish_incomplete'
  | 'budget_aborted'

export interface ScheduledTickHealthSummary {
  id: string
  status: ScheduledTickStatus
  exitCode: number
  reason: string
  sentinelOrErrorCode: string | null
  errorMessage: string | null
  runModeObserved: SourceRunMode | null
  durationMs: number
  revisionsFound: number
  revisionsSkipped: number
  revisionsExtracted: number
  offersPublished: number
  tilesHeld: number
  nonPromoDetected: number
  spendUsd: number
  maxSpendUsd: number | null
  callsUsed: number
  pipelineReleaseRef: string
  recordedAt: string
}

export interface RevisionHealthSummary {
  revisionId: string
  campaignId: string
  sourceCampaignRef: string
  revisionNo: number
  title: string | null
  coverageState: CampaignRevisionState
  validFrom: string | null
  validUntilInclusive: string | null
  discoveredPages: number
  capturedPages: number
  extractedPages: number
  discoveredTiles: number | null
  openTaskCount: number
  heldCount: number
  liveOfferCount: number
  createdAt: string
}

export interface RunHealthSummary {
  runId: string
  commandKind: HealthRunCommandKind
  status: RunState
  pipelineReleaseRef: string
  revisionId: string | null
  quarantined: boolean
  createdAt: string
  latestEvent: {
    seq: number
    eventType: string
    recordedAt: string
    payload: Record<string, unknown>
  } | null
}

export interface PipelineHealthSourceSummary {
  id: string
  storeCode: string
  name: string
  pluginSlug: string
  retailerId: string
  retailerSlug: string
  retailerName: string
  regionId: string | null
  regionCode: string | null
  regionName: string | null
  runMode: SourceRunMode
  publicVisibility: SourceVisibility
  certificationState: CertificationState
  runnable: boolean
  version: number
}

export interface StorePipelineHealth {
  source: PipelineHealthSourceSummary
  activeCampaignCount: number
  liveOfferCount: number
  openNonPromoFlagsCount: number
  openReviewTasksCount: number
  stuckCapturingCount: number
  latestRevision: RevisionHealthSummary | null
  recentRevisions: RevisionHealthSummary[]
  latestRuns: {
    discover: RunHealthSummary | null
    extract: RunHealthSummary | null
    reprocess: RunHealthSummary | null
  }
  latestScheduledStatus: ScheduledTickHealthSummary | null
  anomalyFlags: PipelineHealthAnomalyFlag[]
}

export interface AdminPipelineHealthResponse {
  generatedAt: string
  asOfWibDate: string
  summary: {
    totalStores: number
    healthyStores: number
    storesWithAnomalies: number
    totalAnomalies: number
  }
  stores: StorePipelineHealth[]
}

export interface PipelineHealthAnomalyInput {
  source: {
    runMode: SourceRunMode
    publicVisibility: SourceVisibility
  }
  activeCampaignCount: number
  openNonPromoFlagsCount: number
  stuckCapturingCount: number
  latestRevision: {
    coverageState: CampaignRevisionState
    createdAt: Date | string
  } | null
  latestRuns: {
    discover: {
      status: string
      quarantined: boolean
      createdAt: Date | string
      latestEvent: { eventType: string; recordedAt: Date | string } | null
    } | null
    extract: {
      status: string
      quarantined: boolean
      createdAt: Date | string
      latestEvent: { eventType: string; recordedAt: Date | string } | null
    } | null
    reprocess: {
      status: string
      quarantined: boolean
      createdAt: Date | string
      latestEvent: { eventType: string; recordedAt: Date | string } | null
    } | null
  }
  latestScheduledStatus: {
    status: ScheduledTickStatus
  } | null
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000
const SIX_HOURS_MS = 6 * 60 * 60 * 1000
const TERMINAL_RUN_STATES = new Set(['published', 'succeeded', 'failed', 'cancelled'])
const LEGACY_COMPLETION_EVENTS = new Set([
  'discovery.completed',
  'extraction.completed',
  'reprocess.completed',
])
const FAILED_SCHEDULED_STATUSES = new Set<ScheduledTickStatus>([
  'error',
  'sentinel',
  'auto_publish_incomplete',
  'budget_aborted',
])
const HEALTH_RUN_KINDS: readonly HealthRunCommandKind[] = ['discover', 'extract', 'reprocess']

function toEpochMs(value: Date | string): number {
  return value instanceof Date ? value.getTime() : Date.parse(value)
}

export function evaluatePipelineHealthAnomalies(
  input: PipelineHealthAnomalyInput,
  now: Date
): PipelineHealthAnomalyFlag[] {
  const nowMs = now.getTime()
  const flags: PipelineHealthAnomalyFlag[] = []

  if (
    (input.source.publicVisibility === 'public' || input.source.runMode === 'scheduled') &&
    input.activeCampaignCount === 0
  ) {
    flags.push('no_active_campaign')
  }

  if (
    input.source.runMode === 'scheduled' &&
    (input.latestRevision === null ||
      nowMs - toEpochMs(input.latestRevision.createdAt) > SEVEN_DAYS_MS)
  ) {
    flags.push('no_recent_revision_7d')
  }

  if (input.stuckCapturingCount > 0) {
    flags.push('partial_capture_stuck')
  }

  if (
    input.latestRevision !== null &&
    (input.latestRevision.coverageState === 'coverage_failed' ||
      input.latestRevision.coverageState === 'review_required')
  ) {
    flags.push('coverage_blocked')
  }

  if (input.openNonPromoFlagsCount > 0) {
    flags.push('open_non_promo_flags')
  }

  if (
    input.latestScheduledStatus !== null &&
    FAILED_SCHEDULED_STATUSES.has(input.latestScheduledStatus.status)
  ) {
    flags.push('last_scheduled_failed')
  }

  const hasStuckNonTerminalRun = HEALTH_RUN_KINDS.some((kind) => {
    const run = input.latestRuns[kind]
    if (run === null) return false
    if (TERMINAL_RUN_STATES.has(run.status)) return false
    const lastActivityMs = toEpochMs(run.latestEvent?.recordedAt ?? run.createdAt)
    if (nowMs - lastActivityMs <= SIX_HOURS_MS) return false
    if (run.latestEvent !== null && LEGACY_COMPLETION_EVENTS.has(run.latestEvent.eventType)) {
      return false
    }
    return true
  })
  if (hasStuckNonTerminalRun) {
    flags.push('last_run_non_terminal')
  }

  const hasQuarantinedRun = HEALTH_RUN_KINDS.some(
    (kind) => input.latestRuns[kind]?.quarantined === true
  )
  if (hasQuarantinedRun) {
    flags.push('run_quarantined')
  }

  return flags
}

function serializeRunHealthSummary(row: LatestRunHealthRow): RunHealthSummary {
  return {
    runId: row.runId,
    commandKind: row.commandKind,
    status: row.status,
    pipelineReleaseRef: row.pipelineReleaseRef,
    revisionId: row.revisionId,
    quarantined: row.quarantined,
    createdAt: row.createdAt.toISOString(),
    latestEvent:
      row.latestEvent === null
        ? null
        : {
            seq: row.latestEvent.seq,
            eventType: row.latestEvent.eventType,
            recordedAt: row.latestEvent.recordedAt.toISOString(),
            payload: row.latestEvent.payload,
          },
  }
}

function serializeScheduledTickHealthSummary(
  row: LatestScheduledTickRow
): ScheduledTickHealthSummary {
  return {
    id: row.id,
    status: row.status,
    exitCode: row.exitCode,
    reason: row.reason,
    sentinelOrErrorCode: row.sentinelOrErrorCode,
    errorMessage: row.errorMessage,
    runModeObserved: row.runModeObserved,
    durationMs: row.durationMs,
    revisionsFound: row.revisionsFound,
    revisionsSkipped: row.revisionsSkipped,
    revisionsExtracted: row.revisionsExtracted,
    offersPublished: row.offersPublished,
    tilesHeld: row.tilesHeld,
    nonPromoDetected: row.nonPromoDetected,
    spendUsd: row.spendUsd,
    maxSpendUsd: row.maxSpendUsd,
    callsUsed: row.callsUsed,
    pipelineReleaseRef: row.pipelineReleaseRef,
    recordedAt: row.recordedAt.toISOString(),
  }
}

export async function getAdminPipelineHealth(
  sql: AdminSql,
  input: { storeCode?: string; now?: Date } = {}
): Promise<AdminPipelineHealthResponse> {
  const now = input.now ?? new Date()
  const asOfWibDate = currentWibDate(now)

  let targetSources: PipelineHealthSourceSummary[]
  if (input.storeCode !== undefined) {
    const found = await getStoreSourceByCode(sql, input.storeCode)
    if (found === null) {
      throw new SourceRegistryNotFoundError(input.storeCode)
    }
    targetSources = [
      {
        id: found.id,
        storeCode: found.storeCode,
        name: found.name,
        pluginSlug: found.pluginSlug,
        retailerId: found.retailerId,
        retailerSlug: found.retailerSlug,
        retailerName: found.retailerName,
        regionId: found.regionId,
        regionCode: found.regionCode,
        regionName: found.regionName,
        runMode: found.runMode,
        publicVisibility: found.publicVisibility,
        certificationState: found.certificationState,
        runnable: found.runnable,
        version: found.version,
      },
    ]
  } else {
    const all = await listSources(sql)
    targetSources = all
      .map((s) => ({
        id: s.id,
        storeCode: s.storeCode,
        name: s.name,
        pluginSlug: s.pluginSlug,
        retailerId: s.retailerId,
        retailerSlug: s.retailerSlug,
        retailerName: s.retailerName,
        regionId: s.regionId,
        regionCode: s.regionCode,
        regionName: s.regionName,
        runMode: s.runMode,
        publicVisibility: s.publicVisibility,
        certificationState: s.certificationState,
        runnable: s.runnable,
        version: s.version,
      }))
      .sort((a, b) => a.storeCode.localeCompare(b.storeCode))
  }

  const storeSourceIds = targetSources.map((s) => s.id)
  const storeCodes = targetSources.map((s) => s.storeCode)
  const stuckCutoff = new Date(now.getTime() - SIX_HOURS_MS)

  const [revHealth, latestRunRows, openFlagCounts, latestTickRows] = await Promise.all([
    listStoreRecentRevisionsForHealth(sql, { storeSourceIds, stuckCutoff }),
    listLatestRunsByStoreCodes(sql, storeCodes),
    countOpenNonPromoFlagsByStore(sql, storeSourceIds),
    listLatestScheduledTicksByStoreIds(sql, storeSourceIds),
  ])

  const allRecentRevisionIds: string[] = []
  for (const list of revHealth.recentRevisionsByStore.values()) {
    for (const rev of list) {
      allRecentRevisionIds.push(rev.revisionId)
    }
  }

  const pubHealth = await summarizeStorePublicationHealth(sql, {
    storeSourceIds,
    revisionIds: allRecentRevisionIds,
    asOfWibDate,
  })

  const runsByStore = new Map<string, StorePipelineHealth['latestRuns']>()
  for (const row of latestRunRows) {
    const bucket = runsByStore.get(row.storeCode) ?? {
      discover: null,
      extract: null,
      reprocess: null,
    }
    bucket[row.commandKind] = serializeRunHealthSummary(row)
    runsByStore.set(row.storeCode, bucket)
  }

  const latestTickByStore = new Map<string, ScheduledTickHealthSummary>()
  for (const row of latestTickRows) {
    latestTickByStore.set(row.storeSourceId, serializeScheduledTickHealthSummary(row))
  }

  let healthyStores = 0
  let totalAnomalies = 0

  const stores: StorePipelineHealth[] = targetSources.map((source) => {
    const storePub = pubHealth.byStore.get(source.id) ?? {
      activeCampaignCount: 0,
      liveOfferCount: 0,
    }
    const baseRevisions = revHealth.recentRevisionsByStore.get(source.id) ?? []
    const recentRevisions: RevisionHealthSummary[] = baseRevisions.map((rev) => {
      const revPub = pubHealth.byRevision.get(rev.revisionId) ?? {
        heldCount: 0,
        liveOfferCount: 0,
      }
      return {
        revisionId: rev.revisionId,
        campaignId: rev.campaignId,
        sourceCampaignRef: rev.sourceCampaignRef,
        revisionNo: rev.revisionNo,
        title: rev.title,
        coverageState: rev.coverageState,
        validFrom: rev.validFrom,
        validUntilInclusive: rev.validUntilInclusive,
        discoveredPages: rev.discoveredPages,
        capturedPages: rev.capturedPages,
        extractedPages: rev.extractedPages,
        discoveredTiles: rev.discoveredTiles,
        openTaskCount: rev.openTaskCount,
        heldCount: revPub.heldCount,
        liveOfferCount: revPub.liveOfferCount,
        createdAt: rev.createdAt.toISOString(),
      }
    })
    const latestRevision = recentRevisions[0] ?? null
    const latestRuns = runsByStore.get(source.storeCode) ?? {
      discover: null,
      extract: null,
      reprocess: null,
    }
    const openNonPromoFlagsCount = openFlagCounts.get(source.id) ?? 0
    const openReviewTasksCount = revHealth.openReviewTasksCountByStore.get(source.id) ?? 0
    const stuckCapturingCount = revHealth.stuckCapturingCountByStore.get(source.id) ?? 0
    const latestScheduledStatus = latestTickByStore.get(source.id) ?? null

    const anomalyFlags = evaluatePipelineHealthAnomalies(
      {
        source,
        activeCampaignCount: storePub.activeCampaignCount,
        openNonPromoFlagsCount,
        stuckCapturingCount,
        latestRevision,
        latestRuns,
        latestScheduledStatus,
      },
      now
    )
    if (anomalyFlags.length === 0) {
      healthyStores += 1
    } else {
      totalAnomalies += anomalyFlags.length
    }

    return {
      source,
      activeCampaignCount: storePub.activeCampaignCount,
      liveOfferCount: storePub.liveOfferCount,
      openNonPromoFlagsCount,
      openReviewTasksCount,
      stuckCapturingCount,
      latestRevision,
      recentRevisions,
      latestRuns,
      latestScheduledStatus,
      anomalyFlags,
    }
  })

  return {
    generatedAt: now.toISOString(),
    asOfWibDate,
    summary: {
      totalStores: stores.length,
      healthyStores,
      storesWithAnomalies: stores.length - healthyStores,
      totalAnomalies,
    },
    stores,
  }
}
