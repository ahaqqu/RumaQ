import { describe, expect, it } from 'bun:test'
import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { validator } from 'hono-openapi'
import * as v from 'valibot'
import {
  allocateCspNonce,
  buildContentSecurityPolicy,
  createBaseApp,
  generateCspNonce,
  noStoreJson,
  readCspNonce,
  sameOriginMutations,
  serveHttp,
} from './index'
import { createLogger } from '../log'

function testValidationHook(
  result: { success: boolean; error?: ReadonlyArray<{ readonly message: string }> },
  c: Context
): Response | undefined {
  if (result.success) return undefined
  return noStoreJson(
    c,
    {
      error: 'bad_request',
      issues: (result.error ?? []).map((issue) => ({ path: '', message: issue.message })),
    },
    400
  )
}

function validationApp(lines: string[] = []): ReturnType<typeof createBaseApp> {
  const log = createLogger({
    level: 'error',
    service: 'http-test',
    write: (line) => lines.push(line),
  })
  const app = createBaseApp({ log })
  app.post('/json', validator('json', v.object({ reason: v.string() }), testValidationHook), (c) =>
    c.json({ ok: true, reason: c.req.valid('json').reason })
  )
  return app
}

// R5's Origin rule, pure: the base app plus the guard, no PG, no cookie
// work — every request goes through app.request directly.

function guardedApp(): ReturnType<typeof createBaseApp> {
  const log = createLogger({ level: 'error', service: 'http-test' })
  const app = createBaseApp({ log })
  app.use(sameOriginMutations())
  app.post('/mutate', (c) => c.json({ ok: true }))
  app.get('/read', (c) => c.json({ ok: true }))
  return app
}

describe('the same-origin guard on mutations', () => {
  it('a cross-origin mutation is rejected with 403', async () => {
    const response = await guardedApp().request('http://rumaq.test/mutate', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'cross_origin' })
  })

  it('a same-origin mutation passes', async () => {
    const response = await guardedApp().request('http://rumaq.test/mutate', {
      method: 'POST',
      headers: { origin: 'http://rumaq.test' },
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
  })

  it('a JSON mutation with a foreign Origin is rejected', async () => {
    const response = await guardedApp().request('http://rumaq.test/mutate', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: '{}',
    })
    expect(response.status).toBe(403)
  })

  it('a mutation with no origin evidence is rejected; Sec-Fetch-Site alone passes', async () => {
    const bare = await guardedApp().request('http://rumaq.test/mutate', { method: 'POST' })
    expect(bare.status).toBe(403)
    const fetchSite = await guardedApp().request('http://rumaq.test/mutate', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-origin' },
    })
    expect(fetchSite.status).toBe(200)
  })

  it('a GET passes without any Origin header', async () => {
    const response = await guardedApp().request('http://rumaq.test/read')
    expect(response.status).toBe(200)
  })
})

// W1: behind the TLS proxy the socket URL is http://127.0.0.1:<port> and
// the browser's Origin is the public origin — the guard must accept the
// deployment's claim (configured origin or the proxy's forwarded pair)
// while direct loopback calls keep working.
describe('the same-origin guard behind the TLS proxy (W1)', () => {
  const socketUrl = 'http://127.0.0.1:8787'

  function proxiedApp(publicOrigin?: string): ReturnType<typeof createBaseApp> {
    const log = createLogger({ level: 'error', service: 'http-test' })
    const app = createBaseApp({ log })
    app.use(sameOriginMutations({ publicOrigin }))
    app.post('/mutate', (c) => c.json({ ok: true }))
    return app
  }

  it('a mutation from the public origin passes when the proxy forwards its pair', async () => {
    const response = await proxiedApp().request(`${socketUrl}/mutate`, {
      method: 'POST',
      headers: {
        origin: 'https://rumaq.example',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'rumaq.example',
      },
    })
    expect(response.status).toBe(200)
  })

  it('a configured public origin passes without any forwarded header', async () => {
    const response = await proxiedApp('https://rumaq.example').request(`${socketUrl}/mutate`, {
      method: 'POST',
      headers: { origin: 'https://rumaq.example' },
    })
    expect(response.status).toBe(200)
  })

  it('the forwarded pair never vouches for a different origin', async () => {
    const response = await proxiedApp().request(`${socketUrl}/mutate`, {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'rumaq.example',
      },
    })
    expect(response.status).toBe(403)
  })

  it('a mismatched forwarded pair is refused: the candidate is the pair, not the origin', async () => {
    const response = await proxiedApp().request(`${socketUrl}/mutate`, {
      method: 'POST',
      headers: {
        origin: 'https://rumaq.example',
        'x-forwarded-proto': 'http',
        'x-forwarded-host': 'rumaq.example',
      },
    })
    expect(response.status).toBe(403)
  })

  it('a malformed forwarded pair is ignored (multi-hop, bad scheme); a direct loopback call still passes', async () => {
    const multiHop = await proxiedApp().request(`${socketUrl}/mutate`, {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'rumaq.example, evil.example',
      },
    })
    expect(multiHop.status).toBe(403)
    const badScheme = await proxiedApp().request(`${socketUrl}/mutate`, {
      method: 'POST',
      headers: {
        origin: 'https://evil.example',
        'x-forwarded-proto': 'ftp',
        'x-forwarded-host': 'rumaq.example',
      },
    })
    expect(badScheme.status).toBe(403)
    // Direct loopback: the Origin equals the socket origin, no proxy headers.
    const direct = await proxiedApp().request(`${socketUrl}/mutate`, {
      method: 'POST',
      headers: { origin: socketUrl },
    })
    expect(direct.status).toBe(200)
  })
})

describe('sameOriginMutations allowBearerAdmin (#1189)', () => {
  function bearerApp(allowBearerAdmin?: boolean): ReturnType<typeof createBaseApp> {
    const log = createLogger({ level: 'error', service: 'http-test' })
    const app = createBaseApp({ log })
    app.use(sameOriginMutations({ allowBearerAdmin }))
    app.post('/api/admin/review/test', (c) => c.json({ ok: true }))
    app.post('/api/v1/other', (c) => c.json({ ok: true }))
    return app
  }

  it('allows Bearer without Cookie on /api/admin/* when enabled', async () => {
    const res = await bearerApp(true).request('http://rumaq.test/api/admin/review/test', {
      method: 'POST',
      headers: { authorization: 'Bearer test-token' },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })

  it('rejects Bearer + Cookie without Origin even when enabled', async () => {
    const res = await bearerApp(true).request('http://rumaq.test/api/admin/review/test', {
      method: 'POST',
      headers: { authorization: 'Bearer test-token', cookie: '__Host-rumaq_v2_session=abc' },
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'cross_origin' })
  })

  it('rejects non-/api/admin/* Bearer without Origin when enabled', async () => {
    const res = await bearerApp(true).request('http://rumaq.test/api/v1/other', {
      method: 'POST',
      headers: { authorization: 'Bearer test-token' },
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'cross_origin' })
  })

  it('rejects Bearer without Origin on /api/admin/* when allowBearerAdmin is false or unset', async () => {
    for (const flag of [false, undefined] as const) {
      const res = await bearerApp(flag).request('http://rumaq.test/api/admin/review/test', {
        method: 'POST',
        headers: { authorization: 'Bearer test-token' },
      })
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ error: 'cross_origin' })
    }
  })
})

describe('createBaseApp error cache hygiene', () => {
  it('sets Cache-Control: no-store on 404, 500, and noStoreJson responses', async () => {
    const log = createLogger({ level: 'error', service: 'http-test' })
    const app = createBaseApp({ log })
    app.get('/boom', () => {
      throw new Error('boom')
    })
    app.get('/bad', (c) => noStoreJson(c, { error: 'bad_request' }, 400))

    const notFound = await app.request('http://rumaq.test/missing')
    expect(notFound.status).toBe(404)
    expect(notFound.headers.get('cache-control')).toBe('no-store')

    const failed = await app.request('http://rumaq.test/boom')
    expect(failed.status).toBe(500)
    expect(failed.headers.get('cache-control')).toBe('no-store')

    const bad = await app.request('http://rumaq.test/bad')
    expect(bad.status).toBe(400)
    expect(bad.headers.get('cache-control')).toBe('no-store')
    expect(await bad.json()).toEqual({ error: 'bad_request' })
  })

  it('sets hardened security headers and CSP with optional evidence and OIDC origins', async () => {
    const log = createLogger({ level: 'error', service: 'http-test' })
    const defaultApp = createBaseApp({ log })
    defaultApp.get('/ok', (c) => c.text('ok'))

    const defaultRes = await defaultApp.request('http://rumaq.test/ok')
    expect(defaultRes.status).toBe(200)
    expect(defaultRes.headers.get('x-frame-options')).toBe('DENY')
    expect(defaultRes.headers.get('strict-transport-security')).toBe(
      'max-age=31536000; includeSubDomains'
    )
    const defaultCsp = defaultRes.headers.get('content-security-policy') ?? ''
    expect(defaultCsp).toContain("default-src 'self'")
    expect(defaultCsp).toContain("script-src 'self' https://static.cloudflareinsights.com")
    expect(defaultCsp).toContain("style-src 'self' 'unsafe-inline'")
    expect(defaultCsp).toContain("img-src 'self' data: blob:")
    expect(defaultCsp).toContain("font-src 'self' data:")
    expect(defaultCsp).toContain("connect-src 'self' https://cloudflareinsights.com")
    expect(defaultCsp).toContain("object-src 'none'")
    expect(defaultCsp).toContain("base-uri 'self'")
    expect(defaultCsp).toContain("form-action 'self'")
    expect(defaultCsp).toContain("frame-ancestors 'none'")

    const configuredApp = createBaseApp({
      log,
      evidenceOrigin: 'https://cdn.rumaq.example/public-evidence/',
      oidcOrigin: 'https://auth.rumaq.example/oauth2/authorize',
    })
    configuredApp.get('/ok', (c) => c.text('ok'))
    const configuredRes = await configuredApp.request('http://rumaq.test/ok')
    const configuredCsp = configuredRes.headers.get('content-security-policy') ?? ''
    expect(configuredCsp).toContain("img-src 'self' data: blob: https://cdn.rumaq.example")
    expect(configuredCsp).toContain("form-action 'self' https://auth.rumaq.example")

    const malformedApp = createBaseApp({
      log,
      evidenceOrigin: 'not-a-url',
      oidcOrigin: 'data:text/plain,invalid',
    })
    malformedApp.get('/ok', (c) => c.text('ok'))
    const malformedRes = await malformedApp.request('http://rumaq.test/ok')
    const malformedCsp = malformedRes.headers.get('content-security-policy') ?? ''
    expect(malformedCsp).toContain("img-src 'self' data: blob:;")
    expect(malformedCsp).toContain("form-action 'self';")
  })
})

describe('validator("json") body errors through the base app onError', () => {
  it('maps malformed and empty JSON to 400 bad_request without an error log', async () => {
    const lines: string[] = []
    const app = validationApp(lines)
    for (const body of ['{"reason":', '']) {
      const response = await app.request('http://rumaq.test/json', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      })
      expect(response.status).toBe(400)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.json()).toEqual({
        error: 'bad_request',
        issues: [{ path: '', message: 'Malformed JSON in request body' }],
      })
    }
    expect(lines).toEqual([])
  })

  it('leaves valid and schema-invalid JSON on the existing validation path', async () => {
    const app = validationApp()
    const valid = await app.request('http://rumaq.test/json', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'wrong_price' }),
    })
    expect(valid.status).toBe(200)
    expect(await valid.json()).toEqual({ ok: true, reason: 'wrong_price' })

    const invalid = await app.request('http://rumaq.test/json', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 42 }),
    })
    expect(invalid.status).toBe(400)
    expect(invalid.headers.get('cache-control')).toBe('no-store')
    const invalidBody = (await invalid.json()) as { error: string; issues: unknown[] }
    expect(invalidBody.error).toBe('bad_request')
    expect(invalidBody.issues.length).toBeGreaterThan(0)
  })

  it('accepts a body already parsed by an earlier handler', async () => {
    const log = createLogger({ level: 'error', service: 'http-test', write: () => {} })
    const app = createBaseApp({ log })
    app.post(
      '/json',
      async (c, next) => {
        await c.req.json()
        return next()
      },
      validator('json', v.object({ reason: v.string() }), testValidationHook),
      (c) => c.json({ ok: true, reason: c.req.valid('json').reason })
    )
    const response = await app.request('http://rumaq.test/json', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'expired' }),
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, reason: 'expired' })
  })

  it('maps ambiguous comma Content-Type to 400 bad_request and keeps non-JSON Content-Type behavior', async () => {
    const lines: string[] = []
    const app = validationApp(lines)
    const ambiguous = await app.request('http://rumaq.test/json', {
      method: 'POST',
      headers: { 'content-type': 'application/json, application/json' },
      body: '{}',
    })
    expect(ambiguous.status).toBe(400)
    expect(ambiguous.headers.get('cache-control')).toBe('no-store')
    expect(await ambiguous.json()).toEqual({
      error: 'bad_request',
      issues: [{ path: '', message: 'Invalid Content-Type' }],
    })

    const plain = await app.request('http://rumaq.test/json', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ reason: 'wrong_price' }),
    })
    expect(plain.status).toBe(400)
    expect(plain.headers.get('cache-control')).toBe('no-store')
    const plainBody = (await plain.json()) as { error: string; issues: unknown[] }
    expect(plainBody.error).toBe('bad_request')
    expect(plainBody.issues.length).toBeGreaterThan(0)
    expect(lines).toEqual([])
  })

  it('does not forward an arbitrary HTTPException(400) message', async () => {
    const lines: string[] = []
    const app = validationApp(lines)
    app.post('/custom-message', () => {
      throw new HTTPException(400, { message: 'secret internal detail' })
    })
    const response = await app.request('http://rumaq.test/custom-message', { method: 'POST' })
    expect(response.status).toBe(400)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const text = await response.text()
    expect(text).not.toContain('secret')
    expect(JSON.parse(text)).toEqual({
      error: 'bad_request',
      issues: [{ path: '', message: 'Bad Request' }],
    })
    expect(lines).toEqual([])
  })

  it('preserves a caller-provided HTTPException(400) response with no-store added', async () => {
    const lines: string[] = []
    const app = validationApp(lines)
    app.post('/custom-res', () => {
      throw new HTTPException(400, {
        res: new Response('{"custom":true}', {
          status: 400,
          headers: { 'content-type': 'application/json', 'x-custom-header': 'preserved' },
        }),
      })
    })
    const response = await app.request('http://rumaq.test/custom-res', { method: 'POST' })
    expect(response.status).toBe(400)
    expect(response.headers.get('x-custom-header')).toBe('preserved')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ custom: true })
    expect(lines).toEqual([])
  })

  it('keeps non-400 HTTPException statuses on the existing server-fault path', async () => {
    const lines: string[] = []
    const app = validationApp(lines)
    app.post('/forbidden', () => {
      throw new HTTPException(403, { message: 'forbidden' })
    })
    const response = await app.request('http://rumaq.test/forbidden', { method: 'POST' })
    expect(response.status).toBe(500)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ error: 'internal' })
    expect(lines).toHaveLength(1)
  })
})

describe('shared CSP builder and per-response SSR nonce (#1116)', () => {
  it('builds the strict static policy and adds a nonce to script-src only', () => {
    const staticCsp = buildContentSecurityPolicy({
      evidenceOrigin: 'https://cdn.rumaq.example/public-evidence/',
      oidcOrigin: 'https://auth.rumaq.example/oauth2/authorize',
    })
    expect(staticCsp).toBe(
      "default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://cdn.rumaq.example; font-src 'self' data:; connect-src 'self' https://cloudflareinsights.com; object-src 'none'; base-uri 'self'; form-action 'self' https://auth.rumaq.example; frame-ancestors 'none'"
    )
    expect(staticCsp).not.toContain("'nonce-")

    const nonceCsp = buildContentSecurityPolicy({
      evidenceOrigin: 'https://cdn.rumaq.example/public-evidence/',
      oidcOrigin: 'https://auth.rumaq.example/oauth2/authorize',
      scriptNonce: 'abc123_-XYZ',
    })
    expect(nonceCsp).toContain(
      "script-src 'self' https://static.cloudflareinsights.com 'nonce-abc123_-XYZ';"
    )
    expect(nonceCsp).not.toContain("'unsafe-inline'; script-src")
    const scriptSrc = nonceCsp
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('script-src '))
    expect(scriptSrc).not.toContain("'unsafe-inline'")
    expect(nonceCsp).toContain(
      "img-src 'self' data: blob: https://cdn.rumaq.example; font-src 'self' data:;"
    )
    expect(nonceCsp).toContain("form-action 'self' https://auth.rumaq.example;")
  })

  it('rejects a malformed nonce instead of interpolating it into the header', () => {
    expect(() => buildContentSecurityPolicy({ scriptNonce: "abc'; script-src *" })).toThrow(
      'Invalid CSP script nonce'
    )
  })

  it('generates fresh unpredictable base64url nonces', () => {
    const first = generateCspNonce()
    const second = generateCspNonce()
    expect(first).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(second).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(first).not.toBe(second)
  })

  it('createBaseApp emits the shared static policy and echoes an allocated nonce', async () => {
    const log = createLogger({ level: 'error', service: 'http-test' })
    const app = createBaseApp({
      log,
      evidenceOrigin: 'https://cdn.rumaq.example/public-evidence/',
      oidcOrigin: 'https://auth.rumaq.example/oauth2/authorize',
    })
    app.get('/static', (c) => c.text('ok'))
    app.get('/ssr', (c) => {
      const nonce = allocateCspNonce(c)
      expect(readCspNonce(c)).toBe(nonce)
      // A second allocation on the same response must reuse the first nonce.
      expect(allocateCspNonce(c)).toBe(nonce)
      return c.html(`<script nonce="${nonce}">1</script>`)
    })

    const staticRes = await app.request('http://rumaq.test/static')
    expect(staticRes.headers.get('content-security-policy')).toBe(
      buildContentSecurityPolicy({
        evidenceOrigin: 'https://cdn.rumaq.example/public-evidence/',
        oidcOrigin: 'https://auth.rumaq.example/oauth2/authorize',
      })
    )
    expect(staticRes.headers.get('content-security-policy')).not.toContain("'nonce-")

    const ssrRes = await app.request('http://rumaq.test/ssr')
    const ssrCsp = ssrRes.headers.get('content-security-policy') ?? ''
    const nonceMatch = /'nonce-([A-Za-z0-9+/=_-]+)'/.exec(ssrCsp)
    expect(nonceMatch?.[1]).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(await ssrRes.text()).toContain(`<script nonce="${nonceMatch?.[1]}">1</script>`)
    // One CSP header value (no duplicated policy appended by the middleware).
    expect(ssrCsp.match(/default-src/g)).toHaveLength(1)
    expect(ssrCsp.match(/script-src/g)).toHaveLength(1)

    const secondSsrRes = await app.request('http://rumaq.test/ssr')
    const secondNonce = /'nonce-([A-Za-z0-9+/=_-]+)'/.exec(
      secondSsrRes.headers.get('content-security-policy') ?? ''
    )?.[1]
    expect(secondNonce).toBeTruthy()
    expect(secondNonce).not.toBe(nonceMatch?.[1])
  })

  it('omits CSP on 304 so cached HTML keeps the nonce stored in its original policy', async () => {
    const log = createLogger({ level: 'error', service: 'http-test' })
    const app = createBaseApp({ log })
    app.get('/revalidate', () => new Response(null, { status: 304, headers: { etag: 'W/"x"' } }))

    const res = await app.request('http://rumaq.test/revalidate')
    expect(res.status).toBe(304)
    expect(res.headers.get('content-security-policy')).toBeNull()
    // Non-CSP secure headers still apply to the 304.
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains')
  })
})

describe('serveHttp maxRequestBodySize', () => {
  it('passes the listener body cap to Bun.serve', async () => {
    const log = createLogger({ level: 'error', service: 'http-test', write: () => {} })
    const app = createBaseApp({ log })
    app.post('/echo', async (c) => {
      const text = await c.req.text()
      return c.json({ length: text.length })
    })
    const server = serveHttp(app, { port: 0, maxRequestBodySize: 1_024 })
    try {
      const accepted = await fetch(`${server.url}/echo`, {
        method: 'POST',
        body: 'x'.repeat(512),
      })
      expect(accepted.status).toBe(200)
      expect(await accepted.json()).toEqual({ length: 512 })

      const rejected = await fetch(`${server.url}/echo`, {
        method: 'POST',
        body: 'x'.repeat(2_048),
      })
      expect(rejected.status).toBe(413)
    } finally {
      await server.stop()
    }
  })
})
