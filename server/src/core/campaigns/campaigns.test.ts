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
import { isPinned } from '../evidence'
import {
  capturePage,
  completeCampaignRevision,
  CoverageIncompleteError,
  insertSourceTile,
  registerCampaign,
  RevisionConflictError,
  setTileDisposition,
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
})
