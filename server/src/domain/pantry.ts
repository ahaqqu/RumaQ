// Pure; no IO. Zero external imports (architecture rule R2).

export const MAX_PANTRY_ITEMS_PER_HOUSEHOLD = 500
export const MIN_ACTIVE_PANTRY_QUANTITY = 0.001
export const MAX_PANTRY_QUANTITY = 999_999

export const PANTRY_STORAGE_LOCATIONS = ['fridge', 'freezer', 'pantry', 'other'] as const
export type PantryStorageLocation = (typeof PANTRY_STORAGE_LOCATIONS)[number]

export const PANTRY_ITEM_STATUSES = ['active', 'consumed'] as const
export type PantryItemStatus = (typeof PANTRY_ITEM_STATUSES)[number]

// Locked Owner Decision P3 = B: two-tier WIB expiry urgency.
// < 0d  -> expired
// 0..3d -> expiring_urgent
// 4..7d -> expiring_soon
// > 7d  -> safe
// null  -> undated
export const PANTRY_URGENT_DAYS = 3
export const PANTRY_SOON_DAYS = 7

export const PANTRY_EXPIRY_STATES = [
  'expired',
  'expiring_urgent',
  'expiring_soon',
  'safe',
  'undated',
] as const
export type PantryExpiryState = (typeof PANTRY_EXPIRY_STATES)[number]

export interface PantryExpiryInfo {
  status: PantryExpiryState
  daysUntilExpiry: number | null
}

const MS_PER_DAY = 86_400_000
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

const WIB_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

function parseIsoDateToUtcDayMs(value: string): number {
  const match = ISO_DATE_RE.exec(value)
  if (!match) {
    throw new RangeError(`Expected YYYY-MM-DD date string, got: ${value}`)
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const ms = Date.UTC(year, month - 1, day)
  const check = new Date(ms)
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError(`Invalid calendar date: ${value}`)
  }
  return ms
}

/**
 * Current calendar date in WIB (`Asia/Jakarta`) as `YYYY-MM-DD`.
 * Uses `formatToParts` so locale separator quirks never alter the format.
 */
export function currentWibDate(now: Date = new Date()): string {
  const parts = WIB_DATE_FORMATTER.formatToParts(now)
  const year = parts.find((p) => p.type === 'year')?.value
  const month = parts.find((p) => p.type === 'month')?.value
  const day = parts.find((p) => p.type === 'day')?.value
  if (!year || !month || !day) {
    throw new Error('Failed to format WIB date parts')
  }
  return `${year}-${month}-${day}`
}

/**
 * Pure integer calendar-day delta between `expiresOn` and `asOfWibDate`
 * (zero floating-point or local-timezone drift).
 */
export function computePantryExpiry(
  expiresOn: string | null,
  asOfWibDate: string
): PantryExpiryInfo {
  if (expiresOn === null) {
    return { status: 'undated', daysUntilExpiry: null }
  }
  const expiresMs = parseIsoDateToUtcDayMs(expiresOn)
  const asOfMs = parseIsoDateToUtcDayMs(asOfWibDate)
  const daysUntilExpiry = (expiresMs - asOfMs) / MS_PER_DAY

  if (daysUntilExpiry < 0) {
    return { status: 'expired', daysUntilExpiry }
  }
  if (daysUntilExpiry <= PANTRY_URGENT_DAYS) {
    return { status: 'expiring_urgent', daysUntilExpiry }
  }
  if (daysUntilExpiry <= PANTRY_SOON_DAYS) {
    return { status: 'expiring_soon', daysUntilExpiry }
  }
  return { status: 'safe', daysUntilExpiry }
}

const EXPIRY_STATE_RANK: Record<PantryExpiryState, number> = {
  expired: 0,
  expiring_urgent: 1,
  expiring_soon: 2,
  safe: 3,
  undated: 4,
}

export interface PantrySortableItem {
  id: string
  expiryStatus: PantryExpiryState
  daysUntilExpiry: number | null
  updatedAt: string
}

/**
 * Default display order (P3 = B):
 * expired -> expiring_urgent -> expiring_soon -> safe -> undated,
 * soonest expiry first within dated tiers, then `updatedAt` descending.
 */
export function comparePantryItemsForDisplay(a: PantrySortableItem, b: PantrySortableItem): number {
  const rankDiff = EXPIRY_STATE_RANK[a.expiryStatus] - EXPIRY_STATE_RANK[b.expiryStatus]
  if (rankDiff !== 0) return rankDiff

  if (a.daysUntilExpiry !== null && b.daysUntilExpiry !== null) {
    const dayDiff = a.daysUntilExpiry - b.daysUntilExpiry
    if (dayDiff !== 0) return dayDiff
  }

  if (a.updatedAt > b.updatedAt) return -1
  if (a.updatedAt < b.updatedAt) return 1
  if (a.id > b.id) return -1
  if (a.id < b.id) return 1
  return 0
}
