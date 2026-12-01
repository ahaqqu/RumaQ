const DEFAULT_RETURN_TO = '/profile'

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
 * Normalizes a candidate return_to target into a safe same-origin relative path.
 * Rejects protocol-relative URLs, external origins, and control characters.
 */
export function buildSafeReturnTo(rawHref: string | null | undefined): string {
  if (!rawHref) {
    return DEFAULT_RETURN_TO
  }
  const trimmed = rawHref.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return DEFAULT_RETURN_TO
  }
  if (hasUnsafeChars(trimmed)) {
    return DEFAULT_RETURN_TO
  }
  return trimmed
}

/**
 * Builds the AutQ OIDC sign-in navigation URL with an encoded safe relative return_to.
 */
export function buildAutqSignInUrl(returnTo: string | null | undefined): string {
  const safe = buildSafeReturnTo(returnTo)
  return `/account/signin?return_to=${encodeURIComponent(safe)}`
}
