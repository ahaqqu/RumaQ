import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  SESSION_COOKIE,
  SESSION_HINT_COOKIE,
  sessionHintCookie,
} from '../../modules/account/helpers'
import type { WebSsrLoaders } from '../../modules/public/web'
import type { ProviderPort } from '../../platform/auth'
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
      '  return {',
      '    html: `<!doctype html><html lang="${input.locale}"><head><title>${input.head.title}</title></head><body><div id="root">SSR</div></body></html>`,',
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
