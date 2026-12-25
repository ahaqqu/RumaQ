import type { HouseholdMemberRole, ShippedHouseholdModuleKey } from '../../domain'

export class HouseholdModuleNotFoundError extends Error {
  readonly name = 'HouseholdModuleNotFoundError'
  readonly moduleKey: string
  constructor(moduleKey: string) {
    super(`Unknown or unregistered household module: ${moduleKey}`)
    this.moduleKey = moduleKey
  }
}

export class HouseholdModuleDisabledError extends Error {
  readonly name = 'HouseholdModuleDisabledError'
  readonly moduleKey: ShippedHouseholdModuleKey
  constructor(moduleKey: ShippedHouseholdModuleKey) {
    super(`Household module is disabled: ${moduleKey}`)
    this.moduleKey = moduleKey
  }
}

export class HouseholdForbiddenRoleError extends Error {
  readonly name = 'HouseholdForbiddenRoleError'
  constructor(message = 'Only household owners or admins can perform this action') {
    super(message)
  }
}

export class HouseholdVersionConflictError extends Error {
  readonly name = 'HouseholdVersionConflictError'
  constructor(message = 'Household module version mismatch') {
    super(message)
  }
}

export class HouseholdPurgeConfirmationError extends Error {
  readonly name = 'HouseholdPurgeConfirmationError'
  constructor(message = 'Purge confirmation does not match the target module') {
    super(message)
  }
}

export interface HouseholdSummaryDto {
  id: string
  name: string
  role: HouseholdMemberRole
  version: number
}

export interface HouseholdModuleStateDto {
  moduleKey: ShippedHouseholdModuleKey
  enabled: boolean
  enabledAt: string | null
  disabledAt: string | null
  retainedItemCount: number
  version: number
}

export interface HouseholdOverviewDto {
  household: HouseholdSummaryDto
  modules: HouseholdModuleStateDto[]
}

export interface HouseholdModuleExportPayload {
  schemaVersion: 1
  moduleKey: ShippedHouseholdModuleKey
  householdId: string
  exportedAt: string
  data: Record<string, unknown>
}

export interface HouseholdModulePurgeReceipt {
  moduleKey: ShippedHouseholdModuleKey
  deletedCount: number
  purgedAt: string
  enabled: boolean
}
