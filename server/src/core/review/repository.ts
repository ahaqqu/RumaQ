import postgres, { type Sql, type TransactionSql } from 'postgres'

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

export async function listOpenReviewTasksForSubject(
  sql: ReviewSqlOrTx,
  { subjectType, subjectId }: { subjectType: string; subjectId: string }
): Promise<ReviewTaskRow[]> {
  const rows = await sql`
    select id, queue, subject_type, subject_id, state, version
    from app.review_tasks
    where subject_type = ${subjectType}
      and subject_id = ${subjectId}::uuid
      and state = 'open'
    order by id asc`
  return rows.map((raw) => {
    const r = raw as {
      id: string
      queue: string
      subject_type: string
      subject_id: string
      state: string
      version: number
    }
    return {
      id: r.id,
      queue: r.queue,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      state: r.state,
      version: Number(r.version),
    }
  })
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

// Reopens a decided task at the version the caller read; the guard trigger
// bumps the version, and the partial index review_tasks_one_open prevents a
// second open task for the same (queue, subject_type, subject_id).
export async function reopenReviewTask(
  tx: ReviewSqlOrTx,
  { taskId, expectedVersion }: { taskId: string; expectedVersion: number }
): Promise<boolean> {
  const rows = await tx`
    update app.review_tasks
    set state = 'open'
    where id = ${taskId}::uuid and state = 'decided' and version = ${expectedVersion}::int
    returning id`
  return rows.length === 1
}

export interface ReviewDecisionRow {
  id: string
  taskId: string
  decision: string
  actorUserId: string
  expectedVersion: number
  before: unknown
  after: unknown
  recordedAt: Date
}

export interface ReviewQueueCounts {
  coverage: number
  extraction: number
  identity: number
  category: number
  publication: number
  totalOpen: number
}

export async function listOpenReviewQueueCounts(sql: ReviewSqlOrTx): Promise<ReviewQueueCounts> {
  const rows = await sql`
    select queue, count(*)::int as cnt
    from app.review_tasks
    where state = 'open'
      and queue in ('coverage', 'extraction', 'identity', 'category', 'publication')
    group by queue`
  const counts: ReviewQueueCounts = {
    coverage: 0,
    extraction: 0,
    identity: 0,
    category: 0,
    publication: 0,
    totalOpen: 0,
  }
  for (const raw of rows) {
    const r = raw as { queue: keyof Omit<ReviewQueueCounts, 'totalOpen'>; cnt: number }
    const n = Number(r.cnt)
    counts[r.queue] = n
    counts.totalOpen += n
  }
  return counts
}

export async function listReviewTasks(
  sql: ReviewSqlOrTx,
  input: {
    queue?: string
    state?: 'open' | 'decided' | 'all'
    limit?: number
  } = {}
): Promise<Array<ReviewTaskRow & { createdAt: Date }>> {
  const stateFilter = input.state ?? 'open'
  const limit = input.limit ?? 50
  const rows = await sql`
    select id, queue, subject_type, subject_id, state, version, created_at
    from app.review_tasks
    where (${input.queue ?? null}::text is null or queue = ${input.queue ?? null})
      and (${stateFilter}::text = 'all' or state = ${stateFilter})
      and queue in ('coverage', 'extraction', 'identity', 'category', 'publication')
    order by created_at asc, id asc
    limit ${limit}::int`
  return rows.map((raw) => {
    const r = raw as {
      id: string
      queue: string
      subject_type: string
      subject_id: string
      state: string
      version: number
      created_at: Date
    }
    return {
      id: r.id,
      queue: r.queue,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      state: r.state,
      version: Number(r.version),
      createdAt: new Date(r.created_at),
    }
  })
}

export async function listReviewDecisionsForTask(
  sql: ReviewSqlOrTx,
  taskId: string
): Promise<ReviewDecisionRow[]> {
  const rows = await sql`
    select id, task_id, decision, actor_user_id, expected_version, before, after, recorded_at
    from app.review_decisions
    where task_id = ${taskId}::uuid
    order by recorded_at asc, id asc`
  return rows.map((raw) => {
    const r = raw as {
      id: string
      task_id: string
      decision: string
      actor_user_id: string
      expected_version: number
      before: unknown
      after: unknown
      recorded_at: Date
    }
    return {
      id: r.id,
      taskId: r.task_id,
      decision: r.decision,
      actorUserId: r.actor_user_id,
      expectedVersion: Number(r.expected_version),
      before: r.before,
      after: r.after,
      recordedAt: new Date(r.recorded_at),
    }
  })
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
      ${row.before === undefined ? null : tx.json(row.before as postgres.JSONValue)}::jsonb,
      ${row.after === undefined ? null : tx.json(row.after as postgres.JSONValue)}::jsonb
    )`
}
