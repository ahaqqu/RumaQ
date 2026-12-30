import type { MiddlewareHandler } from 'hono'
import {
  FixedWindowLimiter,
  createRateLimitEventLogger,
  resolveClientKey,
  tooManyRequests,
  type RateLimitClass,
  type ServeBindings,
} from '../../platform/http'
import { noopLogger, type Logger } from '../../platform/log'
import {
  PUBLIC_PAGE_RATE_LIMIT,
  PUBLIC_READ_RATE_LIMIT,
  PUBLIC_REPORT_RATE_LIMIT,
  PUBLIC_SEARCH_RATE_LIMIT,
  classifyPublicRateLimitRequest,
} from './rate-policy'

// W5 §1.3 — public read/search/page limits mounted once in buildWebApiApp
// before sameOriginMutations and every route (invalid-query floods are
// counted too). The report pre-filter keeps its own route middleware (PR-2):
// it rejects an unresolved proxied key with 400 before the limiter and sets
// the trusted clientKey. This factory owns the shared report limiter instance
// and hands it to that pre-filter, so the global middleware skips `report`
// paths and a report request is never counted twice.
export interface PublicRateLimitsOptions {
  mode?: 'on' | 'off'
  now?: () => number
  log?: Logger
}

export interface PublicRateLimits {
  readonly middleware: MiddlewareHandler
  readonly reportLimiter: FixedWindowLimiter
  dispose(): void
}

const RATE_LIMIT_MESSAGES: Record<Exclude<RateLimitClass, 'report'>, string> = {
  read: 'too many requests; please try again later',
  search: 'too many searches; please try again later',
  page: 'too many page requests; please try again later',
}

export function createPublicRateLimits(options: PublicRateLimitsOptions = {}): PublicRateLimits {
  const mode = options.mode ?? 'on'
  const now = options.now ?? Date.now
  const log = options.log ?? noopLogger
  const limiters: Record<RateLimitClass, FixedWindowLimiter> = {
    read: new FixedWindowLimiter(PUBLIC_READ_RATE_LIMIT),
    search: new FixedWindowLimiter(PUBLIC_SEARCH_RATE_LIMIT),
    page: new FixedWindowLimiter(PUBLIC_PAGE_RATE_LIMIT),
    report: new FixedWindowLimiter(PUBLIC_REPORT_RATE_LIMIT),
  }
  const eventLog = createRateLimitEventLogger({ log, now })

  const middleware: MiddlewareHandler = async (c, next) => {
    if (mode === 'off') {
      await next()
      return
    }
    const hasQ = new URL(c.req.url).searchParams.has('q')
    const limitClass = classifyPublicRateLimitRequest({
      method: c.req.method,
      path: c.req.path,
      hasQ,
    })
    if (limitClass === null || limitClass === 'report') {
      await next()
      return
    }
    const peerIp = (c.env as ServeBindings | undefined)?.peerIp
    const resolution = resolveClientKey({ peerIp, headers: c.req.raw.headers })
    const verdict = limiters[limitClass].hit(resolution.key, now())
    if (!verdict.allowed) {
      eventLog.limited({
        class: limitClass,
        key: resolution.key,
        retryAfterSeconds: verdict.retryAfterSeconds,
      })
      return tooManyRequests(c, {
        message: RATE_LIMIT_MESSAGES[limitClass],
        retryAfterSeconds: verdict.retryAfterSeconds,
      })
    }
    await next()
  }

  return {
    middleware,
    reportLimiter: limiters.report,
    dispose: () => {
      for (const limiter of Object.values(limiters)) {
        limiter.dispose()
      }
    },
  }
}
