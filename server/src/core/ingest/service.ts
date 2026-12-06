import type {
  RegisterCampaignRevisionRequest,
  RegisterCampaignRevisionResponse,
} from '../../contract'
import { newId } from '../../domain'
import { canonicalJson, digestsEqual, sha256Hex } from '../../platform/crypto'
import { registerOrAdvanceCampaignRevisionTx, type RegisteredRevisionResult } from '../campaigns'
import {
  createRun,
  hasQuarantine,
  lockRun,
  RunNotFoundError,
  RunQuarantinedError,
  type CommandKind,
} from '../runs'
import {
  appendOutboxEvent,
  findIngestRequest,
  insertIngestRequest,
  type IngestSql,
} from './repository'

// Decided reading 2: client_id is the constant 'pipeline' in Phase 2 — the
// loopback internal API has exactly one authenticated caller and one bearer
// token. The wire-contract cut decides per-client identity.
export const CLIENT_ID_PIPELINE = 'pipeline'

export class IdempotencyConflictError extends Error {
  readonly name = 'IdempotencyConflictError'

  constructor(idempotencyKey: string) {
    super(`the idempotency key ${idempotencyKey} was already used with a different request body`)
  }
}

export interface IngestRunInput {
  readonly idempotencyKey: string
  readonly route: string
  readonly body: {
    readonly commandKind: CommandKind
    readonly pipelineReleaseRef: string
    readonly config: Record<string, unknown>
  }
}

// The fault-injection seam for the crash-point gates (the addendum's gate
// row demands "Real-PostgreSQL tests with fault injection"): pause between
// the ingest-row INSERT and the effects (gate 3's in-flight wait), or throw
// there to roll the first attempt back (gate 3's second branch).
// TEST-ONLY (the A1 amendment): the internal route calls ingestRunRequest
// with no hooks; this is not a production knob.
export interface IngestFaultHooks {
  afterIngestRow?: () => Promise<void>
}

export interface IngestResult {
  status: number
  body: { runId: string; status: 'queued' }
}

// The idempotent ingest (Decided reading 1, the folded receipt): the
// response is a pure function of the request and the server-generated ids,
// so the receipt row is inserted once, complete, and then the effects run
// in the same transaction — run row + run.created event, and the outbox
// event that hands the run to delivery. The in-flight wait is the unique
// index itself: a duplicate INSERT blocks on the uncommitted primary key
// until the first transaction commits (then 23505 → replay the stored
// receipt, or 409 on a different hash) or rolls back (then this insert
// simply proceeds as the first). No lease, no in-progress state.
export async function ingestRunRequest(
  sql: IngestSql,
  input: IngestRunInput,
  hooks: IngestFaultHooks = {}
): Promise<IngestResult> {
  const requestHash = Buffer.from(sha256Hex(input.route + '\n' + canonicalJson(input.body)), 'hex')
  try {
    return await sql.begin(async (tx) => {
      // The run row precedes the receipt: ingest_requests.run_id references
      // pipeline_runs, and FK checks run per statement. Decided reading 1
      // already holds the three-step order conceptual — what is invariant
      // is that the receipt is complete at INSERT and every effect commits
      // with it or not at all. The run's id is the generator's return value.
      const { runId } = await createRun(tx, {
        commandKind: input.body.commandKind,
        pipelineReleaseRef: input.body.pipelineReleaseRef,
        config: input.body.config,
      })
      const responseBody = { runId, status: 'queued' as const }
      await insertIngestRequest(tx, {
        clientId: CLIENT_ID_PIPELINE,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        route: input.route,
        body: input.body,
        responseStatus: 201,
        responseBody,
        runId,
      })
      await hooks.afterIngestRow?.()
      await appendOutboxEvent(tx, {
        id: newId(),
        eventType: 'run.created',
        payload: { runId, commandKind: input.body.commandKind },
        availableAt: new Date(),
      })
      return { status: 201, body: responseBody }
    })
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      // The wait ended: read the committed receipt outside the transaction
      // and replay it verbatim, or refuse the different body. A null read
      // after 23505 would mean an uncommitted row vanished — impossible;
      // fail loudly instead of inventing a receipt.
      const stored = await findIngestRequest(sql, {
        clientId: CLIENT_ID_PIPELINE,
        idempotencyKey: input.idempotencyKey,
      })
      if (stored === null) {
        throw error
      }
      if (!digestsEqual(stored.requestHashHex, requestHash.toString('hex'))) {
        throw new IdempotencyConflictError(input.idempotencyKey)
      }
      return { status: stored.responseStatus, body: stored.responseBody as IngestResult['body'] }
    }
    throw error
  }
}

export interface IngestCampaignRevisionInput {
  readonly idempotencyKey: string
  readonly route: string
  readonly body: RegisterCampaignRevisionRequest
}

export interface IngestCampaignRevisionResult {
  status: number
  body: RegisterCampaignRevisionResponse
}

const MAX_REVISION_INGEST_ATTEMPTS = 3

// Idempotent campaign revision registration: replays the exact stored 201
// receipt for identical (client_id, idempotency_key, request_hash), refuses
// mismatched bodies with IdempotencyConflictError, verifies runId existence
// and runnable source before committing the receipt + revision together.
export async function ingestCampaignRevisionRequest(
  sql: IngestSql,
  input: IngestCampaignRevisionInput
): Promise<IngestCampaignRevisionResult> {
  const requestHash = Buffer.from(sha256Hex(input.route + '\n' + canonicalJson(input.body)), 'hex')
  const requestHashHex = requestHash.toString('hex')
  const prior = await findIngestRequest(sql, {
    clientId: CLIENT_ID_PIPELINE,
    idempotencyKey: input.idempotencyKey,
  })
  if (prior !== null) {
    if (!digestsEqual(prior.requestHashHex, requestHashHex)) {
      throw new IdempotencyConflictError(input.idempotencyKey)
    }
    return {
      status: prior.responseStatus,
      body: prior.responseBody as RegisterCampaignRevisionResponse,
    }
  }
  for (let attempt = 1; attempt <= MAX_REVISION_INGEST_ATTEMPTS; attempt++) {
    try {
      return await sql.begin(async (tx) => {
        const run = await lockRun(tx, input.body.runId)
        if (run === null) {
          throw new RunNotFoundError(input.body.runId)
        }
        if (await hasQuarantine(tx, input.body.runId)) {
          throw new RunQuarantinedError(input.body.runId)
        }
        const registered: RegisteredRevisionResult = await registerOrAdvanceCampaignRevisionTx(tx, {
          storeSourceId: input.body.storeSourceId,
          sourceCampaignRef: input.body.sourceCampaignRef,
          revisionManifest: input.body.manifest,
          discoveredPages: input.body.discoveredPages,
          title: input.body.title ?? null,
          validDuring: input.body.validDuring ?? null,
        })
        await insertIngestRequest(tx, {
          clientId: CLIENT_ID_PIPELINE,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          route: input.route,
          body: input.body,
          responseStatus: 201,
          responseBody: registered,
          runId: input.body.runId,
        })
        return { status: 201, body: registered }
      })
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        const stored = await findIngestRequest(sql, {
          clientId: CLIENT_ID_PIPELINE,
          idempotencyKey: input.idempotencyKey,
        })
        if (stored !== null) {
          if (!digestsEqual(stored.requestHashHex, requestHashHex)) {
            throw new IdempotencyConflictError(input.idempotencyKey)
          }
          return {
            status: stored.responseStatus,
            body: stored.responseBody as RegisterCampaignRevisionResponse,
          }
        }
        if (attempt < MAX_REVISION_INGEST_ATTEMPTS) {
          continue
        }
      }
      throw error
    }
  }
  throw new Error('exhausted retries ingesting campaign revision request')
}

// The delivery port (Decided reading 16). The worker delivers
// at-least-once; exactly-once effects rest on this contract.
export interface OutboxDelivery {
  readonly eventId: string
  readonly eventType: string
  readonly payload: unknown
  readonly attemptNo: number
  readonly leaseToken: string
}

export interface OutboxSink {
  // MUST be idempotent on eventId: one domain effect per event, however
  // many attempts deliver it. A throw after the effect is the crash the
  // gate-4 test injects.
  deliver(delivery: OutboxDelivery): Promise<void>
}
