import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as v from 'valibot'
import {
  ingestMarketBenchmarksRequestSchema,
  ingestMarketBenchmarksResponseSchema,
} from './market-benchmarks'
import {
  advanceRunRequestSchema,
  advanceRunResponseSchema,
  appendRunEventRequestSchema,
  appendRunEventResponseSchema,
  autoPublishRevisionRequestSchema,
  autoPublishRevisionResponseSchema,
  canonicalPackLabelSchema,
  capturePageHeadersSchema,
  capturePageResponseSchema,
  categoryInputModalitySchema,
  commitPublicationBatchRequestSchema,
  commitPublicationBatchResponseSchema,
  declareDiscoveredTilesRequestSchema,
  declareDiscoveredTilesResponseSchema,
  discoverySentinelCodeSchema,
  EVIDENCE_TILE_BACKFILL_LIMIT_DEFAULT,
  EVIDENCE_TILE_BACKFILL_LIMIT_MAX,
  EVIDENCE_TILE_BACKFILL_LIMIT_MIN,
  EVIDENCE_TILE_MAX_LONGEST_EDGE_PX,
  EVIDENCE_TILE_MAX_WIDTH_PX,
  EVIDENCE_TILE_MIN_DIMENSION_PX,
  errorBodySchema,
  evidenceTileBackfillTargetsResponseSchema,
  evidenceTileBboxSchema,
  ingestPageExtractionRequestSchema,
  ingestPageExtractionResponseSchema,
  ingestRunRequestSchema,
  ingestRunResponseSchema,
  internalCampaignRevisionDetailResponseSchema,
  internalPublicationBatchResponseSchema,
  internalSourceResponseSchema,
  internalSourceRevisionsResponseSchema,
  MAX_EVIDENCE_PAGE_BYTES,
  MAX_EVIDENCE_TILE_BYTES,
  MAX_PRODUCT_IMAGE_CANDIDATE_BYTES,
  MIN_PRODUCT_IMAGE_CANDIDATE_BYTES,
  putEvidenceTileHeadersSchema,
  putEvidenceTileResponseSchema,
  quarantineRunRequestSchema,
  quarantineRunResponseSchema,
  recordCanonicalizationsRequestSchema,
  recordCanonicalizationsResponseSchema,
  recordCategorySuggestionsRequestSchema,
  recordCategorySuggestionsResponseSchema,
  recordScheduledStatusRequestSchema,
  recordScheduledStatusResponseSchema,
  registerCampaignRevisionRequestSchema,
  registerCampaignRevisionResponseSchema,
  registerReleasesRequestSchema,
  registerReleasesResponseSchema,
  revisionCoverageRequestSchema,
  revisionCoverageResponseSchema,
  runEventTypeSchema,
  scheduledTickStatusSchema,
  strictUtcTimestampSchema,
  uploadImageCandidateHeadersSchema,
  uploadImageCandidateResponseSchema,
  type AppendRunEventRequest,
  type CapturePageHeaders,
  type CommitPublicationBatchRequest,
  type DeclareDiscoveredTilesRequest,
  type IngestPageExtractionRequest,
  type IngestRunRequest,
  type MarkRevisionBlockedRequest,
  type QuarantineRunRequest,
  type RecordCanonicalizationsRequest,
  type RecordCategorySuggestionsRequest,
  type RegisterCampaignRevisionRequest,
  type RegisterReleasesRequest,
  type UploadImageCandidateHeaders,
} from './wire'

// The wire contract is frozen with fixtures (M4; the cut): every fixture
// parses with exactly one named schema, no fixture is orphaned, and a
// tampered fixture is refused by the same schema — so a schema drift
// breaks this test instead of reaching the pipeline's vendored copy
// silently.

const FIXTURES_DIR = join(import.meta.dir, 'fixtures', 'internal')

const FIXTURE_SCHEMAS = {
  'ingest-run-request.json': ingestRunRequestSchema,
  'ingest-run-response.json': ingestRunResponseSchema,
  'advance-run-request.json': advanceRunRequestSchema,
  'advance-run-response.json': advanceRunResponseSchema,
  'source-response.json': internalSourceResponseSchema,
  'source-revisions-response.json': internalSourceRevisionsResponseSchema,
  'append-run-event-request.json': appendRunEventRequestSchema,
  'append-run-event-phase5-request.json': appendRunEventRequestSchema,
  'append-run-event-response.json': appendRunEventResponseSchema,
  'register-revision-request.json': registerCampaignRevisionRequestSchema,
  'register-revision-response.json': registerCampaignRevisionResponseSchema,
  'capture-page-headers.json': capturePageHeadersSchema,
  'capture-page-response.json': capturePageResponseSchema,
  'coverage-confirm-request.json': revisionCoverageRequestSchema,
  'coverage-block-request.json': revisionCoverageRequestSchema,
  'coverage-response.json': revisionCoverageResponseSchema,
  'revision-detail-response.json': internalCampaignRevisionDetailResponseSchema,
  'register-releases-request.json': registerReleasesRequestSchema,
  'register-releases-response.json': registerReleasesResponseSchema,
  'ingest-extraction-request.json': ingestPageExtractionRequestSchema,
  'ingest-extraction-response.json': ingestPageExtractionResponseSchema,
  'declare-tiles-request.json': declareDiscoveredTilesRequestSchema,
  'declare-tiles-response.json': declareDiscoveredTilesResponseSchema,
  'category-suggestions-request.json': recordCategorySuggestionsRequestSchema,
  'category-suggestions-response.json': recordCategorySuggestionsResponseSchema,
  'category-suggestions-multimodal-request.json': recordCategorySuggestionsRequestSchema,
  'category-suggestions-multimodal-response.json': recordCategorySuggestionsResponseSchema,
  'canonicalizations-request.json': recordCanonicalizationsRequestSchema,
  'canonicalizations-response.json': recordCanonicalizationsResponseSchema,
  'upload-image-candidate-headers.json': uploadImageCandidateHeadersSchema,
  'upload-image-candidate-response.json': uploadImageCandidateResponseSchema,
  'put-evidence-tile-headers.json': putEvidenceTileHeadersSchema,
  'put-evidence-tile-response.json': putEvidenceTileResponseSchema,
  'evidence-tile-backfill-targets-response.json': evidenceTileBackfillTargetsResponseSchema,
  'quarantine-run-request.json': quarantineRunRequestSchema,
  'quarantine-run-response.json': quarantineRunResponseSchema,
  'publication-batch-response.json': internalPublicationBatchResponseSchema,
  'commit-publication-batch-request.json': commitPublicationBatchRequestSchema,
  'commit-publication-batch-response.json': commitPublicationBatchResponseSchema,
  'auto-publish-revision-request.json': autoPublishRevisionRequestSchema,
  'auto-publish-revision-response.json': autoPublishRevisionResponseSchema,
  'scheduled-status-request.json': recordScheduledStatusRequestSchema,
  'scheduled-status-response.json': recordScheduledStatusResponseSchema,
  'market-benchmarks-ingest.request.json': ingestMarketBenchmarksRequestSchema,
  'market-benchmarks-ingest.response.json': ingestMarketBenchmarksResponseSchema,
  'error-body.json': errorBodySchema,
} as const

type FixtureName = keyof typeof FIXTURE_SCHEMAS

function readFixture(name: FixtureName): unknown {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, name), 'utf8'))
}

describe('the frozen internal wire fixtures', () => {
  it('every fixture parses with its schema', () => {
    for (const [name, schema] of Object.entries(FIXTURE_SCHEMAS)) {
      const parsed = v.safeParse(schema, readFixture(name as FixtureName))
      expect({ fixture: name, ok: parsed.success }).toEqual({ fixture: name, ok: true })
    }
  })

  it('every fixture file has a schema — an orphaned fixture fails the freeze', () => {
    const onDisk = readdirSync(FIXTURES_DIR)
      .filter((name) => name.endsWith('.json'))
      .sort()
    expect(onDisk).toEqual(Object.keys(FIXTURE_SCHEMAS).sort())
  })

  it('a tampered ingest request is refused (strict: no extra fields, no unknown verbs)', () => {
    const base = readFixture('ingest-run-request.json') as IngestRunRequest
    const withExtra = { ...base, unexpected: true }
    expect(v.safeParse(ingestRunRequestSchema, withExtra).success).toBe(false)
    const withBadVerb = { ...base, commandKind: 'scrape' }
    expect(v.safeParse(ingestRunRequestSchema, withBadVerb).success).toBe(false)
    const missingRelease = { commandKind: base.commandKind }
    expect(v.safeParse(ingestRunRequestSchema, missingRelease).success).toBe(false)
  })

  it('a tampered advance request or response is refused', () => {
    const advance = readFixture('advance-run-request.json') as { to: string }
    expect(v.safeParse(advanceRunRequestSchema, { to: advance.to, extra: 1 }).success).toBe(false)
    expect(v.safeParse(advanceRunRequestSchema, { to: 'done' }).success).toBe(false)
    const response = readFixture('advance-run-response.json') as { runId: string; status: string }
    expect(
      v.safeParse(advanceRunResponseSchema, { runId: response.runId, status: 'done' }).success
    ).toBe(false)
  })

  it('tampered discovery event requests and responses are refused', () => {
    const base = readFixture('append-run-event-request.json') as AppendRunEventRequest
    expect(v.safeParse(appendRunEventRequestSchema, { ...base, extra: 1 }).success).toBe(false)
    expect(
      v.safeParse(appendRunEventRequestSchema, { ...base, eventType: 'run.bogus' }).success
    ).toBe(false)
    expect(
      v.safeParse(appendRunEventResponseSchema, {
        ...(readFixture('append-run-event-response.json') as Record<string, unknown>),
        seq: 0,
      }).success
    ).toBe(false)
  })

  it('tampered source responses and sentinel codes are refused', () => {
    const base = readFixture('source-response.json') as Record<string, unknown>
    expect(
      v.safeParse(internalSourceResponseSchema, { ...base, storeCode: 'Bad_Code' }).success
    ).toBe(false)
    expect(v.safeParse(internalSourceResponseSchema, { ...base, runMode: 'always' }).success).toBe(
      false
    )
    expect(discoverySentinelCodeSchema.options).toHaveLength(13)
    expect(v.safeParse(discoverySentinelCodeSchema, 'provider_quota_exhausted').success).toBe(true)
    expect(v.safeParse(discoverySentinelCodeSchema, 'provider_unavailable').success).toBe(true)
    expect(v.safeParse(discoverySentinelCodeSchema, 'unknown_sentinel').success).toBe(false)
  })

  it('tampered revision registration requests and responses are refused', () => {
    const base = readFixture('register-revision-request.json') as RegisterCampaignRevisionRequest
    expect(
      v.safeParse(registerCampaignRevisionRequestSchema, { ...base, extra: true }).success
    ).toBe(false)
    expect(
      v.safeParse(registerCampaignRevisionRequestSchema, { ...base, discoveredPages: 0 }).success
    ).toBe(false)
    expect(
      v.safeParse(registerCampaignRevisionRequestSchema, { ...base, title: '   ' }).success
    ).toBe(false)
    expect(
      v.safeParse(registerCampaignRevisionRequestSchema, { ...base, sourceCampaignRef: '   ' })
        .success
    ).toBe(false)
    expect(
      v.safeParse(registerCampaignRevisionRequestSchema, { ...base, manifestSha256Hex: 'abcd' })
        .success
    ).toBe(false)
    expect(
      v.safeParse(registerCampaignRevisionRequestSchema, {
        ...base,
        validDuring: { lower: '12-03-2026', upper: '2026-12-10' },
      }).success
    ).toBe(false)
    expect(
      v.safeParse(registerCampaignRevisionResponseSchema, {
        ...(readFixture('register-revision-response.json') as Record<string, unknown>),
        coverageState: 'complete',
      }).success
    ).toBe(false)
  })

  it('tampered capture-page headers and responses are refused, and page byte limit is 10 MiB', () => {
    expect(MAX_EVIDENCE_PAGE_BYTES).toBe(10 * 1024 * 1024)
    const headers = readFixture('capture-page-headers.json') as CapturePageHeaders
    expect(v.safeParse(capturePageHeadersSchema, { ...headers, extra: 'x' }).success).toBe(false)
    expect(
      v.safeParse(capturePageHeadersSchema, { ...headers, 'content-type': 'image/gif' }).success
    ).toBe(false)
    expect(
      v.safeParse(capturePageHeadersSchema, {
        ...headers,
        'x-evidence-source-url': 'http://insecure.example.com/page.jpg',
      }).success
    ).toBe(false)
    expect(
      v.safeParse(capturePageHeadersSchema, { ...headers, 'x-evidence-sha256': 'bad' }).success
    ).toBe(false)
    expect(
      v.safeParse(capturePageResponseSchema, {
        ...(readFixture('capture-page-response.json') as Record<string, unknown>),
        outcome: 'deleted',
      }).success
    ).toBe(false)
  })

  it('tampered coverage requests and responses are refused', () => {
    const confirm = readFixture('coverage-confirm-request.json') as Record<string, unknown>
    expect(v.safeParse(revisionCoverageRequestSchema, { ...confirm, extra: true }).success).toBe(
      false
    )
    const block = readFixture('coverage-block-request.json') as MarkRevisionBlockedRequest
    expect(v.safeParse(revisionCoverageRequestSchema, { ...block, to: 'complete' }).success).toBe(
      false
    )
    expect(
      v.safeParse(revisionCoverageRequestSchema, { ...block, reasonCode: 'invented_code' }).success
    ).toBe(false)
    expect(
      v.safeParse(revisionCoverageResponseSchema, {
        ...(readFixture('coverage-response.json') as Record<string, unknown>),
        discoveredPages: 0,
      }).success
    ).toBe(false)
  })

  it('the error body carries a string error field; the type is frozen, extras are tolerated', () => {
    expect(v.safeParse(errorBodySchema, { error: 'bad_request' }).success).toBe(true)
    expect(v.safeParse(errorBodySchema, { error: 400 }).success).toBe(false)
    // Non-strict on purpose: the server may add detail without a wire break.
    expect(v.safeParse(errorBodySchema, { error: 'bad_request', detail: 'x' }).success).toBe(true)
  })

  it('Phase 5 run event types include extraction, reprocess, enrichment, publish, and quarantine', () => {
    for (const eventType of [
      'extraction.page_succeeded',
      'extraction.page_failed',
      'extraction.non_promo_detected',
      'extraction.failed',
      'reprocess.started',
      'reprocess.failed',
      'enrichment.canonicalized',
      'enrichment.completed',
      'publish.committed',
      'spool.quarantined',
    ]) {
      expect(v.safeParse(runEventTypeSchema, eventType).success).toBe(true)
    }
    expect(v.safeParse(runEventTypeSchema, 'unknown.event').success).toBe(false)
  })

  it('tampered Phase 5 release, extraction, tiles, category, image, quarantine, and publish fixtures are refused', () => {
    const releasesReq = readFixture('register-releases-request.json') as RegisterReleasesRequest
    expect(v.safeParse(registerReleasesRequestSchema, { ...releasesReq, extra: 1 }).success).toBe(
      false
    )
    expect(
      v.safeParse(registerReleasesRequestSchema, {
        ...releasesReq,
        modelRelease: { ...releasesReq.modelRelease, provider: 'openai' },
      }).success
    ).toBe(false)

    const extractReq = readFixture('ingest-extraction-request.json') as IngestPageExtractionRequest
    expect(
      v.safeParse(ingestPageExtractionRequestSchema, { ...extractReq, extra: true }).success
    ).toBe(false)
    expect(
      v.safeParse(ingestPageExtractionRequestSchema, {
        ...extractReq,
        providerCall: { ...extractReq.providerCall, estimatedCostUsd: -1 },
      }).success
    ).toBe(false)

    const tilesReq = readFixture('declare-tiles-request.json') as DeclareDiscoveredTilesRequest
    expect(
      v.safeParse(declareDiscoveredTilesRequestSchema, { ...tilesReq, discoveredTiles: -1 }).success
    ).toBe(false)
    expect(
      v.safeParse(declareDiscoveredTilesRequestSchema, { ...tilesReq, expectedVersion: 0 }).success
    ).toBe(false)

    const catReq = readFixture(
      'category-suggestions-request.json'
    ) as RecordCategorySuggestionsRequest
    expect(
      v.safeParse(recordCategorySuggestionsRequestSchema, {
        ...catReq,
        suggestions: [{ ...catReq.suggestions[0], confidence: 1.5 }],
      }).success
    ).toBe(false)

    expect(MIN_PRODUCT_IMAGE_CANDIDATE_BYTES).toBe(2 * 1024)
    expect(MAX_PRODUCT_IMAGE_CANDIDATE_BYTES).toBe(5 * 1024 * 1024)
    const imgHeaders = readFixture(
      'upload-image-candidate-headers.json'
    ) as UploadImageCandidateHeaders
    expect(
      v.safeParse(uploadImageCandidateHeadersSchema, { ...imgHeaders, extra: '1' }).success
    ).toBe(false)
    expect(
      v.safeParse(uploadImageCandidateHeadersSchema, {
        ...imgHeaders,
        'x-source-url': 'http://insecure.example.com/a.jpg',
      }).success
    ).toBe(false)

    const quarReq = readFixture('quarantine-run-request.json') as QuarantineRunRequest
    expect(
      v.safeParse(quarantineRunRequestSchema, { ...quarReq, kind: 'unknown_kind' }).success
    ).toBe(false)

    const commitReq = readFixture(
      'commit-publication-batch-request.json'
    ) as CommitPublicationBatchRequest
    expect(
      v.safeParse(commitPublicationBatchRequestSchema, {
        ...commitReq,
        expectedManifestHashHex: 'short',
      }).success
    ).toBe(false)
  })

  it('validates canonicalization contract, closed packLabel enum, multimodal category modality, and extraction canonicalization queue', () => {
    expect(canonicalPackLabelSchema.options).toEqual([
      'Bag',
      'Pouch',
      'Botol',
      'Box',
      'Kaleng',
      'Pack',
      'Sachet',
      'Cup',
      'Tub',
      'Toples',
      'Karton',
      'Tepak',
    ])
    expect(v.safeParse(canonicalPackLabelSchema, 'bag').success).toBe(false)
    expect(v.safeParse(categoryInputModalitySchema, 'text_and_crop').success).toBe(true)
    expect(v.safeParse(categoryInputModalitySchema, 'audio').success).toBe(false)

    const extractRes = readFixture('ingest-extraction-response.json') as Record<string, unknown>
    expect(
      v.safeParse(ingestPageExtractionResponseSchema, {
        ...extractRes,
        itemIdsNeedingCanonicalization: ['01930000-0000-7000-8000-000000000504'],
      }).success
    ).toBe(true)
    const { itemIdsNeedingCanonicalization: _omitted, ...withoutCanonIds } = extractRes
    expect(v.safeParse(ingestPageExtractionResponseSchema, withoutCanonIds).success).toBe(false)
    expect(
      v.safeParse(ingestPageExtractionResponseSchema, {
        ...extractRes,
        itemIdsNeedingCanonicalization: ['not-a-uuid'],
      }).success
    ).toBe(false)

    const canonReq = readFixture('canonicalizations-request.json') as RecordCanonicalizationsRequest
    expect(
      v.safeParse(recordCanonicalizationsRequestSchema, { ...canonReq, extra: true }).success
    ).toBe(false)
    expect(
      v.safeParse(recordCanonicalizationsRequestSchema, {
        ...canonReq,
        items: [{ ...canonReq.items[1], name: '   ' }],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(recordCanonicalizationsRequestSchema, {
        ...canonReq,
        items: [{ ...canonReq.items[1], packLabel: 'Refill' }],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(recordCanonicalizationsRequestSchema, {
        ...canonReq,
        items: [{ ...canonReq.items[1], sizeValue: 250, sizeUnit: null }],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(recordCanonicalizationsRequestSchema, {
        ...canonReq,
        items: [{ ...canonReq.items[1], packCount: 0 }],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(recordCanonicalizationsRequestSchema, {
        ...canonReq,
        items: [
          {
            ...canonReq.items[0],
            suggestedSplitSkus: [canonReq.items[0]!.suggestedSplitSkus[0]!],
          },
        ],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(recordCanonicalizationsRequestSchema, {
        ...canonReq,
        items: [
          {
            ...canonReq.items[1],
            isMultiSizeBundle: false,
            suggestedSplitSkus: [canonReq.items[0]!.suggestedSplitSkus[0]!],
          },
        ],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(recordCanonicalizationsRequestSchema, {
        ...canonReq,
        items: Array.from({ length: 51 }, () => canonReq.items[1]!),
      }).success
    ).toBe(false)

    const canonRes = readFixture('canonicalizations-response.json') as Record<string, unknown>
    expect(
      v.safeParse(recordCanonicalizationsResponseSchema, {
        ...canonRes,
        results: [
          { ...(canonRes.results as Record<string, unknown>[])[0], splitSuggestionCount: -1 },
        ],
      }).success
    ).toBe(false)

    const multiCatReq = readFixture(
      'category-suggestions-multimodal-request.json'
    ) as RecordCategorySuggestionsRequest
    expect(
      v.safeParse(recordCategorySuggestionsRequestSchema, {
        ...multiCatReq,
        suggestions: [{ ...multiCatReq.suggestions[0]!, inputModality: 'image_only' }],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(recordCategorySuggestionsRequestSchema, {
        ...multiCatReq,
        additionalProviderCalls: [
          { ...multiCatReq.providerCall, capability: 'categorize_decision_multimodal' },
        ],
      }).success
    ).toBe(true)
    expect(
      v.safeParse(recordCategorySuggestionsRequestSchema, {
        ...multiCatReq,
        additionalProviderCalls: [{ ...multiCatReq.providerCall, capability: 'ocr_extract' }],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(recordCategorySuggestionsRequestSchema, {
        ...multiCatReq,
        additionalProviderCalls: [{ ...multiCatReq.providerCall, estimatedCostUsd: -0.01 }],
      }).success
    ).toBe(false)

    // Auto-publish contract validation
    expect(v.safeParse(autoPublishRevisionRequestSchema, { maxTasks: 0 }).success).toBe(false)
    expect(v.safeParse(autoPublishRevisionRequestSchema, { maxTasks: 201 }).success).toBe(false)
    expect(v.safeParse(autoPublishRevisionRequestSchema, { extra: true }).success).toBe(false)
    expect(v.safeParse(autoPublishRevisionResponseSchema, { revisionId: 'bad' }).success).toBe(
      false
    )

    // Source revisions listing contract validation
    const sourceRevs = readFixture('source-revisions-response.json') as {
      storeSourceId: string
      storeCode: string
      revisions: Array<Record<string, unknown>>
    }
    expect(
      v.safeParse(internalSourceRevisionsResponseSchema, {
        ...sourceRevs,
        revisions: [{ ...sourceRevs.revisions[0], coverageState: 'coverage_failed' }],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(internalSourceRevisionsResponseSchema, {
        ...sourceRevs,
        revisions: [{ ...sourceRevs.revisions[0], pageSha256Hexes: ['not-a-sha'] }],
      }).success
    ).toBe(false)
  })

  it('validates durable evidence tile contract constants, headers, response, and backfill targets', () => {
    expect(MAX_EVIDENCE_TILE_BYTES).toBe(64 * 1024)
    expect(EVIDENCE_TILE_MIN_DIMENSION_PX).toBe(16)
    expect(EVIDENCE_TILE_MAX_WIDTH_PX).toBe(400)
    expect(EVIDENCE_TILE_MAX_LONGEST_EDGE_PX).toBe(768)
    expect(EVIDENCE_TILE_BACKFILL_LIMIT_MIN).toBe(1)
    expect(EVIDENCE_TILE_BACKFILL_LIMIT_MAX).toBe(2000)
    expect(EVIDENCE_TILE_BACKFILL_LIMIT_DEFAULT).toBe(500)

    const headers = readFixture('put-evidence-tile-headers.json') as Record<string, unknown>
    expect(v.safeParse(putEvidenceTileHeadersSchema, { ...headers, extra: 'x' }).success).toBe(
      false
    )
    expect(v.safeParse(putEvidenceTileHeadersSchema, { 'x-evidence-sha256': 'nope' }).success).toBe(
      false
    )
    expect(
      v.safeParse(putEvidenceTileHeadersSchema, {
        'x-evidence-sha256': headers['x-evidence-sha256'],
      }).success
    ).toBe(true)

    const tileRes = readFixture('put-evidence-tile-response.json') as Record<string, unknown>
    expect(v.safeParse(putEvidenceTileResponseSchema, { ...tileRes, extra: true }).success).toBe(
      false
    )
    expect(
      v.safeParse(putEvidenceTileResponseSchema, { ...tileRes, outcome: 'created' }).success
    ).toBe(false)
    expect(v.safeParse(putEvidenceTileResponseSchema, { ...tileRes, width: 15 }).success).toBe(
      false
    )
    expect(v.safeParse(putEvidenceTileResponseSchema, { ...tileRes, width: 401 }).success).toBe(
      false
    )
    expect(v.safeParse(putEvidenceTileResponseSchema, { ...tileRes, height: 769 }).success).toBe(
      false
    )
    expect(v.safeParse(putEvidenceTileResponseSchema, { ...tileRes, sizeBytes: 0 }).success).toBe(
      false
    )
    expect(
      v.safeParse(putEvidenceTileResponseSchema, { ...tileRes, sha256Hex: 'bad' }).success
    ).toBe(false)
    expect(v.safeParse(putEvidenceTileResponseSchema, tileRes).success).toBe(true)

    const targets = readFixture('evidence-tile-backfill-targets-response.json') as {
      totalRemaining: number
      targets: Array<Record<string, unknown>>
    }
    expect(v.safeParse(evidenceTileBboxSchema, [0.1, 0.2, 0.8, 0.9]).success).toBe(true)
    expect(v.safeParse(evidenceTileBboxSchema, [0.1, 0.2, 0.8]).success).toBe(false)
    expect(
      v.safeParse(evidenceTileBackfillTargetsResponseSchema, {
        ...targets,
        extra: true,
      }).success
    ).toBe(false)
    expect(
      v.safeParse(evidenceTileBackfillTargetsResponseSchema, {
        ...targets,
        totalRemaining: -1,
      }).success
    ).toBe(false)
    expect(
      v.safeParse(evidenceTileBackfillTargetsResponseSchema, {
        ...targets,
        targets: [{ ...targets.targets[0], evidenceBbox: [0.5, 0.1, 0.4, 0.9] }],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(evidenceTileBackfillTargetsResponseSchema, {
        ...targets,
        targets: [{ ...targets.targets[0], evidenceBbox: [0.1, 0.2, 0.8, 1.1] }],
      }).success
    ).toBe(false)
    expect(
      v.safeParse(evidenceTileBackfillTargetsResponseSchema, {
        ...targets,
        targets: [{ ...targets.targets[0], extra: 1 }],
      }).success
    ).toBe(false)
    expect(v.safeParse(evidenceTileBackfillTargetsResponseSchema, targets).success).toBe(true)
  })

  it('validates scheduled-status request/response fixtures and rejects tampered payloads', () => {
    const req = readFixture('scheduled-status-request.json') as Record<string, unknown>
    const res = readFixture('scheduled-status-response.json') as Record<string, unknown>

    expect(scheduledTickStatusSchema.options).toEqual([
      'ok',
      'noop',
      'skipped',
      'paused_mid_run',
      'error',
      'sentinel',
      'auto_publish_incomplete',
      'budget_aborted',
    ])
    expect(v.safeParse(strictUtcTimestampSchema, '2026-12-28T05:30:00Z').success).toBe(true)
    expect(v.safeParse(strictUtcTimestampSchema, '2026-12-28T05:30:00.123456Z').success).toBe(true)
    expect(v.safeParse(strictUtcTimestampSchema, '2026-02-30T00:00:00Z').success).toBe(false)
    expect(v.safeParse(strictUtcTimestampSchema, '2026-12-28T05:30:00+07:00').success).toBe(false)
    expect(v.safeParse(strictUtcTimestampSchema, '2026-12-28T25:00:00Z').success).toBe(false)

    // Minimal payload applies defaults cleanly
    const minimal = v.safeParse(recordScheduledStatusRequestSchema, {
      status: 'noop',
      exitCode: 0,
      reason: 'noop_unchanged',
      durationMs: 1200,
      spendUsd: 0,
      pipelineReleaseRef: 'groceries-scraper@abc1234',
      recordedAt: '2026-12-28T05:30:00Z',
    })
    expect(minimal.success).toBe(true)
    if (minimal.success) {
      expect(minimal.output.revisionsFound).toBe(0)
      expect(minimal.output.callsUsed).toBe(0)
      expect(minimal.output.errorMessage).toBeNull()
      expect(minimal.output.maxSpendUsd).toBeNull()
    }

    // Tampered requests
    expect(v.safeParse(recordScheduledStatusRequestSchema, { ...req, extra: 1 }).success).toBe(
      false
    )
    expect(
      v.safeParse(recordScheduledStatusRequestSchema, { ...req, status: 'unknown' }).success
    ).toBe(false)
    expect(v.safeParse(recordScheduledStatusRequestSchema, { ...req, exitCode: 4 }).success).toBe(
      false
    )
    expect(v.safeParse(recordScheduledStatusRequestSchema, { ...req, reason: '   ' }).success).toBe(
      false
    )
    expect(
      v.safeParse(recordScheduledStatusRequestSchema, { ...req, durationMs: -1 }).success
    ).toBe(false)
    expect(
      v.safeParse(recordScheduledStatusRequestSchema, { ...req, spendUsd: 10000 }).success
    ).toBe(false)
    expect(
      v.safeParse(recordScheduledStatusRequestSchema, {
        ...req,
        errorMessage: 'x'.repeat(1001),
      }).success
    ).toBe(false)
    expect(
      v.safeParse(recordScheduledStatusRequestSchema, {
        ...req,
        recordedAt: '2026-02-29T00:00:00Z',
      }).success
    ).toBe(false)

    // Tampered responses
    expect(v.safeParse(recordScheduledStatusResponseSchema, { ...res, id: 'bad' }).success).toBe(
      false
    )
    expect(
      v.safeParse(recordScheduledStatusResponseSchema, { ...res, storeCode: 'Bad_Code' }).success
    ).toBe(false)
    expect(
      v.safeParse(recordScheduledStatusResponseSchema, { ...res, status: 'bad' }).success
    ).toBe(false)
  })
})
