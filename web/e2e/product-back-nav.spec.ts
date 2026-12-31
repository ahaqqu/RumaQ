import { expect, test, type Locator, type Page } from '@playwright/test'
import { FIXTURE_REGION_JKT_ID, fixtureCategoryCounts, getCatalogFixture } from '../src/fixtures'
import { getCatalogCopy } from '../src/features/catalog/catalog-copy'
import { CAMPAIGN_CURRENT_ID, GUEST_STORE_KEY, gotoWithLocale } from './helpers'
import { copy } from './i18n'

// OFFER_TILE_ONLY: no packshot, one brochure tile (catalog-fixture-data.ts).
const PRODUCT_TILE_ONLY_ID = '01930000-0000-7000-8000-000000002013'
// Paged fixture page-1 product (evidence bbox on page 1 of 2).
const PAGED_PRODUCT_ID = '01930000-0000-7000-8000-000000002090'

const fixture = getCatalogFixture('partial-total')
const fixtureOffers =
  fixture.offersByRegion[FIXTURE_REGION_JKT_ID] ?? Object.values(fixture.offersByRegion)[0]
const fixtureHome =
  fixture.homeByRegion[FIXTURE_REGION_JKT_ID] ?? Object.values(fixture.homeByRegion)[0]

/**
 * Only the Watchlist test starts without `?fixture=` (it exercises a guest
 * list against API data), so answer its product/meta requests with the same
 * fixture payload. Fixture-origin tests keep `?fixture=` through navigation
 * and no longer stub the API.
 */
async function stubFixtureApi(page: Page): Promise<void> {
  await page.route('**/api/v1/meta*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fixture.meta),
    })
  })
  await page.route('**/api/v1/home*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fixtureHome),
    })
  })
  await page.route('**/api/v1/offers*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fixtureOffers,
        categoryCounts: fixtureCategoryCounts(fixtureOffers.items),
      }),
    })
  })
  await page.route('**/api/v1/products/*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fixture.productDetail),
    })
  })
}

/** Scrolls `target` near the top of the viewport and returns the settled scrollY. */
async function scrollToTile(page: Page, target: Locator): Promise<number> {
  const y = await target.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    const max = document.documentElement.scrollHeight - window.innerHeight
    window.scrollTo(0, Math.min(Math.max(0, window.scrollY + rect.top - 96), max))
    return Math.round(window.scrollY)
  })
  // Let the scroll event reach the router's scroll-restoration tracker before
  // the link click snapshots the position in onBeforeLoad.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      })
  )
  return y
}

async function settleAfterReload(page: Page): Promise<void> {
  await expect(page.locator('main#main-content')).toBeVisible()
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
}

test.describe('Product detail back control, scroll restore & brochure tile', () => {
  test('returns to Home at the saved scroll position and is labelled after the tab', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/?fixture=partial-total', 'id')

    const tiles = page.getByTestId('offer-tile')
    await expect(tiles.first()).toBeVisible()
    const target = tiles.last()
    const savedY = await scrollToTile(page, target)
    expect(savedY).toBeGreaterThan(120)
    expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(savedY)
    await expect(target).toBeInViewport()

    await target.locator('a').first().click()
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]+/)
    const main = page.locator('main')
    await expect(main.getByRole('heading', { level: 1 })).toBeVisible()

    // No RumaQ brand header on a product page: the back control is the top row.
    await expect(main.getByRole('link', { name: /RumaQ/i })).toHaveCount(0)
    await expect(main.locator('header img[src*="logo"]')).toHaveCount(0)

    const backButton = main.getByRole('button', { name: copy('id', 'nav.tabs.home') })
    await expect(backButton).toBeVisible()
    await expect(main.getByRole('link', { name: copy('id', 'nav.promos') })).toHaveCount(0)

    // The detail belongs to Home: Beranda is selected and the Promo tab still
    // points at the Promo list, not the open detail (#1243).
    const nav = page.getByRole('navigation', { name: copy('id', 'nav.mobileNavLabel') })
    const homeLink = nav.getByRole('link', { name: copy('id', 'nav.tabs.home') })
    const promoLink = nav.getByRole('link', { name: copy('id', 'nav.tabs.promos') })
    await expect(homeLink).toHaveAttribute('aria-current', 'page')
    await expect(promoLink).not.toHaveAttribute('aria-current', 'page')
    await expect(promoLink).toHaveAttribute('href', '/promos?fixture=partial-total')
    await backButton.click()

    await expect(page).toHaveURL(/fixture=partial-total/)
    expect(new URL(page.url()).pathname).toBe('/')
    await expect(page.getByTestId('home-hero-count')).toBeVisible()
    await expect(promoLink).toHaveAttribute('href', '/promos?fixture=partial-total')
    await expect
      .poll(async () => page.evaluate(() => Math.round(window.scrollY)), { timeout: 10_000 })
      .toBe(savedY)
    await expect(tiles.last()).toBeInViewport()
  })

  test('is named after the origin tab (Promo) and returns to /promos at the saved scroll', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 640 })
    await gotoWithLocale(page, '/promos?fixture=partial-total', 'id')

    const tiles = page.getByTestId('offer-tile')
    await expect(tiles.first()).toBeVisible()
    const target = tiles.last()
    const savedY = await scrollToTile(page, target)
    expect(savedY).toBeGreaterThan(60)
    expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(savedY)
    await expect(target).toBeInViewport()

    await target.locator('a').first().click()
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]+/)
    const main = page.locator('main')
    const backButton = main.getByRole('button', { name: copy('id', 'nav.tabs.promos') })
    await expect(backButton).toBeVisible()
    await expect(main.getByRole('link', { name: copy('id', 'nav.promos') })).toHaveCount(0)

    const nav = page.getByRole('navigation', { name: copy('id', 'nav.mobileNavLabel') })
    const promoLink = nav.getByRole('link', { name: copy('id', 'nav.tabs.promos') })
    await expect(promoLink).toHaveAttribute('aria-current', 'page')
    await expect(promoLink).toHaveAttribute('href', /^\/promos/)
    await expect(nav.getByRole('link', { name: copy('id', 'nav.tabs.home') })).not.toHaveAttribute(
      'aria-current',
      'page'
    )
    await backButton.click()

    await expect(page).toHaveURL(/\/promos\?fixture=partial-total/)
    await expect
      .poll(async () => page.evaluate(() => Math.round(window.scrollY)), { timeout: 10_000 })
      .toBe(savedY)
    await expect(tiles.last()).toBeInViewport()
  })

  test('opens the Promo list (never the detail) when Promo is tapped after a Home detail (#1243)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 393, height: 852 })
    await gotoWithLocale(page, '/?fixture=partial-total', 'id')

    const tiles = page.getByTestId('offer-tile')
    await expect(tiles.first()).toBeVisible()
    await tiles.first().locator('a').first().click()
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]+/)
    const productPath = new URL(page.url()).pathname
    const main = page.locator('main')
    await expect(main.getByRole('heading', { level: 1 })).toBeVisible()

    const nav = page.getByRole('navigation', { name: copy('id', 'nav.mobileNavLabel') })
    const homeLink = nav.getByRole('link', { name: copy('id', 'nav.tabs.home') })
    const promoLink = nav.getByRole('link', { name: copy('id', 'nav.tabs.promos') })
    await expect(homeLink).toHaveAttribute('aria-current', 'page')
    await expect(promoLink).not.toHaveAttribute('aria-current', 'page')
    await expect(promoLink).toHaveAttribute('href', '/promos?fixture=partial-total')

    // Back returns to Home and leaves Promo pointing at its list.
    await main.getByRole('button', { name: copy('id', 'nav.tabs.home') }).click()
    await expect(page).toHaveURL(/fixture=partial-total/)
    expect(new URL(page.url()).pathname).toBe('/')
    await expect(page.getByTestId('home-hero-count')).toBeVisible()
    await expect(promoLink).toHaveAttribute('href', '/promos?fixture=partial-total')
    await expect(promoLink).not.toHaveAttribute('href', productPath)

    // Tapping Promo opens the Promo list, not the product detail.
    await promoLink.click()
    await expect(page).toHaveURL(/\/promos(?:\?|$)/)
    await expect(
      page.getByRole('button', { name: getCatalogCopy('id').promosCategoryLabel })
    ).toBeVisible()
    await expect(tiles.first()).toBeVisible()
    await expect(promoLink).toHaveAttribute('aria-current', 'page')

    // From a Promo-originated detail, tapping the already-active Promo tab
    // escapes to the Promo list as well.
    await tiles.first().locator('a').first().click()
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]+/)
    await expect(main.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(promoLink).toHaveAttribute('aria-current', 'page')
    await expect(promoLink).toHaveAttribute('href', /^\/promos/)
    await promoLink.click()
    await expect(page).toHaveURL(/\/promos(?:\?|$)/)
    await expect(
      page.getByRole('button', { name: getCatalogCopy('id').promosCategoryLabel })
    ).toBeVisible()
  })

  test('keeps Katalog selected on a product opened from a campaign and returns to campaign state (#1243)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 640 })
    await gotoWithLocale(
      page,
      `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=partial-total&view=items&page=1`,
      'id'
    )
    await expect(page.locator('main h1')).toHaveText('Katalog Mingguan Superindo')

    const tiles = page.getByTestId('offer-tile')
    await expect(tiles.first()).toBeVisible()
    const target = tiles.last()
    const savedY = await scrollToTile(page, target)
    expect(savedY).toBeGreaterThan(60)
    await expect(target).toBeInViewport()

    await target.locator('a').first().click()
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]+/)
    const main = page.locator('main')
    await expect(main.getByRole('heading', { level: 1 })).toBeVisible()

    const nav = page.getByRole('navigation', { name: copy('id', 'nav.mobileNavLabel') })
    const brosurLink = nav.getByRole('link', { name: copy('id', 'nav.tabs.catalog') })
    const promoLink = nav.getByRole('link', { name: copy('id', 'nav.tabs.promos') })
    await expect(brosurLink).toHaveAttribute('aria-current', 'page')
    await expect(promoLink).not.toHaveAttribute('aria-current', 'page')
    await expect(promoLink).toHaveAttribute('href', '/promos?fixture=partial-total')

    const backButton = main.getByRole('button', { name: copy('id', 'nav.tabs.catalog') })
    await expect(backButton).toBeVisible()
    await backButton.click()
    await expect(page).toHaveURL(new RegExp(`/campaigns/${CAMPAIGN_CURRENT_ID}`))
    const restored = new URL(page.url())
    expect(restored.searchParams.get('view')).toBe('items')
    expect(restored.searchParams.get('page')).toBe('1')
    expect(restored.searchParams.get('fixture')).toBe('partial-total')
    await expect(
      page.getByRole('tab', {
        name: copy('id', 'campaigns.tabProductsCount', { count: 4 }),
      })
    ).toHaveAttribute('aria-selected', 'true')
    await expect(brosurLink).toHaveAttribute('aria-current', 'page')
    await expect(brosurLink).toHaveAttribute('href', '/campaigns?fixture=partial-total')
    await expect
      .poll(async () => page.evaluate(() => Math.round(window.scrollY)), { timeout: 10_000 })
      .toBe(savedY)
    await expect(target).toBeInViewport()
  })

  test('links the campaign Kembali control straight to the brochure list from every entry path (owner 2027-01-01)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, `/products/${PAGED_PRODUCT_ID}?fixture=paged&lang=id`, 'id')

    const brochureLink = page
      .locator('main')
      .getByRole('link', { name: copy('id', 'product.viewBrochureEvidence', { page: 1 }) })
    await expect(brochureLink).toBeVisible()
    await brochureLink.click()
    await expect(page).toHaveURL(new RegExp(`/campaigns/${CAMPAIGN_CURRENT_ID}`))
    await expect(page.getByTestId('campaign-brochure-pager-page')).toHaveText('1/2')
    await expect(
      page.getByRole('tab', {
        name: copy('id', 'campaigns.tabBrochureNavCount', { pages: 2 }),
      })
    ).toHaveAttribute('aria-selected', 'true')
    const campaignUrl = new URL(page.url())
    expect(campaignUrl.searchParams.get('fixture')).toBe('paged')
    expect(campaignUrl.searchParams.get('lang')).toBe('id')
    expect(campaignUrl.searchParams.get('view')).toBe('brochure')
    expect(campaignUrl.searchParams.get('page')).toBe('1')
    expect(campaignUrl.searchParams.get('bbox')).toBe('0.08,0.25,0.92,0.57')

    // Kembali is a direct link to the brochure list, never a history step: the
    // tabs and pager push their own entries, so history.back() would land back
    // on this same page with a previous tab selected (owner 2027-01-01).
    const backLink = page
      .locator('main')
      .getByRole('link', { name: getCatalogCopy('id').backToCampaigns })
    await expect(backLink).toBeVisible()
    const backHref = new URL((await backLink.getAttribute('href')) ?? '', 'http://localhost')
    expect(backHref.pathname).toBe('/campaigns')
    expect(backHref.searchParams.get('fixture')).toBe('paged')
    expect(backHref.searchParams.get('lang')).toBe('id')
    await backLink.click()
    await expect(page).toHaveURL(/\/campaigns(\?|$)/)
    const listUrl = new URL(page.url())
    expect(listUrl.searchParams.get('fixture')).toBe('paged')
    expect(listUrl.searchParams.get('lang')).toBe('id')
    await expect(page.locator('main').getByRole('heading', { level: 1 })).toBeVisible()

    // A direct campaign load shows the same single control.
    await gotoWithLocale(page, `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=paged`, 'id')
    const fallback = page
      .locator('main')
      .getByRole('link', { name: getCatalogCopy('id').backToCampaigns })
    await expect(fallback).toBeVisible()
    await expect(fallback).toHaveAttribute('href', '/campaigns?fixture=paged')
    await expect(
      page.locator('main').getByRole('button', { name: copy('id', 'common.back') })
    ).toHaveCount(0)
  })

  test('restores the fullscreen brochure popup when Back returns from a product opened in the popup (A1/A4)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(
      page,
      `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=paged&view=brochure&lang=id`,
      'id'
    )
    await expect(page.getByTestId('campaign-brochure-pager-page')).toHaveText('1/2')

    await page.getByRole('button', { name: copy('id', 'campaigns.expandBrochure') }).click()
    await expect(page.getByTestId('brochure-fullscreen')).toBeVisible()
    await page.getByTestId('brochure-zoom-hotspot-0.080,0.250,0.920,0.570').click()
    const zoomPopup = page.getByTestId('brochure-zoom-popup')
    await expect(zoomPopup).toBeVisible()

    const detailLink = page
      .getByTestId('brochure-zoom-selected-product-panel')
      .getByRole('link', { name: copy('id', 'campaigns.viewProductDetail') })
    await expect(detailLink).toHaveAttribute('href', new RegExp(`^/products/${PAGED_PRODUCT_ID}`))
    await detailLink.click()
    await expect(page).toHaveURL(new RegExp(`/products/${PAGED_PRODUCT_ID}`))

    const main = page.locator('main')
    const backButton = main.getByRole('button', { name: copy('id', 'nav.tabs.catalog') })
    await expect(backButton).toBeVisible()
    await backButton.click()

    await expect(page).toHaveURL(new RegExp(`/campaigns/${CAMPAIGN_CURRENT_ID}`))
    const restored = new URL(page.url())
    expect(restored.searchParams.get('fixture')).toBe('paged')
    expect(restored.searchParams.get('lang')).toBe('id')
    expect(restored.searchParams.get('view')).toBe('brochure')
    expect(restored.searchParams.get('bbox')).toBe('0.08,0.25,0.92,0.57')
    expect(restored.searchParams.get('fullscreen')).toBe('1')
    expect(restored.searchParams.get('popup')).toBe('1')
    await expect(page.getByTestId('brochure-fullscreen')).toBeVisible()
    await expect(zoomPopup).toBeVisible()
    await expect(page.getByTestId('brochure-zoom-selected-product-panel')).toContainText(
      'Sania Minyak Goreng Pouch'
    )
  })

  test('keeps Belanja selected on a product opened from Watchlist and returns to Watchlist (#1243)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await stubFixtureApi(page)
    await page.addInitScript(
      ({ key }) => {
        window.localStorage.setItem(
          key,
          JSON.stringify({
            schemaVersion: 1,
            locale: 'id',
            retailerRegionId: null,
            watchlistItems: [
              {
                localId: 'watch-promo',
                kind: 'keyword',
                keyword: 'promo',
                keywordNormalized: 'promo',
                addedAt: '2026-12-01T00:00:00.000Z',
              },
            ],
            shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
          })
        )
      },
      { key: GUEST_STORE_KEY }
    )
    await gotoWithLocale(page, '/watchlist', 'id')

    const productLink = page.locator('main#main-content a[href^="/products/"]').first()
    await expect(productLink).toBeVisible()
    await productLink.click()
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]+/)
    const main = page.locator('main')
    await expect(main.getByRole('heading', { level: 1 })).toBeVisible()

    const nav = page.getByRole('navigation', { name: copy('id', 'nav.mobileNavLabel') })
    const belanjaLink = nav.getByRole('link', { name: copy('id', 'nav.tabs.shop') })
    const promoLink = nav.getByRole('link', { name: copy('id', 'nav.tabs.promos') })
    await expect(belanjaLink).toHaveAttribute('aria-current', 'page')
    await expect(belanjaLink).toHaveAttribute('href', '/watchlist')
    await expect(promoLink).not.toHaveAttribute('aria-current', 'page')
    await expect(promoLink).toHaveAttribute('href', '/promos')

    const backButton = main.locator('button:has(svg.lucide-arrow-left)')
    await expect(backButton).toHaveText(copy('id', 'nav.tabs.shop'))
    await backButton.click()
    await expect(page).toHaveURL(/\/watchlist$/)
    await expect(belanjaLink).toHaveAttribute('aria-current', 'page')
  })

  test('uses a generic Kembali back after a reload and links to Promo on a direct load', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/?fixture=partial-total', 'id')

    const tile = page.getByTestId('offer-tile').first()
    await expect(tile).toBeVisible()
    await tile.locator('a').first().click()
    const main = page.locator('main')
    await expect(main.getByRole('button', { name: copy('id', 'nav.tabs.home') })).toBeVisible()
    const productPath = new URL(page.url()).pathname

    // A reload keeps the browser history entry (canGoBack), but the in-memory
    // origin is gone, so the control falls back to a generic history back.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await settleAfterReload(page)
    await expect(main.getByRole('button', { name: copy('id', 'common.back') })).toBeVisible()
    await expect(main.getByRole('button', { name: copy('id', 'nav.tabs.home') })).toHaveCount(0)
    await main.getByRole('button', { name: copy('id', 'common.back') }).click()
    await expect(page).toHaveURL(/fixture=partial-total/)
    expect(new URL(page.url()).pathname).toBe('/')
    await expect(page.getByTestId('home-hero-count')).toBeVisible()

    // A direct load (fresh document, no earlier in-app entry) links to Promo.
    await gotoWithLocale(page, `${productPath}?fixture=partial-total`, 'id')
    const promoLink = main.getByRole('link', { name: copy('id', 'nav.promos') })
    await expect(promoLink).toBeVisible()
    await expect(promoLink).toHaveAttribute('href', '/promos?fixture=partial-total')
    await expect(
      main.getByRole('button', { name: copy('id', 'common.back'), exact: true })
    ).toHaveCount(0)
    await expect(
      main.getByRole('button', { name: copy('id', 'nav.tabs.home'), exact: true })
    ).toHaveCount(0)
  })

  test('shows the brochure tile as hero and full-width proof when there is no packshot', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, `/products/${PRODUCT_TILE_ONLY_ID}?fixture=tile-proof`, 'id')
    const main = page.locator('main')
    await expect(main.getByRole('heading', { name: 'Tepung Terigu Serbaguna' })).toBeVisible()

    // Hero: the offer's brochure tile (not a placeholder), marked with the
    // compact BookOpen "Dari brosur" chip.
    const hero = main.locator('header img')
    await expect(hero).toHaveCount(1)
    const heroSrc = await hero.getAttribute('src')
    expect(heroSrc).toContain('data:image/svg+xml')
    expect(decodeURIComponent(heroSrc ?? '')).toContain('T1 tile')
    await expect(main.getByTestId('product-evidence-badge')).toBeVisible()
    await expect(main.getByTestId('product-illustrative-badge')).toHaveCount(0)
    await expect(main.getByText(copy('id', 'common.imageUnavailable'))).toHaveCount(0)

    // Bukti brosur: the same tile, full width in its 4:3 frame — the small
    // page crop is not rendered when a tile exists.
    const proofButton = main.getByRole('button', { name: copy('id', 'product.brochureProofTitle') })
    await expect(proofButton).toBeVisible()
    const proofImg = proofButton.locator('img')
    await expect(proofImg).toHaveCount(1)
    expect(await proofImg.getAttribute('src')).toBe(heroSrc)
    await expect(proofImg).toHaveClass(/aspect-\[4\/3\]/)
    await expect(proofImg).toHaveClass(/w-full/)
    await expect(main.locator('[data-testid^="offer-crop-preview-"]')).toHaveCount(0)
    const proofWidth = await proofImg.evaluate((el) => el.getBoundingClientRect().width)
    expect(proofWidth).toBeGreaterThan(280)

    // Tap-to-zoom opens the same tile in the dialog.
    await proofButton.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    expect(await dialog.locator('img').getAttribute('src')).toBe(heroSrc)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    // One brochure link only ("Buka sumber resmi" retired); store badge uses
    // the Home "Brosur Aktif" pill style.
    await expect(main.getByText(copy('id', 'common.openOfficialSource'))).toHaveCount(0)
    await expect(
      main.getByRole('link', { name: copy('id', 'product.viewBrochureEvidence', { page: 1 }) })
    ).toHaveCount(1)
    await expect(
      page.getByTestId('product-price-section').locator('.rounded-full.border-a1-gold-line-mid')
    ).toContainText('Super Indo')
  })
})
