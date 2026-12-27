import type { CampaignRevisionState } from '../../contract'
import { newId } from '../../domain'
import { withTenant } from '../../platform/db'
import type { StoragePort } from '../../platform/storage/port'
import { findAsset, registerVerifiedAsset } from '../evidence'
import {
  appendRunEvent,
  hasQuarantine,
  lockRun,
  RunNotFoundError,
  RunQuarantinedError,
} from '../runs'
import { getStoreSource, isSourceRunnable } from '../sources'
import {
  acquireCampaignRevisionLock,
  bindSourceTileTileSha,
  countCampaignPages,
  findCampaignPage,
  findOrCreateCampaign,
  findSourceTileByPageAndTileNo,
  insertCampaign,
  insertCampaignPage,
  insertCampaignRevision,
  listSourceRevisionSummaries,
  lockCampaignRevision,
  nextCampaignRevisionNo,
  setDiscoveredTiles,
  updateCoverageState,
  type CampaignRevisionRow,
  type CampaignsSql,
  type CampaignsSqlOrTx,
  type CampaignsTx,
  type CampaignValidDuring,
  type SourceRevisionSummary,
} from './repository'

export class CoverageIncompleteError extends Error {
  readonly name = 'CoverageIncompleteError'
  readonly sqlstate = '23514'

  constructor(message: string) {
    super(message)
  }
}

export class RevisionConflictError extends Error {
  readonly name = 'RevisionConflictError'

  constructor(revisionId: string) {
    super(`campaign revision ${revisionId} moved concurrently: the expected version did not match`)
  }
}

export class CampaignRevisionNotFoundError extends Error {
  readonly name = 'CampaignRevisionNotFoundError'

  constructor(revisionId: string) {
    super(`campaign revision ${revisionId} does not exist`)
  }
}

export class SourceNotFoundError extends Error {
  readonly name = 'SourceNotFoundError'

  constructor(storeSourceId: string) {
    super(`store source ${storeSourceId} does not exist`)
  }
}

export class SourceNotRunnableError extends Error {
  readonly name = 'SourceNotRunnableError'
  readonly storeSourceId: string
  readonly runMode: string

  constructor(storeSourceId: string, runMode: string) {
    super(`store source ${storeSourceId} is not runnable (run_mode=${runMode})`)
    this.storeSourceId = storeSourceId
    this.runMode = runMode
  }
}

export class IllegalRevisionStateError extends Error {
  readonly name = 'IllegalRevisionStateError'
  readonly revisionId: string
  readonly currentState: CampaignRevisionState
  readonly expectedState: string

  constructor(revisionId: string, currentState: CampaignRevisionState, expectedState: string) {
    super(`campaign revision ${revisionId} is ${currentState}, expected ${expectedState}`)
    this.revisionId = revisionId
    this.currentState = currentState
    this.expectedState = expectedState
  }
}

export class DiscoveredTilesImmutableError extends Error {
  readonly name = 'DiscoveredTilesImmutableError'
  readonly code = '42501'
  readonly sqlstate = '42501'

  constructor(revisionId: string, detail?: string) {
    super(
      detail ??
        `campaign revision ${revisionId} discovered_tiles is write-once and cannot be modified`
    )
  }
}

export class PageOutOfRangeError extends Error {
  readonly name = 'PageOutOfRangeError'
  readonly revisionId: string
  readonly pageNo: number
  readonly discoveredPages: number

  constructor(revisionId: string, pageNo: number, discoveredPages: number) {
    super(
      `page ${pageNo} is out of range for revision ${revisionId} (discovered_pages=${discoveredPages})`
    )
    this.revisionId = revisionId
    this.pageNo = pageNo
    this.discoveredPages = discoveredPages
  }
}

export class SourceTileNotFoundError extends Error {
  readonly name = 'SourceTileNotFoundError'

  constructor(revisionId: string, pageNo: number, tileNo: number) {
    super(`source tile ${tileNo} on revision ${revisionId} page ${pageNo} does not exist`)
  }
}

export class SourceTileEvidenceBboxMissingError extends Error {
  readonly name = 'SourceTileEvidenceBboxMissingError'
  readonly tileId: string

  constructor(tileId: string) {
    super(`source tile ${tileId} has no evidence_bbox to crop from`)
    this.tileId = tileId
  }
}

export class SourceTilePageEvidenceUnavailableError extends Error {
  readonly name = 'SourceTilePageEvidenceUnavailableError'
  readonly pageId: string

  constructor(pageId: string) {
    super(`campaign page ${pageId} has no public evidence asset with a source_url`)
    this.pageId = pageId
  }
}

export class EvidenceTileHashMismatchError extends Error {
  readonly name = 'EvidenceTileHashMismatchError'

  constructor(expectedSha256Hex: string, actualSha256Hex: string) {
    super(
      `registered evidence tile ${actualSha256Hex} does not match the declared sha256 ${expectedSha256Hex}`
    )
  }
}

async function lockRevisionAtVersion(
  tx: CampaignsTx,
  revisionId: string,
  expectedVersion?: number
): Promise<CampaignRevisionRow> {
  const rev = await lockCampaignRevision(tx, revisionId)
  if (rev === null) {
    throw new CampaignRevisionNotFoundError(revisionId)
  }
  if (expectedVersion !== undefined && rev.version !== expectedVersion) {
    throw new RevisionConflictError(revisionId)
  }
  return rev
}

// One transaction: the campaign and its first revision commit together. A
// retry is a new revision, not an edit (design §5.2 — all three ends are
// terminal).
export async function registerCampaign(
  sql: CampaignsSql,
  input: {
    storeSourceId: string
    sourceCampaignRef: string
    revisionManifest: unknown
    discoveredPages: number
    // The manifest's tile declaration (#814 W6): the completeness trigger
    // requires it, so a revision cannot complete without declaring how many
    // tiles discovery found. Nullable at the column (direct SQL may declare
    // later), required by the trigger at completion time.
    discoveredTiles: number | null
    title?: string | null
    validDuring?: CampaignValidDuring | null
  }
): Promise<{ campaignId: string; revisionId: string }> {
  const campaignId = newId()
  const revisionId = newId()
  await sql.begin(async (tx) => {
    await insertCampaign(tx, {
      id: campaignId,
      storeSourceId: input.storeSourceId,
      sourceCampaignRef: input.sourceCampaignRef,
    })
    await insertCampaignRevision(tx, {
      id: revisionId,
      campaignId,
      revisionNo: 1,
      manifest: input.revisionManifest,
      discoveredPages: input.discoveredPages,
      discoveredTiles: input.discoveredTiles,
      title: input.title,
      validDuring: input.validDuring,
    })
  })
  return { campaignId, revisionId }
}

const MAX_REVISION_ALLOC_ATTEMPTS = 3

export interface RegisterRevisionInput {
  storeSourceId: string
  sourceCampaignRef: string
  revisionManifest: unknown
  discoveredPages: number
  title?: string | null
  validDuring?: CampaignValidDuring | null
}

export interface RegisteredRevisionResult {
  campaignId: string
  revisionId: string
  revisionNo: number
  coverageState: 'capturing'
  version: number
}

// Transaction-scoped revision registration/advance used by both the standalone
// service entrypoint and the idempotent HTTP ingest transaction.
export async function registerOrAdvanceCampaignRevisionTx(
  tx: CampaignsTx,
  input: RegisterRevisionInput
): Promise<RegisteredRevisionResult> {
  if (!Number.isInteger(input.discoveredPages) || input.discoveredPages < 1) {
    throw new RangeError(`discoveredPages must be a positive integer, got ${input.discoveredPages}`)
  }
  const source = await getStoreSource(tx, input.storeSourceId)
  if (source === null) {
    throw new SourceNotFoundError(input.storeSourceId)
  }
  if (!isSourceRunnable(source.runMode)) {
    throw new SourceNotRunnableError(input.storeSourceId, source.runMode)
  }
  await acquireCampaignRevisionLock(tx, {
    storeSourceId: input.storeSourceId,
    sourceCampaignRef: input.sourceCampaignRef,
  })
  const campaignId = await findOrCreateCampaign(tx, {
    id: newId(),
    storeSourceId: input.storeSourceId,
    sourceCampaignRef: input.sourceCampaignRef,
  })
  const revisionNo = await nextCampaignRevisionNo(tx, campaignId)
  const revisionId = newId()
  await insertCampaignRevision(tx, {
    id: revisionId,
    campaignId,
    revisionNo,
    manifest: input.revisionManifest,
    discoveredPages: input.discoveredPages,
    discoveredTiles: null,
    title: input.title,
    validDuring: input.validDuring,
  })
  const updated = await updateCoverageState(tx, {
    revisionId,
    to: 'capturing',
    expectedVersion: 1,
  })
  if (updated === null) {
    throw new RevisionConflictError(revisionId)
  }
  return {
    campaignId,
    revisionId,
    revisionNo,
    coverageState: 'capturing' as const,
    version: updated.version,
  }
}

// Discovery entrypoint: verifies the store source is runnable (manual_only or
// scheduled), finds or creates the campaign for (storeSourceId, sourceCampaignRef),
// allocates revision_no = max + 1 with discovered_tiles = null, and moves the
// new revision discovered -> capturing under an advisory transaction lock.
export async function registerOrAdvanceCampaignRevision(
  sql: CampaignsSql,
  input: RegisterRevisionInput
): Promise<RegisteredRevisionResult> {
  if (!Number.isInteger(input.discoveredPages) || input.discoveredPages < 1) {
    throw new RangeError(`discoveredPages must be a positive integer, got ${input.discoveredPages}`)
  }
  for (let attempt = 1; attempt <= MAX_REVISION_ALLOC_ATTEMPTS; attempt++) {
    try {
      return await sql.begin(async (tx) => registerOrAdvanceCampaignRevisionTx(tx, input))
    } catch (error) {
      if ((error as { code?: string }).code === '23505' && attempt < MAX_REVISION_ALLOC_ATTEMPTS) {
        continue
      }
      throw error
    }
  }
  throw new Error('exhausted retries allocating campaign revision number')
}

// Transitions discovered -> capturing with optimistic locking.
export async function startRevisionCapture(
  sql: CampaignsSql,
  input: { revisionId: string; expectedVersion: number }
): Promise<{ revisionId: string; coverageState: CampaignRevisionState; version: number }> {
  return sql.begin(async (tx) => {
    const rev = await lockRevisionAtVersion(tx, input.revisionId, input.expectedVersion)
    if (rev.coverageState !== 'discovered') {
      throw new IllegalRevisionStateError(input.revisionId, rev.coverageState, 'discovered')
    }
    const updated = await updateCoverageState(tx, {
      revisionId: input.revisionId,
      to: 'capturing',
      expectedVersion: input.expectedVersion,
    })
    if (updated === null) {
      throw new RevisionConflictError(input.revisionId)
    }
    return {
      revisionId: updated.id,
      coverageState: updated.coverageState,
      version: updated.version,
    }
  })
}

export interface RevisionCoverageResult {
  revisionId: string
  coverageState: CampaignRevisionState
  discoveredPages: number
  capturedPages: number
  version: number
}

async function confirmRevisionCapturedTx(
  tx: CampaignsTx,
  input: { revisionId: string; expectedVersion?: number }
): Promise<RevisionCoverageResult> {
  const rev = await lockRevisionAtVersion(tx, input.revisionId, input.expectedVersion)
  if (rev.coverageState !== 'capturing') {
    throw new IllegalRevisionStateError(input.revisionId, rev.coverageState, 'capturing')
  }
  const capturedPages = await countCampaignPages(tx, input.revisionId)
  if (capturedPages !== rev.discoveredPages) {
    throw new CoverageIncompleteError(
      `revision ${input.revisionId}: captured pages ${capturedPages} do not equal discovered_pages ${rev.discoveredPages}`
    )
  }
  return {
    revisionId: rev.id,
    coverageState: rev.coverageState,
    discoveredPages: rev.discoveredPages,
    capturedPages,
    version: rev.version,
  }
}

// Verifies that a capturing revision has all discovered pages recorded in
// app.campaign_pages while keeping coverage_state = 'capturing'.
export async function confirmRevisionCaptured(
  sql: CampaignsSql,
  input: { revisionId: string; expectedVersion?: number }
): Promise<RevisionCoverageResult> {
  return sql.begin(async (tx) => confirmRevisionCapturedTx(tx, input))
}

// Atomically confirms page coverage on a capturing revision and appends
// discovery.completed to the run event log (refuses quarantined runs).
export async function confirmDiscoveryRevisionCoverage(
  sql: CampaignsSql,
  input: { revisionId: string; runId: string; expectedVersion?: number }
): Promise<RevisionCoverageResult> {
  return sql.begin(async (tx) => {
    const run = await lockRun(tx, input.runId)
    if (run === null) {
      throw new RunNotFoundError(input.runId)
    }
    if (await hasQuarantine(tx, input.runId)) {
      throw new RunQuarantinedError(input.runId)
    }
    const result = await confirmRevisionCapturedTx(tx, {
      revisionId: input.revisionId,
      expectedVersion: input.expectedVersion,
    })
    await appendRunEvent(tx, {
      runId: input.runId,
      eventType: 'discovery.completed',
      payload: {
        revisionId: result.revisionId,
        coverageState: result.coverageState,
        discoveredPages: result.discoveredPages,
        capturedPages: result.capturedPages,
        version: result.version,
      },
    })
    return result
  })
}

async function failRevisionCoverageTx(
  tx: CampaignsTx,
  input: {
    revisionId: string
    to: 'coverage_failed' | 'review_required'
    expectedVersion: number
  }
): Promise<RevisionCoverageResult> {
  const rev = await lockRevisionAtVersion(tx, input.revisionId, input.expectedVersion)
  if (rev.coverageState !== 'capturing') {
    throw new IllegalRevisionStateError(input.revisionId, rev.coverageState, 'capturing')
  }
  const updated = await updateCoverageState(tx, {
    revisionId: input.revisionId,
    to: input.to,
    expectedVersion: input.expectedVersion,
  })
  if (updated === null) {
    throw new RevisionConflictError(input.revisionId)
  }
  const capturedPages = await countCampaignPages(tx, input.revisionId)
  return {
    revisionId: updated.id,
    coverageState: updated.coverageState,
    discoveredPages: updated.discoveredPages,
    capturedPages,
    version: updated.version,
  }
}

// Transitions capturing -> coverage_failed | review_required with optimistic locking.
export async function failRevisionCoverage(
  sql: CampaignsSql,
  input: {
    revisionId: string
    to: 'coverage_failed' | 'review_required'
    expectedVersion: number
  }
): Promise<RevisionCoverageResult> {
  return sql.begin(async (tx) => failRevisionCoverageTx(tx, input))
}

// Atomically transitions capturing -> coverage_failed | review_required and
// appends discovery.blocked to the run event log.
export async function blockDiscoveryRevisionCoverage(
  sql: CampaignsSql,
  input: {
    revisionId: string
    runId: string
    to: 'coverage_failed' | 'review_required'
    expectedVersion: number
    reasonCode: string
    details: Record<string, unknown>
  }
): Promise<RevisionCoverageResult> {
  return sql.begin(async (tx) => {
    const run = await lockRun(tx, input.runId)
    if (run === null) {
      throw new RunNotFoundError(input.runId)
    }
    const result = await failRevisionCoverageTx(tx, {
      revisionId: input.revisionId,
      to: input.to,
      expectedVersion: input.expectedVersion,
    })
    await appendRunEvent(tx, {
      runId: input.runId,
      eventType: 'discovery.blocked',
      payload: {
        revisionId: result.revisionId,
        coverageState: result.coverageState,
        reasonCode: input.reasonCode,
        details: input.details,
      },
    })
    return result
  })
}

// Write-once declaration of discovered_tiles (NULL -> int >= 0) while the
// revision is discovered or capturing; PG campaign_revisions_guard() refuses
// repeats and terminal mutations with 42501.
export async function declareDiscoveredTiles(
  sql: CampaignsSql,
  input: { revisionId: string; discoveredTiles: number; expectedVersion: number }
): Promise<{
  revisionId: string
  coverageState: CampaignRevisionState
  discoveredPages: number
  discoveredTiles: number
  version: number
}> {
  if (!Number.isInteger(input.discoveredTiles) || input.discoveredTiles < 0) {
    throw new RangeError(
      `discoveredTiles must be a non-negative integer, got ${input.discoveredTiles}`
    )
  }
  return sql.begin(async (tx) => {
    const rev = await lockRevisionAtVersion(tx, input.revisionId, input.expectedVersion)
    if (
      rev.discoveredTiles !== null ||
      (rev.coverageState !== 'discovered' && rev.coverageState !== 'capturing')
    ) {
      throw new DiscoveredTilesImmutableError(input.revisionId)
    }
    try {
      const updated = await setDiscoveredTiles(tx, input)
      if (updated === null) {
        throw new RevisionConflictError(input.revisionId)
      }
      return {
        revisionId: updated.id,
        coverageState: updated.coverageState,
        discoveredPages: updated.discoveredPages,
        discoveredTiles: updated.discoveredTiles as number,
        version: updated.version,
      }
    } catch (error) {
      if ((error as { code?: string }).code === '42501') {
        throw new DiscoveredTilesImmutableError(
          input.revisionId,
          error instanceof Error ? error.message : undefined
        )
      }
      throw error
    }
  })
}

// Verify-then-record order: the read-back-verified asset first (public
// rows must name their source, R6), then the page insert in the same
// transaction — the pin trigger pins the asset for retention in the same
// statement. A crash between the register and the page insert leaves a
// healable orphan (the register is idempotent per address), never an
// unverified page.
export async function capturePage(
  sql: CampaignsSql,
  storage: StoragePort,
  input: {
    revisionId: string
    pageNo: number
    bytes: Uint8Array
    mimeType: string
    sourceUrl?: string | null
    attribution?: string | null
    now?: Date
  }
): Promise<{ pageId: string; sha256Hex: string }> {
  const pageId = newId()
  // Verify-then-record order: the read-back-verified asset first, on the
  // caller's handle (the register is idempotent per address, so a crash
  // between the two leaves a healable orphan, never an unverified page).
  const asset = await registerVerifiedAsset(
    sql,
    storage,
    {
      bytes: input.bytes,
      mimeType: input.mimeType,
      kind: 'campaign_page',
      visibility: 'public',
      sourceUrl: input.sourceUrl,
      attribution: input.attribution,
    },
    input.now
  )
  await sql.begin(async (tx) => {
    await insertCampaignPage(tx, {
      id: pageId,
      revisionId: input.revisionId,
      pageNo: input.pageNo,
      evidenceSha256: asset.sha256Hex,
    })
  })
  return { pageId, sha256Hex: asset.sha256Hex }
}

export interface CaptureDiscoveryPageHooks {
  beforeCommitInsert?: () => Promise<void>
}

// Discovery-scoped verify-then-record page capture: registers the verified
// R2 asset first, then locks the run and campaign_revisions row inside the
// insert transaction and re-verifies !hasQuarantine, coverage_state === 'capturing',
// and 1 <= pageNo <= discovered_pages before inserting into app.campaign_pages.
export async function captureDiscoveryPage(
  sql: CampaignsSql,
  storage: StoragePort,
  input: {
    revisionId: string
    runId: string
    pageNo: number
    bytes: Uint8Array
    mimeType: string
    sourceUrl: string
    attribution: string
    now?: Date
  },
  hooks: CaptureDiscoveryPageHooks = {}
): Promise<{ pageId: string; sha256Hex: string; sizeBytes: number; mimeType: string }> {
  const pageId = newId()
  const asset = await registerVerifiedAsset(
    sql,
    storage,
    {
      bytes: input.bytes,
      mimeType: input.mimeType,
      kind: 'campaign_page',
      visibility: 'public',
      sourceUrl: input.sourceUrl,
      attribution: input.attribution,
    },
    input.now
  )
  await hooks.beforeCommitInsert?.()
  await sql.begin(async (tx) => {
    const run = await lockRun(tx, input.runId)
    if (run === null) {
      throw new RunNotFoundError(input.runId)
    }
    if (await hasQuarantine(tx, input.runId)) {
      throw new RunQuarantinedError(input.runId)
    }
    const rev = await lockCampaignRevision(tx, input.revisionId)
    if (rev === null) {
      throw new CampaignRevisionNotFoundError(input.revisionId)
    }
    if (rev.coverageState !== 'capturing') {
      throw new IllegalRevisionStateError(input.revisionId, rev.coverageState, 'capturing')
    }
    if (!Number.isInteger(input.pageNo) || input.pageNo < 1 || input.pageNo > rev.discoveredPages) {
      throw new PageOutOfRangeError(input.revisionId, input.pageNo, rev.discoveredPages)
    }
    await insertCampaignPage(tx, {
      id: pageId,
      revisionId: input.revisionId,
      pageNo: input.pageNo,
      evidenceSha256: asset.sha256Hex,
    })
  })
  return {
    pageId,
    sha256Hex: asset.sha256Hex,
    sizeBytes: asset.sizeBytes,
    mimeType: asset.mimeType,
  }
}

// The machine's own edges, followed cleanly from either discovered
// (discovered → capturing → complete) or already capturing (capturing → complete).
// The coverage trigger validates the 'complete' step; a 23514 there is mapped
// to CoverageIncompleteError naming what the trigger found.
export async function completeCampaignRevision(
  sql: CampaignsSql,
  input: {
    revisionId: string
    expectedVersion: number
    actor: { userId: string; role?: string; requestId?: string }
  }
): Promise<void> {
  await sql.begin(async (tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const rev = await lockRevisionAtVersion(tx2, input.revisionId, input.expectedVersion)
      if (rev.coverageState !== 'discovered' && rev.coverageState !== 'capturing') {
        throw new IllegalRevisionStateError(
          input.revisionId,
          rev.coverageState,
          'discovered or capturing'
        )
      }
      try {
        let nextExpectedVersion = input.expectedVersion
        if (rev.coverageState === 'discovered') {
          const capturing = await updateCoverageState(tx2, {
            revisionId: input.revisionId,
            to: 'capturing',
            expectedVersion: nextExpectedVersion,
          })
          if (capturing === null) {
            throw new RevisionConflictError(input.revisionId)
          }
          nextExpectedVersion = capturing.version
        }
        const complete = await updateCoverageState(tx2, {
          revisionId: input.revisionId,
          to: 'complete',
          expectedVersion: nextExpectedVersion,
        })
        if (complete === null) {
          throw new RevisionConflictError(input.revisionId)
        }
      } catch (error) {
        if ((error as { code?: string }).code === '23514') {
          throw new CoverageIncompleteError(
            error instanceof Error ? error.message : `revision ${input.revisionId} cannot complete`
          )
        }
        throw error
      }
    })
  )
}

export async function listStoreSourceRevisions(
  sql: CampaignsSqlOrTx,
  storeSourceId: string
): Promise<SourceRevisionSummary[]> {
  return listSourceRevisionSummaries(sql, storeSourceId)
}

// Durable evidence tile storage (#1020): lock the tile and resolve its lineage
// inside one transaction, verify-then-record the public tile asset copying the
// page's source_url/attribution, then bind source_tiles.tile_sha256 (the
// trigger pins the asset) before committing. The row lock serializes the bind
// with concurrent admin bbox edits/clears, so a crop validated against bbox B1
// cannot be bound after B1 changed. A replay of the already-bound sha still
// ensures the stored object and returns 200; a new or changed crop binds and
// returns 201. The historical pin of a replaced crop stays, and an orphan
// public asset on a crash is harmless.
export async function storeSourceTileEvidence(
  sql: CampaignsSql,
  storage: StoragePort,
  input: {
    revisionId: string
    pageNo: number
    tileNo: number
    bytes: Uint8Array
    sha256Hex: string
    mimeType: string
    width: number
    height: number
  }
): Promise<{
  sourceTileId: string
  revisionId: string
  pageNo: number
  tileNo: number
  sha256Hex: string
  mimeType: string
  sizeBytes: number
  width: number
  height: number
  outcome: 'stored' | 'replayed'
}> {
  return await sql.begin(async (tx) => {
    const page = await findCampaignPage(tx, { revisionId: input.revisionId, pageNo: input.pageNo })
    if (page === null) {
      throw new SourceTileNotFoundError(input.revisionId, input.pageNo, input.tileNo)
    }
    const tile = await findSourceTileByPageAndTileNo(tx, {
      pageId: page.id,
      tileNo: input.tileNo,
      forUpdate: true,
    })
    if (tile === null) {
      throw new SourceTileNotFoundError(input.revisionId, input.pageNo, input.tileNo)
    }
    if (tile.evidenceBbox === null) {
      throw new SourceTileEvidenceBboxMissingError(tile.id)
    }
    const pageAsset = await findAsset(tx, page.evidenceSha256Hex)
    const pageSourceUrl = pageAsset?.sourceUrl?.trim() ?? ''
    if (pageAsset === null || pageAsset.visibility !== 'public' || pageSourceUrl === '') {
      throw new SourceTilePageEvidenceUnavailableError(page.id)
    }
    const asset = await registerVerifiedAsset(tx, storage, {
      bytes: input.bytes,
      mimeType: input.mimeType,
      kind: 'evidence_tile',
      visibility: 'public',
      sourceUrl: pageSourceUrl,
      attribution: pageAsset.attribution,
    })
    if (asset.sha256Hex !== input.sha256Hex) {
      throw new EvidenceTileHashMismatchError(input.sha256Hex, asset.sha256Hex)
    }
    const outcome: 'stored' | 'replayed' =
      tile.tileSha256Hex === input.sha256Hex ? 'replayed' : 'stored'
    if (outcome === 'stored') {
      const bound = await bindSourceTileTileSha(tx, {
        tileId: tile.id,
        sha256Hex: asset.sha256Hex,
      })
      if (!bound) {
        throw new SourceTileNotFoundError(input.revisionId, input.pageNo, input.tileNo)
      }
    }
    return {
      sourceTileId: tile.id,
      revisionId: tile.campaignRevisionId,
      pageNo: page.pageNo,
      tileNo: tile.tileNo,
      sha256Hex: asset.sha256Hex,
      mimeType: asset.mimeType,
      sizeBytes: asset.sizeBytes,
      width: input.width,
      height: input.height,
      outcome,
    }
  })
}
