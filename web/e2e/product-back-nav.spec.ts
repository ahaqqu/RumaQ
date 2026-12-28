import { expect, test, type Locator, type Page } from '@playwright/test'
import { getCatalogFixture } from '../src/fixtures'
import { gotoWithLocale } from './helpers'

// OFFER_TILE_ONLY: no packshot, one brochure tile (catalog-fixture-data.ts).
const PRODUCT_TILE_ONLY_ID = '01930000-0000-7000-8000-000000002013'

const fixture = getCatalogFixture('partial-total')

/**
 * In-app navigation drops the `?fixture=` search param (it is a preview-only
 * hook), so the product route then asks the API. Answer with the same fixture
 * payload the Home page just showed.
 */
async function stubFixtureApi(page: Page): Promise<void> {
  await page.route('**/api/v1/meta*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fixture.meta),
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
    await stubFixtureApi(page)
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

    const backButton = main.getByRole('button', { name: 'Beranda' })
    await expect(backButton).toBeVisible()
    await expect(main.getByRole('link', { name: 'Promo' })).toHaveCount(0)
    await backButton.click()

    await expect(page).toHaveURL(/fixture=partial-total/)
    expect(new URL(page.url()).pathname).toBe('/')
    await expect(page.getByTestId('home-hero-count')).toBeVisible()
    await expect
      .poll(async () => page.evaluate(() => Math.round(window.scrollY)), { timeout: 10_000 })
      .toBe(savedY)
    await expect(tiles.last()).toBeInViewport()
  })

  test('is named after the origin tab (Promo) and returns to /promos at the saved scroll', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 640 })
    await stubFixtureApi(page)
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
    const backButton = main.getByRole('button', { name: 'Promo' })
    await expect(backButton).toBeVisible()
    await expect(main.getByRole('link', { name: 'Promo' })).toHaveCount(0)
    await backButton.click()

    await expect(page).toHaveURL(/\/promos\?fixture=partial-total/)
    await expect
      .poll(async () => page.evaluate(() => Math.round(window.scrollY)), { timeout: 10_000 })
      .toBe(savedY)
    await expect(tiles.last()).toBeInViewport()
  })

  test('retains the open product detail when leaving and returning to the Promo tab', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 393, height: 852 })
    await stubFixtureApi(page)
    await gotoWithLocale(page, '/promos?fixture=partial-total', 'id')

    const tiles = page.getByTestId('offer-tile')
    await expect(tiles.first()).toBeVisible()
    await tiles.first().locator('a').first().click()
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]+/)
    const productPath = new URL(page.url()).pathname
    const main = page.locator('main')
    await expect(main.getByRole('heading', { level: 1 })).toBeVisible()

    const nav = page.getByRole('navigation', { name: 'Navigasi bawah' })
    const promoLink = nav.getByRole('link', { name: 'Promo' })
    // While on the detail the Promo tab stays active and links back to the list.
    await expect(promoLink).toHaveAttribute('aria-current', 'page')
    await expect(promoLink).toHaveAttribute('href', /^\/promos/)

    await nav.getByRole('link', { name: 'Beranda' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(promoLink).toHaveAttribute('href', productPath)

    await promoLink.click()
    await expect(page).toHaveURL(new RegExp(`${productPath}$`))
    await expect(main.getByRole('heading', { level: 1 })).toBeVisible()

    // Tapping the already-active Promo tab returns to the Promo list.
    await nav.getByRole('link', { name: 'Promo' }).click()
    await expect(page).toHaveURL(/\/promos/)
  })

  test('uses a generic Kembali back after a reload and links to Promo on a direct load', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await stubFixtureApi(page)
    await gotoWithLocale(page, '/?fixture=partial-total', 'id')

    const tile = page.getByTestId('offer-tile').first()
    await expect(tile).toBeVisible()
    await tile.locator('a').first().click()
    const main = page.locator('main')
    await expect(main.getByRole('button', { name: 'Beranda' })).toBeVisible()
    const productPath = new URL(page.url()).pathname

    // A reload keeps the browser history entry (canGoBack), but the in-memory
    // origin is gone, so the control falls back to a generic history back.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await settleAfterReload(page)
    await expect(main.getByRole('button', { name: 'Kembali' })).toBeVisible()
    await expect(main.getByRole('button', { name: 'Beranda' })).toHaveCount(0)
    await main.getByRole('button', { name: 'Kembali' }).click()
    await expect(page).toHaveURL(/fixture=partial-total/)
    expect(new URL(page.url()).pathname).toBe('/')
    await expect(page.getByTestId('home-hero-count')).toBeVisible()

    // A direct load (fresh document, no earlier in-app entry) links to Promo.
    await gotoWithLocale(page, `${productPath}?fixture=partial-total`, 'id')
    const promoLink = main.getByRole('link', { name: 'Promo' })
    await expect(promoLink).toBeVisible()
    await expect(promoLink).toHaveAttribute('href', '/promos')
    await expect(main.getByRole('button', { name: /^(Kembali|Beranda)$/ })).toHaveCount(0)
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
    await expect(main.getByText('Gambar tidak tersedia')).toHaveCount(0)

    // Bukti brosur: the same tile, full width in its 4:3 frame — the small
    // page crop is not rendered when a tile exists.
    const proofButton = main.getByRole('button', { name: 'Bukti brosur' })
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
    await expect(main.getByText(/Buka sumber resmi/)).toHaveCount(0)
    await expect(main.getByRole('link', { name: /Lihat brosur/ })).toHaveCount(1)
    await expect(
      page.getByTestId('product-price-section').locator('.rounded-full.border-a1-gold-line-mid')
    ).toContainText('Superindo')
  })
})
