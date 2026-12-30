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

/**
 * True when the account has a saved settings row. `GET /account/settings`
 * returns a `{ version: 0, updatedAt: null }` placeholder when none exists yet;
 * that placeholder must not overwrite guest preferences or drive the profile
 * controls as if it were a real saved choice.
 */
export function isSavedAccountSettings(
  settings: Pick<AccountSettingsDto, 'version' | 'updatedAt'>
): boolean {
  return settings.version > 0 && settings.updatedAt !== null
}

export function accountSettingsQueryOptions() {
  return queryOptions<AccountSettingsDto>({
    queryKey: accountSettingsQueryKey,
    queryFn: async ({ signal }) => {
      maybeThrowFixtureAccountError()
      return apiRequest({ method: 'get', path: '/account/settings', signal })
    },
  })
}

export interface AccountWatchlistsQueryParams {
  regionId?: string | null
  asOf?: string
}

/** Normalizes an optional `asOf` so absent, empty and undefined dates share one key. */
function normalizeAccountAsOf(asOf?: string): string | null {
  const trimmed = asOf?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : null
}

export function accountWatchlistsQueryKey(params: AccountWatchlistsQueryParams = {}) {
  return [
    'account',
    'watchlists',
    { regionId: params.regionId ?? null, asOf: normalizeAccountAsOf(params.asOf) },
  ] as const
}

export function accountWatchlistsQueryOptions(params: AccountWatchlistsQueryParams = {}) {
  const regionId = params.regionId ?? null
  const asOf = normalizeAccountAsOf(params.asOf)
  const query: { regionId?: string; asOf?: string } = {}
  if (regionId) {
    query.regionId = regionId
  }
  if (asOf) {
    query.asOf = asOf
  }
  return queryOptions<AccountWatchlistsDto>({
    queryKey: accountWatchlistsQueryKey({ regionId, asOf: asOf ?? undefined }),
    queryFn: async ({ signal }) => {
      maybeThrowFixtureAccountError()
      return apiRequest({
        method: 'get',
        path: '/account/watchlists',
        query: Object.keys(query).length > 0 ? query : undefined,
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
