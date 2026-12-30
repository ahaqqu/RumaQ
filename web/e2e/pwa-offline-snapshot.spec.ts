import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page, type Route } from '@playwright/test'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from '../src/fixtures'
import { PUBLIC_SNAPSHOT_STORAGE_KEY, nextWibMidnightAfter } from '../src/lib/pwa/public-snapshot'
import { formatWibShortDateTime } from '../src/lib/truth-formatters'
import { readUndersizedTouchTargets } from './a1-helpers'
import { E2E_LOCALES, gotoWithLocale, type E2ELocale } from './helpers'
import { copy } from './i18n'

const PREVIEW_ROOT = resolve(import.meta.dirname, '..', 'test-results', 'w4-1130-preview')
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']

const VIEWPORTS = [
  { label: '360', width: 360, height: 800 },
  { label: '390', width: 390, height: 844 },
] as const

const LOCALES = E2E_LOCALES

const AGED_SAVED_AT = '2026-12-01T02:15:00.000Z'
const AGED_FRESH_UNTIL = '2026-12-01T17:00:00.000Z'
const FIXED_CLOCK_ISO = '2026-12-30T03:00:00.000Z'
const FUTURE_TRANSITION_ISO = '2026-12-30T03:30:00.000Z'
const DATED_HOME_OFFER_NAME = 'Dated Home Offer'
const DATED_PROMO_OFFER_NAME = 'Dated Promo Offer'

type ApiMode = 'online' | 'abort' | 'delayed'

interface PublicApiRequest {
  path: string
  asOf: string | null
  asOfTo: string | null
}

interface PublicApiController {
  setMode(mode: ApiMode): void
  releaseDelayed(): void
  requests: PublicApiRequest[]
}

interface SnapshotSliceLike {
  savedAt: string
  freshUntil: string
  requestAsOf: string | null
  data: unknown
}

interface SnapshotRecordLike {
  v: number
  regionId: string | null
  meta: SnapshotSliceLike | null
  home: SnapshotSliceLike | null
  offers: SnapshotSliceLike | null
}

function fixturePayloads() {
  const fixture = getCatalogFixture('partial-total')
  const home = fixture.homeByRegion[FIXTURE_REGION_JKT_ID]
  const baseOffers = fixture.offersByRegion[FIXTURE_REGION_JKT_ID]
  const offers = {
    ...baseOffers,
    // Keep a next page so online Promos shows load-more and snapshot serving
    // must hide it even though pageInfo.hasMore stays true.
    pageInfo: { ...baseOffers.pageInfo, hasMore: true, nextCursor: 'cursor-2' },
  }
  return { fixture, home, offers }
}

async function stubPublicApi(
  page: Page,
  options: { nextTransitionAt?: string } = {}
): Promise<PublicApiController> {
  const { fixture, home, offers } = fixturePayloads()
  let mode: ApiMode = 'online'
  let nextTransitionAt = options.nextTransitionAt
  let delayedResolvers: Array<() => void> = []
  const requests: PublicApiRequest[] = []

  const applyTransition = <T extends { nextTransitionAt: string }>(payload: T): T =>
    nextTransitionAt ? { ...payload, nextTransitionAt } : payload

  const requestInfo = (url: URL): PublicApiRequest => ({
    path: url.pathname,
    asOf: url.searchParams.get('asOf'),
    asOfTo: url.searchParams.get('asOfTo'),
  })

  const handle = async (route: Route, payload: () => unknown) => {
    if (mode === 'delayed') {
      await new Promise<void>((resolveDelay) => {
        delayedResolvers.push(resolveDelay)
      })
      await route.abort('internetdisconnected').catch(() => undefined)
      return
    }
    if (mode === 'abort') {
      await route.abort('internetdisconnected')
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(payload()),
    })
  }

  await page.route('**/api/v1/meta*', async (route) => {
    const info = requestInfo(new URL(route.request().url()))
    await handle(route, () =>
      applyTransition(
        info.asOf
          ? {
              ...fixture.meta,
              asOf: info.asOf,
              promoRange: { from: '2026-12-01', to: '2026-12-31' },
              enabledPublicStoreCount: fixture.meta.enabledPublicStoreCount + 1,
            }
          : { ...fixture.meta }
      )
    )
    requests.push(info)
  })
  await page.route('**/api/v1/home*', async (route) => {
    const info = requestInfo(new URL(route.request().url()))
    await handle(route, () => {
      if (!info.asOf) {
        return {
          ...home,
          scope: applyTransition({ ...home.scope }),
        }
      }
      const renameOffer = (offer: (typeof home.topDiscount)[number]) => ({
        ...offer,
        product: { ...offer.product, name: DATED_HOME_OFFER_NAME },
      })
      return {
        ...home,
        scope: applyTransition({
          ...home.scope,
          asOf: info.asOf,
          verifiedOfferCount: home.scope.verifiedOfferCount + 1,
          productCount: home.scope.productCount + 1,
        }),
        topDiscount: home.topDiscount.map(renameOffer),
        endingSoon: home.endingSoon.map(renameOffer),
        newlyApproved: home.newlyApproved.map(renameOffer),
      }
    })
    requests.push(info)
  })
  await page.route('**/api/v1/offers*', async (route) => {
    const url = new URL(route.request().url())
    const info = requestInfo(url)
    const isNextPage = url.searchParams.has('cursor')
    await handle(route, () => {
      if (isNextPage) {
        return {
          ...offers,
          items: [],
          pageInfo: { ...offers.pageInfo, hasMore: false, nextCursor: null },
          meta: applyTransition({ ...offers.meta }),
        }
      }
      if (info.asOf) {
        return {
          ...offers,
          items: offers.items.map((offer) => ({
            ...offer,
            product: { ...offer.product, name: DATED_PROMO_OFFER_NAME },
          })),
          pageInfo: { ...offers.pageInfo, hasMore: false, nextCursor: null },
          meta: applyTransition({
            ...offers.meta,
            asOf: info.asOf,
            totalVerifiedInScope: offers.items.length,
          }),
        }
      }
      return {
        ...offers,
        meta: applyTransition({ ...offers.meta }),
      }
    })
    requests.push(info)
  })

  return {
    setMode(nextMode) {
      mode = nextMode
    },
    releaseDelayed() {
      const pending = delayedResolvers
      delayedResolvers = []
      for (const release of pending) release()
    },
    requests,
  }
}

function buildSnapshotRecord(options: {
  savedAt: string
  freshUntil: string
  regionId?: string | null
  offersHasMore?: boolean
}): SnapshotRecordLike {
  const { fixture, home, offers } = fixturePayloads()
  const offersData = options.offersHasMore
    ? offers
    : {
        ...offers,
        pageInfo: { ...offers.pageInfo, hasMore: false, nextCursor: null },
      }
  return {
    v: 1,
    regionId: options.regionId ?? null,
    meta: {
      savedAt: options.savedAt,
      freshUntil: options.freshUntil,
      requestAsOf: null,
      data: fixture.meta,
    },
    home: {
      savedAt: options.savedAt,
      freshUntil: options.freshUntil,
      requestAsOf: null,
      data: home,
    },
    offers: {
      savedAt: options.savedAt,
      freshUntil: options.freshUntil,
      requestAsOf: null,
      data: offersData,
    },
  }
}

function freshSnapshotRecord(options: { offersHasMore?: boolean } = {}): SnapshotRecordLike {
  const now = Date.now()
  return buildSnapshotRecord({
    savedAt: new Date(now - 5 * 60_000).toISOString(),
    freshUntil: new Date(now + 60 * 60_000).toISOString(),
    offersHasMore: options.offersHasMore,
  })
}

function agedSnapshotRecord(): SnapshotRecordLike {
  return buildSnapshotRecord({
    savedAt: AGED_SAVED_AT,
    freshUntil: AGED_FRESH_UNTIL,
    offersHasMore: true,
  })
}

async function openWithSnapshot(
  page: Page,
  path: string,
  locale: E2ELocale,
  record: SnapshotRecordLike | null
): Promise<void> {
  // Load a same-origin response first so localStorage is writable regardless of
  // which route the previous state left loaded, then boot the app at the target.
  await page.goto('/healthz', { waitUntil: 'domcontentloaded' })
  await page.evaluate(
    ({ key, value }) => {
      if (value === null) {
        window.localStorage.removeItem(key)
      } else {
        window.localStorage.setItem(key, JSON.stringify(value))
      }
    },
    { key: PUBLIC_SNAPSHOT_STORAGE_KEY, value: record }
  )
  await gotoWithLocale(page, path, locale)
}

async function readSnapshotRecord(page: Page): Promise<SnapshotRecordLike | null> {
  return page.evaluate((key) => {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as SnapshotRecordLike) : null
  }, PUBLIC_SNAPSHOT_STORAGE_KEY)
}

async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const geometry = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(
    geometry.scrollWidth,
    `horizontal overflow at ${label}: scrollWidth=${geometry.scrollWidth} innerWidth=${geometry.innerWidth}`
  ).toBeLessThanOrEqual(geometry.innerWidth)
}

async function expectZeroCriticalOrSerious(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const severe = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious'
  )
  expect(
    severe,
    `Expected 0 critical/serious axe violations on ${label}, found:\n${JSON.stringify(severe, null, 2)}`
  ).toEqual([])
}

async function expectTouchTargets44(page: Page, label: string): Promise<void> {
  const undersized = await readUndersizedTouchTargets(page)
  expect(undersized, `undersized touch targets at ${label}`).toEqual([])
}

async function capture(
  page: Page,
  viewportLabel: string,
  locale: E2ELocale,
  name: string
): Promise<void> {
  const dir = resolve(PREVIEW_ROOT, viewportLabel, locale)
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: resolve(dir, `${name}.png`), fullPage: true })
}

const COPY: Record<
  E2ELocale,
  {
    offlineTitle: string
    neverSaved: string
    retry: string
    checking: string
    loadMore: string
  }
> = {
  id: {
    offlineTitle: copy('id', 'states.offline.title'),
    neverSaved: copy('id', 'pwa.snapshot.neverSaved'),
    retry: copy('id', 'common.retry'),
    checking: copy('id', 'pwa.snapshot.checking'),
    loadMore: copy('id', 'common.loadMore'),
  },
  en: {
    offlineTitle: copy('en', 'states.offline.title'),
    neverSaved: copy('en', 'pwa.snapshot.neverSaved'),
    retry: copy('en', 'common.retry'),
    checking: copy('en', 'pwa.snapshot.checking'),
    loadMore: copy('en', 'common.loadMore'),
  },
}

async function expectBannerLayout(
  page: Page,
  location: 'home' | 'promos',
  viewport: (typeof VIEWPORTS)[number],
  locale: E2ELocale,
  label: string
): Promise<void> {
  const banner = page.getByTestId('offline-snapshot-banner')
  await expect(banner).toBeVisible()
  await expect(banner).toHaveAttribute('role', 'status')
  await expect(banner).toHaveAttribute('aria-live', 'polite')
  await expect(banner.getByRole('heading', { level: 2 })).toHaveText(COPY[locale].offlineTitle)
  await expect(banner.locator('.lucide-wifi-off')).not.toHaveCount(0)

  if (location === 'home') {
    const hero = page.locator('[aria-labelledby="home-hero-heading"]')
    const [heroBox, bannerBox] = await Promise.all([hero.boundingBox(), banner.boundingBox()])
    expect(heroBox, `missing Home hero at ${label}`).not.toBeNull()
    expect(bannerBox, `missing offline banner at ${label}`).not.toBeNull()
    expect(bannerBox!.y, `Home banner must sit below the hero at ${label}`).toBeGreaterThanOrEqual(
      heroBox!.y + heroBox!.height - 1
    )
  } else {
    const search = page.locator('.a1-searchwrap').first()
    const slab = page.locator('section.a1-slab').first()
    const [searchBox, bannerBox, slabBox] = await Promise.all([
      search.boundingBox(),
      banner.boundingBox(),
      slab.boundingBox(),
    ])
    expect(searchBox, `missing Promos search at ${label}`).not.toBeNull()
    expect(bannerBox, `missing Promos banner at ${label}`).not.toBeNull()
    expect(slabBox, `missing Promos filter slab at ${label}`).not.toBeNull()
    expect(
      bannerBox!.y,
      `Promos banner must sit below the sticky search at ${label}`
    ).toBeGreaterThanOrEqual(searchBox!.y + searchBox!.height - 1)
    expect(
      bannerBox!.y + bannerBox!.height,
      `Promos banner must sit above the filter slab at ${label}`
    ).toBeLessThanOrEqual(slabBox!.y + 1)
  }

  const metrics = await banner.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return {
      display: window.getComputedStyle(el).display,
      flexWrap: window.getComputedStyle(el).flexWrap,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      left: rect.left,
      right: rect.right,
    }
  })
  expect(metrics.display, `banner flex display at ${label}`).toBe('flex')
  expect(metrics.flexWrap, `banner must allow wrapping at ${label}`).toBe('wrap')
  expect(metrics.scrollWidth, `banner content overflow at ${label}`).toBeLessThanOrEqual(
    metrics.clientWidth + 1
  )
  expect(metrics.left, `banner left edge at ${label}`).toBeGreaterThanOrEqual(0)
  expect(metrics.right, `banner right edge at ${label}`).toBeLessThanOrEqual(viewport.width + 0.5)

  const retry = banner.getByRole('button', { name: COPY[locale].retry })
  const [textBox, buttonBox, bannerBox] = await Promise.all([
    banner.locator('h2').locator('..').boundingBox(),
    retry.boundingBox(),
    banner.boundingBox(),
  ])
  expect(textBox).not.toBeNull()
  expect(buttonBox).not.toBeNull()
  expect(bannerBox).not.toBeNull()
  expect(buttonBox!.width, `retry width < 44 at ${label}`).toBeGreaterThanOrEqual(43.5)
  expect(buttonBox!.height, `retry height < 44 at ${label}`).toBeGreaterThanOrEqual(43.5)
  expect(buttonBox!.x, `retry outside banner left at ${label}`).toBeGreaterThanOrEqual(
    bannerBox!.x - 0.5
  )
  expect(
    buttonBox!.x + buttonBox!.width,
    `retry outside banner right at ${label}`
  ).toBeLessThanOrEqual(bannerBox!.x + bannerBox!.width + 0.5)
  expect(
    buttonBox!.y + buttonBox!.height,
    `retry below banner bottom at ${label}`
  ).toBeLessThanOrEqual(bannerBox!.y + bannerBox!.height + 0.5)
  if (viewport.label === '360') {
    // At 360px the gold retry wraps below the message instead of squeezing or
    // overflowing the card.
    expect(
      buttonBox!.y,
      `retry should wrap below the banner text at 360 (${label})`
    ).toBeGreaterThanOrEqual(textBox!.y + textBox!.height - 2)
  }
}

test.describe('PWA offline public snapshot (#1130, #1141)', () => {
  test('writes fresh public slices on success using a future nextTransitionAt', async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date(FIXED_CLOCK_ISO))
    await stubPublicApi(page, { nextTransitionAt: FUTURE_TRANSITION_ISO })

    await gotoWithLocale(page, '/', 'id')
    await expect(page.getByTestId('offer-tile').first()).toBeVisible()
    await expect
      .poll(async () => (await readSnapshotRecord(page))?.home?.savedAt ?? null)
      .toBe(FIXED_CLOCK_ISO)

    await gotoWithLocale(page, '/promos', 'id')
    await expect(page.getByTestId('offer-tile').first()).toBeVisible()
    await expect
      .poll(async () => (await readSnapshotRecord(page))?.offers?.savedAt ?? null)
      .toBe(FIXED_CLOCK_ISO)

    const record = await readSnapshotRecord(page)
    expect(record).not.toBeNull()
    expect(record!.v).toBe(1)
    expect(record!.regionId).toBeNull()
    for (const slice of [record!.meta, record!.home, record!.offers]) {
      expect(slice).not.toBeNull()
      expect(slice!.savedAt).toBe(FIXED_CLOCK_ISO)
      expect(slice!.requestAsOf).toBeNull()
      // The future server transition (30 min after the fixed save) is earlier
      // than the first WIB midnight (17:00Z), so it bounds freshness.
      expect(slice!.freshUntil).toBe(FUTURE_TRANSITION_ISO)
      expect(slice!.freshUntil).not.toBe(
        new Date(nextWibMidnightAfter(Date.parse(slice!.savedAt))).toISOString()
      )
    }
  })

  test('serves the fresh Home snapshot offline via SW, audits Cache Storage, and hides the banner only after a live retry', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const controller = await stubPublicApi(page)

    await gotoWithLocale(page, '/', 'id')
    await expect(page.getByTestId('offer-tile').first()).toBeVisible()

    // Wait for the real service worker to activate and then reload so it
    // controls the document; Cache Storage is populated by precache only.
    const swStatus = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return { supported: false, active: false }
      const reg = await navigator.serviceWorker.ready
      return { supported: true, active: Boolean(reg.active) }
    })
    expect(swStatus).toEqual({ supported: true, active: true })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect
      .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
      .toBe(true)
    await expect(page.getByTestId('offer-tile').first()).toBeVisible()
    await expect
      .poll(async () => (await readSnapshotRecord(page))?.home?.savedAt ?? null)
      .not.toBeNull()

    // Visit Promos online so the public offers/meta requests are also made
    // before auditing Cache Storage.
    await page.goto('/promos', { waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('offer-tile').first()).toBeVisible()
    await expect
      .poll(async () => (await readSnapshotRecord(page))?.offers?.savedAt ?? null)
      .not.toBeNull()

    const auditCache = async () =>
      page.evaluate(async () => {
        const names = await caches.keys()
        const urls: string[] = []
        for (const name of names) {
          const cache = await caches.open(name)
          for (const request of await cache.keys()) {
            urls.push(request.url)
          }
        }
        return { names, urls }
      })

    const onlineAudit = await auditCache()
    expect(onlineAudit.names.length).toBeGreaterThan(0)
    const forbiddenOnline = onlineAudit.urls.filter((entry) =>
      /\/(api|account|internal|admin)(\/|$)|\.json(\?|$)/i.test(new URL(entry).pathname)
    )
    expect(
      forbiddenOnline,
      `Forbidden private/API/JSON URLs cached in SW: ${forbiddenOnline.join(', ')}`
    ).toEqual([])

    // Back online Home, then seed a fresh save and go offline.
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('offer-tile').first()).toBeVisible()
    await expect
      .poll(async () => (await readSnapshotRecord(page))?.home?.savedAt ?? null)
      .not.toBeNull()
    const freshRecord = await readSnapshotRecord(page)
    const savedAt = freshRecord!.home!.savedAt
    const expectedSavedLabel = formatWibShortDateTime(savedAt, 'id')

    // Fail the mocked public API as well as the browser network so the offline
    // reload below is answered only by the fresh device snapshot.
    controller.setMode('abort')
    await context.setOffline(true)
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    const banner = page.getByTestId('offline-snapshot-banner')
    await expect(banner).toBeVisible()
    await expect(banner.getByRole('heading', { level: 2 })).toHaveText(COPY.id.offlineTitle)
    await expect(banner).toContainText(
      copy('id', 'pwa.snapshot.bannerBody', { savedAt: expectedSavedLabel })
    )
    await expect(banner).toContainText(expectedSavedLabel)
    await expect(page.getByTestId('offer-tile').first()).toBeVisible()
    expect(await page.evaluate(() => navigator.onLine)).toBe(false)
    // Serving the snapshot must not perform a live fetch/write.
    expect((await readSnapshotRecord(page))!.home!.savedAt).toBe(savedAt)
    // Banner timestamp is the device save time; the hero keeps the server
    // checkedAt from the snapshot payload.
    const hero = page.locator('[aria-labelledby="home-hero-heading"]')
    await expect(hero).toContainText(
      formatWibShortDateTime(fixturePayloads().home.scope.lastCheckedAt!, 'id')
    )
    await expectNoHorizontalOverflow(page, 'offline Home via SW')

    const offlineAudit = await auditCache()
    const forbiddenOffline = offlineAudit.urls.filter((entry) =>
      /\/(api|account|internal|admin)(\/|$)|\.json(\?|$)/i.test(new URL(entry).pathname)
    )
    expect(forbiddenOffline).toEqual([])

    // Retry succeeds only when a live fetch succeeds: while the network is back
    // but the API still fails (and any reconnect refetch fails), the snapshot
    // banner remains; the successful retry then hides it.
    await context.setOffline(false)
    controller.setMode('abort')
    await expect(banner).toBeVisible()
    await banner.getByRole('button', { name: COPY.id.retry }).click()
    await expect(banner).toBeVisible()
    await expect(banner.getByRole('button', { name: COPY.id.retry })).toBeEnabled()
    expect((await readSnapshotRecord(page))!.home!.savedAt).toBe(savedAt)
    controller.setMode('online')
    await banner.getByRole('button', { name: COPY.id.retry }).click()
    await expect(banner).toHaveCount(0)
    await expect(page.getByTestId('offer-tile').first()).toBeVisible()
    await expect
      .poll(async () => (await readSnapshotRecord(page))?.home?.savedAt ?? null)
      .not.toBe(savedAt)
  })

  test('fixture mode disables snapshot read and write, keeping ?fixture=offline deterministic', async ({
    page,
  }) => {
    const seeded = freshSnapshotRecord()
    await page.goto('/healthz', { waitUntil: 'domcontentloaded' })
    await page.evaluate(
      ({ key, value }) => window.localStorage.setItem(key, JSON.stringify(value)),
      { key: PUBLIC_SNAPSHOT_STORAGE_KEY, value: seeded }
    )
    const before = await page.evaluate(
      (key) => window.localStorage.getItem(key),
      PUBLIC_SNAPSHOT_STORAGE_KEY
    )

    for (const path of ['/?fixture=offline', '/promos?fixture=offline']) {
      await gotoWithLocale(page, path, 'id')
      const panel = page.locator('section[role="status"]').first()
      await expect(panel).toBeVisible()
      await expect(panel.getByRole('heading', { name: COPY.id.offlineTitle })).toBeVisible()
      await expect(page.getByTestId('offline-snapshot-banner')).toHaveCount(0)
      await expect(page.getByTestId('offer-tile')).toHaveCount(0)
      await expect(page.getByTestId('offline-last-saved')).toContainText(COPY.id.neverSaved)
      const after = await page.evaluate(
        (key) => window.localStorage.getItem(key),
        PUBLIC_SNAPSHOT_STORAGE_KEY
      )
      expect(after, `fixture offline must not modify the snapshot (${path})`).toBe(before)
    }

    // Clear the seeded record, then prove fixture success does not write one.
    await page.goto('/healthz', { waitUntil: 'domcontentloaded' })
    await page.evaluate((key) => window.localStorage.removeItem(key), PUBLIC_SNAPSHOT_STORAGE_KEY)
    for (const path of ['/?fixture=partial-total', '/promos?fixture=partial-total']) {
      await gotoWithLocale(page, path, 'id')
      await expect(page.getByTestId('offer-tile').first()).toBeVisible()
      expect(
        await page.evaluate((key) => window.localStorage.getItem(key), PUBLIC_SNAPSHOT_STORAGE_KEY),
        `fixture success must not write a snapshot (${path})`
      ).toBeNull()
    }
  })

  test('date-filtered Home snapshots are not served for the default view', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const controller = await stubPublicApi(page)
    const date = '2026-12-05'

    // Save a default Home snapshot first.
    await gotoWithLocale(page, '/', 'id')
    await expect(page.getByTestId('offer-tile').first()).toBeVisible()
    await expect
      .poll(async () => (await readSnapshotRecord(page))?.home?.savedAt ?? null)
      .not.toBeNull()
    expect((await readSnapshotRecord(page))!.home!.requestAsOf).toBeNull()

    // Viewing a dated Home overwrites the single home slot with that date's identity.
    await gotoWithLocale(page, `/?date=${date}`, 'id')
    await expect(page.getByText(DATED_HOME_OFFER_NAME).first()).toBeVisible()
    await expect
      .poll(async () => {
        const slice = (await readSnapshotRecord(page))?.home
        return slice ? slice.requestAsOf : 'missing'
      })
      .toBe(date)
    const datedRecord = await readSnapshotRecord(page)
    expect((datedRecord!.home!.data as { scope: { asOf: string } }).scope.asOf).toBe(date)

    // Offline default view must not serve the dated slice (wrong day's tiles/counts).
    controller.setMode('abort')
    await gotoWithLocale(page, '/', 'id')
    const panel = page.locator('section[role="status"]').first()
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('heading', { level: 2 })).toHaveText(COPY.id.offlineTitle)
    await expect(page.getByTestId('offline-snapshot-banner')).toHaveCount(0)
    await expect(page.getByTestId('offer-tile')).toHaveCount(0)
    await expect(page.getByTestId('offline-last-saved')).toContainText(COPY.id.neverSaved)
    await expect(page.getByText(DATED_HOME_OFFER_NAME)).toHaveCount(0)

    // The exact dated view still serves its own matching snapshot offline.
    await gotoWithLocale(page, `/?date=${date}`, 'id')
    await expect(page.getByTestId('offline-snapshot-banner')).toBeVisible()
    await expect(page.getByText(DATED_HOME_OFFER_NAME).first()).toBeVisible()
  })

  test('date-filtered Promos meta and offers are not persisted or served for the default view', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const controller = await stubPublicApi(page)
    const date = '2026-12-05'
    const rangeTo = '2026-12-08'

    // Default Promos saves shared meta + offers with scope-less identity.
    await gotoWithLocale(page, '/promos', 'id')
    await expect(page.getByTestId('offer-tile').first()).toBeVisible()
    await expect
      .poll(async () => (await readSnapshotRecord(page))?.offers?.savedAt ?? null)
      .not.toBeNull()
    await expect
      .poll(async () => (await readSnapshotRecord(page))?.meta?.savedAt ?? null)
      .not.toBeNull()
    await expect
      .poll(() =>
        controller.requests.some(
          (request) => request.path === '/api/v1/meta' && request.asOf === null
        )
      )
      .toBe(true)
    const baseline = await readSnapshotRecord(page)
    expect(baseline!.meta!.requestAsOf).toBeNull()
    expect(baseline!.offers!.requestAsOf).toBeNull()

    // Single-date Promos fetches date-specific meta/offers; meta persistence is
    // gated to scope-less reads so the shared slices must stay untouched.
    await gotoWithLocale(page, `/promos?date=${date}`, 'id')
    await expect(page.getByText(DATED_PROMO_OFFER_NAME).first()).toBeVisible()
    await expect
      .poll(() =>
        controller.requests.some(
          (request) => request.path === '/api/v1/meta' && request.asOf === date
        )
      )
      .toBe(true)
    const afterDate = await readSnapshotRecord(page)
    expect(afterDate!.meta).toEqual(baseline!.meta)
    expect(afterDate!.offers).toEqual(baseline!.offers)

    // Range-filtered Promos follows the same gate and leaves the record untouched.
    const datedMetaRequests = controller.requests.filter(
      (request) => request.path === '/api/v1/meta' && request.asOf === date
    ).length
    await gotoWithLocale(page, `/promos?date=${date}&dateTo=${rangeTo}`, 'id')
    await expect(page.getByText(DATED_PROMO_OFFER_NAME).first()).toBeVisible()
    await expect
      .poll(() =>
        controller.requests.some(
          (request) =>
            request.path === '/api/v1/offers' && request.asOf === date && request.asOfTo === rangeTo
        )
      )
      .toBe(true)
    await expect
      .poll(
        () =>
          controller.requests.filter(
            (request) => request.path === '/api/v1/meta' && request.asOf === date
          ).length
      )
      .toBeGreaterThan(datedMetaRequests)
    const afterRange = await readSnapshotRecord(page)
    expect(afterRange!.meta).toEqual(baseline!.meta)
    expect(afterRange!.offers).toEqual(baseline!.offers)

    // Offline default Promos serves only the default snapshot, never dated meta.
    controller.setMode('abort')
    await gotoWithLocale(page, '/promos', 'id')
    await expect(page.getByTestId('offline-snapshot-banner')).toBeVisible()
    await expect(page.getByTestId('offer-tile').first()).toBeVisible()
    await expect(page.getByText(DATED_PROMO_OFFER_NAME)).toHaveCount(0)

    // Offline date-filtered Promos keeps the offline panel without snapshot tiles,
    // banner or last-saved line.
    await gotoWithLocale(page, `/promos?date=${date}`, 'id')
    const panel = page.locator('section[role="status"]').first()
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('heading', { level: 2 })).toHaveText(COPY.id.offlineTitle)
    await expect(page.getByTestId('offline-snapshot-banner')).toHaveCount(0)
    await expect(page.getByTestId('offer-tile')).toHaveCount(0)
    await expect(page.getByTestId('offline-last-saved')).toHaveCount(0)
  })

  for (const viewport of VIEWPORTS) {
    for (const locale of LOCALES) {
      test(`snapshot states, screenshots, axe and overflow at ${viewport.label} (${locale})`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        const pageErrors: string[] = []
        page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error)))
        const controller = await stubPublicApi(page)
        controller.setMode('abort')
        const labelRoot = `${viewport.label} ${locale}`

        // 1. Fresh Home snapshot: banner directly below the hero, tiles served.
        const fresh = freshSnapshotRecord()
        const freshSavedText = formatWibShortDateTime(fresh.home!.savedAt, locale)
        await openWithSnapshot(page, '/', locale, fresh)
        const homeBanner = page.getByTestId('offline-snapshot-banner')
        await expect(homeBanner).toBeVisible()
        await expect(homeBanner).toContainText(freshSavedText)
        await expect(homeBanner).toContainText(
          copy(locale, 'pwa.snapshot.bannerBody', { savedAt: freshSavedText })
        )
        await expect(page.getByTestId('offer-tile').first()).toBeVisible()
        await expectBannerLayout(page, 'home', viewport, locale, `home snapshot ${labelRoot}`)
        await expectNoHorizontalOverflow(page, `home snapshot ${labelRoot}`)
        await expectTouchTargets44(page, `home snapshot ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `home snapshot ${labelRoot}`)
        await capture(page, viewport.label, locale, 'home-offline-banner')

        // 2. Fresh Promos snapshot: banner below sticky search, load-more hidden.
        await openWithSnapshot(page, '/promos', locale, fresh)
        const promosBanner = page.getByTestId('offline-snapshot-banner')
        await expect(promosBanner).toBeVisible()
        await expect(promosBanner).toContainText(freshSavedText)
        await expect(promosBanner).toContainText(
          copy(locale, 'pwa.snapshot.bannerBody', { savedAt: freshSavedText })
        )
        await expect(page.getByTestId('offer-tile').first()).toBeVisible()
        await expect(page.getByRole('button', { name: COPY[locale].loadMore })).toHaveCount(0)
        await expectBannerLayout(page, 'promos', viewport, locale, `promos snapshot ${labelRoot}`)
        await expectNoHorizontalOverflow(page, `promos snapshot ${labelRoot}`)
        await expectTouchTargets44(page, `promos snapshot ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `promos snapshot ${labelRoot}`)
        await capture(page, viewport.label, locale, 'promos-offline-banner')

        // 3. Offline with no snapshot: existing offline panel + neverSaved.
        await openWithSnapshot(page, '/', locale, null)
        let panel = page.locator('section[role="status"]').first()
        await expect(panel).toBeVisible()
        await expect(panel.getByRole('heading', { level: 2 })).toHaveText(COPY[locale].offlineTitle)
        await expect(page.getByTestId('offline-last-saved')).toContainText(COPY[locale].neverSaved)
        await expect(page.getByTestId('offline-snapshot-banner')).toHaveCount(0)
        await expect(page.getByTestId('offer-tile')).toHaveCount(0)
        await expectNoHorizontalOverflow(page, `home no snapshot ${labelRoot}`)
        await expectTouchTargets44(page, `home no snapshot ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `home no snapshot ${labelRoot}`)
        await capture(page, viewport.label, locale, 'home-offline-no-snapshot')

        await openWithSnapshot(page, '/promos', locale, null)
        panel = page.locator('section[role="status"]').first()
        await expect(panel).toBeVisible()
        await expect(panel.getByRole('heading', { level: 2 })).toHaveText(COPY[locale].offlineTitle)
        await expect(page.getByTestId('offline-last-saved')).toContainText(COPY[locale].neverSaved)
        await expect(page.getByTestId('offline-snapshot-banner')).toHaveCount(0)
        await expect(page.getByTestId('offer-tile')).toHaveCount(0)
        await expectNoHorizontalOverflow(page, `promos no snapshot ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `promos no snapshot ${labelRoot}`)
        await capture(page, viewport.label, locale, 'promos-offline-no-snapshot')

        // 4. Aged snapshot: hide tiles, show offline panel + Terakhir tersimpan.
        const aged = agedSnapshotRecord()
        const agedSavedText = formatWibShortDateTime(AGED_SAVED_AT, locale)
        await openWithSnapshot(page, '/', locale, aged)
        panel = page.locator('section[role="status"]').first()
        await expect(panel).toBeVisible()
        await expect(panel.getByRole('heading', { level: 2 })).toHaveText(COPY[locale].offlineTitle)
        const lastSaved = page.getByTestId('offline-last-saved')
        await expect(lastSaved).toContainText(
          copy(locale, 'pwa.snapshot.lastSaved', { savedAt: agedSavedText })
        )
        await expect(lastSaved).toContainText(agedSavedText)
        await expect(page.getByTestId('offline-snapshot-banner')).toHaveCount(0)
        await expect(page.getByTestId('offer-tile')).toHaveCount(0)
        await expectNoHorizontalOverflow(page, `home aged snapshot ${labelRoot}`)
        await expectTouchTargets44(page, `home aged snapshot ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `home aged snapshot ${labelRoot}`)
        await capture(page, viewport.label, locale, 'home-aged-snapshot')

        await openWithSnapshot(page, '/promos', locale, aged)
        panel = page.locator('section[role="status"]').first()
        await expect(panel).toBeVisible()
        await expect(panel.getByRole('heading', { level: 2 })).toHaveText(COPY[locale].offlineTitle)
        await expect(page.getByTestId('offline-last-saved')).toContainText(agedSavedText)
        await expect(page.getByTestId('offline-snapshot-banner')).toHaveCount(0)
        await expect(page.getByTestId('offer-tile')).toHaveCount(0)
        await expect(page.getByRole('button', { name: COPY[locale].loadMore })).toHaveCount(0)
        await expectNoHorizontalOverflow(page, `promos aged snapshot ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `promos aged snapshot ${labelRoot}`)
        await capture(page, viewport.label, locale, 'promos-aged-snapshot')

        // 5. Promos offline with active filters: offline panel only, no snapshot
        //    tiles or banner (even though a fresh snapshot exists).
        await openWithSnapshot(page, '/promos?q=sania', locale, fresh)
        panel = page.locator('section[role="status"]').first()
        await expect(panel).toBeVisible()
        await expect(panel.getByRole('heading', { level: 2 })).toHaveText(COPY[locale].offlineTitle)
        await expect(page.getByTestId('offline-snapshot-banner')).toHaveCount(0)
        await expect(page.getByTestId('offline-last-saved')).toHaveCount(0)
        await expect(page.getByTestId('offer-tile')).toHaveCount(0)
        await expectNoHorizontalOverflow(page, `promos filtered offline ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `promos filtered offline ${labelRoot}`)
        await capture(page, viewport.label, locale, 'promos-offline-filtered')

        // 6. Retry state: checking label while the refetch is in flight, then
        //    the banner disappears only after the live fetch succeeds.
        await openWithSnapshot(page, '/', locale, fresh)
        const retryBanner = page.getByTestId('offline-snapshot-banner')
        await expect(retryBanner).toBeVisible()
        controller.setMode('delayed')
        await retryBanner.getByRole('button', { name: COPY[locale].retry }).click()
        const checkingButton = retryBanner.getByRole('button', { name: COPY[locale].checking })
        await expect(checkingButton).toBeVisible()
        await expect(checkingButton).toBeDisabled()
        await expect(checkingButton).toHaveAttribute('aria-busy', 'true')
        await expectNoHorizontalOverflow(page, `retry checking ${labelRoot}`)
        await expectTouchTargets44(page, `retry checking ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `retry checking ${labelRoot}`)
        await capture(page, viewport.label, locale, 'home-retry-checking')

        controller.releaseDelayed()
        await expect(retryBanner.getByRole('button', { name: COPY[locale].retry })).toBeVisible()
        await expect(retryBanner).toBeVisible()
        controller.setMode('online')
        await retryBanner.getByRole('button', { name: COPY[locale].retry }).click()
        await expect(retryBanner).toHaveCount(0)
        await expect(page.getByTestId('offer-tile').first()).toBeVisible()

        expect(pageErrors, `page errors [${labelRoot}]`).toEqual([])
      })
    }
  }
})
