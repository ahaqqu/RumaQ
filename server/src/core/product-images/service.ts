import { newId } from '../../domain'
import { withTenant } from '../../platform/db'
import type { StoragePort } from '../../platform/storage/port'
import { insertAuditEvent } from '../audit'
import { CampaignRevisionNotFoundError, getCampaignRevision } from '../campaigns'
import { recordProviderCall, recordProviderCallWithCost, type ProviderCallStatus } from '../costs'
import { registerVerifiedAsset } from '../evidence'
import { findExtractionItemById } from '../extractions'
import { findProductById, lockProductForUpdate } from '../products'
import { findModelReleaseById } from '../releases'
import {
  closeReviewTask,
  decideReviewTask,
  findOpenReviewTask,
  insertReviewDecision,
  insertReviewTask,
  type ReviewActor,
} from '../review'
import { RunNotFoundError, RunQuarantinedError, findRun, hasQuarantine, lockRun } from '../runs'
import {
  clearProductImage,
  decideImageCandidateRow,
  findImageCandidateByTargetSha,
  insertImageCandidate,
  lockImageCandidate,
  rejectOtherPendingCandidates,
  updateProductImage,
  type BrandMatchStatus,
  type ImageSource,
  type ImageTargetType,
  type ProductImageCandidateRow,
  type ProductImageKind,
  type ProductImagesSql,
  type ProductImagesSqlOrTx,
  type ProductImagesTx,
} from './repository'

export class ImageCandidateNotFoundError extends Error {
  readonly name = 'ImageCandidateNotFoundError'

  constructor(candidateId: string) {
    super(`product image candidate ${candidateId} does not exist`)
  }
}

export class ImageCandidateAlreadyDecidedError extends Error {
  readonly name = 'ImageCandidateAlreadyDecidedError'

  constructor(candidateId: string, status: string) {
    super(`product image candidate ${candidateId} is already ${status}`)
  }
}

export class ProductNotFoundForImageError extends Error {
  readonly name = 'ProductNotFoundForImageError'

  constructor(productId: string) {
    super(`product ${productId} does not exist`)
  }
}

export class ProductMergedForImageError extends Error {
  readonly name = 'ProductMergedForImageError'

  constructor(productId: string, mergedIntoProductId: string) {
    super(`product ${productId} is already merged into ${mergedIntoProductId}`)
  }
}

export class ProductImageCandidateMismatchError extends Error {
  readonly name = 'ProductImageCandidateMismatchError'

  constructor(candidateId: string, candidateProductId: string, requestedProductId: string) {
    super(
      `product image candidate ${candidateId} belongs to product ${candidateProductId}, cannot assign to ${requestedProductId}`
    )
  }
}

export class ImageTargetNotFoundError extends Error {
  readonly name = 'ImageTargetNotFoundError'

  constructor(targetType: ImageTargetType, targetId: string) {
    super(`${targetType} ${targetId} does not exist`)
  }
}

export class InvalidImageCandidateRuleError extends Error {
  readonly name = 'InvalidImageCandidateRuleError'

  constructor(message: string) {
    super(message)
  }
}

export class ImageReleaseNotFoundError extends Error {
  readonly name = 'ImageReleaseNotFoundError'

  constructor(modelReleaseId: string) {
    super(`model release ${modelReleaseId} does not exist`)
  }
}

export class ProductVersionConflictError extends Error {
  readonly name = 'ProductVersionConflictError'

  constructor(productId: string, expectedVersion: number) {
    super(
      `product ${productId} moved concurrently: expected version ${expectedVersion} did not match`
    )
  }
}

export interface RecordImageCandidateInput {
  id?: string
  targetType: ImageTargetType
  productId?: string | null
  extractionItemId?: string | null
  sha256Hex: string
  source: ImageSource
  sourceUrl: string
  attribution: string
  sourceBrand?: string | null
  brandMatchStatus: BrandMatchStatus
  imageKind: ProductImageKind
  width: number
  height: number
  providerCallId?: string | null
}

export async function recordProductImageCandidate(
  sql: ProductImagesSqlOrTx,
  input: RecordImageCandidateInput
): Promise<ProductImageCandidateRow> {
  if (input.imageKind === 'exact_packshot' && input.brandMatchStatus === 'mismatch') {
    throw new Error('exact_packshot image candidate cannot have brandMatchStatus=mismatch')
  }
  return insertImageCandidate(sql, {
    id: input.id ?? newId(),
    targetType: input.targetType,
    productId: input.targetType === 'product' ? (input.productId ?? null) : null,
    extractionItemId:
      input.targetType === 'extraction_item' ? (input.extractionItemId ?? null) : null,
    sha256Hex: input.sha256Hex,
    source: input.source,
    sourceUrl: input.sourceUrl,
    attribution: input.attribution,
    sourceBrand: input.sourceBrand ?? null,
    brandMatchStatus: input.brandMatchStatus,
    imageKind: input.imageKind,
    width: input.width,
    height: input.height,
    status: 'pending',
    providerCallId: input.providerCallId ?? null,
  })
}

export async function ingestProductImageCandidate(
  sql: ProductImagesSql,
  storage: StoragePort,
  input: Omit<RecordImageCandidateInput, 'sha256Hex'> & {
    bytes: Uint8Array
    mimeType: string
  }
): Promise<ProductImageCandidateRow> {
  const asset = await registerVerifiedAsset(sql, storage, {
    bytes: input.bytes,
    mimeType: input.mimeType,
    kind: 'product_image',
    visibility: 'public',
    sourceUrl: input.sourceUrl,
    attribution: input.attribution,
  })
  return recordProductImageCandidate(sql, {
    ...input,
    sha256Hex: asset.sha256Hex,
  })
}

async function resolveImageDecisionId(
  tx: ProductImagesTx,
  input: {
    productId: string
    decision: string
    actor: ReviewActor
    before: unknown
    after: unknown
  }
): Promise<string> {
  const existingTask = await findOpenReviewTask(tx, {
    queue: 'product_image',
    subjectType: 'product',
    subjectId: input.productId,
  })
  const decisionId = newId()
  if (existingTask !== null) {
    const closed = await closeReviewTask(tx, {
      taskId: existingTask.id,
      expectedVersion: existingTask.version,
    })
    if (!closed) {
      throw new Error(`review task ${existingTask.id} moved concurrently`)
    }
    await insertReviewDecision(tx, {
      id: decisionId,
      taskId: existingTask.id,
      decision: input.decision,
      actorUserId: input.actor.userId,
      expectedVersion: existingTask.version,
      before: input.before,
      after: input.after,
    })
    return decisionId
  }

  const taskId = newId()
  await insertReviewTask(tx, {
    id: taskId,
    queue: 'product_image',
    subjectType: 'product',
    subjectId: input.productId,
    createdBy: input.actor.userId,
  })
  await closeReviewTask(tx, { taskId, expectedVersion: 1 })
  await insertReviewDecision(tx, {
    id: decisionId,
    taskId,
    decision: input.decision,
    actorUserId: input.actor.userId,
    expectedVersion: 1,
    before: input.before,
    after: input.after,
  })
  return decisionId
}

export async function selectProductImageCandidateTx(
  tx: ProductImagesTx,
  input: {
    candidateId: string
    productId?: string
    expectedExtractionItemId?: string
    cloneForProduct?: boolean
    actor: ReviewActor
    explicitDecisionId?: string
  }
): Promise<{ decisionId: string; productId: string; candidate: ProductImageCandidateRow }> {
  const cand = await lockImageCandidate(tx, input.candidateId)
  if (cand === null) {
    throw new ImageCandidateNotFoundError(input.candidateId)
  }
  if (cand.status !== 'pending') {
    throw new ImageCandidateAlreadyDecidedError(input.candidateId, cand.status)
  }
  if (
    cand.productId !== null &&
    input.productId !== undefined &&
    input.productId !== cand.productId
  ) {
    throw new ProductImageCandidateMismatchError(input.candidateId, cand.productId, input.productId)
  }
  if (
    input.expectedExtractionItemId !== undefined &&
    cand.targetType === 'extraction_item' &&
    cand.extractionItemId !== input.expectedExtractionItemId
  ) {
    throw new ProductImageCandidateMismatchError(
      input.candidateId,
      cand.extractionItemId ?? 'unknown',
      input.expectedExtractionItemId
    )
  }
  const targetProductId = input.productId ?? cand.productId
  if (!targetProductId) {
    throw new Error(`candidate ${input.candidateId} has no productId; pass input.productId`)
  }

  const shouldCloneFromExtractionItem =
    input.cloneForProduct === true && cand.targetType === 'extraction_item'

  const decisionId =
    input.explicitDecisionId ??
    (await resolveImageDecisionId(tx, {
      productId: targetProductId,
      decision: 'select_product_image',
      actor: input.actor,
      before: { candidateId: cand.id, status: cand.status },
      after: {
        candidateId: cand.id,
        sha256Hex: cand.sha256Hex,
        imageKind: cand.imageKind,
      },
    }))

  let selectedCandidate: ProductImageCandidateRow
  if (shouldCloneFromExtractionItem) {
    selectedCandidate = await insertImageCandidate(tx, {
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
      status: 'selected',
      providerCallId: cand.providerCallId,
      decidedBy: input.actor.userId,
      decidedAt: new Date(),
      decisionId,
    })
  } else {
    const updated = await decideImageCandidateRow(tx, {
      candidateId: cand.id,
      status: 'selected',
      decidedBy: input.actor.userId,
      decisionId,
    })
    if (updated === null) {
      throw new ImageCandidateAlreadyDecidedError(input.candidateId, cand.status)
    }
    selectedCandidate = updated

    await rejectOtherPendingCandidates(tx, {
      productId: cand.productId,
      extractionItemId: cand.extractionItemId,
      excludeCandidateId: cand.id,
      decidedBy: input.actor.userId,
      decisionId,
    })
  }

  const priorProduct = await lockProductForUpdate(tx, targetProductId)
  if (priorProduct === null) {
    throw new ProductNotFoundForImageError(targetProductId)
  }
  if (priorProduct.mergedIntoProductId !== null) {
    throw new ProductMergedForImageError(targetProductId, priorProduct.mergedIntoProductId)
  }

  const prodUpdated = await updateProductImage(tx, {
    productId: targetProductId,
    sha256Hex: cand.sha256Hex,
    imageKind: cand.imageKind,
  })
  if (!prodUpdated) {
    throw new ProductNotFoundForImageError(targetProductId)
  }

  await insertAuditEvent(tx, {
    action: 'product.image_candidate_selected',
    subjectType: 'product',
    subjectId: targetProductId,
    requestId: input.actor.requestId,
    before: {
      imageSha256Hex: priorProduct.imageSha256Hex,
      imageKind: priorProduct.imageKind,
    },
    after: {
      candidateId: selectedCandidate.id,
      ...(shouldCloneFromExtractionItem ? { clonedFromCandidateId: cand.id } : {}),
      imageSha256Hex: cand.sha256Hex,
      imageKind: cand.imageKind,
      decisionId,
    },
  })

  return {
    decisionId,
    productId: targetProductId,
    candidate: selectedCandidate,
  }
}

/**
 * Human-only candidate selection: marks the candidate `'selected'`, rejects
 * sibling pending candidates, updates `app.products.{image_sha256, image_kind}`,
 * and triggers `app.evidence_pins(owner_type='product')`.
 */
export async function selectProductImageCandidate(
  sql: ProductImagesSql,
  input: {
    candidateId: string
    productId?: string
    actor: ReviewActor
    taskId?: string
    expectedVersion?: number
  }
): Promise<{ decisionId: string; productId: string; candidate: ProductImageCandidateRow }> {
  let result!: { decisionId: string; productId: string; candidate: ProductImageCandidateRow }

  if (input.taskId !== undefined && input.expectedVersion !== undefined) {
    await decideReviewTask(sql, {
      taskId: input.taskId,
      decision: 'select_product_image',
      expectedVersion: input.expectedVersion,
      actor: input.actor,
      after: { candidateId: input.candidateId, productId: input.productId ?? null },
      effect: async (tx, _task, decidedId) => {
        result = await selectProductImageCandidateTx(tx, {
          candidateId: input.candidateId,
          productId: input.productId,
          actor: input.actor,
          explicitDecisionId: decidedId,
        })
      },
    })
  } else {
    await sql.begin(async (tx) =>
      withTenant(tx, input.actor, async (tx2) => {
        result = await selectProductImageCandidateTx(tx2, {
          candidateId: input.candidateId,
          productId: input.productId,
          actor: input.actor,
        })
      })
    )
  }

  return result
}

/**
 * Human-only manual product image upload: verifies/stores public asset via
 * StoragePort, records a selected `'manual_upload'` candidate, and updates
 * `app.products.{image_sha256, image_kind}` (pinning `owner_type='product'`).
 */
export async function setManualProductImage(
  sql: ProductImagesSql,
  storage: StoragePort,
  input: {
    productId: string
    bytes: Uint8Array
    mimeType: string
    sourceUrl: string
    attribution: string
    imageKind: ProductImageKind
    width: number
    height: number
    sourceBrand?: string | null
    brandMatchStatus?: BrandMatchStatus
    actor: ReviewActor
    taskId?: string
    expectedVersion?: number
    expectedProductVersion?: number
  }
): Promise<{
  decisionId: string
  sha256Hex: string
  candidate: ProductImageCandidateRow
  productVersion: number
}> {
  // Pre-check before writing bytes to public R2 so missing products or stale
  // expectedProductVersion fail fast without leaving orphaned public objects.
  const precheckProduct = await findProductById(sql, input.productId)
  if (precheckProduct === null) {
    throw new ProductNotFoundForImageError(input.productId)
  }
  if (precheckProduct.mergedIntoProductId !== null) {
    throw new ProductMergedForImageError(input.productId, precheckProduct.mergedIntoProductId)
  }
  if (
    input.expectedProductVersion !== undefined &&
    precheckProduct.version !== input.expectedProductVersion
  ) {
    throw new ProductVersionConflictError(input.productId, input.expectedProductVersion)
  }

  const asset = await registerVerifiedAsset(sql, storage, {
    bytes: input.bytes,
    mimeType: input.mimeType,
    kind: 'product_image',
    visibility: 'public',
    sourceUrl: input.sourceUrl,
    attribution: input.attribution,
  })

  let decisionId = ''
  let selectedCandidate: ProductImageCandidateRow | undefined
  let nextProductVersion = 0

  const applyEffect = async (tx: ProductImagesTx, explicitDecisionId?: string) => {
    const priorProduct = await lockProductForUpdate(tx, input.productId)
    if (priorProduct === null) {
      throw new ProductNotFoundForImageError(input.productId)
    }
    if (priorProduct.mergedIntoProductId !== null) {
      throw new ProductMergedForImageError(input.productId, priorProduct.mergedIntoProductId)
    }
    if (
      input.expectedProductVersion !== undefined &&
      priorProduct.version !== input.expectedProductVersion
    ) {
      throw new ProductVersionConflictError(input.productId, input.expectedProductVersion)
    }

    const idForDecision =
      explicitDecisionId ??
      (await resolveImageDecisionId(tx, {
        productId: input.productId,
        decision: 'set_manual_product_image',
        actor: input.actor,
        before: {
          imageSha256Hex: priorProduct.imageSha256Hex,
          imageKind: priorProduct.imageKind,
          version: priorProduct.version,
        },
        after: {
          productId: input.productId,
          sha256Hex: asset.sha256Hex,
          imageKind: input.imageKind,
        },
      }))
    decisionId = idForDecision

    await rejectOtherPendingCandidates(tx, {
      productId: input.productId,
      extractionItemId: null,
      decidedBy: input.actor.userId,
      decisionId: idForDecision,
    })

    selectedCandidate = await insertImageCandidate(tx, {
      id: newId(),
      targetType: 'product',
      productId: input.productId,
      extractionItemId: null,
      sha256Hex: asset.sha256Hex,
      source: 'manual_upload',
      sourceUrl: input.sourceUrl,
      attribution: input.attribution,
      sourceBrand: input.sourceBrand ?? null,
      brandMatchStatus:
        input.brandMatchStatus ??
        (input.imageKind === 'exact_packshot' ? 'matched' : 'unbranded_illustrative'),
      imageKind: input.imageKind,
      width: input.width,
      height: input.height,
      status: 'selected',
      providerCallId: null,
      decidedBy: input.actor.userId,
      decidedAt: new Date(),
      decisionId: idForDecision,
    })

    const prodUpdated = await updateProductImage(tx, {
      productId: input.productId,
      sha256Hex: asset.sha256Hex,
      imageKind: input.imageKind,
    })
    if (!prodUpdated) {
      throw new ProductNotFoundForImageError(input.productId)
    }
    nextProductVersion = priorProduct.version + 1

    await insertAuditEvent(tx, {
      action: 'product.manual_image_uploaded',
      subjectType: 'product',
      subjectId: input.productId,
      requestId: input.actor.requestId,
      before: {
        imageSha256Hex: priorProduct.imageSha256Hex,
        imageKind: priorProduct.imageKind,
        version: priorProduct.version,
      },
      after: {
        imageSha256Hex: asset.sha256Hex,
        imageKind: input.imageKind,
        width: input.width,
        height: input.height,
        candidateId: selectedCandidate.id,
        decisionId: idForDecision,
        version: nextProductVersion,
      },
    })
  }

  if (input.taskId !== undefined && input.expectedVersion !== undefined) {
    await decideReviewTask(sql, {
      taskId: input.taskId,
      decision: 'set_manual_product_image',
      expectedVersion: input.expectedVersion,
      actor: input.actor,
      after: { productId: input.productId, sha256Hex: asset.sha256Hex },
      effect: async (tx, _task, decidedId) => {
        await applyEffect(tx, decidedId)
      },
    })
  } else {
    await sql.begin(async (tx) => withTenant(tx, input.actor, (tx2) => applyEffect(tx2)))
  }

  return {
    decisionId,
    sha256Hex: asset.sha256Hex,
    candidate: selectedCandidate as ProductImageCandidateRow,
    productVersion: nextProductVersion,
  }
}

/**
 * Human-only clear of a wrong/missing product image. Leaves candidate history
 * and evidence pins intact; records a product_image review decision + audit event
 * when an image was actually removed. Idempotent for already-empty products.
 */
export async function clearProductImageForProduct(
  sql: ProductImagesSql,
  input: {
    productId: string
    actor: ReviewActor
    expectedProductVersion: number
  }
): Promise<{
  decisionId: string | null
  productId: string
  productVersion: number
  cleared: boolean
}> {
  const precheckProduct = await findProductById(sql, input.productId)
  if (precheckProduct === null) {
    throw new ProductNotFoundForImageError(input.productId)
  }
  if (precheckProduct.mergedIntoProductId !== null) {
    throw new ProductMergedForImageError(input.productId, precheckProduct.mergedIntoProductId)
  }
  if (precheckProduct.version !== input.expectedProductVersion) {
    throw new ProductVersionConflictError(input.productId, input.expectedProductVersion)
  }

  let decisionId: string | null = null
  let nextProductVersion = precheckProduct.version
  let cleared = false

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const priorProduct = await lockProductForUpdate(tx2, input.productId)
      if (priorProduct === null) {
        throw new ProductNotFoundForImageError(input.productId)
      }
      if (priorProduct.mergedIntoProductId !== null) {
        throw new ProductMergedForImageError(input.productId, priorProduct.mergedIntoProductId)
      }
      if (priorProduct.version !== input.expectedProductVersion) {
        throw new ProductVersionConflictError(input.productId, input.expectedProductVersion)
      }
      if (priorProduct.imageSha256Hex === null) {
        return
      }

      const idForDecision = await resolveImageDecisionId(tx2, {
        productId: input.productId,
        decision: 'clear_product_image',
        actor: input.actor,
        before: {
          imageSha256Hex: priorProduct.imageSha256Hex,
          imageKind: priorProduct.imageKind,
          version: priorProduct.version,
        },
        after: {
          productId: input.productId,
          imageSha256Hex: null,
          imageKind: null,
        },
      })
      decisionId = idForDecision

      const prodUpdated = await clearProductImage(tx2, input.productId)
      if (!prodUpdated) {
        throw new ProductNotFoundForImageError(input.productId)
      }
      nextProductVersion = priorProduct.version + 1
      cleared = true

      await insertAuditEvent(tx2, {
        action: 'product.manual_image_cleared',
        subjectType: 'product',
        subjectId: input.productId,
        requestId: input.actor.requestId,
        before: {
          imageSha256Hex: priorProduct.imageSha256Hex,
          imageKind: priorProduct.imageKind,
          version: priorProduct.version,
        },
        after: {
          imageSha256Hex: null,
          imageKind: null,
          decisionId: idForDecision,
          version: nextProductVersion,
        },
      })
    })
  )

  return {
    decisionId,
    productId: input.productId,
    productVersion: nextProductVersion,
    cleared,
  }
}

export interface UploadProductImageCandidateInput {
  targetType: ImageTargetType
  targetId: string
  bytes: Uint8Array
  sha256Hex: string
  mimeType: string
  width: number
  height: number
  source: ImageSource
  sourceUrl: string
  attribution: string
  sourceBrand?: string | null
  brandMatchStatus: BrandMatchStatus
  imageKind: ProductImageKind
  runId?: string
  revisionId?: string
  providerCall?: {
    modelReleaseId: string
    externalInteractionId?: string | null
    status: ProviderCallStatus
    inputTokens?: number
    outputTokens?: number
    thinkingTokens?: number
    cachedInputTokens?: number
    latencyMs?: number
    estimatedCostUsd: number | null
    pricingVersion: string
  }
}

/**
 * Verifies target/run/release preconditions, mirrors validated product image
 * bytes to public R2 via `StoragePort.putIfAbsent`, records optional provider
 * telemetry, and inserts/replays `product_image_candidates`.
 */
export async function uploadProductImageCandidate(
  sql: ProductImagesSql,
  storage: StoragePort,
  input: UploadProductImageCandidateInput
): Promise<{
  candidate: ProductImageCandidateRow
  sizeBytes: number
  mimeType: string
  outcome: 'created' | 'replayed'
}> {
  if (input.imageKind === 'exact_packshot' && input.brandMatchStatus === 'mismatch') {
    throw new InvalidImageCandidateRuleError(
      'exact_packshot image candidate cannot have brandMatchStatus=mismatch'
    )
  }

  const [targetExists, run, quarantined, revision, modelRel] = await Promise.all([
    input.targetType === 'product'
      ? findProductById(sql, input.targetId).then((p) => p !== null)
      : findExtractionItemById(sql, input.targetId).then((i) => i !== null),
    input.runId !== undefined ? findRun(sql, input.runId) : Promise.resolve(undefined),
    input.runId !== undefined ? hasQuarantine(sql, input.runId) : Promise.resolve(false),
    input.revisionId !== undefined
      ? getCampaignRevision(sql, input.revisionId)
      : Promise.resolve(undefined),
    input.providerCall !== undefined
      ? findModelReleaseById(sql, input.providerCall.modelReleaseId)
      : Promise.resolve(undefined),
  ])

  if (!targetExists) {
    throw new ImageTargetNotFoundError(input.targetType, input.targetId)
  }
  if (input.runId !== undefined && run === null) {
    throw new RunNotFoundError(input.runId)
  }
  if (quarantined) {
    throw new RunQuarantinedError(input.runId as string)
  }
  if (input.revisionId !== undefined && revision === null) {
    throw new CampaignRevisionNotFoundError(input.revisionId)
  }
  if (input.providerCall !== undefined && modelRel === null) {
    throw new ImageReleaseNotFoundError(input.providerCall.modelReleaseId)
  }

  const existing = await findImageCandidateByTargetSha(sql, {
    targetType: input.targetType,
    targetId: input.targetId,
    sha256Hex: input.sha256Hex,
    source: input.source,
  })
  if (existing !== null) {
    const verified = await storage.verifyAsset({
      visibility: 'public',
      sha256Hex: input.sha256Hex,
    })
    if (!verified) {
      await storage.putIfAbsent({
        visibility: 'public',
        bytes: input.bytes,
        mimeType: input.mimeType,
      })
    }
    return {
      candidate: existing,
      sizeBytes: input.bytes.byteLength,
      mimeType: input.mimeType,
      outcome: 'replayed',
    }
  }

  const asset = await registerVerifiedAsset(sql, storage, {
    bytes: input.bytes,
    mimeType: input.mimeType,
    kind: 'product_image',
    visibility: 'public',
    sourceUrl: input.sourceUrl,
    attribution: input.attribution,
  })

  const candidate = await sql.begin(async (tx) => {
    if (input.runId !== undefined) {
      const lockedRun = await lockRun(tx, input.runId)
      if (lockedRun === null) {
        throw new RunNotFoundError(input.runId)
      }
      if (await hasQuarantine(tx, input.runId)) {
        throw new RunQuarantinedError(input.runId)
      }
    }

    let providerCallId: string | null = null
    if (input.providerCall !== undefined) {
      if (input.runId !== undefined) {
        const { call } = await recordProviderCallWithCost(tx, {
          runId: input.runId,
          revisionId: input.revisionId ?? null,
          capability: 'image_search_grounding',
          modelReleaseId: input.providerCall.modelReleaseId,
          externalInteractionId: input.providerCall.externalInteractionId ?? null,
          status: input.providerCall.status,
          inputTokens: input.providerCall.inputTokens,
          outputTokens: input.providerCall.outputTokens,
          thinkingTokens: input.providerCall.thinkingTokens,
          cachedInputTokens: input.providerCall.cachedInputTokens,
          latencyMs: input.providerCall.latencyMs,
          estimatedCostUsd: input.providerCall.estimatedCostUsd,
          pricingVersion: input.providerCall.pricingVersion,
        })
        providerCallId = call.id
      } else {
        const call = await recordProviderCall(tx, {
          runId: null,
          capability: 'image_search_grounding',
          modelReleaseId: input.providerCall.modelReleaseId,
          externalInteractionId: input.providerCall.externalInteractionId ?? null,
          status: input.providerCall.status,
          inputTokens: input.providerCall.inputTokens,
          outputTokens: input.providerCall.outputTokens,
          thinkingTokens: input.providerCall.thinkingTokens,
          cachedInputTokens: input.providerCall.cachedInputTokens,
          latencyMs: input.providerCall.latencyMs,
          estimatedCostUsd: input.providerCall.estimatedCostUsd,
          pricingVersion: input.providerCall.pricingVersion,
        })
        providerCallId = call.id
      }
    }

    return recordProductImageCandidate(tx, {
      targetType: input.targetType,
      productId: input.targetType === 'product' ? input.targetId : null,
      extractionItemId: input.targetType === 'extraction_item' ? input.targetId : null,
      sha256Hex: asset.sha256Hex,
      source: input.source,
      sourceUrl: input.sourceUrl,
      attribution: input.attribution,
      sourceBrand: input.sourceBrand ?? null,
      brandMatchStatus: input.brandMatchStatus,
      imageKind: input.imageKind,
      width: input.width,
      height: input.height,
      providerCallId,
    })
  })

  return {
    candidate,
    sizeBytes: asset.sizeBytes,
    mimeType: asset.mimeType,
    outcome: 'created',
  }
}
