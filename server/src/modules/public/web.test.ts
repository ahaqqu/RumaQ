import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
  PublicMarketBenchmarkDetailResponse,
  PublicMarketBenchmarksResponse,
} from '../../core/market-benchmarks'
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
import { createBaseApp } from '../../platform/http'
import {
  computePrerenderEtag,
  computePublicTtlSeconds,
  computeSsrEtag,
  hasWebDist,
  matchesIfNoneMatch,
  publicCacheControl,
  webRoutes,
  type WebSsrLoaders,
} from './web'

const REAL_WEB_DIST = resolve(import.meta.dir, '..', '..', '..', '..', 'web', 'dist')

function listFilesRecursive(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name)
    return entry.isDirectory() ? listFilesRecursive(fullPath) : [fullPath]
  })
}

function escapeHeadText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function expectHeadMetadata(
  html: string,
  expected: {
    locale: 'id' | 'en'
    title: string
    description: string
    canonicalHref: string
    defaultHref: string
    englishHref: string
  }
): void {
  const title = escapeHeadText(expected.title)
  const description = escapeHeadText(expected.description)
  expect(html).toContain(`<html lang="${expected.locale}">`)
  expect(html).toContain(`<title>${title}</title>`)
  expect(html).toContain(`<meta name="description" content="${description}" />`)
  expect(html).toContain(`<link rel="canonical" href="${expected.canonicalHref}" />`)
  expect(html).toContain(`<link rel="alternate" hreflang="id" href="${expected.defaultHref}" />`)
  expect(html).toContain(`<link rel="alternate" hreflang="en" href="${expected.englishHref}" />`)
  expect(html).toContain(
    `<link rel="alternate" hreflang="x-default" href="${expected.defaultHref}" />`
  )
  expect(html).toContain(`<meta property="og:title" content="${title}" />`)
  expect(html).toContain(`<meta property="og:description" content="${description}" />`)
  expect(html).toContain(`<meta property="og:url" content="${expected.canonicalHref}" />`)
}

function expectRealHeadMetadata(
  html: string,
  expected: {
    locale: 'id' | 'en'
    title: string
    description: string
    canonicalHref: string
    defaultHref: string
    englishHref: string
  }
): void {
  const title = escapeHeadText(expected.title)
  const description = escapeHeadText(expected.description)
  expect(html).toContain(`<html lang="${expected.locale}">`)
  expect(html).toContain(`<title>${title}</title>`)
  expect(html).toContain(`<meta name="description" content="${description}"/>`)
  expect(html).toContain(`<link rel="canonical" href="${expected.canonicalHref}"/>`)
  expect(html).toContain(`<link rel="alternate" hrefLang="id" href="${expected.defaultHref}"/>`)
  expect(html).toContain(`<link rel="alternate" hrefLang="en" href="${expected.englishHref}"/>`)
  expect(html).toContain(
    `<link rel="alternate" hrefLang="x-default" href="${expected.defaultHref}"/>`
  )
  expect(html).toContain(`<meta property="og:title" content="${title}"/>`)
  expect(html).toContain(`<meta property="og:description" content="${description}"/>`)
  expect(html).toContain(`<meta property="og:url" content="${expected.canonicalHref}"/>`)
}

function createTempWebDist(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rumaq-web-dist-'))
  mkdirSync(join(dir, 'client', 'assets'), { recursive: true })
  mkdirSync(join(dir, 'client', 'assets', 'nested'), { recursive: true })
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
  writeFileSync(
    join(dir, 'client', 'assets', 'app-abc123.js.map'),
    '{"version":3,"sources":["src/secret.ts"],"sourcesContent":["console.log(\\"leak\\")"]}'
  )
  writeFileSync(
    join(dir, 'client', 'assets', 'app-abc123.css.map'),
    '{"version":3,"sources":["src/style.css"],"sourcesContent":["body{margin:0}"]}'
  )
  writeFileSync(join(dir, 'client', 'assets', 'nested', 'chunk-abc123.js'), 'console.log("nested")')
  writeFileSync(
    join(dir, 'client', 'assets', 'nested', 'chunk-abc123.js.map'),
    '{"version":3,"sources":["src/nested.ts"],"sourcesContent":["nested leak"]}'
  )
  writeFileSync(join(dir, 'client', 'assets', 'logo-abc123.png'), 'png-bytes')
  writeFileSync(join(dir, 'client', 'assets', 'font-abc123.woff2'), 'woff2-bytes')
  writeFileSync(join(dir, 'client', 'assets', 'notes-abc123.txt'), 'not a public asset')
  writeFileSync(join(dir, 'client', 'sw.js'), 'self.addEventListener("install", () => {})')
  writeFileSync(join(dir, 'client', 'registerSW.js'), 'navigator.serviceWorker.register("/sw.js")')
  writeFileSync(join(dir, 'client', 'manifest.webmanifest'), '{"name":"RumaQ"}')
  writeFileSync(
    join(dir, 'client', 'logo-rumaq-v3.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg"/>'
  )
  writeFileSync(join(dir, 'client', 'apple-touch-icon.png'), 'png-bytes')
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
      '  const canonicalPath = input.head.canonicalPath.startsWith("/") ? input.head.canonicalPath : `/${input.head.canonicalPath}`;',
      '  const defaultHref = input.publicOrigin ? `${input.publicOrigin.replace(/\\/+$/, "")}${canonicalPath}` : input.head.canonicalPath;',
      '  const englishHref = defaultHref.includes("?") ? `${defaultHref}&lang=en` : `${defaultHref}?lang=en`;',
      '  const canonicalHref = input.locale === "en" ? englishHref : defaultHref;',
      '  const esc = (value) => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll(String.fromCharCode(34), "&quot;");',
      '  const json = JSON.stringify(input.dehydratedState ?? null).replaceAll("<", "\\\\u003c");',
      '  const title = esc(input.head.title);',
      '  const description = esc(input.head.description);',
      '  const nonceAttr = input.cspNonce ? ` nonce="${esc(input.cspNonce)}"` : "";',
      '  const html = `<!doctype html><html lang="${input.locale}"><head><title>${title}</title><meta name="description" content="${description}" /><link rel="canonical" href="${canonicalHref}" /><link rel="alternate" hreflang="id" href="${defaultHref}" /><link rel="alternate" hreflang="en" href="${englishHref}" /><link rel="alternate" hreflang="x-default" href="${defaultHref}" /><meta property="og:type" content="website" /><meta property="og:site_name" content="RumaQ" /><meta property="og:title" content="${title}" /><meta property="og:description" content="${description}" /><meta property="og:url" content="${canonicalHref}" /><link rel="icon" type="image/svg+xml" href="/logo-rumaq-v3.svg" /><link rel="manifest" href="/manifest.webmanifest" /><script id="vite-plugin-pwa:register-sw" src="/registerSW.js" defer></script></head><body><div id="root" data-url="${input.url}" data-status="${input.status ?? 200}">SSR</div><script${nonceAttr}>$RC("B:0","S:0")</script><script id="__RUMAQ_SSR_STATE__" type="application/json">${json}</script></body></html>`;',
      '  return { html, status: input.status ?? 200 };',
      '}',
    ].join('\n')
  )
  return dir
}

const dummySql = undefined as unknown as Parameters<typeof webRoutes>[0]['sql']
const dummyProvider = {} as ProviderPort

interface StubSsrState {
  queries: Array<{
    queryKey: unknown[]
    queryHash: string
    state?: { status?: string; data?: unknown; error?: unknown }
  }>
}

function readStubSsrState(html: string): StubSsrState {
  const marker = '<script id="__RUMAQ_SSR_STATE__" type="application/json">'
  const start = html.indexOf(marker)
  expect(start).toBeGreaterThanOrEqual(0)
  const end = html.indexOf('</script>', start)
  expect(end).toBeGreaterThan(start)
  return JSON.parse(html.slice(start + marker.length, end)) as StubSsrState
}

function parseCspDirectives(csp: string): Map<string, string[]> {
  const directives = new Map<string, string[]>()
  for (const part of csp.split(';')) {
    const trimmed = part.trim()
    if (trimmed === '') continue
    const [name, ...tokens] = trimmed.split(/\s+/)
    if (name !== undefined) {
      directives.set(name, tokens)
    }
  }
  return directives
}

function cspScriptNonce(csp: string): string | undefined {
  const token = (parseCspDirectives(csp).get('script-src') ?? []).find(
    (value) => value.startsWith("'nonce-") && value.endsWith("'")
  )
  return token?.slice("'nonce-".length, -1)
}

function expectStrictCsp(
  csp: string | null,
  options: { expectNonce: boolean; path: string }
): string | undefined {
  expect(csp, options.path).toBeTruthy()
  const value = csp as string
  // A single policy header: no duplicated/appended directives.
  expect(value.match(/default-src/g), options.path).toHaveLength(1)
  expect(value.match(/script-src/g), options.path).toHaveLength(1)
  const directives = parseCspDirectives(value)
  expect(directives.get('default-src'), options.path).toEqual(["'self'"])
  const scriptSrc = directives.get('script-src') ?? []
  expect(scriptSrc, options.path).toContain("'self'")
  expect(scriptSrc, options.path).toContain('https://static.cloudflareinsights.com')
  expect(scriptSrc, options.path).not.toContain("'unsafe-inline'")
  expect(directives.get('style-src'), options.path).toEqual(["'self'", "'unsafe-inline'"])
  expect(directives.get('img-src'), options.path).toEqual([
    "'self'",
    'data:',
    'blob:',
    'https://cdn.rumaq.example',
  ])
  expect(directives.get('font-src'), options.path).toEqual(["'self'", 'data:'])
  expect(directives.get('connect-src'), options.path).toEqual([
    "'self'",
    'https://cloudflareinsights.com',
  ])
  expect(directives.get('object-src'), options.path).toEqual(["'none'"])
  expect(directives.get('base-uri'), options.path).toEqual(["'self'"])
  expect(directives.get('form-action'), options.path).toEqual([
    "'self'",
    'https://auth.rumaq.example',
  ])
  expect(directives.get('frame-ancestors'), options.path).toEqual(["'none'"])
  const nonce = cspScriptNonce(value)
  if (options.expectNonce) {
    expect(nonce, options.path).toMatch(/^[A-Za-z0-9_-]{22}$/)
  } else {
    expect(nonce, options.path).toBeUndefined()
  }
  return nonce
}

function executableInlineScriptNonces(html: string): string[] {
  const nonces: string[] = []
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = match[1] ?? ''
    if (/\bsrc\s*=/i.test(attrs)) continue
    if (/\btype\s*=\s*["']application\/json["']/i.test(attrs)) continue
    const nonce = /\bnonce\s*=\s*"([^"]*)"/i.exec(attrs)?.[1]
    nonces.push(nonce ?? '')
  }
  return nonces
}

function createCspWrappedApp(opts: {
  dist: string
  loaders: WebSsrLoaders
  publicOrigin?: string
}): ReturnType<typeof createBaseApp> {
  const app = createBaseApp({
    log: noopLogger,
    evidenceOrigin: 'https://cdn.rumaq.example/public-evidence/',
    oidcOrigin: 'https://auth.rumaq.example/oauth2/authorize',
  })
  app.route(
    '/',
    webRoutes({
      sql: dummySql,
      webDistDir: opts.dist,
      publicOrigin: opts.publicOrigin,
      publicEvidenceBaseUrl: 'https://cdn.rumaq.example/public-evidence/',
      loaders: opts.loaders,
    })
  )
  return app
}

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
    getHome: async ({ regionId }) => ({
      data: homeData,
      etag: `W/"home-${regionId ?? 'all'}"`,
      nextTransitionAt: opts.nextTransitionAt,
    }),
    queryCampaigns: async ({ regionId }) => ({
      data: campaignsData,
      etag: `W/"campaigns-${regionId ?? 'all'}"`,
      nextTransitionAt: opts.nextTransitionAt,
    }),
    getCampaignById: async ({ campaignId: reqId, regionId }) => {
      if (reqId !== campaignId) return null
      const data: PublicCampaignDetailResponse = {
        status: 'current',
        campaign: campaignSummary,
        pages: [],
        offers,
        pageOfferCount: offers.length,
        pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
        meta: { asOf: '2026-12-01', nextTransitionAt: opts.nextTransitionAt },
      }
      return {
        data,
        etag: `W/"camp-${regionId ?? 'all'}"`,
        nextTransitionAt: opts.nextTransitionAt,
      }
    },
    getProductById: async ({ productId: reqId, regionId }) => {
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
      return {
        data,
        etag: `W/"prod-${regionId ?? 'all'}"`,
        nextTransitionAt: opts.nextTransitionAt,
      }
    },
    getMarketBenchmarks: async ({ area }) => {
      const resolvedArea = area ?? 'dki-jakarta'
      const data: PublicMarketBenchmarksResponse = {
        area: resolvedArea,
        asOfDate: '2026-12-01',
        latestObservedDate: '2026-12-01',
        freshness: 'fresh',
        nextTransitionAt: opts.nextTransitionAt,
        commodities: [
          {
            id: '01930000-0000-7000-8000-000000002021',
            slug: 'cabai-merah-keriting',
            displayNameId: 'Cabai Merah Keriting',
            displayNameEn: 'Curly Red Chili',
            categoryGroup: 'bumbu_sayur',
            baseUnit: 'kg',
            sortOrder: 10,
            retail: {
              priceIdr: 58420,
              prevPriceIdr: 62000,
              observedDate: '2026-12-01',
              sourceCode: 'pihps_bi',
              median7dIdr: 60000,
              delta7dPct: -5.8,
              isFallbackArea: false,
              observedAreaCode: resolvedArea,
            },
            wholesale: {
              priceIdr: 47500,
              observedDate: '2026-12-01',
              retailSpreadPct: 23.0,
              delta7dPct: -4.0,
            },
            regulation: {
              hetIdr: null,
              hapMinIdr: 37000,
              hapMaxIdr: 55000,
              regulationRef: 'Perbadan No. 11/2023',
            },
          },
        ],
      }
      return {
        data,
        etag: `W/"mb-${resolvedArea}"`,
        nextTransitionAt: opts.nextTransitionAt,
      }
    },
    getMarketBenchmarkBySlug: async ({ slug, area, days }) => {
      if (slug !== 'cabai-merah-keriting') return null
      const resolvedArea = area ?? 'dki-jakarta'
      const resolvedDays = days ?? 30
      const data: PublicMarketBenchmarkDetailResponse = {
        area: resolvedArea,
        asOfDate: '2026-12-01',
        latestObservedDate: '2026-12-01',
        freshness: 'fresh',
        nextTransitionAt: opts.nextTransitionAt,
        days: resolvedDays,
        commodity: {
          id: '01930000-0000-7000-8000-000000002021',
          slug: 'cabai-merah-keriting',
          displayNameId: 'Cabai Merah Keriting',
          displayNameEn: 'Curly Red Chili',
          categoryGroup: 'bumbu_sayur',
          baseUnit: 'kg',
          sortOrder: 10,
          retail: {
            priceIdr: 58420,
            prevPriceIdr: 62000,
            observedDate: '2026-12-01',
            sourceCode: 'pihps_bi',
            median7dIdr: 60000,
            delta7dPct: -5.8,
            isFallbackArea: false,
            observedAreaCode: resolvedArea,
          },
          wholesale: {
            priceIdr: 47500,
            observedDate: '2026-12-01',
            retailSpreadPct: 23.0,
            delta7dPct: -4.0,
          },
          regulation: null,
        },
        history: [
          {
            observedDate: '2026-11-30',
            retailPriceIdr: 60000,
            wholesalePriceIdr: 48500,
            isFallbackArea: false,
          },
          {
            observedDate: '2026-12-01',
            retailPriceIdr: 58420,
            wholesalePriceIdr: 47500,
            isFallbackArea: false,
          },
        ],
      }
      return {
        data,
        etag: `W/"mb-detail-${slug}-${resolvedArea}-${resolvedDays}"`,
        nextTransitionAt: opts.nextTransitionAt,
      }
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

  test('helper unit checks: WIB TTL clamp and ETag matching', () => {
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
  })

  test('ETag seeds cover renderer/head/HTML content and stay deterministic for identical inputs', () => {
    const prerenderInput = {
      manifestHash: 'manifest-a',
      ssrBundleHash: 'ssr-a',
      htmlHash: 'html-a',
      route: '/privacy',
      locale: 'en' as const,
    }
    const prerenderEtag = computePrerenderEtag(prerenderInput)
    expect(prerenderEtag).toMatch(/^W\/"[0-9a-f]{24}"$/)
    expect(computePrerenderEtag(prerenderInput)).toBe(prerenderEtag)
    expect(computePrerenderEtag({ ...prerenderInput, manifestHash: 'manifest-b' })).not.toBe(
      prerenderEtag
    )
    expect(computePrerenderEtag({ ...prerenderInput, ssrBundleHash: 'ssr-b' })).not.toBe(
      prerenderEtag
    )
    expect(computePrerenderEtag({ ...prerenderInput, htmlHash: 'html-b' })).not.toBe(prerenderEtag)

    const ssrInput = {
      manifestHash: 'manifest-a',
      ssrBundleHash: 'ssr-a',
      publicOrigin: 'https://rumaq.example',
      canonicalPath: '/campaigns',
      locale: 'en' as const,
      head: {
        title: 'Catalog & Brochures — RumaQ',
        description: 'List of current supermarket brochures.',
        canonicalPath: '/campaigns',
      },
      renderSearch: '',
      dataEtag: 'W/"campaigns-1"',
      metaEtag: 'W/"meta-1"',
    }
    const ssrEtag = computeSsrEtag(ssrInput)
    expect(ssrEtag).toMatch(/^W\/"[0-9a-f]{24}"$/)
    expect(computeSsrEtag(ssrInput)).toBe(ssrEtag)
    expect(computeSsrEtag({ ...ssrInput, ssrBundleHash: 'ssr-b' })).not.toBe(ssrEtag)
    expect(
      computeSsrEtag({ ...ssrInput, head: { ...ssrInput.head, title: 'Catalog — RumaQ' } })
    ).not.toBe(ssrEtag)
    expect(
      computeSsrEtag({
        ...ssrInput,
        head: { ...ssrInput.head, description: 'Different description.' },
      })
    ).not.toBe(ssrEtag)
    // Normalized search distinguishes representations that share a path.
    expect(computeSsrEtag({ ...ssrInput, renderSearch: 'date=2026-12-26' })).not.toBe(ssrEtag)
    expect(computeSsrEtag({ ...ssrInput, renderSearch: 'view=brochure&page=2' })).not.toBe(ssrEtag)
    expect(computeSsrEtag({ ...ssrInput, dataEtag: 'W/"campaigns-2"' })).not.toBe(ssrEtag)
    expect(computeSsrEtag({ ...ssrInput, metaEtag: 'W/"meta-2"' })).not.toBe(ssrEtag)
  })

  test('ETags invalidate when prerendered HTML or SSR bundle content changes and are stable otherwise', async () => {
    const campaignId = newId()
    const productId = newId()
    const makeApp = (dist: string) =>
      webRoutes({
        sql: dummySql,
        webDistDir: dist,
        loaders: createStubLoaders({
          nextTransitionAt: '2026-12-01T17:00:00.000Z',
          campaignId,
          productId,
        }),
      })
    const dirs = [
      createTempWebDist(),
      createTempWebDist(),
      createTempWebDist(),
      createTempWebDist(),
    ]
    const [distA, distB, distC, distD] = dirs as [string, string, string, string]
    try {
      const appA = makeApp(distA)
      const appB = makeApp(distB)
      const appC = makeApp(distC)

      // Identical HTML + same bundle across distinct roots produces the same
      // ETag; repeated requests keep it.
      const prerenderA = await appA.request('http://rumaq.test/privacy?lang=en')
      const prerenderA2 = await appA.request('http://rumaq.test/privacy?lang=en')
      const prerenderB = await appB.request('http://rumaq.test/privacy?lang=en')
      const prerenderEtag = prerenderA.headers.get('etag')
      expect(prerenderA.status).toBe(200)
      expect(prerenderEtag).toMatch(/^W\/"[0-9a-f]{24}"$/)
      expect(prerenderA2.headers.get('etag')).toBe(prerenderEtag)
      expect(prerenderB.headers.get('etag')).toBe(prerenderEtag)

      // Changing one prerendered English HTML file invalidates its ETag while
      // the untouched Indonesian file keeps the same ETag.
      const idBefore = await appA.request('http://rumaq.test/privacy')
      const enHtmlPath = join(distC, 'client', 'privacy', 'en', 'index.html')
      writeFileSync(enHtmlPath, `${readFileSync(enHtmlPath, 'utf8')}<!-- head copy changed -->`)
      const changedPrerender = await appC.request('http://rumaq.test/privacy?lang=en')
      expect(changedPrerender.status).toBe(200)
      expect(changedPrerender.headers.get('etag')).not.toBe(prerenderEtag)
      expect(await changedPrerender.text()).toContain('head copy changed')
      const stalePrerender = await appC.request('http://rumaq.test/privacy?lang=en', {
        headers: { 'if-none-match': prerenderEtag as string },
      })
      expect(stalePrerender.status).toBe(200)
      const idAfter = await appC.request('http://rumaq.test/privacy')
      expect(idAfter.headers.get('etag')).toBe(idBefore.headers.get('etag'))

      // SSR ETags are stable for identical renderer bundle + data, and change
      // when the SSR bundle (which emits the head/hreflang links) changes.
      const ssrA = await appA.request('http://rumaq.test/campaigns?lang=en')
      const ssrA2 = await appA.request('http://rumaq.test/campaigns?lang=en')
      const ssrB = await appB.request('http://rumaq.test/campaigns?lang=en')
      const ssrEtag = ssrA.headers.get('etag')
      expect(ssrA.status).toBe(200)
      expect(ssrEtag).toMatch(/^W\/"[0-9a-f]{24}"$/)
      expect(ssrA2.headers.get('etag')).toBe(ssrEtag)
      expect(ssrB.headers.get('etag')).toBe(ssrEtag)

      const ssrEntryPath = join(distD, 'ssr', 'entry-server.js')
      const originalSsr = readFileSync(ssrEntryPath, 'utf8')
      const changedSsr = originalSsr.replace('>SSR</div>', '>SSR updated</div>')
      expect(changedSsr).not.toBe(originalSsr)
      writeFileSync(ssrEntryPath, changedSsr)
      const appD = makeApp(distD)
      const changedSsrRes = await appD.request('http://rumaq.test/campaigns?lang=en')
      expect(changedSsrRes.status).toBe(200)
      expect(await changedSsrRes.text()).toContain('SSR updated')
      expect(changedSsrRes.headers.get('etag')).not.toBe(ssrEtag)
      const staleSsr = await appD.request('http://rumaq.test/campaigns?lang=en', {
        headers: { 'if-none-match': ssrEtag as string },
      })
      expect(staleSsr.status).toBe(200)
      const freshSsr304 = await appD.request('http://rumaq.test/campaigns?lang=en', {
        headers: { 'if-none-match': changedSsrRes.headers.get('etag') as string },
      })
      expect(freshSsr304.status).toBe(304)

      const idSsr = await appA.request('http://rumaq.test/campaigns')
      expect(idSsr.headers.get('etag')).not.toBe(ssrEtag)
    } finally {
      for (const dir of dirs) {
        rmSync(dir, { recursive: true, force: true })
      }
    }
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

    const missingCampaignId = newId()
    const campaignMissing = await app.request(`http://rumaq.test/campaigns/${missingCampaignId}`)
    expect(campaignMissing.status).toBe(404)
    expect(campaignMissing.headers.get('cache-control')).toBe('no-store')
    const campaignMissingHtml = await campaignMissing.text()
    // A valid-but-missing ID renders the detail route URL with its query in a
    // serialized 404 state and a UUID-free not-found title (#1124).
    expect(campaignMissingHtml).toContain(`data-url="/campaigns/${missingCampaignId}"`)
    expect(campaignMissingHtml).toContain('data-status="404"')
    expect(campaignMissingHtml).toContain('<title>Brosur Tidak Ditemukan — RumaQ</title>')
    expect(campaignMissingHtml).not.toContain(`<title>Brosur ${missingCampaignId}`)
    const campaignMissingQueries = readStubSsrState(campaignMissingHtml).queries
    expect(campaignMissingQueries.map((query) => query.queryKey)).toEqual([
      ['public', 'meta', { asOf: null }],
      ['public', 'campaign', missingCampaignId, { regionId: null, asOf: null }],
    ])
    expect(campaignMissingQueries[1]?.state).toMatchObject({
      status: 'error',
      error: { status: 404, code: 'not_found' },
    })

    const campaignBadId = await app.request('http://rumaq.test/campaigns/not-a-uuid-probe')
    expect(campaignBadId.status).toBe(404)
    expect(campaignBadId.headers.get('cache-control')).toBe('no-store')
    const badIdHtml = await campaignBadId.text()
    // Malformed IDs render the requested detail URL (so the client router
    // matches the same route and hydrates the not-found component) rather
    // than the old `/404` root render that caused React #418 (#1124).
    expect(badIdHtml).toContain('data-url="/campaigns/not-a-uuid-probe"')
    expect(badIdHtml).toContain('data-status="404"')
    expect(badIdHtml).toContain('<title>Brosur Tidak Ditemukan — RumaQ</title>')
    const invalidUuidCampaign = await app.request(
      'http://rumaq.test/campaigns/11111111-1111-1111-1111-111111111111'
    )
    expect(invalidUuidCampaign.status).toBe(404)
    expect(await invalidUuidCampaign.text()).toContain(
      '<title>Brosur Tidak Ditemukan — RumaQ</title>'
    )

    const campaignBadIdEn = await app.request(
      'http://rumaq.test/campaigns/not-a-uuid-probe?lang=en'
    )
    expect(campaignBadIdEn.status).toBe(404)
    expect(await campaignBadIdEn.text()).toContain('<html lang="en">')
    const campaignBadIdInvalidLang = await app.request(
      'http://rumaq.test/campaigns/not-a-uuid-probe?lang=fr'
    )
    expect(campaignBadIdInvalidLang.status).toBe(404)
    expect(campaignBadIdInvalidLang.headers.get('cache-control')).toBe('no-store')
    expect(await campaignBadIdInvalidLang.text()).toContain('<html lang="id">')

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
    expect(productBadIdInvalidLang.status).toBe(404)
    expect(productBadIdInvalidLang.headers.get('cache-control')).toBe('no-store')
    expect(await productBadIdInvalidLang.text()).toContain('<html lang="id">')
    const missingProductId = newId()
    const productMissing = await app.request(`http://rumaq.test/products/${missingProductId}`)
    expect(productMissing.status).toBe(404)
    expect(productMissing.headers.get('cache-control')).toBe('no-store')
    const productMissingHtml = await productMissing.text()
    expect(productMissingHtml).toContain(`data-url="/products/${missingProductId}"`)
    expect(productMissingHtml).toContain('data-status="404"')
    expect(productMissingHtml).toContain('<title>Produk Tidak Ditemukan — RumaQ</title>')
    expect(productMissingHtml).not.toContain(`<title>Produk ${missingProductId}`)
    const productMissingQueries = readStubSsrState(productMissingHtml).queries
    expect(productMissingQueries.map((query) => query.queryKey)).toEqual([
      ['public', 'meta', { asOf: null }],
      ['public', 'product', missingProductId, { regionId: null, asOf: null }],
    ])
    expect(productMissingQueries[1]?.state).toMatchObject({
      status: 'error',
      error: { status: 404, code: 'not_found' },
    })
    const productBadId = await app.request('http://rumaq.test/products/not-a-uuid-probe')
    expect(productBadId.status).toBe(404)
    const productBadIdHtml = await productBadId.text()
    expect(productBadIdHtml).toContain('data-url="/products/not-a-uuid-probe"')
    expect(productBadIdHtml).toContain('<title>Produk Tidak Ditemukan — RumaQ</title>')
    const invalidUuidProduct = await app.request(
      'http://rumaq.test/products/11111111-1111-1111-1111-111111111111'
    )
    expect(invalidUuidProduct.status).toBe(404)
    expect(await invalidUuidProduct.text()).toContain(
      '<title>Produk Tidak Ditemukan — RumaQ</title>'
    )

    const ignoredRegionQuery = await app.request('http://rumaq.test/?regionId=invalid')
    expect(ignoredRegionQuery.status).toBe(200)
    expect(ignoredRegionQuery.headers.get('cache-control')).toBe('public, max-age=45, s-maxage=45')
    expect(await ignoredRegionQuery.text()).toContain('data-url="/"')
  })

  test('unknown web paths render the localized SSR 404 with no data, cookies or cache (#1122)', async () => {
    const loaderCalls: string[] = []
    const unreachableLoaders: WebSsrLoaders = {
      getMeta: async () => {
        loaderCalls.push('meta')
        throw new Error('unexpected meta load for unknown route')
      },
      getHome: async () => {
        loaderCalls.push('home')
        throw new Error('unexpected home load for unknown route')
      },
      queryCampaigns: async () => {
        loaderCalls.push('campaigns')
        throw new Error('unexpected campaigns load for unknown route')
      },
      getCampaignById: async () => {
        loaderCalls.push('campaign')
        throw new Error('unexpected campaign load for unknown route')
      },
      getProductById: async () => {
        loaderCalls.push('product')
        throw new Error('unexpected product load for unknown route')
      },
    }
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      loaders: unreachableLoaders,
    })

    const unknownPaths = [
      '/zzzz',
      '/foo/bar',
      '/promos/foo',
      '/products/foo/bar',
      '/watchlist/extra',
      '/login',
    ]
    for (const path of unknownPaths) {
      const res = await app.request(`http://rumaq.test${path}`, {
        headers: {
          cookie: '__Host-rumaq_v2_session=secret-session',
          authorization: 'Bearer secret-token',
          'if-none-match': '*',
        },
      })
      expect(res.status, path).toBe(404)
      expect(res.headers.get('content-type'), path).toContain('text/html')
      expect(res.headers.get('cache-control'), path).toBe('no-store')
      expect(res.headers.get('etag'), path).toBeNull()
      expect(res.headers.getSetCookie(), path).toEqual([])
      const html = await res.text()
      expect(html, path).not.toContain('secret-session')
      expect(html, path).not.toContain('secret-token')
      expect(html, path).toContain(`data-url="${path}"`)
      expect(html, path).toContain('data-status="404"')
      expect(html, path).toContain(
        '<script id="__RUMAQ_SSR_STATE__" type="application/json">null</script>'
      )
      expectHeadMetadata(html, {
        locale: 'id',
        title: 'Halaman Tidak Ditemukan — RumaQ',
        description: 'Halaman tidak ditemukan.',
        canonicalHref: path,
        defaultHref: path,
        englishHref: `${path}?lang=en`,
      })
    }
    expect(loaderCalls).toEqual([])

    // The actual request search reaches the renderer for hydration, while the
    // canonical head stays pathname-only (+ lang=en for the English locale).
    const enRes = await app.request('http://rumaq.test/foo/bar?lang=en&fixture=one&regionId=123')
    expect(enRes.status).toBe(404)
    expect(enRes.headers.get('cache-control')).toBe('no-store')
    const enHtml = await enRes.text()
    expect(enHtml).toContain('data-url="/foo/bar?lang=en&fixture=one&regionId=123"')
    expectHeadMetadata(enHtml, {
      locale: 'en',
      title: 'Page Not Found — RumaQ',
      description: 'Page not found.',
      canonicalHref: '/foo/bar?lang=en',
      defaultHref: '/foo/bar',
      englishHref: '/foo/bar?lang=en',
    })

    // An invalid ?lang= is ignored like an absent one (#1151): the default
    // Indonesian SSR 404 renders with pathname-only canonical metadata.
    const invalidLang = await app.request('http://rumaq.test/zzzz?lang=fr')
    expect(invalidLang.status).toBe(404)
    expect(invalidLang.headers.get('content-type')).toContain('text/html')
    expect(invalidLang.headers.get('cache-control')).toBe('no-store')
    const invalidLangHtml = await invalidLang.text()
    expect(invalidLangHtml).toContain('<html lang="id">')
    expect(invalidLangHtml).toContain('<title>Halaman Tidak Ditemukan — RumaQ</title>')
    expect(invalidLangHtml).toContain('data-url="/zzzz?lang=fr"')
    expect(loaderCalls).toEqual([])
  })

  test('trailing-slash unknown paths serve a localized CSR shell at 404 without loading the SSR renderer (#1122)', async () => {
    const slashDist = createTempWebDist()
    try {
      // A throwing SSR bundle proves the trailing-slash shell never loads the renderer.
      writeFileSync(
        join(slashDist, 'ssr', 'entry-server.js'),
        'export async function renderPublicPage() { throw new Error("renderer must not run for trailing-slash 404") }'
      )
      const app = webRoutes({
        sql: dummySql,
        webDistDir: slashDist,
        loaders: createStubLoaders({ nextTransitionAt: '2026-12-01T17:00:00.000Z' }),
      })

      for (const path of ['/promos/', '/profile/', '/campaigns/', '/zzzz/']) {
        const res = await app.request(`http://rumaq.test${path}`, {
          headers: { cookie: '__Host-rumaq_v2_session=legacy-session-token' },
        })
        expect(res.status, path).toBe(404)
        expect(res.headers.get('content-type'), path).toContain('text/html')
        expect(res.headers.get('cache-control'), path).toBe('no-store')
        expect(res.headers.get('etag'), path).toBeNull()
        expect(res.headers.getSetCookie(), path).toEqual([])
        const html = await res.text()
        expect(html, path).toContain('<html lang="id">')
        expect(html, path).toContain('<div id="root"></div>')
        expect(html, path).not.toContain('data-url=')
        expect(html, path).not.toContain('Halaman Tidak Ditemukan')

        const enRes = await app.request(`http://rumaq.test${path}?lang=en`)
        expect(enRes.status, `${path}?lang=en`).toBe(404)
        expect(enRes.headers.get('cache-control'), path).toBe('no-store')
        const enHtml = await enRes.text()
        expect(enHtml, path).toContain('<html lang="en">')
        expect(enHtml, path).not.toContain('<html lang="id">')

        for (const lang of ['fr', '', '   ']) {
          const invalidLang = await app.request(
            `http://rumaq.test${path}?lang=${encodeURIComponent(lang)}`
          )
          expect(invalidLang.status, `${path}?lang=${lang}`).toBe(404)
          expect(invalidLang.headers.get('cache-control'), path).toBe('no-store')
          expect(await invalidLang.text(), path).toContain('<html lang="id">')
        }
      }
    } finally {
      rmSync(slashDist, { recursive: true, force: true })
    }
  })

  test('HEAD unknown web paths mirror the 404 HTML headers with an empty body (#1122)', async () => {
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      loaders: createStubLoaders({ nextTransitionAt: '2026-12-01T17:00:00.000Z' }),
    })
    for (const path of ['/zzzz', '/zzzz/']) {
      const res = await app.request(`http://rumaq.test${path}`, { method: 'HEAD' })
      expect(res.status, path).toBe(404)
      expect(res.headers.get('content-type'), path).toContain('text/html')
      expect(res.headers.get('cache-control'), path).toBe('no-store')
      expect(await res.text(), path).toBe('')
    }
  })

  test('reserved namespaces and missing assets keep non-HTML behavior and bypass the web catch-all (#1122)', async () => {
    const loaderCalls: string[] = []
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      loaders: {
        getMeta: async () => {
          loaderCalls.push('meta')
          throw new Error('unexpected meta load for reserved path')
        },
        getHome: async () => {
          loaderCalls.push('home')
          throw new Error('unexpected home load for reserved path')
        },
        queryCampaigns: async () => {
          loaderCalls.push('campaigns')
          throw new Error('unexpected campaigns load for reserved path')
        },
        getCampaignById: async () => {
          loaderCalls.push('campaign')
          throw new Error('unexpected campaign load for reserved path')
        },
        getProductById: async () => {
          loaderCalls.push('product')
          throw new Error('unexpected product load for reserved path')
        },
      },
    })

    const missingAsset = await app.request('http://rumaq.test/assets/missing-abc123.js')
    expect(missingAsset.status).toBe(404)
    expect(missingAsset.headers.get('cache-control')).toBe('no-store')
    expect(missingAsset.headers.get('content-type')).toContain('text/plain')
    expect(await missingAsset.text()).toBe('Not Found')

    const assetsExact = await app.request('http://rumaq.test/assets')
    expect(assetsExact.status).toBe(404)
    expect(assetsExact.headers.get('cache-control')).toBe('no-store')
    expect(assetsExact.headers.get('content-type')).not.toContain('text/html')
    expect(await assetsExact.text()).toBe('Not Found')

    for (const path of [
      '/api',
      '/api/nope',
      '/api/v1/nope',
      '/internal/nope',
      '/account/nope',
      '/healthz/extra',
      '/readyz/extra',
      '/.well-known/nope',
    ]) {
      const res = await app.request(`http://rumaq.test${path}`)
      expect(res.status, path).toBe(404)
      expect(res.headers.get('cache-control'), path).toBe('no-store')
      expect(res.headers.get('content-type'), path).toContain('text/plain')
      expect(await res.text(), path).toBe('Not Found')
    }

    // Reserved paths skip locale validation too: existing handlers answer first.
    const reservedInvalidLang = await app.request('http://rumaq.test/api/v1/nope?lang=fr')
    expect(reservedInvalidLang.status).toBe(404)
    expect(await reservedInvalidLang.text()).toBe('Not Found')

    // Boundary matching keeps similar-prefix web paths in the SSR 404 path.
    const apiary = await app.request('http://rumaq.test/apiary')
    expect(apiary.status).toBe(404)
    expect(apiary.headers.get('content-type')).toContain('text/html')
    expect(await apiary.text()).toContain('<title>Halaman Tidak Ditemukan — RumaQ</title>')

    // Hono matches routes on the decoded path; the reserved guard must agree
    // so an encoded reserved prefix bypasses the HTML catch-all too.
    const encodedReserved = await app.request('http://rumaq.test/%61pi/v1/nope')
    expect(encodedReserved.status).toBe(404)
    expect(encodedReserved.headers.get('cache-control')).toBe('no-store')
    expect(encodedReserved.headers.get('content-type')).toContain('text/plain')
    expect(await encodedReserved.text()).toBe('Not Found')

    const encodedApiary = await app.request('http://rumaq.test/%61piary')
    expect(encodedApiary.status).toBe(404)
    expect(encodedApiary.headers.get('content-type')).toContain('text/html')
    expect(await encodedApiary.text()).toContain('<title>Halaman Tidak Ditemukan — RumaQ</title>')
    expect(loaderCalls).toEqual([])
  })

  test('SSR routes carry a fresh matching CSP nonce while static and CSR routes keep the static policy (#1116)', async () => {
    const campaignId = newId()
    const productId = newId()
    const app = createCspWrappedApp({
      dist: tempDist,
      loaders: createStubLoaders({
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
        campaignId,
        productId,
      }),
    })

    const ssrCases = [
      { path: '/', status: 200 },
      { path: '/?date=2026-12-26', status: 200 },
      { path: '/campaigns', status: 200 },
      { path: `/campaigns/${campaignId}`, status: 200 },
      { path: `/products/${productId}`, status: 200 },
      { path: `/campaigns/${newId()}`, status: 404 },
      { path: '/campaigns/not-a-uuid-probe', status: 404 },
      { path: '/products/not-a-uuid-probe', status: 404 },
      { path: '/zzzz', status: 404 },
      { path: '/products/foo/bar?lang=en', status: 404 },
    ] as const

    for (const testCase of ssrCases) {
      const first = await app.request(`http://rumaq.test${testCase.path}`)
      const firstHtml = await first.text()
      expect(first.status, testCase.path).toBe(testCase.status)
      const firstCsp = first.headers.get('content-security-policy')
      const firstNonce = expectStrictCsp(firstCsp, {
        expectNonce: true,
        path: testCase.path,
      })
      expect(firstCsp, testCase.path).not.toContain(',')
      expect(first.headers.get('content-security-policy-report-only'), testCase.path).toBeNull()
      const firstScriptNonces = executableInlineScriptNonces(firstHtml)
      expect(firstScriptNonces.length, testCase.path).toBeGreaterThan(0)
      expect(new Set(firstScriptNonces), testCase.path).toEqual(new Set([firstNonce as string]))

      // Fresh nonce per response, stable ETag across the different nonces.
      const second = await app.request(`http://rumaq.test${testCase.path}`)
      const secondHtml = await second.text()
      expect(second.status, testCase.path).toBe(testCase.status)
      const secondNonce = expectStrictCsp(second.headers.get('content-security-policy'), {
        expectNonce: true,
        path: testCase.path,
      })
      expect(secondNonce, testCase.path).not.toBe(firstNonce)
      expect(new Set(executableInlineScriptNonces(secondHtml)), testCase.path).toEqual(
        new Set([secondNonce as string])
      )

      if (testCase.status === 200) {
        const firstEtag = first.headers.get('etag')
        expect(firstEtag, testCase.path).toMatch(/^W\/"[0-9a-f]{24}"$/)
        expect(second.headers.get('etag'), testCase.path).toBe(firstEtag)
        const revalidated = await app.request(`http://rumaq.test${testCase.path}`, {
          headers: { 'if-none-match': firstEtag as string },
        })
        expect(revalidated.status, testCase.path).toBe(304)
        expect(revalidated.headers.get('etag'), testCase.path).toBe(firstEtag)
        expect(revalidated.headers.get('content-security-policy'), testCase.path).toBeNull()
      } else {
        expect(first.headers.get('etag'), testCase.path).toBeNull()
        expect(second.headers.get('etag'), testCase.path).toBeNull()
      }
    }

    for (const staticPath of [
      '/privacy',
      '/credits',
      '/promos',
      '/privacy?lang=en',
      '/watchlist',
      '/index.html',
    ]) {
      const res = await app.request(`http://rumaq.test${staticPath}`)
      expect(res.status, staticPath).toBe(200)
      const html = await res.text()
      expectStrictCsp(res.headers.get('content-security-policy'), {
        expectNonce: false,
        path: staticPath,
      })
      expect(executableInlineScriptNonces(html), staticPath).toEqual([])
    }

    // Trailing-slash 404s serve the nonce-less CSR shell.
    for (const slashPath of ['/zzzz/', '/promos/']) {
      const res = await app.request(`http://rumaq.test${slashPath}`)
      expect(res.status, slashPath).toBe(404)
      expect(res.headers.get('cache-control'), slashPath).toBe('no-store')
      expectStrictCsp(res.headers.get('content-security-policy'), {
        expectNonce: false,
        path: slashPath,
      })
      expect(executableInlineScriptNonces(await res.text()), slashPath).toEqual([])
    }
  })

  test('dehydrated SSR query hashes use React Query canonical key order (#1116)', async () => {
    const campaignId = newId()
    const productId = newId()
    const app = createCspWrappedApp({
      dist: tempDist,
      loaders: createStubLoaders({
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
        campaignId,
        productId,
      }),
    })

    const cases = [
      {
        path: '/',
        expectedHashes: [
          '["public","meta",{"asOf":null}]',
          '["public","home",{"asOf":null,"asOfTo":null,"regionId":null}]',
        ],
      },
      {
        path: '/campaigns',
        expectedHashes: [
          '["public","meta",{"asOf":null}]',
          '["public","campaigns",{"asOf":null,"regionId":null,"status":"all","storeSourceId":null}]',
        ],
      },
      {
        path: `/campaigns/${campaignId}`,
        expectedHashes: [
          '["public","meta",{"asOf":null}]',
          `["public","campaign","${campaignId}",{"asOf":null,"regionId":null}]`,
        ],
      },
      {
        path: `/products/${productId}`,
        expectedHashes: [
          '["public","meta",{"asOf":null}]',
          `["public","product","${productId}",{"asOf":null,"regionId":null}]`,
        ],
      },
    ] as const

    for (const testCase of cases) {
      const res = await app.request(`http://rumaq.test${testCase.path}`)
      expect(res.status, testCase.path).toBe(200)
      const state = readStubSsrState(await res.text())
      expect(
        state.queries.map((query) => query.queryHash),
        testCase.path
      ).toEqual([...testCase.expectedHashes])
    }
  })

  test('SSR render URL keeps client-validated date and brochure search so hydration matches (#1116)', async () => {
    const campaignId = newId()
    const productId = newId()
    const baseLoaders = createStubLoaders({
      nextTransitionAt: '2026-12-01T17:00:00.000Z',
      campaignId,
      productId,
    })
    const homeCalls: Array<{ regionId?: string; asOf?: string; asOfTo?: string }> = []
    const app = createCspWrappedApp({
      dist: tempDist,
      loaders: {
        ...baseLoaders,
        getHome: async (opts) => {
          homeCalls.push({ regionId: opts.regionId, asOf: opts.asOf, asOfTo: opts.asOfTo })
          return (baseLoaders.getHome as NonNullable<WebSsrLoaders['getHome']>)(opts)
        },
      },
    })

    const dated = await app.request('http://rumaq.test/?date=2026-12-26')
    expect(dated.status).toBe(200)
    const datedHtml = await dated.text()
    expect(datedHtml).toContain('data-url="/?date=2026-12-26"')
    expect(datedHtml).toContain('<link rel="canonical" href="/" />')
    expect(readStubSsrState(datedHtml).queries.map((query) => query.queryKey)).toEqual([
      ['public', 'meta', { asOf: null }],
      ['public', 'home', { regionId: null, asOf: '2026-12-26', asOfTo: null }],
    ])
    expect(readStubSsrState(datedHtml).queries.map((query) => query.queryHash)).toEqual([
      '["public","meta",{"asOf":null}]',
      '["public","home",{"asOf":"2026-12-26","asOfTo":null,"regionId":null}]',
    ])
    expect(homeCalls).toEqual([{ regionId: undefined, asOf: '2026-12-26', asOfTo: undefined }])

    // The inclusive range end rides into the render URL, the dehydrated key
    // and the loader call, exactly like the client `publicHomeQueryKey`
    // (#1140) — a missing slot hydrates under a different key and the SSR
    // page renders without its hero count (PR #1354 CI finding).
    const ranged = await app.request('http://rumaq.test/?date=2026-12-26&dateTo=2026-12-31')
    expect(ranged.status).toBe(200)
    const rangedHtml = await ranged.text()
    expect(rangedHtml).toContain('data-url="/?date=2026-12-26&dateTo=2026-12-31"')
    expect(readStubSsrState(rangedHtml).queries.map((query) => query.queryKey)).toEqual([
      ['public', 'meta', { asOf: null }],
      ['public', 'home', { regionId: null, asOf: '2026-12-26', asOfTo: '2026-12-31' }],
    ])
    expect(homeCalls[1]).toEqual({ regionId: undefined, asOf: '2026-12-26', asOfTo: '2026-12-31' })

    // A reversed pair is swapped so the render URL, dehydrated key and loader
    // call all carry the ordered pair like the client `canonicalDateFields` —
    // an unordered pair must never reach `daterange(lower > upper)` as a PG
    // 22000 SSR 500 (#1354 review A2).
    const reversedRange = await app.request('http://rumaq.test/?date=2026-12-31&dateTo=2026-12-26')
    expect(reversedRange.status).toBe(200)
    const reversedHtml = await reversedRange.text()
    expect(reversedHtml).toContain('data-url="/?date=2026-12-26&dateTo=2026-12-31"')
    expect(readStubSsrState(reversedHtml).queries[1]?.queryKey).toEqual([
      'public',
      'home',
      { regionId: null, asOf: '2026-12-26', asOfTo: '2026-12-31' },
    ])
    expect(homeCalls[2]).toEqual({ regionId: undefined, asOf: '2026-12-26', asOfTo: '2026-12-31' })

    // A degenerate date===dateTo collapses to the single date like the
    // client `normalizePromoDateFilter`.
    const degenerate = await app.request('http://rumaq.test/?date=2026-12-26&dateTo=2026-12-26')
    expect(degenerate.status).toBe(200)
    expect(await degenerate.text()).toContain('data-url="/?date=2026-12-26"')
    expect(homeCalls[3]).toEqual({ regionId: undefined, asOf: '2026-12-26', asOfTo: undefined })

    const legacy = await app.request('http://rumaq.test/?from=2026-12-25&to=2026-12-26')
    expect(legacy.status).toBe(200)
    expect(await legacy.text()).toContain('data-url="/?date=2026-12-26"')

    // A present-but-invalid `date` never falls back to the legacy keys: the
    // client coalesces the raw winner first, so both sides render the undated
    // home and one cache entry instead of a hydration flash (#1354 review A4).
    const invalidDateWithLegacyTo = await app.request(
      'http://rumaq.test/?date=not-a-date&to=2026-12-26'
    )
    expect(invalidDateWithLegacyTo.status).toBe(200)
    const invalidDateWithLegacyToHtml = await invalidDateWithLegacyTo.text()
    expect(invalidDateWithLegacyToHtml).toContain('data-url="/"')
    expect(readStubSsrState(invalidDateWithLegacyToHtml).queries[1]?.queryKey).toEqual([
      'public',
      'home',
      { regionId: null, asOf: null, asOfTo: null },
    ])

    const invalidDate = await app.request('http://rumaq.test/?date=not-a-date')
    expect(invalidDate.status).toBe(200)
    const invalidDateHtml = await invalidDate.text()
    expect(invalidDateHtml).toContain('data-url="/"')
    expect(readStubSsrState(invalidDateHtml).queries[1]?.queryKey).toEqual([
      'public',
      'home',
      { regionId: null, asOf: null, asOfTo: null },
    ])
    expect(homeCalls.at(-1)).toEqual({ regionId: undefined, asOf: undefined, asOfTo: undefined })

    // An impossible calendar date is rejected by the same strict ISO validator
    // as the client route, so SSR renders the root URL and skips asOf.
    const invalidCalendar = await app.request('http://rumaq.test/?date=2026-02-31')
    expect(invalidCalendar.status).toBe(200)
    const invalidCalendarHtml = await invalidCalendar.text()
    expect(invalidCalendarHtml).toContain('data-url="/"')
    expect(readStubSsrState(invalidCalendarHtml).queries[1]?.queryKey).toEqual([
      'public',
      'home',
      { regionId: null, asOf: null, asOfTo: null },
    ])
    expect(homeCalls.at(-1)).toEqual({ regionId: undefined, asOf: undefined })

    const brochure = await app.request(
      `http://rumaq.test/campaigns/${campaignId}?view=brochure&page=2&bbox=0.1,0.2,0.5,0.6`
    )
    expect(brochure.status).toBe(200)
    const brochureHtml = await brochure.text()
    expect(brochureHtml).toContain(
      `data-url="/campaigns/${campaignId}?view=brochure&page=2&bbox=0.1%2C0.2%2C0.5%2C0.6"`
    )
    expect(readStubSsrState(brochureHtml).queries[1]?.queryKey).toEqual([
      'public',
      'campaign',
      campaignId,
      { regionId: null, asOf: null },
    ])

    const invalidSearch = await app.request(
      `http://rumaq.test/campaigns/${campaignId}?view=wat&page=0&bbox=bad`
    )
    expect(invalidSearch.status).toBe(200)
    expect(await invalidSearch.text()).toContain(`data-url="/campaigns/${campaignId}"`)
  })

  test('SSR search parsing matches TanStack Router normalization for non-canonical queries (#1116)', async () => {
    const campaignId = newId()
    const productId = newId()
    const app = createCspWrappedApp({
      dist: tempDist,
      loaders: createStubLoaders({
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
        campaignId,
        productId,
      }),
    })

    // Mirrors web/src/features/catalog/catalog.test.tsx parity cases: qss
    // decoding + JSON.parse turns quoted strings and numeric forms into typed
    // values, while duplicate keys become arrays and are dropped by validators.
    const homeCases = [
      { query: '?date="2026-12-26"', date: '2026-12-26' },
      { query: '?date=2026-12-26&date=2026-12-27', date: null },
      { query: '?date=%202026-12-26', date: '2026-12-26' },
      { query: '?date=123', date: null },
      { query: '?from=2026-12-25&to=2026-12-26', date: '2026-12-26' },
      { query: '?date=2026-02-31', date: null },
      // A present-but-invalid `date` wins the raw coalesce over the legacy
      // keys, so the pair drops entirely on both sides (#1354 review A4).
      { query: '?date=not-a-date&to=2026-12-26', date: null },
      { query: '?to=not-a-date&from=2026-12-26', date: null },
    ] as const
    for (const testCase of homeCases) {
      const res = await app.request(`http://rumaq.test/${testCase.query}`)
      expect(res.status, testCase.query).toBe(200)
      const html = await res.text()
      const expectedUrl = testCase.date === null ? '/' : `/?date=${testCase.date}`
      expect(html, testCase.query).toContain(`data-url="${expectedUrl}"`)
      expect(readStubSsrState(html).queries[1]?.queryKey, testCase.query).toEqual([
        'public',
        'home',
        { regionId: null, asOf: testCase.date, asOfTo: null },
      ])
    }

    const campaignCases = [
      { query: '?view="brochure"&page="2"', renderSearch: 'view=brochure&page=2' },
      { query: '?view=all', renderSearch: 'view=all' },
      { query: '?view=items', renderSearch: 'view=items' },
      { query: '?view=products', renderSearch: 'view=products' },
      { query: '?view="all"&page="2"', renderSearch: 'view=all&page=2' },
      {
        query: '?view=all&page=2&bbox=0.1,0.2,0.5,0.6',
        renderSearch: 'view=all&page=2&bbox=0.1%2C0.2%2C0.5%2C0.6',
      },
      { query: '?view=brochure&view=items', renderSearch: '' },
      { query: '?view=all&view=brochure', renderSearch: '' },
      { query: '?page=2.0', renderSearch: 'page=2' },
      { query: '?page=%202', renderSearch: 'page=2' },
      { query: '?page=1e1', renderSearch: 'page=10' },
      { query: '?page=2.5', renderSearch: '' },
      { query: '?page=02', renderSearch: 'page=2' },
      { query: '?page=2&page=3', renderSearch: '' },
      { query: '?bbox="0.1,0.2,0.5,0.6"', renderSearch: 'bbox=0.1%2C0.2%2C0.5%2C0.6' },
      {
        query: '?bbox=0.1,0.2,0.5,0.6&bbox=0.1,0.2,0.5,0.6',
        renderSearch: '',
      },
    ] as const
    for (const testCase of campaignCases) {
      const res = await app.request(`http://rumaq.test/campaigns/${campaignId}${testCase.query}`)
      expect(res.status, testCase.query).toBe(200)
      const html = await res.text()
      const expectedUrl = `/campaigns/${campaignId}${
        testCase.renderSearch === '' ? '' : `?${testCase.renderSearch}`
      }`
      expect(html, testCase.query).toContain(`data-url="${expectedUrl}"`)
      expect(readStubSsrState(html).queries[1]?.queryKey, testCase.query).toEqual([
        'public',
        'campaign',
        campaignId,
        { regionId: null, asOf: null },
      ])
    }
  })

  test('SSR ETags include normalized render search and revalidate each representation separately (#1116)', async () => {
    const campaignId = newId()
    const productId = newId()
    const app = createCspWrappedApp({
      dist: tempDist,
      loaders: createStubLoaders({
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
        campaignId,
        productId,
      }),
    })

    const root = await app.request('http://rumaq.test/')
    const dated = await app.request('http://rumaq.test/?date=2026-12-26')
    expect(root.status).toBe(200)
    expect(dated.status).toBe(200)
    const rootEtag = root.headers.get('etag')
    const datedEtag = dated.headers.get('etag')
    expect(rootEtag).toMatch(/^W\/"[0-9a-f]{24}"$/)
    expect(datedEtag).toMatch(/^W\/"[0-9a-f]{24}"$/)
    expect(datedEtag).not.toBe(rootEtag)

    const datedRevalidated = await app.request('http://rumaq.test/?date=2026-12-26', {
      headers: { 'if-none-match': datedEtag as string },
    })
    expect(datedRevalidated.status).toBe(304)
    expect(datedRevalidated.headers.get('etag')).toBe(datedEtag)
    expect(datedRevalidated.headers.get('content-security-policy')).toBeNull()
    const wrongRepresentation = await app.request('http://rumaq.test/?date=2026-12-26', {
      headers: { 'if-none-match': rootEtag as string },
    })
    expect(wrongRepresentation.status).toBe(200)

    // An impossible calendar date normalizes to the root representation.
    const invalidCalendar = await app.request('http://rumaq.test/?date=2026-02-31')
    expect(invalidCalendar.status).toBe(200)
    expect(await invalidCalendar.text()).toContain('data-url="/"')
    expect(invalidCalendar.headers.get('etag')).toBe(rootEtag)

    const page1 = await app.request(`http://rumaq.test/campaigns/${campaignId}`)
    const page2 = await app.request(
      `http://rumaq.test/campaigns/${campaignId}?view=brochure&page=2`
    )
    expect(page1.status).toBe(200)
    expect(page2.status).toBe(200)
    const page1Etag = page1.headers.get('etag')
    const page2Etag = page2.headers.get('etag')
    expect(page2Etag).not.toBe(page1Etag)
    const page2Revalidated = await app.request(
      `http://rumaq.test/campaigns/${campaignId}?view=brochure&page=2`,
      { headers: { 'if-none-match': page2Etag as string } }
    )
    expect(page2Revalidated.status).toBe(304)
    expect(page2Revalidated.headers.get('etag')).toBe(page2Etag)

    const allView = await app.request(`http://rumaq.test/campaigns/${campaignId}?view=all`)
    expect(allView.status).toBe(200)
    const allViewEtag = allView.headers.get('etag')
    expect(allViewEtag).toMatch(/^W\/"[0-9a-f]{24}"$/)
    expect(allViewEtag).not.toBe(page1Etag)
    expect(allViewEtag).not.toBe(page2Etag)
    const allViewRevalidated = await app.request(
      `http://rumaq.test/campaigns/${campaignId}?view=all`,
      { headers: { 'if-none-match': allViewEtag as string } }
    )
    expect(allViewRevalidated.status).toBe(304)
    expect(allViewRevalidated.headers.get('etag')).toBe(allViewEtag)

    // Invalid search normalizes to the same representation as the bare path.
    const invalidView = await app.request(`http://rumaq.test/campaigns/${campaignId}?view=wat`)
    expect(invalidView.status).toBe(200)
    expect(invalidView.headers.get('etag')).toBe(page1Etag)
  })

  test('localises SSR metadata, canonical, hreflang and og:url for id and en, including invalid-id 404', async () => {
    const campaignId = newId()
    const productId = newId()
    const missingCampaignId = newId()
    const missingProductId = newId()
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      loaders: createStubLoaders({
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
        campaignId,
        productId,
      }),
    })

    const cases = [
      {
        url: '/',
        locale: 'id',
        status: 200,
        title: 'RumaQ — Promo Terverifikasi',
        description: 'Daftar promo supermarket terverifikasi dari publikasi resmi.',
        canonicalPath: '/',
      },
      {
        url: '/?lang=en',
        locale: 'en',
        status: 200,
        title: 'RumaQ — Verified Promos',
        description: 'List of verified supermarket promos from official publications.',
        canonicalPath: '/',
      },
      {
        url: '/campaigns',
        locale: 'id',
        status: 200,
        title: 'Katalog & Brosur — RumaQ',
        description: 'Daftar brosur supermarket yang sedang berlaku.',
        canonicalPath: '/campaigns',
      },
      {
        url: '/campaigns?lang=en',
        locale: 'en',
        status: 200,
        title: 'Catalog & Brochures — RumaQ',
        description: 'List of current supermarket brochures.',
        canonicalPath: '/campaigns',
      },
      {
        url: `/campaigns/${campaignId}`,
        locale: 'id',
        status: 200,
        title: 'Katalog Mingguan — RumaQ',
        description: 'Detail brosur promo terverifikasi.',
        canonicalPath: `/campaigns/${campaignId}`,
      },
      {
        url: `/campaigns/${campaignId}?lang=en`,
        locale: 'en',
        status: 200,
        title: 'Katalog Mingguan — RumaQ',
        description: 'Verified promo brochure details.',
        canonicalPath: `/campaigns/${campaignId}`,
      },
      {
        url: `/campaigns/${missingCampaignId}`,
        locale: 'id',
        status: 404,
        title: 'Brosur Tidak Ditemukan — RumaQ',
        description: 'Brosur tidak ditemukan.',
        canonicalPath: `/campaigns/${missingCampaignId}`,
      },
      {
        url: `/campaigns/${missingCampaignId}?lang=en`,
        locale: 'en',
        status: 404,
        title: 'Brochure Not Found — RumaQ',
        description: 'Brochure not found.',
        canonicalPath: `/campaigns/${missingCampaignId}`,
      },
      {
        url: `/campaigns/11111111-1111-1111-1111-111111111111`,
        locale: 'id',
        status: 404,
        title: 'Brosur Tidak Ditemukan — RumaQ',
        description: 'Brosur tidak ditemukan.',
        canonicalPath: '/campaigns',
      },
      {
        url: '/campaigns/not-a-uuid-probe',
        locale: 'id',
        status: 404,
        title: 'Brosur Tidak Ditemukan — RumaQ',
        description: 'Brosur tidak ditemukan.',
        canonicalPath: '/campaigns',
      },
      {
        url: '/campaigns/not-a-uuid-probe?lang=en',
        locale: 'en',
        status: 404,
        title: 'Brochure Not Found — RumaQ',
        description: 'Brochure not found.',
        canonicalPath: '/campaigns',
      },
      {
        url: `/products/${productId}`,
        locale: 'id',
        status: 200,
        title: 'Produk Uji — RumaQ',
        description: 'Detail barang dan Promo terverifikasi.',
        canonicalPath: `/products/${productId}`,
      },
      {
        url: `/products/${productId}?lang=en`,
        locale: 'en',
        status: 200,
        title: 'Produk Uji — RumaQ',
        description: 'Verified promo details for this product.',
        canonicalPath: `/products/${productId}`,
      },
      {
        url: `/products/${missingProductId}`,
        locale: 'id',
        status: 404,
        title: 'Produk Tidak Ditemukan — RumaQ',
        description: 'Produk tidak ditemukan.',
        canonicalPath: `/products/${missingProductId}`,
      },
      {
        url: `/products/${missingProductId}?lang=en`,
        locale: 'en',
        status: 404,
        title: 'Product Not Found — RumaQ',
        description: 'Product not found.',
        canonicalPath: `/products/${missingProductId}`,
      },
      {
        url: '/products/not-a-uuid-probe',
        locale: 'id',
        status: 404,
        title: 'Produk Tidak Ditemukan — RumaQ',
        description: 'Produk tidak ditemukan.',
        canonicalPath: '/products',
      },
      {
        url: '/products/not-a-uuid-probe?lang=en',
        locale: 'en',
        status: 404,
        title: 'Product Not Found — RumaQ',
        description: 'Product not found.',
        canonicalPath: '/products',
      },
      {
        url: '/zzzz',
        locale: 'id',
        status: 404,
        title: 'Halaman Tidak Ditemukan — RumaQ',
        description: 'Halaman tidak ditemukan.',
        canonicalPath: '/zzzz',
      },
      {
        url: '/zzzz?lang=en',
        locale: 'en',
        status: 404,
        title: 'Page Not Found — RumaQ',
        description: 'Page not found.',
        canonicalPath: '/zzzz',
      },
    ] as const

    for (const testCase of cases) {
      const res = await app.request(`http://rumaq.test${testCase.url}`)
      expect(res.status, testCase.url).toBe(testCase.status)
      const html = await res.text()
      const defaultHref = testCase.canonicalPath
      const englishHref = `${testCase.canonicalPath}?lang=en`
      expectHeadMetadata(html, {
        locale: testCase.locale,
        title: testCase.title,
        description: testCase.description,
        canonicalHref: testCase.locale === 'en' ? englishHref : defaultHref,
        defaultHref,
        englishHref,
      })
    }
  })

  test('product/campaign detail heads use the loaded name and never leak ids (#1134)', async () => {
    const campaignId = newId()
    const productId = newId()
    const blankProductId = newId()
    const uuidTitledCampaignId = newId()
    const makeDetail = <T>(id: string, detail: T) => ({
      data: detail,
      etag: `W/"detail-${id}"`,
      nextTransitionAt: '2026-12-01T17:00:00.000Z',
    })
    const detailLoaders: WebSsrLoaders = {
      getMeta: async () => ({
        data: {
          asOf: '2026-12-01',
          nextTransitionAt: '2026-12-01T17:00:00.000Z',
          enabledPublicStoreCount: 1,
          promoRange: null,
          retailers: [],
        },
        etag: 'W/"meta-1"',
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
      }),
      getCampaignById: async ({ campaignId: requestedId }) => {
        if (requestedId === campaignId) {
          return makeDetail(requestedId, {
            status: 'current',
            campaign: {
              campaignId,
              campaignRevisionId: newId(),
              storeSourceId: newId(),
              storeName: 'Superindo',
              retailerId: newId(),
              retailerSlug: 'superindo',
              retailerName: 'Superindo',
              sourceCampaignRef: 'ref-1',
              title: '  Katalog   Mingguan\nSuperindo  ',
              validFrom: '2026-12-01',
              validUntil: '2026-12-10',
              validUntilInclusive: '2026-12-09',
              status: 'current',
              pageCount: 1,
              verifiedOfferCount: 0,
              coverEvidence: null,
              createdAt: '2026-12-01T00:00:00.000Z',
            },
            pages: [],
            offers: [],
            pageOfferCount: 0,
            pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
            meta: { asOf: '2026-12-01', nextTransitionAt: '2026-12-01T17:00:00.000Z' },
          })
        }
        if (requestedId === uuidTitledCampaignId) {
          return makeDetail(requestedId, {
            status: 'current',
            campaign: {
              campaignId: requestedId,
              campaignRevisionId: newId(),
              storeSourceId: newId(),
              storeName: 'Superindo',
              retailerId: newId(),
              retailerSlug: 'superindo',
              retailerName: 'Superindo',
              sourceCampaignRef: 'ref-2',
              title: requestedId,
              validFrom: '2026-12-01',
              validUntil: '2026-12-10',
              validUntilInclusive: '2026-12-09',
              status: 'current',
              pageCount: 1,
              verifiedOfferCount: 0,
              coverEvidence: null,
              createdAt: '2026-12-01T00:00:00.000Z',
            },
            pages: [],
            offers: [],
            pageOfferCount: 0,
            pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
            meta: { asOf: '2026-12-01', nextTransitionAt: '2026-12-01T17:00:00.000Z' },
          })
        }
        return null
      },
      getProductById: async ({ productId: requestedId }) => {
        if (requestedId === productId) {
          return makeDetail(requestedId, {
            status: 'current',
            product: {
              id: productId,
              name: '  Minyak\tGoreng  2L ',
              brand: 'Sania',
              sizeLabel: '2 L',
              packLabel: null,
              variant: null,
              categorySlug: null,
              image: null,
            },
            currentOffers: [],
            lastKnownValidUntilInclusive: null,
            meta: {
              asOf: '2026-12-01',
              nextTransitionAt: '2026-12-01T17:00:00.000Z',
              enabledPublicStoreCount: 1,
            },
          })
        }
        if (requestedId === blankProductId) {
          return makeDetail(requestedId, {
            status: 'current',
            product: {
              id: requestedId,
              name: '   ',
              brand: null,
              sizeLabel: null,
              packLabel: null,
              variant: null,
              categorySlug: null,
              image: null,
            },
            currentOffers: [],
            lastKnownValidUntilInclusive: null,
            meta: {
              asOf: '2026-12-01',
              nextTransitionAt: '2026-12-01T17:00:00.000Z',
              enabledPublicStoreCount: 1,
            },
          })
        }
        return null
      },
    }
    const app = webRoutes({ sql: dummySql, webDistDir: tempDist, loaders: detailLoaders })

    const campaignIdHtml = await (
      await app.request(`http://rumaq.test/campaigns/${campaignId}`)
    ).text()
    expect(campaignIdHtml).toContain('<title>Katalog Mingguan Superindo — RumaQ</title>')
    expect(campaignIdHtml).not.toMatch(/<title>[^<]*[0-9a-f]{8}-/i)
    const campaignIdEnHtml = await (
      await app.request(`http://rumaq.test/campaigns/${campaignId}?lang=en`)
    ).text()
    expect(campaignIdEnHtml).toContain('<title>Katalog Mingguan Superindo — RumaQ</title>')

    const productHtml = await (await app.request(`http://rumaq.test/products/${productId}`)).text()
    expect(productHtml).toContain('<title>Minyak Goreng 2L — RumaQ</title>')
    expect(productHtml).not.toMatch(/<title>[^<]*[0-9a-f]{8}-/i)
    const productEnHtml = await (
      await app.request(`http://rumaq.test/products/${productId}?lang=en`)
    ).text()
    expect(productEnHtml).toContain('<title>Minyak Goreng 2L — RumaQ</title>')

    // Empty or UUID-like loaded names fall back to the localized noun title.
    const blankProductHtml = await (
      await app.request(`http://rumaq.test/products/${blankProductId}`)
    ).text()
    expect(blankProductHtml).toContain('<title>Produk — RumaQ</title>')
    expect(blankProductHtml).toContain(`data-url="/products/${blankProductId}"`)
    expect(blankProductHtml).not.toMatch(/<title>[^<]*[0-9a-f]{8}-/i)

    const uuidCampaignHtml = await (
      await app.request(`http://rumaq.test/campaigns/${uuidTitledCampaignId}`)
    ).text()
    expect(uuidCampaignHtml).toContain('<title>Brosur — RumaQ</title>')
    expect(uuidCampaignHtml).not.toMatch(/<title>[^<]*[0-9a-f]{8}-/i)
  })

  test('detail titles escape HTML metacharacters from loaded names (#1134)', async () => {
    // Loaded names are external pipeline data, so the SSR <title> and og:title
    // must never emit raw markup even when a stored name looks like HTML.
    const campaignId = newId()
    const productId = newId()
    const makeDetail = <T>(id: string, detail: T) => ({
      data: detail,
      etag: `W/"detail-${id}"`,
      nextTransitionAt: '2026-12-01T17:00:00.000Z',
    })
    const meta = {
      asOf: '2026-12-01',
      nextTransitionAt: '2026-12-01T17:00:00.000Z',
      enabledPublicStoreCount: 1,
    }
    const detailLoaders: WebSsrLoaders = {
      getMeta: async () => ({
        data: { ...meta, promoRange: null, retailers: [] },
        etag: 'W/"meta-1"',
        nextTransitionAt: meta.nextTransitionAt,
      }),
      getCampaignById: async ({ campaignId: requestedId }) =>
        requestedId === campaignId
          ? makeDetail(requestedId, {
              status: 'current',
              campaign: {
                campaignId: requestedId,
                campaignRevisionId: newId(),
                storeSourceId: newId(),
                storeName: 'Superindo',
                retailerId: newId(),
                retailerSlug: 'superindo',
                retailerName: 'Superindo',
                sourceCampaignRef: 'ref-xss',
                title: 'Brosur <b>"A"&</b>',
                validFrom: '2026-12-01',
                validUntil: '2026-12-10',
                validUntilInclusive: '2026-12-09',
                status: 'current',
                pageCount: 1,
                verifiedOfferCount: 0,
                coverEvidence: null,
                createdAt: '2026-12-01T00:00:00.000Z',
              },
              pages: [],
              offers: [],
              pageOfferCount: 0,
              pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
              meta: { asOf: meta.asOf, nextTransitionAt: meta.nextTransitionAt },
            })
          : null,
      getProductById: async ({ productId: requestedId }) =>
        requestedId === productId
          ? makeDetail(requestedId, {
              status: 'current',
              product: {
                id: requestedId,
                name: 'Minyak <script>alert("x")</script> & Goreng',
                brand: null,
                sizeLabel: null,
                packLabel: null,
                variant: null,
                categorySlug: null,
                image: null,
              },
              currentOffers: [],
              lastKnownValidUntilInclusive: null,
              meta,
            })
          : null,
    }
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      loaders: detailLoaders,
    })

    const campaignHtml = await (
      await app.request(`http://rumaq.test/campaigns/${campaignId}`)
    ).text()
    const campaignEscaped = 'Brosur &lt;b&gt;&quot;A&quot;&amp;&lt;/b&gt; — RumaQ'
    expect(campaignHtml).toContain(`<title>${campaignEscaped}</title>`)
    expect(campaignHtml).toContain(`<meta property="og:title" content="${campaignEscaped}" />`)
    expect(campaignHtml).not.toContain('<b>')
    expect(campaignHtml).not.toContain('<title>Brosur <b>')
    expect(campaignHtml).not.toContain('<script>')

    const productHtml = await (await app.request(`http://rumaq.test/products/${productId}`)).text()
    const productEscaped =
      'Minyak &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; Goreng — RumaQ'
    expect(productHtml).toContain(`<title>${productEscaped}</title>`)
    expect(productHtml).toContain(`<meta property="og:title" content="${productEscaped}" />`)
    expect(productHtml).not.toContain('<script>alert')
    expect(productHtml).not.toContain('<title>Minyak <script>')
  })

  test('ignores invalid ?regionId= on all SSR routes and keeps valid UUID filtering', async () => {
    const campaignId = newId()
    const productId = newId()
    const validRegionId = newId()
    const fixedNow = new Date('2026-12-01T16:59:15.000Z')
    const baseLoaders = createStubLoaders({
      nextTransitionAt: '2026-12-01T17:00:00.000Z',
      campaignId,
      productId,
    }) as Required<WebSsrLoaders>
    const loaderCalls: Array<{ loader: string; regionId: string | null }> = []
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      now: () => fixedNow,
      loaders: {
        getMeta: baseLoaders.getMeta,
        getHome: (opts) => {
          loaderCalls.push({ loader: 'home', regionId: opts.regionId ?? null })
          return baseLoaders.getHome(opts)
        },
        queryCampaigns: (opts) => {
          loaderCalls.push({ loader: 'campaigns', regionId: opts.regionId ?? null })
          return baseLoaders.queryCampaigns(opts)
        },
        getCampaignById: (opts) => {
          loaderCalls.push({ loader: 'campaign', regionId: opts.regionId ?? null })
          return baseLoaders.getCampaignById(opts)
        },
        getProductById: (opts) => {
          loaderCalls.push({ loader: 'product', regionId: opts.regionId ?? null })
          return baseLoaders.getProductById(opts)
        },
      },
    })

    const cases = [
      {
        loader: 'home',
        path: '/',
        title: 'RumaQ — Promo Terverifikasi',
        description: 'Daftar promo supermarket terverifikasi dari publikasi resmi.',
        queryKey: (regionId: string | null) => [
          'public',
          'home',
          { regionId, asOf: null, asOfTo: null },
        ],
      },
      {
        loader: 'campaigns',
        path: '/campaigns',
        title: 'Katalog & Brosur — RumaQ',
        description: 'Daftar brosur supermarket yang sedang berlaku.',
        queryKey: (regionId: string | null) => [
          'public',
          'campaigns',
          { regionId, storeSourceId: null, status: 'all', asOf: null },
        ],
      },
      {
        loader: 'campaign',
        path: `/campaigns/${campaignId}`,
        title: 'Katalog Mingguan — RumaQ',
        description: 'Detail brosur promo terverifikasi.',
        queryKey: (regionId: string | null) => [
          'public',
          'campaign',
          campaignId,
          { regionId, asOf: null },
        ],
      },
      {
        loader: 'product',
        path: `/products/${productId}`,
        title: 'Produk Uji — RumaQ',
        description: 'Detail barang dan Promo terverifikasi.',
        queryKey: (regionId: string | null) => [
          'public',
          'product',
          productId,
          { regionId, asOf: null },
        ],
      },
    ] as const

    // Mirrors the client `asOptionalUuid` (#1098) controls: whitespace is
    // trimmed, uppercase/nil/all-f UUIDs are valid, and RFC-invalid UUID
    // shapes are ignored.
    const invalidRegionIds = [
      '123',
      'not-a-uuid',
      '',
      '   ',
      '11111111-1111-1111-1111-111111111111',
    ]
    const validControls = [
      { raw: validRegionId, expected: validRegionId },
      { raw: `  ${validRegionId}  `, expected: validRegionId },
      { raw: validRegionId.toUpperCase(), expected: validRegionId.toUpperCase() },
      {
        raw: '00000000-0000-0000-0000-000000000000',
        expected: '00000000-0000-0000-0000-000000000000',
      },
      {
        raw: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
        expected: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
      },
    ] as const

    for (const testCase of cases) {
      const baseRes = await app.request(`http://rumaq.test${testCase.path}`)
      expect(baseRes.status, testCase.path).toBe(200)
      const baseEtag = baseRes.headers.get('etag')
      expect(baseEtag).toMatch(/^W\/"[0-9a-f]{24}"$/)

      for (const invalidRegionId of invalidRegionIds) {
        const url = `${testCase.path}?regionId=${encodeURIComponent(invalidRegionId)}`
        loaderCalls.length = 0
        const res = await app.request(`http://rumaq.test${url}`)
        expect(res.status, url).toBe(200)
        expect(res.headers.get('content-type'), url).toContain('text/html')
        expect(res.headers.get('cache-control'), url).toBe('public, max-age=45, s-maxage=45')
        expect(res.headers.get('etag'), url).toBe(baseEtag)
        expect(loaderCalls, url).toEqual([{ loader: testCase.loader, regionId: null }])

        const html = await res.text()
        expect(html, url).toContain(`data-url="${testCase.path}"`)
        expect(html, url).not.toContain('regionId=')
        expectHeadMetadata(html, {
          locale: 'id',
          title: testCase.title,
          description: testCase.description,
          canonicalHref: testCase.path,
          defaultHref: testCase.path,
          englishHref: `${testCase.path}?lang=en`,
        })
        expect(
          readStubSsrState(html).queries.map((query) => query.queryKey),
          url
        ).toEqual([['public', 'meta', { asOf: null }], testCase.queryKey(null)])
      }

      for (const control of validControls) {
        const validUrl = `${testCase.path}?regionId=${encodeURIComponent(control.raw)}`
        loaderCalls.length = 0
        const validRes = await app.request(`http://rumaq.test${validUrl}`)
        expect(validRes.status, validUrl).toBe(200)
        expect(validRes.headers.get('content-type'), validUrl).toContain('text/html')
        expect(validRes.headers.get('cache-control'), validUrl).toBe(
          'public, max-age=45, s-maxage=45'
        )
        const validEtag = validRes.headers.get('etag')
        expect(validEtag, validUrl).toMatch(/^W\/"[0-9a-f]{24}"$/)
        // The stub loaders include regionId in their data ETag like the real
        // loaders, so a valid filter must not share the unfiltered ETag.
        expect(validEtag, validUrl).not.toBe(baseEtag)
        expect(loaderCalls, validUrl).toEqual([
          { loader: testCase.loader, regionId: control.expected },
        ])

        const validHtml = await validRes.text()
        expect(validHtml, validUrl).toContain(
          `data-url="${testCase.path}?regionId=${control.expected}"`
        )
        expectHeadMetadata(validHtml, {
          locale: 'id',
          title: testCase.title,
          description: testCase.description,
          canonicalHref: testCase.path,
          defaultHref: testCase.path,
          englishHref: `${testCase.path}?lang=en`,
        })
        expect(
          readStubSsrState(validHtml).queries.map((query) => query.queryKey),
          validUrl
        ).toEqual([['public', 'meta', { asOf: null }], testCase.queryKey(control.expected)])

        const notModified = await app.request(`http://rumaq.test${validUrl}`, {
          headers: { 'if-none-match': validEtag as string },
        })
        expect(notModified.status, validUrl).toBe(304)
        expect(notModified.headers.get('etag'), validUrl).toBe(validEtag)
        expect(notModified.headers.get('cache-control'), validUrl).toBe(
          'public, max-age=45, s-maxage=45'
        )

        const baseEtagOnValid = await app.request(`http://rumaq.test${validUrl}`, {
          headers: { 'if-none-match': baseEtag as string },
        })
        expect(baseEtagOnValid.status, validUrl).toBe(200)
        expect(baseEtagOnValid.headers.get('etag'), validUrl).toBe(validEtag)
      }
    }

    // Invalid lang and invalid regionId are ignored together, falling back to
    // the default locale `id` with canonical metadata; a valid lang pairs with
    // an ignored regionId and keeps the rendered URL canonical without the
    // dropped regionId.
    loaderCalls.length = 0
    const badLang = await app.request(
      `http://rumaq.test/campaigns/${campaignId}?regionId=123&lang=fr`
    )
    expect(badLang.status).toBe(200)
    expect(badLang.headers.get('cache-control')).toBe('public, max-age=45, s-maxage=45')
    expect(loaderCalls).toEqual([{ loader: 'campaign', regionId: null }])
    const badLangHtml = await badLang.text()
    expect(badLangHtml).toContain(`data-url="/campaigns/${campaignId}"`)
    expect(badLangHtml).not.toContain('lang=fr')
    expect(badLangHtml).not.toContain('regionId=')
    expectHeadMetadata(badLangHtml, {
      locale: 'id',
      title: 'Katalog Mingguan — RumaQ',
      description: 'Detail brosur promo terverifikasi.',
      canonicalHref: `/campaigns/${campaignId}`,
      defaultHref: `/campaigns/${campaignId}`,
      englishHref: `/campaigns/${campaignId}?lang=en`,
    })

    loaderCalls.length = 0
    const enIgnored = await app.request(
      `http://rumaq.test/campaigns/${campaignId}?regionId=123&lang=en`
    )
    expect(enIgnored.status).toBe(200)
    expect(enIgnored.headers.get('cache-control')).toBe('public, max-age=45, s-maxage=45')
    expect(loaderCalls).toEqual([{ loader: 'campaign', regionId: null }])
    const enHtml = await enIgnored.text()
    expect(enHtml).toContain(`data-url="/campaigns/${campaignId}?lang=en"`)
    expect(enHtml).not.toContain('regionId=')
    expectHeadMetadata(enHtml, {
      locale: 'en',
      title: 'Katalog Mingguan — RumaQ',
      description: 'Verified promo brochure details.',
      canonicalHref: `/campaigns/${campaignId}?lang=en`,
      defaultHref: `/campaigns/${campaignId}`,
      englishHref: `/campaigns/${campaignId}?lang=en`,
    })
  })

  test('ignores invalid, empty and whitespace ?lang= on all SSR routes and keeps valid id/en locales', async () => {
    const campaignId = newId()
    const productId = newId()
    const fixedNow = new Date('2026-12-01T16:59:15.000Z')
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      now: () => fixedNow,
      loaders: createStubLoaders({
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
        campaignId,
        productId,
      }),
    })

    const cases = [
      {
        path: '/',
        title: 'RumaQ — Promo Terverifikasi',
        description: 'Daftar promo supermarket terverifikasi dari publikasi resmi.',
      },
      {
        path: '/campaigns',
        title: 'Katalog & Brosur — RumaQ',
        description: 'Daftar brosur supermarket yang sedang berlaku.',
      },
      {
        path: `/campaigns/${campaignId}`,
        title: 'Katalog Mingguan — RumaQ',
        description: 'Detail brosur promo terverifikasi.',
      },
      {
        path: `/products/${productId}`,
        title: 'Produk Uji — RumaQ',
        description: 'Detail barang dan Promo terverifikasi.',
      },
    ] as const

    // Supported locales match exactly; anything else is treated as absent and
    // falls back to the default `id` locale (#1151), mirroring the client's
    // `parseExplicitLocale`.
    const invalidLangs = ['xx', 'fr', '', '   ', 'EN', ' en ']

    for (const testCase of cases) {
      const baseRes = await app.request(`http://rumaq.test${testCase.path}`)
      expect(baseRes.status, testCase.path).toBe(200)
      const baseEtag = baseRes.headers.get('etag')
      expect(baseEtag, testCase.path).toMatch(/^W\/"[0-9a-f]{24}"$/)

      for (const invalidLang of invalidLangs) {
        const url = `${testCase.path}?lang=${encodeURIComponent(invalidLang)}`
        const res = await app.request(`http://rumaq.test${url}`)
        expect(res.status, url).toBe(200)
        expect(res.headers.get('content-type'), url).toContain('text/html')
        expect(res.headers.get('cache-control'), url).toBe('public, max-age=45, s-maxage=45')
        expect(res.headers.get('etag'), url).toBe(baseEtag)
        const html = await res.text()
        expect(html, url).toContain('<html lang="id">')
        expect(html, url).toContain(`data-url="${testCase.path}"`)
        expectHeadMetadata(html, {
          locale: 'id',
          title: testCase.title,
          description: testCase.description,
          canonicalHref: testCase.path,
          defaultHref: testCase.path,
          englishHref: `${testCase.path}?lang=en`,
        })

        const notModified = await app.request(`http://rumaq.test${url}`, {
          headers: { 'if-none-match': baseEtag as string },
        })
        expect(notModified.status, url).toBe(304)
        expect(notModified.headers.get('etag'), url).toBe(baseEtag)
      }

      // Valid ?lang=id keeps the Indonesian representation; valid ?lang=en
      // keeps its English metadata and cacheable ETag.
      const idUrl = `${testCase.path}?lang=id`
      const idRes = await app.request(`http://rumaq.test${idUrl}`)
      expect(idRes.status, idUrl).toBe(200)
      expect(idRes.headers.get('etag'), idUrl).toBe(baseEtag)
      const idHtml = await idRes.text()
      expect(idHtml, idUrl).toContain('<html lang="id">')
      expect(idHtml, idUrl).toContain(`data-url="${testCase.path}"`)

      const enUrl = `${testCase.path}?lang=en`
      const enRes = await app.request(`http://rumaq.test${enUrl}`)
      expect(enRes.status, enUrl).toBe(200)
      expect(enRes.headers.get('cache-control'), enUrl).toBe('public, max-age=45, s-maxage=45')
      expect(enRes.headers.get('etag'), enUrl).not.toBe(baseEtag)
      const enHtml = await enRes.text()
      expect(enHtml, enUrl).toContain('<html lang="en">')
      expect(enHtml, enUrl).toContain(`data-url="${testCase.path}?lang=en"`)

      // Duplicate `lang` params resolve like the client's `URLSearchParams.get`:
      // the first value wins, so `?lang=en&lang=fr` stays English while
      // `?lang=fr&lang=en` falls back to `id` like an absent param (#1151).
      const dupValidFirst = await app.request(`http://rumaq.test${testCase.path}?lang=en&lang=fr`)
      expect(dupValidFirst.status, enUrl).toBe(200)
      expect(dupValidFirst.headers.get('etag'), enUrl).toBe(enRes.headers.get('etag'))
      expect(await dupValidFirst.text(), enUrl).toContain('<html lang="en">')

      const dupInvalidFirstUrl = `${testCase.path}?lang=fr&lang=en`
      const dupInvalidFirst = await app.request(`http://rumaq.test${dupInvalidFirstUrl}`)
      expect(dupInvalidFirst.status, dupInvalidFirstUrl).toBe(200)
      expect(dupInvalidFirst.headers.get('etag'), dupInvalidFirstUrl).toBe(baseEtag)
      const dupInvalidFirstHtml = await dupInvalidFirst.text()
      expect(dupInvalidFirstHtml, dupInvalidFirstUrl).toContain('<html lang="id">')
      expect(dupInvalidFirstHtml, dupInvalidFirstUrl).not.toContain('<html lang="en">')
    }

    // Invalid-id routes also fall back to the Indonesian 404 page instead of
    // returning a plain-text 400.
    for (const invalidIdPath of ['/campaigns/not-a-uuid-probe', '/products/not-a-uuid-probe']) {
      for (const invalidLang of invalidLangs) {
        const url = `${invalidIdPath}?lang=${encodeURIComponent(invalidLang)}`
        const res = await app.request(`http://rumaq.test${url}`)
        expect(res.status, url).toBe(404)
        expect(res.headers.get('content-type'), url).toContain('text/html')
        expect(res.headers.get('cache-control'), url).toBe('no-store')
        expect(await res.text(), url).toContain('<html lang="id">')
      }
    }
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

      // An unknown web path through the catch-all follows the same render-error
      // path: plain-text 500 with no-store and no ETag/HTML.
      const unknownErr = await errApp.request('http://rumaq.test/zzzz')
      expect(unknownErr.status).toBe(500)
      expect(unknownErr.headers.get('cache-control')).toBe('no-store')
      expect(unknownErr.headers.get('etag')).toBeNull()
      expect(await unknownErr.text()).toBe('Internal Server Error')
      expect(errorCalls.length).toBe(3)

      // A renderer bundle load failure behaves the same way.
      const loadErrDist = createTempWebDist()
      try {
        writeFileSync(
          join(loadErrDist, 'ssr', 'entry-server.js'),
          'export const missingRenderPublicPage = true'
        )
        const loadErrApp = webRoutes({
          sql: dummySql,
          webDistDir: loadErrDist,
          log: spyLog,
          loaders: createStubLoaders({ nextTransitionAt: '2026-12-01T17:00:00.000Z' }),
        })
        const loadErr = await loadErrApp.request('http://rumaq.test/zzzz')
        expect(loadErr.status).toBe(500)
        expect(loadErr.headers.get('cache-control')).toBe('no-store')
        expect(await loadErr.text()).toBe('Internal Server Error')
        expect(errorCalls.length).toBe(4)
      } finally {
        rmSync(loadErrDist, { recursive: true, force: true })
      }
    } finally {
      rmSync(errDist, { recursive: true, force: true })
    }
  })

  test('serves prerendered static pages and their SW precache paths, strict CSR private routes, /sw.js, /logo-rumaq-v3.svg, and allowlisted /assets/* without source maps', async () => {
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

    const appleTouchIcon = await app.request('http://rumaq.test/apple-touch-icon.png')
    expect(appleTouchIcon.status).toBe(200)
    expect(appleTouchIcon.headers.get('content-type')).toBe('image/png')
    expect(appleTouchIcon.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300')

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

    for (const [assetPath, expectedContentType] of [
      ['/assets/app-abc123.js', 'javascript'],
      ['/assets/app-abc123.css', 'text/css'],
      ['/assets/logo-abc123.png', 'image/png'],
      ['/assets/font-abc123.woff2', 'font/woff2'],
    ] as const) {
      const assetOk = await app.request(`http://rumaq.test${assetPath}`)
      expect(assetOk.status, assetPath).toBe(200)
      expect(assetOk.headers.get('cache-control'), assetPath).toBe(
        'public, max-age=31536000, immutable'
      )
      expect(assetOk.headers.get('content-type'), assetPath).toContain(expectedContentType)
    }

    const nestedAsset = await app.request('http://rumaq.test/assets/nested/chunk-abc123.js')
    expect(nestedAsset.status).toBe(200)
    expect(nestedAsset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(nestedAsset.headers.get('content-type')).toContain('javascript')

    // Source maps are rejected even though the fixture files exist on disk:
    // answering 200 would expose sourcesContent under immutable caching (#1147).
    for (const mapPath of [
      '/assets/app-abc123.js.map',
      '/assets/app-abc123.css.map',
      '/assets/nested/chunk-abc123.js.map',
      '/assets/app-abc123.js%2emap',
      '/assets/app-abc123.js.MAP',
    ]) {
      const sourceMap = await app.request(`http://rumaq.test${mapPath}`)
      expect(sourceMap.status, mapPath).toBe(404)
      expect(sourceMap.headers.get('cache-control'), mapPath).toBe('no-store')
      expect(await sourceMap.text(), mapPath).not.toContain('sourcesContent')
    }

    // Query strings do not change the asset / map decision.
    const queryAsset = await app.request('http://rumaq.test/assets/app-abc123.js?v=20261226')
    expect(queryAsset.status).toBe(200)
    expect(queryAsset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    const queryMap = await app.request('http://rumaq.test/assets/app-abc123.js.map?v=20261226')
    expect(queryMap.status).toBe(404)
    expect(queryMap.headers.get('cache-control')).toBe('no-store')

    // Unknown extensions are not public assets either, even when present.
    const unknownAsset = await app.request('http://rumaq.test/assets/notes-abc123.txt')
    expect(unknownAsset.status).toBe(404)
    expect(unknownAsset.headers.get('cache-control')).toBe('no-store')

    // HEAD mirrors GET headers and status without a body.
    const headAsset = await app.request('http://rumaq.test/assets/app-abc123.js', {
      method: 'HEAD',
    })
    expect(headAsset.status).toBe(200)
    expect(headAsset.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(headAsset.headers.get('content-type')).toContain('javascript')
    expect(await headAsset.text()).toBe('')
    const headMap = await app.request('http://rumaq.test/assets/app-abc123.js.map', {
      method: 'HEAD',
    })
    expect(headMap.status).toBe(404)
    expect(headMap.headers.get('cache-control')).toBe('no-store')
    expect(await headMap.text()).toBe('')
    const headUnknown = await app.request('http://rumaq.test/assets/notes-abc123.txt', {
      method: 'HEAD',
    })
    expect(headUnknown.status).toBe(404)
    expect(headUnknown.headers.get('cache-control')).toBe('no-store')
    expect(await headUnknown.text()).toBe('')

    const traversal = await app.request('http://rumaq.test/assets/%2e%2e%2findex.html')
    expect(traversal.status).toBe(404)
    expect(traversal.headers.get('cache-control')).toBe('no-store')

    const sw = await app.request('http://rumaq.test/sw.js')
    expect(sw.status).toBe(200)
    expect(sw.headers.get('cache-control')).toBe('no-cache, no-store, must-revalidate')
  })

  test('prerendered pages select the locale file by ?lang and fall back to id for invalid languages', async () => {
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

        for (const invalidLang of ['fr', '', '   ', 'EN']) {
          const invalidRes = await app.request(
            `http://rumaq.test${staticRoute}?lang=${encodeURIComponent(invalidLang)}`
          )
          expect(invalidRes.status, invalidLang).toBe(200)
          expect(invalidRes.headers.get('cache-control'), invalidLang).toBe(
            'public, max-age=300, s-maxage=300'
          )
          expect(invalidRes.headers.get('etag'), invalidLang).toBe(idRes.headers.get('etag'))
          const invalidHtml = await invalidRes.text()
          expect(invalidHtml, invalidLang).toContain('<html lang="id">')
          expect(invalidHtml, invalidLang).toContain(`${label} Static`)
          expect(invalidHtml, invalidLang).not.toContain(`${label} Static EN`)
        }
      }
    }
  })

  test('CSR shell routes set localized human titles and <html lang> from ?lang and fall back to id for invalid languages (#1134)', async () => {
    const app = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      loaders: createStubLoaders({ nextTransitionAt: '2026-12-01T17:00:00.000Z' }),
    })

    const csrRoutes = [
      {
        route: '/index.html',
        idTitle: 'RumaQ — Promo Terverifikasi',
        enTitle: 'RumaQ — Verified Promos',
      },
      {
        route: '/watchlist',
        idTitle: 'Favorit & Pantauan — RumaQ',
        enTitle: 'Favorites & Watchlist — RumaQ',
      },
      {
        route: '/shopping',
        idTitle: 'Daftar Belanja — RumaQ',
        enTitle: 'Shopping List — RumaQ',
      },
      { route: '/profile', idTitle: 'Profil — RumaQ', enTitle: 'Profile — RumaQ' },
      {
        route: '/household',
        idTitle: 'Modul Rumah Tangga — RumaQ',
        enTitle: 'Household Modules — RumaQ',
      },
      { route: '/household/pantry', idTitle: 'Stok Dapur — RumaQ', enTitle: 'Pantry — RumaQ' },
      {
        route: '/admin',
        idTitle: 'Tinjauan Publikasi Admin — RumaQ',
        enTitle: 'Admin Publication Review — RumaQ',
      },
      {
        route: '/admin/review',
        idTitle: 'Tinjauan Publikasi Admin — RumaQ',
        enTitle: 'Admin Publication Review — RumaQ',
      },
    ] as const

    const escapeTitleHtml = (title: string) => title.replaceAll('&', '&amp;')

    for (const { route: csrRoute, idTitle, enTitle } of csrRoutes) {
      const idRes = await app.request(`http://rumaq.test${csrRoute}`)
      expect(idRes.status).toBe(200)
      expect(idRes.headers.get('cache-control')).toBe('private, no-store')
      const idHtml = await idRes.text()
      expect(idHtml).toContain('<html lang="id">')
      expect(idHtml).toContain('<div id="root"></div>')
      expect(idHtml, csrRoute).toContain(`<title>${escapeTitleHtml(idTitle)}</title>`)

      const enRes = await app.request(`http://rumaq.test${csrRoute}?lang=en`)
      expect(enRes.status).toBe(200)
      expect(enRes.headers.get('cache-control')).toBe('private, no-store')
      const enHtml = await enRes.text()
      expect(enHtml).toContain('<html lang="en">')
      expect(enHtml).toContain('<div id="root"></div>')
      expect(enHtml).not.toContain('<html lang="id">')
      expect(enHtml, csrRoute).toContain(`<title>${escapeTitleHtml(enTitle)}</title>`)
      expect(enHtml, csrRoute).not.toContain(`<title>${escapeTitleHtml(idTitle)}</title>`)

      for (const invalidLang of ['fr', '', '   ', 'EN']) {
        const invalidRes = await app.request(
          `http://rumaq.test${csrRoute}?lang=${encodeURIComponent(invalidLang)}`
        )
        expect(invalidRes.status, invalidLang).toBe(200)
        expect(invalidRes.headers.get('cache-control'), invalidLang).toBe('private, no-store')
        const invalidHtml = await invalidRes.text()
        expect(invalidHtml, invalidLang).toContain('<html lang="id">')
        expect(invalidHtml, invalidLang).not.toContain('<html lang="en">')
        expect(invalidHtml, invalidLang).toContain(`<title>${escapeTitleHtml(idTitle)}</title>`)
      }
    }
  })

  test('real built web/dist works when present on disk', async () => {
    if (!hasWebDist(REAL_WEB_DIST)) {
      return
    }
    const campaignId = newId()
    const productId = newId()
    const app = webRoutes({
      sql: dummySql,
      webDistDir: REAL_WEB_DIST,
      publicOrigin: 'https://rumaq.example/',
      loaders: createStubLoaders({
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
        campaignId,
        productId,
      }),
    })
    const res = await app.request('http://rumaq.test/')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('Promo Terverifikasi')
    expect(html).toContain('id="__RUMAQ_SSR_STATE__"')
    // React owns the full document (#1034), so attributes serialize the React
    // way: no space before "/>" and `defer=""` rather than bare `defer`.
    expectRealHeadMetadata(html, {
      locale: 'id',
      title: 'RumaQ — Promo Terverifikasi',
      description: 'Daftar promo supermarket terverifikasi dari publikasi resmi.',
      canonicalHref: 'https://rumaq.example/',
      defaultHref: 'https://rumaq.example/',
      englishHref: 'https://rumaq.example/?lang=en',
    })
    expect(html).toContain('<meta property="og:type" content="website"/>')
    expect(html).toContain('<meta property="og:site_name" content="RumaQ"/>')
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/logo-rumaq-v3.svg"/>')
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png"/>')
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

    // The production client and SSR builds must not emit source maps (#1147):
    // any .map under dist/client would expose sourcesContent; the asset route
    // also answers 404 for the entry map even if one were left on disk.
    const emittedSourceMaps = listFilesRecursive(REAL_WEB_DIST).filter((file) =>
      file.toLowerCase().endsWith('.map')
    )
    expect(emittedSourceMaps).toEqual([])
    const assetMapRes = await app.request(`http://rumaq.test/${assetPath}.map`)
    expect(assetMapRes.status).toBe(404)
    expect(assetMapRes.headers.get('cache-control')).toBe('no-store')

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
    expect(precachedUrls).toContain('apple-touch-icon.png')
    for (const url of precachedUrls) {
      const precacheRes = await app.request(`http://rumaq.test/${url}`)
      expect(precacheRes.status, `precache URL ${url}`).toBe(200)
    }

    const homeEn = await app.request('http://rumaq.test/?lang=en')
    expect(homeEn.status).toBe(200)
    expectRealHeadMetadata(await homeEn.text(), {
      locale: 'en',
      title: 'RumaQ — Verified Promos',
      description: 'List of verified supermarket promos from official publications.',
      canonicalHref: 'https://rumaq.example/?lang=en',
      defaultHref: 'https://rumaq.example/',
      englishHref: 'https://rumaq.example/?lang=en',
    })

    const prerenderCases = [
      {
        route: 'privacy',
        enBody: 'Data Transparency',
        idTitle: 'Kebijakan Privasi — RumaQ',
        idDescription:
          'Kebijakan privasi RumaQ: tanpa pelacak pihak ketiga, data tamu lokal di perangkat.',
        enTitle: 'Privacy & Data Transparency — RumaQ',
        enDescription:
          'Plain-language explanation of what stays on your device and what is synced when you log in.',
      },
      {
        route: 'credits',
        enBody: 'Attribution',
        idTitle: 'Kredit & Atribusi — RumaQ',
        idDescription: 'Atribusi sumber terbuka dan lisensi komponen yang digunakan oleh RumaQ.',
        enTitle: 'Credits & Attribution — RumaQ',
        enDescription: 'Official promotional sources and open-source software powering RumaQ.',
      },
      {
        route: 'promos',
        enBody: 'Filter Promos',
        idTitle: 'Cari & Filter Promo — RumaQ',
        idDescription: 'Eksplorasi promo supermarket terverifikasi berdasarkan wilayah dan toko.',
        enTitle: 'Search & Filter Promos — RumaQ',
        enDescription: 'Explore verified supermarket promos by region and store.',
      },
    ] as const

    for (const testCase of prerenderCases) {
      const canonicalPath = `/${testCase.route}`
      const englishHref = `${canonicalPath}?lang=en`

      const idRes = await app.request(`http://rumaq.test${canonicalPath}`)
      expect(idRes.status).toBe(200)
      expectRealHeadMetadata(await idRes.text(), {
        locale: 'id',
        title: testCase.idTitle,
        description: testCase.idDescription,
        canonicalHref: canonicalPath,
        defaultHref: canonicalPath,
        englishHref,
      })

      const enRes = await app.request(`http://rumaq.test${englishHref}`)
      expect(enRes.status).toBe(200)
      const enHtml = await enRes.text()
      expect(enHtml).toContain(testCase.enBody)
      expectRealHeadMetadata(enHtml, {
        locale: 'en',
        title: testCase.enTitle,
        description: testCase.enDescription,
        canonicalHref: englishHref,
        defaultHref: canonicalPath,
        englishHref,
      })
    }

    const ssrCases = [
      {
        path: '/campaigns',
        idTitle: 'Katalog & Brosur — RumaQ',
        idDescription: 'Daftar brosur supermarket yang sedang berlaku.',
        enTitle: 'Catalog & Brochures — RumaQ',
        enDescription: 'List of current supermarket brochures.',
      },
      {
        path: `/campaigns/${campaignId}`,
        idTitle: 'Katalog Mingguan — RumaQ',
        idDescription: 'Detail brosur promo terverifikasi.',
        enTitle: 'Katalog Mingguan — RumaQ',
        enDescription: 'Verified promo brochure details.',
      },
      {
        path: `/products/${productId}`,
        idTitle: 'Produk Uji — RumaQ',
        idDescription: 'Detail barang dan Promo terverifikasi.',
        enTitle: 'Produk Uji — RumaQ',
        enDescription: 'Verified promo details for this product.',
      },
    ] as const

    for (const testCase of ssrCases) {
      const baseHref = `https://rumaq.example${testCase.path}`
      const englishHref = `${baseHref}?lang=en`

      const idRes = await app.request(`http://rumaq.test${testCase.path}`)
      expect(idRes.status).toBe(200)
      expectRealHeadMetadata(await idRes.text(), {
        locale: 'id',
        title: testCase.idTitle,
        description: testCase.idDescription,
        canonicalHref: baseHref,
        defaultHref: baseHref,
        englishHref,
      })

      const enRes = await app.request(`http://rumaq.test${testCase.path}?lang=en`)
      expect(enRes.status).toBe(200)
      expectRealHeadMetadata(await enRes.text(), {
        locale: 'en',
        title: testCase.enTitle,
        description: testCase.enDescription,
        canonicalHref: englishHref,
        defaultHref: baseHref,
        englishHref,
      })
    }

    const notFoundCampaignId = newId()
    const notFoundProductId = newId()
    const notFoundCases = [
      {
        path: '/campaigns/not-a-uuid-probe',
        idTitle: 'Brosur Tidak Ditemukan — RumaQ',
        idDescription: 'Brosur tidak ditemukan.',
        enTitle: 'Brochure Not Found — RumaQ',
        enDescription: 'Brochure not found.',
        canonicalPath: '/campaigns',
      },
      {
        path: `/campaigns/${notFoundCampaignId}`,
        idTitle: 'Brosur Tidak Ditemukan — RumaQ',
        idDescription: 'Brosur tidak ditemukan.',
        enTitle: 'Brochure Not Found — RumaQ',
        enDescription: 'Brochure not found.',
        canonicalPath: `/campaigns/${notFoundCampaignId}`,
      },
      {
        path: '/products/not-a-uuid-probe',
        idTitle: 'Produk Tidak Ditemukan — RumaQ',
        idDescription: 'Produk tidak ditemukan.',
        enTitle: 'Product Not Found — RumaQ',
        enDescription: 'Product not found.',
        canonicalPath: '/products',
      },
      {
        path: `/products/${notFoundProductId}`,
        idTitle: 'Produk Tidak Ditemukan — RumaQ',
        idDescription: 'Produk tidak ditemukan.',
        enTitle: 'Product Not Found — RumaQ',
        enDescription: 'Product not found.',
        canonicalPath: `/products/${notFoundProductId}`,
      },
    ] as const

    for (const testCase of notFoundCases) {
      const baseHref = `https://rumaq.example${testCase.canonicalPath}`
      const englishHref = `${baseHref}?lang=en`

      const idRes = await app.request(`http://rumaq.test${testCase.path}`)
      expect(idRes.status).toBe(404)
      expectRealHeadMetadata(await idRes.text(), {
        locale: 'id',
        title: testCase.idTitle,
        description: testCase.idDescription,
        canonicalHref: baseHref,
        defaultHref: baseHref,
        englishHref,
      })

      const enRes = await app.request(`http://rumaq.test${testCase.path}?lang=en`)
      expect(enRes.status).toBe(404)
      expectRealHeadMetadata(await enRes.text(), {
        locale: 'en',
        title: testCase.enTitle,
        description: testCase.enDescription,
        canonicalHref: englishHref,
        defaultHref: baseHref,
        englishHref,
      })
    }

    const watchlistEn = await app.request('http://rumaq.test/watchlist?lang=en')
    expect(watchlistEn.status).toBe(200)
    expect(await watchlistEn.text()).toContain('<html lang="en">')
  })

  test('real built SSR HTML inline React scripts carry the response CSP nonce (#1116)', async () => {
    if (!hasWebDist(REAL_WEB_DIST)) {
      return
    }
    const campaignId = newId()
    const productId = newId()
    const sampleOffer: PublicOffer = {
      offerId: newId(),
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
    const app = createCspWrappedApp({
      dist: REAL_WEB_DIST,
      publicOrigin: 'https://rumaq.example/',
      loaders: createStubLoaders({
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
        offers: [sampleOffer],
        campaignId,
        productId,
      }),
    })

    const ssrCases = [
      { path: '/', status: 200 },
      { path: '/?date=2026-12-26', status: 200 },
      { path: '/campaigns', status: 200 },
      { path: `/campaigns/${campaignId}`, status: 200 },
      { path: `/products/${productId}`, status: 200 },
      { path: '/campaigns/not-a-uuid-probe', status: 404 },
    ] as const

    for (const testCase of ssrCases) {
      const res = await app.request(`http://rumaq.test${testCase.path}`)
      const html = await res.text()
      expect(res.status, testCase.path).toBe(testCase.status)
      const nonce = expectStrictCsp(res.headers.get('content-security-policy'), {
        expectNonce: true,
        path: testCase.path,
      })
      // Normal pages render directly in the shell (no deferred S:0/B:0).
      expect(html, testCase.path).not.toContain('id="S:0"')
      expect(html, testCase.path).not.toContain('<template id="B:0">')
      const scriptNonces = executableInlineScriptNonces(html)
      expect(
        scriptNonces.every((scriptNonce) => scriptNonce === nonce),
        testCase.path
      ).toBe(true)
      if (testCase.path === '/') {
        const hero = /data-testid="home-hero-count"[^>]*>([\s\S]*?)<\/h1>/.exec(html)
        expect(hero?.[1]).toContain('promo')
        expect(hero?.[1]).not.toContain('terverifikasi')
      } else if (testCase.path === `/campaigns/${campaignId}`) {
        expect(html).toContain('Katalog Mingguan')
      } else if (testCase.path === `/products/${productId}`) {
        expect(html).toContain('Minyak Goreng 2L')
      }
    }

    // A page large enough to exceed the shell chunk still streams its Suspense
    // boundary; every inline Fizz script then carries the response nonce.
    const streamingApp = createCspWrappedApp({
      dist: REAL_WEB_DIST,
      publicOrigin: 'https://rumaq.example/',
      loaders: createStubLoaders({
        nextTransitionAt: '2026-12-01T17:00:00.000Z',
        offers: [
          {
            ...sampleOffer,
            product: { ...sampleOffer.product, name: 'S'.repeat(1_100_000) },
          },
        ],
        campaignId,
        productId,
      }),
    })
    const streamingRes = await streamingApp.request('http://rumaq.test/')
    expect(streamingRes.status).toBe(200)
    const streamingHtml = await streamingRes.text()
    expect(streamingHtml).toContain('$RC("B:0","S:0")')
    const streamingNonce = expectStrictCsp(streamingRes.headers.get('content-security-policy'), {
      expectNonce: true,
      path: 'streaming /',
    })
    const streamingNonces = executableInlineScriptNonces(streamingHtml)
    expect(streamingNonces.length).toBeGreaterThanOrEqual(2)
    expect(new Set(streamingNonces)).toEqual(new Set([streamingNonce as string]))

    for (const staticPath of ['/privacy', '/credits', '/promos', '/watchlist']) {
      const res = await app.request(`http://rumaq.test${staticPath}`)
      expect(res.status, staticPath).toBe(200)
      expectStrictCsp(res.headers.get('content-security-policy'), {
        expectNonce: false,
        path: staticPath,
      })
      expect(executableInlineScriptNonces(await res.text()), staticPath).toEqual([])
    }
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
      '<link rel="alternate" hreflang="id" href="https://rumaq.example/campaigns" />'
    )
    expect(ssrHtml).toContain(
      '<link rel="alternate" hreflang="en" href="https://rumaq.example/campaigns?lang=en" />'
    )
    expect(ssrHtml).toContain(
      '<link rel="alternate" hreflang="x-default" href="https://rumaq.example/campaigns" />'
    )
    expect(ssrHtml).toContain(
      '<meta property="og:url" content="https://rumaq.example/campaigns" />'
    )
    expect(ssrHtml).toContain('<link rel="icon" type="image/svg+xml" href="/logo-rumaq-v3.svg" />')
    expect(ssrHtml).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
    expect(ssrHtml).toContain(
      '<script id="vite-plugin-pwa:register-sw" src="/registerSW.js" defer></script>'
    )

    const ssrEnRes = await ssrApp.request('http://rumaq.test/campaigns?lang=en')
    expect(ssrEnRes.status).toBe(200)
    const ssrEnHtml = await ssrEnRes.text()
    expect(ssrEnHtml).toContain('<title>Catalog &amp; Brochures — RumaQ</title>')
    expect(ssrEnHtml).toContain(
      '<meta name="description" content="List of current supermarket brochures." />'
    )
    expect(ssrEnHtml).toContain(
      '<link rel="canonical" href="https://rumaq.example/campaigns?lang=en" />'
    )
    expect(ssrEnHtml).toContain(
      '<meta property="og:url" content="https://rumaq.example/campaigns?lang=en" />'
    )
  })

  test('selective SSR serves /pasar, /pasar/info, and /pasar/:slug with ETags, CSP nonces, and localized 404s (#1276)', async () => {
    const ssrApp = webRoutes({
      sql: dummySql,
      webDistDir: tempDist,
      publicOrigin: 'https://rumaq.example/',
      loaders: createStubLoaders({ nextTransitionAt: '2099-12-01T17:00:00.000Z' }),
    })

    // /pasar?area=kota-depok
    const pasarRes = await ssrApp.request('http://rumaq.test/pasar?area=kota-depok')
    expect(pasarRes.status).toBe(200)
    const pasarEtag = pasarRes.headers.get('etag')
    expect(pasarEtag).toBeTruthy()
    expect(pasarRes.headers.get('cache-control')).toMatch(/^public, max-age=\d+, s-maxage=\d+$/)
    const pasarHtml = await pasarRes.text()
    expect(pasarHtml).toContain('<title>Harga Pasar Jabodetabek — RumaQ</title>')
    const pasarState = readStubSsrState(pasarHtml)
    expect(
      pasarState.queries.some(
        (q) =>
          q.queryKey[0] === 'public' &&
          q.queryKey[1] === 'market-benchmarks' &&
          (q.queryKey[2] as { area?: string })?.area === 'kota-depok'
      )
    ).toBe(true)

    const pasarNotMod = await ssrApp.request('http://rumaq.test/pasar?area=kota-depok', {
      headers: { 'if-none-match': pasarEtag! },
    })
    expect(pasarNotMod.status).toBe(304)

    // /pasar/info (static SSR + ETag 304)
    const infoRes = await ssrApp.request('http://rumaq.test/pasar/info?lang=en')
    expect(infoRes.status).toBe(200)
    const infoEtag = infoRes.headers.get('etag')
    expect(infoEtag).toBeTruthy()
    const infoHtml = await infoRes.text()
    expect(infoHtml).toContain('<html lang="en">')
    expect(infoHtml).toContain('<title>About Market Price Data — RumaQ</title>')

    const infoNotMod = await ssrApp.request('http://rumaq.test/pasar/info?lang=en', {
      headers: { 'if-none-match': infoEtag! },
    })
    expect(infoNotMod.status).toBe(304)

    // /pasar/:slug 200 with commodity name in <title>
    const detailRes = await ssrApp.request(
      'http://rumaq.test/pasar/cabai-merah-keriting?area=kota-depok&days=7'
    )
    expect(detailRes.status).toBe(200)
    const detailHtml = await detailRes.text()
    expect(detailHtml).toContain('<title>Cabai Merah Keriting — RumaQ</title>')
    const detailState = readStubSsrState(detailHtml)
    expect(
      detailState.queries.some(
        (q) =>
          q.queryKey[0] === 'public' &&
          q.queryKey[1] === 'market-benchmark-detail' &&
          q.queryKey[2] === 'cabai-merah-keriting' &&
          (q.queryKey[3] as { area?: string; days?: number })?.days === 7
      )
    ).toBe(true)

    // /pasar/:slug 404 for unknown & malformed slugs (no-store)
    const missingRes = await ssrApp.request('http://rumaq.test/pasar/komoditas-tidak-ada')
    expect(missingRes.status).toBe(404)
    expect(missingRes.headers.get('cache-control')).toBe('no-store')
    expect(await missingRes.text()).toContain('<title>Komoditas Tidak Ditemukan — RumaQ</title>')

    const badSlugRes = await ssrApp.request('http://rumaq.test/pasar/BAD_SLUG!?lang=en')
    expect(badSlugRes.status).toBe(404)
    expect(badSlugRes.headers.get('cache-control')).toBe('no-store')
    expect(await badSlugRes.text()).toContain('<title>Commodity Not Found — RumaQ</title>')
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
