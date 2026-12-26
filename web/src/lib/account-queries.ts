import { queryOptions } from '@tanstack/react-query'
import { ApiError, apiRequest, type JsonRequestBody, type JsonSuccessResponse } from './api-client'
import { readFixtureErrorSubMode, readFixtureFromLocation } from './fixture-mode'
import { clearSignedInHint, hasSignedInHint } from './session-hint'

export type AccountMeDto = JsonSuccessResponse<'/account/me', 'get'>
export type AccountSettingsDto = JsonSuccessResponse<'/account/settings', 'get'>
export type AccountWatchlistsDto = JsonSuccessResponse<'/account/watchlists', 'get'>
export type AccountListsDto = JsonSuccessResponse<'/account/lists', 'get'>
export type ImportPreviewDto = JsonSuccessResponse<'/account/import/preview', 'post'>
export type ImportCommitDto = JsonSuccessResponse<'/account/import', 'post'>
export type PersonalExportDto = JsonSuccessResponse<'/account/export', 'get'>
export type GuestSnapshotDto = JsonRequestBody<'/account/import/preview', 'post'>
export type ImportCommitBodyDto = JsonRequestBody<'/account/import', 'post'>
export type PatchSettingsBodyDto = JsonRequestBody<'/account/settings', 'patch'>
export type AddWatchlistItemBodyDto = JsonRequestBody<'/account/watchlists/items', 'post'>
export type AddListItemBodyDto = JsonRequestBody<'/account/lists/{listId}/items', 'post'>
export type PatchListItemBodyDto = JsonRequestBody<
  '/account/lists/{listId}/items/{itemId}',
  'patch'
>

function maybeThrowFixtureAccountError(): void {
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

export const accountMeQueryKey = ['account', 'me'] as const

export function accountMeQueryOptions() {
  return queryOptions<AccountMeDto | null>({
    queryKey: accountMeQueryKey,
    queryFn: async ({ signal }) => {
      maybeThrowFixtureAccountError()
      if (readFixtureFromLocation()) {
        return null
      }
      // No hint means guest: skip GET /account/me (which would only answer 401).
      // The hint is a non-secret presence cookie/marker planted at sign-in and
      // re-planted server-side on private responses for legacy sessions
      // (#1048 B1, #1150). A stale hint still hits the server so the 401 path
      // below can clear it.
      if (!hasSignedInHint()) {
        return null
      }
      try {
        return await apiRequest({ method: 'get', path: '/account/me', signal })
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          clearSignedInHint()
          return null
        }
        throw error
      }
    },
  })
}

export const accountSettingsQueryKey = ['account', 'settings'] as const

export function accountSettingsQueryOptions() {
  return queryOptions<AccountSettingsDto>({
    queryKey: accountSettingsQueryKey,
    queryFn: async ({ signal }) => {
      maybeThrowFixtureAccountError()
      return apiRequest({ method: 'get', path: '/account/settings', signal })
    },
  })
}

export function accountWatchlistsQueryKey(regionId?: string | null) {
  return ['account', 'watchlists', { regionId: regionId ?? null }] as const
}

export function accountWatchlistsQueryOptions(regionId?: string | null) {
  return queryOptions<AccountWatchlistsDto>({
    queryKey: accountWatchlistsQueryKey(regionId),
    queryFn: async ({ signal }) => {
      maybeThrowFixtureAccountError()
      return apiRequest({
        method: 'get',
        path: '/account/watchlists',
        query: regionId ? { regionId } : undefined,
        signal,
      })
    },
  })
}

export function accountListsQueryKey(regionId?: string | null) {
  return ['account', 'lists', { regionId: regionId ?? null }] as const
}

export function accountListsQueryOptions(regionId?: string | null) {
  return queryOptions<AccountListsDto>({
    queryKey: accountListsQueryKey(regionId),
    queryFn: async ({ signal }) => {
      maybeThrowFixtureAccountError()
      return apiRequest({
        method: 'get',
        path: '/account/lists',
        query: regionId ? { regionId } : undefined,
        signal,
      })
    },
  })
}
