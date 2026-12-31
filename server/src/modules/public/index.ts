import { Hono } from 'hono'
import type { Context } from 'hono'
import { describeRoute, resolver, validator } from 'hono-openapi'
import * as v from 'valibot'
import {
  getPublicMarketBenchmarkBySlug,
  getPublicMarketBenchmarks,
  type MarketBenchmarkHistoryDays,
} from '../../core/market-benchmarks'
import {
  getPublicCampaignById,
  getPublicCampaignPageOffers,
  getPublicHome,
  getPublicMeta,
  getPublicProductById,
  InvalidCursorError,
  queryPublicCampaigns,
  queryPublicOffers,
  type PublicationSql,
} from '../../core/publication'
import {
  OfferIssueReportRateLimitedError,
  OfferNotFoundForReportError,
  OfferVersionInvalidForReportError,
  createPublicOfferIssueReport,
} from '../../core/reports'
import type { ReadinessReport } from '../../platform/db/migrate'
import { noStoreJson, tooManyRequests } from '../../platform/http'
import { noopLogger, type Logger } from '../../platform/log'
import { respondCachedJson } from './cache'
import { createReportPreFilter, type PublicEnv, type ReportPreFilter } from './report-rate-limit'
import type { SearchTermRecorder } from './search-terms'
import {
  badRequestErrorSchema,
  campaignDetailQuerySchema,
  campaignPageOffersQuerySchema,
  campaignPageParamsSchema,
  campaignsQuerySchema,
  homeQuerySchema,
  idPathParamSchema,
  marketBenchmarkDetailQuerySchema,
  marketBenchmarkSlugParamSchema,
  marketBenchmarksQuerySchema,
  metaQuerySchema,
  notFoundErrorSchema,
  offerIdParamSchema,
  offersQuerySchema,
  payloadTooLargeErrorSchema,
  productDetailQuerySchema,
  publicCampaignDetailResponseSchema,
  publicCampaignPageOffersResponseSchema,
  publicCampaignsResponseSchema,
  publicHomeResponseSchema,
  publicMarketBenchmarkDetailResponseSchema,
  publicMarketBenchmarksResponseSchema,
  publicMetaResponseSchema,
  publicOffersResponseSchema,
  publicProductDetailResponseSchema,
  reportOfferIssueBodySchema,
  reportOfferIssueResponseSchema,
  tooManyRequestsErrorSchema,
} from './schemas'

function formatIssuePath(
  path: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined
): string {
  if (!path || path.length === 0) return ''
  return path
    .map((segment) =>
      typeof segment === 'object' && segment !== null && 'key' in segment
        ? String(segment.key)
        : String(segment)
    )
    .filter(Boolean)
    .join('.')
}

function validationHook(
  result: {
    success: boolean
    error?: ReadonlyArray<{
      readonly message: string
      readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>
    }>
  },
  c: Context
): Response | undefined {
  if (result.success) return undefined
  const issues = (result.error ?? []).map((issue) => ({
    path: formatIssuePath(issue.path),
    message: issue.message,
  }))
  return noStoreJson(c, { error: 'bad_request', issues }, 400)
}

function badRequestResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: resolver(badRequestErrorSchema) } },
  }
}

function notFoundResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: resolver(notFoundErrorSchema) } },
  }
}

function payloadTooLargeResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: resolver(payloadTooLargeErrorSchema) } },
  }
}

function tooManyRequestsResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: resolver(tooManyRequestsErrorSchema) } },
  }
}

function requireSql(sql: PublicationSql | undefined): PublicationSql {
  if (sql === undefined) {
    throw new Error('publicRoutes invoked without database handle')
  }
  return sql
}

export interface AndroidAssetLinksConfig {
  readonly packageName: string
  readonly sha256CertFingerprints: readonly string[]
}

export function publicRoutes({
  ready,
  sql,
  publicEvidenceBaseUrl,
  log = noopLogger,
  androidAssetLinks,
  reportPreFilter,
  searchTerms,
}: {
  ready: () => Promise<ReadinessReport>
  sql?: PublicationSql
  publicEvidenceBaseUrl?: string
  log?: Logger
  androidAssetLinks?: AndroidAssetLinksConfig
  reportPreFilter?: ReportPreFilter
  searchTerms?: SearchTermRecorder
}): Hono<PublicEnv> {
  const app = new Hono<PublicEnv>()
  const reportLimiter = reportPreFilter ?? createReportPreFilter({ log })

  const fingerprints = androidAssetLinks
    ? Array.from(new Set(androidAssetLinks.sha256CertFingerprints))
    : []
  const assetLinksBody =
    androidAssetLinks !== undefined && fingerprints.length > 0
      ? JSON.stringify([
          {
            relation: ['delegate_permission/common.handle_all_urls'],
            target: {
              namespace: 'android_app',
              package_name: androidAssetLinks.packageName,
              sha256_cert_fingerprints: fingerprints,
            },
          },
        ])
      : null

  app.get('/.well-known/assetlinks.json', describeRoute({ hide: true }), (c) => {
    if (assetLinksBody === null) {
      return noStoreJson(c, { error: 'not_found' }, 404)
    }
    return new Response(assetLinksBody, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=300, s-maxage=300',
      },
    })
  })

  app.get(
    '/healthz',
    describeRoute({
      description: 'Liveness probe. The process answers without consulting any dependency.',
      responses: {
        200: {
          description: 'The process is alive.',
          content: {
            'application/json': {
              schema: resolver(v.object({ status: v.literal('ok') })),
            },
          },
        },
      },
    }),
    (c) => c.json({ status: 'ok' })
  )

  // R4a extends /readyz with the privilege-shape and migration-head assertions (design §4.5).
  app.get(
    '/readyz',
    describeRoute({
      description:
        "Readiness probe. Reports the database, the app role's privilege shape, and the migration heads; a database ahead of the artifact is healthy (a rollback), a database behind it is not.",
      responses: {
        200: {
          description: 'Every dependency the process needs is available.',
          content: {
            'application/json': {
              schema: resolver(
                v.object({
                  status: v.literal('ready'),
                  checks: v.object({
                    database: v.boolean(),
                    privileges: v.boolean(),
                    migrations: v.object({
                      artifactHead: v.nullable(v.string()),
                      databaseHead: v.nullable(v.string()),
                      ahead: v.boolean(),
                      behind: v.boolean(),
                    }),
                  }),
                })
              ),
            },
          },
        },
        503: {
          description: 'At least one dependency is unavailable.',
          content: {
            'application/json': {
              schema: resolver(
                v.object({
                  status: v.literal('unavailable'),
                  checks: v.object({
                    database: v.boolean(),
                    privileges: v.boolean(),
                    migrations: v.object({
                      artifactHead: v.nullable(v.string()),
                      databaseHead: v.nullable(v.string()),
                      ahead: v.boolean(),
                      behind: v.boolean(),
                    }),
                  }),
                })
              ),
            },
          },
        },
      },
    }),
    async (c) => {
      let report
      try {
        report = await ready()
      } catch {
        report = {
          ok: false,
          checks: {
            database: false,
            privileges: false,
            migrations: { artifactHead: null, databaseHead: null, ahead: false, behind: false },
          },
        }
      }
      return report.ok
        ? c.json({ status: 'ready', checks: report.checks })
        : noStoreJson(c, { status: 'unavailable', checks: report.checks }, 503)
    }
  )

  app.get(
    '/api/v1/meta',
    describeRoute({
      description:
        'Public catalog metadata: enabled public retailers, their regions, store sources, and real last-checked timestamps.',
      responses: {
        200: {
          description: 'Public retailer, region, and store source directory.',
          content: { 'application/json': { schema: resolver(publicMetaResponseSchema) } },
        },
        400: badRequestResponse('Invalid query parameters.'),
        429: tooManyRequestsResponse('Too many requests; retry after the Retry-After delay.'),
      },
    }),
    validator('query', metaQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      const envelope = await getPublicMeta(requireSql(sql), {
        asOf: query.asOf,
        publicEvidenceBaseUrl,
      })
      return respondCachedJson(c, envelope)
    }
  )

  app.get(
    '/api/v1/home',
    describeRoute({
      description:
        'Single-hop home feed for the selected region: verified offer count and validity window, the biggest-discount offers in the whole scope, ending-soon offers, newly approved offers (disjoint from the discount rail), and current campaigns. When `asOfTo` is also supplied (inclusive, on or after `asOf`), every section covers offers active on at least one day of the inclusive WIB window `asOf..asOfTo` (overlap).',
      responses: {
        200: {
          description: 'Home feed for the requested region and effective Jakarta date.',
          content: { 'application/json': { schema: resolver(publicHomeResponseSchema) } },
        },
        400: badRequestResponse('Invalid query parameters.'),
        429: tooManyRequestsResponse('Too many requests; retry after the Retry-After delay.'),
      },
    }),
    validator('query', homeQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      // Same cross-field range rules as the offers endpoint: `asOfTo` requires
      // `asOf` and must not precede it.
      if (query.asOfTo !== undefined) {
        if (query.asOf === undefined) {
          return noStoreJson(
            c,
            {
              error: 'bad_request',
              issues: [{ path: 'asOfTo', message: 'asOfTo requires asOf' }],
            },
            400
          )
        }
        if (query.asOfTo < query.asOf) {
          return noStoreJson(
            c,
            {
              error: 'bad_request',
              issues: [{ path: 'asOfTo', message: 'asOfTo must not be before asOf' }],
            },
            400
          )
        }
      }
      const envelope = await getPublicHome(requireSql(sql), {
        regionId: query.regionId,
        asOf: query.asOf,
        asOfTo: query.asOfTo,
        publicEvidenceBaseUrl,
      })
      return respondCachedJson(c, envelope)
    }
  )

  app.get(
    '/api/v1/offers',
    describeRoute({
      description:
        'Cursor-paginated current verified offers with grouped shelf/member prices, conditions, and public brochure evidence. `asOf` selects offers active on that WIB calendar date; when `asOfTo` is also supplied (inclusive, on or after `asOf`), offers active on at least one day of the inclusive WIB window `asOf..asOfTo` are returned (overlap), with `meta.asOf` set to the range start. Optional `category` is a comma-separated list of taxonomy slugs; offers in any listed category are returned and uncategorised offers are excluded. Optional `storeSourceIds` is a comma-separated list of store source UUIDs; offers from any listed store are returned (a single `storeSourceId` combines with the list). First-page responses include `categoryCounts`, the non-empty category slug counts for the other active filters without the category filter.',
      responses: {
        200: {
          description: 'Paginated current offers matching the filter criteria.',
          content: { 'application/json': { schema: resolver(publicOffersResponseSchema) } },
        },
        400: badRequestResponse('Invalid query parameters or cursor.'),
        429: tooManyRequestsResponse('Too many searches; retry after the Retry-After delay.'),
      },
    }),
    validator('query', offersQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      // Cross-field range validation lives in the handler (not a piped object
      // schema) so hono-openapi keeps emitting the plain query object schema
      // (#1140): `asOfTo` requires `asOf`, and a reversed pair is a 400.
      if (query.asOfTo !== undefined) {
        if (query.asOf === undefined) {
          return noStoreJson(
            c,
            {
              error: 'bad_request',
              issues: [{ path: 'asOfTo', message: 'asOfTo requires asOf' }],
            },
            400
          )
        }
        if (query.asOfTo < query.asOf) {
          return noStoreJson(
            c,
            {
              error: 'bad_request',
              issues: [{ path: 'asOfTo', message: 'asOfTo must not be before asOf' }],
            },
            400
          )
        }
      }
      try {
        const db = requireSql(sql)
        const envelope = await queryPublicOffers(db, {
          regionId: query.regionId,
          storeSourceId: query.storeSourceId,
          storeSourceIds: query.storeSourceIds?.split(','),
          campaignId: query.campaignId,
          productId: query.productId,
          q: query.q,
          category: query.category,
          memberOnly: query.memberOnly === 'true',
          sort: query.sort,
          asOf: query.asOf,
          // Equal bounds collapse to the single-date path in the repository.
          asOfRange:
            query.asOf !== undefined && query.asOfTo !== undefined
              ? { from: query.asOf, to: query.asOfTo }
              : undefined,
          limit: query.limit !== undefined ? Number(query.limit) : undefined,
          cursor: query.cursor,
          publicEvidenceBaseUrl,
        })
        const response = respondCachedJson(c, envelope)
        // W5 §3.2: record only a real 200 to a GET — never 304, HEAD, 400,
        // 404 or 429. The recorder buffers in memory and never waits on the
        // response path.
        if (query.q !== undefined && c.req.method === 'GET' && response.status === 200) {
          searchTerms?.record(query.q, envelope.data.meta.totalVerifiedInScope)
        }
        return response
      } catch (error) {
        if (error instanceof InvalidCursorError) {
          return noStoreJson(c, { error: 'invalid_cursor' }, 400)
        }
        throw error
      }
    }
  )

  app.get(
    '/api/v1/campaigns',
    describeRoute({
      description:
        'Cursor-paginated public campaigns classified as current, upcoming, or ended as of the Jakarta date. Brochures whose product list is permanently empty (no non-withdrawn published offer: never published, or every pointer withdrawn) are excluded, so expired brochures stay readable while empty ones are never listed. verifiedOfferCount counts as-of valid offers for current campaigns and every non-withdrawn published offer for non-current campaigns.',
      responses: {
        200: {
          description: 'Paginated public campaign summaries.',
          content: { 'application/json': { schema: resolver(publicCampaignsResponseSchema) } },
        },
        400: badRequestResponse('Invalid query parameters or cursor.'),
        429: tooManyRequestsResponse('Too many requests; retry after the Retry-After delay.'),
      },
    }),
    validator('query', campaignsQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      try {
        const envelope = await queryPublicCampaigns(requireSql(sql), {
          regionId: query.regionId,
          storeSourceId: query.storeSourceId,
          status: query.status,
          asOf: query.asOf,
          limit: query.limit !== undefined ? Number(query.limit) : undefined,
          cursor: query.cursor,
          publicEvidenceBaseUrl,
        })
        return respondCachedJson(c, envelope)
      } catch (error) {
        if (error instanceof InvalidCursorError) {
          return noStoreJson(c, { error: 'invalid_cursor' }, 400)
        }
        throw error
      }
    }
  )

  app.get(
    '/api/v1/campaigns/:id',
    describeRoute({
      description:
        'Public campaign detail with brochure page evidence and its published offers. Offers stay visible for upcoming and ended campaigns and skip withdrawn offers; a brochure whose product list is permanently empty (no non-withdrawn published offer) returns 404 like an unknown source. pageOfferCount is the distinct union of offers whose source tile belongs to a public brochure page, under the same region/validity filters as the per-page offer endpoints. Returns 404 for unknown, incomplete, or hidden sources.',
      responses: {
        200: {
          description: 'Campaign detail.',
          content: { 'application/json': { schema: resolver(publicCampaignDetailResponseSchema) } },
        },
        400: badRequestResponse('Invalid path or query parameters.'),
        404: notFoundResponse('Campaign not found or not publicly visible.'),
        429: tooManyRequestsResponse('Too many requests; retry after the Retry-After delay.'),
      },
    }),
    validator('param', idPathParamSchema, validationHook),
    validator('query', campaignDetailQuerySchema, validationHook),
    async (c) => {
      const params = c.req.valid('param')
      const query = c.req.valid('query')
      try {
        const envelope = await getPublicCampaignById(requireSql(sql), {
          campaignId: params.id,
          regionId: query.regionId,
          asOf: query.asOf,
          limit: query.limit !== undefined ? Number(query.limit) : undefined,
          cursor: query.cursor,
          publicEvidenceBaseUrl,
        })
        if (envelope === null) {
          return noStoreJson(c, { error: 'not_found' }, 404)
        }
        return respondCachedJson(c, envelope)
      } catch (error) {
        if (error instanceof InvalidCursorError) {
          return noStoreJson(c, { error: 'invalid_cursor' }, 400)
        }
        throw error
      }
    }
  )

  app.get(
    '/api/v1/campaigns/:id/pages/:pageNo/offers',
    describeRoute({
      description:
        'Returns ALL live published offers for a single brochure page of a public campaign, including evidence[].bbox for interactive brochure hotspots (no pagination cap). Published offers remain available for upcoming and ended campaigns; withdrawn offers are excluded. Returns 404 for unknown, incomplete, or hidden campaigns or missing page numbers.',
      responses: {
        200: {
          description: 'All live published offers on the requested brochure page.',
          content: {
            'application/json': { schema: resolver(publicCampaignPageOffersResponseSchema) },
          },
        },
        400: badRequestResponse('Invalid path or query parameters.'),
        404: notFoundResponse('Campaign or brochure page not found.'),
        429: tooManyRequestsResponse('Too many requests; retry after the Retry-After delay.'),
      },
    }),
    validator('param', campaignPageParamsSchema, validationHook),
    validator('query', campaignPageOffersQuerySchema, validationHook),
    async (c) => {
      const params = c.req.valid('param')
      const query = c.req.valid('query')
      const envelope = await getPublicCampaignPageOffers(requireSql(sql), {
        campaignId: params.id,
        pageNo: Number(params.pageNo),
        regionId: query.regionId,
        asOf: query.asOf,
        publicEvidenceBaseUrl,
      })
      if (envelope === null) {
        return noStoreJson(c, { error: 'not_found' }, 404)
      }
      return respondCachedJson(c, envelope)
    }
  )

  app.get(
    '/api/v1/market-benchmarks',
    describeRoute({
      description:
        'Jabodetabek official pasar price benchmarks (PIHPS Bank Indonesia & Info Pangan Jakarta), including 7-day medians, wholesale leading indicators, regulatory HET/HAP ceilings, and explicit Acuan DKI Jakarta fallback metadata for Bodetabek cities.',
      responses: {
        200: {
          description:
            'Market benchmarks for the requested Jabodetabek area and effective Jakarta date.',
          content: {
            'application/json': { schema: resolver(publicMarketBenchmarksResponseSchema) },
          },
        },
        400: badRequestResponse('Invalid query parameters.'),
        429: tooManyRequestsResponse('Too many requests; retry after the Retry-After delay.'),
      },
    }),
    validator('query', marketBenchmarksQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      const envelope = await getPublicMarketBenchmarks(requireSql(sql), {
        area: query.area,
        asOf: query.asOf,
      })
      return respondCachedJson(c, envelope)
    }
  )

  app.get(
    '/api/v1/market-benchmarks/:slug',
    describeRoute({
      description:
        'Single Jabodetabek pasar commodity benchmark with daily retail and wholesale pasar induk price history over 7, 30, or 90 days.',
      responses: {
        200: {
          description: 'Commodity benchmark detail and price history.',
          content: {
            'application/json': { schema: resolver(publicMarketBenchmarkDetailResponseSchema) },
          },
        },
        400: badRequestResponse('Invalid path or query parameters.'),
        404: notFoundResponse('Commodity slug not found.'),
        429: tooManyRequestsResponse('Too many requests; retry after the Retry-After delay.'),
      },
    }),
    validator('param', marketBenchmarkSlugParamSchema, validationHook),
    validator('query', marketBenchmarkDetailQuerySchema, validationHook),
    async (c) => {
      const params = c.req.valid('param')
      const query = c.req.valid('query')
      const days =
        query.days !== undefined ? (Number(query.days) as MarketBenchmarkHistoryDays) : undefined
      const envelope = await getPublicMarketBenchmarkBySlug(requireSql(sql), {
        slug: params.slug,
        area: query.area,
        days,
        asOf: query.asOf,
      })
      if (envelope === null) {
        return noStoreJson(c, { error: 'not_found' }, 404)
      }
      return respondCachedJson(c, envelope)
    }
  )

  app.get(
    '/api/v1/products/:id',
    describeRoute({
      description:
        'Public canonical product detail with all current offers across overlapping campaigns, expired/withdrawn direct-link status, and optional unit-scaled pasar market benchmark.',
      responses: {
        200: {
          description: 'Product detail.',
          content: { 'application/json': { schema: resolver(publicProductDetailResponseSchema) } },
        },
        400: badRequestResponse('Invalid path or query parameters.'),
        404: notFoundResponse('Product not found or never published on a public source.'),
        429: tooManyRequestsResponse('Too many requests; retry after the Retry-After delay.'),
      },
    }),
    validator('param', idPathParamSchema, validationHook),
    validator('query', productDetailQuerySchema, validationHook),
    async (c) => {
      const params = c.req.valid('param')
      const query = c.req.valid('query')
      const envelope = await getPublicProductById(requireSql(sql), {
        productId: params.id,
        regionId: query.regionId,
        area: query.area,
        asOf: query.asOf,
        publicEvidenceBaseUrl,
      })
      if (envelope === null) {
        return noStoreJson(c, { error: 'not_found' }, 404)
      }
      return respondCachedJson(c, envelope)
    }
  )

  app.post(
    '/api/v1/offers/:offerId/report',
    describeRoute({
      description:
        'Public endpoint to report an issue with a published offer (wrong price, name, image, category, expired/unavailable, wrong condition, or other). Hashes the trusted client key with SHA-256; duplicate and per-client limits are enforced atomically in PostgreSQL. Every 429 carries Retry-After.',
      responses: {
        201: {
          description: 'Offer issue report recorded.',
          content: {
            'application/json': { schema: resolver(reportOfferIssueResponseSchema) },
          },
        },
        400: badRequestResponse(
          'Invalid offerId, offerVersionId, or request body; or the client address could not be determined.'
        ),
        404: notFoundResponse('Offer not found.'),
        413: payloadTooLargeResponse('Request body exceeds the JSON size limit.'),
        429: tooManyRequestsResponse(
          'Duplicate open report or client rate limit exceeded; retry after the Retry-After delay.'
        ),
      },
    }),
    reportLimiter.middleware,
    validator('param', offerIdParamSchema, validationHook),
    validator('json', reportOfferIssueBodySchema, validationHook),
    async (c) => {
      const { offerId } = c.req.valid('param')
      const body = c.req.valid('json')
      const clientKey = c.get('clientKey')
      try {
        const report = await createPublicOfferIssueReport(requireSql(sql), {
          offerId,
          offerVersionId: body.offerVersionId ?? null,
          reason: body.reason,
          notes: body.notes ?? null,
          clientKey,
        })
        return noStoreJson(
          c,
          {
            reportId: report.id,
            offerId: report.offerId,
            status: 'open' as const,
            createdAt: report.createdAt.toISOString(),
          },
          201
        )
      } catch (error) {
        if (error instanceof OfferNotFoundForReportError) {
          return noStoreJson(c, { error: 'not_found' }, 404)
        }
        if (error instanceof OfferVersionInvalidForReportError) {
          return noStoreJson(c, { error: 'bad_request', message: error.message }, 400)
        }
        if (error instanceof OfferIssueReportRateLimitedError) {
          return tooManyRequests(c, {
            message: error.message,
            retryAfterSeconds: error.retryAfterSeconds,
          })
        }
        throw error
      }
    }
  )

  return app
}

export {
  createPublicRateLimits,
  type PublicRateLimits,
  type PublicRateLimitsOptions,
} from './rate-limits'
export {
  createSearchTermRecorder,
  type SearchTermRecorder,
  type SearchTermRecorderOptions,
} from './search-terms'
export {
  PUBLIC_PAGE_RATE_LIMIT,
  PUBLIC_RATE_LIMIT_MAX_KEYS,
  PUBLIC_READ_RATE_LIMIT,
  PUBLIC_REPORT_RATE_LIMIT,
  PUBLIC_SEARCH_RATE_LIMIT,
  classifyPublicRateLimitRequest,
  isPublicRateLimitSkippedPath,
} from './rate-policy'
