import { describe, expect, it } from 'bun:test'
import { createBaseApp, noStoreJson, sameOriginMutations } from './index'
import { createLogger } from '../log'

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
