import { newId } from '../../domain'
import { withTenant } from '../../platform/db'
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
import {
  decideSuggestionRow,
  findProductCategoryState,
  findSuggestionByProduct,
  insertCategorySuggestionIfAbsent,
  updateProductCategorySlug,
  type CategorizationSql,
  type CategorizationSqlOrTx,
  type CategorizationTx,
  type CategorySuggestionRow,
} from './repository'

export class ProductNotFoundForCategoryError extends Error {
  readonly name = 'ProductNotFoundForCategoryError'

  constructor(productId: string) {
    super(`product ${productId} does not exist`)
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

/**
 * Human-only category approval/override: updates `app.products.category_slug`,
 * records a `review_decisions` row, and marks any pending suggestion `accepted`
 * or `overridden`.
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
  const taxonomyVersion = input.taxonomyVersion ?? 'v0.4'
  let decisionId = ''
  let suggestionStatus: 'accepted' | 'overridden' | null = null

  const applyEffect = async (tx: CategorizationTx, explicitDecisionId?: string) => {
    const state = await findProductCategoryState(tx, {
      productId: input.productId,
      taxonomyVersion,
    })
    if (state === null) {
      throw new ProductNotFoundForCategoryError(input.productId)
    }
    const pending = state.suggestion?.status === 'pending' ? state.suggestion : null
    const idForDecision =
      explicitDecisionId ??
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
    decisionId = idForDecision

    if (pending !== null) {
      suggestionStatus = pending.suggestedSlug === input.categorySlug ? 'accepted' : 'overridden'
      await decideSuggestionRow(tx, {
        suggestionId: pending.id,
        status: suggestionStatus,
        decidedBy: input.actor.userId,
        decisionId: idForDecision,
      })
    }

    await updateProductCategorySlug(tx, {
      productId: input.productId,
      categorySlug: input.categorySlug,
    })
  }

  if (input.taskId !== undefined && input.expectedVersion !== undefined) {
    await decideReviewTask(sql, {
      taskId: input.taskId,
      decision: 'set_category',
      expectedVersion: input.expectedVersion,
      actor: input.actor,
      after: { productId: input.productId, categorySlug: input.categorySlug },
      effect: async (tx, _task, decidedId) => {
        await applyEffect(tx, decidedId)
      },
    })
  } else {
    await sql.begin(async (tx) => withTenant(tx, input.actor, (tx2) => applyEffect(tx2)))
  }

  return { decisionId, suggestionStatus }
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
  const taxonomyVersion = input.taxonomyVersion ?? 'v0.4'
  let decisionId = ''

  const applyEffect = async (tx: CategorizationTx, explicitDecisionId?: string) => {
    const state = await findProductCategoryState(tx, {
      productId: input.productId,
      taxonomyVersion,
    })
    if (state === null) {
      throw new ProductNotFoundForCategoryError(input.productId)
    }
    const pending = state.suggestion?.status === 'pending' ? state.suggestion : null
    const idForDecision =
      explicitDecisionId ??
      (await resolveCategoryDecisionId(tx, {
        productId: input.productId,
        decision: 'leave_uncategorized',
        actor: input.actor,
        before: { categorySlug: state.categorySlug, suggestedSlug: pending?.suggestedSlug ?? null },
        after: { categorySlug: null },
      }))
    decisionId = idForDecision

    if (pending !== null) {
      await decideSuggestionRow(tx, {
        suggestionId: pending.id,
        status: 'rejected',
        decidedBy: input.actor.userId,
        decisionId: idForDecision,
      })
    }

    await updateProductCategorySlug(tx, {
      productId: input.productId,
      categorySlug: null,
    })
  }

  if (input.taskId !== undefined && input.expectedVersion !== undefined) {
    await decideReviewTask(sql, {
      taskId: input.taskId,
      decision: 'leave_uncategorized',
      expectedVersion: input.expectedVersion,
      actor: input.actor,
      after: { productId: input.productId, categorySlug: null },
      effect: async (tx, _task, decidedId) => {
        await applyEffect(tx, decidedId)
      },
    })
  } else {
    await sql.begin(async (tx) => withTenant(tx, input.actor, (tx2) => applyEffect(tx2)))
  }

  return { decisionId }
}
