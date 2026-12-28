import { newId } from '../../domain'
import { canonicalJson, digestsEqual, sha256Hex } from '../../platform/crypto'
import { withTenant } from '../../platform/db'
import { insertAuditEvent } from '../audit'
import { CampaignRevisionNotFoundError, getCampaignRevision } from '../campaigns'
import { recordProviderCallWithCost, type ProviderCallStatus } from '../costs'
import { findExtractionItemById } from '../extractions'
import {
  CLIENT_ID_PIPELINE,
  IdempotencyConflictError,
  findIngestRequest,
  insertIngestRequest,
} from '../ingest'
import { findProductById } from '../products'
import { findModelReleaseById } from '../releases'
import {
  closeReviewTask,
  decideReviewTask,
  findOpenReviewTask,
  insertReviewDecision,
  insertReviewTask,
  openReviewTask,
  DuplicateOpenTaskError,
  type ReviewActor,
} from '../review'
import { RunNotFoundError, RunQuarantinedError, findRun, hasQuarantine, lockRun } from '../runs'
import {
  decideSuggestionRow,
  findCategoryBySlug,
  findProductCategoryState,
  findSuggestionByExtractionItem,
  findSuggestionByProduct,
  findTaxonomyVersion,
  insertCategorySuggestionIfAbsent,
  listCategories,
  updateProductCategorySlug,
  type CategorizationSql,
  type CategorizationSqlOrTx,
  type CategorizationTx,
  type CategoryInputModality,
  type CategorySuggestionRow,
  type CategorySuggestionStatus,
} from './repository'

export class ProductNotFoundForCategoryError extends Error {
  readonly name = 'ProductNotFoundForCategoryError'

  constructor(productId: string) {
    super(`product ${productId} does not exist`)
  }
}

export class ProductMergedForCategoryError extends Error {
  readonly name = 'ProductMergedForCategoryError'

  constructor(productId: string, mergedIntoProductId: string) {
    super(`product ${productId} is already merged into ${mergedIntoProductId}`)
  }
}

export class InvalidTaxonomyError extends Error {
  readonly name = 'InvalidTaxonomyError'

  constructor(version: string) {
    super(`taxonomy version ${version} does not exist`)
  }
}

export class InvalidCategorySlugError extends Error {
  readonly name = 'InvalidCategorySlugError'

  constructor(slug: string, taxonomyVersion: string) {
    super(`category slug ${slug} is not part of taxonomy ${taxonomyVersion}`)
  }
}

export class CategoryTargetNotFoundError extends Error {
  readonly name = 'CategoryTargetNotFoundError'

  constructor(message: string) {
    super(message)
  }
}

export class CategoryReleaseNotFoundError extends Error {
  readonly name = 'CategoryReleaseNotFoundError'

  constructor(modelReleaseId: string) {
    super(`model release ${modelReleaseId} does not exist`)
  }
}

export const LOW_CATEGORY_CONFIDENCE_THRESHOLD = 0.8

/**
 * Records a model category suggestion (`status = 'pending'`) WITHOUT ever
 * mutating `app.products.category_slug`. Permanent cache per `(product_id, taxonomy_version)`
 * prevents duplicate model work; `confidence < 0.80` auto-opens a `'category'` review task.
 */
export async function recordCategorySuggestion(
  sql: CategorizationSql,
  input: {
    id?: string
    productId?: string | null
    extractionItemId?: string | null
    taxonomyVersion?: string
    suggestedSlug: string
    confidence: number
    probabilities?: Record<string, number> | null
    inputModality?: CategoryInputModality
    providerCallId?: string | null
  }
): Promise<{ suggestion: CategorySuggestionRow; cached: boolean; reviewTaskOpened: boolean }> {
  const taxonomyVersion = input.taxonomyVersion ?? 'v0.4'
  const productId = input.productId ?? null
  const extractionItemId = input.extractionItemId ?? null

  if (productId !== null) {
    const existing = await findSuggestionByProduct(sql, { productId, taxonomyVersion })
    if (existing !== null) {
      return { suggestion: existing, cached: true, reviewTaskOpened: false }
    }
  }

  const inserted = await insertCategorySuggestionIfAbsent(sql, {
    id: input.id ?? newId(),
    productId,
    extractionItemId,
    taxonomyVersion,
    suggestedSlug: input.suggestedSlug,
    confidence: input.confidence,
    probabilities: input.probabilities ?? null,
    inputModality: input.inputModality ?? 'text_only',
    providerCallId: input.providerCallId ?? null,
  })

  if (inserted === null) {
    // Concurrent insert won the unique index race on (product_id, taxonomy_version).
    const existing = await findSuggestionByProduct(sql, {
      productId: productId as string,
      taxonomyVersion,
    })
    if (existing === null) {
      throw new Error(
        `category suggestion for (${productId}, ${taxonomyVersion}) missing after conflict`
      )
    }
    return { suggestion: existing, cached: true, reviewTaskOpened: false }
  }

  let reviewTaskOpened = false
  if (inserted.lowConfidence) {
    const subjectType = productId !== null ? 'product' : 'extraction_item'
    const subjectId = (productId ?? extractionItemId) as string
    try {
      await openReviewTask(sql, { queue: 'category', subjectType, subjectId })
      reviewTaskOpened = true
    } catch (error) {
      if (!(error instanceof DuplicateOpenTaskError)) throw error
    }
  }

  return { suggestion: inserted, cached: false, reviewTaskOpened }
}

export async function findCachedProductCategory(
  sql: CategorizationSqlOrTx,
  input: { productId: string; taxonomyVersion?: string }
): Promise<{
  needsCategorization: boolean
  categorySlug: string | null
  suggestion: CategorySuggestionRow | null
}> {
  const state = await findProductCategoryState(sql, input)
  if (state === null) {
    throw new ProductNotFoundForCategoryError(input.productId)
  }
  const needsCategorization = state.categorySlug === null && state.suggestion === null
  return {
    needsCategorization,
    categorySlug: state.categorySlug,
    suggestion: state.suggestion,
  }
}

async function resolveCategoryDecisionId(
  tx: CategorizationTx,
  input: {
    productId: string
    decision: string
    actor: ReviewActor
    before: unknown
    after: unknown
  }
): Promise<string> {
  const existingTask = await findOpenReviewTask(tx, {
    queue: 'category',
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
    queue: 'category',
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

export async function setCategoryDecisionTx(
  tx: CategorizationTx,
  input: {
    productId: string
    categorySlug: string
    taxonomyVersion?: string
    actor: ReviewActor
    explicitDecisionId?: string
    extractionItemId?: string | null
  }
): Promise<{ decisionId: string; suggestionStatus: 'accepted' | 'overridden' | null }> {
  const taxonomyVersion = input.taxonomyVersion ?? 'v0.4'
  const category = await findCategoryBySlug(tx, input.categorySlug, taxonomyVersion)
  if (category === null) {
    throw new InvalidCategorySlugError(input.categorySlug, taxonomyVersion)
  }
  const state = await findProductCategoryState(tx, {
    productId: input.productId,
    taxonomyVersion,
  })
  if (state === null) {
    throw new ProductNotFoundForCategoryError(input.productId)
  }
  if (state.mergedIntoProductId !== null) {
    throw new ProductMergedForCategoryError(input.productId, state.mergedIntoProductId)
  }
  const itemSuggestion =
    state.suggestion === null && input.extractionItemId
      ? await findSuggestionByExtractionItem(tx, {
          extractionItemId: input.extractionItemId,
          taxonomyVersion,
        })
      : null
  const activeSuggestion = state.suggestion ?? itemSuggestion
  const pending = activeSuggestion?.status === 'pending' ? activeSuggestion : null
  const decisionId =
    input.explicitDecisionId ??
    (await resolveCategoryDecisionId(tx, {
      productId: input.productId,
      decision:
        pending && pending.suggestedSlug === input.categorySlug
          ? 'accept_category'
          : 'set_category',
      actor: input.actor,
      before: { categorySlug: state.categorySlug, suggestedSlug: pending?.suggestedSlug ?? null },
      after: { categorySlug: input.categorySlug },
    }))

  let suggestionStatus: 'accepted' | 'overridden' | null = null
  if (pending !== null) {
    suggestionStatus = pending.suggestedSlug === input.categorySlug ? 'accepted' : 'overridden'
    await decideSuggestionRow(tx, {
      suggestionId: pending.id,
      status: suggestionStatus,
      decidedBy: input.actor.userId,
      decisionId,
      attachProductId: pending.productId === null ? input.productId : null,
    })
  }

  // Close any open category review task on the product or extraction item when not already closed by caller
  if (input.explicitDecisionId === undefined || input.extractionItemId) {
    for (const [sType, sId] of [
      ['product', input.productId] as const,
      ...(input.extractionItemId
        ? ([['extraction_item', input.extractionItemId] as const] as const)
        : []),
    ]) {
      const openTask = await findOpenReviewTask(tx, {
        queue: 'category',
        subjectType: sType,
        subjectId: sId,
      })
      if (openTask !== null) {
        const closed = await closeReviewTask(tx, {
          taskId: openTask.id,
          expectedVersion: openTask.version,
        })
        if (closed) {
          await insertReviewDecision(tx, {
            id: newId(),
            taskId: openTask.id,
            decision:
              pending && pending.suggestedSlug === input.categorySlug
                ? 'accept_category'
                : 'set_category',
            actorUserId: input.actor.userId,
            expectedVersion: openTask.version,
            before: { categorySlug: state.categorySlug },
            after: { productId: input.productId, categorySlug: input.categorySlug },
          })
        }
      }
    }
  }

  await updateProductCategorySlug(tx, {
    productId: input.productId,
    categorySlug: input.categorySlug,
  })

  await insertAuditEvent(tx, {
    action: 'product.category_set',
    subjectType: 'product',
    subjectId: input.productId,
    requestId: input.actor.requestId,
    before: {
      categorySlug: state.categorySlug,
      suggestedSlug: pending?.suggestedSlug ?? null,
    },
    after: {
      categorySlug: input.categorySlug,
      suggestionStatus,
      decisionId,
    },
  })

  return { decisionId, suggestionStatus }
}

/**
 * Human-only category approval/override: updates `app.products.category_slug`,
 * records a `review_decisions` row + `private.audit_events`, and marks any pending
 * suggestion `accepted` or `overridden`.
 */
export async function setCategoryDecision(
  sql: CategorizationSql,
  input: {
    productId: string
    categorySlug: string
    taxonomyVersion?: string
    actor: ReviewActor
    taskId?: string
    expectedVersion?: number
  }
): Promise<{ decisionId: string; suggestionStatus: 'accepted' | 'overridden' | null }> {
  let result!: { decisionId: string; suggestionStatus: 'accepted' | 'overridden' | null }

  if (input.taskId !== undefined && input.expectedVersion !== undefined) {
    await decideReviewTask(sql, {
      taskId: input.taskId,
      decision: 'set_category',
      expectedVersion: input.expectedVersion,
      actor: input.actor,
      after: { productId: input.productId, categorySlug: input.categorySlug },
      effect: async (tx, _task, decidedId) => {
        result = await setCategoryDecisionTx(tx, {
          productId: input.productId,
          categorySlug: input.categorySlug,
          taxonomyVersion: input.taxonomyVersion,
          actor: input.actor,
          explicitDecisionId: decidedId,
        })
      },
    })
  } else {
    await sql.begin(async (tx) =>
      withTenant(tx, input.actor, async (tx2) => {
        result = await setCategoryDecisionTx(tx2, {
          productId: input.productId,
          categorySlug: input.categorySlug,
          taxonomyVersion: input.taxonomyVersion,
          actor: input.actor,
        })
      })
    )
  }

  return result
}

export async function leaveUncategorizedDecisionTx(
  tx: CategorizationTx,
  input: {
    productId: string
    taxonomyVersion?: string
    actor: ReviewActor
    explicitDecisionId?: string
    extractionItemId?: string | null
  }
): Promise<{ decisionId: string }> {
  const taxonomyVersion = input.taxonomyVersion ?? 'v0.4'
  const state = await findProductCategoryState(tx, {
    productId: input.productId,
    taxonomyVersion,
  })
  if (state === null) {
    throw new ProductNotFoundForCategoryError(input.productId)
  }
  if (state.mergedIntoProductId !== null) {
    throw new ProductMergedForCategoryError(input.productId, state.mergedIntoProductId)
  }
  const itemSuggestion =
    state.suggestion === null && input.extractionItemId
      ? await findSuggestionByExtractionItem(tx, {
          extractionItemId: input.extractionItemId,
          taxonomyVersion,
        })
      : null
  const activeSuggestion = state.suggestion ?? itemSuggestion
  const pending = activeSuggestion?.status === 'pending' ? activeSuggestion : null
  const decisionId =
    input.explicitDecisionId ??
    (await resolveCategoryDecisionId(tx, {
      productId: input.productId,
      decision: 'leave_uncategorized',
      actor: input.actor,
      before: { categorySlug: state.categorySlug, suggestedSlug: pending?.suggestedSlug ?? null },
      after: { categorySlug: null },
    }))

  if (pending !== null) {
    await decideSuggestionRow(tx, {
      suggestionId: pending.id,
      status: 'rejected',
      decidedBy: input.actor.userId,
      decisionId,
      attachProductId: pending.productId === null ? input.productId : null,
    })
  }

  if (input.explicitDecisionId === undefined || input.extractionItemId) {
    for (const [sType, sId] of [
      ['product', input.productId] as const,
      ...(input.extractionItemId
        ? ([['extraction_item', input.extractionItemId] as const] as const)
        : []),
    ]) {
      const openTask = await findOpenReviewTask(tx, {
        queue: 'category',
        subjectType: sType,
        subjectId: sId,
      })
      if (openTask !== null) {
        const closed = await closeReviewTask(tx, {
          taskId: openTask.id,
          expectedVersion: openTask.version,
        })
        if (closed) {
          await insertReviewDecision(tx, {
            id: newId(),
            taskId: openTask.id,
            decision: 'leave_uncategorized',
            actorUserId: input.actor.userId,
            expectedVersion: openTask.version,
            before: { categorySlug: state.categorySlug },
            after: { productId: input.productId, categorySlug: null },
          })
        }
      }
    }
  }

  await updateProductCategorySlug(tx, {
    productId: input.productId,
    categorySlug: null,
  })

  await insertAuditEvent(tx, {
    action: 'product.category_left_uncategorized',
    subjectType: 'product',
    subjectId: input.productId,
    requestId: input.actor.requestId,
    before: {
      categorySlug: state.categorySlug,
      suggestedSlug: pending?.suggestedSlug ?? null,
    },
    after: {
      categorySlug: null,
      decisionId,
    },
  })

  return { decisionId }
}

/**
 * Human-only decision to leave a product uncategorized (`category_slug = null`)
 * and reject any pending category suggestion.
 */
export async function leaveUncategorizedDecision(
  sql: CategorizationSql,
  input: {
    productId: string
    taxonomyVersion?: string
    actor: ReviewActor
    taskId?: string
    expectedVersion?: number
  }
): Promise<{ decisionId: string }> {
  let result!: { decisionId: string }

  if (input.taskId !== undefined && input.expectedVersion !== undefined) {
    await decideReviewTask(sql, {
      taskId: input.taskId,
      decision: 'leave_uncategorized',
      expectedVersion: input.expectedVersion,
      actor: input.actor,
      after: { productId: input.productId, categorySlug: null },
      effect: async (tx, _task, decidedId) => {
        result = await leaveUncategorizedDecisionTx(tx, {
          productId: input.productId,
          taxonomyVersion: input.taxonomyVersion,
          actor: input.actor,
          explicitDecisionId: decidedId,
        })
      },
    })
  } else {
    await sql.begin(async (tx) =>
      withTenant(tx, input.actor, async (tx2) => {
        result = await leaveUncategorizedDecisionTx(tx2, {
          productId: input.productId,
          taxonomyVersion: input.taxonomyVersion,
          actor: input.actor,
        })
      })
    )
  }

  return result
}

export interface CategoryProviderCallTelemetryInput {
  capability?: 'categorize_decision' | 'categorize_decision_multimodal'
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

export interface RecordCategorySuggestionsIdempotentInput {
  idempotencyKey: string
  route: string
  requestBody: unknown
  runId: string
  revisionId?: string | null
  modelReleaseId: string
  taxonomyVersion?: string
  providerCall: CategoryProviderCallTelemetryInput
  additionalProviderCalls?: CategoryProviderCallTelemetryInput[]
  suggestions: Array<{
    productId?: string | null
    extractionItemId?: string | null
    suggestedSlug: string
    confidence: number
    probabilities?: Record<string, number> | null
    inputModality?: CategoryInputModality
  }>
}

export interface RecordedCategorySuggestionResult {
  suggestionId: string
  productId: string | null
  extractionItemId: string | null
  taxonomyVersion: string
  suggestedSlug: string
  confidence: number
  lowConfidence: boolean
  status: CategorySuggestionStatus
  cached: boolean
  reviewTaskOpened: boolean
  inputModality: CategoryInputModality
}

export interface RecordCategorySuggestionsBatchResult {
  providerCallId: string
  results: RecordedCategorySuggestionResult[]
}

/**
 * Idempotency-keyed batch recording of category suggestions + `provider_calls`
 * + `cost_ledger`. Never mutates `app.products.category_slug`.
 */
export async function recordCategorySuggestionsIdempotent(
  sql: CategorizationSql,
  input: RecordCategorySuggestionsIdempotentInput
): Promise<{ status: number; body: RecordCategorySuggestionsBatchResult }> {
  const taxonomyVersion = input.taxonomyVersion ?? 'v0.4'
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
      body: prior.responseBody as RecordCategorySuggestionsBatchResult,
    }
  }

  const [taxonomy, categories, run, quarantined, modelRel, revision] = await Promise.all([
    findTaxonomyVersion(sql, taxonomyVersion),
    listCategories(sql, taxonomyVersion),
    findRun(sql, input.runId),
    hasQuarantine(sql, input.runId),
    findModelReleaseById(sql, input.modelReleaseId),
    input.revisionId != null
      ? getCampaignRevision(sql, input.revisionId)
      : Promise.resolve(undefined),
  ])

  if (taxonomy === null) {
    throw new InvalidTaxonomyError(taxonomyVersion)
  }
  const validSlugs = new Set(categories.map((c) => c.slug))
  for (const s of input.suggestions) {
    if (!validSlugs.has(s.suggestedSlug)) {
      throw new InvalidCategorySlugError(s.suggestedSlug, taxonomyVersion)
    }
    if (s.productId == null && s.extractionItemId == null) {
      throw new CategoryTargetNotFoundError(
        'each category suggestion must specify productId or extractionItemId'
      )
    }
  }
  if (run === null) {
    throw new RunNotFoundError(input.runId)
  }
  if (quarantined) {
    throw new RunQuarantinedError(input.runId)
  }
  if (modelRel === null) {
    throw new CategoryReleaseNotFoundError(input.modelReleaseId)
  }
  if (input.revisionId != null && revision === null) {
    throw new CampaignRevisionNotFoundError(input.revisionId)
  }

  // Validate referenced productIds and extractionItemIds exist before transaction.
  const uniqueProductIds = [
    ...new Set(input.suggestions.map((s) => s.productId).filter((id): id is string => id != null)),
  ]
  const uniqueItemIds = [
    ...new Set(
      input.suggestions.map((s) => s.extractionItemId).filter((id): id is string => id != null)
    ),
  ]
  for (const pid of uniqueProductIds) {
    if ((await findProductById(sql, pid)) === null) {
      throw new CategoryTargetNotFoundError(`product ${pid} does not exist`)
    }
  }
  for (const itemId of uniqueItemIds) {
    if ((await findExtractionItemById(sql, itemId)) === null) {
      throw new CategoryTargetNotFoundError(`extraction item ${itemId} does not exist`)
    }
  }

  try {
    return await sql.begin(async (tx) => {
      const lockedRun = await lockRun(tx, input.runId)
      if (lockedRun === null) {
        throw new RunNotFoundError(input.runId)
      }
      if (await hasQuarantine(tx, input.runId)) {
        throw new RunQuarantinedError(input.runId)
      }

      const { call } = await recordProviderCallWithCost(tx, {
        runId: input.runId,
        revisionId: input.revisionId ?? null,
        capability: 'categorize_decision',
        modelReleaseId: input.modelReleaseId,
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

      for (const extraCall of input.additionalProviderCalls ?? []) {
        await recordProviderCallWithCost(tx, {
          runId: input.runId,
          revisionId: input.revisionId ?? null,
          capability: extraCall.capability ?? 'categorize_decision_multimodal',
          modelReleaseId: input.modelReleaseId,
          externalInteractionId: extraCall.externalInteractionId ?? null,
          status: extraCall.status,
          inputTokens: extraCall.inputTokens,
          outputTokens: extraCall.outputTokens,
          thinkingTokens: extraCall.thinkingTokens,
          cachedInputTokens: extraCall.cachedInputTokens,
          latencyMs: extraCall.latencyMs,
          estimatedCostUsd: extraCall.estimatedCostUsd,
          pricingVersion: extraCall.pricingVersion,
        })
      }

      const results: RecordedCategorySuggestionResult[] = []
      for (const s of input.suggestions) {
        const productId = s.productId ?? null
        const extractionItemId = s.extractionItemId ?? null

        let suggestion: CategorySuggestionRow | null = null
        let cached = false
        let reviewTaskOpened = false

        if (productId !== null) {
          const existing = await findSuggestionByProduct(tx, { productId, taxonomyVersion })
          if (existing !== null) {
            suggestion = existing
            cached = true
          }
        }

        if (suggestion === null) {
          const inserted = await insertCategorySuggestionIfAbsent(tx, {
            id: newId(),
            productId,
            extractionItemId,
            taxonomyVersion,
            suggestedSlug: s.suggestedSlug,
            confidence: s.confidence,
            probabilities: s.probabilities ?? null,
            inputModality: s.inputModality ?? 'text_only',
            providerCallId: call.id,
          })

          if (inserted === null) {
            const existing = await findSuggestionByProduct(tx, {
              productId: productId as string,
              taxonomyVersion,
            })
            if (existing === null) {
              throw new Error(
                `category suggestion for (${productId}, ${taxonomyVersion}) missing after conflict`
              )
            }
            suggestion = existing
            cached = true
          } else {
            suggestion = inserted
            if (inserted.lowConfidence) {
              const subjectType = productId !== null ? 'product' : 'extraction_item'
              const subjectId = (productId ?? extractionItemId) as string
              const existingTask = await findOpenReviewTask(tx, {
                queue: 'category',
                subjectType,
                subjectId,
              })
              if (existingTask === null) {
                try {
                  await tx.savepoint(async (sp) => {
                    await insertReviewTask(sp, {
                      id: newId(),
                      queue: 'category',
                      subjectType,
                      subjectId,
                    })
                  })
                  reviewTaskOpened = true
                } catch (error) {
                  if ((error as { code?: string }).code !== '23505') {
                    throw error
                  }
                }
              }
            }
          }
        }

        results.push({
          suggestionId: suggestion.id,
          productId: suggestion.productId,
          extractionItemId: suggestion.extractionItemId,
          taxonomyVersion: suggestion.taxonomyVersion,
          suggestedSlug: suggestion.suggestedSlug,
          confidence: suggestion.confidence,
          lowConfidence: suggestion.lowConfidence,
          status: suggestion.status,
          cached,
          reviewTaskOpened,
          inputModality: suggestion.inputModality,
        })
      }

      const body: RecordCategorySuggestionsBatchResult = {
        providerCallId: call.id,
        results,
      }
      await insertIngestRequest(tx, {
        clientId: CLIENT_ID_PIPELINE,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        route: input.route,
        body: input.requestBody,
        responseStatus: 201,
        responseBody: body,
        runId: input.runId,
      })

      return { status: 201, body }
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
          body: stored.responseBody as RecordCategorySuggestionsBatchResult,
        }
      }
    }
    throw error
  }
}
