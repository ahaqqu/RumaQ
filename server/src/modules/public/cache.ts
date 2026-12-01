import type { Context } from 'hono'
import type { PublicReadEnvelope } from '../../core/publication'

/**
 * Compute the public Cache-Control header clamped to [0, 60] seconds and
 * never crossing the next Asia/Jakarta (WIB) midnight validity transition.
 */
export function computePublicCacheControl(
  nextTransitionAt: string,
  nowMs: number = Date.now()
): string {
  const ttl = Math.max(0, Math.min(60, Math.floor((Date.parse(nextTransitionAt) - nowMs) / 1000)))
  if (ttl > 0) {
    return `public, max-age=${ttl}, s-maxage=${ttl}`
  }
  return 'public, max-age=0, s-maxage=0, must-revalidate'
}

function stripWeakPrefix(tag: string): string {
  return tag.startsWith('W/') ? tag.slice(2).trim() : tag.trim()
}

/** Match an HTTP `If-None-Match` header against a response `ETag` per RFC 9110. */
export function etagMatches(ifNoneMatchHeader: string | undefined, etag: string): boolean {
  if (!ifNoneMatchHeader) return false
  const trimmed = ifNoneMatchHeader.trim()
  if (trimmed === '*') return true
  const target = stripWeakPrefix(etag)
  let current = ''
  let inQuotes = false
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (ch === '"') inQuotes = !inQuotes
    if (ch === ',' && !inQuotes) {
      if (stripWeakPrefix(current.trim()) === target) return true
      current = ''
    } else {
      current += ch
    }
  }
  return stripWeakPrefix(current.trim()) === target
}

/**
 * Send a cacheable public JSON response (or 304 Not Modified when `If-None-Match`
 * matches) with publication-version ETag, WIB-midnight clamped TTL, and `Vary: Accept-Encoding`.
 */
export function respondCachedJson<T>(
  c: Context,
  envelope: PublicReadEnvelope<T>,
  nowMs: number = Date.now()
): Response {
  c.header('cache-control', computePublicCacheControl(envelope.nextTransitionAt, nowMs))
  c.header('etag', envelope.etag)
  c.header('vary', 'Accept-Encoding')
  if (etagMatches(c.req.header('if-none-match'), envelope.etag)) {
    return c.body(null, 304)
  }
  return c.json(envelope.data, 200)
}
