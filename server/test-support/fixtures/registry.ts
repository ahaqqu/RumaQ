import { createHash } from 'node:crypto'
import { newId } from '../../src/domain'
import { withTenant } from '../../src/platform/db'
import type { StoragePort } from '../../src/platform/storage/port'
import { registerVerifiedAsset } from '../../src/core/evidence'
import { insertRetailer, insertRetailerRegion, insertStoreSource } from '../../src/core/sources'
import {
  completeCampaignRevision,
  capturePage,
  insertSourceTile,
  registerCampaign,
} from '../../src/core/campaigns'
import {
  acceptOfferVersion,
  insertOffer,
  insertOfferVersion,
  insertOfferVersionEvidence,
  insertOfferVersionPrice,
  insertOfferVersionRegion,
  submitOfferVersionForReview,
} from '../../src/core/offers'
import { insertProduct } from '../../src/core/products'
import {
  approvePublicationBatch,
  commitPublicationBatch,
  insertPublicationBatch,
} from '../../src/core/publication'
import type { TestDatabase } from '../pg'

// Synthetic fixtures for the R8 registry suites (scope:64 — no real
// campaign or seed data; the values are obviously synthetic, no address,
// no secret). The builders compose the production repositories over
// db.app and the in-process fake S3, exactly the production paths. The
// per-call counter keeps the unique constraints (retailer slug, campaign
// ref) satisfiable across the shared suite database.
let fixtureCounter = 0

// Deterministic, non-empty, never a real image.
export function syntheticEvidenceBytes(seed: number): Uint8Array {
  return Buffer.concat([
    Buffer.from(`rumaq-fixture-${seed}:`),
    createHash('sha256').update(String(seed)).digest(),
  ])
}

// A fixed uuid in the R6 fixed-fixture style; the optional seed varies the
// tail so one test can name several actors.
export function syntheticActor(seed?: string): {
  userId: string
  role: 'admin'
  requestId?: string
} {
  const tail = (seed ?? '000000000001').padStart(12, '0').slice(-12)
  return { userId: `018f0000-0000-7000-8000-${tail}`, role: 'admin' }
}

export interface SourceFixture {
  retailerId: string
  regionId: string
  storeSourceId: string
}

export async function makeSource(
  db: TestDatabase,
  opts: {
    retailerSlug?: string
    storeCode?: string
    runMode?: 'disabled' | 'manual_only' | 'scheduled' | 'suspended'
    publicVisibility?: 'public' | 'hidden'
    certificationState?: 'uncertified' | 'certified' | 'recertification_required'
  } = {}
): Promise<SourceFixture> {
  fixtureCounter += 1
  const retailerId = newId()
  const regionId = newId()
  const storeSourceId = newId()
  await insertRetailer(db.app, {
    id: retailerId,
    slug: opts.retailerSlug ?? `fixture-retailer-${fixtureCounter}`,
    name: 'Fixture Retailer',
  })
  await insertRetailerRegion(db.app, {
    id: regionId,
    retailerId,
    code: 'fixture-region',
    name: 'Fixture Region',
  })
  await insertStoreSource(db.app, {
    id: storeSourceId,
    retailerId,
    regionId,
    storeCode: opts.storeCode ?? `fixture-store-${fixtureCounter}`,
    name: 'Fixture Store',
    pluginSlug: 'fixture-plugin',
    runMode: opts.runMode ?? 'manual_only',
    publicVisibility: opts.publicVisibility ?? 'public',
    certificationState: opts.certificationState ?? 'uncertified',
  })
  return { retailerId, regionId, storeSourceId }
}

export interface ProductFixture {
  productId: string
  name: string
  brand: string | null
  normalizedName: string
  normalizedBrand: string
  sizeLabel: string | null
  packLabel: string | null
  variant: string | null
  categorySlug: string | null
}

export async function makeProduct(
  db: TestDatabase,
  opts: {
    id?: string
    name?: string
    brand?: string | null
    normalizedName?: string
    normalizedBrand?: string
    sizeLabel?: string | null
    packLabel?: string | null
    variant?: string | null
    categorySlug?: string | null
  } = {}
): Promise<ProductFixture> {
  fixtureCounter += 1
  const productId = opts.id ?? newId()
  const name = opts.name ?? `Fixture Product ${fixtureCounter}`
  const brand = opts.brand === undefined ? 'Fixture Brand' : opts.brand
  const normalizedName = (opts.normalizedName ?? name).trim().toLowerCase()
  const normalizedBrand = (opts.normalizedBrand ?? brand ?? '').trim().toLowerCase()
  const sizeLabel = opts.sizeLabel === undefined ? '1L' : opts.sizeLabel
  const packLabel = opts.packLabel === undefined ? null : opts.packLabel
  const variant = opts.variant === undefined ? null : opts.variant
  const categorySlug = opts.categorySlug === undefined ? null : opts.categorySlug
  await insertProduct(db.app, {
    id: productId,
    name,
    brand,
    normalizedName,
    normalizedBrand,
    sizeLabel,
    packLabel,
    variant,
    categorySlug,
  })
  return {
    productId,
    name,
    brand,
    normalizedName,
    normalizedBrand,
    sizeLabel,
    packLabel,
    variant,
    categorySlug,
  }
}

export interface CampaignFixture {
  campaignId: string
  revisionId: string
  pageIds: string[]
  tileIds: string[]
}

export async function makeCompleteCampaign(
  db: TestDatabase,
  storage: StoragePort,
  opts: {
    storeSourceId: string
    pages?: number
    tilesPerPage?: number
    tileDisposition?: 'accepted' | 'rejected' | 'blocker' | 'quarantined'
    manifestProduct?: string
    title?: string | null
    validDuring?: { lower: string; upper: string } | null
  }
): Promise<CampaignFixture> {
  fixtureCounter += 1
  const pages = opts.pages ?? 1
  const tilesPerPage = opts.tilesPerPage ?? 1
  const { campaignId, revisionId } = await registerCampaign(db.app, {
    storeSourceId: opts.storeSourceId,
    sourceCampaignRef: `fixture-campaign-${fixtureCounter}`,
    revisionManifest: {
      source: 'fixture',
      pages,
      product: opts.manifestProduct ?? 'fixture-product',
    },
    discoveredPages: pages,
    discoveredTiles: pages * tilesPerPage,
    title: opts.title,
    validDuring: opts.validDuring,
  })
  const pageIds: string[] = []
  for (let page = 1; page <= pages; page++) {
    const { pageId } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: page,
      bytes: syntheticEvidenceBytes(page),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/fixture',
      attribution: 'fixture',
    })
    pageIds.push(pageId)
  }
  const tileIds: string[] = []
  for (const pageId of pageIds) {
    for (let tile = 1; tile <= tilesPerPage; tile++) {
      const tileId = newId()
      await insertSourceTile(db.app, {
        id: tileId,
        revisionId,
        pageId,
        tileNo: tile,
        disposition: opts.tileDisposition ?? 'accepted',
      })
      tileIds.push(tileId)
    }
  }
  await completeCampaignRevision(db.app, {
    revisionId,
    expectedVersion: 1,
    actor: syntheticActor(),
  })
  return { campaignId, revisionId, pageIds, tileIds }
}

export interface OfferFixture {
  offerId: string
  offerVersionId: string
  productId: string
  sha256Hex: string
}

// One offer on the fixture's first tile with one fully-prerequisited
// version: price, region, evidence (its own synthetic asset), submitted
// and accepted inside withTenant.
export async function makeAcceptedOfferVersion(
  db: TestDatabase,
  storage: StoragePort,
  opts: {
    campaignFixture: CampaignFixture
    regionId: string
    productId?: string
    tileId?: string
    actor?: { userId: string; role?: string; requestId?: string }
    validDuring?: { lower: string; upper: string | null }
    offerSeed?: number
    prices?: Array<{ basis: 'shelf' | 'member'; amount: number }>
    memberRequired?: boolean
    referenceBasis?: 'printed_original' | 'dated_prior_approved'
    referenceAmount?: number
    multiBuyQuantity?: number | null
    quantityLimit?: number | null
  }
): Promise<OfferFixture> {
  const actor = opts.actor ?? syntheticActor()
  const validDuring = opts.validDuring ?? { lower: '2026-11-29', upper: '2026-12-31' }
  return buildAcceptedVersion(db, storage, {
    actor,
    validDuring,
    campaignRevisionId: opts.campaignFixture.revisionId,
    tileId: opts.tileId ?? opts.campaignFixture.tileIds[0],
    regionId: opts.regionId,
    productId: opts.productId,
    offerId: null,
    offerSeq: 1,
    seed: opts.offerSeed ?? 0,
    prices: opts.prices,
    memberRequired: opts.memberRequired,
    referenceBasis: opts.referenceBasis,
    referenceAmount: opts.referenceAmount,
    multiBuyQuantity: opts.multiBuyQuantity,
    quantityLimit: opts.quantityLimit,
  })
}

// The correction helper: a second version (offer_seq 2) on the same offer,
// full prerequisites, submitted and accepted — the supersede happens in
// the accept.
export async function makeAcceptedOfferWithVersionBump(
  db: TestDatabase,
  storage: StoragePort,
  opts: {
    offerId: string
    campaignFixture: CampaignFixture
    regionId: string
    productId?: string
    tileId?: string
    actor?: { userId: string; role?: string; requestId?: string }
    validDuring?: { lower: string; upper: string | null }
    offerSeq?: number
    offerSeed?: number
    prices?: Array<{ basis: 'shelf' | 'member'; amount: number }>
    memberRequired?: boolean
    referenceBasis?: 'printed_original' | 'dated_prior_approved'
    referenceAmount?: number
  }
): Promise<OfferFixture> {
  const actor = opts.actor ?? syntheticActor()
  const validDuring = opts.validDuring ?? { lower: '2026-11-29', upper: '2026-12-31' }
  return buildAcceptedVersion(db, storage, {
    actor,
    validDuring,
    campaignRevisionId: opts.campaignFixture.revisionId,
    tileId: opts.tileId ?? opts.campaignFixture.tileIds[0],
    regionId: opts.regionId,
    productId: opts.productId,
    offerId: opts.offerId,
    offerSeq: opts.offerSeq ?? 2,
    seed: opts.offerSeed ?? 0,
    prices: opts.prices,
    memberRequired: opts.memberRequired,
    referenceBasis: opts.referenceBasis,
    referenceAmount: opts.referenceAmount,
  })
}

async function buildAcceptedVersion(
  db: TestDatabase,
  storage: StoragePort,
  opts: {
    actor: { userId: string; role?: string; requestId?: string }
    validDuring: { lower: string; upper: string | null }
    campaignRevisionId: string
    tileId: string
    regionId: string
    productId?: string
    offerId: string | null
    offerSeq: number
    seed: number
    prices?: Array<{ basis: 'shelf' | 'member'; amount: number }>
    memberRequired?: boolean
    referenceBasis?: 'printed_original' | 'dated_prior_approved'
    referenceAmount?: number
    multiBuyQuantity?: number | null
    quantityLimit?: number | null
  }
): Promise<OfferFixture> {
  const productId = opts.productId ?? (await makeProduct(db)).productId
  const offerId = opts.offerId ?? newId()
  if (opts.offerId === null) {
    await insertOffer(db.app, { id: offerId, sourceTileId: opts.tileId })
  }
  const offerVersionId = newId()
  await insertOfferVersion(db.app, {
    id: offerVersionId,
    offerId,
    offerSeq: opts.offerSeq,
    campaignRevisionId: opts.campaignRevisionId,
    productId,
    validDuring: opts.validDuring,
    memberRequired: opts.memberRequired,
    referenceBasis: opts.referenceBasis,
    referenceAmount: opts.referenceAmount,
    multiBuyQuantity: opts.multiBuyQuantity,
    quantityLimit: opts.quantityLimit,
  })
  const prices = opts.prices ?? [{ basis: 'shelf' as const, amount: 15000 }]
  for (const price of prices) {
    await insertOfferVersionPrice(db.app, {
      offerVersionId,
      basis: price.basis,
      amount: price.amount,
    })
  }
  await insertOfferVersionRegion(db.app, { offerVersionId, retailerRegionId: opts.regionId })
  const asset = await registerVerifiedAsset(db.app, storage, {
    bytes: syntheticEvidenceBytes(1000 + opts.seed),
    mimeType: 'image/webp',
    kind: 'offer_version',
    visibility: 'public',
    sourceUrl: 'https://example.test/fixture',
    attribution: 'fixture',
  })
  await insertOfferVersionEvidence(db.app, { offerVersionId, sha256: asset.sha256Hex })
  await submitOfferVersionForReview(db.app, { offerVersionId, expectedVersion: 1 })
  await db.app.begin(async (tx) =>
    withTenant(tx, opts.actor, (tx2) =>
      acceptOfferVersion(tx2, { offerVersionId, decidedBy: opts.actor.userId })
    )
  )
  return { offerId, offerVersionId, productId, sha256Hex: asset.sha256Hex }
}

// An approved batch over the given items: the manifest is the items array
// itself, the hash computed by insertPublicationBatch, the approval the
// two-update machine (expected version 1 — the batch is born at 1 and the
// approval bumps it twice).
export async function makeApprovedBatch(
  db: TestDatabase,
  opts: {
    items: Array<{ offerId: string; offerVersionId: string | null; action: 'publish' | 'withdraw' }>
    actor?: { userId: string; role?: string; requestId?: string }
  }
): Promise<{ batchId: string; manifestHashHex: string }> {
  const actor = opts.actor ?? syntheticActor()
  const batchId = newId()
  const { manifestHashHex } = await insertPublicationBatch(db.app, {
    id: batchId,
    manifest: opts.items,
  })
  const approved = await approvePublicationBatch(db.app, {
    batchId,
    approvedBy: actor.userId,
    expectedVersion: 1,
  })
  if (!approved) {
    throw new Error('the fixture batch could not be approved at the expected version')
  }
  return { batchId, manifestHashHex }
}

export interface PublishedOfferFixture {
  storeSourceId: string
  campaignId: string
  campaignRevisionId: string
  regionId: string
  productId: string
  offerId: string
  offerVersionId: string
  batchId: string
}

// R9: the current-offer read's fixture — an offer that is accepted, published
// and therefore visible. Composes the production repositories only (the
// R8 builders); the validity window is the caller's (Jakarta-local dates).
export async function makePublishedOffer(
  db: TestDatabase,
  storage: StoragePort,
  opts: {
    storeSourceId?: string
    regionId?: string
    productId?: string
    campaignTitle?: string | null
    campaignValidDuring?: { lower: string; upper: string } | null
    validDuring?: { lower: string; upper: string }
    actor?: ReturnType<typeof syntheticActor>
    offerSeed?: number
    prices?: Array<{ basis: 'shelf' | 'member'; amount: number }>
    memberRequired?: boolean
    referenceBasis?: 'printed_original' | 'dated_prior_approved'
    referenceAmount?: number
  } = {}
): Promise<PublishedOfferFixture> {
  if (opts.storeSourceId !== undefined && opts.regionId === undefined) {
    throw new Error('makePublishedOffer: reusing a storeSourceId requires its regionId')
  }
  const source =
    opts.storeSourceId !== undefined
      ? { retailerId: '', regionId: opts.regionId as string, storeSourceId: opts.storeSourceId }
      : await makeSource(db, {})
  const campaign = await makeCompleteCampaign(db, storage, {
    storeSourceId: source.storeSourceId,
    title: opts.campaignTitle,
    validDuring: opts.campaignValidDuring,
  })
  const offer = await makeAcceptedOfferVersion(db, storage, {
    campaignFixture: campaign,
    regionId: source.regionId,
    productId: opts.productId,
    actor: opts.actor,
    validDuring: opts.validDuring,
    offerSeed: opts.offerSeed,
    prices: opts.prices,
    memberRequired: opts.memberRequired,
    referenceBasis: opts.referenceBasis,
    referenceAmount: opts.referenceAmount,
  })
  const { batchId, manifestHashHex } = await makeApprovedBatch(db, {
    items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
    actor: opts.actor,
  })
  await commitPublicationBatch(db.app, { batchId, expectedManifestHashHex: manifestHashHex })
  return {
    storeSourceId: source.storeSourceId,
    campaignId: campaign.campaignId,
    campaignRevisionId: campaign.revisionId,
    regionId: source.regionId,
    productId: offer.productId,
    offerId: offer.offerId,
    offerVersionId: offer.offerVersionId,
    batchId,
  }
}
