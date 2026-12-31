import { QueryClient, infiniteQueryOptions, queryOptions, useMutation } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  FIXTURE_REGION_JKT_ID,
  buildFixtureMarketBenchmarkDetail,
  fixtureCategoryCounts,
  getCatalogFixture,
  type CatalogFixtureSet,
  type PublicCampaignDetailDto,
  type PublicCampaignsDto,
  type PublicHomeDto,
  type PublicMarketBenchmarkDetailDto,
  type PublicMarketBenchmarksDto,
  type PublicMetaDto,
  type PublicOfferDto,
  type PublicOffersDto,
  type PublicProductDetailDto,
} from '../fixtures'
import type { JabodetabekAreaCode } from './pasar-area'
import {
  ApiError,
  apiRequest,
  type JsonRequestBody,
  type JsonSuccessResponse,
  type QueryParams,
} from './api-client'
import { withPublicSnapshotFallback } from './pwa/with-snapshot-fallback'
import { readFixtureErrorSubMode, readFixtureFromLocation } from './fixture-mode'

export type {
  PublicCampaignDetailDto,
  PublicCampaignSummaryDto,
  PublicCampaignsDto,
  PublicHomeDto,
  PublicMarketBenchmarkCommodityDto,
  PublicMarketBenchmarkDetailDto,
  PublicMarketBenchmarkHistoryPointDto,
  PublicMarketBenchmarksDto,
  PublicMetaDto,
  PublicOfferDto,
  PublicOffersDto,
  PublicProductDetailDto,
  PublicProductMarketBenchmarkDto,
} from '../fixtures/catalog-fixtures'

export type OfferSort = NonNullable<QueryParams<'/api/v1/offers', 'get'>>['sort']
export type CampaignStatusFilter = NonNullable<QueryParams<'/api/v1/campaigns', 'get'>>['status']
export type PublicCampaignPageOffersDto = JsonSuccessResponse<
  '/api/v1/campaigns/{id}/pages/{pageNo}/offers',
  'get'
>
export type ReportOfferIssueBody = JsonRequestBody<'/api/v1/offers/{offerId}/report', 'post'>
export type ReportOfferIssueResponse = JsonSuccessResponse<
  '/api/v1/offers/{offerId}/report',
  'post'
>
export type OfferIssueReason = ReportOfferIssueBody['reason']

export function createWebQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: false,
      },
    },
  })
}

function maybeThrowNetworkFixtureError(): void {
  const fixture = readFixtureFromLocation()
  if (fixture === 'offline') {
    throw new ApiError({
      message: 'Simulated offline mode',
      status: 0,
      code: 'network_offline',
      isNetworkOffline: true,
    })
  }
  if (fixture === 'error') {
    const mode = readFixtureErrorSubMode()
    if (mode === '429') {
      throw new ApiError({
        message: 'Simulated rate limit',
        status: 429,
        code: 'rate_limited',
        retryAfterSeconds: 30,
      })
    }
    throw new ApiError({
      message: 'Simulated server error',
      status: 500,
      code: 'internal_error',
    })
  }
}

function resolveFixtureRegion(regionId?: string | null): string {
  return regionId ?? FIXTURE_REGION_JKT_ID
}

export function publicMetaQueryKey(asOf?: string) {
  return ['public', 'meta', { asOf: asOf ?? null }] as const
}

export function publicMetaQueryOptions(
  asOf?: string,
  options: { persistSnapshot?: boolean; asOfTo?: string } = {}
) {
  return queryOptions<PublicMetaDto>({
    queryKey: publicMetaQueryKey(asOf),
    // Always attempt the public read even while offline so a live-offline drop
    // does not pause the query and the snapshot fallback can answer (#1130, #1141).
    networkMode: 'always',
    queryFn: async ({ signal, queryKey }) =>
      withPublicSnapshotFallback(
        {
          slice: 'meta',
          asOf,
          asOfTo: options.asOfTo,
          queryKey,
          persistSnapshot: options.persistSnapshot,
        },
        async () => {
          maybeThrowNetworkFixtureError()
          const fixture = readFixtureFromLocation()
          if (fixture) {
            return getCatalogFixture(fixture).meta
          }
          return apiRequest({
            method: 'get',
            path: '/api/v1/meta',
            query: asOf ? { asOf } : undefined,
            signal,
          })
        }
      ),
  })
}

export const PROMO_WINDOW_DESCRIPTION_ID = 'date-no-window'

export interface PromoWindowState {
  promoRange: PublicMetaDto['promoRange']
  dateNoWindow: boolean
  /** Props for the date trigger: `title` + `aria-describedby` while the window is empty. */
  disabledTriggerProps: {
    title?: string
    'aria-describedby'?: string
  }
  /** sr-only message explaining the disabled date trigger, or null while a window exists. */
  noWindowMessage: string | null
}

/**
 * Derives the promo-window state shared by Home and Promos from the meta query:
 * the window bounds for the picker and the disabled-trigger description when
 * meta has loaded with an empty window.
 */
export function usePromoWindow(meta: PublicMetaDto | undefined): PromoWindowState {
  const { t } = useTranslation()
  const promoRange = meta?.promoRange ?? null
  const dateNoWindow = meta !== undefined && promoRange === null
  const noWindowMessage = dateNoWindow ? t('promos.dateNoWindow') : null
  return {
    promoRange,
    dateNoWindow,
    disabledTriggerProps: noWindowMessage
      ? { title: noWindowMessage, 'aria-describedby': PROMO_WINDOW_DESCRIPTION_ID }
      : {},
    noWindowMessage,
  }
}

export function publicHomeQueryKey(regionId?: string | null, asOf?: string, asOfTo?: string) {
  return [
    'public',
    'home',
    { regionId: regionId ?? null, asOf: asOf ?? null, asOfTo: asOfTo ?? null },
  ] as const
}

export function publicHomeQueryOptions(
  params: { regionId?: string | null; asOf?: string; asOfTo?: string } = {}
) {
  return queryOptions<PublicHomeDto>({
    queryKey: publicHomeQueryKey(params.regionId, params.asOf, params.asOfTo),
    networkMode: 'always',
    queryFn: async ({ signal, queryKey }) =>
      withPublicSnapshotFallback(
        {
          slice: 'home',
          regionId: params.regionId ?? null,
          asOf: params.asOf,
          asOfTo: params.asOfTo,
          queryKey,
        },
        async () => {
          maybeThrowNetworkFixtureError()
          const fixture = readFixtureFromLocation()
          if (fixture) {
            const set = getCatalogFixture(fixture)
            const key = resolveFixtureRegion(params.regionId)
            return set.homeByRegion[key] ?? Object.values(set.homeByRegion)[0]
          }
          return apiRequest({
            method: 'get',
            path: '/api/v1/home',
            query: {
              regionId: params.regionId ?? undefined,
              asOf: params.asOf,
              asOfTo: params.asOfTo,
            },
            signal,
          })
        }
      ),
  })
}

export interface OffersQueryParams {
  regionId?: string | null
  storeSourceId?: string
  /** Multi-store filter (comma-separated in the API); combined with storeSourceId. */
  storeSourceIds?: readonly string[]
  campaignId?: string
  productId?: string
  q?: string
  categorySlugs?: readonly string[]
  memberOnly?: boolean
  sort?: OfferSort
  asOf?: string
  /** Inclusive range end paired with `asOf` (#1140). */
  asOfTo?: string
  limit?: number
}

function normalizeCategorySlugs(slugs?: readonly string[]): string[] {
  if (!slugs || slugs.length === 0) return []
  return [...new Set(slugs.filter((slug) => slug.length > 0))].sort()
}

export function publicOffersQueryKey(params: OffersQueryParams = {}) {
  return [
    'public',
    'offers',
    {
      regionId: params.regionId ?? null,
      storeSourceId: params.storeSourceId ?? null,
      storeSourceIds: params.storeSourceIds ? [...params.storeSourceIds].sort().join(',') : null,
      campaignId: params.campaignId ?? null,
      productId: params.productId ?? null,
      q: params.q ?? null,
      category: normalizeCategorySlugs(params.categorySlugs).join(',') || null,
      memberOnly: params.memberOnly ?? false,
      sort: params.sort ?? 'ending_soon',
      asOf: params.asOf ?? null,
      asOfTo: params.asOfTo ?? null,
      // Callers request different page sizes (Home preview 4, Watchlist 5,
      // Shopping 10), so `limit` is part of the cache identity (#1165 A3).
      limit: params.limit ?? null,
    },
  ] as const
}

function filterFixtureOffers(items: PublicOfferDto[], params: OffersQueryParams): PublicOfferDto[] {
  let result = items
  const categorySlugs = normalizeCategorySlugs(params.categorySlugs)
  if (categorySlugs.length > 0) {
    const allowed = new Set(categorySlugs)
    result = result.filter(
      (o) => o.product.categorySlug !== null && allowed.has(o.product.categorySlug)
    )
  }
  if (params.storeSourceId) {
    result = result.filter((o) => o.storeSourceId === params.storeSourceId)
  }
  if (params.storeSourceIds && params.storeSourceIds.length > 0) {
    const allowed = new Set(params.storeSourceIds)
    result = result.filter((o) => allowed.has(o.storeSourceId))
  }
  if (params.campaignId) {
    result = result.filter((o) => o.campaignId === params.campaignId)
  }
  if (params.productId) {
    result = result.filter((o) => o.product.id === params.productId)
  }
  if (params.memberOnly) {
    result = result.filter((o) => o.memberRequired)
  }
  if (params.q && params.q.trim().length > 0) {
    const terms = params.q.trim().toLowerCase().split(/\s+/)
    result = result.filter((o) => {
      const hay =
        `${o.product.brand ?? ''} ${o.product.name} ${o.product.variant ?? ''} ${o.product.sizeLabel ?? ''}`.toLowerCase()
      return terms.every((t) => hay.includes(t))
    })
  }
  return result
}

/**
 * One unpaginated fixture page: region fallback, filtered items, the filtered
 * total (matching the live API for the same params), and first-page facets.
 */
function resolveFixtureOffersPage(
  set: CatalogFixtureSet,
  params: OffersQueryParams,
  opts: { includeCategoryCounts: boolean }
): PublicOffersDto {
  const key = resolveFixtureRegion(params.regionId)
  const base = set.offersByRegion[key] ?? Object.values(set.offersByRegion)[0]
  const filtered = filterFixtureOffers(base.items, params)
  const facetItems = filterFixtureOffers(base.items, {
    ...params,
    categorySlugs: undefined,
  })
  return {
    ...base,
    items: filtered,
    meta: { ...base.meta, totalVerifiedInScope: filtered.length },
    ...(opts.includeCategoryCounts ? { categoryCounts: fixtureCategoryCounts(facetItems) } : {}),
  }
}

/**
 * Whether an offers query is the default unfiltered Promos view that may use
 * the deliberate offline snapshot. Active filters, a date range, a custom sort
 * or a cursor page never serve snapshot tiles (#1130, #1141).
 */
export function isDefaultOffersSnapshotParams(params: OffersQueryParams = {}): boolean {
  const sort = params.sort ?? 'ending_soon'
  return (
    !params.storeSourceId &&
    (params.storeSourceIds === undefined || params.storeSourceIds.length === 0) &&
    !params.campaignId &&
    !params.productId &&
    (params.q === undefined || params.q.trim().length === 0) &&
    normalizeCategorySlugs(params.categorySlugs).length === 0 &&
    !params.memberOnly &&
    sort === 'ending_soon' &&
    params.asOf === undefined &&
    params.asOfTo === undefined &&
    params.limit === undefined
  )
}

export function publicOffersInfiniteQueryOptions(params: OffersQueryParams = {}) {
  return infiniteQueryOptions<
    PublicOffersDto,
    ApiError,
    { pages: PublicOffersDto[]; pageParams: (string | undefined)[] },
    ReturnType<typeof publicOffersQueryKey>,
    string | undefined
  >({
    queryKey: publicOffersQueryKey(params),
    networkMode: 'always',
    initialPageParam: undefined,
    getNextPageParam: (lastPage) =>
      lastPage.pageInfo.hasMore ? (lastPage.pageInfo.nextCursor ?? undefined) : undefined,
    queryFn: async ({ pageParam, signal, queryKey }) => {
      const run = async () => {
        maybeThrowNetworkFixtureError()
        const fixture = readFixtureFromLocation()
        if (fixture) {
          return resolveFixtureOffersPage(getCatalogFixture(fixture), params, {
            includeCategoryCounts: pageParam === undefined,
          })
        }
        return apiRequest({
          method: 'get',
          path: '/api/v1/offers',
          query: {
            regionId: params.regionId ?? undefined,
            storeSourceId: params.storeSourceId,
            storeSourceIds:
              params.storeSourceIds && params.storeSourceIds.length > 0
                ? params.storeSourceIds.join(',')
                : undefined,
            campaignId: params.campaignId,
            productId: params.productId,
            q: params.q,
            category: normalizeCategorySlugs(params.categorySlugs).join(',') || undefined,
            memberOnly: params.memberOnly ? 'true' : undefined,
            sort: params.sort,
            asOf: params.asOf,
            asOfTo: params.asOfTo,
            limit: params.limit ? String(params.limit) : undefined,
            cursor: pageParam,
          },
          signal,
        })
      }
      // Only the first page of the default unfiltered view may read/write the
      // snapshot; cursor pages and filtered views always use the live API.
      if (pageParam !== undefined || !isDefaultOffersSnapshotParams(params)) {
        return run()
      }
      return withPublicSnapshotFallback(
        {
          slice: 'offers',
          regionId: params.regionId ?? null,
          asOf: params.asOf,
          asOfTo: params.asOfTo,
          queryKey,
        },
        run
      )
    },
  })
}

export function publicOffersQueryOptions(params: OffersQueryParams & { cursor?: string } = {}) {
  return queryOptions<PublicOffersDto>({
    queryKey: [...publicOffersQueryKey(params), params.cursor ?? null] as const,
    networkMode: 'always',
    queryFn: async ({ signal }) => {
      maybeThrowNetworkFixtureError()
      const fixture = readFixtureFromLocation()
      if (fixture) {
        return resolveFixtureOffersPage(getCatalogFixture(fixture), params, {
          includeCategoryCounts: params.cursor === undefined,
        })
      }
      return apiRequest({
        method: 'get',
        path: '/api/v1/offers',
        query: {
          regionId: params.regionId ?? undefined,
          storeSourceId: params.storeSourceId,
          storeSourceIds:
            params.storeSourceIds && params.storeSourceIds.length > 0
              ? params.storeSourceIds.join(',')
              : undefined,
          campaignId: params.campaignId,
          productId: params.productId,
          q: params.q,
          category: normalizeCategorySlugs(params.categorySlugs).join(',') || undefined,
          memberOnly: params.memberOnly ? 'true' : undefined,
          sort: params.sort,
          asOf: params.asOf,
          asOfTo: params.asOfTo,
          limit: params.limit ? String(params.limit) : undefined,
          cursor: params.cursor,
        },
        signal,
      })
    },
  })
}

export interface CampaignsQueryParams {
  regionId?: string | null
  storeSourceId?: string
  status?: CampaignStatusFilter
  asOf?: string
}

export function publicCampaignsQueryKey(params: CampaignsQueryParams = {}) {
  return [
    'public',
    'campaigns',
    {
      regionId: params.regionId ?? null,
      storeSourceId: params.storeSourceId ?? null,
      status: params.status ?? 'all',
      asOf: params.asOf ?? null,
    },
  ] as const
}

export function publicCampaignsQueryOptions(params: CampaignsQueryParams = {}) {
  return queryOptions<PublicCampaignsDto>({
    queryKey: publicCampaignsQueryKey(params),
    queryFn: async ({ signal }) => {
      maybeThrowNetworkFixtureError()
      const fixture = readFixtureFromLocation()
      if (fixture) {
        const set = getCatalogFixture(fixture)
        const status = params.status ?? 'all'
        const items =
          status === 'all'
            ? set.campaigns.items
            : set.campaigns.items.filter((c) => c.status === status)
        return {
          ...set.campaigns,
          items,
        }
      }
      return apiRequest({
        method: 'get',
        path: '/api/v1/campaigns',
        query: {
          regionId: params.regionId ?? undefined,
          storeSourceId: params.storeSourceId,
          status: params.status ?? 'all',
          asOf: params.asOf,
        },
        signal,
      })
    },
  })
}

export function publicCampaignQueryKey(
  campaignId: string,
  regionId?: string | null,
  asOf?: string
) {
  return [
    'public',
    'campaign',
    campaignId,
    { regionId: regionId ?? null, asOf: asOf ?? null },
  ] as const
}

export function publicCampaignQueryOptions(
  campaignId: string,
  params: { regionId?: string | null; asOf?: string } = {}
) {
  return queryOptions<PublicCampaignDetailDto>({
    queryKey: publicCampaignQueryKey(campaignId, params.regionId, params.asOf),
    queryFn: async ({ signal }) => {
      maybeThrowNetworkFixtureError()
      const fixture = readFixtureFromLocation()
      if (fixture) {
        return getCatalogFixture(fixture).campaignDetail
      }
      return apiRequest({
        method: 'get',
        path: '/api/v1/campaigns/{id}',
        pathParams: { id: campaignId },
        query: {
          regionId: params.regionId ?? undefined,
          asOf: params.asOf,
        },
        signal,
      })
    },
  })
}

export function publicCampaignPageOffersQueryKey(
  campaignId: string,
  pageNo: number,
  regionId?: string | null,
  asOf?: string
) {
  return [
    'public',
    'campaign-page-offers',
    campaignId,
    pageNo,
    { regionId: regionId ?? null, asOf: asOf ?? null },
  ] as const
}

export function publicCampaignPageOffersQueryOptions(
  campaignId: string,
  pageNo: number,
  params: { regionId?: string | null; asOf?: string } = {}
) {
  return queryOptions<PublicCampaignPageOffersDto>({
    queryKey: publicCampaignPageOffersQueryKey(campaignId, pageNo, params.regionId, params.asOf),
    queryFn: async ({ signal }) => {
      maybeThrowNetworkFixtureError()
      const fixture = readFixtureFromLocation()
      if (fixture) {
        const detail = getCatalogFixture(fixture).campaignDetail
        const matchedPage = detail.pages.find((p) => p.pageNo === pageNo) ?? detail.pages[0] ?? null
        // Approximates the server's offer-to-page membership (server keys by source tile
        // page id via st.page_id): fixtures only carry evidence hashes, matched with or
        // without a bbox.
        const matchingOffers = detail.offers.filter((offer) =>
          matchedPage ? offer.evidence.some((e) => e.sha256Hex === matchedPage.sha256Hex) : false
        )
        return {
          campaignId: detail.campaign.campaignId,
          campaignRevisionId: detail.campaign.campaignRevisionId,
          pageId: matchedPage?.pageId ?? '',
          pageNo,
          offers: matchingOffers,
          meta: detail.meta,
        }
      }
      return apiRequest({
        method: 'get',
        path: '/api/v1/campaigns/{id}/pages/{pageNo}/offers',
        pathParams: { id: campaignId, pageNo: String(pageNo) },
        query: {
          regionId: params.regionId ?? undefined,
          asOf: params.asOf,
        },
        signal,
      })
    },
  })
}

export function publicProductQueryKey(
  productId: string,
  regionId?: string | null,
  asOf?: string,
  area?: JabodetabekAreaCode
) {
  return [
    'public',
    'product',
    productId,
    {
      regionId: regionId ?? null,
      asOf: asOf ?? null,
      ...(area && area !== 'dki-jakarta' ? { area } : {}),
    },
  ] as const
}

export function publicProductQueryOptions(
  productId: string,
  params: { regionId?: string | null; asOf?: string; area?: JabodetabekAreaCode } = {}
) {
  return queryOptions<PublicProductDetailDto>({
    queryKey: publicProductQueryKey(productId, params.regionId, params.asOf, params.area),
    queryFn: async ({ signal }) => {
      maybeThrowNetworkFixtureError()
      const fixture = readFixtureFromLocation()
      if (fixture) {
        const detail = getCatalogFixture(fixture).productDetail
        if (detail.marketBenchmark && params.area && params.area !== 'dki-jakarta') {
          return {
            ...detail,
            marketBenchmark: {
              ...detail.marketBenchmark,
              observedAreaCode:
                detail.marketBenchmark.sourceCode === 'info_pangan_jakarta'
                  ? 'dki-jakarta'
                  : params.area,
              isFallbackArea: detail.marketBenchmark.sourceCode === 'info_pangan_jakarta',
            },
          }
        }
        return detail
      }
      return apiRequest({
        method: 'get',
        path: '/api/v1/products/{id}',
        pathParams: { id: productId },
        query: {
          regionId: params.regionId ?? undefined,
          area: params.area,
          asOf: params.asOf,
        },
        signal,
      })
    },
  })
}

export function publicMarketBenchmarksQueryKey(
  params: { area?: JabodetabekAreaCode; asOf?: string } = {}
) {
  return [
    'public',
    'market-benchmarks',
    {
      area: params.area ?? 'dki-jakarta',
      asOf: params.asOf ?? null,
    },
  ] as const
}

export function publicMarketBenchmarksQueryOptions(
  params: { area?: JabodetabekAreaCode; asOf?: string } = {}
) {
  const area = params.area ?? 'dki-jakarta'
  return queryOptions<PublicMarketBenchmarksDto>({
    queryKey: publicMarketBenchmarksQueryKey({ area, asOf: params.asOf }),
    queryFn: async ({ signal }) => {
      maybeThrowNetworkFixtureError()
      const fixture = readFixtureFromLocation()
      if (fixture) {
        return getCatalogFixture(fixture).marketBenchmarksByArea[area]
      }
      return apiRequest({
        method: 'get',
        path: '/api/v1/market-benchmarks',
        query: {
          area,
          asOf: params.asOf,
        },
        signal,
      })
    },
  })
}

export type MarketBenchmarkHistoryDays = 7 | 30 | 90

export function publicMarketBenchmarkDetailQueryKey(params: {
  slug: string
  area?: JabodetabekAreaCode
  days?: MarketBenchmarkHistoryDays
  asOf?: string
}) {
  return [
    'public',
    'market-benchmark-detail',
    params.slug,
    {
      area: params.area ?? 'dki-jakarta',
      days: params.days ?? 30,
      asOf: params.asOf ?? null,
    },
  ] as const
}

export function publicMarketBenchmarkDetailQueryOptions(params: {
  slug: string
  area?: JabodetabekAreaCode
  days?: MarketBenchmarkHistoryDays
  asOf?: string
}) {
  const area = params.area ?? 'dki-jakarta'
  const days = params.days ?? 30
  return queryOptions<PublicMarketBenchmarkDetailDto>({
    queryKey: publicMarketBenchmarkDetailQueryKey({
      slug: params.slug,
      area,
      days,
      asOf: params.asOf,
    }),
    queryFn: async ({ signal }) => {
      maybeThrowNetworkFixtureError()
      const fixture = readFixtureFromLocation()
      if (fixture) {
        const detail = buildFixtureMarketBenchmarkDetail(
          getCatalogFixture(fixture).marketBenchmarksByArea,
          { slug: params.slug, area, days }
        )
        if (!detail) {
          throw new ApiError({
            message: 'Commodity not found',
            status: 404,
            code: 'not_found',
          })
        }
        return detail
      }
      return apiRequest({
        method: 'get',
        path: '/api/v1/market-benchmarks/{slug}',
        pathParams: { slug: params.slug },
        query: {
          area,
          days: String(days) as '7' | '30' | '90',
          asOf: params.asOf,
        },
        signal,
      })
    },
  })
}

export function useReportOfferIssueMutation() {
  return useMutation<
    ReportOfferIssueResponse,
    ApiError,
    { offerId: string; body: ReportOfferIssueBody }
  >({
    mutationFn: ({ offerId, body }) =>
      apiRequest({
        method: 'post',
        path: '/api/v1/offers/{offerId}/report',
        pathParams: { offerId },
        body,
      }),
  })
}
