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
 * Normalises an optional UUID search param. Reuses the string coercion/trim of
 * `asOptionalSearchString` and keeps the value only when the API would accept
 * it as a UUID (Valibot `v.uuid()`, case-insensitive; value preserved as
 * provided). Non-UUID strings and numbers read as absent, so an invalid filter
 * is dropped before it can reach the API as a 400 `Invalid UUID` (#1098).
 */
export function asOptionalUuid(value: unknown): string | undefined {
  const text = asOptionalSearchString(value)
  return text !== undefined && UUID_PATTERN.test(text) ? text : undefined
}
