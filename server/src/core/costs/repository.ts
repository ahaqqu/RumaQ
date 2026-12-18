import type { Sql, TransactionSql } from 'postgres'

// The costs/telemetry tables' only SQL home (architecture rule R3).
export type CostsSql = Sql
export type CostsTx = TransactionSql
export type CostsSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export type ProviderCapability =
  | 'ocr_extract'
  | 'canonicalize_sku'
  | 'categorize_decision'
  | 'categorize_decision_multimodal'
  | 'image_search_grounding'
export type ProviderCallStatus = 'succeeded' | 'failed'
export type ReviewQueue = 'coverage' | 'extraction' | 'identity' | 'category' | 'publication'

export interface ProviderCallRow {
  id: string
  runId: string | null
  capability: ProviderCapability
  modelReleaseId: string
  rawExtractionId: string | null
  externalInteractionId: string | null
  status: ProviderCallStatus
  inputTokens: number
  outputTokens: number
  thinkingTokens: number
  cachedInputTokens: number
  latencyMs: number
  estimatedCostUsd: number | null
  pricingVersion: string
  createdAt: Date
}

export interface CostLedgerRow {
  id: string
  runId: string
  revisionId: string | null
  providerCallId: string
  amountUsd: number | null
  recordedAt: Date
}

export interface ReviewTimeEntryRow {
  id: string
  revisionId: string
  reviewerUserId: string
  queue: ReviewQueue
  durationSeconds: number
  recordedAt: Date
}

export interface RevisionCostSummary {
  revisionId: string
  callCount: number
  succeededCalls: number
  failedCalls: number
  unknownCostCallCount: number
  /** Null whenever ANY linked provider call has `estimated_cost_usd IS NULL` ("Unknown", never `$0.00`). */
  totalCostUsd: number | null
  inputTokens: number
  outputTokens: number
  thinkingTokens: number
  cachedInputTokens: number
  reviewTimeSeconds: number
  reviewTimeByQueue: Partial<Record<ReviewQueue, number>>
}

function mapProviderCall(row: unknown): ProviderCallRow {
  const r = row as {
    id: string
    run_id: string | null
    capability: ProviderCapability
    model_release_id: string
    raw_extraction_id: string | null
    external_interaction_id: string | null
    status: ProviderCallStatus
    input_tokens: number
    output_tokens: number
    thinking_tokens: number
    cached_input_tokens: number
    latency_ms: number
    estimated_cost_usd: string | number | null
    pricing_version: string
    created_at: Date
  }
  return {
    id: r.id,
    runId: r.run_id,
    capability: r.capability,
    modelReleaseId: r.model_release_id,
    rawExtractionId: r.raw_extraction_id,
    externalInteractionId: r.external_interaction_id,
    status: r.status,
    inputTokens: Number(r.input_tokens),
    outputTokens: Number(r.output_tokens),
    thinkingTokens: Number(r.thinking_tokens),
    cachedInputTokens: Number(r.cached_input_tokens),
    latencyMs: Number(r.latency_ms),
    estimatedCostUsd: r.estimated_cost_usd === null ? null : Number(r.estimated_cost_usd),
    pricingVersion: r.pricing_version,
    createdAt: new Date(r.created_at),
  }
}

export async function insertProviderCall(
  sql: CostsSqlOrTx,
  row: {
    id: string
    runId?: string | null
    capability: ProviderCapability
    modelReleaseId: string
    rawExtractionId?: string | null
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
): Promise<ProviderCallRow> {
  const rows = await sql`
    insert into app.provider_calls (
      id, run_id, capability, model_release_id, raw_extraction_id,
      external_interaction_id, status, input_tokens, output_tokens,
      thinking_tokens, cached_input_tokens, latency_ms, estimated_cost_usd, pricing_version
    ) values (
      ${row.id}::uuid,
      ${row.runId ?? null}::uuid,
      ${row.capability},
      ${row.modelReleaseId}::uuid,
      ${row.rawExtractionId ?? null}::uuid,
      ${row.externalInteractionId ?? null},
      ${row.status},
      ${row.inputTokens ?? 0}::int,
      ${row.outputTokens ?? 0}::int,
      ${row.thinkingTokens ?? 0}::int,
      ${row.cachedInputTokens ?? 0}::int,
      ${row.latencyMs ?? 0}::int,
      ${row.estimatedCostUsd === null ? null : row.estimatedCostUsd.toFixed(6)}::numeric,
      ${row.pricingVersion}
    )
    returning id, run_id, capability, model_release_id, raw_extraction_id,
              external_interaction_id, status, input_tokens, output_tokens,
              thinking_tokens, cached_input_tokens, latency_ms, estimated_cost_usd,
              pricing_version, created_at`
  return mapProviderCall(rows[0])
}

export async function insertCostLedger(
  sql: CostsSqlOrTx,
  row: {
    id: string
    runId: string
    revisionId?: string | null
    providerCallId: string
    amountUsd: number | null
  }
): Promise<CostLedgerRow> {
  const rows = await sql`
    insert into app.cost_ledger (id, run_id, revision_id, provider_call_id, amount_usd)
    values (
      ${row.id}::uuid,
      ${row.runId}::uuid,
      ${row.revisionId ?? null}::uuid,
      ${row.providerCallId}::uuid,
      ${row.amountUsd === null ? null : row.amountUsd.toFixed(6)}::numeric
    )
    returning id, run_id, revision_id, provider_call_id, amount_usd, recorded_at`
  const r = rows[0] as {
    id: string
    run_id: string
    revision_id: string | null
    provider_call_id: string
    amount_usd: string | number | null
    recorded_at: Date
  }
  return {
    id: r.id,
    runId: r.run_id,
    revisionId: r.revision_id,
    providerCallId: r.provider_call_id,
    amountUsd: r.amount_usd === null ? null : Number(r.amount_usd),
    recordedAt: new Date(r.recorded_at),
  }
}

export async function insertReviewTimeEntry(
  sql: CostsSqlOrTx,
  row: {
    id: string
    revisionId: string
    reviewerUserId: string
    queue: ReviewQueue
    durationSeconds: number
  }
): Promise<ReviewTimeEntryRow> {
  const rows = await sql`
    insert into app.review_time_entries (id, revision_id, reviewer_user_id, queue, duration_seconds)
    values (
      ${row.id}::uuid,
      ${row.revisionId}::uuid,
      ${row.reviewerUserId}::uuid,
      ${row.queue},
      ${row.durationSeconds}::int
    )
    returning id, revision_id, reviewer_user_id, queue, duration_seconds, recorded_at`
  const r = rows[0] as {
    id: string
    revision_id: string
    reviewer_user_id: string
    queue: ReviewQueue
    duration_seconds: number
    recorded_at: Date
  }
  return {
    id: r.id,
    revisionId: r.revision_id,
    reviewerUserId: r.reviewer_user_id,
    queue: r.queue,
    durationSeconds: Number(r.duration_seconds),
    recordedAt: new Date(r.recorded_at),
  }
}

export async function queryRevisionCostSummary(
  sql: CostsSqlOrTx,
  revisionId: string
): Promise<RevisionCostSummary> {
  const [agg] = await sql`
    with revision_calls as (
      select distinct on (pc.id)
        pc.id,
        pc.status,
        pc.input_tokens,
        pc.output_tokens,
        pc.thinking_tokens,
        pc.cached_input_tokens,
        pc.estimated_cost_usd,
        cl.amount_usd
      from app.provider_calls pc
      left join app.cost_ledger cl on cl.provider_call_id = pc.id
      left join app.raw_extractions re on re.id = pc.raw_extraction_id
      where cl.revision_id = ${revisionId}::uuid
         or re.revision_id = ${revisionId}::uuid
    )
    select
      count(*)::int as call_count,
      count(*) filter (where status = 'succeeded')::int as succeeded_calls,
      count(*) filter (where status = 'failed')::int as failed_calls,
      count(*) filter (where estimated_cost_usd is null or (amount_usd is null and exists (
        select 1 from app.cost_ledger cl2 where cl2.provider_call_id = revision_calls.id
      )))::int as unknown_cost_call_count,
      coalesce(sum(coalesce(amount_usd, estimated_cost_usd)), 0)::numeric(18, 6) as summed_cost_usd,
      coalesce(sum(input_tokens), 0)::bigint as input_tokens,
      coalesce(sum(output_tokens), 0)::bigint as output_tokens,
      coalesce(sum(thinking_tokens), 0)::bigint as thinking_tokens,
      coalesce(sum(cached_input_tokens), 0)::bigint as cached_input_tokens
    from revision_calls`

  const timeRows = await sql`
    select queue, sum(duration_seconds)::bigint as total_seconds
    from app.review_time_entries
    where revision_id = ${revisionId}::uuid
    group by queue`

  const r = agg as {
    call_count: number
    succeeded_calls: number
    failed_calls: number
    unknown_cost_call_count: number
    summed_cost_usd: string | number
    input_tokens: string | number
    output_tokens: string | number
    thinking_tokens: string | number
    cached_input_tokens: string | number
  }
  const unknownCostCallCount = Number(r.unknown_cost_call_count)
  const callCount = Number(r.call_count)
  const totalCostUsd =
    callCount === 0 || unknownCostCallCount > 0 ? null : Number(r.summed_cost_usd)

  const reviewTimeByQueue: Partial<Record<ReviewQueue, number>> = {}
  let reviewTimeSeconds = 0
  for (const raw of timeRows) {
    const tr = raw as { queue: ReviewQueue; total_seconds: string | number }
    const sec = Number(tr.total_seconds)
    reviewTimeByQueue[tr.queue] = sec
    reviewTimeSeconds += sec
  }

  return {
    revisionId,
    callCount,
    succeededCalls: Number(r.succeeded_calls),
    failedCalls: Number(r.failed_calls),
    unknownCostCallCount,
    totalCostUsd,
    inputTokens: Number(r.input_tokens),
    outputTokens: Number(r.output_tokens),
    thinkingTokens: Number(r.thinking_tokens),
    cachedInputTokens: Number(r.cached_input_tokens),
    reviewTimeSeconds,
    reviewTimeByQueue,
  }
}
