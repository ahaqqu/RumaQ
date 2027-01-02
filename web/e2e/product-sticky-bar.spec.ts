import { expect, test } from '@playwright/test'
import { PRODUCT_SANIA_ID, gotoWithLocale } from './helpers'
import { copy } from './i18n'

const PRODUCT_PATH = `/products/${PRODUCT_SANIA_ID}?fixture=partial-total`
// Two stores add the `Pilih toko` chooser row, keeping the page scrollable at
// 390×640 now that the campaign-title link is gone (owner refinement
// 2026-12-27; the one-offer partial-total page fits 390×640).
const SCROLLABLE_PRODUCT_PATH = `/products/${PRODUCT_SANIA_ID}?fixture=two-region`

test.describe('Product-detail sticky add bar (#1085)', () => {
  test('docks above the tab bar once scrolled at 390×640, never at scroll 0', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 640 })
    await gotoWithLocale(page, SCROLLABLE_PRODUCT_PATH, 'id')

    await expect(page.getByTestId('product-price-section')).toBeVisible()
    const stickyBar = page.getByTestId('product-sticky-bar')
    await expect(stickyBar).toHaveCount(0)

    // This viewport's scroll range cannot move the price-block sentinel above
    // the top edge (two-region fixture: 55px scrollable, sentinel 221px down), so
    // the bar docks on scroll instead of through the observer.
    const geometry = await page.evaluate(() => {
      const price = document.querySelector('[data-testid="product-price-section"]')
      const sentinel = price?.previousElementSibling
      const sentinelRect = sentinel?.getBoundingClientRect()
      return {
        scrollable: document.documentElement.scrollHeight - document.documentElement.clientHeight,
        sentinelDocumentTop: sentinelRect ? sentinelRect.top + window.scrollY : -1,
      }
    })
    expect(geometry.scrollable).toBeGreaterThan(0)
    expect(geometry.sentinelDocumentTop).toBeGreaterThan(geometry.scrollable)

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(stickyBar).toBeVisible()

    const layout = await page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>('[data-testid="product-sticky-bar"]')
      const nav = document.querySelector('nav')
      const button = bar?.querySelector('button')
      if (!bar || !nav || !button) return null
      const barRect = bar.getBoundingClientRect()
      const navRect = nav.getBoundingClientRect()
      const buttonRect = button.getBoundingClientRect()
      const root = bar.parentElement
      return {
        barBottom: barRect.bottom,
        barHeight: barRect.height,
        barWidth: barRect.width,
        navTop: navRect.top,
        buttonWidth: buttonRect.width,
        buttonHeight: buttonRect.height,
        rootPaddingBottom: root ? window.getComputedStyle(root).paddingBottom : '',
        viewportWidth: window.innerWidth,
      }
    })
    expect(layout).not.toBeNull()
    expect(layout?.barHeight ?? 0).toBe(56)
    // Flush on the 65px tab bar, never overlapping it.
    expect(layout?.barBottom ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
      (layout?.navTop ?? 0) + 0.5
    )
    expect((layout?.navTop ?? 0) - (layout?.barBottom ?? 0)).toBeLessThanOrEqual(1)
    expect(layout?.barWidth ?? 0).toBe(layout?.viewportWidth ?? -1)
    expect(layout?.rootPaddingBottom).toBe('56px')
    expect(layout?.buttonHeight ?? 0).toBeGreaterThanOrEqual(44)
    expect(layout?.buttonWidth ?? 0).toBeGreaterThanOrEqual(44)

    // A1 porcelain sticky bar on the dark product detail stage (owner refinement
    // 2026-12-29): panel surface with a gold hairline, berry-deep price consistent
    // with the product card, and the quiet porcelain outline add by default
    // (owner refinement 2027-01-01: the product page carries no gold; the
    // selected state still turns berry with white content after adding).
    const theme = await page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>('[data-testid="product-sticky-bar"]')
      const price = bar?.querySelector('span.sr-only')?.parentElement ?? null
      const button = bar?.querySelector('button') ?? null
      const stage = document.querySelector<HTMLElement>('.a1-page-outer')
      const watchButton = Array.from(
        document.querySelectorAll<HTMLButtonElement>('main button')
      ).find((button) => button.querySelector('svg.lucide-heart'))
      return {
        barBackground: bar ? getComputedStyle(bar).backgroundColor : '',
        barBorderTop: bar ? getComputedStyle(bar).borderTopColor : '',
        barClass: bar?.className ?? '',
        buttonClass: button?.className ?? '',
        priceColor: price ? getComputedStyle(price).color : '',
        stageClass: stage?.className ?? '',
        watchHeartClass: watchButton?.querySelector('svg')?.getAttribute('class') ?? '',
      }
    })
    expect(theme.stageClass).toContain('a1-page-outer')
    expect(theme.barClass).toContain('a1-panel')
    expect(theme.barClass).not.toContain('bg-a1-espresso/95')
    expect(theme.barBackground).toBe('rgb(250, 242, 229)')
    expect(theme.buttonClass).toContain('a1-outline-cta-light')
    expect(theme.buttonClass).not.toContain('a1-gold-cta')
    expect(theme.barBorderTop).toMatch(/^rgba\(245, 166, 23, /)
    // --berry-deep (#980942): high-contrast berry ink on porcelain.
    expect(theme.priceColor).toBe('rgb(152, 9, 66)')
    expect(theme.watchHeartClass).toContain('lucide-heart')

    const stickyAdd = stickyBar.getByRole('button', {
      name: copy('id', 'truth.addToShoppingShort'),
    })
    await stickyAdd.click()
    const stickySelected = stickyBar.getByRole('button', { name: copy('id', 'truth.inShopping') })
    await expect(stickySelected).toHaveAttribute('aria-pressed', 'true')
    await expect(stickySelected).toHaveClass(/a1-berry-cta/)

    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(stickyBar).toHaveCount(0)
  })

  for (const vp of [
    { name: '360×740', width: 360, height: 740 },
    { name: '390×844', width: 390, height: 844 },
    { name: '1440×900', width: 1440, height: 900 },
  ]) {
    test(`never docks at ${vp.name} where the product page fits the viewport`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await gotoWithLocale(page, PRODUCT_PATH, 'id')

      await expect(page.getByTestId('product-price-section')).toBeVisible()
      const scrollable = await page.evaluate(
        () => document.documentElement.scrollHeight - document.documentElement.clientHeight
      )
      expect(scrollable).toBe(0)
      await expect(page.getByTestId('product-sticky-bar')).toHaveCount(0)

      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await expect(page.getByTestId('product-sticky-bar')).toHaveCount(0)
    })
  }

  test('re-evaluates the trigger when the viewport is resized after mount', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, SCROLLABLE_PRODUCT_PATH, 'id')
    await expect(page.getByTestId('product-price-section')).toBeVisible()
    const stickyBar = page.getByTestId('product-sticky-bar')
    await expect(stickyBar).toHaveCount(0)

    // Shrink to 390×640 after mount: the trigger must switch to the scroll
    // fallback and dock the bar once the page is scrolled.
    await page.setViewportSize({ width: 390, height: 640 })
    await expect(stickyBar).toHaveCount(0)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(stickyBar).toBeVisible()
    const layout = await page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>('[data-testid="product-sticky-bar"]')
      const nav = document.querySelector('nav')
      if (!bar || !nav) return null
      return {
        barBottom: bar.getBoundingClientRect().bottom,
        navTop: nav.getBoundingClientRect().top,
      }
    })
    expect(layout).not.toBeNull()
    expect(layout?.barBottom ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
      (layout?.navTop ?? 0) + 0.5
    )

    // Grow back to 390×844: the scroll listener is replaced by the observer and
    // the bar hides because the document fits without scrolling.
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(stickyBar).toHaveCount(0)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(stickyBar).toHaveCount(0)
  })

  test('keeps the observer trigger on a page whose scroll range reaches the sentinel', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 460 })
    await gotoWithLocale(page, `/products/${PRODUCT_SANIA_ID}?fixture=two-region`, 'id')
    await expect(page.getByTestId('product-price-section')).toBeVisible()
    const stickyBar = page.getByTestId('product-sticky-bar')
    await expect(stickyBar).toHaveCount(0)

    const geometry = await page.evaluate(() => {
      const price = document.querySelector('[data-testid="product-price-section"]')
      const sentinel = price?.previousElementSibling
      const sentinelRect = sentinel?.getBoundingClientRect()
      return {
        scrollable: document.documentElement.scrollHeight - document.documentElement.clientHeight,
        sentinelDocumentTop: sentinelRect ? sentinelRect.top + window.scrollY : -1,
      }
    })
    expect(geometry.scrollable).toBeGreaterThan(geometry.sentinelDocumentTop)

    // Halfway down, the price block is still below the top edge: observer hides it.
    await page.evaluate((y) => window.scrollTo(0, y), Math.floor(geometry.sentinelDocumentTop / 2))
    await expect(stickyBar).toHaveCount(0)

    // At the bottom the sentinel has left the top edge: the observer docks it.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(stickyBar).toBeVisible()
    const layout = await page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>('[data-testid="product-sticky-bar"]')
      const nav = document.querySelector('nav')
      if (!bar || !nav) return null
      return {
        barBottom: bar.getBoundingClientRect().bottom,
        navTop: nav.getBoundingClientRect().top,
      }
    })
    expect(layout).not.toBeNull()
    expect(layout?.barBottom ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(
      (layout?.navTop ?? 0) + 0.5
    )
  })

  test('never docks for an inactive offer at 390×640 even when scrolled', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 640 })
    await gotoWithLocale(page, `/products/${PRODUCT_SANIA_ID}?fixture=expired`, 'id')

    // Owner refinement 2027-01-02: an offerless product drops the Belanja
    // button instead of disabling it — the banner explains why.
    await expect(
      page.getByRole('button', { name: copy('id', 'truth.addToShoppingShort') })
    ).toHaveCount(0)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(page.getByTestId('product-sticky-bar')).toHaveCount(0)
  })
})
