import type { Hono } from 'hono'
import { describeRoute, resolver } from 'hono-openapi'
import * as v from 'valibot'
import {
  MAX_EVIDENCE_PAGE_BYTES,
  MAX_PRODUCT_IMAGE_CANDIDATE_BYTES,
  MIN_PRODUCT_IMAGE_CANDIDATE_BYTES,
  autoPublishRevisionRequestSchema,
  autoPublishRevisionResponseSchema,
  commitPublicationBatchRequestSchema,
  commitPublicationBatchResponseSchema,
  declareDiscoveredTilesRequestSchema,
  declareDiscoveredTilesResponseSchema,
  idempotencyKeySchema,
  ingestPageExtractionRequestSchema,
  ingestPageExtractionResponseSchema,
  internalCampaignRevisionDetailResponseSchema,
  internalPublicationBatchResponseSchema,
  quarantineRunRequestSchema,
  quarantineRunResponseSchema,
  recordCanonicalizationsRequestSchema,
  recordCanonicalizationsResponseSchema,
  recordCategorySuggestionsRequestSchema,
  recordCategorySuggestionsResponseSchema,
  registerReleasesRequestSchema,
  registerReleasesResponseSchema,
  uploadImageCandidateHeadersSchema,
  uploadImageCandidateResponseSchema,
  uuidSchema,
  type UploadImageCandidateHeaders,
} from '../../contract'
import { AutoPublishPreconditionError, autoPublishRevisionIdempotent } from '../../core/admin'
import {
  CampaignRevisionNotFoundError,
  CoverageIncompleteError,
  DiscoveredTilesImmutableError,
  RevisionConflictError,
  declareDiscoveredTiles,
  findCampaignPage,
  getCampaignRevisionDetail,
} from '../../core/campaigns'
import {
  CanonicalizationItemNotFoundError,
  CanonicalizationReleaseNotFoundError,
  InvalidCanonicalizationInputError,
  PIPELINE_SYSTEM_ACTOR,
  recordCanonicalizationsIdempotent,
} from '../../core/canonicalizations'
import {
  CategoryReleaseNotFoundError,
  CategoryTargetNotFoundError,
  InvalidCategorySlugError,
  InvalidTaxonomyError,
  recordCategorySuggestionsIdempotent,
} from '../../core/categorization'
import { getVerifiedAsset } from '../../core/evidence'
import {
  ExtractionHashMismatchError,
  ExtractionReleaseNotFoundError,
  PageAlreadyExtractedError,
  PageContextNotFoundError,
  ingestPageExtractionIdempotent,
  listExtractedPageNos,
} from '../../core/extractions'
import { IdempotencyConflictError } from '../../core/ingest'
import {
  ImageReleaseNotFoundError,
  ImageTargetNotFoundError,
  InvalidImageCandidateRuleError,
  uploadProductImageCandidate,
} from '../../core/product-images'
import {
  BatchNotApprovedError,
  BatchNotFoundError,
  ManifestMismatchError,
  NothingToWithdrawError,
  VersionNotAcceptableError,
  commitApprovedPublicationBatchIdempotent,
  getInternalPublicationBatchPreflight,
} from '../../core/publication'
import { ReleaseMetadataConflictError, registerReleaseBundle } from '../../core/releases'
import {
  RunNotFoundError,
  RunQuarantinedError,
  findRun,
  recordArtifactCorruption,
} from '../../core/runs'
import { inspectImageBytes, validateProductImageDimensions } from '../../domain'
import { sha256Hex } from '../../platform/crypto'
import { EvidenceCorruptionError } from '../../platform/storage/port'
import {
  PAGE_NO_RE,
  errorResponse,
  readBoundedRawBody,
  requireDeps,
  type InternalEnv,
  type InternalRouteDeps,
} from './helpers'
import { mountPhase5TileRoutes } from './phase5-tile-routes'

const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/

function decodeStrictBase64(encoded: string): Uint8Array | null {
  const cleaned = encoded.replace(/\s+/g, '')
  if (cleaned.length === 0 || cleaned.length % 4 !== 0 || !STRICT_BASE64_RE.test(cleaned)) {
    return null
  }
  const bytes = Buffer.from(cleaned, 'base64')
  return bytes.byteLength > 0 ? new Uint8Array(bytes) : null
}

function collectOptionalHeader(raw: string | undefined): string | undefined {
  return raw !== undefined && raw.length > 0 ? raw : undefined
}

function parseImageCandidateHeaders(req: {
  header: (name: string) => string | undefined
}): UploadImageCandidateHeaders | null {
  const raw: Record<string, string | undefined> = {
    'x-evidence-sha256': req.header('x-evidence-sha256'),
    'x-target-type': req.header('x-target-type'),
    'x-target-id': req.header('x-target-id'),
    'x-image-source': req.header('x-image-source'),
    'x-source-url': req.header('x-source-url'),
    'x-attribution': req.header('x-attribution'),
    'x-image-kind': req.header('x-image-kind'),
    'x-brand-match-status': req.header('x-brand-match-status'),
  }
  const optionalKeys = [
    'x-source-brand',
    'x-run-id',
    'x-revision-id',
    'x-model-release-id',
    'x-provider-call-status',
    'x-provider-pricing-version',
    'x-provider-input-tokens',
    'x-provider-output-tokens',
    'x-provider-thinking-tokens',
    'x-provider-cached-input-tokens',
    'x-provider-latency-ms',
    'x-provider-estimated-cost-usd',
    'x-provider-external-interaction-id',
  ] as const
  for (const key of optionalKeys) {
    const val = collectOptionalHeader(req.header(key))
    if (val !== undefined) {
      raw[key] = val
    }
  }
  const parsed = v.safeParse(uploadImageCandidateHeadersSchema, raw)
  return parsed.success ? parsed.output : null
}

function hasAnyProviderTelemetryHeader(headers: UploadImageCandidateHeaders): boolean {
  return (
    headers['x-model-release-id'] !== undefined ||
    headers['x-provider-call-status'] !== undefined ||
    headers['x-provider-pricing-version'] !== undefined ||
    headers['x-provider-input-tokens'] !== undefined ||
    headers['x-provider-output-tokens'] !== undefined ||
    headers['x-provider-thinking-tokens'] !== undefined ||
    headers['x-provider-cached-input-tokens'] !== undefined ||
    headers['x-provider-latency-ms'] !== undefined ||
    headers['x-provider-estimated-cost-usd'] !== undefined ||
    headers['x-provider-external-interaction-id'] !== undefined
  )
}

export function mountPhase5Routes(
  app: Hono<InternalEnv>,
  deps: InternalRouteDeps | undefined
): void {
  // 1. GET /internal/v1/campaigns/revisions/:revisionId
  app.get(
    '/internal/v1/campaigns/revisions/:revisionId',
    describeRoute({
      description:
        'Fetch campaign revision metadata, captured pages, and already-extracted page numbers for stateless extract/reprocess checkpoint resume.',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Revision metadata, pages, and extracted page numbers.',
          content: {
            'application/json': {
              schema: resolver(internalCampaignRevisionDetailResponseSchema),
            },
          },
        },
        400: errorResponse('Invalid revisionId path parameter.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('Campaign revision does not exist.'),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      const revisionId = c.req.param('revisionId')
      if (!v.safeParse(uuidSchema, revisionId).success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const [detail, extractedPageNos] = await Promise.all([
        getCampaignRevisionDetail(sql, revisionId),
        listExtractedPageNos(sql, revisionId),
      ])
      if (detail === null) {
        return c.json({ error: 'not_found' }, 404)
      }
      return c.json({ ...detail, extractedPageNos }, 200)
    }
  )

  // 2. GET /internal/v1/campaigns/revisions/:revisionId/pages/:pageNo/bytes
  app.get(
    '/internal/v1/campaigns/revisions/:revisionId/pages/:pageNo/bytes',
    describeRoute({
      description:
        'Stream verified frozen brochure page bytes from StoragePort with X-Evidence-Sha256 and Content-Type headers.',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Verified frozen page bytes.',
          content: {
            'application/octet-stream': { schema: { type: 'string', format: 'binary' } },
          },
        },
        400: errorResponse('Invalid revisionId or pageNo path parameter.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('Campaign page or verified evidence object does not exist.'),
        422: errorResponse('Stored evidence object failed SHA-256 verification.'),
        503: errorResponse('Evidence R2 storage is not configured on this unit.'),
      },
    }),
    async (c) => {
      const { sql, storage } = requireDeps(deps)
      if (storage === undefined) {
        return c.json({ error: 'evidence_storage_unconfigured' }, 503)
      }
      const revisionId = c.req.param('revisionId')
      const pageNoRaw = c.req.param('pageNo')
      if (!v.safeParse(uuidSchema, revisionId).success || !PAGE_NO_RE.test(pageNoRaw)) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const pageNo = Number(pageNoRaw)
      const page = await findCampaignPage(sql, { revisionId, pageNo })
      if (page === null) {
        return c.json({ error: 'not_found' }, 404)
      }
      try {
        const loaded = await getVerifiedAsset(sql, storage, {
          visibility: 'public',
          sha256Hex: page.evidenceSha256Hex,
        })
        if (loaded === null) {
          return c.json({ error: 'not_found' }, 404)
        }
        c.header('content-type', loaded.asset.mimeType)
        c.header('x-evidence-sha256', loaded.asset.sha256Hex)
        c.header('content-length', String(loaded.bytes.byteLength))
        c.header('cache-control', 'no-store')
        return c.body(loaded.bytes as Uint8Array<ArrayBuffer>, 200)
      } catch (error) {
        if (error instanceof EvidenceCorruptionError) {
          return c.json({ error: 'evidence_corrupted' }, 422)
        }
        throw error
      }
    }
  )

  // 3. POST /internal/v1/releases/register
  app.post(
    '/internal/v1/releases/register',
    describeRoute({
      description:
        'Idempotently register or verify prompt_versions, model_releases, and pipeline_releases provenance rows.',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Registered or verified release provenance rows.',
          content: {
            'application/json': { schema: resolver(registerReleasesResponseSchema) },
          },
        },
        400: errorResponse('Invalid or empty release registration payload.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        409: errorResponse('Natural key already registered with conflicting metadata.'),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json({ error: 'bad_request' }, 400)
      }
      const parsed = v.safeParse(registerReleasesRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const { promptVersion, modelRelease, pipelineRelease } = parsed.output
      if (
        promptVersion === undefined &&
        modelRelease === undefined &&
        pipelineRelease === undefined
      ) {
        return c.json({ error: 'bad_request' }, 400)
      }
      try {
        const registered = await registerReleaseBundle(sql, parsed.output)
        return c.json(
          {
            promptVersion: registered.promptVersion
              ? {
                  id: registered.promptVersion.id,
                  promptKey: registered.promptVersion.promptKey,
                  version: registered.promptVersion.version,
                  sha256Hex: registered.promptVersion.sha256Hex,
                  schemaVersion: registered.promptVersion.schemaVersion,
                  schemaSha256Hex: registered.promptVersion.schemaSha256Hex,
                }
              : null,
            modelRelease: registered.modelRelease
              ? {
                  id: registered.modelRelease.id,
                  provider: registered.modelRelease.provider,
                  model: registered.modelRelease.model,
                  thinkingLevel: registered.modelRelease.thinkingLevel,
                  pricingVersion: registered.modelRelease.pricingVersion,
                }
              : null,
            pipelineRelease: registered.pipelineRelease
              ? {
                  id: registered.pipelineRelease.id,
                  releaseRef: registered.pipelineRelease.releaseRef,
                  gitSha: registered.pipelineRelease.gitSha,
                }
              : null,
          },
          200
        )
      } catch (error) {
        if (error instanceof ReleaseMetadataConflictError) {
          return c.json({ error: 'release_conflict' }, 409)
        }
        throw error
      }
    }
  )

  // 4. POST /internal/v1/campaigns/revisions/:revisionId/pages/:pageNo/extractions
  app.post(
    '/internal/v1/campaigns/revisions/:revisionId/pages/:pageNo/extractions',
    describeRoute({
      description:
        'Idempotently persist raw paid AI response in private R2, provider telemetry/cost ledger, and (when parsed) validated tiles, offers, and review tasks.',
      security: [{ bearer: [] }],
      responses: {
        201: {
          description: 'Extraction persisted (or replayed identically).',
          content: {
            'application/json': { schema: resolver(ingestPageExtractionResponseSchema) },
          },
        },
        400: errorResponse('Missing Idempotency-Key, invalid path params, or invalid payload.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('Run, campaign page, or release ID does not exist.'),
        409: errorResponse(
          'Idempotency conflict, quarantined run, or page already has source tiles.'
        ),
        413: errorResponse('Raw extraction payload exceeds MAX_EVIDENCE_PAGE_BYTES (10 MiB).'),
        422: errorResponse('Declared SHA-256 mismatch; artifact.corrupted recorded on the run.'),
        503: errorResponse('Evidence R2 storage is not configured on this unit.'),
      },
    }),
    async (c) => {
      const { sql, storage } = requireDeps(deps)
      if (storage === undefined) {
        return c.json({ error: 'evidence_storage_unconfigured' }, 503)
      }
      const idempotencyKey = c.req.header('idempotency-key')
      if (
        idempotencyKey === undefined ||
        !v.safeParse(idempotencyKeySchema, idempotencyKey).success
      ) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const revisionId = c.req.param('revisionId')
      const pageNoRaw = c.req.param('pageNo')
      if (!v.safeParse(uuidSchema, revisionId).success || !PAGE_NO_RE.test(pageNoRaw)) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const pageNo = Number(pageNoRaw)
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json({ error: 'bad_request' }, 400)
      }
      const parsed = v.safeParse(ingestPageExtractionRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const data = parsed.output
      const hasRawText = data.rawText !== undefined
      const hasRawBase64 = data.rawTextBase64 !== undefined
      if (hasRawText === hasRawBase64) {
        return c.json({ error: 'bad_request' }, 400)
      }
      let rawResponseBytes: Uint8Array
      if (hasRawText) {
        rawResponseBytes = new TextEncoder().encode(data.rawText as string)
      } else {
        const decoded = decodeStrictBase64(data.rawTextBase64 as string)
        if (decoded === null) {
          return c.json({ error: 'bad_request' }, 400)
        }
        rawResponseBytes = decoded
      }
      if (rawResponseBytes.byteLength === 0) {
        return c.json({ error: 'bad_request' }, 400)
      }
      if (rawResponseBytes.byteLength > MAX_EVIDENCE_PAGE_BYTES) {
        return c.json({ error: 'payload_too_large' }, 413)
      }

      try {
        const result = await ingestPageExtractionIdempotent(sql, storage, {
          idempotencyKey,
          route: `/internal/v1/campaigns/revisions/${revisionId}/pages/${pageNo}/extractions`,
          requestBody: data,
          runId: data.runId,
          revisionId,
          pageNo,
          promptVersionId: data.promptVersionId,
          modelReleaseId: data.modelReleaseId,
          pipelineReleaseId: data.pipelineReleaseId,
          rawResponseBytes,
          declaredSha256Hex: data.sha256Hex,
          mimeType: data.mimeType ?? 'application/json',
          clientParseStatus: data.parseStatus,
          clientParseError: data.parseError,
          parsedPayload: data.parsedPayload,
          providerCall: data.providerCall,
          coverValidity: data.coverValidity,
          defaultRegionIds: data.defaultRegionIds,
          taxonomyVersion: data.taxonomyVersion,
        })
        return c.json(result.body, result.status as 201)
      } catch (error) {
        if (error instanceof IdempotencyConflictError) {
          return c.json({ error: 'idempotency_conflict' }, 409)
        }
        if (error instanceof RunQuarantinedError) {
          return c.json({ error: 'run_quarantined' }, 409)
        }
        if (error instanceof PageAlreadyExtractedError) {
          return c.json({ error: 'page_already_extracted' }, 409)
        }
        if (
          error instanceof RunNotFoundError ||
          error instanceof PageContextNotFoundError ||
          error instanceof ExtractionReleaseNotFoundError
        ) {
          return c.json({ error: 'not_found' }, 404)
        }
        if (error instanceof ExtractionHashMismatchError) {
          return c.json({ error: 'hash_mismatch' }, 422)
        }
        throw error
      }
    }
  )

  // 5. POST /internal/v1/campaigns/revisions/:revisionId/tiles-declared
  app.post(
    '/internal/v1/campaigns/revisions/:revisionId/tiles-declared',
    describeRoute({
      description:
        'Write-once declaration of discoveredTiles on a campaign revision with expectedVersion optimistic concurrency.',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Discovered tiles declared.',
          content: {
            'application/json': { schema: resolver(declareDiscoveredTilesResponseSchema) },
          },
        },
        400: errorResponse('Invalid revisionId or request body.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('Campaign revision does not exist.'),
        409: errorResponse(
          'Optimistic lock conflict or discovered_tiles already declared / revision terminal.'
        ),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      const revisionId = c.req.param('revisionId')
      if (!v.safeParse(uuidSchema, revisionId).success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json({ error: 'bad_request' }, 400)
      }
      const parsed = v.safeParse(declareDiscoveredTilesRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      try {
        const result = await declareDiscoveredTiles(sql, {
          revisionId,
          discoveredTiles: parsed.output.discoveredTiles,
          expectedVersion: parsed.output.expectedVersion,
        })
        return c.json(result, 200)
      } catch (error) {
        if (error instanceof CampaignRevisionNotFoundError) {
          return c.json({ error: 'not_found' }, 404)
        }
        if (error instanceof RevisionConflictError) {
          return c.json({ error: 'revision_conflict' }, 409)
        }
        if (error instanceof DiscoveredTilesImmutableError) {
          return c.json({ error: 'discovered_tiles_immutable' }, 409)
        }
        throw error
      }
    }
  )

  // 6. POST /internal/v1/products/category-suggestions
  app.post(
    '/internal/v1/products/category-suggestions',
    describeRoute({
      description:
        'Idempotently record gemini-decision-1 category suggestions and provider telemetry without mutating app.products.category_slug.',
      security: [{ bearer: [] }],
      responses: {
        201: {
          description: 'Suggestions and provider call telemetry persisted (or replayed).',
          content: {
            'application/json': { schema: resolver(recordCategorySuggestionsResponseSchema) },
          },
        },
        400: errorResponse(
          'Missing Idempotency-Key, invalid body, unknown taxonomy, or invalid category slug.'
        ),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('Run, revision, model release, product, or extraction item not found.'),
        409: errorResponse('Idempotency conflict or quarantined run.'),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      const idempotencyKey = c.req.header('idempotency-key')
      if (
        idempotencyKey === undefined ||
        !v.safeParse(idempotencyKeySchema, idempotencyKey).success
      ) {
        return c.json({ error: 'bad_request' }, 400)
      }
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json({ error: 'bad_request' }, 400)
      }
      const parsed = v.safeParse(recordCategorySuggestionsRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      for (const s of parsed.output.suggestions) {
        if (s.productId == null && s.extractionItemId == null) {
          return c.json({ error: 'bad_request' }, 400)
        }
      }
      try {
        const result = await recordCategorySuggestionsIdempotent(sql, {
          idempotencyKey,
          route: '/internal/v1/products/category-suggestions',
          requestBody: parsed.output,
          runId: parsed.output.runId,
          revisionId: parsed.output.revisionId,
          modelReleaseId: parsed.output.modelReleaseId,
          taxonomyVersion: parsed.output.taxonomyVersion,
          providerCall: parsed.output.providerCall,
          additionalProviderCalls: parsed.output.additionalProviderCalls,
          suggestions: parsed.output.suggestions,
        })
        return c.json(result.body, result.status as 201)
      } catch (error) {
        if (error instanceof IdempotencyConflictError) {
          return c.json({ error: 'idempotency_conflict' }, 409)
        }
        if (error instanceof RunQuarantinedError) {
          return c.json({ error: 'run_quarantined' }, 409)
        }
        if (error instanceof InvalidTaxonomyError) {
          return c.json({ error: 'invalid_taxonomy' }, 400)
        }
        if (error instanceof InvalidCategorySlugError) {
          return c.json({ error: 'invalid_category_slug' }, 400)
        }
        if (
          error instanceof RunNotFoundError ||
          error instanceof CampaignRevisionNotFoundError ||
          error instanceof CategoryReleaseNotFoundError ||
          error instanceof CategoryTargetNotFoundError
        ) {
          return c.json({ error: 'not_found' }, 404)
        }
        throw error
      }
    }
  )

  // 7. PUT /internal/v1/products/image-candidates
  app.put(
    '/internal/v1/products/image-candidates',
    describeRoute({
      description:
        'Verify SHA-256, magic bytes (JPEG/PNG/WebP), size (2 KiB..5 MiB), and dimensions (200..4096, aspect 0.33..3.0); mirror to public R2; record product_image_candidates.',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Idempotent replay of an existing candidate.',
          content: {
            'application/json': { schema: resolver(uploadImageCandidateResponseSchema) },
          },
        },
        201: {
          description: 'Image candidate stored and recorded.',
          content: {
            'application/json': { schema: resolver(uploadImageCandidateResponseSchema) },
          },
        },
        400: errorResponse('Invalid headers, undersized (< 2 KiB) payload, or bad request.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse(
          'Target product/extraction_item, run, revision, or model release not found.'
        ),
        409: errorResponse('Run is quarantined.'),
        413: errorResponse('Payload exceeds 5 MiB limit.'),
        422: errorResponse(
          'SHA-256 mismatch, invalid JPEG/PNG/WebP magic bytes, out-of-range dimensions/aspect, or exact_packshot with brand mismatch.'
        ),
        503: errorResponse('Evidence R2 storage is not configured on this unit.'),
      },
    }),
    async (c) => {
      const { sql, storage } = requireDeps(deps)
      if (storage === undefined) {
        return c.json({ error: 'evidence_storage_unconfigured' }, 503)
      }
      const headers = parseImageCandidateHeaders(c.req)
      if (headers === null) {
        return c.json({ error: 'bad_request' }, 400)
      }
      if (
        headers['x-image-kind'] === 'exact_packshot' &&
        headers['x-brand-match-status'] === 'mismatch'
      ) {
        return c.json({ error: 'invalid_brand_match_for_packshot' }, 422)
      }

      let providerCall:
        | {
            modelReleaseId: string
            externalInteractionId?: string | null
            status: 'succeeded' | 'failed'
            inputTokens?: number
            outputTokens?: number
            thinkingTokens?: number
            cachedInputTokens?: number
            latencyMs?: number
            estimatedCostUsd: number | null
            pricingVersion: string
          }
        | undefined
      if (hasAnyProviderTelemetryHeader(headers)) {
        if (
          headers['x-model-release-id'] === undefined ||
          headers['x-provider-pricing-version'] === undefined
        ) {
          return c.json({ error: 'bad_request' }, 400)
        }
        const rawCost = headers['x-provider-estimated-cost-usd']
        const estimatedCostUsd =
          rawCost === undefined || rawCost === 'null' ? null : Number(rawCost)
        if (
          estimatedCostUsd !== null &&
          (!Number.isFinite(estimatedCostUsd) || estimatedCostUsd < 0)
        ) {
          return c.json({ error: 'bad_request' }, 400)
        }
        providerCall = {
          modelReleaseId: headers['x-model-release-id'],
          externalInteractionId: headers['x-provider-external-interaction-id'] ?? null,
          status: headers['x-provider-call-status'] ?? 'succeeded',
          ...(headers['x-provider-input-tokens'] !== undefined
            ? { inputTokens: Number(headers['x-provider-input-tokens']) }
            : {}),
          ...(headers['x-provider-output-tokens'] !== undefined
            ? { outputTokens: Number(headers['x-provider-output-tokens']) }
            : {}),
          ...(headers['x-provider-thinking-tokens'] !== undefined
            ? { thinkingTokens: Number(headers['x-provider-thinking-tokens']) }
            : {}),
          ...(headers['x-provider-cached-input-tokens'] !== undefined
            ? { cachedInputTokens: Number(headers['x-provider-cached-input-tokens']) }
            : {}),
          ...(headers['x-provider-latency-ms'] !== undefined
            ? { latencyMs: Number(headers['x-provider-latency-ms']) }
            : {}),
          estimatedCostUsd,
          pricingVersion: headers['x-provider-pricing-version'],
        }
      }

      const bodyResult = await readBoundedRawBody(c.req.raw, MAX_PRODUCT_IMAGE_CANDIDATE_BYTES)
      if (bodyResult.kind === 'too_large') {
        return c.json({ error: 'payload_too_large' }, 413)
      }
      if (bodyResult.kind === 'empty') {
        return c.json({ error: 'bad_request' }, 400)
      }
      const bytes = bodyResult.bytes
      if (bytes.byteLength < MIN_PRODUCT_IMAGE_CANDIDATE_BYTES) {
        return c.json({ error: 'image_too_small' }, 400)
      }

      const declaredSha256Hex = headers['x-evidence-sha256']
      const computedSha256Hex = sha256Hex(bytes)
      if (computedSha256Hex !== declaredSha256Hex) {
        if (headers['x-run-id'] !== undefined) {
          const run = await findRun(sql, headers['x-run-id'])
          if (run !== null) {
            await recordArtifactCorruption(sql, {
              runId: headers['x-run-id'],
              kind: 'declared_hash_mismatch',
              pageRef: `image-candidate:${headers['x-target-type']}:${headers['x-target-id']}`,
              declaredSha256Hex,
              computedSha256Hex,
            })
          }
        }
        return c.json({ error: 'hash_mismatch' }, 422)
      }

      // Strictly inspect magic bytes (ignore untrusted HTTP Content-Type).
      const inspected = inspectImageBytes(bytes)
      if (inspected === null) {
        return c.json({ error: 'invalid_image_payload' }, 422)
      }
      if (!validateProductImageDimensions(inspected.width, inspected.height)) {
        return c.json({ error: 'invalid_image_dimensions' }, 422)
      }

      try {
        const uploaded = await uploadProductImageCandidate(sql, storage, {
          targetType: headers['x-target-type'],
          targetId: headers['x-target-id'],
          bytes,
          sha256Hex: computedSha256Hex,
          mimeType: inspected.mimeType,
          width: inspected.width,
          height: inspected.height,
          source: headers['x-image-source'],
          sourceUrl: headers['x-source-url'],
          attribution: headers['x-attribution'],
          sourceBrand: headers['x-source-brand'] ?? null,
          brandMatchStatus: headers['x-brand-match-status'],
          imageKind: headers['x-image-kind'],
          runId: headers['x-run-id'],
          revisionId: headers['x-revision-id'],
          providerCall,
        })
        const cand = uploaded.candidate
        return c.json(
          {
            candidateId: cand.id,
            targetType: cand.targetType,
            productId: cand.productId,
            extractionItemId: cand.extractionItemId,
            sha256Hex: cand.sha256Hex,
            mimeType: uploaded.mimeType,
            sizeBytes: uploaded.sizeBytes,
            width: cand.width,
            height: cand.height,
            source: cand.source,
            imageKind: cand.imageKind,
            brandMatchStatus: cand.brandMatchStatus,
            sourceBrand: cand.sourceBrand,
            status: cand.status,
            providerCallId: cand.providerCallId,
            outcome: uploaded.outcome,
          },
          uploaded.outcome === 'replayed' ? 200 : 201
        )
      } catch (error) {
        if (
          error instanceof ImageTargetNotFoundError ||
          error instanceof RunNotFoundError ||
          error instanceof CampaignRevisionNotFoundError ||
          error instanceof ImageReleaseNotFoundError
        ) {
          return c.json({ error: 'not_found' }, 404)
        }
        if (error instanceof RunQuarantinedError) {
          return c.json({ error: 'run_quarantined' }, 409)
        }
        if (error instanceof InvalidImageCandidateRuleError) {
          return c.json({ error: 'invalid_brand_match_for_packshot' }, 422)
        }
        if (error instanceof EvidenceCorruptionError) {
          return c.json({ error: 'hash_mismatch' }, 422)
        }
        throw error
      }
    }
  )

  // 8. POST /internal/v1/runs/:runId/quarantine
  app.post(
    '/internal/v1/runs/:runId/quarantine',
    describeRoute({
      description:
        'Record an artifact.corrupted event on the run, permanently blocking subsequent advanceRun calls with 409 run_quarantined.',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Run quarantined via artifact.corrupted event.',
          content: { 'application/json': { schema: resolver(quarantineRunResponseSchema) } },
        },
        400: errorResponse('Invalid runId or quarantine payload.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('Run does not exist.'),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      const runId = c.req.param('runId')
      if (!v.safeParse(uuidSchema, runId).success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json({ error: 'bad_request' }, 400)
      }
      const parsed = v.safeParse(quarantineRunRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      try {
        const { seq } = await recordArtifactCorruption(sql, {
          runId,
          kind: parsed.output.kind,
          pageRef: parsed.output.pageRef,
          declaredSha256Hex: parsed.output.declaredSha256Hex,
          computedSha256Hex: parsed.output.computedSha256Hex,
          revisionId: parsed.output.revisionId,
          pageNo: parsed.output.pageNo,
          detail: parsed.output.detail,
        })
        return c.json({ runId, seq, quarantined: true as const }, 200)
      } catch (error) {
        if (error instanceof RunNotFoundError) {
          return c.json({ error: 'not_found' }, 404)
        }
        throw error
      }
    }
  )

  // 9. GET /internal/v1/publication-batches/:batchId
  app.get(
    '/internal/v1/publication-batches/:batchId',
    describeRoute({
      description:
        'Preflight metadata for a publication batch: state, manifestHashHex, approval info, and item counts.',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Publication batch preflight metadata.',
          content: {
            'application/json': { schema: resolver(internalPublicationBatchResponseSchema) },
          },
        },
        400: errorResponse('Invalid batchId path parameter.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('Publication batch does not exist.'),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      const batchId = c.req.param('batchId')
      if (!v.safeParse(uuidSchema, batchId).success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const summary = await getInternalPublicationBatchPreflight(sql, batchId)
      if (summary === null) {
        return c.json({ error: 'not_found' }, 404)
      }
      return c.json(summary, 200)
    }
  )

  // 10. POST /internal/v1/publication-batches/:batchId/commit
  app.post(
    '/internal/v1/publication-batches/:batchId/commit',
    describeRoute({
      description:
        'Idempotently commit an already-approved publication batch whose manifest hash matches expectedManifestHashHex (zero OCR/matching).',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Publication batch committed (or replayed).',
          content: {
            'application/json': { schema: resolver(commitPublicationBatchResponseSchema) },
          },
        },
        400: errorResponse('Missing Idempotency-Key, invalid batchId, or invalid body.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('Publication batch or run does not exist.'),
        409: errorResponse(
          'Batch not approved, manifest hash mismatch, idempotency conflict, quarantined run, or nothing to withdraw.'
        ),
        422: errorResponse('An offer version in the batch failed publish preconditions.'),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      const idempotencyKey = c.req.header('idempotency-key')
      if (
        idempotencyKey === undefined ||
        !v.safeParse(idempotencyKeySchema, idempotencyKey).success
      ) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const batchId = c.req.param('batchId')
      if (!v.safeParse(uuidSchema, batchId).success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json({ error: 'bad_request' }, 400)
      }
      const parsed = v.safeParse(commitPublicationBatchRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      try {
        const result = await commitApprovedPublicationBatchIdempotent(sql, {
          idempotencyKey,
          route: `/internal/v1/publication-batches/${batchId}/commit`,
          requestBody: parsed.output,
          batchId,
          expectedManifestHashHex: parsed.output.expectedManifestHashHex,
          runId: parsed.output.runId,
        })
        return c.json(result.body, result.status as 200)
      } catch (error) {
        if (error instanceof IdempotencyConflictError) {
          return c.json({ error: 'idempotency_conflict' }, 409)
        }
        if (error instanceof RunQuarantinedError) {
          return c.json({ error: 'run_quarantined' }, 409)
        }
        if (error instanceof BatchNotFoundError || error instanceof RunNotFoundError) {
          return c.json({ error: 'not_found' }, 404)
        }
        if (error instanceof BatchNotApprovedError) {
          return c.json({ error: 'batch_not_approved' }, 409)
        }
        if (error instanceof ManifestMismatchError) {
          return c.json({ error: 'manifest_mismatch' }, 409)
        }
        if (error instanceof NothingToWithdrawError) {
          return c.json({ error: 'nothing_to_withdraw' }, 409)
        }
        if (error instanceof VersionNotAcceptableError) {
          return c.json({ error: 'version_not_acceptable' }, 422)
        }
        throw error
      }
    }
  )

  // 11. POST /internal/v1/extraction-items/canonicalizations
  app.post(
    '/internal/v1/extraction-items/canonicalizations',
    describeRoute({
      description:
        'Idempotently append post-OCR canonicalized SKU drafts & split suggestions, re-run pg_trgm matching under match_stage=canonicalized, record provider telemetry/cost, and emit enrichment.canonicalized.',
      security: [{ bearer: [] }],
      responses: {
        201: {
          description: 'Canonicalizations and re-match candidates persisted (or replayed).',
          content: {
            'application/json': { schema: resolver(recordCanonicalizationsResponseSchema) },
          },
        },
        400: errorResponse('Missing Idempotency-Key, invalid payload, or duplicate item IDs.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('Run, revision, release ID, or extraction item not found.'),
        409: errorResponse('Idempotency conflict or quarantined run.'),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      const idempotencyKey = c.req.header('idempotency-key')
      if (
        idempotencyKey === undefined ||
        !v.safeParse(idempotencyKeySchema, idempotencyKey).success
      ) {
        return c.json({ error: 'bad_request' }, 400)
      }
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json({ error: 'bad_request' }, 400)
      }
      const parsed = v.safeParse(recordCanonicalizationsRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      try {
        const result = await recordCanonicalizationsIdempotent(sql, {
          idempotencyKey,
          route: '/internal/v1/extraction-items/canonicalizations',
          requestBody: parsed.output,
          runId: parsed.output.runId,
          revisionId: parsed.output.revisionId,
          promptVersionId: parsed.output.promptVersionId,
          modelReleaseId: parsed.output.modelReleaseId,
          pipelineReleaseId: parsed.output.pipelineReleaseId,
          providerCall: parsed.output.providerCall,
          items: parsed.output.items,
        })
        return c.json(result.body, result.status as 201)
      } catch (error) {
        if (error instanceof IdempotencyConflictError) {
          return c.json({ error: 'idempotency_conflict' }, 409)
        }
        if (error instanceof RunQuarantinedError) {
          return c.json({ error: 'run_quarantined' }, 409)
        }
        if (error instanceof InvalidCanonicalizationInputError) {
          return c.json({ error: 'bad_request' }, 400)
        }
        if (
          error instanceof RunNotFoundError ||
          error instanceof CampaignRevisionNotFoundError ||
          error instanceof CanonicalizationReleaseNotFoundError ||
          error instanceof CanonicalizationItemNotFoundError
        ) {
          return c.json({ error: 'not_found' }, 404)
        }
        throw error
      }
    }
  )

  // 12. POST /internal/v1/campaigns/revisions/:revisionId/auto-publish
  app.post(
    '/internal/v1/campaigns/revisions/:revisionId/auto-publish',
    describeRoute({
      description:
        'Idempotently run optimistic auto-publish on an ingested campaign revision (validity backfill, safe auto-split, hard safety floor rejection, auto-accept/attach/create, accept blocker-free pending offers already attached to approved products, complete & atomic publish batch).',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Auto-publish pass completed (or replayed idempotently).',
          content: {
            'application/json': { schema: resolver(autoPublishRevisionResponseSchema) },
          },
        },
        400: errorResponse('Missing Idempotency-Key, invalid revisionId, or invalid payload.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('Campaign revision does not exist.'),
        409: errorResponse(
          'Idempotency conflict, coverage incomplete, or store source precondition failed.'
        ),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      const idempotencyKey = c.req.header('idempotency-key')
      if (
        idempotencyKey === undefined ||
        !v.safeParse(idempotencyKeySchema, idempotencyKey).success
      ) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const revisionId = c.req.param('revisionId')
      if (!v.safeParse(uuidSchema, revisionId).success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      let rawBody: unknown = {}
      const rawText = await c.req.text()
      if (rawText.trim().length > 0) {
        try {
          rawBody = JSON.parse(rawText)
        } catch {
          return c.json({ error: 'bad_request' }, 400)
        }
      }
      const parsed = v.safeParse(autoPublishRevisionRequestSchema, rawBody)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      try {
        const result = await autoPublishRevisionIdempotent(sql, {
          idempotencyKey,
          route: `/internal/v1/campaigns/revisions/${revisionId}/auto-publish`,
          requestBody: parsed.output,
          revisionId,
          actor: PIPELINE_SYSTEM_ACTOR,
          maxTasks: parsed.output.maxTasks,
        })
        return c.json(result.body, result.status as 200)
      } catch (error) {
        if (error instanceof IdempotencyConflictError) {
          return c.json({ error: 'idempotency_conflict' }, 409)
        }
        if (error instanceof CampaignRevisionNotFoundError) {
          return c.json({ error: 'not_found' }, 404)
        }
        if (
          error instanceof AutoPublishPreconditionError ||
          error instanceof CoverageIncompleteError
        ) {
          return c.json({ error: 'precondition_failed', message: error.message }, 409)
        }
        throw error
      }
    }
  )

  mountPhase5TileRoutes(app, deps)
}
