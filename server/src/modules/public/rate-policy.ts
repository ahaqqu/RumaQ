import type { FixedWindowPolicy, RateLimitClass } from '../../platform/http'

// W5 §1.3 — public read/search limits. The numbers are constants changed by
// PR, never env knobs: strict env stays as is. `report` is the in-memory
// pre-filter in front of the PostgreSQL report rules; the route owns it and
// shares the same FixedWindowLimiter instance with createPublicRateLimits so
// a report request is counted exactly once.
export const PUBLIC_RATE_LIMIT_MAX_KEYS = 20_000

export const PUBLIC_READ_RATE_LIMIT: FixedWindowPolicy = {
  limit: 300,
  windowMs: 60_000,
  maxKeys: PUBLIC_RATE_LIMIT_MAX_KEYS,
}

export const PUBLIC_SEARCH_RATE_LIMIT: FixedWindowPolicy = {
  limit: 60,
  windowMs: 60_000,
  maxKeys: PUBLIC_RATE_LIMIT_MAX_KEYS,
}

export const PUBLIC_PAGE_RATE_LIMIT: FixedWindowPolicy = {
  limit: 120,
  windowMs: 60_000,
  maxKeys: PUBLIC_RATE_LIMIT_MAX_KEYS,
}

export const PUBLIC_REPORT_RATE_LIMIT: FixedWindowPolicy = {
  limit: 10,
  windowMs: 10_000,
  maxKeys: PUBLIC_RATE_LIMIT_MAX_KEYS,
}

export const PUBLIC_RATE_LIMIT_POLICIES: Record<RateLimitClass, FixedWindowPolicy> = {
  read: PUBLIC_READ_RATE_LIMIT,
  search: PUBLIC_SEARCH_RATE_LIMIT,
  page: PUBLIC_PAGE_RATE_LIMIT,
  report: PUBLIC_REPORT_RATE_LIMIT,
}

// Non-web/public-infrastructure prefixes that must never consume a public
// bucket: content-hashed assets, probes, well-known, auth, admin API, internal.
// Matching is boundary-safe (`/assets` and `/assets/...`, never `/assetsfoo`).
const SKIPPED_PREFIXES = [
  '/assets',
  '/healthz',
  '/readyz',
  '/.well-known',
  '/account',
  '/api/admin',
  '/internal',
] as const

const PUBLIC_OFFER_REPORT_PATH_RE = /^\/api\/v1\/offers\/[^/]+\/report$/

export interface PublicRateLimitClassificationInput {
  method: string
  path: string
  hasQ: boolean
}

function isPathOrUnder(path: string, prefix: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`)
}

export function isPublicRateLimitSkippedPath(path: string): boolean {
  return SKIPPED_PREFIXES.some((prefix) => isPathOrUnder(path, prefix))
}

// W5 §1.3 policy table. Only GET/HEAD (read/search/page) and the exact report
// POST are limited; every other method is skipped. Paths are Hono's decoded
// request path, so an encoded reserved prefix classifies like its literal.
export function classifyPublicRateLimitRequest({
  method,
  path,
  hasQ,
}: PublicRateLimitClassificationInput): RateLimitClass | null {
  const upperMethod = method.toUpperCase()
  if (upperMethod === 'POST') {
    return PUBLIC_OFFER_REPORT_PATH_RE.test(path) ? 'report' : null
  }
  if (upperMethod !== 'GET' && upperMethod !== 'HEAD') return null
  if (isPublicRateLimitSkippedPath(path)) return null
  if (isPathOrUnder(path, '/api/v1')) {
    return hasQ ? 'search' : 'read'
  }
  // Other /api/* surfaces (admin or unknown) are not page requests.
  if (isPathOrUnder(path, '/api')) return null
  return 'page'
}
