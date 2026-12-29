// SSR-side TanStack Query cache serialization for the public web renderer.
// `web.ts` embeds this state into `__RUMAQ_SSR_STATE__` so the first client
// render can read the server-fetched (or server-observed error) data without
// refetching (#1116, #1124).

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (Object.prototype.toString.call(value) !== '[object Object]') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

// TanStack Query keys plain objects with sorted keys before hashing. The
// dehydrated entry's queryHash must match the hash useQuery computes on the
// client, otherwise hydrate() stores the data under a hash the client lookup
// never asks for and the SSR page falls back to its loading state (#1116).
function canonicalQueryHash(queryKey: readonly unknown[]): string {
  return JSON.stringify(queryKey, (_key, value) => {
    if (!isPlainObject(value)) return value
    return Object.keys(value)
      .sort()
      .reduce<Record<string, unknown>>((sorted, key) => {
        sorted[key] = value[key]
        return sorted
      }, {})
  })
}

type DehydratedQueryEntry =
  | { queryKey: readonly unknown[]; data: unknown }
  | { queryKey: readonly unknown[]; error: unknown }

export function buildDehydratedQueryState(entries: ReadonlyArray<DehydratedQueryEntry>) {
  return {
    mutations: [],
    queries: entries.map((entry) => ({
      queryKey: entry.queryKey,
      queryHash: canonicalQueryHash(entry.queryKey),
      state:
        'error' in entry
          ? {
              data: undefined,
              dataUpdateCount: 0,
              dataUpdatedAt: 0,
              error: entry.error,
              errorUpdateCount: 1,
              errorUpdatedAt: 0,
              fetchFailureCount: 1,
              fetchFailureReason: entry.error,
              fetchMeta: null,
              isInvalidated: false,
              status: 'error',
              fetchStatus: 'idle',
            }
          : {
              data: entry.data,
              dataUpdateCount: 1,
              dataUpdatedAt: 0,
              error: null,
              errorUpdateCount: 0,
              errorUpdatedAt: 0,
              fetchFailureCount: 0,
              fetchFailureReason: null,
              fetchMeta: null,
              isInvalidated: false,
              status: 'success',
              fetchStatus: 'idle',
            },
    })),
  }
}

// Serializes the API 404 for a valid-but-missing detail ID into the SSR query
// cache so the hydrated page renders its not-found state on the very first
// client render (zero React #418). JSON drops the ApiError prototype, so the
// client's isNotFoundError also recognizes this plain status/code shape (#1124).
export function buildNotFoundQueryError() {
  return {
    name: 'ApiError',
    message: 'not_found',
    status: 404,
    code: 'not_found',
    retryAfterSeconds: null,
    isNetworkOffline: false,
  }
}
