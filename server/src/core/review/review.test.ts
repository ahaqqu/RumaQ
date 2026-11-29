import { expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { syntheticActor } from '../../../test-support/fixtures/registry'
import { newId } from '../../domain'
import {
  decideReviewTask,
  DuplicateOpenTaskError,
  openReviewTask,
  TaskVersionConflictError,
} from './index'

describePg('the review queues and the decision ledger', () => {
  test('one open task per subject: the second open task for the same queue and subject is refused (23505)', async () => {
    const db = pgDb()
    const subjectId = newId()
    const first = await openReviewTask(db.app, {
      queue: 'fixture-queue',
      subjectType: 'fixture-subject',
      subjectId,
    })
    expect(first.taskId).toBeDefined()
    const error = await openReviewTask(db.app, {
      queue: 'fixture-queue',
      subjectType: 'fixture-subject',
      subjectId,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(DuplicateOpenTaskError)
    // The partial index speaks on the raw face too.
    const rawError = await db.app`
      insert into app.review_tasks (id, queue, subject_type, subject_id, state)
      values (${newId()}::uuid, 'fixture-queue', 'fixture-subject', ${subjectId}::uuid, 'open')`.catch(
      (e) => e
    )
    expect((rawError as { code?: string }).code).toBe('23505')
  })

  test('a decision records the expected version; a moved task version refuses the decision', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000003')
    const { taskId } = await openReviewTask(db.app, {
      queue: 'fixture-queue',
      subjectType: 'fixture-subject',
      subjectId: newId(),
      createdBy: actor.userId,
    })
    // Bump the task's version without deciding it: a raw update (the guard
    // trigger bumps the version on any update).
    await db.app`
      update app.review_tasks set created_at = created_at where id = ${taskId}::uuid`
    const stale = await decideReviewTask(db.app, {
      taskId,
      decision: 'fixture-decision',
      expectedVersion: 1,
      actor,
      before: { state: 'open' },
      after: { state: 'decided' },
    }).catch((e) => e)
    expect(stale).toBeInstanceOf(TaskVersionConflictError)
    const decisions = await db.app`
      select 1 from app.review_decisions where task_id = ${taskId}::uuid`
    expect(decisions.length).toBe(0)
    // Deciding at the version it read records the expected version and the
    // named actor on the row.
    await decideReviewTask(db.app, {
      taskId,
      decision: 'fixture-decision',
      expectedVersion: 2,
      actor,
      before: { state: 'open' },
      after: { state: 'decided' },
    })
    const rows = await db.app`
      select decision, actor_user_id, expected_version, before, after
      from app.review_decisions
      where task_id = ${taskId}::uuid`
    expect(rows.length).toBe(1)
    const row = rows[0] as {
      decision: string
      actor_user_id: string
      expected_version: number
      before: unknown
      after: unknown
    }
    expect(row.decision).toBe('fixture-decision')
    expect(row.actor_user_id).toBe(actor.userId)
    expect(Number(row.expected_version)).toBe(2)
    expect(row.before).toEqual({ state: 'open' })
    expect(row.after).toEqual({ state: 'decided' })
  })

  test('deciding a decided task is refused', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000004')
    const { taskId } = await openReviewTask(db.app, {
      queue: 'fixture-queue',
      subjectType: 'fixture-subject',
      subjectId: newId(),
    })
    await decideReviewTask(db.app, {
      taskId,
      decision: 'first',
      expectedVersion: 1,
      actor,
    })
    const error = await decideReviewTask(db.app, {
      taskId,
      decision: 'second',
      expectedVersion: 1,
      actor,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(TaskVersionConflictError)
    const decisions = await db.app`
      select 1 from app.review_decisions where task_id = ${taskId}::uuid`
    expect(decisions.length).toBe(1)
  })

  test('the decision ledger denies mutation as rumaq_app (42501)', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000005')
    const { taskId } = await openReviewTask(db.app, {
      queue: 'fixture-queue',
      subjectType: 'fixture-subject',
      subjectId: newId(),
    })
    await decideReviewTask(db.app, {
      taskId,
      decision: 'fixture-decision',
      expectedVersion: 1,
      actor,
    })
    const probes = [
      'update app.review_decisions set decision = decision',
      'delete from app.review_decisions',
    ] as const
    for (const probe of probes) {
      const error = await db.app.unsafe(probe).catch((e) => e)
      expect((error as { code?: string }).code).toBe('42501')
    }
  })

  test("a decision's effect commits with it or not at all", async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000006')
    // The effect throws: the task update and the decision both roll back —
    // the task is still open at the version the caller read.
    const { taskId } = await openReviewTask(db.app, {
      queue: 'fixture-queue',
      subjectType: 'fixture-subject',
      subjectId: newId(),
    })
    const failed = await decideReviewTask(db.app, {
      taskId,
      decision: 'fixture-decision',
      expectedVersion: 1,
      actor,
      effect: async () => {
        throw new Error('effect failure')
      },
    }).catch((e) => e)
    expect((failed as Error).message).toBe('effect failure')
    const rolledBack = await db.app`
      select state, version from app.review_tasks where id = ${taskId}::uuid`
    expect((rolledBack[0] as { state: string; version: number }).state).toBe('open')
    expect(Number((rolledBack[0] as { state: string; version: number }).version)).toBe(1)
    const decisions = await db.app`
      select 1 from app.review_decisions where task_id = ${taskId}::uuid`
    expect(decisions.length).toBe(0)
    // The effect succeeds: the task, the decision and the effect commit
    // together (the effect's own update rides the same transaction and the
    // guard bumps the version once more).
    const { taskId: secondTaskId } = await openReviewTask(db.app, {
      queue: 'fixture-queue',
      subjectType: 'fixture-subject',
      subjectId: newId(),
    })
    await decideReviewTask(db.app, {
      taskId: secondTaskId,
      decision: 'fixture-decision',
      expectedVersion: 1,
      actor,
      effect: async (tx, task) => {
        await tx`update app.review_tasks set created_at = created_at where id = ${task.id}::uuid`
      },
    })
    const committed = await db.app`
      select state, version from app.review_tasks where id = ${secondTaskId}::uuid`
    expect((committed[0] as { state: string; version: number }).state).toBe('decided')
    expect(Number((committed[0] as { state: string; version: number }).version)).toBe(3)
  })
})
