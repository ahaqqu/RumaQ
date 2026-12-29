import { array, nullable, parse, picklist, pipe, strictObject, string, uuid } from 'valibot'
import { multiBuyExceedsQuantityLimit, newId } from '../../domain'
import { canonicalJson, digestsEqual, sha256Hex } from '../../platform/crypto'
import {
  CLIENT_ID_PIPELINE,
  IdempotencyConflictError,
  appendOutboxEvent,
  findIngestRequest,
  insertIngestRequest,
} from '../ingest'
import { RunNotFoundError, RunQuarantinedError, hasQuarantine, lockRun } from '../runs'
import {
  findPublishPrecondition,
  getPublicationBatchSummary,
  getPublishedPointer,
  insertPublicationEvent,
  insertPublicationItem,
  listPublicationItems,
  lockPublicationBatch,
  lockPublicationTargets,
  markPublicationBatchPublished,
  selectEvidenceTileBackfillTargets,
  setPublicationBatchState,
  supersedeAcceptedVersion,
  upsertPublishedPointer,
  withdrawPublishedPointer,
  type EvidenceTileBackfillTargets,
  type PublicationAction,
  type PublicationSql,
  type PublicationTx,
} from './repository'

export class BatchNotFoundError extends Error {
  readonly name = 'BatchNotFoundError'

  constructor(batchId: string) {
    super(`publication batch ${batchId} does not exist`)
  }
}

export class BatchNotApprovedError extends Error {
  readonly name = 'BatchNotApprovedError'

  constructor(batchId: string, state: string) {
    super(`publication batch ${batchId} is ${state}: the commit executes an approved batch only`)
  }
}

export class ManifestMismatchError extends Error {
  readonly name = 'ManifestMismatchError'

  constructor(batchId: string, reason: string) {
    super(`publication batch ${batchId}: ${reason}`)
  }
}

export class VersionNotAcceptableError extends Error {
  readonly name = 'VersionNotAcceptableError'

  constructor(offerId: string, reason: string) {
    super(`offer ${offerId} cannot be published: ${reason}`)
  }
}

export class NothingToWithdrawError extends Error {
  readonly name = 'NothingToWithdrawError'

  constructor(offerId: string) {
    super(`offer ${offerId} has no live pointer to withdraw`)
  }
}

export interface PublicationItem {
  offerId: string
  offerVersionId: string | null
  action: PublicationAction
}

export interface PublicationFaultHooks {
  afterAssertions?: () => Promise<void> // between the assertions and the first write
  afterItemsWritten?: () => Promise<void> // between the item receipts and the pointer moves
  afterPointersMoved?: () => Promise<void>
}

export interface PublicationCommitResult {
  batchId: string
  published: string[]
  withdrawn: string[]
  alreadyPublished: boolean
}

// The manifest shape (plan Decided reading 14): an ordered array of items;
// publish rows must name the version, withdraw rows must not — the
// withdrawal addresses the pointer as it stands. The kernel is frozen;
// internal shapes are born per slice (the R7 internal-module precedent).
const manifestItemSchema = strictObject({
  offerId: pipe(string(), uuid()),
  offerVersionId: nullable(pipe(string(), uuid())),
  action: picklist(['publish', 'withdraw']),
})

const manifestSchema = array(manifestItemSchema)

function parseStoredManifest(manifest: unknown, batchId: string): PublicationItem[] {
  const items = parse(manifestSchema, manifest) as PublicationItem[]
  for (const item of items) {
    if ((item.action === 'publish') !== (item.offerVersionId !== null)) {
      throw new Error(
        `publication batch ${batchId}: the stored manifest breaks the item rule — a publish row names a version, a withdraw row does not`
      )
    }
  }
  return items
}

// The commit (§5.2:201 and §2.1 rule 8): one sql.begin around all of it —
// a fault at any hook rolls back items, pointers, version supersedes, the
// batch state, the event and the outbox row together. The commit passes
// through 'publishing' inside the transaction (approved → publishing →
// published, two updates on the FOR UPDATE-locked row); a crash rolls back
// to approved, so the intermediate state is never observable. Idempotency:
// a commit on a published batch returns the recorded summary without
// re-executing; two concurrent commits serialize on the row lock and the
// second becomes the no-op replay.
export async function commitPublicationBatchTx(
  tx: PublicationTx,
  input: { batchId: string; expectedManifestHashHex: string },
  hooks: PublicationFaultHooks = {}
): Promise<PublicationCommitResult> {
  // 1. Lock the batch row; the whole commit serializes on it.
  const batch = await lockPublicationBatch(tx, input.batchId)
  if (batch === null) {
    throw new BatchNotFoundError(input.batchId)
  }
  // 2. The idempotent replay: one commit per batch id, no re-execution.
  if (batch.state === 'published') {
    const recorded = await listPublicationItems(tx, input.batchId)
    return {
      batchId: input.batchId,
      published: recorded.filter((item) => item.action === 'publish').map((item) => item.offerId),
      withdrawn: recorded.filter((item) => item.action === 'withdraw').map((item) => item.offerId),
      alreadyPublished: true,
    }
  }
  // 3. Only an approved batch commits.
  if (batch.state !== 'approved') {
    throw new BatchNotApprovedError(input.batchId, batch.state)
  }
  // 4. Integrity: the stored manifest must hash to its stored anchor, and
  // the caller must name the same hash — never publish a hash of nothing,
  // never publish what the approver did not approve.
  const storedHashHex = sha256Hex(canonicalJson(batch.manifest))
  if (!digestsEqual(storedHashHex, batch.manifestHashHex)) {
    throw new ManifestMismatchError(
      input.batchId,
      'the stored manifest does not match its recorded manifest_hash (corrupt)'
    )
  }
  if (!digestsEqual(storedHashHex, input.expectedManifestHashHex)) {
    throw new ManifestMismatchError(
      input.batchId,
      "the caller's expected manifest hash differs from the approved manifest"
    )
  }
  // 5. The stored manifest must be the approved item shape.
  const items = parseStoredManifest(batch.manifest, input.batchId)
  // 5a. Acquire deterministic ascending-UUID locks on all target offers and
  // current pointers before preconditions are checked (R8 deferred A1).
  const orderedOfferIds = [...new Set(items.map((item) => item.offerId))].sort()
  await lockPublicationTargets(tx, orderedOfferIds)
  // 6. Per-item assertions (read-only): the version accepted, the
  // revision complete, the source's run mode publishable (§5.1: disabled
  // and suspended publish nothing — the kill switches hold at the only
  // publish site) and the source public; the withdrawal address live.
  for (const item of items) {
    if (item.action === 'publish') {
      const precondition =
        item.offerVersionId === null ? null : await findPublishPrecondition(tx, item.offerVersionId)
      if (precondition === null) {
        throw new VersionNotAcceptableError(
          item.offerId,
          `version ${item.offerVersionId} does not exist`
        )
      }
      if (precondition.state !== 'accepted') {
        throw new VersionNotAcceptableError(
          item.offerId,
          `version ${item.offerVersionId} is ${precondition.state}, not accepted`
        )
      }
      if (precondition.coverageState !== 'complete') {
        throw new VersionNotAcceptableError(
          item.offerId,
          `its campaign revision is ${precondition.coverageState}, not complete`
        )
      }
      if (precondition.runMode === 'disabled' || precondition.runMode === 'suspended') {
        throw new VersionNotAcceptableError(
          item.offerId,
          `its store source is ${precondition.runMode}, which publishes nothing (design §5.1)`
        )
      }
      if (precondition.publicVisibility !== 'public') {
        throw new VersionNotAcceptableError(item.offerId, 'its store source is hidden')
      }
      if (multiBuyExceedsQuantityLimit(precondition.multiBuyQuantity, precondition.quantityLimit)) {
        throw new VersionNotAcceptableError(
          item.offerId,
          `version ${item.offerVersionId} has multi-buy quantity ${precondition.multiBuyQuantity} exceeding its quantity limit ${precondition.quantityLimit}`
        )
      }
    } else {
      const pointer = await getPublishedPointer(tx, item.offerId)
      if (pointer === null || pointer.withdrawnAt !== null) {
        throw new NothingToWithdrawError(item.offerId)
      }
    }
  }
  await hooks.afterAssertions?.()
  // 8. Through 'publishing' inside the transaction (the trigger validates
  // approved → publishing).
  await setPublicationBatchState(tx, { batchId: input.batchId, to: 'publishing' })
  // 9. The append-only receipts; the ledger's only writer is this
  // transaction.
  for (const item of items) {
    await insertPublicationItem(tx, {
      batchId: input.batchId,
      offerId: item.offerId,
      offerVersionId: item.offerVersionId,
      action: item.action,
    })
  }
  await hooks.afterItemsWritten?.()
  // 11. The pointer moves. A publish that replaces a different accepted
  // version supersedes it first (zero rows fine — it may already be
  // superseded); a withdrawal touches neither pointer key.
  const now = new Date()
  for (const item of items) {
    if (item.action === 'publish') {
      const pointer = await getPublishedPointer(tx, item.offerId)
      if (pointer !== null && pointer.offerVersionId !== item.offerVersionId) {
        await supersedeAcceptedVersion(tx, {
          offerVersionId: pointer.offerVersionId,
          decidedAt: now,
        })
      }
      await upsertPublishedPointer(tx, {
        offerId: item.offerId,
        offerVersionId: item.offerVersionId as string,
        batchId: input.batchId,
      })
    } else {
      const withdrawn = await withdrawPublishedPointer(tx, {
        offerId: item.offerId,
        batchId: input.batchId,
      })
      if (!withdrawn) {
        throw new NothingToWithdrawError(item.offerId)
      }
    }
  }
  await hooks.afterPointersMoved?.()
  // 13. The batch is published.
  await markPublicationBatchPublished(tx, { batchId: input.batchId, publishedAt: now })
  // 14. The commit's receipt event.
  const publishedOfferIds = items
    .filter((item) => item.action === 'publish')
    .map((item) => item.offerId)
  const withdrawnOfferIds = items
    .filter((item) => item.action === 'withdraw')
    .map((item) => item.offerId)
  await insertPublicationEvent(tx, {
    id: newId(),
    batchId: input.batchId,
    eventType: 'publication.committed',
    payload: {
      batchId: input.batchId,
      published: publishedOfferIds,
      withdrawn: withdrawnOfferIds,
    },
  })
  // 15. The outbox event rides the same transaction (core/ingest's
  // exported appendOutboxEvent — the R7 barrel's own named consumer).
  await appendOutboxEvent(tx, {
    id: newId(),
    eventType: 'publication.committed',
    payload: {
      batchId: input.batchId,
      manifestHashHex: batch.manifestHashHex,
      published: items
        .filter((item) => item.action === 'publish')
        .map((item) => ({ offerId: item.offerId, offerVersionId: item.offerVersionId })),
      withdrawn: withdrawnOfferIds,
    },
    availableAt: new Date(),
  })
  // 16.
  return {
    batchId: input.batchId,
    published: publishedOfferIds,
    withdrawn: withdrawnOfferIds,
    alreadyPublished: false,
  }
}

export async function commitPublicationBatch(
  sql: PublicationSql,
  input: { batchId: string; expectedManifestHashHex: string },
  hooks: PublicationFaultHooks = {}
): Promise<PublicationCommitResult> {
  return sql.begin(async (tx) => commitPublicationBatchTx(tx, input, hooks))
}

export interface InternalBatchPreflightSummary {
  batchId: string
  state: string
  manifestHashHex: string
  approvedBy: string | null
  approvedAt: string | null
  publishedAt: string | null
  createdAt: string
  version: number
  itemCounts: {
    total: number
    publish: number
    withdraw: number
  }
}

export async function getInternalPublicationBatchPreflight(
  sql: PublicationSql,
  batchId: string
): Promise<InternalBatchPreflightSummary | null> {
  const summary = await getPublicationBatchSummary(sql, batchId)
  if (summary === null) return null
  const items = Array.isArray(summary.manifest)
    ? (summary.manifest as Array<{ action?: string }>)
    : []
  let publish = 0
  let withdraw = 0
  for (const item of items) {
    if (item?.action === 'publish') publish += 1
    else if (item?.action === 'withdraw') withdraw += 1
  }
  return {
    batchId: summary.batchId,
    state: summary.state,
    manifestHashHex: summary.manifestHashHex,
    approvedBy: summary.approvedBy,
    approvedAt: summary.approvedAt ? summary.approvedAt.toISOString() : null,
    publishedAt: summary.publishedAt ? summary.publishedAt.toISOString() : null,
    createdAt: summary.createdAt.toISOString(),
    version: summary.version,
    itemCounts: {
      total: publish + withdraw,
      publish,
      withdraw,
    },
  }
}

// Durable evidence tile backfill targets (#1020): the page of tiles eligible
// for a stored crop, ordered by source tile id with an id cursor. totalRemaining
// counts every eligible tile matching revisionId, ignoring cursor and limit.
export async function listEvidenceTileBackfillTargets(
  sql: PublicationSql,
  input: { revisionId: string | null; limit: number; after: string | null }
): Promise<EvidenceTileBackfillTargets> {
  return selectEvidenceTileBackfillTargets(sql, input)
}

export async function commitApprovedPublicationBatchIdempotent(
  sql: PublicationSql,
  input: {
    idempotencyKey: string
    route: string
    requestBody: unknown
    batchId: string
    expectedManifestHashHex: string
    runId?: string
  }
): Promise<{ status: number; body: PublicationCommitResult }> {
  const requestHash = Buffer.from(
    sha256Hex(input.route + '\n' + canonicalJson(input.requestBody)),
    'hex'
  )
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
      body: prior.responseBody as PublicationCommitResult,
    }
  }

  try {
    return await sql.begin(async (tx) => {
      if (input.runId !== undefined) {
        const run = await lockRun(tx, input.runId)
        if (run === null) {
          throw new RunNotFoundError(input.runId)
        }
        if (await hasQuarantine(tx, input.runId)) {
          throw new RunQuarantinedError(input.runId)
        }
      }
      const result = await commitPublicationBatchTx(tx, {
        batchId: input.batchId,
        expectedManifestHashHex: input.expectedManifestHashHex,
      })
      await insertIngestRequest(tx, {
        clientId: CLIENT_ID_PIPELINE,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        route: input.route,
        body: input.requestBody,
        responseStatus: 200,
        responseBody: result,
        runId: input.runId ?? null,
      })
      return { status: 200, body: result }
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
          body: stored.responseBody as PublicationCommitResult,
        }
      }
    }
    throw error
  }
}
