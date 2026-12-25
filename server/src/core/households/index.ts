// The households feature's only importable surface (architecture rule R11):
// lazy solo default household provisioning, default-off module registry,
// operational enablement guard, and export/purge lifecycle contract.
export {
  HouseholdForbiddenRoleError,
  HouseholdModuleDisabledError,
  HouseholdModuleNotFoundError,
  HouseholdPurgeConfirmationError,
  HouseholdVersionConflictError,
} from './errors'
export type {
  HouseholdModuleExportPayload,
  HouseholdModulePurgeReceipt,
  HouseholdModuleStateDto,
  HouseholdOverviewDto,
  HouseholdSummaryDto,
} from './errors'
export { createHouseholdModuleRegistry, emptyHouseholdModuleRegistry } from './registry'
export type { HouseholdModuleHandler, HouseholdModuleRegistry } from './registry'
export {
  assertModuleEnabled,
  ensurePersonalHousehold,
  exportHouseholdModule,
  getHouseholdOverview,
  purgeHouseholdModule,
  setModuleEnabled,
} from './service'
export {
  acquireHouseholdModuleWriteLock,
  findPrimaryHousehold,
  lockHouseholdRow,
} from './repository'
export type {
  HouseholdMembershipRow,
  HouseholdModuleRow,
  HouseholdsSql,
  HouseholdsSqlOrTx,
  HouseholdsTx,
} from './repository'
