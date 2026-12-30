import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import { sha256Hex } from '../../platform/crypto'
import { createLogger } from '../../platform/log'
import {
  PUBLIC_PAGE_RATE_LIMIT,
  PUBLIC_RATE_LIMIT_MAX_KEYS,
  PUBLIC_RATE_LIMIT_POLICIES,
  PUBLIC_READ_RATE_LIMIT,
  PUBLIC_REPORT_RATE_LIMIT,
  PUBLIC_SEARCH_RATE_LIMIT,
  classifyPublicRateLimitRequest,
  isPublicRateLimitSkippedPath,
} from './rate-policy'
import { createPublicRateLimits } from './rate-limits'

const FIXED_NOW = 1_000_000

describe('public rate-limit policy', () => {
  it('uses the W5 §1.3 limits and a bounded key table per class', () => {
    expect(PUBLIC_READ_RATE_LIMIT).toEqual({
      limit: 300,
      windowMs: 60_000,
      maxKeys: PUBLIC_RATE_LIMIT_MAX_KEYS,
    })
    expect(PUBLIC_SEARCH_RATE_LIMIT).toEqual({
      limit: 60,
      windowMs: 60_000,
      maxKeys: PUBLIC_RATE_LIMIT_MAX_KEYS,
    })
    expect(PUBLIC_PAGE_RATE_LIMIT).toEqual({
      limit: 120,
      windowMs: 60_000,
      maxKeys: PUBLIC_RATE_LIMIT_MAX_KEYS,
    })
    expect(PUBLIC_REPORT_RATE_LIMIT).toEqual({
      limit: 10,
      windowMs: 10_000,
      maxKeys: PUBLIC_RATE_LIMIT_MAX_KEYS,
    })
    expect(PUBLIC_RATE_LIMIT_MAX_KEYS).toBe(20_000)
    expect(PUBLIC_RATE_LIMIT_POLICIES).toEqual({
      read: PUBLIC_READ_RATE_LIMIT,
      search: PUBLIC_SEARCH_RATE_LIMIT,
      page: PUBLIC_PAGE_RATE_LIMIT,
      report: PUBLIC_REPORT_RATE_LIMIT,
    })
  })

  it('classifies API reads, q searches, SSR pages and the report POST', () => {
    expect(
      classifyPublicRateLimitRequest({ method: 'GET', path: '/api/v1/offers', hasQ: false })
    ).toBe('read')
    expect(
      classifyPublicRateLimitRequest({ method: 'GET', path: '/api/v1/offers', hasQ: true })
    ).toBe('search')
    expect(
      classifyPublicRateLimitRequest({ method: 'HEAD', path: '/api/v1/meta', hasQ: true })
    ).toBe('search')
    expect(
      classifyPublicRateLimitRequest({ method: 'GET', path: '/api/v1/meta', hasQ: false })
    ).toBe('read')
    expect(
      classifyPublicRateLimitRequest({
        method: 'POST',
        path: '/api/v1/offers/01930000-0000-7000-8000-000000000001/report',
        hasQ: false,
      })
    ).toBe('report')
    for (const path of ['/', '/promos', '/campaigns', '/campaigns/abc', '/products/abc']) {
      expect(classifyPublicRateLimitRequest({ method: 'GET', path, hasQ: false }), path).toBe(
        'page'
      )
    }
  })

  it('skips probes, assets, well-known, account, admin API, internal and other methods', () => {
    const skipped = [
      '/assets/app.js',
      '/assets',
      '/healthz',
      '/readyz',
      '/.well-known/assetlinks.json',
      '/account/me',
      '/api/admin/reports',
      '/internal/v1/runs',
    ]
    for (const path of skipped) {
      expect(isPublicRateLimitSkippedPath(path), path).toBe(true)
      expect(classifyPublicRateLimitRequest({ method: 'GET', path, hasQ: false }), path).toBeNull()
    }
    // `/apiary` shares the letters but not the `/api` boundary: it is a page.
    expect(classifyPublicRateLimitRequest({ method: 'GET', path: '/apiary', hasQ: false })).toBe(
      'page'
    )
    // Non-GET/HEAD methods other than the report POST are never limited.
    for (const method of ['PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      expect(
        classifyPublicRateLimitRequest({ method, path: '/api/v1/offers', hasQ: true }),
        method
      ).toBeNull()
    }
    expect(
      classifyPublicRateLimitRequest({ method: 'POST', path: '/api/v1/offers', hasQ: false })
    ).toBeNull()
    expect(
      classifyPublicRateLimitRequest({
        method: 'POST',
        path: '/api/v1/offers/abc/report/extra',
        hasQ: false,
      })
    ).toBeNull()
  })

  it('detects any q query value in the middleware path', async () => {
    const limits = createPublicRateLimits({ now: () => FIXED_NOW })
    const app = new Hono()
    app.use(limits.middleware)
    app.get('/api/v1/offers', (c) => c.json({ ok: true }))
    try {
      // 60 requests with an empty q still count as searches; the 61st is 429.
      for (let i = 0; i < 60; i += 1) {
        const res = await app.request('http://rumaq.test/api/v1/offers?q=', undefined, {
          peerIp: '203.0.113.1',
        })
        expect(res.status).toBe(200)
      }
      const limited = await app.request('http://rumaq.test/api/v1/offers?q=', undefined, {
        peerIp: '203.0.113.1',
      })
      expect(limited.status).toBe(429)
    } finally {
      limits.dispose()
    }
  })
})

describe('createPublicRateLimits', () => {
  function makeApp(limits = createPublicRateLimits({ now: () => FIXED_NOW })): {
    app: Hono
    limits: ReturnType<typeof createPublicRateLimits>
  } {
    const app = new Hono()
    app.use(limits.middleware)
    app.get('/api/v1/offers', (c) => c.json({ ok: true }))
    app.get('/promos', (c) => c.text('promos'))
    app.post('/api/v1/offers/:offerId/report', (c) => c.json({ ok: true }, 201))
    return { app, limits }
  }

  it('limits searches per key with Retry-After, no-store and one warn line per class per minute', async () => {
    const lines: string[] = []
    const log = createLogger({
      level: 'warn',
      service: 'rate-limits-test',
      write: (line) => lines.push(line),
    })
    const limits = createPublicRateLimits({ now: () => FIXED_NOW, log })
    const { app } = makeApp(limits)
    const headers = {
      'x-forwarded-proto': 'https',
      'x-real-ip': '198.51.100.7',
    }
    try {
      for (let i = 0; i < 60; i += 1) {
        const res = await app.request('http://rumaq.test/api/v1/offers?q=sampo', { headers })
        expect(res.status).toBe(200)
      }
      const limited = await app.request('http://rumaq.test/api/v1/offers?q=sampo', { headers })
      expect(limited.status).toBe(429)
      expect(limited.headers.get('retry-after')).toBe('20')
      expect(limited.headers.get('cache-control')).toBe('no-store')
      expect(await limited.json()).toMatchObject({ error: 'too_many_requests' })

      // Repeated denials stay one log line per class per minute.
      const second = await app.request('http://rumaq.test/api/v1/offers?q=sampo', { headers })
      expect(second.status).toBe(429)

      const warnLines = lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((line) => line.msg === 'rate limit exceeded')
      expect(warnLines).toHaveLength(1)
      expect(warnLines[0]).toMatchObject({
        level: 'warn',
        class: 'search',
        retryAfterSeconds: 20,
        keyPrefix: sha256Hex('198.51.100.7').slice(0, 12),
      })
      expect(lines.join('\n')).not.toContain('198.51.100.7')
    } finally {
      limits.dispose()
    }
  })

  it('keeps different client keys independent', async () => {
    const { app, limits } = makeApp()
    try {
      const headersA = { 'x-forwarded-proto': 'https', 'x-real-ip': '198.51.100.10' }
      const headersB = { 'x-forwarded-proto': 'https', 'x-real-ip': '198.51.100.11' }
      for (let i = 0; i < 60; i += 1) {
        expect(
          (await app.request('http://rumaq.test/api/v1/offers?q=sampo', { headers: headersA }))
            .status
        ).toBe(200)
      }
      expect(
        (await app.request('http://rumaq.test/api/v1/offers?q=sampo', { headers: headersA })).status
      ).toBe(429)
      expect(
        (await app.request('http://rumaq.test/api/v1/offers?q=sampo', { headers: headersB })).status
      ).toBe(200)
    } finally {
      limits.dispose()
    }
  })

  it('counts an unresolved proxied client in the shared unknown bucket', async () => {
    const { app, limits } = makeApp()
    try {
      for (let i = 0; i < 60; i += 1) {
        const res = await app.request('http://rumaq.test/api/v1/offers?q=sampo', {
          headers: {
            'x-forwarded-proto': 'https',
            'x-forwarded-for': `203.0.113.${(i % 250) + 1}`,
            'cf-connecting-ip': `198.51.100.${(i % 250) + 1}`,
          },
        })
        expect(res.status).toBe(200)
      }
      const limited = await app.request('http://rumaq.test/api/v1/offers?q=sampo', {
        headers: {
          'x-forwarded-proto': 'https',
          'x-forwarded-for': '203.0.113.200',
          'cf-connecting-ip': '198.51.100.200',
        },
      })
      expect(limited.status).toBe(429)
    } finally {
      limits.dispose()
    }
  })

  it('limits SSR pages at 120 per minute', async () => {
    const { app, limits } = makeApp()
    try {
      for (let i = 0; i < 120; i += 1) {
        const res = await app.request('http://rumaq.test/promos', undefined, {
          peerIp: '203.0.113.2',
        })
        expect(res.status).toBe(200)
      }
      const limited = await app.request('http://rumaq.test/promos', undefined, {
        peerIp: '203.0.113.2',
      })
      expect(limited.status).toBe(429)
      expect(limited.headers.get('retry-after')).toBe('20')
      expect(limited.headers.get('cache-control')).toBe('no-store')
    } finally {
      limits.dispose()
    }
  })

  it('leaves the report route pre-filter to own its shared limiter (no double count)', async () => {
    const { app, limits } = makeApp()
    try {
      const headers = { 'x-forwarded-proto': 'https', 'x-real-ip': '198.51.100.20' }
      for (let i = 0; i < 11; i += 1) {
        const res = await app.request('http://rumaq.test/api/v1/offers/abc/report', {
          method: 'POST',
          headers,
        })
        expect(res.status).toBe(201)
      }
      expect(limits.reportLimiter.size).toBe(0)
    } finally {
      limits.dispose()
    }
  })

  it('mode off bypasses every limit and dispose clears the limiter tables', async () => {
    const limits = createPublicRateLimits({ mode: 'off', now: () => FIXED_NOW })
    const { app } = makeApp(limits)
    try {
      for (let i = 0; i < 80; i += 1) {
        const res = await app.request('http://rumaq.test/api/v1/offers?q=sampo', undefined, {
          peerIp: '203.0.113.3',
        })
        expect(res.status).toBe(200)
      }
      expect(limits.reportLimiter.size).toBe(0)
    } finally {
      limits.dispose()
    }
  })
})
