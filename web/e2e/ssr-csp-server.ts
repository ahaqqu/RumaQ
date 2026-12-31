import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { webRoutes, type WebSsrLoaders } from '../../server/src/modules/public/web'
import { createBaseApp, serveHttp } from '../../server/src/platform/http'
import { noopLogger } from '../../server/src/platform/log'
import {
  FIXTURE_REGION_JKT_ID,
  buildFixtureMarketBenchmarkDetail,
  getCatalogFixture,
} from '../src/fixtures'
import {
  SSR_CSP_CAMPAIGN_ID,
  SSR_CSP_PRODUCT_ID,
  SSR_CSP_STREAMING_CAMPAIGN_ID,
} from './ssr-csp-fixtures'

// Hermetic SSR server for the CSP/streaming regression (#1116). It mounts the
// production webRoutes under createBaseApp so responses carry the real
// Content-Security-Policy builder and per-response SSR nonce, while fixture
// loaders and fixture API routes keep the run free of PostgreSQL/network
// dependencies. The preview server in preview-server.ts stays a static
// CSR/precache harness.
const WEB_ROOT = resolve(import.meta.dirname, '..')
const WEB_DIST = resolve(WEB_ROOT, 'dist')
const PORT = Number(process.env.RUMAQ_SSR_CSP_PORT ?? '0')

if (!existsSync(resolve(WEB_DIST, 'ssr', 'entry-server.js'))) {
  throw new Error(
    'web/dist/ssr/entry-server.js missing; run bun run build before starting the SSR CSP server'
  )
}

// A valid UUID that only this harness serves. Its campaign detail is large
// enough (>1 MB) to force React Fizz to outline the route boundary into hidden
// S:0 and emit its inline $RC reveal script, so the browser regression can
// prove that the per-response nonce actually lets React's streaming bootstrap
// execute under the production CSP.
const STREAMING_OFFER_NAME = 'S'.repeat(1_100_000)

const fixture = getCatalogFixture('one')
const meta = fixture.meta
const home = fixture.homeByRegion[FIXTURE_REGION_JKT_ID]
const offers = fixture.offersByRegion[FIXTURE_REGION_JKT_ID]
const baseCampaignDetail = fixture.campaignDetail
const productDetail = fixture.productDetail
const campaignId = SSR_CSP_CAMPAIGN_ID
const productId = SSR_CSP_PRODUCT_ID

if (baseCampaignDetail.pages.length === 0 || baseCampaignDetail.offers.length === 0) {
  throw new Error('fixture campaignDetail needs at least one page and one offer')
}
if (
  baseCampaignDetail.campaign.campaignId !== campaignId ||
  productDetail.product.id !== productId
) {
  throw new Error('catalog fixture IDs drifted from e2e/ssr-csp-fixtures.ts')
}

const page1 = baseCampaignDetail.pages[0]!
const primaryOffer = {
  ...baseCampaignDetail.offers[0]!,
  // The deep-link hydration test needs a real hotspot box so the restored
  // fullscreen popup can be anchored after hydration.
  evidence: baseCampaignDetail.offers[0]!.evidence.map((entry) => ({
    ...entry,
    bbox: entry.bbox ?? ([0.08, 0.25, 0.92, 0.57] as [number, number, number, number]),
  })),
}
const page2 = {
  ...page1,
  pageId: '01930000-0000-7000-8000-000000009102',
  pageNo: 2,
  sha256Hex: 'b'.repeat(64),
}
const page2Offer = {
  ...primaryOffer,
  offerId: '01930000-0000-7000-8000-000000001102',
  offerVersionId: '01930000-0000-7000-8000-000000001102',
  evidence: primaryOffer.evidence.map((entry) => ({
    ...entry,
    sha256Hex: page2.sha256Hex,
    pageNo: 2,
  })),
}
const campaignDetail = {
  ...baseCampaignDetail,
  campaign: {
    ...baseCampaignDetail.campaign,
    pageCount: 2,
    verifiedOfferCount: 2,
  },
  pages: [page1, page2],
  offers: [primaryOffer, page2Offer],
  pageOfferCount: 2,
}
// Keep the campaign list summary consistent with the augmented fixture detail.
const campaigns = {
  ...fixture.campaigns,
  items: fixture.campaigns.items.map((item) =>
    item.campaignId === campaignId ? campaignDetail.campaign : item
  ),
}
const streamingCampaignDetail = {
  ...campaignDetail,
  campaign: {
    ...campaignDetail.campaign,
    campaignId: SSR_CSP_STREAMING_CAMPAIGN_ID,
    campaignRevisionId: SSR_CSP_STREAMING_CAMPAIGN_ID,
    title: 'Katalog Streaming Uji CSP',
    pageCount: 1,
    verifiedOfferCount: 1,
  },
  pages: [page1],
  offers: [
    {
      ...primaryOffer,
      offerId: '01930000-0000-7000-8000-000000001199',
      offerVersionId: '01930000-0000-7000-8000-000000001199',
      campaignId: SSR_CSP_STREAMING_CAMPAIGN_ID,
      product: {
        ...primaryOffer.product,
        name: STREAMING_OFFER_NAME,
      },
    },
  ],
}

// Keep the SSR TTL positive for the run so repeated navigations do not trip
// the WIB-midnight zero-second must-revalidate path.
function nextTransitionAt(): string {
  return new Date(Date.now() + 60_000).toISOString()
}

function envelope<T>(data: T, etag: string) {
  return { data, etag, nextTransitionAt: nextTransitionAt() }
}

function campaignDetailFor(id: string) {
  if (id === SSR_CSP_STREAMING_CAMPAIGN_ID) return streamingCampaignDetail
  if (id === campaignId) return campaignDetail
  return null
}

const loaders: WebSsrLoaders = {
  getMeta: async () => envelope(meta, 'W/"fixture-meta"'),
  getHome: async ({ regionId, asOf }) =>
    envelope(
      asOf && asOf !== home.scope.asOf ? { ...home, scope: { ...home.scope, asOf } } : home,
      `W/"fixture-home-${regionId ?? 'all'}-${asOf ?? 'default'}"`
    ),
  queryCampaigns: async ({ regionId }) =>
    envelope(campaigns, `W/"fixture-campaigns-${regionId ?? 'all'}"`),
  getCampaignById: async ({ campaignId: requestedId }) => {
    const detail = campaignDetailFor(requestedId)
    return detail ? envelope(detail, `W/"fixture-campaign-${requestedId}"`) : null
  },
  getProductById: async ({ productId: requestedId }) =>
    requestedId === productId
      ? envelope(productDetail, `W/"fixture-product-${requestedId}"`)
      : null,
  getMarketBenchmarks: async ({ area }) => {
    const resolvedArea = area ?? 'dki-jakarta'
    return envelope(fixture.marketBenchmarksByArea[resolvedArea], `W/"fixture-mb-${resolvedArea}"`)
  },
  getMarketBenchmarkBySlug: async ({ slug, area, days }) => {
    const resolvedArea = area ?? 'dki-jakarta'
    const resolvedDays = days ?? 30
    const detail = buildFixtureMarketBenchmarkDetail(fixture.marketBenchmarksByArea, {
      slug,
      area: resolvedArea,
      days: resolvedDays,
    })
    return detail
      ? envelope(detail, `W/"fixture-mb-detail-${slug}-${resolvedArea}-${resolvedDays}"`)
      : null
  },
}

const app = createBaseApp({
  log: noopLogger,
  evidenceOrigin: 'https://cdn.rumaq.example',
  oidcOrigin: 'https://auth.rumaq.example',
})
app.get('/healthz', (c) => c.json({ status: 'ok' }))
// Fixture HTML references the demo product/brochure images that
// VITE_ENABLE_FIXTURES compiles into client components; the production
// webRoutes static allowlist intentionally serves no /demo assets.
const demoRoot = resolve(WEB_DIST, 'client', 'demo')
app.get('/demo/*', (c) => {
  const rel = c.req.path.slice('/demo/'.length)
  const target = resolve(demoRoot, rel)
  if (
    !target.startsWith(`${demoRoot}${sep}`) ||
    !existsSync(target) ||
    !statSync(target).isFile()
  ) {
    return c.text('Not Found', 404, { 'cache-control': 'no-store' })
  }
  return new Response(new Uint8Array(readFileSync(target)), {
    headers: { 'cache-control': 'public, max-age=300' },
  })
})
app.get('/account/*', (c) => c.json({ error: 'unauthorized', message: 'Not authenticated' }, 401))
app.get('/api/v1/meta', (c) => c.json(meta))
app.get('/api/v1/home', (c) => {
  const asOf = c.req.query('asOf')
  return c.json(
    asOf && asOf !== home.scope.asOf ? { ...home, scope: { ...home.scope, asOf } } : home
  )
})
app.get('/api/v1/offers', (c) => c.json(offers))
app.get('/api/v1/campaigns', (c) => c.json(campaigns))
// Mirrors the production API's Valibot `v.uuid()` path validation (400) so a
// malformed detail ID cannot hide behind a plain 404 response in this harness
// (#1124). `11..`-style UUIDs fail the RFC version/variant check, as upstream.
const UUID_PATTERN =
  /^(?:[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}|0{8}-0{4}-0{4}-0{4}-0{12}|f{8}-f{4}-f{4}-f{4}-f{12})$/iu

const invalidUuidBody = {
  error: 'validation_error',
  issues: [{ path: 'id', message: 'Invalid UUID' }],
}

app.get('/api/v1/campaigns/:id/pages/:pageNo/offers', (c) => {
  if (!UUID_PATTERN.test(c.req.param('id'))) return c.json(invalidUuidBody, 400)
  const detail = campaignDetailFor(c.req.param('id'))
  if (!detail) return c.json({ error: 'not_found' }, 404)
  const pageNo = Number(c.req.param('pageNo'))
  const page = detail.pages.find((entry) => entry.pageNo === pageNo) ?? detail.pages[0]!
  const pageOffers = detail.offers.filter((offer) =>
    offer.evidence.some((entry) => entry.sha256Hex === page.sha256Hex)
  )
  return c.json({
    campaignId: detail.campaign.campaignId,
    campaignRevisionId: detail.campaign.campaignRevisionId,
    pageId: page.pageId,
    pageNo: page.pageNo,
    offers: pageOffers,
    meta: detail.meta,
  })
})
app.get('/api/v1/campaigns/:id', (c) => {
  if (!UUID_PATTERN.test(c.req.param('id'))) return c.json(invalidUuidBody, 400)
  const detail = campaignDetailFor(c.req.param('id'))
  return detail ? c.json(detail) : c.json({ error: 'not_found' }, 404)
})
app.get('/api/v1/products/:id', (c) => {
  if (!UUID_PATTERN.test(c.req.param('id'))) return c.json(invalidUuidBody, 400)
  return c.req.param('id') === productId
    ? c.json(productDetail)
    : c.json({ error: 'not_found' }, 404)
})
app.get('/api/v1/market-benchmarks', (c) => {
  const areaParam = c.req.query('area') ?? 'dki-jakarta'
  if (!(areaParam in fixture.marketBenchmarksByArea)) {
    return c.json({ error: 'validation_error' }, 400)
  }
  return c.json(
    fixture.marketBenchmarksByArea[areaParam as keyof typeof fixture.marketBenchmarksByArea]
  )
})
app.get('/api/v1/market-benchmarks/:slug', (c) => {
  const slug = c.req.param('slug')
  const areaParam = (c.req.query('area') ??
    'dki-jakarta') as keyof typeof fixture.marketBenchmarksByArea
  const daysRaw = c.req.query('days')
  const days = daysRaw === '7' ? 7 : daysRaw === '90' ? 90 : 30
  const detail = buildFixtureMarketBenchmarkDetail(fixture.marketBenchmarksByArea, {
    slug,
    area: areaParam in fixture.marketBenchmarksByArea ? areaParam : 'dki-jakarta',
    days,
  })
  return detail ? c.json(detail) : c.json({ error: 'not_found' }, 404)
})
app.route(
  '/',
  webRoutes({
    sql: undefined as never,
    webDistDir: WEB_DIST,
    log: noopLogger,
    loaders,
  })
)

const server = serveHttp(app, { port: PORT })
console.log(`RumaQ SSR CSP server listening at ${server.url}`)
