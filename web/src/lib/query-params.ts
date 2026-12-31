/**
 * Query keys owned by a route's own state or filters. Anything else — `lang`,
 * `fixture`, `fixtureError`, `errorMode`, `regionId`, `utm_*` and unknown
 * extras — is ambient and must survive internal navigation (#1247).
 *
 * `from`/`to` are legacy Home range keys: Home owns them so navigating away
 * cannot carry them, and validation clears them from the Home URL.
 * `revisionId` is admin review's validated route search param; it stays owned
 * so it never leaks into public routes (#1248).
 */
export const ROUTE_OWNED_SEARCH_KEYS = [
  'date',
  'dateTo',
  'from',
  'to',
  'q',
  'region',
  'area',
  'days',
  'store',
  'sort',
  'category',
  'view',
  'page',
  'bbox',
  'fullscreen',
  'popup',
  'revisionId',
] as const

const OWNED_KEY_SET: ReadonlySet<string> = new Set(ROUTE_OWNED_SEARCH_KEYS)

/** Returns only the ambient (non-route-owned) entries present in `search`. */
export function pickPreservedQueryParams(search: unknown): Record<string, unknown> {
  const preserved: Record<string, unknown> = {}
  if (search === null || typeof search !== 'object' || Array.isArray(search)) {
    return preserved
  }
  for (const [key, value] of Object.entries(search as Record<string, unknown>)) {
    if (!OWNED_KEY_SET.has(key) && value !== undefined) {
      preserved[key] = value
    }
  }
  return preserved
}

/**
 * Merges the ambient params of `prev` with a destination's owned search
 * `next`. `next` is overlaid after the preserved params so destination-owned
 * keys win and an explicit `undefined` intentionally clears an entry.
 * Never mutates `prev`.
 */
export function withPreservedQueryParams<T extends object = Record<string, unknown>>(
  prev: unknown,
  next?: T | null
): T {
  return {
    ...pickPreservedQueryParams(prev),
    ...((next ?? {}) as T),
  } as T
}
