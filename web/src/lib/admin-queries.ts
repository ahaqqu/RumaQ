import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ApiError,
  apiRequest,
  type JsonRequestBody,
  type JsonSuccessResponse,
  type QueryParams,
} from './api-client'

export type AdminReviewQueuesQuery = NonNullable<QueryParams<'/api/admin/review/queues', 'get'>>
export type AdminReviewQueue = NonNullable<AdminReviewQueuesQuery['queue']>
export type AdminQueueState = NonNullable<AdminReviewQueuesQuery['state']>

export type AdminReviewQueuesDto = JsonSuccessResponse<'/api/admin/review/queues', 'get'>
export type AdminQueueCountsDto = AdminReviewQueuesDto['counts']
export type AdminQueueTaskSummaryDto = AdminReviewQueuesDto['tasks'][number]
export type AdminReviewRevisionSummaryDto = AdminReviewQueuesDto['revisions'][number]
export type AdminTaskDetailDto = JsonSuccessResponse<'/api/admin/review/tasks/{taskId}', 'get'>
export type AdminPublicationPreviewDto = NonNullable<
  AdminTaskDetailDto['publicationBatch']
>['preview']
export type AdminImageCandidateDto = AdminTaskDetailDto['imageCandidates'][number]
export type AdminIdentityCandidateDto = AdminTaskDetailDto['identityCandidates'][number]
export type AdminAvailableCategoryDto = AdminTaskDetailDto['availableCategories'][number]
export type AdminCanonicalizationDto = NonNullable<AdminTaskDetailDto['canonicalization']>
export type AdminSuggestedSplitSkuDto = AdminCanonicalizationDto['suggestedSplitSkus'][number]

export type AdminCompactQueueDto = JsonSuccessResponse<
  '/api/admin/review/revisions/{revisionId}/compact-queue',
  'get'
>
export type AdminCompactReviewRowDto = AdminCompactQueueDto['cleanReady'][number]
export type AdminBatchApproveBody = JsonRequestBody<
  '/api/admin/review/revisions/{revisionId}/batch-approve',
  'post'
>
export type AdminBatchApproveResponse = JsonSuccessResponse<
  '/api/admin/review/revisions/{revisionId}/batch-approve',
  'post'
>

export type AdminExtractionDecisionBody = JsonRequestBody<
  '/api/admin/review/tasks/{taskId}/extraction-decision',
  'post'
>
export type AdminExtractionDecisionResponse = JsonSuccessResponse<
  '/api/admin/review/tasks/{taskId}/extraction-decision',
  'post'
>

export type AdminReopenTaskBody = JsonRequestBody<'/api/admin/review/tasks/{taskId}/reopen', 'post'>
export type AdminReopenTaskResponse = JsonSuccessResponse<
  '/api/admin/review/tasks/{taskId}/reopen',
  'post'
>

export type AdminIdentityDecisionBody = JsonRequestBody<
  '/api/admin/review/tasks/{taskId}/identity-decision',
  'post'
>
export type AdminIdentityDecisionResponse = JsonSuccessResponse<
  '/api/admin/review/tasks/{taskId}/identity-decision',
  'post'
>

export type AdminCategoryDecisionBody = JsonRequestBody<
  '/api/admin/review/tasks/{taskId}/category-decision',
  'post'
>
export type AdminCategoryDecisionResponse = JsonSuccessResponse<
  '/api/admin/review/tasks/{taskId}/category-decision',
  'post'
>

export type AdminManualImageUploadResponse = JsonSuccessResponse<
  '/api/admin/products/{productId}/image',
  'post'
>

export type AdminCompleteRevisionResponse = JsonSuccessResponse<
  '/api/admin/campaigns/revisions/{revisionId}/complete',
  'post'
>

export type AdminBulkAcceptRevisionBody = JsonRequestBody<
  '/api/admin/review/revisions/{revisionId}/bulk-accept',
  'post'
>
export type AdminBulkAcceptRevisionResponse = JsonSuccessResponse<
  '/api/admin/review/revisions/{revisionId}/bulk-accept',
  'post'
>

export type AdminDraftBatchBody = JsonRequestBody<'/api/admin/publication-batches', 'post'>
export type AdminDraftBatchResponse = JsonSuccessResponse<'/api/admin/publication-batches', 'post'>
export type AdminApproveBatchResponse = JsonSuccessResponse<
  '/api/admin/publication-batches/{batchId}/approve',
  'post'
>
export type AdminCommitBatchResponse = JsonSuccessResponse<
  '/api/admin/publication-batches/{batchId}/commit',
  'post'
>
export type AdminSourceVisibilityBody = JsonRequestBody<
  '/api/admin/sources/{storeSourceId}/visibility',
  'post'
>
export type AdminSourceVisibilityResponse = JsonSuccessResponse<
  '/api/admin/sources/{storeSourceId}/visibility',
  'post'
>
export type AdminReviewTimeBody = JsonRequestBody<'/api/admin/review/time', 'post'>
export type AdminReviewTimeResponse = JsonSuccessResponse<'/api/admin/review/time', 'post'>
export type AdminRevisionReportDto = JsonSuccessResponse<
  '/api/admin/campaigns/revisions/{revisionId}/report',
  'get'
>

export type AdminAutoPublishRevisionBody = JsonRequestBody<
  '/api/admin/review/revisions/{revisionId}/auto-publish',
  'post'
>
export type AdminAutoPublishRevisionResponse = JsonSuccessResponse<
  '/api/admin/review/revisions/{revisionId}/auto-publish',
  'post'
>

export type AdminLiveOffersQuery = NonNullable<QueryParams<'/api/admin/offers/live', 'get'>>
export type AdminLiveOffersResponse = JsonSuccessResponse<'/api/admin/offers/live', 'get'>
export type AdminLiveOfferRowDto = AdminLiveOffersResponse['items'][number]
export type AdminPatchLiveOfferBody = JsonRequestBody<'/api/admin/offers/{offerId}', 'patch'>
export type AdminPatchLiveOfferResponse = JsonSuccessResponse<
  '/api/admin/offers/{offerId}',
  'patch'
>
export type AdminHideLiveOfferBody = JsonRequestBody<'/api/admin/offers/{offerId}/hide', 'post'>
export type AdminHideLiveOfferResponse = JsonSuccessResponse<
  '/api/admin/offers/{offerId}/hide',
  'post'
>

export type AdminReportsQuery = NonNullable<QueryParams<'/api/admin/reports', 'get'>>
export type AdminReportStatusFilter = NonNullable<AdminReportsQuery['status']>
export type AdminReportsResponse = JsonSuccessResponse<'/api/admin/reports', 'get'>
export type AdminOfferIssueReportDto = AdminReportsResponse['items'][number]
export type AdminResolveReportBody = JsonRequestBody<
  '/api/admin/reports/{reportId}/resolve',
  'post'
>
export type AdminResolveReportResponse = JsonSuccessResponse<
  '/api/admin/reports/{reportId}/resolve',
  'post'
>

export const MAX_ADMIN_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024
export const ALLOWED_PRODUCT_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

export type ImageFileValidationResult =
  | { ok: true }
  | { ok: false; reason: 'invalid_type' | 'too_large' }

export function validateProductImageFile(file: File): ImageFileValidationResult {
  const mime = file.type.toLowerCase()
  const hasAllowedExtension = /\.(jpe?g|png|webp)$/i.test(file.name)
  if (mime ? !ALLOWED_PRODUCT_IMAGE_TYPES.has(mime) : !hasAllowedExtension) {
    return { ok: false, reason: 'invalid_type' }
  }
  if (file.size > MAX_ADMIN_PRODUCT_IMAGE_BYTES || file.size <= 0) {
    return { ok: false, reason: 'too_large' }
  }
  return { ok: true }
}

export function adminQueuesQueryKey(params: {
  queue?: AdminReviewQueue
  state?: AdminQueueState
  revisionId?: string
  limit?: number
}) {
  return [
    'admin',
    'queues',
    {
      queue: params.queue ?? null,
      state: params.state ?? 'open',
      revisionId: params.revisionId ?? null,
      limit: params.limit ?? null,
    },
  ] as const
}

export function adminQueuesQueryOptions(
  params: {
    queue?: AdminReviewQueue
    state?: AdminQueueState
    revisionId?: string
    limit?: number
  } = {}
) {
  return queryOptions<AdminReviewQueuesDto>({
    queryKey: adminQueuesQueryKey(params),
    queryFn: ({ signal }) =>
      apiRequest({
        method: 'get',
        path: '/api/admin/review/queues',
        query: {
          queue: params.queue,
          state: params.state ?? 'open',
          revisionId: params.revisionId,
          limit: params.limit !== undefined ? String(params.limit) : undefined,
        },
        signal,
      }),
  })
}

export function adminTaskDetailQueryKey(taskId: string) {
  return ['admin', 'task', taskId] as const
}

export function adminTaskDetailQueryOptions(taskId: string) {
  return queryOptions<AdminTaskDetailDto>({
    queryKey: adminTaskDetailQueryKey(taskId),
    queryFn: ({ signal }) =>
      apiRequest({
        method: 'get',
        path: '/api/admin/review/tasks/{taskId}',
        pathParams: { taskId },
        signal,
      }),
  })
}

export function adminRevisionReportQueryKey(revisionId: string) {
  return ['admin', 'report', revisionId] as const
}

export function adminRevisionReportQueryOptions(revisionId: string) {
  return queryOptions<AdminRevisionReportDto>({
    queryKey: adminRevisionReportQueryKey(revisionId),
    queryFn: ({ signal }) =>
      apiRequest({
        method: 'get',
        path: '/api/admin/campaigns/revisions/{revisionId}/report',
        pathParams: { revisionId },
        signal,
      }),
  })
}

export function adminCompactQueueQueryKey(revisionId: string, limit?: number) {
  return ['admin', 'compact-queue', { revisionId, limit: limit ?? null }] as const
}

export function adminCompactQueueQueryOptions(revisionId: string, params?: { limit?: number }) {
  return queryOptions<AdminCompactQueueDto>({
    queryKey: adminCompactQueueQueryKey(revisionId, params?.limit),
    queryFn: ({ signal }) =>
      apiRequest({
        method: 'get',
        path: '/api/admin/review/revisions/{revisionId}/compact-queue',
        pathParams: { revisionId },
        query: {
          limit: params?.limit !== undefined ? String(params.limit) : undefined,
        },
        signal,
      }),
  })
}

export interface AdminLiveOffersParams {
  q?: string
  storeSourceId?: string
  hasOpenReports?: boolean
  page?: number
  limit?: number
}

export function adminLiveOffersQueryKey(params: AdminLiveOffersParams = {}) {
  return [
    'admin',
    'live-offers',
    {
      q: params.q ?? '',
      storeSourceId: params.storeSourceId ?? null,
      hasOpenReports: params.hasOpenReports ?? false,
      page: params.page ?? 1,
      limit: params.limit ?? 25,
    },
  ] as const
}

export function adminLiveOffersQueryOptions(params: AdminLiveOffersParams = {}) {
  return queryOptions<AdminLiveOffersResponse>({
    queryKey: adminLiveOffersQueryKey(params),
    queryFn: ({ signal }) =>
      apiRequest({
        method: 'get',
        path: '/api/admin/offers/live',
        query: {
          q: params.q?.trim() ? params.q.trim() : undefined,
          storeSourceId: params.storeSourceId,
          hasOpenReports: params.hasOpenReports ? 'true' : undefined,
          page: params.page !== undefined ? String(params.page) : undefined,
          limit: params.limit !== undefined ? String(params.limit) : undefined,
        },
        signal,
      }),
  })
}

export interface AdminReportsParams {
  status?: AdminReportStatusFilter
  offerId?: string
  page?: number
  limit?: number
}

export function adminReportsQueryKey(params: AdminReportsParams = {}) {
  return [
    'admin',
    'reports',
    {
      status: params.status ?? 'open',
      offerId: params.offerId ?? null,
      page: params.page ?? 1,
      limit: params.limit ?? 25,
    },
  ] as const
}

export function adminReportsQueryOptions(params: AdminReportsParams = {}) {
  return queryOptions<AdminReportsResponse>({
    queryKey: adminReportsQueryKey(params),
    queryFn: ({ signal }) =>
      apiRequest({
        method: 'get',
        path: '/api/admin/reports',
        query: {
          status: params.status ?? 'open',
          offerId: params.offerId,
          page: params.page !== undefined ? String(params.page) : undefined,
          limit: params.limit !== undefined ? String(params.limit) : undefined,
        },
        signal,
      }),
  })
}

export async function uploadManualProductImage(input: {
  productId: string
  file: File
  imageKind: 'exact_packshot' | 'illustrative_placeholder'
  expectedVersion: number
  sourceBrand?: string
  attribution?: string
  sourceUrl?: string
  signal?: AbortSignal
}): Promise<AdminManualImageUploadResponse> {
  const form = new FormData()
  form.set('file', input.file)
  form.set('imageKind', input.imageKind)
  form.set('expectedVersion', String(input.expectedVersion))
  if (input.sourceBrand && input.sourceBrand.trim()) {
    form.set('sourceBrand', input.sourceBrand.trim())
  }
  if (input.attribution && input.attribution.trim()) {
    form.set('attribution', input.attribution.trim())
  }
  if (input.sourceUrl && input.sourceUrl.trim()) {
    form.set('sourceUrl', input.sourceUrl.trim())
  }

  let response: Response
  try {
    response = await fetch(`/api/admin/products/${encodeURIComponent(input.productId)}/image`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
      body: form,
      signal: input.signal,
    })
  } catch (error) {
    const offline =
      typeof navigator !== 'undefined' && navigator.onLine === false
        ? true
        : error instanceof TypeError
    throw new ApiError({
      message: error instanceof Error ? error.message : 'Network request failed',
      status: 0,
      code: offline ? 'network_offline' : 'network_error',
      isNetworkOffline: offline,
    })
  }

  if (!response.ok) {
    let code = `http_${response.status}`
    let message = response.statusText || `HTTP ${response.status}`
    try {
      const data = (await response.json()) as { error?: string; message?: string }
      if (typeof data.error === 'string' && data.error) code = data.error
      if (typeof data.message === 'string' && data.message) message = data.message
    } catch {
      // Non-JSON error body; keep status info.
    }
    throw new ApiError({ status: response.status, code, message })
  }

  return (await response.json()) as AdminManualImageUploadResponse
}

export function useAdminInvalidate() {
  const queryClient = useQueryClient()
  return async (opts?: { taskId?: string; revisionId?: string }) => {
    await queryClient.invalidateQueries({ queryKey: ['admin', 'queues'] })
    await queryClient.invalidateQueries({ queryKey: ['admin', 'compact-queue'] })
    if (opts?.taskId) {
      await queryClient.invalidateQueries({ queryKey: adminTaskDetailQueryKey(opts.taskId) })
    }
    if (opts?.revisionId) {
      await queryClient.invalidateQueries({
        queryKey: adminRevisionReportQueryKey(opts.revisionId),
      })
    }
  }
}

export function useExtractionDecisionMutation(taskId: string, revisionId?: string | null) {
  const invalidate = useAdminInvalidate()
  return useMutation<AdminExtractionDecisionResponse, ApiError, AdminExtractionDecisionBody>({
    mutationFn: (body) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/review/tasks/{taskId}/extraction-decision',
        pathParams: { taskId },
        body,
      }),
    onSuccess: async () => {
      await invalidate({ taskId, revisionId: revisionId ?? undefined })
    },
  })
}

export function useReopenTaskMutation(taskId: string, revisionId?: string | null) {
  const invalidate = useAdminInvalidate()
  return useMutation<AdminReopenTaskResponse, ApiError, AdminReopenTaskBody>({
    mutationFn: (body) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/review/tasks/{taskId}/reopen',
        pathParams: { taskId },
        body,
      }),
    onSuccess: async () => {
      await invalidate({ taskId, revisionId: revisionId ?? undefined })
    },
  })
}

export function useIdentityDecisionMutation(taskId: string, revisionId?: string | null) {
  const invalidate = useAdminInvalidate()
  return useMutation<AdminIdentityDecisionResponse, ApiError, AdminIdentityDecisionBody>({
    mutationFn: (body) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/review/tasks/{taskId}/identity-decision',
        pathParams: { taskId },
        body,
      }),
    onSuccess: async () => {
      await invalidate({ taskId, revisionId: revisionId ?? undefined })
    },
  })
}

export function useCategoryDecisionMutation(taskId: string, revisionId?: string | null) {
  const invalidate = useAdminInvalidate()
  return useMutation<AdminCategoryDecisionResponse, ApiError, AdminCategoryDecisionBody>({
    mutationFn: (body) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/review/tasks/{taskId}/category-decision',
        pathParams: { taskId },
        body,
      }),
    onSuccess: async () => {
      await invalidate({ taskId, revisionId: revisionId ?? undefined })
    },
  })
}

export function useManualProductImageMutation(taskId?: string | null) {
  const invalidate = useAdminInvalidate()
  return useMutation<
    AdminManualImageUploadResponse,
    ApiError,
    {
      productId: string
      file: File
      imageKind: 'exact_packshot' | 'illustrative_placeholder'
      expectedVersion: number
      sourceBrand?: string
    }
  >({
    mutationFn: (input) => uploadManualProductImage(input),
    onSuccess: async () => {
      await invalidate({ taskId: taskId ?? undefined })
    },
  })
}

export function useCompleteRevisionMutation(taskId?: string | null) {
  const invalidate = useAdminInvalidate()
  return useMutation<
    AdminCompleteRevisionResponse,
    ApiError,
    { revisionId: string; expectedVersion: number }
  >({
    mutationFn: ({ revisionId, expectedVersion }) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/campaigns/revisions/{revisionId}/complete',
        pathParams: { revisionId },
        body: { expectedVersion },
      }),
    onSuccess: async (_, vars) => {
      await invalidate({ taskId: taskId ?? undefined, revisionId: vars.revisionId })
    },
  })
}

export function useBulkAcceptRevisionMutation(revisionId: string | null | undefined) {
  const queryClient = useQueryClient()
  const invalidate = useAdminInvalidate()
  return useMutation<
    AdminBulkAcceptRevisionResponse,
    ApiError,
    AdminBulkAcceptRevisionBody | undefined
  >({
    mutationFn: (body) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/review/revisions/{revisionId}/bulk-accept',
        pathParams: { revisionId: revisionId ?? '' },
        body: body ?? {},
      }),
    onSuccess: async () => {
      await invalidate({ revisionId: revisionId ?? undefined })
      await queryClient.invalidateQueries({ queryKey: ['admin', 'task'] })
    },
  })
}

export function useBatchApproveSelectedMutation(revisionId: string | null | undefined) {
  const queryClient = useQueryClient()
  const invalidate = useAdminInvalidate()
  return useMutation<AdminBatchApproveResponse, ApiError, AdminBatchApproveBody>({
    mutationFn: (body) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/review/revisions/{revisionId}/batch-approve',
        pathParams: { revisionId: revisionId ?? '' },
        body,
      }),
    onSuccess: async () => {
      await invalidate({ revisionId: revisionId ?? undefined })
      await queryClient.invalidateQueries({ queryKey: ['admin', 'task'] })
    },
  })
}

export function useDraftPublicationBatchMutation(taskId?: string | null) {
  const invalidate = useAdminInvalidate()
  return useMutation<AdminDraftBatchResponse, ApiError, AdminDraftBatchBody>({
    mutationFn: (body) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/publication-batches',
        body,
      }),
    onSuccess: async (_, vars) => {
      await invalidate({ taskId: taskId ?? undefined, revisionId: vars.revisionId })
    },
  })
}

export function useApprovePublicationBatchMutation(taskId?: string | null) {
  const invalidate = useAdminInvalidate()
  return useMutation<
    AdminApproveBatchResponse,
    ApiError,
    { batchId: string; expectedVersion: number }
  >({
    mutationFn: ({ batchId, expectedVersion }) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/publication-batches/{batchId}/approve',
        pathParams: { batchId },
        body: { expectedVersion },
      }),
    onSuccess: async () => {
      await invalidate({ taskId: taskId ?? undefined })
    },
  })
}

export function useCommitPublicationBatchMutation(taskId?: string | null) {
  const invalidate = useAdminInvalidate()
  return useMutation<
    AdminCommitBatchResponse,
    ApiError,
    { batchId: string; expectedVersion: number; expectedManifestHashHex: string }
  >({
    mutationFn: ({ batchId, expectedVersion, expectedManifestHashHex }) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/publication-batches/{batchId}/commit',
        pathParams: { batchId },
        body: { expectedVersion, expectedManifestHashHex },
      }),
    onSuccess: async () => {
      await invalidate({ taskId: taskId ?? undefined })
    },
  })
}

export function useSourceVisibilityMutation() {
  const invalidate = useAdminInvalidate()
  return useMutation<
    AdminSourceVisibilityResponse,
    ApiError,
    { storeSourceId: string; publicVisibility: 'public' | 'hidden'; expectedVersion: number }
  >({
    mutationFn: ({ storeSourceId, publicVisibility, expectedVersion }) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/sources/{storeSourceId}/visibility',
        pathParams: { storeSourceId },
        body: { publicVisibility, expectedVersion },
      }),
    onSuccess: async () => {
      await invalidate()
    },
  })
}

export function useLogReviewTimeMutation() {
  const invalidate = useAdminInvalidate()
  return useMutation<AdminReviewTimeResponse, ApiError, AdminReviewTimeBody>({
    mutationFn: (body) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/review/time',
        body,
      }),
    onSuccess: async (_, vars) => {
      await invalidate({ revisionId: vars.revisionId })
    },
  })
}

export function useAutoPublishRevisionMutation() {
  return useMutation<
    AdminAutoPublishRevisionResponse,
    ApiError,
    { revisionId: string; maxTasks?: number }
  >({
    mutationFn: ({ revisionId, maxTasks }) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/review/revisions/{revisionId}/auto-publish',
        pathParams: { revisionId },
        body: maxTasks !== undefined ? { maxTasks } : {},
      }),
  })
}

export function usePatchLiveOfferMutation() {
  const queryClient = useQueryClient()
  return useMutation<
    AdminPatchLiveOfferResponse,
    ApiError,
    { offerId: string; body: AdminPatchLiveOfferBody }
  >({
    mutationFn: ({ offerId, body }) =>
      apiRequest({
        method: 'patch',
        path: '/api/admin/offers/{offerId}',
        pathParams: { offerId },
        body,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin', 'live-offers'] })
      await queryClient.invalidateQueries({ queryKey: ['admin', 'reports'] })
    },
  })
}

export function useHideLiveOfferMutation() {
  const queryClient = useQueryClient()
  return useMutation<AdminHideLiveOfferResponse, ApiError, { offerId: string; notes?: string }>({
    mutationFn: ({ offerId, notes }) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/offers/{offerId}/hide',
        pathParams: { offerId },
        body: notes?.trim() ? { notes: notes.trim() } : {},
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin', 'live-offers'] })
      await queryClient.invalidateQueries({ queryKey: ['admin', 'reports'] })
    },
  })
}

export function useResolveReportMutation() {
  const queryClient = useQueryClient()
  return useMutation<
    AdminResolveReportResponse,
    ApiError,
    { reportId: string; status: 'resolved' | 'dismissed' }
  >({
    mutationFn: ({ reportId, status }) =>
      apiRequest({
        method: 'post',
        path: '/api/admin/reports/{reportId}/resolve',
        pathParams: { reportId },
        body: { status },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin', 'reports'] })
      await queryClient.invalidateQueries({ queryKey: ['admin', 'live-offers'] })
    },
  })
}
