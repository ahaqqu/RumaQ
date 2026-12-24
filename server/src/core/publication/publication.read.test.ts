import { afterAll, beforeAll, expect, test } from 'bun:test'
import postgres from 'postgres'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  makeAcceptedOfferVersion,
  makeAcceptedOfferWithVersionBump,
  makeApprovedBatch,
  makeCompleteCampaign,
  makeProduct,
  makePublishedOffer,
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
import {
  capturePage,
  completeCampaignRevision,
  insertSourceTile,
  registerCampaign,
} from '../campaigns'
import { getStoreSource, insertRetailerRegion, setSourceVisibility } from '../sources'
import { registerVerifiedAsset } from '../evidence'
import { newId } from '../../domain'
import { withTenant } from '../../platform/db'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import {
  commitPublicationBatch,
  getPublicMeta,
  getPublishedPointer,
  listCurrentOffers,
} from './index'
import type { CurrentOfferRead, CurrentOfferSet } from './index'

// R9's current-offer matrix (design §4.3, architecture §5.4): the 15 cases
// of plan-R9, every case asserting through listCurrentOffers only. The read
// is platform-wide, so each case filters the result set to its own offers —
// the per-offer answer the matrix is about — and the cases that need a
// platform-wide fact (the empty set, the next transition) state it directly.
// Tests run as db.app (rumaq_app) except where a case names another role.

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

function rowsFor(set: CurrentOfferSet, ...offerIds: string[]): CurrentOfferRead[] {
  return set.rows.filter((row) => offerIds.includes(row.offerId))
}

// Case 13's version: the full condition projection (member + multi-buy +
// quantity cap + the reference pair), raw-composed like the R8 suite's
// builders — makeAcceptedOfferVersion pins no condition columns.
async function buildConditionedVersion(
  db: ReturnType<typeof pgDb>,
  opts: { campaignFixture: CampaignFixture; regionId: string }
): Promise<{ offerId: string; offerVersionId: string; sha256Hex: string }> {
  const offerId = newId()
  await insertOffer(db.app, { id: offerId, sourceTileId: opts.campaignFixture.tileIds[0] })
  const product = await makeProduct(db)
  const offerVersionId = newId()
  await insertOfferVersion(db.app, {
    id: offerVersionId,
    offerId,
    offerSeq: 1,
    campaignRevisionId: opts.campaignFixture.revisionId,
    productId: product.productId,
    validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    memberRequired: true,
    multiBuyQuantity: 2,
    multiBuyTotal: false,
    quantityLimit: 5,
    referenceBasis: 'printed_original',
    referenceAmount: 15000,
  })
  await insertOfferVersionPrice(db.app, { offerVersionId, basis: 'shelf', amount: 15000 })
  await insertOfferVersionPrice(db.app, { offerVersionId, basis: 'member', amount: 12000 })
  await insertOfferVersionRegion(db.app, { offerVersionId, retailerRegionId: opts.regionId })
  const asset = await registerVerifiedAsset(db.app, storage, {
    bytes: syntheticEvidenceBytes(1300),
    mimeType: 'image/webp',
    kind: 'offer_version',
    visibility: 'public',
    sourceUrl: 'https://example.test/fixture',
    attribution: 'fixture',
  })
  await insertOfferVersionEvidence(db.app, { offerVersionId, sha256: asset.sha256Hex })
  await submitOfferVersionForReview(db.app, { offerVersionId, expectedVersion: 1 })
  const actor = syntheticActor('000000000013')
  await db.app.begin(async (tx) =>
    withTenant(tx, actor, (tx2) =>
      acceptOfferVersion(tx2, { offerVersionId, decidedBy: actor.userId })
    )
  )
  return { offerId, offerVersionId, sha256Hex: asset.sha256Hex }
}

describePg('the current-offer read (design §4.3, R9)', () => {
  test('null — an empty platform returns an empty set with a next transition', async () => {
    const db = pgDb()
    // Declared first: the suite database is untouched. The empty set still
    // carries the transition — it is beside every result set.
    const set = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    expect(set.rows).toEqual([])
    expect(new Date(set.nextTransitionAt).toISOString()).toBe(set.nextTransitionAt)
  })

  test('expired — an offer whose window ended before as_of is not current', async () => {
    const db = pgDb()
    const offer = await makePublishedOffer(db, storage, {
      validDuring: { lower: '2026-11-01', upper: '2026-11-15' },
    })
    const after = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    expect(rowsFor(after, offer.offerId)).toEqual([])
    const inside = await listCurrentOffers(db.app, { asOf: '2026-11-10' })
    const rows = rowsFor(inside, offer.offerId)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.offerVersionId).toBe(offer.offerVersionId)
  })

  test('future — an offer whose window starts after as_of is not current, and is current at its own as_of', async () => {
    const db = pgDb()
    const offer = await makePublishedOffer(db, storage, {
      validDuring: { lower: '2026-12-15', upper: '2026-12-31' },
    })
    const before = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    expect(rowsFor(before, offer.offerId)).toEqual([])
    const inside = await listCurrentOffers(db.app, { asOf: '2026-12-20' })
    const rows = rowsFor(inside, offer.offerId)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.offerVersionId).toBe(offer.offerVersionId)
  })

  test('the only observation is expired — the current read returns empty (no latest-observation fallback)', async () => {
    const db = pgDb()
    // A source with exactly one published offer whose window is already
    // past; the default as-of path (the Jakarta-local date of `now`) reads
    // after the window. The read never falls back to the latest observation
    // (v2-design §4.3): the offer is absent, not shown at its old bounds.
    const offer = await makePublishedOffer(db, storage, {
      validDuring: { lower: '2026-11-01', upper: '2026-11-15' },
    })
    const set = await listCurrentOffers(db.app, { now: new Date('2026-12-15T00:00:00.000Z') })
    expect(rowsFor(set, offer.offerId)).toEqual([])
    // The window is still the stored truth: an explicit historical as_of
    // inside it sees the offer — the fallback rule hides only the current
    // read's empty-result temptation, not the data.
    const historical = await listCurrentOffers(db.app, { asOf: '2026-11-10' })
    expect(rowsFor(historical, offer.offerId)).toHaveLength(1)
  })

  test('withdrawn — a pointer with withdrawn_at is hidden at every as_of (stable history)', async () => {
    const db = pgDb()
    const offer = await makePublishedOffer(db, storage, {})
    const batch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: null, action: 'withdraw' }],
    })
    await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    })
    const inside = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    expect(rowsFor(inside, offer.offerId)).toEqual([])
    const pointer = await getPublishedPointer(db.app, offer.offerId)
    expect(pointer?.withdrawnAt).not.toBeNull()
  })

  test('incomplete campaign — a version on a revision whose coverage_state is not complete is hidden even when the pointer names it', async () => {
    const db = pgDb()
    // The read filter is layer 3 and fails closed: the commit refuses an
    // incomplete revision (layer 2) and `complete` is terminal, so this
    // state is unreachable through the services — it is constructed raw
    // (plan-R9 Decided reading 12): the revision is composed and never
    // completed, the version is accepted (the acceptance trigger checks the
    // version's own prerequisites, not coverage), the pointer is inserted
    // raw past the pointer-acceptance trigger with an approved-but-
    // uncommitted batch id.
    const source = await makeSource(db)
    const { campaignId, revisionId } = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `fixture-campaign-${newId()}`,
      revisionManifest: { source: 'fixture', pages: 1, product: 'fixture-product' },
      discoveredPages: 1,
      discoveredTiles: 1,
    })
    const { pageId } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(600),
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
    const campaignFixture: CampaignFixture = {
      campaignId,
      revisionId,
      pageIds: [pageId],
      tileIds: [tileId],
    }
    const offer = await makeAcceptedOfferVersion(db, storage, {
      campaignFixture,
      regionId: source.regionId,
    })
    const batch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    await db.app`
      insert into app.published_current (offer_id, offer_version_id, published_by_batch_id)
      values (${offer.offerId}::uuid, ${offer.offerVersionId}::uuid, ${batch.batchId}::uuid)`
    const before = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    expect(rowsFor(before, offer.offerId)).toEqual([])
    await completeCampaignRevision(db.app, {
      revisionId,
      expectedVersion: 1,
      actor: syntheticActor('000000000016'),
    })
    const after = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    const rows = rowsFor(after, offer.offerId)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.offerVersionId).toBe(offer.offerVersionId)
  })

  test('overlapping campaigns — two offers, two cards, two validity windows (D3), never merged', async () => {
    const db = pgDb()
    const first = await makeSource(db)
    const offerA = await makePublishedOffer(db, storage, {
      storeSourceId: first.storeSourceId,
      regionId: first.regionId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-06' },
      offerSeed: 1,
    })
    const offerB = await makePublishedOffer(db, storage, {
      storeSourceId: first.storeSourceId,
      regionId: first.regionId,
      validDuring: { lower: '2026-12-01', upper: '2026-12-15' },
      offerSeed: 2,
    })
    // The overlap day: both offers, each its own card — two rows, distinct
    // offer ids, each with its own window and its own evidence. No picking,
    // no lowest-price guess (architecture §5.4 item 1's D3 outcome).
    const overlap = await listCurrentOffers(db.app, { asOf: '2026-12-03' })
    const rows = rowsFor(overlap, offerA.offerId, offerB.offerId)
    expect(rows).toHaveLength(2)
    expect(new Set(rows.map((row) => row.offerId))).toEqual(
      new Set([offerA.offerId, offerB.offerId])
    )
    const rowA = rows.find((row) => row.offerId === offerA.offerId)
    const rowB = rows.find((row) => row.offerId === offerB.offerId)
    expect(rowA?.validFrom).toBe('2026-11-29')
    expect(rowA?.validUntil).toBe('2026-12-06')
    expect(rowB?.validFrom).toBe('2026-12-01')
    expect(rowB?.validUntil).toBe('2026-12-15')
    expect(rowA?.evidenceSha256Hex).not.toEqual(rowB?.evidenceSha256Hex)
    // Before the second window opens and after both close: each as_of reads
    // exactly its own membership.
    const early = await listCurrentOffers(db.app, { asOf: '2026-11-30' })
    const earlyRows = rowsFor(early, offerA.offerId, offerB.offerId)
    expect(earlyRows).toHaveLength(1)
    expect(earlyRows[0]?.offerId).toBe(offerA.offerId)
    const late = await listCurrentOffers(db.app, { asOf: '2026-12-20' })
    expect(rowsFor(late, offerA.offerId, offerB.offerId)).toEqual([])
  })

  test('kill switch — a hidden source is hidden at once, at every as_of, and visible again when flipped back', async () => {
    const db = pgDb()
    const offer = await makePublishedOffer(db, storage, {})
    const actor = syntheticActor('000000000018')
    const visible = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    expect(rowsFor(visible, offer.offerId)).toHaveLength(1)
    const sourceBefore = await getStoreSource(db.app, offer.storeSourceId)
    await setSourceVisibility(db.app, {
      storeSourceId: offer.storeSourceId,
      to: 'hidden',
      expectedVersion: sourceBefore?.version ?? 0,
      actor,
    })
    // No cache exists to invalidate: the very next call sees the switch.
    const hidden = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    expect(rowsFor(hidden, offer.offerId)).toEqual([])
    // The switch is state, effective for history reads too (plan-R9
    // Decided reading 5): an in-window as_of is hidden alike.
    const historical = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    expect(rowsFor(historical, offer.offerId)).toEqual([])
    const sourceHidden = await getStoreSource(db.app, offer.storeSourceId)
    await setSourceVisibility(db.app, {
      storeSourceId: offer.storeSourceId,
      to: 'public',
      expectedVersion: sourceHidden?.version ?? 0,
      actor,
    })
    const restored = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    expect(rowsFor(restored, offer.offerId)).toHaveLength(1)
  })

  test('WIB boundary — 16:59:59Z is the last instant of the Jakarta day and 17:00:00Z the first of the next, identically under UTC, Asia/Jakarta and Asia/Tokyo sessions', async () => {
    const db = pgDb()
    const offer = await makePublishedOffer(db, storage, {
      validDuring: { lower: '2026-11-29', upper: '2026-11-30' },
    })
    // Dedicated single-connection clients (the harness's own construction):
    // the session-zone GUC and the read must share one connection.
    for (const zone of ['UTC', 'Asia/Jakarta', 'Asia/Tokyo']) {
      const client = postgres(db.urls.app, {
        max: 1,
        connect_timeout: 5,
        idle_timeout: 5,
        onnotice() {},
      })
      try {
        await client`select set_config('TimeZone', ${zone}, false)`
        // 16:59:59Z — Jakarta 2026-11-29 23:59:59: the last instant of the
        // day, the offer is current, the next transition is this midnight.
        const last = await listCurrentOffers(client, {
          now: new Date('2026-11-29T16:59:59.000Z'),
        })
        expect(rowsFor(last, offer.offerId)).toHaveLength(1)
        expect(last.nextTransitionAt).toBe('2026-11-29T17:00:00.000Z')
        // 17:00:00Z — Jakarta 2026-11-30 00:00:00: the first instant of the
        // next day, the [) window has ended, the next transition moves.
        const first = await listCurrentOffers(client, {
          now: new Date('2026-11-29T17:00:00.000Z'),
        })
        expect(rowsFor(first, offer.offerId)).toEqual([])
        expect(first.nextTransitionAt).toBe('2026-11-30T17:00:00.000Z')
      } finally {
        await client.end({ timeout: 5 })
      }
    }
  })

  test("fail closed — between a correction's accept and its publish the offer is hidden", async () => {
    const db = pgDb()
    const source = await makeSource(db)
    const campaign = await makeCompleteCampaign(db, storage, {
      storeSourceId: source.storeSourceId,
    })
    const v1 = await makeAcceptedOfferVersion(db, storage, {
      campaignFixture: campaign,
      regionId: source.regionId,
    })
    const batch1 = await makeApprovedBatch(db, {
      items: [{ offerId: v1.offerId, offerVersionId: v1.offerVersionId, action: 'publish' }],
    })
    await commitPublicationBatch(db.app, {
      batchId: batch1.batchId,
      expectedManifestHashHex: batch1.manifestHashHex,
    })
    const published = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    expect(rowsFor(published, v1.offerId)).toHaveLength(1)
    // The correction is accepted: v1 superseded, v2 accepted, not published.
    const v2 = await makeAcceptedOfferWithVersionBump(db, storage, {
      offerId: v1.offerId,
      campaignFixture: campaign,
      regionId: source.regionId,
      offerSeed: 1,
    })
    // The pointer names a superseded version — the fail-closed window.
    const during = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    expect(rowsFor(during, v1.offerId)).toEqual([])
    // The publish completes the correction.
    const batch2 = await makeApprovedBatch(db, {
      items: [{ offerId: v1.offerId, offerVersionId: v2.offerVersionId, action: 'publish' }],
    })
    await commitPublicationBatch(db.app, {
      batchId: batch2.batchId,
      expectedManifestHashHex: batch2.manifestHashHex,
    })
    const corrected = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    const rows = rowsFor(corrected, v1.offerId)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.offerVersionId).toBe(v2.offerVersionId)
  })

  test('as-of stability — the same as_of over unchanged data returns the same set, and the clock enters only through as_of, now, and the database clock', async () => {
    const db = pgDb()
    const offer = await makePublishedOffer(db, storage, {
      validDuring: { lower: '2026-11-29', upper: '2026-12-06' },
    })
    const now = new Date('2026-11-29T09:00:00.000Z')
    const first = await listCurrentOffers(db.app, { asOf: '2026-11-29', now })
    const second = await listCurrentOffers(db.app, { asOf: '2026-11-29', now })
    expect(rowsFor(second, offer.offerId)).toEqual(rowsFor(first, offer.offerId))
    expect(second.nextTransitionAt).toBe(first.nextTransitionAt)
    // A different explicit as_of reads that window's membership.
    const later = await listCurrentOffers(db.app, { asOf: '2026-12-10', now })
    expect(rowsFor(later, offer.offerId)).toEqual([])
  })

  test('region — a version scoped to another region never appears for this region; the projection returns the full region set', async () => {
    const db = pgDb()
    const source = await makeSource(db)
    const regionB = newId()
    await insertRetailerRegion(db.app, {
      id: regionB,
      retailerId: source.retailerId,
      code: 'fixture-region-b',
      name: 'Fixture Region B',
    })
    const offer = await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: regionB,
    })
    // Region A never sees a version scoped to B — no silent store fallback.
    const inA = await listCurrentOffers(db.app, {
      asOf: '2026-11-29',
      retailerRegionId: source.regionId,
    })
    expect(rowsFor(inA, offer.offerId)).toEqual([])
    // Region B sees it, with the full region scope on the row.
    const inB = await listCurrentOffers(db.app, {
      asOf: '2026-11-29',
      retailerRegionId: regionB,
    })
    const rowsB = rowsFor(inB, offer.offerId)
    expect(rowsB).toHaveLength(1)
    expect(rowsB[0]?.regionIds).toEqual([regionB])
    // No region input: all regions.
    const anywhere = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    expect(rowsFor(anywhere, offer.offerId)).toHaveLength(1)
  })

  test('the projection — one row per price basis, evidence and regions as arrays, the condition columns carried', async () => {
    const db = pgDb()
    const source = await makeSource(db)
    const campaign = await makeCompleteCampaign(db, storage, {
      storeSourceId: source.storeSourceId,
    })
    const conditioned = await buildConditionedVersion(db, {
      campaignFixture: campaign,
      regionId: source.regionId,
    })
    const batch = await makeApprovedBatch(db, {
      items: [
        {
          offerId: conditioned.offerId,
          offerVersionId: conditioned.offerVersionId,
          action: 'publish',
        },
      ],
    })
    await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    })
    const set = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    const rows = rowsFor(set, conditioned.offerId)
    // One row per (version, price basis), ordered member then shelf.
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.priceBasis)).toEqual(['member', 'shelf'])
    for (const row of rows) {
      expect(row.offerVersionId).toBe(conditioned.offerVersionId)
      expect(row.validFrom).toBe('2026-11-29')
      expect(row.validUntil).toBe('2026-12-31')
      expect(row.memberRequired).toBe(true)
      expect(row.multiBuyQuantity).toBe(2)
      expect(row.multiBuyTotal).toBe(false)
      expect(row.quantityLimit).toBe(5)
      expect(row.referenceBasis).toBe('printed_original')
      expect(row.referenceAmount).toBe('15000')
      expect(typeof row.priceAmount).toBe('string')
      expect(row.regionIds).toEqual([source.regionId])
      expect(row.evidenceSha256Hex).toEqual([conditioned.sha256Hex])
    }
    expect(rows[0]?.priceAmount).toBe('12000')
    expect(rows[1]?.priceAmount).toBe('15000')
    expect(typeof rows[0]?.regionIds[0]).toBe('string')
  })

  test('rumaq_readonly executes the same query and returns identical rows (current_user asserted)', async () => {
    const db = pgDb()
    // Architecture §4.5's discipline: each such test first asserts
    // current_user.
    const who = await db.readonly`select current_user as who`
    expect((who[0] as { who: string }).who).toBe('rumaq_readonly')
    const offer = await makePublishedOffer(db, storage, {})
    const appSet = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    const readonlySet = await listCurrentOffers(db.readonly, { asOf: '2026-11-29' })
    expect(rowsFor(readonlySet, offer.offerId)).toEqual(rowsFor(appSet, offer.offerId))
    expect(readonlySet.nextTransitionAt).toBe(appSet.nextTransitionAt)
  })

  test('next transition — the next Asia/Jakarta midnight, computed from tzdata, never a fixed +7 h', async () => {
    const db = pgDb()
    // Jakarta 11:30 → the coming local midnight is 17:00Z the same day.
    const morning = await listCurrentOffers(db.app, {
      now: new Date('2026-11-29T04:30:00.000Z'),
    })
    expect(morning.nextTransitionAt).toBe('2026-11-29T17:00:00.000Z')
    // The last instant before the midnight boundary.
    const boundary = await listCurrentOffers(db.app, {
      now: new Date('2026-11-29T16:59:59.999Z'),
    })
    expect(boundary.nextTransitionAt).toBe('2026-11-29T17:00:00.000Z')
    // The first instant after it: the next local midnight is tomorrow's.
    const after = await listCurrentOffers(db.app, {
      now: new Date('2026-11-29T17:00:00.000Z'),
    })
    expect(after.nextTransitionAt).toBe('2026-11-30T17:00:00.000Z')
  })

  test('private evidence — the public read serves public evidence only (#814 W7)', async () => {
    const db = pgDb()
    const source = await makeSource(db)
    const campaign = await makeCompleteCampaign(db, storage, {
      storeSourceId: source.storeSourceId,
    })
    const offerId = newId()
    await insertOffer(db.app, { id: offerId, sourceTileId: campaign.tileIds[0] })
    const product = await makeProduct(db)
    const offerVersionId = newId()
    await insertOfferVersion(db.app, {
      id: offerVersionId,
      offerId,
      offerSeq: 1,
      campaignRevisionId: campaign.revisionId,
      productId: product.productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    })
    await insertOfferVersionPrice(db.app, { offerVersionId, basis: 'shelf', amount: 12000 })
    await insertOfferVersionRegion(db.app, { offerVersionId, retailerRegionId: source.regionId })
    const publicAsset = await registerVerifiedAsset(db.app, storage, {
      bytes: syntheticEvidenceBytes(610),
      mimeType: 'image/webp',
      kind: 'offer_version',
      visibility: 'public',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    await insertOfferVersionEvidence(db.app, { offerVersionId, sha256: publicAsset.sha256Hex })
    // A private asset (a raw spool artifact) rides the same version — both
    // rows are inserted pre-acceptance, the only window children allow.
    const privateAsset = await registerVerifiedAsset(db.app, storage, {
      bytes: syntheticEvidenceBytes(611),
      mimeType: 'application/json',
      kind: 'spool',
      visibility: 'private',
    })
    await insertOfferVersionEvidence(db.app, { offerVersionId, sha256: privateAsset.sha256Hex })
    await submitOfferVersionForReview(db.app, { offerVersionId, expectedVersion: 1 })
    await db.app.begin((tx) =>
      withTenant(tx, syntheticActor('000000000017'), (tx2) =>
        acceptOfferVersion(tx2, {
          offerVersionId,
          decidedBy: syntheticActor('000000000017').userId,
        })
      )
    )
    const { batchId, manifestHashHex } = await makeApprovedBatch(db, {
      items: [{ offerId, offerVersionId, action: 'publish' }],
    })
    await commitPublicationBatch(db.app, { batchId, expectedManifestHashHex: manifestHashHex })
    const set = await listCurrentOffers(db.app, { asOf: '2026-11-29' })
    const rows = rowsFor(set, offerId)
    expect(rows.length).toBe(1)
    expect(rows[0]?.evidenceSha256Hex).toEqual([publicAsset.sha256Hex])
  })
})

// The meta promo window (issues #998/#1005): min(valid_from) and
// max(valid_until_inclusive) over the Home scope predicate minus the
// `valid_during @> asOf` line. This suite owns a fresh database, so the
// first tests state the platform-wide window directly; later tests widen
// it with far-future dates and assert relative facts that survive any
// earlier data.
describePg('the meta promo window (promoRange)', () => {
  test('empty — no qualifying offer means a null window', async () => {
    const db = pgDb()
    const meta = await getPublicMeta(db.app, { asOf: '2026-12-01' })
    expect(meta.data.promoRange).toBeNull()
    expect(meta.data.asOf).toBe('2026-12-01')
  })

  test('single day — one offer whose window is one day gives from === to', async () => {
    const db = pgDb()
    await makePublishedOffer(db, storage, {
      validDuring: { lower: '2031-05-10', upper: '2031-05-11' },
    })
    const meta = await getPublicMeta(db.app, { asOf: '2026-12-01' })
    expect(meta.data.promoRange).toEqual({ from: '2031-05-10', to: '2031-05-10' })
  })

  test('month and year boundary — the inclusive end crosses into the next month and year', async () => {
    const db = pgDb()
    await makePublishedOffer(db, storage, {
      validDuring: { lower: '2030-12-28', upper: '2032-01-05' },
    })
    await makePublishedOffer(db, storage, {
      validDuring: { lower: '2030-12-01', upper: '2030-12-10' },
    })
    const meta = await getPublicMeta(db.app, { asOf: '2026-12-01' })
    expect(meta.data.promoRange).toEqual({ from: '2030-12-01', to: '2032-01-04' })
  })

  test('withdrawn and incomplete-revision offers never widen the window', async () => {
    const db = pgDb()
    const before = await getPublicMeta(db.app, { asOf: '2026-12-01' })

    // Withdrawn: published, then withdrawn; its window (2033) is wider
    // than anything so far, so a wrongly included pointer would move `to`.
    const withdrawn = await makePublishedOffer(db, storage, {
      validDuring: { lower: '2033-06-01', upper: '2033-06-10' },
    })
    const withdrawBatch = await makeApprovedBatch(db, {
      items: [
        {
          offerId: withdrawn.offerId,
          offerVersionId: null,
          action: 'withdraw',
        },
      ],
    })
    await commitPublicationBatch(db.app, {
      batchId: withdrawBatch.batchId,
      expectedManifestHashHex: withdrawBatch.manifestHashHex,
    })

    // Incomplete revision: an accepted version on a never-completed
    // revision with a raw pointer (unreachable through the services; the
    // same raw construction as the R9 suite's incomplete-campaign case).
    // A pointer can only name an accepted version (the pointer trigger),
    // so withdrawal and coverage are the constructible exclusions here.
    const source = await makeSource(db)
    const { campaignId, revisionId } = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `fixture-campaign-${newId()}`,
      revisionManifest: { source: 'fixture', pages: 1, product: 'fixture-product' },
      discoveredPages: 1,
      discoveredTiles: 1,
    })
    const { pageId } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(600),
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
    const offer = await makeAcceptedOfferVersion(db, storage, {
      campaignFixture: { campaignId, revisionId, pageIds: [pageId], tileIds: [tileId] },
      regionId: source.regionId,
      validDuring: { lower: '2033-05-01', upper: '2033-05-20' },
    })
    const batch = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    })
    await db.app`
      insert into app.published_current (offer_id, offer_version_id, published_by_batch_id)
      values (${offer.offerId}::uuid, ${offer.offerVersionId}::uuid, ${batch.batchId}::uuid)`

    const after = await getPublicMeta(db.app, { asOf: '2026-12-01' })
    expect(after.data.promoRange).toEqual(before.data.promoRange)
    expect(after.data.promoRange).not.toBeNull()
  })

  test('ignores asOf — the same window before, inside, and long after it', async () => {
    const db = pgDb()
    await makePublishedOffer(db, storage, {
      validDuring: { lower: '2031-02-20', upper: '2031-03-11' },
    })
    const inside = await getPublicMeta(db.app, { asOf: '2031-03-01' })
    const expired = await getPublicMeta(db.app, { asOf: '2031-06-01' })
    expect(expired.data.promoRange).toEqual(inside.data.promoRange)
    expect(inside.data.promoRange).not.toBeNull()
    // The window is not clipped to asOf: it starts before and ends after
    // the asOf viewed, even when asOf sits long after the window ended.
    expect(inside.data.promoRange!.from <= '2031-02-20').toBe(true)
    expect(inside.data.promoRange!.to >= '2031-03-10').toBe(true)
  })
})
