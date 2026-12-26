import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Hono, type Context } from 'hono'
import * as v from 'valibot'
import { sha256Hex } from '../../platform/crypto'
import { allocateCspNonce, parseOrigin } from '../../platform/http'
import { noopLogger, type Logger } from '../../platform/log'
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

export interface PublicSsrHead {
  title: string
  description: string
  canonicalPath: string
}

export interface PublicSsrHeadCopy {
  title: string
  description: string
}

export interface LocalizedPublicSsrHead {
  id: PublicSsrHeadCopy
  en: PublicSsrHeadCopy
}

function resolvePublicHead(
  canonicalPath: string,
  head: LocalizedPublicSsrHead,
  locale: 'id' | 'en'
): PublicSsrHead {
  const copy = head[locale]
  return { title: copy.title, description: copy.description, canonicalPath }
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

const uuidSchema = v.pipe(v.string(), v.uuid())
const localeSchema = v.optional(v.picklist(['id', 'en']), 'id')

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
  // sharing a canonical path, e.g. `/` vs `/?date=2026-02-31` or brochure page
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (Object.prototype.toString.call(value) !== '[object Object]') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

// TanStack Query keys plain objects with sorted keys before hashing. The
// dehydrated entry's queryHash must match the hash useQuery computes on the
// client, otherwise hydrate() stores the data under a hash the client lookup
// never asks for and the SSR page falls back to its loading state (#1116).
function canonicalQueryHash(queryKey: readonly unknown[]): string {
  return JSON.stringify(queryKey, (_key, value) => {
    if (!isPlainObject(value)) return value
    return Object.keys(value)
      .sort()
      .reduce<Record<string, unknown>>((sorted, key) => {
        sorted[key] = value[key]
        return sorted
      }, {})
  })
}

function buildDehydratedQueryState(
  entries: ReadonlyArray<{ queryKey: readonly unknown[]; data: unknown }>
) {
  return {
    mutations: [],
    queries: entries.map((entry) => ({
      queryKey: entry.queryKey,
      queryHash: canonicalQueryHash(entry.queryKey),
      state: {
        data: entry.data,
        dataUpdateCount: 1,
        dataUpdatedAt: 0,
        error: null,
        errorUpdateCount: 0,
        errorUpdatedAt: 0,
        fetchFailureCount: 0,
        fetchFailureReason: null,
        fetchMeta: null,
        isInvalidated: false,
        status: 'success',
        fetchStatus: 'idle',
      },
    })),
  }
}

export function resolveSafeSubpath(baseDir: string, rawRelativePath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(rawRelativePath)
  } catch {
    return null
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    return null
  }
  const stripped = decoded.replace(/^\/+/, '')
  if (stripped === '' || stripped.split('/').some((seg) => seg === '..' || seg === '.')) {
    return null
  }
  const baseResolved = resolve(baseDir)
  const target = resolve(baseResolved, stripped)
  if (!target.startsWith(baseResolved + sep)) {
    return null
  }
  return target
}

// Vite emits only content-hashed bundle assets (JS/CSS, fonts, images) into
// dist/client/assets. Serving an explicit allowlist keeps unknown files there
// off the public web — notably source maps (.map), whose sourcesContent would
// expose the full client source and cache immutably (#1147).
const PUBLIC_ASSET_EXTENSIONS = new Set([
  '.js',
  '.css',
  '.woff2',
  '.woff',
  '.ttf',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.avif',
  '.gif',
  '.ico',
])

export function isPublicAssetPath(filePath: string): boolean {
  return PUBLIC_ASSET_EXTENSIONS.has(extname(filePath).toLowerCase())
}

function serveStaticFile(c: Context, filePath: string, headers: Record<string, string>): Response {
  const file = Bun.file(filePath)
  const responseHeaders = new Headers(headers)
  if (!responseHeaders.has('content-type') && file.type) {
    responseHeaders.set('content-type', file.type)
  }
  return new Response(file, { status: 200, headers: responseHeaders })
}

function parseLocaleQuery(c: Context): { ok: true; locale: 'id' | 'en' } | { ok: false } {
  const langParsed = v.safeParse(localeSchema, c.req.query('lang'))
  if (!langParsed.success) {
    return { ok: false }
  }
  return { ok: true, locale: langParsed.output }
}

/**
 * Normalises an optional `regionId` query value like the client's
 * `asOptionalUuid` (#1098): whitespace is trimmed, empty reads as absent, and
 * non-UUID values are ignored so an invalid filter behaves like no filter
 * instead of returning a plain-text 400 (#1117).
 */
function parseOptionalRegionId(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined
  }
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return undefined
  }
  const parsed = v.safeParse(uuidSchema, trimmed)
  return parsed.success ? parsed.output : undefined
}

const SSR_ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

// TanStack Router's default search parser uses qss decoding followed by
// JSON.parse on JSON-looking values. Mirror it before applying the same
// validators as the client routes so duplicate keys, quoted strings, leading
// whitespace and numeric/float forms normalize identically on both sides
// (#1116). Keep this in sync with @tanstack/router-core searchParams/qss.
const TANSTACK_JSON_START = /^(?:\s|["[{\d-]|fa|nu|tr)/

function tanstackQueryValue(value: string): unknown {
  if (!value) return ''
  if (value === 'false') return false
  if (value === 'true') return true
  return +value * 0 === 0 && +value + '' === value ? +value : value
}

function parseRouteSearch(c: Context): Record<string, unknown> {
  const searchStr = new URL(c.req.url).search.replace(/^\?/, '')
  const searchParams = new URLSearchParams(searchStr)
  const query: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const [key, value] of searchParams.entries()) {
    const decoded = tanstackQueryValue(value)
    const existing = query[key]
    if (existing == null) {
      query[key] = decoded
    } else if (Array.isArray(existing)) {
      existing.push(decoded)
    } else {
      query[key] = [existing, decoded]
    }
  }
  for (const key in query) {
    const value = query[key]
    if (typeof value === 'string' && TANSTACK_JSON_START.test(value)) {
      try {
        query[key] = JSON.parse(value)
      } catch {
        // Malformed JSON-looking values stay strings, as on the client.
      }
    }
  }
  return query
}

// Mirrors web/src/routes/index.tsx `validateHomeSearch` so the server render
// uses the same `?date=` the client router will validate after hydration
// (#1116 QA: #418 on `/?date=...` when the SSR URL dropped the date).
function parseHomeSearch(c: Context): { date?: string } {
  const search = parseRouteSearch(c)
  const read = (value: unknown): string | undefined => {
    const text = typeof value === 'string' ? value.trim() : ''
    return SSR_ISO_DATE.test(text) ? text : undefined
  }
  const date = read(search.date) ?? read(search.to) ?? read(search.from)
  return date === undefined ? {} : { date }
}

function parseSsrEvidenceBbox(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const parts = raw.split(',').map((segment) => Number(segment.trim()))
  if (parts.length !== 4) return undefined
  const [x1, y1, x2, y2] = parts as [number, number, number, number]
  if (
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2)
  ) {
    return undefined
  }
  if (x1 < 0 || y1 < 0 || x2 > 1 || y2 > 1 || x2 <= x1 || y2 <= y1) return undefined
  return parts.join(',')
}

// Mirrors web/src/routes/campaigns.$campaignId.tsx `validateCampaignDetailSearch`
// so /campaigns/:id?view=brochure&page=2 server HTML matches the client router
// search and hydrates without a #418 mismatch (#1116).
function parseCampaignDetailSearch(c: Context): Record<string, string> {
  const search = parseRouteSearch(c)
  const params: Record<string, string> = {}
  const view =
    search.view === 'brochure' ? 'brochure' : search.view === 'items' ? 'items' : undefined
  if (view !== undefined) {
    params.view = view
  }
  const rawPage = search.page
  const parsedPage =
    typeof rawPage === 'number'
      ? rawPage
      : typeof rawPage === 'string' && /^\d+$/.test(rawPage)
        ? Number(rawPage)
        : undefined
  if (parsedPage !== undefined && Number.isInteger(parsedPage) && parsedPage >= 1) {
    params.page = String(parsedPage)
  }
  const bbox = parseSsrEvidenceBbox(search.bbox)
  if (bbox !== undefined) {
    params.bbox = bbox
  }
  return params
}

function parsePublicQueryParams(c: Context):
  | {
      ok: true
      locale: 'id' | 'en'
      regionId?: string
    }
  | {
      ok: false
    } {
  const langParsed = parseLocaleQuery(c)
  if (!langParsed.ok) {
    return { ok: false }
  }
  const regionId = parseOptionalRegionId(c.req.query('regionId'))
  if (regionId === undefined) {
    return { ok: true, locale: langParsed.locale }
  }
  return { ok: true, locale: langParsed.locale, regionId }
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
    ((opts: { regionId?: string; asOf?: string; now?: Date }) =>
      getPublicHome(sql, {
        regionId: opts.regionId,
        asOf: opts.asOf,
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

  // Static content-hashed assets (/assets/*)
  app.get('/assets/*', (c) => {
    const prefix = '/assets/'
    const rawPath = c.req.path
    const rel = rawPath.startsWith(prefix) ? rawPath.slice(prefix.length) : ''
    const resolved = resolveSafeSubpath(assetsDir, rel)
    if (
      !resolved ||
      !isPublicAssetPath(resolved) ||
      !existsSync(resolved) ||
      !statSync(resolved).isFile()
    ) {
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
      const localeParsed = parseLocaleQuery(c)
      if (!localeParsed.ok) {
        return c.text('Bad Request', 400, { 'cache-control': 'no-store' })
      }
      const htmlPath = prerenderedHtmlPath(clientDir, prerenderRoute, localeParsed.locale)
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
        locale: localeParsed.locale,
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

  // CSR app shell — no-store; never read cookies for SSR. /index.html is the
  // build artifact the generated Workbox manifest precaches for every
  // navigation fallback; a 404 there fails install() just like the prerender
  // aliases above. The client reads <html lang> at startup, so the shell is
  // localized per request to carry ?lang=en into the first client render.
  const serveCsrShell = (c: Context) => {
    const localeParsed = parseLocaleQuery(c)
    if (!localeParsed.ok) {
      return c.text('Bad Request', 400, { 'cache-control': 'no-store' })
    }
    if (!existsSync(csrShellPath)) {
      return c.text('Not Found', 404, { 'cache-control': 'no-store' })
    }
    const html = readFileSync(csrShellPath, 'utf8').replace(
      /<html\s+lang="[^"]*"/i,
      `<html lang="${localeParsed.locale}"`
    )
    return new Response(html, {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'private, no-store',
      },
    })
  }
  app.get('/index.html', serveCsrShell)
  for (const csrPath of [
    '/watchlist',
    '/shopping',
    '/profile',
    '/household',
    '/household/*',
    '/admin',
    '/admin/*',
  ]) {
    app.get(csrPath, serveCsrShell)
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

  async function renderInvalidIdNotFound(
    c: Context,
    head: PublicSsrHead,
    locale: 'id' | 'en'
  ): Promise<Response> {
    try {
      const renderer = await loadWebRenderer(rootDir)
      return await renderSsrResponse(
        c,
        renderer,
        {
          url: '/404',
          locale,
          dehydratedState: null,
          head,
          manifest: renderer.manifest,
          publicOrigin: normalizedPublicOrigin,
        },
        404,
        { 'cache-control': 'no-store' }
      )
    } catch (error) {
      log.error('public SSR renderer load failed', {
        path: head.canonicalPath,
        error: error instanceof Error ? error.message : String(error),
      })
      return c.text('Internal Server Error', 500, { 'cache-control': 'no-store' })
    }
  }

  // Helper for single-hop public SSR routes aligned to /api/v1/* DTOs (zero cookies read)
  async function handlePublicSsr<T>(
    c: Context,
    opts: {
      canonicalPath: string
      head: LocalizedPublicSsrHead
      routeSearch?: (c: Context) => { asOf?: string; renderParams?: Record<string, string> }
      queryKey: (regionId: string | null, asOf: string | null) => readonly unknown[]
      load: (params: {
        regionId?: string
        asOf?: string
        now: Date
      }) => Promise<PublicReadEnvelope<T> | null>
    }
  ): Promise<Response> {
    const params = parsePublicQueryParams(c)
    if (!params.ok) {
      return c.text('Bad Request', 400, { 'cache-control': 'no-store' })
    }
    const head = resolvePublicHead(opts.canonicalPath, opts.head, params.locale)
    const routeSearch = opts.routeSearch?.(c)
    const asOf = routeSearch?.asOf
    const queryKey = opts.queryKey(params.regionId ?? null, asOf ?? null)

    const currentNow = now()
    let renderer: WebRendererBundle
    let envelope: PublicReadEnvelope<T> | null
    let metaEnvelope: PublicReadEnvelope<PublicMetaResponse>
    try {
      ;[renderer, envelope, metaEnvelope] = await Promise.all([
        loadWebRenderer(rootDir),
        opts.load({
          regionId: params.regionId,
          // Only a real calendar date may reach PostgreSQL `::date`; the
          // route still keys state by the client-validated string above so
          // hydration matches even for a malformed calendar date.
          asOf: asOf !== undefined && isStrictIsoDate(asOf) ? asOf : undefined,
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
      return renderSsrResponse(
        c,
        renderer,
        {
          url: '/404',
          locale: params.locale,
          dehydratedState: buildDehydratedQueryState([
            { queryKey: ['public', 'meta', { asOf: null }], data: metaEnvelope.data },
          ]),
          head,
          manifest: renderer.manifest,
          publicOrigin: normalizedPublicOrigin,
        },
        404,
        { 'cache-control': 'no-store' }
      )
    }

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
          title: 'RumaQ — Promo Terverifikasi',
          description: 'Daftar promo supermarket terverifikasi dari publikasi resmi.',
        },
        en: {
          title: 'RumaQ — Verified Promos',
          description: 'List of verified supermarket promos from official publications.',
        },
      },
      routeSearch: (ctx) => {
        const { date } = parseHomeSearch(ctx)
        return date === undefined ? {} : { asOf: date, renderParams: { date } }
      },
      queryKey: (regionId, asOf) => ['public', 'home', { regionId, asOf }],
      load: (opts) => loadHome(opts),
    })
  )

  app.get('/campaigns', (c) =>
    handlePublicSsr(c, {
      canonicalPath: '/campaigns',
      head: {
        id: {
          title: 'Katalog & Kampanye — RumaQ',
          description: 'Daftar kampanye dan brosur supermarket yang sedang berlaku.',
        },
        en: {
          title: 'Catalog & Campaigns — RumaQ',
          description: 'List of current supermarket campaigns and brochures.',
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

  app.get('/campaigns/:id', async (c) => {
    const id = c.req.param('id')
    const idParsed = v.safeParse(uuidSchema, id)
    if (!idParsed.success) {
      const localeParsed = parseLocaleQuery(c)
      if (!localeParsed.ok) {
        return c.text('Bad Request', 400, { 'cache-control': 'no-store' })
      }
      return renderInvalidIdNotFound(
        c,
        resolvePublicHead(
          '/campaigns',
          {
            id: {
              title: 'Kampanye Tidak Ditemukan — RumaQ',
              description: 'Kampanye tidak ditemukan.',
            },
            en: {
              title: 'Campaign Not Found — RumaQ',
              description: 'Campaign not found.',
            },
          },
          localeParsed.locale
        ),
        localeParsed.locale
      )
    }
    return handlePublicSsr(c, {
      canonicalPath: `/campaigns/${id}`,
      head: {
        id: {
          title: `Kampanye ${id} — RumaQ`,
          description: 'Detail kampanye promo terverifikasi.',
        },
        en: {
          title: `Campaign ${id} — RumaQ`,
          description: 'Verified promo campaign details.',
        },
      },
      routeSearch: (ctx) => ({ renderParams: parseCampaignDetailSearch(ctx) }),
      queryKey: (regionId) => ['public', 'campaign', id, { regionId, asOf: null }],
      load: (opts) => loadCampaignById({ campaignId: id, ...opts }),
    })
  })

  app.get('/products/:id', async (c) => {
    const id = c.req.param('id')
    const idParsed = v.safeParse(uuidSchema, id)
    if (!idParsed.success) {
      const localeParsed = parseLocaleQuery(c)
      if (!localeParsed.ok) {
        return c.text('Bad Request', 400, { 'cache-control': 'no-store' })
      }
      return renderInvalidIdNotFound(
        c,
        resolvePublicHead(
          '/products',
          {
            id: {
              title: 'Produk Tidak Ditemukan — RumaQ',
              description: 'Produk tidak ditemukan.',
            },
            en: {
              title: 'Product Not Found — RumaQ',
              description: 'Product not found.',
            },
          },
          localeParsed.locale
        ),
        localeParsed.locale
      )
    }
    return handlePublicSsr(c, {
      canonicalPath: `/products/${id}`,
      head: {
        id: {
          title: `Produk ${id} — RumaQ`,
          description: 'Detail produk dan penawaran promo terverifikasi.',
        },
        en: {
          title: `Product ${id} — RumaQ`,
          description: 'Product details and verified promo offers.',
        },
      },
      queryKey: (regionId) => ['public', 'product', id, { regionId, asOf: null }],
      load: (opts) => loadProductById({ productId: id, ...opts }),
    })
  })

  app.notFound((c) => c.text('Not Found', 404, { 'cache-control': 'no-store' }))

  return app
}
