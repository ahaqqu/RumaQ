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
import type {
  PublicCampaignDetailResponse,
  PublicCampaignSummary,
  PublicCampaignsResponse,
  PublicHomeResponse,
  PublicMetaResponse,
  PublicOffer,
  PublicProductDetailResponse,
} from '../../core/publication'
import { buildWebApiApp } from '../../entrypoints/web-api/app'
import {
  computePublicTtlSeconds,
  hasWebDist,
  matchesIfNoneMatch,
  publicCacheControl,
  resolveSafeSubpath,
  webRoutes,
  type WebSsrLoaders,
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
    '<!doctype html><html lang="id"><body><div id="root"></div></body></html>'
  )
  writeFileSync(join(dir, 'client', 'assets', 'app-abc123.js'), 'console.log("rumaq")')
  writeFileSync(join(dir, 'client', 'assets', 'app-abc123.css'), 'body{margin:0}')
  writeFileSync(join(dir, 'client', 'sw.js'), 'self.addEventListener("install", () => {})')
  writeFileSync(join(dir, 'client', 'registerSW.js'), 'navigator.serviceWorker.register("/sw.js")')
  writeFileSync(join(dir, 'client', 'manifest.webmanifest'), '{"name":"RumaQ"}')
  writeFileSync(
    join(dir, 'client', 'logo-rumaq-v3.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg"/>'
  )
  for (const [route, label] of [
    ['privacy', 'Privacy'],
    ['credits', 'Credits'],
    ['promos', 'Promos'],
  ] as const) {
    writeFileSync(
      join(dir, 'client', route, 'index.html'),
      `<!doctype html><html lang="id"><body>${label} Static</body></html>`
    )
    mkdirSync(join(dir, 'client', route, 'en'), { recursive: true })
    writeFileSync(
      join(dir, 'client', route, 'en', 'index.html'),
      `<!doctype html><html lang="en"><body>${label} Static EN</body></html>`
    )
  }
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
      '  const canonicalHref = input.publicOrigin ? `${input.publicOrigin.replace(/\\/+$/, "")}${input.head.canonicalPath}` : input.head.canonicalPath;',
      '  const json = JSON.stringify(input.dehydratedState ?? null).replaceAll("<", "\\\\u003c");',
      '  const html = `<!doctype html><html lang="${input.locale}"><head><title>${input.head.title}</title><link rel="canonical" href="${canonicalHref}" /><meta property="og:type" content="website" /><meta property="og:site_name" content="RumaQ" /><meta property="og:title" content="${input.head.title}" /><meta property="og:description" content="${input.head.description}" /><meta property="og:url" content="${canonicalHref}" /><link rel="icon" type="image/svg+xml" href="/logo-rumaq-v3.svg" /><link rel="manifest" href="/manifest.webmanifest" /><script id="vite-plugin-pwa:register-sw" src="/registerSW.js" defer></script></head><body><div id="root" data-url="${input.url}">SSR</div><script id="__RUMAQ_SSR_STATE__" type="application/json">${json}</script></body></html>`;',
      '  return { html, status: input.status ?? 200 };',
      '}',
    ].join('\n')
  )
  return dir
}

const dummySql = undefined as unknown as Parameters<typeof webRoutes>[0]['sql']
const dummyProvider = {} as ProviderPort

function createStubLoaders(opts: {
  nextTransitionAt: string
  offers?: PublicOffer[]
  campaignId?: string
  productId?: string
}): WebSsrLoaders {
  const offers = opts.offers ?? []
  const campaignId = opts.campaignId ?? newId()
  const productId = opts.productId ?? newId()
  const campaignSummary: PublicCampaignSummary = {
    campaignId,
    campaignRevisionId: newId(),
    storeSourceId: newId(),
    storeName: 'Superindo',
    retailerId: newId(),
    retailerSlug: 'superindo',
    retailerName: 'Superindo',
    sourceCampaignRef: 'ref-1',
    title: 'Katalog Mingguan',
    validFrom: '2026-12-01',
    validUntil: '2026-12-10',
    validUntilInclusive: '2026-12-09',
    status: 'current',
    pageCount: 1,
    verifiedOfferCount: offers.length,
    coverEvidence: null,
    createdAt: '2026-12-01T00:00:00.000Z',
  }

  const metaData: PublicMetaResponse = {
    asOf: '2026-12-01',
    nextTransitionAt: opts.nextTransitionAt,
    enabledPublicStoreCount: 1,
    promoRange: null,
    retailers: [],
  }

  const homeData: PublicHomeResponse = {
    scope: {
      regionId: null,
      regionName: null,
      enabledPublicStoreCount: 1,
      asOf: '2026-12-01',
      nextTransitionAt: opts.nextTransitionAt,
      lastCheckedAt: null,
      verifiedOfferCount: offers.length,
      productCount: new Set(offers.map((offer) => offer.product.id)).size,
      validUntil: null,
    },
    topDiscount: [],
    endingSoon: offers,
    newlyApproved: offers,
    campaigns: offers.length > 0 ? [campaignSummary] : [],
  }

  const campaignsData: PublicCampaignsResponse = {
    items: offers.length > 0 ? [campaignSummary] : [],
    pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
    meta: { asOf: '2026-12-01', nextTransitionAt: opts.nextTransitionAt },
  }

  return {
    getMeta: async () => ({
      data: metaData,
      etag: 'W/"meta-1"',
      nextTransitionAt: opts.nextTransitionAt,
    }),
    getHome: async () => ({
      data: homeData,
      etag: 'W/"home-1"',
      nextTransitionAt: opts.nextTransitionAt,
    }),
    queryCampaigns: async () => ({
      data: campaignsData,
      etag: 'W/"campaigns-1"',
      nextTransitionAt: opts.nextTransitionAt,
    }),
    getCampaignById: async ({ campaignId: reqId }) => {
      if (reqId !== campaignId) return null
      const data: PublicCampaignDetailResponse = {
        status: 'current',
        campaign: campaignSummary,
        pages: [],
        offers,
        pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
        meta: { asOf: '2026-12-01', nextTransitionAt: opts.nextTransitionAt },
      }
      return { data, etag: 'W/"camp-1"', nextTransitionAt: opts.nextTransitionAt }
    },
    getProductById: async ({ productId: reqId }) => {
      if (reqId !== productId) return null
      const data: PublicProductDetailResponse = {
        status: 'current',
        product: offers[0]?.product ?? {
          id: productId,
          name: 'Produk Uji',
          brand: 'Merk Uji',
          sizeLabel: '1 L',
          packLabel: null,
          variant: null,
          categorySlug: null,
          image: null,
        },
        currentOffers: offers,
        lastKnownValidUntilInclusive: '2026-12-09',
        meta: {
          asOf: '2026-12-01',
          nextTransitionAt: opts.nextTransitionAt,
          enabledPublicStoreCount: 1,
        },
      }
      return { data, etag: 'W/"prod-1"', nextTransitionAt: opts.nextTransitionAt }
    },
  }
}

describe('webRoutes SSR, CSR, static assets & cache headers', () => {
  let tempDist: string

  beforeAll(() => {
    tempDist = createTempWebDist()
  })

  afterAll(() => {
    rmSync(tempDist, { recursive: true, force: true })
  })

  test('helper unit checks: WIB TTL clamp, ETag matching, and path traversal guard', () => {
    const nowMs = Date.parse('2026-12-01T16:59:30.000Z')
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
    const campaignId = newId()
    const productId = newId()
    const sampleOffer: PublicOffer = {
      offerId,
      offerVersionId: newId(),
      publishedByBatchId: newId(),
      campaignId,
      campaignRevisionId: newId(),
      campaignTitle: 'Katalog Mingguan',
      storeSourceId: newId(),
      storeName: 'Superindo',
      retailerId: newId(),
      retailerSlug: 'superindo',
      retailerName: 'Superindo',
      product: {
        id: productId,
        name: 'Minyak Goreng 2L',
        brand: 'Sania',
        sizeLabel: '2 L',
        packLabel: 'Pouch',
        variant: null,
        categorySlug: null,
        image: null,
      },
      validFrom: '2026-12-01',
      validUntil: '2026-12-10',
      validUntilInclusive: '2026-12-09',
      memberRequired: true,
      multiBuyQuantity: null,
      multiBuyTotal: null,
      quantityLimit: null,
      referenceBasis: null,
      referenceAmount: null,
      pwpMinSpendIdr: null,
      prices: [{ basis: 'member', amount: '12500' }],
      regionIds: [newId()],
      evidence: [],
      decidedAt: null,
    }

    const fixedNow = new Date('2026-12-01T16:59:15.000Z')
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      now: () => fixedNow,
      loaders: createStubLoaders({
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
        offers: [sampleOffer],
        campaignId,
        productId,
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

    const notModified = await app.request('http://rumaq.test/', {
      headers: { 'if-none-match': etag as string },
    })
    expect(notModified.status).toBe(304)
    expect(notModified.headers.get('etag')).toBe(etag)
    expect(notModified.headers.get('cache-control')).toBe('public, max-age=45, s-maxage=45')

    const campaignOk = await app.request(`http://rumaq.test/campaigns/${campaignId}`)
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

    const campaignBadIdEn = await app.request(
      'http://rumaq.test/campaigns/not-a-uuid-probe?lang=en'
    )
    expect(campaignBadIdEn.status).toBe(404)
    expect(await campaignBadIdEn.text()).toContain('<html lang="en">')
    const campaignBadIdInvalidLang = await app.request(
      'http://rumaq.test/campaigns/not-a-uuid-probe?lang=fr'
    )
    expect(campaignBadIdInvalidLang.status).toBe(400)
    expect(campaignBadIdInvalidLang.headers.get('cache-control')).toBe('no-store')

    const enHome = await app.request('http://rumaq.test/?lang=en')
    expect(enHome.status).toBe(200)
    expect(await enHome.text()).toContain('data-url="/?lang=en"')

    const productOk = await app.request(`http://rumaq.test/products/${productId}`)
    expect(productOk.status).toBe(200)
    const productBadIdEn = await app.request('http://rumaq.test/products/not-a-uuid-probe?lang=en')
    expect(productBadIdEn.status).toBe(404)
    expect(await productBadIdEn.text()).toContain('<html lang="en">')
    const productBadIdInvalidLang = await app.request(
      'http://rumaq.test/products/not-a-uuid-probe?lang=fr'
    )
    expect(productBadIdInvalidLang.status).toBe(400)
    expect(productBadIdInvalidLang.headers.get('cache-control')).toBe('no-store')
    const productMissing = await app.request(`http://rumaq.test/products/${newId()}`)
    expect(productMissing.status).toBe(404)
    expect(productMissing.headers.get('cache-control')).toBe('no-store')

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
      loaders: createStubLoaders({ nextTransitionAt: '2026-12-01T17:00:00.000Z' }),
    })

    const atMidnight = await app.request('http://rumaq.test/campaigns')
    expect(atMidnight.status).toBe(200)
    expect(atMidnight.headers.get('cache-control')).toBe(
      'public, max-age=0, s-maxage=0, must-revalidate'
    )
  })

  test('SSR exception inside renderPublicPage returns 500 with Cache-Control: no-store', async () => {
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
        loaders: createStubLoaders({ nextTransitionAt: '2026-12-01T17:00:00.000Z' }),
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
  })

  test('serves prerendered static pages and their SW precache paths, strict CSR private routes, /sw.js, /logo-rumaq-v3.svg, and safe /assets/*', async () => {
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      loaders: createStubLoaders({ nextTransitionAt: '2026-12-01T17:00:00.000Z' }),
    })

    for (const staticRoute of ['/privacy', '/credits', '/promos']) {
      for (const route of [staticRoute, `${staticRoute}/index.html`]) {
        const res = await app.request(`http://rumaq.test${route}`)
        expect(res.status).toBe(200)
        expect(res.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300')
        const etag = res.headers.get('etag')
        expect(etag).toBeTruthy()
        const res304 = await app.request(`http://rumaq.test${route}`, {
          headers: { 'if-none-match': etag as string },
        })
        expect(res304.status).toBe(304)
      }
    }

    // Workbox's navigation fallback precaches /index.html by its build path.
    const indexShell = await app.request('http://rumaq.test/index.html')
    expect(indexShell.status).toBe(200)
    expect(indexShell.headers.get('cache-control')).toBe('private, no-store')
    expect(await indexShell.text()).toContain('<div id="root"></div>')

    const logoRes = await app.request('http://rumaq.test/logo-rumaq-v3.svg')
    expect(logoRes.status).toBe(200)
    expect(logoRes.headers.get('content-type')).toContain('image/svg+xml')

    for (const csrRoute of [
      '/watchlist',
      '/shopping',
      '/profile',
      '/household',
      '/household/pantry',
      '/admin',
      '/admin/review',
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

  test('prerendered pages select the locale file by ?lang and reject invalid languages', async () => {
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      loaders: createStubLoaders({ nextTransitionAt: '2026-12-01T17:00:00.000Z' }),
    })

    for (const [route, label] of [
      ['/privacy', 'Privacy'],
      ['/credits', 'Credits'],
      ['/promos', 'Promos'],
    ] as const) {
      for (const staticRoute of [route, `${route}/index.html`]) {
        const idRes = await app.request(`http://rumaq.test${staticRoute}`)
        expect(idRes.status).toBe(200)
        const idHtml = await idRes.text()
        expect(idHtml).toContain('<html lang="id">')
        expect(idHtml).toContain(`${label} Static`)
        expect(idHtml).not.toContain(`${label} Static EN`)

        const idParamRes = await app.request(`http://rumaq.test${staticRoute}?lang=id`)
        expect(idParamRes.status).toBe(200)
        const idParamHtml = await idParamRes.text()
        expect(idParamHtml).toContain('<html lang="id">')
        expect(idParamHtml).not.toContain('Static EN')

        const enRes = await app.request(`http://rumaq.test${staticRoute}?lang=en`)
        expect(enRes.status).toBe(200)
        expect(enRes.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300')
        const enHtml = await enRes.text()
        expect(enHtml).toContain('<html lang="en">')
        expect(enHtml).toContain(`${label} Static EN`)
        expect(enRes.headers.get('etag')).not.toBe(idRes.headers.get('etag'))

        const en304 = await app.request(`http://rumaq.test${staticRoute}?lang=en`, {
          headers: { 'if-none-match': enRes.headers.get('etag') as string },
        })
        expect(en304.status).toBe(304)

        const invalidRes = await app.request(`http://rumaq.test${staticRoute}?lang=fr`)
        expect(invalidRes.status).toBe(400)
        expect(invalidRes.headers.get('cache-control')).toBe('no-store')
      }
    }
  })

  test('CSR shell routes set <html lang> from ?lang and reject invalid languages', async () => {
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      loaders: createStubLoaders({ nextTransitionAt: '2026-12-01T17:00:00.000Z' }),
    })

    for (const csrRoute of [
      '/index.html',
      '/watchlist',
      '/shopping',
      '/profile',
      '/household',
      '/household/pantry',
      '/admin',
      '/admin/review',
    ]) {
      const idRes = await app.request(`http://rumaq.test${csrRoute}`)
      expect(idRes.status).toBe(200)
      expect(idRes.headers.get('cache-control')).toBe('private, no-store')
      const idHtml = await idRes.text()
      expect(idHtml).toContain('<html lang="id">')
      expect(idHtml).toContain('<div id="root"></div>')

      const enRes = await app.request(`http://rumaq.test${csrRoute}?lang=en`)
      expect(enRes.status).toBe(200)
      expect(enRes.headers.get('cache-control')).toBe('private, no-store')
      const enHtml = await enRes.text()
      expect(enHtml).toContain('<html lang="en">')
      expect(enHtml).toContain('<div id="root"></div>')
      expect(enHtml).not.toContain('<html lang="id">')

      const invalidRes = await app.request(`http://rumaq.test${csrRoute}?lang=fr`)
      expect(invalidRes.status).toBe(400)
      expect(invalidRes.headers.get('cache-control')).toBe('no-store')
    }
  })

  test('real built web/dist works when present on disk', async () => {
    if (!hasWebDist(REAL_WEB_DIST)) {
      return
    }
    const app = webRoutes({
      sql: dummySql,
      webDistDir: REAL_WEB_DIST,
      publicOrigin: 'https://rumaq.example/',
      loaders: createStubLoaders({ nextTransitionAt: '2026-12-01T17:00:00.000Z' }),
    })
    const res = await app.request('http://rumaq.test/')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('Promo Terverifikasi')
    expect(html).toContain('id="__RUMAQ_SSR_STATE__"')
    // React owns the full document (#1034), so attributes serialize the React
    // way: no space before "/>" and `defer=""` rather than bare `defer`.
    expect(html).toContain('<link rel="canonical" href="https://rumaq.example/"/>')
    expect(html).toContain('<meta property="og:type" content="website"/>')
    expect(html).toContain('<meta property="og:site_name" content="RumaQ"/>')
    expect(html).toContain('<meta property="og:title" content="RumaQ — Promo Terverifikasi"/>')
    expect(html).toContain('<meta property="og:url" content="https://rumaq.example/"/>')
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/logo-rumaq-v3.svg"/>')
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest"/>')
    expect(html).toContain(
      '<script id="vite-plugin-pwa:register-sw" src="/registerSW.js" defer=""></script>'
    )
    // The React image preload for the eager BrandLogo must sit in <head>;
    // #root must not carry it or hydration breaks on the client (#1034).
    const headEnd = html.indexOf('</head>')
    const rootStart = html.indexOf('<div id="root">')
    const stateStart = html.indexOf('<script id="__RUMAQ_SSR_STATE__"')
    expect(headEnd).toBeGreaterThan(0)
    expect(rootStart).toBeGreaterThan(headEnd)
    expect(stateStart).toBeGreaterThan(rootStart)
    expect(html.slice(0, headEnd)).toContain(
      '<link rel="preload" href="/logo-rumaq-v3.svg" as="image"/>'
    )
    const appRootHtml = html.slice(rootStart, stateStart)
    expect(appRootHtml).toContain('<img src="/logo-rumaq-v3.svg"')
    expect(appRootHtml).not.toContain('rel="preload"')
    const manifest = JSON.parse(
      readFileSync(join(REAL_WEB_DIST, 'client', '.vite', 'manifest.json'), 'utf8')
    ) as Record<string, { file: string }>
    const assetPath = manifest['index.html'].file
    const assetRes = await app.request(`http://rumaq.test/${assetPath}`)
    expect(assetRes.status).toBe(200)
    expect(assetRes.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')

    // The generated service worker precaches files by their on-disk paths.
    // Every entry must be served, or install() rejects the whole precache and
    // the browser keeps an old worker (and its old navigation fallback) alive.
    const swSource = readFileSync(join(REAL_WEB_DIST, 'client', 'sw.js'), 'utf8')
    const precachedUrls = [
      ...new Set([...swSource.matchAll(/"url":\s*"([^"]+)"/g)].map((match) => match[1])),
    ]
    expect(precachedUrls).toContain('index.html')
    expect(precachedUrls).toContain('privacy/index.html')
    expect(precachedUrls).toContain('credits/index.html')
    for (const url of precachedUrls) {
      const precacheRes = await app.request(`http://rumaq.test/${url}`)
      expect(precacheRes.status, `precache URL ${url}`).toBe(200)
    }

    for (const [route, text] of [
      ['privacy', 'Data Transparency'],
      ['credits', 'Attribution'],
      ['promos', 'Filter Promos'],
    ] as const) {
      const enRes = await app.request(`http://rumaq.test/${route}?lang=en`)
      expect(enRes.status).toBe(200)
      const enHtml = await enRes.text()
      expect(enHtml).toContain('<html lang="en">')
      expect(enHtml).toContain(text)
    }

    const watchlistEn = await app.request('http://rumaq.test/watchlist?lang=en')
    expect(watchlistEn.status).toBe(200)
    expect(await watchlistEn.text()).toContain('<html lang="en">')
  })

  test('buildWebApiApp sets CSP, HSTS, X-Frame-Options, and threads publicOrigin to SSR HTML', async () => {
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
      sql: dummySql,
      provider: dummyProvider,
      redirectUri: 'https://rumaq.example/account/callback',
      publicOrigin: 'https://rumaq.example/',
      publicEvidenceBaseUrl: 'https://evidence.rumaq.example/assets/',
      oidcOrigin: 'https://auth.rumaq.example/realms/main',
      webDistDir: tempDist,
    })

    const res = await app.request('http://rumaq.test/admin/review')
    expect(res.status).toBe(200)
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains')
    const csp = res.headers.get('content-security-policy') ?? ''
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("script-src 'self' https://static.cloudflareinsights.com")
    expect(csp).toContain("style-src 'self' 'unsafe-inline'")
    expect(csp).toContain("img-src 'self' data: blob: https://evidence.rumaq.example")
    expect(csp).toContain("font-src 'self' data:")
    expect(csp).toContain("connect-src 'self' https://cloudflareinsights.com")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("base-uri 'self'")
    expect(csp).toContain("form-action 'self' https://auth.rumaq.example")
    expect(csp).toContain("frame-ancestors 'none'")

    const ssrApp = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      publicOrigin: 'https://rumaq.example/',
      loaders: createStubLoaders({ nextTransitionAt: '2026-12-01T17:00:00.000Z' }),
    })
    const ssrRes = await ssrApp.request('http://rumaq.test/campaigns')
    expect(ssrRes.status).toBe(200)
    const ssrHtml = await ssrRes.text()
    expect(ssrHtml).toContain('<link rel="canonical" href="https://rumaq.example/campaigns" />')
    expect(ssrHtml).toContain(
      '<meta property="og:url" content="https://rumaq.example/campaigns" />'
    )
    expect(ssrHtml).toContain('<link rel="icon" type="image/svg+xml" href="/logo-rumaq-v3.svg" />')
    expect(ssrHtml).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
    expect(ssrHtml).toContain(
      '<script id="vite-plugin-pwa:register-sw" src="/registerSW.js" defer></script>'
    )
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

      const campaign = await app.request(`http://rumaq.test/campaigns/${pub.campaignId}`)
      expect(campaign.status).toBe(200)
      expect(await campaign.text()).toContain(pub.offerId)

      const product = await app.request(`http://rumaq.test/products/${pub.productId}`)
      expect(product.status).toBe(200)
      expect(await product.text()).toContain(pub.offerId)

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
