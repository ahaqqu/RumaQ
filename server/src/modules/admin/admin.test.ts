import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  FAKE_ISSUER_CLIENT_ID,
  startFakeOidcIssuer,
  type FakeOidcIssuer,
} from '../../../test-support/fake-oidc-issuer'
import { makeSource, syntheticEvidenceBytes } from '../../../test-support/fixtures/registry'
import { createSessionForIdentity, grantPlatformRole } from '../../core/accounts'
import { capturePage, insertSourceTile, registerCampaign } from '../../core/campaigns'
import { recordCategorySuggestion } from '../../core/categorization'
import { ingestPageExtraction } from '../../core/extractions'
import { ingestProductImageCandidate } from '../../core/product-images'
import { findProductById, insertProduct } from '../../core/products'
import { listCurrentOffers } from '../../core/publication'
import {
  registerModelRelease,
  registerPipelineRelease,
  registerPromptVersion,
} from '../../core/releases'
import { openReviewTask } from '../../core/review'
import { insertRun } from '../../core/runs'
import { getStoreSource } from '../../core/sources'
import { newId, validateManualProductImage } from '../../domain'
import { buildWebApiApp } from '../../entrypoints/web-api/app'
import { createOidcProvider } from '../../platform/auth/oidc'
import { createLogger } from '../../platform/log'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import { ADMIN_SESSION_COOKIE } from './helpers'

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
      { method: 'POST', path: `/api/admin/review/tasks/${randomUuid}/category-decision` },
      { method: 'POST', path: `/api/admin/campaigns/revisions/${randomUuid}/complete` },
      { method: 'POST', path: '/api/admin/publication-batches' },
      { method: 'POST', path: `/api/admin/publication-batches/${randomUuid}/approve` },
      { method: 'POST', path: `/api/admin/publication-batches/${randomUuid}/commit` },
      { method: 'POST', path: `/api/admin/sources/${randomUuid}/visibility` },
      { method: 'POST', path: '/api/admin/review/time' },
      { method: 'GET', path: `/api/admin/campaigns/revisions/${randomUuid}/report` },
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
})
