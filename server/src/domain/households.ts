// Pure; no IO. Zero external imports (architecture rule R2).

export const DEFAULT_HOUSEHOLD_NAME = 'Rumahku'

export const KNOWN_HOUSEHOLD_MODULE_KEYS = [
  'pantry',
  'receipts',
  'tasks',
  'calendar',
  'documents',
] as const

export type KnownHouseholdModuleKey = (typeof KNOWN_HOUSEHOLD_MODULE_KEYS)[number]

export const SHIPPED_HOUSEHOLD_MODULE_KEYS = ['pantry'] as const

export type ShippedHouseholdModuleKey = (typeof SHIPPED_HOUSEHOLD_MODULE_KEYS)[number]

export type HouseholdMemberRole = 'owner' | 'admin' | 'member'

const KNOWN_KEY_SET: ReadonlySet<string> = new Set(KNOWN_HOUSEHOLD_MODULE_KEYS)
const SHIPPED_KEY_SET: ReadonlySet<string> = new Set(SHIPPED_HOUSEHOLD_MODULE_KEYS)

export function isKnownHouseholdModuleKey(value: string): value is KnownHouseholdModuleKey {
  return KNOWN_KEY_SET.has(value)
}

export function isShippedHouseholdModuleKey(value: string): value is ShippedHouseholdModuleKey {
  return SHIPPED_KEY_SET.has(value)
}

export function canManageHouseholdModules(role: HouseholdMemberRole): boolean {
  return role === 'owner' || role === 'admin'
}

/**
 * Typed confirmation check for irreversible module purge (Decision P5=A):
 * `confirmModuleKey` must match the target shipped module exactly, and
 * `confirmText` must match the module key after trim + lowercase so mobile
 * autocapitalization does not frustrate valid confirmations.
 */
export function isValidPurgeConfirmation(
  moduleKey: string,
  confirmModuleKey: string,
  confirmText: string
): boolean {
  return (
    isShippedHouseholdModuleKey(moduleKey) &&
    confirmModuleKey === moduleKey &&
    confirmText.trim().toLowerCase() === moduleKey
  )
}
