import type { JSONValue, Sql, TransactionSql } from 'postgres'

// The review tables' only SQL home (architecture rule R3). The decision's
// expected_version is the task's version at decision time (§5.4 item 7's
// optimistic rule): closeReviewTask decides only an open task at the
// version it read — zero rows means a concurrent change, refused.
// `ReviewSql` is a re-exported `Sql` type so the service needs no
// `postgres` import (only SQL homes may name it).
export type ReviewSql = Sql
export type ReviewTx = TransactionSql
export type ReviewSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export async function insertReviewTask(
  sql: ReviewSqlOrTx,
  {
    id,
    queue,
    subjectType,
    subjectId,
    createdBy,
  }: { id: string; queue: string; subjectType: string; subjectId: string; createdBy?: string }
): Promise<void> {
  await sql`
    insert into app.review_tasks (id, queue, subject_type, subject_id, created_by, state)
    values (${id}::uuid, ${queue}, ${subjectType}, ${subjectId}::uuid, ${createdBy ?? null}::uuid, 'open')`
}

export interface OpenReviewTask {
  id: string
  version: number
}

export async function findOpenReviewTask(
  sql: ReviewSqlOrTx,
  { queue, subjectType, subjectId }: { queue: string; subjectType: string; subjectId: string }
): Promise<OpenReviewTask | null> {
  const rows = await sql`
    select id, version
    from app.review_tasks
    where queue = ${queue} and subject_type = ${subjectType} and subject_id = ${subjectId}::uuid
      and state = 'open'`
  const row = rows[0] as { id: string; version: number } | undefined
  if (row === undefined) {
    return null
  }
  return { id: row.id, version: Number(row.version) }
}

export interface ReviewTaskRow {
  id: string
  queue: string
  subjectType: string
  subjectId: string
  state: string
  version: number
}

export async function findReviewTaskById(
  sql: ReviewSqlOrTx,
  taskId: string
): Promise<ReviewTaskRow | null> {
  const rows = await sql`
    select id, queue, subject_type, subject_id, state, version
    from app.review_tasks
    where id = ${taskId}::uuid`
  const row = rows[0] as
    | {
        id: string
        queue: string
        subject_type: string
        subject_id: string
        state: string
        version: number
      }
    | undefined
  if (row === undefined) {
    return null
  }
  return {
    id: row.id,
    queue: row.queue,
    subjectType: row.subject_type,
    subjectId: row.subject_id,
    state: row.state,
    version: Number(row.version),
  }
}

// The guard trigger bumps the version; false on zero rows (decided
// already, or a concurrent change).
export async function closeReviewTask(
  tx: ReviewSqlOrTx,
  { taskId, expectedVersion }: { taskId: string; expectedVersion: number }
): Promise<boolean> {
  const rows = await tx`
    update app.review_tasks
    set state = 'decided'
    where id = ${taskId}::uuid and state = 'open' and version = ${expectedVersion}::int
    returning id`
  return rows.length === 1
}

export async function insertReviewDecision(
  tx: ReviewSqlOrTx,
  row: {
    id: string
    taskId: string
    decision: string
    actorUserId: string
    expectedVersion: number
    before?: unknown
    after?: unknown
  }
): Promise<void> {
  await tx`
    insert into app.review_decisions
      (id, task_id, decision, actor_user_id, expected_version, before, after)
    values (
      ${row.id}::uuid,
      ${row.taskId}::uuid,
      ${row.decision},
      ${row.actorUserId}::uuid,
      ${row.expectedVersion}::int,
      ${row.before === undefined ? null : tx.json(row.before as JSONValue)}::jsonb,
      ${row.after === undefined ? null : tx.json(row.after as JSONValue)}::jsonb
    )`
}
