import { expect, test } from '@playwright/test'
import { CAMPAIGN_CURRENT_ID, PRODUCT_SANIA_ID, gotoWithLocale } from './helpers'
import { copy } from './i18n'

test.describe('PWA Workbox cache-privacy, offline capability & zero expired offer resurrection', () => {
  test('registers real sw.js, caches zero /api|/account|/internal|/admin responses, and keeps local guest flows working offline', async ({
    page,
    context,
    baseURL,
  }) => {
    let accountMeRequests = 0
    await page.route('**/account/me', async (route) => {
      accountMeRequests += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: '01930000-0000-7000-8000-000000009901',
          email: 'keluarga@rumaq.test',
          roles: ['user'],
        }),
      })
    })
    await page.route('**/account/settings', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          locale: 'id',
          retailerRegionId: null,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        }),
      })
    })
    await page.route('**/account/watchlists*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ watchlists: [] }),
      })
    })
    await page.route('**/account/lists*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ lists: [] }),
      })
    })
    await page.route('**/account/household', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
          modules: [],
        }),
      })
    })
    await page.route('**/api/v1/meta*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          asOf: '2026-12-01',
          nextTransitionAt: '2026-12-01T17:00:00.000Z',
          promoRange: { from: '2026-11-21', to: '2026-12-16' },
          enabledPublicStoreCount: 1,
          retailers: [
            {
              id: '01930000-0000-7000-8000-000000000201',
              slug: 'superindo',
              name: 'Superindo',
              regions: [
                {
                  id: '01930000-0000-7000-8000-000000000101',
                  code: 'jkt-plm',
                  name: 'Jabodetabek-Palembang',
                },
              ],
              storeSources: [
                {
                  id: '01930000-0000-7000-8000-000000000301',
                  regionId: '01930000-0000-7000-8000-000000000101',
                  storeCode: 'superindo-jkt',
                  name: 'Superindo',
                  lastCheckedAt: '2026-12-01T02:15:00.000Z',
                },
              ],
            },
          ],
        }),
      })
    })
    await page.route('**/api/v1/home*', async (route) => {
      const mockedOffer = {
        offerId: '01930000-0000-7000-8000-000000001001',
        offerVersionId: '01930000-0000-7000-8000-000000001001',
        publishedByBatchId: '01930000-0000-7000-8000-000000000501',
        campaignId: CAMPAIGN_CURRENT_ID,
        campaignRevisionId: CAMPAIGN_CURRENT_ID,
        campaignTitle: 'Katalog Mingguan Superindo',
        storeSourceId: '01930000-0000-7000-8000-000000000301',
        storeName: 'Superindo',
        retailerId: '01930000-0000-7000-8000-000000000201',
        retailerSlug: 'superindo',
        retailerName: 'Superindo',
        product: {
          id: PRODUCT_SANIA_ID,
          name: 'Minyak Goreng Pouch',
          brand: 'Sania',
          sizeLabel: '2 L',
          packLabel: 'Pouch',
          variant: null,
          categorySlug: 'minyak-goreng',
        },
        validFrom: '2026-11-28',
        validUntil: '2026-12-05',
        validUntilInclusive: '2026-12-04',
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: 2,
        referenceBasis: 'printed_original',
        referenceAmount: '48900',
        prices: [{ basis: 'shelf', amount: '34900' }],
        regionIds: ['01930000-0000-7000-8000-000000000101'],
        evidence: [],
        decidedAt: '2026-12-01T02:15:00.000Z',
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          scope: {
            regionId: '01930000-0000-7000-8000-000000000101',
            regionName: 'Jabodetabek-Palembang',
            enabledPublicStoreCount: 1,
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            verifiedOfferCount: 1,
            productCount: 1,
            validUntil: '2026-12-04',
          },
          topDiscount: [mockedOffer],
          endingSoon: [mockedOffer],
          newlyApproved: [],
          campaigns: [],
        }),
      })
    })
    await page.route('**/api/v1/offers*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 0,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        }),
      })
    })

    await gotoWithLocale(page, '/', 'id')
    const swStatus = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) {
        return { supported: false, scope: null }
      }
      const reg = await navigator.serviceWorker.ready
      return { supported: true, scope: reg.scope, active: Boolean(reg.active) }
    })
    expect(swStatus.supported).toBe(true)
    expect(swStatus.active).toBe(true)

    // Reload once so the activated Service Worker controls the client
    await page.reload({ waitUntil: 'domcontentloaded' })
    const controlled = await page.evaluate(() => Boolean(navigator.serviceWorker.controller))
    expect(controlled).toBe(true)

    // Seed the non-secret signed-in hint cookie so the audit phase below
    // requests the mocked /account/* routes instead of taking the guest path.
    await context.addCookies([
      {
        name: 'rumaq_session_hint',
        value: '1',
        url: baseURL ?? 'http://127.0.0.1:4173',
      },
    ])

    // Visit key routes including mocked /account/* & /admin/review
    for (const path of [
      '/promos',
      '/watchlist',
      '/shopping',
      '/privacy',
      '/credits',
      '/admin/review',
    ]) {
      await page.goto(path, { waitUntil: 'domcontentloaded' })
      if (path === '/promos') {
        // Let the first signed-in route hydrate enough to exercise /account/me
        // before the fast route sweep moves on.
        await expect.poll(() => accountMeRequests).toBeGreaterThan(0)
      }
    }

    // The signed-in hint made the audit phase exercise the mocked /account/* routes.
    expect(accountMeRequests).toBeGreaterThan(0)

    // Verify zero /api/, /account/, /internal/, /admin, or offer JSON entries in Cache Storage
    const cacheAudit = await page.evaluate(async () => {
      const names = await caches.keys()
      const urls: string[] = []
      for (const name of names) {
        const cache = await caches.open(name)
        const requests = await cache.keys()
        for (const req of requests) {
          urls.push(req.url)
        }
      }
      return { names, urls }
    })

    expect(cacheAudit.names.length).toBeGreaterThan(0)
    const forbidden = cacheAudit.urls.filter((entry) =>
      /\/(api|account|internal|admin)(\/|$)|\.json(\?|$)/i.test(new URL(entry).pathname)
    )
    expect(forbidden, `Forbidden private/API URLs cached in SW: ${forbidden.join(', ')}`).toEqual(
      []
    )

    const precachedPaths = cacheAudit.urls.map((entry) => new URL(entry).pathname)
    expect(precachedPaths).toContain('/index.html')
    expect(precachedPaths).toContain('/privacy/index.html')
    expect(precachedPaths).toContain('/credits/index.html')
    expect(precachedPaths).toContain('/logo-rumaq-v3.svg')
    expect(precachedPaths).toContain('/apple-touch-icon.png')

    // Switch back to guest mode (drop the signed-in hint + account mocks so guest routes stay local) and seed local guest items
    await context.clearCookies()
    await page.unrouteAll()
    await gotoWithLocale(page, '/watchlist', 'id')
    await page.getByPlaceholder(copy('id', 'watchlist.keywordPlaceholder')).fill('Minyak Sania')
    await page.getByRole('button', { name: copy('id', 'watchlist.addKeyword') }).click()
    await expect(page.getByText('Minyak Sania')).toBeVisible()

    await gotoWithLocale(page, '/shopping', 'id')
    await page.getByPlaceholder(copy('id', 'shopping.customPlaceholder')).fill('Beras Pandan Wangi')
    await page.getByRole('button', { name: copy('id', 'shopping.addCustomItem') }).click()
    await expect(page.getByText('Beras Pandan Wangi')).toBeVisible()

    // Go offline in Chromium!
    await context.setOffline(true)

    // Local watchlist & shopping remain readable and editable offline
    await page.goto('/watchlist', { waitUntil: 'domcontentloaded' })
    await expect(page.getByText('Minyak Sania')).toBeVisible()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.watchlist'))
    await page.getByRole('button', { name: copy('id', 'watchlist.addKeyword') }).click()
    const watchDialog = page.getByRole('dialog')
    await watchDialog
      .getByPlaceholder(copy('id', 'watchlist.keywordPlaceholder'))
      .fill('Gula Pasir')
    await watchDialog
      .getByRole('button', { name: copy('id', 'watchlist.addSubmit'), exact: true })
      .click()
    await expect(page.getByText('Gula Pasir')).toBeVisible()

    await page.goto('/shopping', { waitUntil: 'domcontentloaded' })
    await expect(page.getByText('Beras Pandan Wangi')).toBeVisible()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.shopping'))
    await page.getByRole('button', { name: copy('id', 'shopping.addItem') }).click()
    const addDialog = page.getByRole('dialog', { name: copy('id', 'shopping.addItem') })
    await addDialog
      .getByPlaceholder(copy('id', 'shopping.catalogSearchPlaceholder'))
      .fill('Garam Dapur')
    await addDialog
      .getByRole('button', {
        name: copy('id', 'shopping.addCustomFallback', { query: 'Garam Dapur' }),
      })
      .click()
    await expect(page.getByText('Garam Dapur')).toBeVisible()

    // Static prerendered /privacy and /credits load offline via SW
    await page.goto('/privacy', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('heading', { name: copy('id', 'privacy.title') })).toBeVisible()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.privacy'))
    await page.goto('/credits', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('heading', { name: copy('id', 'credits.title') })).toBeVisible()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.credits'))

    // Public home offline now serves only the deliberate same-device public
    // snapshot saved during the earlier online visit (localStorage, not SW
    // Cache Storage) with an explicit offline banner and retry. The SW cache
    // audit above still proves zero /api|/account|/internal|/admin/JSON entries.
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    const offlineBanner = page.getByTestId('offline-snapshot-banner')
    await expect(offlineBanner).toBeVisible()
    await expect(
      offlineBanner.getByRole('heading', { name: copy('id', 'states.offline.title') })
    ).toBeVisible()
    const savedAtMarker = '__saved_at__'
    const [bannerBeforeSavedAt, bannerAfterSavedAt] = copy('id', 'pwa.snapshot.bannerBody', {
      savedAt: savedAtMarker,
    }).split(savedAtMarker)
    await expect(offlineBanner).toContainText((bannerBeforeSavedAt ?? '').trim())
    await expect(offlineBanner).toContainText((bannerAfterSavedAt ?? '').trim())
    await expect(page.getByText('Minyak Goreng Pouch').first()).toBeVisible()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.home'))

    await context.setOffline(false)
  })
})
