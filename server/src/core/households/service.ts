import {
  DEFAULT_HOUSEHOLD_NAME,
  canManageHouseholdModules,
  isValidPurgeConfirmation,
  newId,
  type ShippedHouseholdModuleKey,
} from '../../domain'
import { withTenant, type TenantActor } from '../../platform/db'
import { insertAuditEvent } from '../audit'
import {
  HouseholdForbiddenRoleError,
  HouseholdModuleDisabledError,
  HouseholdModuleNotFoundError,
  HouseholdPurgeConfirmationError,
  HouseholdVersionConflictError,
  type HouseholdModuleExportPayload,
  type HouseholdModulePurgeReceipt,
  type HouseholdModuleStateDto,
  type HouseholdOverviewDto,
} from './errors'
import type { HouseholdModuleHandler, HouseholdModuleRegistry } from './registry'
import * as repository from './repository'
import type {
  HouseholdMembershipRow,
  HouseholdModuleRow,
  HouseholdsSql,
  HouseholdsTx,
} from './repository'

function toModuleStateDto(
  moduleKey: ShippedHouseholdModuleKey,
  row: HouseholdModuleRow | undefined,
  retainedItemCount: number
): HouseholdModuleStateDto {
  if (!row) {
    return {
      moduleKey,
      enabled: false,
      enabledAt: null,
      disabledAt: null,
      retainedItemCount,
      version: 0,
    }
  }
  return {
    moduleKey: row.moduleKey,
    enabled: row.enabled,
    enabledAt: row.enabledAt === null ? null : row.enabledAt.toISOString(),
    disabledAt: row.disabledAt === null ? null : row.disabledAt.toISOString(),
    retainedItemCount,
    version: row.version,
  }
}

function requireRegisteredHandler(
  registry: HouseholdModuleRegistry,
  moduleKey: string
): HouseholdModuleHandler {
  const handler = registry.get(moduleKey)
  if (!handler) {
    throw new HouseholdModuleNotFoundError(moduleKey)
  }
  return handler
}

async function requireManageRoleInTx(
  tx: HouseholdsTx,
  householdId: string,
  userId: string
): Promise<void> {
  const lockedId = await repository.lockHouseholdRow(tx, householdId)
  if (lockedId === null) {
    throw new HouseholdForbiddenRoleError()
  }
  // Re-read and lock the membership row: blocks concurrent demotions until commit
  // and fails closed with 403 forbidden_role if the actor was already demoted.
  const currentRole = await repository.lockMemberRole(tx, householdId, userId)
  if (currentRole === null || !canManageHouseholdModules(currentRole)) {
    throw new HouseholdForbiddenRoleError()
  }
}

async function resolveOrProvisionHousehold(
  sql: HouseholdsSql,
  actor: TenantActor
): Promise<HouseholdMembershipRow> {
  const existing = await sql.begin('read only', (tx) =>
    withTenant(tx, actor, (tx2) => repository.findPrimaryHousehold(tx2, actor.userId))
  )
  if (existing !== null) return existing
  return sql.begin((tx) =>
    withTenant(tx, actor, (tx2) => ensurePersonalHousehold(tx2, actor.userId))
  )
}

/**
 * Lazy, idempotent solo default household provisioning (Decision P4=A).
 * Locks `private.users` FOR UPDATE inside the caller's write `withTenant` tx
 * so concurrent first calls cannot create duplicate personal households.
 */
export async function ensurePersonalHousehold(
  tx: HouseholdsTx,
  userId: string
): Promise<HouseholdMembershipRow> {
  await repository.lockUserRow(tx, userId)
  const existing = await repository.findPrimaryHousehold(tx, userId)
  if (existing !== null) return existing
  await repository.insertHousehold(tx, {
    id: newId(),
    name: DEFAULT_HOUSEHOLD_NAME,
  })
  const created = await repository.findPrimaryHousehold(tx, userId)
  if (created === null) {
    throw new Error('Failed to load newly provisioned personal household')
  }
  return created
}

/**
 * Operational guard for module services: checks `private.household_modules`
 * inside the caller's active `withTenant` transaction (eliminates TOCTOU).
 * Missing row or `enabled = false` both fail closed with 403 `module_disabled`.
 */
export async function assertModuleEnabled(
  tx: HouseholdsTx,
  householdId: string,
  moduleKey: ShippedHouseholdModuleKey
): Promise<void> {
  const row = await repository.findHouseholdModule(tx, householdId, moduleKey)
  if (row === null || !row.enabled) {
    throw new HouseholdModuleDisabledError(moduleKey)
  }
}

/**
 * Returns the actor's primary household (lazily provisioning a solo default
 * household on first visit) and ONLY registered shipped modules.
 */
export async function getHouseholdOverview(
  sql: HouseholdsSql,
  actor: TenantActor,
  registry: HouseholdModuleRegistry
): Promise<HouseholdOverviewDto> {
  const existing = await sql.begin('read only', (tx) =>
    withTenant(tx, actor, async (tx2) => {
      const household = await repository.findPrimaryHousehold(tx2, actor.userId)
      if (household === null) return null
      return buildOverviewInTx(tx2, household, registry)
    })
  )
  if (existing !== null) return existing

  return sql.begin((tx) =>
    withTenant(tx, actor, async (tx2) => {
      const household = await ensurePersonalHousehold(tx2, actor.userId)
      return buildOverviewInTx(tx2, household, registry)
    })
  )
}

async function buildOverviewInTx(
  tx: HouseholdsTx,
  household: HouseholdMembershipRow,
  registry: HouseholdModuleRegistry
): Promise<HouseholdOverviewDto> {
  const handlers = registry.list()
  const rows = handlers.length > 0 ? await repository.listHouseholdModules(tx, household.id) : []
  const rowByKey = new Map<string, HouseholdModuleRow>()
  for (const row of rows) rowByKey.set(row.moduleKey, row)

  const modules: HouseholdModuleStateDto[] = []
  for (const handler of handlers) {
    const retainedItemCount = await handler.countRows(tx, household.id)
    modules.push(toModuleStateDto(handler.key, rowByKey.get(handler.key), retainedItemCount))
  }

  return {
    household: {
      id: household.id,
      name: household.name,
      role: household.role,
      version: household.version,
    },
    modules,
  }
}

/**
 * Enables or disables a registered household module (owner/admin only).
 * Disabling NEVER calls `purgeData`: all module rows are retained intact.
 */
export async function setModuleEnabled(
  sql: HouseholdsSql,
  registry: HouseholdModuleRegistry,
  input: {
    moduleKey: string
    enabled: boolean
    expectedVersion?: number
    actor: TenantActor
  }
): Promise<HouseholdModuleStateDto> {
  const handler = requireRegisteredHandler(registry, input.moduleKey)

  return sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const household = await ensurePersonalHousehold(tx2, input.actor.userId)
      if (!canManageHouseholdModules(household.role)) {
        throw new HouseholdForbiddenRoleError()
      }

      await requireManageRoleInTx(tx2, household.id, input.actor.userId)
      await repository.acquireHouseholdModuleWriteLock(tx2, household.id, handler.key)

      const existing = await repository.findHouseholdModule(tx2, household.id, handler.key, {
        forUpdate: true,
      })
      const previousEnabled = existing?.enabled ?? false

      let committed: HouseholdModuleRow | null
      if (existing === null) {
        if (input.expectedVersion !== undefined && input.expectedVersion !== 0) {
          throw new HouseholdVersionConflictError(
            'Household module row does not exist for expectedVersion'
          )
        }
        committed = await repository.insertHouseholdModule(tx2, {
          householdId: household.id,
          moduleKey: handler.key,
          enabled: input.enabled,
          updatedByUserId: input.actor.userId,
        })
        if (committed === null) {
          throw new HouseholdVersionConflictError('Concurrent household module creation conflict')
        }
      } else {
        if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
          throw new HouseholdVersionConflictError()
        }
        committed = await repository.updateHouseholdModuleEnabled(tx2, {
          householdId: household.id,
          moduleKey: handler.key,
          enabled: input.enabled,
          updatedByUserId: input.actor.userId,
          expectedVersion: existing.version,
        })
        if (committed === null) {
          throw new HouseholdVersionConflictError()
        }
      }

      const retainedItemCount = await handler.countRows(tx2, household.id)

      // Privacy-safe audit receipt: only module keys, booleans, versions, and counts.
      await insertAuditEvent(tx2, {
        action: input.enabled ? 'household_module.enabled' : 'household_module.disabled',
        subjectType: 'household_module',
        subjectId: household.id,
        requestId: input.actor.requestId,
        before: { moduleKey: handler.key, enabled: previousEnabled },
        after: input.enabled
          ? { moduleKey: handler.key, enabled: true, version: committed.version }
          : {
              moduleKey: handler.key,
              enabled: false,
              retainedCount: retainedItemCount,
              version: committed.version,
            },
      })

      return toModuleStateDto(handler.key, committed, retainedItemCount)
    })
  )
}

/**
 * Exports all household-scoped data for a registered module.
 * Any household member may export, even when the module is disabled.
 * Module `exportData` executes inside a PostgreSQL read-only transaction.
 */
export async function exportHouseholdModule(
  sql: HouseholdsSql,
  registry: HouseholdModuleRegistry,
  input: {
    moduleKey: string
    actor: TenantActor
  }
): Promise<HouseholdModuleExportPayload> {
  const handler = requireRegisteredHandler(registry, input.moduleKey)
  const household = await resolveOrProvisionHousehold(sql, input.actor)

  const { exportedCount, data } = await sql.begin(
    'isolation level repeatable read read only',
    (tx) =>
      withTenant(tx, input.actor, async (tx2) => {
        const exportedCount = await handler.countRows(tx2, household.id)
        const data = await handler.exportData(tx2, household.id)
        return { exportedCount, data }
      })
  )

  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      await insertAuditEvent(tx2, {
        action: 'household_module.exported',
        subjectType: 'household_module',
        subjectId: household.id,
        requestId: input.actor.requestId,
        after: { moduleKey: handler.key, exportedCount },
      })
    })
  )

  return {
    schemaVersion: 1,
    moduleKey: handler.key,
    householdId: household.id,
    exportedAt: new Date().toISOString(),
    data,
  }
}

/**
 * Irreversibly hard-deletes all household-scoped data for a registered module
 * (owner/admin only). Works whether the module is enabled or disabled.
 * Disabling is strictly separate and happens only if `disableAfterPurge === true`.
 */
export async function purgeHouseholdModule(
  sql: HouseholdsSql,
  registry: HouseholdModuleRegistry,
  input: {
    moduleKey: string
    confirmModuleKey: string
    confirmText: string
    disableAfterPurge?: boolean
    actor: TenantActor
  }
): Promise<HouseholdModulePurgeReceipt> {
  const handler = requireRegisteredHandler(registry, input.moduleKey)
  if (!isValidPurgeConfirmation(handler.key, input.confirmModuleKey, input.confirmText)) {
    throw new HouseholdPurgeConfirmationError()
  }

  return sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const household = await ensurePersonalHousehold(tx2, input.actor.userId)
      if (!canManageHouseholdModules(household.role)) {
        throw new HouseholdForbiddenRoleError()
      }

      await requireManageRoleInTx(tx2, household.id, input.actor.userId)
      await repository.acquireHouseholdModuleWriteLock(tx2, household.id, handler.key)

      const existing = await repository.findHouseholdModule(tx2, household.id, handler.key, {
        forUpdate: true,
      })
      const wasEnabled = existing?.enabled ?? false

      const { deletedCount } = await handler.purgeData(tx2, household.id)

      let finalEnabled = wasEnabled
      if (input.disableAfterPurge === true) {
        if (existing === null) {
          const inserted = await repository.insertHouseholdModule(tx2, {
            householdId: household.id,
            moduleKey: handler.key,
            enabled: false,
            updatedByUserId: input.actor.userId,
          })
          if (inserted === null) {
            throw new HouseholdVersionConflictError('Concurrent household module creation conflict')
          }
        } else if (existing.enabled) {
          const updated = await repository.updateHouseholdModuleEnabled(tx2, {
            householdId: household.id,
            moduleKey: handler.key,
            enabled: false,
            updatedByUserId: input.actor.userId,
            expectedVersion: existing.version,
          })
          if (updated === null) {
            throw new HouseholdVersionConflictError()
          }
        }
        finalEnabled = false
      }

      await insertAuditEvent(tx2, {
        action: 'household_module.purged',
        subjectType: 'household_module',
        subjectId: household.id,
        requestId: input.actor.requestId,
        after: {
          moduleKey: handler.key,
          deletedCount,
          wasEnabled,
          enabled: finalEnabled,
        },
      })

      return {
        moduleKey: handler.key,
        deletedCount,
        purgedAt: new Date().toISOString(),
        enabled: finalEnabled,
      }
    })
  )
}
