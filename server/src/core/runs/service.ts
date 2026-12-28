import * as v from 'valibot'
import {
  isValidUtcTimestamp,
  uuidSchema,
  type RecordScheduledStatusRequest,
  type RecordScheduledStatusResponse,
  type RunState,
} from '../../contract'
import { newId } from '../../domain'
import { sha256Hex } from '../../platform/crypto'
import { EvidenceCorruptionError, type StoragePort } from '../../platform/storage/port'
import { registerVerifiedAsset } from '../evidence'
import {
  campaignPageBelongsToRevision,
  extractNonPromoManifestFields,
  findRevisionMetaForNonPromoFlag,
  insertNonPromoOcrFlag,
  sanitizeHttpsPermalink,
  sanitizeMatchedSignals,
  sanitizeNullableText,
} from '../non-promo-flags'
import {
  appendRunEvent,
  findRun,
  hasQuarantine,
  insertRun,
  insertScheduledTickEvent,
  lockRun,
  updateRunStatus,
  type CommandKind,
  type RunsSql,
  type RunsTx,
} from './repository'

export class RunNotFoundError extends Error {
  readonly name = 'RunNotFoundError'

  constructor(runId: string) {
    super(`run ${runId} does not exist`)
  }
}

// The state route answers 422 illegal_transition (the trigger's 23514,
// mapped here so every caller sees the typed error).
export class IllegalTransitionError extends Error {
  readonly name = 'IllegalTransitionError'

  constructor(message: string) {
    super(message)
  }
}

export class RunNotCapturingError extends Error {
  readonly name = 'RunNotCapturingError'

  constructor(runId: string, status: string) {
    super(`run ${runId} is ${status}: an artifact is accepted only while capturing`)
  }
}

// No retirement path exists in Phase 2 (issues/R7.md:41): once this event
// exists, every advanceRun is refused — the resolution path is a future
// slice's design.
export class RunQuarantinedError extends Error {
  readonly name = 'RunQuarantinedError'

  constructor(runId: string) {
    super(`run ${runId} is quarantined by an artifact.corrupted event and cannot advance`)
  }
}

export class InvalidRunEventPayloadError extends Error {
  readonly name = 'InvalidRunEventPayloadError'

  constructor(message: string) {
    super(message)
  }
}

export class NonPromoRevisionNotFoundError extends Error {
  readonly name = 'NonPromoRevisionNotFoundError'

  constructor(campaignRevisionId: string) {
    super(`campaign revision ${campaignRevisionId} does not exist`)
  }
}

const nonPromoEventPayloadSchema = v.object({
  campaignRevisionId: uuidSchema,
  pageId: v.optional(v.nullable(uuidSchema)),
  shortCode: v.optional(v.nullable(v.string())),
  permalink: v.optional(v.nullable(v.string())),
  caption: v.optional(v.nullable(v.string())),
  matchedSignals: v.optional(v.nullable(v.array(v.string()))),
  spendUsd: v.optional(
    v.nullable(v.pipe(v.number(), v.finite(), v.minValue(0), v.maxValue(9999.999999)))
  ),
  notes: v.optional(v.nullable(v.string())),
})

export class ArtifactCorruptionError extends Error {
  readonly name = 'ArtifactCorruptionError'

  readonly declaredSha256Hex: string

  readonly computedSha256Hex: string // '' on the read-back branch

  readonly reason: 'declared_hash_mismatch' | 'readback_mismatch'

  constructor(
    reason: 'declared_hash_mismatch' | 'readback_mismatch',
    declaredSha256Hex: string,
    computedSha256Hex: string
  ) {
    super(
      reason === 'declared_hash_mismatch'
        ? `the declared sha256 ${declaredSha256Hex} does not match the computed ${computedSha256Hex}`
        : `the stored object addressed ${declaredSha256Hex} failed its read-back verification`
    )
    this.reason = reason
    this.declaredSha256Hex = declaredSha256Hex
    this.computedSha256Hex = computedSha256Hex
  }
}

// Called inside the ingest transaction: the run row and its first event
// commit together with the ingest receipt (the folded receipt, Decided
// reading 1). The seq trigger assigns seq 1 to run.created.
export async function createRun(
  tx: RunsTx,
  {
    commandKind,
    pipelineReleaseRef,
    config,
  }: {
    commandKind: CommandKind
    pipelineReleaseRef: string
    config: Record<string, unknown>
  }
): Promise<{ runId: string }> {
  const runId = newId()
  await insertRun(tx, { id: runId, commandKind, pipelineReleaseRef, config })
  await appendRunEvent(tx, {
    runId,
    eventType: 'run.created',
    payload: { commandKind, pipelineReleaseRef },
  })
  return { runId }
}

// One transaction: lock, quarantine check, the transition (the state
// trigger validates legality — 23514 is mapped to IllegalTransitionError
// here so the repository stays cycle-free), the event. Every target state
// is refused while an artifact.corrupted event exists (Decided reading 17).
export async function advanceRun(
  sql: RunsSql,
  { runId, to }: { runId: string; to: RunState }
): Promise<{ runId: string; status: RunState }> {
  return sql.begin(async (tx) => {
    const run = await lockRun(tx, runId)
    if (run === null) {
      throw new RunNotFoundError(runId)
    }
    if (await hasQuarantine(tx, runId)) {
      throw new RunQuarantinedError(runId)
    }
    try {
      await updateRunStatus(tx, { runId, to })
    } catch (error) {
      if ((error as { code?: string }).code === '23514') {
        throw new IllegalTransitionError(
          error instanceof Error ? error.message : `illegal run transition to ${to}`
        )
      }
      throw error
    }
    await appendRunEvent(tx, {
      runId,
      eventType: 'run.state_changed',
      payload: { from: run.status, to },
    })
    return { runId, status: to }
  })
}

// The artifact gate (Decided reading 17): a hash mismatch — declared-vs-
// computed on submit, or EvidenceCorruptionError from the storage read-back
// — appends a typed artifact.corrupted run event with a committed
// transaction of its own (the quarantine must survive the refused request)
// and refuses the request; the run stays at capturing. A later valid
// artifact appends artifact.accepted and does not unblock the run. The
// register precedes the accepted event (R6's verify-then-transact order); a
// crash between heals on retry (the register is idempotent per address; a
// duplicate accepted line in the append-only log is harmless).
export async function acceptArtifact(
  sql: RunsSql,
  storage: StoragePort,
  {
    runId,
    pageRef,
    declaredSha256Hex,
    bytes,
    mimeType,
  }: {
    runId: string
    pageRef: string
    declaredSha256Hex: string
    bytes: Uint8Array
    mimeType: string
  },
  now: Date = new Date()
): Promise<{ sha256Hex: string; sizeBytes: number }> {
  const run = await findRun(sql, runId)
  if (run === null) {
    throw new RunNotFoundError(runId)
  }
  if (run.status !== 'capturing') {
    throw new RunNotCapturingError(runId, run.status)
  }
  const computed = sha256Hex(bytes)
  if (computed !== declaredSha256Hex) {
    await appendRunEvent(sql, {
      runId,
      eventType: 'artifact.corrupted',
      payload: {
        kind: 'declared_hash_mismatch',
        pageRef,
        declaredSha256Hex,
        computedSha256Hex: computed,
      },
    })
    throw new ArtifactCorruptionError('declared_hash_mismatch', declaredSha256Hex, computed)
  }
  try {
    const asset = await registerVerifiedAsset(
      sql,
      storage,
      {
        bytes,
        mimeType,
        kind: 'spool',
        visibility: 'private',
        sourceUrl: null,
        attribution: null,
      },
      now
    )
    await appendRunEvent(sql, {
      runId,
      eventType: 'artifact.accepted',
      payload: { pageRef, sha256Hex: asset.sha256Hex, sizeBytes: asset.sizeBytes },
    })
    return { sha256Hex: asset.sha256Hex, sizeBytes: asset.sizeBytes }
  } catch (error) {
    if (error instanceof EvidenceCorruptionError) {
      await appendRunEvent(sql, {
        runId,
        eventType: 'artifact.corrupted',
        payload: {
          kind: 'readback_mismatch',
          pageRef,
          declaredSha256Hex,
          computedSha256Hex: '',
        },
      })
      throw new ArtifactCorruptionError('readback_mismatch', declaredSha256Hex, '')
    }
    throw error
  }
}

// Appends a typed event to app.run_events under the run's row lock.
// Refuses unknown runs (RunNotFoundError) and quarantined runs
// (RunQuarantinedError).
export async function recordRunEvent(
  sql: RunsSql,
  { runId, eventType, payload }: { runId: string; eventType: string; payload: unknown }
): Promise<{ runId: string; seq: number; eventType: string; recordedAt: string }> {
  return sql.begin(async (tx) => {
    const run = await lockRun(tx, runId)
    if (run === null) {
      throw new RunNotFoundError(runId)
    }
    if (await hasQuarantine(tx, runId)) {
      throw new RunQuarantinedError(runId)
    }

    if (eventType === 'extraction.non_promo_detected') {
      const parsed = v.safeParse(nonPromoEventPayloadSchema, payload)
      if (!parsed.success) {
        throw new InvalidRunEventPayloadError('invalid extraction.non_promo_detected payload')
      }
      const data = parsed.output
      const meta = await findRevisionMetaForNonPromoFlag(tx, data.campaignRevisionId)
      if (meta === null) {
        throw new NonPromoRevisionNotFoundError(data.campaignRevisionId)
      }
      const pageId = data.pageId ?? null
      if (pageId !== null) {
        const belongs = await campaignPageBelongsToRevision(tx, {
          campaignRevisionId: data.campaignRevisionId,
          pageId,
        })
        if (!belongs) {
          throw new InvalidRunEventPayloadError(
            `pageId ${pageId} does not belong to campaignRevisionId ${data.campaignRevisionId}`
          )
        }
      }
      const manifestMeta = extractNonPromoManifestFields(meta.manifest, meta.sourceCampaignRef)
      const shortCode = sanitizeNullableText(data.shortCode ?? manifestMeta.shortCode, 200)
      const permalink = sanitizeHttpsPermalink(data.permalink ?? manifestMeta.permalink)
      const caption = sanitizeNullableText(data.caption ?? manifestMeta.caption, 4000)
      const matchedSignals =
        data.matchedSignals !== undefined && data.matchedSignals !== null
          ? sanitizeMatchedSignals(data.matchedSignals)
          : manifestMeta.matchedSignals
      const spendUsd = data.spendUsd ?? null
      const notes = sanitizeNullableText(data.notes, 500)

      const { seq, recordedAt } = await appendRunEvent(tx, { runId, eventType, payload })
      await insertNonPromoOcrFlag(
        tx,
        {
          id: newId(),
          storeSourceId: meta.storeSourceId,
          campaignRevisionId: data.campaignRevisionId,
          pageId,
          sourceTileId: null,
          sourceCampaignRef: meta.sourceCampaignRef,
          shortCode,
          permalink,
          caption,
          matchedSignals,
          detectionSource: 'auto_zero_tiles',
          spendUsd,
          notes,
          flaggedBy: null,
        },
        { onConflictDoNothing: true }
      )
      return {
        runId,
        seq,
        eventType,
        recordedAt: recordedAt.toISOString(),
      }
    }

    const { seq, recordedAt } = await appendRunEvent(tx, { runId, eventType, payload })
    return {
      runId,
      seq,
      eventType,
      recordedAt: recordedAt.toISOString(),
    }
  })
}

// Records an artifact.corrupted event directly on the pool so the quarantine
// survives any aborted request transaction.
export async function recordArtifactCorruption(
  sql: RunsSql,
  input: {
    runId: string
    kind: 'declared_hash_mismatch' | 'readback_mismatch' | 'spool_corrupted' | 'malformed_replay'
    pageRef: string
    declaredSha256Hex?: string | null
    computedSha256Hex?: string | null
    revisionId?: string
    pageNo?: number
    detail?: Record<string, unknown>
  }
): Promise<{ seq: number }> {
  const run = await findRun(sql, input.runId)
  if (run === null) {
    throw new RunNotFoundError(input.runId)
  }
  const { seq } = await appendRunEvent(sql, {
    runId: input.runId,
    eventType: 'artifact.corrupted',
    payload: {
      kind: input.kind,
      pageRef: input.pageRef,
      declaredSha256Hex: input.declaredSha256Hex ?? '',
      computedSha256Hex: input.computedSha256Hex ?? '',
      ...(input.revisionId !== undefined ? { revisionId: input.revisionId } : {}),
      ...(input.pageNo !== undefined ? { pageNo: input.pageNo } : {}),
      ...(input.detail !== undefined ? { detail: input.detail } : {}),
    },
  })
  return { seq }
}

export class InvalidScheduledTickTimestampError extends Error {
  readonly name = 'InvalidScheduledTickTimestampError'

  constructor(value: string) {
    super(`invalid scheduled tick UTC timestamp: ${value}`)
  }
}

export function sanitizeScheduledTickErrorMessage(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null
  let cleaned = ''
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) continue
    cleaned += raw[i]
  }
  if (cleaned.length > 1000) {
    cleaned = cleaned.slice(0, 1000)
  }
  return cleaned.length === 0 ? null : cleaned
}

export async function recordScheduledTickStatus(
  sql: RunsSql,
  input: RecordScheduledStatusRequest & { storeSourceId: string; storeCode: string }
): Promise<RecordScheduledStatusResponse> {
  if (!isValidUtcTimestamp(input.recordedAt)) {
    throw new InvalidScheduledTickTimestampError(input.recordedAt)
  }
  const inserted = await insertScheduledTickEvent(sql, {
    id: newId(),
    storeSourceId: input.storeSourceId,
    storeCode: input.storeCode,
    status: input.status,
    exitCode: input.exitCode,
    reason: input.reason.trim(),
    sentinelOrErrorCode:
      input.sentinelOrErrorCode === undefined || input.sentinelOrErrorCode === null
        ? null
        : input.sentinelOrErrorCode.trim(),
    errorMessage: sanitizeScheduledTickErrorMessage(input.errorMessage),
    runModeObserved: input.runModeObserved ?? null,
    durationMs: input.durationMs,
    revisionsFound: input.revisionsFound ?? 0,
    revisionsSkipped: input.revisionsSkipped ?? 0,
    revisionsExtracted: input.revisionsExtracted ?? 0,
    offersPublished: input.offersPublished ?? 0,
    tilesHeld: input.tilesHeld ?? 0,
    nonPromoDetected: input.nonPromoDetected ?? 0,
    spendUsd: input.spendUsd,
    maxSpendUsd: input.maxSpendUsd ?? null,
    callsUsed: input.callsUsed ?? 0,
    pipelineReleaseRef: input.pipelineReleaseRef.trim(),
    recordedAt: input.recordedAt,
  })
  return {
    id: inserted.id,
    storeSourceId: inserted.storeSourceId,
    storeCode: inserted.storeCode,
    status: inserted.status,
    recordedAt: inserted.recordedAt.toISOString(),
  }
}

// Re-exported so one barrel serves the feature's importers; the repository
// file itself imports nothing from this file (R12).
export type { RunsSql, RunsSqlOrTx, RunsTx, RunRow } from './repository'
