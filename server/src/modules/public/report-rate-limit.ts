import type { MiddlewareHandler } from 'hono'
import {
  FixedWindowLimiter,
  createRateLimitEventLogger,
  noStoreJson,
  resolveClientKey,
  tooManyRequests,
  type FixedWindowPolicy,
  type ServeBindings,
} from '../../platform/http'
import { noopLogger, type Logger } from '../../platform/log'
import { PUBLIC_REPORT_RATE_LIMIT } from './rate-policy'

// W5 §1.3/§2.6 — the report pre-filter sheds a same-key flood before a
// connection and the per-reporter advisory lock are taken. The database
// rule (10 reports per 10 minutes) stays the source of truth; this window
// is 10 per 10 seconds and keyed by the trusted client key. Exposed as a
// factory with an injectable limiter so the PR-3 global limiter can share
// one instance instead of stacking a second limit on the same request.
export const REPORT_RATE_LIMIT_POLICY: FixedWindowPolicy = PUBLIC_REPORT_RATE_LIMIT

const UNKNOWN_KEY_LOG_INTERVAL_MS = 60_000

export type PublicEnv = {
  Bindings: ServeBindings
  Variables: { clientKey: string }
}

export interface ReportPreFilterOptions {
  limiter?: FixedWindowLimiter
  log?: Logger
  now?: () => number
}

export interface ReportPreFilter {
  readonly middleware: MiddlewareHandler<PublicEnv>
  readonly limiter: FixedWindowLimiter
  dispose(): void
}

export function createReportPreFilter(options: ReportPreFilterOptions = {}): ReportPreFilter {
  const limiter = options.limiter ?? new FixedWindowLimiter(REPORT_RATE_LIMIT_POLICY)
  const log = options.log ?? noopLogger
  const now = options.now ?? Date.now
  const eventLog = createRateLimitEventLogger({ log, now })
  let lastUnknownLogAt: number | null = null

  const middleware: MiddlewareHandler<PublicEnv> = async (c, next) => {
    const resolution = resolveClientKey({
      peerIp: c.env?.peerIp,
      headers: c.req.raw.headers,
    })
    // An unresolved proxied client is refused before the limiter: the write
    // path never produces an unattributed row, and the error log is a
    // single line per minute with no IP.
    if (resolution.source === 'unknown') {
      const at = now()
      if (lastUnknownLogAt === null || at - lastUnknownLogAt >= UNKNOWN_KEY_LOG_INTERVAL_MS) {
        lastUnknownLogAt = at
        log.error('client address unresolved')
      }
      return noStoreJson(
        c,
        { error: 'bad_request', message: 'client address could not be determined' },
        400
      )
    }
    const verdict = limiter.hit(resolution.key, now())
    if (!verdict.allowed) {
      eventLog.limited({
        class: 'report',
        key: resolution.key,
        retryAfterSeconds: verdict.retryAfterSeconds,
      })
      return tooManyRequests(c, {
        message: 'too many issue reports submitted recently; please try again later',
        retryAfterSeconds: verdict.retryAfterSeconds,
      })
    }
    c.set('clientKey', resolution.key)
    await next()
  }

  return {
    middleware,
    limiter,
    dispose: () => limiter.dispose(),
  }
}
