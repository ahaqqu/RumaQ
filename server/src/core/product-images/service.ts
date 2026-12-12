import { newId } from '../../domain'
import { withTenant } from '../../platform/db'
import type { StoragePort } from '../../platform/storage/port'
import { CampaignRevisionNotFoundError, getCampaignRevision } from '../campaigns'
import { recordProviderCall, recordProviderCallWithCost, type ProviderCallStatus } from '../costs'
import { registerVerifiedAsset } from '../evidence'
import { findExtractionItemById } from '../extractions'
import { findProductById } from '../products'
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
  let decisionId = ''
  let resolvedProductId = ''
  let selectedCandidate: ProductImageCandidateRow | undefined

  const applyEffect = async (tx: ProductImagesTx, explicitDecisionId?: string) => {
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
      throw new ProductImageCandidateMismatchError(
        input.candidateId,
        cand.productId,
        input.productId
      )
    }
    const targetProductId = input.productId ?? cand.productId
    if (!targetProductId) {
      throw new Error(`candidate ${input.candidateId} has no productId; pass input.productId`)
    }
    resolvedProductId = targetProductId

    const idForDecision =
      explicitDecisionId ??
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
    decisionId = idForDecision

    const updated = await decideImageCandidateRow(tx, {
      candidateId: cand.id,
      status: 'selected',
      decidedBy: input.actor.userId,
      decisionId: idForDecision,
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
      decisionId: idForDecision,
    })

    const prodUpdated = await updateProductImage(tx, {
      productId: targetProductId,
      sha256Hex: cand.sha256Hex,
      imageKind: cand.imageKind,
    })
    if (!prodUpdated) {
      throw new ProductNotFoundForImageError(targetProductId)
    }
  }

  if (input.taskId !== undefined && input.expectedVersion !== undefined) {
    await decideReviewTask(sql, {
      taskId: input.taskId,
      decision: 'select_product_image',
      expectedVersion: input.expectedVersion,
      actor: input.actor,
      after: { candidateId: input.candidateId, productId: input.productId ?? null },
      effect: async (tx, _task, decidedId) => {
        await applyEffect(tx, decidedId)
      },
    })
  } else {
    await sql.begin(async (tx) => withTenant(tx, input.actor, (tx2) => applyEffect(tx2)))
  }

  return {
    decisionId,
    productId: resolvedProductId,
    candidate: selectedCandidate as ProductImageCandidateRow,
  }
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
  }
): Promise<{ decisionId: string; sha256Hex: string; candidate: ProductImageCandidateRow }> {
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

  const applyEffect = async (tx: ProductImagesTx, explicitDecisionId?: string) => {
    const idForDecision =
      explicitDecisionId ??
      (await resolveImageDecisionId(tx, {
        productId: input.productId,
        decision: 'set_manual_product_image',
        actor: input.actor,
        before: null,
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
