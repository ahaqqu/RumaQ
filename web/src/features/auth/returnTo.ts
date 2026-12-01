const DEFAULT_RETURN_TO = '/profile'
const MAX_RETURN_TO_LENGTH = 512
const SENTINEL_ORIGIN = 'https://rumaq.invalid'

const DISALLOWED_PREFIXES = [
  '/account/signin',
  '/account/callback',
  '/account/logout',
  '/internal',
] as const

function hasUnsafeChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f || value[i] === '\\') {
      return true
    }
  }
  return false
}

/**
 * Normalizes a candidate return_to target into a safe same-origin relative path + query.
 * Mirrors server/src/domain/return-to.ts (512-char limit, sentinel URL normalization
 * stripping origin and #hash, and disallowed /account/* + /internal loop prefixes).
 */
export function buildSafeReturnTo(rawHref: string | null | undefined): string {
  if (typeof rawHref !== 'string') {
    return DEFAULT_RETURN_TO
  }
  const trimmed = rawHref.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_RETURN_TO_LENGTH) {
    return DEFAULT_RETURN_TO
  }
  if (hasUnsafeChars(trimmed)) {
    return DEFAULT_RETURN_TO
  }
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return DEFAULT_RETURN_TO
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed, SENTINEL_ORIGIN)
  } catch {
    return DEFAULT_RETURN_TO
  }

  if (parsed.origin !== SENTINEL_ORIGIN) {
    return DEFAULT_RETURN_TO
  }
  if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) {
    return DEFAULT_RETURN_TO
  }

  for (const prefix of DISALLOWED_PREFIXES) {
    if (parsed.pathname === prefix || parsed.pathname.startsWith(`${prefix}/`)) {
      return DEFAULT_RETURN_TO
    }
  }

  const normalized = `${parsed.pathname}${parsed.search}`
  if (normalized.length === 0 || normalized.length > MAX_RETURN_TO_LENGTH) {
    return DEFAULT_RETURN_TO
  }
  return normalized
}

/**
 * Builds the AutQ OIDC sign-in navigation URL with an encoded safe relative return_to.
 */
export function buildAutqSignInUrl(returnTo: string | null | undefined): string {
  const safe = buildSafeReturnTo(returnTo)
  return `/account/signin?return_to=${encodeURIComponent(safe)}`
}
