import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { apiRequest, type JsonRequestBody, type JsonSuccessResponse } from './api-client'

export type HouseholdOverviewDto = JsonSuccessResponse<'/account/household', 'get'>
export type HouseholdDto = HouseholdOverviewDto['household']
export type HouseholdRole = HouseholdDto['role']
export type HouseholdModuleDto = HouseholdOverviewDto['modules'][number]
export type HouseholdModuleKey = HouseholdModuleDto['moduleKey']
export type PatchHouseholdModuleBodyDto = JsonRequestBody<
  '/account/household/modules/{moduleKey}',
  'patch'
>
export type PatchHouseholdModuleResponseDto = JsonSuccessResponse<
  '/account/household/modules/{moduleKey}',
  'patch'
>
export type HouseholdModuleExportDto = JsonSuccessResponse<
  '/account/household/modules/{moduleKey}/export',
  'get'
>
export type PurgeHouseholdModuleBodyDto = JsonRequestBody<
  '/account/household/modules/{moduleKey}/purge',
  'post'
>
export type PurgeHouseholdModuleResponseDto = JsonSuccessResponse<
  '/account/household/modules/{moduleKey}/purge',
  'post'
>

export const householdQueryKey = ['account', 'household'] as const

export function householdModuleDataQueryKey(moduleKey: string) {
  return ['account', moduleKey] as const
}

export function canManageHouseholdModules(role: HouseholdRole): boolean {
  return role === 'owner' || role === 'admin'
}

export function buildHouseholdExportFilename(moduleKey: string, exportedAt?: string): string {
  const datePart =
    exportedAt && /^\d{4}-\d{2}-\d{2}/.test(exportedAt)
      ? exportedAt.slice(0, 10)
      : new Date().toISOString().slice(0, 10)
  return `rumaq-${moduleKey}-export-${datePart}.json`
}

export function householdQueryOptions() {
  return queryOptions<HouseholdOverviewDto>({
    queryKey: householdQueryKey,
    staleTime: 30_000,
    queryFn: async ({ signal }) =>
      apiRequest({ method: 'get', path: '/account/household', signal }),
  })
}

export function useToggleHouseholdModule() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: {
      moduleKey: HouseholdModuleKey
      enabled: boolean
      expectedVersion?: number
    }): Promise<PatchHouseholdModuleResponseDto> =>
      apiRequest({
        method: 'patch',
        path: '/account/household/modules/{moduleKey}',
        pathParams: { moduleKey: input.moduleKey },
        body: {
          enabled: input.enabled,
          expectedVersion: input.expectedVersion,
        },
      }),
    onSuccess: async (data, variables) => {
      if (!variables.enabled || !data.module.enabled) {
        queryClient.removeQueries({ queryKey: householdModuleDataQueryKey(variables.moduleKey) })
      }
      await queryClient.invalidateQueries({ queryKey: householdQueryKey })
    },
  })
}

export function useExportHouseholdModule() {
  return useMutation({
    mutationFn: async (
      moduleKey: HouseholdModuleKey
    ): Promise<{ moduleKey: HouseholdModuleKey; payload: HouseholdModuleExportDto }> => {
      const payload = await apiRequest({
        method: 'get',
        path: '/account/household/modules/{moduleKey}/export',
        pathParams: { moduleKey },
      })
      return { moduleKey, payload }
    },
  })
}

export function usePurgeHouseholdModule() {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (input: {
      moduleKey: HouseholdModuleKey
      confirmModuleKey: string
      confirmText: string
      disableAfterPurge: boolean
    }): Promise<PurgeHouseholdModuleResponseDto> =>
      apiRequest({
        method: 'post',
        path: '/account/household/modules/{moduleKey}/purge',
        pathParams: { moduleKey: input.moduleKey },
        body: {
          confirmModuleKey: input.confirmModuleKey,
          confirmText: input.confirmText,
          disableAfterPurge: input.disableAfterPurge,
        },
      }),
    onSuccess: async (_data, variables) => {
      queryClient.removeQueries({ queryKey: householdModuleDataQueryKey(variables.moduleKey) })
      await queryClient.invalidateQueries({ queryKey: householdQueryKey })
    },
  })
}
