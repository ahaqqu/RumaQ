import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import { describeRoute, resolver, validator } from 'hono-openapi'
import * as v from 'valibot'
import { resolveSession, type ResolvedSession, type Sql } from '../../core/accounts'
import {
  approvePublicationBatchAdmin,
  autoPublishRevision,
  batchApproveSelectedAdmin,
  bulkAcceptRevisionAdmin,
  commitPublicationBatchAdmin,
  completeCampaignRevisionAdmin,
  createAdminNonPromoFlag,
  decideCategoryTask,
  decideExtractionTask,
  decideIdentityTask,
  draftPublicationBatchAdmin,
  editLiveOfferAdmin,
  getAdminPipelineHealth,
  getAdminProductDetail,
  getAdminReviewTaskDetail,
  getCampaignRevisionReport,
  getCompactReviewQueue,
  getRevisionPageTilesAdmin,
  hideLiveOfferAdmin,
  listAdminCategories,
  listAdminNonPromoFlags,
  listAdminProducts,
  listAdminReviewQueues,
  listHeldTilesAdmin,
  listLiveOffersAdmin,
  listRevisionPagesAdmin,
  logAdminReviewTime,
  mergeProductsAdmin,
  recanonicalizeProductAdmin,
  reopenExtractionTask,
  rescuePublishTileAdmin,
  rescueSplitPublishTileAdmin,
  resolveAdminNonPromoFlag,
  restoreLiveOfferAdmin,
} from '../../core/admin'
import { clearProductImageForProduct, setManualProductImage } from '../../core/product-images'
import { listAdminOfferIssueReports, resolveAdminOfferIssueReport } from '../../core/reports'
import { certifySource, listSources, setRunMode, setSourceVisibility } from '../../core/sources'
import { MAX_PRODUCT_IMAGE_BYTES, validateManualProductImage } from '../../domain'
import { digestsEqual, sha256Hex } from '../../platform/crypto'
import { noStoreJson, privateNoStore } from '../../platform/http'
import type { StoragePort } from '../../platform/storage/port'
import {
  ADMIN_AGENT_ACTOR_ID,
  ADMIN_SESSION_COOKIE,
  actorFromAdminSession,
  buildEvidenceUrl,
  cookieValueFrom,
  errorResponse,
  mapAdminError,
  validationHook,
  type AdminEnv,
} from './helpers'
import {
  adminCategoriesResponseSchema,
  adminLiveOffersQuerySchema,
  adminLiveOffersResponseSchema,
  adminHeldTilesResponseSchema,
  adminNonPromoFlagsQuerySchema,
  adminNonPromoFlagsResponseSchema,
  adminPipelineHealthQuerySchema,
  adminPipelineHealthResponseSchema,
  adminProductDetailResponseSchema,
  adminProductsQuerySchema,
  adminProductsResponseSchema,
  adminReportsQuerySchema,
  adminReportsResponseSchema,
  adminRevisionPagesResponseSchema,
  adminRevisionPageTilesResponseSchema,
  approvePublicationBatchBodySchema,
  approvePublicationBatchResponseSchema,
  autoPublishRevisionBodySchema,
  autoPublishRevisionResponseSchema,
  batchApproveSelectedBodySchema,
  batchApproveSelectedResponseSchema,
  batchIdParamSchema,
  bulkAcceptRevisionBodySchema,
  bulkAcceptRevisionResponseSchema,
  campaignRevisionReportResponseSchema,
  categoryDecisionBodySchema,
  categoryDecisionResponseSchema,
  commitPublicationBatchBodySchema,
  commitPublicationBatchResponseSchema,
  compactQueueQuerySchema,
  compactReviewQueueResponseSchema,
  completeRevisionBodySchema,
  completeRevisionResponseSchema,
  createNonPromoFlagBodySchema,
  createNonPromoFlagResponseSchema,
  draftPublicationBatchBodySchema,
  draftPublicationBatchResponseSchema,
  extractionDecisionBodySchema,
  extractionDecisionResponseSchema,
  flagIdParamSchema,
  heldTilesQuerySchema,
  hideLiveOfferBodySchema,
  hideLiveOfferResponseSchema,
  identityDecisionBodySchema,
  identityDecisionResponseSchema,
  clearProductImageBodySchema,
  clearProductImageResponseSchema,
  manualProductImageMetaSchema,
  manualProductImageResponseSchema,
  mergeAdminProductBodySchema,
  mergeAdminProductResponseSchema,
  offerIdParamSchema,
  patchAdminProductBodySchema,
  patchAdminProductResponseSchema,
  patchLiveOfferBodySchema,
  patchLiveOfferResponseSchema,
  productIdParamSchema,
  reopenTaskBodySchema,
  sourceProductIdParamSchema,
  reopenTaskResponseSchema,
  reportIdParamSchema,
  rescuePublishBodySchema,
  rescuePublishResponseSchema,
  rescueSplitPublishBodySchema,
  rescueSplitPublishResponseSchema,
  resolveNonPromoFlagBodySchema,
  resolveNonPromoFlagResponseSchema,
  resolveReportBodySchema,
  resolveReportResponseSchema,
  restoreLiveOfferBodySchema,
  restoreLiveOfferResponseSchema,
  reviewQueuesQuerySchema,
  reviewQueuesResponseSchema,
  reviewTaskDetailResponseSchema,
  reviewTimeBodySchema,
  reviewTimeResponseSchema,
  revisionIdParamSchema,
  revisionPageParamsSchema,
  adminSourcesResponseSchema,
  sourceCertifyBodySchema,
  sourceCertifyResponseSchema,
  sourceRunModeBodySchema,
  sourceRunModeResponseSchema,
  sourceTileIdParamSchema,
  sourceVisibilityBodySchema,
  sourceVisibilityResponseSchema,
  storeSourceIdParamSchema,
  taskIdParamSchema,
} from './schemas'

export function adminRoutes({
  sql,
  storage,
  publicEvidenceBaseUrl,
  adminAgentTokenHash,
}: {
  sql: Sql
  storage?: StoragePort
  publicEvidenceBaseUrl?: string
  adminAgentTokenHash?: string
}): Hono<AdminEnv> {
  const app = new Hono<AdminEnv>()

  const requireSession: MiddlewareHandler<AdminEnv> = async (c, next) => {
    const authorization = c.req.header('authorization')
    const cookieHeader = c.req.header('cookie')
    if (authorization !== undefined) {
      if (cookieHeader !== undefined) {
        return noStoreJson(c, { error: 'unauthorized' }, 401)
      }
      if (adminAgentTokenHash === undefined || !authorization.startsWith('Bearer ')) {
        return noStoreJson(c, { error: 'unauthorized' }, 401)
      }
      const token = authorization.slice('Bearer '.length)
      if (token === '' || !digestsEqual(sha256Hex(token), adminAgentTokenHash)) {
        return noStoreJson(c, { error: 'unauthorized' }, 401)
      }
      c.set('session', {
        token: '',
        userId: ADMIN_AGENT_ACTOR_ID,
        roles: ['admin'],
        authKind: 'agent_token',
      })
      return next()
    }
    const token = cookieValueFrom(c.req.raw, ADMIN_SESSION_COOKIE)
    if (token === null) return noStoreJson(c, { error: 'unauthorized' }, 401)
    const session: ResolvedSession | null = await resolveSession(sql, token)
    if (session === null) return noStoreJson(c, { error: 'unauthorized' }, 401)
    c.set('session', {
      token,
      userId: session.userId,
      roles: [...session.roles],
      authKind: 'session',
    })
    return next()
  }

  const requireAdmin: MiddlewareHandler<AdminEnv> = async (c, next) => {
    const session = c.get('session')
    if (!session.roles.includes('admin')) {
      return noStoreJson(c, { error: 'forbidden' }, 403)
    }
    return next()
  }

  const requireHumanSession: MiddlewareHandler<AdminEnv> = async (c, next) => {
    if (c.get('session').authKind === 'agent_token') {
      return noStoreJson(
        c,
        {
          error: 'forbidden',
          message:
            'Store certification and scheduled run-mode changes require a human admin browser session.',
        },
        403
      )
    }
    return next()
  }

  app.use('/api/admin/*', privateNoStore())
  app.use('/api/admin/*', requireSession)
  app.use('/api/admin/*', requireAdmin)

  app.get(
    '/api/admin/review/queues',
    describeRoute({
      description:
        'Lists open (or decided/all) admin review tasks across the 5 review queues (coverage, extraction, identity, category, publication) with per-queue open counts.',
      responses: {
        200: {
          description: 'Review queue counts and task summaries.',
          content: { 'application/json': { schema: resolver(reviewQueuesResponseSchema) } },
        },
        400: errorResponse('Invalid query parameters.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Authenticated user does not hold the admin role.'),
      },
    }),
    validator('query', reviewQueuesQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      const res = await listAdminReviewQueues(sql, {
        queue: query.queue,
        state: query.state,
        revisionId: query.revisionId,
        limit: query.limit !== undefined ? Number(query.limit) : undefined,
      })
      return c.json({
        counts: res.counts,
        tasks: res.tasks.map((t) => ({
          id: t.id,
          queue: t.queue,
          subjectType: t.subjectType,
          subjectId: t.subjectId,
          state: t.state,
          version: t.version,
          createdAt: t.createdAt.toISOString(),
          summary: {
            title: t.title,
            subtitle: t.subtitle,
            campaignRevisionId: t.campaignRevisionId,
            storeSourceId: t.storeSourceId,
            storeName: t.storeName,
            pageNo: t.pageNo,
            tileNo: t.tileNo,
            disposition: t.disposition,
            reasonCode: t.reasonCode,
            identityDisposition: t.identityDisposition,
            warnings: t.warnings,
            suggestedCategorySlug: t.suggestedCategorySlug,
            suggestedCategoryConfidence: t.suggestedCategoryConfidence,
          },
        })),
        revisions: res.revisions,
      })
    }
  )

  app.get(
    '/api/admin/review/tasks/:taskId',
    describeRoute({
      description:
        'Hydrates a single admin review task workbench with brochure page public URL + sourceUrl, private R2 raw OCR JSON on demand, normalized fields, validator warnings, ranked pg_trgm candidates with blocking reasons, category suggestions + probabilities, and D2 product image candidates.',
      responses: {
        200: {
          description: 'Full single-task review workbench payload.',
          content: { 'application/json': { schema: resolver(reviewTaskDetailResponseSchema) } },
        },
        400: errorResponse('Invalid taskId.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
        404: errorResponse('Review task not found.'),
      },
    }),
    validator('param', taskIdParamSchema, validationHook),
    async (c) => {
      const { taskId } = c.req.valid('param')
      try {
        const detail = await getAdminReviewTaskDetail(sql, storage, {
          taskId,
          publicEvidenceBaseUrl,
        })
        return c.json(detail)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/review/tasks/:taskId/extraction-decision',
    describeRoute({
      description:
        'Applies a per-item extraction review decision (accept_tile with optional edits/bbox clear, reject_tile with coded reasonCode, split_tile creating 1..N line offers + identity tasks, or request_reextract marking blocker) atomically with review_decisions and audit_events.',
      responses: {
        200: {
          description: 'Extraction decision committed.',
          content: { 'application/json': { schema: resolver(extractionDecisionResponseSchema) } },
        },
        400: errorResponse('Invalid taskId, payload, or acceptance prerequisites.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Review task not found.'),
        409: errorResponse('Optimistic version conflict or revision already complete.'),
      },
    }),
    validator('param', taskIdParamSchema, validationHook),
    validator('json', extractionDecisionBodySchema, validationHook),
    async (c) => {
      const { taskId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const result = await decideExtractionTask(sql, {
          taskId,
          actor: actorFromAdminSession(c.get('session')),
          body,
        })
        return c.json(result)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/review/tasks/:taskId/reopen',
    describeRoute({
      description:
        'Reopens a decided request_reextract extraction review task back to open, restoring the prior source_tile disposition/reason_code from the decision snapshot and recording append-only review_decisions and audit_events rows.',
      responses: {
        200: {
          description: 'Extraction review task reopened.',
          content: { 'application/json': { schema: resolver(reopenTaskResponseSchema) } },
        },
        400: errorResponse(
          'Invalid taskId, payload, non-extraction queue, or latest decision is not request_reextract.'
        ),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Review task not found.'),
        409: errorResponse(
          'Optimistic version conflict, duplicate open task, or revision already complete.'
        ),
      },
    }),
    validator('param', taskIdParamSchema, validationHook),
    validator('json', reopenTaskBodySchema, validationHook),
    async (c) => {
      const { taskId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const result = await reopenExtractionTask(sql, {
          taskId,
          actor: actorFromAdminSession(c.get('session')),
          body,
        })
        return c.json(result)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/review/tasks/:taskId/identity-decision',
    describeRoute({
      description:
        'Strictly single-item identity decision (create_and_approve_product with optional 1-click candidate image and D3 inline category confirmation, attach_existing_product with optional alias creation, or reject_identity). Zero bulk approval.',
      responses: {
        200: {
          description: 'Identity decision committed.',
          content: { 'application/json': { schema: resolver(identityDecisionResponseSchema) } },
        },
        400: errorResponse('Invalid taskId, payload, category slug, or image candidate.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Review task or target product not found.'),
        409: errorResponse('Optimistic version conflict or alias conflict.'),
      },
    }),
    validator('param', taskIdParamSchema, validationHook),
    validator('json', identityDecisionBodySchema, validationHook),
    async (c) => {
      const { taskId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const result = await decideIdentityTask(sql, {
          taskId,
          actor: actorFromAdminSession(c.get('session')),
          body,
        })
        return c.json(result)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/products/:productId/image',
    describeRoute({
      description:
        'Manual product photo upload fallback (<= 5 MiB JPEG/PNG/WebP; magic-byte and header dimension validation; mirrors to public R2 via StoragePort.putIfAbsent; sets app.products.{image_sha256, image_kind} and pins owner_type=product).',
      requestBody: {
        required: true,
        content: {
          'multipart/form-data': {
            schema: {
              type: 'object',
              required: ['file', 'imageKind', 'expectedVersion'],
              properties: {
                file: { type: 'string', format: 'binary' },
                imageKind: {
                  type: 'string',
                  enum: ['exact_packshot', 'illustrative_placeholder'],
                },
                expectedVersion: { type: 'string', pattern: '^[1-9]\\d{0,9}$' },
                sourceUrl: { type: 'string' },
                attribution: { type: 'string' },
                sourceBrand: { type: 'string' },
              },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Product image uploaded, verified, pinned, and audited.',
          content: { 'application/json': { schema: resolver(manualProductImageResponseSchema) } },
        },
        400: errorResponse('Invalid multipart payload, missing fields, or unreadable dimensions.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Product not found.'),
        409: errorResponse('Product version conflict.'),
        413: errorResponse('Image exceeds 5 MiB limit.'),
        415: errorResponse('Unsupported image format or magic-byte mismatch.'),
        503: errorResponse('Evidence R2 storage is not configured on this unit.'),
      },
    }),
    validator('param', productIdParamSchema, validationHook),
    async (c) => {
      if (storage === undefined) {
        return noStoreJson(c, { error: 'evidence_storage_unconfigured' }, 503)
      }
      const { productId } = c.req.valid('param')
      const contentType = c.req.header('content-type')?.toLowerCase() ?? ''
      if (!contentType.startsWith('multipart/form-data')) {
        return noStoreJson(
          c,
          { error: 'bad_request', message: 'Expected multipart/form-data payload.' },
          400
        )
      }
      const maxMultipartBytes = MAX_PRODUCT_IMAGE_BYTES + 64 * 1024
      const contentLengthHeader = c.req.header('content-length')
      if (contentLengthHeader !== undefined) {
        const contentLength = Number(contentLengthHeader)
        if (Number.isFinite(contentLength) && contentLength > maxMultipartBytes) {
          return noStoreJson(
            c,
            { error: 'payload_too_large', message: 'Image request exceeds 5 MiB limit.' },
            413
          )
        }
      }

      let form: FormData
      try {
        form = await c.req.formData()
      } catch {
        return noStoreJson(
          c,
          { error: 'bad_request', message: 'Malformed multipart form data.' },
          400
        )
      }

      const fileEntry = form.get('file')
      if (!(fileEntry instanceof File)) {
        return noStoreJson(c, { error: 'bad_request', message: 'Missing file field.' }, 400)
      }
      if (fileEntry.size > MAX_PRODUCT_IMAGE_BYTES) {
        return noStoreJson(
          c,
          { error: 'payload_too_large', message: 'Image exceeds 5 MiB limit.' },
          413
        )
      }

      const metaParsed = v.safeParse(manualProductImageMetaSchema, {
        imageKind: form.get('imageKind'),
        expectedVersion: form.get('expectedVersion'),
        sourceUrl: typeof form.get('sourceUrl') === 'string' ? form.get('sourceUrl') : undefined,
        attribution:
          typeof form.get('attribution') === 'string' ? form.get('attribution') : undefined,
        sourceBrand:
          typeof form.get('sourceBrand') === 'string' ? form.get('sourceBrand') : undefined,
      })
      if (!metaParsed.success) {
        return noStoreJson(
          c,
          {
            error: 'bad_request',
            issues: metaParsed.issues.map((issue) => ({ message: issue.message })),
          },
          400
        )
      }

      const bytes = new Uint8Array(await fileEntry.arrayBuffer())
      const validation = validateManualProductImage(bytes, fileEntry.type)
      if (!validation.ok) {
        if (validation.reason === 'too_large') {
          return noStoreJson(c, { error: 'payload_too_large', message: validation.message }, 413)
        }
        if (validation.reason === 'unsupported_media_type') {
          return noStoreJson(
            c,
            { error: 'unsupported_media_type', message: validation.message },
            415
          )
        }
        return noStoreJson(c, { error: 'bad_request', message: validation.message }, 400)
      }

      const meta = metaParsed.output
      const sourceUrl = meta.sourceUrl || `admin://manual-upload/products/${productId}`
      const attribution = meta.attribution || 'Admin manual upload'

      try {
        const res = await setManualProductImage(sql, storage, {
          productId,
          bytes,
          mimeType: validation.mimeType,
          sourceUrl,
          attribution,
          imageKind: meta.imageKind,
          width: validation.width,
          height: validation.height,
          sourceBrand: meta.sourceBrand ?? null,
          actor: actorFromAdminSession(c.get('session')),
          expectedProductVersion: Number(meta.expectedVersion),
        })
        return c.json({
          decisionId: res.decisionId,
          productId,
          productVersion: res.productVersion,
          sha256Hex: res.sha256Hex,
          url: buildEvidenceUrl(publicEvidenceBaseUrl, res.sha256Hex),
          imageKind: meta.imageKind,
          width: validation.width,
          height: validation.height,
          mimeType: validation.mimeType,
        })
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.delete(
    '/api/admin/products/:productId/image',
    describeRoute({
      description:
        'Human-only clear of a product image (clears app.products.{image_sha256, image_kind}, records a product_image review decision + audit event; idempotent if already empty).',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['expectedVersion'],
              properties: { expectedVersion: { type: 'integer', minimum: 1 } },
            },
          },
        },
      },
      responses: {
        200: {
          description: 'Product image cleared (or already empty).',
          content: { 'application/json': { schema: resolver(clearProductImageResponseSchema) } },
        },
        400: errorResponse('Invalid productId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Product not found.'),
        409: errorResponse('Product version conflict or product already merged.'),
      },
    }),
    validator('param', productIdParamSchema, validationHook),
    validator('json', clearProductImageBodySchema, validationHook),
    async (c) => {
      const { productId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const res = await clearProductImageForProduct(sql, {
          productId,
          actor: actorFromAdminSession(c.get('session')),
          expectedProductVersion: body.expectedVersion,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/review/tasks/:taskId/category-decision',
    describeRoute({
      description:
        'Human-only category decision (set_category against sealed v0.4 taxonomy or leave_uncategorized) committed atomically with review_decisions and audit_events.',
      responses: {
        200: {
          description: 'Category decision committed.',
          content: { 'application/json': { schema: resolver(categoryDecisionResponseSchema) } },
        },
        400: errorResponse('Invalid taskId, payload, or unknown taxonomy category slug.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Review task or product not found.'),
        409: errorResponse('Optimistic version conflict or product not yet resolved.'),
      },
    }),
    validator('param', taskIdParamSchema, validationHook),
    validator('json', categoryDecisionBodySchema, validationHook),
    async (c) => {
      const { taskId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const res = await decideCategoryTask(sql, {
          taskId,
          actor: actorFromAdminSession(c.get('session')),
          body,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/review/revisions/:revisionId/bulk-accept',
    describeRoute({
      description:
        'Audited bulk-accept across open extraction, identity, and category review tasks for a single campaign revision (capped at maxTasks <= 100 per call). Writes one summary private.audit_events row.',
      responses: {
        200: {
          description: 'Bulk-accept pass summary.',
          content: {
            'application/json': { schema: resolver(bulkAcceptRevisionResponseSchema) },
          },
        },
        400: errorResponse('Invalid revisionId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Campaign revision not found.'),
        409: errorResponse('Campaign revision is already complete.'),
      },
    }),
    validator('param', revisionIdParamSchema, validationHook),
    validator('json', bulkAcceptRevisionBodySchema, validationHook),
    async (c) => {
      const { revisionId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const res = await bulkAcceptRevisionAdmin(sql, {
          revisionId,
          actor: actorFromAdminSession(c.get('session')),
          maxTasks: body?.maxTasks,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.get(
    '/api/admin/review/revisions/:revisionId/compact-queue',
    describeRoute({
      description:
        'Hydrates the Compact Bulk-Approve Table for a campaign revision via batched SQL queries and deterministic server-side C1-C6 Clean/Ready evaluation.',
      responses: {
        200: {
          description: 'Clean/Ready rows, Needs Attention count, and open queue counts.',
          content: {
            'application/json': { schema: resolver(compactReviewQueueResponseSchema) },
          },
        },
        400: errorResponse('Invalid revisionId or query.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
        404: errorResponse('Campaign revision not found.'),
      },
    }),
    validator('param', revisionIdParamSchema, validationHook),
    validator('query', compactQueueQuerySchema, validationHook),
    async (c) => {
      const { revisionId } = c.req.valid('param')
      const query = c.req.valid('query')
      try {
        const res = await getCompactReviewQueue(sql, {
          revisionId,
          limit: query.limit !== undefined ? Number(query.limit) : undefined,
          publicEvidenceBaseUrl,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/review/revisions/:revisionId/batch-approve',
    describeRoute({
      description:
        'Processes 1..50 explicitly selected Clean/Ready identity tasks sequentially in per-item atomic transactions (re-checking C1-C6 + delegating to decideIdentityTask), tolerating partial failures and recording one summary audit event.',
      responses: {
        200: {
          description: 'Batch-approve summary with approved[] and failed[] results.',
          content: {
            'application/json': { schema: resolver(batchApproveSelectedResponseSchema) },
          },
        },
        400: errorResponse('Invalid revisionId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Campaign revision not found.'),
        409: errorResponse('Campaign revision is already complete.'),
      },
    }),
    validator('param', revisionIdParamSchema, validationHook),
    validator('json', batchApproveSelectedBodySchema, validationHook),
    async (c) => {
      const { revisionId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const res = await batchApproveSelectedAdmin(sql, {
          revisionId,
          actor: actorFromAdminSession(c.get('session')),
          items: body.items,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.get(
    '/api/admin/products',
    describeRoute({
      description:
        'Paginated canonical product lookup by UUID, text tokens, active aliases, categorySlug (supports "uncategorized"), and includeMerged.',
      responses: {
        200: {
          description: 'Paginated canonical products.',
          content: {
            'application/json': { schema: resolver(adminProductsResponseSchema) },
          },
        },
        400: errorResponse('Invalid query parameters.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
      },
    }),
    validator('query', adminProductsQuerySchema, validationHook),
    async (c) => {
      const q = c.req.valid('query')
      try {
        const res = await listAdminProducts(sql, {
          q: q.q,
          categorySlug: q.categorySlug,
          includeMerged: q.includeMerged === 'true',
          page: q.page ? Number(q.page) : undefined,
          limit: q.limit ? Number(q.limit) : undefined,
          publicEvidenceBaseUrl,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.get(
    '/api/admin/products/:productId',
    describeRoute({
      description:
        'Canonical product detail with offer/alias counts, aliases, recent offers, and merge lineage.',
      responses: {
        200: {
          description: 'Canonical product detail.',
          content: {
            'application/json': { schema: resolver(adminProductDetailResponseSchema) },
          },
        },
        400: errorResponse('Invalid productId.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
        404: errorResponse('Product not found.'),
      },
    }),
    validator('param', productIdParamSchema, validationHook),
    async (c) => {
      const { productId } = c.req.valid('param')
      try {
        const res = await getAdminProductDetail(sql, {
          productId,
          publicEvidenceBaseUrl,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.patch(
    '/api/admin/products/:productId',
    describeRoute({
      description:
        'Audited repair of mutable canonical display fields (brand, name, variant, sizeValue, sizeUnit, packCount, sizeLabel, packLabel, form) and optional categorySlug (string | null) on app.products with optimistic expectedVersion.',
      responses: {
        200: {
          description: 'Updated canonical product row.',
          content: {
            'application/json': { schema: resolver(patchAdminProductResponseSchema) },
          },
        },
        400: errorResponse('Invalid productId, body, or categorySlug.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Product not found.'),
        409: errorResponse('Optimistic product version conflict or product already merged.'),
      },
    }),
    validator('param', productIdParamSchema, validationHook),
    validator('json', patchAdminProductBodySchema, validationHook),
    async (c) => {
      const { productId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const res = await recanonicalizeProductAdmin(sql, {
          productId,
          actor: actorFromAdminSession(c.get('session')),
          body,
          publicEvidenceBaseUrl,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/products/:sourceProductId/merge',
    describeRoute({
      description:
        'Atomically soft-retires sourceProductId into active targetProductId: re-points non-terminal offers (live published via one consolidated batch; withdrawn/non-public swapped in place preserving withdrawal state), migrates aliases, backfills null target category/image, repoints personal-state rows across tenants via SECURITY DEFINER function, and records audit + review decision lineage.',
      responses: {
        200: {
          description: 'Product merge completed.',
          content: {
            'application/json': { schema: resolver(mergeAdminProductResponseSchema) },
          },
        },
        400: errorResponse('Invalid sourceProductId, body, or self-merge.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Source or target product not found.'),
        409: errorResponse(
          'Version conflict, already merged, unapproved target, or alias conflict.'
        ),
      },
    }),
    validator('param', sourceProductIdParamSchema, validationHook),
    validator('json', mergeAdminProductBodySchema, validationHook),
    async (c) => {
      const { sourceProductId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const res = await mergeProductsAdmin(sql, {
          sourceProductId,
          actor: actorFromAdminSession(c.get('session')),
          body,
          publicEvidenceBaseUrl,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/campaigns/revisions/:revisionId/complete',
    describeRoute({
      description:
        'Transitions a campaign revision to complete (enforcing DB completeness triggers: captured pages == discovered_pages, tiles == discovered_tiles, all tiles have dispositions) with expectedVersion, review_decisions, and audit_events.',
      responses: {
        200: {
          description: 'Campaign revision marked complete.',
          content: { 'application/json': { schema: resolver(completeRevisionResponseSchema) } },
        },
        400: errorResponse('Invalid revisionId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Campaign revision not found.'),
        409: errorResponse('Version conflict, illegal state, or incomplete coverage.'),
      },
    }),
    validator('param', revisionIdParamSchema, validationHook),
    validator('json', completeRevisionBodySchema, validationHook),
    async (c) => {
      const { revisionId } = c.req.valid('param')
      const { expectedVersion } = c.req.valid('json')
      try {
        const res = await completeCampaignRevisionAdmin(sql, {
          revisionId,
          expectedVersion,
          actor: actorFromAdminSession(c.get('session')),
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/publication-batches',
    describeRoute({
      description:
        'Drafts a publication batch from a campaign revision or explicit manifest items and returns the rich publication preview (additions, removals, corrections, validity window, coded exclusions, accepted offer count, totalCostUsd: null when unknown, costPerAcceptedOfferUsd: null when unknown or 0 offers, review minutes).',
      responses: {
        201: {
          description: 'Publication batch drafted with preview.',
          content: {
            'application/json': { schema: resolver(draftPublicationBatchResponseSchema) },
          },
        },
        400: errorResponse('Invalid manifest or missing revisionId/items.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Campaign revision not found.'),
      },
    }),
    validator('json', draftPublicationBatchBodySchema, validationHook),
    async (c) => {
      const body = c.req.valid('json')
      try {
        const res = await draftPublicationBatchAdmin(sql, {
          revisionId: body.revisionId,
          items: body.items,
          withdrawOfferIds: body.withdrawOfferIds,
          actor: actorFromAdminSession(c.get('session')),
        })
        return c.json(res, 201)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/publication-batches/:batchId/approve',
    describeRoute({
      description:
        'Approves a draft publication batch (draft -> awaiting_approval -> approved) with expectedVersion, named approver, review_decisions, and audit_events.',
      responses: {
        200: {
          description: 'Publication batch approved.',
          content: {
            'application/json': { schema: resolver(approvePublicationBatchResponseSchema) },
          },
        },
        400: errorResponse('Invalid batchId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Publication batch not found.'),
        409: errorResponse('Version conflict or batch is not in draft state.'),
      },
    }),
    validator('param', batchIdParamSchema, validationHook),
    validator('json', approvePublicationBatchBodySchema, validationHook),
    async (c) => {
      const { batchId } = c.req.valid('param')
      const { expectedVersion } = c.req.valid('json')
      try {
        const res = await approvePublicationBatchAdmin(sql, {
          batchId,
          expectedVersion,
          actor: actorFromAdminSession(c.get('session')),
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/publication-batches/:batchId/commit',
    describeRoute({
      description:
        'Commits an approved publication batch atomically (verifying manifest hash, preconditions, updating current-offer pointers, writing outbox event, review_decisions, and audit_events).',
      responses: {
        200: {
          description: 'Publication batch committed (or replayed idempotently).',
          content: {
            'application/json': { schema: resolver(commitPublicationBatchResponseSchema) },
          },
        },
        400: errorResponse('Invalid batchId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Publication batch not found.'),
        409: errorResponse(
          'Version conflict, batch not approved, manifest mismatch, or precondition failed.'
        ),
      },
    }),
    validator('param', batchIdParamSchema, validationHook),
    validator('json', commitPublicationBatchBodySchema, validationHook),
    async (c) => {
      const { batchId } = c.req.valid('param')
      const { expectedVersion, expectedManifestHashHex } = c.req.valid('json')
      try {
        const res = await commitPublicationBatchAdmin(sql, {
          batchId,
          expectedVersion,
          expectedManifestHashHex,
          actor: actorFromAdminSession(c.get('session')),
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.get(
    '/api/admin/categories',
    describeRoute({
      description:
        'Lists sealed product categories (taxonomy version, slug, criteria, displayOrder) for admin review and categorization decisions.',
      responses: {
        200: {
          description: 'Category taxonomy list.',
          content: { 'application/json': { schema: resolver(adminCategoriesResponseSchema) } },
        },
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
      },
    }),
    async (c) => {
      const res = await listAdminCategories(sql)
      return c.json(res)
    }
  )

  app.get(
    '/api/admin/sources',
    describeRoute({
      description:
        'Lists all registered store sources with run mode, visibility, certification state, optimistic version, and latest certification record.',
      responses: {
        200: {
          description: 'Store sources list.',
          content: { 'application/json': { schema: resolver(adminSourcesResponseSchema) } },
        },
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
      },
    }),
    async (c) => {
      const sources = await listSources(sql)
      return c.json({
        sources: sources.map((source) => ({
          id: source.id,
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
          latestCertification:
            source.latestCertification === null
              ? null
              : {
                  id: source.latestCertification.id,
                  certifiedBy: source.latestCertification.certifiedBy,
                  scope: source.latestCertification.scope,
                  createdAt: source.latestCertification.createdAt.toISOString(),
                },
        })),
      })
    }
  )

  app.post(
    '/api/admin/sources/:storeSourceId/certify',
    requireHumanSession,
    describeRoute({
      description:
        'Audited source certification: appends an immutable store_certifications record, sets certification_state = certified with expectedVersion check, and writes private.audit_events (source.certified). Requires a human admin browser session.',
      responses: {
        200: {
          description: 'Store source certified.',
          content: { 'application/json': { schema: resolver(sourceCertifyResponseSchema) } },
        },
        400: errorResponse('Invalid storeSourceId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse(
          'Forbidden (human admin browser session required) or cross-origin mutation.'
        ),
        404: errorResponse('Store source not found.'),
        409: errorResponse('Optimistic version conflict.'),
      },
    }),
    validator('param', storeSourceIdParamSchema, validationHook),
    validator('json', sourceCertifyBodySchema, validationHook),
    async (c) => {
      const { storeSourceId } = c.req.valid('param')
      const { scope, expectedVersion } = c.req.valid('json')
      try {
        const res = await certifySource(sql, {
          storeSourceId,
          scope,
          expectedVersion,
          actor: actorFromAdminSession(c.get('session')),
        })
        return c.json({
          storeSourceId: res.storeSourceId,
          certificationState: res.certificationState,
          version: res.version,
          certification: {
            id: res.certification.id,
            certifiedBy: res.certification.certifiedBy,
            scope: res.certification.scope,
            createdAt: res.certification.createdAt.toISOString(),
          },
        })
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/sources/:storeSourceId/run-mode',
    requireHumanSession,
    describeRoute({
      description:
        'Audited store source run_mode switch (disabled | manual_only | scheduled | suspended) with expectedVersion check, certification gate for scheduled, source_state_events ledger row, and private.audit_events (source.run_mode_changed). Requires a human admin browser session.',
      responses: {
        200: {
          description: 'Store source run mode updated.',
          content: { 'application/json': { schema: resolver(sourceRunModeResponseSchema) } },
        },
        400: errorResponse('Invalid storeSourceId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse(
          'Forbidden (human admin browser session required) or cross-origin mutation.'
        ),
        404: errorResponse('Store source not found.'),
        409: errorResponse('Optimistic version conflict or source not certified for scheduled.'),
      },
    }),
    validator('param', storeSourceIdParamSchema, validationHook),
    validator('json', sourceRunModeBodySchema, validationHook),
    async (c) => {
      const { storeSourceId } = c.req.valid('param')
      const { runMode, expectedVersion } = c.req.valid('json')
      try {
        const res = await setRunMode(sql, {
          storeSourceId,
          to: runMode,
          expectedVersion,
          actor: actorFromAdminSession(c.get('session')),
        })
        return c.json({
          storeSourceId,
          runMode: res.runMode,
          version: res.version,
        })
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/sources/:storeSourceId/visibility',
    describeRoute({
      description:
        'Audited store source visibility kill switch (public <-> hidden) with expectedVersion check, source_state_events ledger row, and private.audit_events.',
      responses: {
        200: {
          description: 'Store source visibility updated.',
          content: { 'application/json': { schema: resolver(sourceVisibilityResponseSchema) } },
        },
        400: errorResponse('Invalid storeSourceId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Store source not found.'),
        409: errorResponse('Optimistic version conflict.'),
      },
    }),
    validator('param', storeSourceIdParamSchema, validationHook),
    validator('json', sourceVisibilityBodySchema, validationHook),
    async (c) => {
      const { storeSourceId } = c.req.valid('param')
      const { publicVisibility, expectedVersion } = c.req.valid('json')
      try {
        const res = await setSourceVisibility(sql, {
          storeSourceId,
          to: publicVisibility,
          expectedVersion,
          actor: actorFromAdminSession(c.get('session')),
        })
        return c.json({
          storeSourceId,
          publicVisibility: res.publicVisibility,
          version: res.version,
        })
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/review/time',
    describeRoute({
      description:
        'Logs a human review time entry (seconds per queue and campaign revision) attributed to the authenticated admin actor.',
      responses: {
        201: {
          description: 'Review time entry recorded.',
          content: { 'application/json': { schema: resolver(reviewTimeResponseSchema) } },
        },
        400: errorResponse('Invalid request body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Campaign revision not found.'),
      },
    }),
    validator('json', reviewTimeBodySchema, validationHook),
    async (c) => {
      const body = c.req.valid('json')
      try {
        const entry = await logAdminReviewTime(sql, {
          revisionId: body.revisionId,
          queue: body.queue,
          durationSeconds: body.durationSeconds,
          actor: actorFromAdminSession(c.get('session')),
        })
        return c.json(
          {
            entry: {
              id: entry.id,
              revisionId: entry.revisionId,
              reviewerUserId: entry.reviewerUserId,
              queue: entry.queue,
              durationSeconds: entry.durationSeconds,
              recordedAt: entry.recordedAt.toISOString(),
            },
          },
          201
        )
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.get(
    '/api/admin/campaigns/revisions/:revisionId/report',
    describeRoute({
      description:
        'Returns the campaign quality, cost (totalCostUsd: null when unknown, never $0.00; costPerAcceptedOfferUsd: null when unknown or 0 offers), and operations/review-time report for a campaign revision.',
      responses: {
        200: {
          description: 'Campaign revision quality, cost, and operations report.',
          content: {
            'application/json': { schema: resolver(campaignRevisionReportResponseSchema) },
          },
        },
        400: errorResponse('Invalid revisionId.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
        404: errorResponse('Campaign revision not found.'),
      },
    }),
    validator('param', revisionIdParamSchema, validationHook),
    async (c) => {
      const { revisionId } = c.req.valid('param')
      try {
        const report = await getCampaignRevisionReport(sql, revisionId)
        return c.json(report)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/review/revisions/:revisionId/auto-publish',
    describeRoute({
      description:
        'Runs optimistic auto-publish on a campaign revision (validity backfill, safe auto-split, hard safety floor rejection, auto-accept/attach/create, accept blocker-free pending offers already attached to approved products, complete revision & atomic publication batch commit).',
      responses: {
        200: {
          description: 'Auto-publish pass summary.',
          content: {
            'application/json': { schema: resolver(autoPublishRevisionResponseSchema) },
          },
        },
        400: errorResponse('Invalid revisionId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Campaign revision not found.'),
        409: errorResponse('Coverage incomplete or store source precondition failed.'),
      },
    }),
    validator('param', revisionIdParamSchema, validationHook),
    validator('json', autoPublishRevisionBodySchema, validationHook),
    async (c) => {
      const { revisionId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const res = await autoPublishRevision(sql, {
          revisionId,
          actor: actorFromAdminSession(c.get('session')),
          actorKind: 'user',
          maxTasks: body?.maxTasks,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.get(
    '/api/admin/offers/live',
    describeRoute({
      description:
        'Paginated and searchable list of live published offers with product info, prices, dates, pwpMinSpendIdr, and open issue report counts.',
      responses: {
        200: {
          description: 'Live offers page.',
          content: {
            'application/json': { schema: resolver(adminLiveOffersResponseSchema) },
          },
        },
        400: errorResponse('Invalid query parameters.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
      },
    }),
    validator('query', adminLiveOffersQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      const res = await listLiveOffersAdmin(sql, {
        status: query.status,
        q: query.q,
        storeSourceId: query.storeSourceId,
        hasOpenReports: query.hasOpenReports === 'true',
        page: query.page !== undefined ? Number(query.page) : undefined,
        limit: query.limit !== undefined ? Number(query.limit) : undefined,
      })
      return c.json(res)
    }
  )

  app.patch(
    '/api/admin/offers/:offerId',
    describeRoute({
      description:
        'Post-publish live offer edit: atomically creates offer_seq + 1, supersedes the previous accepted version, and commits a 1-item publication batch updating the live pointer.',
      responses: {
        200: {
          description: 'Live offer updated and republished.',
          content: {
            'application/json': { schema: resolver(patchLiveOfferResponseSchema) },
          },
        },
        400: errorResponse('Invalid offerId or request body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Live offer not found.'),
        409: errorResponse('Conflict or publication precondition failed.'),
      },
    }),
    validator('param', offerIdParamSchema, validationHook),
    validator('json', patchLiveOfferBodySchema, validationHook),
    async (c) => {
      const { offerId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const res = await editLiveOfferAdmin(sql, {
          offerId,
          actor: actorFromAdminSession(c.get('session')),
          body,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/offers/:offerId/hide',
    describeRoute({
      description:
        'Post-publish live offer hide: atomically commits a 1-item withdraw publication batch and records an audit event.',
      responses: {
        200: {
          description: 'Live offer withdrawn.',
          content: {
            'application/json': { schema: resolver(hideLiveOfferResponseSchema) },
          },
        },
        400: errorResponse('Invalid offerId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        409: errorResponse('Offer has no live pointer to withdraw.'),
      },
    }),
    validator('param', offerIdParamSchema, validationHook),
    validator('json', hideLiveOfferBodySchema, validationHook),
    async (c) => {
      const { offerId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const res = await hideLiveOfferAdmin(sql, {
          offerId,
          actor: actorFromAdminSession(c.get('session')),
          notes: body?.notes,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/offers/:offerId/restore',
    describeRoute({
      description:
        'Post-publish hidden offer restore: atomically commits a 1-item publish publication batch for a withdrawn offer pointer and records an audit event.',
      responses: {
        200: {
          description: 'Hidden offer restored and republished.',
          content: {
            'application/json': { schema: resolver(restoreLiveOfferResponseSchema) },
          },
        },
        400: errorResponse('Invalid offerId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        409: errorResponse(
          'Offer has no withdrawn pointer to restore or publication precondition failed.'
        ),
      },
    }),
    validator('param', offerIdParamSchema, validationHook),
    validator('json', restoreLiveOfferBodySchema, validationHook),
    async (c) => {
      const { offerId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const res = await restoreLiveOfferAdmin(sql, {
          offerId,
          actor: actorFromAdminSession(c.get('session')),
          notes: body?.notes,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.get(
    '/api/admin/reports',
    describeRoute({
      description: 'Lists public offer issue reports for admin triage.',
      responses: {
        200: {
          description: 'Paginated offer issue reports.',
          content: {
            'application/json': { schema: resolver(adminReportsResponseSchema) },
          },
        },
        400: errorResponse('Invalid query parameters.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
      },
    }),
    validator('query', adminReportsQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      const res = await listAdminOfferIssueReports(sql, {
        status: query.status,
        offerId: query.offerId,
        page: query.page !== undefined ? Number(query.page) : undefined,
        limit: query.limit !== undefined ? Number(query.limit) : undefined,
      })
      return c.json({
        items: res.items.map((r) => ({
          id: r.id,
          offerId: r.offerId,
          offerVersionId: r.offerVersionId,
          reason: r.reason,
          notes: r.notes,
          reporterUserId: r.reporterUserId,
          status: r.status,
          resolvedBy: r.resolvedBy,
          resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
          createdAt: r.createdAt.toISOString(),
          productName: r.productName,
          productBrand: r.productBrand,
          storeName: r.storeName,
          campaignTitle: r.campaignTitle,
        })),
        total: res.total,
        page: res.page,
        limit: res.limit,
      })
    }
  )

  app.post(
    '/api/admin/reports/:reportId/resolve',
    describeRoute({
      description: 'Marks an open offer issue report as resolved or dismissed.',
      responses: {
        200: {
          description: 'Offer issue report updated.',
          content: {
            'application/json': { schema: resolver(resolveReportResponseSchema) },
          },
        },
        400: errorResponse('Invalid reportId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Offer issue report not found.'),
        409: errorResponse('Offer issue report is already resolved or dismissed.'),
      },
    }),
    validator('param', reportIdParamSchema, validationHook),
    validator('json', resolveReportBodySchema, validationHook),
    async (c) => {
      const { reportId } = c.req.valid('param')
      const { status } = c.req.valid('json')
      try {
        const res = await resolveAdminOfferIssueReport(sql, {
          reportId,
          status,
          actor: actorFromAdminSession(c.get('session')),
        })
        return c.json({
          id: res.id,
          offerId: res.offerId,
          status: res.status,
          resolvedBy: res.resolvedBy,
          resolvedAt: res.resolvedAt ? res.resolvedAt.toISOString() : null,
        })
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.get(
    '/api/admin/revisions/:revisionId/held-tiles',
    describeRoute({
      description:
        'Lists held/rejected source tiles on a campaign revision (disposition in rejected/quarantined/blocker and no live published offer), with unfiltered reasonCounts across the full held set.',
      responses: {
        200: {
          description: 'Held tiles list with reason counts.',
          content: {
            'application/json': { schema: resolver(adminHeldTilesResponseSchema) },
          },
        },
        400: errorResponse('Invalid revisionId or query parameters.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
        404: errorResponse('Campaign revision not found.'),
      },
    }),
    validator('param', revisionIdParamSchema, validationHook),
    validator('query', heldTilesQuerySchema, validationHook),
    async (c) => {
      const { revisionId } = c.req.valid('param')
      const query = c.req.valid('query')
      try {
        const res = await listHeldTilesAdmin(sql, {
          revisionId,
          reason: query.reason,
          q: query.q,
          pageNo: query.pageNo !== undefined ? Number(query.pageNo) : undefined,
          limit: query.limit !== undefined ? Number(query.limit) : undefined,
          offset: query.offset !== undefined ? Number(query.offset) : undefined,
          publicEvidenceBaseUrl,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.get(
    '/api/admin/revisions/:revisionId/pages',
    describeRoute({
      description:
        'Returns brochure pages for a campaign revision with per-page counts of published, held, and pending tiles.',
      responses: {
        200: {
          description: 'Revision brochure pages with tile status counts.',
          content: {
            'application/json': { schema: resolver(adminRevisionPagesResponseSchema) },
          },
        },
        400: errorResponse('Invalid revisionId.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
        404: errorResponse('Campaign revision not found.'),
      },
    }),
    validator('param', revisionIdParamSchema, validationHook),
    async (c) => {
      const { revisionId } = c.req.valid('param')
      try {
        const res = await listRevisionPagesAdmin(sql, {
          revisionId,
          publicEvidenceBaseUrl,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.get(
    '/api/admin/revisions/:revisionId/pages/:pageNo/tiles',
    describeRoute({
      description:
        'Returns all source tiles on a single brochure page with evidenceBbox, computed status (published/held/pending), grouped liveOffers for split tiles, and heldDetail when held.',
      responses: {
        200: {
          description: 'Brochure page tiles payload.',
          content: {
            'application/json': { schema: resolver(adminRevisionPageTilesResponseSchema) },
          },
        },
        400: errorResponse('Invalid revisionId or pageNo.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
        404: errorResponse('Campaign revision or page not found.'),
      },
    }),
    validator('param', revisionPageParamsSchema, validationHook),
    async (c) => {
      const { revisionId, pageNo } = c.req.valid('param')
      try {
        const res = await getRevisionPageTilesAdmin(sql, {
          revisionId,
          pageNo: Number(pageNo),
          publicEvidenceBaseUrl,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/tiles/:sourceTileId/rescue-publish',
    describeRoute({
      description:
        'Rescues and publishes a held source tile on a complete revision without mutating app.source_tiles (preserves W5 source_tiles_complete_freeze). Resolves/creates & approves the product, inserts a new accepted offer_version, and commits a 1-item publication_batch.',
      responses: {
        200: {
          description: 'Rescued offer published live.',
          content: {
            'application/json': { schema: resolver(rescuePublishResponseSchema) },
          },
        },
        400: errorResponse('Invalid sourceTileId, prices, dates, or product payload.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Source tile or product not found.'),
        409: errorResponse(
          'Revision is not complete, store source is hidden/disabled/suspended, or image candidate already decided.'
        ),
      },
    }),
    validator('param', sourceTileIdParamSchema, validationHook),
    validator('json', rescuePublishBodySchema, validationHook),
    async (c) => {
      const { sourceTileId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const res = await rescuePublishTileAdmin(sql, {
          sourceTileId,
          actor: actorFromAdminSession(c.get('session')),
          body,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/tiles/:sourceTileId/rescue-split-publish',
    describeRoute({
      description:
        'Splits and rescues a held source tile into 2..20 child offers on a complete revision without mutating app.source_tiles (preserves W5 source_tiles_complete_freeze). Atomically publishes all child offers in a single publication_batch.',
      responses: {
        200: {
          description: 'Split child offers published live.',
          content: {
            'application/json': { schema: resolver(rescueSplitPublishResponseSchema) },
          },
        },
        400: errorResponse('Invalid sourceTileId or split lines payload.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Source tile or product not found.'),
        409: errorResponse(
          'Revision is not complete or store source is hidden/disabled/suspended.'
        ),
      },
    }),
    validator('param', sourceTileIdParamSchema, validationHook),
    validator('json', rescueSplitPublishBodySchema, validationHook),
    async (c) => {
      const { sourceTileId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const res = await rescueSplitPublishTileAdmin(sql, {
          sourceTileId,
          actor: actorFromAdminSession(c.get('session')),
          lines: body.lines,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  const serializeNonPromoFlag = (row: {
    id: string
    storeSourceId: string
    storeCode: string
    storeName: string
    campaignRevisionId: string
    campaignTitle: string
    pageId: string | null
    sourceTileId: string | null
    sourceCampaignRef: string
    shortCode: string | null
    permalink: string | null
    caption: string | null
    matchedSignals: string[]
    detectionSource: 'auto_zero_tiles' | 'admin_flag'
    spendUsd: number | null
    notes: string | null
    status: 'open' | 'acknowledged' | 'filter_updated'
    flaggedBy: string | null
    resolvedBy: string | null
    resolvedAt: Date | null
    createdAt: Date
  }) => ({
    id: row.id,
    storeSourceId: row.storeSourceId,
    storeCode: row.storeCode,
    storeName: row.storeName,
    campaignRevisionId: row.campaignRevisionId,
    campaignTitle: row.campaignTitle,
    pageId: row.pageId,
    sourceTileId: row.sourceTileId,
    sourceCampaignRef: row.sourceCampaignRef,
    shortCode: row.shortCode,
    permalink: row.permalink,
    caption: row.caption,
    matchedSignals: row.matchedSignals,
    detectionSource: row.detectionSource,
    spendUsd: row.spendUsd,
    notes: row.notes,
    status: row.status,
    flaggedBy: row.flaggedBy,
    resolvedBy: row.resolvedBy,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  })

  app.get(
    '/api/admin/non-promo-flags',
    describeRoute({
      description:
        'Lists non-promo OCR flags (auto zero-tile detections and manual admin flags) joined with store source and campaign revision metadata, plus global openCount.',
      responses: {
        200: {
          description: 'Non-promo OCR flags and open count.',
          content: {
            'application/json': { schema: resolver(adminNonPromoFlagsResponseSchema) },
          },
        },
        400: errorResponse('Invalid query parameters.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
      },
    }),
    validator('query', adminNonPromoFlagsQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      const res = await listAdminNonPromoFlags(sql, {
        status: query.status,
        storeCode: query.storeCode,
        limit: query.limit !== undefined ? Number(query.limit) : undefined,
      })
      return c.json({
        items: res.items.map(serializeNonPromoFlag),
        openCount: res.openCount,
      })
    }
  )

  app.post(
    '/api/admin/non-promo-flags',
    describeRoute({
      description:
        'Creates a manual admin non-promo OCR flag for a campaign revision (and optional page/tile), enriching metadata from manifest and summing cost_ledger spend (null when unavailable).',
      responses: {
        200: {
          description: 'Existing manual flag returned idempotently (created = false).',
          content: {
            'application/json': { schema: resolver(createNonPromoFlagResponseSchema) },
          },
        },
        201: {
          description: 'Non-promo OCR flag created.',
          content: {
            'application/json': { schema: resolver(createNonPromoFlagResponseSchema) },
          },
        },
        400: errorResponse('Invalid body or pageId/sourceTileId mismatch.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Campaign revision not found.'),
      },
    }),
    validator('json', createNonPromoFlagBodySchema, validationHook),
    async (c) => {
      const body = c.req.valid('json')
      try {
        const res = await createAdminNonPromoFlag(sql, {
          campaignRevisionId: body.campaignRevisionId,
          pageId: body.pageId,
          sourceTileId: body.sourceTileId,
          notes: body.notes,
          actor: actorFromAdminSession(c.get('session')),
        })
        return c.json(
          {
            ...serializeNonPromoFlag(res.flag),
            created: res.created,
          },
          res.created ? 201 : 200
        )
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.post(
    '/api/admin/non-promo-flags/:flagId/resolve',
    describeRoute({
      description:
        'Transitions an open non-promo OCR flag to acknowledged or filter_updated and records an audit event.',
      responses: {
        200: {
          description: 'Non-promo OCR flag resolved.',
          content: {
            'application/json': { schema: resolver(resolveNonPromoFlagResponseSchema) },
          },
        },
        400: errorResponse('Invalid flagId or body.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required) or cross-origin mutation.'),
        404: errorResponse('Non-promo OCR flag not found.'),
        409: errorResponse('Non-promo OCR flag is already resolved.'),
      },
    }),
    validator('param', flagIdParamSchema, validationHook),
    validator('json', resolveNonPromoFlagBodySchema, validationHook),
    async (c) => {
      const { flagId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const res = await resolveAdminNonPromoFlag(sql, {
          flagId,
          status: body.status,
          notes: body.notes,
          actor: actorFromAdminSession(c.get('session')),
        })
        return c.json(serializeNonPromoFlag(res))
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  app.get(
    '/api/admin/pipeline-health',
    describeRoute({
      description:
        'Returns per-store pipeline health diagnostics: active campaigns and live offers (WIB date), open non-promo flags, open review tasks, stuck capturing count, recent revisions (up to 5), latest discover/extract/reprocess runs with latest event and quarantine state, latest scheduled tick status (null until Slice 2a), and deterministic anomaly flags.',
      responses: {
        200: {
          description: 'Per-store pipeline health diagnostics summary.',
          content: {
            'application/json': { schema: resolver(adminPipelineHealthResponseSchema) },
          },
        },
        400: errorResponse('Invalid storeCode query parameter.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Forbidden (admin role required).'),
        404: errorResponse('Requested storeCode does not exist.'),
      },
    }),
    validator('query', adminPipelineHealthQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      try {
        const res = await getAdminPipelineHealth(sql, {
          storeCode: query.storeCode,
        })
        return c.json(res)
      } catch (error) {
        return mapAdminError(c, error)
      }
    }
  )

  return app
}
