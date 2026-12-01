// Pure; no external imports (architecture rule R2).

const MAX_RETURN_TO_LENGTH = 512
const SENTINEL_ORIGIN = 'https://rumaq.invalid'
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/

const DISALLOWED_PREFIXES = [
  '/account/signin',
  '/account/callback',
  '/account/logout',
  '/internal',
] as const

/**
 * Sanitizes an OIDC `return_to` path into a safe same-origin relative path + query.
 * Rejects external origins, protocol-relative URLs, backslashes, control characters,
 * oversized values, and auth/internal loop routes. Returns `null` when invalid.
 */
export function sanitizeReturnTo(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  if (raw.length === 0 || raw.length > MAX_RETURN_TO_LENGTH) return null
  if (CONTROL_CHAR_RE.test(raw)) return null
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return null

  let parsed: URL
  try {
    parsed = new URL(raw, SENTINEL_ORIGIN)
  } catch {
    return null
  }
  if (parsed.origin !== SENTINEL_ORIGIN) return null
  if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return null

  for (const prefix of DISALLOWED_PREFIXES) {
    if (parsed.pathname === prefix || parsed.pathname.startsWith(`${prefix}/`)) {
      return null
    }
  }

  const normalized = `${parsed.pathname}${parsed.search}`
  if (normalized.length === 0 || normalized.length > MAX_RETURN_TO_LENGTH) return null
  return normalized
}
