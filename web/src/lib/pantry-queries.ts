import { keepPreviousData, queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ApiError,
  apiRequest,
  type JsonRequestBody,
  type JsonSuccessResponse,
  type QueryParams,
} from './api-client'
import { householdQueryKey } from './household-queries'

export type PantryListResponseDto = JsonSuccessResponse<'/account/household/pantry/items', 'get'>
export type PantryItemDto = PantryListResponseDto['items'][number]
export type PantrySummaryDto = PantryListResponseDto['summary']
export type PantryStorageLocation = PantryItemDto['storageLocation']
export type PantryExpiryState = PantryItemDto['expiryStatus']
export type PantryItemStatus = PantryItemDto['status']
export type PantryProductSummaryDto = NonNullable<PantryItemDto['product']>
export type PantryListQueryDto = NonNullable<QueryParams<'/account/household/pantry/items', 'get'>>
export type CreatePantryItemBodyDto = JsonRequestBody<'/account/household/pantry/items', 'post'>
export type CreatePantryItemResponseDto = JsonSuccessResponse<
  '/account/household/pantry/items',
  'post'
>
export type UpdatePantryItemBodyDto = JsonRequestBody<
  '/account/household/pantry/items/{itemId}',
  'patch'
>
export type UpdatePantryItemResponseDto = JsonSuccessResponse<
  '/account/household/pantry/items/{itemId}',
  'patch'
>
export type PantryCatalogSearchResponseDto = JsonSuccessResponse<
  '/account/household/pantry/catalog-search',
  'get'
>

export const PANTRY_STORAGE_LOCATIONS = ['fridge', 'freezer', 'pantry', 'other'] as const
export const PANTRY_UNIT_PRESETS = [
  'pcs',
  'bungkus',
  'botol',
  'kotak',
  'kg',
  'g',
  'L',
  'ml',
  'ikat',
] as const
export const MIN_ACTIVE_PANTRY_QUANTITY = 0.001
export const MAX_PANTRY_QUANTITY = 999_999
export const MAX_PANTRY_NAME_LENGTH = 160
export const MAX_PANTRY_UNIT_LENGTH = 40
export const MAX_PANTRY_NOTE_LENGTH = 300

export const pantryRootQueryKey = ['account', 'pantry'] as const

export interface PantryItemsFilters {
  status?: 'active' | 'consumed' | 'all'
  location?: PantryStorageLocation
  q?: string
}

export function pantryItemsQueryKey(filters: PantryItemsFilters = {}) {
  const status = filters.status ?? 'active'
  const location = filters.location ?? null
  const q = filters.q?.trim() ?? ''
  return ['account', 'pantry', 'items', { status, location, q }] as const
}

export function pantryCatalogSearchQueryKey(q: string, limit = 10) {
  return ['account', 'pantry', 'catalog-search', { q: q.trim(), limit }] as const
}

export function isPantryModuleDisabledError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403 && error.code === 'module_disabled'
}

export function pantryItemsQueryOptions(filters: PantryItemsFilters = {}) {
  const status = filters.status ?? 'active'
  const q = filters.q?.trim()
  const query: PantryListQueryDto = { status }
  if (filters.location) {
    query.location = filters.location
  }
  if (q) {
    query.q = q
  }
  return queryOptions<PantryListResponseDto>({
    queryKey: pantryItemsQueryKey({ status, location: filters.location, q }),
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      apiRequest({
        method: 'get',
        path: '/account/household/pantry/items',
        query,
        signal,
      }),
  })
}

export function pantryCatalogSearchQueryOptions(q: string, limit = 10) {
  const trimmed = q.trim()
  const clampedLimit = Math.min(15, Math.max(1, Math.trunc(limit)))
  return queryOptions<PantryCatalogSearchResponseDto>({
    queryKey: pantryCatalogSearchQueryKey(trimmed, clampedLimit),
    staleTime: 30_000,
    queryFn: async ({ signal }) =>
      apiRequest({
        method: 'get',
        path: '/account/household/pantry/catalog-search',
        query: {
          q: trimmed,
          limit: String(clampedLimit),
        },
        signal,
      }),
  })
}

export function useCreatePantryItem() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (body: CreatePantryItemBodyDto): Promise<CreatePantryItemResponseDto> =>
      apiRequest({
        method: 'post',
        path: '/account/household/pantry/items',
        body,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: pantryRootQueryKey }),
        queryClient.invalidateQueries({ queryKey: householdQueryKey }),
      ])
    },
  })
}

export function useUpdatePantryItem() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: {
      itemId: string
      body: UpdatePantryItemBodyDto
    }): Promise<UpdatePantryItemResponseDto> =>
      apiRequest({
        method: 'patch',
        path: '/account/household/pantry/items/{itemId}',
        pathParams: { itemId: input.itemId },
        body: input.body,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: pantryRootQueryKey }),
        queryClient.invalidateQueries({ queryKey: householdQueryKey }),
      ])
    },
  })
}

export function useDeletePantryItem() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: { itemId: string; expectedVersion?: number }): Promise<void> => {
      await apiRequest({
        method: 'delete',
        path: '/account/household/pantry/items/{itemId}',
        pathParams: { itemId: input.itemId },
        query:
          input.expectedVersion !== undefined
            ? { expectedVersion: String(input.expectedVersion) }
            : undefined,
      })
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: pantryRootQueryKey }),
        queryClient.invalidateQueries({ queryKey: householdQueryKey }),
      ])
    },
  })
}

export function useAddPantryItemToShoppingList() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: { listId: string; item: PantryItemDto }) => {
      const unitLabel = input.item.unitLabel ?? undefined
      if (input.item.productId) {
        return apiRequest({
          method: 'post',
          path: '/account/lists/{listId}/items',
          pathParams: { listId: input.listId },
          body: {
            kind: 'product',
            productId: input.item.productId,
            quantity: 1,
            unitLabel,
          },
        })
      }
      return apiRequest({
        method: 'post',
        path: '/account/lists/{listId}/items',
        pathParams: { listId: input.listId },
        body: {
          kind: 'custom',
          customLabel: input.item.name,
          quantity: 1,
          unitLabel,
        },
      })
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account', 'lists'] })
    },
  })
}
