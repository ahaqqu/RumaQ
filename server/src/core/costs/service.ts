import { newId } from '../../domain'
import {
  insertCostLedger,
  insertProviderCall,
  insertReviewTimeEntry,
  queryRevisionCostSummary,
  type CostLedgerRow,
  type CostsSqlOrTx,
  type ProviderCallRow,
  type ProviderCallStatus,
  type ProviderCapability,
  type ReviewQueue,
  type ReviewTimeEntryRow,
  type RevisionCostSummary,
} from './repository'

export interface RecordProviderCallInput {
  id?: string
  runId?: string | null
  revisionId?: string | null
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

export async function recordProviderCall(
  sql: CostsSqlOrTx,
  input: RecordProviderCallInput
): Promise<ProviderCallRow> {
  return insertProviderCall(sql, {
    id: input.id ?? newId(),
    runId: input.runId,
    capability: input.capability,
    modelReleaseId: input.modelReleaseId,
    rawExtractionId: input.rawExtractionId,
    externalInteractionId: input.externalInteractionId,
    status: input.status,
    inputTokens: input.inputTokens,
    outputTokens: input.outputTokens,
    thinkingTokens: input.thinkingTokens,
    cachedInputTokens: input.cachedInputTokens,
    latencyMs: input.latencyMs,
    estimatedCostUsd: input.estimatedCostUsd,
    pricingVersion: input.pricingVersion,
  })
}

export async function recordCostLedgerEntry(
  sql: CostsSqlOrTx,
  input: {
    id?: string
    runId: string
    revisionId?: string | null
    providerCallId: string
    amountUsd: number | null
  }
): Promise<CostLedgerRow> {
  return insertCostLedger(sql, {
    id: input.id ?? newId(),
    runId: input.runId,
    revisionId: input.revisionId,
    providerCallId: input.providerCallId,
    amountUsd: input.amountUsd,
  })
}

export async function recordProviderCallWithCost(
  sql: CostsSqlOrTx,
  input: RecordProviderCallInput & { runId: string }
): Promise<{ call: ProviderCallRow; ledger: CostLedgerRow }> {
  const call = await recordProviderCall(sql, input)
  const ledger = await recordCostLedgerEntry(sql, {
    runId: input.runId,
    revisionId: input.revisionId ?? null,
    providerCallId: call.id,
    amountUsd: call.estimatedCostUsd,
  })
  return { call, ledger }
}

export async function recordReviewTimeEntry(
  sql: CostsSqlOrTx,
  input: {
    id?: string
    revisionId: string
    reviewerUserId: string
    queue: ReviewQueue
    durationSeconds: number
  }
): Promise<ReviewTimeEntryRow> {
  if (!Number.isInteger(input.durationSeconds) || input.durationSeconds <= 0) {
    throw new Error('durationSeconds must be a positive integer')
  }
  return insertReviewTimeEntry(sql, {
    id: input.id ?? newId(),
    revisionId: input.revisionId,
    reviewerUserId: input.reviewerUserId,
    queue: input.queue,
    durationSeconds: input.durationSeconds,
  })
}

export async function summarizeRevisionCosts(
  sql: CostsSqlOrTx,
  revisionId: string
): Promise<RevisionCostSummary> {
  return queryRevisionCostSummary(sql, revisionId)
}
