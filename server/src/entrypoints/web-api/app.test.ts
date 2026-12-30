import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  SESSION_COOKIE,
  SESSION_HINT_COOKIE,
  sessionHintCookie,
} from '../../modules/account/helpers'
import { webRoutes, type WebSsrLoaders } from '../../modules/public/web'
import type { ProviderPort } from '../../platform/auth'
import { createBaseApp } from '../../platform/http'
import { noopLogger } from '../../platform/log'
import { buildWebApiApp } from './app'

const ORIGIN = 'http://rumaq.test'

const stubProvider: ProviderPort = {
  authorizationUrl: () => 'https://issuer.example.invalid/auth',
  exchangeCode: async () => {
    throw new Error('not exercised in web-api app middleware tests')
  },
}

function createTempWebDist(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rumaq-hint-web-dist-'))
  mkdirSync(join(dir, 'client', 'assets'), { recursive: true })
  mkdirSync(join(dir, 'client', '.vite'), { recursive: true })
  mkdirSync(join(dir, 'client', 'privacy'), { recursive: true })
  mkdirSync(join(dir, 'ssr'), { recursive: true })
  writeFileSync(
    join(dir, 'client', 'index.html'),
    '<!doctype html><html lang="id"><body><div id="root"></div></body></html>'
  )
  writeFileSync(join(dir, 'client', 'assets', 'app-abc123.js'), 'console.log("rumaq")')
  writeFileSync(join(dir, 'client', 'sw.js'), 'self.addEventListener("install", () => {})')
  writeFileSync(join(dir, 'client', 'registerSW.js'), 'navigator.serviceWorker.register("/sw.js")')
  writeFileSync(join(dir, 'client', 'workbox-abc123.js'), 'self.workbox = true')
  writeFileSync(join(dir, 'client', 'robots.txt'), 'User-agent: *\nAllow: /\n')
  writeFileSync(
    join(dir, 'client', 'privacy', 'index.html'),
    '<!doctype html><html lang="id"><body>Privacy Static</body></html>'
  )
  writeFileSync(
    join(dir, 'client', '.vite', 'manifest.json'),
    JSON.stringify({
      'index.html': {
        file: 'assets/app-abc123.js',
        isEntry: true,
      },
    })
  )
  writeFileSync(
    join(dir, 'ssr', 'entry-server.js'),
    [
      'export async function renderPublicPage(input) {',
      '  const nonceAttr = input.cspNonce ? ` nonce="${input.cspNonce}"` : "";',
      '  return {',
      '    html: `<!doctype html><html lang="${input.locale}"><head><title>${input.head.title}</title><meta name="description" content="${input.head.description}" /><link rel="canonical" href="${input.head.canonicalPath}" /></head><body><div id="root" data-url="${input.url}" data-status="${input.status ?? 200}">${input.locale}:${input.head.title}</div><script${nonceAttr}>$RC("B:0","S:0")</script></body></html>`,',
      '    status: input.status ?? 200,',
      '  };',
      '}',
    ].join('\n')
  )
  return dir
}

const NEXT_TRANSITION_AT = '2099-01-01T00:00:00.000Z'

const stubLoaders: WebSsrLoaders = {
  getMeta: async () => ({
    data: {
      asOf: '2026-12-01',
      nextTransitionAt: NEXT_TRANSITION_AT,
      enabledPublicStoreCount: 0,
      promoRange: null,
      retailers: [],
    },
    etag: 'W/"meta-1"',
    nextTransitionAt: NEXT_TRANSITION_AT,
  }),
  getHome: async () => ({
    data: {
      scope: {
        regionId: null,
        regionName: null,
        enabledPublicStoreCount: 0,
        asOf: '2026-12-01',
        nextTransitionAt: NEXT_TRANSITION_AT,
        lastCheckedAt: null,
        verifiedOfferCount: 0,
        productCount: 0,
        validUntil: null,
      },
      topDiscount: [],
      endingSoon: [],
      newlyApproved: [],
      campaigns: [],
    },
    etag: 'W/"home-1"',
    nextTransitionAt: NEXT_TRANSITION_AT,
  }),
  queryCampaigns: async () => ({
    data: {
      items: [],
      pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
      meta: { asOf: '2026-12-01', nextTransitionAt: NEXT_TRANSITION_AT },
    },
    etag: 'W/"campaigns-1"',
    nextTransitionAt: NEXT_TRANSITION_AT,
  }),
}

describe('web-api legacy session hint re-plant (#1048 B1, #1150)', () => {
  let tempDist: string

  beforeAll(() => {
    tempDist = createTempWebDist()
  })

  afterAll(() => {
    rmSync(tempDist, { recursive: true, force: true })
  })

  function makeApp(
    opts: { redirectUri?: string; webLoaders?: WebSsrLoaders } = {}
  ): ReturnType<typeof buildWebApiApp> {
    return buildWebApiApp({
      log: noopLogger,
      ready: async () => ({
        ok: true,
        checks: {
          database: true,
          privileges: true,
          migrations: { artifactHead: null, databaseHead: null, ahead: false, behind: false },
        },
      }),
      sql: undefined as unknown as Parameters<typeof buildWebApiApp>[0]['sql'],
      provider: stubProvider,
      redirectUri: opts.redirectUri ?? `${ORIGIN}/account/callback`,
      webDistDir: tempDist,
      webLoaders: opts.webLoaders,
    })
  }

  test('re-plants the hint cookie on a private CSR shell response', async () => {
    const res = await makeApp().request(`${ORIGIN}/watchlist`, {
      headers: { cookie: `${SESSION_COOKIE}=legacy-session-token` },
    })

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.getSetCookie()).toEqual([sessionHintCookie(false)])
  })

  test('request with both the session cookie and the hint adds no hint cookie', async () => {
    const res = await makeApp().request(`${ORIGIN}/watchlist`, {
      headers: { cookie: `${SESSION_COOKIE}=legacy-session-token; ${SESSION_HINT_COOKIE}=1` },
    })

    expect(res.status).toBe(200)
    expect(res.headers.getSetCookie()).toEqual([])
  })

  test('request without the session cookie (guest or hint only) adds no hint cookie', async () => {
    const app = makeApp({ webLoaders: stubLoaders })
    const guestPrivate = await app.request(`${ORIGIN}/watchlist`)
    expect(guestPrivate.status).toBe(200)
    expect(guestPrivate.headers.getSetCookie()).toEqual([])

    const guestPublic = await app.request(`${ORIGIN}/`)
    expect(guestPublic.status).toBe(200)
    expect(guestPublic.headers.getSetCookie()).toEqual([])

    const hintOnly = await app.request(`${ORIGIN}/watchlist`, {
      headers: { cookie: `${SESSION_HINT_COOKIE}=1` },
    })
    expect(hintOnly.status).toBe(200)
    expect(hintOnly.headers.getSetCookie()).toEqual([])
  })

  test('public cacheable SSR responses and their 304s never receive the hint cookie', async () => {
    const app = makeApp({ webLoaders: stubLoaders })
    const legacyCookie = `${SESSION_COOKIE}=legacy-session-token`

    for (const path of ['/', '/campaigns']) {
      const res = await app.request(`${ORIGIN}${path}`, {
        headers: { cookie: legacyCookie },
      })
      expect(res.status, path).toBe(200)
      expect(res.headers.get('cache-control'), path).toMatch(/^public,/)
      expect(res.headers.getSetCookie(), path).toEqual([])
      const etag = res.headers.get('etag')
      expect(etag, path).toBeTruthy()

      const notModified = await app.request(`${ORIGIN}${path}`, {
        headers: { cookie: legacyCookie, 'if-none-match': etag as string },
      })
      expect(notModified.status, path).toBe(304)
      expect(notModified.headers.get('cache-control'), path).toMatch(/^public,/)
      expect(notModified.headers.getSetCookie(), path).toEqual([])
    }
  })

  test('public static assets, prerenders, and probes never receive the hint cookie', async () => {
    const app = makeApp({ webLoaders: stubLoaders })
    const legacyCookie = `${SESSION_COOKIE}=legacy-session-token`

    const asset = await app.request(`${ORIGIN}/assets/app-abc123.js`, {
      headers: { cookie: legacyCookie },
    })
    expect(asset.status).toBe(200)
    expect(asset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(asset.headers.getSetCookie()).toEqual([])

    const encodedAsset = await app.request(`${ORIGIN}/assets/%61pp-abc123.js?cache=1`, {
      headers: { cookie: legacyCookie },
    })
    expect(encodedAsset.status).toBe(200)
    expect(encodedAsset.headers.getSetCookie()).toEqual([])

    // The service worker and registration script answer no-store but are
    // still public static routes.
    for (const [path, cacheControl] of [
      ['/sw.js', 'no-cache, no-store, must-revalidate'],
      ['/registerSW.js', 'no-cache, no-store, must-revalidate'],
    ] as const) {
      const res = await app.request(`${ORIGIN}${path}`, {
        headers: { cookie: legacyCookie },
      })
      expect(res.status, path).toBe(200)
      expect(res.headers.get('cache-control'), path).toBe(cacheControl)
      expect(res.headers.getSetCookie(), path).toEqual([])
    }

    const workbox = await app.request(`${ORIGIN}/workbox-abc123.js`, {
      headers: { cookie: legacyCookie },
    })
    expect(workbox.status).toBe(200)
    expect(workbox.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(workbox.headers.getSetCookie()).toEqual([])

    const robots = await app.request(`${ORIGIN}/robots.txt`, {
      headers: { cookie: legacyCookie },
    })
    expect(robots.status).toBe(200)
    expect(robots.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300')
    expect(robots.headers.getSetCookie()).toEqual([])

    const prerender = await app.request(`${ORIGIN}/privacy`, {
      headers: { cookie: legacyCookie },
    })
    expect(prerender.status).toBe(200)
    expect(prerender.headers.get('cache-control')).toContain('public')
    expect(prerender.headers.getSetCookie()).toEqual([])

    const health = await app.request(`${ORIGIN}/healthz`, {
      headers: { cookie: legacyCookie },
    })
    expect(health.status).toBe(200)
    expect(health.headers.getSetCookie()).toEqual([])
  })

  test('error responses do not re-plant the hint cookie', async () => {
    const res = await makeApp().request(`${ORIGIN}/does-not-exist`, {
      headers: { cookie: `${SESSION_COOKIE}=legacy-session-token` },
    })

    expect(res.status).toBe(404)
    expect(res.headers.getSetCookie()).toEqual([])
  })

  test('unknown and trailing-slash paths stay exact-matched 404s (#1249; localized unknown-path handling tracked in #1122)', async () => {
    const app = makeApp()
    for (const path of [
      '/promos/',
      '/profile/',
      '/campaigns/',
      '/login',
      '/watchlist/extra',
      '/products/a/b',
    ]) {
      const res = await app.request(`${ORIGIN}${path}`)
      expect(res.status, path).toBe(404)
      expect(res.headers.get('cache-control'), path).toBe('no-store')
    }
  })

  test('an https redirectUri plants the Secure hint cookie attribute', async () => {
    const res = await makeApp({ redirectUri: 'https://rumaq.test/account/callback' }).request(
      `${ORIGIN}/watchlist`,
      {
        headers: { cookie: `${SESSION_COOKIE}=legacy-session-token` },
      }
    )

    expect(res.status).toBe(200)
    expect(res.headers.getSetCookie()).toEqual([sessionHintCookie(true)])
    expect(sessionHintCookie(true)).toContain('Secure')
  })
})

describe('web-api unknown route 404 (#1122)', () => {
  let tempDist: string

  beforeAll(() => {
    tempDist = createTempWebDist()
  })

  afterAll(() => {
    rmSync(tempDist, { recursive: true, force: true })
  })

  function makeApp(): ReturnType<typeof buildWebApiApp> {
    return buildWebApiApp({
      log: noopLogger,
      ready: async () => ({
        ok: true,
        checks: {
          database: true,
          privileges: true,
          migrations: { artifactHead: null, databaseHead: null, ahead: false, behind: false },
        },
      }),
      sql: undefined as unknown as Parameters<typeof buildWebApiApp>[0]['sql'],
      provider: stubProvider,
      redirectUri: `${ORIGIN}/account/callback`,
      webDistDir: tempDist,
      webLoaders: stubLoaders,
    })
  }

  test('issue paths return the localized SSR 404 with CSP nonce and no hint cookie', async () => {
    const app = makeApp()
    const legacyCookie = `${SESSION_COOKIE}=legacy-session-token`
    const paths = [
      '/zzzz',
      '/foo/bar',
      '/promos/foo',
      '/products/foo/bar',
      '/watchlist/extra',
      '/login',
    ]

    for (const path of paths) {
      const res = await app.request(`${ORIGIN}${path}`, {
        headers: { cookie: legacyCookie },
      })
      expect(res.status, path).toBe(404)
      expect(res.headers.get('content-type'), path).toContain('text/html')
      expect(res.headers.get('cache-control'), path).toBe('no-store')
      expect(res.headers.get('etag'), path).toBeNull()
      expect(res.headers.getSetCookie(), path).toEqual([])
      const csp = res.headers.get('content-security-policy') ?? ''
      const nonce = /'nonce-([A-Za-z0-9_-]{22})'/.exec(csp)?.[1]
      expect(nonce, path).toBeTruthy()
      const html = await res.text()
      expect(html, path).toContain('<html lang="id">')
      expect(html, path).toContain('<title>Halaman Tidak Ditemukan — RumaQ</title>')
      expect(html, path).toContain(`data-url="${path}"`)
      expect(html, path).toContain('data-status="404"')
      expect(html, path).toContain('id:Halaman Tidak Ditemukan — RumaQ')
      expect(html, path).toContain(`nonce="${nonce as string}"`)
    }

    const enRes = await app.request(`${ORIGIN}/foo/bar?lang=en&fixture=one`, {
      headers: { cookie: legacyCookie },
    })
    expect(enRes.status).toBe(404)
    expect(enRes.headers.get('cache-control')).toBe('no-store')
    expect(enRes.headers.getSetCookie()).toEqual([])
    const enHtml = await enRes.text()
    expect(enHtml).toContain('<html lang="en">')
    expect(enHtml).toContain('<title>Page Not Found — RumaQ</title>')
    expect(enHtml).toContain('en:Page Not Found — RumaQ')
    expect(enHtml).toContain('data-url="/foo/bar?lang=en&fixture=one"')

    // An invalid ?lang= is ignored like an absent one (#1151): the default
    // Indonesian SSR 404 renders instead of a plain-text 400.
    const invalidLang = await app.request(`${ORIGIN}/zzzz?lang=fr`)
    expect(invalidLang.status).toBe(404)
    expect(invalidLang.headers.get('content-type')).toContain('text/html')
    expect(invalidLang.headers.get('cache-control')).toBe('no-store')
    const invalidLangHtml = await invalidLang.text()
    expect(invalidLangHtml).toContain('<html lang="id">')
    expect(invalidLangHtml).toContain('<title>Halaman Tidak Ditemukan — RumaQ</title>')
    expect(invalidLangHtml).toContain('data-url="/zzzz?lang=fr"')
  })

  test('reserved namespaces keep JSON/static/auth responses and never SSR HTML', async () => {
    const app = makeApp()
    for (const path of [
      '/api/v1/does-not-exist',
      '/api/does-not-exist',
      '/healthz/extra',
      '/readyz/extra',
      '/internal/nope',
      '/.well-known/nope',
    ]) {
      const res = await app.request(`${ORIGIN}${path}`)
      expect(res.status, path).toBe(404)
      expect(res.headers.get('content-type'), path).toContain('application/json')
      expect(res.headers.get('cache-control'), path).toBe('no-store')
      expect(await res.json(), path).toEqual({ error: 'not_found' })
      expect(res.headers.get('content-security-policy') ?? '', path).not.toContain('nonce-')
    }

    const account = await app.request(`${ORIGIN}/account/does-not-exist`)
    expect(account.status).toBe(401)
    expect(account.headers.get('content-type')).toContain('application/json')
    expect(account.headers.get('cache-control')).toBe('no-store')
    expect(await account.json()).toEqual({ error: 'unauthorized' })

    const asset = await app.request(`${ORIGIN}/assets/missing-abc123.js`)
    expect(asset.status).toBe(404)
    expect(asset.headers.get('content-type')).toContain('text/plain')
    expect(asset.headers.get('cache-control')).toBe('no-store')
    expect(await asset.text()).toBe('Not Found')

    const assetsExact = await app.request(`${ORIGIN}/assets`)
    expect(assetsExact.status).toBe(404)
    expect(assetsExact.headers.get('cache-control')).toBe('no-store')
    expect(assetsExact.headers.get('content-type')).not.toContain('text/html')

    const health = await app.request(`${ORIGIN}/healthz`)
    expect(health.status).toBe(200)

    // Boundary matching: a web path sharing the /api prefix letters still renders HTML.
    const apiary = await app.request(`${ORIGIN}/apiary`)
    expect(apiary.status).toBe(404)
    expect(apiary.headers.get('content-type')).toContain('text/html')
    expect(await apiary.text()).toContain('<title>Halaman Tidak Ditemukan — RumaQ</title>')

    // Hono routes on the decoded path; an encoded reserved prefix keeps JSON.
    const encodedApi = await app.request(`${ORIGIN}/%61pi/v1/does-not-exist`)
    expect(encodedApi.status).toBe(404)
    expect(encodedApi.headers.get('content-type')).toContain('application/json')
    expect(encodedApi.headers.get('cache-control')).toBe('no-store')
    expect(await encodedApi.json()).toEqual({ error: 'not_found' })
  })

  test('non-GET unknown paths stay JSON with same-origin 404 and cross-origin 403', async () => {
    const app = makeApp()
    for (const [method, path] of [
      ['POST', '/zzzz'],
      ['PUT', '/anything'],
    ] as const) {
      const sameOrigin = await app.request(`${ORIGIN}${path}`, {
        method,
        headers: { origin: ORIGIN },
      })
      expect(sameOrigin.status, `${method} ${path}`).toBe(404)
      expect(sameOrigin.headers.get('content-type'), `${method} ${path}`).toContain(
        'application/json'
      )
      expect(sameOrigin.headers.get('cache-control'), `${method} ${path}`).toBe('no-store')
      expect(await sameOrigin.json(), `${method} ${path}`).toEqual({ error: 'not_found' })

      const crossOrigin = await app.request(`${ORIGIN}${path}`, {
        method,
        headers: { origin: 'https://evil.example' },
      })
      expect(crossOrigin.status, `${method} ${path} cross-origin`).toBe(403)
      expect(crossOrigin.headers.get('content-type'), `${method} ${path}`).toContain(
        'application/json'
      )
      expect(await crossOrigin.json(), `${method} ${path}`).toEqual({ error: 'cross_origin' })
    }
  })

  test('HEAD unknown web paths keep 404 HTML headers with an empty body', async () => {
    const app = makeApp()
    for (const path of ['/zzzz', '/zzzz/']) {
      const res = await app.request(`${ORIGIN}${path}`, { method: 'HEAD' })
      expect(res.status, path).toBe(404)
      expect(res.headers.get('content-type'), path).toContain('text/html')
      expect(res.headers.get('cache-control'), path).toBe('no-store')
      expect(await res.text(), path).toBe('')
    }
  })

  test('trailing-slash paths return the localized CSR shell at 404 without JSON or hint cookies', async () => {
    const app = makeApp()
    const legacyCookie = `${SESSION_COOKIE}=legacy-session-token`
    for (const path of ['/promos/', '/profile/', '/campaigns/', '/zzzz/']) {
      const res = await app.request(`${ORIGIN}${path}`, { headers: { cookie: legacyCookie } })
      expect(res.status, path).toBe(404)
      expect(res.headers.get('content-type'), path).toContain('text/html')
      expect(res.headers.get('cache-control'), path).toBe('no-store')
      expect(res.headers.getSetCookie(), path).toEqual([])
      const html = await res.text()
      expect(html, path).toContain('<html lang="id">')
      expect(html, path).toContain('<div id="root"></div>')
      expect(html, path).not.toContain('data-url=')
      expect(html, path).not.toContain('Halaman Tidak Ditemukan')

      const enRes = await app.request(`${ORIGIN}${path}?lang=en`)
      expect(enRes.status, path).toBe(404)
      expect(enRes.headers.get('cache-control'), path).toBe('no-store')
      expect(await enRes.text(), path).toContain('<html lang="en">')

      for (const lang of ['fr', '', '   ']) {
        const invalidLang = await app.request(`${ORIGIN}${path}?lang=${encodeURIComponent(lang)}`)
        expect(invalidLang.status, `${path}?lang=${lang}`).toBe(404)
        expect(invalidLang.headers.get('cache-control'), path).toBe('no-store')
        expect(await invalidLang.text(), path).toContain('<html lang="id">')
      }
    }
  })
})

describe('web-api public read limits mounting (#1146)', () => {
  let tempDist: string

  beforeAll(() => {
    tempDist = createTempWebDist()
  })

  afterAll(() => {
    rmSync(tempDist, { recursive: true, force: true })
  })

  function buildLimitedApp(
    options: {
      mode?: 'on' | 'off'
      now?: () => number
    } = {}
  ): ReturnType<typeof buildWebApiApp> {
    return buildWebApiApp({
      log: noopLogger,
      ready: async () => ({
        ok: true,
        checks: {
          database: true,
          privileges: true,
          migrations: { artifactHead: null, databaseHead: null, ahead: false, behind: false },
        },
      }),
      sql: undefined as unknown as Parameters<typeof buildWebApiApp>[0]['sql'],
      provider: stubProvider,
      redirectUri: `${ORIGIN}/account/callback`,
      webDistDir: tempDist,
      webLoaders: stubLoaders,
      rateLimits: { mode: options.mode ?? 'on', now: options.now ?? (() => 1_000_000) },
    })
  }

  test('the createBaseApp + webRoutes SSR harness is never limited, while buildWebApiApp is', async () => {
    // Mirrors web/e2e/ssr-csp-server.ts: createBaseApp + webRoutes only.
    const harnessSource = readFileSync(
      resolve(import.meta.dir, '../../../../web/e2e/ssr-csp-server.ts'),
      'utf8'
    )
    expect(harnessSource).toContain('createBaseApp')
    expect(harnessSource).toContain('webRoutes(')
    expect(harnessSource).not.toContain('buildWebApiApp')
    expect(harnessSource).not.toContain('createPublicRateLimits')

    const harnessApp = createBaseApp({ log: noopLogger })
    harnessApp.route(
      '/',
      webRoutes({
        sql: undefined as never,
        webDistDir: tempDist,
        log: noopLogger,
        loaders: stubLoaders,
      })
    )
    for (let i = 0; i < 130; i += 1) {
      const res = await harnessApp.request(`${ORIGIN}/privacy`)
      expect(res.status).toBe(200)
    }

    const limitedApp = buildLimitedApp()
    try {
      for (let i = 0; i < 120; i += 1) {
        const res = await limitedApp.request(`${ORIGIN}/privacy`)
        expect(res.status).toBe(200)
      }
      const limited = await limitedApp.request(`${ORIGIN}/privacy`)
      expect(limited.status).toBe(429)
      expect(limited.headers.get('cache-control')).toBe('no-store')
      const retryAfter = Number(limited.headers.get('retry-after'))
      expect(Number.isInteger(retryAfter)).toBe(true)
      expect(retryAfter).toBeGreaterThanOrEqual(1)
      expect(retryAfter).toBeLessThanOrEqual(60)
    } finally {
      await limitedApp.searchTerms.dispose()
      limitedApp.rateLimits.dispose()
    }
  })

  test('mode off opts the app out of the public limiter', async () => {
    const offApp = buildLimitedApp({ mode: 'off' })
    try {
      for (let i = 0; i < 130; i += 1) {
        const res = await offApp.request(`${ORIGIN}/privacy`)
        expect(res.status).toBe(200)
      }
    } finally {
      await offApp.searchTerms.dispose()
      offApp.rateLimits.dispose()
    }
  })
})
