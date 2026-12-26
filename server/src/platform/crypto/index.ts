// The hashing home for everything outside platform/storage (plan-R7, R7).
// NOT domain/: the architecture test's R2 purity rule bans every bare
// import under src/domain (node:crypto included). NOT r2.ts's sha256Hex:
// importing that from core or modules would pull the S3 SDK into the
// web-api bundle (the bundle test pins its absence). node:crypto is a
// built-in; no dependency is added.
import { createHash, timingSafeEqual } from 'node:crypto'

// Shared base64url/random helpers for session tokens, PKCE, OIDC transaction
// state and per-response CSP nonces.
export function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

export function randomB64u(byteLength: number): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return base64url(bytes)
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex')
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`
}

// Timing-safe comparison of two sha256 hex digests (the internal bearer).
export function digestsEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex')
  const right = Buffer.from(b, 'hex')
  return left.length === right.length && timingSafeEqual(left, right)
}
