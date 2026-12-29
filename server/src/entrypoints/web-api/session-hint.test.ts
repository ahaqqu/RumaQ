import { describe, expect, test } from 'bun:test'
import { Hono } from 'hono'
import { SESSION_COOKIE, sessionHintCookie } from '../../modules/account/helpers'
import { markSessionHintPrivate, privateNoStore } from '../../platform/http'
import {
  allowsSessionHintCookie,
  isPublicOrStaticPath,
  legacySessionHintBridge,
} from './session-hint'

describe('allowsSessionHintCookie', () => {
  const cases: Array<{ label: string; header: string | null; expected: boolean }> = [
    { label: 'private alone', header: 'private', expected: true },
    { label: 'no-store alone', header: 'no-store', expected: true },
    { label: 'private and no-store', header: 'private, no-store', expected: true },
    { label: 'private with a quoted field', header: 'private="Set-Cookie"', expected: true },
    {
      label: 'service worker header keeps no-store',
      header: 'no-cache, no-store, must-revalidate',
      expected: true,
    },
    { label: 'no-store wins over max-age', header: 'no-store, max-age=60', expected: true },
    { label: 'Public', header: 'Public, max-age=60', expected: false },
    { label: 's-maxage alone', header: 's-maxage=60', expected: false },
    {
      label: 'immutable',
      header: 'public, max-age=31536000, immutable',
      expected: false,
    },
    { label: 'mixed case PRIVATE', header: 'PRIVATE', expected: true },
    { label: 'mixed case No-Store', header: 'No-Store', expected: true },
    { label: 'mixed case S-MaxAge', header: 'S-MaxAge=60', expected: false },
    { label: 'mixed case Immutable', header: 'Immutable', expected: false },
    { label: 'max-age=0 alone', header: 'max-age=0', expected: false },
    { label: 'no-cache alone', header: 'no-cache', expected: false },
    {
      label: 'WIB boundary public header',
      header: 'public, max-age=0, s-maxage=0, must-revalidate',
      expected: false,
    },
    { label: 'missing header', header: null, expected: false },
    { label: 'empty header', header: '', expected: false },
    { label: 'whitespace header', header: '   ', expected: false },
    { label: 'private + public (deny wins)', header: 'private, public', expected: false },
    { label: 'no-store + s-maxage (deny wins)', header: 'no-store, s-maxage=60', expected: false },
    { label: 'private + immutable (deny wins)', header: 'private, immutable', expected: false },
    {
      label: 'mixed-case private + s-maxage (deny wins)',
      header: 'Private, S-MaxAge=30',
      expected: false,
    },
  ]

  for (const testCase of cases) {
    test(testCase.label, () => {
      expect(allowsSessionHintCookie(testCase.header)).toBe(testCase.expected)
    })
  }
})

describe('isPublicOrStaticPath', () => {
  const cases: Array<{ label: string; path: string; expected: boolean }> = [
    { label: 'prefix /api/v1/*', path: '/api/v1/meta', expected: true },
    { label: 'prefix /assets/*', path: '/assets/app-abc123.js', expected: true },
    { label: 'prefix /workbox-*', path: '/workbox-abc123.js', expected: true },
    { label: 'prefix /.well-known/*', path: '/.well-known/assetlinks.json', expected: true },
    {
      label: 'prefix /.well-known/acme-challenge/*',
      path: '/.well-known/acme-challenge/token',
      expected: true,
    },
    { label: 'exact /healthz', path: '/healthz', expected: true },
    { label: 'exact /readyz', path: '/readyz', expected: true },
    { label: 'exact /sw.js', path: '/sw.js', expected: true },
    { label: 'exact /registerSW.js', path: '/registerSW.js', expected: true },
    { label: 'query stripped', path: '/assets/app-abc123.js?cache=1', expected: true },
    { label: 'query on exact path', path: '/healthz?probe=1', expected: true },
    { label: 'fragment stripped', path: '/assets/app-abc123.js#frag', expected: true },
    { label: 'encoded prefix', path: '/%61pi/v1/meta', expected: true },
    { label: 'encoded slash inside prefix', path: '/api/v1%2Fmeta', expected: true },
    { label: 'encoded asset filename', path: '/assets/%61pp-abc123.js', expected: true },
    { label: 'case-sensitive /API/v1', path: '/API/v1/meta', expected: false },
    { label: 'case-sensitive exact', path: '/Healthz', expected: false },
    { label: 'case-sensitive /Assets', path: '/Assets/app.js', expected: false },
    { label: 'private CSR shell', path: '/watchlist', expected: false },
    { label: 'private account route', path: '/account/me', expected: false },
    { label: 'private admin route', path: '/api/admin/review/queues', expected: false },
    { label: 'root path', path: '/', expected: false },
    { label: 'prefix boundary /api/v1', path: '/api/v1', expected: false },
    { label: 'prefix boundary /assets', path: '/assets', expected: false },
    { label: 'prefix boundary /assetsx', path: '/assetsx/app.js', expected: false },
    { label: 'exact child /healthz/extra', path: '/healthz/extra', expected: false },
    { label: 'exact trailing slash', path: '/healthz/', expected: false },
    { label: 'malformed percent escape', path: '/%E0%A4%A', expected: false },
  ]

  for (const testCase of cases) {
    test(testCase.label, () => {
      expect(isPublicOrStaticPath(testCase.path)).toBe(testCase.expected)
    })
  }
})

const LEGACY_COOKIE = `${SESSION_COOKIE}=legacy-session-token`

function jsonResponse(body: unknown, cacheControl?: string): Response {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (cacheControl !== undefined) {
    headers['cache-control'] = cacheControl
  }
  return new Response(JSON.stringify(body), { status: 200, headers })
}

function makeBridgeApp(): Hono {
  const app = new Hono()
  app.use(legacySessionHintBridge({ secure: false }))
  app.get('/unmarked', () => jsonResponse({ ok: true }, 'no-store'))
  app.get('/marked', (c) => {
    markSessionHintPrivate(c)
    return jsonResponse({ ok: true }, 'no-store')
  })
  app.get('/private-no-store', privateNoStore(), (c) => c.json({ ok: true }))
  app.get('/marked-public', (c) => {
    markSessionHintPrivate(c)
    return jsonResponse({ ok: true }, 'public, max-age=60')
  })
  app.get('/assets/marked', (c) => {
    markSessionHintPrivate(c)
    return jsonResponse({ ok: true }, 'no-store')
  })
  app.get('/marked-304', (c) => {
    markSessionHintPrivate(c)
    return new Response(null, {
      status: 304,
      headers: { 'cache-control': 'private, no-store' },
    })
  })
  app.get('/marked-existing-hint', (c) => {
    markSessionHintPrivate(c)
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        'set-cookie': sessionHintCookie(false),
      },
    })
  })
  return app
}

describe('legacySessionHintBridge', () => {
  test('requires the private-surface marker even on a no-store response', async () => {
    const app = makeBridgeApp()

    const unmarked = await app.request('http://rumaq.test/unmarked', {
      headers: { cookie: LEGACY_COOKIE },
    })
    expect(unmarked.status).toBe(200)
    expect(unmarked.headers.get('cache-control')).toBe('no-store')
    expect(unmarked.headers.getSetCookie()).toEqual([])

    const marked = await app.request('http://rumaq.test/marked', {
      headers: { cookie: LEGACY_COOKIE },
    })
    expect(marked.status).toBe(200)
    expect(marked.headers.getSetCookie()).toEqual([sessionHintCookie(false)])

    const privateRoute = await app.request('http://rumaq.test/private-no-store', {
      headers: { cookie: LEGACY_COOKIE },
    })
    expect(privateRoute.status).toBe(200)
    expect(privateRoute.headers.getSetCookie()).toEqual([sessionHintCookie(false)])
  })

  test('marker does not override the cache guard, path guard, 304, or existing hint', async () => {
    const app = makeBridgeApp()
    const headers = { cookie: LEGACY_COOKIE }

    const markedPublic = await app.request('http://rumaq.test/marked-public', { headers })
    expect(markedPublic.status).toBe(200)
    expect(markedPublic.headers.getSetCookie()).toEqual([])

    const markedAsset = await app.request('http://rumaq.test/assets/marked', { headers })
    expect(markedAsset.status).toBe(200)
    expect(markedAsset.headers.getSetCookie()).toEqual([])

    const notModified = await app.request('http://rumaq.test/marked-304', { headers })
    expect(notModified.status).toBe(304)
    expect(notModified.headers.getSetCookie()).toEqual([])

    const existingHint = await app.request('http://rumaq.test/marked-existing-hint', { headers })
    expect(existingHint.status).toBe(200)
    expect(existingHint.headers.getSetCookie()).toEqual([sessionHintCookie(false)])

    const guest = await app.request('http://rumaq.test/marked')
    expect(guest.status).toBe(200)
    expect(guest.headers.getSetCookie()).toEqual([])
  })
})
