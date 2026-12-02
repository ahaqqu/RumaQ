import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import { makePublishedOffer } from '../../../test-support/fixtures/registry'
import { describePg, pgDb } from '../../../test-support/pg'
import { newId } from '../../domain'
import type { ProviderPort } from '../../platform/auth'
import { noopLogger } from '../../platform/log'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import type { StoragePort } from '../../platform/storage/port'
import type { CurrentOfferRead } from '../../core/publication'
import { buildWebApiApp } from '../../entrypoints/web-api/app'
import {
  computePublicTtlSeconds,
  hasWebDist,
  matchesIfNoneMatch,
  publicCacheControl,
  resolveSafeSubpath,
  webRoutes,
} from './web'

const REAL_WEB_DIST = resolve(import.meta.dir, '..', '..', '..', '..', 'web', 'dist')

function createTempWebDist(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rumaq-web-dist-'))
  mkdirSync(join(dir, 'client', 'assets'), { recursive: true })
  mkdirSync(join(dir, 'client', '.vite'), { recursive: true })
  mkdirSync(join(dir, 'client', 'privacy'), { recursive: true })
  mkdirSync(join(dir, 'client', 'credits'), { recursive: true })
  mkdirSync(join(dir, 'client', 'promos'), { recursive: true })
  mkdirSync(join(dir, 'ssr'), { recursive: true })

  writeFileSync(
    join(dir, 'client', 'index.html'),
    '<!doctype html><html><body><div id="root"></div></body></html>'
  )
  writeFileSync(join(dir, 'client', 'assets', 'app-abc123.js'), 'console.log("rumaq")')
  writeFileSync(join(dir, 'client', 'assets', 'app-abc123.css'), 'body{margin:0}')
  writeFileSync(join(dir, 'client', 'sw.js'), 'self.addEventListener("install", () => {})')
  writeFileSync(join(dir, 'client', 'registerSW.js'), 'navigator.serviceWorker.register("/sw.js")')
  writeFileSync(join(dir, 'client', 'manifest.webmanifest'), '{"name":"RumaQ"}')
  writeFileSync(
    join(dir, 'client', 'privacy', 'index.html'),
    '<!doctype html><html><body>Privacy Static</body></html>'
  )
  writeFileSync(
    join(dir, 'client', 'credits', 'index.html'),
    '<!doctype html><html><body>Credits Static</body></html>'
  )
  writeFileSync(
    join(dir, 'client', 'promos', 'index.html'),
    '<!doctype html><html><body>Promos Static</body></html>'
  )
  writeFileSync(
    join(dir, 'client', '.vite', 'manifest.json'),
    JSON.stringify({
      'index.html': {
        file: 'assets/app-abc123.js',
        css: ['assets/app-abc123.css'],
        isEntry: true,
      },
    })
  )
  writeFileSync(
    join(dir, 'ssr', 'entry-server.js'),
    [
      'export async function renderPublicPage(input) {',
      '  if (input.url.includes("trigger-render-error")) {',
      '    throw new Error("boom");',
      '  }',
      '  const json = JSON.stringify(input.dehydratedState ?? null).replaceAll("<", "\\\\u003c");',
      '  const html = `<!doctype html><html lang="${input.locale}"><head><title>${input.head.title}</title></head><body><div id="root" data-url="${input.url}">SSR</div><script id="__RUMAQ_SSR_STATE__" type="application/json">${json}</script></body></html>`;',
      '  return { html, status: input.status ?? 200 };',
      '}',
    ].join('\n')
  )
  return dir
}

const dummySql = undefined as unknown as Parameters<typeof webRoutes>[0]['sql']
const dummyProvider = {} as ProviderPort

describe('webRoutes SSR, CSR, static assets & cache headers', () => {
  let tempDist: string

  beforeAll(() => {
    tempDist = createTempWebDist()
  })

  afterAll(() => {
    rmSync(tempDist, { recursive: true, force: true })
  })

  test('helper unit checks: WIB TTL clamp, ETag matching, and path traversal guard', () => {
    const nowMs = Date.parse('2026-12-01T16:59:30.000Z') // 30s before 17:00Z (00:00 WIB)
    expect(computePublicTtlSeconds('2026-12-01T17:00:00.000Z', nowMs)).toBe(30)
    expect(computePublicTtlSeconds('2026-12-02T17:00:00.000Z', nowMs)).toBe(60)
    expect(computePublicTtlSeconds('2026-12-01T16:59:00.000Z', nowMs)).toBe(0)
    expect(computePublicTtlSeconds('invalid', nowMs)).toBe(0)

    expect(publicCacheControl(45)).toBe('public, max-age=45, s-maxage=45')
    expect(publicCacheControl(0)).toBe('public, max-age=0, s-maxage=0, must-revalidate')

    expect(matchesIfNoneMatch('W/"abc"', 'W/"abc"')).toBe(true)
    expect(matchesIfNoneMatch('"other", W/"abc"', 'W/"abc"')).toBe(true)
    expect(matchesIfNoneMatch('*', 'W/"abc"')).toBe(true)
    expect(matchesIfNoneMatch('W/"xyz"', 'W/"abc"')).toBe(false)

    const assetsRoot = join(tempDist, 'client', 'assets')
    expect(resolveSafeSubpath(assetsRoot, 'app-abc123.js')).toBe(join(assetsRoot, 'app-abc123.js'))
    expect(resolveSafeSubpath(assetsRoot, '../index.html')).toBeNull()
    expect(resolveSafeSubpath(assetsRoot, '%2e%2e/index.html')).toBeNull()
    expect(resolveSafeSubpath(assetsRoot, 'app%00.js')).toBeNull()
    expect(resolveSafeSubpath(assetsRoot, '')).toBeNull()
  })

  test('serves SSR routes with WIB-clamped Cache-Control, ETag, 304, and zero Cookie reliance', async () => {
    const offerId = newId()
    const offerVersionId = newId()
    const campaignRevisionId = newId()
    const storeSourceId = newId()
    const regionId = newId()
    const sampleOffer: CurrentOfferRead = {
      offerId,
      offerVersionId,
      publishedByBatchId: newId(),
      campaignRevisionId,
      storeSourceId,
      validFrom: '2026-12-01',
      validUntil: '2026-12-10',
      memberRequired: true,
      multiBuyQuantity: null,
      multiBuyTotal: null,
      quantityLimit: null,
      referenceBasis: null,
      referenceAmount: null,
      priceBasis: 'member',
      priceAmount: '12500',
      regionIds: [regionId],
      evidenceSha256Hex: ['ab'.repeat(32)],
    }

    const fixedNow = new Date('2026-12-01T16:59:15.000Z') // 45s before WIB midnight
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      now: () => fixedNow,
      loadCurrentOffers: async () => ({
        rows: [sampleOffer],
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
      }),
    })

    const homeRes = await app.request('http://rumaq.test/', {
      headers: {
        cookie: '__Host-rumaq_v2_session=secret-session',
        authorization: 'Bearer secret-token',
      },
    })
    expect(homeRes.status).toBe(200)
    expect(homeRes.headers.get('content-type')).toContain('text/html')
    expect(homeRes.headers.get('cache-control')).toBe('public, max-age=45, s-maxage=45')
    expect(homeRes.headers.get('vary')).toBe('Accept-Encoding')
    const etag = homeRes.headers.get('etag')
    expect(etag).toMatch(/^W\/"[0-9a-f]{24}"$/)

    const homeHtml = await homeRes.text()
    expect(homeHtml).toContain(offerId)
    expect(homeHtml).not.toContain('secret-session')
    expect(homeHtml).not.toContain('secret-token')

    // 304 Not Modified on matching If-None-Match
    const notModified = await app.request('http://rumaq.test/', {
      headers: { 'if-none-match': etag as string },
    })
    expect(notModified.status).toBe(304)
    expect(notModified.headers.get('etag')).toBe(etag)
    expect(notModified.headers.get('cache-control')).toBe('public, max-age=45, s-maxage=45')

    // Campaign detail 200 vs unknown UUID 404 no-store vs malformed ID 404 no-store
    const campaignOk = await app.request(`http://rumaq.test/campaigns/${campaignRevisionId}`)
    expect(campaignOk.status).toBe(200)
    expect(campaignOk.headers.get('cache-control')).toBe('public, max-age=45, s-maxage=45')

    const campaignMissing = await app.request(`http://rumaq.test/campaigns/${newId()}`)
    expect(campaignMissing.status).toBe(404)
    expect(campaignMissing.headers.get('cache-control')).toBe('no-store')

    const campaignBadId = await app.request('http://rumaq.test/campaigns/not-a-uuid-probe')
    expect(campaignBadId.status).toBe(404)
    expect(campaignBadId.headers.get('cache-control')).toBe('no-store')
    const badIdHtml = await campaignBadId.text()
    expect(badIdHtml).toContain('data-url="/404"')
    expect(badIdHtml).not.toContain('not-a-uuid-probe')

    // Locale query param (?lang=en) preserved in canonicalUrl even without regionId
    const enHome = await app.request('http://rumaq.test/?lang=en')
    expect(enHome.status).toBe(200)
    expect(await enHome.text()).toContain('data-url="/?lang=en"')

    // Product detail 200 vs unknown UUID 404 no-store
    const productOk = await app.request(`http://rumaq.test/products/${offerId}`)
    expect(productOk.status).toBe(200)
    const productMissing = await app.request(`http://rumaq.test/products/${newId()}`)
    expect(productMissing.status).toBe(404)
    expect(productMissing.headers.get('cache-control')).toBe('no-store')

    // Invalid query parameter -> 400 no-store
    const badQuery = await app.request('http://rumaq.test/?regionId=invalid')
    expect(badQuery.status).toBe(400)
    expect(badQuery.headers.get('cache-control')).toBe('no-store')
  })

  test('serves zero-second TTL at WIB midnight and 500 no-store on SSR throw', async () => {
    const midnightNow = new Date('2026-12-01T17:00:00.000Z')
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      now: () => midnightNow,
      loadCurrentOffers: async () => ({
        rows: [],
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
      }),
    })

    const atMidnight = await app.request('http://rumaq.test/campaigns')
    expect(atMidnight.status).toBe(200)
    expect(atMidnight.headers.get('cache-control')).toBe(
      'public, max-age=0, s-maxage=0, must-revalidate'
    )
  })

  test('SSR exception inside renderPublicPage returns 500 with Cache-Control: no-store', async () => {
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      loadCurrentOffers: async () => ({
        rows: [
          {
            offerId: newId(),
            offerVersionId: newId(),
            publishedByBatchId: newId(),
            campaignRevisionId: newId(),
            storeSourceId: newId(),
            validFrom: '2026-12-01',
            validUntil: '2026-12-10',
            memberRequired: false,
            multiBuyQuantity: null,
            multiBuyTotal: null,
            quantityLimit: null,
            referenceBasis: null,
            referenceAmount: null,
            priceBasis: 'shelf',
            priceAmount: '10000',
            regionIds: [],
            evidenceSha256Hex: [],
          },
        ],
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
      }),
    })
    // Temporarily write a throwing SSR module in a separate dist dir
    const errDist = createTempWebDist()
    const errorCalls: Array<{ msg: string; fields?: Record<string, unknown> }> = []
    const spyLog = {
      ...noopLogger,
      error: (msg: string, fields?: Record<string, unknown>) => {
        errorCalls.push({ msg, fields })
      },
    }
    try {
      writeFileSync(
        join(errDist, 'ssr', 'entry-server.js'),
        'export async function renderPublicPage() { throw new Error("render boom") }'
      )
      const errApp = webRoutes({
        sql: dummySql,
        webDistDir: errDist,
        log: spyLog,
        loadCurrentOffers: async () => ({
          rows: [],
          nextTransitionAt: '2026-12-01T17:00:00.000Z',
        }),
      })
      const res = await errApp.request('http://rumaq.test/')
      expect(res.status).toBe(500)
      expect(res.headers.get('cache-control')).toBe('no-store')

      const res404Err = await errApp.request('http://rumaq.test/campaigns/not-a-uuid')
      expect(res404Err.status).toBe(500)
      expect(res404Err.headers.get('cache-control')).toBe('no-store')
      expect(errorCalls.length).toBe(2)
    } finally {
      rmSync(errDist, { recursive: true, force: true })
    }
    expect(app).toBeDefined()
  })

  test('serves prerendered static pages, strict CSR private routes, /sw.js, and safe /assets/*', async () => {
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      loadCurrentOffers: async () => ({
        rows: [],
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
      }),
    })

    for (const staticRoute of ['/privacy', '/credits', '/promos']) {
      const res = await app.request(`http://rumaq.test${staticRoute}`)
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300')
      const etag = res.headers.get('etag')
      expect(etag).toBeTruthy()
      const res304 = await app.request(`http://rumaq.test${staticRoute}`, {
        headers: { 'if-none-match': etag as string },
      })
      expect(res304.status).toBe(304)
    }

    for (const csrRoute of [
      '/watchlist',
      '/shopping',
      '/profile',
      '/household',
      '/household/pantry',
      '/admin',
      '/admin/queues',
    ]) {
      const res = await app.request(`http://rumaq.test${csrRoute}`)
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      expect(await res.text()).toContain('<div id="root"></div>')
    }

    const assetOk = await app.request('http://rumaq.test/assets/app-abc123.js')
    expect(assetOk.status).toBe(200)
    expect(assetOk.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')

    const traversal = await app.request('http://rumaq.test/assets/%2e%2e%2findex.html')
    expect(traversal.status).toBe(404)
    expect(traversal.headers.get('cache-control')).toBe('no-store')

    const sw = await app.request('http://rumaq.test/sw.js')
    expect(sw.status).toBe(200)
    expect(sw.headers.get('cache-control')).toBe('no-cache, no-store, must-revalidate')
  })

  test('real built web/dist works when present on disk', async () => {
    if (!hasWebDist(REAL_WEB_DIST)) {
      return
    }
    const app = webRoutes({
      sql: dummySql,
      webDistDir: REAL_WEB_DIST,
      loadCurrentOffers: async () => ({
        rows: [],
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
      }),
    })
    const res = await app.request('http://rumaq.test/')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('Promo Terverifikasi')
    expect(html).toContain('id="__RUMAQ_SSR_STATE__"')
    const manifest = JSON.parse(
      readFileSync(join(REAL_WEB_DIST, 'client', '.vite', 'manifest.json'), 'utf8')
    ) as Record<string, { file: string }>
    const assetPath = manifest['index.html'].file
    const assetRes = await app.request(`http://rumaq.test/${assetPath}`)
    expect(assetRes.status).toBe(200)
    expect(assetRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
  })
})

describePg('webRoutes + buildWebApiApp single-hop PG SSR integration', () => {
  let fakeS3: FakeS3
  let storage: StoragePort

  beforeAll(async () => {
    fakeS3 = await startFakeS3()
    const config = {
      endpoint: fakeS3.url,
      publicBucket: 'evidence-public-test',
      privateBucket: 'evidence-private-test',
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key',
    }
    storage = createR2Storage(createR2Client(config), config)
  })

  afterAll(async () => {
    await fakeS3.stop()
  })

  test('renders published PG offer via single-hop core/publication and preserves API routes', async () => {
    const db = pgDb()
    const now = new Date()
    const todayWib = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now)
    const nextMonthWib = '2099-12-31'

    const pub = await makePublishedOffer(db, storage, {
      validDuring: { lower: todayWib, upper: nextMonthWib },
    })

    const distDir = hasWebDist(REAL_WEB_DIST) ? REAL_WEB_DIST : createTempWebDist()
    const createdTemp = distDir !== REAL_WEB_DIST
    try {
      const app = buildWebApiApp({
        log: noopLogger,
        ready: async () => ({
          ok: true,
          checks: {
            database: true,
            privileges: true,
            migrations: { artifactHead: null, databaseHead: null, ahead: false, behind: false },
          },
        }),
        sql: db.app,
        provider: dummyProvider,
        redirectUri: 'http://localhost:8095/account/callback',
        webDistDir: distDir,
      })

      const health = await app.request('http://rumaq.test/healthz')
      expect(health.status).toBe(200)

      const home = await app.request('http://rumaq.test/')
      expect(home.status).toBe(200)
      const homeHtml = await home.text()
      expect(homeHtml).toContain(pub.offerId)

      const campaign = await app.request(`http://rumaq.test/campaigns/${pub.campaignRevisionId}`)
      expect(campaign.status).toBe(200)
      expect(await campaign.text()).toContain(pub.offerId)

      const unknownCampaign = await app.request(`http://rumaq.test/campaigns/${newId()}`)
      expect(unknownCampaign.status).toBe(404)
      expect(unknownCampaign.headers.get('cache-control')).toBe('no-store')
    } finally {
      if (createdTemp) {
        rmSync(distDir, { recursive: true, force: true })
      }
    }
  })
})
