import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  makeAcceptedOfferVersion,
  makeApprovedBatch,
  makeCompleteCampaign,
  makeProduct,
  makePublishedOffer,
  makeSource,
  syntheticActor,
  syntheticEvidenceBytes,
} from '../../../test-support/fixtures/registry'
import { newId } from '../../domain'
import {
  bindSourceTileTileSha,
  capturePage,
  completeCampaignRevision,
  insertSourceTile,
  registerCampaign,
} from '../../core/campaigns'
import { registerVerifiedAsset } from '../../core/evidence'
import {
  acceptOfferVersion,
  insertOffer,
  insertOfferVersion,
  insertOfferVersionEvidence,
  insertOfferVersionPrice,
  insertOfferVersionRegion,
  submitOfferVersionForReview,
} from '../../core/offers'
import { setManualProductImage } from '../../core/product-images'
import { commitPublicationBatch } from '../../core/publication'
import {
  countCurrentKeywordMatches,
  resolvePublicOffersByIds,
  resolvePublicProductsByIds,
} from '../../core/publication'
import { ingestMarketBenchmarks, shiftIsoDate } from '../../core/market-benchmarks'
import { openReviewTask } from '../../core/review'
import { getStoreSource, setSourceVisibility } from '../../core/sources'
import { withTenant } from '../../platform/db'
import { sha256Hex } from '../../platform/crypto'
import { buildWebApiApp } from '../../entrypoints/web-api/app'
import type { ProviderPort } from '../../platform/auth'
import { createLogger } from '../../platform/log'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import {
  isRecordablePublicSearchTerm,
  normalizePublicSearchTerm,
  purgePublicSearchTerms,
  recordPublicSearchTerms,
} from '../../core/publication'
import { SESSION_COOKIE } from '../account/helpers'
import { computePublicCacheControl, etagMatches } from './cache'

const stubProvider: ProviderPort = {
  authorizationUrl: () => 'https://issuer.example.invalid/auth',
  exchangeCode: async () => {
    throw new Error('not exercised in public api tests')
  },
}

const readyOk = async () => ({
  ok: true,
  checks: {
    database: true,
    privileges: true,
    migrations: { artifactHead: null, databaseHead: null, ahead: false, behind: false },
  },
})

type BuildWebApiAppOptions = Parameters<typeof buildWebApiApp>[0]

function makeApp(
  db: ReturnType<typeof pgDb>,
  publicEvidenceBaseUrl?: string,
  options: {
    rateLimits?: BuildWebApiAppOptions['rateLimits']
    searchTerms?: BuildWebApiAppOptions['searchTerms']
  } = {}
) {
  return buildWebApiApp({
    log: createLogger({ level: 'error', service: 'public-api-test' }),
    ready: readyOk,
    sql: db.app,
    provider: stubProvider,
    redirectUri: 'https://rumaq.test/account/callback',
    publicEvidenceBaseUrl,
    ...options,
  })
}

const proxiedReportHeaders = {
  'content-type': 'application/json',
  origin: 'http://rumaq.test',
  'x-forwarded-proto': 'https',
}

function reportRequest(
  app: ReturnType<typeof makeApp>,
  offerId: string,
  options: {
    body?: Record<string, unknown>
    reason?: string
    headers?: Record<string, string>
    peerIp?: string | null
  } = {}
): Promise<Response> {
  const { body, reason = 'wrong_price', headers = {}, peerIp = '127.0.0.1' } = options
  return Promise.resolve(
    app.request(
      `http://rumaq.test/api/v1/offers/${offerId}/report`,
      {
        method: 'POST',
        headers: { ...proxiedReportHeaders, ...headers },
        body: JSON.stringify(body ?? { reason }),
      },
      { peerIp }
    )
  )
}

function expectRateLimited(response: Response, maxRetryAfterSeconds: number): void {
  expect(response.status).toBe(429)
  expect(response.headers.get('cache-control')).toBe('no-store')
  const retryAfter = response.headers.get('retry-after')
  expect(retryAfter).toMatch(/^[1-9]\d*$/)
  const seconds = Number(retryAfter)
  expect(Number.isInteger(seconds)).toBe(true)
  expect(seconds).toBeGreaterThanOrEqual(1)
  expect(seconds).toBeLessThanOrEqual(maxRetryAfterSeconds)
}

async function countOfferIssueReports(
  db: ReturnType<typeof pgDb>,
  filter: { reporterIpHash?: string } = {}
): Promise<number> {
  const rows =
    filter.reporterIpHash === undefined
      ? await db.readonly`select count(*)::int as count from app.offer_issue_reports`
      : await db.readonly`
          select count(*)::int as count
          from app.offer_issue_reports
          where reporter_ip_hash = ${filter.reporterIpHash}`
  return Number((rows[0] as { count: number | string }).count)
}

async function seedReportOffers(
  db: ReturnType<typeof pgDb>,
  storage: StoragePort,
  count: number
): Promise<string[]> {
  const source = await makeSource(db, { publicVisibility: 'public' })
  const campaign = await makeCompleteCampaign(db, storage, {
    storeSourceId: source.storeSourceId,
    pages: 1,
    tilesPerPage: count,
  })
  const offerIds: string[] = []
  for (const tileId of campaign.tileIds) {
    const offerId = newId()
    await insertOffer(db.app, { id: offerId, sourceTileId: tileId })
    offerIds.push(offerId)
  }
  return offerIds
}

describe('public cache header helpers', () => {
  test('computePublicCacheControl clamps TTL to [0, 60] and emits must-revalidate at WIB boundary', () => {
    const midnight = '2026-12-01T17:00:00.000Z'
    expect(computePublicCacheControl(midnight, Date.parse('2026-12-01T10:00:00.000Z'))).toBe(
      'public, max-age=60, s-maxage=60'
    )
    expect(computePublicCacheControl(midnight, Date.parse('2026-12-01T16:59:35.000Z'))).toBe(
      'public, max-age=25, s-maxage=25'
    )
    expect(computePublicCacheControl(midnight, Date.parse('2026-12-01T16:59:59.500Z'))).toBe(
      'public, max-age=0, s-maxage=0, must-revalidate'
    )
    expect(computePublicCacheControl(midnight, Date.parse('2026-12-01T17:00:05.000Z'))).toBe(
      'public, max-age=0, s-maxage=0, must-revalidate'
    )
  })

  test('etagMatches handles exact, weak, comma-separated, and wildcard headers', () => {
    const etag = 'W/"abcdef012345"'
    expect(etagMatches(undefined, etag)).toBe(false)
    expect(etagMatches('*', etag)).toBe(true)
    expect(etagMatches('W/"abcdef012345"', etag)).toBe(true)
    expect(etagMatches('"abcdef012345"', etag)).toBe(true)
    expect(etagMatches('W/"111", W/"abcdef012345", "222"', etag)).toBe(true)
    expect(etagMatches('W/"other"', etag)).toBe(false)
  })
})

describePg('the public read HTTP API (/api/v1/*)', () => {
  let fake: FakeS3
  let storage: StoragePort

  beforeAll(async () => {
    fake = await startFakeS3()
    const config: R2StorageConfig = {
      endpoint: fake.url,
      publicBucket: 'evidence-public-test',
      privateBucket: 'evidence-private-test',
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key',
    }
    storage = createR2Storage(createR2Client(config), config)
  })

  afterAll(() => {
    return fake.stop()
  })

  test('validation rejects impossible calendar dates (2026-02-30), bad UUIDs, out-of-range limits, and corrupt/mismatched cursors with 400 no-store', async () => {
    const db = pgDb()
    const app = makeApp(db)

    const badDate = await app.request('http://rumaq.test/api/v1/offers?asOf=2026-02-30')
    expect(badDate.status).toBe(400)
    expect(badDate.headers.get('cache-control')).toBe('no-store')
    const badDateBody = (await badDate.json()) as { error: string; issues: unknown[] }
    expect(badDateBody.error).toBe('bad_request')
    expect(badDateBody.issues.length).toBeGreaterThan(0)

    const badUuid = await app.request('http://rumaq.test/api/v1/products/not-a-uuid')
    expect(badUuid.status).toBe(400)
    expect(badUuid.headers.get('cache-control')).toBe('no-store')

    const badLimit = await app.request('http://rumaq.test/api/v1/offers?limit=51')
    expect(badLimit.status).toBe(400)
    expect(badLimit.headers.get('cache-control')).toBe('no-store')

    const corruptCursor = await app.request('http://rumaq.test/api/v1/offers?cursor=%%%')
    expect(corruptCursor.status).toBe(400)
    expect(corruptCursor.headers.get('cache-control')).toBe('no-store')
    expect(await corruptCursor.json()).toEqual({ error: 'invalid_cursor' })

    const wrongSortCursor = Buffer.from(
      JSON.stringify({ s: 'newest', k: '2026-12-01T00:00:00Z', id: newId() })
    ).toString('base64url')
    const mismatched = await app.request(
      `http://rumaq.test/api/v1/offers?sort=ending_soon&cursor=${wrongSortCursor}`
    )
    expect(mismatched.status).toBe(400)
    expect(mismatched.headers.get('cache-control')).toBe('no-store')
    expect(await mismatched.json()).toEqual({ error: 'invalid_cursor' })

    // A1: rollover/out-of-range cursor timestamps and > INT64_MAX price keys return 400 invalid_cursor
    for (const badTs of ['2026-02-30T00:00:00Z', '0000-01-01T00:00:00Z', '2026-12-01T25:00:00Z']) {
      const badOfferTsCursor = Buffer.from(
        JSON.stringify({ s: 'newest', k: badTs, id: newId() })
      ).toString('base64url')
      const resOffer = await app.request(
        `http://rumaq.test/api/v1/offers?sort=newest&cursor=${badOfferTsCursor}`
      )
      expect(resOffer.status).toBe(400)
      expect(resOffer.headers.get('cache-control')).toBe('no-store')
      expect(await resOffer.json()).toEqual({ error: 'invalid_cursor' })

      const badCampTsCursor = Buffer.from(
        JSON.stringify({ s: 'current', k: badTs, id: newId() })
      ).toString('base64url')
      const resCamp = await app.request(
        `http://rumaq.test/api/v1/campaigns?status=current&cursor=${badCampTsCursor}`
      )
      expect(resCamp.status).toBe(400)
      expect(resCamp.headers.get('cache-control')).toBe('no-store')
      expect(await resCamp.json()).toEqual({ error: 'invalid_cursor' })
    }

    const overflowBigintCursor = Buffer.from(
      JSON.stringify({ s: 'price_asc', k: '9223372036854775808', id: newId() })
    ).toString('base64url')
    const overflowRes = await app.request(
      `http://rumaq.test/api/v1/offers?sort=price_asc&cursor=${overflowBigintCursor}`
    )
    expect(overflowRes.status).toBe(400)
    expect(overflowRes.headers.get('cache-control')).toBe('no-store')
    expect(await overflowRes.json()).toEqual({ error: 'invalid_cursor' })
  })

  test('public API JSON responses and 304s never carry the legacy session hint cookie (#1150)', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const legacyCookie = `${SESSION_COOKIE}=legacy-session-token`

    const meta = await app.request('http://rumaq.test/api/v1/meta', {
      headers: { cookie: legacyCookie },
    })
    expect(meta.status).toBe(200)
    expect(meta.headers.get('cache-control')).toMatch(/^public,/)
    expect(meta.headers.getSetCookie()).toEqual([])
    const etag = meta.headers.get('etag')
    expect(etag).toBeTruthy()

    const notModified = await app.request('http://rumaq.test/api/v1/meta', {
      headers: { cookie: legacyCookie, 'if-none-match': etag as string },
    })
    expect(notModified.status).toBe(304)
    expect(notModified.headers.get('cache-control')).toMatch(/^public,/)
    expect(notModified.headers.getSetCookie()).toEqual([])

    const guest = await app.request('http://rumaq.test/api/v1/meta')
    expect(guest.status).toBe(200)
    expect(guest.headers.getSetCookie()).toEqual([])
  })

  test('/readyz returns 503 with Cache-Control: no-store when unavailable (A3)', async () => {
    const db = pgDb()
    const unavailableApp = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'readyz-test' }),
      ready: async () => ({
        ok: false,
        checks: {
          database: false,
          privileges: false,
          migrations: { artifactHead: null, databaseHead: null, ahead: false, behind: false },
        },
      }),
      sql: db.app,
      provider: stubProvider,
      redirectUri: 'https://rumaq.test/account/callback',
    })
    const res = await unavailableApp.request('http://rumaq.test/readyz')
    expect(res.status).toBe(503)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(((await res.json()) as { status: string }).status).toBe('unavailable')
  })

  test('meta, home, offers (grouped prices, validUntilInclusive, search, pagination), and evidence URLs work end-to-end', async () => {
    const db = pgDb()
    const appNoEvidenceBase = makeApp(db)
    const appWithEvidenceBase = makeApp(db, 'https://evidence.example.test/')

    // Empty database baseline
    const emptyMeta = await appNoEvidenceBase.request(
      'http://rumaq.test/api/v1/meta?asOf=2026-12-01'
    )
    expect(emptyMeta.status).toBe(200)
    const emptyMetaBody = (await emptyMeta.json()) as {
      enabledPublicStoreCount: number
      retailers: unknown[]
    }
    expect(emptyMetaBody.enabledPublicStoreCount).toBe(0)
    expect(emptyMetaBody.retailers).toEqual([])

    const src = await makeSource(db, { storeCode: 'superindo-jkt' })
    const disabledSrc = await makeSource(db, {
      storeCode: 'alfamart-disabled',
      runMode: 'disabled',
    })
    const hiddenSrc = await makeSource(db, {
      storeCode: 'hidden-store',
      publicVisibility: 'hidden',
    })
    expect(disabledSrc.storeSourceId).toBeDefined()
    expect(hiddenSrc.storeSourceId).toBeDefined()

    const milk = await makeProduct(db, {
      name: 'Susu UHT Full Cream',
      brand: 'Ultra',
      sizeLabel: '1L',
    })
    const oil = await makeProduct(db, {
      name: 'Minyak Goreng Pouch',
      brand: 'Bimoli',
      sizeLabel: '2L',
    })
    const rice = await makeProduct(db, {
      name: 'Beras Setra Ramos',
      brand: 'Topi Koki',
      sizeLabel: '5kg',
    })

    const offer1 = await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: milk.productId,
      campaignTitle: 'Promo Mingguan JSM',
      campaignValidDuring: { lower: '2026-12-01', upper: '2026-12-10' },
      validDuring: { lower: '2026-12-01', upper: '2026-12-06' },
      prices: [
        { basis: 'shelf', amount: 18500 },
        { basis: 'member', amount: 15900 },
      ],
      memberRequired: true,
      offerSeed: 101,
    })
    const offer2 = await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: oil.productId,
      campaignTitle: 'Promo Minyak',
      campaignValidDuring: { lower: '2026-12-01', upper: '2026-12-15' },
      validDuring: { lower: '2026-12-01', upper: '2026-12-08' },
      prices: [{ basis: 'shelf', amount: 34000 }],
      offerSeed: 102,
    })
    const offer3 = await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: rice.productId,
      campaignTitle: 'Promo Beras',
      campaignValidDuring: { lower: '2026-12-01', upper: '2026-12-20' },
      validDuring: { lower: '2026-12-01', upper: '2026-12-12' },
      prices: [{ basis: 'shelf', amount: 69000 }],
      offerSeed: 103,
    })

    // /api/v1/meta excludes disabled and hidden sources
    const metaRes = await appWithEvidenceBase.request(
      'http://rumaq.test/api/v1/meta?asOf=2026-12-03'
    )
    expect(metaRes.status).toBe(200)
    const metaBody = (await metaRes.json()) as {
      enabledPublicStoreCount: number
      retailers: Array<{ storeSources: Array<{ id: string; lastCheckedAt: string | null }> }>
    }
    expect(metaBody.enabledPublicStoreCount).toBe(1)
    expect(metaBody.retailers).toHaveLength(1)
    expect(metaBody.retailers[0]?.storeSources[0]?.id).toBe(src.storeSourceId)
    expect(metaBody.retailers[0]?.storeSources[0]?.lastCheckedAt).not.toBeNull()

    // /api/v1/home
    const homeRes = await appWithEvidenceBase.request(
      `http://rumaq.test/api/v1/home?regionId=${src.regionId}&asOf=2026-12-03`
    )
    expect(homeRes.status).toBe(200)
    const homeBody = (await homeRes.json()) as {
      scope: { verifiedOfferCount: number; productCount: number; regionName: string | null }
      endingSoon: Array<{ offerId: string; validUntilInclusive: string }>
      campaigns: Array<{ title: string }>
    }
    expect(homeBody.scope.verifiedOfferCount).toBe(3)
    // Three offers over three distinct products (milk, oil, rice).
    expect(homeBody.scope.productCount).toBe(3)
    expect(homeBody.scope.regionName).toBe('Fixture Region')
    expect(homeBody.endingSoon[0]?.offerId).toBe(offer1.offerId)
    expect(homeBody.endingSoon[0]?.validUntilInclusive).toBe('2026-12-05')

    // /api/v1/offers pagination on distinct offers (offer1 has 2 prices, still counts as 1 offer!)
    const page1Res = await appWithEvidenceBase.request(
      `http://rumaq.test/api/v1/offers?regionId=${src.regionId}&asOf=2026-12-03&limit=2&sort=ending_soon`
    )
    expect(page1Res.status).toBe(200)
    expect(page1Res.headers.get('vary')).toBe('Accept-Encoding')
    const etag1 = page1Res.headers.get('etag')
    expect(etag1).toMatch(/^W\/"[0-9a-f]{24}"$/)
    const page1 = (await page1Res.json()) as {
      items: Array<{
        offerId: string
        validUntil: string
        validUntilInclusive: string
        prices: Array<{ basis: string; amount: string }>
        evidence: Array<{ url: string | null; tileUrl: string | null }>
      }>
      pageInfo: { hasMore: boolean; nextCursor: string | null; limit: number }
      meta: { totalVerifiedInScope: number }
    }
    expect(page1.meta.totalVerifiedInScope).toBe(3)
    expect(page1.items).toHaveLength(2)
    expect(page1.items[0]?.offerId).toBe(offer1.offerId)
    expect(page1.items[0]?.prices).toEqual([
      { basis: 'member', amount: '15900' },
      { basis: 'shelf', amount: '18500' },
    ])
    expect(page1.items[0]?.validUntil).toBe('2026-12-06')
    expect(page1.items[0]?.validUntilInclusive).toBe('2026-12-05')
    expect(page1.items[0]?.evidence[0]?.url).toStartWith('https://evidence.example.test/public/')
    expect(page1.items[0]?.evidence[0]?.tileUrl).toBeNull()
    expect(page1.pageInfo.hasMore).toBe(true)
    expect(page1.pageInfo.nextCursor).not.toBeNull()

    const page2Res = await appWithEvidenceBase.request(
      `http://rumaq.test/api/v1/offers?regionId=${src.regionId}&asOf=2026-12-03&limit=2&sort=ending_soon&cursor=${page1.pageInfo.nextCursor}`
    )
    expect(page2Res.status).toBe(200)
    const page2 = (await page2Res.json()) as {
      items: Array<{ offerId: string }>
      pageInfo: { hasMore: boolean; nextCursor: string | null }
    }
    expect(page2.items).toHaveLength(1)
    expect(page2.items[0]?.offerId).toBe(offer3.offerId)
    expect(page2.pageInfo.hasMore).toBe(false)
    expect(page2.pageInfo.nextCursor).toBeNull()
    expect(offer2.offerId).toBe(page1.items[1]?.offerId)

    // Without RUMAQ_PUBLIC_EVIDENCE_BASE_URL, evidence[].url is null
    const noBaseRes = await appNoEvidenceBase.request(
      `http://rumaq.test/api/v1/offers?productId=${milk.productId}&asOf=2026-12-03`
    )
    const noBaseBody = (await noBaseRes.json()) as {
      items: Array<{
        evidence: Array<{ sha256Hex: string; url: string | null; tileUrl: string | null }>
      }>
    }
    expect(noBaseBody.items[0]?.evidence[0]?.sha256Hex).toMatch(/^[0-9a-f]{64}$/)
    expect(noBaseBody.items[0]?.evidence[0]?.url).toBeNull()
    expect(noBaseBody.items[0]?.evidence[0]?.tileUrl).toBeNull()

    // Search q + memberOnly + price_desc sort
    const searchRes = await appWithEvidenceBase.request(
      `http://rumaq.test/api/v1/offers?q=ultra+1l&memberOnly=true&asOf=2026-12-03`
    )
    const searchBody = (await searchRes.json()) as { items: Array<{ offerId: string }> }
    expect(searchBody.items.map((i) => i.offerId)).toEqual([offer1.offerId])

    const priceDescRes = await appWithEvidenceBase.request(
      `http://rumaq.test/api/v1/offers?storeSourceId=${src.storeSourceId}&sort=price_desc&asOf=2026-12-03`
    )
    const priceDescBody = (await priceDescRes.json()) as { items: Array<{ offerId: string }> }
    expect(priceDescBody.items.map((i) => i.offerId)).toEqual([
      offer3.offerId,
      offer2.offerId,
      offer1.offerId,
    ])

    // If-None-Match 304 + unknown query params do not fragment ETag
    const sameWithExtraQuery = await appWithEvidenceBase.request(
      `http://rumaq.test/api/v1/offers?regionId=${src.regionId}&asOf=2026-12-03&limit=2&sort=ending_soon&utm_source=test`,
      { headers: { 'if-none-match': etag1 as string } }
    )
    expect(sameWithExtraQuery.status).toBe(304)
    expect(sameWithExtraQuery.headers.get('etag')).toBe(etag1)
    expect(sameWithExtraQuery.headers.get('vary')).toBe('Accept-Encoding')

    // Emergency kill switch flips visibility immediately and rotates ETag
    const storeState = await getStoreSource(db.app, src.storeSourceId)
    await setSourceVisibility(db.app, {
      storeSourceId: src.storeSourceId,
      to: 'hidden',
      expectedVersion: storeState?.version ?? 1,
      actor: syntheticActor('000000000091'),
    })
    const afterKillRes = await appWithEvidenceBase.request(
      `http://rumaq.test/api/v1/offers?regionId=${src.regionId}&asOf=2026-12-03&limit=2&sort=ending_soon`,
      { headers: { 'if-none-match': etag1 as string } }
    )
    expect(afterKillRes.status).toBe(200)
    expect(afterKillRes.headers.get('etag')).not.toBe(etag1)
    const afterKillBody = (await afterKillRes.json()) as { items: unknown[] }
    expect(afterKillBody.items).toEqual([])
  })

  test('campaigns/:id and products/:id enforce 404 vs 200 current/upcoming/ended/expired/withdrawn and overlapping campaigns', async () => {
    const db = pgDb()
    const app = makeApp(db, 'https://evidence.example.test')

    const src = await makeSource(db)
    const prod = await makeProduct(db, { name: 'Kopi Kapal Api', brand: 'Kapal Api' })

    // 1. Unpublished (accepted-only) product -> 404
    const unpublishedCamp = await makeCompleteCampaign(db, storage, {
      storeSourceId: src.storeSourceId,
      title: 'Unpublished Campaign',
      validDuring: { lower: '2026-12-01', upper: '2026-12-10' },
    })
    await makeAcceptedOfferVersion(db, storage, {
      campaignFixture: unpublishedCamp,
      regionId: src.regionId,
      productId: prod.productId,
      offerSeed: 201,
    })
    const prod404 = await app.request(`http://rumaq.test/api/v1/products/${prod.productId}`)
    expect(prod404.status).toBe(404)
    expect(prod404.headers.get('cache-control')).toBe('no-store')

    // 2. Overlapping campaigns for the same product at the same store -> both returned!
    const offerA = await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: prod.productId,
      campaignTitle: 'Katalog Awal Bulan',
      campaignValidDuring: { lower: '2026-12-01', upper: '2026-12-10' },
      validDuring: { lower: '2026-12-01', upper: '2026-12-10' },
      offerSeed: 202,
    })
    const offerB = await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: prod.productId,
      campaignTitle: 'Katalog JSM',
      campaignValidDuring: { lower: '2026-12-04', upper: '2026-12-07' },
      validDuring: { lower: '2026-12-04', upper: '2026-12-07' },
      offerSeed: 203,
    })

    const prodCurrent = await app.request(
      `http://rumaq.test/api/v1/products/${prod.productId}?asOf=2026-12-05`
    )
    expect(prodCurrent.status).toBe(200)
    const prodCurrentBody = (await prodCurrent.json()) as {
      status: string
      currentOffers: Array<{ offerId: string }>
    }
    expect(prodCurrentBody.status).toBe('current')
    expect(new Set(prodCurrentBody.currentOffers.map((o) => o.offerId))).toEqual(
      new Set([offerA.offerId, offerB.offerId])
    )

    // 3. Past validity -> product status 'expired'; the campaign stays readable
    // as 'ended' and still lists the brochure's published offers (only
    // withdrawn/unpublished versions are hidden).
    const prodExpired = await app.request(
      `http://rumaq.test/api/v1/products/${prod.productId}?asOf=2026-12-25`
    )
    expect(prodExpired.status).toBe(200)
    const prodExpiredBody = (await prodExpired.json()) as {
      status: string
      currentOffers: unknown[]
      lastKnownValidUntilInclusive: string | null
    }
    expect(prodExpiredBody.status).toBe('expired')
    expect(prodExpiredBody.currentOffers).toEqual([])
    expect(prodExpiredBody.lastKnownValidUntilInclusive).toBe('2026-12-09')

    const campEnded = await app.request(
      `http://rumaq.test/api/v1/campaigns/${offerA.campaignId}?asOf=2026-12-25`
    )
    expect(campEnded.status).toBe(200)
    const campEndedBody = (await campEnded.json()) as {
      status: string
      offers: Array<{ offerId: string }>
      pageOfferCount: number
    }
    expect(campEndedBody.status).toBe('ended')
    expect(campEndedBody.offers.map((offer) => offer.offerId)).toEqual([offerA.offerId])
    expect(campEndedBody.pageOfferCount).toBe(1)

    // Upcoming campaign -> 200 status: 'upcoming', with its published offers
    // available for the brochure tab before the validity window opens.
    const campUpcoming = await app.request(
      `http://rumaq.test/api/v1/campaigns/${offerB.campaignId}?asOf=2026-12-01`
    )
    expect(campUpcoming.status).toBe(200)
    const campUpcomingBody = (await campUpcoming.json()) as {
      status: string
      offers: Array<{ offerId: string }>
      pageOfferCount: number
    }
    expect(campUpcomingBody.status).toBe('upcoming')
    expect(campUpcomingBody.offers.map((offer) => offer.offerId)).toEqual([offerB.offerId])
    expect(campUpcomingBody.pageOfferCount).toBe(1)

    // Campaign cards count every live published offer for non-current
    // campaigns (current cards keep their as-of validity count).
    const endedCards = await app.request(
      `http://rumaq.test/api/v1/campaigns?status=all&asOf=2026-12-25&regionId=${src.regionId}`
    )
    expect(endedCards.status).toBe(200)
    const endedCardsBody = (await endedCards.json()) as {
      items: Array<{ campaignId: string; status: string; verifiedOfferCount: number }>
    }
    const endedCardA = endedCardsBody.items.find(
      (campaign) => campaign.campaignId === offerA.campaignId
    )
    const endedCardB = endedCardsBody.items.find(
      (campaign) => campaign.campaignId === offerB.campaignId
    )
    expect(endedCardA).toMatchObject({ status: 'ended', verifiedOfferCount: 1 })
    expect(endedCardB).toMatchObject({ status: 'ended', verifiedOfferCount: 1 })

    const upcomingCards = await app.request(
      `http://rumaq.test/api/v1/campaigns?status=all&asOf=2026-12-01&regionId=${src.regionId}`
    )
    expect(upcomingCards.status).toBe(200)
    const upcomingCardsBody = (await upcomingCards.json()) as {
      items: Array<{ campaignId: string; status: string; verifiedOfferCount: number }>
    }
    expect(
      upcomingCardsBody.items.find((campaign) => campaign.campaignId === offerB.campaignId)
    ).toMatchObject({ status: 'upcoming', verifiedOfferCount: 1 })

    // 4. Withdraw both offers -> product status: 'withdrawn'; the campaigns'
    // product lists become permanently empty, so they leave the public
    // surface entirely (owner rule 2027-01-01: never list an empty brochure).
    const withdrawBatch = await makeApprovedBatch(db, {
      items: [
        { offerId: offerA.offerId, offerVersionId: null, action: 'withdraw' },
        { offerId: offerB.offerId, offerVersionId: null, action: 'withdraw' },
      ],
    })
    await commitPublicationBatch(db.app, {
      batchId: withdrawBatch.batchId,
      expectedManifestHashHex: withdrawBatch.manifestHashHex,
    })

    const prodWithdrawn = await app.request(
      `http://rumaq.test/api/v1/products/${prod.productId}?asOf=2026-12-05`
    )
    expect(prodWithdrawn.status).toBe(200)
    const prodWithdrawnBody = (await prodWithdrawn.json()) as {
      status: string
      currentOffers: unknown[]
      lastKnownValidUntilInclusive: string | null
    }
    expect(prodWithdrawnBody.status).toBe('withdrawn')
    expect(prodWithdrawnBody.currentOffers).toEqual([])
    expect(prodWithdrawnBody.lastKnownValidUntilInclusive).toBeNull()

    const campWithdrawn = await app.request(
      `http://rumaq.test/api/v1/campaigns/${offerA.campaignId}?asOf=2026-12-05`
    )
    expect(campWithdrawn.status).toBe(404)
    expect(campWithdrawn.headers.get('cache-control')).toBe('no-store')
    const withdrawnCards = await app.request(
      `http://rumaq.test/api/v1/campaigns?status=all&asOf=2026-12-05&regionId=${src.regionId}`
    )
    expect(withdrawnCards.status).toBe(200)
    const withdrawnCardsBody = (await withdrawnCards.json()) as {
      items: Array<{ campaignId: string }>
    }
    expect(
      withdrawnCardsBody.items.some((campaign) => campaign.campaignId === offerA.campaignId)
    ).toBe(false)

    // 5. Internal lookup helpers for P3-4 (resolvePublicOffersByIds, resolvePublicProductsByIds, countCurrentKeywordMatches)
    const activeSrc = await makeSource(db)
    const activeProd = await makeProduct(db, { name: 'Indomie Goreng', brand: 'Indofood' })
    const activeOffer = await makePublishedOffer(db, storage, {
      storeSourceId: activeSrc.storeSourceId,
      regionId: activeSrc.regionId,
      productId: activeProd.productId,
      validDuring: { lower: '2026-12-01', upper: '2026-12-10' },
      offerSeed: 204,
    })
    const missingId = newId()
    const offerMap = await resolvePublicOffersByIds(db.app, {
      offerIds: [activeOffer.offerId, offerA.offerId, missingId],
      asOf: '2026-12-05',
    })
    expect(offerMap.get(activeOffer.offerId)?.offerStatus).toBe('current')
    expect(offerMap.get(activeOffer.offerId)?.currentPrices).toEqual([
      { basis: 'shelf', amount: '15000' },
    ])
    expect(offerMap.get(offerA.offerId)?.offerStatus).toBe('withdrawn')
    expect(offerMap.get(offerA.offerId)?.currentPrices).toEqual([])
    expect(offerMap.get(missingId)?.offerStatus).toBe('hidden')

    const prodMap = await resolvePublicProductsByIds(db.app, {
      productIds: [activeProd.productId, prod.productId, missingId],
      asOf: '2026-12-05',
    })
    expect(prodMap.get(activeProd.productId)?.exists).toBe(true)
    expect(prodMap.get(activeProd.productId)?.currentOfferCount).toBe(1)
    expect(prodMap.get(prod.productId)?.status).toBe('withdrawn')
    expect(prodMap.get(missingId)?.exists).toBe(false)

    const kwMap = await countCurrentKeywordMatches(db.app, {
      keywords: ['indomie'],
      asOf: '2026-12-05',
    })
    expect(kwMap.get('indomie')?.matchCount).toBe(1)
    expect(kwMap.get('indomie')?.examples[0]?.offerId).toBe(activeOffer.offerId)

    // A2: upcoming-only and out-of-region direct links never misclassify as expired
    const upcomingProd = await makeProduct(db, { name: 'Sirup Marjan' })
    const upcomingOffer = await makePublishedOffer(db, storage, {
      storeSourceId: activeSrc.storeSourceId,
      regionId: activeSrc.regionId,
      productId: upcomingProd.productId,
      campaignValidDuring: { lower: '2026-12-10', upper: '2026-12-20' },
      validDuring: { lower: '2026-12-10', upper: '2026-12-20' },
      offerSeed: 205,
    })
    const upcoming404 = await app.request(
      `http://rumaq.test/api/v1/products/${upcomingProd.productId}?asOf=2026-12-05`
    )
    expect(upcoming404.status).toBe(404)
    expect(upcoming404.headers.get('cache-control')).toBe('no-store')
    // The upcoming campaign still exposes the product facts, but the product
    // detail reader has no upcoming status: upcoming campaign cards/panels
    // therefore must not link to /products/:id (PR #1350 A1 contract).
    const upcomingCampaign = await app.request(
      `http://rumaq.test/api/v1/campaigns/${upcomingOffer.campaignId}?asOf=2026-12-05`
    )
    expect(upcomingCampaign.status).toBe(200)
    const upcomingCampaignBody = (await upcomingCampaign.json()) as {
      status: string
      offers: Array<{ offerId: string }>
      pageOfferCount: number
    }
    expect(upcomingCampaignBody.status).toBe('upcoming')
    expect(upcomingCampaignBody.offers.map((offer) => offer.offerId)).toContain(
      upcomingOffer.offerId
    )
    expect(upcomingCampaignBody.pageOfferCount).toBe(1)

    const otherRegionId = newId()
    const outOfRegion404 = await app.request(
      `http://rumaq.test/api/v1/products/${activeProd.productId}?regionId=${otherRegionId}&asOf=2026-12-05`
    )
    expect(outOfRegion404.status).toBe(404)
    expect(outOfRegion404.headers.get('cache-control')).toBe('no-store')

    // Mixed expired + upcoming on the same product returns expired with the expired end date only
    const mixedProd = await makeProduct(db, { name: 'Teh Botol' })
    await makePublishedOffer(db, storage, {
      storeSourceId: activeSrc.storeSourceId,
      regionId: activeSrc.regionId,
      productId: mixedProd.productId,
      validDuring: { lower: '2026-11-01', upper: '2026-11-10' },
      offerSeed: 206,
    })
    await makePublishedOffer(db, storage, {
      storeSourceId: activeSrc.storeSourceId,
      regionId: activeSrc.regionId,
      productId: mixedProd.productId,
      validDuring: { lower: '2026-12-10', upper: '2026-12-20' },
      offerSeed: 207,
    })
    const mixedRes = await app.request(
      `http://rumaq.test/api/v1/products/${mixedProd.productId}?asOf=2026-12-05`
    )
    expect(mixedRes.status).toBe(200)
    const mixedBody = (await mixedRes.json()) as {
      status: string
      lastKnownValidUntilInclusive: string | null
    }
    expect(mixedBody.status).toBe('expired')
    expect(mixedBody.lastKnownValidUntilInclusive).toBe('2026-11-09')

    const upcomingOfferResolved = await resolvePublicOffersByIds(db.app, {
      offerIds: [upcomingOffer.offerId, activeOffer.offerId],
      retailerRegionId: activeSrc.regionId,
      asOf: '2026-12-05',
    })
    expect(upcomingOfferResolved.get(upcomingOffer.offerId)?.offerStatus).toBe('hidden')

    const outOfRegionOfferResolved = await resolvePublicOffersByIds(db.app, {
      offerIds: [activeOffer.offerId],
      retailerRegionId: otherRegionId,
      asOf: '2026-12-05',
    })
    expect(outOfRegionOfferResolved.get(activeOffer.offerId)?.offerStatus).toBe('hidden')

    const upcomingProdResolved = await resolvePublicProductsByIds(db.app, {
      productIds: [upcomingProd.productId],
      asOf: '2026-12-05',
    })
    expect(upcomingProdResolved.get(upcomingProd.productId)?.status).toBe('unknown')
  })

  test('projects product.image, evidence_bbox, and stored evidence tileUrl on public offers, products & null on coverEvidence', async () => {
    const db = pgDb()
    const app = makeApp(db, 'https://evidence.example.test')
    const src = await makeSource(db, { publicVisibility: 'public' })
    const actor = syntheticActor('000000000099')
    const prod = await makeProduct(db, {
      name: 'Bango Kecap Manis 520ml',
      brand: 'Bango',
      sizeLabel: '520 ml',
    })

    // Attach verified public product image via human decision
    const { taskId: imgTaskId } = await openReviewTask(db.app, {
      queue: 'product_image',
      subjectType: 'product',
      subjectId: prod.productId,
    })
    const imgResult = await setManualProductImage(db.app, storage, {
      productId: prod.productId,
      bytes: syntheticEvidenceBytes(701),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/bango-packshot.webp',
      attribution: 'Bango Packshot',
      imageKind: 'exact_packshot',
      width: 600,
      height: 600,
      actor,
      taskId: imgTaskId,
      expectedVersion: 1,
    })

    // Build complete campaign + tile with evidence_bbox + offer using page evidence
    const { campaignId, revisionId } = await registerCampaign(db.app, {
      storeSourceId: src.storeSourceId,
      sourceCampaignRef: 'bbox-image-test-2026-12',
      revisionManifest: { source: 'test', pages: 1, tiles: 1 },
      discoveredPages: 1,
      discoveredTiles: 1,
      title: 'Promo Akhir Tahun',
      validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
    })
    const { pageId, sha256Hex: pageSha } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(702),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/page-1',
      attribution: 'Retailer Flyer',
    })
    const tileId = newId()
    await insertSourceTile(db.app, {
      id: tileId,
      revisionId,
      pageId,
      tileNo: 1,
      disposition: 'accepted',
      evidenceBbox: [0.125, 0.25, 0.625, 0.75],
    })
    await completeCampaignRevision(db.app, {
      revisionId,
      expectedVersion: 1,
      actor,
    })

    const offerId = newId()
    await insertOffer(db.app, { id: offerId, sourceTileId: tileId })
    const offerVersionId = newId()
    await insertOfferVersion(db.app, {
      id: offerVersionId,
      offerId,
      offerSeq: 1,
      campaignRevisionId: revisionId,
      productId: prod.productId,
      validDuring: { lower: '2026-12-01', upper: '2026-12-15' },
    })
    await insertOfferVersionPrice(db.app, { offerVersionId, basis: 'shelf', amount: 22900 })
    await insertOfferVersionRegion(db.app, { offerVersionId, retailerRegionId: src.regionId })
    await insertOfferVersionEvidence(db.app, { offerVersionId, sha256: pageSha })
    await submitOfferVersionForReview(db.app, { offerVersionId, expectedVersion: 1 })
    await db.app.begin(async (tx) =>
      withTenant(tx, actor, (tx2) =>
        acceptOfferVersion(tx2, { offerVersionId, decidedBy: actor.userId })
      )
    )

    const { batchId, manifestHashHex } = await makeApprovedBatch(db, {
      items: [{ offerId, offerVersionId, action: 'publish' }],
    })
    await commitPublicationBatch(db.app, {
      batchId,
      expectedManifestHashHex: manifestHashHex,
    })

    // Bind a stored evidence tile to the source tile; the public read exposes
    // its content-addressed URL just like the page evidence URL.
    const tileAsset = await registerVerifiedAsset(db.app, storage, {
      bytes: syntheticEvidenceBytes(703),
      mimeType: 'image/jpeg',
      kind: 'evidence_tile',
      visibility: 'public',
      sourceUrl: 'https://example.test/page-1',
      attribution: 'Retailer Flyer',
    })
    expect(
      await bindSourceTileTileSha(db.app, {
        tileId,
        sha256Hex: tileAsset.sha256Hex,
      })
    ).toBe(true)

    const offersRes = await app.request(
      `http://rumaq.test/api/v1/offers?regionId=${src.regionId}&asOf=2026-12-05`
    )
    expect(offersRes.status).toBe(200)
    const offersText = await offersRes.clone().text()
    expect(offersText).not.toContain('/cdn-cgi/image/')
    const offersBody = JSON.parse(offersText) as {
      items: Array<{
        offerId: string
        product: {
          id: string
          image: {
            sha256Hex: string
            url: string | null
            mimeType: string
            attribution: string | null
            kind: string
          } | null
        }
        evidence: Array<{
          sha256Hex: string
          bbox: number[] | null
          url: string | null
          tileUrl: string | null
          pageNo: number | null
        }>
      }>
    }
    const item = offersBody.items.find((o) => o.offerId === offerId)
    expect(item).toBeDefined()
    expect(item?.product.image).toEqual({
      sha256Hex: imgResult.sha256Hex,
      url: `https://evidence.example.test/public/${imgResult.sha256Hex}`,
      mimeType: 'image/webp',
      attribution: 'Bango Packshot',
      kind: 'exact_packshot',
    })
    expect(item?.evidence).toHaveLength(1)
    expect(item?.evidence[0]?.sha256Hex).toBe(pageSha)
    expect(item?.evidence[0]?.bbox).toEqual([0.125, 0.25, 0.625, 0.75])
    expect(item?.evidence[0]?.url).toBe(`https://evidence.example.test/public/${pageSha}`)
    expect(item?.evidence[0]?.tileUrl).toBe(
      `https://evidence.example.test/public/${tileAsset.sha256Hex}`
    )
    expect(item?.evidence[0]?.pageNo).toBe(1)

    const prodRes = await app.request(
      `http://rumaq.test/api/v1/products/${prod.productId}?asOf=2026-12-05`
    )
    expect(prodRes.status).toBe(200)
    const prodBody = (await prodRes.json()) as {
      product: { image: { sha256Hex: string; kind: string } | null }
      currentOffers: Array<{ evidence: Array<{ pageNo: number | null }> }>
    }
    expect(prodBody.product.image?.sha256Hex).toBe(imgResult.sha256Hex)
    expect(prodBody.product.image?.kind).toBe('exact_packshot')
    expect(prodBody.currentOffers[0]?.evidence[0]?.pageNo).toBe(1)

    const campRes = await app.request(
      `http://rumaq.test/api/v1/campaigns/${campaignId}?asOf=2026-12-05`
    )
    expect(campRes.status).toBe(200)
    const campBody = (await campRes.json()) as {
      campaign: {
        coverEvidence: {
          bbox: number[] | null
          tileUrl: string | null
          pageNo: number | null
        } | null
      }
    }
    expect(campBody.campaign.coverEvidence?.bbox).toBeNull()
    expect(campBody.campaign.coverEvidence?.tileUrl).toBeNull()
    expect(campBody.campaign.coverEvidence?.pageNo).toBeNull()
  })

  test('stored tileUrl stays null when unbound or page-mismatched, and ETag rotates on tile bind, replace, and clear (#1020)', async () => {
    const db = pgDb()
    const app = makeApp(db, 'https://evidence.example.test')
    const src = await makeSource(db, { publicVisibility: 'public' })
    const actor = syntheticActor('000000000100')
    const prod = await makeProduct(db, { name: 'Tile Guard Product' })
    const { campaignId, revisionId } = await registerCampaign(db.app, {
      storeSourceId: src.storeSourceId,
      sourceCampaignRef: `tile-guard-${newId().slice(0, 8)}`,
      revisionManifest: { source: 'test', pages: 1, tiles: 2 },
      discoveredPages: 1,
      discoveredTiles: 2,
      title: 'Promo Tile Guard',
      validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
    })
    const { pageId, sha256Hex: pageSha } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(720),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/tile-guard-page',
      attribution: 'Retailer Flyer',
    })
    const matchedTileId = newId()
    const mismatchedTileId = newId()
    await insertSourceTile(db.app, {
      id: matchedTileId,
      revisionId,
      pageId,
      tileNo: 1,
      disposition: 'accepted',
      evidenceBbox: [0.125, 0.25, 0.625, 0.75],
    })
    await insertSourceTile(db.app, {
      id: mismatchedTileId,
      revisionId,
      pageId,
      tileNo: 2,
      disposition: 'accepted',
      evidenceBbox: [0.1, 0.1, 0.4, 0.4],
    })
    await completeCampaignRevision(db.app, { revisionId, expectedVersion: 1, actor })

    // A public offer evidence asset that is NOT the source tile's page asset.
    const otherEvidence = await registerVerifiedAsset(db.app, storage, {
      bytes: syntheticEvidenceBytes(721),
      mimeType: 'image/webp',
      kind: 'offer_version',
      visibility: 'public',
      sourceUrl: 'https://example.test/other-evidence',
      attribution: 'Other Flyer',
    })

    const publishOffer = async (offerId: string, tileId: string, evidenceSha: string) => {
      const offerVersionId = newId()
      await insertOffer(db.app, { id: offerId, sourceTileId: tileId })
      await insertOfferVersion(db.app, {
        id: offerVersionId,
        offerId,
        offerSeq: 1,
        campaignRevisionId: revisionId,
        productId: prod.productId,
        validDuring: { lower: '2026-12-01', upper: '2026-12-15' },
      })
      await insertOfferVersionPrice(db.app, { offerVersionId, basis: 'shelf', amount: 22900 })
      await insertOfferVersionRegion(db.app, { offerVersionId, retailerRegionId: src.regionId })
      await insertOfferVersionEvidence(db.app, { offerVersionId, sha256: evidenceSha })
      await submitOfferVersionForReview(db.app, { offerVersionId, expectedVersion: 1 })
      await db.app.begin(async (tx) =>
        withTenant(tx, actor, (tx2) =>
          acceptOfferVersion(tx2, { offerVersionId, decidedBy: actor.userId })
        )
      )
      return { offerId, offerVersionId }
    }

    const matched = await publishOffer(newId(), matchedTileId, pageSha)
    const mismatched = await publishOffer(newId(), mismatchedTileId, otherEvidence.sha256Hex)
    const { batchId, manifestHashHex } = await makeApprovedBatch(db, {
      items: [
        { offerId: matched.offerId, offerVersionId: matched.offerVersionId, action: 'publish' },
        {
          offerId: mismatched.offerId,
          offerVersionId: mismatched.offerVersionId,
          action: 'publish',
        },
      ],
    })
    await commitPublicationBatch(db.app, { batchId, expectedManifestHashHex: manifestHashHex })

    type OffersBody = {
      items: Array<{
        offerId: string
        evidence: Array<{
          sha256Hex: string
          bbox: number[] | null
          url: string | null
          tileUrl: string | null
          pageNo: number | null
        }>
      }>
    }
    const getOffers = async () => {
      const res = await app.request(
        `http://rumaq.test/api/v1/offers?regionId=${src.regionId}&asOf=2026-12-05`
      )
      expect(res.status).toBe(200)
      const etag = res.headers.get('etag')
      expect(etag).toMatch(/^W\/"[0-9a-f]{24}"$/)
      return { etag: etag as string, body: (await res.json()) as OffersBody }
    }
    const evidenceFor = (body: OffersBody, offerId: string, sha256Hex: string) =>
      body.items.find((o) => o.offerId === offerId)?.evidence.find((e) => e.sha256Hex === sha256Hex)

    // Unbound tiles: the matched offer exposes the bbox but no tileUrl; the
    // other offer's evidence asset is not the tile page asset, so both are null.
    const unbound = await getOffers()
    expect(evidenceFor(unbound.body, matched.offerId, pageSha)).toMatchObject({
      sha256Hex: pageSha,
      bbox: [0.125, 0.25, 0.625, 0.75],
      url: `https://evidence.example.test/public/${pageSha}`,
      tileUrl: null,
      pageNo: 1,
    })
    expect(evidenceFor(unbound.body, mismatched.offerId, otherEvidence.sha256Hex)).toMatchObject({
      bbox: null,
      tileUrl: null,
      pageNo: null,
    })

    // Bind both tiles: the matched offer's page evidence entry gets the stored
    // URL, while the mismatched evidence asset keeps a null bbox and tileUrl.
    const tileAsset = await registerVerifiedAsset(db.app, storage, {
      bytes: syntheticEvidenceBytes(722),
      mimeType: 'image/jpeg',
      kind: 'evidence_tile',
      visibility: 'public',
      sourceUrl: 'https://example.test/tile-guard-page',
      attribution: 'Retailer Flyer',
    })
    expect(
      await bindSourceTileTileSha(db.app, {
        tileId: matchedTileId,
        sha256Hex: tileAsset.sha256Hex,
      })
    ).toBe(true)
    expect(
      await bindSourceTileTileSha(db.app, {
        tileId: mismatchedTileId,
        sha256Hex: tileAsset.sha256Hex,
      })
    ).toBe(true)
    const bound = await getOffers()
    expect(bound.etag).not.toBe(unbound.etag)
    expect(evidenceFor(bound.body, matched.offerId, pageSha)).toMatchObject({
      bbox: [0.125, 0.25, 0.625, 0.75],
      tileUrl: `https://evidence.example.test/public/${tileAsset.sha256Hex}`,
    })
    expect(evidenceFor(bound.body, mismatched.offerId, otherEvidence.sha256Hex)).toMatchObject({
      bbox: null,
      tileUrl: null,
    })

    // Replace the bound crop: new stored URL and a rotated ETag.
    const replacementAsset = await registerVerifiedAsset(db.app, storage, {
      bytes: syntheticEvidenceBytes(723),
      mimeType: 'image/jpeg',
      kind: 'evidence_tile',
      visibility: 'public',
      sourceUrl: 'https://example.test/tile-guard-page',
      attribution: 'Retailer Flyer',
    })
    expect(
      await bindSourceTileTileSha(db.app, {
        tileId: matchedTileId,
        sha256Hex: replacementAsset.sha256Hex,
      })
    ).toBe(true)
    const replaced = await getOffers()
    expect(replaced.etag).not.toBe(bound.etag)
    expect(evidenceFor(replaced.body, matched.offerId, pageSha)).toMatchObject({
      tileUrl: `https://evidence.example.test/public/${replacementAsset.sha256Hex}`,
    })

    // Clearing the bound crop returns the evidence entry to null and rotates the ETag.
    await db.app`
      update app.source_tiles set tile_sha256 = null where id = ${matchedTileId}::uuid`
    const cleared = await getOffers()
    expect(cleared.etag).not.toBe(replaced.etag)
    expect(evidenceFor(cleared.body, matched.offerId, pageSha)).toMatchObject({
      bbox: [0.125, 0.25, 0.625, 0.75],
      tileUrl: null,
    })
    expect(
      evidenceFor(cleared.body, mismatched.offerId, otherEvidence.sha256Hex)?.tileUrl
    ).toBeNull()

    // Cover evidence on campaign detail remains tileUrl null.
    const campRes = await app.request(
      `http://rumaq.test/api/v1/campaigns/${campaignId}?asOf=2026-12-05`
    )
    expect(campRes.status).toBe(200)
    const campBody = (await campRes.json()) as {
      campaign: {
        coverEvidence: {
          bbox: number[] | null
          tileUrl: string | null
          pageNo: number | null
        } | null
      }
    }
    expect(campBody.campaign.coverEvidence?.bbox).toBeNull()
    expect(campBody.campaign.coverEvidence?.tileUrl).toBeNull()
    expect(campBody.campaign.coverEvidence?.pageNo).toBeNull()
  })

  test('POST /api/v1/offers/:offerId/report validates input, hashes the trusted client key, stores the report, and exposes pwpMinSpendIdr', async () => {
    const db = pgDb()
    const app = makeApp(db, 'https://evidence.example.test')
    const src = await makeSource(db, { publicVisibility: 'public' })
    const actor = syntheticActor('000000000077')
    const prod = await makeProduct(db, { name: 'PWP Minyak 2L', brand: 'Tropical' })

    const { revisionId } = await registerCampaign(db.app, {
      storeSourceId: src.storeSourceId,
      sourceCampaignRef: `pwp-report-${newId()}`,
      revisionManifest: { source: 'test', pages: 1, tiles: 1 },
      discoveredPages: 1,
      discoveredTiles: 1,
      title: 'Promo PWP',
      validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
    })
    const { pageId, sha256Hex: pageSha } = await capturePage(db.app, storage, {
      revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(811),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/pwp-page',
      attribution: 'Flyer',
    })
    const tileId = newId()
    await insertSourceTile(db.app, {
      id: tileId,
      revisionId,
      pageId,
      tileNo: 1,
      disposition: 'accepted',
    })
    await completeCampaignRevision(db.app, { revisionId, expectedVersion: 1, actor })
    const offerId = newId()
    await insertOffer(db.app, { id: offerId, sourceTileId: tileId })
    const offerVersionId = newId()
    await insertOfferVersion(db.app, {
      id: offerVersionId,
      offerId,
      offerSeq: 1,
      campaignRevisionId: revisionId,
      productId: prod.productId,
      validDuring: { lower: '2026-12-01', upper: '2026-12-20' },
      pwpMinSpendIdr: 120000,
    })
    await insertOfferVersionPrice(db.app, { offerVersionId, basis: 'shelf', amount: 25000 })
    await insertOfferVersionRegion(db.app, { offerVersionId, retailerRegionId: src.regionId })
    await insertOfferVersionEvidence(db.app, { offerVersionId, sha256: pageSha })
    await submitOfferVersionForReview(db.app, { offerVersionId, expectedVersion: 1 })
    await db.app.begin((tx) =>
      withTenant(tx, actor, (tx2) =>
        acceptOfferVersion(tx2, { offerVersionId, decidedBy: actor.userId })
      )
    )
    const { batchId, manifestHashHex } = await makeApprovedBatch(db, {
      items: [{ offerId, offerVersionId, action: 'publish' }],
    })
    await commitPublicationBatch(db.app, { batchId, expectedManifestHashHex: manifestHashHex })

    // Verify pwpMinSpendIdr is exposed on public offers
    const offersRes = await app.request(
      `http://rumaq.test/api/v1/offers?regionId=${src.regionId}&asOf=2026-12-05`
    )
    expect(offersRes.status).toBe(200)
    const offersBody = (await offersRes.json()) as {
      items: Array<{ offerId: string; pwpMinSpendIdr: number | null }>
    }
    expect(offersBody.items.find((o) => o.offerId === offerId)?.pwpMinSpendIdr).toBe(120000)

    // Unknown offer -> 404 (proxied request with a trusted x-real-ip)
    const notFoundRes = await reportRequest(app, newId(), {
      headers: { 'x-real-ip': '198.51.100.1' },
    })
    expect(notFoundRes.status).toBe(404)
    expect(notFoundRes.headers.get('cache-control')).toBe('no-store')

    // Invalid reason -> 400
    const badRes = await reportRequest(app, offerId, {
      headers: { 'x-real-ip': '198.51.100.1' },
      body: { reason: 'invalid_reason' },
    })
    expect(badRes.status).toBe(400)

    // Valid report -> 201 and SHA-256 hash of the trusted x-real-ip persisted
    // (forged cf-connecting-ip and x-forwarded-for are ignored).
    const okRes = await reportRequest(app, offerId, {
      headers: {
        'x-real-ip': '203.0.113.42',
        'cf-connecting-ip': '198.51.100.200',
        'x-forwarded-for': '203.0.114.200',
      },
      body: { reason: 'wrong_price', notes: 'Printed price is 24.500' },
    })
    expect(okRes.status).toBe(201)
    const reportBody = (await okRes.json()) as { reportId: string; status: string }
    expect(reportBody.status).toBe('open')

    const rows = await db.readonly`
      select reason, notes, reporter_ip_hash, status
      from app.offer_issue_reports
      where id = ${reportBody.reportId}::uuid`
    expect(rows[0]?.reason).toBe('wrong_price')
    expect(rows[0]?.notes).toBe('Printed price is 24.500')
    expect(rows[0]?.status).toBe('open')
    const ipHash = rows[0]?.reporter_ip_hash
    expect(ipHash).toBe(sha256Hex('203.0.113.42'))
    expect(typeof ipHash).toBe('string')
    if (typeof ipHash === 'string') {
      expect(ipHash).toHaveLength(64)
      expect(ipHash).not.toContain('203.0.113.42')
    }

    // Unknown offerVersionId -> 400 (instead of FK 23503 500)
    const unknownVerRes = await reportRequest(app, offerId, {
      headers: { 'x-real-ip': '198.51.100.10' },
      body: { reason: 'wrong_price', offerVersionId: newId() },
    })
    expect(unknownVerRes.status).toBe(400)

    // Mismatched offerVersionId belonging to a different offer -> 400
    const otherOfferId = newId()
    const otherOfferVersionId = newId()
    await db.app`
      insert into app.offers (id, source_tile_id, source_line)
      values (${otherOfferId}::uuid, ${tileId}::uuid, 2)`
    await insertOfferVersion(db.app, {
      id: otherOfferVersionId,
      offerId: otherOfferId,
      offerSeq: 1,
      campaignRevisionId: revisionId,
      productId: prod.productId,
      validDuring: { lower: '2026-12-01', upper: '2026-12-15' },
    })
    const mismatchVerRes = await reportRequest(app, offerId, {
      headers: { 'x-real-ip': '198.51.100.11' },
      body: { reason: 'wrong_price', offerVersionId: otherOfferVersionId },
    })
    expect(mismatchVerRes.status).toBe(400)

    // Valid offerVersionId belonging to offerId -> 201
    const matchVerRes = await reportRequest(app, offerId, {
      headers: { 'x-real-ip': '198.51.100.12' },
      body: { reason: 'wrong_name', offerVersionId },
    })
    expect(matchVerRes.status).toBe(201)

    // Duplicate open report for same (offerId, reason, clientKey) within 1h -> 429
    const dupRes = await reportRequest(app, offerId, {
      headers: { 'x-real-ip': '203.0.113.42' },
      body: { reason: 'wrong_price', notes: 'Duplicate submission' },
    })
    expectRateLimited(dupRes, 3600)
    expect(await dupRes.json()).toMatchObject({ error: 'too_many_requests' })

    // Rate limit: max 10 reports per client key in 10 minutes -> 11th returns 429
    const noisyIp = '198.51.100.99'
    const reasons = [
      'wrong_price',
      'wrong_name',
      'wrong_image',
      'wrong_category',
      'expired_or_unavailable',
      'wrong_condition',
      'other',
    ] as const
    for (let i = 0; i < 10; i++) {
      const targetOffer = i < reasons.length ? offerId : otherOfferId
      const reason = reasons[i % reasons.length]!
      const res = await reportRequest(app, targetOffer, {
        headers: { 'x-real-ip': noisyIp },
        body: { reason },
      })
      expect(res.status).toBe(201)
    }
    const throttledRes = await reportRequest(app, otherOfferId, {
      headers: { 'x-real-ip': noisyIp },
      body: { reason: 'wrong_condition' },
    })
    expectRateLimited(throttledRes, 600)
    expect(await throttledRes.json()).toMatchObject({ error: 'too_many_requests' })
  })

  test('proxied reports without a valid x-real-ip are refused 400 with no row, no limiter 429, and one error log per minute', async () => {
    const lines: string[] = []
    const db = pgDb()
    const app = buildWebApiApp({
      log: createLogger({
        level: 'error',
        service: 'public-api-test',
        write: (line) => lines.push(line),
      }),
      ready: readyOk,
      sql: db.app,
      provider: stubProvider,
      redirectUri: 'https://rumaq.test/account/callback',
    })
    const [offerId] = await seedReportOffers(db, storage, 1)
    const before = await countOfferIssueReports(db)

    // 12 requests exceeds the report pre-filter's 10/10s; every one stays 400
    // because an unresolved key is rejected before the limiter.
    for (let i = 0; i < 12; i += 1) {
      const missing = await reportRequest(app, offerId!, {
        headers: {
          'x-forwarded-for': `203.0.113.${i + 1}`,
          'cf-connecting-ip': `198.51.100.${i + 1}`,
        },
        peerIp: '127.0.0.1',
      })
      expect(missing.status).toBe(400)
      expect(missing.headers.get('cache-control')).toBe('no-store')
      if (i === 0) {
        expect(await missing.json()).toEqual({
          error: 'bad_request',
          message: 'client address could not be determined',
        })
      }
    }

    const malformed = await reportRequest(app, offerId!, {
      headers: { 'x-real-ip': 'not-an-ip', 'cf-connecting-ip': '198.51.100.200' },
      peerIp: '127.0.0.1',
    })
    expect(malformed.status).toBe(400)
    expect(malformed.headers.get('cache-control')).toBe('no-store')
    expect(await countOfferIssueReports(db)).toBe(before)

    const errorLines = lines
      .map((line) => JSON.parse(line) as { level?: string; msg?: string })
      .filter((line) => line.msg === 'client address unresolved')
    expect(errorLines).toHaveLength(1)
    expect(errorLines[0]?.level).toBe('error')
    const joined = lines.join('\n')
    expect(joined).not.toContain('203.0.113.')
    expect(joined).not.toContain('198.51.100.')
    expect(joined).not.toContain('not-an-ip')
  })

  test('rotating cf-connecting-ip and x-forwarded-for does not change the trusted x-real-ip key', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const [firstOffer, secondOffer] = await seedReportOffers(db, storage, 2)
    const reasons = [
      'wrong_price',
      'wrong_name',
      'wrong_image',
      'wrong_category',
      'expired_or_unavailable',
      'wrong_condition',
      'other',
    ] as const
    const pairs: Array<{ offerId: string; reason: string }> = []
    for (const reason of reasons) pairs.push({ offerId: firstOffer!, reason })
    for (const reason of reasons.slice(0, 4)) pairs.push({ offerId: secondOffer!, reason })
    expect(pairs).toHaveLength(11)

    for (let i = 0; i < 10; i += 1) {
      const pair = pairs[i]!
      const res = await reportRequest(app, pair.offerId, {
        headers: {
          'x-real-ip': '203.0.113.60',
          'cf-connecting-ip': `198.51.100.${i + 1}`,
          'x-forwarded-for': `203.0.114.${i + 1}`,
        },
        body: { reason: pair.reason },
      })
      expect(res.status).toBe(201)
    }

    const eleventh = pairs[10]!
    const blocked = await reportRequest(app, eleventh.offerId, {
      headers: {
        'x-real-ip': '203.0.113.60',
        'cf-connecting-ip': '198.51.100.250',
        'x-forwarded-for': '203.0.114.250',
      },
      body: { reason: eleventh.reason },
    })
    expectRateLimited(blocked, 600)
    expect(await blocked.json()).toMatchObject({ error: 'too_many_requests' })

    const hash = sha256Hex('203.0.113.60')
    expect(await countOfferIssueReports(db, { reporterIpHash: hash })).toBe(10)
  })

  test('20 concurrent identical reports produce one 201 and nineteen 429s with Retry-After', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const [offerId] = await seedReportOffers(db, storage, 1)
    const responses = await Promise.all(
      Array.from({ length: 20 }, () =>
        reportRequest(app, offerId!, {
          headers: { 'x-real-ip': '203.0.113.70' },
          body: { reason: 'wrong_price' },
        })
      )
    )
    expect(responses.filter((r) => r.status === 201)).toHaveLength(1)
    const limited = responses.filter((r) => r.status === 429)
    expect(limited).toHaveLength(19)
    for (const response of limited) expectRateLimited(response, 3600)
    const hash = sha256Hex('203.0.113.70')
    expect(await countOfferIssueReports(db, { reporterIpHash: hash })).toBe(1)
  })

  test('25 concurrent distinct-offer reports from one key produce 10 inserts and 15 429s', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const offerIds = await seedReportOffers(db, storage, 25)
    const responses = await Promise.all(
      offerIds.map((offerId) =>
        reportRequest(app, offerId, {
          headers: { 'x-real-ip': '203.0.113.80' },
          body: { reason: 'other' },
        })
      )
    )
    expect(responses.filter((r) => r.status === 201)).toHaveLength(10)
    const limited = responses.filter((r) => r.status === 429)
    expect(limited).toHaveLength(15)
    for (const response of limited) expectRateLimited(response, 3600)
    const hash = sha256Hex('203.0.113.80')
    expect(await countOfferIssueReports(db, { reporterIpHash: hash })).toBe(10)
  })

  test('the report pre-filter sheds a 30-request same-key flood with at most 10 service rows', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const offerIds = await seedReportOffers(db, storage, 30)
    const responses = await Promise.all(
      offerIds.map((offerId) =>
        reportRequest(app, offerId, {
          headers: { 'x-real-ip': '203.0.113.90' },
          body: { reason: 'wrong_name' },
        })
      )
    )
    expect(responses.filter((r) => r.status === 201)).toHaveLength(10)
    const limited = responses.filter((r) => r.status === 429)
    expect(limited).toHaveLength(20)
    for (const response of limited) expectRateLimited(response, 3600)
    const hash = sha256Hex('203.0.113.90')
    const rows = await countOfferIssueReports(db, { reporterIpHash: hash })
    expect(rows).toBeLessThanOrEqual(10)
    expect(rows).toBe(10)
  })

  test('POST /api/v1/offers/:offerId/report maps malformed/empty JSON to 400 bad_request with no error log, while valid and schema-invalid payloads keep their behavior', async () => {
    const lines: string[] = []
    const db = pgDb()
    const app = buildWebApiApp({
      log: createLogger({
        level: 'error',
        service: 'public-api-test',
        write: (line) => lines.push(line),
      }),
      ready: readyOk,
      sql: db.app,
      provider: stubProvider,
      redirectUri: 'https://rumaq.test/account/callback',
    })
    const offerId = newId()

    for (const body of ['{"reason":', '']) {
      const res = await app.request(`http://rumaq.test/api/v1/offers/${offerId}/report`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://rumaq.test' },
        body,
      })
      expect(res.status).toBe(400)
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(await res.json()).toEqual({
        error: 'bad_request',
        issues: [{ path: '', message: 'Malformed JSON in request body' }],
      })
    }
    expect(lines).toEqual([])

    // Schema-invalid JSON still reaches the validation hook with issues.
    const badReason = await app.request(`http://rumaq.test/api/v1/offers/${offerId}/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://rumaq.test' },
      body: JSON.stringify({ reason: 'invalid_reason' }),
    })
    expect(badReason.status).toBe(400)
    expect(badReason.headers.get('cache-control')).toBe('no-store')
    const badReasonBody = (await badReason.json()) as { error: string; issues: unknown[] }
    expect(badReasonBody.error).toBe('bad_request')
    expect(badReasonBody.issues.length).toBeGreaterThan(0)

    // A valid body still passes validation and reaches the handler (unknown offer -> 404).
    const validBody = await app.request(`http://rumaq.test/api/v1/offers/${newId()}/report`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://rumaq.test' },
      body: JSON.stringify({ reason: 'wrong_price' }),
    })
    expect(validBody.status).toBe(404)
    expect(lines).toEqual([])
  })

  test('GET /api/v1/campaigns/:id/pages/:pageNo/offers returns ALL live offers on each page with bbox (no 20-item cap), supports regionId filter, caching, and 404s', async () => {
    const db = pgDb()
    const app = makeApp(db, 'https://evidence.rumaq.test')
    const source = await makeSource(db, { publicVisibility: 'public' })
    const secondRegionId = newId()
    await db.app`
      insert into app.retailer_regions (id, retailer_id, code, name)
      values (${secondRegionId}::uuid, ${source.retailerId}::uuid, ${'reg2-' + newId().slice(0, 6)}, 'Region 2')`

    const totalP1 = 22
    const totalP2 = 2
    const campaign = await registerCampaign(db.app, {
      storeSourceId: source.storeSourceId,
      sourceCampaignRef: `page-offers-${newId().slice(0, 8)}`,
      revisionManifest: { pages: 2, tiles: totalP1 + totalP2 },
      discoveredPages: 2,
      discoveredTiles: totalP1 + totalP2,
      title: 'Katalog Interaktif 2 Halaman',
      validDuring: { lower: '2026-12-01', upper: '2027-01-01' },
    })

    const page1 = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 1,
      bytes: syntheticEvidenceBytes(7101),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/page-1',
      attribution: 'Flyer p1',
    })
    const page2 = await capturePage(db.app, storage, {
      revisionId: campaign.revisionId,
      pageNo: 2,
      bytes: syntheticEvidenceBytes(7102),
      mimeType: 'image/webp',
      sourceUrl: 'https://example.test/page-2',
      attribution: 'Flyer p2',
    })

    const actor = syntheticActor('a1')
    const manifest: Array<{ offerId: string; offerVersionId: string; action: 'publish' }> = []
    const p1TileIds: string[] = []
    const p2TileIds: string[] = []

    const seedTileOffer = async (
      page: { pageId: string; sha256Hex: string },
      tileNo: number,
      bbox: [number, number, number, number],
      regionIds: string[]
    ) => {
      const tileId = newId()
      await insertSourceTile(db.app, {
        id: tileId,
        revisionId: campaign.revisionId,
        pageId: page.pageId,
        tileNo,
      })
      await db.app`
        update app.source_tiles
        set disposition = 'accepted'::app.disposition,
            evidence_bbox = ${bbox}::real[]
        where id = ${tileId}::uuid`

      const product = await makeProduct(db, {
        name: `Produk Tile ${page.pageId.slice(0, 4)}-${tileNo}`,
        brand: 'RumaQTest',
      })
      const offerId = newId()
      const offerVersionId = newId()
      await db.app.begin((tx) =>
        withTenant(tx, actor, async (tx2) => {
          await insertOffer(tx2, { id: offerId, sourceTileId: tileId, sourceLine: 1 })
          await insertOfferVersion(tx2, {
            id: offerVersionId,
            offerId,
            offerSeq: 1,
            campaignRevisionId: campaign.revisionId,
            productId: product.productId,
            validDuring: { lower: '2026-12-01', upper: '2027-01-01' },
          })
          await insertOfferVersionPrice(tx2, {
            offerVersionId,
            basis: 'shelf',
            amount: 10000 + tileNo * 500,
          })
          for (const rId of regionIds) {
            await insertOfferVersionRegion(tx2, { offerVersionId, retailerRegionId: rId })
          }
          await insertOfferVersionEvidence(tx2, { offerVersionId, sha256: page.sha256Hex })
          await submitOfferVersionForReview(tx2, { offerVersionId, expectedVersion: 1 })
          await acceptOfferVersion(tx2, { offerVersionId, decidedBy: actor.userId })
        })
      )
      manifest.push({ offerId, offerVersionId, action: 'publish' })
      return { tileId, productId: product.productId }
    }

    for (let i = 1; i <= totalP1; i++) {
      const x1 = ((i - 1) % 5) * 0.18
      const y1 = Math.floor((i - 1) / 5) * 0.18
      const regionIds = i <= 3 ? [source.regionId, secondRegionId] : [source.regionId]
      const seeded = await seedTileOffer(page1, i, [x1, y1, x1 + 0.15, y1 + 0.15], regionIds)
      p1TileIds.push(seeded.tileId)
    }
    const page2ProductIds: string[] = []
    for (let i = 1; i <= totalP2; i++) {
      const seeded = await seedTileOffer(
        page2,
        i,
        [0.1 * i, 0.1, 0.1 * i + 0.08, 0.4],
        [source.regionId]
      )
      p2TileIds.push(seeded.tileId)
      page2ProductIds.push(seeded.productId)
    }

    await completeCampaignRevision(db.app, {
      revisionId: campaign.revisionId,
      expectedVersion: 1,
      actor,
    })
    const batch = await makeApprovedBatch(db, { items: manifest })
    await commitPublicationBatch(db.app, {
      batchId: batch.batchId,
      expectedManifestHashHex: batch.manifestHashHex,
    })

    // Page 1 returns ALL 22 offers (no 20-item cap!) with bbox
    const p1Res = await app.request(
      `http://rumaq.test/api/v1/campaigns/${campaign.campaignId}/pages/1/offers?asOf=2026-12-10`
    )
    expect(p1Res.status).toBe(200)
    const etag = p1Res.headers.get('etag')
    expect(etag).toBeTruthy()
    expect(p1Res.headers.get('cache-control')).toContain('public, max-age=')
    expect(p1Res.headers.get('vary')).toBe('Accept-Encoding')

    const p1Body = (await p1Res.json()) as {
      campaignId: string
      campaignRevisionId: string
      pageId: string
      pageNo: number
      offers: Array<{ evidence: Array<{ bbox: number[] | null; pageNo: number | null }> }>
    }
    expect(p1Body.campaignId).toBe(campaign.campaignId)
    expect(p1Body.pageNo).toBe(1)
    expect(p1Body.offers).toHaveLength(22)
    expect(p1Body.offers.every((o) => Array.isArray(o.evidence[0]?.bbox))).toBe(true)
    expect(p1Body.offers.every((o) => o.evidence[0]?.pageNo === 1)).toBe(true)

    // Conditional ETag match returns 304
    const p1NotMod = await app.request(
      `http://rumaq.test/api/v1/campaigns/${campaign.campaignId}/pages/1/offers?asOf=2026-12-10`,
      { headers: { 'if-none-match': etag! } }
    )
    expect(p1NotMod.status).toBe(304)

    // regionId filter narrows page 1 to the 3 matching offers
    const p1RegionRes = await app.request(
      `http://rumaq.test/api/v1/campaigns/${campaign.campaignId}/pages/1/offers?asOf=2026-12-10&regionId=${secondRegionId}`
    )
    expect(p1RegionRes.status).toBe(200)
    const p1RegionBody = (await p1RegionRes.json()) as { offers: unknown[] }
    expect(p1RegionBody.offers).toHaveLength(3)

    // Page 2 returns its 2 offers
    const p2Res = await app.request(
      `http://rumaq.test/api/v1/campaigns/${campaign.campaignId}/pages/2/offers?asOf=2026-12-10`
    )
    expect(p2Res.status).toBe(200)
    const p2Body = (await p2Res.json()) as {
      pageNo: number
      offers: Array<{
        product: { id: string }
        evidence: Array<{ bbox: number[] | null; pageNo: number | null }>
      }>
    }
    expect(p2Body.pageNo).toBe(2)
    expect(p2Body.offers).toHaveLength(2)
    expect(
      p2Body.offers.every((o) => o.evidence.every((e) => Array.isArray(e.bbox) && e.pageNo === 2))
    ).toBe(true)

    // Product detail for a page-2 offer exposes the evidence page too (#1119).
    const p2ProductRes = await app.request(
      `http://rumaq.test/api/v1/products/${page2ProductIds[0]}?asOf=2026-12-10`
    )
    expect(p2ProductRes.status).toBe(200)
    const p2ProductBody = (await p2ProductRes.json()) as {
      currentOffers: Array<{ evidence: Array<{ pageNo: number | null }> }>
    }
    expect(p2ProductBody.currentOffers[0]?.evidence[0]?.pageNo).toBe(2)

    // Campaign detail exposes the exact union the per-page endpoints serve
    // (24 = page 1's 22 + page 2's 2), independent of the detail offer limit.
    const detailUnion = await app.request(
      `http://rumaq.test/api/v1/campaigns/${campaign.campaignId}?asOf=2026-12-10&limit=1`
    )
    expect(detailUnion.status).toBe(200)
    const detailUnionBody = (await detailUnion.json()) as {
      offers: unknown[]
      pageOfferCount: number
      pageInfo: { hasMore: boolean }
    }
    expect(detailUnionBody.offers).toHaveLength(1)
    expect(detailUnionBody.pageInfo.hasMore).toBe(true)
    expect(detailUnionBody.pageOfferCount).toBe(24)

    const detailRegionUnion = await app.request(
      `http://rumaq.test/api/v1/campaigns/${campaign.campaignId}?asOf=2026-12-10&limit=1&regionId=${secondRegionId}`
    )
    expect(detailRegionUnion.status).toBe(200)
    expect(((await detailRegionUnion.json()) as { pageOfferCount: number }).pageOfferCount).toBe(3)

    // Inactive campaigns still expose their brochure's published offers on
    // page endpoints: upcoming before the window and ended after it.
    for (const asOf of ['2026-11-01', '2027-02-01']) {
      const inactivePage = await app.request(
        `http://rumaq.test/api/v1/campaigns/${campaign.campaignId}/pages/1/offers?asOf=${asOf}`
      )
      expect(inactivePage.status, asOf).toBe(200)
      const inactivePageBody = (await inactivePage.json()) as { offers: unknown[] }
      expect(inactivePageBody.offers, asOf).toHaveLength(22)
    }

    // Withdrawal removes an offer from the page, detail and non-current card
    // count even after the campaign has ended.
    const withdrawOne = await makeApprovedBatch(db, {
      items: [{ offerId: manifest[0]!.offerId, offerVersionId: null, action: 'withdraw' }],
    })
    await commitPublicationBatch(db.app, {
      batchId: withdrawOne.batchId,
      expectedManifestHashHex: withdrawOne.manifestHashHex,
    })

    const endedPage = await app.request(
      `http://rumaq.test/api/v1/campaigns/${campaign.campaignId}/pages/1/offers?asOf=2027-02-01`
    )
    expect(endedPage.status).toBe(200)
    const endedPageBody = (await endedPage.json()) as { offers: Array<{ offerId: string }> }
    expect(endedPageBody.offers).toHaveLength(21)
    expect(endedPageBody.offers.map((offer) => offer.offerId)).not.toContain(manifest[0]!.offerId)

    const endedDetail = await app.request(
      `http://rumaq.test/api/v1/campaigns/${campaign.campaignId}?asOf=2027-02-01&limit=50`
    )
    expect(endedDetail.status).toBe(200)
    const endedDetailBody = (await endedDetail.json()) as {
      status: string
      offers: Array<{ offerId: string }>
      pageOfferCount: number
    }
    expect(endedDetailBody.status).toBe('ended')
    expect(endedDetailBody.offers).toHaveLength(23)
    expect(endedDetailBody.pageOfferCount).toBe(23)
    expect(endedDetailBody.offers.map((offer) => offer.offerId)).not.toContain(manifest[0]!.offerId)

    const endedCards = await app.request(
      `http://rumaq.test/api/v1/campaigns?status=ended&asOf=2027-02-01&regionId=${source.regionId}`
    )
    expect(endedCards.status).toBe(200)
    const endedCardsBody = (await endedCards.json()) as {
      items: Array<{ campaignId: string; verifiedOfferCount: number }>
    }
    expect(
      endedCardsBody.items.find((entry) => entry.campaignId === campaign.campaignId)
    ).toMatchObject({ verifiedOfferCount: 23 })

    // 404 on unknown pageNo & unknown campaignId; 400 on invalid pageNo
    expect(
      (
        await app.request(
          `http://rumaq.test/api/v1/campaigns/${campaign.campaignId}/pages/99/offers?asOf=2026-12-10`
        )
      ).status
    ).toBe(404)
    expect(
      (await app.request(`http://rumaq.test/api/v1/campaigns/${newId()}/pages/1/offers`)).status
    ).toBe(404)
    expect(
      (
        await app.request(
          `http://rumaq.test/api/v1/campaigns/${campaign.campaignId}/pages/0/offers`
        )
      ).status
    ).toBe(400)
  })
})

describePg('public search-term recording (#1011)', () => {
  let fake: FakeS3
  let storage: StoragePort

  beforeAll(async () => {
    fake = await startFakeS3()
    const config: R2StorageConfig = {
      endpoint: fake.url,
      publicBucket: 'evidence-public-test',
      privateBucket: 'evidence-private-test',
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key',
    }
    storage = createR2Storage(createR2Client(config), config)
  })

  afterAll(() => fake.stop())

  beforeEach(async () => {
    await pgDb().app`delete from app.public_search_term_daily`
  })

  type TermRow = {
    term: string
    day: string
    searches: number
    zero_result_searches: number
    last_result_count: number
  }

  async function readTermRows(term?: string): Promise<TermRow[]> {
    const db = pgDb()
    const rows =
      term === undefined
        ? await db.readonly`
            select term, day::text as day, searches, zero_result_searches, last_result_count
            from app.public_search_term_daily
            order by day asc, term asc`
        : await db.readonly`
            select term, day::text as day, searches, zero_result_searches, last_result_count
            from app.public_search_term_daily
            where term = ${term}
            order by day asc`
    return rows.map((raw) => {
      const r = raw as TermRow
      return {
        term: r.term,
        day: r.day,
        searches: Number(r.searches),
        zero_result_searches: Number(r.zero_result_searches),
        last_result_count: Number(r.last_result_count),
      }
    })
  }

  test('a search with q records the normalised term and result count, and repeats aggregate into one row', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const src = await makeSource(db)
    const prod = await makeProduct(db, { name: 'Sampo Botol', brand: 'RumaQ' })
    await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: prod.productId,
      campaignValidDuring: { lower: '2026-12-01', upper: '2026-12-20' },
      validDuring: { lower: '2026-12-01', upper: '2026-12-15' },
      offerSeed: 301,
    })

    const first = await app.request(
      'http://rumaq.test/api/v1/offers?q=%20%20SAMPO%20%20&asOf=2026-12-03'
    )
    expect(first.status).toBe(200)
    const firstBody = (await first.json()) as { meta: { totalVerifiedInScope: number } }
    expect(firstBody.meta.totalVerifiedInScope).toBe(1)
    // The recorder buffers in memory: nothing is written on the request path.
    expect(await readTermRows('sampo')).toHaveLength(0)
    await app.searchTerms.flush()

    const created = (await readTermRows('sampo'))[0]
    expect(created).toBeDefined()
    expect(created!.term).toBe('sampo')
    expect(created!.searches).toBe(1)
    expect(created!.last_result_count).toBe(1)
    expect(created!.zero_result_searches).toBe(0)

    const second = await app.request('http://rumaq.test/api/v1/offers?q=sampo&asOf=2026-12-03')
    expect(second.status).toBe(200)
    await app.searchTerms.flush()
    const updated = (await readTermRows('sampo'))[0]
    expect(updated).toBeDefined()
    expect(updated!.searches).toBe(2)
    expect(updated!.last_result_count).toBe(1)
    expect(updated!.zero_result_searches).toBe(0)
    expect(await readTermRows('sampo')).toHaveLength(1)
    await app.searchTerms.dispose()
  })

  test('a zero-result search raises zero_result_searches', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const res = await app.request('http://rumaq.test/api/v1/offers?q=zzzznotfound&asOf=2026-12-03')
    expect(res.status).toBe(200)
    await app.searchTerms.flush()
    const row = (await readTermRows('zzzznotfound'))[0]
    expect(row).toBeDefined()
    expect(row!.searches).toBe(1)
    expect(row!.zero_result_searches).toBe(1)
    expect(row!.last_result_count).toBe(0)
    await app.searchTerms.dispose()
  })

  test('normalisation is NFKC, lowercase, whitespace-collapsed, trimmed and cut at 80 characters', () => {
    expect(normalizePublicSearchTerm('  ＳＡＭＰＯ\t  Botol  ')).toBe('sampo botol')
    expect(normalizePublicSearchTerm('e\u0301')).toBe('é')
    expect(normalizePublicSearchTerm('a'.repeat(90))).toBe('a'.repeat(80))
    expect(normalizePublicSearchTerm(`${'a'.repeat(79)} b`)).toBe('a'.repeat(79))
  })

  test('each exclusion guard records nothing and the allowed boundaries record', async () => {
    const db = pgDb()
    const day = '2026-12-03'
    const guarded = [
      '',
      '   \t  ',
      'satu dua tiga empat',
      '123456',
      'user@example.com',
      'kode1234567890',
    ]
    for (const q of guarded) {
      const term = normalizePublicSearchTerm(q)
      expect(isRecordablePublicSearchTerm(term)).toBe(false)
      expect(
        await recordPublicSearchTerms(db.app, [
          { term, day, searches: 1, zeroResultSearches: 1, lastResultCount: 0 },
        ])
      ).toBe(0)
    }
    expect(await readTermRows()).toHaveLength(0)

    expect(
      await recordPublicSearchTerms(db.app, [
        { term: 'satu dua tiga', day, searches: 1, zeroResultSearches: 1, lastResultCount: 0 },
        { term: 'kode123456789', day, searches: 1, zeroResultSearches: 1, lastResultCount: 0 },
      ])
    ).toBe(2)
    const rows = await readTermRows()
    expect(rows.map((row) => row.term).sort()).toEqual(['kode123456789', 'satu dua tiga'])
  })

  test('the search-term table has exactly the five listed columns and a (term, day) primary key', async () => {
    const db = pgDb()
    const columns = await db.migrator`
      select column_name
      from information_schema.columns
      where table_schema = 'app' and table_name = 'public_search_term_daily'
      order by ordinal_position`
    expect(columns.map((row) => (row as { column_name: string }).column_name)).toEqual([
      'term',
      'day',
      'searches',
      'zero_result_searches',
      'last_result_count',
    ])
    const pk = await db.migrator`
      select a.attname as name
      from pg_constraint c
      join unnest(c.conkey) with ordinality as k(attnum, ord) on true
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
      where c.conrelid = 'app.public_search_term_daily'::regclass and c.contype = 'p'
      order by k.ord`
    expect(pk.map((row) => (row as { name: string }).name)).toEqual(['term', 'day'])
  })

  test('an ETag 304 hit never records', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const url = 'http://rumaq.test/api/v1/offers?q=etagsearch&asOf=2026-12-03'
    const first = await app.request(url)
    expect(first.status).toBe(200)
    const etag = first.headers.get('etag')
    expect(etag).toBeTruthy()
    await app.searchTerms.flush()
    const created = (await readTermRows('etagsearch'))[0]
    expect(created).toBeDefined()
    expect(created!.searches).toBe(1)
    expect(created!.zero_result_searches).toBe(1)

    const second = await app.request(url, {
      headers: { 'if-none-match': etag as string },
    })
    expect(second.status).toBe(304)
    await app.searchTerms.flush()
    const rows = await readTermRows('etagsearch')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.searches).toBe(1)
    expect(rows[0]!.zero_result_searches).toBe(1)
    await app.searchTerms.dispose()
  })

  test('HEAD never records', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const res = await app.request('http://rumaq.test/api/v1/offers?q=headsearch&asOf=2026-12-03', {
      method: 'HEAD',
    })
    expect([200, 304]).toContain(res.status)
    await app.searchTerms.flush()
    expect(await readTermRows('headsearch')).toHaveLength(0)
    await app.searchTerms.dispose()
  })

  test('invalid cursor 400 and invalid query 400 leave no row', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const invalidCursor = await app.request(
      'http://rumaq.test/api/v1/offers?q=cursorsearch&cursor=not-a-valid-cursor&asOf=2026-12-03'
    )
    expect(invalidCursor.status).toBe(400)
    expect(await invalidCursor.json()).toEqual({ error: 'invalid_cursor' })
    const invalidQuery = await app.request(
      'http://rumaq.test/api/v1/offers?q=querysearch&limit=not-a-number&asOf=2026-12-03'
    )
    expect(invalidQuery.status).toBe(400)
    await app.searchTerms.flush()
    expect(await readTermRows()).toHaveLength(0)
    await app.searchTerms.dispose()
  })

  test('50 searches for one term flush to one row with searches = 50', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const src = await makeSource(db)
    const prod = await makeProduct(db, { name: 'Sampo Botol', brand: 'RumaQ' })
    await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: prod.productId,
      campaignValidDuring: { lower: '2026-12-01', upper: '2026-12-20' },
      validDuring: { lower: '2026-12-01', upper: '2026-12-15' },
      offerSeed: 302,
    })

    let resultCount = 0
    for (let i = 0; i < 50; i += 1) {
      const res = await app.request('http://rumaq.test/api/v1/offers?q=sampo&asOf=2026-12-03')
      expect(res.status).toBe(200)
      const body = (await res.json()) as { meta: { totalVerifiedInScope: number } }
      resultCount = body.meta.totalVerifiedInScope
    }
    expect(resultCount).toBeGreaterThanOrEqual(1)
    expect(await readTermRows('sampo')).toHaveLength(0)
    await app.searchTerms.flush()
    const rows = await readTermRows('sampo')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.searches).toBe(50)
    expect(rows[0]!.zero_result_searches).toBe(0)
    expect(rows[0]!.last_result_count).toBe(resultCount)
    await app.searchTerms.dispose()
  })

  test('a failed flush leaves the response identical, logs one warning per minute, and drops the batch', async () => {
    const db = pgDb()
    const logLines: string[] = []
    const failingLog = createLogger({
      level: 'warn',
      service: 'public-search-term-test',
      write: (line) => logLines.push(line),
    })
    let clock = Date.parse('2026-12-03T05:00:00.000Z')
    const workingApp = makeApp(db)
    const failingApp = buildWebApiApp({
      log: failingLog,
      ready: readyOk,
      sql: db.app,
      provider: stubProvider,
      redirectUri: 'https://rumaq.test/account/callback',
      searchTerms: { now: () => clock },
    })
    const url = 'http://rumaq.test/api/v1/offers?q=rahasia&asOf=2026-12-03'

    const baseline = await workingApp.request(url)
    expect(baseline.status).toBe(200)
    const baselineBody: unknown = await baseline.json()
    const baselineEtag = baseline.headers.get('etag')
    const baselineCache = baseline.headers.get('cache-control')
    await workingApp.searchTerms.dispose()
    expect(await readTermRows('rahasia')).toHaveLength(1)

    await db.migrator`revoke insert, update on app.public_search_term_daily from rumaq_app`
    const warnings = (): Record<string, unknown>[] =>
      logLines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((line) => line.msg === 'public search term recording failed')
    try {
      const failing = await failingApp.request(url)
      expect(failing.status).toBe(baseline.status)
      expect(await failing.json()).toEqual(baselineBody)
      expect(failing.headers.get('etag')).toBe(baselineEtag)
      expect(failing.headers.get('cache-control')).toBe(baselineCache)

      await failingApp.searchTerms.flush()
      expect(warnings()).toHaveLength(1)
      expect(warnings()[0]).toMatchObject({ level: 'warn' })
      expect(logLines.join('\n')).not.toContain('rahasia')

      // A second failing flush in the same minute logs nothing new and the
      // failed batches are dropped (no retry into unbounded memory).
      clock += 30_000
      const second = await failingApp.request(
        'http://rumaq.test/api/v1/offers?q=rahasia dua&asOf=2026-12-03'
      )
      expect(second.status).toBe(200)
      await failingApp.searchTerms.flush()
      expect(warnings()).toHaveLength(1)

      // Buffer is empty: after restoring grants a flush writes no batch.
      await db.migrator`
        grant select, insert, update, delete on app.public_search_term_daily to rumaq_app`
      const before = await readTermRows()
      await failingApp.searchTerms.flush()
      expect(await readTermRows()).toEqual(before)
      expect(await readTermRows('rahasia dua')).toHaveLength(0)
    } finally {
      await db.migrator`
        grant select, insert, update, delete on app.public_search_term_daily to rumaq_app`
      await failingApp.searchTerms.dispose()
    }
  })

  test('the 61st q search in a window is 429 with Retry-After/no-store and the handler never runs', async () => {
    const db = pgDb()
    const clock = 1_000_000
    const app = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'public-api-test' }),
      ready: readyOk,
      sql: db.app,
      provider: stubProvider,
      redirectUri: 'https://rumaq.test/account/callback',
      rateLimits: { mode: 'on', now: () => clock },
      searchTerms: { now: () => clock },
    })
    try {
      // Invalid-query floods still consume the search budget (middleware runs
      // before validation), so these 60 searches all answer 400 and count.
      for (let i = 0; i < 60; i += 1) {
        const res = await app.request(
          'http://rumaq.test/api/v1/offers?q=limitprobe&limit=not-a-number&asOf=2026-12-03'
        )
        expect(res.status).toBe(400)
      }
      const limited = await app.request(
        'http://rumaq.test/api/v1/offers?q=limitedsearch&asOf=2026-12-03'
      )
      expect(limited.status).toBe(429)
      expect(limited.headers.get('cache-control')).toBe('no-store')
      const retryAfter = Number(limited.headers.get('retry-after'))
      expect(Number.isInteger(retryAfter)).toBe(true)
      expect(retryAfter).toBeGreaterThanOrEqual(1)
      expect(retryAfter).toBeLessThanOrEqual(60)
      expect(await limited.json()).toMatchObject({ error: 'too_many_requests' })

      await app.searchTerms.flush()
      expect(await readTermRows()).toHaveLength(0)
    } finally {
      await app.searchTerms.dispose()
    }
  })

  test('the 301st plain read in a window is 429', async () => {
    const db = pgDb()
    const clock = 1_000_000
    const app = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'public-api-test' }),
      ready: readyOk,
      sql: db.app,
      provider: stubProvider,
      redirectUri: 'https://rumaq.test/account/callback',
      rateLimits: { mode: 'on', now: () => clock },
    })
    try {
      for (let i = 0; i < 300; i += 1) {
        const res = await app.request('http://rumaq.test/api/v1/meta?asOf=not-a-date')
        expect(res.status).toBe(400)
      }
      const limited = await app.request('http://rumaq.test/api/v1/meta?asOf=not-a-date')
      expect(limited.status).toBe(429)
      expect(limited.headers.get('cache-control')).toBe('no-store')
      const retryAfter = Number(limited.headers.get('retry-after'))
      expect(Number.isInteger(retryAfter)).toBe(true)
      expect(retryAfter).toBeGreaterThanOrEqual(1)
      expect(retryAfter).toBeLessThanOrEqual(60)
    } finally {
      await app.searchTerms.dispose()
    }
  })

  test('different x-real-ip keys are independent', async () => {
    const db = pgDb()
    const clock = 1_000_000
    const app = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'public-api-test' }),
      ready: readyOk,
      sql: db.app,
      provider: stubProvider,
      redirectUri: 'https://rumaq.test/account/callback',
      rateLimits: { mode: 'on', now: () => clock },
    })
    try {
      const headersA = { 'x-forwarded-proto': 'https', 'x-real-ip': '198.51.100.10' }
      const headersB = { 'x-forwarded-proto': 'https', 'x-real-ip': '198.51.100.11' }
      for (let i = 0; i < 60; i += 1) {
        const res = await app.request(
          'http://rumaq.test/api/v1/offers?q=ipkey&limit=not-a-number',
          { headers: headersA }
        )
        expect(res.status).toBe(400)
      }
      const limitedA = await app.request(
        'http://rumaq.test/api/v1/offers?q=ipkey&limit=not-a-number',
        { headers: headersA }
      )
      expect(limitedA.status).toBe(429)
      const allowedB = await app.request(
        'http://rumaq.test/api/v1/offers?q=ipkey&limit=not-a-number',
        { headers: headersB }
      )
      expect(allowedB.status).toBe(400)
    } finally {
      await app.searchTerms.dispose()
    }
  })

  test('a proxied request without x-real-ip shares the unknown bucket and is limited', async () => {
    const db = pgDb()
    const clock = 1_000_000
    const app = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'public-api-test' }),
      ready: readyOk,
      sql: db.app,
      provider: stubProvider,
      redirectUri: 'https://rumaq.test/account/callback',
      rateLimits: { mode: 'on', now: () => clock },
    })
    try {
      for (let i = 0; i < 60; i += 1) {
        const res = await app.request(
          'http://rumaq.test/api/v1/offers?q=unknownkey&limit=not-a-number',
          {
            headers: {
              'x-forwarded-proto': 'https',
              'x-forwarded-for': `203.0.113.${(i % 250) + 1}`,
              'cf-connecting-ip': `198.51.100.${(i % 250) + 1}`,
            },
          },
          { peerIp: '127.0.0.1' }
        )
        expect(res.status).toBe(400)
      }
      const limited = await app.request(
        'http://rumaq.test/api/v1/offers?q=unknownkey&limit=not-a-number',
        {
          headers: {
            'x-forwarded-proto': 'https',
            'x-forwarded-for': '203.0.113.200',
            'cf-connecting-ip': '198.51.100.200',
          },
        },
        { peerIp: '127.0.0.1' }
      )
      expect(limited.status).toBe(429)
      expect(limited.headers.get('cache-control')).toBe('no-store')
      await app.searchTerms.flush()
      expect(await readTermRows()).toHaveLength(0)
    } finally {
      await app.searchTerms.dispose()
    }
  })

  test('retention deletes rows older than 400 days and keeps newer ones', async () => {
    const db = pgDb()
    await db.app`
      insert into app.public_search_term_daily
        (term, day, searches, zero_result_searches, last_result_count)
      values
        ('lama sekali', current_date - 401, 3, 1, 2),
        ('batas', current_date - 400, 1, 0, 1),
        ('baru', current_date - 399, 1, 0, 1)`
    expect(await purgePublicSearchTerms(db.app)).toBe(1)
    expect((await readTermRows()).map((row) => row.term)).toEqual(['batas', 'baru'])
  })
})

describePg('public offers search contract (#999)', () => {
  let fake: FakeS3
  let storage: StoragePort

  beforeAll(async () => {
    fake = await startFakeS3()
    const config: R2StorageConfig = {
      endpoint: fake.url,
      publicBucket: 'evidence-public-test',
      privateBucket: 'evidence-private-test',
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key',
    }
    storage = createR2Storage(createR2Client(config), config)
  })

  afterAll(() => {
    return fake.stop()
  })

  test('q defaults to relevance, explicit price_asc wins, and q vs sort=relevance share an ETag', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const source = await makeSource(db)
    const mahal = await makeProduct(db, {
      name: 'Shampoo Mahal',
      brand: 'Fixture Brand',
      categorySlug: 'alat-mandi',
    })
    const murah = await makeProduct(db, {
      name: 'Shampoo Murah',
      brand: 'Fixture Brand',
      categorySlug: 'alat-mandi',
    })
    await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      productId: mahal.productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-05' },
      prices: [{ basis: 'shelf', amount: 50000 }],
    })
    await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      productId: murah.productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-20' },
      prices: [{ basis: 'shelf', amount: 15000 }],
    })

    const base = `http://rumaq.test/api/v1/offers?storeSourceId=${source.storeSourceId}&asOf=2026-12-03&q=sampo`
    const implicitRes = await app.request(base)
    expect(implicitRes.status).toBe(200)
    const implicitBody = (await implicitRes.json()) as {
      items: Array<{ product: { name: string } }>
      fallback?: unknown
      suggestions?: unknown
    }
    expect(implicitBody.items.map((item) => item.product.name)).toEqual([
      'Shampoo Mahal',
      'Shampoo Murah',
    ])
    expect('fallback' in implicitBody).toBe(false)
    expect('suggestions' in implicitBody).toBe(false)

    const explicitRes = await app.request(`${base}&sort=relevance`)
    expect(explicitRes.status).toBe(200)
    expect(explicitRes.headers.get('etag')).toBe(implicitRes.headers.get('etag'))

    const priceRes = await app.request(`${base}&sort=price_asc`)
    expect(priceRes.status).toBe(200)
    const priceBody = (await priceRes.json()) as { items: Array<{ product: { name: string } }> }
    expect(priceBody.items.map((item) => item.product.name)).toEqual([
      'Shampoo Murah',
      'Shampoo Mahal',
    ])

    const cursorWithoutRank = Buffer.from(
      JSON.stringify({ s: 'relevance', k: '2026-12-03', id: newId() })
    ).toString('base64url')
    const badCursorRes = await app.request(`${base}&cursor=${cursorWithoutRank}`)
    expect(badCursorRes.status).toBe(400)
    expect(await badCursorRes.json()).toEqual({ error: 'invalid_cursor' })
  })

  test('sikat gigi returns an empty list with a perawatan-mulut fallback and unmapped misses get suggestions that re-query', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const source = await makeSource(db)
    const pasta = await makeProduct(db, {
      name: 'Pasta Gigi Herbal',
      brand: 'Fixture Brand',
      categorySlug: 'perawatan-mulut',
    })
    const shampoo = await makeProduct(db, {
      name: 'Shampoo Anti Ketombe',
      brand: 'Fixture Brand',
      categorySlug: 'alat-mandi',
    })
    await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      productId: pasta.productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    })
    await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      productId: shampoo.productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    })

    const scopeBase = `http://rumaq.test/api/v1/offers?storeSourceId=${source.storeSourceId}&asOf=2026-12-03`
    const fallbackRes = await app.request(`${scopeBase}&q=sikat+gigi`)
    expect(fallbackRes.status).toBe(200)
    const fallbackBody = (await fallbackRes.json()) as {
      items: unknown[]
      fallback?: {
        categorySlug: string
        totalVerifiedInScope: number
        items: Array<{ product: { categorySlug: string | null } }>
      }
      suggestions?: unknown
      suggestionCategories?: unknown
    }
    expect(fallbackBody.items).toEqual([])
    expect(fallbackBody.fallback?.categorySlug).toBe('perawatan-mulut')
    expect(fallbackBody.fallback?.totalVerifiedInScope).toBe(1)
    expect(fallbackBody.fallback?.items.map((item) => item.product.categorySlug)).toEqual([
      'perawatan-mulut',
    ])
    expect(fallbackBody.suggestions).toBeUndefined()
    expect(fallbackBody.suggestionCategories).toBeUndefined()

    const missRes = await app.request(`${scopeBase}&q=tidakadabarangini`)
    expect(missRes.status).toBe(200)
    const missBody = (await missRes.json()) as {
      items: unknown[]
      fallback?: unknown
      suggestions?: Array<{ term: string; label: string; count: number }>
      suggestionCategories?: Array<{ slug: string; count: number }>
    }
    expect(missBody.items).toEqual([])
    expect(missBody.fallback).toBeUndefined()
    const sampoSuggestion = missBody.suggestions?.find((suggestion) => suggestion.term === 'sampo')
    expect(sampoSuggestion).toEqual({ term: 'sampo', label: 'Sampo', count: 1 })
    expect(missBody.suggestionCategories).toEqual([
      { slug: 'alat-mandi', count: 1 },
      { slug: 'perawatan-mulut', count: 1 },
    ])

    // A query-less filter miss carries no suggestions or recovery categories (#1136).
    const filterOnlyRes = await app.request(`${scopeBase}&category=lainnya`)
    expect(filterOnlyRes.status).toBe(200)
    const filterOnlyBody = (await filterOnlyRes.json()) as {
      items: unknown[]
      suggestions?: unknown
      suggestionCategories?: unknown
    }
    expect(filterOnlyBody.items).toEqual([])
    expect(filterOnlyBody.suggestions).toBeUndefined()
    expect(filterOnlyBody.suggestionCategories).toBeUndefined()

    const requeryRes = await app.request(`${scopeBase}&q=sampo`)
    const requeryBody = (await requeryRes.json()) as {
      items: Array<{ product: { name: string } }>
    }
    expect(requeryBody.items.map((item) => item.product.name)).toContain('Shampoo Anti Ketombe')
  })

  test('prototype-property names return 200 with empty items and no 500', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const source = await makeSource(db)
    const shampoo = await makeProduct(db, {
      name: 'Shampoo Anti Ketombe',
      brand: 'Fixture Brand',
      categorySlug: 'alat-mandi',
    })
    await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      productId: shampoo.productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    })

    const scope = `http://rumaq.test/api/v1/offers?storeSourceId=${source.storeSourceId}&asOf=2026-12-03`
    for (const q of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) {
      const res = await app.request(`${scope}&q=${encodeURIComponent(q)}`)
      expect(res.status, `q=${q}`).toBe(200)
      const body = (await res.json()) as { items: unknown[]; fallback?: unknown }
      expect(body.items, `q=${q}`).toEqual([])
      expect(body.fallback, `q=${q}`).toBeUndefined()
    }
  })

  test('wildcard and regex metacharacter queries return 200 with literal, non-match-all results', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const source = await makeSource(db)
    const shampoo = await makeProduct(db, {
      name: 'Shampoo Anti Ketombe',
      brand: 'Fixture Brand',
      categorySlug: 'alat-mandi',
    })
    const pasta = await makeProduct(db, {
      name: 'Pasta Gigi Herbal',
      brand: 'Fixture Brand',
      categorySlug: 'perawatan-mulut',
    })
    await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      productId: shampoo.productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    })
    await makePublishedOffer(db, storage, {
      storeSourceId: source.storeSourceId,
      regionId: source.regionId,
      productId: pasta.productId,
      validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
    })

    const scope = `http://rumaq.test/api/v1/offers?storeSourceId=${source.storeSourceId}&asOf=2026-12-03`
    for (const q of ['%', '_', 'a.b', '(']) {
      const res = await app.request(`${scope}&q=${encodeURIComponent(q)}`)
      expect(res.status, `q=${q}`).toBe(200)
      const body = (await res.json()) as { items: unknown[] }
      expect(body.items, `q=${q} must not match every offer`).toEqual([])
    }
  })

  test('category validation rejects empty, uppercase, spaced, oversized, comma-malformed, and repeated values with 400 no-store', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const badValues = [
      '',
      'Snack',
      encodeURIComponent('a b'),
      'snack,',
      ',snack',
      'snack,,beras',
      'a'.repeat(513),
    ]
    for (const raw of badValues) {
      const res = await app.request(`http://rumaq.test/api/v1/offers?category=${raw}`)
      expect(res.status, `category=${raw.slice(0, 20)}`).toBe(400)
      expect(res.headers.get('cache-control')).toBe('no-store')
      const body = (await res.json()) as { error: string; issues: unknown[] }
      expect(body.error).toBe('bad_request')
      expect(body.issues.length).toBeGreaterThan(0)
    }
    const repeated = await app.request(
      'http://rumaq.test/api/v1/offers?category=snack&category=beras'
    )
    expect(repeated.status).toBe(400)
    expect(repeated.headers.get('cache-control')).toBe('no-store')
  })

  test('category filters offers over HTTP, unknown slugs return 200 empty, categoryCounts is first-page only, and ETag rotates', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const source = await makeSource(db)
    const products = [
      await makeProduct(db, {
        name: 'Beras Premium',
        brand: 'Fixture Brand',
        categorySlug: 'beras',
      }),
      await makeProduct(db, {
        name: 'Snack Kentang',
        brand: 'Fixture Brand',
        categorySlug: 'snack',
      }),
      await makeProduct(db, {
        name: 'Minyak Goreng',
        brand: 'Fixture Brand',
        categorySlug: 'minyak-goreng',
      }),
      await makeProduct(db, { name: 'Tanpa Kategori', brand: 'Fixture Brand', categorySlug: null }),
    ]
    for (const product of products) {
      await makePublishedOffer(db, storage, {
        storeSourceId: source.storeSourceId,
        regionId: source.regionId,
        productId: product.productId,
        validDuring: { lower: '2026-11-29', upper: '2026-12-31' },
      })
    }
    const scope = `http://rumaq.test/api/v1/offers?storeSourceId=${source.storeSourceId}&asOf=2026-12-03`
    const expectedCounts = [
      { slug: 'beras', count: 1 },
      { slug: 'minyak-goreng', count: 1 },
      { slug: 'snack', count: 1 },
    ]

    const first = await app.request(`${scope}&category=beras,snack&limit=1`)
    expect(first.status).toBe(200)
    const firstBody = (await first.json()) as {
      items: Array<{ product: { categorySlug: string | null } }>
      pageInfo: { hasMore: boolean; nextCursor: string | null }
      meta: { totalVerifiedInScope: number }
      categoryCounts?: Array<{ slug: string; count: number }>
    }
    expect(firstBody.items).toHaveLength(1)
    const firstCategory = firstBody.items[0]?.product.categorySlug ?? null
    expect(firstCategory).not.toBeNull()
    expect(['beras', 'snack']).toContain(firstCategory ?? '')
    expect(firstBody.meta.totalVerifiedInScope).toBe(2)
    expect(firstBody.categoryCounts).toEqual(expectedCounts)
    expect(firstBody.pageInfo.hasMore).toBe(true)
    expect(firstBody.pageInfo.nextCursor).not.toBeNull()

    const etag = first.headers.get('etag')
    expect(etag).toBeTruthy()
    const notModified = await app.request(`${scope}&category=beras,snack&limit=1`, {
      headers: { 'if-none-match': etag as string },
    })
    expect(notModified.status).toBe(304)
    expect(notModified.headers.get('etag')).toBe(etag)

    const reordered = await app.request(`${scope}&category=snack,beras,snack&limit=1`)
    expect(reordered.status).toBe(200)
    expect(reordered.headers.get('etag')).toBe(etag)

    const unfiltered = await app.request(`${scope}&limit=1`)
    expect(unfiltered.status).toBe(200)
    expect(unfiltered.headers.get('etag')).not.toBe(etag)

    const second = await app.request(
      `${scope}&category=beras,snack&limit=1&cursor=${firstBody.pageInfo.nextCursor}`
    )
    expect(second.status).toBe(200)
    const secondBody = (await second.json()) as {
      items: unknown[]
      categoryCounts?: unknown
    }
    expect(secondBody.items).toHaveLength(1)
    expect('categoryCounts' in secondBody).toBe(false)

    const unknown = await app.request(`${scope}&category=nope`)
    expect(unknown.status).toBe(200)
    const unknownBody = (await unknown.json()) as {
      items: unknown[]
      meta: { totalVerifiedInScope: number }
      categoryCounts?: Array<{ slug: string; count: number }>
    }
    expect(unknownBody.items).toEqual([])
    expect(unknownBody.meta.totalVerifiedInScope).toBe(0)
    expect(unknownBody.categoryCounts).toEqual(expectedCounts)
  })

  test('seeded hidden Hijrahfood Meatshop source is excluded from /meta, /home, /offers, and /campaigns', async () => {
    const db = pgDb()
    const app = makeApp(db)

    const hijrahSeedSql = readFileSync(
      resolve(
        import.meta.dir,
        '../../../migrations/20261227001601_phase9_hijrah_meatshop_source.sql'
      ),
      'utf8'
    )
    // Ensure the seeded row is present even after per-test truncation, and prove idempotency.
    await db.migrator.unsafe(hijrahSeedSql)
    await db.migrator.unsafe(hijrahSeedSql)

    const hijrahSourceId = '01930000-0000-7000-8000-000000000202'
    const hijrahRegionId = '01930000-0000-7000-8000-000000000102'
    const source = await getStoreSource(db.app, hijrahSourceId)
    expect(source).not.toBeNull()
    expect(source?.publicVisibility).toBe('hidden')
    expect(source?.runMode).toBe('manual_only')
    expect(source?.certificationState).toBe('uncertified')

    const beef = await makeProduct(db, {
      name: 'Daging Sapi Slice',
      brand: 'Hijrah',
      sizeLabel: '500g',
    })
    // Confirm the freshly seeded hidden source cannot publish directly.
    await expect(
      makePublishedOffer(db, storage, {
        storeSourceId: hijrahSourceId,
        regionId: hijrahRegionId,
        productId: beef.productId,
        campaignTitle: 'Promo Hijrah Blocked',
        campaignValidDuring: { lower: '2026-12-01', upper: '2026-12-20' },
        validDuring: { lower: '2026-12-01', upper: '2026-12-15' },
        prices: [{ basis: 'shelf', amount: 65000 }],
        offerSeed: 900,
      })
    ).rejects.toThrow(/hidden/)

    // Flip public to publish an offer, then flip back to hidden to verify all four read surfaces exclude it.
    const actor = syntheticActor('000000000099')
    const afterFlipPublic = await setSourceVisibility(db.app, {
      storeSourceId: hijrahSourceId,
      to: 'public',
      expectedVersion: source?.version ?? 1,
      actor,
    })
    const published = await makePublishedOffer(db, storage, {
      storeSourceId: hijrahSourceId,
      regionId: hijrahRegionId,
      productId: beef.productId,
      campaignTitle: 'Promo Hijrah Hidden',
      campaignValidDuring: { lower: '2026-12-01', upper: '2026-12-20' },
      validDuring: { lower: '2026-12-01', upper: '2026-12-15' },
      prices: [{ basis: 'shelf', amount: 65000 }],
      offerSeed: 901,
    })
    await setSourceVisibility(db.app, {
      storeSourceId: hijrahSourceId,
      to: 'hidden',
      expectedVersion: afterFlipPublic.version,
      actor,
    })

    const metaRes = await app.request('http://rumaq.test/api/v1/meta?asOf=2026-12-03')
    expect(metaRes.status).toBe(200)
    const metaBody = (await metaRes.json()) as {
      retailers: Array<{ slug: string; storeSources: Array<{ id: string }> }>
    }
    expect(metaBody.retailers.some((r) => r.slug === 'hijrah-meatshop')).toBe(false)
    expect(
      metaBody.retailers.some((r) => r.storeSources.some((s) => s.id === hijrahSourceId))
    ).toBe(false)

    const homeRes = await app.request(
      `http://rumaq.test/api/v1/home?regionId=${hijrahRegionId}&asOf=2026-12-03`
    )
    expect(homeRes.status).toBe(200)
    const homeBody = (await homeRes.json()) as {
      scope: { verifiedOfferCount: number }
      topDiscount: Array<{ offerId: string }>
      endingSoon: Array<{ offerId: string }>
      newlyApproved: Array<{ offerId: string }>
      campaigns: Array<{ campaignId: string }>
    }
    expect(homeBody.scope.verifiedOfferCount).toBe(0)
    expect(homeBody.topDiscount.some((o) => o.offerId === published.offerId)).toBe(false)
    expect(homeBody.endingSoon.some((o) => o.offerId === published.offerId)).toBe(false)
    expect(homeBody.newlyApproved.some((o) => o.offerId === published.offerId)).toBe(false)
    expect(homeBody.campaigns.some((c) => c.campaignId === published.campaignId)).toBe(false)

    const offersRes = await app.request('http://rumaq.test/api/v1/offers?asOf=2026-12-03')
    expect(offersRes.status).toBe(200)
    const offersBody = (await offersRes.json()) as {
      items: Array<{ offerId: string; storeSourceId: string }>
    }
    expect(
      offersBody.items.some(
        (o) => o.offerId === published.offerId || o.storeSourceId === hijrahSourceId
      )
    ).toBe(false)

    const campaignsRes = await app.request('http://rumaq.test/api/v1/campaigns?asOf=2026-12-03')
    expect(campaignsRes.status).toBe(200)
    const campaignsBody = (await campaignsRes.json()) as {
      items: Array<{ campaignId: string; storeSourceId: string }>
    }
    expect(
      campaignsBody.items.some(
        (c) => c.campaignId === published.campaignId || c.storeSourceId === hijrahSourceId
      )
    ).toBe(false)
  })

  test('offers asOfTo validation, range overlap, degenerate collapse and range ETag (#1140)', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const src = await makeSource(db)
    const earlyProduct = await makeProduct(db, { name: 'Kopi Awal Bulan', brand: 'Kopi Test' })
    const lateProduct = await makeProduct(db, { name: 'Kopi Akhir Bulan', brand: 'Kopi Test' })
    const early = await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: earlyProduct.productId,
      campaignTitle: 'Katalog Awal Desember',
      campaignValidDuring: { lower: '2026-12-01', upper: '2026-12-13' },
      validDuring: { lower: '2026-12-01', upper: '2026-12-04' }, // Dec 1..3
      prices: [{ basis: 'shelf', amount: 12000 }],
      offerSeed: 951,
    })
    const late = await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: lateProduct.productId,
      campaignTitle: 'Katalog Akhir Desember',
      campaignValidDuring: { lower: '2026-12-01', upper: '2026-12-13' },
      validDuring: { lower: '2026-12-08', upper: '2026-12-13' }, // Dec 8..12
      prices: [{ basis: 'shelf', amount: 14000 }],
      offerSeed: 952,
    })

    // asOfTo requires asOf.
    const missingAsOf = await app.request('http://rumaq.test/api/v1/offers?asOfTo=2026-12-10')
    expect(missingAsOf.status).toBe(400)
    expect(missingAsOf.headers.get('cache-control')).toBe('no-store')
    expect(await missingAsOf.json()).toEqual({
      error: 'bad_request',
      issues: [{ path: 'asOfTo', message: 'asOfTo requires asOf' }],
    })

    // Reversed bounds are a 400.
    const reversed = await app.request(
      'http://rumaq.test/api/v1/offers?asOf=2026-12-10&asOfTo=2026-12-01'
    )
    expect(reversed.status).toBe(400)
    expect(reversed.headers.get('cache-control')).toBe('no-store')
    expect(await reversed.json()).toEqual({
      error: 'bad_request',
      issues: [{ path: 'asOfTo', message: 'asOfTo must not be before asOf' }],
    })

    // Impossible calendar dates stay schema-level 400s on either bound.
    for (const query of [
      'asOf=2026-02-30&asOfTo=2026-12-10',
      'asOf=2026-12-01&asOfTo=2026-02-30',
    ]) {
      const bad = await app.request(`http://rumaq.test/api/v1/offers?${query}`)
      expect(bad.status, query).toBe(400)
      expect(bad.headers.get('cache-control'), query).toBe('no-store')
    }

    const regionQuery = `regionId=${src.regionId}`
    const rangeRes = await app.request(
      `http://rumaq.test/api/v1/offers?${regionQuery}&asOf=2026-12-01&asOfTo=2026-12-10&limit=50`
    )
    expect(rangeRes.status).toBe(200)
    expect(rangeRes.headers.get('cache-control')).toMatch(/^public,/)
    const rangeEtag = rangeRes.headers.get('etag')
    expect(rangeEtag).toBeTruthy()
    const rangeBody = (await rangeRes.json()) as {
      items: Array<{ offerId: string }>
      meta: { asOf: string; totalVerifiedInScope: number }
    }
    expect(new Set(rangeBody.items.map((o) => o.offerId))).toEqual(
      new Set([early.offerId, late.offerId])
    )
    expect(rangeBody.meta.asOf).toBe('2026-12-01')
    expect(rangeBody.meta.totalVerifiedInScope).toBe(2)

    // Equal bounds behave exactly like a single asOf (body and validator).
    const singleRes = await app.request(
      `http://rumaq.test/api/v1/offers?${regionQuery}&asOf=2026-12-02&limit=50`
    )
    const equalRes = await app.request(
      `http://rumaq.test/api/v1/offers?${regionQuery}&asOf=2026-12-02&asOfTo=2026-12-02&limit=50`
    )
    expect(singleRes.status).toBe(200)
    expect(equalRes.status).toBe(200)
    expect(await equalRes.json()).toEqual(await singleRes.json())
    expect(equalRes.headers.get('etag')).toBe(singleRes.headers.get('etag'))

    // Same start with a different end rotates the ETag and misses a 304.
    const laterRangeRes = await app.request(
      `http://rumaq.test/api/v1/offers?${regionQuery}&asOf=2026-12-01&asOfTo=2026-12-11&limit=50`
    )
    expect(laterRangeRes.status).toBe(200)
    expect(laterRangeRes.headers.get('etag')).not.toBe(rangeEtag)
    const notModified = await app.request(
      `http://rumaq.test/api/v1/offers?${regionQuery}&asOf=2026-12-01&asOfTo=2026-12-10&limit=50`,
      { headers: { 'if-none-match': rangeEtag as string } }
    )
    expect(notModified.status).toBe(304)
    expect(notModified.headers.get('etag')).toBe(rangeEtag)
    const staleValidator = await app.request(
      `http://rumaq.test/api/v1/offers?${regionQuery}&asOf=2026-12-01&asOfTo=2026-12-11&limit=50`,
      { headers: { 'if-none-match': rangeEtag as string } }
    )
    expect(staleValidator.status).toBe(200)
  })

  test('offers storeSourceIds CSV filter: two-store union, combines with storeSourceId, uppercase UUID accepted, invalid CSV 400 (#1354)', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const srcA = await makeSource(db)
    const srcB = await makeSource(db)
    const srcC = await makeSource(db)
    const productA = await makeProduct(db, { name: 'Kopi Toko A', brand: 'Kopi Test' })
    const productB = await makeProduct(db, { name: 'Kopi Toko B', brand: 'Kopi Test' })
    const productC = await makeProduct(db, { name: 'Kopi Toko C', brand: 'Kopi Test' })
    const common = {
      campaignValidDuring: { lower: '2026-12-01', upper: '2026-12-20' },
      validDuring: { lower: '2026-12-01', upper: '2026-12-06' },
      prices: [{ basis: 'shelf' as const, amount: 20000 }],
    }
    const offerA = await makePublishedOffer(db, storage, {
      ...common,
      storeSourceId: srcA.storeSourceId,
      regionId: srcA.regionId,
      productId: productA.productId,
      campaignTitle: 'Katalog Toko A',
      offerSeed: 961,
    })
    const offerB = await makePublishedOffer(db, storage, {
      ...common,
      storeSourceId: srcB.storeSourceId,
      regionId: srcB.regionId,
      productId: productB.productId,
      campaignTitle: 'Katalog Toko B',
      offerSeed: 962,
    })
    const offerC = await makePublishedOffer(db, storage, {
      ...common,
      storeSourceId: srcC.storeSourceId,
      regionId: srcC.regionId,
      productId: productC.productId,
      campaignTitle: 'Katalog Toko C',
      offerSeed: 963,
    })

    const asOfQuery = 'asOf=2026-12-03&limit=50'

    // Two stores in the CSV return the union.
    const unionRes = await app.request(
      `http://rumaq.test/api/v1/offers?storeSourceIds=${srcA.storeSourceId},${srcB.storeSourceId}&${asOfQuery}`
    )
    expect(unionRes.status).toBe(200)
    const unionBody = (await unionRes.json()) as {
      items: Array<{ offerId: string; storeSourceId: string }>
    }
    expect(new Set(unionBody.items.map((o) => o.offerId))).toEqual(
      new Set([offerA.offerId, offerB.offerId])
    )
    expect(
      unionBody.items.every((o) =>
        [srcA.storeSourceId, srcB.storeSourceId].includes(o.storeSourceId)
      )
    ).toBe(true)

    // The single id combines with the CSV list into one deduped filter.
    const combinedRes = await app.request(
      `http://rumaq.test/api/v1/offers?storeSourceId=${srcA.storeSourceId}&storeSourceIds=${srcA.storeSourceId},${srcC.storeSourceId}&${asOfQuery}`
    )
    expect(combinedRes.status).toBe(200)
    const combinedBody = (await combinedRes.json()) as { items: Array<{ offerId: string }> }
    expect(new Set(combinedBody.items.map((o) => o.offerId))).toEqual(
      new Set([offerA.offerId, offerC.offerId])
    )

    // Uppercase UUIDs are accepted like the single param (`v.uuid()`, /iu) and
    // the client `asOptionalUuidCsv` — the `= any(uuid[])` cast is
    // case-insensitive in PostgreSQL.
    const upperRes = await app.request(
      `http://rumaq.test/api/v1/offers?storeSourceIds=${srcB.storeSourceId.toUpperCase()}&${asOfQuery}`
    )
    expect(upperRes.status).toBe(200)
    const upperBody = (await upperRes.json()) as { items: Array<{ offerId: string }> }
    expect(upperBody.items.map((o) => o.offerId)).toEqual([offerB.offerId])

    // Anything that is not a comma-separated UUID list stays a schema 400.
    for (const bad of ['not-a-uuid', `${srcA.storeSourceId},nope`]) {
      const badRes = await app.request(
        `http://rumaq.test/api/v1/offers?storeSourceIds=${encodeURIComponent(bad)}&${asOfQuery}`
      )
      expect(badRes.status, `storeSourceIds=${bad}`).toBe(400)
      expect(badRes.headers.get('cache-control'), `storeSourceIds=${bad}`).toBe('no-store')
      const badBody = (await badRes.json()) as { error: string; issues: unknown[] }
      expect(badBody.error).toBe('bad_request')
      expect(badBody.issues.length).toBeGreaterThan(0)
    }
  })

  test('home asOf/asOfTo window keeps only offers overlapping the range and 400s reversed/missing bounds like offers (#1354)', async () => {
    const db = pgDb()
    const app = makeApp(db)
    const src = await makeSource(db)
    const earlyProduct = await makeProduct(db, { name: 'Gula Awal Bulan', brand: 'Gula Test' })
    const lateProduct = await makeProduct(db, { name: 'Gula Akhir Bulan', brand: 'Gula Test' })
    const early = await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: earlyProduct.productId,
      campaignTitle: 'Katalog Awal',
      campaignValidDuring: { lower: '2026-12-01', upper: '2026-12-13' },
      validDuring: { lower: '2026-12-01', upper: '2026-12-04' }, // Dec 1..3
      prices: [{ basis: 'shelf', amount: 15000 }],
      offerSeed: 971,
    })
    const late = await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: lateProduct.productId,
      campaignTitle: 'Katalog Akhir',
      campaignValidDuring: { lower: '2026-12-01', upper: '2026-12-13' },
      validDuring: { lower: '2026-12-08', upper: '2026-12-13' }, // Dec 8..12
      prices: [{ basis: 'shelf', amount: 17000 }],
      offerSeed: 972,
    })

    const regionQuery = `regionId=${src.regionId}`
    type HomeBody = {
      scope: { verifiedOfferCount: number }
      endingSoon: Array<{ offerId: string }>
    }

    // `asOfTo` requires `asOf`, same cross-field rule as the offers endpoint.
    const missingAsOf = await app.request('http://rumaq.test/api/v1/home?asOfTo=2026-12-10')
    expect(missingAsOf.status).toBe(400)
    expect(missingAsOf.headers.get('cache-control')).toBe('no-store')
    expect(await missingAsOf.json()).toEqual({
      error: 'bad_request',
      issues: [{ path: 'asOfTo', message: 'asOfTo requires asOf' }],
    })

    // A reversed pair is a 400, never a `daterange(lower > upper)` PG error.
    const reversed = await app.request(
      'http://rumaq.test/api/v1/home?asOf=2026-12-10&asOfTo=2026-12-01'
    )
    expect(reversed.status).toBe(400)
    expect(reversed.headers.get('cache-control')).toBe('no-store')
    expect(await reversed.json()).toEqual({
      error: 'bad_request',
      issues: [{ path: 'asOfTo', message: 'asOfTo must not be before asOf' }],
    })

    // The inclusive window keeps both offers (overlap), ordered ending-soon.
    const rangeRes = await app.request(
      `http://rumaq.test/api/v1/home?${regionQuery}&asOf=2026-12-01&asOfTo=2026-12-10`
    )
    expect(rangeRes.status).toBe(200)
    const rangeBody = (await rangeRes.json()) as HomeBody
    expect(rangeBody.scope.verifiedOfferCount).toBe(2)
    expect(rangeBody.endingSoon.map((o) => o.offerId)).toEqual([early.offerId, late.offerId])

    // The single-date anchor before the late offer keeps only the early one.
    const singleRes = await app.request(
      `http://rumaq.test/api/v1/home?${regionQuery}&asOf=2026-12-02`
    )
    expect(singleRes.status).toBe(200)
    const singleBody = (await singleRes.json()) as HomeBody
    expect(singleBody.scope.verifiedOfferCount).toBe(1)
    expect(singleBody.endingSoon.map((o) => o.offerId)).toEqual([early.offerId])
  })

  test('GET /api/v1/market-benchmarks and enriched GET /api/v1/products/:id?area= serve ETag-cached benchmarks under rumaq_readonly while keeping /api/v1/offers lean', async () => {
    const db = pgDb()
    const readonlyApp = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'public-api-ro-test' }),
      ready: readyOk,
      sql: db.readonly,
      provider: stubProvider,
      redirectUri: 'https://rumaq.test/account/callback',
    })

    const [todayRow] = await db.app`
      select (now() at time zone 'Asia/Jakarta')::date::text as today_wib`
    const todayWib = (todayRow as { today_wib: string }).today_wib

    const src = await makeSource(db, { publicVisibility: 'public' })
    const oilProd = await makeProduct(db, {
      name: 'Minyak Goreng MinyakKita Pouch',
      sizeLabel: '2L',
      categorySlug: 'minyak-goreng',
    })
    await db.app`
      update app.products
      set size_value = 2000, size_unit = 'ml'
      where id = ${oilProd.productId}::uuid`
    const offer = await makePublishedOffer(db, storage, {
      storeSourceId: src.storeSourceId,
      regionId: src.regionId,
      productId: oilProd.productId,
      validDuring: { lower: shiftIsoDate(todayWib, -3), upper: shiftIsoDate(todayWib, 4) },
      offerSeed: 901,
    })

    await ingestMarketBenchmarks(db.app, {
      idempotencyKey: 'public-bench-test-1',
      route: '/internal/v1/market-benchmarks/ingest',
      body: {
        sourceRunRef: 'public-test',
        observations: [
          {
            sourceCode: 'info_pangan_jakarta',
            commoditySlug: 'minyakita',
            areaCode: 'dki-jakarta',
            marketTier: 'market_retail',
            observedDate: todayWib,
            priceIdr: 15900,
            prevPriceIdr: 15700,
            sourceRawMinIdr: 2000,
            sourceRawMaxIdr: 450000,
            sourceUrl: 'https://infopangan.jakarta.go.id/api2/v1/public/master-data/commodities',
          },
          {
            sourceCode: 'pihps_bi',
            commoditySlug: 'bawang-merah',
            areaCode: 'kota-depok',
            marketTier: 'market_retail',
            observedDate: todayWib,
            priceIdr: 42000,
            prevPriceIdr: null,
            sourceRawMinIdr: null,
            sourceRawMaxIdr: null,
            sourceUrl: 'https://www.bi.go.id/hargapangan/WebSite/TabelHarga/GetGridDataDaerah',
          },
        ],
      },
    })

    // Invalid area ('nasional') fails schema validation with 400 no-store.
    const badArea = await readonlyApp.request(
      'http://rumaq.test/api/v1/market-benchmarks?area=nasional'
    )
    expect(badArea.status).toBe(400)
    expect(badArea.headers.get('cache-control')).toBe('no-store')

    // Valid Bodetabek query under rumaq_readonly returns ETag + <= 60s s-maxage + fallback metadata.
    const depokRes = await readonlyApp.request(
      `http://rumaq.test/api/v1/market-benchmarks?area=kota-depok&asOf=${todayWib}`
    )
    expect(depokRes.status).toBe(200)
    const cc = depokRes.headers.get('cache-control') ?? ''
    expect(cc).toMatch(/^public, max-age=\d+, s-maxage=\d+/)
    const etag = depokRes.headers.get('etag')
    expect(etag).toMatch(/^W\/"[0-9a-f]{24}"$/)

    const depokBody = (await depokRes.json()) as {
      area: string
      freshness: string
      commodities: Array<{
        slug: string
        retail: {
          priceIdr: number
          isFallbackArea: boolean
          observedAreaCode: string
        } | null
        wholesale: unknown
      }>
    }
    expect(depokBody.area).toBe('kota-depok')
    expect(depokBody.freshness).toBe('fresh')
    expect(JSON.stringify(depokBody)).not.toContain('sourceRawMinIdr')
    expect(JSON.stringify(depokBody)).not.toContain('sourceRawMaxIdr')

    const minyakita = depokBody.commodities.find((c) => c.slug === 'minyakita')!
    expect(minyakita.retail?.isFallbackArea).toBe(true)
    expect(minyakita.retail?.observedAreaCode).toBe('dki-jakarta')
    expect(minyakita.retail?.priceIdr).toBe(15900)
    expect(minyakita.wholesale).toBeNull()

    const notModified = await readonlyApp.request(
      `http://rumaq.test/api/v1/market-benchmarks?area=kota-depok&asOf=${todayWib}`,
      { headers: { 'if-none-match': etag! } }
    )
    expect(notModified.status).toBe(304)

    // Product detail is enriched with unit-scaled marketBenchmark & area-aware ETag.
    const prodDki = await readonlyApp.request(
      `http://rumaq.test/api/v1/products/${oilProd.productId}?asOf=${todayWib}`
    )
    const prodDkiExplicit = await readonlyApp.request(
      `http://rumaq.test/api/v1/products/${oilProd.productId}?area=dki-jakarta&asOf=${todayWib}`
    )
    const prodDepok = await readonlyApp.request(
      `http://rumaq.test/api/v1/products/${oilProd.productId}?area=kota-depok&asOf=${todayWib}`
    )
    expect(prodDki.status).toBe(200)
    expect(prodDkiExplicit.status).toBe(200)
    expect(prodDepok.status).toBe(200)
    expect(prodDkiExplicit.headers.get('etag')).toBe(prodDki.headers.get('etag'))
    expect(prodDepok.headers.get('etag')).not.toBe(prodDki.headers.get('etag'))

    const prodDepokBody = (await prodDepok.json()) as {
      marketBenchmark?: {
        commoditySlug: string
        unitMultiplier: number
        scaledRetailPriceIdr: number
        isFallbackArea: boolean
        observedAreaCode: string
      } | null
    }
    expect(prodDepokBody.marketBenchmark?.commoditySlug).toBe('minyakita')
    expect(prodDepokBody.marketBenchmark?.unitMultiplier).toBe(2)
    expect(prodDepokBody.marketBenchmark?.scaledRetailPriceIdr).toBe(31800)
    expect(prodDepokBody.marketBenchmark?.isFallbackArea).toBe(true)
    expect(prodDepokBody.marketBenchmark?.observedAreaCode).toBe('dki-jakarta')

    // GET /api/v1/offers stays lean, does NOT attach marketBenchmark, and its ETag
    // does NOT churn when market benchmarks update (B1).
    const offersRes = await readonlyApp.request(
      `http://rumaq.test/api/v1/offers?regionId=${src.regionId}&asOf=${todayWib}`
    )
    expect(offersRes.status).toBe(200)
    const offersEtagBefore = offersRes.headers.get('etag')
    const prodEtagBefore = prodDki.headers.get('etag')
    const offersBody = (await offersRes.json()) as {
      items: Array<Record<string, unknown>>
    }
    const targetOffer = offersBody.items.find((o) => o.offerId === offer.offerId)!
    expect(targetOffer).toBeDefined()
    expect('marketBenchmark' in targetOffer).toBe(false)

    await ingestMarketBenchmarks(db.app, {
      idempotencyKey: 'public-bench-test-2',
      route: '/internal/v1/market-benchmarks/ingest',
      body: {
        sourceRunRef: 'public-test-price-bump',
        observations: [
          {
            sourceCode: 'info_pangan_jakarta',
            commoditySlug: 'minyakita',
            areaCode: 'dki-jakarta',
            marketTier: 'market_retail',
            observedDate: todayWib,
            priceIdr: 16100,
            prevPriceIdr: 15900,
            sourceRawMinIdr: null,
            sourceRawMaxIdr: null,
            sourceUrl: 'https://infopangan.jakarta.go.id/api2/v1/public/master-data/commodities',
          },
        ],
      },
    })

    const offersAfter = await readonlyApp.request(
      `http://rumaq.test/api/v1/offers?regionId=${src.regionId}&asOf=${todayWib}`
    )
    expect(offersAfter.headers.get('etag')).toBe(offersEtagBefore)

    const prodAfter = await readonlyApp.request(
      `http://rumaq.test/api/v1/products/${oilProd.productId}?asOf=${todayWib}`
    )
    expect(prodAfter.headers.get('etag')).not.toBe(prodEtagBefore)
  })

  test('GET /api/v1/market-benchmarks/:slug serves 7/30/90d history under rumaq_readonly with Bodetabek fallback, ETag 304, and 404/400 validation', async () => {
    const db = pgDb()
    const readonlyApp = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'public-api-ro-detail-test' }),
      ready: readyOk,
      sql: db.readonly,
      provider: stubProvider,
      redirectUri: 'https://rumaq.test/account/callback',
    })

    const [todayRow] = await db.app`
      select (now() at time zone 'Asia/Jakarta')::date::text as today_wib`
    const todayWib = (todayRow as { today_wib: string }).today_wib
    const dayMinus10 = shiftIsoDate(todayWib, -10)
    const dayMinus2 = shiftIsoDate(todayWib, -2)

    await ingestMarketBenchmarks(db.app, {
      idempotencyKey: 'public-bench-detail-1',
      route: '/internal/v1/market-benchmarks/ingest',
      body: {
        sourceRunRef: 'public-detail-test',
        observations: [
          {
            sourceCode: 'pihps_bi',
            commoditySlug: 'cabai-merah-keriting',
            areaCode: 'dki-jakarta',
            marketTier: 'market_retail',
            observedDate: dayMinus10,
            priceIdr: 65000,
            prevPriceIdr: null,
            sourceRawMinIdr: 40000,
            sourceRawMaxIdr: 85000,
            sourceUrl: 'https://www.bi.go.id/hargapangan',
          },
          {
            sourceCode: 'pihps_bi',
            commoditySlug: 'cabai-merah-keriting',
            areaCode: 'dki-jakarta',
            marketTier: 'market_retail',
            observedDate: dayMinus2,
            priceIdr: 60000,
            prevPriceIdr: 65000,
            sourceRawMinIdr: 40000,
            sourceRawMaxIdr: 80000,
            sourceUrl: 'https://www.bi.go.id/hargapangan',
          },
          {
            sourceCode: 'pihps_bi',
            commoditySlug: 'cabai-merah-keriting',
            areaCode: 'dki-jakarta',
            marketTier: 'market_wholesale',
            observedDate: dayMinus2,
            priceIdr: 49000,
            prevPriceIdr: null,
            sourceRawMinIdr: null,
            sourceRawMaxIdr: null,
            sourceUrl: 'https://www.bi.go.id/hargapangan',
          },
          {
            sourceCode: 'pihps_bi',
            commoditySlug: 'cabai-merah-keriting',
            areaCode: 'kota-depok',
            marketTier: 'market_retail',
            observedDate: todayWib,
            priceIdr: 58400,
            prevPriceIdr: 60000,
            sourceRawMinIdr: null,
            sourceRawMaxIdr: null,
            sourceUrl: 'https://www.bi.go.id/hargapangan',
          },
          // Out-of-band price must be quarantined and excluded from history
          {
            sourceCode: 'info_pangan_jakarta',
            commoditySlug: 'cabai-merah-keriting',
            areaCode: 'dki-jakarta',
            marketTier: 'market_retail',
            observedDate: todayWib,
            priceIdr: 999999,
            prevPriceIdr: null,
            sourceRawMinIdr: null,
            sourceRawMaxIdr: null,
            sourceUrl: 'https://infopangan.jakarta.go.id/api2/v1/public/master-data/commodities',
          },
        ],
      },
    })

    // Validation failures -> 400 no-store
    const badDays = await readonlyApp.request(
      'http://rumaq.test/api/v1/market-benchmarks/cabai-merah-keriting?days=14'
    )
    expect(badDays.status).toBe(400)
    expect(badDays.headers.get('cache-control')).toBe('no-store')

    const badArea = await readonlyApp.request(
      'http://rumaq.test/api/v1/market-benchmarks/cabai-merah-keriting?area=bandung'
    )
    expect(badArea.status).toBe(400)

    const badSlug = await readonlyApp.request(
      'http://rumaq.test/api/v1/market-benchmarks/BAD_SLUG!'
    )
    expect(badSlug.status).toBe(400)

    // Unknown valid slug -> 404 not_found
    const missingSlug = await readonlyApp.request(
      'http://rumaq.test/api/v1/market-benchmarks/komoditas-tidak-ada'
    )
    expect(missingSlug.status).toBe(404)
    expect(missingSlug.headers.get('cache-control')).toBe('no-store')

    // 7d window excludes dayMinus10, shows dayMinus2 DKI fallback + todayWib native Depok
    const res7 = await readonlyApp.request(
      `http://rumaq.test/api/v1/market-benchmarks/cabai-merah-keriting?area=kota-depok&days=7&asOf=${todayWib}`
    )
    expect(res7.status).toBe(200)
    const etag = res7.headers.get('etag')
    expect(etag).toMatch(/^W\/"[0-9a-f]{24}"$/)
    expect(res7.headers.get('cache-control') ?? '').toMatch(/^public, max-age=\d+, s-maxage=\d+/)

    const body7 = (await res7.json()) as {
      days: number
      area: string
      commodity: { slug: string }
      history: Array<{
        observedDate: string
        retailPriceIdr: number | null
        wholesalePriceIdr: number | null
        isFallbackArea: boolean
      }>
    }
    expect(body7.days).toBe(7)
    expect(body7.area).toBe('kota-depok')
    expect(body7.commodity.slug).toBe('cabai-merah-keriting')
    expect(JSON.stringify(body7)).not.toContain('sourceRawMinIdr')
    expect(JSON.stringify(body7)).not.toContain('sourceRawMaxIdr')
    expect(JSON.stringify(body7)).not.toContain('999999')
    expect(body7.history).toEqual([
      {
        observedDate: dayMinus2,
        retailPriceIdr: 60000,
        wholesalePriceIdr: null,
        isFallbackArea: true,
      },
      {
        observedDate: todayWib,
        retailPriceIdr: 58400,
        wholesalePriceIdr: null,
        isFallbackArea: false,
      },
    ])

    // 30d window includes dayMinus10 in ascending order
    const res30 = await readonlyApp.request(
      `http://rumaq.test/api/v1/market-benchmarks/cabai-merah-keriting?area=kota-depok&days=30&asOf=${todayWib}`
    )
    expect(res30.status).toBe(200)
    const body30 = (await res30.json()) as {
      days: number
      history: Array<{ observedDate: string }>
    }
    expect(body30.days).toBe(30)
    expect(body30.history.map((p) => p.observedDate)).toEqual([dayMinus10, dayMinus2, todayWib])

    // ETag 304 conditional request
    const notModified = await readonlyApp.request(
      `http://rumaq.test/api/v1/market-benchmarks/cabai-merah-keriting?area=kota-depok&days=7&asOf=${todayWib}`,
      { headers: { 'if-none-match': etag! } }
    )
    expect(notModified.status).toBe(304)
  })
})
