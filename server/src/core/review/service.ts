import { newId } from '../../domain'
import { withTenant } from '../../platform/db'
import {
  closeReviewTask,
  findReviewTaskById,
  insertReviewDecision,
  insertReviewTask,
  reopenReviewTask,
  type ReviewSql,
  type ReviewTaskRow,
  type ReviewTx,
} from './repository'

export class DuplicateOpenTaskError extends Error {
  readonly name = 'DuplicateOpenTaskError'

  constructor(queue: string, subjectType: string, subjectId: string) {
    super(
      `queue ${queue} already holds an open task for ${subjectType} ${subjectId} (one open task per subject)`
    )
  }
}

export class TaskNotFoundError extends Error {
  readonly name = 'TaskNotFoundError'

  constructor(taskId: string) {
    super(`review task ${taskId} does not exist`)
  }
}

export class TaskVersionConflictError extends Error {
  readonly name = 'TaskVersionConflictError'

  constructor(taskId: string, expectedVersion: number) {
    super(
      `review task ${taskId} moved concurrently: the expected version ${expectedVersion} did not match`
    )
  }
}

export interface ReviewActor {
  userId: string
  role?: string
  requestId?: string
}

export async function openReviewTask(
  sql: ReviewSql,
  input: { queue: string; subjectType: string; subjectId: string; createdBy?: string }
): Promise<{ taskId: string }> {
  const taskId = newId()
  try {
    await insertReviewTask(sql, { id: taskId, ...input })
  } catch (error) {
    // 23505 from the partial index review_tasks_one_open: one open task
    // per (queue, subject_type, subject_id).
    if ((error as { code?: string }).code === '23505') {
      throw new DuplicateOpenTaskError(input.queue, input.subjectType, input.subjectId)
    }
    throw error
  }
  return { taskId }
}

export async function decideReviewTaskTx(
  tx: ReviewTx,
  input: {
    taskId: string
    decision: string
    expectedVersion: number
    actor: ReviewActor
    before?: unknown
    after?: unknown
    decisionId?: string
    effect?: (tx: ReviewTx, task: ReviewTaskRow, decisionId: string) => Promise<void>
  }
): Promise<{ decisionId: string; task: ReviewTaskRow }> {
  const decisionId = input.decisionId ?? newId()
  const task = await findReviewTaskById(tx, input.taskId)
  if (task === null) {
    throw new TaskNotFoundError(input.taskId)
  }
  const ok = await closeReviewTask(tx, {
    taskId: input.taskId,
    expectedVersion: input.expectedVersion,
  })
  if (!ok) {
    // Decided already, or the version moved under the caller.
    throw new TaskVersionConflictError(input.taskId, input.expectedVersion)
  }
  await insertReviewDecision(tx, {
    id: decisionId,
    taskId: input.taskId,
    decision: input.decision,
    actorUserId: input.actor.userId,
    expectedVersion: input.expectedVersion,
    before: input.before,
    after: input.after,
  })
  await input.effect?.(tx, task, decisionId)
  return { decisionId, task }
}

export async function reopenReviewTaskTx(
  tx: ReviewTx,
  input: {
    taskId: string
    expectedVersion: number
    actor: ReviewActor
    decision: string
    before?: unknown
    after?: unknown
    decisionId?: string
    effect?: (tx: ReviewTx, task: ReviewTaskRow, decisionId: string) => Promise<void>
  }
): Promise<{ decisionId: string; task: ReviewTaskRow }> {
  const decisionId = input.decisionId ?? newId()
  const task = await findReviewTaskById(tx, input.taskId)
  if (task === null) {
    throw new TaskNotFoundError(input.taskId)
  }
  let ok: boolean
  try {
    ok = await reopenReviewTask(tx, {
      taskId: input.taskId,
      expectedVersion: input.expectedVersion,
    })
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      throw new DuplicateOpenTaskError(task.queue, task.subjectType, task.subjectId)
    }
    throw error
  }
  if (!ok) {
    throw new TaskVersionConflictError(input.taskId, input.expectedVersion)
  }
  await insertReviewDecision(tx, {
    id: decisionId,
    taskId: input.taskId,
    decision: input.decision,
    actorUserId: input.actor.userId,
    expectedVersion: input.expectedVersion,
    before: input.before,
    after: input.after,
  })
  await input.effect?.(tx, task, decisionId)
  return { decisionId, task }
}

// One transaction: the task, the decision and the effect commit together
// or not at all. The actor and the expected version are recorded on the
// decision row (the §4.2 evidence); the effect is the caller's
// same-transaction consequence (R8 uses it for tile dispositions and offer
// acceptance; Phase 5 for everything else).
export async function decideReviewTask(
  sql: ReviewSql,
  input: {
    taskId: string
    decision: string
    expectedVersion: number
    actor: ReviewActor
    before?: unknown
    after?: unknown
    effect?: (tx: ReviewTx, task: ReviewTaskRow, decisionId: string) => Promise<void>
  }
): Promise<{ decisionId: string }> {
  const decisionId = newId()
  await sql.begin(async (tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      await decideReviewTaskTx(tx2, { ...input, decisionId })
    })
  )
  return { decisionId }
}
