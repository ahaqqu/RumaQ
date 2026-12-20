import postgres, { type Sql, type TransactionSql } from 'postgres'
import type { CommandKind } from '../../contract'

// The runs tables' only SQL home (architecture rule R3). No R7 table carries
// a tenant key, so no withTenant anywhere (the evidence precedent).
// `RunsSql` is a re-exported `Sql` type so the service, modules and
// entrypoints need no `postgres` import (only SQL homes may name it).
export type RunsSql = Sql
export type RunsTx = TransactionSql
export type RunsSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

// The five-command vocabulary is kernel-first at the wire-contract cut
// (contract/runs.ts's commandKindSchema — the ingest wire validates it and
// this type is its code-side face). Storage stays text — this only narrows
// what the code may write; the migration's CHECK enforces the same set.
export type { CommandKind }

export interface RunRow {
  id: string
  commandKind: string
  status: string
  pipelineReleaseRef: string
  nextEventSeq: number
}

// status is always born 'queued' — the state machine's only entry point.
export async function insertRun(
  sql: RunsSqlOrTx,
  run: {
    id: string
    commandKind: CommandKind
    pipelineReleaseRef: string
    config: Record<string, unknown>
  }
): Promise<void> {
  await sql`
    insert into app.pipeline_runs (id, command_kind, status, pipeline_release_ref, config)
    values (
      ${run.id}::uuid,
      ${run.commandKind},
      'queued'::app.run_state,
      ${run.pipelineReleaseRef},
      ${sql.json(run.config as postgres.JSONValue)}::jsonb
    )`
}

function rowToRun(row: unknown): RunRow | null {
  const r = row as
    | {
        id: string
        command_kind: string
        status: string
        pipeline_release_ref: string
        next_event_seq: number
      }
    | undefined
  if (r === undefined) {
    return null
  }
  return {
    id: r.id,
    commandKind: r.command_kind,
    status: r.status,
    pipelineReleaseRef: r.pipeline_release_ref,
    nextEventSeq: Number(r.next_event_seq),
  }
}

export async function findRun(sql: RunsSqlOrTx, runId: string): Promise<RunRow | null> {
  const rows = await sql`
    select id, command_kind, status, pipeline_release_ref, next_event_seq
    from app.pipeline_runs where id = ${runId}::uuid`
  return rowToRun(rows[0])
}

// The advance's serialization point: the FOR UPDATE row lock makes two
// concurrent advances of one run serialize here; the second then fails the
// state trigger's transition check (and any quarantine check re-read).
export async function lockRun(sql: RunsSqlOrTx, runId: string): Promise<RunRow | null> {
  const rows = await sql`
    select id, command_kind, status, pipeline_release_ref, next_event_seq
    from app.pipeline_runs where id = ${runId}::uuid for update`
  return rowToRun(rows[0])
}

// The two triggers validate (identity immutability, transition legality);
// the trigger's 23514 is mapped to IllegalTransitionError one layer up, in
// the service — this file imports no service symbol, so the feature's
// import graph stays acyclic (R12).
export async function updateRunStatus(
  sql: RunsTx,
  { runId, to }: { runId: string; to: string }
): Promise<void> {
  await sql`
    update app.pipeline_runs set status = ${to}::app.run_state where id = ${runId}::uuid`
}

// No `seq` column in the column list, ever: the BEFORE INSERT trigger
// assigns it from the parent's counter under a row lock, so two concurrent
// appends for one run serialize and get distinct seqs. Accepts a pool sql
// or a transaction: the quarantine event is written on the pool after a
// failed register (it must survive the refused request); the accepted event
// rides the caller's transaction where one exists.
export async function appendRunEvent(
  sql: RunsSqlOrTx,
  { runId, eventType, payload }: { runId: string; eventType: string; payload: unknown }
): Promise<{ seq: number; recordedAt: Date }> {
  const rows = await sql`
    insert into app.run_events (run_id, event_type, payload)
    values (${runId}::uuid, ${eventType}, ${sql.json(payload as postgres.JSONValue)}::jsonb)
    returning seq, recorded_at`
  const row = rows[0] as { seq: number; recorded_at: Date }
  return { seq: Number(row.seq), recordedAt: new Date(row.recorded_at) }
}

export async function hasQuarantine(sql: RunsSqlOrTx, runId: string): Promise<boolean> {
  const rows = await sql`
    select exists (
      select 1 from app.run_events
      where run_id = ${runId}::uuid and event_type = 'artifact.corrupted'
    ) as quarantined`
  return (rows[0] as { quarantined: boolean } | undefined)?.quarantined === true
}
