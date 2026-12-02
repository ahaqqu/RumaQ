import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Hono, type Context } from 'hono'
import * as v from 'valibot'
import { sha256Hex } from '../../platform/crypto'
import { noopLogger, type Logger } from '../../platform/log'
import {
  listCurrentOffers,
  type CurrentOfferRead,
  type PublicationSql,
} from '../../core/publication'

export interface PublicSsrHead {
  title: string
  description: string
  canonicalPath: string
}

export interface PublicSsrInput {
  url: string
  locale: 'id' | 'en'
  dehydratedState: unknown
  head: PublicSsrHead
  manifest: Record<string, { file: string; css?: string[]; isEntry?: boolean }>
  status?: number
}

export interface PublicSsrOutput {
  html: string
  status: number
}

export type RenderPublicPageFn = (input: PublicSsrInput) => Promise<PublicSsrOutput>

export interface WebRendererBundle {
  manifest: Record<string, { file: string; css?: string[]; isEntry?: boolean }>
  manifestHash: string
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
    const mod = (await import(pathToFileURL(ssrEntryPath).href)) as {
      renderPublicPage?: unknown
    }
    if (typeof mod.renderPublicPage !== 'function') {
      throw new Error(`Invalid SSR bundle at ${ssrEntryPath}: missing renderPublicPage export`)
    }
    return {
      manifest,
      manifestHash,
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

interface GroupedPublicOffer {
  offerId: string
  offerVersionId: string
  campaignRevisionId: string
  storeSourceId: string
  validFrom: string
  validUntil: string
  memberRequired: boolean
  multiBuyQuantity: number | null
  multiBuyTotal: boolean | null
  quantityLimit: number | null
  prices: Array<{ basis: 'shelf' | 'member'; amount: string }>
  regionIds: string[]
  evidenceSha256Hex: string[]
}

function groupCurrentOffers(rows: CurrentOfferRead[]): GroupedPublicOffer[] {
  const grouped = new Map<string, GroupedPublicOffer>()
  for (const row of rows) {
    const basis = row.priceBasis === 'member' ? 'member' : 'shelf'
    const existing = grouped.get(row.offerId)
    if (existing) {
      existing.prices.push({ basis, amount: row.priceAmount })
      continue
    }
    grouped.set(row.offerId, {
      offerId: row.offerId,
      offerVersionId: row.offerVersionId,
      campaignRevisionId: row.campaignRevisionId,
      storeSourceId: row.storeSourceId,
      validFrom: row.validFrom,
      validUntil: row.validUntil,
      memberRequired: row.memberRequired,
      multiBuyQuantity: row.multiBuyQuantity,
      multiBuyTotal: row.multiBuyTotal,
      quantityLimit: row.quantityLimit,
      prices: [{ basis, amount: row.priceAmount }],
      regionIds: row.regionIds,
      evidenceSha256Hex: row.evidenceSha256Hex,
    })
  }
  return Array.from(grouped.values())
}

function buildDehydratedQueryState(queryKey: readonly unknown[], data: unknown) {
  return {
    mutations: [],
    queries: [
      {
        queryKey,
        queryHash: JSON.stringify(queryKey),
        state: {
          data,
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
      },
    ],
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

function serveStaticFile(c: Context, filePath: string, headers: Record<string, string>): Response {
  const file = Bun.file(filePath)
  const responseHeaders = new Headers(headers)
  if (!responseHeaders.has('content-type') && file.type) {
    responseHeaders.set('content-type', file.type)
  }
  return new Response(file, { status: 200, headers: responseHeaders })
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
  const rawLang = c.req.query('lang')
  const langParsed = v.safeParse(localeSchema, rawLang)
  if (!langParsed.success) {
    return { ok: false }
  }
  const rawRegionId = c.req.query('regionId')
  if (rawRegionId !== undefined) {
    const regionParsed = v.safeParse(uuidSchema, rawRegionId)
    if (!regionParsed.success) {
      return { ok: false }
    }
    return { ok: true, locale: langParsed.output, regionId: regionParsed.output }
  }
  return { ok: true, locale: langParsed.output }
}

export interface WebRoutesOptions {
  sql: PublicationSql
  webDistDir: string
  log?: Logger
  now?: () => Date
  loadCurrentOffers?: (opts: { retailerRegionId?: string; now?: Date }) => Promise<{
    rows: CurrentOfferRead[]
    nextTransitionAt: string
  }>
}

export function webRoutes({
  sql,
  webDistDir,
  log = noopLogger,
  now = () => new Date(),
  loadCurrentOffers = ({ retailerRegionId, now: currentNow }) =>
    listCurrentOffers(sql, { retailerRegionId, now: currentNow }),
}: WebRoutesOptions): Hono {
  const app = new Hono()
  const rootDir = resolve(webDistDir)
  const clientDir = join(rootDir, 'client')
  const assetsDir = join(clientDir, 'assets')
  const csrShellPath = join(clientDir, 'index.html')

  // Static content-hashed assets (/assets/*)
  app.get('/assets/*', (c) => {
    const prefix = '/assets/'
    const rawPath = c.req.path
    const rel = rawPath.startsWith(prefix) ? rawPath.slice(prefix.length) : ''
    const resolved = resolveSafeSubpath(assetsDir, rel)
    if (!resolved || !existsSync(resolved) || !statSync(resolved).isFile()) {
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

  // Static PWA manifest, icons, robots.txt
  const staticRootFiles: Record<string, string> = {
    '/manifest.webmanifest': 'application/manifest+json; charset=utf-8',
    '/robots.txt': 'text/plain; charset=utf-8',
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

  // Build-time prerendered static pages (/privacy, /credits, /promos)
  for (const prerenderRoute of ['/privacy', '/credits', '/promos'] as const) {
    app.get(prerenderRoute, async (c) => {
      const htmlPath = join(clientDir, prerenderRoute.slice(1), 'index.html')
      if (!existsSync(htmlPath)) {
        return c.text('Not Found', 404, { 'cache-control': 'no-store' })
      }
      const renderer = await loadWebRenderer(rootDir)
      const etag = `W/"${sha256Hex(`prerender|${renderer.manifestHash}|${prerenderRoute}`).slice(0, 24)}"`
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
    })
  }

  // Strict CSR routes — private, no-store; never read cookies for SSR
  const servePrivateCsrShell = (c: Context) => {
    if (!existsSync(csrShellPath)) {
      return c.text('Not Found', 404, { 'cache-control': 'no-store' })
    }
    return serveStaticFile(c, csrShellPath, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-store',
    })
  }
  for (const csrPath of [
    '/watchlist',
    '/shopping',
    '/profile',
    '/household',
    '/household/*',
    '/admin',
    '/admin/*',
  ]) {
    app.get(csrPath, servePrivateCsrShell)
  }

  async function renderSsrResponse(
    c: Context,
    renderer: WebRendererBundle,
    input: Omit<PublicSsrInput, 'status'>,
    status: 200 | 404,
    headers: Record<string, string>
  ): Promise<Response> {
    try {
      const rendered = await renderer.renderPublicPage({
        ...input,
        status,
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

  async function renderInvalidIdNotFound(c: Context, head: PublicSsrHead): Promise<Response> {
    try {
      const renderer = await loadWebRenderer(rootDir)
      return await renderSsrResponse(
        c,
        renderer,
        {
          url: '/404',
          locale: 'id',
          dehydratedState: null,
          head,
          manifest: renderer.manifest,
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

  // Helper for single-hop public SSR routes (zero cookies read)
  async function handlePublicSsr(
    c: Context,
    opts: {
      canonicalPath: string
      head: PublicSsrHead
      queryKey: readonly unknown[]
      load: (
        offers: GroupedPublicOffer[],
        nextTransitionAt: string
      ) => {
        status: number
        data: unknown
      }
    }
  ): Promise<Response> {
    const params = parsePublicQueryParams(c)
    if (!params.ok) {
      return c.text('Bad Request', 400, { 'cache-control': 'no-store' })
    }

    const currentNow = now()
    let renderer: WebRendererBundle
    let offerSet: { rows: CurrentOfferRead[]; nextTransitionAt: string }
    try {
      ;[renderer, offerSet] = await Promise.all([
        loadWebRenderer(rootDir),
        loadCurrentOffers({ retailerRegionId: params.regionId, now: currentNow }),
      ])
    } catch (error) {
      log.error('public SSR data or renderer load failed', {
        path: opts.canonicalPath,
        error: error instanceof Error ? error.message : String(error),
      })
      return c.text('Internal Server Error', 500, { 'cache-control': 'no-store' })
    }
    const groupedOffers = groupCurrentOffers(offerSet.rows)
    const outcome = opts.load(groupedOffers, offerSet.nextTransitionAt)

    if (outcome.status === 404) {
      return renderSsrResponse(
        c,
        renderer,
        {
          url: opts.canonicalPath,
          locale: params.locale,
          dehydratedState: buildDehydratedQueryState(opts.queryKey, outcome.data),
          head: opts.head,
          manifest: renderer.manifest,
        },
        404,
        { 'cache-control': 'no-store' }
      )
    }

    const stateHash = sha256Hex(
      JSON.stringify({
        locale: params.locale,
        regionId: params.regionId ?? null,
        nextTransitionAt: offerSet.nextTransitionAt,
        data: outcome.data,
      })
    ).slice(0, 24)
    const etag = `W/"${sha256Hex(`ssr|${renderer.manifestHash}|${opts.canonicalPath}|${stateHash}`).slice(0, 24)}"`
    const ttl = computePublicTtlSeconds(offerSet.nextTransitionAt, currentNow.getTime())
    const cacheHeaders = {
      'cache-control': publicCacheControl(ttl),
      etag,
      vary: 'Accept-Encoding',
    }

    if (matchesIfNoneMatch(c.req.header('if-none-match'), etag)) {
      return new Response(null, { status: 304, headers: cacheHeaders })
    }

    const search = new URLSearchParams()
    if (params.regionId !== undefined) {
      search.set('regionId', params.regionId)
    }
    if (params.locale !== 'id') {
      search.set('lang', params.locale)
    }
    const query = search.toString()
    const canonicalUrl = query ? `${opts.canonicalPath}?${query}` : opts.canonicalPath

    return renderSsrResponse(
      c,
      renderer,
      {
        url: canonicalUrl,
        locale: params.locale,
        dehydratedState: buildDehydratedQueryState(opts.queryKey, outcome.data),
        head: opts.head,
        manifest: renderer.manifest,
      },
      200,
      cacheHeaders
    )
  }

  app.get('/', (c) =>
    handlePublicSsr(c, {
      canonicalPath: '/',
      head: {
        title: 'RumaQ — Promo Terverifikasi',
        description: 'Daftar promo supermarket terverifikasi dari publikasi resmi.',
        canonicalPath: '/',
      },
      queryKey: ['public', 'home'],
      load: (offers, nextTransitionAt) => ({
        status: 200,
        data: {
          nextTransitionAt,
          verifiedOfferCount: offers.length,
          offers,
        },
      }),
    })
  )

  app.get('/campaigns', (c) =>
    handlePublicSsr(c, {
      canonicalPath: '/campaigns',
      head: {
        title: 'Katalog & Kampanye — RumaQ',
        description: 'Daftar kampanye dan brosur supermarket yang sedang berlaku.',
        canonicalPath: '/campaigns',
      },
      queryKey: ['public', 'home'],
      load: (offers, nextTransitionAt) => ({
        status: 200,
        data: {
          nextTransitionAt,
          verifiedOfferCount: offers.length,
          offers,
        },
      }),
    })
  )

  app.get('/campaigns/:id', async (c) => {
    const id = c.req.param('id')
    const idParsed = v.safeParse(uuidSchema, id)
    if (!idParsed.success) {
      return renderInvalidIdNotFound(c, {
        title: 'Kampanye Tidak Ditemukan — RumaQ',
        description: 'Kampanye tidak ditemukan.',
        canonicalPath: '/campaigns',
      })
    }
    return handlePublicSsr(c, {
      canonicalPath: `/campaigns/${id}`,
      head: {
        title: `Kampanye ${id} — RumaQ`,
        description: 'Detail kampanye promo terverifikasi.',
        canonicalPath: `/campaigns/${id}`,
      },
      queryKey: ['public', 'campaign', id],
      load: (offers, nextTransitionAt) => {
        const matching = offers.filter((offer) => offer.campaignRevisionId === id)
        if (matching.length === 0) {
          return {
            status: 404,
            data: { status: 'not_found', campaignId: id, nextTransitionAt, offers: [] },
          }
        }
        return {
          status: 200,
          data: { status: 'current', campaignId: id, nextTransitionAt, offers: matching },
        }
      },
    })
  })

  app.get('/products/:id', async (c) => {
    const id = c.req.param('id')
    const idParsed = v.safeParse(uuidSchema, id)
    if (!idParsed.success) {
      return renderInvalidIdNotFound(c, {
        title: 'Produk Tidak Ditemukan — RumaQ',
        description: 'Produk tidak ditemukan.',
        canonicalPath: '/products',
      })
    }
    return handlePublicSsr(c, {
      canonicalPath: `/products/${id}`,
      head: {
        title: `Produk ${id} — RumaQ`,
        description: 'Detail produk dan penawaran promo terverifikasi.',
        canonicalPath: `/products/${id}`,
      },
      queryKey: ['public', 'product', id],
      load: (offers, nextTransitionAt) => {
        // Until P3-3 lands app.products + product_id, match by offerId for the SSR proof.
        const matching = offers.filter((offer) => offer.offerId === id)
        if (matching.length === 0) {
          return {
            status: 404,
            data: { status: 'not_found', productId: id, nextTransitionAt, offers: [] },
          }
        }
        return {
          status: 200,
          data: { status: 'current', productId: id, nextTransitionAt, offers: matching },
        }
      },
    })
  })

  app.notFound((c) => c.text('Not Found', 404, { 'cache-control': 'no-store' }))

  return app
}
