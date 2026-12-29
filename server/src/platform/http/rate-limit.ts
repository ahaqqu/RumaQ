import type { Context } from 'hono'
import { sha256Hex } from '../crypto'
import type { Logger } from '../log'

// W5 §1.3 — in-process fixed-window limiter primitives. One FixedWindowLimiter
// is one rate-limit class; callers hold one per class, keyed by the trusted
// client key. No timers: expired buckets are reclaimed by a lazy sweep, memory
// is bounded by maxKeys, and a full table refuses new keys (fail closed).

export type RateLimitClass = 'read' | 'search' | 'page' | 'report'

export interface FixedWindowPolicy {
  limit: number
  windowMs: number
  maxKeys: number
}

export interface RateLimitVerdict {
  allowed: boolean
  remaining: number
  retryAfterSeconds: number
}

interface Bucket {
  windowStart: number
  count: number
}

const AUTO_SWEEP_INTERVAL_MS = 1_000
const RATE_LIMIT_KEY_PREFIX_LENGTH = 12
const RATE_LIMIT_LOG_INTERVAL_MS = 60_000

export class FixedWindowLimiter {
  private readonly policy: FixedWindowPolicy
  private readonly buckets = new Map<string, Bucket>()
  private lastSweepAtMs: number | null = null

  constructor(policy: FixedWindowPolicy) {
    if (!Number.isInteger(policy.limit) || policy.limit < 1) {
      throw new RangeError('FixedWindowPolicy.limit must be a positive integer')
    }
    if (!Number.isInteger(policy.windowMs) || policy.windowMs < 1) {
      throw new RangeError('FixedWindowPolicy.windowMs must be a positive integer')
    }
    if (!Number.isInteger(policy.maxKeys) || policy.maxKeys < 1) {
      throw new RangeError('FixedWindowPolicy.maxKeys must be a positive integer')
    }
    this.policy = { ...policy }
  }

  get size(): number {
    return this.buckets.size
  }

  hit(key: string, nowMs: number = Date.now()): RateLimitVerdict {
    const { limit, windowMs, maxKeys } = this.policy
    const windowStart = Math.floor(nowMs / windowMs) * windowMs
    const retryAfterSeconds = this.retryAfterSeconds(windowStart, nowMs)
    const existing = this.buckets.get(key)
    if (existing !== undefined) {
      if (existing.windowStart === windowStart) {
        if (existing.count >= limit) {
          return { allowed: false, remaining: 0, retryAfterSeconds }
        }
        existing.count += 1
        return { allowed: true, remaining: limit - existing.count, retryAfterSeconds }
      }
      existing.windowStart = windowStart
      existing.count = 1
      return { allowed: true, remaining: limit - 1, retryAfterSeconds }
    }
    if (this.buckets.size >= maxKeys) {
      if (this.lastSweepAtMs === null || nowMs - this.lastSweepAtMs >= AUTO_SWEEP_INTERVAL_MS) {
        this.sweep(nowMs)
      }
      if (this.buckets.size >= maxKeys) {
        return { allowed: false, remaining: 0, retryAfterSeconds }
      }
    }
    this.buckets.set(key, { windowStart, count: 1 })
    return { allowed: true, remaining: limit - 1, retryAfterSeconds }
  }

  sweep(nowMs: number = Date.now()): number {
    const windowStart = Math.floor(nowMs / this.policy.windowMs) * this.policy.windowMs
    let removed = 0
    for (const [key, bucket] of this.buckets) {
      if (bucket.windowStart < windowStart) {
        this.buckets.delete(key)
        removed += 1
      }
    }
    this.lastSweepAtMs = nowMs
    return removed
  }

  dispose(): void {
    this.buckets.clear()
    this.lastSweepAtMs = null
  }

  private retryAfterSeconds(windowStart: number, nowMs: number): number {
    const remainingMs = windowStart + this.policy.windowMs - nowMs
    return Math.max(1, Math.ceil(remainingMs / 1000))
  }
}

export interface TooManyRequestsInput {
  message: string
  retryAfterSeconds: number
}

export function tooManyRequests(c: Context, input: TooManyRequestsInput): Response {
  const retryAfterSeconds = normalizeRetryAfterSeconds(input.retryAfterSeconds)
  c.header('retry-after', String(retryAfterSeconds))
  c.header('cache-control', 'no-store')
  return c.json({ error: 'too_many_requests', message: input.message }, 429)
}

function normalizeRetryAfterSeconds(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(1, Math.ceil(value))
}

// 12 hex characters of sha256(key): enough to correlate repeat offenders
// without ever writing the client key (or IP) to a log line.
export function clientKeyLogPrefix(key: string): string {
  return sha256Hex(key).slice(0, RATE_LIMIT_KEY_PREFIX_LENGTH)
}

export interface RateLimitLimitedEvent {
  class: RateLimitClass
  key: string
  retryAfterSeconds: number
}

export interface RateLimitEventLogger {
  limited(event: RateLimitLimitedEvent): boolean
}

// Logs at most one warning per rate-limit class per minute; a flood of denied
// requests must not become a log flood. Returns whether this call logged.
export function createRateLimitEventLogger(options: {
  log: Logger
  now?: () => number
  minIntervalMs?: number
}): RateLimitEventLogger {
  const now = options.now ?? Date.now
  const minIntervalMs = options.minIntervalMs ?? RATE_LIMIT_LOG_INTERVAL_MS
  const lastByClass = new Map<RateLimitClass, number>()
  return {
    limited(event) {
      const at = now()
      const last = lastByClass.get(event.class)
      if (last !== undefined && at - last < minIntervalMs) return false
      lastByClass.set(event.class, at)
      options.log.warn('rate limit exceeded', {
        class: event.class,
        retryAfterSeconds: event.retryAfterSeconds,
        keyPrefix: clientKeyLogPrefix(event.key),
      })
      return true
    },
  }
}
