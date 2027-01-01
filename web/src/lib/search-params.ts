/**
 * Normalises an optional string search param from the router's parsed search.
 * TanStack Router's default parser turns bare numeric params (`?q=365`) into
 * numbers, so finite numbers are stringified rather than dropped. Strings and
 * coerced numbers are trimmed, and empty values read as absent.
 */
export function asOptionalSearchString(value: unknown): string | undefined {
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' && Number.isFinite(value)
        ? String(value)
        : undefined
  if (text === undefined) {
    return undefined
  }
  const trimmed = text.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

// Mirrors Valibot's `UUID_REGEX` used by the API's `v.uuid()` check
// (`server/src/modules/public/schemas.ts`): RFC 9562 version 1–8 and variant
// 8/9/a/b, plus the nil and max (all-f) UUIDs. A looser shape check would let
// RFC-invalid UUIDs reach the API as a 400 `Invalid UUID` (#1098).
const UUID_PATTERN =
  /^(?:[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}|0{8}-0{4}-0{4}-0{4}-0{12}|f{8}-f{4}-f{4}-f{4}-f{12})$/iu

/**
 * True when `value` is exactly a UUID the API's `v.uuid()` accepts. Path IDs
 * are validated without trimming, matching the server's Valibot check, so a
 * malformed detail ID renders not-found instead of hitting the API as a 400
 * (#1098, #1124).
 */
export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value)
}

/**
 * Normalises an optional UUID search param. Reuses the string coercion/trim of
 * `asOptionalSearchString` and keeps the value only when the API would accept
 * it as a UUID (Valibot `v.uuid()`, case-insensitive; value preserved as
 * provided). Non-UUID strings and numbers read as absent, so an invalid filter
 * is dropped before it can reach the API as a 400 `Invalid UUID` (#1098).
 */
export function asOptionalUuid(value: unknown): string | undefined {
  const text = asOptionalSearchString(value)
  return text !== undefined && isUuid(text) ? text : undefined
}

/**
 * Normalises an optional comma-separated UUID list search param (multi-store
 * filter). Every list item must pass the same UUID check as `asOptionalUuid`;
 * valid entries are deduped and re-joined in order, and the whole param reads
 * as absent when no valid entry remains.
 */
export function asOptionalUuidCsv(value: unknown): string | undefined {
  const text = asOptionalSearchString(value)
  if (text === undefined) {
    return undefined
  }
  const ids = [...new Set(text.split(',').filter((id) => isUuid(id.trim())))]
  return ids.length > 0 ? ids.join(',') : undefined
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/**
 * Strict calendar date validation mirroring the server's `isStrictIsoDate`
 * (`server/src/core/publication/public-helpers.ts`): `YYYY-MM-DD` shape,
 * year 1..9999, month 1..12, day 1..31, and a UTC round-trip that rejects
 * impossible dates such as `2026-02-31` (#1247).
 */
export function isStrictIsoDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) {
    return false
  }
  const [yearStr, monthStr, dayStr] = value.split('-')
  const year = Number(yearStr)
  const month = Number(monthStr)
  const day = Number(dayStr)
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false
  }
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

/** Normalises an optional strict ISO calendar date search param. */
export function asOptionalStrictIsoDate(value: unknown): string | undefined {
  const text = asOptionalSearchString(value)
  return text !== undefined && isStrictIsoDate(text) ? text : undefined
}
