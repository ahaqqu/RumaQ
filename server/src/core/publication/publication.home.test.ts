import { afterAll, beforeAll, expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  makeAcceptedOfferVersion,
  makeApprovedBatch,
  makePublishedOffer,
  makeSource,
  syntheticActor,
  syntheticEvidenceBytes,
} from '../../../test-support/fixtures/registry'
import type { CampaignFixture } from '../../../test-support/fixtures/registry'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import { newId } from '../../domain'
import {
  insertOfferVersion,
  insertOfferVersionEvidence,
  insertOfferVersionPrice,
  insertOfferVersionRegion,
  submitOfferVersionForReview,
} from '../offers'
import { capturePage, insertSourceTile, registerCampaign } from '../campaigns'
import { registerVerifiedAsset } from '../evidence'
import { commitPublicationBatch, getPublicHome } from './index'
import type { TestDatabase } from '../../../test-support/pg'

// The Home read's "Diskon terbesar" rail: composed from every current offer
// in the scope predicate, not from the other Home sections. Like the R9
// suite, each test builds its own source and reads back through its region,
// so the shared suite database never leaks offers between cases.

let fake: FakeS3
let storage: StoragePort

beforeAll(async () => {
  fake = await startFakeS3()
  const config: R2StorageConfig = {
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

type Source = { storeSourceId: string; regionId: string }

// A 50%-discount offer on the given source: the rail's easy baseline.
// Accepted when called, so offers the test creates afterwards are strictly
// newer in the newest-6 order (decided_at desc) — decided_at is append-only
// past pending_review and cannot be rewritten.
async function makeHalfPriceOffer(
  db: TestDatabase,
  source: Source,
  opts: {
    validDuring?: { lower: string; upper: string }
  } = {}
) {
  return makePublishedOffer(db, storage, {
    storeSourceId: source.storeSourceId,
    regionId: source.regionId,
    validDuring: opts.validDuring,
    referenceBasis: 'printed_original',
    referenceAmount: 20000,
    prices: [{ basis: 'shelf', amount: 10000 }],
  })
}

async function makeDiscountOffer(
  db: TestDatabase,
  source: Source,
  opts: {
    referenceAmount: number
    prices: Array<{ basis: 'shelf' | 'member'; amount: number }>
    validDuring?: { lower: string; upper: string }
  }
) {
  return makePublishedOffer(db, storage, {
    storeSourceId: source.storeSourceId,
    regionId: source.regionId,
    validDuring: opts.validDuring,
    referenceBasis: 'printed_original',
    referenceAmount: opts.referenceAmount,
    prices: opts.prices,
  })
}

async function homeFor(regionId: string) {
  return getPublicHome(pgDb().app, { regionId, asOf: '2026-12-01' })
}

describePg('the home topDiscount rail (issue #1002)', () => {
  test('the biggest discount in the scope wins even when it sits outside endingSoon and newlyApproved', async () => {
    const db = pgDb()
    const source = await makeSource(db)
    // The big one first: accepted earliest, ends latest — the six fillers
    // accepted after it fill both 6-item sections.
    const big = await makeHalfPriceOffer(db, source, {
      validDuring: { lower: '2026-11-29', upper: '2027-06-30' },
    })
    for (let i = 0; i < 6; i++) {
      await makeDiscountOffer(db, source, {
        referenceAmount: 20000,
        prices: [{ basis: 'shelf', amount: 19600 }],
        validDuring: { lower: '2026-11-29', upper: '2026-12-10' },
      })
    }

    const home = await homeFor(source.regionId)
    // The 50% offer tops the rail; the six 2% fillers are eligible too, so
    // they follow (7 entries — the rail is not padded to 8).
    expect(home.data.topDiscount[0]?.offerId).toBe(big.offerId)
    expect(home.data.topDiscount).toHaveLength(7)
    expect(home.data.endingSoon.map((o) => o.offerId)).not.toContain(big.offerId)
    expect(home.data.newlyApproved.map((o) => o.offerId)).not.toContain(big.offerId)
    expect(home.data.endingSoon).toHaveLength(6)
    // Every in-scope offer is in the rail, so the disjointness rule leaves
    // newlyApproved empty here (the still-holds-6 case is the 16-offer test).
    expect(home.data.newlyApproved).toHaveLength(0)
  })

  test('topDiscount and newlyApproved never share an offer; with 16 qualifying offers newlyApproved still holds 6', async () => {
    const db = pgDb()
    const source = await makeSource(db)
    const offerIdByPercent = new Map<number, string>()
    for (let i = 1; i <= 16; i++) {
      const amount = 10000 - i * 100 // discount of exactly i%
      const offer = await makeDiscountOffer(db, source, {
        referenceAmount: 10000,
        prices: [{ basis: 'shelf', amount }],
      })
      offerIdByPercent.set(i, offer.offerId)
    }

    const home = await homeFor(source.regionId)
    // Percentage descending: 16% down to 9%.
    expect(home.data.topDiscount).toHaveLength(8)
    const expectedTopIds = [16, 15, 14, 13, 12, 11, 10, 9].map((p) => {
      const id = offerIdByPercent.get(p)
      if (id === undefined) throw new Error(`fixture offer missing for ${p}%`)
      return id
    })
    expect(home.data.topDiscount.map((o) => o.offerId)).toEqual(expectedTopIds)
    const topIds = new Set(home.data.topDiscount.map((o) => o.offerId))
    expect(home.data.newlyApproved).toHaveLength(6)
    for (const o of home.data.newlyApproved) {
      expect(topIds.has(o.offerId)).toBe(false)
    }
  })

  test('fewer than 8 eligible offers leaves the rail shorter, not padded', async () => {
    const db = pgDb()
    const source = await makeSource(db)
    await makeDiscountOffer(db, source, {
      referenceAmount: 20000,
      prices: [{ basis: 'shelf', amount: 19600 }],
    })
    await makeDiscountOffer(db, source, {
      referenceAmount: 20000,
      prices: [{ basis: 'shelf', amount: 19400 }],
    })
    await makeDiscountOffer(db, source, {
      referenceAmount: 20000,
      prices: [{ basis: 'shelf', amount: 19000 }],
    })
    // Offers without a reference price never pad the rail.
    await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      prices: [{ basis: 'shelf', amount: 5000 }],
    })
    await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      prices: [{ basis: 'shelf', amount: 6000 }],
    })

    const home = await homeFor(source.regionId)
    expect(home.data.topDiscount).toHaveLength(3)
  })

  test('excluded: no reference price, reference not above the price, and a discount below 1% before rounding', async () => {
    const db = pgDb()
    const source = await makeSource(db)
    // No reference at all — a 75% implied markdown cannot rank.
    await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      prices: [{ basis: 'shelf', amount: 5000 }],
    })
    // Reference equal to the price: no discount.
    await makeDiscountOffer(db, source, {
      referenceAmount: 20000,
      prices: [{ basis: 'shelf', amount: 20000 }],
    })
    // Raw 0.4% rounds to 0.
    await makeDiscountOffer(db, source, {
      referenceAmount: 25000,
      prices: [{ basis: 'shelf', amount: 24900 }],
    })

    const home = await homeFor(source.regionId)
    expect(home.data.topDiscount).toEqual([])
  })

  test('price basis: a member-only offer ranks on its member price; with both prices the shelf price wins', async () => {
    const db = pgDb()
    const source = await makeSource(db)
    // Member-only: 60% off on the member price (no shelf price exists).
    const memberOnly = await makeDiscountOffer(db, source, {
      referenceAmount: 10000,
      prices: [{ basis: 'member', amount: 4000 }],
    })
    // Both prices: shelf 50% (member would be 20%).
    const shelfWinsFirst = await makeDiscountOffer(db, source, {
      referenceAmount: 20000,
      prices: [
        { basis: 'shelf', amount: 10000 },
        { basis: 'member', amount: 16000 },
      ],
    })
    // Both prices: shelf 10% (member would be 55% — ranking on member would
    // slot this offer between the first two).
    const shelfWinsSecond = await makeDiscountOffer(db, source, {
      referenceAmount: 20000,
      prices: [
        { basis: 'shelf', amount: 18000 },
        { basis: 'member', amount: 9000 },
      ],
    })

    const home = await homeFor(source.regionId)
    expect(home.data.topDiscount.map((o) => o.offerId)).toEqual([
      memberOnly.offerId,
      shelfWinsFirst.offerId,
      shelfWinsSecond.offerId,
    ])
  })

  test('rounding agrees with the card: a raw 0.5% counts as 1%', async () => {
    const db = pgDb()
    const source = await makeSource(db)
    const half = await makeDiscountOffer(db, source, {
      referenceAmount: 20000,
      prices: [{ basis: 'shelf', amount: 19900 }], // raw 0.5%
    })
    await makeDiscountOffer(db, source, {
      referenceAmount: 25000,
      prices: [{ basis: 'shelf', amount: 24900 }], // raw 0.4%
    })

    const home = await homeFor(source.regionId)
    expect(home.data.topDiscount.map((o) => o.offerId)).toEqual([half.offerId])
  })

  test('withdrawn, held, incomplete-coverage and out-of-validity offers never enter topDiscount', async () => {
    const db = pgDb()
    const source = await makeSource(db)

    // Withdrawn: published, then withdrawn through the batch machine.
    const withdrawn = await makeHalfPriceOffer(db, source)
    const withdrawBatch = await makeApprovedBatch(db, {
      items: [{ offerId: withdrawn.offerId, offerVersionId: null, action: 'withdraw' }],
    })
    await commitPublicationBatch(db.app, {
      batchId: withdrawBatch.batchId,
      expectedManifestHashHex: withdrawBatch.manifestHashHex,
    })

    // Held: a second version stuck in pending_review with a juicier discount
    // than the live v1 — it must never rank, and the rail keeps v1's answer.
    const live = await makeHalfPriceOffer(db, source)
    const heldVersionId = newId()
    await insertOfferVersion(db.app, {
      id: heldVersionId,
      offerId: live.offerId,
      offerSeq: 2,
      campaignRevisionId: live.campaignRevisionId,
      productId: live.productId,
      validDuring: { lower: '2026-11-29', upper: '2027-06-30' },
      referenceBasis: 'printed_original',
      referenceAmount: 20000,
    })
    await insertOfferVersionPrice(db.app, {
      offerVersionId: heldVersionId,
      basis: 'shelf',
      amount: 2000,
    })
    await insertOfferVersionRegion(db.app, {
      offerVersionId: heldVersionId,
      retailerRegionId: source.regionId,
    })
    const heldAsset = await registerVerifiedAsset(db.app, storage, {
      bytes: syntheticEvidenceBytes(1077),
      mimeType: 'image/webp',
      kind: 'offer_version',
      visibility: 'public',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    await insertOfferVersionEvidence(db.app, {
      offerVersionId: heldVersionId,
      sha256: heldAsset.sha256Hex,
    })
    await submitOfferVersionForReview(db.app, { offerVersionId: heldVersionId, expectedVersion: 1 })

    // Incomplete coverage: the R9 raw construction — accepted version on a
    // never-completed revision, pointer inserted past the services.
    const incomplete = await makeIncompleteCoverageOffer(db, source)

    // Out of validity: published but the window closed before asOf.
    await makeHalfPriceOffer(db, source, {
      validDuring: { lower: '2026-01-01', upper: '2026-02-01' },
    })

    const home = await homeFor(source.regionId)
    expect(home.data.topDiscount.map((o) => o.offerId)).toEqual([live.offerId])
    expect(home.data.topDiscount[0]?.offerVersionId).toBe(live.offerVersionId)
    expect(home.data.topDiscount.map((o) => o.offerId)).not.toContain(withdrawn.offerId)
    expect(home.data.topDiscount.map((o) => o.offerId)).not.toContain(incomplete.offerId)
    expect(home.data.endingSoon.map((o) => o.offerId)).not.toContain(withdrawn.offerId)
    expect(home.data.endingSoon.map((o) => o.offerId)).not.toContain(incomplete.offerId)
    expect(home.data.newlyApproved.map((o) => o.offerId)).not.toContain(withdrawn.offerId)
    expect(home.data.newlyApproved.map((o) => o.offerId)).not.toContain(incomplete.offerId)
  })

  test('scope.validUntil is the latest inclusive end among in-scope offers and null when there are none', async () => {
    const db = pgDb()
    const source = await makeSource(db)
    await makeDiscountOffer(db, source, {
      referenceAmount: 20000,
      prices: [{ basis: 'shelf', amount: 19600 }],
      validDuring: { lower: '2026-11-29', upper: '2026-12-06' }, // inclusive 2026-12-05
    })
    await makeDiscountOffer(db, source, {
      referenceAmount: 20000,
      prices: [{ basis: 'shelf', amount: 19400 }],
      validDuring: { lower: '2026-11-29', upper: '2026-12-21' }, // inclusive 2026-12-20
    })

    const home = await homeFor(source.regionId)
    expect(home.data.scope.validUntil).toBe('2026-12-20')

    // A region without offers has no validity end at all.
    const emptySource = await makeSource(db)
    const emptyHome = await homeFor(emptySource.regionId)
    expect(emptyHome.data.scope.validUntil).toBeNull()
  })
})

// The R9 suite's incomplete-campaign construction: an accepted version on a
// revision that was never completed, with the published_current pointer
// inserted raw past the services (the commit refuses incomplete revisions).
async function makeIncompleteCoverageOffer(
  db: TestDatabase,
  source: Source
): Promise<{ offerId: string }> {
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
    referenceBasis: 'printed_original',
    referenceAmount: 20000,
    prices: [{ basis: 'shelf', amount: 4000 }], // 80% — would top the rail
  })
  const batch = await makeApprovedBatch(db, {
    items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    actor: syntheticActor('000000000102'),
  })
  await db.app`
    insert into app.published_current (offer_id, offer_version_id, published_by_batch_id)
    values (${offer.offerId}::uuid, ${offer.offerVersionId}::uuid, ${batch.batchId}::uuid)`
  return { offerId: offer.offerId }
}
