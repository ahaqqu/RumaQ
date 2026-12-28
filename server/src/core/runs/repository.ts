import postgres, { type Sql, type TransactionSql } from 'postgres'
import type { CommandKind, RunState, ScheduledTickStatusWire, SourceMode } from '../../contract'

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

export type HealthRunCommandKind = 'discover' | 'extract' | 'reprocess'

export interface LatestRunHealthRow {
  runId: string
  storeCode: string
  commandKind: HealthRunCommandKind
  status: RunState
  pipelineReleaseRef: string
  revisionId: string | null
  quarantined: boolean
  createdAt: Date
  latestEvent: {
    seq: number
    eventType: string
    recordedAt: Date
    payload: Record<string, unknown>
  } | null
}

function normalizeEventPayload(value: unknown): Record<string, unknown> {
  let parsed = value
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      return {}
    }
  }
  if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return parsed as Record<string, unknown>
  }
  return {}
}

export async function listLatestRunsByStoreCodes(
  sql: RunsSqlOrTx,
  storeCodes: string[]
): Promise<LatestRunHealthRow[]> {
  if (storeCodes.length === 0) return []
  const rows = await sql`
    select
      latest.id as run_id,
      latest.store_code,
      latest.command_kind,
      latest.status::text as status,
      latest.pipeline_release_ref,
      case
        when (latest.config->>'revisionId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          then (latest.config->>'revisionId')
        else null
      end as revision_id,
      latest.created_at,
      exists (
        select 1
        from app.run_events qe
        where qe.run_id = latest.id
          and qe.event_type = 'artifact.corrupted'
      ) as quarantined,
      le.seq as latest_event_seq,
      le.event_type as latest_event_type,
      le.recorded_at as latest_event_recorded_at,
      le.payload as latest_event_payload
    from (
      select distinct on (pr.config->>'storeCode', pr.command_kind)
        pr.id,
        pr.config->>'storeCode' as store_code,
        pr.command_kind,
        pr.status,
        pr.pipeline_release_ref,
        pr.config,
        pr.created_at
      from app.pipeline_runs pr
      where pr.command_kind in ('discover', 'extract', 'reprocess')
        and (pr.config->>'storeCode') = any(${storeCodes}::text[])
      order by pr.config->>'storeCode', pr.command_kind, pr.created_at desc, pr.id desc
    ) latest
    left join lateral (
      select re.seq, re.event_type, re.recorded_at, re.payload
      from app.run_events re
      where re.run_id = latest.id
      order by re.seq desc
      limit 1
    ) le on true
    order by latest.store_code asc, latest.command_kind asc`

  return rows.map((raw) => {
    const r = raw as {
      run_id: string
      store_code: string
      command_kind: HealthRunCommandKind
      status: RunState
      pipeline_release_ref: string
      revision_id: string | null
      created_at: Date
      quarantined: boolean
      latest_event_seq: number | null
      latest_event_type: string | null
      latest_event_recorded_at: Date | null
      latest_event_payload: unknown
    }
    return {
      runId: r.run_id,
      storeCode: r.store_code,
      commandKind: r.command_kind,
      status: r.status,
      pipelineReleaseRef: r.pipeline_release_ref,
      revisionId: r.revision_id,
      quarantined: Boolean(r.quarantined),
      createdAt: new Date(r.created_at),
      latestEvent:
        r.latest_event_seq !== null &&
        r.latest_event_type !== null &&
        r.latest_event_recorded_at !== null
          ? {
              seq: Number(r.latest_event_seq),
              eventType: r.latest_event_type,
              recordedAt: new Date(r.latest_event_recorded_at),
              payload: normalizeEventPayload(r.latest_event_payload),
            }
          : null,
    }
  })
}

export interface InsertScheduledTickEventInput {
  id: string
  storeSourceId: string
  storeCode: string
  status: ScheduledTickStatusWire
  exitCode: 0 | 1 | 2 | 3
  reason: string
  sentinelOrErrorCode: string | null
  errorMessage: string | null
  runModeObserved: SourceMode | null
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

export interface LatestScheduledTickRow {
  id: string
  storeSourceId: string
  storeCode: string
  status: ScheduledTickStatusWire
  exitCode: number
  reason: string
  sentinelOrErrorCode: string | null
  errorMessage: string | null
  runModeObserved: SourceMode | null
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
  recordedAt: Date
}

export async function insertScheduledTickEvent(
  sql: RunsSqlOrTx,
  input: InsertScheduledTickEventInput
): Promise<{
  id: string
  storeSourceId: string
  storeCode: string
  status: ScheduledTickStatusWire
  recordedAt: Date
}> {
  const rows = await sql`
    insert into app.scheduled_tick_events (
      id,
      store_source_id,
      store_code,
      status,
      exit_code,
      reason,
      sentinel_or_error_code,
      error_message,
      run_mode_observed,
      duration_ms,
      revisions_found,
      revisions_skipped,
      revisions_extracted,
      offers_published,
      tiles_held,
      non_promo_detected,
      spend_usd,
      max_spend_usd,
      calls_used,
      pipeline_release_ref,
      recorded_at
    ) values (
      ${input.id}::uuid,
      ${input.storeSourceId}::uuid,
      ${input.storeCode},
      ${input.status},
      ${input.exitCode},
      ${input.reason},
      ${input.sentinelOrErrorCode},
      ${input.errorMessage},
      ${input.runModeObserved},
      ${input.durationMs},
      ${input.revisionsFound},
      ${input.revisionsSkipped},
      ${input.revisionsExtracted},
      ${input.offersPublished},
      ${input.tilesHeld},
      ${input.nonPromoDetected},
      ${input.spendUsd},
      ${input.maxSpendUsd},
      ${input.callsUsed},
      ${input.pipelineReleaseRef},
      ${input.recordedAt}::timestamptz
    )
    returning id, store_source_id, store_code, status, recorded_at`
  const r = rows[0] as {
    id: string
    store_source_id: string
    store_code: string
    status: ScheduledTickStatusWire
    recorded_at: Date
  }
  return {
    id: r.id,
    storeSourceId: r.store_source_id,
    storeCode: r.store_code,
    status: r.status,
    recordedAt: new Date(r.recorded_at),
  }
}

export async function listLatestScheduledTicksByStoreIds(
  sql: RunsSqlOrTx,
  storeSourceIds: string[]
): Promise<LatestScheduledTickRow[]> {
  if (storeSourceIds.length === 0) return []
  const rows = await sql`
    select distinct on (store_source_id)
      id,
      store_source_id,
      store_code,
      status,
      exit_code,
      reason,
      sentinel_or_error_code,
      error_message,
      run_mode_observed,
      duration_ms,
      revisions_found,
      revisions_skipped,
      revisions_extracted,
      offers_published,
      tiles_held,
      non_promo_detected,
      spend_usd::text as spend_usd,
      max_spend_usd::text as max_spend_usd,
      calls_used,
      pipeline_release_ref,
      recorded_at
    from app.scheduled_tick_events
    where store_source_id = any(${storeSourceIds}::uuid[])
    order by store_source_id, recorded_at desc, id desc`

  return rows.map((raw) => {
    const r = raw as {
      id: string
      store_source_id: string
      store_code: string
      status: ScheduledTickStatusWire
      exit_code: number
      reason: string
      sentinel_or_error_code: string | null
      error_message: string | null
      run_mode_observed: SourceMode | null
      duration_ms: number
      revisions_found: number
      revisions_skipped: number
      revisions_extracted: number
      offers_published: number
      tiles_held: number
      non_promo_detected: number
      spend_usd: string
      max_spend_usd: string | null
      calls_used: number
      pipeline_release_ref: string
      recorded_at: Date
    }
    return {
      id: r.id,
      storeSourceId: r.store_source_id,
      storeCode: r.store_code,
      status: r.status,
      exitCode: Number(r.exit_code),
      reason: r.reason,
      sentinelOrErrorCode: r.sentinel_or_error_code,
      errorMessage: r.error_message,
      runModeObserved: r.run_mode_observed,
      durationMs: Number(r.duration_ms),
      revisionsFound: Number(r.revisions_found),
      revisionsSkipped: Number(r.revisions_skipped),
      revisionsExtracted: Number(r.revisions_extracted),
      offersPublished: Number(r.offers_published),
      tilesHeld: Number(r.tiles_held),
      nonPromoDetected: Number(r.non_promo_detected),
      spendUsd: Number(r.spend_usd),
      maxSpendUsd: r.max_spend_usd === null ? null : Number(r.max_spend_usd),
      callsUsed: Number(r.calls_used),
      pipelineReleaseRef: r.pipeline_release_ref,
      recordedAt: new Date(r.recorded_at),
    }
  })
}
