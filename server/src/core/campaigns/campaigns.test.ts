import { afterAll, beforeAll, expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  makeCompleteCampaign,
  makeSource,
  syntheticActor,
  syntheticEvidenceBytes,
} from '../../../test-support/fixtures/registry'
import { newId } from '../../domain'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import { isPinned, registerVerifiedAsset } from '../evidence'
import { insertReviewDecision, openReviewTask } from '../review'
import {
  bindSourceTileTileSha,
  CampaignRevisionNotFoundError,
  capturePage,
  completeCampaignRevision,
  confirmRevisionCaptured,
  CoverageIncompleteError,
  declareDiscoveredTiles,
  DiscoveredTilesImmutableError,
  failRevisionCoverage,
  getCampaignRevision,
  IllegalRevisionStateError,
  insertSourceTile,
  registerCampaign,
  registerOrAdvanceCampaignRevision,
  RevisionConflictError,
  setTileDisposition,
  SourceNotFoundError,
  SourceNotRunnableError,
  startRevisionCapture,
  updateSourceTileReview,
} from './index'

let fake: FakeS3
let config: R2StorageConfig
let storage: StoragePort

beforeAll(async () => {
  fake = await startFakeS3()
  config = {
    endpoint: fake.url,
    publicBucket: 'evidence-public-test',
    privateBucket: 'evidence-private-test',
    accessKeyId: 'test-access-key-id',
    secretAccessKey: 'test-secret-access-key',
  }
  storage = createR2Storage(createR2Client(config), config)
})

afterAll(() => {
  return fake.stop()
})

describePg('the campaign manifest and coverage', () => {
  test('coverage_state complete is refused while the captured pages do not equal discovered_pages (23514)', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000007')
    const { storeSourceId } = await makeSource(db)
    const { revisionId } = await registerCampaign(db.app, {
      storeSourceId,
      sourceCampaignRef: `fixture-campaign-${newId()}`,
      revisionManifest: { source: 'fixture', pages: 2, product: 'fixture-product' },
      discoveredPages: 2,
      discoveredTiles: 0,
    })
    await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(1),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    const error = await completeCampaignRevision(db.app, {
      revisionId,
      expectedVersion: 1,
      actor,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(CoverageIncompleteError)
    expect((error as { sqlstate?: string }).sqlstate).toBe('23514')
    // The raw update raises 23514 from the coverage trigger: moved to
    // capturing first, so the state machine's edge is legal and the
    // coverage refusal is the one that speaks.
    const capturing = await db.app`
      update app.campaign_revisions set coverage_state = 'capturing'
      where id = ${revisionId}::uuid
      returning id`
    expect(capturing.length).toBe(1)
    const rawError = await db.app`
      update app.campaign_revisions set coverage_state = 'complete'
      where id = ${revisionId}::uuid`.catch((e) => e)
    expect((rawError as { code?: string }).code).toBe('23514')
    expect((rawError as Error).message).toContain('do not equal discovered_pages')
  })

  test('coverage_state complete is refused while a tile has no disposition (23514)', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000008')
    const { storeSourceId } = await makeSource(db)
    const { revisionId } = await registerCampaign(db.app, {
      storeSourceId,
      sourceCampaignRef: `fixture-campaign-${newId()}`,
      revisionManifest: { source: 'fixture', pages: 1, product: 'fixture-product' },
      discoveredPages: 1,
      discoveredTiles: 1,
    })
    const { pageId } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(2),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    await insertSourceTile(db.app, { id: newId(), revisionId, pageId, tileNo: 1 })
    const error = await completeCampaignRevision(db.app, {
      revisionId,
      expectedVersion: 1,
      actor,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(CoverageIncompleteError)
    expect((error as { sqlstate?: string }).sqlstate).toBe('23514')
    expect((error as Error).message).toContain('a tile has no disposition')
  })

  test('a rejected tile without a named decision is refused (23514, the CHECK)', async () => {
    const db = pgDb()
    const { storeSourceId } = await makeSource(db)
    const { revisionId } = await registerCampaign(db.app, {
      storeSourceId,
      sourceCampaignRef: `fixture-campaign-${newId()}`,
      revisionManifest: { source: 'fixture', pages: 1, product: 'fixture-product' },
      discoveredPages: 1,
      discoveredTiles: 1,
    })
    const { pageId } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(3),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    const insertError = await insertSourceTile(db.app, {
      id: newId(),
      revisionId,
      pageId,
      tileNo: 1,
      disposition: 'rejected',
    }).catch((e) => e)
    expect((insertError as { code?: string }).code).toBe('23514')
    const tileId = newId()
    await insertSourceTile(db.app, { id: tileId, revisionId, pageId, tileNo: 2 })
    const dispositionError = await setTileDisposition(db.app, {
      tileId,
      disposition: 'rejected',
    }).catch((e) => e)
    expect((dispositionError as { code?: string }).code).toBe('23514')
  })

  test('campaign_pages denies mutation as rumaq_app (42501)', async () => {
    const db = pgDb()
    const { storeSourceId } = await makeSource(db)
    const { revisionId } = await registerCampaign(db.app, {
      storeSourceId,
      sourceCampaignRef: `fixture-campaign-${newId()}`,
      revisionManifest: { source: 'fixture', pages: 1, product: 'fixture-product' },
      discoveredPages: 1,
      discoveredTiles: 1,
    })
    const { pageId } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(4),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    const updateError = await db.app`
      update app.campaign_pages set page_no = page_no where id = ${pageId}::uuid`.catch((e) => e)
    expect((updateError as { code?: string }).code).toBe('42501')
    const deleteError = await db.app`
      delete from app.campaign_pages where id = ${pageId}::uuid`.catch((e) => e)
    expect((deleteError as { code?: string }).code).toBe('42501')
  })

  test('a page insert pins its evidence (retention can never select it)', async () => {
    const db = pgDb()
    const { storeSourceId } = await makeSource(db)
    const { revisionId } = await registerCampaign(db.app, {
      storeSourceId,
      sourceCampaignRef: `fixture-campaign-${newId()}`,
      revisionManifest: { source: 'fixture', pages: 1, product: 'fixture-product' },
      discoveredPages: 1,
      discoveredTiles: 1,
    })
    const { sha256Hex } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(5),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    expect(await isPinned(db.app, sha256Hex)).toBe(true)
    const pins = await db.app`
      select owner_type, owner_id from app.evidence_pins
      where sha256 = ${Buffer.from(sha256Hex, 'hex')}::bytea`
    expect(pins.length).toBe(1)
    expect((pins[0] as { owner_type: string }).owner_type).toBe('campaign_page')
  })

  test('a moved revision version refuses the coverage flow (the expected-version refusal)', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000009')
    const { storeSourceId } = await makeSource(db)
    const { revisionId } = await registerCampaign(db.app, {
      storeSourceId,
      sourceCampaignRef: `fixture-campaign-${newId()}`,
      revisionManifest: { source: 'fixture', pages: 1, product: 'fixture-product' },
      discoveredPages: 1,
      discoveredTiles: 1,
    })
    const { pageId } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(6),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    await insertSourceTile(db.app, {
      id: newId(),
      revisionId,
      pageId,
      tileNo: 1,
      disposition: 'accepted',
    })
    // The version moved under the caller: the flow is refused, the
    // revision stays as it was.
    const error = await completeCampaignRevision(db.app, {
      revisionId,
      expectedVersion: 5,
      actor,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(RevisionConflictError)
    const state = await db.app`
      select coverage_state from app.campaign_revisions where id = ${revisionId}::uuid`
    expect((state[0] as { coverage_state: string }).coverage_state).toBe('discovered')
  })

  test('completion requires a declared discovered_tiles (23514, #814 W6)', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000010')
    const { storeSourceId } = await makeSource(db)
    const { revisionId } = await registerCampaign(db.app, {
      storeSourceId,
      sourceCampaignRef: `fixture-campaign-${newId()}`,
      revisionManifest: { source: 'fixture', pages: 1, product: 'fixture-product' },
      discoveredPages: 1,
      discoveredTiles: null,
    })
    const { pageId } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(7),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    await insertSourceTile(db.app, {
      id: newId(),
      revisionId,
      pageId,
      tileNo: 1,
      disposition: 'accepted',
    })
    const error = await completeCampaignRevision(db.app, {
      revisionId,
      expectedVersion: 1,
      actor,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(CoverageIncompleteError)
    expect((error as Error).message).toContain('discovered_tiles must be declared')
  })

  test('completion requires the captured tiles to equal discovered_tiles (23514, #814 W6)', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000011')
    const { storeSourceId } = await makeSource(db)
    const { revisionId } = await registerCampaign(db.app, {
      storeSourceId,
      sourceCampaignRef: `fixture-campaign-${newId()}`,
      revisionManifest: { source: 'fixture', pages: 1, product: 'fixture-product' },
      discoveredPages: 1,
      discoveredTiles: 2,
    })
    const { pageId } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(8),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    await insertSourceTile(db.app, {
      id: newId(),
      revisionId,
      pageId,
      tileNo: 1,
      disposition: 'accepted',
    })
    const error = await completeCampaignRevision(db.app, {
      revisionId,
      expectedVersion: 1,
      actor,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(CoverageIncompleteError)
    expect((error as Error).message).toContain('do not equal discovered_tiles')
  })

  test('a completed revision refuses new pages and tiles (42501, #814 W5)', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000012')
    const { storeSourceId } = await makeSource(db)
    const { revisionId } = await registerCampaign(db.app, {
      storeSourceId,
      sourceCampaignRef: `fixture-campaign-${newId()}`,
      revisionManifest: { source: 'fixture', pages: 1, product: 'fixture-product' },
      discoveredPages: 1,
      discoveredTiles: 1,
    })
    const { pageId } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    await insertSourceTile(db.app, {
      id: newId(),
      revisionId,
      pageId,
      tileNo: 1,
      disposition: 'accepted',
    })
    await completeCampaignRevision(db.app, { revisionId, expectedVersion: 1, actor })
    const pageError = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 2,
      bytes: syntheticEvidenceBytes(10),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    }).catch((e) => e)
    expect((pageError as { code?: string }).code).toBe('42501')
    const tileError = await insertSourceTile(db.app, {
      id: newId(),
      revisionId,
      pageId,
      tileNo: 99,
      disposition: 'accepted',
    }).catch((e) => e)
    expect((tileError as { code?: string }).code).toBe('42501')
    const pages = await db.app`
      select count(*)::int as count from app.campaign_pages
      where campaign_revision_id = ${revisionId}::uuid`
    expect((pages[0] as { count: number }).count).toBe(1)
  })

  test("a completed revision's tile disposition is frozen (42501, #814 W5)", async () => {
    const db = pgDb()
    const { storeSourceId } = await makeSource(db)
    const campaign = await makeCompleteCampaign(db, storage, {
      storeSourceId,
      title: 'Promo Akhir Pekan',
      validDuring: { lower: '2026-12-01', upper: '2026-12-08' },
    })
    const tileId = campaign.tileIds[0]
    const error = await setTileDisposition(db.app, {
      tileId,
      disposition: 'quarantined',
    }).catch((e) => e)
    expect((error as { code?: string }).code).toBe('42501')
    const titleError = await db.app`
      update app.campaign_revisions set title = 'Edited'
      where id = ${campaign.revisionId}::uuid`.catch((e) => e)
    expect((titleError as { code?: string }).code).toBe('42501')
    const windowError = await db.app`
      update app.campaign_revisions set valid_during = daterange('2026-12-02', '2026-12-09', '[)')
      where id = ${campaign.revisionId}::uuid`.catch((e) => e)
    expect((windowError as { code?: string }).code).toBe('42501')
    const tiles = await db.app`
      select disposition from app.source_tiles where id = ${tileId}::uuid`
    expect((tiles[0] as { disposition: string }).disposition).toBe('accepted')
  })

  test('registerOrAdvanceCampaignRevision verifies runnable sources, allocates sequential revision_no, and serializes concurrent calls', async () => {
    const db = pgDb()
    const missingError = await registerOrAdvanceCampaignRevision(db.app, {
      storeSourceId: newId(),
      sourceCampaignRef: `ref-${newId()}`,
      revisionManifest: { pages: 1 },
      discoveredPages: 1,
    }).catch((e) => e)
    expect(missingError).toBeInstanceOf(SourceNotFoundError)

    for (const runMode of ['disabled', 'suspended'] as const) {
      const { storeSourceId } = await makeSource(db, { runMode })
      const err = await registerOrAdvanceCampaignRevision(db.app, {
        storeSourceId,
        sourceCampaignRef: `ref-${newId()}`,
        revisionManifest: { pages: 1 },
        discoveredPages: 1,
      }).catch((e) => e)
      expect(err).toBeInstanceOf(SourceNotRunnableError)
    }

    const { storeSourceId } = await makeSource(db, { runMode: 'manual_only' })
    const campaignRef = `superindo:jabodetabek-palembang:katalog:${newId()}`

    const first = await registerOrAdvanceCampaignRevision(db.app, {
      storeSourceId,
      sourceCampaignRef: campaignRef,
      revisionManifest: { hub: 'katalog', pages: 2 },
      discoveredPages: 2,
      title: 'Katalog Super Hemat',
    })
    expect(first.revisionNo).toBe(1)
    expect(first.coverageState).toBe('capturing')
    expect(first.version).toBe(2)

    const rev1 = await getCampaignRevision(db.app, first.revisionId)
    expect(rev1?.discoveredTiles).toBeNull()
    expect(rev1?.coverageState).toBe('capturing')

    const second = await registerOrAdvanceCampaignRevision(db.app, {
      storeSourceId,
      sourceCampaignRef: campaignRef,
      revisionManifest: { hub: 'katalog', pages: 3 },
      discoveredPages: 3,
    })
    expect(second.campaignId).toBe(first.campaignId)
    expect(second.revisionNo).toBe(2)
    expect(second.coverageState).toBe('capturing')

    // Concurrent revision allocations for a shared campaign serialize cleanly.
    const concurrentRef = `superindo:jabodetabek-palembang:concurrent:${newId()}`
    const concurrentResults = await Promise.all([
      registerOrAdvanceCampaignRevision(db.app, {
        storeSourceId,
        sourceCampaignRef: concurrentRef,
        revisionManifest: { seq: 'a' },
        discoveredPages: 1,
      }),
      registerOrAdvanceCampaignRevision(db.app, {
        storeSourceId,
        sourceCampaignRef: concurrentRef,
        revisionManifest: { seq: 'b' },
        discoveredPages: 1,
      }),
      registerOrAdvanceCampaignRevision(db.app, {
        storeSourceId,
        sourceCampaignRef: concurrentRef,
        revisionManifest: { seq: 'c' },
        discoveredPages: 1,
      }),
    ])
    const campaignIds = new Set(concurrentResults.map((r) => r.campaignId))
    expect(campaignIds.size).toBe(1)
    expect(concurrentResults.map((r) => r.revisionNo).sort((a, b) => a - b)).toEqual([1, 2, 3])
  })

  test('write-once discovered_tiles: NULL -> int succeeds once, 2nd update raises 42501, and terminal states refuse 42501', async () => {
    const db = pgDb()
    const { storeSourceId } = await makeSource(db)
    const rev = await registerOrAdvanceCampaignRevision(db.app, {
      storeSourceId,
      sourceCampaignRef: `write-once-${newId()}`,
      revisionManifest: { pages: 1 },
      discoveredPages: 1,
    })
    expect(rev.version).toBe(2)

    // First declaration (NULL -> 4) succeeds while capturing.
    const declared = await declareDiscoveredTiles(db.app, {
      revisionId: rev.revisionId,
      discoveredTiles: 4,
      expectedVersion: rev.version,
    })
    expect(declared.discoveredTiles).toBe(4)
    expect(declared.version).toBe(3)

    // Same-count re-declaration (4 -> 4) is also refused and never bumps version.
    const sameCountError = await declareDiscoveredTiles(db.app, {
      revisionId: rev.revisionId,
      discoveredTiles: 4,
      expectedVersion: declared.version,
    }).catch((e) => e)
    expect(sameCountError).toBeInstanceOf(DiscoveredTilesImmutableError)
    expect((sameCountError as { code?: string }).code).toBe('42501')
    const afterSameCount = await getCampaignRevision(db.app, rev.revisionId)
    expect(afterSameCount?.version).toBe(declared.version)
    expect(afterSameCount?.discoveredTiles).toBe(4)

    // Second update (4 -> 5) is refused with 42501.
    const repeatError = await declareDiscoveredTiles(db.app, {
      revisionId: rev.revisionId,
      discoveredTiles: 5,
      expectedVersion: declared.version,
    }).catch((e) => e)
    expect(repeatError).toBeInstanceOf(DiscoveredTilesImmutableError)
    expect((repeatError as { code?: string }).code).toBe('42501')

    // Raw SQL attempt to clear or change discovered_tiles also raises 42501.
    const rawClearError = await db.app`
      update app.campaign_revisions set discovered_tiles = null
      where id = ${rev.revisionId}::uuid`.catch((e) => e)
    expect((rawClearError as { code?: string }).code).toBe('42501')

    // Terminal state (coverage_failed / review_required) refuses NULL -> int with 42501.
    const failedRev = await registerOrAdvanceCampaignRevision(db.app, {
      storeSourceId,
      sourceCampaignRef: `terminal-refuse-${newId()}`,
      revisionManifest: { pages: 1 },
      discoveredPages: 1,
    })
    const failed = await failRevisionCoverage(db.app, {
      revisionId: failedRev.revisionId,
      to: 'coverage_failed',
      expectedVersion: failedRev.version,
    })
    expect(failed.coverageState).toBe('coverage_failed')

    const terminalErr = await declareDiscoveredTiles(db.app, {
      revisionId: failedRev.revisionId,
      discoveredTiles: 2,
      expectedVersion: failed.version,
    }).catch((e) => e)
    expect(terminalErr).toBeInstanceOf(DiscoveredTilesImmutableError)
    expect((terminalErr as { code?: string }).code).toBe('42501')

    const rawTerminalErr = await db.app`
      update app.campaign_revisions set discovered_tiles = 2
      where id = ${failedRev.revisionId}::uuid`.catch((e) => e)
    expect((rawTerminalErr as { code?: string }).code).toBe('42501')
  })

  test('discovery lifecycle: startRevisionCapture, confirmRevisionCaptured, failRevisionCoverage, W6 null refusal, and completeCampaignRevision from capturing', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000041')
    const { storeSourceId } = await makeSource(db)

    // startRevisionCapture: discovered -> capturing
    const { revisionId: manualRevId } = await registerCampaign(db.app, {
      storeSourceId,
      sourceCampaignRef: `manual-start-${newId()}`,
      revisionManifest: { pages: 1 },
      discoveredPages: 1,
      discoveredTiles: null,
    })
    const staleStart = await startRevisionCapture(db.app, {
      revisionId: manualRevId,
      expectedVersion: 99,
    }).catch((e) => e)
    expect(staleStart).toBeInstanceOf(RevisionConflictError)

    const started = await startRevisionCapture(db.app, {
      revisionId: manualRevId,
      expectedVersion: 1,
    })
    expect(started.coverageState).toBe('capturing')
    expect(started.version).toBe(2)

    const doubleStart = await startRevisionCapture(db.app, {
      revisionId: manualRevId,
      expectedVersion: started.version,
    }).catch((e) => e)
    expect(doubleStart).toBeInstanceOf(IllegalRevisionStateError)

    // review_required transition
    const reviewReq = await failRevisionCoverage(db.app, {
      revisionId: manualRevId,
      to: 'review_required',
      expectedVersion: started.version,
    })
    expect(reviewReq.coverageState).toBe('review_required')
    expect(reviewReq.version).toBe(3)

    // confirmRevisionCaptured verifies captured_pages === discovered_pages
    const rev = await registerOrAdvanceCampaignRevision(db.app, {
      storeSourceId,
      sourceCampaignRef: `capture-complete-${newId()}`,
      revisionManifest: { pages: 2 },
      discoveredPages: 2,
    })
    const incompleteConfirm = await confirmRevisionCaptured(db.app, {
      revisionId: rev.revisionId,
      expectedVersion: rev.version,
    }).catch((e) => e)
    expect(incompleteConfirm).toBeInstanceOf(CoverageIncompleteError)

    const p1 = await capturePage(db.app, storage, {
      revisionId: rev.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(4101),
      mimeType: 'image/jpeg',
      sourceUrl: 'https://example.test/p1',
      attribution: 'fixture',
    })
    const p2 = await capturePage(db.app, storage, {
      revisionId: rev.revisionId,
      pageNo: 2,
      bytes: syntheticEvidenceBytes(4102),
      mimeType: 'image/jpeg',
      sourceUrl: 'https://example.test/p2',
      attribution: 'fixture',
    })

    const confirmed = await confirmRevisionCaptured(db.app, {
      revisionId: rev.revisionId,
      expectedVersion: rev.version,
    })
    expect(confirmed.coverageState).toBe('capturing')
    expect(confirmed.discoveredPages).toBe(2)
    expect(confirmed.capturedPages).toBe(2)
    expect(confirmed.version).toBe(rev.version)

    // W6: completing from capturing while discovered_tiles IS NULL is still refused (23514).
    const nullTilesCompleteErr = await completeCampaignRevision(db.app, {
      revisionId: rev.revisionId,
      expectedVersion: rev.version,
      actor,
    }).catch((e) => e)
    expect(nullTilesCompleteErr).toBeInstanceOf(CoverageIncompleteError)
    expect((nullTilesCompleteErr as Error).message).toContain('discovered_tiles must be declared')

    // Declare tiles + insert tiles with dispositions, then complete from capturing!
    const withTiles = await declareDiscoveredTiles(db.app, {
      revisionId: rev.revisionId,
      discoveredTiles: 2,
      expectedVersion: rev.version,
    })
    await insertSourceTile(db.app, {
      id: newId(),
      revisionId: rev.revisionId,
      pageId: p1.pageId,
      tileNo: 1,
      disposition: 'accepted',
    })
    await insertSourceTile(db.app, {
      id: newId(),
      revisionId: rev.revisionId,
      pageId: p2.pageId,
      tileNo: 1,
      disposition: 'accepted',
    })

    await completeCampaignRevision(db.app, {
      revisionId: rev.revisionId,
      expectedVersion: withTiles.version,
      actor,
    })
    const completed = await getCampaignRevision(db.app, rev.revisionId)
    expect(completed?.coverageState).toBe('complete')
    expect(completed?.discoveredTiles).toBe(2)
    expect(completed?.version).toBe(withTiles.version + 1)

    // Completing an already-complete revision is refused cleanly.
    const recompletingErr = await completeCampaignRevision(db.app, {
      revisionId: rev.revisionId,
      expectedVersion: completed?.version ?? 0,
      actor,
    }).catch((e) => e)
    expect(recompletingErr).toBeInstanceOf(IllegalRevisionStateError)

    // Missing revision id throws CampaignRevisionNotFoundError.
    const notFoundErr = await confirmRevisionCaptured(db.app, {
      revisionId: newId(),
    }).catch((e) => e)
    expect(notFoundErr).toBeInstanceOf(CampaignRevisionNotFoundError)
  })

  test('updateSourceTileReview clears tile_sha256 only when the evidence bbox changes or is cleared (#1020)', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000123')
    const { storeSourceId } = await makeSource(db)
    const { revisionId } = await registerCampaign(db.app, {
      storeSourceId,
      sourceCampaignRef: `fixture-tile-review-${newId()}`,
      revisionManifest: { source: 'fixture', pages: 1, product: 'fixture-product' },
      discoveredPages: 1,
      discoveredTiles: 1,
    })
    const page = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(51),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/tile-review',
      attribution: 'fixture',
    })
    const tileId = newId()
    await insertSourceTile(db.app, {
      id: tileId,
      revisionId,
      pageId: page.pageId,
      tileNo: 1,
      disposition: 'accepted',
      evidenceBbox: [0.1, 0.2, 0.8, 0.9],
    })
    const tileAsset = await registerVerifiedAsset(db.app, storage, {
      bytes: syntheticEvidenceBytes(52),
      mimeType: 'image/webp',
      kind: 'evidence_tile',
      visibility: 'public',
      sourceUrl: 'https://example.test/tile-review-tile',
      attribution: 'fixture',
    })
    const bindTile = async () => {
      expect(
        await bindSourceTileTileSha(db.app, {
          tileId,
          sha256Hex: tileAsset.sha256Hex,
        })
      ).toBe(true)
    }
    await bindTile()
    const { taskId } = await openReviewTask(db.app, {
      queue: 'extraction',
      subjectType: 'source_tile',
      subjectId: tileId,
    })
    const decisionId = newId()
    await insertReviewDecision(db.app, {
      id: decisionId,
      taskId,
      decision: 'accept_tile',
      actorUserId: actor.userId,
      expectedVersion: 1,
    })
    const readTile = async () => {
      const [row] = await db.readonly`
        select
          encode(tile_sha256, 'hex') as tile_sha256_hex,
          evidence_bbox
        from app.source_tiles where id = ${tileId}::uuid`
      const raw = row as {
        tile_sha256_hex: string | null
        evidence_bbox: Array<number | string> | null
      }
      return {
        tile_sha256_hex: raw.tile_sha256_hex,
        evidence_bbox: raw.evidence_bbox === null ? null : raw.evidence_bbox.map(Number),
      }
    }

    // Disposition-only update leaves the bbox and tile binding untouched.
    expect(
      await updateSourceTileReview(db.app, {
        tileId,
        disposition: 'quarantined',
        reasonCode: 'manual_review',
        decisionId,
        decidedBy: actor.userId,
      })
    ).toBe(true)
    expect(await readTile()).toEqual({
      tile_sha256_hex: tileAsset.sha256Hex,
      evidence_bbox: [0.1, 0.2, 0.8, 0.9],
    })

    // Changing the bbox invalidates the bound crop.
    expect(
      await updateSourceTileReview(db.app, {
        tileId,
        disposition: 'accepted',
        reasonCode: null,
        decisionId,
        decidedBy: actor.userId,
        evidenceBbox: [0.2, 0.25, 0.7, 0.85],
      })
    ).toBe(true)
    expect(await readTile()).toEqual({
      tile_sha256_hex: null,
      evidence_bbox: [0.2, 0.25, 0.7, 0.85],
    })

    // Clearing the bbox also clears the bound crop.
    await bindTile()
    expect(
      await updateSourceTileReview(db.app, {
        tileId,
        disposition: 'accepted',
        reasonCode: null,
        decisionId,
        decidedBy: actor.userId,
        clearEvidenceBbox: true,
      })
    ).toBe(true)
    expect(await readTile()).toEqual({ tile_sha256_hex: null, evidence_bbox: null })
  })
})
