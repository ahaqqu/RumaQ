import type { ShippedHouseholdModuleKey } from '../../domain'
import type { HouseholdsTx } from './repository'

/**
 * Dependency-injected handler contract for optional household modules.
 * Wired at module composition time (`modules/account` / `entrypoints/web-api`)
 * so `core/households` never imports feature modules (zero R12 cycles).
 */
export interface HouseholdModuleHandler {
  readonly key: ShippedHouseholdModuleKey
  /** Returns retained row count inside an active withTenant tx (status & purge preview). */
  countRows(tx: HouseholdsTx, householdId: string): Promise<number>
  /** Exports all household-scoped rows for this module inside a read-only withTenant tx. */
  exportData(tx: HouseholdsTx, householdId: string): Promise<Record<string, unknown>>
  /** Hard-deletes all household-scoped rows for this module inside a write withTenant tx. */
  purgeData(tx: HouseholdsTx, householdId: string): Promise<{ deletedCount: number }>
}

export interface HouseholdModuleRegistry {
  get(moduleKey: string): HouseholdModuleHandler | undefined
  list(): readonly HouseholdModuleHandler[]
}

export function createHouseholdModuleRegistry(
  handlers: readonly HouseholdModuleHandler[] = []
): HouseholdModuleRegistry {
  const byKey = new Map<string, HouseholdModuleHandler>()
  for (const handler of handlers) {
    if (byKey.has(handler.key)) {
      throw new Error(`Duplicate household module handler registered for key: ${handler.key}`)
    }
    byKey.set(handler.key, handler)
  }
  return {
    get(moduleKey: string): HouseholdModuleHandler | undefined {
      return byKey.get(moduleKey)
    },
    list(): readonly HouseholdModuleHandler[] {
      return [...byKey.values()]
    },
  }
}

export function emptyHouseholdModuleRegistry(): HouseholdModuleRegistry {
  return createHouseholdModuleRegistry([])
}
