import { newId } from '../../domain'
import { registerVerifiedAsset } from '../evidence'
import type { StoragePort } from '../../platform/storage/port'
import { withTenant } from '../../platform/db'
import {
  insertCampaign,
  insertCampaignPage,
  insertCampaignRevision,
  setCoverageState,
  type CampaignValidDuring,
  type CampaignsSql,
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

// The machine's own edges, followed exactly: discovered → capturing →
// complete (the state trigger refuses any shortcut). The coverage trigger
// validates the 'complete' step; a 23514 there is mapped to
// CoverageIncompleteError naming what the trigger found.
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
      try {
        const capturing = await setCoverageState(tx2, {
          revisionId: input.revisionId,
          to: 'capturing',
          expectedVersion: input.expectedVersion,
        })
        if (!capturing) {
          throw new RevisionConflictError(input.revisionId)
        }
        const complete = await setCoverageState(tx2, {
          revisionId: input.revisionId,
          to: 'complete',
          expectedVersion: input.expectedVersion + 1,
        })
        if (!complete) {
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
