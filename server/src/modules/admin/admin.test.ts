import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  FAKE_ISSUER_CLIENT_ID,
  startFakeOidcIssuer,
  type FakeOidcIssuer,
} from '../../../test-support/fake-oidc-issuer'
import {
  makePublishedOffer,
  makeSource,
  syntheticEvidenceBytes,
} from '../../../test-support/fixtures/registry'
import { createSessionForIdentity, grantPlatformRole } from '../../core/accounts'
import { autoPublishRevision, decideExtractionTask, decideIdentityTask } from '../../core/admin'
import {
  bindSourceTileTileSha,
  capturePage,
  insertSourceTile,
  registerCampaign,
  updateCoverageState,
} from '../../core/campaigns'
import {
  executeSafeSplitForTileTx,
  recordCanonicalizationsIdempotent,
} from '../../core/canonicalizations'
import { withTenant } from '../../platform/db'
import { recordCategorySuggestion } from '../../core/categorization'
import { recordProviderCallWithCost } from '../../core/costs'
import { ingestPageExtraction } from '../../core/extractions'
import { registerVerifiedAsset } from '../../core/evidence'
import { ingestProductImageCandidate } from '../../core/product-images'
import { findProductById, insertProduct } from '../../core/products'
import { listCurrentOffers } from '../../core/publication'
import {
  registerModelRelease,
  registerPipelineRelease,
  registerPromptVersion,
} from '../../core/releases'
import { openReviewTask } from '../../core/review'
import { insertNonPromoOcrFlag } from '../../core/non-promo-flags'
import { appendRunEvent, insertRun, recordScheduledTickStatus } from '../../core/runs'
import { getStoreSource } from '../../core/sources'
import { currentWibDate, newId, validateManualProductImage } from '../../domain'
import { buildWebApiApp } from '../../entrypoints/web-api/app'
import { createOidcProvider } from '../../platform/auth/oidc'
import { sha256Hex } from '../../platform/crypto'
import { createLogger } from '../../platform/log'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import { ADMIN_AGENT_ACTOR_ID, ADMIN_SESSION_COOKIE } from './helpers'

const ORIGIN = 'http://rumaq.test'

function readyOk() {
  return Promise.resolve({
    ok: true,
    checks: {
      database: true,
      privileges: true,
      migrations: { artifactHead: 'x', databaseHead: 'x', ahead: false, behind: false },
    },
  })
}

async function signInUser(
  db: ReturnType<typeof pgDb>,
  subject: string,
  opts: { admin?: boolean } = {}
) {
  const session = await createSessionForIdentity(
    db.app,
    { issuer: 'https://autq-admin-test.invalid', subject, email: `${subject}@example.test` },
    { createdIp: '127.0.0.1', userAgent: 'admin-route-test' }
  )
  if (opts.admin) {
    await grantPlatformRole(db.migrator, session.userId, 'admin')
  }
  return session
}

function adminHeaders(token: string, json = false): Record<string, string> {
  return {
    cookie: `${ADMIN_SESSION_COOKIE}=${token}`,
    origin: ORIGIN,
    ...(json ? { 'content-type': 'application/json' } : {}),
  }
}

// Build a valid minimal 16x12 PNG binary (8-byte signature + 25-byte IHDR chunk)
function makeSyntheticPng(width = 16, height = 12): Uint8Array {
  const buf = new Uint8Array(33)
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const view = new DataView(buf.buffer)
  view.setUint32(8, 13, false) // IHDR length
  buf.set([0x49, 0x48, 0x44, 0x52], 12) // 'IHDR'
  view.setUint32(16, width, false)
  view.setUint32(20, height, false)
  buf[24] = 8 // bit depth
  buf[25] = 2 // color type
  return buf
}

// Build a valid minimal JPEG header with SOF0 (width x height)
function makeSyntheticJpeg(width = 32, height = 24): Uint8Array {
  return new Uint8Array([
    0xff,
    0xd8, // SOI
    0xff,
    0xe0,
    0x00,
    0x04,
    0x00,
    0x00, // APP0 dummy
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08, // SOF0, len=11, precision=8
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03,
    0x01,
    0x11,
    0x00, // 3 components
    0xff,
    0xd9, // EOI
  ])
}

// Build a valid minimal WebP VP8L header
function makeSyntheticWebp(width = 40, height = 30): Uint8Array {
  const buf = new Uint8Array(26)
  const view = new DataView(buf.buffer)
  buf.set([0x52, 0x49, 0x46, 0x46], 0) // RIFF
  view.setUint32(4, 18, true) // RIFF payload size (4 'WEBP' + 8 chunk header + 5 VP8L + 1 pad)
  buf.set([0x57, 0x45, 0x42, 0x50], 8) // WEBP
  buf.set([0x56, 0x50, 0x38, 0x4c], 12) // VP8L
  view.setUint32(16, 5, true) // VP8L chunk size (5 bytes payload)
  buf[20] = 0x2f // VP8L signature
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14)
  view.setUint32(21, bits, true)
  return buf
}

describePg('/api/admin/* review, product image, report, publication & kill-switch API', () => {
  let fake: FakeS3
  let storage: StoragePort
  let issuer: FakeOidcIssuer
  let app: ReturnType<typeof buildWebApiApp>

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
    issuer = await startFakeOidcIssuer()
    app = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'admin-routes-test' }),
      ready: readyOk,
      sql: pgDb().app,
      provider: await createOidcProvider({ issuer: issuer.url, clientId: FAKE_ISSUER_CLIENT_ID }),
      redirectUri: `${ORIGIN}/account/callback`,
      publicEvidenceBaseUrl: 'https://cdn.rumaq.invalid',
      storage,
    })
  })

  afterAll(async () => {
    issuer.stop()
    await fake.stop()
  })

  async function seedReleaseRun(db: ReturnType<typeof pgDb>, suffix: string) {
    const promptVersion = await registerPromptVersion(db.app, {
      promptKey: `superindo_extract_${suffix}`,
      version: `v-${suffix}`,
      sha256Hex: createHash('sha256').update(`prompt-${suffix}`).digest('hex'),
      schemaVersion: 'v1',
      schemaSha256Hex: createHash('sha256').update(`schema-${suffix}`).digest('hex'),
    })
    const modelRelease = await registerModelRelease(db.app, {
      provider: 'google-ai-studio',
      model: 'gemini-4-hydrogen',
      thinkingLevel: 'high',
      pricingVersion: '2026-12-v1',
    })
    const pipelineRelease = await registerPipelineRelease(db.app, {
      releaseRef: `pipeline-${suffix}`,
      gitSha: '2a0387a',
    })
    const runId = newId()
    await insertRun(db.app, {
      id: runId,
      commandKind: 'extract',
      pipelineReleaseRef: pipelineRelease.releaseRef,
      config: { storeCode: 'superindo' },
    })
    return { promptVersion, modelRelease, pipelineRelease, runId }
  }

  test('auth, admin role, Cache-Control: no-store, and CSRF origin guard enforcement', async () => {
    const db = pgDb()
    const nonAdmin = await signInUser(db, `plain-user-${newId()}`, { admin: false })
    const admin = await signInUser(db, `admin-user-${newId()}`, { admin: true })
    const randomUuid = newId()

    const endpoints: Array<{ method: string; path: string }> = [
      { method: 'GET', path: '/api/admin/review/queues' },
      { method: 'GET', path: `/api/admin/review/tasks/${randomUuid}` },
      { method: 'POST', path: `/api/admin/review/tasks/${randomUuid}/extraction-decision` },
      { method: 'POST', path: `/api/admin/review/tasks/${randomUuid}/reopen` },
      { method: 'POST', path: `/api/admin/review/tasks/${randomUuid}/identity-decision` },
      { method: 'POST', path: `/api/admin/products/${randomUuid}/image` },
      { method: 'DELETE', path: `/api/admin/products/${randomUuid}/image` },
      { method: 'POST', path: `/api/admin/review/tasks/${randomUuid}/category-decision` },
      { method: 'POST', path: `/api/admin/campaigns/revisions/${randomUuid}/complete` },
      { method: 'POST', path: '/api/admin/publication-batches' },
      { method: 'POST', path: `/api/admin/publication-batches/${randomUuid}/approve` },
      { method: 'POST', path: `/api/admin/publication-batches/${randomUuid}/commit` },
      { method: 'GET', path: '/api/admin/sources' },
      { method: 'POST', path: `/api/admin/sources/${randomUuid}/certify` },
      { method: 'POST', path: `/api/admin/sources/${randomUuid}/run-mode` },
      { method: 'POST', path: `/api/admin/sources/${randomUuid}/visibility` },
      { method: 'POST', path: '/api/admin/review/time' },
      { method: 'GET', path: `/api/admin/campaigns/revisions/${randomUuid}/report` },
      { method: 'GET', path: `/api/admin/review/revisions/${randomUuid}/compact-queue` },
      { method: 'POST', path: `/api/admin/review/revisions/${randomUuid}/batch-approve` },
      { method: 'PATCH', path: `/api/admin/products/${randomUuid}` },
      { method: 'POST', path: `/api/admin/offers/${randomUuid}/restore` },
    ]

    // 1. Unauthenticated -> 401 + no-store
    for (const { method, path } of endpoints) {
      const res = await app.request(`${ORIGIN}${path}`, {
        method,
        headers: method === 'GET' ? undefined : { origin: ORIGIN },
      })
      expect(res.status).toBe(401)
      expect(res.headers.get('cache-control')).toBe('no-store')
    }

    // 2. Non-admin authenticated user -> 403 + no-store
    for (const { method, path } of endpoints) {
      const res = await app.request(`${ORIGIN}${path}`, {
        method,
        headers: adminHeaders(nonAdmin.token),
      })
      expect(res.status).toBe(403)
      expect(res.headers.get('cache-control')).toBe('no-store')
    }

    // 3. CSRF origin guard on admin mutations: foreign origin & missing origin -> 403 cross_origin
    const foreignRes = await app.request(`${ORIGIN}/api/admin/review/time`, {
      method: 'POST',
      headers: {
        cookie: `${ADMIN_SESSION_COOKIE}=${admin.token}`,
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        revisionId: randomUuid,
        queue: 'extraction',
        durationSeconds: 30,
      }),
    })
    expect(foreignRes.status).toBe(403)
    expect((await foreignRes.json()) as { error: string }).toEqual({ error: 'cross_origin' })

    const missingOriginRes = await app.request(`${ORIGIN}/api/admin/review/time`, {
      method: 'POST',
      headers: {
        cookie: `${ADMIN_SESSION_COOKIE}=${admin.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        revisionId: randomUuid,
        queue: 'extraction',
        durationSeconds: 30,
      }),
    })
    expect(missingOriginRes.status).toBe(403)
    expect((await missingOriginRes.json()) as { error: string }).toEqual({ error: 'cross_origin' })

    // 4. Malformed and empty JSON on an authenticated admin JSON route -> 400 bad_request + no-store
    for (const body of ['{"revisionId":', '']) {
      const malformedRes = await app.request(`${ORIGIN}/api/admin/review/time`, {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body,
      })
      expect(malformedRes.status).toBe(400)
      expect(malformedRes.headers.get('cache-control')).toBe('no-store')
      const malformedBody = (await malformedRes.json()) as {
        error: string
        issues?: Array<{ path?: string; message: string }>
      }
      expect(malformedBody.error).toBe('bad_request')
      expect(malformedBody.issues).toEqual([
        { path: '', message: 'Malformed JSON in request body' },
      ])
    }
  })

  test('pure domain image validation checks magic bytes and header dimensions for PNG, JPEG, WebP', () => {
    const pngRes = validateManualProductImage(makeSyntheticPng(640, 480), 'image/png')
    expect(pngRes).toEqual({ ok: true, mimeType: 'image/png', width: 640, height: 480 })

    const jpgRes = validateManualProductImage(makeSyntheticJpeg(800, 600), 'image/jpeg')
    expect(jpgRes).toEqual({ ok: true, mimeType: 'image/jpeg', width: 800, height: 600 })

    const webpRes = validateManualProductImage(makeSyntheticWebp(512, 512), 'image/webp')
    expect(webpRes).toEqual({ ok: true, mimeType: 'image/webp', width: 512, height: 512 })

    const spoofed = validateManualProductImage(
      new TextEncoder().encode('not-an-image-at-all'),
      'image/png'
    )
    expect(spoofed.ok).toBe(false)
    if (!spoofed.ok) expect(spoofed.reason).toBe('unsupported_media_type')

    const mismatch = validateManualProductImage(makeSyntheticPng(10, 10), 'image/jpeg')
    expect(mismatch.ok).toBe(false)
    if (!mismatch.ok) expect(mismatch.reason).toBe('unsupported_media_type')
  })

  test('end-to-end review workbench, split_tile, single-item create_and_approve_product w/ candidate image & D3 category, manual upload, unknown-cost preview, commit & visibility kill switch', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-e2e-${newId()}`, { admin: true })
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'public',
    })

    // Seed an existing product for pg_trgm candidate ranking
    const existingProdId = newId()
    await insertProduct(db.app, {
      id: existingProdId,
      name: 'Bimoli Minyak Goreng Pouch 2 L',
      brand: 'Bimoli',
      normalizedName: 'bimoli minyak goreng pouch',
      normalizedBrand: 'bimoli',
      sizeLabel: '2 L',
      sizeValue: 2000,
      sizeUnit: 'ml',
      packCount: 1,
      packLabel: 'pouch',
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })

    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `admin-e2e-${newId()}`,
      revisionManifest: { source: 'admin-e2e', pages: 1 },
      discoveredPages: 1,
      discoveredTiles: 3,
      title: 'Super Hemat Admin Test',
      validDuring: { lower: '2026-12-03', upper: '2026-12-10' },
    })

    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(4242),
      mimeType: 'image/webp',
      sourceUrl: 'https://official.example.test/promo-p1.webp',
      attribution: 'Official Promo',
    })

    const rel = await seedReleaseRun(db, newId().slice(0, 8))

    // Tile 1: New product + quarantined extraction (member_only_no_shelf_price / unit_basis_conflict)
    // Tile 2: Multi-variant quarantined tile to split into 2 line offers
    // Tile 3: Rejected tile with coded reason
    const ocrPayload = {
      printedPageValidity: {
        rawText: '3 - 9 Des 2026',
        validFrom: '2026-12-03',
        validUntilInclusive: '2026-12-09',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            name: 'SANIA MINYAK GORENG REFILL PCH 2L',
            brand: 'SANIA',
            size: { raw: '2L', value: 2, unit: 'L' },
            pack: 'pch',
            form: 'liquid',
            variant: 'refill',
            priceRoles: [
              {
                basis: 'member',
                amountIdr: 34900,
                literalPriceText: 'Rp 34.900 Member',
                perUnitBasis: null,
              },
            ],
            memberPrice: { amountIdr: 34900, literalPriceText: 'Rp 34.900', program: 'My Super' },
            originalPrice: {
              amountIdr: 42900,
              literalPriceText: '42.900',
              referenceBasis: 'printed_original',
            },
            promoConditions: {
              promoLabels: ['SUPER HEMAT'],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
            evidenceBbox: [0.1, 0.1, 0.4, 0.4],
          },
          {
            name: 'KRAFT CHEDDAR SLICE 10S & 5S',
            brand: 'KRAFT',
            size: { raw: '10S, 5S', value: null, unit: 'pcs' },
            pack: 'pck',
            form: 'slice',
            variant: null,
            priceRoles: [
              {
                basis: 'shelf',
                amountIdr: 19900,
                literalPriceText: 'Harga Mulai 19.900',
                perUnitBasis: null,
              },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: ['HARGA MULAI'],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'quarantined',
            expectedReasonCode: 'multi_variant_requires_split',
            notes: null,
          },
          {
            name: 'PROMO NON-GROCERY BANNER',
            brand: null,
            size: null,
            pack: null,
            form: null,
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 5000, literalPriceText: '5.000', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'rejected',
            expectedReasonCode: 'non_grocery_service',
            notes: null,
          },
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    const ingested = await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(ocrPayload),
      providerCall: {
        status: 'succeeded',
        inputTokens: 1500,
        outputTokens: 600,
        latencyMs: 1100,
        estimatedCostUsd: null, // Unknown cost to prove null propagation (never $0.00)
        pricingVersion: '2026-12-v1',
      },
    })

    const item1Id = ingested.items[0]!.extractionItemId
    const tile1Id = ingested.items[0]!.sourceTileId
    const tile2Id = ingested.items[1]!.sourceTileId
    const tile3Id = ingested.items[2]!.sourceTileId

    // Attach D2 product image candidate & category suggestion to item1
    const imgCand = await ingestProductImageCandidate(db.app, storage, {
      targetType: 'extraction_item',
      extractionItemId: item1Id,
      bytes: makeSyntheticWebp(500, 500),
      mimeType: 'image/webp',
      source: 'open_food_facts',
      sourceUrl: 'https://world.openfoodfacts.org/sania-2l.webp',
      attribution: 'Open Food Facts',
      sourceBrand: 'SANIA',
      brandMatchStatus: 'matched',
      imageKind: 'exact_packshot',
      width: 500,
      height: 500,
    })

    await recordCategorySuggestion(db.app, {
      extractionItemId: item1Id,
      suggestedSlug: 'minyak-goreng',
      confidence: 0.96,
      probabilities: { 'minyak-goreng': 0.96, 'bumbu-bahan-masak': 0.04 },
    })

    // 1. Check GET /api/admin/review/queues
    const queuesRes = await app.request(
      `${ORIGIN}/api/admin/review/queues?revisionId=${campaign.revisionId}`,
      { headers: adminHeaders(admin.token) }
    )
    expect(queuesRes.status).toBe(200)
    expect(queuesRes.headers.get('cache-control')).toBe('no-store')
    const queuesBody = (await queuesRes.json()) as {
      counts: { extraction: number; identity: number; totalOpen: number }
      tasks: Array<{
        id: string
        queue: string
        subjectType: string
        subjectId: string
        version: number
      }>
    }
    expect(queuesBody.counts.extraction).toBeGreaterThanOrEqual(3)
    expect(queuesBody.counts.identity).toBeGreaterThanOrEqual(3)

    const tile1ExtTask = queuesBody.tasks.find(
      (t) => t.queue === 'extraction' && t.subjectType === 'source_tile' && t.subjectId === tile1Id
    )!
    const tile2ExtTask = queuesBody.tasks.find(
      (t) => t.queue === 'extraction' && t.subjectType === 'source_tile' && t.subjectId === tile2Id
    )!
    const tile3ExtTask = queuesBody.tasks.find(
      (t) => t.queue === 'extraction' && t.subjectType === 'source_tile' && t.subjectId === tile3Id
    )!
    const item1IdentTask = queuesBody.tasks.find(
      (t) =>
        t.queue === 'identity' && t.subjectType === 'extraction_item' && t.subjectId === item1Id
    )!

    // 2. Rich single-task workbench hydration (GET /api/admin/review/tasks/:taskId)
    const detailRes = await app.request(`${ORIGIN}/api/admin/review/tasks/${item1IdentTask.id}`, {
      headers: adminHeaders(admin.token),
    })
    expect(detailRes.status).toBe(200)
    const detail = (await detailRes.json()) as {
      brochurePage: { publicUrl: string | null; sourceUrl: string | null } | null
      rawExtraction: { rawOcrJson: { pageType?: string } | null } | null
      extractionItem: { validatorWarnings: string[] } | null
      categorySuggestion: {
        suggestedSlug: string
        probabilities: Record<string, number> | null
      } | null
      imageCandidates: Array<{
        id: string
        sourceBrand: string | null
        brandMatchStatus: string
        imageKind: string
      }>
      availableCategories: Array<{ slug: string }>
    }
    expect(detail.brochurePage?.publicUrl).toContain('https://cdn.rumaq.invalid/public/')
    expect(detail.brochurePage?.sourceUrl).toBe('https://official.example.test/promo-p1.webp')
    expect(detail.rawExtraction?.rawOcrJson?.pageType).toBe('product_grid')
    expect(detail.extractionItem?.validatorWarnings).toContain('member_basis_unverified')
    expect(detail.categorySuggestion?.suggestedSlug).toBe('minyak-goreng')
    expect(detail.categorySuggestion?.probabilities).toEqual({
      'minyak-goreng': 0.96,
      'bumbu-bahan-masak': 0.04,
    })
    expect(detail.imageCandidates[0]?.id).toBe(imgCand.id)
    expect(detail.imageCandidates[0]?.sourceBrand).toBe('SANIA')
    expect(detail.imageCandidates[0]?.brandMatchStatus).toBe('matched')
    expect(detail.imageCandidates[0]?.imageKind).toBe('exact_packshot')
    expect(detail.availableCategories.length).toBe(49)

    // 3. Stale expectedVersion -> 409
    const staleExtRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${tile1ExtTask.id}/extraction-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'accept_tile',
          expectedVersion: 99,
        }),
      }
    )
    expect(staleExtRes.status).toBe(409)

    // 4. accept_tile on tile1 with price edit + clearEvidenceBbox
    const acceptTile1Res = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${tile1ExtTask.id}/extraction-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'accept_tile',
          expectedVersion: tile1ExtTask.version,
          edits: {
            prices: [
              { basis: 'shelf', amountIdr: 36500, perUnitBasis: null },
              { basis: 'member', amountIdr: 34900, perUnitBasis: null },
            ],
            memberRequired: false,
            clearEvidenceBbox: true,
          },
        }),
      }
    )
    expect(acceptTile1Res.status).toBe(200)
    const [tile1Row] = await db.readonly`
      select disposition::text as disposition, evidence_bbox
      from app.source_tiles where id = ${tile1Id}::uuid`
    expect((tile1Row as { disposition: string; evidence_bbox: unknown }).disposition).toBe(
      'accepted'
    )
    expect((tile1Row as { evidence_bbox: unknown }).evidence_bbox).toBeNull()

    // 5. reject_tile on tile3 with coded reasonCode
    const rejectTile3Res = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${tile3ExtTask.id}/extraction-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'reject_tile',
          expectedVersion: tile3ExtTask.version,
          reasonCode: 'non_grocery_service',
        }),
      }
    )
    expect(rejectTile3Res.status).toBe(200)

    // 6. split_tile on tile2 -> creates 2 individual line offers + 2 identity tasks
    const splitTile2Res = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${tile2ExtTask.id}/extraction-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'split_tile',
          expectedVersion: tile2ExtTask.version,
          lines: [
            {
              name: 'Kraft Cheddar Singles 10s',
              brand: 'Kraft',
              sizeRaw: '10s',
              sizeValue: 10,
              sizeUnit: 'pcs',
              prices: [{ basis: 'shelf', amountIdr: 29900 }],
            },
            {
              name: 'Kraft Cheddar Singles 5s',
              brand: 'Kraft',
              sizeRaw: '5s',
              sizeValue: 5,
              sizeUnit: 'pcs',
              prices: [{ basis: 'shelf', amountIdr: 19900 }],
            },
          ],
        }),
      }
    )
    expect(splitTile2Res.status).toBe(200)
    const splitBody = (await splitTile2Res.json()) as {
      decisionId: string
      disposition: string
      createdOffers: Array<{
        offerId: string
        offerVersionId: string
        identityTaskId: string
        sourceLine: number
      }>
    }
    expect(splitBody.createdOffers.length).toBe(2)
    expect(splitBody.createdOffers.map((o) => o.sourceLine)).toEqual([2, 3])

    // Resolve each split line's identity task individually (1: create_and_approve_product, 2: create_and_approve_product)
    for (let i = 0; i < splitBody.createdOffers.length; i++) {
      const splitOffer = splitBody.createdOffers[i]!
      const splitTaskDetailRes = await app.request(
        `${ORIGIN}/api/admin/review/tasks/${splitOffer.identityTaskId}`,
        { headers: adminHeaders(admin.token) }
      )
      expect(splitTaskDetailRes.status).toBe(200)
      const splitIdentRes = await app.request(
        `${ORIGIN}/api/admin/review/tasks/${splitOffer.identityTaskId}/identity-decision`,
        {
          method: 'POST',
          headers: adminHeaders(admin.token, true),
          body: JSON.stringify({
            decision: 'create_and_approve_product',
            expectedVersion: 1,
            product: {
              name: i === 0 ? 'Kraft Cheddar Singles 10s' : 'Kraft Cheddar Singles 5s',
              brand: 'Kraft',
              sizeValue: i === 0 ? 10 : 5,
              sizeUnit: 'pcs',
            },
            categoryDecision: { action: 'leave_uncategorized' },
          }),
        }
      )
      expect(splitIdentRes.status).toBe(200)
      expect(((await splitIdentRes.json()) as { offerAccepted: boolean }).offerAccepted).toBe(true)
    }

    // 7. Single-item identity decision on item1: create_and_approve_product + 1-click image candidate + D3 inline accept_suggested category
    const ident1Res = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${item1IdentTask.id}/identity-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'create_and_approve_product',
          expectedVersion: item1IdentTask.version,
          product: {
            name: 'Sania Minyak Goreng Pouch 2 L',
            brand: 'Sania',
            sizeLabel: '2 L',
            sizeValue: 2000,
            sizeUnit: 'ml',
            packLabel: 'pch',
          },
          selectedImageCandidateId: imgCand.id,
          categoryDecision: { action: 'accept_suggested' },
          createAlias: true,
        }),
      }
    )
    expect(ident1Res.status).toBe(200)
    const ident1Body = (await ident1Res.json()) as {
      decisionId: string
      productId: string
      offerVersionId: string
      offerAccepted: boolean
    }
    expect(ident1Body.offerAccepted).toBe(true)

    const saniaProduct = await findProductById(db.readonly, ident1Body.productId)
    expect(saniaProduct?.categorySlug).toBe('minyak-goreng')
    expect(saniaProduct?.imageSha256Hex).toBe(imgCand.sha256Hex)
    expect(saniaProduct?.imageKind).toBe('exact_packshot')
    expect(saniaProduct?.approvedBy).toBe(admin.userId)

    // Verify evidence pin & audit event exist
    const [pinRows, auditRows] = await Promise.all([
      db.readonly`select 1 from app.evidence_pins where owner_type = 'product' and owner_id = ${ident1Body.productId}::uuid`,
      db.app`select 1 from private.audit_events where subject_id = ${ident1Body.productId}::uuid and action = 'review.identity_create_and_approve_product'`,
    ])
    expect(pinRows.length).toBe(1)
    expect(auditRows.length).toBe(1)

    // 8. Manual product photo upload fallback: reject spoofed magic bytes (415) + stale version (409) + accept valid PNG
    const badForm = new FormData()
    badForm.set(
      'file',
      new File([new TextEncoder().encode('not-a-png')], 'bad.png', { type: 'image/png' })
    )
    badForm.set('imageKind', 'illustrative_placeholder')
    badForm.set('expectedVersion', String(saniaProduct!.version))
    const badUploadRes = await app.request(
      `${ORIGIN}/api/admin/products/${ident1Body.productId}/image`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token),
        body: badForm,
      }
    )
    expect(badUploadRes.status).toBe(415)

    const oversizedRes = await app.request(
      `${ORIGIN}/api/admin/products/${ident1Body.productId}/image`,
      {
        method: 'POST',
        headers: {
          ...adminHeaders(admin.token),
          'content-type': 'multipart/form-data; boundary=----rumaqtest',
          'content-length': String(6 * 1024 * 1024),
        },
        body: 'ignored',
      }
    )
    expect(oversizedRes.status).toBe(413)

    const stalePngBytes = makeSyntheticPng(128, 128)
    const stalePngSha = createHash('sha256').update(stalePngBytes).digest('hex')
    const staleUploadForm = new FormData()
    staleUploadForm.set('file', new File([stalePngBytes], 'ok.png', { type: 'image/png' }))
    staleUploadForm.set('imageKind', 'illustrative_placeholder')
    staleUploadForm.set('expectedVersion', '99')
    const staleUploadRes = await app.request(
      `${ORIGIN}/api/admin/products/${ident1Body.productId}/image`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token),
        body: staleUploadForm,
      }
    )
    expect(staleUploadRes.status).toBe(409)
    const orphanAssets = await db.readonly`
      select 1 from app.evidence_assets where encode(sha256, 'hex') = ${stalePngSha}`
    expect(orphanAssets.length).toBe(0)

    const okUploadForm = new FormData()
    okUploadForm.set(
      'file',
      new File([makeSyntheticPng(320, 240)], 'sania.png', { type: 'image/png' })
    )
    okUploadForm.set('imageKind', 'illustrative_placeholder')
    okUploadForm.set('expectedVersion', String(saniaProduct!.version))
    const okUploadRes = await app.request(
      `${ORIGIN}/api/admin/products/${ident1Body.productId}/image`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token),
        body: okUploadForm,
      }
    )
    expect(okUploadRes.status).toBe(200)
    const okUploadBody = (await okUploadRes.json()) as {
      sha256Hex: string
      width: number
      height: number
      imageKind: string
      productVersion: number
    }
    expect(okUploadBody.width).toBe(320)
    expect(okUploadBody.height).toBe(240)
    expect(okUploadBody.imageKind).toBe('illustrative_placeholder')
    expect(okUploadBody.productVersion).toBe(saniaProduct!.version + 1)

    const staleClearRes = await app.request(
      `${ORIGIN}/api/admin/products/${ident1Body.productId}/image`,
      {
        method: 'DELETE',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: saniaProduct!.version }),
      }
    )
    expect(staleClearRes.status).toBe(409)

    const clearRes = await app.request(
      `${ORIGIN}/api/admin/products/${ident1Body.productId}/image`,
      {
        method: 'DELETE',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: okUploadBody.productVersion }),
      }
    )
    expect(clearRes.status).toBe(200)
    const clearBody = (await clearRes.json()) as {
      decisionId: string | null
      productId: string
      productVersion: number
      cleared: boolean
    }
    expect(clearBody.cleared).toBe(true)
    expect(clearBody.decisionId).not.toBeNull()
    expect(clearBody.productVersion).toBe(okUploadBody.productVersion + 1)
    const clearedSania = await findProductById(db.readonly, ident1Body.productId)
    expect(clearedSania?.imageSha256Hex).toBeNull()
    expect(clearedSania?.imageKind).toBeNull()
    const clearAuditRows = await db.app`
      select 1 from private.audit_events
      where subject_id = ${ident1Body.productId}::uuid and action = 'product.manual_image_cleared'`
    expect(clearAuditRows.length).toBe(1)

    const clearAgainRes = await app.request(
      `${ORIGIN}/api/admin/products/${ident1Body.productId}/image`,
      {
        method: 'DELETE',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: clearBody.productVersion }),
      }
    )
    expect(clearAgainRes.status).toBe(200)
    const clearAgainBody = (await clearAgainRes.json()) as {
      decisionId: string | null
      productVersion: number
      cleared: boolean
    }
    expect(clearAgainBody.cleared).toBe(false)
    expect(clearAgainBody.decisionId).toBeNull()
    expect(clearAgainBody.productVersion).toBe(clearBody.productVersion)

    // 9. Log review time & complete campaign revision
    const timeRes = await app.request(`${ORIGIN}/api/admin/review/time`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({
        revisionId: campaign.revisionId,
        queue: 'extraction',
        durationSeconds: 180,
      }),
    })
    expect(timeRes.status).toBe(201)

    const completeRes = await app.request(
      `${ORIGIN}/api/admin/campaigns/revisions/${campaign.revisionId}/complete`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: 1 }),
      }
    )
    expect(completeRes.status).toBe(200)

    // 10. Campaign quality, cost & operations report (unknown cost -> null, NEVER 0)
    const reportRes = await app.request(
      `${ORIGIN}/api/admin/campaigns/revisions/${campaign.revisionId}/report`,
      { headers: adminHeaders(admin.token) }
    )
    expect(reportRes.status).toBe(200)
    const report = (await reportRes.json()) as {
      costs: { totalCostUsd: number | null; costPerAcceptedOfferUsd: number | null }
      operations: { acceptedOfferCount: number; reviewMinutes: number; reviewTimeSeconds: number }
      quality: { exclusions: Array<{ reasonCode: string }> }
    }
    expect(report.costs.totalCostUsd).toBeNull()
    expect(report.costs.costPerAcceptedOfferUsd).toBeNull()
    expect(report.operations.acceptedOfferCount).toBe(3)
    expect(report.operations.reviewTimeSeconds).toBe(180)
    expect(report.operations.reviewMinutes).toBe(3)
    expect(report.quality.exclusions.map((e) => e.reasonCode)).toContain('non_grocery_service')

    // 11. Draft publication batch + preview (verifying unknown cost = null), approve, commit
    const draftRes = await app.request(`${ORIGIN}/api/admin/publication-batches`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ revisionId: campaign.revisionId }),
    })
    expect(draftRes.status).toBe(201)
    const draft = (await draftRes.json()) as {
      batch: { id: string; version: number; manifestHashHex: string }
      preview: {
        additionsCount: number
        removalsCount: number
        correctionsCount: number
        acceptedOfferCount: number
        totalCostUsd: number | null
        costPerAcceptedOfferUsd: number | null
        reviewMinutes: number
        excludedItems: Array<{ reasonCode: string }>
        blockers: string[]
      }
    }
    expect(draft.preview.additionsCount).toBe(3)
    expect(draft.preview.removalsCount).toBe(0)
    expect(draft.preview.correctionsCount).toBe(0)
    expect(draft.preview.acceptedOfferCount).toBe(3)
    expect(draft.preview.totalCostUsd).toBeNull()
    expect(draft.preview.costPerAcceptedOfferUsd).toBeNull()
    expect(draft.preview.reviewMinutes).toBe(3)
    expect(draft.preview.blockers).toEqual([])
    expect(draft.preview.excludedItems.map((e) => e.reasonCode)).toContain('non_grocery_service')

    const approveRes = await app.request(
      `${ORIGIN}/api/admin/publication-batches/${draft.batch.id}/approve`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: draft.batch.version }),
      }
    )
    expect(approveRes.status).toBe(200)
    const approved = (await approveRes.json()) as { version: number; manifestHashHex: string }

    const commitRes = await app.request(
      `${ORIGIN}/api/admin/publication-batches/${draft.batch.id}/commit`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          expectedVersion: approved.version,
          expectedManifestHashHex: approved.manifestHashHex,
        }),
      }
    )
    expect(commitRes.status).toBe(200)
    const committed = (await commitRes.json()) as { published: string[] }
    expect(committed.published.length).toBe(3)

    const liveBeforeHide = await listCurrentOffers(db.readonly, {
      asOf: '2026-12-05',
    })
    const liveRowsForSource = liveBeforeHide.rows.filter(
      (r) => r.storeSourceId === source.storeSourceId
    )
    // 3 accepted offers total: tile1 (2 price bases: shelf + member) + 2 split offers (1 price each)
    expect(new Set(liveRowsForSource.map((r) => r.offerId)).size).toBe(3)
    expect(liveRowsForSource.length).toBe(4)

    // 12. Source visibility kill switch (public -> hidden) hides offers immediately
    const srcBefore = await getStoreSource(db.readonly, source.storeSourceId)
    const hideRes = await app.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/visibility`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          publicVisibility: 'hidden',
          expectedVersion: srcBefore!.version,
        }),
      }
    )
    expect(hideRes.status).toBe(200)
    expect(((await hideRes.json()) as { publicVisibility: string }).publicVisibility).toBe('hidden')

    const liveAfterHide = await listCurrentOffers(db.readonly, {
      asOf: '2026-12-05',
    })
    expect(liveAfterHide.rows.filter((r) => r.storeSourceId === source.storeSourceId).length).toBe(
      0
    )
  })

  test('attach_existing_product w/ alias, category-decision, request_reextract, reject_identity, known-cost preview & 409 version conflicts', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-extra-${newId()}`, { admin: true })
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'public',
    })

    const existingProdId = newId()
    await insertProduct(db.app, {
      id: existingProdId,
      name: 'Indomie Goreng Special 85g',
      brand: 'Indomie',
      normalizedName: 'indomie goreng special',
      normalizedBrand: 'indomie',
      sizeLabel: '85 g',
      sizeValue: 85,
      sizeUnit: 'g',
      packCount: 1,
      packLabel: 'pck',
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })
    await recordCategorySuggestion(db.app, {
      productId: existingProdId,
      suggestedSlug: 'mi-instan-pasta',
      confidence: 0.62, // < 0.80 auto-opens category task
    })

    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `admin-extra-${newId()}`,
      revisionManifest: { source: 'admin-extra', pages: 1 },
      discoveredPages: 1,
      discoveredTiles: 3,
      title: 'Extra Admin Decisions',
      validDuring: { lower: '2026-12-03', upper: '2026-12-10' },
    })

    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(5151),
      mimeType: 'image/webp',
      sourceUrl: 'https://official.example.test/extra-p1.webp',
      attribution: 'Official Promo',
    })

    const rel = await seedReleaseRun(db, newId().slice(0, 8))

    const payload = {
      printedPageValidity: {
        rawText: '3 - 9 Des 2026',
        validFrom: '2026-12-03',
        validUntilInclusive: '2026-12-09',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            name: 'INDOMIE MI GORENG SPC 85GR',
            brand: 'INDOMIE',
            size: { raw: '85g', value: 85, unit: 'g' },
            pack: 'pck',
            form: null,
            variant: 'special',
            priceRoles: [
              { basis: 'shelf', amountIdr: 3200, literalPriceText: '3.200', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
          },
          {
            name: 'UNREADABLE BLURRY TILE',
            brand: null,
            size: null,
            pack: null,
            form: null,
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 9900, literalPriceText: '9.900', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'quarantined',
            expectedReasonCode: 'low_ocr_legibility',
            notes: null,
          },
          {
            name: 'MYSTERY ITEM TO REJECT IDENTITY',
            brand: 'MYSTERY',
            size: { raw: '100g', value: 100, unit: 'g' },
            pack: null,
            form: null,
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 15000, literalPriceText: '15.000', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
          },
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    const ingested = await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(payload),
      providerCall: {
        status: 'succeeded',
        inputTokens: 1000,
        outputTokens: 400,
        latencyMs: 700,
        estimatedCostUsd: 0.2,
        pricingVersion: '2026-12-v1',
      },
    })

    const item1Id = ingested.items[0]!.extractionItemId
    const tile2Id = ingested.items[1]!.sourceTileId
    const item3Id = ingested.items[2]!.extractionItemId

    const queuesRes = await app.request(`${ORIGIN}/api/admin/review/queues?state=open&limit=200`, {
      headers: adminHeaders(admin.token),
    })
    const queuesBody = (await queuesRes.json()) as {
      tasks: Array<{
        id: string
        queue: string
        subjectType: string
        subjectId: string
        version: number
      }>
    }

    const item1IdentTask = queuesBody.tasks.find(
      (t) =>
        t.queue === 'identity' && t.subjectType === 'extraction_item' && t.subjectId === item1Id
    )!
    const tile2ExtTask = queuesBody.tasks.find(
      (t) => t.queue === 'extraction' && t.subjectType === 'source_tile' && t.subjectId === tile2Id
    )!
    const item3IdentTask = queuesBody.tasks.find(
      (t) =>
        t.queue === 'identity' && t.subjectType === 'extraction_item' && t.subjectId === item3Id
    )!
    const prodCatTask = queuesBody.tasks.find(
      (t) => t.queue === 'category' && t.subjectType === 'product' && t.subjectId === existingProdId
    )!

    // 1. Stale version on identity-decision -> 409
    const staleIdent = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${item1IdentTask.id}/identity-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'attach_existing_product',
          expectedVersion: 99,
          productId: existingProdId,
        }),
      }
    )
    expect(staleIdent.status).toBe(409)

    // 2. attach_existing_product w/ alias creation
    const attachRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${item1IdentTask.id}/identity-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'attach_existing_product',
          expectedVersion: item1IdentTask.version,
          productId: existingProdId,
          createAlias: true,
        }),
      }
    )
    expect(attachRes.status).toBe(200)
    expect(((await attachRes.json()) as { offerAccepted: boolean }).offerAccepted).toBe(true)

    const aliases = await db.readonly`
      select normalized_alias from app.product_aliases
      where product_id = ${existingProdId}::uuid and revoked_at is null`
    expect(aliases.length).toBe(1)

    // 3. Category decision: invalid slug -> 400, stale version -> 409, valid set_category -> 200
    const badCat = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${prodCatTask.id}/category-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'set_category',
          expectedVersion: prodCatTask.version,
          categorySlug: 'not-a-real-slug',
        }),
      }
    )
    expect(badCat.status).toBe(400)

    const staleCat = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${prodCatTask.id}/category-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'set_category',
          expectedVersion: 99,
          categorySlug: 'mi-instan-pasta',
        }),
      }
    )
    expect(staleCat.status).toBe(409)

    const okCat = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${prodCatTask.id}/category-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'set_category',
          expectedVersion: prodCatTask.version,
          categorySlug: 'mi-instan-pasta',
        }),
      }
    )
    expect(okCat.status).toBe(200)
    expect((await findProductById(db.readonly, existingProdId))?.categorySlug).toBe(
      'mi-instan-pasta'
    )

    // 4. request_reextract marks blocker
    const reextractRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${tile2ExtTask.id}/extraction-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'request_reextract',
          expectedVersion: tile2ExtTask.version,
          reasonCode: 'blurry_tile',
        }),
      }
    )
    expect(reextractRes.status).toBe(200)
    expect(((await reextractRes.json()) as { disposition: string }).disposition).toBe('blocker')

    // 5. reject_identity
    const rejectIdentRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${item3IdentTask.id}/identity-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'reject_identity',
          expectedVersion: item3IdentTask.version,
          reasonCode: 'cannot_verify_sku',
        }),
      }
    )
    expect(rejectIdentRes.status).toBe(200)

    // 6. Complete revision (stale version -> 409, valid -> 200)
    const staleComplete = await app.request(
      `${ORIGIN}/api/admin/campaigns/revisions/${campaign.revisionId}/complete`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: 99 }),
      }
    )
    expect(staleComplete.status).toBe(409)

    const okComplete = await app.request(
      `${ORIGIN}/api/admin/campaigns/revisions/${campaign.revisionId}/complete`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: 1 }),
      }
    )
    expect(okComplete.status).toBe(200)

    // 7. Known-cost publication preview ($0.20 / 1 offer = $0.20) + 409 stale approve/commit/visibility
    const draftRes = await app.request(`${ORIGIN}/api/admin/publication-batches`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ revisionId: campaign.revisionId }),
    })
    expect(draftRes.status).toBe(201)
    const draft = (await draftRes.json()) as {
      batch: { id: string; version: number; manifestHashHex: string }
      preview: {
        additionsCount: number
        acceptedOfferCount: number
        totalCostUsd: number | null
        costPerAcceptedOfferUsd: number | null
      }
    }
    expect(draft.preview.additionsCount).toBe(1)
    expect(draft.preview.acceptedOfferCount).toBe(1)
    expect(draft.preview.totalCostUsd).toBeCloseTo(0.2, 6)
    expect(draft.preview.costPerAcceptedOfferUsd).toBeCloseTo(0.2, 6)

    const staleApprove = await app.request(
      `${ORIGIN}/api/admin/publication-batches/${draft.batch.id}/approve`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: 99 }),
      }
    )
    expect(staleApprove.status).toBe(409)

    const staleVis = await app.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/visibility`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ publicVisibility: 'hidden', expectedVersion: 99 }),
      }
    )
    expect(staleVis.status).toBe(409)
  })

  test('POST /api/admin/review/tasks/:taskId/reopen restores prior tile disposition, guards non-reextract, stale versions, and complete revisions', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-reopen-${newId()}`, { admin: true })
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'public',
    })
    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `admin-reopen-${newId()}`,
      revisionManifest: { source: 'admin-reopen', pages: 1 },
      discoveredPages: 1,
      discoveredTiles: 2,
      title: 'Reopen Extraction Test',
      validDuring: { lower: '2026-12-03', upper: '2026-12-10' },
    })
    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(7777),
      mimeType: 'image/webp',
      sourceUrl: 'https://official.example.test/reopen-p1.webp',
      attribution: 'Official Promo',
    })
    const rel = await seedReleaseRun(db, newId().slice(0, 8))

    const ocrPayload = {
      printedPageValidity: {
        rawText: '3 - 9 Des 2026',
        validFrom: '2026-12-03',
        validUntilInclusive: '2026-12-09',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            name: 'IKAN FILLET DORI 500G',
            brand: null,
            size: { raw: '500G', value: 500, unit: 'g' },
            pack: 'pck',
            form: null,
            variant: null,
            priceRoles: [
              {
                basis: 'shelf',
                amountIdr: 29900,
                literalPriceText: 'Rp 29.900',
                perUnitBasis: null,
              },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'quarantined',
            expectedReasonCode: 'unit_basis_conflict',
            notes: null,
          },
          {
            name: 'AYAM FILLET 1KG',
            brand: null,
            size: { raw: '1KG', value: 1000, unit: 'g' },
            pack: 'pck',
            form: null,
            variant: null,
            priceRoles: [
              {
                basis: 'shelf',
                amountIdr: 54900,
                literalPriceText: 'Rp 54.900',
                perUnitBasis: null,
              },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'quarantined',
            expectedReasonCode: 'unreadable_price',
            notes: null,
          },
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(ocrPayload),
      providerCall: {
        status: 'succeeded',
        inputTokens: 100,
        outputTokens: 50,
        latencyMs: 500,
        estimatedCostUsd: null,
        pricingVersion: '2026-12-v1',
      },
    })

    const queuesRes = await app.request(
      `${ORIGIN}/api/admin/review/queues?queue=extraction&revisionId=${campaign.revisionId}`,
      { headers: adminHeaders(admin.token) }
    )
    expect(queuesRes.status).toBe(200)
    const queuesBody = (await queuesRes.json()) as {
      tasks: Array<{ id: string; subjectId: string; version: number; summary: { tileNo: number } }>
    }
    const task1 = queuesBody.tasks.find((t) => t.summary.tileNo === 1)!
    const task2 = queuesBody.tasks.find((t) => t.summary.tileNo === 2)!

    // 1. Decide task1 as request_reextract -> marks tile blocker & closes task (version 1 -> 2)
    const reextractRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${task1.id}/extraction-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'request_reextract',
          expectedVersion: task1.version,
          reasonCode: 'reextract_requested',
          notes: 'accidental click',
        }),
      }
    )
    expect(reextractRes.status).toBe(200)

    // 2. Stale expectedVersion returns 409 version_conflict
    const staleReopenRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${task1.id}/reopen`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: 1 }),
      }
    )
    expect(staleReopenRes.status).toBe(409)
    expect(((await staleReopenRes.json()) as { error: string }).error).toBe('version_conflict')

    // 3. Valid reopen restores source_tile.{disposition, reason_code}, clears decision_id/decided_by, reopens task (v3)
    const reopenRes = await app.request(`${ORIGIN}/api/admin/review/tasks/${task1.id}/reopen`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ expectedVersion: 2, notes: 'revert accidental reextract' }),
    })
    expect(reopenRes.status).toBe(200)
    const reopenBody = (await reopenRes.json()) as {
      decisionId: string
      taskId: string
      state: string
      version: number
      restoredDisposition: string | null
      restoredReasonCode: string | null
    }
    expect(reopenBody).toMatchObject({
      taskId: task1.id,
      state: 'open',
      version: 3,
      restoredDisposition: 'quarantined',
      restoredReasonCode: 'unit_basis_conflict',
    })
    expect(reopenBody.decisionId).toBeTruthy()

    const tile1Rows = await db.readonly`
      select disposition::text as disposition, reason_code, decision_id, decided_by
      from app.source_tiles where id = ${task1.subjectId}::uuid`
    expect(tile1Rows[0]).toEqual({
      disposition: 'quarantined',
      reason_code: 'unit_basis_conflict',
      decision_id: null,
      decided_by: null,
    })

    const task1Rows = await db.readonly`
      select state, version from app.review_tasks where id = ${task1.id}::uuid`
    expect(task1Rows[0]).toEqual({ state: 'open', version: 3 })

    const decisionRows = await db.readonly`
      select decision, expected_version from app.review_decisions
      where task_id = ${task1.id}::uuid order by recorded_at asc, id asc`
    expect(decisionRows.map((r) => r.decision)).toEqual(['request_reextract', 'reopen_task'])

    const auditRows = await db.app`
      select action from private.audit_events
      where subject_type = 'source_tile' and subject_id = ${task1.subjectId}::uuid
        and action = 'review.extraction_reopened'`
    expect(auditRows.length).toBe(1)

    // 4. Reopening an already-open task returns 409 version_conflict
    const reopenOpenRes = await app.request(`${ORIGIN}/api/admin/review/tasks/${task1.id}/reopen`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ expectedVersion: 3 }),
    })
    expect(reopenOpenRes.status).toBe(409)

    // 5. Decide task1 as accept_tile -> reopening an accept_tile task returns 400 bad_request
    const acceptRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${task1.id}/extraction-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'accept_tile',
          expectedVersion: 3,
        }),
      }
    )
    expect(acceptRes.status).toBe(200)

    const reopenAcceptedRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${task1.id}/reopen`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: 4 }),
      }
    )
    expect(reopenAcceptedRes.status).toBe(400)
    expect(((await reopenAcceptedRes.json()) as { error: string }).error).toBe('bad_request')

    // 6. Decide task2 as request_reextract, complete revision, then reopen -> 409 conflict
    const reextract2Res = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${task2.id}/extraction-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'request_reextract',
          expectedVersion: task2.version,
        }),
      }
    )
    expect(reextract2Res.status).toBe(200)

    const completeRes = await app.request(
      `${ORIGIN}/api/admin/campaigns/revisions/${campaign.revisionId}/complete`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: 1 }),
      }
    )
    expect(completeRes.status).toBe(200)

    const reopenCompleteRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${task2.id}/reopen`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: 2 }),
      }
    )
    expect(reopenCompleteRes.status).toBe(409)
    expect(((await reopenCompleteRes.json()) as { error: string }).error).toBe('conflict')
  })

  test('GET /api/admin/review/queues?revisionId=<rev> scopes counts & tasks to that revision and lists recent revisions', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-rev-filter-${newId()}`, { admin: true })
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'public',
    })
    const rel = await seedReleaseRun(db, newId().slice(0, 8))

    const campaignA = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `katalog-super-hemat-${newId()}`,
      revisionManifest: { source: 'rev-a', pages: 1 },
      discoveredPages: 1,
      discoveredTiles: 1,
      title: 'Katalog Super Hemat',
    })
    const pageA = await capturePage(db.app, storage, {
      revisionId: campaignA.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(7101),
      mimeType: 'image/webp',
      sourceUrl: 'https://official.example.test/rev-a-p1.webp',
      attribution: 'Official Promo',
    })

    const campaignB = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `promo-koran-${newId()}`,
      revisionManifest: { source: 'rev-b', pages: 2 },
      discoveredPages: 2,
      discoveredTiles: 1,
      title: 'Promo Koran',
    })
    const pageB1 = await capturePage(db.app, storage, {
      revisionId: campaignB.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(7102),
      mimeType: 'image/webp',
      sourceUrl: 'https://official.example.test/rev-b-p1.webp',
      attribution: 'Official Promo',
    })
    await capturePage(db.app, storage, {
      revisionId: campaignB.revisionId,
      pageNo: 2,
      bytes: syntheticEvidenceBytes(7103),
      mimeType: 'image/webp',
      sourceUrl: 'https://official.example.test/rev-b-p2.webp',
      attribution: 'Official Promo',
    })

    const makeOcr = (itemName: string, expectedDisposition: 'accepted' | 'quarantined') => ({
      printedPageValidity: {
        rawText: '10 - 16 Des 2026',
        validFrom: '2026-12-10',
        validUntilInclusive: '2026-12-16',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            name: itemName,
            brand: 'SANIA',
            size: { raw: '2L', value: 2, unit: 'L' },
            pack: 'pch',
            form: 'liquid',
            variant: 'refill',
            priceRoles: [
              { basis: 'shelf', amountIdr: 34900, literalPriceText: '34.900', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition,
            expectedReasonCode:
              expectedDisposition === 'quarantined' ? 'unit_basis_conflict' : null,
            notes: null,
            evidenceBbox: [0.1, 0.1, 0.4, 0.4],
          },
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    })

    await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaignA.revisionId,
      campaignPageId: pageA.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(makeOcr('ITEM REV A QUARANTINED', 'quarantined')),
      providerCall: {
        status: 'succeeded',
        inputTokens: 100,
        outputTokens: 50,
        latencyMs: 300,
        estimatedCostUsd: null,
        pricingVersion: '2026-12-v1',
      },
    })

    await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaignB.revisionId,
      campaignPageId: pageB1.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(makeOcr('ITEM REV B ACCEPTED', 'accepted')),
      providerCall: {
        status: 'succeeded',
        inputTokens: 100,
        outputTokens: 50,
        latencyMs: 300,
        estimatedCostUsd: null,
        pricingVersion: '2026-12-v1',
      },
    })

    const scopedRes = await app.request(
      `${ORIGIN}/api/admin/review/queues?revisionId=${campaignB.revisionId}&limit=200`,
      { headers: adminHeaders(admin.token) }
    )
    expect(scopedRes.status).toBe(200)
    const scopedBody = (await scopedRes.json()) as {
      counts: {
        coverage: number
        extraction: number
        identity: number
        category: number
        publication: number
        totalOpen: number
      }
      tasks: Array<{
        id: string
        queue: string
        summary: { title: string; campaignRevisionId: string | null }
      }>
      revisions: Array<{
        id: string
        campaignId: string
        sourceCampaignRef: string
        title: string
        storeName: string | null
        coverageState: string
        version: number
        pageCount: number
        openTaskCount: number
      }>
    }

    // campaignB only had 1 accepted tile -> 0 extraction tasks, 1 identity task
    expect(scopedBody.counts).toEqual({
      coverage: 0,
      extraction: 0,
      identity: 1,
      category: 0,
      publication: 0,
      totalOpen: 1,
    })
    expect(scopedBody.tasks.length).toBe(1)
    expect(scopedBody.tasks[0]!.queue).toBe('identity')
    expect(scopedBody.tasks[0]!.summary.campaignRevisionId).toBe(campaignB.revisionId)
    expect(scopedBody.tasks[0]!.summary.title).toContain('ITEM REV B ACCEPTED')

    const revAEntry = scopedBody.revisions.find((r) => r.id === campaignA.revisionId)
    const revBEntry = scopedBody.revisions.find((r) => r.id === campaignB.revisionId)
    expect(revAEntry).toMatchObject({
      id: campaignA.revisionId,
      title: 'Katalog Super Hemat',
      pageCount: 1,
      openTaskCount: 2,
    })
    expect(revBEntry).toMatchObject({
      id: campaignB.revisionId,
      title: 'Promo Koran',
      storeSourceId: source.storeSourceId,
      storeSourceVersion: 1,
      pageCount: 2,
      openTaskCount: 1,
    })
  })

  test('POST /api/admin/review/revisions/:revisionId/bulk-accept resolves extraction, identity (create+attach), and category tasks with audit trail and 409 on complete revision', async () => {
    const db = pgDb()
    const bulkTag = newId().slice(0, 8)
    const admin = await signInUser(db, `admin-bulk-${newId()}`, { admin: true })
    const viewer = await signInUser(db, `viewer-bulk-${newId()}`, { admin: false })
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'public',
    })
    const rel = await seedReleaseRun(db, newId().slice(0, 8))

    // Seed an existing approved product (for attach_existing_product >= 0.92) + another approved product with low-confidence category task
    const existingAttachProdId = newId()
    await insertProduct(db.app, {
      id: existingAttachProdId,
      name: `Biskuit Cokelat Kelapa Panggang Klasik ${bulkTag} Pilihan`,
      brand: 'RomaBulk',
      normalizedName: `biskuit cokelat kelapa panggang klasik ${bulkTag} pilihan`,
      normalizedBrand: 'romabulk',
      sizeLabel: '150 g',
      sizeValue: 150,
      sizeUnit: 'g',
      packCount: 1,
      packLabel: 'pck',
      categorySlug: 'snack',
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })

    const uncategorizedProdId = newId()
    await insertProduct(db.app, {
      id: uncategorizedProdId,
      name: `Kecap Manis Bulk ${bulkTag}`,
      brand: 'BangoBulk',
      normalizedName: `kecap manis bulk ${bulkTag}`,
      normalizedBrand: 'bangobulk',
      sizeLabel: '520 ml',
      sizeValue: 520,
      sizeUnit: 'ml',
      packCount: 1,
      packLabel: 'pouch',
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })

    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `bulk-accept-${newId()}`,
      revisionManifest: { source: 'bulk-accept', pages: 1 },
      discoveredPages: 1,
      discoveredTiles: 4, // 3 priced tiles + 1 excluded no-offer tile
      title: 'Promo Koran Bulk Test',
      validDuring: { lower: '2026-12-03', upper: '2026-12-10' },
    })
    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(7201),
      mimeType: 'image/webp',
      sourceUrl: 'https://official.example.test/bulk-p1.webp',
      attribution: 'Official Promo',
    })

    const ocrPayload = {
      printedPageValidity: {
        rawText: '3 - 9 Des 2026',
        validFrom: '2026-12-03',
        validUntilInclusive: '2026-12-09',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            // Tile 1: quarantined extraction -> Pass 1 accepts, Pass 2 creates product w/ photo + category
            name: `SUSU UHT COKELAT BARU ${bulkTag}`,
            brand: 'ULTRA',
            size: { raw: '250ml', value: 250, unit: 'ml' },
            pack: 'kotak',
            form: 'liquid',
            variant: 'cokelat',
            priceRoles: [
              { basis: 'shelf', amountIdr: 6500, literalPriceText: '6.500', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'quarantined',
            expectedReasonCode: 'unit_basis_conflict',
            notes: null,
          },
          {
            // Tile 2: accepted extraction, near-exact match to existingAttachProdId (>= 0.92 & blockingPassed, !exactIdentity) -> Pass 2 attaches
            name: `Biskuit Cokelat Kelapa Panggang Klasik ${bulkTag}`,
            brand: 'RomaBulk',
            size: { raw: '150 g', value: 150, unit: 'g' },
            pack: 'pck',
            form: null,
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 9100, literalPriceText: '9.100', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
          },
          {
            // Tile 3: accepted extraction, attached to uncategorizedProdId -> resolves pending category task in Pass 3
            name: `Kecap Manis Bulk ${bulkTag}`,
            brand: 'BangoBulk',
            size: { raw: '520 ml', value: 520, unit: 'ml' },
            pack: 'pouch',
            form: null,
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 21900, literalPriceText: '21.900', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
          },
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    const ingested = await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(ocrPayload),
      providerCall: {
        status: 'succeeded',
        inputTokens: 120,
        outputTokens: 60,
        latencyMs: 300,
        estimatedCostUsd: null,
        pricingVersion: '2026-12-v1',
      },
    })

    // Seed category + image candidate on Tile 1's extraction item, and low-confidence category task on Tile 3's extraction item
    const item1Id = ingested.items[0]!.extractionItemId
    const item3Id = ingested.items[2]!.extractionItemId
    await recordCategorySuggestion(db.app, {
      extractionItemId: item1Id,
      suggestedSlug: 'susu-uht',
      confidence: 0.91,
    })
    await recordCategorySuggestion(db.app, {
      extractionItemId: item3Id,
      suggestedSlug: 'saus-kecap',
      confidence: 0.62, // < 0.80 opens revision-scoped extraction_item category task
    })
    const imgCand = await ingestProductImageCandidate(db.app, storage, {
      targetType: 'extraction_item',
      extractionItemId: item1Id,
      bytes: makeSyntheticPng(32, 32),
      mimeType: 'image/png',
      source: 'open_food_facts',
      sourceUrl: 'https://off.example.test/susu-uht.png',
      attribution: 'Open Food Facts',
      sourceBrand: 'ULTRA',
      brandMatchStatus: 'matched',
      imageKind: 'exact_packshot',
      width: 32,
      height: 32,
    })

    // Tile 4: quarantined source_tile with NO offer (excluded non-grocery tile) -> Pass 1 rejects
    const excludedTileId = newId()
    await insertSourceTile(db.app, {
      id: excludedTileId,
      revisionId: campaign.revisionId,
      pageId: page.pageId,
      tileNo: 4,
      disposition: 'quarantined',
      reasonCode: 'non_grocery_service',
    })
    await openReviewTask(db.app, {
      queue: 'extraction',
      subjectType: 'source_tile',
      subjectId: excludedTileId,
    })

    // Auth / RBAC / CSRF checks
    const unauthRes = await app.request(
      `${ORIGIN}/api/admin/review/revisions/${campaign.revisionId}/bulk-accept`,
      {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json' },
        body: '{}',
      }
    )
    expect(unauthRes.status).toBe(401)

    const viewerRes = await app.request(
      `${ORIGIN}/api/admin/review/revisions/${campaign.revisionId}/bulk-accept`,
      {
        method: 'POST',
        headers: adminHeaders(viewer.token, true),
        body: '{}',
      }
    )
    expect(viewerRes.status).toBe(403)

    const csrfRes = await app.request(
      `${ORIGIN}/api/admin/review/revisions/${campaign.revisionId}/bulk-accept`,
      {
        method: 'POST',
        headers: {
          cookie: `${ADMIN_SESSION_COOKIE}=${admin.token}`,
          origin: 'https://evil.invalid',
          'content-type': 'application/json',
        },
        body: '{}',
      }
    )
    expect(csrfRes.status).toBe(403)

    // Execute bulk-accept
    const bulkRes = await app.request(
      `${ORIGIN}/api/admin/review/revisions/${campaign.revisionId}/bulk-accept`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: '{}',
      }
    )
    expect(bulkRes.status).toBe(200)
    const bulkBody = (await bulkRes.json()) as {
      revisionId: string
      extractionAccepted: number
      extractionRejected: number
      identityCreated: number
      identityAttached: number
      categoryDecided: number
      skipped: Array<{ taskId: string; queue: string; reason: string }>
      remainingOpen: number
    }
    expect(bulkBody).toEqual({
      revisionId: campaign.revisionId,
      extractionAccepted: 1,
      extractionRejected: 1,
      identityCreated: 1,
      identityAttached: 1,
      categoryDecided: 1,
      skipped: [],
      remainingOpen: 0,
    })

    // Verify created product received photo + category and uncategorizedProd received category
    const item1ProdRows = await db.app`
      select p.id, p.category_slug, p.image_sha256
      from app.offer_versions ov
      join app.products p on p.id = ov.product_id
      where ov.campaign_revision_id = ${campaign.revisionId}::uuid
        and p.normalized_name like '%susu uht cokelat%'`
    expect(item1ProdRows.length).toBe(1)
    expect((item1ProdRows[0] as { category_slug: string | null }).category_slug).toBe('susu-uht')
    expect((item1ProdRows[0] as { image_sha256: Uint8Array | null }).image_sha256).not.toBeNull()
    expect(imgCand.id).toBeDefined()

    const uncatProdAfter = await findProductById(db.readonly, uncategorizedProdId)
    expect(uncatProdAfter?.categorySlug).toBe('saus-kecap')

    // Verify audit_events row written
    const auditRows = await db.app`
      select action, subject_type, subject_id, after
      from private.audit_events
      where action = 'review.revision_bulk_accept'
        and subject_id = ${campaign.revisionId}::uuid`
    expect(auditRows.length).toBe(1)
    expect((auditRows[0] as { subject_type: string }).subject_type).toBe('campaign_revision')

    // Complete revision & verify 409 on complete revision
    const completeRes = await app.request(
      `${ORIGIN}/api/admin/campaigns/revisions/${campaign.revisionId}/complete`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: 1 }),
      }
    )
    expect(completeRes.status).toBe(200)

    const completeBulkRes = await app.request(
      `${ORIGIN}/api/admin/review/revisions/${campaign.revisionId}/bulk-accept`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: '{}',
      }
    )
    expect(completeBulkRes.status).toBe(409)
  })

  test('identity-tab split_tile, sibling split image reuse, Title-Case form, task detail canonicalization, C1-C6 compact-queue, batch-approve partial failure, and PATCH /api/admin/products/:productId (#932)', async () => {
    const db = pgDb()
    const tag = newId().slice(0, 8)
    const admin = await signInUser(db, `admin-932-${newId()}`, { admin: true })
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'public',
    })
    const rel = await seedReleaseRun(db, tag)

    // Seed existing approved product with photo + category for clean attach & PATCH repair
    const attachProdId = newId()
    const attachImgBytes = makeSyntheticPng(40, 40)
    const { sha256Hex: attachImgSha } = await storage.putIfAbsent({
      visibility: 'public',
      bytes: attachImgBytes,
      mimeType: 'image/png',
    })
    await db.app`
      insert into app.evidence_assets (sha256, mime_type, size_bytes, kind, visibility, source_url, first_seen_at, verified_at)
      values (${Buffer.from(attachImgSha, 'hex')}::bytea, 'image/png', ${attachImgBytes.byteLength}::bigint, 'product_image', 'public', ${`https://example.test/attach-${tag}.png`}, now(), now())
      on conflict do nothing`
    await insertProduct(db.app, {
      id: attachProdId,
      name: `KERUPUK UDANG ${tag}`,
      brand: 'FINNA',
      normalizedName: `kerupuk udang ${tag}`,
      normalizedBrand: 'finna',
      sizeLabel: '380 g',
      sizeValue: 380,
      sizeUnit: 'g',
      packCount: 1,
      packLabel: 'Bag',
      categorySlug: 'snack',
      imageSha256Hex: attachImgSha,
      imageKind: 'exact_packshot',
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })

    // Seed another product with an active alias to trigger alias_conflict on batch-approve,
    // plus an attach target product for tile 8
    const conflictProdId = newId()
    await insertProduct(db.app, {
      id: conflictProdId,
      name: `Minyak Conflict ${tag}`,
      brand: 'ConflictBrand',
      normalizedName: `minyak conflict ${tag}`,
      normalizedBrand: 'conflictbrand',
      sizeLabel: '1 L',
      sizeValue: 1000,
      sizeUnit: 'ml',
      packCount: 1,
      packLabel: 'Pouch',
      categorySlug: 'minyak-goreng',
      imageSha256Hex: attachImgSha,
      imageKind: 'exact_packshot',
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })
    const tile8AttachTargetId = newId()
    await insertProduct(db.app, {
      id: tile8AttachTargetId,
      name: `Alias Conflict Item ${tag}`,
      brand: 'ConflictBrand',
      normalizedName: `alias conflict item ${tag}`,
      normalizedBrand: 'conflictbrand',
      sizeLabel: '1 L',
      sizeValue: 1000,
      sizeUnit: 'ml',
      packCount: 1,
      packLabel: 'Pouch',
      categorySlug: 'minyak-goreng',
      imageSha256Hex: attachImgSha,
      imageKind: 'exact_packshot',
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })

    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `compact-932-${newId()}`,
      revisionManifest: { source: 'compact-932', pages: 1 },
      discoveredPages: 1,
      discoveredTiles: 8,
      title: 'Katalog 932 Compact Review',
      validDuring: { lower: '2026-12-03', upper: '2026-12-10' },
    })
    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(7301),
      mimeType: 'image/webp',
      sourceUrl: 'https://official.example.test/932-p1.webp',
      attribution: 'Official Promo',
    })

    const makeTile = (
      name: string,
      brand: string | null,
      size: { raw: string; value: number | null; unit: 'g' | 'ml' | 'L' | 'pcs' } | null,
      pack: string | null,
      form: string | null,
      variant: string | null,
      price: number,
      opts: { expectedDisposition?: 'accepted' | 'quarantined'; reasonCode?: string | null } = {}
    ) => ({
      name,
      brand,
      size,
      pack,
      form,
      variant,
      priceRoles: [
        {
          basis: 'shelf' as const,
          amountIdr: price,
          literalPriceText: String(price),
          perUnitBasis: null,
        },
      ],
      memberPrice: null,
      originalPrice: {
        amountIdr: price + 5000,
        literalPriceText: String(price + 5000),
        referenceBasis: 'printed_original' as const,
      },
      promoConditions: {
        promoLabels: [],
        multiBuy: null,
        paymentOrChannelCondition: null,
        regionalNote: null,
      },
      quantityLimit: null,
      validDates: null,
      expectedDisposition: opts.expectedDisposition ?? ('accepted' as const),
      expectedReasonCode: opts.reasonCode ?? null,
      notes: null,
      evidenceBbox: [0.1, 0.1, 0.4, 0.4] as [number, number, number, number],
    })

    const ocrPayload = {
      printedPageValidity: {
        rawText: '3 - 9 Des 2026',
        validFrom: '2026-12-03',
        validUntilInclusive: '2026-12-09',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          // 1: Clean new product (canonicalized + >=0.80 cat + matched photo) -> IN cleanReady
          makeTile(
            `DETERGEN BUBUK CLEAN ${tag} 800G`,
            'RINSO',
            { raw: '800g', value: 800, unit: 'g' },
            'bag',
            'bubuk',
            null,
            19900
          ),
          // 2: Clean attach existing product (canonicalized re-match >= 0.92 to attachProdId) -> IN cleanReady
          makeTile(
            `FINNA KRP UDANG SPESIAL ${tag} 380G`,
            'FINNA',
            { raw: '380g', value: 380, unit: 'g' },
            'bag',
            null,
            null,
            22900
          ),
          // 3: Missing photo / only mismatch photo (OD3=A) -> EXCLUDED from cleanReady
          makeTile(
            `PRODUK TANPA FOTO ${tag} 200ML`,
            'ABC',
            { raw: '200ml', value: 200, unit: 'ml' },
            'btl',
            null,
            null,
            9900
          ),
          // 4: Low-confidence category (< 0.80) -> EXCLUDED from cleanReady
          makeTile(
            `KATEGORI RENDAH ${tag} 150G`,
            'XYZ',
            { raw: '150g', value: 150, unit: 'g' },
            'bag',
            null,
            null,
            12500
          ),
          // 5: Uncanonicalized item -> EXCLUDED from cleanReady
          makeTile(
            `BELUM KANONIK ${tag} 500G`,
            'QRS',
            { raw: '500g', value: 500, unit: 'g' },
            'bag',
            null,
            null,
            15000
          ),
          // 6: Multi-size bundle -> split from identity tab!
          makeTile(
            `MAMY POKO PANTS ${tag} L52 XL46`,
            'MAMYPOKO',
            null,
            'bag',
            'celana',
            null,
            129900
          ),
          // 7: Will become stale version before batch-approve -> partial failure 'version_conflict'
          makeTile(
            `STALE VERSION ITEM ${tag} 250ML`,
            'ULTRA',
            { raw: '250ml', value: 250, unit: 'ml' },
            'tpk',
            null,
            null,
            6900
          ),
          // 8: Will have alias conflict on batch-approve -> partial failure 'alias_conflict'
          makeTile(
            `ALIAS CONFLICT ITEM ${tag} 1L`,
            'CONFLICT',
            { raw: '1L', value: 1, unit: 'L' },
            'pch',
            null,
            null,
            18900
          ),
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    const ingestRes = await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(ocrPayload),
      providerCall: {
        status: 'succeeded',
        inputTokens: 1000,
        outputTokens: 500,
        latencyMs: 500,
        estimatedCostUsd: 0.005,
        pricingVersion: '2026-12-10',
      },
    })
    const itemByTile = (tileNo: number) =>
      ingestRes.items.find((i) => i.tileNo === tileNo)!.extractionItemId

    // Canonicalize tiles 1, 2, 3, 4, 6, 7, 8 (leaving tile 5 uncanonicalized!)
    await recordCanonicalizationsIdempotent(db.app, {
      idempotencyKey: `admin-canon-${tag}`,
      route: '/internal/v1/extraction-items/canonicalizations',
      requestBody: { tag },
      runId: rel.runId,
      revisionId: campaign.revisionId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      providerCall: {
        status: 'succeeded',
        inputTokens: 1200,
        outputTokens: 400,
        latencyMs: 600,
        estimatedCostUsd: 0.005,
        pricingVersion: '2026-12-10',
      },
      items: [
        {
          extractionItemId: itemByTile(1),
          brand: 'Rinso',
          name: `Detergen Bubuk Clean ${tag}`,
          variant: null,
          sizeValue: 800,
          sizeUnit: 'g',
          packCount: 1,
          sizeLabel: '800 g',
          packLabel: 'Bag',
          form: 'Bubuk',
          isMultiSizeBundle: false,
          suggestedSplitSkus: [],
          notes: null,
        },
        {
          extractionItemId: itemByTile(2),
          brand: 'Finna',
          name: `Kerupuk Udang ${tag}`,
          variant: null,
          sizeValue: 380,
          sizeUnit: 'g',
          packCount: 1,
          sizeLabel: '380 g',
          packLabel: 'Bag',
          form: null,
          isMultiSizeBundle: false,
          suggestedSplitSkus: [],
          notes: null,
        },
        {
          extractionItemId: itemByTile(3),
          brand: 'ABC',
          name: `Produk Tanpa Foto ${tag}`,
          variant: null,
          sizeValue: 200,
          sizeUnit: 'ml',
          packCount: 1,
          sizeLabel: '200 ml',
          packLabel: 'Botol',
          form: null,
          isMultiSizeBundle: false,
          suggestedSplitSkus: [],
          notes: null,
        },
        {
          extractionItemId: itemByTile(4),
          brand: 'XYZ',
          name: `Kategori Rendah ${tag}`,
          variant: null,
          sizeValue: 150,
          sizeUnit: 'g',
          packCount: 1,
          sizeLabel: '150 g',
          packLabel: 'Bag',
          form: null,
          isMultiSizeBundle: false,
          suggestedSplitSkus: [],
          notes: null,
        },
        {
          extractionItemId: itemByTile(6),
          brand: 'MamyPoko',
          name: `Pants Boy & Girl ${tag}`,
          variant: 'L / XL',
          sizeValue: null,
          sizeUnit: null,
          packCount: 1,
          sizeLabel: null,
          packLabel: 'Bag',
          form: 'Celana',
          isMultiSizeBundle: true,
          suggestedSplitSkus: [
            {
              brand: 'MamyPoko',
              name: `Pants Boy & Girl ${tag}`,
              variant: 'L',
              sizeValue: 52,
              sizeUnit: 'pcs',
              packCount: 1,
              packLabel: 'Bag',
              form: 'Celana',
              shelfPriceIdr: 129900,
              memberPriceIdr: null,
            },
            {
              brand: 'MamyPoko',
              name: `Pants Boy & Girl ${tag}`,
              variant: 'XL',
              sizeValue: 46,
              sizeUnit: 'pcs',
              packCount: 1,
              packLabel: 'Bag',
              form: 'Celana',
              shelfPriceIdr: 129900,
              memberPriceIdr: null,
            },
          ],
          notes: 'missing_counts_verify_brochure',
        },
        {
          extractionItemId: itemByTile(7),
          brand: 'Ultra Milk',
          name: `Stale Version Item ${tag}`,
          variant: null,
          sizeValue: 250,
          sizeUnit: 'ml',
          packCount: 1,
          sizeLabel: '250 ml',
          packLabel: 'Tepak',
          form: null,
          isMultiSizeBundle: false,
          suggestedSplitSkus: [],
          notes: null,
        },
        {
          extractionItemId: itemByTile(8),
          brand: 'ConflictBrand',
          name: `Alias Conflict Item ${tag}`,
          variant: null,
          sizeValue: 1000,
          sizeUnit: 'ml',
          packCount: 1,
          sizeLabel: '1 L',
          packLabel: 'Pouch',
          form: null,
          isMultiSizeBundle: false,
          suggestedSplitSkus: [],
          notes: null,
        },
      ],
    })

    // Seed category suggestions (tile 1 multimodal >= 0.80, tile 3 >= 0.80, tile 4 < 0.80, tile 5 >= 0.80, tile 6 >= 0.80, tile 7 >= 0.80, tile 8 >= 0.80)
    await recordCategorySuggestion(db.app, {
      extractionItemId: itemByTile(1),
      suggestedSlug: 'cuci-baju',
      confidence: 0.93,
      inputModality: 'text_and_crop',
    })
    await recordCategorySuggestion(db.app, {
      extractionItemId: itemByTile(3),
      suggestedSlug: 'saus-kecap',
      confidence: 0.88,
    })
    await recordCategorySuggestion(db.app, {
      extractionItemId: itemByTile(4),
      suggestedSlug: 'snack',
      confidence: 0.61,
    })
    await recordCategorySuggestion(db.app, {
      extractionItemId: itemByTile(5),
      suggestedSlug: 'snack',
      confidence: 0.9,
    })
    await recordCategorySuggestion(db.app, {
      extractionItemId: itemByTile(6),
      suggestedSlug: 'popok-perlengkapan-bayi',
      confidence: 0.95,
    })
    await recordCategorySuggestion(db.app, {
      extractionItemId: itemByTile(7),
      suggestedSlug: 'susu-uht',
      confidence: 0.92,
    })
    await recordCategorySuggestion(db.app, {
      extractionItemId: itemByTile(8),
      suggestedSlug: 'minyak-goreng',
      confidence: 0.91,
    })

    // Seed verified photos for tiles 1, 5, 6, 7, 8; mismatch-only photo for tile 3
    const seedPhoto = async (tileNo: number, brandMatchStatus: 'matched' | 'mismatch') =>
      ingestProductImageCandidate(db.app, storage, {
        targetType: 'extraction_item',
        extractionItemId: itemByTile(tileNo),
        bytes: makeSyntheticPng(32 + tileNo, 32 + tileNo),
        mimeType: 'image/png',
        source: 'open_food_facts',
        sourceUrl: `https://off.example.test/${tag}-${tileNo}.png`,
        attribution: 'Open Food Facts',
        sourceBrand: 'Brand',
        brandMatchStatus,
        imageKind: brandMatchStatus === 'matched' ? 'exact_packshot' : 'illustrative_placeholder',
        width: 32 + tileNo,
        height: 32 + tileNo,
      })

    const tile1Img = await seedPhoto(1, 'matched')
    await seedPhoto(3, 'mismatch')
    await seedPhoto(5, 'matched')
    const tile6Img = await seedPhoto(6, 'matched')
    await seedPhoto(7, 'matched')
    await seedPhoto(8, 'matched')

    // Fetch identity tasks for tiles 1..8
    const queuesRes = await app.request(
      `${ORIGIN}/api/admin/review/queues?revisionId=${campaign.revisionId}&queue=identity&limit=50`,
      { headers: adminHeaders(admin.token) }
    )
    expect(queuesRes.status).toBe(200)
    const queuesBody = (await queuesRes.json()) as {
      tasks: Array<{ id: string; subjectId: string; version: number }>
    }
    const taskForTile = (tileNo: number) =>
      queuesBody.tasks.find((t) => t.subjectId === itemByTile(tileNo))!

    // 1. Verify GET /api/admin/review/tasks/:taskId exposes canonicalization, inputModality, and canonicalized candidates
    const tile1DetailRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${taskForTile(1).id}`,
      { headers: adminHeaders(admin.token) }
    )
    expect(tile1DetailRes.status).toBe(200)
    const tile1Detail = (await tile1DetailRes.json()) as {
      canonicalization: {
        brand: string
        name: string
        form: string
        isMultiSizeBundle: boolean
      } | null
      categorySuggestion: { inputModality: string } | null
    }
    expect(tile1Detail.canonicalization).toMatchObject({
      brand: 'Rinso',
      name: `Detergen Bubuk Clean ${tag}`,
      form: 'Bubuk',
      isMultiSizeBundle: false,
    })
    expect(tile1Detail.categorySuggestion?.inputModality).toBe('text_and_crop')

    const tile2DetailRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${taskForTile(2).id}`,
      { headers: adminHeaders(admin.token) }
    )
    const tile2Detail = (await tile2DetailRes.json()) as {
      identityCandidates: Array<{ productId: string; trgmSimilarity: number }>
    }
    expect(tile2Detail.identityCandidates[0]?.productId).toBe(attachProdId)
    expect(tile2Detail.identityCandidates[0]?.trgmSimilarity).toBeGreaterThanOrEqual(0.92)

    // 2. Verify GET compact-queue C1-C6 filtering BEFORE splitting tile 6
    const compact1Res = await app.request(
      `${ORIGIN}/api/admin/review/revisions/${campaign.revisionId}/compact-queue`,
      { headers: adminHeaders(admin.token) }
    )
    expect(compact1Res.status).toBe(200)
    const compact1 = (await compact1Res.json()) as {
      cleanReady: Array<{
        taskId: string
        recommendedAction: string
        canonical: { brand: string | null; name: string; form: string | null }
      }>
      needsAttentionCount: number
      counts: { totalOpen: number }
    }
    // Only tiles 1 (new), 2 (attach), 7 (new), 8 (new) pass C1-C6! Tiles 3, 4, 5, 6 fail C5/C4/C2!
    const cleanIds1 = new Set(compact1.cleanReady.map((r) => r.taskId))
    expect(cleanIds1.has(taskForTile(1).id)).toBe(true)
    expect(cleanIds1.has(taskForTile(2).id)).toBe(true)
    expect(cleanIds1.has(taskForTile(7).id)).toBe(true)
    expect(cleanIds1.has(taskForTile(8).id)).toBe(true)
    expect(cleanIds1.has(taskForTile(3).id)).toBe(false) // OD3=A: mismatch photo
    expect(cleanIds1.has(taskForTile(4).id)).toBe(false) // C4: low-confidence category
    expect(cleanIds1.has(taskForTile(5).id)).toBe(false) // C2: not canonicalized
    expect(cleanIds1.has(taskForTile(6).id)).toBe(false) // C2: multi-size bundle
    expect(compact1.cleanReady.find((r) => r.taskId === taskForTile(2).id)?.recommendedAction).toBe(
      'attach_existing_product'
    )
    expect(compact1.needsAttentionCount).toBe(compact1.counts.totalOpen - 4)

    // 3. Trigger split_tile from the IDENTITY tab (tile 6), verify findSplitLineMetadata + sibling split image reuse + Title-Case form!
    const tile6IdentTask = taskForTile(6)
    const splitFromIdentityRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${tile6IdentTask.id}/identity-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'split_tile',
          expectedVersion: tile6IdentTask.version,
          lines: [
            {
              name: `Pants Boy & Girl ${tag}`,
              brand: 'MamyPoko',
              sizeValue: 52,
              sizeUnit: 'pcs',
              packCount: 1,
              packLabel: 'Bag',
              form: 'Celana',
              variant: 'L',
              prices: [{ basis: 'shelf', amountIdr: 129900 }],
            },
            {
              name: `Pants Boy & Girl ${tag}`,
              brand: 'MamyPoko',
              sizeValue: 46,
              sizeUnit: 'pcs',
              packCount: 1,
              packLabel: 'Bag',
              form: 'Celana',
              variant: 'XL',
              prices: [{ basis: 'shelf', amountIdr: 129900 }],
            },
          ],
        }),
      }
    )
    expect(splitFromIdentityRes.status).toBe(200)
    const splitBody = (await splitFromIdentityRes.json()) as {
      createdOffers: Array<{ offerVersionId: string; identityTaskId: string; sourceLine: number }>
    }
    expect(splitBody.createdOffers).toHaveLength(2)

    // Both split tasks resolve splitLineItem cleanly and reuse tile6Img without ImageCandidateAlreadyDecidedError!
    const splitCreatedProductIds: string[] = []
    for (let i = 0; i < splitBody.createdOffers.length; i++) {
      const child = splitBody.createdOffers[i]!
      const childDetailRes = await app.request(
        `${ORIGIN}/api/admin/review/tasks/${child.identityTaskId}`,
        { headers: adminHeaders(admin.token) }
      )
      expect(childDetailRes.status).toBe(200)
      const childDetail = (await childDetailRes.json()) as {
        splitLineItem: { name: string; form: string | null; variant: string | null } | null
        imageCandidates: Array<{ id: string; status: string }>
        categorySuggestion: { suggestedSlug: string } | null
      }
      expect(childDetail.splitLineItem?.form).toBe('Celana')
      expect(childDetail.splitLineItem?.variant).toBe(i === 0 ? 'L' : 'XL')
      expect(
        childDetail.imageCandidates.some((c) => c.id === tile6Img.id && c.status === 'pending')
      ).toBe(true)

      const decideChildRes = await app.request(
        `${ORIGIN}/api/admin/review/tasks/${child.identityTaskId}/identity-decision`,
        {
          method: 'POST',
          headers: adminHeaders(admin.token, true),
          body: JSON.stringify({
            decision: 'create_and_approve_product',
            expectedVersion: 1,
            product: {
              name: `Pants Boy & Girl ${tag}`,
              brand: 'MamyPoko',
              sizeValue: i === 0 ? 52 : 46,
              sizeUnit: 'pcs',
              packCount: 1,
              packLabel: 'Bag',
              form: 'Celana',
              variant: i === 0 ? 'L' : 'XL',
            },
            selectedImageCandidateId: tile6Img.id,
            categoryDecision: { action: 'accept_suggested' },
            createAlias: true,
          }),
        }
      )
      expect(decideChildRes.status).toBe(200)
      const childOut = (await decideChildRes.json()) as {
        productId: string
        offerAccepted: boolean
      }
      expect(childOut.offerAccepted).toBe(true)
      splitCreatedProductIds.push(childOut.productId)

      const prod = await findProductById(db.readonly, childOut.productId)
      expect(prod?.form).toBe('Celana')
      expect(prod?.variant).toBe(i === 0 ? 'L' : 'XL')
      expect(prod?.sizeLabel).toBe(i === 0 ? '52 pcs' : '46 pcs')
      expect(prod?.categorySlug).toBe('popok-perlengkapan-bayi')
      expect(prod?.imageSha256Hex).toBe(tile6Img.sha256Hex)
    }

    // Verify parent extraction_item image candidate remained pending while both products got product-scoped selected rows
    const [parentCandRows, childCandRows] = await Promise.all([
      db.readonly`select status from app.product_image_candidates where id = ${tile6Img.id}::uuid`,
      db.readonly`select product_id, target_type, status from app.product_image_candidates where product_id = any(${splitCreatedProductIds}::uuid[])`,
    ])
    expect((parentCandRows[0] as { status: string }).status).toBe('pending')
    expect(childCandRows).toHaveLength(2)
    expect(
      childCandRows.every(
        (r) =>
          (r as { target_type: string; status: string }).target_type === 'product' &&
          (r as { status: string }).status === 'selected'
      )
    ).toBe(true)

    // 4. Test POST batch-approve with partial failures:
    // - tile 1: clean create_and_approve_product
    // - tile 2: clean attach_existing_product
    // - tile 7: stale expectedVersion (999) -> version_conflict
    // - tile 3: fails C5 (OD3=A) -> not_clean_ready
    // - tile 8: concurrent active alias on conflictProdId -> alias_conflict
    await db.app`
      insert into app.product_aliases (
        id, product_id, retailer_id, raw_alias, normalized_alias,
        size_value, size_unit, pack_count, approved_by
      ) values (
        ${newId()}::uuid,
        ${conflictProdId}::uuid,
        ${source.retailerId}::uuid,
        ${`ALIAS CONFLICT ITEM ${tag} 1L`},
        ${`alias conflict item ${tag}`},
        1000,
        'ml',
        1,
        ${admin.userId}::uuid
      )`
    const batchRes = await app.request(
      `${ORIGIN}/api/admin/review/revisions/${campaign.revisionId}/batch-approve`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          items: [
            {
              taskId: taskForTile(1).id,
              expectedVersion: taskForTile(1).version,
              selectedImageCandidateId: tile1Img.id,
              categorySlug: 'cuci-baju',
            },
            {
              taskId: taskForTile(2).id,
              expectedVersion: taskForTile(2).version,
            },
            {
              taskId: taskForTile(7).id,
              expectedVersion: 999,
            },
            {
              taskId: taskForTile(3).id,
              expectedVersion: taskForTile(3).version,
            },
            {
              taskId: taskForTile(8).id,
              expectedVersion: taskForTile(8).version,
            },
          ],
        }),
      }
    )
    expect(batchRes.status).toBe(200)
    const batchBody = (await batchRes.json()) as {
      approved: Array<{ taskId: string; productId: string; action: string; offerAccepted: boolean }>
      failed: Array<{ taskId: string; code: string; message: string }>
      remainingCleanReady: number
    }
    expect(batchBody.approved).toHaveLength(2)
    expect(batchBody.approved[0]).toMatchObject({
      taskId: taskForTile(1).id,
      action: 'created',
      offerAccepted: true,
    })
    expect(batchBody.approved[1]).toMatchObject({
      taskId: taskForTile(2).id,
      productId: attachProdId,
      action: 'attached',
      offerAccepted: true,
    })
    expect(batchBody.failed).toMatchObject([
      { taskId: taskForTile(7).id, code: 'version_conflict' },
      { taskId: taskForTile(3).id, code: 'not_clean_ready' },
      { taskId: taskForTile(8).id, code: 'alias_conflict' },
    ])

    const tile1CreatedProd = await findProductById(db.readonly, batchBody.approved[0]!.productId)
    expect(tile1CreatedProd?.form).toBe('Bubuk')
    expect(tile1CreatedProd?.categorySlug).toBe('cuci-baju')

    const batchAuditRows = await db.app`
      select action, after from private.audit_events
      where action = 'review.batch_approve_selected' and subject_id = ${campaign.revisionId}::uuid`
    expect(batchAuditRows).toHaveLength(1)

    // 5. Test PATCH /api/admin/products/:productId (OD1=A)
    const prodBefore = await findProductById(db.readonly, attachProdId)
    // Stale expectedVersion -> 409
    const stalePatchRes = await app.request(`${ORIGIN}/api/admin/products/${attachProdId}`, {
      method: 'PATCH',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({
        expectedVersion: prodBefore!.version + 5,
        name: 'Updated',
      }),
    })
    expect(stalePatchRes.status).toBe(409)

    // Mismatched sizeValue/sizeUnit -> 400
    const badSizePatchRes = await app.request(`${ORIGIN}/api/admin/products/${attachProdId}`, {
      method: 'PATCH',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({
        expectedVersion: prodBefore!.version,
        sizeUnit: null,
      }),
    })
    expect(badSizePatchRes.status).toBe(400)

    // Valid repair -> 200, derives sizeLabel, bumps version, preserves approvedBy, records product.recanonicalized audit event
    const patchRes = await app.request(`${ORIGIN}/api/admin/products/${attachProdId}`, {
      method: 'PATCH',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({
        expectedVersion: prodBefore!.version,
        brand: 'Finna',
        name: `Kerupuk Udang Spesial ${tag}`,
        sizeValue: 1500,
        sizeUnit: 'g',
        packCount: 1,
        packLabel: 'Bag',
        form: 'Kering',
        variant: 'Original',
      }),
    })
    expect(patchRes.status).toBe(200)
    const patchBody = (await patchRes.json()) as {
      product: {
        brand: string | null
        name: string
        sizeLabel: string | null
        form: string | null
        variant: string | null
        approvedBy: string | null
        version: number
      }
    }
    expect(patchBody.product).toMatchObject({
      brand: 'Finna',
      name: `Kerupuk Udang Spesial ${tag}`,
      sizeLabel: '1.5 kg',
      form: 'Kering',
      variant: 'Original',
      approvedBy: admin.userId,
      version: prodBefore!.version + 1,
    })

    const patchAuditRows = await db.app`
      select action from private.audit_events
      where action = 'product.recanonicalized' and subject_id = ${attachProdId}::uuid`
    expect(patchAuditRows).toHaveLength(1)
  })

  test('auto-publish backfills validity, auto-splits safe bundles, enforces hard safety floor, publishes atomically, and supports live edit/hide & report triage', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-autopub-${newId()}`, { admin: true })
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'hidden',
    })
    const rel = await seedReleaseRun(db, newId().slice(0, 8))
    const tag = newId().slice(0, 6)

    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `autopub-af3-${tag}`,
      revisionManifest: { source: 'autopub', pages: 1, tiles: 4 },
      discoveredPages: 1,
      discoveredTiles: 4,
      title: `Katalog AutoPub ${tag}`,
      validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
    })
    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9901),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/autopub-page-1',
      attribution: 'Flyer',
    })

    // Tile 1: clean accepted tile with PWP promo (no false member_basis_unverified)
    // Tile 2: clean tile with validDates null (should inherit campaign_revisions.valid_during)
    // Tile 3: hard safety blocker (harga_mulai_unresolved_variant)
    // Tile 4: multi-size bundle (canonicalized later with safe explicit prices + missing_counts note? no, safe!)
    const ocrPayload = {
      printedPageValidity: null,
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            name: `Minyak Goreng PWP ${tag}`,
            brand: 'Sania',
            size: { raw: '2L', value: 2, unit: 'L' },
            pack: 'Pouch',
            form: null,
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 32900, literalPriceText: '32.900', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: ['Tebus Murah'],
              multiBuy: null,
              paymentOrChannelCondition: 'Minimal belanja Rp 120.000 di aplikasi My Super Indo',
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: {
              validFrom: '2026-12-01',
              validUntilInclusive: '2026-12-19',
              literalText: '1-19 Des 2026',
              source: 'page_header',
            },
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
          },
          {
            name: `Gula Pasir ${tag}`,
            brand: 'Gulaku',
            size: { raw: '1kg', value: 1, unit: 'kg' },
            pack: 'Pack',
            form: null,
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 17500, literalPriceText: '17.500', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
          },
          {
            name: `Produk Harga Mulai ${tag}`,
            brand: 'BrandX',
            size: null,
            pack: null,
            form: null,
            variant: null,
            priceRoles: [
              {
                basis: 'shelf',
                amountIdr: 15000,
                literalPriceText: 'Harga mulai 15.000',
                perUnitBasis: null,
              },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'quarantined',
            expectedReasonCode: 'harga_mulai_unresolved_variant',
            notes: null,
          },
          {
            name: `Sabun Cair ${tag} 400ml / 800ml`,
            brand: 'Lifebuoy',
            size: null,
            pack: 'Pouch',
            form: 'Cair',
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 22900, literalPriceText: '22.900', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
          },
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    const ingested = await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(ocrPayload),
      providerCall: {
        status: 'succeeded',
        inputTokens: 100,
        outputTokens: 50,
        latencyMs: 500,
        estimatedCostUsd: null,
        pricingVersion: '2026-12-v1',
      },
    })

    // Tile 1 (PWP) should be accepted with zero member_basis_unverified warning!
    const t1 = ingested.items.find((i) => i.tileNo === 1)!
    expect(t1.disposition).toBe('accepted')
    expect(t1.warnings).not.toContain('member_basis_unverified')
    // Tile 2 inherited campaign_revisions.valid_during automatically!
    const t2 = ingested.items.find((i) => i.tileNo === 2)!
    expect(t2.disposition).toBe('accepted')
    // Tile 3 quarantined with harga_mulai_unresolved_variant
    const t3 = ingested.items.find((i) => i.tileNo === 3)!
    expect(t3.disposition).toBe('quarantined')
    expect(t3.reasonCode).toBe('harga_mulai_unresolved_variant')

    const t4 = ingested.items.find((i) => i.tileNo === 4)!
    // Simulate AF3 revision where an offer_version is still missing valid_during
    await db.app`
      update app.offer_versions
      set valid_during = null
      where id = ${t2.offerVersionId}::uuid`
    // And an already-stored safe multi-size canonicalization row exists on tile 4
    const canonProviderCallId = newId()
    await db.app`
      insert into app.provider_calls (
        id, run_id, capability, model_release_id, status, input_tokens, output_tokens, thinking_tokens, cached_input_tokens, latency_ms, pricing_version
      ) values (
        ${canonProviderCallId}::uuid, ${rel.runId}::uuid, 'canonicalize_sku', ${rel.modelRelease.id}::uuid, 'succeeded', 10, 10, 0, 0, 10, '2026-12-v1'
      )`
    await db.app`
      insert into app.extraction_item_canonicalizations (
        id, extraction_item_id, provider_call_id, prompt_version_id,
        canonical_brand, canonical_name, size_value, size_unit, pack_count,
        is_multi_size_bundle, suggested_split_skus, notes
      ) values (
        ${newId()}::uuid, ${t4.extractionItemId}::uuid, ${canonProviderCallId}::uuid, ${rel.promptVersion.id}::uuid,
        'Lifebuoy', ${'Sabun Cair ' + tag}, null, null, 1,
        true, ${db.app.json([
          {
            brand: 'Lifebuoy',
            name: `Sabun Cair ${tag}`,
            variant: 'Total 10',
            sizeValue: 400,
            sizeUnit: 'ml',
            packCount: 1,
            packLabel: 'Pouch',
            form: 'Cair',
            shelfPriceIdr: 22900,
            memberPriceIdr: null,
          },
          {
            brand: 'Lifebuoy',
            name: `Sabun Cair ${tag}`,
            variant: 'Total 10',
            sizeValue: 800,
            sizeUnit: 'ml',
            packCount: 1,
            packLabel: 'Pouch',
            form: 'Cair',
            shelfPriceIdr: 41900,
            memberPriceIdr: null,
          },
        ])}::jsonb, null
      )`

    // Add a category suggestion on tile 1 so auto-publish accepts it
    await recordCategorySuggestion(db.app, {
      extractionItemId: t1.extractionItemId,
      taxonomyVersion: 'v0.4',
      suggestedSlug: 'minyak-goreng',
      confidence: 0.91,
    })

    // Add mismatch image (must be skipped) and matched image (must be selected) on tile 1
    await ingestProductImageCandidate(db.app, storage, {
      targetType: 'extraction_item',
      extractionItemId: t1.extractionItemId,
      bytes: makeSyntheticWebp(400, 400),
      mimeType: 'image/webp',
      width: 400,
      height: 400,
      source: 'open_food_facts',
      sourceUrl: 'https://example.test/bad-img.webp',
      attribution: 'Bad',
      sourceBrand: 'Other',
      brandMatchStatus: 'mismatch',
      imageKind: 'illustrative_placeholder',
    })
    const goodCand = await ingestProductImageCandidate(db.app, storage, {
      targetType: 'extraction_item',
      extractionItemId: t1.extractionItemId,
      bytes: makeSyntheticWebp(500, 500),
      mimeType: 'image/webp',
      width: 500,
      height: 500,
      source: 'open_food_facts',
      sourceUrl: 'https://example.test/good-img.webp',
      attribution: 'Good',
      sourceBrand: 'Sania',
      brandMatchStatus: 'matched',
      imageKind: 'exact_packshot',
    })

    // Calling auto-publish while store source is hidden returns 409 precondition error
    const hiddenRes = await app.request(
      `${ORIGIN}/api/admin/review/revisions/${campaign.revisionId}/auto-publish`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ maxTasks: 100 }),
      }
    )
    expect(hiddenRes.status).toBe(409)
    const hiddenErr = (await hiddenRes.json()) as { message?: string }
    expect(hiddenErr.message).toContain('hidden')

    // Make store source public
    const srcState = await getStoreSource(db.readonly, source.storeSourceId)
    const visRes = await app.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/visibility`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          publicVisibility: 'public',
          expectedVersion: srcState!.version,
        }),
      }
    )
    expect(visRes.status).toBe(200)

    // Now auto-publish succeeds (idempotent replay check follows!)
    const autoPubRes = await app.request(
      `${ORIGIN}/api/admin/review/revisions/${campaign.revisionId}/auto-publish`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ maxTasks: 100 }),
      }
    )
    expect(autoPubRes.status).toBe(200)
    const autoPubBody = (await autoPubRes.json()) as {
      publishedCount: number
      autoSplitCount: number
      validityBackfilledCount: number
      heldCount: number
      remainingCount: number
      batchId: string | null
      revisionCompleted: boolean
    }
    expect(autoPubBody.revisionCompleted).toBe(true)
    expect(autoPubBody.remainingCount).toBe(0)
    expect(autoPubBody.autoSplitCount).toBe(1) // tile 4 auto-split into 2 SKUs
    expect(autoPubBody.validityBackfilledCount).toBeGreaterThanOrEqual(1) // tile 2 backfilled
    expect(autoPubBody.publishedCount).toBe(4) // tile 1 + tile 2 + 2 split children from tile 4
    expect(autoPubBody.heldCount).toBeGreaterThanOrEqual(1) // tile 3 held with harga_mulai_unresolved_variant
    expect(autoPubBody.batchId).toBeTruthy()

    // Verify tile 1 picked the matched image (not mismatch) and category minyak-goreng
    const [t1Ov] = await db.readonly`
      select ov.product_id, ov.pwp_min_spend_idr, p.category_slug, encode(p.image_sha256, 'hex') as img_hex
      from app.offer_versions ov
      join app.products p on p.id = ov.product_id
      where ov.id = ${t1.offerVersionId}::uuid`
    expect((t1Ov as { pwp_min_spend_idr: string }).pwp_min_spend_idr).toBe('120000')
    expect((t1Ov as { category_slug: string }).category_slug).toBe('minyak-goreng')
    expect((t1Ov as { img_hex: string }).img_hex).toBe(goodCand.sha256Hex)

    // Verify tile 3 was rejected with harga_mulai_unresolved_variant preserved
    const [t3Tile] = await db.readonly`
      select disposition::text as disposition, reason_code
      from app.source_tiles where id = ${t3.sourceTileId}::uuid`
    expect(t3Tile).toEqual({
      disposition: 'rejected',
      reason_code: 'harga_mulai_unresolved_variant',
    })

    // Idempotent second call -> publishedCount: 0, remainingCount: 0, revisionCompleted: true
    const replayRes = await app.request(
      `${ORIGIN}/api/admin/review/revisions/${campaign.revisionId}/auto-publish`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({}),
      }
    )
    expect(replayRes.status).toBe(200)
    const replayBody = (await replayRes.json()) as {
      publishedCount: number
      remainingCount: number
      batchId: string | null
      revisionCompleted: boolean
    }
    expect(replayBody).toMatchObject({
      publishedCount: 0,
      remainingCount: 0,
      batchId: null,
      revisionCompleted: true,
    })

    // Insert an open report on tile 1's offer and test live list + report triage
    const reportId = newId()
    await db.app`
      insert into app.offer_issue_reports (id, offer_id, offer_version_id, reason, notes, reporter_ip_hash)
      values (${reportId}::uuid, ${t1.offerId}::uuid, ${t1.offerVersionId}::uuid, 'wrong_price', 'Check price', 'abcd')`

    const liveRes = await app.request(
      `${ORIGIN}/api/admin/offers/live?q=${encodeURIComponent(tag)}&hasOpenReports=true`,
      { headers: adminHeaders(admin.token) }
    )
    expect(liveRes.status).toBe(200)
    const liveBody = (await liveRes.json()) as {
      items: Array<{ offerId: string; pwpMinSpendIdr: number | null; openReportCount: number }>
      total: number
    }
    expect(liveBody.total).toBe(1)
    expect(liveBody.items[0]).toMatchObject({
      offerId: t1.offerId,
      pwpMinSpendIdr: 120000,
      openReportCount: 1,
    })

    // Live edit tile 1 offer: PATCH /api/admin/offers/:offerId creates offer_seq + 1 & supersedes prior
    const editRes = await app.request(`${ORIGIN}/api/admin/offers/${t1.offerId}`, {
      method: 'PATCH',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({
        prices: [{ basis: 'shelf', amountIdr: 29900 }],
        pwpMinSpendIdr: 100000,
      }),
    })
    expect(editRes.status).toBe(200)
    const editBody = (await editRes.json()) as {
      offerId: string
      previousOfferVersionId: string
      offerVersionId: string
      offerSeq: number
      batchId: string
    }
    expect(editBody.previousOfferVersionId).toBe(t1.offerVersionId)
    expect(editBody.offerSeq).toBe(2)

    const [oldVer] = await db.readonly`
      select state::text as state from app.offer_versions where id = ${t1.offerVersionId}::uuid`
    expect((oldVer as { state: string }).state).toBe('superseded')
    const [newVer] = await db.readonly`
      select state::text as state, pwp_min_spend_idr from app.offer_versions where id = ${editBody.offerVersionId}::uuid`
    expect((newVer as { state: string }).state).toBe('accepted')
    expect((newVer as { pwp_min_spend_idr: string }).pwp_min_spend_idr).toBe('100000')

    // List & resolve report
    const reportsRes = await app.request(`${ORIGIN}/api/admin/reports?status=open`, {
      headers: adminHeaders(admin.token),
    })
    expect(reportsRes.status).toBe(200)
    const reportsBody = (await reportsRes.json()) as { items: Array<{ id: string }> }
    expect(reportsBody.items.some((r) => r.id === reportId)).toBe(true)

    const resolveRes = await app.request(`${ORIGIN}/api/admin/reports/${reportId}/resolve`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ status: 'resolved' }),
    })
    expect(resolveRes.status).toBe(200)
    expect(((await resolveRes.json()) as { status: string }).status).toBe('resolved')

    const doubleResolveRes = await app.request(`${ORIGIN}/api/admin/reports/${reportId}/resolve`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ status: 'dismissed' }),
    })
    expect(doubleResolveRes.status).toBe(409)

    // Hide live offer
    const hideRes = await app.request(`${ORIGIN}/api/admin/offers/${t1.offerId}/hide`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ notes: 'Out of stock' }),
    })
    expect(hideRes.status).toBe(200)
    expect(((await hideRes.json()) as { withdrawn: boolean }).withdrawn).toBe(true)

    const currentAfterHide = await listCurrentOffers(db.app, { asOf: '2026-12-05' })
    expect(currentAfterHide.rows.some((r) => r.offerId === t1.offerId)).toBe(false)

    // Default (omitted) and status=live exclude hidden t1 and include live t2 with withdrawnAt: null
    const liveDefaultRes = await app.request(
      `${ORIGIN}/api/admin/offers/live?q=${encodeURIComponent(tag)}`,
      { headers: adminHeaders(admin.token) }
    )
    expect(liveDefaultRes.status).toBe(200)
    const liveDefaultBody = (await liveDefaultRes.json()) as {
      items: Array<{ offerId: string; withdrawnAt: string | null }>
    }
    expect(liveDefaultBody.items.some((r) => r.offerId === t1.offerId)).toBe(false)
    const liveT2Default = liveDefaultBody.items.find((r) => r.offerId === t2.offerId)
    expect(liveT2Default).toBeDefined()
    expect(liveT2Default!.withdrawnAt).toBeNull()

    const liveExplicitRes = await app.request(
      `${ORIGIN}/api/admin/offers/live?status=live&q=${encodeURIComponent(tag)}`,
      { headers: adminHeaders(admin.token) }
    )
    expect(liveExplicitRes.status).toBe(200)
    const liveExplicitBody = (await liveExplicitRes.json()) as {
      items: Array<{ offerId: string; withdrawnAt: string | null }>
    }
    expect(liveExplicitBody.items.some((r) => r.offerId === t1.offerId)).toBe(false)
    expect(liveExplicitBody.items.some((r) => r.offerId === t2.offerId)).toBe(true)

    // status=hidden returns hidden t1 with non-null withdrawnAt and excludes live t2
    const hiddenListRes = await app.request(
      `${ORIGIN}/api/admin/offers/live?status=hidden&q=${encodeURIComponent(tag)}`,
      { headers: adminHeaders(admin.token) }
    )
    expect(hiddenListRes.status).toBe(200)
    const hiddenListBody = (await hiddenListRes.json()) as {
      items: Array<{ offerId: string; withdrawnAt: string | null }>
    }
    expect(hiddenListBody.items.some((r) => r.offerId === t2.offerId)).toBe(false)
    const hiddenT1 = hiddenListBody.items.find((r) => r.offerId === t1.offerId)
    expect(hiddenT1).toBeDefined()
    expect(hiddenT1!.withdrawnAt).not.toBeNull()

    // Restoring already-live or missing offer returns 409
    const restoreLiveRes = await app.request(`${ORIGIN}/api/admin/offers/${t2.offerId}/restore`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({}),
    })
    expect(restoreLiveRes.status).toBe(409)

    const restoreMissingRes = await app.request(`${ORIGIN}/api/admin/offers/${newId()}/restore`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({}),
    })
    expect(restoreMissingRes.status).toBe(409)

    // Capture public /api/v1/offers ETag before restore
    const publicBeforeRes = await app.request(
      `${ORIGIN}/api/v1/offers?q=${encodeURIComponent(tag)}&asOf=2026-12-05`
    )
    expect(publicBeforeRes.status).toBe(200)
    const etagBefore = publicBeforeRes.headers.get('etag')
    expect(etagBefore).toBeTruthy()
    const publicBeforeBody = (await publicBeforeRes.json()) as {
      items: Array<{ offerId: string }>
    }
    expect(publicBeforeBody.items.some((r) => r.offerId === t1.offerId)).toBe(false)

    // Concurrent restore hidden offer t1: hold app.offers lock briefly so both requests enter
    // lockOfferPublicationPointerForUpdate together; expect exactly one 200 and one 409.
    let markRestoreLocked!: () => void
    const restoreLockedReady = new Promise<void>((resolve) => {
      markRestoreLocked = resolve
    })
    let releaseRestoreLock!: () => void
    const canReleaseRestoreLock = new Promise<void>((resolve) => {
      releaseRestoreLock = resolve
    })
    const holdOfferLockTx = db.app.begin(async (tx) => {
      await tx`select id from app.offers where id = ${t1.offerId}::uuid for update`
      markRestoreLocked()
      await canReleaseRestoreLock
    })
    await restoreLockedReady
    const concurrentRestorePromise = Promise.all([
      app.request(`${ORIGIN}/api/admin/offers/${t1.offerId}/restore`, {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ notes: 'Restocked' }),
      }),
      app.request(`${ORIGIN}/api/admin/offers/${t1.offerId}/restore`, {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ notes: 'Restocked' }),
      }),
    ])
    await new Promise((resolve) => setTimeout(resolve, 100))
    releaseRestoreLock()
    await holdOfferLockTx
    const [restoreA, restoreB] = await concurrentRestorePromise
    const restoreStatuses = [restoreA.status, restoreB.status].sort((a, b) => a - b)
    expect(restoreStatuses).toEqual([200, 409])
    const restoreRes = restoreA.status === 200 ? restoreA : restoreB
    const restoreBody = (await restoreRes.json()) as {
      offerId: string
      offerVersionId: string
      batchId: string
      restored: boolean
    }
    expect(restoreBody.offerId).toBe(t1.offerId)
    expect(restoreBody.offerVersionId).toBe(editBody.offerVersionId)
    expect(restoreBody.restored).toBe(true)

    // Pointer cleared, offer visible again on /api/v1/offers, ETag rotated
    const [ptrAfterRestore] = await db.readonly`
      select withdrawn_at, withdrawn_by_batch_id, published_by_batch_id
      from app.published_current
      where offer_id = ${t1.offerId}::uuid`
    expect((ptrAfterRestore as { withdrawn_at: Date | null }).withdrawn_at).toBeNull()
    expect(
      (ptrAfterRestore as { withdrawn_by_batch_id: string | null }).withdrawn_by_batch_id
    ).toBeNull()
    expect((ptrAfterRestore as { published_by_batch_id: string }).published_by_batch_id).toBe(
      restoreBody.batchId
    )

    const publicAfterRes = await app.request(
      `${ORIGIN}/api/v1/offers?q=${encodeURIComponent(tag)}&asOf=2026-12-05`
    )
    expect(publicAfterRes.status).toBe(200)
    const etagAfter = publicAfterRes.headers.get('etag')
    expect(etagAfter).toBeTruthy()
    expect(etagAfter).not.toBe(etagBefore)
    const publicAfterBody = (await publicAfterRes.json()) as {
      items: Array<{ offerId: string }>
    }
    expect(publicAfterBody.items.some((r) => r.offerId === t1.offerId)).toBe(true)

    // Audit event recorded
    const auditRows = await db.app`
      select action, after from private.audit_events
      where subject_id = ${t1.offerId}::uuid and action = 'offer.live_restored'`
    expect(auditRows.length).toBe(1)

    // Restoring again returns 409, and hidden list no longer includes t1
    const doubleRestoreRes = await app.request(`${ORIGIN}/api/admin/offers/${t1.offerId}/restore`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({}),
    })
    expect(doubleRestoreRes.status).toBe(409)

    const hiddenAfterRestoreRes = await app.request(
      `${ORIGIN}/api/admin/offers/live?status=hidden&q=${encodeURIComponent(tag)}`,
      { headers: adminHeaders(admin.token) }
    )
    expect(hiddenAfterRestoreRes.status).toBe(200)
    const hiddenAfterRestoreBody = (await hiddenAfterRestoreRes.json()) as {
      items: Array<{ offerId: string }>
    }
    expect(hiddenAfterRestoreBody.items.some((r) => r.offerId === t1.offerId)).toBe(false)

    // Concurrent live edit conflict: lock t2's live offer_version, supersede it while PATCH waits,
    // and assert PATCH fails cleanly with HTTP 409 version_conflict (not 500 / 23505).
    let markLocked!: () => void
    const lockedReady = new Promise<void>((resolve) => {
      markLocked = resolve
    })
    let releaseLock!: () => void
    const canRelease = new Promise<void>((resolve) => {
      releaseLock = resolve
    })
    const rivalTx = db.app.begin(async (tx) => {
      await tx`select id from app.offer_versions where id = ${t2.offerVersionId}::uuid for update`
      markLocked()
      await canRelease
      await tx`
        update app.offer_versions
        set state = 'superseded'::app.offer_version_state,
            decided_at = now()
        where id = ${t2.offerVersionId}::uuid`
    })
    await lockedReady
    const conflictReq = app.request(`${ORIGIN}/api/admin/offers/${t2.offerId}`, {
      method: 'PATCH',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({
        prices: [{ basis: 'shelf', amountIdr: 18500 }],
      }),
    })
    await new Promise((resolve) => setTimeout(resolve, 100))
    releaseLock()
    await rivalTx
    const conflictRes = await conflictReq
    expect(conflictRes.status).toBe(409)
    expect(((await conflictRes.json()) as { error: string }).error).toBe('version_conflict')
  })

  test('autoPublishRevision accepts blocker-free pending offers already attached to approved products', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-autopub-pending-${newId()}`, { admin: true })
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'public',
    })
    const rel = await seedReleaseRun(db, newId().slice(0, 8))
    const tag = newId().slice(0, 6)

    const existingProdId = newId()
    await insertProduct(db.app, {
      id: existingProdId,
      name: `Zxqv Oat Milk ${tag} 900ml`,
      brand: 'Zxqv',
      normalizedName: `zxqv oat milk ${tag.toLowerCase()}`,
      normalizedBrand: 'zxqv',
      sizeLabel: '900 ml',
      sizeValue: 900,
      sizeUnit: 'ml',
      packCount: 1,
      packLabel: 'bag',
      categorySlug: 'mi-instan-pasta',
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })

    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `autopub-pending-${tag}`,
      revisionManifest: { source: 'autopub-pending', pages: 1, tiles: 1 },
      discoveredPages: 1,
      discoveredTiles: 1,
      title: `Katalog AutoPub Pending ${tag}`,
      validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
    })
    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9921),
      mimeType: 'image/webp',
      sourceUrl: `https://example.test/autopub-pending-${tag}.webp`,
      attribution: 'Flyer',
    })

    const payload = {
      printedPageValidity: {
        rawText: '1 - 19 Des 2026',
        validFrom: '2026-12-01',
        validUntilInclusive: '2026-12-19',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            name: `ZXQV OAT MILK ${tag.toUpperCase()} PCH 900ML`,
            brand: 'ZXQV',
            size: { raw: '900ML', value: 900, unit: 'ml' },
            pack: 'pck',
            form: null,
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 3100, literalPriceText: '3.100', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
          },
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    const ingested = await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(payload),
      providerCall: {
        status: 'succeeded',
        estimatedCostUsd: 0.1,
        pricingVersion: '2026-12-v1',
      },
    })

    const item = ingested.items[0]!
    expect(item.disposition).toBe('accepted')
    expect(item.identityDisposition).toBe('attach_existing_approved')

    const taskRows = await db.readonly`
      select count(*)::int as cnt
      from app.review_tasks
      where state = 'open'
        and subject_id in (${item.sourceTileId}::uuid, ${item.extractionItemId}::uuid)`
    expect((taskRows[0] as { cnt: number }).cnt).toBe(0)

    const [pendingRow] = await db.readonly`
      select state::text as state from app.offer_versions where id = ${item.offerVersionId}::uuid`
    expect((pendingRow as { state: string }).state).toBe('pending_review')

    const result = await autoPublishRevision(db.app, {
      revisionId: campaign.revisionId,
      actor: { userId: admin.userId, role: 'admin', requestId: `test-${tag}` },
      maxTasks: 100,
    })
    expect(result).toMatchObject({
      publishedCount: 1,
      remainingCount: 0,
      revisionCompleted: true,
    })
    expect(result.batchId).toBeTruthy()

    const [acceptedRow] = await db.readonly`
      select state::text as state from app.offer_versions where id = ${item.offerVersionId}::uuid`
    expect((acceptedRow as { state: string }).state).toBe('accepted')

    const live = await listCurrentOffers(db.readonly, { asOf: '2026-12-05' })
    expect(live.rows.some((r) => r.offerId === item.offerId)).toBe(true)

    const auditRows = await db.app`
      select count(*)::int as cnt
      from private.audit_events
      where action = 'review.auto_publish_accept_pending_attached'
        and subject_id = ${item.offerVersionId}::uuid`
    expect((auditRows[0] as { cnt: number }).cnt).toBe(1)

    const replay = await autoPublishRevision(db.app, {
      revisionId: campaign.revisionId,
      actor: { userId: admin.userId, role: 'admin', requestId: `test-${tag}-replay` },
      maxTasks: 100,
    })
    expect(replay).toMatchObject({
      publishedCount: 0,
      remainingCount: 0,
      revisionCompleted: true,
      batchId: null,
    })
    const replayAudits = await db.app`
      select count(*)::int as cnt
      from private.audit_events
      where action = 'review.auto_publish_accept_pending_attached'
        and subject_id = ${item.offerVersionId}::uuid`
    expect((replayAudits[0] as { cnt: number }).cnt).toBe(1)
  })

  test('autoPublishRevision skips a pending attached offer whose multi-buy exceeds its quantity limit (#1205)', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-autopub-multibuy-${newId()}`, { admin: true })
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'public',
    })
    const rel = await seedReleaseRun(db, newId().slice(0, 8))
    const tag = newId().slice(-6)

    const existingProdId = newId()
    await insertProduct(db.app, {
      id: existingProdId,
      name: `Zxqv Multibuy Oat Milk ${tag} 900ml`,
      brand: 'Zxqv',
      normalizedName: `zxqv multibuy oat milk ${tag.toLowerCase()}`,
      normalizedBrand: 'zxqv',
      sizeLabel: '900 ml',
      sizeValue: 900,
      sizeUnit: 'ml',
      packCount: 1,
      packLabel: 'bag',
      categorySlug: 'mi-instan-pasta',
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })

    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `autopub-multibuy-${tag}`,
      revisionManifest: { source: 'autopub-multibuy', pages: 1, tiles: 1 },
      discoveredPages: 1,
      discoveredTiles: 1,
      title: `Katalog AutoPub MultiBuy ${tag}`,
      validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
    })
    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9922),
      mimeType: 'image/webp',
      sourceUrl: `https://example.test/autopub-multibuy-${tag}.webp`,
      attribution: 'Flyer',
    })

    const payload = {
      printedPageValidity: {
        rawText: '1 - 19 Des 2026',
        validFrom: '2026-12-01',
        validUntilInclusive: '2026-12-19',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            name: `ZXQV MULTIBUY OAT MILK ${tag.toUpperCase()} PCH 900ML`,
            brand: 'ZXQV',
            size: { raw: '900ML', value: 900, unit: 'ml' },
            pack: 'pck',
            form: null,
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 3100, literalPriceText: '3.100', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
          },
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    const ingested = await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(payload),
      providerCall: {
        status: 'succeeded',
        estimatedCostUsd: 0.1,
        pricingVersion: '2026-12-v1',
      },
    })

    const item = ingested.items[0]!
    expect(item.disposition).toBe('accepted')
    expect(item.identityDisposition).toBe('attach_existing_approved')

    // Simulate a legacy pending_review version from before the multi-buy gate:
    // the bundle asks for 5 units while the limit is 4.
    await db.app`
      update app.offer_versions
      set multi_buy_quantity = 5, quantity_limit = 4
      where id = ${item.offerVersionId}::uuid`

    const result = await autoPublishRevision(db.app, {
      revisionId: campaign.revisionId,
      actor: { userId: admin.userId, role: 'admin', requestId: `test-${tag}` },
      maxTasks: 100,
    })
    expect(result).toMatchObject({
      publishedCount: 0,
      remainingCount: 0,
      revisionCompleted: true,
      batchId: null,
    })

    const [pendingRow] = await db.readonly`
      select state::text as state from app.offer_versions where id = ${item.offerVersionId}::uuid`
    expect((pendingRow as { state: string }).state).toBe('pending_review')
    const auditRows = await db.app`
      select count(*)::int as cnt
      from private.audit_events
      where action = 'review.auto_publish_accept_pending_attached'
        and subject_id = ${item.offerVersionId}::uuid`
    expect((auditRows[0] as { cnt: number }).cnt).toBe(0)

    const live = await listCurrentOffers(db.readonly, { asOf: '2026-12-05' })
    expect(live.rows.some((r) => r.offerId === item.offerId)).toBe(false)
  })

  test('autoPublishRevision does not let a skipped pending candidate starve valid ones under maxTasks (#1205)', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-autopub-budget-${newId()}`, { admin: true })
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'public',
    })
    const rel = await seedReleaseRun(db, newId().slice(0, 8))
    const tag = newId().slice(-6)

    for (const productLabel of ['Budget Oat Milk', 'Budget Almond Milk']) {
      await insertProduct(db.app, {
        id: newId(),
        name: `Zxqv ${productLabel} ${tag} 900ml`,
        brand: 'Zxqv',
        normalizedName: `zxqv ${productLabel.toLowerCase()} ${tag.toLowerCase()}`,
        normalizedBrand: 'zxqv',
        sizeLabel: '900 ml',
        sizeValue: 900,
        sizeUnit: 'ml',
        packCount: 1,
        packLabel: 'bag',
        categorySlug: 'mi-instan-pasta',
        approvedBy: admin.userId,
        approvedAt: new Date(),
      })
    }

    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `autopub-budget-${tag}`,
      revisionManifest: { source: 'autopub-budget', pages: 1, tiles: 2 },
      discoveredPages: 1,
      discoveredTiles: 2,
      title: `Katalog AutoPub Budget ${tag}`,
      validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
    })
    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9923),
      mimeType: 'image/webp',
      sourceUrl: `https://example.test/autopub-budget-${tag}.webp`,
      attribution: 'Flyer',
    })

    const tilePayload = (productLabel: string, literalPriceText: string) => ({
      name: `ZXQV ${productLabel.toUpperCase()} ${tag.toUpperCase()} PCH 900ML`,
      brand: 'ZXQV',
      size: { raw: '900ML', value: 900, unit: 'ml' },
      pack: 'pck',
      form: null,
      variant: null,
      priceRoles: [{ basis: 'shelf', amountIdr: 3100, literalPriceText, perUnitBasis: null }],
      memberPrice: null,
      originalPrice: null,
      promoConditions: {
        promoLabels: [],
        multiBuy: null,
        paymentOrChannelCondition: null,
        regionalNote: null,
      },
      quantityLimit: null,
      validDates: null,
      expectedDisposition: 'accepted',
      expectedReasonCode: null,
      notes: null,
    })

    const payload = {
      printedPageValidity: {
        rawText: '1 - 19 Des 2026',
        validFrom: '2026-12-01',
        validUntilInclusive: '2026-12-19',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          tilePayload('Budget Oat Milk', '3.100'),
          tilePayload('Budget Almond Milk', '4.100'),
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    const ingested = await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(payload),
      providerCall: {
        status: 'succeeded',
        estimatedCostUsd: 0.1,
        pricingVersion: '2026-12-v1',
      },
    })

    expect(ingested.items).toHaveLength(2)
    for (const item of ingested.items) {
      expect(item.disposition).toBe('accepted')
      expect(item.identityDisposition).toBe('attach_existing_approved')
    }
    // The accept helper walks candidates ordered by source_tile_id asc; block
    // the first candidate so only the second one is acceptable.
    const [blockedItem, validItem] = [...ingested.items].sort((a, b) =>
      a.sourceTileId < b.sourceTileId ? -1 : a.sourceTileId > b.sourceTileId ? 1 : 0
    )
    await db.app`
      update app.offer_versions
      set multi_buy_quantity = 5, quantity_limit = 4
      where id = ${blockedItem!.offerVersionId}::uuid`

    const result = await autoPublishRevision(db.app, {
      revisionId: campaign.revisionId,
      actor: { userId: admin.userId, role: 'admin', requestId: `test-${tag}` },
      maxTasks: 1,
    })
    expect(result).toMatchObject({
      publishedCount: 1,
      remainingCount: 0,
      revisionCompleted: true,
    })
    expect(result.batchId).toBeTruthy()

    const [blockedRow] = await db.readonly`
      select state::text as state from app.offer_versions where id = ${blockedItem!.offerVersionId}::uuid`
    expect((blockedRow as { state: string }).state).toBe('pending_review')
    const [validRow] = await db.readonly`
      select state::text as state from app.offer_versions where id = ${validItem!.offerVersionId}::uuid`
    expect((validRow as { state: string }).state).toBe('accepted')

    const live = await listCurrentOffers(db.readonly, { asOf: '2026-12-05' })
    expect(live.rows.some((r) => r.offerId === validItem!.offerId)).toBe(true)
    expect(live.rows.some((r) => r.offerId === blockedItem!.offerId)).toBe(false)

    const auditRows = await db.app`
      select count(*)::int as cnt
      from private.audit_events
      where action = 'review.auto_publish_accept_pending_attached'
        and subject_id = ${validItem!.offerVersionId}::uuid`
    expect((auditRows[0] as { cnt: number }).cnt).toBe(1)
  })

  test('autoPublishRevision pre-filters stable pending blockers so valid candidates are not dropped (#1316 C2)', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-autopub-exam-${newId()}`, { admin: true })
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'public',
    })
    const rel = await seedReleaseRun(db, newId().slice(0, 8))
    const tag = newId().slice(-6)
    const productLabels = [
      'Exam Oat Milk',
      'Exam Almond Milk',
      'Exam Soy Milk',
      'Exam Rice Milk',
      'Exam Cashew Milk',
      'Exam Coconut Milk',
    ]
    for (const productLabel of productLabels) {
      await insertProduct(db.app, {
        id: newId(),
        name: `Zxqv ${productLabel} ${tag} 900ml`,
        brand: 'Zxqv',
        normalizedName: `zxqv ${productLabel.toLowerCase()} ${tag.toLowerCase()}`,
        normalizedBrand: 'zxqv',
        sizeLabel: '900 ml',
        sizeValue: 900,
        sizeUnit: 'ml',
        packCount: 1,
        packLabel: 'bag',
        categorySlug: 'mi-instan-pasta',
        approvedBy: admin.userId,
        approvedAt: new Date(),
      })
    }

    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `autopub-exam-${tag}`,
      revisionManifest: { source: 'autopub-exam', pages: 1, tiles: productLabels.length },
      discoveredPages: 1,
      discoveredTiles: productLabels.length,
      title: `Katalog AutoPub Exam ${tag}`,
      validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
    })
    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9924),
      mimeType: 'image/webp',
      sourceUrl: `https://example.test/autopub-exam-${tag}.webp`,
      attribution: 'Flyer',
    })

    const tilePayload = (productLabel: string) => ({
      name: `ZXQV ${productLabel.toUpperCase()} ${tag.toUpperCase()} PCH 900ML`,
      brand: 'ZXQV',
      size: { raw: '900ML', value: 900, unit: 'ml' },
      pack: 'pck',
      form: null,
      variant: null,
      priceRoles: [
        { basis: 'shelf', amountIdr: 3100, literalPriceText: '3.100', perUnitBasis: null },
      ],
      memberPrice: null,
      originalPrice: null,
      promoConditions: {
        promoLabels: [],
        multiBuy: null,
        paymentOrChannelCondition: null,
        regionalNote: null,
      },
      quantityLimit: null,
      validDates: null,
      expectedDisposition: 'accepted',
      expectedReasonCode: null,
      notes: null,
    })

    const payload = {
      printedPageValidity: {
        rawText: '1 - 19 Des 2026',
        validFrom: '2026-12-01',
        validUntilInclusive: '2026-12-19',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: productLabels.map((label) => tilePayload(label)),
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    const ingested = await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(payload),
      providerCall: {
        status: 'succeeded',
        estimatedCostUsd: 0.1,
        pricingVersion: '2026-12-v1',
      },
    })

    expect(ingested.items).toHaveLength(productLabels.length)
    for (const item of ingested.items) {
      expect(item.disposition).toBe('accepted')
      expect(item.identityDisposition).toBe('attach_existing_approved')
    }
    // Candidates are ordered by source_tile_id; block the first five through
    // every stable pre-filter dimension — tile reason_code, latest
    // extraction-item validator warning and identity disposition, and
    // multi-size canonicalization — so maxTasks: 1 can reach the valid sixth
    // only when the SQL pre-filter excludes all deterministic blockers (#1316 C2).
    const orderedItems = [...ingested.items].sort((a, b) =>
      a.sourceTileId < b.sourceTileId ? -1 : a.sourceTileId > b.sourceTileId ? 1 : 0
    )
    const blockedItems = orderedItems.slice(0, 5)
    const validItem = orderedItems[5]!
    const reasonCodeBlockers = blockedItems.slice(0, 2)
    const reasonCodeBlockersValues = ['harga_mulai_unresolved_variant', 'price_missing']
    for (let i = 0; i < reasonCodeBlockers.length; i += 1) {
      const blocked = reasonCodeBlockers[i]!
      await db.app`
        update app.source_tiles
        set reason_code = ${reasonCodeBlockersValues[i]!}
        where id = ${blocked.sourceTileId}::uuid`
    }
    const warningBlocker = blockedItems[2]!
    const quarantineBlocker = blockedItems[3]!
    const bundleBlocker = blockedItems[4]!
    await db.migrator.begin(async (tx) => {
      await tx`select set_config('rumaq.allow_mutation', 'on', true)`
      await tx`
        update app.extraction_items
        set validator_warnings = array['price_missing']
        where id = ${warningBlocker.extractionItemId}::uuid`
      await tx`
        update app.extraction_items
        set identity_disposition = 'multi_variant_quarantine'
        where id = ${quarantineBlocker.extractionItemId}::uuid`
    })
    await db.app`
      insert into app.extraction_item_canonicalizations (
        id, extraction_item_id, provider_call_id, prompt_version_id,
        canonical_name, is_multi_size_bundle, suggested_split_skus
      ) values (
        ${newId()}::uuid, ${bundleBlocker.extractionItemId}::uuid, ${ingested.providerCallId}::uuid,
        ${rel.promptVersion.id}::uuid, ${'Exam Bundle ' + tag}, true, '[]'::jsonb
      )`

    // The SQL pre-filter excludes all five stable blockers, so `maxTasks: 1`
    // (acceptance budget 1) reaches the valid sixth candidate directly instead
    // of spending an examination allowance on deterministic blockers (#1316 C2).
    const result = await autoPublishRevision(db.app, {
      revisionId: campaign.revisionId,
      actor: { userId: admin.userId, role: 'admin', requestId: `test-${tag}` },
      maxTasks: 1,
    })
    expect(result).toMatchObject({
      publishedCount: 1,
      remainingCount: 0,
      revisionCompleted: true,
    })
    expect(result.batchId).toBeTruthy()
    const [acceptedValidRow] = await db.readonly`
      select state::text as state from app.offer_versions where id = ${validItem.offerVersionId}::uuid`
    expect((acceptedValidRow as { state: string }).state).toBe('accepted')
    for (const blocked of blockedItems) {
      const [blockedRow] = await db.readonly`
        select state::text as state from app.offer_versions where id = ${blocked.offerVersionId}::uuid`
      expect((blockedRow as { state: string }).state).toBe('pending_review')
    }

    const live = await listCurrentOffers(db.readonly, { asOf: '2026-12-05' })
    expect(live.rows.some((r) => r.offerId === validItem.offerId)).toBe(true)
    expect(live.rows.some((r) => blockedItems.some((b) => b.offerId === r.offerId))).toBe(false)
    const auditRows = await db.app`
      select count(*)::int as cnt
      from private.audit_events
      where action = 'review.auto_publish_accept_pending_attached'
        and subject_id = ${validItem.offerVersionId}::uuid`
    expect((auditRows[0] as { cnt: number }).cnt).toBe(1)

    // Progress matches the reported completion/remaining: an identical retry
    // is a no-op while the stable blockers stay pending.
    const retry = await autoPublishRevision(db.app, {
      revisionId: campaign.revisionId,
      actor: { userId: admin.userId, role: 'admin', requestId: `test-${tag}-retry` },
      maxTasks: 1,
    })
    expect(retry).toMatchObject({
      publishedCount: 0,
      remainingCount: 0,
      revisionCompleted: true,
      batchId: null,
    })
    for (const blocked of blockedItems) {
      const [blockedRow] = await db.readonly`
        select state::text as state from app.offer_versions where id = ${blocked.offerVersionId}::uuid`
      expect((blockedRow as { state: string }).state).toBe('pending_review')
    }
  })

  test('held-tiles list, brochure pages/tiles map, rescue-publish, and rescue-split-publish work on complete revisions without violating W5 freeze', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-rescue-${newId()}`, { admin: true })
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'public',
    })
    const rel = await seedReleaseRun(db, newId().slice(0, 8))
    const tag = newId().slice(0, 6)

    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `rescue-${tag}`,
      revisionManifest: { source: 'rescue-test', pages: 2, tiles: 4 },
      discoveredPages: 2,
      discoveredTiles: 4,
      title: `Katalog Rescue ${tag}`,
      validDuring: { lower: '2026-12-01', upper: '2026-12-25' },
    })
    const page1 = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9911),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/rescue-page-1',
      attribution: 'Flyer p1',
    })
    const page2 = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 2,
      bytes: syntheticEvidenceBytes(9912),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/rescue-page-2',
      attribution: 'Flyer p2',
    })

    const ingP1 = await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page1.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify({
        printedPageValidity: null,
        pageType: 'product_grid',
        regions: {
          pricedTiles: [
            {
              name: `Beras Pulen ${tag}`,
              brand: 'Raja',
              size: { raw: '5kg', value: 5, unit: 'kg' },
              pack: 'Bag',
              form: null,
              variant: null,
              priceRoles: [
                {
                  basis: 'shelf',
                  amountIdr: 69900,
                  literalPriceText: '69.900',
                  perUnitBasis: null,
                },
              ],
              memberPrice: null,
              originalPrice: null,
              promoConditions: {
                promoLabels: [],
                multiBuy: null,
                paymentOrChannelCondition: null,
                regionalNote: null,
              },
              quantityLimit: null,
              validDates: {
                validFrom: '2026-12-01',
                validUntilInclusive: '2026-12-24',
                literalText: '1-24 Des',
                source: 'page_header',
              },
              expectedDisposition: 'accepted',
              expectedReasonCode: null,
              notes: null,
              bbox: [0.05, 0.05, 0.45, 0.45],
            },
            {
              name: `Minyak Rescue ${tag}`,
              brand: 'Filma',
              size: { raw: '2L', value: 2, unit: 'L' },
              pack: 'Pouch',
              form: null,
              variant: null,
              priceRoles: [
                {
                  basis: 'shelf',
                  amountIdr: 34500,
                  literalPriceText: 'Harga mulai 34.500',
                  perUnitBasis: null,
                },
              ],
              memberPrice: null,
              originalPrice: null,
              promoConditions: {
                promoLabels: ['Tebus Murah'],
                multiBuy: null,
                paymentOrChannelCondition: 'Min. belanja Rp 50.000',
                regionalNote: null,
              },
              quantityLimit: null,
              validDates: null,
              expectedDisposition: 'quarantined',
              expectedReasonCode: 'harga_mulai_unresolved_variant',
              notes: null,
              bbox: [0.5, 0.05, 0.95, 0.45],
            },
            {
              name: `Kecap Split ${tag} 220ml / 550ml`,
              brand: 'Bango',
              size: null,
              pack: 'Pouch',
              form: 'Cair',
              variant: null,
              priceRoles: [
                {
                  basis: 'shelf',
                  amountIdr: 15900,
                  literalPriceText: '15.900',
                  perUnitBasis: null,
                },
              ],
              memberPrice: null,
              originalPrice: null,
              promoConditions: {
                promoLabels: [],
                multiBuy: null,
                paymentOrChannelCondition: null,
                regionalNote: null,
              },
              quantityLimit: null,
              validDates: null,
              expectedDisposition: 'rejected',
              expectedReasonCode: 'ambiguous_multi_buy',
              notes: null,
              bbox: [0.05, 0.5, 0.45, 0.95],
            },
          ],
          noPriceRegions: [],
          deliberateOmissions: [],
        },
      }),
      providerCall: {
        status: 'succeeded',
        inputTokens: 100,
        outputTokens: 50,
        latencyMs: 300,
        estimatedCostUsd: null,
        pricingVersion: '2026-12-v1',
      },
    })

    const ingP2 = await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page2.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify({
        printedPageValidity: null,
        pageType: 'product_grid',
        regions: {
          pricedTiles: [
            {
              name: `Tepung Blocker ${tag}`,
              brand: 'Segitiga',
              size: { raw: '1kg', value: 1, unit: 'kg' },
              pack: 'Pack',
              form: null,
              variant: null,
              priceRoles: [
                {
                  basis: 'shelf',
                  amountIdr: 12000,
                  literalPriceText: '12.000',
                  perUnitBasis: null,
                },
              ],
              memberPrice: null,
              originalPrice: null,
              promoConditions: {
                promoLabels: [],
                multiBuy: null,
                paymentOrChannelCondition: null,
                regionalNote: null,
              },
              quantityLimit: null,
              validDates: null,
              expectedDisposition: 'blocker',
              expectedReasonCode: 'missing_price',
              notes: null,
              bbox: [0.1, 0.1, 0.5, 0.5],
            },
          ],
          noPriceRegions: [],
          deliberateOmissions: [],
        },
      }),
      providerCall: {
        status: 'succeeded',
        inputTokens: 50,
        outputTokens: 25,
        latencyMs: 200,
        estimatedCostUsd: null,
        pricingVersion: '2026-12-v1',
      },
    })

    const t1 = ingP1.items.find((i) => i.tileNo === 1)!
    const t2 = ingP1.items.find((i) => i.tileNo === 2)!
    const t3 = ingP1.items.find((i) => i.tileNo === 3)!
    const p2t1 = ingP2.items.find((i) => i.tileNo === 1)!

    // Set bboxes on source_tiles + attach canonicalization/category/image on held tiles
    const fallbackDecisionId = newId()
    const seedTaskId = (
      await db.readonly`
        select id from app.review_tasks
        where subject_id = ${t3.extractionItemId}::uuid
        limit 1`
    )[0] as { id: string } | undefined
    if (seedTaskId) {
      await db.app`
        insert into app.review_decisions (id, task_id, decision, actor_user_id, expected_version, before, after)
        values (${fallbackDecisionId}::uuid, ${seedTaskId.id}::uuid, 'reject_tile', ${admin.userId}::uuid, 1, '{}'::jsonb, '{}'::jsonb)`
    }
    await db.app`
      update app.source_tiles set evidence_bbox = array[0.05,0.05,0.45,0.45]::real[] where id = ${t1.sourceTileId}::uuid`
    await db.app`
      update app.source_tiles set evidence_bbox = array[0.5,0.05,0.95,0.45]::real[], disposition = 'quarantined'::app.disposition, reason_code = 'harga_mulai_unresolved_variant' where id = ${t2.sourceTileId}::uuid`
    await db.app`
      update app.source_tiles set evidence_bbox = array[0.05,0.5,0.45,0.95]::real[], disposition = 'rejected'::app.disposition, reason_code = 'ambiguous_multi_buy', decision_id = ${fallbackDecisionId}::uuid where id = ${t3.sourceTileId}::uuid`
    await db.app`
      update app.source_tiles set evidence_bbox = array[0.1,0.1,0.5,0.5]::real[], disposition = 'blocker'::app.disposition, reason_code = 'missing_price' where id = ${p2t1.sourceTileId}::uuid`
    // Close open tasks on held tiles so auto-publish leaves them held and publishes only tile 1
    await db.app`
      update app.review_tasks
      set state = 'decided'
      where subject_id in (${t2.extractionItemId}::uuid, ${t3.extractionItemId}::uuid, ${p2t1.extractionItemId}::uuid)
        and state = 'open'`
    await db.app`
      update app.review_tasks
      set state = 'decided'
      where subject_id in (${t2.offerVersionId}::uuid, ${t3.offerVersionId}::uuid, ${p2t1.offerVersionId}::uuid)
        and state = 'open'`
    // Ensure held tiles have no accepted offer_versions left over before auto-publish
    await db.app`
      update app.offer_versions
      set state = 'rejected'::app.offer_version_state
      where id in (${t2.offerVersionId}::uuid, ${t3.offerVersionId}::uuid, ${p2t1.offerVersionId}::uuid)
        and state = 'pending_review'`

    await recordCategorySuggestion(db.app, {
      extractionItemId: t2.extractionItemId,
      taxonomyVersion: 'v0.4',
      suggestedSlug: 'minyak-goreng',
      confidence: 0.93,
    })
    const imgCand = await ingestProductImageCandidate(db.app, storage, {
      targetType: 'extraction_item',
      extractionItemId: t2.extractionItemId,
      bytes: makeSyntheticWebp(400, 400),
      mimeType: 'image/webp',
      width: 400,
      height: 400,
      source: 'open_food_facts',
      sourceUrl: 'https://example.test/rescue-img.webp',
      attribution: 'Test img',
      sourceBrand: 'Filma',
      brandMatchStatus: 'matched',
      imageKind: 'exact_packshot',
    })
    // Newer mismatch pending candidate must lose to the older matched pending candidate
    await ingestProductImageCandidate(db.app, storage, {
      targetType: 'extraction_item',
      extractionItemId: t2.extractionItemId,
      bytes: makeSyntheticWebp(420, 420),
      mimeType: 'image/webp',
      width: 420,
      height: 420,
      source: 'open_food_facts',
      sourceUrl: 'https://example.test/rescue-img-mismatch.webp',
      attribution: 'Mismatch img',
      sourceBrand: 'OtherBrand',
      brandMatchStatus: 'mismatch',
      imageKind: 'illustrative_placeholder',
    })

    const canonCallId = newId()
    await db.app`
      insert into app.provider_calls (
        id, run_id, capability, model_release_id, status, input_tokens, output_tokens, thinking_tokens, cached_input_tokens, latency_ms, pricing_version
      ) values (
        ${canonCallId}::uuid, ${rel.runId}::uuid, 'canonicalize_sku', ${rel.modelRelease.id}::uuid, 'succeeded', 10, 10, 0, 0, 10, '2026-12-v1'
      )`
    await db.app`
      insert into app.extraction_item_canonicalizations (
        id, extraction_item_id, provider_call_id, prompt_version_id,
        canonical_brand, canonical_name, size_value, size_unit, pack_count,
        is_multi_size_bundle, suggested_split_skus
      ) values (
        ${newId()}::uuid, ${t3.extractionItemId}::uuid, ${canonCallId}::uuid, ${rel.promptVersion.id}::uuid,
        'Bango', ${'Kecap Manis ' + tag}, null, null, 1,
        true, ${db.app.json([
          {
            brand: 'Bango',
            name: `Kecap Manis ${tag}`,
            variant: 'Original',
            sizeValue: 220,
            sizeUnit: 'ml',
            packCount: 1,
            packLabel: 'Pouch',
            form: 'Cair',
            shelfPriceIdr: 15900,
            memberPriceIdr: null,
          },
          {
            brand: 'Bango',
            name: `Kecap Manis ${tag}`,
            variant: 'Original',
            sizeValue: 550,
            sizeUnit: 'ml',
            packCount: 1,
            packLabel: 'Pouch',
            form: 'Cair',
            shelfPriceIdr: 25900,
            memberPriceIdr: null,
          },
        ])}::jsonb
      )`

    // Before revision is complete -> rescue-publish returns 409
    const incompleteRes = await app.request(
      `${ORIGIN}/api/admin/tiles/${t2.sourceTileId}/rescue-publish`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          product: { name: `Minyak Rescue ${tag}`, brand: 'Filma' },
          prices: [{ basis: 'shelf', amountIdr: 34500 }],
          validFrom: '2026-12-01',
          validUntilInclusive: '2026-12-24',
        }),
      }
    )
    expect(incompleteRes.status).toBe(409)

    // Auto-publish publishes tile 1 and completes the revision (activating W5 freeze!)
    const apRes = await app.request(
      `${ORIGIN}/api/admin/review/revisions/${campaign.revisionId}/auto-publish`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ maxTasks: 100 }),
      }
    )
    expect(apRes.status).toBe(200)
    const apBody = (await apRes.json()) as { revisionCompleted: boolean; publishedCount: number }
    expect(apBody.revisionCompleted).toBe(true)
    expect(apBody.publishedCount).toBe(1)

    // 1. GET /api/admin/revisions/:revisionId/held-tiles (all 3 held tiles)
    const heldAllRes = await app.request(
      `${ORIGIN}/api/admin/revisions/${campaign.revisionId}/held-tiles`,
      { headers: adminHeaders(admin.token) }
    )
    expect(heldAllRes.status).toBe(200)
    const heldAll = (await heldAllRes.json()) as {
      total: number
      reasonCounts: Record<string, number>
      items: Array<{
        sourceTileId: string
        pageNo: number
        reasonCode: string | null
        evidenceBbox: number[] | null
        categorySuggestion: { suggestedSlug: string } | null
        topImageCandidate: { id: string } | null
        isMultiSizeBundle: boolean
        suggestedSplitSkus: unknown[]
      }>
    }
    expect(heldAll.total).toBe(3)
    expect(heldAll.reasonCounts).toEqual({
      harga_mulai_unresolved_variant: 1,
      multi_variant_quarantine: 1,
      price_missing: 1,
    })
    const heldT2 = heldAll.items.find((i) => i.sourceTileId === t2.sourceTileId)!
    expect(heldT2.categorySuggestion?.suggestedSlug).toBe('minyak-goreng')
    expect(heldT2.topImageCandidate?.id).toBe(imgCand.id)
    expect(heldT2.evidenceBbox).toEqual([0.5, 0.05, 0.95, 0.45])
    const heldT3 = heldAll.items.find((i) => i.sourceTileId === t3.sourceTileId)!
    expect(heldT3.isMultiSizeBundle).toBe(true)
    expect(heldT3.suggestedSplitSkus).toHaveLength(2)

    // Filter by reason -> total = 1, reasonCounts stays unfiltered!
    const heldReasonRes = await app.request(
      `${ORIGIN}/api/admin/revisions/${campaign.revisionId}/held-tiles?reason=multi_variant_quarantine`,
      { headers: adminHeaders(admin.token) }
    )
    expect(heldReasonRes.status).toBe(200)
    const heldReason = (await heldReasonRes.json()) as {
      total: number
      reasonCounts: Record<string, number>
      items: Array<{ sourceTileId: string }>
    }
    expect(heldReason.total).toBe(1)
    expect(heldReason.items[0]?.sourceTileId).toBe(t3.sourceTileId)
    expect(Object.keys(heldReason.reasonCounts)).toHaveLength(3)

    // Filter by pageNo & q
    const heldPage2Res = await app.request(
      `${ORIGIN}/api/admin/revisions/${campaign.revisionId}/held-tiles?pageNo=2`,
      { headers: adminHeaders(admin.token) }
    )
    expect(((await heldPage2Res.json()) as { total: number }).total).toBe(1)
    const heldQRes = await app.request(
      `${ORIGIN}/api/admin/revisions/${campaign.revisionId}/held-tiles?q=${encodeURIComponent('Filma')}`,
      { headers: adminHeaders(admin.token) }
    )
    expect(((await heldQRes.json()) as { total: number }).total).toBe(1)

    // 2. GET /api/admin/revisions/:revisionId/pages
    const pagesRes = await app.request(
      `${ORIGIN}/api/admin/revisions/${campaign.revisionId}/pages`,
      { headers: adminHeaders(admin.token) }
    )
    expect(pagesRes.status).toBe(200)
    const pagesBody = (await pagesRes.json()) as {
      revisionId: string
      coverageState: string
      pages: Array<{
        pageNo: number
        tileCount: number
        publishedCount: number
        heldCount: number
        pendingCount: number
      }>
    }
    expect(pagesBody.coverageState).toBe('complete')
    expect(pagesBody.pages[0]).toMatchObject({
      pageNo: 1,
      tileCount: 3,
      publishedCount: 1,
      heldCount: 2,
      pendingCount: 0,
    })
    expect(pagesBody.pages[1]).toMatchObject({
      pageNo: 2,
      tileCount: 1,
      publishedCount: 0,
      heldCount: 1,
      pendingCount: 0,
    })

    // 3. GET /api/admin/revisions/:revisionId/pages/1/tiles
    const p1TilesRes = await app.request(
      `${ORIGIN}/api/admin/revisions/${campaign.revisionId}/pages/1/tiles`,
      { headers: adminHeaders(admin.token) }
    )
    expect(p1TilesRes.status).toBe(200)
    const p1Tiles = (await p1TilesRes.json()) as {
      tiles: Array<{
        sourceTileId: string
        status: string
        liveOffers: unknown[]
        heldDetail: unknown
      }>
    }
    expect(p1Tiles.tiles).toHaveLength(3)
    expect(p1Tiles.tiles[0]?.status).toBe('published')
    expect(p1Tiles.tiles[0]?.liveOffers).toHaveLength(1)
    expect(p1Tiles.tiles[0]?.heldDetail).toBeNull()
    expect(p1Tiles.tiles[1]?.status).toBe('held')
    expect(p1Tiles.tiles[1]?.heldDetail).not.toBeNull()

    // Validation error cases: 404 unknown tile, 400 invalid price / inverted dates / empty name
    expect(
      (
        await app.request(`${ORIGIN}/api/admin/tiles/${newId()}/rescue-publish`, {
          method: 'POST',
          headers: adminHeaders(admin.token, true),
          body: JSON.stringify({
            product: { name: 'X' },
            prices: [{ basis: 'shelf', amountIdr: 10000 }],
            validFrom: '2026-12-01',
            validUntilInclusive: '2026-12-24',
          }),
        })
      ).status
    ).toBe(404)
    expect(
      (
        await app.request(`${ORIGIN}/api/admin/tiles/${t2.sourceTileId}/rescue-publish`, {
          method: 'POST',
          headers: adminHeaders(admin.token, true),
          body: JSON.stringify({
            product: { name: '   ' },
            prices: [{ basis: 'shelf', amountIdr: 10000 }],
            validFrom: '2026-12-01',
            validUntilInclusive: '2026-12-24',
          }),
        })
      ).status
    ).toBe(400)
    expect(
      (
        await app.request(`${ORIGIN}/api/admin/tiles/${t2.sourceTileId}/rescue-publish`, {
          method: 'POST',
          headers: adminHeaders(admin.token, true),
          body: JSON.stringify({
            product: { name: 'Bad Price' },
            prices: [{ basis: 'shelf', amountIdr: 50 }],
            validFrom: '2026-12-01',
            validUntilInclusive: '2026-12-24',
          }),
        })
      ).status
    ).toBe(400)
    expect(
      (
        await app.request(`${ORIGIN}/api/admin/tiles/${t2.sourceTileId}/rescue-publish`, {
          method: 'POST',
          headers: adminHeaders(admin.token, true),
          body: JSON.stringify({
            product: { name: 'Bad Dates' },
            prices: [{ basis: 'shelf', amountIdr: 10000 }],
            validFrom: '2026-12-24',
            validUntilInclusive: '2026-12-01',
          }),
        })
      ).status
    ).toBe(400)

    // 4. POST /api/admin/tiles/:t2/rescue-publish on COMPLETE revision (preserves W5 freeze!)
    const [t2Before] = await db.readonly`
      select disposition::text as disposition, reason_code
      from app.source_tiles where id = ${t2.sourceTileId}::uuid`

    const rescueRes = await app.request(
      `${ORIGIN}/api/admin/tiles/${t2.sourceTileId}/rescue-publish`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          product: {
            name: `Minyak Goreng Rescue ${tag}`,
            brand: 'Filma',
            sizeValue: 2000,
            sizeUnit: 'ml',
            categorySlug: 'minyak-goreng',
          },
          selectedImageCandidateId: imgCand.id,
          prices: [{ basis: 'shelf', amountIdr: 34500 }],
          validFrom: '2026-12-01',
          validUntilInclusive: '2026-12-24',
          pwpMinSpendIdr: 50000,
          promoLabels: ['Tebus Murah'],
        }),
      }
    )
    expect(rescueRes.status).toBe(200)
    const rescueBody = (await rescueRes.json()) as {
      offerId: string
      offerVersionId: string
      productId: string
      batchId: string
    }
    expect(rescueBody.offerId).toBeTruthy()
    expect(rescueBody.productId).toBeTruthy()

    // Verify source_tiles row was NOT mutated (W5 freeze intact!)
    const [t2After] = await db.readonly`
      select disposition::text as disposition, reason_code
      from app.source_tiles where id = ${t2.sourceTileId}::uuid`
    expect(t2After).toEqual(t2Before)

    // Audit event recorded
    const rescueAudit = await db.app`
      select action from private.audit_events
      where action = 'admin.rescue_held_tile_publish' and subject_id = ${t2.sourceTileId}::uuid`
    expect(rescueAudit).toHaveLength(1)

    // Product received category & selected image
    const [rescuedProd] = await db.readonly`
      select category_slug, encode(image_sha256, 'hex') as img_hex
      from app.products where id = ${rescueBody.productId}::uuid`
    expect((rescuedProd as { category_slug: string }).category_slug).toBe('minyak-goreng')
    expect((rescuedProd as { img_hex: string }).img_hex).toBe(imgCand.sha256Hex)

    // tile2 immediately leaves held-tiles!
    const heldAfterRescue = await app.request(
      `${ORIGIN}/api/admin/revisions/${campaign.revisionId}/held-tiles`,
      { headers: adminHeaders(admin.token) }
    )
    expect(((await heldAfterRescue.json()) as { total: number }).total).toBe(2)

    // Duplicate rescue-publish & cross rescue-split-publish on already-live tile2 return 409
    const dupRescueT2 = await app.request(
      `${ORIGIN}/api/admin/tiles/${t2.sourceTileId}/rescue-publish`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          productId: rescueBody.productId,
          prices: [{ basis: 'shelf', amountIdr: 34500 }],
          validFrom: '2026-12-01',
          validUntilInclusive: '2026-12-24',
        }),
      }
    )
    expect(dupRescueT2.status).toBe(409)

    const crossSplitT2 = await app.request(
      `${ORIGIN}/api/admin/tiles/${t2.sourceTileId}/rescue-split-publish`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          lines: [
            {
              productId: rescueBody.productId,
              name: `Dup A ${tag}`,
              prices: [{ basis: 'shelf', amountIdr: 15000 }],
              validFrom: '2026-12-01',
              validUntilInclusive: '2026-12-24',
            },
            {
              name: `Dup B ${tag}`,
              prices: [{ basis: 'shelf', amountIdr: 16000 }],
              validFrom: '2026-12-01',
              validUntilInclusive: '2026-12-24',
            },
          ],
        }),
      }
    )
    expect(crossSplitT2.status).toBe(409)

    // 5. POST /api/admin/tiles/:t3/rescue-split-publish (2 lines: 1 new + 1 attach existing approved!)
    const splitRes = await app.request(
      `${ORIGIN}/api/admin/tiles/${t3.sourceTileId}/rescue-split-publish`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          lines: [
            {
              name: `Kecap Manis ${tag} 220ml`,
              brand: 'Bango',
              sizeValue: 220,
              sizeUnit: 'ml',
              prices: [{ basis: 'shelf', amountIdr: 15900 }],
              validFrom: '2026-12-01',
              validUntilInclusive: '2026-12-24',
            },
            {
              productId: rescueBody.productId,
              name: `Minyak Goreng Rescue ${tag}`,
              prices: [{ basis: 'shelf', amountIdr: 25900 }],
              validFrom: '2026-12-01',
              validUntilInclusive: '2026-12-24',
            },
          ],
        }),
      }
    )
    expect(splitRes.status).toBe(200)
    const splitBody = (await splitRes.json()) as {
      batchId: string
      published: Array<{ offerId: string; offerVersionId: string; productId: string }>
    }
    expect(splitBody.batchId).toBeTruthy()
    expect(splitBody.published).toHaveLength(2)
    expect(splitBody.published[1]?.productId).toBe(rescueBody.productId)

    // Audit event recorded
    const splitAudit = await db.app`
      select action from private.audit_events
      where action = 'admin.rescue_held_tile_split_publish' and subject_id = ${t3.sourceTileId}::uuid`
    expect(splitAudit).toHaveLength(1)

    // Duplicate rescue-split-publish & cross rescue-publish on already-split tile3 return 409
    const dupSplitT3 = await app.request(
      `${ORIGIN}/api/admin/tiles/${t3.sourceTileId}/rescue-split-publish`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          lines: [
            {
              name: `Kecap Dup 1 ${tag}`,
              prices: [{ basis: 'shelf', amountIdr: 15900 }],
              validFrom: '2026-12-01',
              validUntilInclusive: '2026-12-24',
            },
            {
              name: `Kecap Dup 2 ${tag}`,
              prices: [{ basis: 'shelf', amountIdr: 25900 }],
              validFrom: '2026-12-01',
              validUntilInclusive: '2026-12-24',
            },
          ],
        }),
      }
    )
    expect(dupSplitT3.status).toBe(409)

    const crossRescueT3 = await app.request(
      `${ORIGIN}/api/admin/tiles/${t3.sourceTileId}/rescue-publish`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          productId: rescueBody.productId,
          prices: [{ basis: 'shelf', amountIdr: 15900 }],
          validFrom: '2026-12-01',
          validUntilInclusive: '2026-12-24',
        }),
      }
    )
    expect(crossRescueT3.status).toBe(409)

    // Check held-tiles drops to 1 (only page2/tile1 left) and page 1 tiles shows tile 3 with 2 liveOffers!
    const heldAfterSplit = await app.request(
      `${ORIGIN}/api/admin/revisions/${campaign.revisionId}/held-tiles`,
      { headers: adminHeaders(admin.token) }
    )
    expect(((await heldAfterSplit.json()) as { total: number }).total).toBe(1)

    const p1TilesAfter = await app.request(
      `${ORIGIN}/api/admin/revisions/${campaign.revisionId}/pages/1/tiles`,
      { headers: adminHeaders(admin.token) }
    )
    const p1TilesAfterBody = (await p1TilesAfter.json()) as {
      tiles: Array<{ sourceTileId: string; status: string; liveOffers: unknown[] }>
    }
    const afterT2 = p1TilesAfterBody.tiles.find((t) => t.sourceTileId === t2.sourceTileId)!
    const afterT3 = p1TilesAfterBody.tiles.find((t) => t.sourceTileId === t3.sourceTileId)!
    expect(afterT2.status).toBe('published')
    expect(afterT2.liveOffers).toHaveLength(1)
    expect(afterT3.status).toBe('published')
    expect(afterT3.liveOffers).toHaveLength(2)

    // Hidden store source returns 409
    const srcState = await getStoreSource(db.readonly, source.storeSourceId)
    await app.request(`${ORIGIN}/api/admin/sources/${source.storeSourceId}/visibility`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({
        publicVisibility: 'hidden',
        expectedVersion: srcState!.version,
      }),
    })
    const hiddenRescueRes = await app.request(
      `${ORIGIN}/api/admin/tiles/${p2t1.sourceTileId}/rescue-publish`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          product: { name: `Tepung ${tag}` },
          prices: [{ basis: 'shelf', amountIdr: 12000 }],
          validFrom: '2026-12-01',
          validUntilInclusive: '2026-12-24',
        }),
      }
    )
    expect(hiddenRescueRes.status).toBe(409)
  })

  test('reject_tile, reject_identity (remaining=0), split_tile, and executeSafeSplitForTileTx close open sibling category tasks (#986)', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-close-cat-${newId()}`, { admin: true })
    const actor = { userId: admin.userId, role: 'admin' as const, requestId: `req-${newId()}` }
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'public',
    })
    const rel = await seedReleaseRun(db, newId().slice(0, 8))
    const tag = newId().slice(0, 6)

    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `close-cat-${tag}`,
      revisionManifest: { source: 'close-cat', pages: 1, tiles: 4 },
      discoveredPages: 1,
      discoveredTiles: 4,
      title: `Close Category Sibling ${tag}`,
      validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
    })
    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9861),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/close-cat-page-1',
      attribution: 'Flyer',
    })

    const mkTile = (name: string, price: number) => ({
      name,
      brand: 'BrandA',
      size: { raw: '500g', value: 500, unit: 'g' },
      pack: 'Pack',
      form: null,
      variant: null,
      priceRoles: [
        { basis: 'shelf', amountIdr: price, literalPriceText: String(price), perUnitBasis: null },
      ],
      memberPrice: null,
      originalPrice: null,
      promoConditions: {
        promoLabels: [],
        multiBuy: null,
        paymentOrChannelCondition: null,
        regionalNote: null,
      },
      quantityLimit: null,
      validDates: {
        validFrom: '2026-12-01',
        validUntilInclusive: '2026-12-19',
        literalText: '1-19 Des 2026',
        source: 'page_header',
      },
      expectedDisposition: 'accepted',
      expectedReasonCode: null,
      notes: null,
    })

    const ingested = await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify({
        printedPageValidity: null,
        pageType: 'product_grid',
        regions: {
          pricedTiles: [
            mkTile(`Tile Reject ${tag}`, 11000),
            mkTile(`Identity Reject ${tag}`, 12000),
            mkTile(`Manual Split ${tag}`, 13000),
            mkTile(`Auto Split ${tag}`, 14000),
          ],
          noPriceRegions: [],
          deliberateOmissions: [],
        },
      }),
      providerCall: {
        status: 'succeeded',
        inputTokens: 100,
        outputTokens: 50,
        latencyMs: 300,
        estimatedCostUsd: null,
        pricingVersion: '2026-12-v1',
      },
    })

    const t1 = ingested.items.find((i) => i.tileNo === 1)!
    const t2 = ingested.items.find((i) => i.tileNo === 2)!
    const t3 = ingested.items.find((i) => i.tileNo === 3)!
    const t4 = ingested.items.find((i) => i.tileNo === 4)!

    // Ensure every tile has an open sibling category task on its extraction_item
    const openCat = async (extractionItemId: string) =>
      (
        await openReviewTask(db.app, {
          queue: 'category',
          subjectType: 'extraction_item',
          subjectId: extractionItemId,
          createdBy: admin.userId,
        })
      ).taskId
    const cat1 = await openCat(t1.extractionItemId)
    const cat2 = await openCat(t2.extractionItemId)
    const cat3 = await openCat(t3.extractionItemId)
    const cat4 = await openCat(t4.extractionItemId)

    // Ensure extraction / identity tasks exist for t1, t2, t3
    const ensureTask = async (queue: string, subjectType: string, subjectId: string) => {
      const existing = await db.app`
        select id, version from app.review_tasks
        where queue = ${queue} and subject_type = ${subjectType} and subject_id = ${subjectId}::uuid and state = 'open'
        limit 1`
      if (existing[0]) {
        return {
          id: existing[0].id as string,
          version: Number(existing[0].version),
        }
      }
      const created = await openReviewTask(db.app, {
        queue,
        subjectType,
        subjectId,
        createdBy: admin.userId,
      })
      return { id: created.taskId, version: 1 }
    }

    // 1. reject_tile closes sibling open category task
    const extTask1 = await ensureTask('extraction', 'source_tile', t1.sourceTileId)
    await decideExtractionTask(db.app, {
      taskId: extTask1.id,
      actor,
      body: {
        decision: 'reject_tile',
        expectedVersion: extTask1.version,
        reasonCode: 'bad_tile',
      },
    })

    // 2. reject_identity (remaining === 0) closes sibling open category task
    const idTask2 = await ensureTask('identity', 'extraction_item', t2.extractionItemId)
    await decideIdentityTask(db.app, {
      taskId: idTask2.id,
      actor,
      body: {
        decision: 'reject_identity',
        expectedVersion: idTask2.version,
        reasonCode: 'not_a_product',
      },
    })

    // 3. manual split_tile closes sibling open category task
    const extTask3 = await ensureTask('extraction', 'source_tile', t3.sourceTileId)
    await decideExtractionTask(db.app, {
      taskId: extTask3.id,
      actor,
      body: {
        decision: 'split_tile',
        expectedVersion: extTask3.version,
        lines: [
          {
            name: `Manual Split A ${tag} 250g`,
            prices: [{ basis: 'shelf', amountIdr: 13000 }],
          },
          {
            name: `Manual Split B ${tag} 500g`,
            prices: [{ basis: 'shelf', amountIdr: 23000 }],
          },
        ],
      },
    })

    // 4. executeSafeSplitForTileTx closes sibling open category task
    const splitRes = await db.app.begin((tx) =>
      withTenant(tx, actor, (tx2) =>
        executeSafeSplitForTileTx(tx2, {
          tileId: t4.sourceTileId,
          actor,
          actorKind: 'system',
          suggestedSplitSkus: [
            {
              brand: 'BrandA',
              name: `Auto Split A ${tag}`,
              variant: null,
              sizeValue: 250,
              sizeUnit: 'g',
              packCount: 1,
              packLabel: 'Pack',
              form: null,
              shelfPriceIdr: 14000,
              memberPriceIdr: null,
            },
            {
              brand: 'BrandA',
              name: `Auto Split B ${tag}`,
              variant: null,
              sizeValue: 500,
              sizeUnit: 'g',
              packCount: 1,
              packLabel: 'Pack',
              form: null,
              shelfPriceIdr: 24000,
              memberPriceIdr: null,
            },
          ],
        })
      )
    )
    expect(splitRes).not.toBeNull()

    const checkDecision = async (taskId: string) => {
      const rows = await db.app`
        select rt.state, rd.decision
        from app.review_tasks rt
        join app.review_decisions rd on rd.task_id = rt.id
        where rt.id = ${taskId}::uuid
        order by rd.recorded_at desc
        limit 1`
      return rows[0] as { state: string; decision: string } | undefined
    }

    expect(await checkDecision(cat1)).toEqual({
      state: 'decided',
      decision: 'closed_by_tile_rejection',
    })
    expect(await checkDecision(cat2)).toEqual({
      state: 'decided',
      decision: 'closed_by_identity_rejection',
    })
    expect(await checkDecision(cat3)).toEqual({
      state: 'decided',
      decision: 'superseded_by_tile_split',
    })
    expect(await checkDecision(cat4)).toEqual({
      state: 'decided',
      decision: 'superseded_by_tile_split',
    })
  })

  test('autoPublishRevision clears pre-existing orphaned/conflicting tasks and publishes auto-split tiles with and without suggestions/images (#986)', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-autopub-986-${newId()}`, { admin: true })
    const actor = { userId: admin.userId, role: 'admin' as const, requestId: `req-${newId()}` }
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'public',
    })
    const rel = await seedReleaseRun(db, newId().slice(0, 8))
    const tag = newId().slice(0, 6)

    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `autopub-986-${tag}`,
      revisionManifest: { source: 'autopub-986', pages: 1, tiles: 6 },
      discoveredPages: 1,
      discoveredTiles: 6,
      title: `AutoPub Stall Recovery ${tag}`,
      validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
    })
    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9862),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/autopub-986-page-1',
      attribution: 'Flyer',
    })

    const mkTile = (name: string, price: number) => ({
      name,
      brand: 'BrandZ',
      size: { raw: '250ml', value: 250, unit: 'ml' },
      pack: 'Botol',
      form: 'Cair',
      variant: null,
      priceRoles: [
        { basis: 'shelf', amountIdr: price, literalPriceText: String(price), perUnitBasis: null },
      ],
      memberPrice: null,
      originalPrice: null,
      promoConditions: {
        promoLabels: [],
        multiBuy: null,
        paymentOrChannelCondition: null,
        regionalNote: null,
      },
      quantityLimit: null,
      validDates: {
        validFrom: '2026-12-01',
        validUntilInclusive: '2026-12-19',
        literalText: '1-19 Des 2026',
        source: 'page_header',
      },
      expectedDisposition: 'accepted',
      expectedReasonCode: null,
      notes: null,
    })

    const ingested = await ingestPageExtraction(db.app, storage, {
      runId: rel.runId,
      revisionId: campaign.revisionId,
      campaignPageId: page.pageId,
      promptVersionId: rel.promptVersion.id,
      modelReleaseId: rel.modelRelease.id,
      pipelineReleaseId: rel.pipelineRelease.id,
      rawResponseBytes: JSON.stringify({
        printedPageValidity: null,
        pageType: 'product_grid',
        regions: {
          pricedTiles: [
            mkTile(`Orphan Cat Tile ${tag}`, 10000),
            mkTile(`Orphan Id Rejected Offer ${tag}`, 11000),
            mkTile(`Acceptance Incomplete Tile ${tag}`, 12000),
            mkTile(`AutoSplit With Meta ${tag} 200ml / 400ml`, 15000),
            mkTile(`AutoSplit Bare ${tag} 300g / 600g`, 16000),
            mkTile(`Clean Publish Tile ${tag}`, 18000),
          ],
          noPriceRegions: [],
          deliberateOmissions: [],
        },
      }),
      providerCall: {
        status: 'succeeded',
        inputTokens: 100,
        outputTokens: 50,
        latencyMs: 300,
        estimatedCostUsd: null,
        pricingVersion: '2026-12-v1',
      },
    })

    const t1 = ingested.items.find((i) => i.tileNo === 1)!
    const t2 = ingested.items.find((i) => i.tileNo === 2)!
    const t3 = ingested.items.find((i) => i.tileNo === 3)!
    const t4 = ingested.items.find((i) => i.tileNo === 4)!
    const t5 = ingested.items.find((i) => i.tileNo === 5)!
    const t6 = ingested.items.find((i) => i.tileNo === 6)!

    // (a) Tile 1: orphaned open category task with product === null (offer rejected, identity closed)
    await db.app`
      update app.offer_versions set state = 'rejected', decided_by = ${admin.userId}::uuid, decided_at = now()
      where id = ${t1.offerVersionId}::uuid`
    await db.app`
      update app.review_tasks set state = 'decided'
      where queue = 'identity' and subject_type = 'extraction_item' and subject_id = ${t1.extractionItemId}::uuid and state = 'open'`
    const orphanCatTask = await openReviewTask(db.app, {
      queue: 'category',
      subjectType: 'extraction_item',
      subjectId: t1.extractionItemId,
      createdBy: admin.userId,
    })

    // (b) Tile 2: orphaned open identity task whose offer_version is already 'rejected'
    await db.app`
      update app.offer_versions set state = 'rejected', decided_by = ${admin.userId}::uuid, decided_at = now()
      where id = ${t2.offerVersionId}::uuid`
    const existingId2 = await db.app`
      select id from app.review_tasks
      where queue = 'identity' and subject_type = 'extraction_item' and subject_id = ${t2.extractionItemId}::uuid and state = 'open'
      limit 1`
    const orphanIdTaskId = existingId2[0]
      ? (existingId2[0].id as string)
      : (
          await openReviewTask(db.app, {
            queue: 'identity',
            subjectType: 'extraction_item',
            subjectId: t2.extractionItemId,
            createdBy: admin.userId,
          })
        ).taskId

    // (c) Tile 3: identity task hitting AcceptanceIncompleteError (delete offer_version_regions)
    await db.migrator.begin(async (tx) => {
      await tx`select set_config('rumaq.allow_mutation', 'on', true)`
      await tx`
        delete from app.offer_version_regions
        where offer_version_id = ${t3.offerVersionId}::uuid`
    })
    const existingId3 = await db.app`
      select id from app.review_tasks
      where queue = 'identity' and subject_type = 'extraction_item' and subject_id = ${t3.extractionItemId}::uuid and state = 'open'
      limit 1`
    const incompleteIdTaskId = existingId3[0]
      ? (existingId3[0].id as string)
      : (
          await openReviewTask(db.app, {
            queue: 'identity',
            subjectType: 'extraction_item',
            subjectId: t3.extractionItemId,
            createdBy: admin.userId,
          })
        ).taskId

    // (d1) Tile 4: auto-split WITH category_suggestion + extraction_item image_candidate
    // AND an unrelated matchedProductId with its own pending product-scoped image candidate
    // (must NOT pick the wrong product's candidate and fail with ProductImageCandidateMismatchError!)
    const canonProviderCallId = newId()
    await db.app`
      insert into app.provider_calls (
        id, run_id, capability, model_release_id, status, input_tokens, output_tokens, thinking_tokens, cached_input_tokens, latency_ms, pricing_version
      ) values (
        ${canonProviderCallId}::uuid, ${rel.runId}::uuid, 'canonicalize_sku', ${rel.modelRelease.id}::uuid, 'succeeded', 10, 10, 0, 0, 10, '2026-12-v1'
      )`
    const unrelatedProductId = newId()
    await insertProduct(db.app, {
      id: unrelatedProductId,
      name: `Unrelated Parent Match ${tag}`,
      brand: 'Other',
      normalizedName: `unrelated parent match ${tag.toLowerCase()}`,
      normalizedBrand: 'other',
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })
    await ingestProductImageCandidate(db.app, storage, {
      targetType: 'product',
      productId: unrelatedProductId,
      bytes: makeSyntheticPng(20, 20),
      mimeType: 'image/png',
      width: 20,
      height: 20,
      source: 'manual_upload',
      sourceUrl: `https://example.test/unrelated-${tag}.png`,
      attribution: 'Test',
      brandMatchStatus: 'matched',
      imageKind: 'exact_packshot',
    })
    await db.migrator.begin(async (tx) => {
      await tx`select set_config('rumaq.allow_mutation', 'on', true)`
      await tx`
        update app.extraction_items set matched_product_id = ${unrelatedProductId}::uuid
        where id = ${t4.extractionItemId}::uuid`
    })
    await recordCategorySuggestion(db.app, {
      extractionItemId: t4.extractionItemId,
      taxonomyVersion: 'v0.4',
      suggestedSlug: 'minyak-goreng',
      confidence: 0.92,
    })
    await ingestProductImageCandidate(db.app, storage, {
      targetType: 'extraction_item',
      extractionItemId: t4.extractionItemId,
      bytes: makeSyntheticPng(24, 24),
      mimeType: 'image/png',
      width: 24,
      height: 24,
      source: 'manual_upload',
      sourceUrl: `https://example.test/autosplit-${tag}.png`,
      attribution: 'Test',
      brandMatchStatus: 'matched',
      imageKind: 'exact_packshot',
    })
    await db.app`
      insert into app.extraction_item_canonicalizations (
        id, extraction_item_id, provider_call_id, prompt_version_id,
        canonical_brand, canonical_name, size_value, size_unit, pack_count,
        is_multi_size_bundle, suggested_split_skus, notes
      ) values (
        ${newId()}::uuid, ${t4.extractionItemId}::uuid, ${canonProviderCallId}::uuid, ${rel.promptVersion.id}::uuid,
        'BrandZ', ${'AutoSplit With Meta ' + tag}, null, null, 1,
        true, ${db.app.json([
          {
            brand: 'BrandZ',
            name: `AutoSplit With Meta ${tag}`,
            variant: null,
            sizeValue: 200,
            sizeUnit: 'ml',
            packCount: 1,
            packLabel: 'Botol',
            form: 'Cair',
            shelfPriceIdr: 15000,
            memberPriceIdr: null,
          },
          {
            brand: 'BrandZ',
            name: `AutoSplit With Meta ${tag}`,
            variant: null,
            sizeValue: 400,
            sizeUnit: 'ml',
            packCount: 1,
            packLabel: 'Botol',
            form: 'Cair',
            shelfPriceIdr: 27000,
            memberPriceIdr: null,
          },
        ])}::jsonb, null
      )`

    // (d2) Tile 5: auto-split WITHOUT category_suggestion or image_candidates
    await db.app`
      insert into app.extraction_item_canonicalizations (
        id, extraction_item_id, provider_call_id, prompt_version_id,
        canonical_brand, canonical_name, size_value, size_unit, pack_count,
        is_multi_size_bundle, suggested_split_skus, notes
      ) values (
        ${newId()}::uuid, ${t5.extractionItemId}::uuid, ${canonProviderCallId}::uuid, ${rel.promptVersion.id}::uuid,
        'BrandZ', ${'AutoSplit Bare ' + tag}, null, null, 1,
        true, ${db.app.json([
          {
            brand: 'BrandZ',
            name: `AutoSplit Bare ${tag}`,
            variant: null,
            sizeValue: 300,
            sizeUnit: 'g',
            packCount: 1,
            packLabel: 'Pack',
            form: null,
            shelfPriceIdr: 16000,
            memberPriceIdr: null,
          },
          {
            brand: 'BrandZ',
            name: `AutoSplit Bare ${tag}`,
            variant: null,
            sizeValue: 600,
            sizeUnit: 'g',
            packCount: 1,
            packLabel: 'Pack',
            form: null,
            shelfPriceIdr: 29000,
            memberPriceIdr: null,
          },
        ])}::jsonb, null
      )`

    // Also confirm tile 6 publishes cleanly
    expect(t6.sourceTileId).toBeTruthy()

    const result = await autoPublishRevision(db.app, {
      revisionId: campaign.revisionId,
      actor,
      maxTasks: 100,
    })

    expect(result.remainingCount).toBe(0)
    expect(result.revisionCompleted).toBe(true)
    expect(result.autoSplitCount).toBe(2)
    // 2 children (t4) + 2 children (t5) + 1 clean tile (t6) = 5 published offers
    expect(result.publishedCount).toBe(5)
    expect(result.heldCount).toBeGreaterThanOrEqual(3)

    // Verify audited orphan closes and acceptance_incomplete hold
    const orphanDecisions = await db.app`
      select task_id, decision, after from app.review_decisions
      where task_id in (${orphanCatTask.taskId}::uuid, ${orphanIdTaskId}::uuid, ${incompleteIdTaskId}::uuid)`
    const byTask = new Map(
      orphanDecisions.map((r) => [
        r.task_id as string,
        { decision: r.decision as string, after: r.after as Record<string, unknown> },
      ])
    )
    expect(byTask.get(orphanCatTask.taskId)?.decision).toBe('closed_orphan_by_auto_publish')
    expect(byTask.get(orphanIdTaskId)?.decision).toBe('closed_orphan_by_auto_publish')
    expect(byTask.get(incompleteIdTaskId)?.decision).toBe('reject_identity')
    expect(byTask.get(incompleteIdTaskId)?.after?.reasonCode).toBe('acceptance_incomplete')

    const orphanAudits = await db.app`
      select action from private.audit_events
      where action = 'review.task_closed_orphan_by_auto_publish'`
    expect(orphanAudits.length).toBeGreaterThanOrEqual(2)
  })

  test('source listing, audited certification, run-mode gate (409 uncertified), and kill switch', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-sources-${newId()}`, { admin: true })
    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'hidden',
      certificationState: 'uncertified',
    })

    // 1. GET /api/admin/sources includes created source with latestCertification = null
    const list1Res = await app.request(`${ORIGIN}/api/admin/sources`, {
      method: 'GET',
      headers: adminHeaders(admin.token),
    })
    expect(list1Res.status).toBe(200)
    expect(list1Res.headers.get('cache-control')).toBe('no-store')
    const list1Body = (await list1Res.json()) as {
      sources: Array<{
        id: string
        storeCode: string
        runMode: string
        publicVisibility: string
        certificationState: string
        runnable: boolean
        version: number
        latestCertification: {
          id: string
          certifiedBy: string
          scope: string
          createdAt: string
        } | null
      }>
    }
    const found1 = list1Body.sources.find((s) => s.id === source.storeSourceId)
    expect(found1).toBeDefined()
    expect(found1?.runMode).toBe('manual_only')
    expect(found1?.certificationState).toBe('uncertified')
    expect(found1?.runnable).toBe(true)
    expect(found1?.latestCertification).toBeNull()

    // 2. Entering scheduled while uncertified -> 409 conflict
    const uncertScheduled = await app.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/run-mode`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ runMode: 'scheduled', expectedVersion: found1!.version }),
      }
    )
    expect(uncertScheduled.status).toBe(409)
    expect(((await uncertScheduled.json()) as { error: string }).error).toBe('conflict')

    // 3. Validation errors (400) & missing source (404)
    const badCertScope = await app.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/certify`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ scope: '   ', expectedVersion: 1 }),
      }
    )
    expect(badCertScope.status).toBe(400)

    const missingCert = await app.request(`${ORIGIN}/api/admin/sources/${newId()}/certify`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ scope: 'gate-c4', expectedVersion: 1 }),
    })
    expect(missingCert.status).toBe(404)

    const missingRunMode = await app.request(`${ORIGIN}/api/admin/sources/${newId()}/run-mode`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ runMode: 'manual_only', expectedVersion: 1 }),
    })
    expect(missingRunMode.status).toBe(404)

    // 4. Certify succeeds (200), stale version returns 409 version_conflict
    const certRes = await app.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/certify`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          scope: 'superindo-gate-c4-weekly',
          expectedVersion: found1!.version,
        }),
      }
    )
    expect(certRes.status).toBe(200)
    const certBody = (await certRes.json()) as {
      storeSourceId: string
      certificationState: string
      version: number
      certification: { id: string; certifiedBy: string; scope: string; createdAt: string }
    }
    expect(certBody.certificationState).toBe('certified')
    expect(certBody.version).toBe(found1!.version + 1)
    expect(certBody.certification.scope).toBe('superindo-gate-c4-weekly')

    const staleCert = await app.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/certify`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ scope: 'stale-attempt', expectedVersion: found1!.version }),
      }
    )
    expect(staleCert.status).toBe(409)
    expect(((await staleCert.json()) as { error: string }).error).toBe('version_conflict')

    // 5. Run mode scheduled now succeeds, then instant pause to manual_only succeeds
    const schedRes = await app.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/run-mode`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ runMode: 'scheduled', expectedVersion: certBody.version }),
      }
    )
    expect(schedRes.status).toBe(200)
    const schedBody = (await schedRes.json()) as {
      storeSourceId: string
      runMode: string
      version: number
    }
    expect(schedBody).toEqual({
      storeSourceId: source.storeSourceId,
      runMode: 'scheduled',
      version: certBody.version + 1,
    })

    const pauseRes = await app.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/run-mode`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ runMode: 'manual_only', expectedVersion: schedBody.version }),
      }
    )
    expect(pauseRes.status).toBe(200)
    const pauseBody = (await pauseRes.json()) as { runMode: string; version: number }
    expect(pauseBody.runMode).toBe('manual_only')
    expect(pauseBody.version).toBe(schedBody.version + 1)

    // 6. GET /api/admin/sources reflects latest state & certification; audit rows exist
    const list2Res = await app.request(`${ORIGIN}/api/admin/sources`, {
      method: 'GET',
      headers: adminHeaders(admin.token),
    })
    const list2Body = (await list2Res.json()) as typeof list1Body
    const found2 = list2Body.sources.find((s) => s.id === source.storeSourceId)
    expect(found2?.runMode).toBe('manual_only')
    expect(found2?.certificationState).toBe('certified')
    expect(found2?.version).toBe(pauseBody.version)
    expect(found2?.latestCertification?.scope).toBe('superindo-gate-c4-weekly')

    const auditRows = await db.app`
      select action from private.audit_events
      where subject_id = ${source.storeSourceId}::uuid
        and action in ('source.certified', 'source.run_mode_changed')
      order by recorded_at asc, id asc`
    expect(auditRows.map((r) => String((r as { action: string }).action))).toEqual([
      'source.certified',
      'source.run_mode_changed',
      'source.run_mode_changed',
    ])
  })

  test('accept_tile invalidates a bound tile on bbox clear/edit and preserves it on disposition-only accept', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-tile-bbox-${newId()}`, { admin: true })
    const source = await makeSource(db, { runMode: 'manual_only', publicVisibility: 'public' })
    const pageSourceUrl = `https://official.example.test/tile-bbox-${newId()}.webp`
    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `admin-tile-bbox-${newId()}`,
      revisionManifest: { source: 'admin-tile-bbox', pages: 1 },
      discoveredPages: 1,
      discoveredTiles: 3,
    })
    const page = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9100),
      mimeType: 'image/webp',
      sourceUrl: pageSourceUrl,
      attribution: 'Official Promo',
    })
    const tileIds = [newId(), newId(), newId()]
    const bboxes = [
      [0.1, 0.1, 0.4, 0.4],
      [0.5, 0.1, 0.9, 0.4],
      [0.1, 0.5, 0.4, 0.9],
    ]
    for (let index = 0; index < tileIds.length; index++) {
      await insertSourceTile(db.app, {
        id: tileIds[index]!,
        revisionId: campaign.revisionId,
        pageId: page.pageId,
        tileNo: index + 1,
        disposition: 'accepted',
        evidenceBbox: bboxes[index]!,
      })
    }
    const tasks = await Promise.all(
      tileIds.map((tileId) =>
        openReviewTask(db.app, {
          queue: 'extraction',
          subjectType: 'source_tile',
          subjectId: tileId,
          createdBy: admin.userId,
        })
      )
    )
    async function bindTile(tileId: string, seed: number): Promise<string> {
      const asset = await registerVerifiedAsset(db.app, storage, {
        bytes: syntheticEvidenceBytes(seed),
        mimeType: 'image/webp',
        kind: 'evidence_tile',
        visibility: 'public',
        sourceUrl: pageSourceUrl,
        attribution: 'Official Promo',
      })
      expect(await bindSourceTileTileSha(db.app, { tileId, sha256Hex: asset.sha256Hex })).toBe(true)
      return asset.sha256Hex
    }
    async function decide(tileIndex: number, edits?: Record<string, unknown>) {
      const res = await app.request(
        `${ORIGIN}/api/admin/review/tasks/${tasks[tileIndex]!.taskId}/extraction-decision`,
        {
          method: 'POST',
          headers: adminHeaders(admin.token, true),
          body: JSON.stringify({
            decision: 'accept_tile',
            expectedVersion: 1,
            ...(edits === undefined ? {} : { edits }),
          }),
        }
      )
      expect(res.status).toBe(200)
    }
    async function readTile(tileId: string) {
      const [row] = await db.readonly`
        select encode(tile_sha256, 'hex') as sha, evidence_bbox
        from app.source_tiles where id = ${tileId}::uuid`
      const raw = row as { sha: string | null; evidence_bbox: Array<number | string> | null }
      return {
        sha: raw.sha,
        evidenceBbox: raw.evidence_bbox === null ? null : raw.evidence_bbox.map(Number),
      }
    }

    // 1. clearEvidenceBbox clears bbox and the now-stale bound tile.
    await bindTile(tileIds[0]!, 9101)
    await decide(0, { clearEvidenceBbox: true })
    expect(await readTile(tileIds[0]!)).toEqual({ sha: null, evidenceBbox: null })

    // 2. evidenceBbox: null (schema-allowed clear form) clears both.
    await bindTile(tileIds[1]!, 9102)
    await decide(1, { evidenceBbox: null })
    expect(await readTile(tileIds[1]!)).toEqual({ sha: null, evidenceBbox: null })

    // 3. Disposition-only accept leaves bbox and bound tile untouched.
    const sha3 = await bindTile(tileIds[2]!, 9103)
    await decide(2)
    expect(await readTile(tileIds[2]!)).toEqual({
      sha: sha3,
      evidenceBbox: [0.1, 0.5, 0.4, 0.9],
    })
  })

  test('non-promo OCR flags: list, create with manifest/cost enrichment, reject_tile hook, resolve 200/404/409, and audit events', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-nonpromo-${newId()}`, { admin: true })
    const source = await makeSource(db, { runMode: 'manual_only', publicVisibility: 'hidden' })
    const [sourceRow] = await db.readonly`
      select store_code from app.store_sources where id = ${source.storeSourceId}::uuid`
    const storeCode = String((sourceRow as { store_code: string }).store_code)
    const { modelRelease, runId } = await seedReleaseRun(db, `nonpromo-${newId().slice(0, 8)}`)

    // Revision 1: modern manifest with promoFilter.matchedSignals + cost_ledger row
    const rev1 = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `ig:nonpromo:${newId()}`,
      title: 'IG Post Non-Promo 1',
      revisionManifest: {
        shortCode: 'Dabc999',
        permalink: 'https://www.instagram.com/p/Dabc999/',
        caption: 'Selamat Hari Raya! Tidak ada promo minggu ini.',
        promoFilter: { matchedSignals: ['ucapan hari raya', 'no promo'] },
      },
      discoveredPages: 1,
      discoveredTiles: 1,
    })
    const page1 = await capturePage(db.app, storage, {
      revisionId: rev1.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9201),
      mimeType: 'image/webp',
      sourceUrl: `https://official.example.test/nonpromo-1-${newId()}.webp`,
      attribution: 'Official IG',
    })
    const tile1Id = newId()
    await insertSourceTile(db.app, {
      id: tile1Id,
      revisionId: rev1.revisionId,
      pageId: page1.pageId,
      tileNo: 1,
      disposition: 'quarantined',
    })
    const task1 = await openReviewTask(db.app, {
      queue: 'extraction',
      subjectType: 'source_tile',
      subjectId: tile1Id,
      createdBy: admin.userId,
    })
    await recordProviderCallWithCost(db.app, {
      runId,
      revisionId: rev1.revisionId,
      capability: 'ocr_extract',
      modelReleaseId: modelRelease.id,
      status: 'succeeded',
      inputTokens: 100,
      outputTokens: 50,
      estimatedCostUsd: 0.0125,
      pricingVersion: '2026-12-v1',
    })

    // Revision 2: legacy manifest (no promoFilter, no cost_ledger -> spendUsd must be null)
    const rev2 = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `ig:nonpromo-legacy:${newId()}`,
      title: 'Legacy Manifest Post',
      revisionManifest: { pages: 1 },
      discoveredPages: 1,
      discoveredTiles: 0,
    })
    const page2 = await capturePage(db.app, storage, {
      revisionId: rev2.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9202),
      mimeType: 'image/webp',
      sourceUrl: `https://official.example.test/nonpromo-2-${newId()}.webp`,
      attribution: 'Official IG',
    })

    // Bad query params -> 400
    const badList = await app.request(`${ORIGIN}/api/admin/non-promo-flags?status=bogus`, {
      headers: adminHeaders(admin.token),
    })
    expect(badList.status).toBe(400)

    // Foreign pageId -> 400
    const mismatchRes = await app.request(`${ORIGIN}/api/admin/non-promo-flags`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({
        campaignRevisionId: rev1.revisionId,
        pageId: page2.pageId,
      }),
    })
    expect(mismatchRes.status).toBe(400)

    // Unknown revision -> 404
    const missingRevRes = await app.request(`${ORIGIN}/api/admin/non-promo-flags`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ campaignRevisionId: newId() }),
    })
    expect(missingRevRes.status).toBe(404)

    // Create flag on rev1 (with manifest enrichment & cost sum) -> 201
    const create1Res = await app.request(`${ORIGIN}/api/admin/non-promo-flags`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({
        campaignRevisionId: rev1.revisionId,
        notes: 'Bukan katalog promo',
      }),
    })
    expect(create1Res.status).toBe(201)
    const create1Body = (await create1Res.json()) as {
      id: string
      created: boolean
      storeCode: string
      shortCode: string | null
      permalink: string | null
      caption: string | null
      matchedSignals: string[]
      detectionSource: string
      spendUsd: number | null
      status: string
    }
    expect(create1Body).toMatchObject({
      created: true,
      storeCode,
      shortCode: 'Dabc999',
      permalink: 'https://www.instagram.com/p/Dabc999/',
      caption: 'Selamat Hari Raya! Tidak ada promo minggu ini.',
      matchedSignals: ['ucapan hari raya', 'no promo'],
      detectionSource: 'admin_flag',
      spendUsd: 0.0125,
      status: 'open',
    })

    // Idempotent double-submit on same revision (no tile) -> 200 created: false
    const dupRes = await app.request(`${ORIGIN}/api/admin/non-promo-flags`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ campaignRevisionId: rev1.revisionId }),
    })
    expect(dupRes.status).toBe(200)
    const dupBody = (await dupRes.json()) as { id: string; created: boolean }
    expect(dupBody).toMatchObject({ id: create1Body.id, created: false })

    // Create flag on legacy rev2 -> spendUsd is null (never 0)
    const create2Res = await app.request(`${ORIGIN}/api/admin/non-promo-flags`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ campaignRevisionId: rev2.revisionId }),
    })
    expect(create2Res.status).toBe(201)
    const create2Body = (await create2Res.json()) as {
      id: string
      spendUsd: number | null
      matchedSignals: string[]
      shortCode: string | null
    }
    expect(create2Body.spendUsd).toBeNull()
    expect(create2Body.matchedSignals).toEqual([])
    expect(create2Body.shortCode).toBeNull()

    // reject_tile with reasonCode = 'non_promo_content' records a flag atomically
    const rejectRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${task1.taskId}/extraction-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'reject_tile',
          expectedVersion: 1,
          reasonCode: 'non_promo_content',
          notes: 'Gambar ucapan',
        }),
      }
    )
    expect(rejectRes.status).toBe(200)

    const listOpenRes = await app.request(
      `${ORIGIN}/api/admin/non-promo-flags?status=open&storeCode=${encodeURIComponent(storeCode)}&limit=10`,
      { headers: adminHeaders(admin.token) }
    )
    expect(listOpenRes.status).toBe(200)
    const listOpenBody = (await listOpenRes.json()) as {
      items: Array<{
        id: string
        sourceTileId: string | null
        pageId: string | null
        spendUsd: number | null
      }>
      openCount: number
    }
    expect(listOpenBody.items).toHaveLength(3)
    expect(listOpenBody.openCount).toBeGreaterThanOrEqual(3)
    expect(
      listOpenBody.items.some(
        (item) =>
          item.sourceTileId === tile1Id && item.pageId === page1.pageId && item.spendUsd === 0.0125
      )
    ).toBe(true)

    // Resolve: 404 unknown, 200 filter_updated, 409 double-resolve
    const missingResolve = await app.request(
      `${ORIGIN}/api/admin/non-promo-flags/${newId()}/resolve`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ status: 'acknowledged' }),
      }
    )
    expect(missingResolve.status).toBe(404)

    const resolveRes = await app.request(
      `${ORIGIN}/api/admin/non-promo-flags/${create1Body.id}/resolve`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ status: 'filter_updated', notes: 'Added keyword' }),
      }
    )
    expect(resolveRes.status).toBe(200)
    const resolveBody = (await resolveRes.json()) as {
      status: string
      resolvedBy: string | null
      resolvedAt: string | null
      notes: string | null
    }
    expect(resolveBody.status).toBe('filter_updated')
    expect(resolveBody.resolvedBy).toBe(admin.userId)
    expect(resolveBody.resolvedAt).not.toBeNull()
    expect(resolveBody.notes).toBe('Added keyword')

    const conflictRes = await app.request(
      `${ORIGIN}/api/admin/non-promo-flags/${create1Body.id}/resolve`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ status: 'acknowledged' }),
      }
    )
    expect(conflictRes.status).toBe(409)

    // Verify private.audit_events recorded both actions
    const auditRows = await db.app`
      select action from private.audit_events
      where subject_id = ${create1Body.id}::uuid
        and action in ('review.non_promo_flagged', 'review.non_promo_resolved')
      order by recorded_at asc, id asc`
    expect(auditRows.map((r) => String((r as { action: string }).action))).toEqual([
      'review.non_promo_flagged',
      'review.non_promo_resolved',
    ])

    // Round 1 review regression tests:
    // (1) Real P9-4 Instagram HubManifest fallback keys (hubSlug/hubUrl/pages[0])
    const igRev = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `hijrah-meatshop:ig:DqTest789-${newId().slice(0, 6)}`,
      title: 'IG Operational Notice',
      revisionManifest: {
        hubSlug: 'ig-DqTest789',
        hubUrl: 'https://www.instagram.com/p/DqTest789/',
        pages: [
          {
            pageNo: 1,
            sourceUrl: 'https://www.instagram.com/p/DqTest789/',
            caption: 'Info libur operasional cabang',
          },
        ],
      },
      discoveredPages: 1,
      discoveredTiles: 1,
    })
    const igPage = await capturePage(db.app, storage, {
      revisionId: igRev.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9203),
      mimeType: 'image/webp',
      sourceUrl: `https://official.example.test/nonpromo-ig-${newId()}.webp`,
      attribution: 'Official IG',
    })
    const igTileId = newId()
    await insertSourceTile(db.app, {
      id: igTileId,
      revisionId: igRev.revisionId,
      pageId: igPage.pageId,
      tileNo: 1,
      disposition: 'quarantined',
    })
    const igTask = await openReviewTask(db.app, {
      queue: 'extraction',
      subjectType: 'source_tile',
      subjectId: igTileId,
      createdBy: admin.userId,
    })

    // (2) Tile-level manual flag idempotency (double POST + reject_tile hook)
    const igFlag1Res = await app.request(`${ORIGIN}/api/admin/non-promo-flags`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({
        campaignRevisionId: igRev.revisionId,
        sourceTileId: igTileId,
      }),
    })
    expect(igFlag1Res.status).toBe(201)
    const igFlag1Body = (await igFlag1Res.json()) as {
      id: string
      created: boolean
      shortCode: string | null
      permalink: string | null
      caption: string | null
      pageId: string | null
      sourceTileId: string | null
    }
    expect(igFlag1Body).toMatchObject({
      created: true,
      shortCode: 'DqTest789',
      permalink: 'https://www.instagram.com/p/DqTest789/',
      caption: 'Info libur operasional cabang',
      pageId: igPage.pageId,
      sourceTileId: igTileId,
    })

    const igFlag2Res = await app.request(`${ORIGIN}/api/admin/non-promo-flags`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({
        campaignRevisionId: igRev.revisionId,
        sourceTileId: igTileId,
      }),
    })
    expect(igFlag2Res.status).toBe(200)
    expect((await igFlag2Res.json()) as { id: string; created: boolean }).toMatchObject({
      id: igFlag1Body.id,
      created: false,
    })

    const igRejectRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${igTask.taskId}/extraction-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'reject_tile',
          expectedVersion: 1,
          reasonCode: 'non_promo_content',
          notes: 'Pengumuman libur',
        }),
      }
    )
    expect(igRejectRes.status).toBe(200)

    const igTileRows = await db.readonly`
      select id from app.non_promo_ocr_flags
      where campaign_revision_id = ${igRev.revisionId}::uuid
        and source_tile_id = ${igTileId}::uuid`
    expect(igTileRows).toHaveLength(1)
  })

  test('agent bearer token auth, human-only boundary, audit actor, categories, and manifest context (#1189)', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-agent-human-${newId()}`, { admin: true })
    const agentToken = `agent-secret-${newId()}-${newId()}`
    const agentTokenHash = sha256Hex(agentToken)

    const agentApp = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'admin-agent-test' }),
      ready: readyOk,
      sql: db.app,
      provider: await createOidcProvider({ issuer: issuer.url, clientId: FAKE_ISSUER_CLIENT_ID }),
      redirectUri: `${ORIGIN}/account/callback`,
      publicEvidenceBaseUrl: 'https://cdn.rumaq.invalid',
      adminAgentTokenHash: agentTokenHash,
      storage,
    })

    const bearerHeaders = (token: string, json = false): Record<string, string> => ({
      authorization: `Bearer ${token}`,
      ...(json ? { 'content-type': 'application/json' } : {}),
    })

    const source = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'hidden',
      certificationState: 'uncertified',
    })
    const caption = 'Promo spesial akhir pekan di seluruh cabang!'
    const permalink = 'https://www.instagram.com/p/DAgentTest123/'
    const rev = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `agent-test:ig:DAgentTest123-${newId().slice(0, 6)}`,
      title: 'Agent Test Campaign',
      discoveredPages: 1,
      discoveredTiles: 1,
      revisionManifest: {
        instagramPost: {
          shortCode: 'DAgentTest123',
          permalink,
          caption,
        },
      },
    })
    const page = await capturePage(db.app, storage, {
      revisionId: rev.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(9901),
      mimeType: 'image/webp',
      sourceUrl: permalink,
      attribution: 'Official IG',
    })
    const tileId = newId()
    await insertSourceTile(db.app, {
      id: tileId,
      revisionId: rev.revisionId,
      pageId: page.pageId,
      tileNo: 1,
      disposition: 'quarantined',
      reasonCode: 'low_confidence',
    })
    const task = await openReviewTask(db.app, {
      queue: 'extraction',
      subjectType: 'source_tile',
      subjectId: tileId,
      createdBy: admin.userId,
    })

    // 1. Unconfigured app rejects Bearer token with 401
    const unconfiguredRes = await app.request(`${ORIGIN}/api/admin/review/queues`, {
      method: 'GET',
      headers: bearerHeaders(agentToken),
    })
    expect(unconfiguredRes.status).toBe(401)
    expect(unconfiguredRes.headers.get('cache-control')).toBe('no-store')

    // 2. Invalid, empty, and Bearer+Cookie combo fail closed with 401
    const badTokenRes = await agentApp.request(`${ORIGIN}/api/admin/review/queues`, {
      method: 'GET',
      headers: bearerHeaders('wrong-token'),
    })
    expect(badTokenRes.status).toBe(401)

    const emptyTokenRes = await agentApp.request(`${ORIGIN}/api/admin/review/queues`, {
      method: 'GET',
      headers: { authorization: 'Bearer ' },
    })
    expect(emptyTokenRes.status).toBe(401)

    const mixedGetRes = await agentApp.request(`${ORIGIN}/api/admin/review/queues`, {
      method: 'GET',
      headers: {
        authorization: `Bearer ${agentToken}`,
        cookie: `${ADMIN_SESSION_COOKIE}=${admin.token}`,
      },
    })
    expect(mixedGetRes.status).toBe(401)

    const mixedPostNoOrigin = await agentApp.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/visibility`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${agentToken}`,
          cookie: `${ADMIN_SESSION_COOKIE}=${admin.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ publicVisibility: 'public', expectedVersion: 1 }),
      }
    )
    expect(mixedPostNoOrigin.status).toBe(403)

    const mixedPostWithOrigin = await agentApp.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/visibility`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${agentToken}`,
          cookie: `${ADMIN_SESSION_COOKIE}=${admin.token}`,
          origin: ORIGIN,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ publicVisibility: 'public', expectedVersion: 1 }),
      }
    )
    expect(mixedPostWithOrigin.status).toBe(401)

    // 3. Valid Bearer succeeds on queues, categories, task detail, and pages; NO Set-Cookie emitted
    const queuesRes = await agentApp.request(`${ORIGIN}/api/admin/review/queues`, {
      method: 'GET',
      headers: bearerHeaders(agentToken),
    })
    expect(queuesRes.status).toBe(200)
    expect(queuesRes.headers.get('cache-control')).toBe('no-store')
    expect(queuesRes.headers.getSetCookie()).toEqual([])

    const categoriesRes = await agentApp.request(`${ORIGIN}/api/admin/categories`, {
      method: 'GET',
      headers: bearerHeaders(agentToken),
    })
    expect(categoriesRes.status).toBe(200)
    expect(categoriesRes.headers.getSetCookie()).toEqual([])
    const categoriesBody = (await categoriesRes.json()) as {
      taxonomyVersion: string
      categories: Array<{ slug: string; criteria: string; displayOrder: number }>
    }
    expect(categoriesBody.taxonomyVersion).toBe('v0.4')
    expect(categoriesBody.categories.length).toBeGreaterThan(0)
    expect(categoriesBody.categories[0]).toEqual(
      expect.objectContaining({
        slug: expect.any(String),
        criteria: expect.any(String),
        displayOrder: expect.any(Number),
      })
    )

    const taskDetailRes = await agentApp.request(
      `${ORIGIN}/api/admin/review/tasks/${task.taskId}`,
      { method: 'GET', headers: bearerHeaders(agentToken) }
    )
    expect(taskDetailRes.status).toBe(200)
    expect(taskDetailRes.headers.getSetCookie()).toEqual([])
    const taskDetail = (await taskDetailRes.json()) as {
      campaignContext: { sourceCaption: string | null; sourcePermalink: string | null } | null
    }
    expect(taskDetail.campaignContext?.sourceCaption).toBe(caption)
    expect(taskDetail.campaignContext?.sourcePermalink).toBe(permalink)

    const pagesRes = await agentApp.request(
      `${ORIGIN}/api/admin/revisions/${rev.revisionId}/pages`,
      { method: 'GET', headers: bearerHeaders(agentToken) }
    )
    expect(pagesRes.status).toBe(200)
    expect(pagesRes.headers.getSetCookie()).toEqual([])
    const pagesBody = (await pagesRes.json()) as {
      sourceCaption: string | null
      sourcePermalink: string | null
      pages: Array<unknown>
    }
    expect(pagesBody.sourceCaption).toBe(caption)
    expect(pagesBody.sourcePermalink).toBe(permalink)
    expect(pagesBody.pages.length).toBe(1)

    // 4. Bearer mutation (extraction-decision & visibility) works WITHOUT Origin header and records ADMIN_AGENT_ACTOR_ID
    const visRes = await agentApp.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/visibility`,
      {
        method: 'POST',
        headers: bearerHeaders(agentToken, true),
        body: JSON.stringify({ publicVisibility: 'public', expectedVersion: 1 }),
      }
    )
    expect(visRes.status).toBe(200)
    expect(visRes.headers.getSetCookie()).toEqual([])
    const visBody = (await visRes.json()) as { publicVisibility: string; version: number }
    expect(visBody.publicVisibility).toBe('public')

    const rejectRes = await agentApp.request(
      `${ORIGIN}/api/admin/review/tasks/${task.taskId}/extraction-decision`,
      {
        method: 'POST',
        headers: bearerHeaders(agentToken, true),
        body: JSON.stringify({
          decision: 'reject_tile',
          expectedVersion: 1,
          reasonCode: 'non_promo_content',
          notes: 'Agent rejected non-promo',
        }),
      }
    )
    expect(rejectRes.status).toBe(200)
    expect(rejectRes.headers.getSetCookie()).toEqual([])

    const auditRows = await db.app`
      select action, actor_user_id, actor_role, request_id
      from private.audit_events
      where subject_id in (${source.storeSourceId}::uuid, ${tileId}::uuid)
        and actor_user_id = ${ADMIN_AGENT_ACTOR_ID}::uuid`
    expect(auditRows.length).toBeGreaterThanOrEqual(2)
    expect(auditRows.every((r) => r.request_id === 'admin-agent')).toBe(true)

    // 5. certify and run-mode are blocked (403) for agent bearer token
    const agentCertifyRes = await agentApp.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/certify`,
      {
        method: 'POST',
        headers: bearerHeaders(agentToken, true),
        body: JSON.stringify({ scope: 'agent-attempt', expectedVersion: visBody.version }),
      }
    )
    expect(agentCertifyRes.status).toBe(403)
    expect((await agentCertifyRes.json()) as { error: string }).toMatchObject({
      error: 'forbidden',
    })

    const agentRunModeRes = await agentApp.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/run-mode`,
      {
        method: 'POST',
        headers: bearerHeaders(agentToken, true),
        body: JSON.stringify({ runMode: 'scheduled', expectedVersion: visBody.version }),
      }
    )
    expect(agentRunModeRes.status).toBe(403)
    expect((await agentRunModeRes.json()) as { error: string }).toMatchObject({
      error: 'forbidden',
    })

    // 6. Human admin cookie session still succeeds on certify and run-mode
    const humanCertifyRes = await agentApp.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/certify`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ scope: 'human-certify', expectedVersion: visBody.version }),
      }
    )
    expect(humanCertifyRes.status).toBe(200)
    const certBody = (await humanCertifyRes.json()) as { version: number }

    const humanRunModeRes = await agentApp.request(
      `${ORIGIN}/api/admin/sources/${source.storeSourceId}/run-mode`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ runMode: 'scheduled', expectedVersion: certBody.version }),
      }
    )
    expect(humanRunModeRes.status).toBe(200)
  })

  test('GET /api/admin/pipeline-health enforces auth matrix, validates storeCode, and computes store/revision/run diagnostics (#1193)', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-health-${newId()}`, { admin: true })
    const member = await signInUser(db, `member-health-${newId()}`, { admin: false })
    const agentToken = `health-agent-${newId()}-${newId()}`
    const agentApp = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'admin-health-test' }),
      ready: readyOk,
      sql: db.app,
      provider: await createOidcProvider({ issuer: issuer.url, clientId: FAKE_ISSUER_CLIENT_ID }),
      redirectUri: `${ORIGIN}/account/callback`,
      publicEvidenceBaseUrl: 'https://cdn.rumaq.invalid',
      adminAgentTokenHash: sha256Hex(agentToken),
      storage,
    })

    // Auth matrix: 401 unauthenticated, 403 non-admin
    const unauthRes = await agentApp.request(`${ORIGIN}/api/admin/pipeline-health`)
    expect(unauthRes.status).toBe(401)
    expect(unauthRes.headers.get('cache-control')).toBe('no-store')

    const nonAdminRes = await agentApp.request(`${ORIGIN}/api/admin/pipeline-health`, {
      headers: adminHeaders(member.token),
    })
    expect(nonAdminRes.status).toBe(403)

    // Query param validation: 400 invalid format, 404 unknown storeCode
    const badCodeRes = await agentApp.request(
      `${ORIGIN}/api/admin/pipeline-health?storeCode=INVALID_CODE!`,
      { headers: { authorization: `Bearer ${agentToken}` } }
    )
    expect(badCodeRes.status).toBe(400)
    expect(((await badCodeRes.json()) as { error: string }).error).toBe('bad_request')

    const unknownRes = await agentApp.request(
      `${ORIGIN}/api/admin/pipeline-health?storeCode=nonexistent-store-xyz`,
      { headers: { authorization: `Bearer ${agentToken}` } }
    )
    expect(unknownRes.status).toBe(404)
    expect((await unknownRes.json()) as { error: string; message: string }).toMatchObject({
      error: 'not_found',
      message: 'store source nonexistent-store-xyz does not exist',
    })

    // Multi-revision store setup (katalog published + koran capturing stuck >6h)
    const todayWib = currentWibDate(new Date())
    const [ty, tm, td] = todayWib.split('-').map(Number)
    const upperPlus2 = new Date(Date.UTC(ty!, tm! - 1, td! + 2)).toISOString().slice(0, 10)
    const storeCode = `superindo-health-${newId().slice(0, 8)}`
    const source = await makeSource(db, {
      storeCode,
      runMode: 'manual_only',
      publicVisibility: 'public',
      certificationState: 'certified',
    })

    const pub = await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      campaignTitle: 'Katalog Mingguan',
      campaignValidDuring: { lower: todayWib, upper: upperPlus2 },
      validDuring: { lower: todayWib, upper: upperPlus2 },
      actor: { userId: admin.userId, role: 'admin', requestId: 'health-test' },
    })

    // Add a held tile on a second revision (koran) that is capturing and backdated >6h.
    const stuckRev = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `${storeCode}:koran-stuck`,
      title: 'Koran Weekend',
      revisionManifest: { source: 'fixture', hub: 'koran' },
      discoveredPages: 2,
      discoveredTiles: 2,
    })
    await updateCoverageState(db.app, {
      revisionId: stuckRev.revisionId,
      to: 'capturing',
      expectedVersion: 1,
    })
    const stuckPage = await capturePage(db.app, storage, {
      revisionId: stuckRev.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(7711),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/koran-1',
      attribution: 'Fixture',
    })
    const heldTileId = newId()
    await insertSourceTile(db.app, {
      id: heldTileId,
      revisionId: stuckRev.revisionId,
      pageId: stuckPage.pageId,
      tileNo: 1,
      disposition: 'quarantined',
      reasonCode: 'low_confidence',
    })
    await openReviewTask(db.app, {
      queue: 'extraction',
      subjectType: 'source_tile',
      subjectId: heldTileId,
      createdBy: admin.userId,
    })

    const pr = await registerPipelineRelease(db.app, {
      releaseRef: `health-pipe-${newId().slice(0, 6)}`,
      gitSha: 'deadbeef',
    })
    const mr = await registerModelRelease(db.app, {
      provider: 'google-ai-studio',
      model: 'gemini-4-hydrogen',
      thinkingLevel: 'high',
      pricingVersion: '2026-12-v1',
    })
    const pv = await registerPromptVersion(db.app, {
      promptKey: `health_extract_${newId().slice(0, 6)}`,
      version: `health-v1-${newId().slice(0, 6)}`,
      sha256Hex: sha256Hex('health-prompt'),
      schemaVersion: 'v1',
      schemaSha256Hex: sha256Hex('health-schema'),
    })

    const extractRunId = newId()
    await insertRun(db.app, {
      id: extractRunId,
      commandKind: 'extract',
      pipelineReleaseRef: pr.releaseRef,
      config: { storeCode, revisionId: stuckRev.revisionId },
    })
    await appendRunEvent(db.app, {
      runId: extractRunId,
      eventType: 'artifact.corrupted',
      payload: { kind: 'hash_mismatch' },
    })

    await ingestPageExtraction(db.app, storage, {
      campaignPageId: stuckPage.pageId,
      revisionId: stuckRev.revisionId,
      runId: extractRunId,
      promptVersionId: pv.id,
      modelReleaseId: mr.id,
      pipelineReleaseId: pr.id,
      rawResponseBytes: JSON.stringify({ pageType: 'promo', tiles: [] }),
      providerCall: {
        status: 'succeeded',
        inputTokens: 100,
        outputTokens: 50,
        latencyMs: 500,
        estimatedCostUsd: 0.01,
        pricingVersion: '2026-12-v1',
      },
    })

    await insertNonPromoOcrFlag(db.app, {
      id: newId(),
      storeSourceId: source.storeSourceId,
      campaignRevisionId: stuckRev.revisionId,
      pageId: stuckPage.pageId,
      sourceTileId: null,
      sourceCampaignRef: `${storeCode}:koran-stuck`,
      shortCode: null,
      permalink: null,
      caption: 'Non promo post',
      matchedSignals: ['info_jam_buka'],
      detectionSource: 'auto_zero_tiles',
      spendUsd: 0.01,
      notes: null,
      flaggedBy: null,
    })

    // Fresh capturing revision should NOT count as stuckCapturingCount yet.
    const freshRes = await agentApp.request(
      `${ORIGIN}/api/admin/pipeline-health?storeCode=${storeCode}`,
      { headers: adminHeaders(admin.token) }
    )
    expect(freshRes.status).toBe(200)
    const freshBody = (await freshRes.json()) as {
      asOfWibDate: string
      summary: {
        totalStores: number
        healthyStores: number
        storesWithAnomalies: number
        totalAnomalies: number
      }
      stores: Array<{
        source: { storeCode: string; runnable: boolean }
        activeCampaignCount: number
        liveOfferCount: number
        openNonPromoFlagsCount: number
        openReviewTasksCount: number
        stuckCapturingCount: number
        latestRevision: {
          revisionId: string
          discoveredPages: number
          capturedPages: number
          extractedPages: number
          openTaskCount: number
          heldCount: number
          liveOfferCount: number
        } | null
        recentRevisions: Array<{ revisionId: string; liveOfferCount: number }>
        latestRuns: {
          discover: null
          extract: {
            runId: string
            revisionId: string | null
            quarantined: boolean
            latestEvent: { eventType: string } | null
          } | null
          reprocess: null
        }
        latestScheduledStatus: null
        anomalyFlags: string[]
      }>
    }
    expect(freshBody.asOfWibDate).toBe(todayWib)
    expect(freshBody.stores).toHaveLength(1)
    const freshStore = freshBody.stores[0]!
    expect(freshStore.source.storeCode).toBe(storeCode)
    expect(freshStore.source.runnable).toBe(true)
    expect(freshStore.activeCampaignCount).toBe(1)
    expect(freshStore.liveOfferCount).toBe(1)
    expect(freshStore.openNonPromoFlagsCount).toBe(1)
    // 1 explicit source_tile review task + 1 auto-opened raw_extraction task (schema_failed fixture).
    expect(freshStore.openReviewTasksCount).toBe(2)
    expect(freshStore.stuckCapturingCount).toBe(0)
    expect(freshStore.latestScheduledStatus).toBeNull()
    expect(freshStore.recentRevisions).toHaveLength(2)
    expect(freshStore.latestRevision?.revisionId).toBe(stuckRev.revisionId)
    expect(freshStore.latestRevision?.discoveredPages).toBe(2)
    expect(freshStore.latestRevision?.capturedPages).toBe(1)
    expect(freshStore.latestRevision?.extractedPages).toBe(1)
    expect(freshStore.latestRevision?.openTaskCount).toBe(2)
    expect(freshStore.latestRevision?.heldCount).toBe(1)
    expect(freshStore.latestRevision?.liveOfferCount).toBe(0)
    expect(
      freshStore.recentRevisions.find((r) => r.revisionId === pub.campaignRevisionId)
        ?.liveOfferCount
    ).toBe(1)
    expect(freshStore.latestRuns.extract?.runId).toBe(extractRunId)
    expect(freshStore.latestRuns.extract?.revisionId).toBe(stuckRev.revisionId)
    expect(freshStore.latestRuns.extract?.quarantined).toBe(true)
    expect(freshStore.latestRuns.extract?.latestEvent?.eventType).toBe('artifact.corrupted')
    expect(freshStore.anomalyFlags).toEqual(['open_non_promo_flags', 'run_quarantined'])

    // Backdate capturing revision >6h using rumaq.allow_mutation -> partial_capture_stuck fires.
    await db.migrator.begin(async (tx) => {
      await tx`select set_config('rumaq.allow_mutation', 'on', true)`
      await tx`update app.campaign_revisions set created_at = now() - interval '7 hours' where id = ${stuckRev.revisionId}::uuid`
    })

    const stuckRes = await agentApp.request(
      `${ORIGIN}/api/admin/pipeline-health?storeCode=${storeCode}`,
      { headers: { authorization: `Bearer ${agentToken}` } }
    )
    expect(stuckRes.status).toBe(200)
    const stuckBody = (await stuckRes.json()) as {
      summary: { healthyStores: number; storesWithAnomalies: number; totalAnomalies: number }
      stores: Array<{ stuckCapturingCount: number; anomalyFlags: string[] }>
    }
    expect(stuckBody.stores[0]!.stuckCapturingCount).toBe(1)
    expect(stuckBody.stores[0]!.anomalyFlags).toEqual([
      'partial_capture_stuck',
      'open_non_promo_flags',
      'run_quarantined',
    ])
    expect(stuckBody.summary).toMatchObject({
      healthyStores: 0,
      storesWithAnomalies: 1,
      totalAnomalies: 3,
    })
  })

  test('GET /api/admin/pipeline-health surfaces latestScheduledStatus and toggles last_scheduled_failed (#1193 Slice 2a)', async () => {
    const db = pgDb()
    const agentToken = `health-tick-${newId()}-${newId()}`
    const agentApp = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'admin-health-tick-test' }),
      ready: readyOk,
      sql: db.app,
      provider: await createOidcProvider({ issuer: issuer.url, clientId: FAKE_ISSUER_CLIENT_ID }),
      redirectUri: `${ORIGIN}/account/callback`,
      publicEvidenceBaseUrl: 'https://cdn.rumaq.invalid',
      adminAgentTokenHash: sha256Hex(agentToken),
      storage,
    })

    const storeCode = `tick-health-${newId().slice(0, 8)}`
    const source = await makeSource(db, {
      storeCode,
      runMode: 'manual_only',
      publicVisibility: 'hidden',
      certificationState: 'uncertified',
    })

    // Older failure + newer ok -> latestScheduledStatus is ok, no last_scheduled_failed.
    await recordScheduledTickStatus(db.app, {
      storeSourceId: source.storeSourceId,
      storeCode,
      status: 'sentinel',
      exitCode: 1,
      reason: 'empty_hub',
      sentinelOrErrorCode: 'empty_hub',
      errorMessage: 'old sentinel',
      runModeObserved: 'manual_only',
      durationMs: 1200,
      revisionsFound: 0,
      revisionsSkipped: 0,
      revisionsExtracted: 0,
      offersPublished: 0,
      tilesHeld: 0,
      nonPromoDetected: 0,
      spendUsd: 0,
      maxSpendUsd: 1,
      callsUsed: 0,
      pipelineReleaseRef: 'pipe@1',
      recordedAt: '2026-12-28T01:00:00Z',
    })
    const okTick = await recordScheduledTickStatus(db.app, {
      storeSourceId: source.storeSourceId,
      storeCode,
      status: 'ok',
      exitCode: 0,
      reason: 'ok',
      sentinelOrErrorCode: null,
      errorMessage: null,
      runModeObserved: 'manual_only',
      durationMs: 4200,
      revisionsFound: 1,
      revisionsSkipped: 0,
      revisionsExtracted: 1,
      offersPublished: 12,
      tilesHeld: 0,
      nonPromoDetected: 0,
      spendUsd: 0.08,
      maxSpendUsd: 1.5,
      callsUsed: 2,
      pipelineReleaseRef: 'pipe@2',
      recordedAt: '2026-12-28T02:00:00Z',
    })

    const okRes = await agentApp.request(
      `${ORIGIN}/api/admin/pipeline-health?storeCode=${storeCode}`,
      { headers: { authorization: `Bearer ${agentToken}` } }
    )
    expect(okRes.status).toBe(200)
    const okBody = (await okRes.json()) as {
      stores: Array<{
        latestScheduledStatus: {
          id: string
          status: string
          spendUsd: number
          maxSpendUsd: number | null
          offersPublished: number
        } | null
        anomalyFlags: string[]
      }>
    }
    expect(okBody.stores[0]!.latestScheduledStatus?.id).toBe(okTick.id)
    expect(okBody.stores[0]!.latestScheduledStatus?.status).toBe('ok')
    expect(okBody.stores[0]!.latestScheduledStatus?.spendUsd).toBe(0.08)
    expect(okBody.stores[0]!.latestScheduledStatus?.maxSpendUsd).toBe(1.5)
    expect(okBody.stores[0]!.latestScheduledStatus?.offersPublished).toBe(12)
    expect(okBody.stores[0]!.anomalyFlags).toEqual([])

    // Newer failure -> last_scheduled_failed fires.
    const failTick = await recordScheduledTickStatus(db.app, {
      storeSourceId: source.storeSourceId,
      storeCode,
      status: 'budget_aborted',
      exitCode: 3,
      reason: 'budget_aborted',
      sentinelOrErrorCode: 'budget_aborted',
      errorMessage: 'cap\u0000hit\n',
      runModeObserved: 'manual_only',
      durationMs: 9000,
      revisionsFound: 1,
      revisionsSkipped: 0,
      revisionsExtracted: 0,
      offersPublished: 0,
      tilesHeld: 0,
      nonPromoDetected: 0,
      spendUsd: 1.5,
      maxSpendUsd: 1.5,
      callsUsed: 5,
      pipelineReleaseRef: 'pipe@3',
      recordedAt: '2026-12-28T03:00:00Z',
    })
    const failRes = await agentApp.request(
      `${ORIGIN}/api/admin/pipeline-health?storeCode=${storeCode}`,
      { headers: { authorization: `Bearer ${agentToken}` } }
    )
    expect(failRes.status).toBe(200)
    const failBody = (await failRes.json()) as {
      stores: Array<{
        latestScheduledStatus: { id: string; status: string; errorMessage: string | null } | null
        anomalyFlags: string[]
      }>
    }
    expect(failBody.stores[0]!.latestScheduledStatus?.id).toBe(failTick.id)
    expect(failBody.stores[0]!.latestScheduledStatus?.status).toBe('budget_aborted')
    expect(failBody.stores[0]!.latestScheduledStatus?.errorMessage).toBe('caphit')
    expect(failBody.stores[0]!.anomalyFlags).toEqual(['last_scheduled_failed'])

    // Newer noop -> clears last_scheduled_failed.
    await recordScheduledTickStatus(db.app, {
      storeSourceId: source.storeSourceId,
      storeCode,
      status: 'noop',
      exitCode: 0,
      reason: 'noop_unchanged',
      sentinelOrErrorCode: null,
      errorMessage: null,
      runModeObserved: 'manual_only',
      durationMs: 800,
      revisionsFound: 0,
      revisionsSkipped: 0,
      revisionsExtracted: 0,
      offersPublished: 0,
      tilesHeld: 0,
      nonPromoDetected: 0,
      spendUsd: 0,
      maxSpendUsd: null,
      callsUsed: 0,
      pipelineReleaseRef: 'pipe@3',
      recordedAt: '2026-12-28T04:00:00Z',
    })
    const noopRes = await agentApp.request(
      `${ORIGIN}/api/admin/pipeline-health?storeCode=${storeCode}`,
      { headers: { authorization: `Bearer ${agentToken}` } }
    )
    expect(noopRes.status).toBe(200)
    const noopBody = (await noopRes.json()) as {
      stores: Array<{ latestScheduledStatus: { status: string } | null; anomalyFlags: string[] }>
    }
    expect(noopBody.stores[0]!.latestScheduledStatus?.status).toBe('noop')
    expect(noopBody.stores[0]!.anomalyFlags).toEqual([])
  })

  test('admin products lookup, detail, post-publish categorySlug PATCH (ETag bust), and atomic duplicate merge (#1194)', async () => {
    const db = pgDb()
    const admin = await signInUser(db, 'merge-admin', { admin: true })
    const userA = await signInUser(db, 'merge-user-a')
    const userB = await signInUser(db, 'merge-user-b')
    const agentToken = `merge-agent-${newId()}-${newId()}`
    const agentTokenHash = sha256Hex(agentToken)
    const app = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'admin-merge-test' }),
      ready: readyOk,
      sql: db.app,
      provider: await createOidcProvider({ issuer: issuer.url, clientId: FAKE_ISSUER_CLIENT_ID }),
      redirectUri: `${ORIGIN}/account/callback`,
      publicEvidenceBaseUrl: 'https://media.rumaq.test',
      adminAgentTokenHash: agentTokenHash,
      storage,
    })
    const bearer = (json = false): Record<string, string> => ({
      authorization: `Bearer ${agentToken}`,
      ...(json ? { 'content-type': 'application/json' } : {}),
    })

    // Seed two store sources: one public, one hidden (later)
    const pubSource = await makeSource(db, {
      publicVisibility: 'public',
      runMode: 'manual_only',
    })
    const hiddenSource = await makeSource(db, {
      publicVisibility: 'public',
      runMode: 'manual_only',
    })

    const imgSha = await registerVerifiedAsset(db.app, storage, {
      bytes: makeSyntheticPng(16, 12),
      mimeType: 'image/png',
      kind: 'product_image',
      visibility: 'public',
      sourceUrl: 'https://example.test/merge-img',
      attribution: 'Test',
    })

    const srcId = newId()
    const dstId = newId()
    const thirdId = newId()
    const unapprovedId = newId()
    const catSlug = 'sapi-beef'
    const otherCatSlug = 'ayam-unggas'

    await insertProduct(db.app, {
      id: srcId,
      name: 'Daging Rendang Segar Duplikat',
      brand: 'TokoDaging',
      sizeLabel: '500 g',
      sizeValue: 500,
      sizeUnit: 'g',
      packCount: 1,
      categorySlug: catSlug,
      imageSha256Hex: imgSha.sha256Hex,
      imageKind: 'exact_packshot',
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })
    await insertProduct(db.app, {
      id: dstId,
      name: 'Daging Rendang Segar Utama',
      brand: 'TokoDaging',
      sizeLabel: '500 g',
      sizeValue: 500,
      sizeUnit: 'g',
      packCount: 1,
      categorySlug: null,
      imageSha256Hex: null,
      imageKind: null,
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })
    await insertProduct(db.app, {
      id: thirdId,
      name: 'Produk Ketiga Konflik',
      brand: 'TokoLain',
      sizeLabel: '500 g',
      sizeValue: 500,
      sizeUnit: 'g',
      packCount: 1,
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })
    await insertProduct(db.app, {
      id: unapprovedId,
      name: 'Belum Disetujui',
      brand: 'TokoLain',
    })

    // Seed category suggestion + open category review task on srcId
    await recordCategorySuggestion(db.app, {
      productId: srcId,
      suggestedSlug: catSlug,
      confidence: 0.65,
    })

    // Seed pending category suggestion + open category task and pending image candidate on dstId
    // (must be resolved/rejected automatically when srcId backfills dstId's null category & image)
    await recordCategorySuggestion(db.app, {
      productId: dstId,
      suggestedSlug: otherCatSlug,
      confidence: 0.62,
    })
    const dstPendingImgSha = await registerVerifiedAsset(db.app, storage, {
      bytes: makeSyntheticPng(20, 14),
      mimeType: 'image/png',
      kind: 'product_image',
      visibility: 'public',
      sourceUrl: 'https://example.test/merge-dst-pending-img',
      attribution: 'Test',
    })
    const dstPendingImgCandId = newId()
    await db.app`
      insert into app.product_image_candidates
        (id, target_type, product_id, sha256, source, source_url, attribution, brand_match_status, image_kind, width, height, status)
      values
        (${dstPendingImgCandId}::uuid, 'product', ${dstId}::uuid, ${Buffer.from(dstPendingImgSha.sha256Hex, 'hex')}::bytea, 'open_food_facts', 'https://example.test/merge-dst-pending-img', 'Test', 'matched', 'exact_packshot', 20, 14, 'pending')`

    // Seed an active alias on srcId
    const srcAliasTask = await openReviewTask(db.app, {
      queue: 'identity',
      subjectType: 'product',
      subjectId: srcId,
    })
    const srcAliasDecId = newId()
    await db.app`update app.review_tasks set state = 'decided' where id = ${srcAliasTask.taskId}::uuid`
    await db.app`
      insert into app.review_decisions (id, task_id, decision, actor_user_id, expected_version)
      values (${srcAliasDecId}::uuid, ${srcAliasTask.taskId}::uuid, 'approve_alias', ${admin.userId}::uuid, 1)`
    await db.app`
      insert into app.product_aliases
        (id, product_id, retailer_id, raw_alias, normalized_alias, size_value, size_unit, pack_count, approved_by, decision_id)
      values
        (${newId()}::uuid, ${srcId}::uuid, ${pubSource.retailerId}::uuid, 'Rendang Promo Typo', 'rendang promo typo', 500, 'g', 1, ${admin.userId}::uuid, ${srcAliasDecId}::uuid)`

    // Seed campaigns, revisions, pages, tiles, and 4 offers on srcId:
    //   1. liveOffer (public source, live pointer)
    //   2. withdrawnOffer (public source, withdrawn pointer — must stay withdrawn!)
    //   3. hiddenStoreOffer (source later set hidden — must stay hidden, no 409!)
    //   4. pendingOffer (pending_review offer_version — repointed directly)
    const pubCamp = await registerCampaign(db.app, {
      storeSourceId: pubSource.storeSourceId,
      sourceCampaignRef: `merge-pub-camp-${newId().slice(0, 6)}`,
      title: 'Merge Pub Camp',
      discoveredPages: 1,
      discoveredTiles: 3,
      revisionManifest: {},
    })
    const pubPage = await capturePage(db.app, storage, {
      revisionId: pubCamp.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(11941),
      mimeType: 'image/jpeg',
      sourceUrl: 'https://example.test/merge-page-1',
      attribution: 'Test',
    })
    const tLive = newId()
    const tWithdrawn = newId()
    const tPending = newId()
    await insertSourceTile(db.app, {
      id: tLive,
      revisionId: pubCamp.revisionId,
      pageId: pubPage.pageId,
      tileNo: 1,
      disposition: 'accepted',
    })
    await insertSourceTile(db.app, {
      id: tWithdrawn,
      revisionId: pubCamp.revisionId,
      pageId: pubPage.pageId,
      tileNo: 2,
      disposition: 'accepted',
    })
    await insertSourceTile(db.app, {
      id: tPending,
      revisionId: pubCamp.revisionId,
      pageId: pubPage.pageId,
      tileNo: 3,
      disposition: 'accepted',
    })
    await db.app`update app.campaign_revisions set coverage_state = 'capturing' where id = ${pubCamp.revisionId}::uuid`
    await db.app`update app.campaign_revisions set coverage_state = 'complete' where id = ${pubCamp.revisionId}::uuid`

    const today = new Date().toISOString().slice(0, 10)
    const nextMonth = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)

    const liveOfferId = newId()
    const liveOvId = newId()
    await db.app`insert into app.offers (id, source_tile_id, source_line) values (${liveOfferId}::uuid, ${tLive}::uuid, 1)`
    await db.app`
      insert into app.offer_versions (id, offer_id, offer_seq, campaign_revision_id, product_id, state, valid_during)
      values (${liveOvId}::uuid, ${liveOfferId}::uuid, 1, ${pubCamp.revisionId}::uuid, ${srcId}::uuid, 'draft', daterange(${today}::date, ${nextMonth}::date, '[)'))`
    await db.app`insert into app.offer_version_prices (offer_version_id, basis, amount) values (${liveOvId}::uuid, 'shelf', 65000)`
    await db.app`insert into app.offer_version_regions (offer_version_id, retailer_region_id) values (${liveOvId}::uuid, ${pubSource.regionId}::uuid)`
    await db.app`insert into app.offer_version_evidence (offer_version_id, sha256) values (${liveOvId}::uuid, ${Buffer.from(pubPage.sha256Hex, 'hex')}::bytea)`
    await db.app`update app.offer_versions set state = 'pending_review' where id = ${liveOvId}::uuid`
    await db.app`update app.offer_versions set state = 'accepted', decided_by = ${admin.userId}::uuid, decided_at = now() where id = ${liveOvId}::uuid`

    const withdrawnOfferId = newId()
    const withdrawnOvId = newId()
    await db.app`insert into app.offers (id, source_tile_id, source_line) values (${withdrawnOfferId}::uuid, ${tWithdrawn}::uuid, 1)`
    await db.app`
      insert into app.offer_versions (id, offer_id, offer_seq, campaign_revision_id, product_id, state, valid_during)
      values (${withdrawnOvId}::uuid, ${withdrawnOfferId}::uuid, 1, ${pubCamp.revisionId}::uuid, ${srcId}::uuid, 'draft', daterange(${today}::date, ${nextMonth}::date, '[)'))`
    await db.app`insert into app.offer_version_prices (offer_version_id, basis, amount) values (${withdrawnOvId}::uuid, 'shelf', 60000)`
    await db.app`insert into app.offer_version_regions (offer_version_id, retailer_region_id) values (${withdrawnOvId}::uuid, ${pubSource.regionId}::uuid)`
    await db.app`insert into app.offer_version_evidence (offer_version_id, sha256) values (${withdrawnOvId}::uuid, ${Buffer.from(pubPage.sha256Hex, 'hex')}::bytea)`
    await db.app`update app.offer_versions set state = 'pending_review' where id = ${withdrawnOvId}::uuid`
    await db.app`update app.offer_versions set state = 'accepted', decided_by = ${admin.userId}::uuid, decided_at = now() where id = ${withdrawnOvId}::uuid`

    const pendingOfferId = newId()
    const pendingOvId = newId()
    await db.app`insert into app.offers (id, source_tile_id, source_line) values (${pendingOfferId}::uuid, ${tPending}::uuid, 1)`
    await db.app`
      insert into app.offer_versions (id, offer_id, offer_seq, campaign_revision_id, product_id, state, valid_during)
      values (${pendingOvId}::uuid, ${pendingOfferId}::uuid, 1, ${pubCamp.revisionId}::uuid, ${srcId}::uuid, 'draft', daterange(${today}::date, ${nextMonth}::date, '[)'))`
    await db.app`insert into app.offer_version_prices (offer_version_id, basis, amount) values (${pendingOvId}::uuid, 'shelf', 62000)`
    await db.app`update app.offer_versions set state = 'pending_review' where id = ${pendingOvId}::uuid`

    // Hidden store offer
    const hidCamp = await registerCampaign(db.app, {
      storeSourceId: hiddenSource.storeSourceId,
      sourceCampaignRef: `merge-hid-camp-${newId().slice(0, 6)}`,
      title: 'Merge Hid Camp',
      discoveredPages: 1,
      discoveredTiles: 1,
      revisionManifest: {},
    })
    const hidPage = await capturePage(db.app, storage, {
      revisionId: hidCamp.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(11942),
      mimeType: 'image/jpeg',
      sourceUrl: 'https://example.test/merge-page-2',
      attribution: 'Test',
    })
    const tHid = newId()
    await insertSourceTile(db.app, {
      id: tHid,
      revisionId: hidCamp.revisionId,
      pageId: hidPage.pageId,
      tileNo: 1,
      disposition: 'accepted',
    })
    await db.app`update app.campaign_revisions set coverage_state = 'capturing' where id = ${hidCamp.revisionId}::uuid`
    await db.app`update app.campaign_revisions set coverage_state = 'complete' where id = ${hidCamp.revisionId}::uuid`
    const hidOfferId = newId()
    const hidOvId = newId()
    await db.app`insert into app.offers (id, source_tile_id, source_line) values (${hidOfferId}::uuid, ${tHid}::uuid, 1)`
    await db.app`
      insert into app.offer_versions (id, offer_id, offer_seq, campaign_revision_id, product_id, state, valid_during)
      values (${hidOvId}::uuid, ${hidOfferId}::uuid, 1, ${hidCamp.revisionId}::uuid, ${srcId}::uuid, 'draft', daterange(${today}::date, ${nextMonth}::date, '[)'))`
    await db.app`insert into app.offer_version_prices (offer_version_id, basis, amount) values (${hidOvId}::uuid, 'shelf', 64000)`
    await db.app`insert into app.offer_version_regions (offer_version_id, retailer_region_id) values (${hidOvId}::uuid, ${hiddenSource.regionId}::uuid)`
    await db.app`insert into app.offer_version_evidence (offer_version_id, sha256) values (${hidOvId}::uuid, ${Buffer.from(hidPage.sha256Hex, 'hex')}::bytea)`
    await db.app`update app.offer_versions set state = 'pending_review' where id = ${hidOvId}::uuid`
    await db.app`update app.offer_versions set state = 'accepted', decided_by = ${admin.userId}::uuid, decided_at = now() where id = ${hidOvId}::uuid`

    // Publish all three accepted offers via admin batch API, then withdraw withdrawnOffer and hide hiddenSource
    const draftRes = await app.request(`${ORIGIN}/api/admin/publication-batches`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({
        items: [
          { offerId: liveOfferId, offerVersionId: liveOvId, action: 'publish' },
          { offerId: withdrawnOfferId, offerVersionId: withdrawnOvId, action: 'publish' },
          { offerId: hidOfferId, offerVersionId: hidOvId, action: 'publish' },
        ],
      }),
    })
    expect(draftRes.status).toBe(201)
    const draftBody = (await draftRes.json()) as {
      batch: { id: string; version: number; manifestHashHex: string }
    }
    const appRes = await app.request(
      `${ORIGIN}/api/admin/publication-batches/${draftBody.batch.id}/approve`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ expectedVersion: draftBody.batch.version }),
      }
    )
    expect(appRes.status).toBe(200)
    const appBody = (await appRes.json()) as { version: number; manifestHashHex: string }
    const comRes = await app.request(
      `${ORIGIN}/api/admin/publication-batches/${draftBody.batch.id}/commit`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          expectedVersion: appBody.version,
          expectedManifestHashHex: appBody.manifestHashHex,
        }),
      }
    )
    expect(comRes.status).toBe(200)

    // Hide withdrawnOffer
    const hideOfferRes = await app.request(`${ORIGIN}/api/admin/offers/${withdrawnOfferId}/hide`, {
      method: 'POST',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ notes: 'test-withdrawn' }),
    })
    expect(hideOfferRes.status).toBe(200)
    const withdrawnBefore = (
      await db.app`select withdrawn_at, withdrawn_by_batch_id from app.published_current where offer_id = ${withdrawnOfferId}::uuid`
    )[0] as { withdrawn_at: Date; withdrawn_by_batch_id: string }

    // Set hiddenSource public_visibility = hidden
    const curHidSrc = await getStoreSource(db.app, hiddenSource.storeSourceId)
    const hideSrcRes = await app.request(
      `${ORIGIN}/api/admin/sources/${hiddenSource.storeSourceId}/visibility`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ publicVisibility: 'hidden', expectedVersion: curHidSrc!.version }),
      }
    )
    expect(hideSrcRes.status).toBe(200)

    // Seed personal-state rows across User A, User B, and Household B
    await db.migrator.begin(async (tx) => {
      await tx`select set_config('rumaq.user_id', ${userA.userId}, true)`
      const wlA = newId()
      const listA = newId()
      await tx`insert into private.watchlists (id, user_id, name, is_default) values (${wlA}::uuid, ${userA.userId}::uuid, 'Default', true)`
      await tx`insert into private.watchlist_items (id, user_id, watchlist_id, kind, product_id) values (${newId()}::uuid, ${userA.userId}::uuid, ${wlA}::uuid, 'product', ${srcId}::uuid)`
      await tx`insert into private.lists (id, user_id, name) values (${listA}::uuid, ${userA.userId}::uuid, 'List A')`
      await tx`insert into private.list_items (id, user_id, list_id, kind, product_id, note) values (${newId()}::uuid, ${userA.userId}::uuid, ${listA}::uuid, 'product', ${srcId}::uuid, 'keep-note')`
      await tx`insert into private.list_items (id, user_id, list_id, kind, offer_id, product_id) values (${newId()}::uuid, ${userA.userId}::uuid, ${listA}::uuid, 'offer', ${liveOfferId}::uuid, ${srcId}::uuid)`
    })
    const householdB = newId()
    await db.migrator.begin(async (tx) => {
      await tx`select set_config('rumaq.user_id', ${userB.userId}, true)`
      const wlB = newId()
      await tx`insert into private.watchlists (id, user_id, name, is_default) values (${wlB}::uuid, ${userB.userId}::uuid, 'Default', true)`
      await tx`insert into private.watchlist_items (id, user_id, watchlist_id, kind, product_id) values
        (${newId()}::uuid, ${userB.userId}::uuid, ${wlB}::uuid, 'product', ${srcId}::uuid),
        (${newId()}::uuid, ${userB.userId}::uuid, ${wlB}::uuid, 'product', ${dstId}::uuid)`
      await tx`insert into private.households (id) values (${householdB}::uuid)`
      await tx`insert into private.pantry_items (id, household_id, name, quantity, status, storage_location, product_id, created_by_user_id, updated_by_user_id)
        values (${newId()}::uuid, ${householdB}::uuid, 'Rendang', 1, 'active', 'freezer', ${srcId}::uuid, ${userB.userId}::uuid, ${userB.userId}::uuid)`
    })

    // 1. Auth checks + GET /api/admin/products filters (alias, UUID, uncategorized)
    expect((await app.request(`${ORIGIN}/api/admin/products`)).status).toBe(401)
    expect(
      (
        await app.request(`${ORIGIN}/api/admin/products`, {
          headers: adminHeaders(userA.token),
        })
      ).status
    ).toBe(403)

    const byAliasRes = await app.request(
      `${ORIGIN}/api/admin/products?q=${encodeURIComponent('Rendang Promo Typo')}`,
      { headers: bearer() }
    )
    expect(byAliasRes.status).toBe(200)
    const byAliasBody = (await byAliasRes.json()) as {
      items: Array<{
        id: string
        liveOfferCount: number
        hiddenOfferCount: number
        activeAliasCount: number
      }>
      total: number
    }
    expect(byAliasBody.items.map((i) => i.id)).toEqual([srcId])
    expect(byAliasBody.items[0]!.liveOfferCount).toBe(2) // liveOffer + hidOffer (non-withdrawn pointer)
    expect(byAliasBody.items[0]!.hiddenOfferCount).toBe(1)
    expect(byAliasBody.items[0]!.activeAliasCount).toBe(1)

    const byUuidRes = await app.request(`${ORIGIN}/api/admin/products?q=${dstId}`, {
      headers: adminHeaders(admin.token),
    })
    expect(byUuidRes.status).toBe(200)
    expect(
      ((await byUuidRes.json()) as { items: Array<{ id: string }> }).items.map((i) => i.id)
    ).toEqual([dstId])

    const uncatRes = await app.request(`${ORIGIN}/api/admin/products?categorySlug=uncategorized`, {
      headers: bearer(),
    })
    expect(uncatRes.status).toBe(200)
    const uncatIds = ((await uncatRes.json()) as { items: Array<{ id: string }> }).items.map(
      (i) => i.id
    )
    expect(uncatIds).toContain(dstId)
    expect(uncatIds).not.toContain(srcId)

    // 2. GET /api/admin/products/:productId
    expect(
      (await app.request(`${ORIGIN}/api/admin/products/${newId()}`, { headers: bearer() })).status
    ).toBe(404)
    const detailRes = await app.request(`${ORIGIN}/api/admin/products/${srcId}`, {
      headers: bearer(),
    })
    expect(detailRes.status).toBe(200)
    const detailBody = (await detailRes.json()) as {
      product: { id: string; version: number; taxonomyVersion: string }
      counts: {
        liveOfferCount: number
        hiddenOfferCount: number
        pendingOfferCount: number
        activeAliasCount: number
      }
      aliases: Array<{ rawAlias: string }>
      recentOffers: Array<{ offerId: string; pointerStatus: string }>
    }
    expect(detailBody.product.id).toBe(srcId)
    expect(detailBody.counts.liveOfferCount).toBe(2)
    expect(detailBody.counts.hiddenOfferCount).toBe(1)
    expect(detailBody.counts.pendingOfferCount).toBe(1)
    expect(detailBody.aliases[0]?.rawAlias).toBe('Rendang Promo Typo')

    // 3. PATCH /api/admin/products/:productId invalid category -> 400, valid category -> 200 + ETag bust
    const badCatRes = await app.request(`${ORIGIN}/api/admin/products/${srcId}`, {
      method: 'PATCH',
      headers: bearer(true),
      body: JSON.stringify({ expectedVersion: 1, categorySlug: 'not-a-real-slug' }),
    })
    expect(badCatRes.status).toBe(400)

    const etagBeforeRes = await app.request(`${ORIGIN}/api/v1/offers`)
    const etagBefore = etagBeforeRes.headers.get('etag')

    const patchCatRes = await app.request(`${ORIGIN}/api/admin/products/${srcId}`, {
      method: 'PATCH',
      headers: bearer(true),
      body: JSON.stringify({ expectedVersion: 1, categorySlug: otherCatSlug }),
    })
    expect(patchCatRes.status).toBe(200)
    const patchCatBody = (await patchCatRes.json()) as {
      product: {
        categorySlug: string | null
        version: number
        taxonomyVersion: string
        mergedIntoProductId: string | null
      }
    }
    expect(patchCatBody.product.categorySlug).toBe(otherCatSlug)
    expect(patchCatBody.product.version).toBe(2)
    expect(patchCatBody.product.taxonomyVersion).toBe('v0.4')
    expect(patchCatBody.product.mergedIntoProductId).toBeNull()

    const etagAfterRes = await app.request(`${ORIGIN}/api/v1/offers`)
    expect(etagAfterRes.headers.get('etag')).not.toBe(etagBefore)

    // Verify pending category suggestion & open task on srcId were decided/closed
    const sugRow = (
      await db.app`select status from app.category_suggestions where product_id = ${srcId}::uuid`
    )[0] as { status: string }
    expect(sugRow.status).toBe('overridden')

    // Patch back to catSlug so backfill check verifies catSlug
    const patchBackRes = await app.request(`${ORIGIN}/api/admin/products/${srcId}`, {
      method: 'PATCH',
      headers: bearer(true),
      body: JSON.stringify({ expectedVersion: 2, categorySlug: catSlug }),
    })
    expect(patchBackRes.status).toBe(200)

    // 4. Merge validation errors: self-merge (400), missing (404), version conflict (409), unapproved target (409)
    expect(
      (
        await app.request(`${ORIGIN}/api/admin/products/${srcId}/merge`, {
          method: 'POST',
          headers: bearer(true),
          body: JSON.stringify({
            targetProductId: srcId,
            expectedSourceVersion: 3,
            expectedTargetVersion: 3,
          }),
        })
      ).status
    ).toBe(400)
    expect(
      (
        await app.request(`${ORIGIN}/api/admin/products/${newId()}/merge`, {
          method: 'POST',
          headers: bearer(true),
          body: JSON.stringify({
            targetProductId: dstId,
            expectedSourceVersion: 1,
            expectedTargetVersion: 1,
          }),
        })
      ).status
    ).toBe(404)
    const verConflictRes = await app.request(`${ORIGIN}/api/admin/products/${srcId}/merge`, {
      method: 'POST',
      headers: bearer(true),
      body: JSON.stringify({
        targetProductId: dstId,
        expectedSourceVersion: 99,
        expectedTargetVersion: 1,
      }),
    })
    expect(verConflictRes.status).toBe(409)
    expect(((await verConflictRes.json()) as { error: string }).error).toBe('version_conflict')

    const unappRes = await app.request(`${ORIGIN}/api/admin/products/${srcId}/merge`, {
      method: 'POST',
      headers: bearer(true),
      body: JSON.stringify({
        targetProductId: unapprovedId,
        expectedSourceVersion: 3,
        expectedTargetVersion: 1,
      }),
    })
    expect(unappRes.status).toBe(409)
    expect(((await unappRes.json()) as { error: string }).error).toBe('conflict')

    // 5. Execute atomic merge via admin-agent Bearer token (no Origin header)
    const mergeRes = await app.request(`${ORIGIN}/api/admin/products/${srcId}/merge`, {
      method: 'POST',
      headers: bearer(true),
      body: JSON.stringify({
        targetProductId: dstId,
        expectedSourceVersion: 3,
        expectedTargetVersion: 1,
        notes: 'Duplicate SKU cleanup',
      }),
    })
    expect(mergeRes.status).toBe(200)
    const mergeBody = (await mergeRes.json()) as {
      sourceProductId: string
      targetProductId: string
      sourceVersion: number
      targetVersion: number
      decisionId: string
      publicationBatchId: string | null
      repointed: {
        liveOffersPublished: number
        hiddenOrNonPublicOffersRepointed: number
        pendingOfferVersionsRepointed: number
        aliasesMigrated: number
        sourceAliasCreated: boolean
        imageCandidatesRejected: number
        openProductTasksClosed: number
        watchlistItemsRepointed: number
        watchlistItemsDeduped: number
        listItemsRepointed: number
        pantryItemsRepointed: number
      }
      backfilledOnTarget: {
        categorySlug: string | null
        imageSha256Hex: string | null
      }
      targetProduct: { categorySlug: string | null; imageSha256Hex: string | null; version: number }
    }
    expect(mergeBody.publicationBatchId).not.toBeNull()
    expect(mergeBody.repointed.liveOffersPublished).toBe(1)
    expect(mergeBody.repointed.hiddenOrNonPublicOffersRepointed).toBe(2) // withdrawnOffer + hidOffer
    expect(mergeBody.repointed.pendingOfferVersionsRepointed).toBe(1)
    expect(mergeBody.repointed.aliasesMigrated).toBe(1)
    expect(mergeBody.repointed.sourceAliasCreated).toBe(true)
    expect(mergeBody.repointed.imageCandidatesRejected).toBe(1) // target pending image candidate rejected on backfill
    expect(mergeBody.repointed.openProductTasksClosed).toBe(1) // target open category task closed on backfill
    expect(mergeBody.repointed.watchlistItemsRepointed).toBe(1)
    expect(mergeBody.repointed.watchlistItemsDeduped).toBe(1)
    expect(mergeBody.repointed.listItemsRepointed).toBe(2)
    expect(mergeBody.repointed.pantryItemsRepointed).toBe(1)
    expect(mergeBody.backfilledOnTarget).toEqual({
      categorySlug: catSlug,
      imageSha256Hex: imgSha.sha256Hex,
    })
    expect(mergeBody.targetProduct.categorySlug).toBe(catSlug)
    expect(mergeBody.targetProduct.imageSha256Hex).toBe(imgSha.sha256Hex)

    // Verify target's orphaned category task, pending suggestion, and pending image candidate were resolved/rejected on backfill
    const dstSugRow = (
      await db.app`select status from app.category_suggestions where product_id = ${dstId}::uuid`
    )[0] as { status: string }
    expect(dstSugRow.status).toBe('overridden')
    const dstOpenCatTasks = await db.app`
      select id from app.review_tasks
      where queue = 'category' and subject_type = 'product' and subject_id = ${dstId}::uuid and state = 'open'`
    expect(dstOpenCatTasks).toHaveLength(0)
    const dstImgCandRow = (
      await db.app`select status, decision_id from app.product_image_candidates where id = ${dstPendingImgCandId}::uuid`
    )[0] as { status: string; decision_id: string | null }
    expect(dstImgCandRow).toEqual({ status: 'rejected', decision_id: mergeBody.decisionId })

    // Verify withdrawn pointer stayed withdrawn!
    const withdrawnAfter = (
      await db.app`select withdrawn_at, withdrawn_by_batch_id, offer_version_id from app.published_current where offer_id = ${withdrawnOfferId}::uuid`
    )[0] as { withdrawn_at: Date; withdrawn_by_batch_id: string; offer_version_id: string }
    expect(new Date(withdrawnAfter.withdrawn_at).getTime()).toBe(
      new Date(withdrawnBefore.withdrawn_at).getTime()
    )
    expect(withdrawnAfter.withdrawn_by_batch_id).toBe(withdrawnBefore.withdrawn_by_batch_id)
    expect(withdrawnAfter.offer_version_id).not.toBe(withdrawnOvId)

    // Verify old accepted version was superseded (immutable) and new version points to dstId
    const oldLiveOv = (
      await db.app`select state, product_id from app.offer_versions where id = ${liveOvId}::uuid`
    )[0] as { state: string; product_id: string }
    expect(oldLiveOv).toEqual({ state: 'superseded', product_id: srcId })

    // Verify pantry updated_by_user_id stayed userB (not ADMIN_AGENT_ACTOR_ID)
    const pantryRow = (
      await db.migrator`select product_id, updated_by_user_id from private.pantry_items where household_id = ${householdB}::uuid`
    )[0] as { product_id: string; updated_by_user_id: string }
    expect(pantryRow).toEqual({ product_id: dstId, updated_by_user_id: userB.userId })

    // Verify public GET /api/v1/products/:srcId returns 404, :dstId returns consolidated live offer
    expect((await app.request(`${ORIGIN}/api/v1/products/${srcId}`)).status).toBe(404)
    const pubDstRes = await app.request(`${ORIGIN}/api/v1/products/${dstId}`)
    expect(pubDstRes.status).toBe(200)
    const pubDstBody = (await pubDstRes.json()) as {
      currentOffers: Array<{ offerId: string }>
      product: { categorySlug: string | null }
    }
    expect(pubDstBody.currentOffers.map((o) => o.offerId)).toEqual([liveOfferId])
    expect(pubDstBody.product.categorySlug).toBe(catSlug)

    // Verify default GET /api/admin/products hides srcId, includeMerged=true shows it
    const activeList = (await (
      await app.request(`${ORIGIN}/api/admin/products?q=${srcId}`, { headers: bearer() })
    ).json()) as { items: unknown[] }
    expect(activeList.items).toHaveLength(0)
    const withMergedList = (await (
      await app.request(`${ORIGIN}/api/admin/products?q=${srcId}&includeMerged=true`, {
        headers: bearer(),
      })
    ).json()) as { items: Array<{ id: string; mergedIntoProductId: string | null }> }
    expect(withMergedList.items[0]?.mergedIntoProductId).toBe(dstId)

    // Verify double-merge, merge into merged target, and PATCH on merged product return 409 conflict
    const dblMergeRes = await app.request(`${ORIGIN}/api/admin/products/${srcId}/merge`, {
      method: 'POST',
      headers: bearer(true),
      body: JSON.stringify({
        targetProductId: dstId,
        expectedSourceVersion: mergeBody.sourceVersion,
        expectedTargetVersion: mergeBody.targetVersion,
      }),
    })
    expect(dblMergeRes.status).toBe(409)
    expect(((await dblMergeRes.json()) as { error: string }).error).toBe('conflict')

    const intoMergedRes = await app.request(`${ORIGIN}/api/admin/products/${thirdId}/merge`, {
      method: 'POST',
      headers: bearer(true),
      body: JSON.stringify({
        targetProductId: srcId,
        expectedSourceVersion: 1,
        expectedTargetVersion: mergeBody.sourceVersion,
      }),
    })
    expect(intoMergedRes.status).toBe(409)
    expect(((await intoMergedRes.json()) as { error: string }).error).toBe('conflict')

    const patchMergedRes = await app.request(`${ORIGIN}/api/admin/products/${srcId}`, {
      method: 'PATCH',
      headers: bearer(true),
      body: JSON.stringify({ expectedVersion: mergeBody.sourceVersion, name: 'Should Fail' }),
    })
    expect(patchMergedRes.status).toBe(409)
    expect(((await patchMergedRes.json()) as { error: string }).error).toBe('conflict')

    // Verify audit event recorded with ADMIN_AGENT_ACTOR_ID
    const auditRows = await db.app`
      select action, actor_user_id, request_id
      from private.audit_events
      where action = 'product.merged' and subject_id = ${srcId}::uuid`
    expect(auditRows).toHaveLength(1)
    expect(auditRows[0]?.actor_user_id).toBe(ADMIN_AGENT_ACTOR_ID)

    // Verify concurrent A -> B and B -> A: exactly one commits, one fails 409, zero deadlocks/cycles
    const c1 = newId()
    const c2 = newId()
    await insertProduct(db.app, {
      id: c1,
      name: 'Concurrent One',
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })
    await insertProduct(db.app, {
      id: c2,
      name: 'Concurrent Two',
      approvedBy: admin.userId,
      approvedAt: new Date(),
    })
    const [r1, r2] = await Promise.all([
      app.request(`${ORIGIN}/api/admin/products/${c1}/merge`, {
        method: 'POST',
        headers: bearer(true),
        body: JSON.stringify({
          targetProductId: c2,
          expectedSourceVersion: 1,
          expectedTargetVersion: 1,
          createAlias: false,
        }),
      }),
      app.request(`${ORIGIN}/api/admin/products/${c2}/merge`, {
        method: 'POST',
        headers: bearer(true),
        body: JSON.stringify({
          targetProductId: c1,
          expectedSourceVersion: 1,
          expectedTargetVersion: 1,
          createAlias: false,
        }),
      }),
    ])
    const statuses = [r1.status, r2.status].sort()
    expect(statuses).toEqual([200, 409])
    const p1 = await findProductById(db.app, c1)
    const p2 = await findProductById(db.app, c2)
    expect([p1?.mergedIntoProductId, p2?.mergedIntoProductId].filter(Boolean)).toHaveLength(1)
  })

  test('bundle-limit guard: quarantine on ingest, reject admin accept/split, and hold auto-publish (#1127)', async () => {
    const db = pgDb()
    const admin = await signInUser(db, `admin-bundle-limit-${newId()}`, { admin: true })
    const tag = newId().slice(0, 6)

    async function seedContradictoryCampaign() {
      const source = await makeSource(db, {
        runMode: 'manual_only',
        publicVisibility: 'public',
      })
      const rel = await seedReleaseRun(db, newId().slice(0, 8))
      const campaign = await registerCampaign(db.app, {
        storeSourceId: source.storeSourceId,
        sourceCampaignRef: `bundle-limit-${tag}-${newId().slice(0, 4)}`,
        revisionManifest: { source: 'bundle-limit', pages: 1, tiles: 1 },
        discoveredPages: 1,
        discoveredTiles: 1,
        title: `Indomie bundle limit ${tag}`,
        validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
      })
      const page = await capturePage(db.app, storage, {
        revisionId: campaign.revisionId,
        pageNo: 1,
        bytes: syntheticEvidenceBytes(9917),
        mimeType: 'image/webp',
        sourceUrl: 'https://example.test/bundle-limit-page-1',
        attribution: 'Flyer',
      })
      const ocrPayload = {
        printedPageValidity: null,
        pageType: 'product_grid',
        regions: {
          pricedTiles: [
            {
              name: `Indomie Mi Goreng ${tag}`,
              brand: 'Indomie',
              size: { raw: '85g', value: 85, unit: 'g' },
              pack: 'pck',
              form: null,
              variant: null,
              priceRoles: [
                {
                  basis: 'shelf',
                  amountIdr: 26320,
                  literalPriceText: 'Rp 26.320',
                  perUnitBasis: null,
                },
              ],
              memberPrice: null,
              originalPrice: {
                amountIdr: 131600,
                literalPriceText: '131.600',
                referenceBasis: 'printed_original',
              },
              promoConditions: {
                promoLabels: ['Beli 5'],
                multiBuy: {
                  quantity: 5,
                  basis: 'total',
                  amountIdr: 115900,
                  literalText: 'Beli 5 Rp 115.900',
                },
                paymentOrChannelCondition: null,
                regionalNote: null,
              },
              quantityLimit: {
                maxQty: 4,
                unit: 'pcs',
                scope: 'per_transaction',
                literalText: 'Maks. 4 pcs/transaksi',
              },
              validDates: {
                validFrom: '2026-12-01',
                validUntilInclusive: '2026-12-19',
                literalText: '1-19 Des 2026',
                source: 'tile',
              },
              expectedDisposition: 'accepted',
              expectedReasonCode: null,
              notes: null,
            },
          ],
          noPriceRegions: [],
          deliberateOmissions: [],
        },
      }
      const ingested = await ingestPageExtraction(db.app, storage, {
        runId: rel.runId,
        revisionId: campaign.revisionId,
        campaignPageId: page.pageId,
        promptVersionId: rel.promptVersion.id,
        modelReleaseId: rel.modelRelease.id,
        pipelineReleaseId: rel.pipelineRelease.id,
        rawResponseBytes: JSON.stringify(ocrPayload),
        providerCall: {
          status: 'succeeded',
          inputTokens: 100,
          outputTokens: 50,
          latencyMs: 500,
          estimatedCostUsd: null,
          pricingVersion: '2026-12-v1',
        },
      })
      return { source, campaign, ingested }
    }

    // 1. Manual review path: quarantine -> admin accept/split refusal -> fixed accept
    const manual = await seedContradictoryCampaign()
    expect(manual.ingested.items[0]?.disposition).toBe('quarantined')
    expect(manual.ingested.items[0]?.reasonCode).toBe('multi_buy_exceeds_quantity_limit')
    const queuesRes = await app.request(
      `${ORIGIN}/api/admin/review/queues?revisionId=${manual.campaign.revisionId}`,
      { headers: adminHeaders(admin.token) }
    )
    expect(queuesRes.status).toBe(200)
    const queuesBody = (await queuesRes.json()) as {
      tasks: Array<{
        id: string
        queue: string
        subjectType: string
        subjectId: string
        version: number
      }>
    }
    const task = queuesBody.tasks.find(
      (t) =>
        t.queue === 'extraction' &&
        t.subjectType === 'source_tile' &&
        t.subjectId === manual.ingested.items[0]?.sourceTileId
    )!
    expect(task).toBeDefined()

    const acceptRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${task.id}/extraction-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ decision: 'accept_tile', expectedVersion: task.version }),
      }
    )
    expect(acceptRes.status).toBe(400)
    const acceptErr = (await acceptRes.json()) as { error: string; message?: string }
    expect(acceptErr.error).toBe('bad_request')
    expect(acceptErr.message).toContain('multiBuyQuantity (5)')
    expect(acceptErr.message).toContain('quantityLimit (4)')

    const splitRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${task.id}/extraction-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'split_tile',
          expectedVersion: task.version,
          lines: [
            {
              name: `Indomie Mi Goreng ${tag} split`,
              prices: [{ basis: 'shelf', amountIdr: 26320 }],
              multiBuyQuantity: 5,
              quantityLimit: 4,
            },
          ],
        }),
      }
    )
    expect(splitRes.status).toBe(400)
    const splitErr = (await splitRes.json()) as { message?: string }
    expect(splitErr.message).toContain('split line 1: multiBuyQuantity (5)')

    const fixRes = await app.request(
      `${ORIGIN}/api/admin/review/tasks/${task.id}/extraction-decision`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({
          decision: 'accept_tile',
          expectedVersion: task.version,
          edits: { quantityLimit: 5 },
        }),
      }
    )
    expect(fixRes.status).toBe(200)
    const [fixedVer] = await db.readonly`
      select state::text as state, multi_buy_quantity, quantity_limit
      from app.offer_versions where id = ${manual.ingested.items[0]!.offerVersionId}::uuid`
    expect(fixedVer).toEqual({ state: 'pending_review', multi_buy_quantity: 5, quantity_limit: 5 })

    // 2. Auto-publish path: the hard safety floor rejects the unreachable bundle tile.
    const auto = await seedContradictoryCampaign()
    const autoRes = await app.request(
      `${ORIGIN}/api/admin/review/revisions/${auto.campaign.revisionId}/auto-publish`,
      {
        method: 'POST',
        headers: adminHeaders(admin.token, true),
        body: JSON.stringify({ maxTasks: 100 }),
      }
    )
    expect(autoRes.status).toBe(200)
    const autoBody = (await autoRes.json()) as {
      publishedCount: number
      heldCount: number
      remainingCount: number
      revisionCompleted: boolean
    }
    expect(autoBody.publishedCount).toBe(0)
    expect(autoBody.heldCount).toBeGreaterThanOrEqual(1)
    expect(autoBody.remainingCount).toBe(0)
    expect(autoBody.revisionCompleted).toBe(true)
    const [tileRow] = await db.readonly`
      select disposition::text as disposition, reason_code
      from app.source_tiles where id = ${auto.ingested.items[0]!.sourceTileId}::uuid`
    expect(tileRow).toEqual({
      disposition: 'rejected',
      reason_code: 'multi_buy_exceeds_quantity_limit',
    })
    const [pointerRows] = await db.readonly`
      select count(*)::int as n from app.published_current
      where offer_id = ${auto.ingested.items[0]!.offerId}::uuid`
    expect((pointerRows as { n: number }).n).toBe(0)

    // 3. Live offer edit on a legacy contradictory live version is refused before republishing.
    const live = await makePublishedOffer(db, storage, {})
    await db.migrator.begin(async (tx) => {
      await tx`select set_config('rumaq.allow_mutation', 'bundle-limit-test', true)`
      await tx`
        update app.offer_versions
        set multi_buy_quantity = 5, quantity_limit = 4
        where id = ${live.offerVersionId}::uuid`
    })
    const liveEditRes = await app.request(`${ORIGIN}/api/admin/offers/${live.offerId}`, {
      method: 'PATCH',
      headers: adminHeaders(admin.token, true),
      body: JSON.stringify({ prices: [{ basis: 'shelf', amountIdr: 16000 }] }),
    })
    expect(liveEditRes.status).toBe(400)
    const liveEditErr = (await liveEditRes.json()) as { error: string; message?: string }
    expect(liveEditErr.error).toBe('bad_request')
    expect(liveEditErr.message).toContain(
      `offer ${live.offerId}: multiBuyQuantity (5) must not exceed quantityLimit (4)`
    )
  })
})
