import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import { sha256Hex } from '../crypto'
import { createLogger } from '../log'
import {
  FixedWindowLimiter,
  clientKeyLogPrefix,
  createRateLimitEventLogger,
  tooManyRequests,
  type FixedWindowPolicy,
} from './rate-limit'

function makeLimiter(overrides: Partial<FixedWindowPolicy> = {}): FixedWindowLimiter {
  return new FixedWindowLimiter({ limit: 3, windowMs: 60_000, maxKeys: 100, ...overrides })
}

describe('FixedWindowLimiter', () => {
  it('rejects invalid policies at construction', () => {
    for (const policy of [
      { limit: 0, windowMs: 1000, maxKeys: 10 },
      { limit: 1.5, windowMs: 1000, maxKeys: 10 },
      { limit: 1, windowMs: 0, maxKeys: 10 },
      { limit: 1, windowMs: 1.5, maxKeys: 10 },
      { limit: 1, windowMs: 1000, maxKeys: 0 },
      { limit: 1, windowMs: 1000, maxKeys: 1.5 },
    ]) {
      expect(() => new FixedWindowLimiter(policy)).toThrow(RangeError)
    }
  })

  it('allows up to the limit inside one fixed window and denies the rest', () => {
    const limiter = makeLimiter({ limit: 3, windowMs: 60_000 })
    expect(limiter.hit('203.0.113.5', 1_000)).toEqual({
      allowed: true,
      remaining: 2,
      retryAfterSeconds: 59,
    })
    expect(limiter.hit('203.0.113.5', 1_000)).toEqual({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 59,
    })
    expect(limiter.hit('203.0.113.5', 1_000)).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 59,
    })
    for (let attempt = 0; attempt < 50; attempt += 1) {
      expect(limiter.hit('203.0.113.5', 1_000)).toEqual({
        allowed: false,
        remaining: 0,
        retryAfterSeconds: 59,
      })
    }
    expect(limiter.size).toBe(1)
  })

  it('resets on the window boundary and derives Retry-After from the window end', () => {
    const limiter = makeLimiter({ limit: 2, windowMs: 60_000 })
    expect(limiter.hit('a', 59_999)).toEqual({ allowed: true, remaining: 1, retryAfterSeconds: 1 })
    expect(limiter.hit('a', 59_999)).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 1 })
    expect(limiter.hit('a', 59_999)).toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 1,
    })

    expect(limiter.hit('a', 60_000)).toEqual({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 60,
    })
    expect(limiter.hit('a', 60_500)).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 60,
    })
    expect(limiter.hit('a', 60_500)).toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 60,
    })
  })

  it('rounds Retry-After up and never returns less than one second', () => {
    const limiter = makeLimiter({ limit: 1, windowMs: 1_500 })
    expect(limiter.hit('a', 0)).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 2 })
    expect(limiter.hit('a', 1_000)).toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 1,
    })
    expect(limiter.hit('a', 1_499)).toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 1,
    })
    expect(limiter.hit('a', 1_500)).toEqual({
      allowed: true,
      remaining: 0,
      retryAfterSeconds: 2,
    })
  })

  it('keeps keys independent', () => {
    const limiter = makeLimiter({ limit: 1 })
    expect(limiter.hit('a', 0).allowed).toBe(true)
    expect(limiter.hit('a', 0).allowed).toBe(false)
    expect(limiter.hit('b', 0).allowed).toBe(true)
    expect(limiter.size).toBe(2)
  })

  it('reclaims expired entries on sweep and keeps the current window', () => {
    const limiter = makeLimiter({ limit: 5, windowMs: 1_000, maxKeys: 10 })
    limiter.hit('a', 0)
    limiter.hit('b', 0)
    expect(limiter.size).toBe(2)
    expect(limiter.sweep(500)).toBe(0)
    expect(limiter.size).toBe(2)
    limiter.hit('c', 1_000)
    expect(limiter.size).toBe(3)
    expect(limiter.sweep(1_000)).toBe(2)
    expect(limiter.size).toBe(1)
    expect(limiter.sweep(1_500)).toBe(0)
    expect(limiter.size).toBe(1)
  })

  it('refuses a new key when the table is full after the sweep, keeping existing keys', () => {
    const limiter = makeLimiter({ limit: 2, windowMs: 1_000, maxKeys: 2 })
    expect(limiter.hit('a', 0).allowed).toBe(true)
    expect(limiter.hit('b', 0).allowed).toBe(true)
    expect(limiter.size).toBe(2)

    expect(limiter.hit('c', 0)).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 1 })
    expect(limiter.size).toBe(2)
    expect(limiter.hit('a', 0)).toEqual({ allowed: true, remaining: 0, retryAfterSeconds: 1 })
    expect(limiter.hit('a', 0)).toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 1,
    })

    // The next window's sweep frees the table for the previously refused key.
    expect(limiter.hit('c', 1_000)).toEqual({ allowed: true, remaining: 1, retryAfterSeconds: 1 })
    expect(limiter.size).toBe(1)
  })

  it('runs the lazy sweep at most once per second when full', () => {
    const limiter = makeLimiter({ limit: 5, windowMs: 500, maxKeys: 2 })
    limiter.hit('a', 0)
    limiter.hit('b', 0)

    // First refusal at 100ms triggers a sweep (nothing expired) and records it.
    expect(limiter.hit('c', 100).allowed).toBe(false)
    expect(limiter.size).toBe(2)

    // At 600ms `a` and `b` are expired (window ended at 500), but the lazy
    // sweep is throttled: less than one second since the sweep at 100ms.
    expect(limiter.hit('d', 600).allowed).toBe(false)
    expect(limiter.size).toBe(2)

    // At 1100ms the one-second interval has elapsed; the sweep reclaims the
    // expired entries and admits the new key.
    expect(limiter.hit('e', 1_100)).toEqual({ allowed: true, remaining: 4, retryAfterSeconds: 1 })
    expect(limiter.size).toBe(1)
  })

  it('bounds memory at 20,000 keys: the 20,001st is refused and a sweep reclaims the table', () => {
    const limiter = new FixedWindowLimiter({ limit: 5, windowMs: 60_000, maxKeys: 20_000 })
    for (let i = 0; i < 20_000; i += 1) {
      expect(limiter.hit(`203.0.113.${i}`, 1_000).allowed).toBe(true)
    }
    expect(limiter.size).toBe(20_000)

    expect(limiter.hit('203.0.114.1', 1_000)).toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 59,
    })
    expect(limiter.size).toBe(20_000)
    // Existing keys keep being counted while the table is full.
    expect(limiter.hit('203.0.113.0', 1_000).allowed).toBe(true)

    expect(limiter.sweep(61_000)).toBe(20_000)
    expect(limiter.size).toBe(0)
    expect(limiter.hit('203.0.114.1', 61_000).allowed).toBe(true)
    expect(limiter.size).toBe(1)
  })

  it('dispose clears the table', () => {
    const limiter = makeLimiter({ limit: 3 })
    limiter.hit('a', 0)
    limiter.hit('a', 0)
    expect(limiter.size).toBe(1)
    limiter.dispose()
    expect(limiter.size).toBe(0)
    expect(limiter.hit('a', 0)).toEqual({ allowed: true, remaining: 2, retryAfterSeconds: 60 })
  })
})

describe('tooManyRequests', () => {
  function appFor(retryAfterSeconds: number): Hono {
    const app = new Hono()
    app.get('/limited', (c) => tooManyRequests(c, { message: 'Slow down', retryAfterSeconds }))
    return app
  }

  it('returns 429 with an integer Retry-After, no-store and the shared error body', async () => {
    const response = await appFor(12).request('http://rumaq.test/limited')
    expect(response.status).toBe(429)
    expect(response.headers.get('retry-after')).toBe('12')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ error: 'too_many_requests', message: 'Slow down' })
  })

  it('normalizes Retry-After to an integer of at least one second', async () => {
    const cases: Array<[number, string]> = [
      [1.2, '2'],
      [0, '1'],
      [-5, '1'],
      [Number.NaN, '1'],
      [Number.POSITIVE_INFINITY, '1'],
    ]
    for (const [input, expected] of cases) {
      const response = await appFor(input).request('http://rumaq.test/limited')
      expect(response.status).toBe(429)
      expect(response.headers.get('retry-after')).toBe(expected)
      expect(response.headers.get('cache-control')).toBe('no-store')
    }
  })
})

describe('rate-limit event logging', () => {
  it('builds a 12-hex sha256 prefix without exposing the key', () => {
    const key = '203.0.113.5'
    const prefix = clientKeyLogPrefix(key)
    expect(prefix).toMatch(/^[0-9a-f]{12}$/)
    expect(prefix).toBe(sha256Hex(key).slice(0, 12))
    expect(clientKeyLogPrefix(key)).toBe(prefix)
    expect(clientKeyLogPrefix('203.0.113.6')).not.toBe(prefix)
  })

  it('logs one warning per class per minute with a hashed key prefix', () => {
    const lines: string[] = []
    const log = createLogger({
      level: 'warn',
      service: 'rate-limit-test',
      write: (line) => lines.push(line),
    })
    let clock = 0
    const eventLog = createRateLimitEventLogger({ log, now: () => clock })

    expect(eventLog.limited({ class: 'read', key: '198.51.100.1', retryAfterSeconds: 30 })).toBe(
      true
    )
    expect(lines).toHaveLength(1)
    const first = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>
    expect(first).toMatchObject({
      level: 'warn',
      service: 'rate-limit-test',
      msg: 'rate limit exceeded',
      class: 'read',
      retryAfterSeconds: 30,
      keyPrefix: clientKeyLogPrefix('198.51.100.1'),
    })
    expect(lines[0]).not.toContain('198.51.100.1')

    clock = 59_999
    expect(eventLog.limited({ class: 'read', key: '198.51.100.2', retryAfterSeconds: 1 })).toBe(
      false
    )
    expect(lines).toHaveLength(1)

    // A different class has its own one-minute gate.
    expect(eventLog.limited({ class: 'search', key: '198.51.100.3', retryAfterSeconds: 5 })).toBe(
      true
    )
    expect(lines).toHaveLength(2)

    clock = 60_000
    expect(eventLog.limited({ class: 'read', key: '198.51.100.1', retryAfterSeconds: 10 })).toBe(
      true
    )
    expect(lines).toHaveLength(3)
    expect(lines.join('\n')).not.toContain('198.51.100')
  })
})
