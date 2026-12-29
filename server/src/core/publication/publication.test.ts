import { afterAll, beforeAll, expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  makeAcceptedOfferVersion,
  makeAcceptedOfferWithVersionBump,
  makeApprovedBatch,
  makeCompleteCampaign,
  makeProduct,
  makeSource,
  syntheticActor,
  syntheticEvidenceBytes,
} from '../../../test-support/fixtures/registry'
import type { CampaignFixture } from '../../../test-support/fixtures/registry'
import {
  acceptOfferVersion,
  insertOffer,
  insertOfferVersion,
  insertOfferVersionEvidence,
  insertOfferVersionPrice,
  insertOfferVersionRegion,
  submitOfferVersionForReview,
} from '../offers'
import { capturePage, insertSourceTile, registerCampaign } from '../campaigns'
import { setSourceVisibility } from '../sources'
import { newId } from '../../domain'
import { canonicalJson, sha256Hex } from '../../platform/crypto'
import { withTenant } from '../../platform/db'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import { registerVerifiedAsset } from '../evidence'
import { insertPublicationBatch, listCurrentOffers } from './index'
import {
  BatchNotApprovedError,
  commitPublicationBatch,
  listVisiblePointersForSource,
  ManifestMismatchError,
  NothingToWithdrawError,
  VersionNotAcceptableError,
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

// A pending_review version with every commit-side prerequisite except the
// state, for the refusal cases that compose the fixtures directly.
async function buildPendingVersion(
  db: ReturnType<typeof pgDb>,
  opts: {
    campaignRevisionId: string
    tileId: string
    regionId: string
    offerId?: string
    offerSeq?: number
  }
): Promise<{ offerId: string; offerVersionId: string }> {
  const offerId = opts.offerId ?? newId()
  if (opts.offerId === undefined) {
    await insertOffer(db.app, { id: offerId, sourceTileId: opts.tileId })
  }
  const product = await makeProduct(db)
  const offerVersionId = newId()
  await insertOfferVersion(db.app, {
    id: offerVersionId,
    offerId,
    offerSeq: opts.offerSeq ?? 1,
    campaignRevisionId: opts.campaignRevisionId,
    productId: product.productId,
    validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
  })
  await insertOfferVersionPrice(db.app, { offerVersionId, basis: 'shelf', amount: 15000 })
  await insertOfferVersionRegion(db.app, { offerVersionId, retailerRegionId: opts.regionId })
  const asset = await registerVerifiedAsset(db.app, storage, {
    bytes: syntheticEvidenceBytes(2000 + (opts.offerSeq ?? 1)),
    mimeType: 'image/webp',
    kind: 'offer_version',
    visibility: 'public',
    sourceUrl: 'https://example.test/fixture',
    attribution: 'fixture',
  })
  await insertOfferVersionEvidence(db.app, { offerVersionId, sha256: asset.sha256Hex })
  await submitOfferVersionForReview(db.app, { offerVersionId, expectedVersion: 1 })
  return { offerId, offerVersionId }
}

async function acceptPendingVersion(
  db: ReturnType<typeof pgDb>,
  offerVersionId: string
): Promise<void> {
  await db.app.begin(async (tx) =>
    withTenant(tx, syntheticActor('000000000011'), (tx2) =>
      acceptOfferVersion(tx2, {
        offerVersionId,
        decidedBy: syntheticActor('000000000011').userId,
      })
    )
  )
}

// A complete campaign and its fully accepted version — the happy publish
// path every case below composes.
async function publishableOffer(
  db: ReturnType<typeof pgDb>,
  storeSourceId: string,
  regionId: string
): Promise<{
  offerId: string
  offerVersionId: string
  campaignFixture: CampaignFixture
}> {
  const campaignFixture = await makeCompleteCampaign(db, storage, { storeSourceId })
  const offer = await makeAcceptedOfferVersion(db, storage, { campaignFixture, regionId })
  return {
    offerId: offer.offerId,
    offerVersionId: offer.offerVersionId,
    campaignFixture,
  }
}

async function countItems(db: ReturnType<typeof pgDb>, batchId: string): Promise<number> {
  const rows = await db.app`
    select count(*) as n from app.publication_items where batch_id = ${batchId}::uuid`
  return Number((rows[0] as { n: number }).n)
}

async function countPointers(db: ReturnType<typeof pgDb>, offerId: string): Promise<number> {
  const rows = await db.app`
    select count(*) as n from app.published_current where offer_id = ${offerId}::uuid`
  return Number((rows[0] as { n: number }).n)
}

async function batchState(db: ReturnType<typeof pgDb>, batchId: string): Promise<string> {
  const rows = await db.app`
    select state from app.publication_batches where id = ${batchId}::uuid`
  return (rows[0] as { state: string }).state
}

async function countEvents(db: ReturnType<typeof pgDb>, batchId: string): Promise<number> {
  const rows = await db.app`
    select count(*) as n from app.publication_events where batch_id = ${batchId}::uuid`
  return Number((rows[0] as { n: number }).n)
}

async function countOutbox(db: ReturnType<typeof pgDb>, batchId: string): Promise<number> {
  const rows = await db.app`
    select count(*) as n from app.outbox_events
    where event_type = 'publication.committed' and payload->>'batchId' = ${batchId}`
  return Number((rows[0] as { n: number }).n)
}

function batchHashOf(
  items: Array<{ offerId: string; offerVersionId: string | null; action: string }>
): string {
  return sha256Hex(canonicalJson(items))
}

describePg('the publication commit, the withdrawal and the kill switch', () => {
  test('the commit publishes every item, moves the pointers, marks the batch published and writes the outbox event in one transaction', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const offer = await publishableOffer(db, storeSourceId, regionId)
    const batch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    const result = await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    })
    expect(result.alreadyPublished).toBe(false)
    expect(result.published).toEqual([offer.offerId])
    const items = await db.app`
      select action, offer_version_id from app.publication_items where batch_id = ${batch.batchId}::uuid`
    expect(items.length).toBe(1)
    const pointer = await db.app`
      select offer_version_id, published_by_batch_id, withdrawn_at
      from app.published_current
      where offer_id = ${offer.offerId}::uuid`
    expect(pointer.length).toBe(1)
    const pointerRow = pointer[0] as {
      offer_version_id: string
      published_by_batch_id: string
      withdrawn_at: Date | null
    }
    expect(pointerRow.offer_version_id).toBe(offer.offerVersionId)
    expect(pointerRow.published_by_batch_id).toBe(batch.batchId)
    expect(pointerRow.withdrawn_at).toBeNull()
    const batchRow = await db.app`
      select state, published_at from app.publication_batches where id = ${batch.batchId}::uuid`
    expect((batchRow[0] as { state: string }).state).toBe('published')
    expect((batchRow[0] as { published_at: Date }).published_at).not.toBeNull()
    const events = await db.app`
      select event_type, payload from app.publication_events where batch_id = ${batch.batchId}::uuid`
    expect(events.length).toBe(1)
    expect((events[0] as { event_type: string }).event_type).toBe('publication.committed')
    const outbox = await db.app`
      select payload from app.outbox_events
      where event_type = 'publication.committed' and payload->>'batchId' = ${batch.batchId}`
    expect(outbox.length).toBe(1)
    const payload = (outbox[0] as { payload: { manifestHashHex: string } }).payload
    expect(payload.manifestHashHex).toBe(batch.manifestHashHex)
  })

  test('the publication commit is all-or-nothing under a fault between steps', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const offer = await publishableOffer(db, storeSourceId, regionId)
    const batch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    // The fault after the item receipts: everything rolls back.
    const error = await commitPublicationBatch(
      db.app,
      { batchId: batch.batchId, expectedManifestHashHex: batch.manifestHashHex },
      {
        afterItemsWritten: async () => {
          throw new Error('fault between the receipts and the pointers')
        },
      }
    ).catch((e) => e)
    expect((error as Error).message).toBe('fault between the receipts and the pointers')
    expect(await countItems(db, batch.batchId)).toBe(0)
    expect(await countPointers(db, offer.offerId)).toBe(0)
    expect(await batchState(db, batch.batchId)).toBe('approved')
    expect(await countEvents(db, batch.batchId)).toBe(0)
    expect(await countOutbox(db, batch.batchId)).toBe(0)
    // The retry (same input) succeeds once: exactly one of each.
    const result = await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    })
    expect(result.alreadyPublished).toBe(false)
    expect(await countItems(db, batch.batchId)).toBe(1)
    expect(await countPointers(db, offer.offerId)).toBe(1)
    expect(await countEvents(db, batch.batchId)).toBe(1)
    expect(await countOutbox(db, batch.batchId)).toBe(1)
    // The second hook proves the same for the pointer step.
    const secondOffer = await publishableOffer(db, storeSourceId, regionId)
    const secondBatch = await makeApprovedBatch(db, {
      items: [
        {
          offerId: secondOffer.offerId,
          offerVersionId: secondOffer.offerVersionId,
          action: 'publish',
        },
      ],
    })
    const pointerFault = await commitPublicationBatch(
      db.app,
      {
        batchId: secondBatch.batchId,
        expectedManifestHashHex: secondBatch.manifestHashHex,
      },
      {
        afterPointersMoved: async () => {
          throw new Error('fault after the pointer moves')
        },
      }
    ).catch((e) => e)
    expect((pointerFault as Error).message).toBe('fault after the pointer moves')
    expect(await countItems(db, secondBatch.batchId)).toBe(0)
    expect(await countPointers(db, secondOffer.offerId)).toBe(0)
    expect(await batchState(db, secondBatch.batchId)).toBe('approved')
  })

  test('a second commit of the same batch is a no-op replay (alreadyPublished, one commit per batch id)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const offer = await publishableOffer(db, storeSourceId, regionId)
    const batch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    const first = await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    })
    expect(first.alreadyPublished).toBe(false)
    const second = await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    })
    expect(second.alreadyPublished).toBe(true)
    expect(second.published).toEqual([offer.offerId])
    expect(await countItems(db, batch.batchId)).toBe(1)
    expect(await countOutbox(db, batch.batchId)).toBe(1)
    expect(await countEvents(db, batch.batchId)).toBe(1)
  })

  test('the commit refuses a batch that is not approved', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const offer = await publishableOffer(db, storeSourceId, regionId)
    const items = [
      { offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' as const },
    ]
    const batchId = newId()
    await insertPublicationBatch(db.app, { id: batchId, manifest: items })
    const error = await commitPublicationBatch(db.app, {
      batchId,
      expectedManifestHashHex: batchHashOf(items),
    }).catch((e) => e)
    expect(error).toBeInstanceOf(BatchNotApprovedError)
    expect(await countItems(db, batchId)).toBe(0)
    expect(await batchState(db, batchId)).toBe('draft')
  })

  test('the commit refuses a manifest hash mismatch', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const offer = await publishableOffer(db, storeSourceId, regionId)
    const batch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    const error = await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: 'f'.repeat(64),
    }).catch((e) => e)
    expect(error).toBeInstanceOf(ManifestMismatchError)
    expect(await countItems(db, batch.batchId)).toBe(0)
    expect(await batchState(db, batch.batchId)).toBe('approved')
  })

  test('the commit refuses a corrupt stored manifest', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const offer = await publishableOffer(db, storeSourceId, regionId)
    const batch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    // The repair escape is the only writer the guard trigger admits.
    await db.migrator.begin(async (tx) => {
      await tx`select set_config('rumaq.allow_mutation', 'r8-corrupt-manifest', true)`
      await tx`
        update app.publication_batches set manifest = '{"corrupted":true}'::jsonb
        where id = ${batch.batchId}::uuid`
    })
    const error = await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(ManifestMismatchError)
    expect(await countItems(db, batch.batchId)).toBe(0)
    expect(await batchState(db, batch.batchId)).toBe('approved')
  })

  test('the commit refuses a version that is not accepted', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const campaignFixture = await makeCompleteCampaign(db, storage, { storeSourceId })
    const pending = await buildPendingVersion(db, {
      campaignRevisionId: campaignFixture.revisionId,
      tileId: campaignFixture.tileIds[0],
      regionId,
    })
    const batch = await makeApprovedBatch(db, {
      items: [
        { offerId: pending.offerId, offerVersionId: pending.offerVersionId, action: 'publish' },
      ],
    })
    const error = await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(VersionNotAcceptableError)
    expect((error as Error).message).toContain(pending.offerId)
    expect((error as Error).message).toContain('pending_review')
    expect(await countItems(db, batch.batchId)).toBe(0)
    expect(await batchState(db, batch.batchId)).toBe('approved')
    expect(await countPointers(db, pending.offerId)).toBe(0)
  })

  test('the commit refuses an incomplete campaign revision', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    // The revision stays incomplete: no completeCampaignRevision call.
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
      bytes: syntheticEvidenceBytes(3001),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    const tileId = newId()
    await insertSourceTile(db.app, {
      id: tileId,
      revisionId,
      pageId,
      tileNo: 1,
      disposition: 'accepted',
    })
    const version = await buildPendingVersion(db, {
      campaignRevisionId: revisionId,
      tileId,
      regionId,
    })
    await acceptPendingVersion(db, version.offerVersionId)
    const batch = await makeApprovedBatch(db, {
      items: [
        { offerId: version.offerId, offerVersionId: version.offerVersionId, action: 'publish' },
      ],
    })
    const error = await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(VersionNotAcceptableError)
    expect((error as Error).message).toContain('not complete')
    expect(await countItems(db, batch.batchId)).toBe(0)
    expect(await countPointers(db, version.offerId)).toBe(0)
  })

  test('the commit refuses a hidden source', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const offer = await publishableOffer(db, storeSourceId, regionId)
    // The kill switch flips after the acceptance: the commit re-asserts.
    await setSourceVisibility(db.app, {
      storeSourceId,
      to: 'hidden',
      expectedVersion: 1,
      actor: syntheticActor('000000000012'),
    })
    const batch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    const error = await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(VersionNotAcceptableError)
    expect((error as Error).message).toContain('hidden')
    expect(await countItems(db, batch.batchId)).toBe(0)
    expect(await countPointers(db, offer.offerId)).toBe(0)
  })

  test('the commit refuses a disabled store source (§5.1: it publishes nothing, #814 W8)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db, { runMode: 'disabled' })
    const offer = await publishableOffer(db, storeSourceId, regionId)
    const batch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    const error = await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(VersionNotAcceptableError)
    expect((error as Error).message).toContain('disabled')
    expect(await countItems(db, batch.batchId)).toBe(0)
    expect(await countPointers(db, offer.offerId)).toBe(0)
    expect(await batchState(db, batch.batchId)).toBe('approved')
    // The public read shows nothing for the disabled source's offers.
    const visible = await listCurrentOffers(db.app, {})
    expect(visible.rows.some((row) => row.offerId === offer.offerId)).toBe(false)
  })

  test('the commit refuses a suspended store source (§5.1: no new publish, #814 W8)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db, { runMode: 'suspended' })
    const offer = await publishableOffer(db, storeSourceId, regionId)
    const batch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    const error = await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(VersionNotAcceptableError)
    expect((error as Error).message).toContain('suspended')
    expect(await countItems(db, batch.batchId)).toBe(0)
    expect(await countPointers(db, offer.offerId)).toBe(0)
    expect(await batchState(db, batch.batchId)).toBe('approved')
  })

  test('the commit refuses a version whose multi-buy quantity exceeds its quantity limit (Beli 5 vs Maks 4)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const campaignFixture = await makeCompleteCampaign(db, storage, { storeSourceId })
    const offer = await makeAcceptedOfferVersion(db, storage, {
      campaignFixture,
      regionId,
      multiBuyQuantity: 5,
      quantityLimit: 4,
    })
    const batch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    const error = await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(VersionNotAcceptableError)
    expect((error as Error).message).toContain('multi-buy quantity 5')
    expect((error as Error).message).toContain('quantity limit 4')
    expect(await countItems(db, batch.batchId)).toBe(0)
    expect(await countPointers(db, offer.offerId)).toBe(0)
    expect(await countEvents(db, batch.batchId)).toBe(0)
    expect(await batchState(db, batch.batchId)).toBe('approved')
  })

  test('the commit publishes reachable bundles: equality and either-null combinations', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    for (const combo of [
      { multiBuyQuantity: 5, quantityLimit: 5 },
      { multiBuyQuantity: 5, quantityLimit: null },
      { multiBuyQuantity: null, quantityLimit: 4 },
    ]) {
      const campaignFixture = await makeCompleteCampaign(db, storage, { storeSourceId })
      const offer = await makeAcceptedOfferVersion(db, storage, {
        campaignFixture,
        regionId,
        ...combo,
      })
      const batch = await makeApprovedBatch(db, {
        items: [
          { offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' },
        ],
      })
      const result = await commitPublicationBatch(db.app, {
        batchId: batch.batchId,
        expectedManifestHashHex: batch.manifestHashHex,
      })
      expect(result.published).toEqual([offer.offerId])
      expect(await countPointers(db, offer.offerId)).toBe(1)
    }
  })

  test('withdrawal happens only through a compensating publication', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const offer = await publishableOffer(db, storeSourceId, regionId)
    const publishBatch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    await commitPublicationBatch(db.app, {
      batchId: publishBatch.batchId,
      expectedManifestHashHex: publishBatch.manifestHashHex,
    })
    // The compensating batch withdraws; nothing deletes the pointer row.
    const withdrawBatch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: null, action: 'withdraw' }],
    })
    const result = await commitPublicationBatch(db.app, {
      batchId: withdrawBatch.batchId,
      expectedManifestHashHex: withdrawBatch.manifestHashHex,
    })
    expect(result.withdrawn).toEqual([offer.offerId])
    const pointers = await db.app`
      select withdrawn_at, withdrawn_by_batch_id
      from app.published_current
      where offer_id = ${offer.offerId}::uuid`
    expect(pointers.length).toBe(1)
    const pointer = pointers[0] as { withdrawn_at: Date | null; withdrawn_by_batch_id: string }
    expect(pointer.withdrawn_at).not.toBeNull()
    expect(pointer.withdrawn_by_batch_id).toBe(withdrawBatch.batchId)
    const items = await db.app`
      select action from app.publication_items where batch_id = ${withdrawBatch.batchId}::uuid`
    expect(items.length).toBe(1)
    expect((items[0] as { action: string }).action).toBe('withdraw')
    // A second withdrawal of the same offer: nothing to withdraw.
    const secondWithdraw = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: null, action: 'withdraw' }],
    })
    const error = await commitPublicationBatch(db.app, {
      batchId: secondWithdraw.batchId,
      expectedManifestHashHex: secondWithdraw.manifestHashHex,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(NothingToWithdrawError)
    expect(await countItems(db, secondWithdraw.batchId)).toBe(0)
    // The pointer read for the source is empty while withdrawn.
    const visible = await listVisiblePointersForSource(db.app, storeSourceId)
    expect(visible.length).toBe(0)
  })

  test('the kill switch: flipping public_visibility to hidden empties the current pointer read for that source at once', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const offer = await publishableOffer(db, storeSourceId, regionId)
    const batch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    })
    expect((await listVisiblePointersForSource(db.app, storeSourceId)).length).toBe(1)
    await setSourceVisibility(db.app, {
      storeSourceId,
      to: 'hidden',
      expectedVersion: 1,
      actor: syntheticActor('000000000013'),
    })
    // The same read, the very next call: zero rows, no cache, no delay.
    expect((await listVisiblePointersForSource(db.app, storeSourceId)).length).toBe(0)
    // The switch is state, not destruction: flipping back restores the read.
    await setSourceVisibility(db.app, {
      storeSourceId,
      to: 'public',
      expectedVersion: 2,
      actor: syntheticActor('000000000013'),
    })
    expect((await listVisiblePointersForSource(db.app, storeSourceId)).length).toBe(1)
  })

  test('a re-publish of a withdrawn offer clears the withdrawal and moves the pointer', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const offer = await publishableOffer(db, storeSourceId, regionId)
    const publishBatch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    await commitPublicationBatch(db.app, {
      batchId: publishBatch.batchId,
      expectedManifestHashHex: publishBatch.manifestHashHex,
    })
    const withdrawBatch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: null, action: 'withdraw' }],
    })
    await commitPublicationBatch(db.app, {
      batchId: withdrawBatch.batchId,
      expectedManifestHashHex: withdrawBatch.manifestHashHex,
    })
    // The corrected version (seq 2): its accept supersedes the withdrawn
    // version; the re-publish moves the pointer and clears the withdrawal.
    const correction = await makeAcceptedOfferWithVersionBump(db, storage, {
      offerId: offer.offerId,
      campaignFixture: offer.campaignFixture,
      regionId,
    })
    const republishBatch = await makeApprovedBatch(db, {
      items: [
        { offerId: offer.offerId, offerVersionId: correction.offerVersionId, action: 'publish' },
      ],
    })
    const result = await commitPublicationBatch(db.app, {
      batchId: republishBatch.batchId,
      expectedManifestHashHex: republishBatch.manifestHashHex,
    })
    expect(result.published).toEqual([offer.offerId])
    const pointers = await db.app`
      select offer_version_id, withdrawn_at, withdrawn_by_batch_id
      from app.published_current
      where offer_id = ${offer.offerId}::uuid`
    expect(pointers.length).toBe(1)
    const pointer = pointers[0] as {
      offer_version_id: string
      withdrawn_at: Date | null
      withdrawn_by_batch_id: string | null
    }
    expect(pointer.offer_version_id).toBe(correction.offerVersionId)
    expect(pointer.withdrawn_at).toBeNull()
    expect(pointer.withdrawn_by_batch_id).toBeNull()
    const oldState = await db.app`
      select state from app.offer_versions where id = ${offer.offerVersionId}::uuid`
    expect((oldState[0] as { state: string }).state).toBe('superseded')
    // The pointer read for the source is live again.
    expect((await listVisiblePointersForSource(db.app, storeSourceId)).length).toBe(1)
  })

  test('a batch cannot reach approved without a named approver (CHECK 23514, #814 W9)', async () => {
    const db = pgDb()
    const batchId = newId()
    await insertPublicationBatch(db.app, { id: batchId, manifest: [] })
    // The legal machine edge with no approver: awaiting_approval → approved.
    const first = await db.app`
      update app.publication_batches set state = 'awaiting_approval'::app.publication_state
      where id = ${batchId}::uuid returning id`
    expect(first.length).toBe(1)
    const error = await db.app`
      update app.publication_batches set state = 'approved'::app.publication_state
      where id = ${batchId}::uuid`.catch((e) => e)
    expect((error as { code?: string }).code).toBe('23514')
    expect((error as Error).message).toContain('publication_batches_approver')
    // The batch stays at awaiting_approval: the CHECK is structural, so no
    // write path can approve anonymously.
    expect(await batchState(db, batchId)).toBe('awaiting_approval')
  })

  test('concurrent overlapping batches serialize cleanly on ascending offer locks with zero deadlocks (R8 A1)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const offerA = await publishableOffer(db, storeSourceId, regionId)
    const offerB = await publishableOffer(db, storeSourceId, regionId)

    // Publish offerA first so both batches contend on withdrawing offerA and
    // publishing offerB (which has no published_current row yet).
    const initialBatch = await makeApprovedBatch(db, {
      items: [
        { offerId: offerA.offerId, offerVersionId: offerA.offerVersionId, action: 'publish' },
      ],
    })
    await commitPublicationBatch(db.app, {
      batchId: initialBatch.batchId,
      expectedManifestHashHex: initialBatch.manifestHashHex,
    })

    // Reverse item ordering across the two batches to exercise deterministic
    // ascending-UUID locking against cross-batch deadlock.
    const batch1 = await makeApprovedBatch(db, {
      items: [
        { offerId: offerA.offerId, offerVersionId: null, action: 'withdraw' },
        { offerId: offerB.offerId, offerVersionId: offerB.offerVersionId, action: 'publish' },
      ],
    })
    const batch2 = await makeApprovedBatch(db, {
      items: [
        { offerId: offerB.offerId, offerVersionId: offerB.offerVersionId, action: 'publish' },
        { offerId: offerA.offerId, offerVersionId: null, action: 'withdraw' },
      ],
    })

    const results = await Promise.allSettled([
      commitPublicationBatch(db.app, {
        batchId: batch1.batchId,
        expectedManifestHashHex: batch1.manifestHashHex,
      }),
      commitPublicationBatch(db.app, {
        batchId: batch2.batchId,
        expectedManifestHashHex: batch2.manifestHashHex,
      }),
    ])

    const fulfilled = results.filter(
      (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof commitPublicationBatch>>> =>
        r.status === 'fulfilled'
    )
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')

    expect(fulfilled.length).toBe(1)
    expect(rejected.length).toBe(1)
    expect(rejected[0]?.reason).toBeInstanceOf(NothingToWithdrawError)

    const winnerBatchId = fulfilled[0].value.batchId
    const loserBatchId = winnerBatchId === batch1.batchId ? batch2.batchId : batch1.batchId

    expect(await batchState(db, winnerBatchId)).toBe('published')
    expect(await countItems(db, winnerBatchId)).toBe(2)
    expect(await countEvents(db, winnerBatchId)).toBe(1)
    expect(await countOutbox(db, winnerBatchId)).toBe(1)

    expect(await batchState(db, loserBatchId)).toBe('approved')
    expect(await countItems(db, loserBatchId)).toBe(0)
    expect(await countEvents(db, loserBatchId)).toBe(0)
    expect(await countOutbox(db, loserBatchId)).toBe(0)

    const [pointerA] = await db.app`
      select withdrawn_at, withdrawn_by_batch_id
      from app.published_current
      where offer_id = ${offerA.offerId}::uuid`
    expect((pointerA as { withdrawn_at: Date | null }).withdrawn_at).not.toBeNull()
    expect((pointerA as { withdrawn_by_batch_id: string }).withdrawn_by_batch_id).toBe(
      winnerBatchId
    )

    const [pointerB] = await db.app`
      select offer_version_id, published_by_batch_id, withdrawn_at
      from app.published_current
      where offer_id = ${offerB.offerId}::uuid`
    expect((pointerB as { offer_version_id: string }).offer_version_id).toBe(offerB.offerVersionId)
    expect((pointerB as { published_by_batch_id: string }).published_by_batch_id).toBe(
      winnerBatchId
    )
    expect((pointerB as { withdrawn_at: Date | null }).withdrawn_at).toBeNull()
  })
})
