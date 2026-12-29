import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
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
import type {
  CampaignFixture,
  ProductFixture,
  PublishedOfferFixture,
  SourceFixture,
} from '../../../test-support/fixtures/registry'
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
  countCurrentKeywordMatches,
  decodeOfferCursor,
  getPublicMeta,
  getPublishedPointer,
  listCurrentOffers,
  listHeldTilesForRevision,
  listLiveOffersForAdmin,
  queryPublicOffers,
} from './index'
import type { CurrentOfferRead, CurrentOfferSet } from './index'
import { insertExtractionItem, insertRawExtraction } from '../extractions'
import { registerModelRelease, registerPipelineRelease, registerPromptVersion } from '../releases'
import { insertRun } from '../runs'
import {
  SEARCH_CATEGORY_TERMS,
  SEARCH_WORD_SYNONYMS,
  expandSearchTokens,
  lexiconSearchTerms,
} from './search-lexicon'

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

interface SearchFixtureSpec {
  name: string
  brand?: string | null
  categorySlug?: string | null
  variant?: string | null
  sizeLabel?: string | null
  price?: number
  validDuring?: { lower: string; upper: string }
}

// One public store source per test keeps every search query scoped with
// storeSourceId; the suite database is shared across tests in the block.
async function publishSearchFixtures(
  db: ReturnType<typeof pgDb>,
  specs: SearchFixtureSpec[]
): Promise<{
  source: SourceFixture
  offers: PublishedOfferFixture[]
  products: ProductFixture[]
}> {
  const source = await makeSource(db)
  const offers: PublishedOfferFixture[] = []
  const products: ProductFixture[] = []
  for (const spec of specs) {
    const product = await makeProduct(db, {
      name: spec.name,
      brand: spec.brand === undefined ? 'Fixture Brand' : spec.brand,
      categorySlug: spec.categorySlug === undefined ? null : spec.categorySlug,
      variant: spec.variant === undefined ? null : spec.variant,
      sizeLabel: spec.sizeLabel === undefined ? '1L' : spec.sizeLabel,
    })
    const offer = await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      productId: product.productId,
      validDuring: spec.validDuring ?? { lower: '2026-11-29', upper: '2026-12-31' },
      prices: [{ basis: 'shelf', amount: spec.price ?? 15000 }],
    })
    products.push(product)
    offers.push(offer)
  }
  return { source, offers, products }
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

// Search relevance, Indonesian synonyms, whole-word ranking, fallback and
// suggestions (#999). Every test owns a store source and scopes by
// storeSourceId, so the tests can share one suite database.
describePg('public offer search relevance, lexicon, fallback and suggestions (#999)', () => {
  test('sampo returns the shampoo offers and camilan returns the snack offers', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      {
        name: 'Shampoo Anti Ketombe',
        categorySlug: 'alat-mandi',
        validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
      },
      {
        name: 'Sabun Mandi Wangi',
        categorySlug: 'alat-mandi',
        validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
      },
      {
        name: 'Snack Kentang Original',
        categorySlug: 'snack',
        validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
      },
      {
        name: 'Mi Instan Goreng',
        categorySlug: 'mi-instan-pasta',
        validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
      },
    ])

    const sampo = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'sampo',
    })
    expect(sampo.data.items.map((offer) => offer.product.name)).toEqual(['Shampoo Anti Ketombe'])
    expect(sampo.data.fallback).toBeUndefined()
    expect(sampo.data.suggestions).toBeUndefined()

    const camilan = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'camilan',
    })
    expect(camilan.data.items.map((offer) => offer.product.name)).toEqual([
      'Snack Kentang Original',
    ])
  })

  test('chips ranks "Corn Chips" above "Good Time Cookies Chocochips"', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      {
        name: 'Good Time Cookies Chocochips',
        categorySlug: 'snack',
        validDuring: { lower: '2026-11-29', upper: '2026-12-05' },
      },
      {
        name: 'Corn Chips',
        categorySlug: 'snack',
        validDuring: { lower: '2026-11-29', upper: '2026-12-20' },
      },
    ])

    const result = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'chips',
    })
    expect(result.data.items.map((offer) => offer.product.name)).toEqual([
      'Corn Chips',
      'Good Time Cookies Chocochips',
    ])
  })

  test('rank 0 puts an exact product name first even for a double-space query', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      {
        name: 'Corn Chips',
        categorySlug: 'snack',
        validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
      },
      {
        name: 'Corn Chips Pedas',
        categorySlug: 'snack',
        validDuring: { lower: '2026-11-29', upper: '2026-12-05' },
      },
    ])

    // Both names are rank-1 word-start matches; only rank 0 puts the exact
    // name ahead of the earlier-ending "Corn Chips Pedas".
    const exact = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'Corn Chips',
    })
    expect(exact.data.items.map((offer) => offer.product.name)).toEqual([
      'Corn Chips',
      'Corn Chips Pedas',
    ])

    const doubleSpace = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'Corn  Chips',
    })
    expect(doubleSpace.data.items.map((offer) => offer.product.name)).toEqual([
      'Corn Chips',
      'Corn Chips Pedas',
    ])
  })

  test('multi-token rank prefers word starts over mid-word matches and ranks substring-only matches 2', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      {
        name: 'Asampo Dewangi',
        validDuring: { lower: '2026-11-29', upper: '2026-12-05' },
      },
      {
        name: 'Sampo Harumwangi',
        validDuring: { lower: '2026-11-29', upper: '2026-12-15' },
      },
      {
        name: 'Sampo Wangi Harum',
        validDuring: { lower: '2026-11-29', upper: '2026-12-10' },
      },
      {
        name: 'Sampo Wangi Lain',
        validDuring: { lower: '2026-11-29', upper: '2026-12-20' },
      },
    ])

    // Page 1 ends on the earliest rank-2 offer; the rank-1 offers sort
    // first despite an earlier validity end on the substring-only match.
    const firstPage = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'sampo wangi',
      limit: 3,
    })
    expect(firstPage.data.items.map((offer) => offer.product.name)).toEqual([
      'Sampo Wangi Harum',
      'Sampo Wangi Lain',
      'Asampo Dewangi',
    ])
    const cursor = firstPage.data.pageInfo.nextCursor
    expect(cursor).not.toBeNull()
    expect(decodeOfferCursor(cursor!, 'relevance')?.r).toBe(2)

    const full = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'sampo wangi',
    })
    expect(full.data.items.map((offer) => offer.product.name)).toEqual([
      'Sampo Wangi Harum',
      'Sampo Wangi Lain',
      'Asampo Dewangi',
      'Sampo Harumwangi',
    ])
  })

  test('an explicit price_asc sort with q still orders by price', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      {
        name: 'Shampoo Mahal',
        price: 50000,
        validDuring: { lower: '2026-11-29', upper: '2026-12-05' },
      },
      {
        name: 'Shampoo Murah',
        price: 15000,
        validDuring: { lower: '2026-11-29', upper: '2026-12-20' },
      },
    ])

    const priceSorted = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'sampo',
      sort: 'price_asc',
    })
    expect(priceSorted.data.items.map((offer) => offer.product.name)).toEqual([
      'Shampoo Murah',
      'Shampoo Mahal',
    ])

    const defaultRelevance = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'sampo',
    })
    expect(defaultRelevance.data.items.map((offer) => offer.product.name)).toEqual([
      'Shampoo Mahal',
      'Shampoo Murah',
    ])
  })

  test('a relevance cursor walks three pages of equal ranks with no duplicate and no skip', async () => {
    const db = pgDb()
    const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf']
    const { source, offers } = await publishSearchFixtures(
      db,
      names.map((name) => ({
        name: `Shampoo ${name}`,
        validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
      }))
    )

    const seen: string[] = []
    let cursor: string | undefined
    let pageCount = 0
    for (;;) {
      const page = await queryPublicOffers(db.app, {
        storeSourceId: source.storeSourceId,
        asOf: '2026-12-03',
        q: 'sampo',
        limit: 3,
        cursor,
      })
      expect(page.data.items.length).toBeGreaterThan(0)
      seen.push(...page.data.items.map((offer) => offer.offerId))
      pageCount += 1
      if (!page.data.pageInfo.hasMore) break
      expect(page.data.pageInfo.nextCursor).not.toBeNull()
      expect(decodeOfferCursor(page.data.pageInfo.nextCursor!, 'relevance')?.r).toBe(1)
      cursor = page.data.pageInfo.nextCursor ?? undefined
      if (pageCount > 5) throw new Error('relevance cursor did not terminate')
    }
    expect(pageCount).toBe(3)
    expect(seen).toHaveLength(offers.length)
    expect(new Set(seen).size).toBe(offers.length)
    expect(new Set(seen)).toEqual(new Set(offers.map((offer) => offer.offerId)))
  })

  test('?q=x and ?q=x&sort=relevance share one ETag', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      { name: 'Shampoo Anti Ketombe', categorySlug: 'alat-mandi' },
    ])

    const implicit = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'sampo',
    })
    const explicit = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'sampo',
      sort: 'relevance',
    })
    expect(explicit.etag).toBe(implicit.etag)
    expect(explicit.data.items.map((offer) => offer.offerId)).toEqual(
      implicit.data.items.map((offer) => offer.offerId)
    )
  })

  test('sikat gigi returns 0 items and a perawatan-mulut fallback; an unmapped query has no fallback', async () => {
    const db = pgDb()
    const pastes = Array.from({ length: 7 }, (_, index) => ({
      name: `Pasta Gigi Herbal ${index + 1}`,
      categorySlug: 'perawatan-mulut',
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    }))
    const { source } = await publishSearchFixtures(db, [
      ...pastes,
      {
        name: 'Sabun Mandi Wangi',
        categorySlug: 'alat-mandi',
        validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
      },
    ])

    const fallbackResult = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'sikat gigi',
    })
    expect(fallbackResult.data.items).toEqual([])
    expect(fallbackResult.data.fallback).toBeDefined()
    const fallback = fallbackResult.data.fallback!
    expect(fallback.categorySlug).toBe('perawatan-mulut')
    expect(fallback.totalVerifiedInScope).toBe(7)
    expect(fallback.items).toHaveLength(6)
    expect(fallback.items.every((offer) => offer.product.categorySlug === 'perawatan-mulut')).toBe(
      true
    )
    expect(fallbackResult.data.suggestions).toBeUndefined()

    const unmapped = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'tidakadabarangini',
    })
    expect(unmapped.data.items).toEqual([])
    expect(unmapped.data.fallback).toBeUndefined()

    // Fallback is first-page only: a cursor request with the same empty result
    // omits it even though the query still maps to perawatan-mulut.
    const cursor = Buffer.from(
      JSON.stringify({ s: 'relevance', r: 0, k: '2026-12-03', id: newId() })
    ).toString('base64url')
    const cursorPage = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'sikat gigi',
      cursor,
    })
    expect(cursorPage.data.items).toEqual([])
    expect(cursorPage.data.fallback).toBeUndefined()
  })

  test('every suggested term returns at least one offer when re-queried', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      { name: 'Shampoo Alpha', categorySlug: 'alat-mandi' },
      { name: 'Shampoo Beta', categorySlug: 'alat-mandi' },
      { name: 'Keripik Kentang Pedas', categorySlug: 'snack' },
      { name: 'Biskuit Cokelat', categorySlug: 'snack' },
      { name: 'Sardines Kaleng', categorySlug: 'ikan-seafood' },
    ])

    const miss = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'zzznomatch',
    })
    expect(miss.data.items).toEqual([])
    expect(miss.data.fallback).toBeUndefined()
    expect(miss.data.suggestions).toEqual([
      { term: 'camilan', label: 'Camilan', count: 2 },
      { term: 'sampo', label: 'Sampo', count: 2 },
      { term: 'keripik', label: 'Keripik', count: 1 },
      { term: 'sarden', label: 'Sarden', count: 1 },
    ])

    // Suggestions are first-page only: an empty non-first cursor page returns
    // none (#1056 B1).
    const cursor = Buffer.from(
      JSON.stringify({ s: 'relevance', r: 2, k: '2026-12-03', id: newId() })
    ).toString('base64url')
    const cursorPage = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'zzznomatch',
      cursor,
    })
    expect(cursorPage.data.items).toEqual([])
    expect(cursorPage.data.fallback).toBeUndefined()
    expect(cursorPage.data.suggestions).toBeUndefined()

    for (const suggestion of miss.data.suggestions ?? []) {
      const result = await queryPublicOffers(db.app, {
        storeSourceId: source.storeSourceId,
        asOf: '2026-12-03',
        q: suggestion.term,
      })
      expect(
        result.data.items.length,
        `suggestion ${suggestion.term} returned no offer`
      ).toBeGreaterThanOrEqual(1)
    }
  })

  test('lexicon keys are lowercase and unique and every category slug exists in the taxonomy', async () => {
    const db = pgDb()
    const categoryRows = await db.readonly`
      select slug from app.categories where taxonomy_version = 'v0.4'`
    const taxonomySlugs = new Set(
      (categoryRows as unknown as Array<{ slug: string }>).map((row) => row.slug)
    )

    const wordEntries = Object.entries(SEARCH_WORD_SYNONYMS as Record<string, string>)
    expect(wordEntries.length).toBeGreaterThan(0)
    for (const [key, value] of wordEntries) {
      expect(key).toBe(key.toLowerCase())
      expect(key).toMatch(/^[a-z]+$/)
      expect(value).toBe(value.toLowerCase())
      expect(value).toMatch(/^[a-z]+$/)
    }

    const directEntries = Object.entries(SEARCH_CATEGORY_TERMS.direct as Record<string, string>)
    const fallbackEntries = Object.entries(
      SEARCH_CATEGORY_TERMS.fallbackOnly as Record<string, string>
    )
    expect(directEntries.length).toBeGreaterThan(0)
    expect(fallbackEntries.length).toBeGreaterThan(0)
    for (const [key, slug] of [...directEntries, ...fallbackEntries]) {
      expect(key).toBe(key.toLowerCase())
      expect(key).toBe(key.trim())
      expect(slug).toMatch(/^[a-z0-9-]+$/)
      expect(taxonomySlugs.has(slug), `category slug ${slug} is not in the taxonomy`).toBe(true)
    }

    const allKeys = [
      ...wordEntries.map(([key]) => key),
      ...directEntries.map(([key]) => key),
      ...fallbackEntries.map(([key]) => key),
    ]
    expect(new Set(allKeys).size).toBe(allKeys.length)
    expect(new Set(lexiconSearchTerms())).toEqual(new Set(allKeys))
    expect(expandSearchTokens(undefined)).toEqual([])
    expect(expandSearchTokens('   ')).toEqual([])
    for (const term of lexiconSearchTerms()) {
      const tokens = expandSearchTokens(term)
      expect(tokens.length, `${term} expanded to no tokens`).toBeGreaterThan(0)
      for (const token of tokens) {
        expect(token.patterns.length, `${term} produced an empty pattern list`).toBeGreaterThan(0)
      }
    }
  })
})

describePg('category filtering and facets (#1082)', () => {
  test('filters by one or more taxonomy slugs, ignores duplicates, returns empty for unknown slugs, and excludes null-category offers', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      { name: 'Beras Premium', categorySlug: 'beras' },
      { name: 'Minyak Goreng Pouch', categorySlug: 'minyak-goreng' },
      { name: 'Snack Kentang', categorySlug: 'snack' },
      { name: 'Tanpa Kategori', categorySlug: null },
    ])
    const base = { storeSourceId: source.storeSourceId, asOf: '2026-12-03' }

    const rice = await queryPublicOffers(db.app, { ...base, category: 'beras' })
    expect(rice.data.items.map((offer) => offer.product.name)).toEqual(['Beras Premium'])
    expect(rice.data.meta.totalVerifiedInScope).toBe(1)

    const multi = await queryPublicOffers(db.app, { ...base, category: 'snack,beras' })
    expect(new Set(multi.data.items.map((offer) => offer.product.name))).toEqual(
      new Set(['Beras Premium', 'Snack Kentang'])
    )
    expect(multi.data.meta.totalVerifiedInScope).toBe(2)
    expect(multi.data.items.every((offer) => offer.product.categorySlug !== null)).toBe(true)

    const duplicate = await queryPublicOffers(db.app, { ...base, category: 'beras,beras' })
    expect(duplicate.data.items.map((offer) => offer.product.name)).toEqual(['Beras Premium'])
    expect(duplicate.etag).toBe(rice.etag)

    const unknown = await queryPublicOffers(db.app, { ...base, category: 'bogus' })
    expect(unknown.data.items).toEqual([])
    expect(unknown.data.meta.totalVerifiedInScope).toBe(0)

    const all = await queryPublicOffers(db.app, base)
    expect(all.data.items).toHaveLength(4)
    expect(all.data.items.some((offer) => offer.product.categorySlug === null)).toBe(true)
  })

  test('categoryCounts ignores the category filter, respects other facets, and is first-page only', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      { name: 'Beras Premium Satu', categorySlug: 'beras' },
      { name: 'Beras Premium Dua', categorySlug: 'beras' },
      { name: 'Snack Kentang', categorySlug: 'snack' },
      {
        name: 'Minyak Goreng Promo',
        categorySlug: 'minyak-goreng',
        validDuring: { lower: '2026-11-29', upper: '2026-12-05' },
      },
      { name: 'Tanpa Kategori', categorySlug: null },
    ])
    // Another source's offers never leak into a scoped facet.
    await publishSearchFixtures(db, [{ name: 'Snack Toko Lain', categorySlug: 'snack' }])
    const base = { storeSourceId: source.storeSourceId, asOf: '2026-12-03' }
    const expectedCounts = [
      { slug: 'beras', count: 2 },
      { slug: 'minyak-goreng', count: 1 },
      { slug: 'snack', count: 1 },
    ]

    const first = await queryPublicOffers(db.app, { ...base, category: 'beras', limit: 1 })
    expect(first.data.categoryCounts).toEqual(expectedCounts)
    expect(first.data.pageInfo.hasMore).toBe(true)
    const cursorPage = await queryPublicOffers(db.app, {
      ...base,
      category: 'beras',
      limit: 1,
      cursor: first.data.pageInfo.nextCursor ?? undefined,
    })
    expect(cursorPage.data.categoryCounts).toBeUndefined()

    // Active category filter does not change the facet.
    const otherCategory = await queryPublicOffers(db.app, { ...base, category: 'snack' })
    expect(otherCategory.data.categoryCounts).toEqual(expectedCounts)

    // q facet: only offers matching the query contribute.
    const searched = await queryPublicOffers(db.app, { ...base, q: 'beras' })
    expect(searched.data.categoryCounts).toEqual([{ slug: 'beras', count: 2 }])

    // Date facet: minyak-goreng expired before this as_of.
    const later = await queryPublicOffers(db.app, { ...base, asOf: '2026-12-15' })
    expect(later.data.categoryCounts).toEqual([
      { slug: 'beras', count: 2 },
      { slug: 'snack', count: 1 },
    ])

    // Counts are present even when the filtered first page is empty.
    const miss = await queryPublicOffers(db.app, { ...base, category: 'bogus' })
    expect(miss.data.items).toEqual([])
    expect(miss.data.categoryCounts).toEqual(expectedCounts)
  })

  test('category filter suppresses out-of-group fallback and keeps suggestions inside the filter', async () => {
    const db = pgDb()
    const pastes = Array.from({ length: 7 }, (_, index) => ({
      name: `Pasta Gigi Herbal ${index + 1}`,
      categorySlug: 'perawatan-mulut',
    }))
    const { source } = await publishSearchFixtures(db, [
      ...pastes,
      { name: 'Shampoo Anti Ketombe', categorySlug: 'alat-mandi' },
      { name: 'Keripik Kentang Pedas', categorySlug: 'snack' },
    ])
    const base = { storeSourceId: source.storeSourceId, asOf: '2026-12-03' }

    const inGroup = await queryPublicOffers(db.app, {
      ...base,
      q: 'sikat gigi',
      category: 'perawatan-mulut',
    })
    expect(inGroup.data.items).toEqual([])
    expect(inGroup.data.fallback?.categorySlug).toBe('perawatan-mulut')
    expect(inGroup.data.fallback?.totalVerifiedInScope).toBe(7)
    expect(inGroup.data.fallback?.items).toHaveLength(6)
    expect(inGroup.data.suggestions).toBeUndefined()

    const outOfGroup = await queryPublicOffers(db.app, {
      ...base,
      q: 'sikat gigi',
      category: 'alat-mandi',
    })
    expect(outOfGroup.data.items).toEqual([])
    expect(outOfGroup.data.fallback).toBeUndefined()

    const filteredSuggestions = await queryPublicOffers(db.app, {
      ...base,
      q: 'zzznomatch',
      category: 'alat-mandi',
    })
    expect(filteredSuggestions.data.suggestions).toEqual([
      { term: 'sampo', label: 'Sampo', count: 1 },
    ])

    const unfilteredSuggestions = await queryPublicOffers(db.app, {
      ...base,
      q: 'zzznomatch',
    })
    expect(unfilteredSuggestions.data.suggestions).toEqual([
      { term: 'camilan', label: 'Camilan', count: 1 },
      { term: 'keripik', label: 'Keripik', count: 1 },
      { term: 'sampo', label: 'Sampo', count: 1 },
    ])
  })

  test('suggestions carry curated labels and are omitted on query-less empty first pages (#1136)', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      { name: 'Shampoo Alpha', categorySlug: 'alat-mandi' },
      { name: 'Keripik Kentang Pedas', categorySlug: 'snack' },
    ])
    const base = { storeSourceId: source.storeSourceId, asOf: '2026-12-03' }

    const miss = await queryPublicOffers(db.app, { ...base, q: 'zzznomatch' })
    expect(miss.data.items).toEqual([])
    expect(miss.data.suggestions).toEqual([
      { term: 'camilan', label: 'Camilan', count: 1 },
      { term: 'keripik', label: 'Keripik', count: 1 },
      { term: 'sampo', label: 'Sampo', count: 1 },
    ])

    // Filter-only and whitespace-query misses never compute suggestions.
    const noQuery = await queryPublicOffers(db.app, { ...base, category: 'lainnya' })
    expect(noQuery.data.items).toEqual([])
    expect(noQuery.data.suggestions).toBeUndefined()

    const blankQuery = await queryPublicOffers(db.app, {
      ...base,
      category: 'lainnya',
      q: '   ',
    })
    expect(blankQuery.data.items).toEqual([])
    expect(blankQuery.data.suggestions).toBeUndefined()
  })

  test('suggestionCategories recover categories on a query miss with query and category relaxed (#1136)', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      { name: 'Shampoo Alpha', categorySlug: 'alat-mandi' },
      {
        name: 'Keripik Kentang Pedas',
        categorySlug: 'snack',
        validDuring: { lower: '2026-11-29', upper: '2026-12-05' },
      },
      { name: 'Beras Premium', categorySlug: 'beras' },
      { name: 'Pasta Gigi Herbal', categorySlug: 'perawatan-mulut' },
      {
        name: 'Minyak Goreng Kemasan',
        categorySlug: 'minyak-goreng',
        validDuring: { lower: '2026-11-01', upper: '2026-11-15' },
      },
      { name: 'Tanpa Kategori', categorySlug: null },
    ])
    // Another source/region must not leak into the recovery counts.
    const other = await makeSource(db)
    const otherProduct = await makeProduct(db, {
      name: 'Ikan Beku',
      categorySlug: 'ikan-seafood',
    })
    await makePublishedOffer(db, storage, {
      storeSourceId: other.storeSourceId,
      regionId: other.regionId,
      productId: otherProduct.productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
      prices: [{ basis: 'shelf', amount: 15000 }],
    })
    const base = { storeSourceId: source.storeSourceId, asOf: '2026-12-03' }

    // Non-empty first page: no recovery categories.
    const hit = await queryPublicOffers(db.app, { ...base, q: 'shampoo' })
    expect(hit.data.items.length).toBeGreaterThan(0)
    expect(hit.data.suggestionCategories).toBeUndefined()

    // Query + category miss: both relaxed; scope store/date applied and
    // uncategorised offers excluded.
    const miss = await queryPublicOffers(db.app, {
      ...base,
      q: 'zzznomatch',
      category: 'ikan-seafood',
    })
    expect(miss.data.items).toEqual([])
    expect(miss.data.suggestionCategories).toEqual([
      { slug: 'alat-mandi', count: 1 },
      { slug: 'beras', count: 1 },
      { slug: 'perawatan-mulut', count: 1 },
      { slug: 'snack', count: 1 },
    ])

    // Date scope applies: snack and minyak-goreng expired by this as_of.
    const later = await queryPublicOffers(db.app, {
      ...base,
      asOf: '2026-12-10',
      q: 'zzznomatch',
    })
    expect(later.data.suggestionCategories).toEqual([
      { slug: 'alat-mandi', count: 1 },
      { slug: 'beras', count: 1 },
      { slug: 'perawatan-mulut', count: 1 },
    ])

    // Region scope applies on its own.
    const regionScoped = await queryPublicOffers(db.app, {
      regionId: other.regionId,
      asOf: '2026-12-03',
      q: 'zzznomatch',
    })
    expect(regionScoped.data.suggestionCategories).toEqual([{ slug: 'ikan-seafood', count: 1 }])

    // A fallback miss carries neither suggestions nor recovery categories.
    const fallback = await queryPublicOffers(db.app, { ...base, q: 'odol' })
    expect(fallback.data.items).toEqual([])
    expect(fallback.data.fallback?.categorySlug).toBe('perawatan-mulut')
    expect(fallback.data.suggestions).toBeUndefined()
    expect(fallback.data.suggestionCategories).toBeUndefined()

    // Query-less filter misses never carry recovery categories.
    const noQuery = await queryPublicOffers(db.app, { ...base, category: 'ikan-seafood' })
    expect(noQuery.data.items).toEqual([])
    expect(noQuery.data.suggestionCategories).toBeUndefined()
  })

  test('pagination across a category-filtered result set walks every offer once with no duplicate or skip', async () => {
    const db = pgDb()
    const snacks = Array.from({ length: 5 }, (_, index) => ({
      name: `Snack Kentang ${index + 1}`,
      categorySlug: 'snack',
    }))
    const { source, offers } = await publishSearchFixtures(db, [
      ...snacks,
      { name: 'Beras Premium', categorySlug: 'beras' },
      { name: 'Beras Premium Dua', categorySlug: 'beras' },
    ])
    const snackOfferIds = new Set(offers.slice(0, 5).map((offer) => offer.offerId))
    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    for (;;) {
      const page = await queryPublicOffers(db.app, {
        storeSourceId: source.storeSourceId,
        asOf: '2026-12-03',
        category: 'snack',
        limit: 2,
        cursor,
      })
      expect(page.data.meta.totalVerifiedInScope).toBe(5)
      expect(page.data.items.every((offer) => offer.product.categorySlug === 'snack')).toBe(true)
      seen.push(...page.data.items.map((offer) => offer.offerId))
      pages += 1
      if (!page.data.pageInfo.hasMore) break
      cursor = page.data.pageInfo.nextCursor ?? undefined
      if (pages > 5) throw new Error('category cursor did not terminate')
    }
    expect(pages).toBe(3)
    expect(seen).toHaveLength(5)
    expect(new Set(seen).size).toBe(5)
    expect(new Set(seen)).toEqual(snackOfferIds)
  })

  test('category enters the ETag canonically: differs from unfiltered and matches reordered or duplicated slugs', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      { name: 'Beras Premium', categorySlug: 'beras' },
      { name: 'Snack Kentang', categorySlug: 'snack' },
    ])
    const base = { storeSourceId: source.storeSourceId, asOf: '2026-12-03' }
    const unfiltered = await queryPublicOffers(db.app, base)
    const single = await queryPublicOffers(db.app, { ...base, category: 'beras' })
    const ordered = await queryPublicOffers(db.app, { ...base, category: 'snack,beras' })
    const reordered = await queryPublicOffers(db.app, { ...base, category: 'beras,snack' })
    const duplicated = await queryPublicOffers(db.app, { ...base, category: 'snack,beras,snack' })

    expect(single.etag).not.toBe(unfiltered.etag)
    expect(ordered.etag).not.toBe(unfiltered.etag)
    expect(ordered.etag).not.toBe(single.etag)
    expect(reordered.etag).toBe(ordered.etag)
    expect(duplicated.etag).toBe(ordered.etag)
    expect(reordered.data.items.map((offer) => offer.offerId)).toEqual(
      ordered.data.items.map((offer) => offer.offerId)
    )
  })
})

// Keyword watches and both admin lists keep exact matching for a synonym pair
// (owner decision on #999): only queryPublicOffers expands the lexicon.
describePg('keyword watches and admin lists keep exact matching (#999 regression)', () => {
  test('countCurrentKeywordMatches, listLiveOffersForAdmin and listHeldTilesForRevision ignore synonyms and category terms', async () => {
    const db = pgDb()
    const source = await makeSource(db)
    const sampoProduct = await makeProduct(db, {
      name: 'Sampo Wangi',
      brand: 'Fixture Brand',
      categorySlug: 'alat-mandi',
    })
    const shampooProduct = await makeProduct(db, {
      name: 'Shampoo Wangi',
      brand: 'Fixture Brand',
      categorySlug: 'alat-mandi',
    })
    const snackProduct = await makeProduct(db, {
      name: 'Biskuit Cokelat',
      brand: 'Fixture Brand',
      categorySlug: 'snack',
    })
    const sampoOffer = await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      productId: sampoProduct.productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    })
    const shampooOffer = await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      productId: shampooProduct.productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    })
    await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      productId: snackProduct.productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    })

    // The public search expands sampo to Shampoo, so both are returned...
    const publicSearch = await queryPublicOffers(db.app, {
      storeSourceId: source.storeSourceId,
      asOf: '2026-12-03',
      q: 'sampo',
    })
    expect(publicSearch.data.items.map((offer) => offer.offerId).sort()).toEqual(
      [sampoOffer.offerId, shampooOffer.offerId].sort()
    )

    // ...while keyword watches keep the exact substring match.
    const keywordMatches = await countCurrentKeywordMatches(db.app, {
      keywords: ['sampo', 'camilan'],
      asOf: '2026-12-03',
    })
    expect(keywordMatches.get('sampo')?.matchCount).toBe(1)
    expect(keywordMatches.get('sampo')?.examples.map((offer) => offer.offerId)).toEqual([
      sampoOffer.offerId,
    ])
    expect(keywordMatches.get('camilan')?.matchCount).toBe(0)

    const adminSampo = await listLiveOffersForAdmin(db.app, {
      q: 'sampo',
      storeSourceId: source.storeSourceId,
      limit: 50,
    })
    expect(adminSampo.total).toBe(1)
    expect(adminSampo.items.map((item) => item.offerId)).toEqual([sampoOffer.offerId])

    const adminCamilan = await listLiveOffersForAdmin(db.app, {
      q: 'camilan',
      storeSourceId: source.storeSourceId,
      limit: 50,
    })
    expect(adminCamilan.total).toBe(0)

    // Held tiles search keeps the exact match as well: raw_name "Sampo Wangi"
    // matches q=sampo, raw_name "Shampoo Wangi" does not.
    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `search-held-${newId()}`,
      revisionManifest: { source: 'fixture', pages: 1, product: 'fixture-product' },
      discoveredPages: 1,
      discoveredTiles: 2,
      title: 'Fixture Held Tiles Campaign',
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    })
    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9911),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/fixture-held',
      attribution: 'fixture',
    })
    await insertSourceTile(db.app, {
      id: newId(),
      revisionId: campaign.revisionId,
      pageId: page.pageId,
      tileNo: 1,
      disposition: 'quarantined',
      reasonCode: 'fixture_held',
    })
    await insertSourceTile(db.app, {
      id: newId(),
      revisionId: campaign.revisionId,
      pageId: page.pageId,
      tileNo: 2,
      disposition: 'quarantined',
      reasonCode: 'fixture_held',
    })

    const suffix = newId()
    const sha = (value: string) => createHash('sha256').update(value).digest('hex')
    const promptVersion = await registerPromptVersion(db.app, {
      promptKey: `search-regression-${suffix}`,
      version: 'v1',
      sha256Hex: sha(`prompt-${suffix}`),
      schemaVersion: 'v1',
      schemaSha256Hex: sha(`schema-${suffix}`),
    })
    const modelRelease = await registerModelRelease(db.app, {
      provider: 'google-ai-studio',
      model: `fixture-model-${suffix}`,
      pricingVersion: '2026-12-v1',
    })
    const pipelineRelease = await registerPipelineRelease(db.app, {
      releaseRef: `search-regression-${suffix}`,
      gitSha: 'e4132fba',
    })
    const runId = newId()
    await insertRun(db.app, {
      id: runId,
      commandKind: 'extract',
      pipelineReleaseRef: pipelineRelease.releaseRef,
      config: { fixture: true },
    })
    const rawAsset = await registerVerifiedAsset(db.app, storage, {
      bytes: new TextEncoder().encode(JSON.stringify({ fixture: suffix })),
      mimeType: 'application/json',
      kind: 'raw_ocr_response',
      visibility: 'private',
    })
    const rawExtractionId = newId()
    await insertRawExtraction(db.app, {
      id: rawExtractionId,
      campaignPageId: page.pageId,
      revisionId: campaign.revisionId,
      runId,
      promptVersionId: promptVersion.id,
      modelReleaseId: modelRelease.id,
      pipelineReleaseId: pipelineRelease.id,
      rawResponseSha256Hex: rawAsset.sha256Hex,
      parseStatus: 'parsed',
      parseError: null,
    })
    const insertHeldItem = async (tileNo: number, rawName: string) => {
      await insertExtractionItem(db.app, {
        id: newId(),
        rawExtractionId,
        campaignPageId: page.pageId,
        tileNo,
        rawName,
        normalizedName: rawName.toLowerCase(),
        rawBrand: 'Fixture Brand',
        normalizedBrand: 'fixture brand',
        sizeRaw: null,
        sizeValue: null,
        sizeUnit: null,
        packCount: 1,
        packLabel: null,
        form: null,
        variant: null,
        shelfPriceIdr: 15000,
        originalPriceIdr: null,
        memberPriceIdr: null,
        validFrom: null,
        validUntil: null,
        expectedDisposition: 'quarantined',
        validatorWarnings: [],
        identityDisposition: 'new_product_requires_approval',
        matchedProductId: null,
        evidenceBbox: null,
        payloadJson: { fixture: true },
      })
    }
    await insertHeldItem(1, 'Sampo Wangi')
    await insertHeldItem(2, 'Shampoo Wangi')
    await completeCampaignRevision(db.app, {
      revisionId: campaign.revisionId,
      expectedVersion: 1,
      actor: syntheticActor('000000000077'),
    })

    const heldSampo = await listHeldTilesForRevision(db.app, {
      revisionId: campaign.revisionId,
      q: 'sampo',
    })
    expect(heldSampo).not.toBeNull()
    expect(heldSampo?.total).toBe(1)
    expect(heldSampo?.items.map((item) => item.rawName)).toEqual(['Sampo Wangi'])
  })
})

// Date-range overlap (#1140): a window matches offers active on at least one
// inclusive WIB day (`promoFrom <= rangeEnd && promoTo >= rangeStart`) and is
// exactly the union of the per-day single-date reads. Totals, facets, fallback
// and suggestions inherit the same predicate; `asOfRange {d,d}` equals `asOf d`.
describePg('public offer date-range overlap (#1140)', () => {
  function addIsoDays(isoDate: string, days: number): string {
    const [year, month, day] = isoDate.split('-').map(Number)
    return new Date(Date.UTC(year!, month! - 1, day! + days)).toISOString().slice(0, 10)
  }

  function daysInWindow(from: string, to: string): string[] {
    const days: string[] = []
    for (let cursor = from; cursor <= to; cursor = addIsoDays(cursor, 1)) {
      days.push(cursor)
      if (days.length > 400) throw new Error('test window too wide')
    }
    return days
  }

  test('matches offers active on any inclusive day and equals the union of single-day reads', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      // Valid through Nov 30 — ends the day before the window starts.
      {
        name: 'Nov Ends',
        categorySlug: 'beras',
        validDuring: { lower: '2026-11-20', upper: '2026-12-01' },
      },
      // Dec 1..4.
      {
        name: 'Dec Start',
        categorySlug: 'beras',
        validDuring: { lower: '2026-12-01', upper: '2026-12-05' },
      },
      // Dec 5..9.
      {
        name: 'Dec Mid',
        categorySlug: 'snack',
        validDuring: { lower: '2026-12-05', upper: '2026-12-10' },
      },
      // Dec 10..15 (starts on the inclusive end of Dec 1..10).
      {
        name: 'Dec End',
        categorySlug: 'snack',
        validDuring: { lower: '2026-12-10', upper: '2026-12-16' },
      },
      // Dec 16..20 — starts after the window.
      {
        name: 'Dec After',
        categorySlug: 'beras',
        validDuring: { lower: '2026-12-16', upper: '2026-12-21' },
      },
      {
        name: 'Late Dec',
        categorySlug: 'susu-uht',
        validDuring: { lower: '2026-12-20', upper: '2027-01-01' },
      },
      {
        name: 'New Year',
        categorySlug: 'susu-uht',
        validDuring: { lower: '2026-12-29', upper: '2027-01-06' },
      },
      {
        name: 'Jan Start',
        categorySlug: 'beras',
        validDuring: { lower: '2027-01-02', upper: '2027-01-11' },
      },
    ])
    const base = { storeSourceId: source.storeSourceId, limit: 50 }

    const range = await queryPublicOffers(db.app, {
      ...base,
      asOfRange: { from: '2026-12-01', to: '2026-12-10' },
    })
    expect(range.data.items.map((offer) => offer.product.name).sort()).toEqual([
      'Dec End',
      'Dec Mid',
      'Dec Start',
    ])
    expect(range.data.meta.totalVerifiedInScope).toBe(3)
    expect(range.data.meta.asOf).toBe('2026-12-01')

    // Inclusive bounds: an offer ending on the range start or starting on the
    // range end is in; one ending the day before or starting the day after is out.
    const boundaryRange = await queryPublicOffers(db.app, {
      ...base,
      asOfRange: { from: '2026-12-01', to: '2026-12-05' },
    })
    expect(boundaryRange.data.items.map((offer) => offer.product.name).sort()).toEqual([
      'Dec Mid',
      'Dec Start',
    ])

    const windows = [
      { from: '2026-11-28', to: '2026-12-04' }, // straddles Nov→Dec
      { from: '2026-12-05', to: '2026-12-12' },
      { from: '2026-12-28', to: '2027-01-05' }, // straddles Dec→Jan (year boundary)
    ]
    for (const window of windows) {
      const label = `${window.from}..${window.to}`
      const rangeResult = await queryPublicOffers(db.app, { ...base, asOfRange: window })
      const union = new Set<string>()
      for (const day of daysInWindow(window.from, window.to)) {
        const dayResult = await queryPublicOffers(db.app, { ...base, asOf: day })
        for (const item of dayResult.data.items) {
          union.add(item.offerId)
        }
      }
      const rangeIds = rangeResult.data.items.map((offer) => offer.offerId)
      expect(new Set(rangeIds), `${label} union`).toEqual(union)
      expect(rangeIds.length, `${label} duplicate rows`).toBe(union.size)
      expect(rangeResult.data.meta.totalVerifiedInScope, `${label} total`).toBe(union.size)
    }
  })

  test('degenerate range equals asOf and ETag includes the range bounds', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      {
        name: 'Alpha',
        categorySlug: 'beras',
        validDuring: { lower: '2026-12-01', upper: '2026-12-04' },
      },
      {
        name: 'Beta',
        categorySlug: 'snack',
        validDuring: { lower: '2026-12-08', upper: '2026-12-13' },
      },
    ])
    const base = { storeSourceId: source.storeSourceId }
    const single = await queryPublicOffers(db.app, { ...base, asOf: '2026-12-02' })
    const degenerate = await queryPublicOffers(db.app, {
      ...base,
      asOfRange: { from: '2026-12-02', to: '2026-12-02' },
    })
    const degenerateWithAsOf = await queryPublicOffers(db.app, {
      ...base,
      asOf: '2026-12-02',
      asOfRange: { from: '2026-12-02', to: '2026-12-02' },
    })
    for (const equivalent of [degenerate, degenerateWithAsOf]) {
      expect(equivalent.data).toEqual(single.data)
      expect(equivalent.etag).toBe(single.etag)
    }

    const rangeA = await queryPublicOffers(db.app, {
      ...base,
      asOfRange: { from: '2026-12-02', to: '2026-12-10' },
    })
    const rangeB = await queryPublicOffers(db.app, {
      ...base,
      asOfRange: { from: '2026-12-02', to: '2026-12-11' },
    })
    // Same two offers in both windows, but the end belongs to the validator.
    expect(rangeA.data.items.map((offer) => offer.product.name)).toEqual(['Alpha', 'Beta'])
    expect(rangeB.data.items.map((offer) => offer.product.name)).toEqual(['Alpha', 'Beta'])
    expect(rangeA.data.meta.totalVerifiedInScope).toBe(2)
    expect(rangeA.data.meta.asOf).toBe('2026-12-02')
    expect(rangeA.etag).not.toBe(rangeB.etag)
    expect(rangeA.etag).not.toBe(single.etag)

    const shiftedStart = await queryPublicOffers(db.app, {
      ...base,
      asOfRange: { from: '2026-12-01', to: '2026-12-10' },
    })
    expect(shiftedStart.data.items.map((offer) => offer.product.name)).toEqual(['Alpha', 'Beta'])
    expect(shiftedStart.etag).not.toBe(rangeA.etag)
  })

  test('range scopes totals, category facets, fallback and suggestions', async () => {
    const db = pgDb()
    const { source } = await publishSearchFixtures(db, [
      {
        name: 'Shampoo Early',
        categorySlug: 'alat-mandi',
        validDuring: { lower: '2026-12-01', upper: '2026-12-04' },
      },
      {
        name: 'Shampoo Late',
        categorySlug: 'alat-mandi',
        validDuring: { lower: '2026-12-08', upper: '2026-12-13' },
      },
      {
        name: 'Keripik Mid',
        categorySlug: 'snack',
        validDuring: { lower: '2026-12-05', upper: '2026-12-10' },
      },
      {
        name: 'Pasta Gigi One',
        categorySlug: 'perawatan-mulut',
        validDuring: { lower: '2026-12-08', upper: '2026-12-13' },
      },
      {
        name: 'Pasta Gigi Two',
        categorySlug: 'perawatan-mulut',
        validDuring: { lower: '2026-12-09', upper: '2026-12-12' },
      },
    ])
    const base = { storeSourceId: source.storeSourceId }

    const single = await queryPublicOffers(db.app, {
      ...base,
      asOf: '2026-12-02',
      limit: 50,
    })
    expect(single.data.meta.totalVerifiedInScope).toBe(1)
    expect(single.data.categoryCounts).toEqual([{ slug: 'alat-mandi', count: 1 }])
    const singleMiss = await queryPublicOffers(db.app, {
      ...base,
      asOf: '2026-12-02',
      q: 'zzznomatch',
    })
    expect(singleMiss.data.suggestions).toEqual([{ term: 'sampo', label: 'Sampo', count: 1 }])
    const singleFallback = await queryPublicOffers(db.app, {
      ...base,
      asOf: '2026-12-02',
      q: 'sikat gigi',
    })
    expect(singleFallback.data.fallback).toBeUndefined()

    const range = await queryPublicOffers(db.app, {
      ...base,
      asOfRange: { from: '2026-12-01', to: '2026-12-10' },
      limit: 50,
    })
    expect(range.data.meta.asOf).toBe('2026-12-01')
    expect(range.data.meta.totalVerifiedInScope).toBe(5)
    expect(range.data.items.map((offer) => offer.product.name).sort()).toEqual([
      'Keripik Mid',
      'Pasta Gigi One',
      'Pasta Gigi Two',
      'Shampoo Early',
      'Shampoo Late',
    ])
    expect(range.data.categoryCounts).toEqual([
      { slug: 'alat-mandi', count: 2 },
      { slug: 'perawatan-mulut', count: 2 },
      { slug: 'snack', count: 1 },
    ])

    const rangeMiss = await queryPublicOffers(db.app, {
      ...base,
      asOfRange: { from: '2026-12-01', to: '2026-12-10' },
      q: 'zzznomatch',
    })
    expect(rangeMiss.data.suggestions).toEqual([
      { term: 'sampo', label: 'Sampo', count: 2 },
      { term: 'camilan', label: 'Camilan', count: 1 },
      { term: 'keripik', label: 'Keripik', count: 1 },
    ])
    expect(rangeMiss.data.suggestionCategories).toEqual([
      { slug: 'alat-mandi', count: 2 },
      { slug: 'perawatan-mulut', count: 2 },
      { slug: 'snack', count: 1 },
    ])

    const rangeFallback = await queryPublicOffers(db.app, {
      ...base,
      asOfRange: { from: '2026-12-01', to: '2026-12-10' },
      q: 'sikat gigi',
    })
    expect(rangeFallback.data.items).toEqual([])
    expect(rangeFallback.data.fallback?.categorySlug).toBe('perawatan-mulut')
    expect(rangeFallback.data.fallback?.totalVerifiedInScope).toBe(2)
    expect(rangeFallback.data.fallback?.items.map((offer) => offer.product.name).sort()).toEqual([
      'Pasta Gigi One',
      'Pasta Gigi Two',
    ])
    expect(rangeFallback.data.suggestions).toBeUndefined()
  })
})
