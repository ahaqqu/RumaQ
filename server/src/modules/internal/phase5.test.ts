import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  makeApprovedBatch,
  makeCompleteCampaign,
  makeAcceptedOfferVersion,
  makeProduct,
  makeSource,
  syntheticActor,
} from '../../../test-support/fixtures/registry'
import { describePg, pgDb } from '../../../test-support/pg'
import { MAX_PRODUCT_IMAGE_CANDIDATE_BYTES } from '../../contract'
import { insertPublicationBatch, listCurrentOffers } from '../../core/publication'
import { newId } from '../../domain'
import { buildInternalApp } from '../../entrypoints/web-api/app'
import { sha256Hex } from '../../platform/crypto'
import { noopLogger } from '../../platform/log'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'

const TEST_TOKEN = randomBytes(32).toString('hex')
const TOKEN_HASH = sha256Hex(TEST_TOKEN)
const AUTH_HEADER = { authorization: `Bearer ${TEST_TOKEN}` }

// Tags land inside tile and product names that feed the identity matcher, so
// they must never be all digits: normalizeName's unit-token regex strips a
// '<digits> pck' pair from the tile name as a size expression while the
// product name keeps the tag, and the differing token sets quarantine the
// match (ambiguous_requires_review) — the ~2-in-60 flake this file hit in CI.
// The letter prefix keeps the tag a mixed token whatever the bytes are.
const testTag = (): string => `t${randomBytes(4).toString('hex')}`

let fakeS3: FakeS3
let storage: StoragePort
const R2_PUBLIC_BUCKET = 'p5-internal-public-test'
const R2_PRIVATE_BUCKET = 'p5-internal-private-test'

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

async function createRun(
  app: ReturnType<typeof buildInternalApp>,
  commandKind: 'discover' | 'extract' | 'reprocess' | 'publish' = 'extract'
): Promise<string> {
  const suffix = randomBytes(4).toString('hex')
  const res = await dispatch(app, '/internal/v1/runs', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': `run-${suffix}` },
    body: JSON.stringify({
      commandKind,
      pipelineReleaseRef: `pipeline-p5-test@${suffix}`,
      config: {},
    }),
  })
  expect(res.status).toBe(201)
  return ((await res.json()) as { runId: string }).runId
}

async function registerTestReleases(app: ReturnType<typeof buildInternalApp>, tag: string) {
  const res = await dispatch(app, '/internal/v1/releases/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      promptVersion: {
        promptKey: `superindo_extract_${tag}`,
        version: `v2-${tag}`,
        sha256Hex: createHash('sha256').update(`prompt-${tag}`).digest('hex'),
        schemaVersion: 'v1',
        schemaSha256Hex: createHash('sha256').update(`schema-${tag}`).digest('hex'),
      },
      modelRelease: {
        provider: 'google-ai-studio',
        model: `gemini-4-hydrogen-${tag}`,
        thinkingLevel: 'high',
        pricingVersion: '2026-12-v1',
      },
      pipelineRelease: {
        releaseRef: `pipeline-p5-${tag}@0.1.0`,
        gitSha: '2a0387a',
      },
    }),
  })
  expect(res.status).toBe(200)
  return (await res.json()) as {
    promptVersion: { id: string }
    modelRelease: { id: string }
    pipelineRelease: { id: string }
  }
}

describePg('Phase 5 internal API routes (P5-3)', () => {
  test('auth (401) and loopback (403) guard all Phase 5 internal routes', async () => {
    const app = appWithStorage(true)
    const id = '01930000-0000-7000-8000-000000000001'
    const targets: Array<[string, string]> = [
      ['GET', `/internal/v1/campaigns/revisions/${id}`],
      ['GET', `/internal/v1/campaigns/revisions/${id}/pages/1/bytes`],
      ['POST', '/internal/v1/releases/register'],
      ['POST', `/internal/v1/campaigns/revisions/${id}/pages/1/extractions`],
      ['POST', `/internal/v1/campaigns/revisions/${id}/tiles-declared`],
      ['POST', '/internal/v1/products/category-suggestions'],
      ['PUT', '/internal/v1/products/image-candidates'],
      ['PUT', `/internal/v1/campaigns/revisions/${id}/pages/1/tiles/1`],
      ['GET', '/internal/v1/evidence-tiles/backfill-targets'],
      ['POST', `/internal/v1/runs/${id}/quarantine`],
      ['GET', `/internal/v1/publication-batches/${id}`],
      ['POST', `/internal/v1/publication-batches/${id}/commit`],
      ['POST', '/internal/v1/extraction-items/canonicalizations'],
    ]

    for (const [method, path] of targets) {
      const noToken = await Promise.resolve(
        app.fetch(new Request(`http://127.0.0.1${path}`, { method }), { peerIp: '127.0.0.1' })
      )
      expect(noToken.status).toBe(401)

      const nonLoopback = await dispatch(app, path, { method }, '10.0.0.42')
      expect(nonLoopback.status).toBe(403)
    }
  })

  test('POST /releases/register is idempotent and rejects metadata conflicts with 409', async () => {
    const app = appWithStorage(true)
    const tag = testTag()
    const first = await registerTestReleases(app, tag)
    const second = await registerTestReleases(app, tag)
    expect(second).toEqual(first)

    // Conflict on model pricingVersion
    const conflict = await dispatch(app, '/internal/v1/releases/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        modelRelease: {
          provider: 'google-ai-studio',
          model: `gemini-4-hydrogen-${tag}`,
          thinkingLevel: 'high',
          pricingVersion: '2026-12-v2-changed',
        },
      }),
    })
    expect(conflict.status).toBe(409)
    expect(await conflict.json()).toEqual({ error: 'release_conflict' })

    // Empty {} is 400
    const empty = await dispatch(app, '/internal/v1/releases/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(empty.status).toBe(400)
  })

  test('revision detail, page bytes streaming (with corruption fail-closed), tiles-declared, and extraction ingestion', async () => {
    const db = pgDb()
    const app = appWithStorage(true)
    const noStorageApp = appWithStorage(false)
    const tag = testTag()
    const releases = await registerTestReleases(app, tag)
    const runId = await createRun(app, 'discover')

    // Register revision with 2 pages
    const revRes = await dispatch(app, '/internal/v1/campaigns/revisions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `p5-rev-${tag}`,
      },
      body: JSON.stringify({
        runId,
        storeSourceId: '01930000-0000-7000-8000-000000000201',
        sourceCampaignRef: `superindo:p5:${tag}`,
        title: 'Katalog Phase 5',
        validDuring: { lower: '2026-12-03', upper: '2026-12-10' },
        discoveredPages: 2,
        manifestSha256Hex: sha256Hex(`manifest-${tag}`),
        manifest: { hubSlug: 'katalog-super-hemat', pages: 2 },
      }),
    })
    expect(revRes.status).toBe(201)
    const { revisionId, version } = (await revRes.json()) as {
      revisionId: string
      version: number
    }

    const page1Bytes = makeJpegBytes(800, 1200, 3000)
    const page2Bytes = makePngBytes(800, 1200, 3200)
    const page1Sha = sha256Hex(page1Bytes)
    const page2Sha = sha256Hex(page2Bytes)

    for (const [pageNo, bytes, mime] of [
      [1, page1Bytes, 'image/jpeg'],
      [2, page2Bytes, 'image/png'],
    ] as const) {
      const putRes = await dispatch(
        app,
        `/internal/v1/campaigns/revisions/${revisionId}/pages/${pageNo}`,
        {
          method: 'PUT',
          headers: {
            'content-type': mime,
            'x-evidence-sha256': sha256Hex(bytes),
            'x-evidence-source-url': `https://www.superindo.co.id/p/${tag}/${pageNo}.jpg`,
            'x-evidence-attribution': 'Superindo Indonesia',
            'x-run-id': runId,
          },
          body: bytes,
        }
      )
      expect(putRes.status).toBe(201)
    }

    // 1. GET revision metadata before extraction
    const detail1 = await dispatch(app, `/internal/v1/campaigns/revisions/${revisionId}`)
    expect(detail1.status).toBe(200)
    const detail1Body = (await detail1.json()) as {
      revisionId: string
      version: number
      coverageState: string
      discoveredPages: number
      discoveredTiles: number | null
      validDuring: { lower: string; upper: string } | null
      manifest: Record<string, unknown>
      pages: Array<{ pageNo: number; sha256Hex: string; mimeType: string }>
      extractedPageNos: number[]
    }
    expect(detail1Body.revisionId).toBe(revisionId)
    expect(detail1Body.version).toBe(version)
    expect(detail1Body.coverageState).toBe('capturing')
    expect(detail1Body.discoveredPages).toBe(2)
    expect(detail1Body.discoveredTiles).toBeNull()
    expect(detail1Body.validDuring).toEqual({ lower: '2026-12-03', upper: '2026-12-10' })
    expect(detail1Body.pages.map((p) => [p.pageNo, p.sha256Hex, p.mimeType])).toEqual([
      [1, page1Sha, 'image/jpeg'],
      [2, page2Sha, 'image/png'],
    ])
    expect(detail1Body.extractedPageNos).toEqual([])

    // 2. GET page bytes streams verified frozen bytes
    expect(
      (await dispatch(noStorageApp, `/internal/v1/campaigns/revisions/${revisionId}/pages/1/bytes`))
        .status
    ).toBe(503)
    const bytesRes = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/pages/1/bytes`
    )
    expect(bytesRes.status).toBe(200)
    expect(bytesRes.headers.get('content-type')).toBe('image/jpeg')
    expect(bytesRes.headers.get('x-evidence-sha256')).toBe(page1Sha)
    expect(Buffer.from(await bytesRes.arrayBuffer())).toEqual(Buffer.from(page1Bytes))

    // Tampered R2 object fails closed with 422
    const r2Key = `${R2_PUBLIC_BUCKET}/public/${page2Sha}`
    const originalObj = fakeS3.store.get(r2Key)!
    fakeS3.corrupt(R2_PUBLIC_BUCKET, `public/${page2Sha}`, new TextEncoder().encode('corrupted!'))
    const corruptBytesRes = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/pages/2/bytes`
    )
    expect(corruptBytesRes.status).toBe(422)
    expect(await corruptBytesRes.json()).toEqual({ error: 'evidence_corrupted' })
    fakeS3.store.set(r2Key, originalObj)

    // 5. POST tiles-declared with stale version -> 409, valid -> 200, repeat -> 409
    const staleTiles = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/tiles-declared`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ discoveredTiles: 1, expectedVersion: version + 99 }),
      }
    )
    expect(staleTiles.status).toBe(409)
    expect(await staleTiles.json()).toEqual({ error: 'revision_conflict' })

    const okTiles = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/tiles-declared`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ discoveredTiles: 1, expectedVersion: version }),
      }
    )
    expect(okTiles.status).toBe(200)
    const okTilesBody = (await okTiles.json()) as { discoveredTiles: number; version: number }
    expect(okTilesBody.discoveredTiles).toBe(1)
    expect(okTilesBody.version).toBe(version + 1)

    const repeatTiles = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/tiles-declared`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ discoveredTiles: 2, expectedVersion: okTilesBody.version }),
      }
    )
    expect(repeatTiles.status).toBe(409)
    expect(await repeatTiles.json()).toEqual({ error: 'discovered_tiles_immutable' })

    // 4. POST extractions: invalid_json & schema_failed STILL persist raw bytes + telemetry
    const extractRunId = await createRun(app, 'extract')
    const invalidJsonText = '{truncated-gemini-output'
    const invalidJsonRes = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/pages/2/extractions`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `ext-invalid-json-${tag}`,
        },
        body: JSON.stringify({
          runId: extractRunId,
          promptVersionId: releases.promptVersion.id,
          modelReleaseId: releases.modelRelease.id,
          pipelineReleaseId: releases.pipelineRelease.id,
          rawTextBase64: Buffer.from(invalidJsonText).toString('base64'),
          sha256Hex: sha256Hex(invalidJsonText),
          parseStatus: 'invalid_json',
          parseError: 'Unexpected end of JSON input',
          providerCall: {
            status: 'succeeded',
            inputTokens: 500,
            outputTokens: 100,
            latencyMs: 400,
            estimatedCostUsd: 0.03,
            pricingVersion: '2026-12-v1',
          },
        }),
      }
    )
    expect(invalidJsonRes.status).toBe(201)
    const invalidJsonBody = (await invalidJsonRes.json()) as {
      rawExtractionId: string
      rawResponseSha256Hex: string
      parseStatus: string
      tilesProcessed: number
    }
    expect(invalidJsonBody.parseStatus).toBe('invalid_json')
    expect(invalidJsonBody.tilesProcessed).toBe(0)
    expect(
      fakeS3.store.has(`${R2_PRIVATE_BUCKET}/private/${invalidJsonBody.rawResponseSha256Hex}`)
    ).toBe(true)

    // schema_failed with null cost persists raw bytes + telemetry + review task
    const badSchemaText = JSON.stringify({ pageType: 'product_grid', missingRegions: true })
    const badSchemaRes = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/pages/2/extractions`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `ext-bad-schema-${tag}`,
        },
        body: JSON.stringify({
          runId: extractRunId,
          promptVersionId: releases.promptVersion.id,
          modelReleaseId: releases.modelRelease.id,
          pipelineReleaseId: releases.pipelineRelease.id,
          rawText: badSchemaText,
          sha256Hex: sha256Hex(badSchemaText),
          parseStatus: 'schema_failed',
          providerCall: {
            status: 'failed',
            latencyMs: 220,
            estimatedCostUsd: null,
            pricingVersion: '2026-12-v1',
          },
        }),
      }
    )
    expect(badSchemaRes.status).toBe(201)
    expect(((await badSchemaRes.json()) as { parseStatus: string }).parseStatus).toBe(
      'schema_failed'
    )

    // Parsed extraction with 1 matched uncategorized product (no image) + 1 new product proposal
    const actor = syntheticActor('000000000201')
    const matchedProd = await makeProduct(db, {
      name: `Indomie Goreng Special ${tag} 85g`,
      brand: 'Indomie',
      normalizedName: `indomie goreng special ${tag}`,
      normalizedBrand: 'indomie',
      sizeLabel: '85 g',
      categorySlug: null,
    })
    await db.app`
      update app.products
      set size_value = 85, size_unit = 'g', pack_count = 1,
          approved_by = ${actor.userId}::uuid, approved_at = now()
      where id = ${matchedProd.productId}::uuid`

    const parsedPayload = {
      printedPageValidity: {
        rawText: 'Berlaku 3 - 9 Des 2026',
        validFrom: '2026-12-03',
        validUntilInclusive: '2026-12-09',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            name: `INDOMIE GORENG SPECIAL ${tag.toUpperCase()} PCK 85G`,
            brand: 'INDOMIE',
            size: { raw: '85G', value: 85, unit: 'g' },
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
          {
            name: `BIMOLI MINYAK GORENG ${tag.toUpperCase()} PCH 2L`,
            brand: 'BIMOLI',
            size: { raw: '2L', value: 2, unit: 'L' },
            pack: 'pch',
            form: 'liquid',
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 36900, literalPriceText: '36.900', perUnitBasis: null },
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
    const parsedRawText = JSON.stringify(parsedPayload)
    const parsedExtKey = `ext-parsed-${tag}`
    const parsedExtReqBody = {
      runId: extractRunId,
      promptVersionId: releases.promptVersion.id,
      modelReleaseId: releases.modelRelease.id,
      pipelineReleaseId: releases.pipelineRelease.id,
      rawText: parsedRawText,
      sha256Hex: sha256Hex(parsedRawText),
      parseStatus: 'parsed',
      providerCall: {
        status: 'succeeded',
        inputTokens: 1200,
        outputTokens: 450,
        latencyMs: 950,
        estimatedCostUsd: 0.05,
        pricingVersion: '2026-12-v1',
      },
    }
    const parsedExtRes = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/pages/1/extractions`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': parsedExtKey },
        body: JSON.stringify(parsedExtReqBody),
      }
    )
    expect(parsedExtRes.status).toBe(201)
    const parsedExtBody = (await parsedExtRes.json()) as {
      tilesProcessed: number
      uncategorizedProductIds: string[]
      proposalItemIdsNeedingCategorization: string[]
      productIdsNeedingImageEnrichment: string[]
      proposalItemIdsNeedingImageEnrichment: string[]
      items: Array<{ extractionItemId: string; matchedProductId: string | null }>
    }
    expect(parsedExtBody.tilesProcessed).toBe(2)
    expect(parsedExtBody.uncategorizedProductIds).toEqual([matchedProd.productId])
    expect(parsedExtBody.productIdsNeedingImageEnrichment).toEqual([matchedProd.productId])
    expect(parsedExtBody.proposalItemIdsNeedingCategorization).toEqual([
      parsedExtBody.items[1]!.extractionItemId,
    ])

    // Idempotent replay + conflict on extraction
    const extReplay = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/pages/1/extractions`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': parsedExtKey },
        body: JSON.stringify(parsedExtReqBody),
      }
    )
    expect(extReplay.status).toBe(201)
    expect(await extReplay.json()).toEqual(parsedExtBody)

    const extConflict = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/pages/1/extractions`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': parsedExtKey },
        body: JSON.stringify({ ...parsedExtReqBody, taxonomyVersion: 'v0.5' }),
      }
    )
    expect(extConflict.status).toBe(409)
    expect(await extConflict.json()).toEqual({ error: 'idempotency_conflict' })

    // Checkpoint resume reflects extracted page 1 (not failed page 2) and updated tiles
    const detailAfter = await dispatch(app, `/internal/v1/campaigns/revisions/${revisionId}`)
    expect(detailAfter.status).toBe(200)
    const detailAfterBody = (await detailAfter.json()) as {
      discoveredTiles: number
      extractedPageNos: number[]
    }
    expect(detailAfterBody.discoveredTiles).toBe(1)
    expect(detailAfterBody.extractedPageNos).toEqual([1])
  })

  test('category suggestions (idempotent, never mutates products.category_slug) & image candidates (magic-byte/dimension/hash guards)', async () => {
    const db = pgDb()
    const app = appWithStorage(true)
    const tag = testTag()
    const releases = await registerTestReleases(app, tag)
    const runId = await createRun(app, 'extract')
    const product = await makeProduct(db, {
      name: `Sania Minyak Goreng ${tag}`,
      brand: 'Sania',
      categorySlug: null,
    })

    // 6. POST category-suggestions: invalid slug -> 400
    const badSlug = await dispatch(app, '/internal/v1/products/category-suggestions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': `cat-bad-${tag}` },
      body: JSON.stringify({
        runId,
        modelReleaseId: releases.modelRelease.id,
        providerCall: {
          status: 'succeeded',
          estimatedCostUsd: 0.001,
          pricingVersion: '2026-12-v1',
        },
        suggestions: [
          { productId: product.productId, suggestedSlug: 'not-a-bucket', confidence: 0.9 },
        ],
      }),
    })
    expect(badSlug.status).toBe(400)
    expect(await badSlug.json()).toEqual({ error: 'invalid_category_slug' })

    // Valid low-confidence suggestion -> 201, opens category review task, leaves product.category_slug NULL
    const catBody = {
      runId,
      modelReleaseId: releases.modelRelease.id,
      taxonomyVersion: 'v0.4',
      providerCall: {
        status: 'succeeded',
        inputTokens: 200,
        outputTokens: 20,
        latencyMs: 180,
        estimatedCostUsd: 0.001,
        pricingVersion: '2026-12-v1',
      },
      suggestions: [
        {
          productId: product.productId,
          suggestedSlug: 'minyak-goreng',
          confidence: 0.65,
          probabilities: { 'minyak-goreng': 0.65, 'bumbu-bahan-masak': 0.35 },
        },
      ],
    }
    const catRes = await dispatch(app, '/internal/v1/products/category-suggestions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': `cat-ok-${tag}` },
      body: JSON.stringify(catBody),
    })
    expect(catRes.status).toBe(201)
    const catResBody = (await catRes.json()) as {
      providerCallId: string
      results: Array<{
        lowConfidence: boolean
        status: string
        cached: boolean
        reviewTaskOpened: boolean
      }>
    }
    expect(catResBody.results[0]).toMatchObject({
      lowConfidence: true,
      status: 'pending',
      cached: false,
      reviewTaskOpened: true,
    })

    // Confirm app.products.category_slug was NEVER mutated
    const [prodRow] = await db.readonly`
      select category_slug from app.products where id = ${product.productId}::uuid`
    expect((prodRow as { category_slug: string | null }).category_slug).toBeNull()

    // Idempotent replay & conflict
    const catReplay = await dispatch(app, '/internal/v1/products/category-suggestions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': `cat-ok-${tag}` },
      body: JSON.stringify(catBody),
    })
    expect(catReplay.status).toBe(201)
    expect(await catReplay.json()).toEqual(catResBody)

    const catConflict = await dispatch(app, '/internal/v1/products/category-suggestions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': `cat-ok-${tag}` },
      body: JSON.stringify({ ...catBody, taxonomyVersion: 'v0.5' }),
    })
    expect(catConflict.status).toBe(409)

    // 7. PUT image-candidates: magic-byte, size, dimension, hash, and brand-match rejections
    const baseImgHeaders = {
      'x-target-type': 'product',
      'x-target-id': product.productId,
      'x-image-source': 'open_food_facts',
      'x-source-url': 'https://world.openfoodfacts.org/images/sania.png',
      'x-attribution': 'Open Food Facts',
      'x-image-kind': 'exact_packshot',
      'x-brand-match-status': 'matched',
      'x-source-brand': 'Sania',
    }

    // Undersized (< 2 KiB) -> 400
    const tiny = makePngBytes(400, 400, 512)
    const tinyRes = await dispatch(app, '/internal/v1/products/image-candidates', {
      method: 'PUT',
      headers: { ...baseImgHeaders, 'x-evidence-sha256': sha256Hex(tiny) },
      body: tiny,
    })
    expect(tinyRes.status).toBe(400)
    expect(await tinyRes.json()).toEqual({ error: 'image_too_small' })

    // Oversized (> 5 MiB) -> 413
    const hugeRes = await dispatch(app, '/internal/v1/products/image-candidates', {
      method: 'PUT',
      headers: {
        ...baseImgHeaders,
        'content-length': String(MAX_PRODUCT_IMAGE_CANDIDATE_BYTES + 1),
        'x-evidence-sha256': sha256Hex('huge'),
      },
      body: new Uint8Array([1, 2, 3]),
    })
    expect(hugeRes.status).toBe(413)

    // Spoofed Content-Type: image/jpeg over HTML payload -> 422 invalid_image_payload
    const htmlBytes = new TextEncoder().encode('<html>not an image</html>'.repeat(150))
    const htmlRes = await dispatch(app, '/internal/v1/products/image-candidates', {
      method: 'PUT',
      headers: {
        ...baseImgHeaders,
        'content-type': 'image/jpeg',
        'x-evidence-sha256': sha256Hex(htmlBytes),
      },
      body: htmlBytes,
    })
    expect(htmlRes.status).toBe(422)
    expect(await htmlRes.json()).toEqual({ error: 'invalid_image_payload' })

    // Out-of-range dimensions (150x400) and bad aspect ratio (1200x300 = 4.0) -> 422 invalid_image_dimensions
    const smallDim = makePngBytes(150, 400, 3000)
    const smallDimRes = await dispatch(app, '/internal/v1/products/image-candidates', {
      method: 'PUT',
      headers: { ...baseImgHeaders, 'x-evidence-sha256': sha256Hex(smallDim) },
      body: smallDim,
    })
    expect(smallDimRes.status).toBe(422)
    expect(await smallDimRes.json()).toEqual({ error: 'invalid_image_dimensions' })

    const wideAspect = makePngBytes(1200, 300, 3000)
    const wideRes = await dispatch(app, '/internal/v1/products/image-candidates', {
      method: 'PUT',
      headers: { ...baseImgHeaders, 'x-evidence-sha256': sha256Hex(wideAspect) },
      body: wideAspect,
    })
    expect(wideRes.status).toBe(422)
    expect(await wideRes.json()).toEqual({ error: 'invalid_image_dimensions' })

    // exact_packshot + mismatch -> 422
    const validPng = makePngBytes(600, 800, 4096)
    const mismatchBrandRes = await dispatch(app, '/internal/v1/products/image-candidates', {
      method: 'PUT',
      headers: {
        ...baseImgHeaders,
        'x-brand-match-status': 'mismatch',
        'x-evidence-sha256': sha256Hex(validPng),
      },
      body: validPng,
    })
    expect(mismatchBrandRes.status).toBe(422)
    expect(await mismatchBrandRes.json()).toEqual({ error: 'invalid_brand_match_for_packshot' })

    // Valid PNG with spoofed Content-Type: application/octet-stream + provider telemetry headers -> 201, detects image/png
    const validSha = sha256Hex(validPng)
    const okImgRes = await dispatch(app, '/internal/v1/products/image-candidates', {
      method: 'PUT',
      headers: {
        ...baseImgHeaders,
        'content-type': 'application/octet-stream',
        'x-evidence-sha256': validSha,
        'x-run-id': runId,
        'x-model-release-id': releases.modelRelease.id,
        'x-provider-call-status': 'succeeded',
        'x-provider-pricing-version': '2026-12-v1',
        'x-provider-estimated-cost-usd': '0.0025',
      },
      body: validPng,
    })
    expect(okImgRes.status).toBe(201)
    const okImgBody = (await okImgRes.json()) as {
      mimeType: string
      width: number
      height: number
      status: string
      providerCallId: string | null
      outcome: string
    }
    expect(okImgBody.mimeType).toBe('image/png')
    expect(okImgBody.width).toBe(600)
    expect(okImgBody.height).toBe(800)
    expect(okImgBody.status).toBe('pending')
    expect(okImgBody.providerCallId).not.toBeNull()
    expect(okImgBody.outcome).toBe('created')
    expect(fakeS3.store.has(`${R2_PUBLIC_BUCKET}/public/${validSha}`)).toBe(true)

    // Repeat PUT replays cleanly with 200
    const replayImgRes = await dispatch(app, '/internal/v1/products/image-candidates', {
      method: 'PUT',
      headers: { ...baseImgHeaders, 'x-evidence-sha256': validSha },
      body: validPng,
    })
    expect(replayImgRes.status).toBe(200)
    expect(((await replayImgRes.json()) as { outcome: string }).outcome).toBe('replayed')
  })

  test('run quarantine (409 on advanceRun), Phase 5 run events, publication batch preflight & commit', async () => {
    const db = pgDb()
    const app = appWithStorage(true)
    const tag = testTag()
    const actor = syntheticActor('000000000202')

    // 8. Quarantine + Phase 5 events
    const runId = await createRun(app, 'reprocess')
    const evRes = await dispatch(app, `/internal/v1/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        eventType: 'reprocess.started',
        payload: { pages: 3 },
      }),
    })
    expect(evRes.status).toBe(201)

    const quarRes = await dispatch(app, `/internal/v1/runs/${runId}/quarantine`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        kind: 'spool_corrupted',
        pageRef: `spool:${tag}:page:1`,
        detail: { reason: 'corrupt jsonl' },
      }),
    })
    expect(quarRes.status).toBe(200)
    expect(await quarRes.json()).toEqual({ runId, seq: 3, quarantined: true })

    const advAfterQuar = await dispatch(app, `/internal/v1/runs/${runId}/state`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: 'discovering' }),
    })
    expect(advAfterQuar.status).toBe(409)
    expect(await advAfterQuar.json()).toEqual({ error: 'run_quarantined' })

    // 9 & 10. Publication batch preflight & commit
    const source = await makeSource(db, { publicVisibility: 'public' })
    const campaign = await makeCompleteCampaign(db, storage, {
      storeSourceId: source.storeSourceId,
      validDuring: { lower: '2026-12-01', upper: '2026-12-31' },
    })
    const offer = await makeAcceptedOfferVersion(db, storage, {
      campaignFixture: campaign,
      regionId: source.regionId,
      actor,
      validDuring: { lower: '2026-12-01', upper: '2026-12-31' },
    })

    // Draft batch refuses commit with 409 batch_not_approved
    const draftBatchId = newId()
    const draftManifest = [
      { offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' as const },
    ]
    const { manifestHashHex: draftHash } = await insertPublicationBatch(db.app, {
      id: draftBatchId,
      manifest: draftManifest,
    })

    const draftPreflight = await dispatch(app, `/internal/v1/publication-batches/${draftBatchId}`)
    expect(draftPreflight.status).toBe(200)
    expect(await draftPreflight.json()).toMatchObject({
      batchId: draftBatchId,
      state: 'draft',
      manifestHashHex: draftHash,
      approvedBy: null,
      itemCounts: { total: 1, publish: 1, withdraw: 0 },
    })

    const unapprovedCommit = await dispatch(
      app,
      `/internal/v1/publication-batches/${draftBatchId}/commit`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': `pub-draft-${tag}` },
        body: JSON.stringify({ expectedManifestHashHex: draftHash }),
      }
    )
    expect(unapprovedCommit.status).toBe(409)
    expect(await unapprovedCommit.json()).toEqual({ error: 'batch_not_approved' })

    // Approved batch with hash mismatch -> 409 manifest_mismatch
    const { batchId, manifestHashHex } = await makeApprovedBatch(db, {
      items: [{ offerId: offer.offerId, offerVersionId: offer.offerVersionId, action: 'publish' }],
      actor,
    })
    const approvedPreflight = await dispatch(app, `/internal/v1/publication-batches/${batchId}`)
    expect(approvedPreflight.status).toBe(200)
    expect(await approvedPreflight.json()).toMatchObject({
      batchId,
      state: 'approved',
      manifestHashHex,
      approvedBy: actor.userId,
      itemCounts: { total: 1, publish: 1, withdraw: 0 },
    })

    const badHashCommit = await dispatch(
      app,
      `/internal/v1/publication-batches/${batchId}/commit`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': `pub-badhash-${tag}` },
        body: JSON.stringify({ expectedManifestHashHex: '0'.repeat(64) }),
      }
    )
    expect(badHashCommit.status).toBe(409)
    expect(await badHashCommit.json()).toEqual({ error: 'manifest_mismatch' })

    // Valid commit -> 200, live in listCurrentOffers, idempotent replay
    const publishRunId = await createRun(app, 'publish')
    const commitKey = `pub-commit-${tag}`
    const commitBody = { expectedManifestHashHex: manifestHashHex, runId: publishRunId }
    const commitRes = await dispatch(app, `/internal/v1/publication-batches/${batchId}/commit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': commitKey },
      body: JSON.stringify(commitBody),
    })
    expect(commitRes.status).toBe(200)
    const commitResBody = (await commitRes.json()) as {
      batchId: string
      published: string[]
      withdrawn: string[]
      alreadyPublished: boolean
    }
    expect(commitResBody).toEqual({
      batchId,
      published: [offer.offerId],
      withdrawn: [],
      alreadyPublished: false,
    })

    const live = await listCurrentOffers(db.readonly, { asOf: '2026-12-10' })
    expect(live.rows.some((r) => r.offerId === offer.offerId)).toBe(true)

    const commitReplay = await dispatch(app, `/internal/v1/publication-batches/${batchId}/commit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': commitKey },
      body: JSON.stringify(commitBody),
    })
    expect(commitReplay.status).toBe(200)
    expect(await commitReplay.json()).toEqual(commitResBody)

    const commitConflict = await dispatch(
      app,
      `/internal/v1/publication-batches/${batchId}/commit`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': commitKey },
        body: JSON.stringify({ expectedManifestHashHex: '1'.repeat(64) }),
      }
    )
    expect(commitConflict.status).toBe(409)
    expect(await commitConflict.json()).toEqual({ error: 'idempotency_conflict' })
  })

  test('frozen Phase 5 wire fixtures are accepted by live HTTP routes', async () => {
    const app = appWithStorage(true)
    const fixturesDir = join(import.meta.dir, '..', '..', 'contract', 'fixtures', 'internal')
    const readFixture = (name: string) =>
      JSON.parse(readFileSync(join(fixturesDir, name), 'utf8')) as Record<string, unknown>

    const runId = await createRun(app, 'extract')
    const evRes = await dispatch(app, `/internal/v1/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(readFixture('append-run-event-phase5-request.json')),
    })
    expect(evRes.status).toBe(201)

    const relFixture = readFixture('register-releases-request.json') as {
      pipelineRelease: { releaseRef: string; gitSha: string }
    }
    const uniqueRef = `${relFixture.pipelineRelease.releaseRef}-${randomBytes(3).toString('hex')}`
    const relRes = await dispatch(app, '/internal/v1/releases/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        pipelineRelease: {
          releaseRef: uniqueRef,
          gitSha: relFixture.pipelineRelease.gitSha,
        },
      }),
    })
    expect(relRes.status).toBe(200)

    const quarRes = await dispatch(app, `/internal/v1/runs/${runId}/quarantine`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(readFixture('quarantine-run-request.json')),
    })
    expect(quarRes.status).toBe(200)
  })

  test('canonicalization ingestion, pg_trgm re-match, verbatim alias preservation, bundle extraction task, and multimodal category telemetry (#932)', async () => {
    const db = pgDb()
    const actor = syntheticActor()
    const app = appWithStorage(true)
    const tag = testTag()
    const releases = await registerTestReleases(app, tag)
    const runId = await createRun(app, 'extract')
    const source = await makeSource(db, { publicVisibility: 'public' })

    // Seed two approved products:
    // 1. Clean canonical target for pg_trgm re-match ("Finna Kerupuk Udang 380 g")
    // 2. Alias target for verbatim raw_name alias preservation
    const trgmTargetId = newId()
    const aliasTargetId = newId()
    const oilAliasTargetId = newId()
    await db.app`
      insert into app.products (
        id, name, brand, normalized_name, normalized_brand,
        size_label, size_value, size_unit, pack_count, pack_label, form,
        category_slug, approved_by, approved_at
      ) values
      (
        ${trgmTargetId}::uuid,
        ${`Kerupuk Udang Spesial ${tag}`},
        'Finna',
        ${`kerupuk udang spesial ${tag}`},
        'finna',
        '380 g',
        380,
        'g',
        1,
        'Bag',
        null,
        'snack',
        ${actor.userId}::uuid,
        now()
      ),
      (
        ${aliasTargetId}::uuid,
        ${`Susu UHT Full Cream Alias ${tag}`},
        'Ultra Milk',
        ${`susu uht full cream alias ${tag}`},
        'ultra milk',
        '250 ml',
        250,
        'ml',
        1,
        'Tepak',
        null,
        'susu-uht',
        ${actor.userId}::uuid,
        now()
      ),
      (
        ${oilAliasTargetId}::uuid,
        ${`Minyak Goreng Alias ${tag}`},
        'Mentari',
        ${`minyak goreng alias ${tag}`},
        'mentari',
        '1 l',
        1000,
        'ml',
        1,
        'Pouch',
        'Liquid',
        'minyak-goreng',
        ${actor.userId}::uuid,
        now()
      )`

    const aliasNormalized = `susu uht ult ${tag}`
    await db.app`
      insert into app.product_aliases (
        id, product_id, retailer_id, raw_alias, normalized_alias,
        size_value, size_unit, pack_count, approved_by
      ) values (
        ${newId()}::uuid,
        ${aliasTargetId}::uuid,
        ${source.retailerId}::uuid,
        ${`SUSU UHT ULT ${tag} 250ML`},
        ${aliasNormalized},
        250,
        'ml',
        1,
        ${actor.userId}::uuid
      )`

    // Register revision + upload page 1
    const revRes = await dispatch(app, '/internal/v1/campaigns/revisions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `canon-rev-${tag}`,
      },
      body: JSON.stringify({
        runId,
        storeSourceId: source.storeSourceId,
        sourceCampaignRef: `superindo:canon:${tag}`,
        title: 'Canonicalizer Test',
        validDuring: { lower: '2026-12-03', upper: '2026-12-10' },
        discoveredPages: 1,
        manifestSha256Hex: sha256Hex(`canon-manifest-${tag}`),
        manifest: { pages: 1 },
      }),
    })
    expect(revRes.status).toBe(201)
    const { revisionId } = (await revRes.json()) as { revisionId: string }

    const pageBytes = makeJpegBytes(800, 1200, 3000)
    const putPage = await dispatch(app, `/internal/v1/campaigns/revisions/${revisionId}/pages/1`, {
      method: 'PUT',
      headers: {
        'content-type': 'image/jpeg',
        'x-evidence-sha256': sha256Hex(pageBytes),
        'x-evidence-source-url': `https://www.superindo.co.id/p/${tag}/1.jpg`,
        'x-evidence-attribution': 'Superindo',
        'x-run-id': runId,
      },
      body: pageBytes,
    })
    expect(putPage.status).toBe(201)

    // Extract page with 4 tiles:
    // Tile 1: Alias-matched at OCR -> excluded from itemIdsNeedingCanonicalization ($0 skip)
    // Tile 2: Noisy OCR -> unmatched, needs canonicalization, then pg_trgm re-matches trgmTargetId
    // Tile 3: Verbatim alias with different canonical name -> canonicalization preserves verbatim findExactActiveAlias
    // Tile 4: Multi-size bundle (not flagged by OCR) -> Canonicalizer opens 'extraction' task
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
            name: `SUSU UHT ULT ${tag} 250ML`,
            brand: 'Ultra Milk',
            size: { raw: '250ml', value: 250, unit: 'ml' },
            pack: 'tpk',
            form: null,
            variant: null,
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
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
          },
          {
            name: `FINNA NASIONAL KRP UDANG SPESIAL ${tag} 380 G HARGA SPESIAL`,
            brand: 'FINNA',
            size: { raw: '380 g', value: 380, unit: 'g' },
            pack: 'bag',
            form: null,
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 22900, literalPriceText: '22.900', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: ['HARGA SPESIAL'],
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
            name: `MINYAK KELAPA SAWIT MENTARI ${tag} 1L`,
            brand: 'MENTARI',
            size: { raw: '1L', value: 1, unit: 'L' },
            pack: 'pch',
            form: 'cair',
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 18900, literalPriceText: '18.900', perUnitBasis: null },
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
            name: `MAMY POKO DIAPERS PANTS BOY GIRL ${tag} L52 XL46`,
            brand: 'MAMYPOKO',
            size: null,
            pack: 'bag',
            form: 'celana',
            variant: null,
            priceRoles: [
              {
                basis: 'shelf',
                amountIdr: 129900,
                literalPriceText: '129.900',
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
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
          },
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    const extractRes = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/pages/1/extractions`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `canon-ext-${tag}`,
        },
        body: JSON.stringify({
          runId,
          promptVersionId: releases.promptVersion.id,
          modelReleaseId: releases.modelRelease.id,
          pipelineReleaseId: releases.pipelineRelease.id,
          rawText: JSON.stringify(ocrPayload),
          parseStatus: 'parsed',
          providerCall: {
            status: 'succeeded',
            inputTokens: 1000,
            outputTokens: 400,
            latencyMs: 500,
            estimatedCostUsd: 0.004,
            pricingVersion: '2026-12-10',
          },
        }),
      }
    )
    expect(extractRes.status).toBe(201)
    const extractBody = (await extractRes.json()) as {
      items: Array<{
        tileNo: number
        sourceTileId: string
        extractionItemId: string
        matchedProductId: string | null
      }>
      itemIdsNeedingCanonicalization: string[]
    }
    const tile1 = extractBody.items.find((i) => i.tileNo === 1)!
    const tile2 = extractBody.items.find((i) => i.tileNo === 2)!
    const tile3 = extractBody.items.find((i) => i.tileNo === 3)!
    const tile4 = extractBody.items.find((i) => i.tileNo === 4)!
    expect(tile1.matchedProductId).toBe(aliasTargetId)
    expect(extractBody.itemIdsNeedingCanonicalization).toEqual([
      tile2.extractionItemId,
      tile3.extractionItemId,
      tile4.extractionItemId,
    ])

    // Add a verbatim raw_name alias on tile3 after OCR (simulating an alias created for raw OCR)
    await db.app`
      insert into app.product_aliases (
        id, product_id, retailer_id, raw_alias, normalized_alias,
        size_value, size_unit, pack_count, form, approved_by
      ) values (
        ${newId()}::uuid,
        ${oilAliasTargetId}::uuid,
        ${source.retailerId}::uuid,
        ${`MINYAK KELAPA SAWIT MENTARI ${tag} 1L`},
        ${`minyak kelapa sawit mentari ${tag}`},
        1000,
        'ml',
        1,
        'liquid',
        ${actor.userId}::uuid
      )`

    // Missing/wrong item -> 404
    const missingItemRes = await dispatch(app, '/internal/v1/extraction-items/canonicalizations', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `canon-missing-${tag}`,
      },
      body: JSON.stringify({
        runId,
        revisionId,
        promptVersionId: releases.promptVersion.id,
        modelReleaseId: releases.modelRelease.id,
        pipelineReleaseId: releases.pipelineRelease.id,
        providerCall: {
          status: 'succeeded',
          inputTokens: 500,
          outputTokens: 200,
          latencyMs: 300,
          estimatedCostUsd: 0.002,
          pricingVersion: '2026-12-10',
        },
        items: [
          {
            extractionItemId: newId(),
            brand: 'Test',
            name: 'Missing Item',
            variant: null,
            sizeValue: 100,
            sizeUnit: 'g',
            packCount: 1,
            sizeLabel: '100 g',
            packLabel: 'Bag',
            form: null,
            isMultiSizeBundle: false,
            suggestedSplitSkus: [],
            notes: null,
          },
        ],
      }),
    })
    expect(missingItemRes.status).toBe(404)

    // Submit canonicalizations for tile2, tile3, tile4
    const canonReqBody = {
      runId,
      revisionId,
      promptVersionId: releases.promptVersion.id,
      modelReleaseId: releases.modelRelease.id,
      pipelineReleaseId: releases.pipelineRelease.id,
      providerCall: {
        status: 'succeeded' as const,
        inputTokens: 1200,
        outputTokens: 480,
        thinkingTokens: 160,
        latencyMs: 700,
        estimatedCostUsd: 0.0066,
        pricingVersion: '2026-12-10',
      },
      items: [
        {
          extractionItemId: tile2.extractionItemId,
          brand: 'Finna',
          name: `Kerupuk Udang Spesial ${tag}`,
          variant: null,
          sizeValue: 380,
          sizeUnit: 'g' as const,
          packCount: 1,
          sizeLabel: null,
          packLabel: 'Bag' as const,
          form: null,
          isMultiSizeBundle: false,
          suggestedSplitSkus: [],
          notes: null,
        },
        {
          extractionItemId: tile3.extractionItemId,
          brand: 'Mentari',
          name: `Minyak Goreng Sawit ${tag}`,
          variant: null,
          sizeValue: 1000,
          sizeUnit: 'ml' as const,
          packCount: 1,
          sizeLabel: null,
          packLabel: 'Pouch' as const,
          form: 'Cair',
          isMultiSizeBundle: false,
          suggestedSplitSkus: [],
          notes: null,
        },
        {
          extractionItemId: tile4.extractionItemId,
          brand: 'MamyPoko',
          name: `Pants Boy & Girl ${tag}`,
          variant: 'L / XL',
          sizeValue: null,
          sizeUnit: null,
          packCount: 1,
          sizeLabel: null,
          packLabel: 'Bag' as const,
          form: 'Celana',
          isMultiSizeBundle: true,
          suggestedSplitSkus: [
            {
              brand: 'MamyPoko',
              name: `Pants Boy & Girl ${tag}`,
              variant: 'L',
              sizeValue: 52,
              sizeUnit: 'pcs' as const,
              packCount: 1,
              packLabel: 'Bag' as const,
              form: 'Celana',
              shelfPriceIdr: 129900,
              memberPriceIdr: null,
            },
            {
              brand: 'MamyPoko',
              name: `Pants Boy & Girl ${tag}`,
              variant: 'XL',
              sizeValue: 46,
              sizeUnit: 'pcs' as const,
              packCount: 1,
              packLabel: 'Bag' as const,
              form: 'Celana',
              shelfPriceIdr: 129900,
              memberPriceIdr: null,
            },
          ],
          notes: null,
        },
      ],
    }

    const canonRes = await dispatch(app, '/internal/v1/extraction-items/canonicalizations', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `canon-batch-${tag}`,
      },
      body: JSON.stringify(canonReqBody),
    })
    expect(canonRes.status).toBe(201)
    const canonBody = (await canonRes.json()) as {
      providerCallId: string
      results: Array<{
        canonicalizationId: string
        extractionItemId: string
        reMatchedIdentityDisposition: string
        reMatchedProductId: string | null
        topCandidateSimilarity: number | null
        splitSuggestionCount: number
        extractionTaskOpened: boolean
      }>
    }
    expect(canonBody.results).toHaveLength(3)

    const res2 = canonBody.results.find((r) => r.extractionItemId === tile2.extractionItemId)!
    expect(res2.reMatchedIdentityDisposition).toBe('attach_existing_approved')
    expect(res2.reMatchedProductId).toBe(trgmTargetId)
    expect(res2.topCandidateSimilarity).toBeGreaterThanOrEqual(0.95)
    expect(res2.splitSuggestionCount).toBe(0)
    expect(res2.extractionTaskOpened).toBe(false)

    // Tile 3 preserved verbatim raw_name alias lookup even though canonical name changed!
    const res3 = canonBody.results.find((r) => r.extractionItemId === tile3.extractionItemId)!
    expect(res3.reMatchedIdentityDisposition).toBe('attach_existing_approved')
    expect(res3.reMatchedProductId).toBe(oilAliasTargetId)

    // Tile 4 had concrete explicitly priced multi-size SKUs: D4 auto-split resolved it automatically!
    const res4 = canonBody.results.find((r) => r.extractionItemId === tile4.extractionItemId)!
    expect(res4.reMatchedIdentityDisposition).toBe('multi_variant_quarantine')
    expect(res4.reMatchedProductId).toBeNull()
    expect(res4.splitSuggestionCount).toBe(2)
    expect(res4.extractionTaskOpened).toBe(false)

    const tile4SplitOffers = await db.readonly`
      select o.id, o.source_line, ov.state::text as state, rt.subject_type, rt.state as task_state
      from app.offers o
      join app.offer_versions ov on ov.offer_id = o.id
      left join app.review_tasks rt on rt.subject_type = 'offer_version' and rt.subject_id = ov.id
      where o.source_tile_id = ${tile4.sourceTileId}::uuid
      order by o.source_line asc`
    expect(tile4SplitOffers.filter((r) => r.state === 'pending_review')).toHaveLength(2)
    expect(tile4SplitOffers.filter((r) => r.task_state === 'open')).toHaveLength(2)

    // Verify open 'identity' task on tile2 was NOT silently auto-closed, and 'raw_ocr' candidates were untouched
    const [openTile2Identity, tile2Candidates, canonCalls, canonEvents] = await Promise.all([
      db.readonly`
        select state from app.review_tasks
        where queue = 'identity' and subject_type = 'extraction_item' and subject_id = ${tile2.extractionItemId}::uuid`,
      db.readonly`
        select match_stage, candidate_product_id, trgm_similarity
        from app.identity_match_candidates
        where extraction_item_id = ${tile2.extractionItemId}::uuid
        order by match_stage, rank`,
      db.readonly`
        select capability, estimated_cost_usd
        from app.provider_calls
        where id = ${canonBody.providerCallId}::uuid`,
      db.readonly`
        select event_type, payload
        from app.run_events
        where run_id = ${runId}::uuid and event_type = 'enrichment.canonicalized'`,
    ])
    expect((openTile2Identity[0] as { state: string }).state).toBe('open')
    expect(
      tile2Candidates.some(
        (c) =>
          (c as { match_stage: string; candidate_product_id: string }).match_stage ===
            'canonicalized' &&
          (c as { candidate_product_id: string }).candidate_product_id === trgmTargetId
      )
    ).toBe(true)
    expect((canonCalls[0] as { capability: string }).capability).toBe('canonicalize_sku')
    expect(canonEvents).toHaveLength(1)

    // Idempotent replay + conflict check
    const canonReplay = await dispatch(app, '/internal/v1/extraction-items/canonicalizations', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `canon-batch-${tag}`,
      },
      body: JSON.stringify(canonReqBody),
    })
    expect(canonReplay.status).toBe(201)
    expect(await canonReplay.json()).toEqual(canonBody)

    const canonConflict = await dispatch(app, '/internal/v1/extraction-items/canonicalizations', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `canon-batch-${tag}`,
      },
      body: JSON.stringify({ ...canonReqBody, items: [] }),
    })
    expect(canonConflict.status).toBe(409)

    // Multimodal category suggestions: primary call + additionalProviderCalls telemetry + inputModality
    const catRes = await dispatch(app, '/internal/v1/products/category-suggestions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `canon-cat-${tag}`,
      },
      body: JSON.stringify({
        runId,
        revisionId,
        modelReleaseId: releases.modelRelease.id,
        taxonomyVersion: 'v0.4',
        providerCall: {
          status: 'succeeded',
          inputTokens: 1800,
          outputTokens: 0,
          latencyMs: 120,
          estimatedCostUsd: 0.00018,
          pricingVersion: '2026-12-10',
        },
        additionalProviderCalls: [
          {
            status: 'succeeded',
            inputTokens: 2700,
            outputTokens: 0,
            latencyMs: 240,
            estimatedCostUsd: 0.00027,
            pricingVersion: '2026-12-10',
          },
        ],
        suggestions: [
          {
            extractionItemId: tile2.extractionItemId,
            suggestedSlug: 'snack',
            confidence: 0.91,
            inputModality: 'text_and_crop',
          },
        ],
      }),
    })
    expect(catRes.status).toBe(201)
    const catBody = (await catRes.json()) as {
      providerCallId: string
      results: Array<{ suggestionId: string; inputModality: string }>
    }
    expect(catBody.results[0]?.inputModality).toBe('text_and_crop')

    const [catRow, catProviderCalls] = await Promise.all([
      db.readonly`
        select input_modality from app.category_suggestions
        where id = ${catBody.results[0]!.suggestionId}::uuid`,
      db.readonly`
        select pc.capability, cl.amount_usd
        from app.provider_calls pc
        join app.cost_ledger cl on cl.provider_call_id = pc.id
        where pc.run_id = ${runId}::uuid
          and pc.capability in ('categorize_decision', 'categorize_decision_multimodal')
        order by pc.created_at asc`,
    ])
    expect((catRow[0] as { input_modality: string }).input_modality).toBe('text_and_crop')
    expect(catProviderCalls.map((c) => (c as { capability: string }).capability)).toEqual([
      'categorize_decision',
      'categorize_decision_multimodal',
    ])
  })

  test('validity fallback inherits revision/page-1 dates, persists pwp_min_spend_idr, and POST /internal/v1/campaigns/revisions/:revisionId/auto-publish is idempotent', async () => {
    const db = pgDb()
    const tag = randomBytes(4).toString('hex')
    const app = appWithStorage(true)
    const releases = await registerTestReleases(app, tag)
    const runId = await createRun(app, 'extract')
    const src = await makeSource(db, { publicVisibility: 'public', runMode: 'manual_only' })
    const regRes = await dispatch(app, '/internal/v1/campaigns/revisions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `autopub-rev-${tag}`,
      },
      body: JSON.stringify({
        runId,
        storeSourceId: src.storeSourceId,
        sourceCampaignRef: `internal-autopub-${tag}`,
        title: `Internal AutoPub ${tag}`,
        validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
        discoveredPages: 2,
        manifestSha256Hex: sha256Hex(`autopub-manifest-${tag}`),
        manifest: { pages: 2 },
      }),
    })
    expect(regRes.status).toBe(201)
    const reg = (await regRes.json()) as { revisionId: string; version: number }

    const p1Bytes = makeJpegBytes(800, 1200, 3100)
    const putP1 = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${reg.revisionId}/pages/1`,
      {
        method: 'PUT',
        headers: {
          'content-type': 'image/jpeg',
          'x-evidence-sha256': sha256Hex(p1Bytes),
          'x-evidence-source-url': `https://www.superindo.co.id/p/${tag}/ap1.jpg`,
          'x-evidence-attribution': 'Superindo',
          'x-run-id': runId,
        },
        body: p1Bytes,
      }
    )
    expect(putP1.status).toBe(201)

    const p2Bytes = makeJpegBytes(800, 1200, 3200)
    const putP2 = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${reg.revisionId}/pages/2`,
      {
        method: 'PUT',
        headers: {
          'content-type': 'image/jpeg',
          'x-evidence-sha256': sha256Hex(p2Bytes),
          'x-evidence-source-url': `https://www.superindo.co.id/p/${tag}/ap2.jpg`,
          'x-evidence-attribution': 'Superindo',
          'x-run-id': runId,
        },
        body: p2Bytes,
      }
    )
    expect(putP2.status).toBe(201)

    const tilesRes = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${reg.revisionId}/tiles-declared`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ discoveredTiles: 2, expectedVersion: reg.version }),
      }
    )
    expect(tilesRes.status).toBe(200)

    // Page 1 has explicit PWP tile with printedPageValidity
    const p1Raw = JSON.stringify({
      printedPageValidity: {
        rawText: '1 - 19 Des 2026',
        validFrom: '2026-12-01',
        validUntilInclusive: '2026-12-19',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            name: `Kopi Kapal Api PWP ${tag}`,
            brand: 'Kapal Api',
            size: { raw: '165g', value: 165, unit: 'g' },
            pack: 'Pack',
            form: 'Bubuk',
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 14900, literalPriceText: '14.900', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: ['Tebus Murah'],
              multiBuy: null,
              paymentOrChannelCondition: 'Min. belanja Rp 100.000 di aplikasi My Super Indo',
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
    })
    const p1Res = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${reg.revisionId}/pages/1/extractions`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `autopub-p1-${tag}`,
        },
        body: JSON.stringify({
          runId,
          promptVersionId: releases.promptVersion.id,
          modelReleaseId: releases.modelRelease.id,
          pipelineReleaseId: releases.pipelineRelease.id,
          rawText: p1Raw,
          parseStatus: 'parsed',
          providerCall: {
            status: 'succeeded',
            estimatedCostUsd: 0.001,
            pricingVersion: '2026-12-10',
          },
        }),
      }
    )
    expect(p1Res.status).toBe(201)
    const p1Body = (await p1Res.json()) as {
      items: Array<{ offerVersionId: string; disposition: string }>
    }
    expect(p1Body.items[0]?.disposition).toBe('accepted')
    const [p1Ov] = await db.readonly`
      select pwp_min_spend_idr from app.offer_versions where id = ${p1Body.items[0]!.offerVersionId}::uuid`
    expect((p1Ov as { pwp_min_spend_idr: string }).pwp_min_spend_idr).toBe('100000')

    // Page 2 has NO printedPageValidity and NO tile validDates — must inherit revision/page-1 validity!
    const p2Raw = JSON.stringify({
      printedPageValidity: null,
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            name: `Teh Celup ${tag}`,
            brand: 'Sariwangi',
            size: { raw: '25 pcs', value: 25, unit: 'pcs' },
            pack: 'Box',
            form: null,
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 8900, literalPriceText: '8.900', perUnitBasis: null },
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
    })
    const p2Res = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${reg.revisionId}/pages/2/extractions`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `autopub-p2-${tag}`,
        },
        body: JSON.stringify({
          runId,
          promptVersionId: releases.promptVersion.id,
          modelReleaseId: releases.modelRelease.id,
          pipelineReleaseId: releases.pipelineRelease.id,
          rawText: p2Raw,
          parseStatus: 'parsed',
          providerCall: {
            status: 'succeeded',
            estimatedCostUsd: 0.001,
            pricingVersion: '2026-12-10',
          },
        }),
      }
    )
    expect(p2Res.status).toBe(201)
    const p2Body = (await p2Res.json()) as { items: Array<{ disposition: string }> }
    expect(p2Body.items[0]?.disposition).toBe('accepted')

    // Call internal auto-publish endpoint
    const apRes = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${reg.revisionId}/auto-publish`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `int-ap-${tag}`,
        },
        body: JSON.stringify({ maxTasks: 50 }),
      }
    )
    expect(apRes.status).toBe(200)
    const apBody = (await apRes.json()) as {
      revisionId: string
      publishedCount: number
      remainingCount: number
      revisionCompleted: boolean
      batchId: string | null
    }
    expect(apBody).toMatchObject({
      revisionId: reg.revisionId,
      publishedCount: 2,
      remainingCount: 0,
      revisionCompleted: true,
    })
    expect(apBody.batchId).toBeTruthy()

    // Idempotent replay
    const apReplay = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${reg.revisionId}/auto-publish`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `int-ap-${tag}`,
        },
        body: JSON.stringify({ maxTasks: 50 }),
      }
    )
    expect(apReplay.status).toBe(200)
    expect(await apReplay.json()).toEqual(apBody)

    // Conflicting idempotency key body -> 409
    const apConflict = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${reg.revisionId}/auto-publish`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `int-ap-${tag}`,
        },
        body: JSON.stringify({ maxTasks: 10 }),
      }
    )
    expect(apConflict.status).toBe(409)
  })
})
