import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Hono, type Context } from 'hono'
import * as v from 'valibot'
import { sha256Hex } from '../../platform/crypto'
import { allocateCspNonce, parseOrigin } from '../../platform/http'
import { noopLogger, type Logger } from '../../platform/log'
import { resolvePublicAsset, resolveSafeSubpath, serveStaticFile } from './static-assets'
import {
  CAMPAIGN_DETAIL_HEAD,
  CAMPAIGN_NOT_FOUND_HEAD,
  PASAR_DETAIL_HEAD,
  PASAR_NOT_FOUND_HEAD,
  PRODUCT_DETAIL_HEAD,
  PRODUCT_NOT_FOUND_HEAD,
  UNKNOWN_ROUTE_HEAD,
  detailHeadWithName,
  parseCampaignDetailSearch,
  parseHomeSearch,
  parsePasarDetailSearch,
  parsePasarSearch,
  parsePublicQueryParams,
  resolvePublicHead,
  uuidSchema,
  type LocalizedPublicSsrHead,
  type PublicSsrHead,
  type PublicSsrHeadCopy,
} from './web-search'
import { buildDehydratedQueryState, buildNotFoundQueryError } from './web-ssr-state'
import { createCsrShellResponder, isReservedNonWebPath, parseLocaleQuery } from './web-shell'
import { PUBLIC_TITLES, formatPublicDetailTitle, resolveCsrShellTitle } from './web-titles'
import { commoditySlugSchema } from '../../contract'
import {
  getPublicMarketBenchmarkBySlug,
  getPublicMarketBenchmarks,
  type JabodetabekAreaCode,
  type MarketBenchmarkHistoryDays,
  type PublicMarketBenchmarkDetailResponse,
  type PublicMarketBenchmarksResponse,
} from '../../core/market-benchmarks'
import {
  getPublicCampaignById,
  getPublicHome,
  getPublicMeta,
  getPublicProductById,
  isStrictIsoDate,
  queryPublicCampaigns,
  type PublicationSql,
  type PublicCampaignDetailResponse,
  type PublicCampaignsResponse,
  type PublicHomeResponse,
  type PublicMetaResponse,
  type PublicProductDetailResponse,
  type PublicReadEnvelope,
} from '../../core/publication'

export {
  resolvePublicHead,
  type LocalizedPublicSsrHead,
  type PublicSsrHead,
  type PublicSsrHeadCopy,
}

export interface PublicSsrInput {
  url: string
  locale: 'id' | 'en'
  dehydratedState: unknown
  head: PublicSsrHead
  manifest: Record<string, { file: string; css?: string[]; isEntry?: boolean }>
  status?: number
  publicOrigin?: string
  // Per-response CSP nonce (#1116): React Fizz stamps it on the inline
  // reveal scripts it emits for suspended content.
  cspNonce?: string
}

export interface PublicSsrOutput {
  html: string
  status: number
}

export type RenderPublicPageFn = (input: PublicSsrInput) => Promise<PublicSsrOutput>

export interface WebRendererBundle {
  manifest: Record<string, { file: string; css?: string[]; isEntry?: boolean }>
  manifestHash: string
  ssrBundleHash: string
  renderPublicPage: RenderPublicPageFn
}

const rendererCache = new Map<string, Promise<WebRendererBundle>>()

export function hasWebDist(webDistDir: string): boolean {
  const root = resolve(webDistDir)
  return (
    existsSync(join(root, 'client', 'index.html')) &&
    existsSync(join(root, 'client', '.vite', 'manifest.json')) &&
    existsSync(join(root, 'ssr', 'entry-server.js'))
  )
}

export async function loadWebRenderer(webDistDir: string): Promise<WebRendererBundle> {
  const root = resolve(webDistDir)
  const cached = rendererCache.get(root)
  if (cached) {
    return cached
  }
  const promise = (async () => {
    const manifestPath = join(root, 'client', '.vite', 'manifest.json')
    const ssrEntryPath = join(root, 'ssr', 'entry-server.js')
    const manifestRaw = readFileSync(manifestPath, 'utf8')
    const manifest = JSON.parse(manifestRaw) as WebRendererBundle['manifest']
    const manifestHash = sha256Hex(manifestRaw).slice(0, 16)
    // The SSR bundle owns the rendered <head> (locale canonical/hreflang
    // links), so hash it too; ETag seeds must change when only the renderer
    // changes even if the client manifest is byte-identical.
    const ssrBundleHash = sha256Hex(readFileSync(ssrEntryPath)).slice(0, 16)
    const mod = (await import(pathToFileURL(ssrEntryPath).href)) as {
      renderPublicPage?: unknown
    }
    if (typeof mod.renderPublicPage !== 'function') {
      throw new Error(`Invalid SSR bundle at ${ssrEntryPath}: missing renderPublicPage export`)
    }
    return {
      manifest,
      manifestHash,
      ssrBundleHash,
      renderPublicPage: mod.renderPublicPage as RenderPublicPageFn,
    }
  })()
  rendererCache.set(root, promise)
  try {
    return await promise
  } catch (error) {
    rendererCache.delete(root)
    throw error
  }
}

export async function preloadWebRenderer(webDistDir: string): Promise<void> {
  await loadWebRenderer(webDistDir)
}

export function computePublicTtlSeconds(
  nextTransitionAt: string,
  nowMs: number = Date.now()
): number {
  const nextMs = Date.parse(nextTransitionAt)
  if (Number.isNaN(nextMs)) {
    return 0
  }
  return Math.max(0, Math.min(60, Math.floor((nextMs - nowMs) / 1000)))
}

export function publicCacheControl(ttlSeconds: number): string {
  if (ttlSeconds <= 0) {
    return 'public, max-age=0, s-maxage=0, must-revalidate'
  }
  return `public, max-age=${ttlSeconds}, s-maxage=${ttlSeconds}`
}

export interface PrerenderEtagInput {
  manifestHash: string
  ssrBundleHash: string
  htmlHash: string
  route: string
  locale: 'id' | 'en'
}

export function computePrerenderEtag(input: PrerenderEtagInput): string {
  return `W/"${sha256Hex(
    `prerender|${input.manifestHash}|${input.ssrBundleHash}|${input.htmlHash}|${input.route}|${input.locale}`
  ).slice(0, 24)}"`
}

export interface SsrEtagInput {
  manifestHash: string
  ssrBundleHash: string
  publicOrigin: string
  canonicalPath: string
  locale: 'id' | 'en'
  head: PublicSsrHead
  renderSearch: string
  dataEtag: string
  metaEtag: string
}

export function computeSsrEtag(input: SsrEtagInput): string {
  // Resolved head copy lives in server route definitions rather than in the
  // SSR bundle, so fingerprint it alongside the renderer version. A copy-only
  // deploy must not let a 304 preserve the previous title/description. The
  // normalized render search (without any nonce) distinguishes representations
  // sharing a canonical path, e.g. `/` vs `/?date=2026-12-26` or brochure page
  // 2 vs the default campaign view.
  const headHash = sha256Hex(
    JSON.stringify([input.head.title, input.head.description, input.head.canonicalPath])
  ).slice(0, 16)
  return `W/"${sha256Hex(
    `ssr|${input.manifestHash}|${input.ssrBundleHash}|${headHash}|${input.publicOrigin}|${input.canonicalPath}|${input.locale}|${input.renderSearch}|${input.dataEtag}|${input.metaEtag}`
  ).slice(0, 24)}"`
}

function stripWeakPrefix(tag: string): string {
  const trimmed = tag.trim()
  return trimmed.startsWith('W/') ? trimmed.slice(2).trim() : trimmed
}

export function matchesIfNoneMatch(headerValue: string | undefined, etag: string): boolean {
  if (!headerValue) {
    return false
  }
  if (headerValue.trim() === '*') {
    return true
  }
  const target = stripWeakPrefix(etag)
  return headerValue.split(',').some((candidate) => stripWeakPrefix(candidate) === target)
}

function prerenderedHtmlPath(
  clientDir: string,
  route: '/privacy' | '/credits' | '/promos',
  locale: 'id' | 'en'
): string {
  const routeDir = route.slice(1)
  return locale === 'en'
    ? join(clientDir, routeDir, 'en', 'index.html')
    : join(clientDir, routeDir, 'index.html')
}

export interface WebSsrLoaders {
  getMeta?: (opts: { now?: Date }) => Promise<PublicReadEnvelope<PublicMetaResponse>>
  getHome?: (opts: {
    regionId?: string
    asOf?: string
    asOfTo?: string
    now?: Date
  }) => Promise<PublicReadEnvelope<PublicHomeResponse>>
  queryCampaigns?: (opts: {
    regionId?: string
    now?: Date
  }) => Promise<PublicReadEnvelope<PublicCampaignsResponse>>
  getCampaignById?: (opts: {
    campaignId: string
    regionId?: string
    now?: Date
  }) => Promise<PublicReadEnvelope<PublicCampaignDetailResponse> | null>
  getProductById?: (opts: {
    productId: string
    regionId?: string
    now?: Date
  }) => Promise<PublicReadEnvelope<PublicProductDetailResponse> | null>
  getMarketBenchmarks?: (opts: {
    area?: JabodetabekAreaCode
    asOf?: string
    now?: Date
  }) => Promise<PublicReadEnvelope<PublicMarketBenchmarksResponse>>
  getMarketBenchmarkBySlug?: (opts: {
    slug: string
    area?: JabodetabekAreaCode
    days?: MarketBenchmarkHistoryDays
    asOf?: string
    now?: Date
  }) => Promise<PublicReadEnvelope<PublicMarketBenchmarkDetailResponse> | null>
}

export interface WebRoutesOptions {
  sql: PublicationSql
  webDistDir: string
  log?: Logger
  now?: () => Date
  publicOrigin?: string
  publicEvidenceBaseUrl?: string
  loaders?: WebSsrLoaders
}

export function webRoutes({
  sql,
  webDistDir,
  log = noopLogger,
  now = () => new Date(),
  publicOrigin,
  publicEvidenceBaseUrl,
  loaders,
}: WebRoutesOptions): Hono {
  const app = new Hono()
  const normalizedPublicOrigin =
    parseOrigin(publicOrigin) ?? (publicOrigin?.trim().replace(/\/+$/, '') || undefined)
  const rootDir = resolve(webDistDir)
  const clientDir = join(rootDir, 'client')
  const assetsDir = join(clientDir, 'assets')
  const csrShellPath = join(clientDir, 'index.html')

  const loadMeta =
    loaders?.getMeta ??
    ((opts: { now?: Date }) => getPublicMeta(sql, { now: opts.now, publicEvidenceBaseUrl }))
  const loadHome =
    loaders?.getHome ??
    ((opts: { regionId?: string; asOf?: string; asOfTo?: string; now?: Date }) =>
      getPublicHome(sql, {
        regionId: opts.regionId,
        asOf: opts.asOf,
        asOfTo: opts.asOfTo,
        now: opts.now,
        publicEvidenceBaseUrl,
      }))
  const loadCampaigns =
    loaders?.queryCampaigns ??
    ((opts: { regionId?: string; now?: Date }) =>
      queryPublicCampaigns(sql, {
        regionId: opts.regionId,
        status: 'all',
        now: opts.now,
        publicEvidenceBaseUrl,
      }))
  const loadCampaignById =
    loaders?.getCampaignById ??
    ((opts: { campaignId: string; regionId?: string; now?: Date }) =>
      getPublicCampaignById(sql, {
        campaignId: opts.campaignId,
        regionId: opts.regionId,
        now: opts.now,
        publicEvidenceBaseUrl,
      }))
  const loadProductById =
    loaders?.getProductById ??
    ((opts: { productId: string; regionId?: string; now?: Date }) =>
      getPublicProductById(sql, {
        productId: opts.productId,
        regionId: opts.regionId,
        now: opts.now,
        publicEvidenceBaseUrl,
      }))
  const loadMarketBenchmarks =
    loaders?.getMarketBenchmarks ??
    ((opts: { area?: JabodetabekAreaCode; asOf?: string; now?: Date }) =>
      getPublicMarketBenchmarks(sql, {
        area: opts.area,
        asOf: opts.asOf,
        now: opts.now,
      }))
  const loadMarketBenchmarkBySlug =
    loaders?.getMarketBenchmarkBySlug ??
    ((opts: {
      slug: string
      area?: JabodetabekAreaCode
      days?: MarketBenchmarkHistoryDays
      asOf?: string
      now?: Date
    }) =>
      getPublicMarketBenchmarkBySlug(sql, {
        slug: opts.slug,
        area: opts.area,
        days: opts.days,
        asOf: opts.asOf,
        now: opts.now,
      }))

  // Static content-hashed assets (/assets/*)
  app.get('/assets/*', (c) => {
    const prefix = '/assets/'
    const rawPath = c.req.path
    const rel = rawPath.startsWith(prefix) ? rawPath.slice(prefix.length) : ''
    const resolved = resolvePublicAsset(assetsDir, rel)
    if (!resolved) {
      return c.text('Not Found', 404, { 'cache-control': 'no-store' })
    }
    return serveStaticFile(c, resolved, {
      'cache-control': 'public, max-age=31536000, immutable',
    })
  })

  // Service worker & registration — strictly no-cache
  for (const swPath of ['/sw.js', '/registerSW.js']) {
    app.get(swPath, (c) => {
      const target = join(clientDir, swPath.slice(1))
      if (!existsSync(target) || !statSync(target).isFile()) {
        return c.text('Not Found', 404, { 'cache-control': 'no-store' })
      }
      return serveStaticFile(c, target, {
        'content-type': 'application/javascript; charset=utf-8',
        'cache-control': 'no-cache, no-store, must-revalidate',
      })
    })
  }

  // Workbox precache helper chunk (/workbox-*.js)
  app.get('/:workboxFile{workbox-[a-zA-Z0-9_-]+\\.js}', (c) => {
    const fileName = basename(c.req.param('workboxFile'))
    const target = resolveSafeSubpath(clientDir, fileName)
    if (!target || !existsSync(target) || !statSync(target).isFile()) {
      return c.text('Not Found', 404, { 'cache-control': 'no-store' })
    }
    return serveStaticFile(c, target, {
      'content-type': 'application/javascript; charset=utf-8',
      'cache-control': 'public, max-age=31536000, immutable',
    })
  })

  // Static PWA manifest, icons, brand logo, robots.txt
  const staticRootFiles: Record<string, string> = {
    '/manifest.webmanifest': 'application/manifest+json; charset=utf-8',
    '/robots.txt': 'text/plain; charset=utf-8',
    '/logo-rumaq-v3.svg': 'image/svg+xml; charset=utf-8',
    '/icon-192x192.png': 'image/png',
    '/icon-512x512.png': 'image/png',
    '/icon-maskable-512x512.png': 'image/png',
    '/apple-touch-icon.png': 'image/png',
  }
  for (const [routePath, contentType] of Object.entries(staticRootFiles)) {
    app.get(routePath, (c) => {
      const target = join(clientDir, routePath.slice(1))
      if (!existsSync(target) || !statSync(target).isFile()) {
        return c.text('Not Found', 404, { 'cache-control': 'no-store' })
      }
      return serveStaticFile(c, target, {
        'content-type': contentType,
        'cache-control': 'public, max-age=300, s-maxage=300',
      })
    })
  }

  // Build-time prerendered static pages. The generated Workbox manifest also
  // precaches their on-disk paths (privacy/index.html, credits/index.html), so
  // both URL forms must answer 200 or the service worker's install() rejects
  // and a stale worker can never be replaced.
  for (const prerenderRoute of ['/privacy', '/credits', '/promos'] as const) {
    const servePrerenderedPage = async (c: Context) => {
      const locale = parseLocaleQuery(c)
      const htmlPath = prerenderedHtmlPath(clientDir, prerenderRoute, locale)
      if (!existsSync(htmlPath)) {
        return c.text('Not Found', 404, { 'cache-control': 'no-store' })
      }
      const renderer = await loadWebRenderer(rootDir)
      const htmlHash = sha256Hex(readFileSync(htmlPath)).slice(0, 16)
      const etag = computePrerenderEtag({
        manifestHash: renderer.manifestHash,
        ssrBundleHash: renderer.ssrBundleHash,
        htmlHash,
        route: prerenderRoute,
        locale,
      })
      const headers = {
        'cache-control': 'public, max-age=300, s-maxage=300',
        etag,
        vary: 'Accept-Encoding',
      }
      if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
        return new Response(null, { status: 304, headers })
      }
      return serveStaticFile(c, htmlPath, {
        ...headers,
        'content-type': 'text/html; charset=utf-8',
      })
    }
    app.get(prerenderRoute, servePrerenderedPage)
    app.get(`${prerenderRoute}/index.html`, servePrerenderedPage)
  }

  // CSR app shell — no-store; the 200 shell is private while a 404 shell stays
  // plain no-store (see createCsrShellResponder).
  const serveCsrShell = createCsrShellResponder({
    csrShellPath,
    resolveTitle: resolveCsrShellTitle,
  })
  app.get('/index.html', (c) => serveCsrShell(c))
  for (const csrPath of [
    '/watchlist',
    '/shopping',
    '/profile',
    '/household',
    '/household/*',
    '/admin',
    '/admin/*',
  ]) {
    app.get(csrPath, (c) => serveCsrShell(c))
  }

  async function renderSsrResponse(
    c: Context,
    renderer: WebRendererBundle,
    input: Omit<PublicSsrInput, 'status'>,
    status: 200 | 404,
    headers: Record<string, string>
  ): Promise<Response> {
    try {
      // Every SSR document — including 404 and invalid-id pages — renders
      // React, so each gets a fresh nonce that contentSecurityPolicy() echoes
      // in the response header. Static/prerendered pages and CSR shells never
      // reach this path and keep the nonce-less static policy.
      const cspNonce = allocateCspNonce(c)
      const rendered = await renderer.renderPublicPage({
        ...input,
        status,
        cspNonce,
      })
      return c.html(rendered.html, status, headers)
    } catch (error) {
      log.error('public SSR render failed', {
        path: input.head.canonicalPath,
        status,
        error: error instanceof Error ? error.message : String(error),
      })
      return c.text('Internal Server Error', 500, { 'cache-control': 'no-store' })
    }
  }

  // Renders a localized not-found document with no loaders, SQL or cookies.
  // Invalid-id 404s and unmatched web paths pass the requested pathname +
  // search so client hydration resolves the same location (#1122, #1124).
  async function renderNotFoundSsr(
    c: Context,
    opts: { url: string; head: PublicSsrHead; locale: 'id' | 'en' }
  ): Promise<Response> {
    try {
      const renderer = await loadWebRenderer(rootDir)
      return await renderSsrResponse(
        c,
        renderer,
        {
          url: opts.url,
          locale: opts.locale,
          dehydratedState: null,
          head: opts.head,
          manifest: renderer.manifest,
          publicOrigin: normalizedPublicOrigin,
        },
        404,
        { 'cache-control': 'no-store' }
      )
    } catch (error) {
      log.error('public SSR renderer load failed', {
        path: opts.head.canonicalPath,
        error: error instanceof Error ? error.message : String(error),
      })
      return c.text('Internal Server Error', 500, { 'cache-control': 'no-store' })
    }
  }

  async function renderInvalidIdNotFound(
    c: Context,
    head: PublicSsrHead,
    locale: 'id' | 'en'
  ): Promise<Response> {
    // Render the requested detail URL (not `/404`): the client router matches
    // `/products/:id` or `/campaigns/:id` and renders the same localized
    // not-found component, so hydration stays clean (#1124). The canonical
    // link still comes from `head.canonicalPath`.
    const requestUrl = new URL(c.req.url)
    return renderNotFoundSsr(c, {
      url: `${requestUrl.pathname}${requestUrl.search}`,
      head,
      locale,
    })
  }

  // Helper for single-hop public SSR routes aligned to /api/v1/* DTOs (zero cookies read)
  async function handlePublicSsr<T>(
    c: Context,
    opts: {
      canonicalPath: string
      head: LocalizedPublicSsrHead
      // Resolves localized head copy from the loaded record (product/campaign
      // name in the title, #1134). Skipped on 404 where `notFoundHead` wins.
      headFromData?: (data: T) => LocalizedPublicSsrHead
      // Head copy when the loader returns null (valid ID, no published detail).
      // Defaults to `head` for routes that never signal a missing resource.
      notFoundHead?: LocalizedPublicSsrHead
      routeSearch?: (c: Context) => { asOf?: string; renderParams?: Record<string, string> }
      queryKey: (
        regionId: string | null,
        asOf: string | null,
        renderParams?: Record<string, string>
      ) => readonly unknown[]
      load: (params: {
        regionId?: string
        asOf?: string
        renderParams?: Record<string, string>
        now: Date
      }) => Promise<PublicReadEnvelope<T> | null>
    }
  ): Promise<Response> {
    const params = parsePublicQueryParams(c)
    const routeSearch = opts.routeSearch?.(c)
    const asOf = routeSearch?.asOf
    const queryKey = opts.queryKey(params.regionId ?? null, asOf ?? null, routeSearch?.renderParams)
    const renderSearchParams = new URLSearchParams()
    if (params.regionId !== undefined) {
      renderSearchParams.set('regionId', params.regionId)
    }
    if (params.locale !== 'id') {
      renderSearchParams.set('lang', params.locale)
    }
    for (const [key, value] of Object.entries(routeSearch?.renderParams ?? {})) {
      renderSearchParams.set(key, value)
    }
    const renderSearch = renderSearchParams.toString()
    const renderUrl = renderSearch ? `${opts.canonicalPath}?${renderSearch}` : opts.canonicalPath

    const currentNow = now()
    let renderer: WebRendererBundle
    let envelope: PublicReadEnvelope<T> | null
    let metaEnvelope: PublicReadEnvelope<PublicMetaResponse>
    try {
      ;[renderer, envelope, metaEnvelope] = await Promise.all([
        loadWebRenderer(rootDir),
        opts.load({
          regionId: params.regionId,
          // Route search validation already rejects impossible calendar dates
          // (`isStrictIsoDate`); keep the defensive guard so future route
          // wiring cannot pass a non-calendar string to PostgreSQL `::date`.
          asOf: asOf !== undefined && isStrictIsoDate(asOf) ? asOf : undefined,
          renderParams: routeSearch?.renderParams,
          now: currentNow,
        }),
        loadMeta({ now: currentNow }),
      ])
    } catch (error) {
      log.error('public SSR data or renderer load failed', {
        path: opts.canonicalPath,
        error: error instanceof Error ? error.message : String(error),
      })
      return c.text('Internal Server Error', 500, { 'cache-control': 'no-store' })
    }

    if (envelope === null) {
      // Render the requested detail URL with the query in its API 404 state:
      // the client router resolves the same route and hydrates the identical
      // not-found component instead of mismatching a `/404` root render
      // (#1124). The error entry also marks the 404 as definitive so the
      // hydrated page does not immediately refetch it on mount.
      const notFoundHead = resolvePublicHead(
        opts.canonicalPath,
        opts.notFoundHead ?? opts.head,
        params.locale
      )
      return renderSsrResponse(
        c,
        renderer,
        {
          url: renderUrl,
          locale: params.locale,
          dehydratedState: buildDehydratedQueryState([
            { queryKey: ['public', 'meta', { asOf: null }], data: metaEnvelope.data },
            { queryKey, error: buildNotFoundQueryError() },
          ]),
          head: notFoundHead,
          manifest: renderer.manifest,
          publicOrigin: normalizedPublicOrigin,
        },
        404,
        { 'cache-control': 'no-store' }
      )
    }

    const localizedHead = opts.headFromData ? opts.headFromData(envelope.data) : opts.head
    const head = resolvePublicHead(opts.canonicalPath, localizedHead, params.locale)
    const etag = computeSsrEtag({
      manifestHash: renderer.manifestHash,
      ssrBundleHash: renderer.ssrBundleHash,
      publicOrigin: normalizedPublicOrigin ?? '',
      canonicalPath: opts.canonicalPath,
      locale: params.locale,
      head,
      renderSearch,
      dataEtag: envelope.etag,
      metaEtag: metaEnvelope.etag,
    })
    const ttl = computePublicTtlSeconds(envelope.nextTransitionAt, currentNow.getTime())
    const cacheHeaders = {
      'cache-control': publicCacheControl(ttl),
      etag,
      vary: 'Accept-Encoding',
    }

    if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
      return new Response(null, { status: 304, headers: cacheHeaders })
    }

    return renderSsrResponse(
      c,
      renderer,
      {
        url: renderUrl,
        locale: params.locale,
        dehydratedState: buildDehydratedQueryState([
          { queryKey: ['public', 'meta', { asOf: null }], data: metaEnvelope.data },
          { queryKey, data: envelope.data },
        ]),
        head,
        manifest: renderer.manifest,
        publicOrigin: normalizedPublicOrigin,
      },
      200,
      cacheHeaders
    )
  }

  app.get('/', (c) =>
    handlePublicSsr(c, {
      canonicalPath: '/',
      head: {
        id: {
          title: PUBLIC_TITLES.home.id,
          description: 'Daftar promo supermarket terverifikasi dari publikasi resmi.',
        },
        en: {
          title: PUBLIC_TITLES.home.en,
          description: 'List of verified supermarket promos from official publications.',
        },
      },
      routeSearch: (ctx) => {
        const { date, dateTo } = parseHomeSearch(ctx)
        if (date === undefined) {
          return {}
        }
        const renderParams: Record<string, string> = { date }
        if (dateTo !== undefined) {
          renderParams.dateTo = dateTo
        }
        return { asOf: date, renderParams }
      },
      // The dehydrated key must mirror the client `publicHomeQueryKey` slot
      // for slot (`asOfTo` included): a mismatch hydrates the home data under
      // a different key, the SSR page misses its cache entry, and the hero
      // count renders as the bare fallback (PR #1354 CI finding).
      queryKey: (regionId, asOf, renderParams) => [
        'public',
        'home',
        { regionId, asOf, asOfTo: renderParams?.dateTo ?? null },
      ],
      load: (opts) =>
        loadHome({
          regionId: opts.regionId,
          asOf: opts.asOf,
          asOfTo: opts.renderParams?.dateTo,
          now: opts.now,
        }),
    })
  )

  app.get('/campaigns', (c) =>
    handlePublicSsr(c, {
      canonicalPath: '/campaigns',
      head: {
        id: {
          title: PUBLIC_TITLES.campaigns.id,
          description: 'Daftar brosur supermarket yang sedang berlaku.',
        },
        en: {
          title: PUBLIC_TITLES.campaigns.en,
          description: 'List of current supermarket brochures.',
        },
      },
      queryKey: (regionId) => [
        'public',
        'campaigns',
        { regionId, storeSourceId: null, status: 'all', asOf: null },
      ],
      load: (opts) => loadCampaigns(opts),
    })
  )

  app.get('/pasar', (c) =>
    handlePublicSsr(c, {
      canonicalPath: '/pasar',
      head: {
        id: {
          title: PUBLIC_TITLES.pasar.id,
          description:
            'Patokan harga pasar tradisional resmi Jabodetabek (PIHPS Bank Indonesia & Info Pangan Jakarta).',
        },
        en: {
          title: PUBLIC_TITLES.pasar.en,
          description:
            'Official Jabodetabek traditional market price benchmarks (PIHPS Bank Indonesia & Info Pangan Jakarta).',
        },
      },
      routeSearch: (ctx) => {
        const { area } = parsePasarSearch(ctx)
        return area === undefined ? {} : { renderParams: { area } }
      },
      queryKey: (_regionId, _asOf, renderParams) => [
        'public',
        'market-benchmarks',
        {
          area: (renderParams?.area as JabodetabekAreaCode | undefined) ?? 'dki-jakarta',
          asOf: null,
        },
      ],
      load: (opts) =>
        loadMarketBenchmarks({
          area: (opts.renderParams?.area as JabodetabekAreaCode | undefined) ?? 'dki-jakarta',
          now: opts.now,
        }),
    })
  )

  app.get('/pasar/info', async (c) => {
    const locale = parseLocaleQuery(c)
    const head = resolvePublicHead(
      '/pasar/info',
      {
        id: {
          title: PUBLIC_TITLES.pasarInfo.id,
          description:
            'Penjelasan patokan harga pasar tradisional, arti status, Acuan DKI, dan sumber resmi Jabodetabek.',
        },
        en: {
          title: PUBLIC_TITLES.pasarInfo.en,
          description:
            'Guide to traditional market price benchmarks, status meanings, DKI reference, and official Jabodetabek sources.',
        },
      },
      locale
    )
    try {
      const renderer = await loadWebRenderer(rootDir)
      const renderUrl = locale === 'en' ? '/pasar/info?lang=en' : '/pasar/info'
      const etag = computeSsrEtag({
        manifestHash: renderer.manifestHash,
        ssrBundleHash: renderer.ssrBundleHash,
        publicOrigin: normalizedPublicOrigin ?? '',
        canonicalPath: '/pasar/info',
        locale,
        head,
        renderSearch: locale === 'en' ? 'lang=en' : '',
        dataEtag: 'static',
        metaEtag: 'static',
      })
      const cacheHeaders = {
        'cache-control': 'public, max-age=300, s-maxage=300',
        etag,
        vary: 'Accept-Encoding',
      }
      if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
        return new Response(null, { status: 304, headers: cacheHeaders })
      }
      return await renderSsrResponse(
        c,
        renderer,
        {
          url: renderUrl,
          locale,
          dehydratedState: null,
          head,
          manifest: renderer.manifest,
          publicOrigin: normalizedPublicOrigin,
        },
        200,
        cacheHeaders
      )
    } catch (error) {
      log.error('public SSR /pasar/info render failed', {
        error: error instanceof Error ? error.message : String(error),
      })
      return c.text('Internal Server Error', 500, { 'cache-control': 'no-store' })
    }
  })

  app.get('/pasar/:slug', async (c) => {
    const slug = c.req.param('slug')
    const slugParsed = v.safeParse(commoditySlugSchema, slug)
    if (!slugParsed.success) {
      const locale = parseLocaleQuery(c)
      return renderInvalidIdNotFound(
        c,
        resolvePublicHead('/pasar', PASAR_NOT_FOUND_HEAD, locale),
        locale
      )
    }
    return handlePublicSsr<PublicMarketBenchmarkDetailResponse>(c, {
      canonicalPath: `/pasar/${slug}`,
      head: PASAR_DETAIL_HEAD,
      headFromData: (data) => ({
        id: {
          ...PASAR_DETAIL_HEAD.id,
          title: formatPublicDetailTitle(data.commodity.displayNameId, PASAR_DETAIL_HEAD.id.title),
        },
        en: {
          ...PASAR_DETAIL_HEAD.en,
          title: formatPublicDetailTitle(data.commodity.displayNameEn, PASAR_DETAIL_HEAD.en.title),
        },
      }),
      notFoundHead: PASAR_NOT_FOUND_HEAD,
      routeSearch: (ctx) => {
        const { area, days } = parsePasarDetailSearch(ctx)
        const renderParams: Record<string, string> = {}
        if (area !== undefined) renderParams.area = area
        if (days !== undefined) renderParams.days = String(days)
        return Object.keys(renderParams).length > 0 ? { renderParams } : {}
      },
      queryKey: (_regionId, _asOf, renderParams) => [
        'public',
        'market-benchmark-detail',
        slug,
        {
          area: (renderParams?.area as JabodetabekAreaCode | undefined) ?? 'dki-jakarta',
          days: renderParams?.days ? Number(renderParams.days) : 30,
          asOf: null,
        },
      ],
      load: (opts) =>
        loadMarketBenchmarkBySlug({
          slug,
          area: (opts.renderParams?.area as JabodetabekAreaCode | undefined) ?? 'dki-jakarta',
          days: opts.renderParams?.days
            ? (Number(opts.renderParams.days) as MarketBenchmarkHistoryDays)
            : 30,
          now: opts.now,
        }),
    })
  })

  app.get('/campaigns/:id', async (c) => {
    const id = c.req.param('id')
    const idParsed = v.safeParse(uuidSchema, id)
    if (!idParsed.success) {
      const locale = parseLocaleQuery(c)
      return renderInvalidIdNotFound(
        c,
        resolvePublicHead('/campaigns', CAMPAIGN_NOT_FOUND_HEAD, locale),
        locale
      )
    }
    return handlePublicSsr<PublicCampaignDetailResponse>(c, {
      canonicalPath: `/campaigns/${id}`,
      head: CAMPAIGN_DETAIL_HEAD,
      headFromData: (data) => detailHeadWithName(CAMPAIGN_DETAIL_HEAD, data.campaign.title),
      notFoundHead: CAMPAIGN_NOT_FOUND_HEAD,
      routeSearch: (ctx) => ({ renderParams: parseCampaignDetailSearch(ctx) }),
      queryKey: (regionId) => ['public', 'campaign', id, { regionId, asOf: null }],
      load: (opts) => loadCampaignById({ campaignId: id, ...opts }),
    })
  })

  app.get('/products/:id', async (c) => {
    const id = c.req.param('id')
    const idParsed = v.safeParse(uuidSchema, id)
    if (!idParsed.success) {
      const locale = parseLocaleQuery(c)
      return renderInvalidIdNotFound(
        c,
        resolvePublicHead('/products', PRODUCT_NOT_FOUND_HEAD, locale),
        locale
      )
    }
    return handlePublicSsr<PublicProductDetailResponse>(c, {
      canonicalPath: `/products/${id}`,
      head: PRODUCT_DETAIL_HEAD,
      headFromData: (data) => detailHeadWithName(PRODUCT_DETAIL_HEAD, data.product.name),
      notFoundHead: PRODUCT_NOT_FOUND_HEAD,
      queryKey: (regionId) => ['public', 'product', id, { regionId, asOf: null }],
      load: (opts) => loadProductById({ productId: id, ...opts }),
    })
  })

  // Late GET/HEAD catch-all for unmatched non-reserved web paths (#1122).
  // Hono merges a sub-app's routes into the parent but does not copy its
  // notFound handler, so without this the assembled app answers unknown GETs
  // with the base JSON 404. Reserved namespaces call next() to preserve their
  // existing JSON/static/auth responses; trailing-slash paths keep the #1249
  // exact-match 404 policy with the localized CSR shell; other unknown paths
  // render the localized SSR RootNotFound inside the app shell.
  app.get('*', async (c, next) => {
    const url = new URL(c.req.url)
    const { pathname } = url

    // Classify with Hono's decoded request path so an encoded reserved prefix
    // (e.g. `/%61pi/...`) hits the same handler as `/api/...`.
    if (isReservedNonWebPath(c.req.path)) {
      return next()
    }

    const locale = parseLocaleQuery(c)
    if (pathname.length > 1 && pathname.endsWith('/')) {
      return serveCsrShell(c, { status: 404 })
    }

    return renderNotFoundSsr(c, {
      url: `${pathname}${url.search}`,
      head: resolvePublicHead(pathname, UNKNOWN_ROUTE_HEAD, locale),
      locale,
    })
  })

  // Standalone/non-GET fallback; assembled apps serve unmatched GETs from the
  // catch-all above because app.route() does not propagate notFound.
  app.notFound((c) => c.text('Not Found', 404, { 'cache-control': 'no-store' }))

  return app
}
