import type { Hono } from 'hono'
import { describeRoute, resolver } from 'hono-openapi'
import * as v from 'valibot'
import {
  EVIDENCE_TILE_BACKFILL_LIMIT_DEFAULT,
  EVIDENCE_TILE_BACKFILL_LIMIT_MAX,
  EVIDENCE_TILE_BACKFILL_LIMIT_MIN,
  MAX_EVIDENCE_TILE_BYTES,
  evidenceTileBackfillTargetsResponseSchema,
  putEvidenceTileHeadersSchema,
  putEvidenceTileResponseSchema,
  uuidSchema,
} from '../../contract'
import {
  EvidenceTileHashMismatchError,
  SourceTileEvidenceBboxMissingError,
  SourceTileNotFoundError,
  SourceTilePageEvidenceUnavailableError,
  storeSourceTileEvidence,
} from '../../core/campaigns'
import { listEvidenceTileBackfillTargets } from '../../core/publication'
import { inspectImageBytes, validateEvidenceTileDimensions } from '../../domain'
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

const TILE_NO_RE = /^[1-9]\d{0,5}$/
const QUERY_INT_RE = /^(0|[1-9]\d*)$/

function parseBackfillLimit(raw: string | undefined): number | null {
  if (raw === undefined) return EVIDENCE_TILE_BACKFILL_LIMIT_DEFAULT
  if (!QUERY_INT_RE.test(raw)) return null
  const limit = Number(raw)
  if (!Number.isSafeInteger(limit)) return null
  if (limit < EVIDENCE_TILE_BACKFILL_LIMIT_MIN || limit > EVIDENCE_TILE_BACKFILL_LIMIT_MAX) {
    return null
  }
  return limit
}

function parseOptionalUuidQuery(
  raw: string | undefined
): { ok: true; value: string | null } | { ok: false } {
  if (raw === undefined) return { ok: true, value: null }
  if (!v.safeParse(uuidSchema, raw).success) return { ok: false }
  return { ok: true, value: raw }
}

export function mountPhase5TileRoutes(
  app: Hono<InternalEnv>,
  deps: InternalRouteDeps | undefined
): void {
  // 13. PUT /internal/v1/campaigns/revisions/:revisionId/pages/:pageNo/tiles/:tileNo
  app.put(
    '/internal/v1/campaigns/revisions/:revisionId/pages/:pageNo/tiles/:tileNo',
    describeRoute({
      description:
        'Store a durable pipeline-cropped evidence tile: raw bounded image bytes matching x-evidence-sha256, PNG/JPEG/WebP at 16px minimum, 400px max width and 768px max longest edge; verify-then-record a public evidence_tile asset copying the page asset source_url/attribution and bind source_tiles.tile_sha256 (201 stored, 200 replayed).',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Replay of the already-bound tile sha (stored object ensured).',
          content: {
            'application/json': { schema: resolver(putEvidenceTileResponseSchema) },
          },
        },
        201: {
          description: 'Tile stored and bound to the source tile.',
          content: {
            'application/json': { schema: resolver(putEvidenceTileResponseSchema) },
          },
        },
        400: errorResponse('Invalid revisionId/pageNo/tileNo path parameter or headers.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
        404: errorResponse('Campaign revision, page, or source tile does not exist.'),
        409: errorResponse('The page has no public evidence asset with a non-empty source_url.'),
        413: errorResponse('Payload exceeds 64 KiB limit.'),
        422: errorResponse(
          'Empty body, SHA-256 mismatch, invalid JPEG/PNG/WebP payload, out-of-range dimensions, or source tile has no evidence_bbox.'
        ),
        503: errorResponse('Evidence R2 storage is not configured on this unit.'),
      },
    }),
    async (c) => {
      const { sql, storage } = requireDeps(deps)
      if (storage === undefined) {
        return c.json({ error: 'evidence_storage_unconfigured' }, 503)
      }
      const revisionId = c.req.param('revisionId')
      if (!v.safeParse(uuidSchema, revisionId).success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const pageNoRaw = c.req.param('pageNo')
      if (!PAGE_NO_RE.test(pageNoRaw)) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const tileNoRaw = c.req.param('tileNo')
      if (!TILE_NO_RE.test(tileNoRaw)) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const headerParsed = v.safeParse(putEvidenceTileHeadersSchema, {
        'x-evidence-sha256': c.req.header('x-evidence-sha256') ?? '',
      })
      if (!headerParsed.success) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const declaredSha256Hex = headerParsed.output['x-evidence-sha256']

      const bodyResult = await readBoundedRawBody(c.req.raw, MAX_EVIDENCE_TILE_BYTES)
      if (bodyResult.kind === 'too_large') {
        return c.json({ error: 'payload_too_large' }, 413)
      }
      if (bodyResult.kind === 'empty') {
        return c.json({ error: 'empty_body' }, 422)
      }
      const bytes = bodyResult.bytes
      const computedSha256Hex = sha256Hex(bytes)
      if (computedSha256Hex !== declaredSha256Hex) {
        return c.json({ error: 'hash_mismatch' }, 422)
      }

      // Strictly inspect magic bytes; Content-Type is never trusted.
      const inspected = inspectImageBytes(bytes)
      if (inspected === null) {
        return c.json({ error: 'invalid_image_payload' }, 422)
      }
      if (!validateEvidenceTileDimensions(inspected.width, inspected.height)) {
        return c.json({ error: 'invalid_image_dimensions' }, 422)
      }

      try {
        const stored = await storeSourceTileEvidence(sql, storage, {
          revisionId,
          pageNo: Number(pageNoRaw),
          tileNo: Number(tileNoRaw),
          bytes,
          sha256Hex: computedSha256Hex,
          mimeType: inspected.mimeType,
          width: inspected.width,
          height: inspected.height,
        })
        return c.json(stored, stored.outcome === 'replayed' ? 200 : 201)
      } catch (error) {
        if (error instanceof SourceTileNotFoundError) {
          return c.json({ error: 'not_found' }, 404)
        }
        if (error instanceof SourceTileEvidenceBboxMissingError) {
          return c.json({ error: 'evidence_bbox_missing' }, 422)
        }
        if (error instanceof SourceTilePageEvidenceUnavailableError) {
          return c.json({ error: 'page_evidence_unavailable' }, 409)
        }
        if (
          error instanceof EvidenceTileHashMismatchError ||
          error instanceof EvidenceCorruptionError
        ) {
          return c.json({ error: 'hash_mismatch' }, 422)
        }
        throw error
      }
    }
  )

  // 14. GET /internal/v1/evidence-tiles/backfill-targets
  app.get(
    '/internal/v1/evidence-tiles/backfill-targets',
    describeRoute({
      description:
        'List distinct source tiles eligible for durable evidence tile backfill (published non-withdrawn accepted complete public offers with exposed public page evidence, non-null evidence_bbox, no bound tile_sha256, no visible public exact packshot), ordered by source tile id with an after cursor and totalRemaining.',
      security: [{ bearer: [] }],
      responses: {
        200: {
          description: 'Eligible evidence tile backfill targets and total remaining count.',
          content: {
            'application/json': {
              schema: resolver(evidenceTileBackfillTargetsResponseSchema),
            },
          },
        },
        400: errorResponse('Invalid revisionId, limit, or after query parameter.'),
        401: errorResponse('The bearer token is missing, malformed or wrong.'),
        403: errorResponse('The socket peer is not loopback.'),
      },
    }),
    async (c) => {
      const { sql } = requireDeps(deps)
      const revisionParsed = parseOptionalUuidQuery(c.req.query('revisionId'))
      if (!revisionParsed.ok) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const afterParsed = parseOptionalUuidQuery(c.req.query('after'))
      if (!afterParsed.ok) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const limit = parseBackfillLimit(c.req.query('limit'))
      if (limit === null) {
        return c.json({ error: 'bad_request' }, 400)
      }
      const result = await listEvidenceTileBackfillTargets(sql, {
        revisionId: revisionParsed.value,
        limit,
        after: afterParsed.value,
      })
      return c.json(result, 200)
    }
  )
}
