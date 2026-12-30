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
} from '../../../test-support/fixtures/registry'
import { newId } from '../../domain'
import { withTenant } from '../../platform/db'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import { registerVerifiedAsset } from '../evidence'
import { commitPublicationBatch } from '../publication'
import {
  AcceptanceIncompleteError,
  acceptOfferVersion,
  insertOffer,
  insertOfferVersion,
  insertOfferVersionEvidence,
  insertOfferVersionPrice,
  insertOfferVersionRegion,
  submitOfferVersionForReview,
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

// One offer with a version carrying exactly the prerequisites named:
// the bounded window, and any of price/region/evidence omitted on request.
async function buildVersion(
  db: ReturnType<typeof pgDb>,
  opts: {
    campaignRevisionId: string
    tileId: string
    regionId: string
    offerId?: string
    offerSeq?: number
    productId?: string
    product?: boolean
    validDuring?: { lower: string; upper: string | null }
    price?: boolean
    region?: boolean
    evidence?: boolean
    submit?: boolean
  }
): Promise<{ offerId: string; offerVersionId: string }> {
  const offerId = opts.offerId ?? newId()
  if (opts.offerId === undefined) {
    await insertOffer(db.app, { id: offerId, sourceTileId: opts.tileId })
  }
  const productId =
    opts.product === false ? null : (opts.productId ?? (await makeProduct(db)).productId)
  const offerVersionId = newId()
  await insertOfferVersion(db.app, {
    id: offerVersionId,
    offerId,
    offerSeq: opts.offerSeq ?? 1,
    campaignRevisionId: opts.campaignRevisionId,
    productId,
    validDuring: opts.validDuring ?? { lower: '2026-11-29', upper: '2026-12-31' },
  })
  if (opts.price !== false) {
    await insertOfferVersionPrice(db.app, { offerVersionId, basis: 'shelf', amount: 15000 })
  }
  if (opts.region !== false) {
    await insertOfferVersionRegion(db.app, { offerVersionId, retailerRegionId: opts.regionId })
  }
  if (opts.evidence !== false) {
    const asset = await registerVerifiedAsset(db.app, storage, {
      bytes: new TextEncoder().encode(`rumaq-offers-test-${offerVersionId}\n`),
      mimeType: 'image/webp',
      kind: 'offer_version',
      visibility: 'public',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    await insertOfferVersionEvidence(db.app, { offerVersionId, sha256: asset.sha256Hex })
  }
  if (opts.submit !== false) {
    await submitOfferVersionForReview(db.app, { offerVersionId, expectedVersion: 1 })
  }
  return { offerId, offerVersionId }
}

async function acceptAsActor(
  db: ReturnType<typeof pgDb>,
  offerVersionId: string
): Promise<unknown> {
  return db.app
    .begin(async (tx) =>
      withTenant(tx, syntheticActor(), (tx2) =>
        acceptOfferVersion(tx2, { offerVersionId, decidedBy: syntheticActor().userId })
      )
    )
    .catch((e) => e)
}

describePg('the offers and their reviewed versions', () => {
  test('insertOfferVersion normalizes a PWP label without a minimum to the zero sentinel', async () => {
    const db = pgDb()
    const { storeSourceId } = await makeSource(db)
    const campaignFixture = await makeCompleteCampaign(db, storage, { storeSourceId })
    const offerId = newId()
    await insertOffer(db.app, { id: offerId, sourceTileId: campaignFixture.tileIds[0] })
    const productId = (await makeProduct(db)).productId
    const offerVersionId = newId()
    await insertOfferVersion(db.app, {
      id: offerVersionId,
      offerId,
      offerSeq: 1,
      campaignRevisionId: campaignFixture.revisionId,
      productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
      promoLabels: ['PWP'],
    })
    const [row] = await db.readonly`
      select pwp_min_spend_idr from app.offer_versions where id = ${offerVersionId}::uuid`
    expect((row as { pwp_min_spend_idr: string }).pwp_min_spend_idr).toBe('0')
  })

  test('a version cannot reach accepted without an approved product_id (23514)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const campaignFixture = await makeCompleteCampaign(db, storage, { storeSourceId })
    const { offerVersionId } = await buildVersion(db, {
      campaignRevisionId: campaignFixture.revisionId,
      tileId: campaignFixture.tileIds[0],
      regionId,
      product: false,
    })
    const error = await acceptAsActor(db, offerVersionId)
    expect(error).toBeInstanceOf(AcceptanceIncompleteError)
    expect((error as { sqlstate?: string }).sqlstate).toBe('23514')
    expect((error as Error).message).toContain('approved product_id')
    const state = await db.app`
      select state from app.offer_versions where id = ${offerVersionId}::uuid`
    expect((state[0] as { state: string }).state).toBe('pending_review')
  })

  test('a version cannot reach accepted without a bounded valid_during (23514)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const campaignFixture = await makeCompleteCampaign(db, storage, { storeSourceId })
    const { offerVersionId } = await buildVersion(db, {
      campaignRevisionId: campaignFixture.revisionId,
      tileId: campaignFixture.tileIds[0],
      regionId,
      // The open-ended draft: an upper bound of null is an infinite bound.
      validDuring: { lower: '2026-11-29', upper: null },
    })
    const error = await acceptAsActor(db, offerVersionId)
    expect(error).toBeInstanceOf(AcceptanceIncompleteError)
    expect((error as { sqlstate?: string }).sqlstate).toBe('23514')
    expect((error as Error).message).toContain('bounded valid_during')
    const state = await db.app`
      select state from app.offer_versions where id = ${offerVersionId}::uuid`
    expect((state[0] as { state: string }).state).toBe('pending_review')
  })

  test('a version cannot reach accepted without a price row (23514)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const campaignFixture = await makeCompleteCampaign(db, storage, { storeSourceId })
    const { offerVersionId } = await buildVersion(db, {
      campaignRevisionId: campaignFixture.revisionId,
      tileId: campaignFixture.tileIds[0],
      regionId,
      price: false,
    })
    const error = await acceptAsActor(db, offerVersionId)
    expect(error).toBeInstanceOf(AcceptanceIncompleteError)
    expect((error as { sqlstate?: string }).sqlstate).toBe('23514')
    expect((error as Error).message).toContain('at least one price row')
  })

  test('a version cannot reach accepted without a region row (23514)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const campaignFixture = await makeCompleteCampaign(db, storage, { storeSourceId })
    const { offerVersionId } = await buildVersion(db, {
      campaignRevisionId: campaignFixture.revisionId,
      tileId: campaignFixture.tileIds[0],
      regionId,
      region: false,
    })
    const error = await acceptAsActor(db, offerVersionId)
    expect(error).toBeInstanceOf(AcceptanceIncompleteError)
    expect((error as { sqlstate?: string }).sqlstate).toBe('23514')
    expect((error as Error).message).toContain('at least one region row')
  })

  test('a version cannot reach accepted without an evidence row (23514)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const campaignFixture = await makeCompleteCampaign(db, storage, { storeSourceId })
    const { offerVersionId } = await buildVersion(db, {
      campaignRevisionId: campaignFixture.revisionId,
      tileId: campaignFixture.tileIds[0],
      regionId,
      evidence: false,
    })
    const error = await acceptAsActor(db, offerVersionId)
    expect(error).toBeInstanceOf(AcceptanceIncompleteError)
    expect((error as { sqlstate?: string }).sqlstate).toBe('23514')
    expect((error as Error).message).toContain('at least one verified evidence row')
  })

  test('accepting a correction supersedes the previous accepted version in the same transaction', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const campaignFixture = await makeCompleteCampaign(db, storage, { storeSourceId })
    const first = await makeAcceptedOfferVersion(db, storage, { campaignFixture, regionId })
    const correction = await makeAcceptedOfferWithVersionBump(db, storage, {
      offerId: first.offerId,
      campaignFixture,
      regionId,
    })
    const states = await db.app`
      select id, state from app.offer_versions
      where offer_id = ${first.offerId}::uuid
      order by offer_seq asc`
    expect(states.length).toBe(2)
    expect((states[0] as { id: string; state: string }).state).toBe('superseded')
    expect((states[1] as { id: string; state: string }).state).toBe('accepted')
    expect((states[1] as { id: string }).id).toBe(correction.offerVersionId)
    const accepted = await db.app`
      select count(*) as n from app.offer_versions
      where offer_id = ${first.offerId}::uuid and state = 'accepted'`
    expect(Number((accepted[0] as { n: number }).n)).toBe(1)
  })

  test('two accepted versions of one offer are impossible (the partial unique index raises 23505)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const campaignFixture = await makeCompleteCampaign(db, storage, { storeSourceId })
    const first = await makeAcceptedOfferVersion(db, storage, { campaignFixture, regionId })
    // A second full-prerequisites version, left pending_review:
    // pending_review → accepted is machine-legal and the prerequisites
    // hold, so only the partial unique index can speak.
    const second = await buildVersion(db, {
      campaignRevisionId: campaignFixture.revisionId,
      tileId: campaignFixture.tileIds[0],
      regionId,
      offerId: first.offerId,
      offerSeq: 2,
    })
    const error = await db.app`
      update app.offer_versions set state = 'accepted'::app.offer_version_state
      where id = ${second.offerVersionId}::uuid`.catch((e) => e)
    expect((error as { code?: string }).code).toBe('23505')
    const accepted = await db.app`
      select id from app.offer_versions
      where offer_id = ${first.offerId}::uuid and state = 'accepted'`
    expect(accepted.length).toBe(1)
    expect((accepted[0] as { id: string }).id).toBe(first.offerVersionId)
  })

  test('UPDATE and DELETE of an accepted version as rumaq_app are refused (42501)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const campaignFixture = await makeCompleteCampaign(db, storage, { storeSourceId })
    const offer = await makeAcceptedOfferVersion(db, storage, { campaignFixture, regionId })
    const otherProduct = await makeProduct(db)
    // The guard trigger: an accepted version's field set (including product_id) is immutable.
    const updateError = await db.app`
      update app.offer_versions
      set valid_during = daterange('2027-01-01', '2027-02-01', '[)')
      where id = ${offer.offerVersionId}::uuid`.catch((e) => e)
    expect((updateError as { code?: string }).code).toBe('42501')
    const productUpdateError = await db.app`
      update app.offer_versions
      set product_id = ${otherProduct.productId}::uuid
      where id = ${offer.offerVersionId}::uuid`.catch((e) => e)
    expect((productUpdateError as { code?: string }).code).toBe('42501')
    // No DELETE grant at all — every delete is refused.
    const deleteError = await db.app`
      delete from app.offer_versions where id = ${offer.offerVersionId}::uuid`.catch((e) => e)
    expect((deleteError as { code?: string }).code).toBe('42501')
  })

  test('the overlapping-campaign fixture: the same product at the same store in two campaigns is two offers, two pointers, two validity windows (D3)', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000010')
    const { storeSourceId, regionId } = await makeSource(db)
    // Two campaigns on one source carrying the same synthetic product
    // label in their manifests (the product identity is Phase 5's table;
    // the manifests carry the label as payload only) — two tiles, two
    // offers, two validity windows.
    const firstCampaign = await makeCompleteCampaign(db, storage, {
      storeSourceId,
      manifestProduct: 'fixture-product',
    })
    const secondCampaign = await makeCompleteCampaign(db, storage, {
      storeSourceId,
      manifestProduct: 'fixture-product',
    })
    const first = await makeAcceptedOfferVersion(db, storage, {
      campaignFixture: firstCampaign,
      regionId,
      actor,
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    })
    const second = await makeAcceptedOfferVersion(db, storage, {
      campaignFixture: secondCampaign,
      regionId,
      actor,
      validDuring: { lower: '2026-12-01', upper: '2027-01-15' },
    })
    const firstBatch = await makeApprovedBatch(db, {
      items: [{ offerId: first.offerId, offerVersionId: first.offerVersionId, action: 'publish' }],
    })
    const secondBatch = await makeApprovedBatch(db, {
      items: [
        { offerId: second.offerId, offerVersionId: second.offerVersionId, action: 'publish' },
      ],
    })
    await commitPublicationBatch(db.app, {
      batchId: firstBatch.batchId,
      expectedManifestHashHex: firstBatch.manifestHashHex,
    })
    await commitPublicationBatch(db.app, {
      batchId: secondBatch.batchId,
      expectedManifestHashHex: secondBatch.manifestHashHex,
    })
    // No merge anywhere: two offers with distinct lineage keys.
    const offers = await db.app`
      select source_tile_id, source_line
      from app.offers
      where id in (${first.offerId}::uuid, ${second.offerId}::uuid)`
    expect(offers.length).toBe(2)
    const tiles = offers.map((row) => String((row as { source_tile_id: string }).source_tile_id))
    expect(new Set(tiles).size).toBe(2)
    // Two pointers, one per offer.
    const pointers = await db.app`
      select offer_id, offer_version_id
      from app.published_current
      where offer_id in (${first.offerId}::uuid, ${second.offerId}::uuid)`
    expect(pointers.length).toBe(2)
    // Two validity windows, distinct.
    const windows = await db.app`
      select lower(valid_during)::text as lower, upper(valid_during)::text as upper
      from app.offer_versions
      where id in (${first.offerVersionId}::uuid, ${second.offerVersionId}::uuid)`
    expect(windows.length).toBe(2)
    const windowKeys = windows.map(
      (row) => `${(row as { lower: string }).lower}..${(row as { upper: string }).upper}`
    )
    expect(new Set(windowKeys).size).toBe(2)
  })

  test('the children of an accepted version are immutable (42501, #814 W4)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const campaign = await makeCompleteCampaign(db, storage, { storeSourceId })
    const offer = await makeAcceptedOfferVersion(db, storage, {
      campaignFixture: campaign,
      regionId,
    })
    const priceError = await insertOfferVersionPrice(db.app, {
      offerVersionId: offer.offerVersionId,
      basis: 'member',
      amount: 1,
    }).catch((e) => e)
    expect((priceError as { code?: string }).code).toBe('42501')
    const other = await makeSource(db)
    const regionError = await insertOfferVersionRegion(db.app, {
      offerVersionId: offer.offerVersionId,
      retailerRegionId: other.regionId,
    }).catch((e) => e)
    expect((regionError as { code?: string }).code).toBe('42501')
    const asset = await registerVerifiedAsset(db.app, storage, {
      bytes: new TextEncoder().encode(`rumaq-late-evidence-${offer.offerVersionId}\n`),
      mimeType: 'image/webp',
      kind: 'offer_version',
      visibility: 'public',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    const evidenceError = await insertOfferVersionEvidence(db.app, {
      offerVersionId: offer.offerVersionId,
      sha256: asset.sha256Hex,
    }).catch((e) => e)
    expect((evidenceError as { code?: string }).code).toBe('42501')
    // The public read still serves exactly the reviewed price.
    const prices = await db.app`
      select basis from app.offer_version_prices
      where offer_version_id = ${offer.offerVersionId}::uuid`
    expect(prices.length).toBe(1)
  })

  test('children stay insertable while a draft or pending review, and freeze at acceptance', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const campaign = await makeCompleteCampaign(db, storage, { storeSourceId })
    const product = await makeProduct(db)
    const offerId = newId()
    await insertOffer(db.app, { id: offerId, sourceTileId: campaign.tileIds[0] })
    const offerVersionId = newId()
    await insertOfferVersion(db.app, {
      id: offerVersionId,
      offerId,
      offerSeq: 1,
      campaignRevisionId: campaign.revisionId,
      productId: product.productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    })
    // A draft takes children: the acceptance trigger requires them to exist.
    await insertOfferVersionPrice(db.app, { offerVersionId, basis: 'shelf', amount: 15000 })
    await insertOfferVersionRegion(db.app, { offerVersionId, retailerRegionId: regionId })
    await submitOfferVersionForReview(db.app, { offerVersionId, expectedVersion: 1 })
    // Pending review still takes children (a reviewer attaches evidence).
    const asset = await registerVerifiedAsset(db.app, storage, {
      bytes: new TextEncoder().encode(`rumaq-pending-evidence-${offerVersionId}\n`),
      mimeType: 'image/webp',
      kind: 'offer_version',
      visibility: 'public',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    await insertOfferVersionEvidence(db.app, { offerVersionId, sha256: asset.sha256Hex })
    // The accept freezes them.
    const acceptError = await acceptAsActor(db, offerVersionId)
    expect(acceptError).toBeUndefined()
    const latePrice = await insertOfferVersionPrice(db.app, {
      offerVersionId,
      basis: 'member',
      amount: 1,
    }).catch((e) => e)
    expect((latePrice as { code?: string }).code).toBe('42501')
  })

  test('the decision columns freeze past pending_review (42501, #814 W4)', async () => {
    const db = pgDb()
    const { storeSourceId, regionId } = await makeSource(db)
    const campaign = await makeCompleteCampaign(db, storage, { storeSourceId })
    const offer = await makeAcceptedOfferVersion(db, storage, {
      campaignFixture: campaign,
      regionId,
    })
    const rewriteError = await db.app`
      update app.offer_versions set decided_by = null
      where id = ${offer.offerVersionId}::uuid`.catch((e) => e)
    expect((rewriteError as { code?: string }).code).toBe('42501')
    const stampError = await db.app`
      update app.offer_versions set decided_at = now()
      where id = ${offer.offerVersionId}::uuid`.catch((e) => e)
    expect((stampError as { code?: string }).code).toBe('42501')
    // The machine's one exit may still stamp the decision.
    const supersede = await db.app`
      update app.offer_versions
      set state = 'superseded'::app.offer_version_state, decided_at = now()
      where id = ${offer.offerVersionId}::uuid returning id`
    expect(supersede.length).toBe(1)
  })
})
