import { expect, test } from '@playwright/test'
import { PRODUCT_SANIA_ID, gotoWithLocale } from './helpers'

const PRODUCT_PATH = `/products/${PRODUCT_SANIA_ID}?fixture=partial-total`

test.describe('Product-detail sticky add bar (#1085)', () => {
  test('docks above the tab bar once scrolled at 390×640, never at scroll 0', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 640 })
    await gotoWithLocale(page, PRODUCT_PATH, 'id')

    await expect(page.getByTestId('product-price-section')).toBeVisible()
    const stickyBar = page.getByTestId('product-sticky-bar')
    await expect(stickyBar).toHaveCount(0)

    // This viewport scrolls only 75px while the price-block sentinel sits 268px
    // down, so the sentinel can never leave the top edge; the bar docks on scroll.
    const scrollable = await page.evaluate(
      () => document.documentElement.scrollHeight - document.documentElement.clientHeight
    )
    expect(scrollable).toBeGreaterThan(0)
    expect(scrollable).toBeLessThan(268)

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

    const stickyAdd = stickyBar.getByRole('button', { name: 'Tambah ke Belanja' })
    await stickyAdd.click()
    await expect(stickyBar.getByRole('button', { name: 'Di Belanja' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )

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

  test('never docks for an inactive offer at 390×640 even when scrolled', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 640 })
    await gotoWithLocale(page, `/products/${PRODUCT_SANIA_ID}?fixture=expired`, 'id')

    await expect(page.getByRole('button', { name: 'Tambah ke Belanja' })).toBeDisabled()
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(page.getByTestId('product-sticky-bar')).toHaveCount(0)
  })
})
