import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import * as v from 'valibot'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  makeApprovedBatch,
  makeProduct,
  makeSource,
  syntheticActor,
  syntheticEvidenceBytes,
  type SourceFixture,
} from '../../../test-support/fixtures/registry'
import { describePg, pgDb } from '../../../test-support/pg'
import {
  MAX_EVIDENCE_TILE_BYTES,
  evidenceTileBackfillTargetsResponseSchema,
  putEvidenceTileResponseSchema,
} from '../../contract'
import {
  bindSourceTileTileSha,
  capturePage,
  completeCampaignRevision,
  insertCampaignPage,
  insertSourceTile,
  registerCampaign,
  updateSourceTileReview,
} from '../../core/campaigns'
import { registerVerifiedAsset, verifyEvidenceAssetIntegrity } from '../../core/evidence'
import {
  acceptOfferVersion,
  insertOffer,
  insertOfferVersion,
  insertOfferVersionEvidence,
  insertOfferVersionPrice,
  insertOfferVersionRegion,
  submitOfferVersionForReview,
} from '../../core/offers'
import { commitPublicationBatch } from '../../core/publication'
import { insertProduct } from '../../core/products'
import { insertReviewDecision, openReviewTask } from '../../core/review'
import { newId } from '../../domain'
import { buildInternalApp } from '../../entrypoints/web-api/app'
import { withTenant } from '../../platform/db'
import { sha256Hex } from '../../platform/crypto'
import { noopLogger } from '../../platform/log'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'

const TEST_TOKEN = randomBytes(32).toString('hex')
const TOKEN_HASH = sha256Hex(TEST_TOKEN)
const AUTH_HEADER = { authorization: `Bearer ${TEST_TOKEN}` }
const R2_PUBLIC_BUCKET = 'p5-tiles-public-test'
const R2_PRIVATE_BUCKET = 'p5-tiles-private-test'
const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'

let fakeS3: FakeS3
let storage: StoragePort
let bytesSeed = 0

beforeAll(async () => {
  fakeS3 = await startFakeS3()
  const config: R2StorageConfig = {
    endpoint: fakeS3.url,
    publicBucket: R2_PUBLIC_BUCKET,
    privateBucket: R2_PRIVATE_BUCKET,
    accessKeyId: 'test-access-key-id',
    secretAccessKey: 'test-secret-access-key',
  }
  storage = createR2Storage(createR2Client(config), config)
})

afterAll(() => fakeS3.stop())

const testTag = (): string => `t${randomBytes(4).toString('hex')}`

function appWithStorage(withStorage = true) {
  return buildInternalApp({
    log: noopLogger,
    deps: {
      sql: pgDb().app,
      tokenHash: TOKEN_HASH,
      ...(withStorage ? { storage } : {}),
    },
  })
}

function dispatch(
  app: ReturnType<typeof buildInternalApp>,
  path: string,
  init: RequestInit = {},
  peerIp: string | null = '127.0.0.1'
): Promise<Response> {
  const req = new Request(`http://127.0.0.1${path}`, {
    ...init,
    headers: {
      ...AUTH_HEADER,
      ...(init.headers as Record<string, string> | undefined),
    },
  })
  return Promise.resolve(peerIp === null ? app.fetch(req) : app.fetch(req, { peerIp }))
}

function uniqueBytes(): Uint8Array {
  bytesSeed += 1
  return syntheticEvidenceBytes(9000 + bytesSeed)
}

function makeUniquePng(width: number, height: number, totalBytes = 4096): Uint8Array {
  const buf = makePngBytes(width, height, totalBytes)
  buf.set(randomBytes(16), 64)
  return buf
}

function makeUniqueJpeg(width: number, height: number, totalBytes = 4096): Uint8Array {
  const buf = makeJpegBytes(width, height, totalBytes)
  buf.set(randomBytes(16), 64)
  return buf
}

function makePngBytes(width: number, height: number, totalBytes = 4096): Uint8Array {
  const buf = new Uint8Array(totalBytes)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  buf.set([0x00, 0x00, 0x00, 0x0d], 8)
  buf.set([0x49, 0x48, 0x44, 0x52], 12)
  const view = new DataView(buf.buffer)
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  return buf
}

function makeJpegBytes(width: number, height: number, totalBytes = 4096): Uint8Array {
  const buf = new Uint8Array(totalBytes)
  buf[0] = 0xff
  buf[1] = 0xd8
  buf[2] = 0xff
  buf[3] = 0xe0
  buf[4] = 0x00
  buf[5] = 0x10
  buf[20] = 0xff
  buf[21] = 0xc0
  buf[22] = 0x00
  buf[23] = 0x0b
  buf[24] = 8
  buf[25] = (height >> 8) & 0xff
  buf[26] = height & 0xff
  buf[27] = (width >> 8) & 0xff
  buf[28] = width & 0xff
  return buf
}

const TILE_PATH = (revisionId: string, pageNo = '1', tileNo = '1') =>
  `/internal/v1/campaigns/revisions/${revisionId}/pages/${pageNo}/tiles/${tileNo}`
const BACKFILL_PATH = '/internal/v1/evidence-tiles/backfill-targets'

interface TileLineageFixture {
  revisionId: string
  pageId: string
  tileId: string
  pageNo: number
  tileNo: number
}

async function createTileLineage(
  opts: {
    tileBbox?: number[] | null
    pageSourceUrl?: string | null
    pageAttribution?: string | null
    pageAssetVisibility?: 'public' | 'private'
    complete?: boolean
    pageNo?: number
    tileNo?: number
  } = {}
): Promise<TileLineageFixture> {
  const db = pgDb()
  const pageNo = opts.pageNo ?? 1
  const tileNo = opts.tileNo ?? 1
  const source = await makeSource(db, { publicVisibility: 'public' })
  const { revisionId } = await registerCampaign(db.app, {
    storeSourceId: source.storeSourceId,
    sourceCampaignRef: `tile-lineage-${testTag()}`,
    revisionManifest: { source: 'test', pages: pageNo, tiles: tileNo },
    discoveredPages: pageNo,
    discoveredTiles: tileNo,
  })
  let pageId: string
  if (opts.pageAssetVisibility === 'private') {
    const asset = await registerVerifiedAsset(db.app, storage, {
      bytes: uniqueBytes(),
      mimeType: 'image/webp',
      kind: 'campaign_page',
      visibility: 'private',
    })
    pageId = newId()
    await insertCampaignPage(db.app, {
      id: pageId,
      revisionId,
      pageNo,
      evidenceSha256: asset.sha256Hex,
    })
  } else {
    const captured = await capturePage(db.app, storage, {
      revisionId,
      pageNo,
      bytes: uniqueBytes(),
      mimeType: 'image/webp',
      sourceUrl: opts.pageSourceUrl ?? `https://example.test/tile-page-${testTag()}`,
      attribution: opts.pageAttribution ?? 'fixture',
    })
    pageId = captured.pageId
  }
  const tileId = newId()
  await insertSourceTile(db.app, {
    id: tileId,
    revisionId,
    pageId,
    tileNo,
    disposition: 'accepted',
    evidenceBbox: opts.tileBbox === undefined ? [0.1, 0.2, 0.8, 0.9] : opts.tileBbox,
  })
  if (opts.complete === true) {
    await completeCampaignRevision(db.app, {
      revisionId,
      expectedVersion: 1,
      actor: syntheticActor(),
    })
  }
  return { revisionId, pageId, tileId, pageNo, tileNo }
}

describePg('Phase 5 durable evidence tile routes (#1020)', () => {
  test('PUT tile rejects malformed params/headers with 400 and missing storage with 503', async () => {
    const db = pgDb()
    const base = await createTileLineage()
    const app = appWithStorage(true)
    const noStorageApp = appWithStorage(false)
    const img = makeUniqueJpeg(320, 400)
    const sha = sha256Hex(img)

    const badRevision = await dispatch(app, TILE_PATH('not-a-uuid'), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha },
      body: img,
    })
    expect(badRevision.status).toBe(400)
    expect(await badRevision.json()).toEqual({ error: 'bad_request' })

    for (const [pageNo, tileNo] of [
      ['0', '1'],
      ['abc', '1'],
      ['1', '0'],
      ['1', 'abc'],
      ['1000000', '1'],
      ['1', '1000000'],
    ] as const) {
      const res = await dispatch(app, TILE_PATH(base.revisionId, pageNo, tileNo), {
        method: 'PUT',
        headers: { 'x-evidence-sha256': sha },
        body: img,
      })
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'bad_request' })
    }

    const missingHeader = await dispatch(app, TILE_PATH(base.revisionId), {
      method: 'PUT',
      body: img,
    })
    expect(missingHeader.status).toBe(400)
    expect(await missingHeader.json()).toEqual({ error: 'bad_request' })

    const badHeader = await dispatch(app, TILE_PATH(base.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': 'not-a-sha' },
      body: img,
    })
    expect(badHeader.status).toBe(400)
    expect(await badHeader.json()).toEqual({ error: 'bad_request' })

    const noStorage = await dispatch(noStorageApp, TILE_PATH(base.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha },
      body: img,
    })
    expect(noStorage.status).toBe(503)
    expect(await noStorage.json()).toEqual({ error: 'evidence_storage_unconfigured' })

    const [tileRow] = await db.readonly`
      select tile_sha256 from app.source_tiles where id = ${base.tileId}::uuid`
    expect((tileRow as { tile_sha256: unknown }).tile_sha256).toBeNull()
  })

  test('PUT tile enforces bounded body, sha256, image magic/dimensions, lineage, bbox, and page evidence', async () => {
    const db = pgDb()
    const app = appWithStorage(true)
    const base = await createTileLineage()

    const oversized = new Uint8Array(MAX_EVIDENCE_TILE_BYTES + 1)
    oversized.set(makeUniquePng(320, 400, 4096))
    const tooLarge = await dispatch(app, TILE_PATH(base.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha256Hex(oversized) },
      body: oversized,
    })
    expect(tooLarge.status).toBe(413)
    expect(await tooLarge.json()).toEqual({ error: 'payload_too_large' })

    const emptyRes = await dispatch(app, TILE_PATH(base.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': '0'.repeat(64) },
    })
    expect(emptyRes.status).toBe(422)
    expect(await emptyRes.json()).toEqual({ error: 'empty_body' })

    const mismatchImg = makeUniqueJpeg(320, 400)
    const mismatchRes = await dispatch(app, TILE_PATH(base.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': '0'.repeat(64) },
      body: mismatchImg,
    })
    expect(mismatchRes.status).toBe(422)
    expect(await mismatchRes.json()).toEqual({ error: 'hash_mismatch' })
    expect(fakeS3.store.has(`${R2_PUBLIC_BUCKET}/public/${sha256Hex(mismatchImg)}`)).toBe(false)

    const notImage = new TextEncoder().encode('this is definitely not an image payload')
    const notImageRes = await dispatch(app, TILE_PATH(base.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha256Hex(notImage) },
      body: notImage,
    })
    expect(notImageRes.status).toBe(422)
    expect(await notImageRes.json()).toEqual({ error: 'invalid_image_payload' })

    for (const [width, height] of [
      [15, 16],
      [16, 15],
      [401, 400],
      [400, 769],
      [40, 900],
    ] as const) {
      const badDims = makeUniquePng(width, height)
      const res = await dispatch(app, TILE_PATH(base.revisionId), {
        method: 'PUT',
        headers: { 'x-evidence-sha256': sha256Hex(badDims) },
        body: badDims,
      })
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error: 'invalid_image_dimensions' })
    }

    // Valid 400x768 (edge of the allowed envelope) is inspected but then
    // fails lineage, proving dimensions passed.
    const maxDims = makeUniquePng(400, 768)
    const maxDimsRes = await dispatch(app, TILE_PATH(newId()), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha256Hex(maxDims) },
      body: maxDims,
    })
    expect(maxDimsRes.status).toBe(404)
    expect(await maxDimsRes.json()).toEqual({ error: 'not_found' })
    expect(fakeS3.store.has(`${R2_PUBLIC_BUCKET}/public/${sha256Hex(maxDims)}`)).toBe(false)

    const validImg = makeUniqueJpeg(320, 400)
    const validSha = sha256Hex(validImg)

    const missingRevision = await dispatch(app, TILE_PATH(newId()), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': validSha },
      body: validImg,
    })
    expect(missingRevision.status).toBe(404)
    expect(await missingRevision.json()).toEqual({ error: 'not_found' })

    const missingPage = await dispatch(app, TILE_PATH(base.revisionId, '2', '1'), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': validSha },
      body: validImg,
    })
    expect(missingPage.status).toBe(404)
    expect(await missingPage.json()).toEqual({ error: 'not_found' })

    const missingTile = await dispatch(app, TILE_PATH(base.revisionId, '1', '2'), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': validSha },
      body: validImg,
    })
    expect(missingTile.status).toBe(404)
    expect(await missingTile.json()).toEqual({ error: 'not_found' })

    // Missing evidence_bbox -> 422, before any asset registration.
    const noBbox = await createTileLineage({ tileBbox: null })
    const noBboxImg = makeUniqueJpeg(320, 400)
    const noBboxRes = await dispatch(app, TILE_PATH(noBbox.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha256Hex(noBboxImg) },
      body: noBboxImg,
    })
    expect(noBboxRes.status).toBe(422)
    expect(await noBboxRes.json()).toEqual({ error: 'evidence_bbox_missing' })
    expect(fakeS3.store.has(`${R2_PUBLIC_BUCKET}/public/${sha256Hex(noBboxImg)}`)).toBe(false)
    const noBboxRows = await db.readonly`
      select count(*)::int as n from app.evidence_assets where sha256 = ${Buffer.from(sha256Hex(noBboxImg), 'hex')}::bytea`
    expect((noBboxRows[0] as { n: number }).n).toBe(0)

    // Page asset is private -> 409, no asset written.
    const privatePage = await createTileLineage({ pageAssetVisibility: 'private' })
    const privateImg = makeUniqueJpeg(320, 400)
    const privateRes = await dispatch(app, TILE_PATH(privatePage.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha256Hex(privateImg) },
      body: privateImg,
    })
    expect(privateRes.status).toBe(409)
    expect(await privateRes.json()).toEqual({ error: 'page_evidence_unavailable' })
    expect(fakeS3.store.has(`${R2_PUBLIC_BUCKET}/public/${sha256Hex(privateImg)}`)).toBe(false)

    const [baseTile] = await db.readonly`
      select tile_sha256 from app.source_tiles where id = ${base.tileId}::uuid`
    expect((baseTile as { tile_sha256: unknown }).tile_sha256).toBeNull()
  })

  test('PUT tile stores, replays, rebinds changed sha, pins assets, and leaves unbound on storage failure', async () => {
    const db = pgDb()
    const app = appWithStorage(true)
    const sourceUrl = `https://example.test/tile-source-${testTag()}`
    const attribution = `Fixture Publisher ${testTag()}`
    const lineage = await createTileLineage({
      pageSourceUrl: sourceUrl,
      pageAttribution: attribution,
      complete: true,
    })
    const img1 = makeUniqueJpeg(320, 400)
    const sha1 = sha256Hex(img1)

    const storedRes = await dispatch(app, TILE_PATH(lineage.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha1 },
      body: img1,
    })
    expect(storedRes.status).toBe(201)
    const storedBody = (await storedRes.json()) as Record<string, unknown>
    expect(storedBody).toEqual({
      sourceTileId: lineage.tileId,
      revisionId: lineage.revisionId,
      pageNo: 1,
      tileNo: 1,
      sha256Hex: sha1,
      mimeType: 'image/jpeg',
      sizeBytes: img1.byteLength,
      width: 320,
      height: 400,
      outcome: 'stored',
    })
    expect(v.safeParse(putEvidenceTileResponseSchema, storedBody).success).toBe(true)

    const [tileRow] = await db.readonly`
      select encode(tile_sha256, 'hex') as sha from app.source_tiles where id = ${lineage.tileId}::uuid`
    expect((tileRow as { sha: string | null }).sha).toBe(sha1)

    const [assetRow] = await db.readonly`
      select kind, visibility, source_url, attribution, mime_type, size_bytes::int as size_bytes
      from app.evidence_assets where sha256 = ${Buffer.from(sha1, 'hex')}::bytea`
    expect(assetRow).toEqual({
      kind: 'evidence_tile',
      visibility: 'public',
      source_url: sourceUrl,
      attribution,
      mime_type: 'image/jpeg',
      size_bytes: img1.byteLength,
    })

    const pins = await db.readonly`
      select encode(sha256, 'hex') as sha, owner_type, owner_id::text as owner_id
      from app.evidence_pins
      where owner_type = 'source_tile' and owner_id = ${lineage.tileId}::uuid`
    expect(
      pins.map((row) => ({
        sha: (row as { sha: string }).sha,
        owner_type: (row as { owner_type: string }).owner_type,
        owner_id: (row as { owner_id: string }).owner_id,
      }))
    ).toEqual([{ sha: sha1, owner_type: 'source_tile', owner_id: lineage.tileId }])

    const obj = fakeS3.store.get(`${R2_PUBLIC_BUCKET}/public/${sha1}`)
    expect(obj).toBeDefined()
    expect(obj?.contentType).toBe('image/jpeg')
    expect(obj?.cacheControl).toBe(IMMUTABLE_CACHE_CONTROL)
    expect(Array.from(obj?.bytes ?? [])).toEqual(Array.from(img1))

    // Replay of the same sha: 200 replayed, no duplicate asset row or pin.
    const replayRes = await dispatch(app, TILE_PATH(lineage.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha1 },
      body: img1,
    })
    expect(replayRes.status).toBe(200)
    const replayBody = (await replayRes.json()) as Record<string, unknown>
    expect(replayBody).toEqual({ ...storedBody, outcome: 'replayed' })
    const assetCount = await db.readonly`
      select count(*)::int as n from app.evidence_assets
      where sha256 = ${Buffer.from(sha1, 'hex')}::bytea`
    expect((assetCount[0] as { n: number }).n).toBe(1)
    const pinCount = await db.readonly`
      select count(*)::int as n from app.evidence_pins
      where owner_type = 'source_tile' and owner_id = ${lineage.tileId}::uuid`
    expect((pinCount[0] as { n: number }).n).toBe(1)

    // Changed crop: 201 stored, new binding, both pins retained.
    const img2 = makeUniquePng(360, 480)
    const sha2 = sha256Hex(img2)
    const changedRes = await dispatch(app, TILE_PATH(lineage.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha2 },
      body: img2,
    })
    expect(changedRes.status).toBe(201)
    const changedBody = (await changedRes.json()) as Record<string, unknown>
    expect(changedBody).toMatchObject({
      sourceTileId: lineage.tileId,
      sha256Hex: sha2,
      mimeType: 'image/png',
      width: 360,
      height: 480,
      outcome: 'stored',
    })
    const [boundTile] = await db.readonly`
      select encode(tile_sha256, 'hex') as sha from app.source_tiles where id = ${lineage.tileId}::uuid`
    expect((boundTile as { sha: string | null }).sha).toBe(sha2)
    const pinsAfter = await db.readonly`
      select encode(sha256, 'hex') as sha from app.evidence_pins
      where owner_type = 'source_tile' and owner_id = ${lineage.tileId}::uuid
      order by sha asc`
    expect(pinsAfter.map((row) => (row as { sha: string }).sha)).toEqual([sha1, sha2].sort())
    expect(fakeS3.store.has(`${R2_PUBLIC_BUCKET}/public/${sha1}`)).toBe(true)
    const obj2 = fakeS3.store.get(`${R2_PUBLIC_BUCKET}/public/${sha2}`)
    expect(obj2?.cacheControl).toBe(IMMUTABLE_CACHE_CONTROL)

    // Integrity verifier accepts the source_tile pins and bound tile refs.
    const integrity = await verifyEvidenceAssetIntegrity(db.readonly)
    expect(integrity.invalidAssetCount).toBe(0)
    expect(integrity.brokenRefCount).toBe(0)

    // Storage failure leaves the tile unbound and records no asset row.
    const failingStorage: StoragePort = {
      putIfAbsent: async () => {
        throw new Error('storage down')
      },
      getVerified: async () => null,
      exists: async () => false,
      verifyAsset: async () => false,
    }
    const failingApp = buildInternalApp({
      log: noopLogger,
      deps: { sql: db.app, tokenHash: TOKEN_HASH, storage: failingStorage },
    })
    const failedLineage = await createTileLineage({ complete: true })
    const failingImg = makeUniqueJpeg(320, 400)
    const failingSha = sha256Hex(failingImg)
    const failingRes = await dispatch(failingApp, TILE_PATH(failedLineage.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': failingSha },
      body: failingImg,
    })
    expect(failingRes.status).toBe(500)
    const [failedTile] = await db.readonly`
      select tile_sha256 from app.source_tiles where id = ${failedLineage.tileId}::uuid`
    expect((failedTile as { tile_sha256: unknown }).tile_sha256).toBeNull()
    const failedAssets = await db.readonly`
      select count(*)::int as n from app.evidence_assets
      where sha256 = ${Buffer.from(failingSha, 'hex')}::bytea`
    expect((failedAssets[0] as { n: number }).n).toBe(0)
    const failedPins = await db.readonly`
      select count(*)::int as n from app.evidence_pins
      where owner_type = 'source_tile' and owner_id = ${failedLineage.tileId}::uuid`
    expect((failedPins[0] as { n: number }).n).toBe(0)
    expect(fakeS3.store.has(`${R2_PUBLIC_BUCKET}/public/${failingSha}`)).toBe(false)
  })

  test('PUT tile echoes distinct pageNo/tileNo and resolves them independently', async () => {
    const db = pgDb()
    const app = appWithStorage(true)
    const lineage = await createTileLineage({ pageNo: 2, tileNo: 3 })
    const img = makeUniqueJpeg(320, 400)
    const sha = sha256Hex(img)
    const res = await dispatch(app, TILE_PATH(lineage.revisionId, '2', '3'), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha },
      body: img,
    })
    expect(res.status).toBe(201)
    const body = (await res.json()) as Record<string, unknown>
    expect(body).toMatchObject({
      sourceTileId: lineage.tileId,
      revisionId: lineage.revisionId,
      pageNo: 2,
      tileNo: 3,
      sha256Hex: sha,
      outcome: 'stored',
    })
    expect(v.safeParse(putEvidenceTileResponseSchema, body).success).toBe(true)
    const [row] = await db.readonly`
      select tile_no, encode(tile_sha256, 'hex') as sha
      from app.source_tiles where id = ${lineage.tileId}::uuid`
    expect(row).toEqual({ tile_no: 3, sha })

    const swappedImg = makeUniqueJpeg(320, 400)
    const swapped = await dispatch(app, TILE_PATH(lineage.revisionId, '3', '2'), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha256Hex(swappedImg) },
      body: swappedImg,
    })
    expect(swapped.status).toBe(404)
  })

  test('PUT tile row lock serializes a concurrent bbox update before the bind commits', async () => {
    const db = pgDb()
    const lineage = await createTileLineage()
    const img = makeUniqueJpeg(320, 400)
    const sha = sha256Hex(img)
    let notifyPutEntered!: () => void
    const putEntered = new Promise<void>((resolve) => {
      notifyPutEntered = resolve
    })
    let releasePut!: () => void
    const putReleased = new Promise<void>((resolve) => {
      releasePut = resolve
    })
    let gated = false
    const gatedStorage: StoragePort = {
      putIfAbsent: async (input) => {
        if (!gated) {
          gated = true
          notifyPutEntered()
          await putReleased
        }
        return storage.putIfAbsent(input)
      },
      getVerified: (input) => storage.getVerified(input),
      exists: (input) => storage.exists(input),
      verifyAsset: (input) => storage.verifyAsset(input),
    }
    const gatedApp = buildInternalApp({
      log: noopLogger,
      deps: { sql: db.app, tokenHash: TOKEN_HASH, storage: gatedStorage },
    })
    const putPromise = dispatch(gatedApp, TILE_PATH(lineage.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha },
      body: img,
    })
    await putEntered

    const actor = syntheticActor()
    const { taskId } = await openReviewTask(db.app, {
      queue: 'extraction',
      subjectType: 'source_tile',
      subjectId: lineage.tileId,
    })
    const decisionId = newId()
    await insertReviewDecision(db.app, {
      id: decisionId,
      taskId,
      decision: 'accept_tile',
      actorUserId: actor.userId,
      expectedVersion: 1,
    })
    let updateDone = false
    const updatePromise = db.app
      .begin(async (tx) =>
        withTenant(tx, actor, (tx2) =>
          updateSourceTileReview(tx2, {
            tileId: lineage.tileId,
            disposition: 'accepted',
            reasonCode: null,
            decisionId,
            decidedBy: actor.userId,
            evidenceBbox: [0.25, 0.25, 0.75, 0.75],
          })
        )
      )
      .then(() => {
        updateDone = true
      })

    // The row lock holds the admin bbox update while putIfAbsent is in flight.
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(updateDone).toBe(false)
    releasePut()
    const putRes = await putPromise
    expect(putRes.status).toBe(201)
    await updatePromise

    const [row] = await db.readonly`
      select encode(tile_sha256, 'hex') as sha, evidence_bbox
      from app.source_tiles where id = ${lineage.tileId}::uuid`
    const finalRow = row as { sha: string | null; evidence_bbox: Array<number | string> }
    expect(finalRow.sha).toBeNull()
    expect(finalRow.evidence_bbox.map(Number)).toEqual([0.25, 0.25, 0.75, 0.75])
  })

  test('PUT tile refuses a public page asset with a blank source_url (409, no asset written)', async () => {
    const db = pgDb()
    const app = appWithStorage(true)
    const blankSourceSha = await insertBlankSourceUrlPageAsset(db)
    const lineage = await createTileLineageForExistingPage(db, blankSourceSha)
    const blankImg = makeUniqueJpeg(320, 400)
    const blankRes = await dispatch(app, TILE_PATH(lineage.revisionId), {
      method: 'PUT',
      headers: { 'x-evidence-sha256': sha256Hex(blankImg) },
      body: blankImg,
    })
    expect(blankRes.status).toBe(409)
    expect(await blankRes.json()).toEqual({ error: 'page_evidence_unavailable' })
    expect(fakeS3.store.has(`${R2_PUBLIC_BUCKET}/public/${sha256Hex(blankImg)}`)).toBe(false)
    const rows = await db.readonly`
      select count(*)::int as n from app.evidence_assets
      where sha256 = ${Buffer.from(sha256Hex(blankImg), 'hex')}::bytea`
    expect((rows[0] as { n: number }).n).toBe(0)
    const tileRows = await db.readonly`
      select tile_sha256 from app.source_tiles where id = ${lineage.tileId}::uuid`
    expect((tileRows[0] as { tile_sha256: unknown }).tile_sha256).toBeNull()
  })

  test('GET backfill-targets validates query params and returns zero state before publication', async () => {
    const app = appWithStorage(true)
    const zero = await dispatch(app, BACKFILL_PATH)
    expect(zero.status).toBe(200)
    expect(await zero.json()).toEqual({ totalRemaining: 0, targets: [] })
    expect(
      v.safeParse(evidenceTileBackfillTargetsResponseSchema, {
        totalRemaining: 0,
        targets: [],
      }).success
    ).toBe(true)

    const freshRevisionZero = await dispatch(app, `${BACKFILL_PATH}?revisionId=${newId()}`)
    expect(freshRevisionZero.status).toBe(200)
    expect(await freshRevisionZero.json()).toEqual({ totalRemaining: 0, targets: [] })

    for (const query of [
      'revisionId=not-a-uuid',
      'after=not-a-uuid',
      'after=',
      'limit=0',
      'limit=2001',
      'limit=-1',
      'limit=abc',
      'limit=1.5',
    ]) {
      const res = await dispatch(app, `${BACKFILL_PATH}?${query}`)
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'bad_request' })
    }

    const maxLimit = await dispatch(app, `${BACKFILL_PATH}?limit=2000`)
    expect(maxLimit.status).toBe(200)
    const minLimit = await dispatch(app, `${BACKFILL_PATH}?limit=1`)
    expect(minLimit.status).toBe(200)
  })

  test('GET backfill-targets eligibility matrix, revision filter, ordering, cursor paging, and totalRemaining', async () => {
    const db = pgDb()
    const app = appWithStorage(true)
    const expectedEligibleTileIds = new Set<string>()

    async function queryRevision(revisionId: string) {
      const res = await dispatch(app, `${BACKFILL_PATH}?revisionId=${revisionId}`)
      expect(res.status).toBe(200)
      const body = (await res.json()) as {
        totalRemaining: number
        targets: Array<{
          sourceTileId: string
          revisionId: string
          pageNo: number
          tileNo: number
          evidenceBbox: number[]
        }>
      }
      expect(v.safeParse(evidenceTileBackfillTargetsResponseSchema, body).success).toBe(true)
      return body
    }

    // Included: tileless accepted published offer with matching page evidence.
    const included = await createPublishedBackfillScenario(db, {})
    expectedEligibleTileIds.add(included.tileId)
    const includedBody = await queryRevision(included.revisionId)
    expect(includedBody).toEqual({
      totalRemaining: 1,
      targets: [
        {
          sourceTileId: included.tileId,
          revisionId: included.revisionId,
          pageNo: 1,
          tileNo: 1,
          evidenceBbox: [0.1, 0.2, 0.8, 0.9],
        },
      ],
    })

    // Included: illustrative_placeholder product image (public).
    const illustrative = await createPublishedBackfillScenario(db, {
      productImage: { kind: 'illustrative_placeholder', visibility: 'public' },
    })
    expectedEligibleTileIds.add(illustrative.tileId)
    expect((await queryRevision(illustrative.revisionId)).totalRemaining).toBe(1)

    // Included: exact_packshot whose image asset is not public (card shows no
    // visible packshot, so the tile still matters).
    const packshotMissing = await createPublishedBackfillScenario(db, {
      productImage: { kind: 'exact_packshot', visibility: 'private' },
    })
    expectedEligibleTileIds.add(packshotMissing.tileId)
    expect((await queryRevision(packshotMissing.revisionId)).totalRemaining).toBe(1)

    // Included: expired but published and non-withdrawn.
    const expired = await createPublishedBackfillScenario(db, {
      validDuring: { lower: '2026-01-01', upper: '2026-02-01' },
    })
    expectedEligibleTileIds.add(expired.tileId)
    expect((await queryRevision(expired.revisionId)).totalRemaining).toBe(1)

    // Included once (distinct): a second published offer on the same tile.
    const secondOffer = await createPublishedOfferOnTile(db, included)
    expect(secondOffer.offerId).not.toBe(included.offerId)
    const distinctBody = await queryRevision(included.revisionId)
    expect(distinctBody.totalRemaining).toBe(1)
    expect(distinctBody.targets.map((target) => target.sourceTileId)).toEqual([included.tileId])

    // Excluded: exact_packshot with a visible public image asset.
    const exactPackshot = await createPublishedBackfillScenario(db, {
      productImage: { kind: 'exact_packshot', visibility: 'public' },
    })
    expect(await queryRevision(exactPackshot.revisionId)).toEqual({
      totalRemaining: 0,
      targets: [],
    })

    // Excluded: missing evidence_bbox.
    const nullBbox = await createPublishedBackfillScenario(db, { bbox: null })
    expect(await queryRevision(nullBbox.revisionId)).toEqual({
      totalRemaining: 0,
      targets: [],
    })

    // Excluded: tile already bound to a stored tile asset.
    const alreadyTiled = await createPublishedBackfillScenario(db, { tileBound: true })
    expect(await queryRevision(alreadyTiled.revisionId)).toEqual({
      totalRemaining: 0,
      targets: [],
    })

    // Excluded: withdrawn pointer.
    const withdrawn = await createPublishedBackfillScenario(db, { withdraw: true })
    expect(await queryRevision(withdrawn.revisionId)).toEqual({
      totalRemaining: 0,
      targets: [],
    })

    // Excluded: hidden store source.
    const hiddenSource = await createPublishedBackfillScenario(db, { hiddenSource: true })
    expect(await queryRevision(hiddenSource.revisionId)).toEqual({
      totalRemaining: 0,
      targets: [],
    })

    // Excluded: accepted but never published.
    const unpublished = await createPublishedBackfillScenario(db, { publish: false })
    expect(await queryRevision(unpublished.revisionId)).toEqual({
      totalRemaining: 0,
      targets: [],
    })

    // Excluded: offer evidence does not match the page evidence asset.
    const otherEvidence = await createPublishedBackfillScenario(db, {
      offerEvidence: 'other',
    })
    expect(await queryRevision(otherEvidence.revisionId)).toEqual({
      totalRemaining: 0,
      targets: [],
    })

    // Excluded: matching page evidence asset is private (not exposed publicly).
    const privatePageEvidence = await createPublishedBackfillScenario(db, {
      pageVisibility: 'private',
    })
    expect(await queryRevision(privatePageEvidence.revisionId)).toEqual({
      totalRemaining: 0,
      targets: [],
    })

    // Cursor paging over a revision with three eligible tiles.
    const multi = await createMultiTargetRevision(db, 3)
    for (const tileId of multi.tileIds) expectedEligibleTileIds.add(tileId)
    const sortedTileIds = [...multi.tileIds].sort()
    const allThree = await queryRevision(multi.revisionId)
    expect(allThree.totalRemaining).toBe(3)
    expect(allThree.targets.map((target) => target.sourceTileId)).toEqual(sortedTileIds)
    for (const target of allThree.targets) {
      expect(target.pageNo).toBe(multi.pageNosByTileId.get(target.sourceTileId) ?? 0)
      expect(target.tileNo).toBe(multi.tileNosByTileId.get(target.sourceTileId) ?? 0)
      expect(target.pageNo).not.toBe(target.tileNo)
    }

    const pageOne = await dispatch(app, `${BACKFILL_PATH}?revisionId=${multi.revisionId}&limit=1`)
    expect(pageOne.status).toBe(200)
    const pageOneBody = (await pageOne.json()) as {
      totalRemaining: number
      targets: Array<{ sourceTileId: string }>
    }
    expect(pageOneBody.totalRemaining).toBe(3)
    expect(pageOneBody.targets.map((target) => target.sourceTileId)).toEqual([sortedTileIds[0]])

    const pageTwo = await dispatch(
      app,
      `${BACKFILL_PATH}?revisionId=${multi.revisionId}&limit=2&after=${sortedTileIds[0]}`
    )
    expect(pageTwo.status).toBe(200)
    const pageTwoBody = (await pageTwo.json()) as {
      totalRemaining: number
      targets: Array<{ sourceTileId: string }>
    }
    expect(pageTwoBody.totalRemaining).toBe(3)
    expect(pageTwoBody.targets.map((target) => target.sourceTileId)).toEqual(sortedTileIds.slice(1))

    const pastEnd = await dispatch(
      app,
      `${BACKFILL_PATH}?revisionId=${multi.revisionId}&after=${sortedTileIds[2]}`
    )
    expect(pastEnd.status).toBe(200)
    expect(await pastEnd.json()).toEqual({ totalRemaining: 3, targets: [] })

    // Unfiltered target set is exactly the union of the eligible fixtures.
    const unfiltered = await dispatch(app, `${BACKFILL_PATH}?limit=2000`)
    expect(unfiltered.status).toBe(200)
    const unfilteredBody = (await unfiltered.json()) as {
      totalRemaining: number
      targets: Array<{ sourceTileId: string; revisionId: string }>
    }
    expect(unfilteredBody.totalRemaining).toBe(expectedEligibleTileIds.size)
    expect(unfilteredBody.targets.map((target) => target.sourceTileId).sort()).toEqual(
      [...expectedEligibleTileIds].sort()
    )

    // Default limit (500) returns the same set when fewer targets exist.
    const defaultLimit = await dispatch(app, BACKFILL_PATH)
    expect(defaultLimit.status).toBe(200)
    const defaultLimitBody = (await defaultLimit.json()) as {
      totalRemaining: number
      targets: Array<{ sourceTileId: string }>
    }
    expect(defaultLimitBody.totalRemaining).toBe(expectedEligibleTileIds.size)
    expect(defaultLimitBody.targets.map((target) => target.sourceTileId).sort()).toEqual(
      [...expectedEligibleTileIds].sort()
    )
  })
})

async function insertBlankSourceUrlPageAsset(db: ReturnType<typeof pgDb>): Promise<string> {
  // A public asset row with an empty (non-null) source_url: the DB CHECK only
  // requires non-null, so the service must refuse the blank string.
  const bytes = uniqueBytes()
  const sha = sha256Hex(bytes)
  const now = new Date()
  await db.app`
    insert into app.evidence_assets
      (sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at)
    values (
      ${Buffer.from(sha, 'hex')}::bytea, ${bytes.byteLength}::bigint, 'image/webp',
      'campaign_page', 'public', '', 'fixture', ${now}::timestamptz, ${now}::timestamptz
    )`
  return sha
}

async function createTileLineageForExistingPage(
  db: ReturnType<typeof pgDb>,
  pageSha: string
): Promise<{ revisionId: string; tileId: string }> {
  const source = await makeSource(db, { publicVisibility: 'public' })
  const { revisionId } = await registerCampaign(db.app, {
    storeSourceId: source.storeSourceId,
    sourceCampaignRef: `tile-blank-source-${testTag()}`,
    revisionManifest: { source: 'test', pages: 1, tiles: 1 },
    discoveredPages: 1,
    discoveredTiles: 1,
  })
  const pageId = newId()
  await insertCampaignPage(db.app, {
    id: pageId,
    revisionId,
    pageNo: 1,
    evidenceSha256: pageSha,
  })
  const tileId = newId()
  await insertSourceTile(db.app, {
    id: tileId,
    revisionId,
    pageId,
    tileNo: 1,
    disposition: 'accepted',
    evidenceBbox: [0.1, 0.2, 0.8, 0.9],
  })
  return { revisionId, tileId }
}

interface BackfillScenarioResult {
  source: SourceFixture
  revisionId: string
  pageId: string
  tileId: string
  pageSha: string
  offerId: string
  offerVersionId: string
  productId: string
}

interface BackfillScenarioOptions {
  bbox?: number[] | null
  publish?: boolean
  withdraw?: boolean
  hiddenSource?: boolean
  tileBound?: boolean
  offerEvidence?: 'page' | 'other'
  pageVisibility?: 'public' | 'private'
  productImage?: {
    kind: 'exact_packshot' | 'illustrative_placeholder'
    visibility: 'public' | 'private'
  } | null
  validDuring?: { lower: string; upper: string }
}

async function insertAcceptedVersionForTile(
  db: ReturnType<typeof pgDb>,
  input: {
    source: SourceFixture
    revisionId: string
    tileId: string
    pageSha: string
    productId: string
    offerEvidence: 'page' | 'other'
    validDuring: { lower: string; upper: string }
    sourceLine?: number
  }
): Promise<{ offerId: string; offerVersionId: string }> {
  const offerId = newId()
  await insertOffer(db.app, {
    id: offerId,
    sourceTileId: input.tileId,
    sourceLine: input.sourceLine ?? 1,
  })
  const offerVersionId = newId()
  await insertOfferVersion(db.app, {
    id: offerVersionId,
    offerId,
    offerSeq: 1,
    campaignRevisionId: input.revisionId,
    productId: input.productId,
    validDuring: input.validDuring,
  })
  await insertOfferVersionPrice(db.app, { offerVersionId, basis: 'shelf', amount: 15000 })
  await insertOfferVersionRegion(db.app, {
    offerVersionId,
    retailerRegionId: input.source.regionId,
  })
  let evidenceSha = input.pageSha
  if (input.offerEvidence === 'other') {
    const other = await registerVerifiedAsset(db.app, storage, {
      bytes: uniqueBytes(),
      mimeType: 'image/webp',
      kind: 'offer_version',
      visibility: 'public',
      sourceUrl: `https://example.test/other-evidence-${testTag()}`,
      attribution: 'fixture',
    })
    evidenceSha = other.sha256Hex
  }
  await insertOfferVersionEvidence(db.app, {
    offerVersionId,
    sha256: evidenceSha,
  })
  await submitOfferVersionForReview(db.app, { offerVersionId, expectedVersion: 1 })
  await db.app.begin(async (tx) =>
    withTenant(tx, syntheticActor(), (tx2) =>
      acceptOfferVersion(tx2, {
        offerVersionId,
        decidedBy: syntheticActor().userId,
      })
    )
  )
  return { offerId, offerVersionId }
}

async function publishOffer(
  db: ReturnType<typeof pgDb>,
  offerId: string,
  offerVersionId: string
): Promise<void> {
  const batch = await makeApprovedBatch(db, {
    items: [{ offerId, offerVersionId, action: 'publish' }],
  })
  await commitPublicationBatch(db.app, {
    batchId: batch.batchId,
    expectedManifestHashHex: batch.manifestHashHex,
  })
}

async function createPublishedBackfillScenario(
  db: ReturnType<typeof pgDb>,
  opts: BackfillScenarioOptions
): Promise<BackfillScenarioResult> {
  const source = await makeSource(db, { publicVisibility: 'public' })
  const { revisionId } = await registerCampaign(db.app, {
    storeSourceId: source.storeSourceId,
    sourceCampaignRef: `backfill-scenario-${testTag()}`,
    revisionManifest: { source: 'test', pages: 1, tiles: 1 },
    discoveredPages: 1,
    discoveredTiles: 1,
  })
  let page: { pageId: string; sha256Hex: string }
  if (opts.pageVisibility === 'private') {
    const pageAsset = await registerVerifiedAsset(db.app, storage, {
      bytes: uniqueBytes(),
      mimeType: 'image/webp',
      kind: 'campaign_page',
      visibility: 'private',
    })
    const pageId = newId()
    await insertCampaignPage(db.app, {
      id: pageId,
      revisionId,
      pageNo: 1,
      evidenceSha256: pageAsset.sha256Hex,
    })
    page = { pageId, sha256Hex: pageAsset.sha256Hex }
  } else {
    page = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: uniqueBytes(),
      mimeType: 'image/webp',
      sourceUrl: `https://example.test/backfill-page-${testTag()}`,
      attribution: 'fixture',
    })
  }
  const tileId = newId()
  await insertSourceTile(db.app, {
    id: tileId,
    revisionId,
    pageId: page.pageId,
    tileNo: 1,
    disposition: 'accepted',
    evidenceBbox: opts.bbox === undefined ? [0.1, 0.2, 0.8, 0.9] : opts.bbox,
  })
  await completeCampaignRevision(db.app, {
    revisionId,
    expectedVersion: 1,
    actor: syntheticActor(),
  })

  let productId: string
  if (opts.productImage === undefined || opts.productImage === null) {
    productId = (await makeProduct(db)).productId
  } else {
    const imgAsset = await registerVerifiedAsset(db.app, storage, {
      bytes: uniqueBytes(),
      mimeType: 'image/webp',
      kind: 'product_image',
      visibility: opts.productImage.visibility,
      ...(opts.productImage.visibility === 'public'
        ? {
            sourceUrl: `https://example.test/packshot-${testTag()}.webp`,
            attribution: 'fixture',
          }
        : {}),
    })
    productId = newId()
    await insertProduct(db.app, {
      id: productId,
      name: `Backfill Product ${testTag()}`,
      brand: 'Fixture',
      imageSha256Hex: imgAsset.sha256Hex,
      imageKind: opts.productImage.kind,
    })
  }

  const offer = await insertAcceptedVersionForTile(db, {
    source,
    revisionId,
    tileId,
    pageSha: page.sha256Hex,
    productId,
    offerEvidence: opts.offerEvidence ?? 'page',
    validDuring: opts.validDuring ?? { lower: '2026-11-29', upper: '2026-12-31' },
  })

  if (opts.publish !== false) {
    await publishOffer(db, offer.offerId, offer.offerVersionId)
    if (opts.withdraw === true) {
      const withdrawBatch = await makeApprovedBatch(db, {
        items: [{ offerId: offer.offerId, offerVersionId: null, action: 'withdraw' }],
      })
      await commitPublicationBatch(db.app, {
        batchId: withdrawBatch.batchId,
        expectedManifestHashHex: withdrawBatch.manifestHashHex,
      })
    }
    if (opts.hiddenSource === true) {
      const actor = syntheticActor()
      await db.app.begin(async (tx) =>
        withTenant(
          tx,
          actor,
          (tx2) =>
            tx2`update app.store_sources set public_visibility = 'hidden'
            where id = ${source.storeSourceId}::uuid`
        )
      )
    }
    if (opts.tileBound === true) {
      const tileAsset = await registerVerifiedAsset(db.app, storage, {
        bytes: uniqueBytes(),
        mimeType: 'image/webp',
        kind: 'evidence_tile',
        visibility: 'public',
        sourceUrl: `https://example.test/tile-bound-${testTag()}`,
        attribution: 'fixture',
      })
      const bound = await bindSourceTileTileSha(db.app, {
        tileId,
        sha256Hex: tileAsset.sha256Hex,
      })
      expect(bound).toBe(true)
    }
  }

  return {
    source,
    revisionId,
    pageId: page.pageId,
    tileId,
    pageSha: page.sha256Hex,
    offerId: offer.offerId,
    offerVersionId: offer.offerVersionId,
    productId,
  }
}

async function createPublishedOfferOnTile(
  db: ReturnType<typeof pgDb>,
  scenario: BackfillScenarioResult
): Promise<{ offerId: string; offerVersionId: string }> {
  const product = await makeProduct(db)
  const offer = await insertAcceptedVersionForTile(db, {
    source: scenario.source,
    revisionId: scenario.revisionId,
    tileId: scenario.tileId,
    pageSha: scenario.pageSha,
    productId: product.productId,
    offerEvidence: 'page',
    validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    sourceLine: 2,
  })
  await publishOffer(db, offer.offerId, offer.offerVersionId)
  return offer
}

async function createMultiTargetRevision(
  db: ReturnType<typeof pgDb>,
  count: number
): Promise<{
  revisionId: string
  tileIds: string[]
  pageNosByTileId: Map<string, number>
  tileNosByTileId: Map<string, number>
}> {
  const source = await makeSource(db, { publicVisibility: 'public' })
  const { revisionId } = await registerCampaign(db.app, {
    storeSourceId: source.storeSourceId,
    sourceCampaignRef: `backfill-multi-${testTag()}`,
    revisionManifest: { source: 'test', pages: count, tiles: count },
    discoveredPages: count,
    discoveredTiles: count,
  })
  const pageNosByTileId = new Map<string, number>()
  const tileNosByTileId = new Map<string, number>()
  const tileIds: string[] = []
  const pageShas = new Map<string, string>()
  for (let pageNo = 1; pageNo <= count; pageNo++) {
    const page = await capturePage(db.app, storage, {
      revisionId,
      pageNo,
      bytes: uniqueBytes(),
      mimeType: 'image/webp',
      sourceUrl: `https://example.test/backfill-multi-${testTag()}-${pageNo}`,
      attribution: 'fixture',
    })
    const tileId = newId()
    const tileNo = pageNo + count
    await insertSourceTile(db.app, {
      id: tileId,
      revisionId,
      pageId: page.pageId,
      tileNo,
      disposition: 'accepted',
      evidenceBbox: [0.1, 0.2, 0.8, 0.9],
    })
    pageNosByTileId.set(tileId, pageNo)
    tileNosByTileId.set(tileId, tileNo)
    pageShas.set(tileId, page.sha256Hex)
    tileIds.push(tileId)
  }
  await completeCampaignRevision(db.app, {
    revisionId,
    expectedVersion: 1,
    actor: syntheticActor(),
  })
  for (const tileId of tileIds) {
    const product = await makeProduct(db)
    const offer = await insertAcceptedVersionForTile(db, {
      source,
      revisionId,
      tileId,
      pageSha: pageShas.get(tileId) as string,
      productId: product.productId,
      offerEvidence: 'page',
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    })
    await publishOffer(db, offer.offerId, offer.offerVersionId)
  }
  return { revisionId, tileIds, pageNosByTileId, tileNosByTileId }
}
