import type { Hono } from 'hono'
import { describeRoute, resolver } from 'hono-openapi'
import * as v from 'valibot'
import {
  MAX_EVIDENCE_PAGE_BYTES,
  appendRunEventRequestSchema,
  appendRunEventResponseSchema,
  capturePageHeadersSchema,
  capturePageResponseSchema,
  evidenceMimeTypeSchema,
  idempotencyKeySchema,
  internalSourceResponseSchema,
  internalSourceRevisionsResponseSchema,
  recordScheduledStatusRequestSchema,
  recordScheduledStatusResponseSchema,
  registerCampaignRevisionRequestSchema,
  registerCampaignRevisionResponseSchema,
  revisionCoverageRequestSchema,
  revisionCoverageResponseSchema,
  storeCodeSchema,
  uuidSchema,
} from '../../contract'
import {
  CampaignRevisionNotFoundError,
  CoverageIncompleteError,
  IllegalRevisionStateError,
  PageOutOfRangeError,
  RevisionConflictError,
  SourceNotFoundError,
  SourceNotRunnableError,
  blockDiscoveryRevisionCoverage,
  captureDiscoveryPage,
  confirmDiscoveryRevisionCoverage,
  findCampaignPage,
  getCampaignRevision,
  listStoreSourceRevisions,
} from '../../core/campaigns'
import { IdempotencyConflictError, ingestCampaignRevisionRequest } from '../../core/ingest'
import {
  InvalidRunEventPayloadError,
  InvalidScheduledTickTimestampError,
  NonPromoRevisionNotFoundError,
  RunNotFoundError,
  RunQuarantinedError,
  findRun,
  hasQuarantine,
  recordArtifactCorruption,
  recordRunEvent,
  recordScheduledTickStatus,
} from '../../core/runs'
import { getStoreSourceByCode } from '../../core/sources'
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

export type InternalDiscoveryDeps = InternalRouteDeps

function isValidIsoCalendarDate(dateStr: string): boolean {
  const parts = dateStr.split('-')
  if (parts.length !== 3) return false
  const year = Number(parts[0])
  const month = Number(parts[1])
  const day = Number(parts[2])
  const probe = new Date(Date.UTC(year, month - 1, day))
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  )
}

function isValidValidDuring(validDuring: { lower: string; upper: string }): boolean {
  return (
    isValidIsoCalendarDate(validDuring.lower) &&
    isValidIsoCalendarDate(validDuring.upper) &&
    validDuring.lower < validDuring.upper
  )
}

export function mountDiscoveryRoutes(
  app: Hono<InternalEnv>,
  deps: InternalDiscoveryDeps | undefined
): void {
  app.get(
    '/internal/v1/sources/:storeCode',
    describeRoute({
      description:
        'Preflight check for a store source by storeCode. Returns runMode, publicVisibility, certificationState, and runnable.',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Store source metadata and runnability.',
          content: { 'application/json': { schema: resolver(internalSourceResponseSchema) } },
        },
        400: errorResponse('Invalid storeCode path parameter.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('No store source is registered with that storeCode.'),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      const storeCode = c.req.param('storeCode')
      if (!v.safeParse(storeCodeSchema, storeCode).success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const source = await getStoreSourceByCode(sql, storeCode)
      if (source === null) {
        return c.json({ error: 'source_not_found' }, 404)
      }
      return c.json({
        storeSourceId: source.id,
        storeCode: source.storeCode,
        name: source.name,
        pluginSlug: source.pluginSlug,
        retailerId: source.retailerId,
        retailerSlug: source.retailerSlug,
        retailerName: source.retailerName,
        regionId: source.regionId,
        regionCode: source.regionCode,
        regionName: source.regionName,
        runMode: source.runMode,
        publicVisibility: source.publicVisibility,
        certificationState: source.certificationState,
        runnable: source.runnable,
        version: source.version,
      })
    }
  )

  app.get(
    '/internal/v1/sources/:storeCode/revisions',
    describeRoute({
      description:
        'Read-only revision listing for a store source: latest non-failed revision (capturing or complete) per sourceCampaignRef plus any open capturing revisions created in the last 14 days (deduped), with ordered page SHA-256 hexes and extracted page numbers.',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Store source revision summaries for $0 deduplication and resume.',
          content: {
            'application/json': { schema: resolver(internalSourceRevisionsResponseSchema) },
          },
        },
        400: errorResponse('Invalid storeCode path parameter.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('No store source is registered with that storeCode.'),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      const storeCode = c.req.param('storeCode')
      if (!v.safeParse(storeCodeSchema, storeCode).success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const source = await getStoreSourceByCode(sql, storeCode)
      if (source === null) {
        return c.json({ error: 'source_not_found' }, 404)
      }
      const revisions = await listStoreSourceRevisions(sql, source.id)
      return c.json({
        storeSourceId: source.id,
        storeCode: source.storeCode,
        revisions: revisions.map((rev) => ({
          revisionId: rev.revisionId,
          revisionNo: rev.revisionNo,
          sourceCampaignRef: rev.sourceCampaignRef,
          coverageState: rev.coverageState,
          discoveredPages: rev.discoveredPages,
          extractedPageNos: rev.extractedPageNos,
          discoveredTiles: rev.discoveredTiles,
          pageSha256Hexes: rev.pageSha256Hexes,
          createdAt: rev.createdAt.toISOString(),
        })),
      })
    }
  )

  app.post(
    '/internal/v1/sources/:storeCode/scheduled-status',
    describeRoute({
      description:
        'Append a scheduled-tick heartbeat outcome event for a store source to app.scheduled_tick_events.',
      security: [{ bearer: [] }],
      responses: {
        201: {
          description: 'Scheduled tick status recorded.',
          content: {
            'application/json': { schema: resolver(recordScheduledStatusResponseSchema) },
          },
        },
        400: errorResponse('Invalid storeCode, request body, or recordedAt calendar timestamp.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('No store source is registered with that storeCode.'),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      const storeCode = c.req.param('storeCode')
      if (!v.safeParse(storeCodeSchema, storeCode).success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json({ error: 'bad_request' }, 400)
      }
      const parsed = v.safeParse(recordScheduledStatusRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const source = await getStoreSourceByCode(sql, storeCode)
      if (source === null) {
        return c.json({ error: 'source_not_found' }, 404)
      }
      try {
        const result = await recordScheduledTickStatus(sql, {
          storeSourceId: source.id,
          storeCode: source.storeCode,
          ...parsed.output,
        })
        return c.json(result, 201)
      } catch (error) {
        if (error instanceof InvalidScheduledTickTimestampError) {
          return c.json({ error: 'bad_request' }, 400)
        }
        throw error
      }
    }
  )

  app.post(
    '/internal/v1/runs/:runId/events',
    describeRoute({
      description:
        'Append a typed discovery event to app.run_events. Assigns seq atomically via the database trigger; refuses quarantined runs.',
      security: [{ bearer: [] }],
      responses: {
        201: {
          description: 'The event was appended and assigned a sequence number.',
          content: { 'application/json': { schema: resolver(appendRunEventResponseSchema) } },
        },
        400: errorResponse('Invalid runId or request body.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('The run does not exist.'),
        409: errorResponse('The run is quarantined by an artifact.corrupted event.'),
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
      const parsed = v.safeParse(appendRunEventRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      try {
        const result = await recordRunEvent(sql, {
          runId,
          eventType: parsed.output.eventType,
          payload: parsed.output.payload,
        })
        return c.json(result, 201)
      } catch (error) {
        if (error instanceof InvalidRunEventPayloadError) {
          return c.json({ error: 'bad_request' }, 400)
        }
        if (error instanceof RunNotFoundError || error instanceof NonPromoRevisionNotFoundError) {
          return c.json({ error: 'not_found' }, 404)
        }
        if (error instanceof RunQuarantinedError) {
          return c.json({ error: 'run_quarantined' }, 409)
        }
        throw error
      }
    }
  )

  app.post(
    '/internal/v1/campaigns/revisions',
    describeRoute({
      description:
        'Idempotently register a campaign and allocate an immutable campaign revision in capturing state. Refuses disabled or suspended sources.',
      security: [{ bearer: [] }],
      responses: {
        201: {
          description: 'Campaign revision registered (or replayed identically).',
          content: {
            'application/json': { schema: resolver(registerCampaignRevisionResponseSchema) },
          },
        },
        400: errorResponse('Missing Idempotency-Key or invalid request body.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('Non-loopback peer, or source is not runnable.'),
        404: errorResponse('Run or store source does not exist.'),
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
      const parsed = v.safeParse(registerCampaignRevisionRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      if (parsed.output.validDuring != null && !isValidValidDuring(parsed.output.validDuring)) {
        return c.json({ error: 'bad_request' }, 400)
      }
      try {
        const result = await ingestCampaignRevisionRequest(sql, {
          idempotencyKey,
          route: '/internal/v1/campaigns/revisions',
          body: parsed.output,
        })
        return c.json(result.body, result.status as 201)
      } catch (error) {
        if (error instanceof IdempotencyConflictError) {
          return c.json({ error: 'idempotency_conflict' }, 409)
        }
        if (error instanceof RunQuarantinedError) {
          return c.json({ error: 'run_quarantined' }, 409)
        }
        if (error instanceof RunNotFoundError || error instanceof SourceNotFoundError) {
          return c.json({ error: 'not_found' }, 404)
        }
        if (error instanceof SourceNotRunnableError) {
          return c.json({ error: 'source_not_runnable' }, 403)
        }
        throw error
      }
    }
  )

  app.put(
    '/internal/v1/campaigns/revisions/:revisionId/pages/:pageNo',
    describeRoute({
      description:
        'Verify-then-record upload of raw brochure page bytes. Verifies SHA-256, stores in R2 with read-back verification, registers evidence_assets, campaign_pages, and evidence_pins.',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Idempotent replay of an identical already-captured page.',
          content: { 'application/json': { schema: resolver(capturePageResponseSchema) } },
        },
        201: {
          description: 'First capture of the page.',
          content: { 'application/json': { schema: resolver(capturePageResponseSchema) } },
        },
        400: errorResponse(
          'Invalid path parameters, pageNo out of revision range, headers, or empty payload.'
        ),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('Run or campaign revision does not exist.'),
        409: errorResponse(
          'Page already exists with a different hash, revision is not capturing, or run is quarantined.'
        ),
        413: errorResponse('Payload exceeds MAX_EVIDENCE_PAGE_BYTES (10 MiB).'),
        415: errorResponse(
          'Unsupported Content-Type (allowed: image/jpeg, image/png, image/webp).'
        ),
        422: errorResponse('SHA-256 mismatch; artifact.corrupted recorded on the run.'),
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
      const normalizedMime = c.req.header('content-type')?.split(';')[0]?.trim().toLowerCase()
      const mimeParsed = v.safeParse(evidenceMimeTypeSchema, normalizedMime)
      if (!mimeParsed.success) {
        return c.json({ error: 'unsupported_media_type' }, 415)
      }
      const headersParsed = v.safeParse(capturePageHeadersSchema, {
        'content-type': mimeParsed.output,
        'x-evidence-sha256': c.req.header('x-evidence-sha256'),
        'x-evidence-source-url': c.req.header('x-evidence-source-url'),
        'x-evidence-attribution': c.req.header('x-evidence-attribution'),
        'x-run-id': c.req.header('x-run-id'),
      })
      if (!headersParsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const bodyResult = await readBoundedRawBody(c.req.raw, MAX_EVIDENCE_PAGE_BYTES)
      if (bodyResult.kind === 'too_large') {
        return c.json({ error: 'payload_too_large' }, 413)
      }
      if (bodyResult.kind === 'empty') {
        return c.json({ error: 'bad_request' }, 400)
      }
      const bytes = bodyResult.bytes
      const headers = headersParsed.output
      const runId = headers['x-run-id']
      const declaredSha256Hex = headers['x-evidence-sha256']

      const [run, revision, quarantined] = await Promise.all([
        findRun(sql, runId),
        getCampaignRevision(sql, revisionId),
        hasQuarantine(sql, runId),
      ])
      if (run === null || revision === null) {
        return c.json({ error: 'not_found' }, 404)
      }
      if (quarantined) {
        return c.json({ error: 'run_quarantined' }, 409)
      }
      if (revision.coverageState !== 'capturing') {
        return c.json({ error: 'illegal_revision_state' }, 409)
      }
      if (pageNo > revision.discoveredPages) {
        return c.json({ error: 'bad_request' }, 400)
      }

      const computedSha256Hex = sha256Hex(bytes)
      const pageRef = `revision:${revisionId}:page:${pageNo}`
      if (computedSha256Hex !== declaredSha256Hex) {
        await recordArtifactCorruption(sql, {
          runId,
          kind: 'declared_hash_mismatch',
          pageRef,
          declaredSha256Hex,
          computedSha256Hex,
          revisionId,
          pageNo,
        })
        return c.json({ error: 'hash_mismatch' }, 422)
      }

      const existing = await findCampaignPage(sql, { revisionId, pageNo })
      if (existing !== null) {
        if (existing.evidenceSha256Hex !== computedSha256Hex) {
          return c.json({ error: 'page_conflict' }, 409)
        }
        try {
          const verified = await storage.verifyAsset({
            visibility: 'public',
            sha256Hex: computedSha256Hex,
          })
          if (!verified) {
            await storage.putIfAbsent({
              visibility: 'public',
              bytes,
              mimeType: existing.mimeType,
            })
          }
        } catch (error) {
          if (error instanceof EvidenceCorruptionError) {
            await recordArtifactCorruption(sql, {
              runId,
              kind: 'readback_mismatch',
              pageRef,
              declaredSha256Hex,
              computedSha256Hex: '',
              revisionId,
              pageNo,
            })
            return c.json({ error: 'hash_mismatch' }, 422)
          }
          throw error
        }
        return c.json(
          {
            pageId: existing.id,
            revisionId,
            pageNo,
            sha256Hex: existing.evidenceSha256Hex,
            sizeBytes: existing.sizeBytes,
            mimeType: existing.mimeType,
            outcome: 'replayed' as const,
          },
          200
        )
      }

      try {
        const captured = await captureDiscoveryPage(sql, storage, {
          revisionId,
          runId,
          pageNo,
          bytes,
          mimeType: mimeParsed.output,
          sourceUrl: headers['x-evidence-source-url'],
          attribution: headers['x-evidence-attribution'],
        })
        return c.json(
          {
            pageId: captured.pageId,
            revisionId,
            pageNo,
            sha256Hex: captured.sha256Hex,
            sizeBytes: captured.sizeBytes,
            mimeType: captured.mimeType,
            outcome: 'captured' as const,
          },
          201
        )
      } catch (error) {
        if (error instanceof RunNotFoundError || error instanceof CampaignRevisionNotFoundError) {
          return c.json({ error: 'not_found' }, 404)
        }
        if (error instanceof RunQuarantinedError) {
          return c.json({ error: 'run_quarantined' }, 409)
        }
        if (error instanceof IllegalRevisionStateError) {
          return c.json({ error: 'illegal_revision_state' }, 409)
        }
        if (error instanceof PageOutOfRangeError) {
          return c.json({ error: 'bad_request' }, 400)
        }
        if (error instanceof EvidenceCorruptionError) {
          await recordArtifactCorruption(sql, {
            runId,
            kind: 'readback_mismatch',
            pageRef,
            declaredSha256Hex,
            computedSha256Hex: '',
            revisionId,
            pageNo,
          })
          return c.json({ error: 'hash_mismatch' }, 422)
        }
        if ((error as { code?: string }).code === '23505') {
          const raced = await findCampaignPage(sql, { revisionId, pageNo })
          if (raced !== null && raced.evidenceSha256Hex === computedSha256Hex) {
            return c.json(
              {
                pageId: raced.id,
                revisionId,
                pageNo,
                sha256Hex: raced.evidenceSha256Hex,
                sizeBytes: raced.sizeBytes,
                mimeType: raced.mimeType,
                outcome: 'replayed' as const,
              },
              200
            )
          }
          return c.json({ error: 'page_conflict' }, 409)
        }
        throw error
      }
    }
  )

  app.post(
    '/internal/v1/campaigns/revisions/:revisionId/coverage',
    describeRoute({
      description:
        'Confirm full page capture (keeping coverage_state = capturing and logging discovery.completed) or mark the revision blocked (coverage_failed | review_required and logging discovery.blocked).',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Coverage check or blocked transition applied.',
          content: { 'application/json': { schema: resolver(revisionCoverageResponseSchema) } },
        },
        400: errorResponse('Invalid revisionId or coverage action payload.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('Run or campaign revision does not exist.'),
        409: errorResponse('Optimistic lock conflict, illegal revision state, or quarantined run.'),
        422: errorResponse('Captured page count does not equal discoveredPages.'),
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
      const parsed = v.safeParse(revisionCoverageRequestSchema, body)
      if (!parsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      try {
        const result =
          parsed.output.action === 'confirm_captured'
            ? await confirmDiscoveryRevisionCoverage(sql, {
                revisionId,
                runId: parsed.output.runId,
                expectedVersion: parsed.output.expectedVersion,
              })
            : await blockDiscoveryRevisionCoverage(sql, {
                revisionId,
                runId: parsed.output.runId,
                expectedVersion: parsed.output.expectedVersion,
                to: parsed.output.to,
                reasonCode: parsed.output.reasonCode,
                details: parsed.output.details,
              })
        return c.json(result, 200)
      } catch (error) {
        if (error instanceof RunNotFoundError || error instanceof CampaignRevisionNotFoundError) {
          return c.json({ error: 'not_found' }, 404)
        }
        if (error instanceof RunQuarantinedError) {
          return c.json({ error: 'run_quarantined' }, 409)
        }
        if (error instanceof RevisionConflictError) {
          return c.json({ error: 'revision_conflict' }, 409)
        }
        if (error instanceof IllegalRevisionStateError) {
          return c.json({ error: 'illegal_revision_state' }, 409)
        }
        if (error instanceof CoverageIncompleteError) {
          return c.json({ error: 'coverage_incomplete' }, 422)
        }
        throw error
      }
    }
  )
}
