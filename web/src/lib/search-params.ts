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
