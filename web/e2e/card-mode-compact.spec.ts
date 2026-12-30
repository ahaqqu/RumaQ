import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { CAMPAIGN_CURRENT_ID, E2E_LOCALES, GUEST_STORE_KEY, gotoWithLocale } from './helpers'
import { copy } from './i18n'

const CARD_MODE_KEY = 'rumaq:card-mode'
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']
const LOCALES = E2E_LOCALES
const VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 360, height: 740 },
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
] as const

async function seedCardMode(page: Page, mode: 'image' | 'compact'): Promise<void> {
  await page.addInitScript(
    ({ key, value }) => {
      window.localStorage.setItem(key, value)
    },
    { key: CARD_MODE_KEY, value: mode }
  )
}

/**
 * Measures the visible OfferTile list: row heights, grid tracks, touch targets, the
 * 12px type floor, add-pill geometry, and how many rows fit above the fixed tab bar.
 */
async function measureOfferRows(page: Page) {
  return page.evaluate(() => {
    const nav = document.querySelector(
      'nav[aria-label="Navigasi bawah"], nav[aria-label="Bottom navigation"]'
    )
    const navTop = nav ? nav.getBoundingClientRect().top : window.innerHeight
    const tiles = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="offer-tile"]'))
    const grid = tiles[0]?.parentElement ?? null
    const gridStyle = grid ? window.getComputedStyle(grid) : null
    const rowGap = gridStyle ? parseFloat(gridStyle.rowGap) || 0 : 0
    const gridTop = grid ? grid.getBoundingClientRect().top : 0

    const rows = tiles.map((tile) => {
      const rect = tile.getBoundingClientRect()
      const button = tile.querySelector('button')
      const buttonRect = button ? button.getBoundingClientRect() : null
      const fontSizes: number[] = []
      for (const el of Array.from(tile.querySelectorAll('*'))) {
        const hasText = Array.from(el.childNodes).some(
          (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim().length > 0
        )
        if (hasText) {
          fontSizes.push(parseFloat(window.getComputedStyle(el).fontSize))
        }
      }
      return {
        height: rect.height,
        width: rect.width,
        mode: tile.getAttribute('data-card-mode'),
        hasImg: Boolean(tile.querySelector('img')),
        hasPackage: Boolean(tile.querySelector('svg.lucide-package')),
        buttonWidth: buttonRect?.width ?? 0,
        buttonHeight: buttonRect?.height ?? 0,
        minFontSize: fontSizes.length > 0 ? Math.min(...fontSizes) : 12,
        fullyVisible: rect.top >= 0 && rect.bottom <= navTop,
      }
    })

    const trackCounts = Array.from(
      new Set(
        tiles.map((tile) => {
          const parent = tile.parentElement
          if (!parent) return 0
          return window.getComputedStyle(parent).gridTemplateColumns.trim().split(/\s+/).length
        })
      )
    )

    const heights = rows.map((row) => row.height)
    const maxHeight = heights.length > 0 ? Math.max(...heights) : 0
    const availableHeight = Math.max(0, navTop - gridTop)
    const capacityWithGap =
      maxHeight > 0 ? Math.floor((availableHeight + rowGap) / (maxHeight + rowGap)) : 0

    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      rows,
      trackCounts,
      rowGap,
      maxHeight,
      minHeight: heights.length > 0 ? Math.min(...heights) : 0,
      visibleCount: rows.filter((row) => row.fullyVisible).length,
      capacityWithGap,
    }
  })
}

test.describe('Compact product card mode (#1105)', () => {
  test('rows keep 44px targets, 12px floor and zero overflow at 320/360/390/1440 in id and en', async ({
    page,
  }) => {
    await seedCardMode(page, 'compact')

    for (const locale of LOCALES) {
      const profileLabel = copy(locale, 'profile.cardModeLabel')
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize(viewport)
        await gotoWithLocale(page, '/promos?fixture=partial-total', locale)
        await expect(page.locator('h1')).toHaveCount(1)
        await expect(page.getByTestId('offer-tile')).toHaveCount(4)

        const metrics = await measureOfferRows(page)
        expect(
          metrics.scrollWidth,
          `overflow at ${viewport.width} (${locale})`
        ).toBeLessThanOrEqual(metrics.innerWidth)
        expect(metrics.trackCounts).toEqual([1])
        expect(metrics.rows).toHaveLength(4)
        for (const row of metrics.rows) {
          expect(row.mode).toBe('compact')
          expect(row.hasImg).toBe(false)
          expect(row.hasPackage).toBe(false)
          expect(row.buttonWidth).toBeGreaterThanOrEqual(44)
          expect(row.buttonHeight).toBeGreaterThanOrEqual(44)
          expect(row.minFontSize).toBeGreaterThanOrEqual(12)
          expect(row.height).toBeLessThanOrEqual(130)
        }
        if (viewport.width === 390) {
          expect(metrics.maxHeight).toBeLessThanOrEqual(110)
          // 5 typical rows fit in the list viewport above the tab bar at 390×844.
          expect(metrics.capacityWithGap).toBeGreaterThanOrEqual(5)
          expect(metrics.visibleCount).toBe(4)
        }

        // The new Card view control stays within the Profil preferences card at every width.
        await gotoWithLocale(page, '/profile?fixture=partial-total', locale)
        await expect(page.locator('h1')).toHaveCount(1)
        const profile = await page.evaluate((label) => {
          const group = document.querySelector(`[role="group"][aria-label="${label}"]`)
          const buttons = Array.from(group?.querySelectorAll('button') ?? []).map((button) => {
            const rect = button.getBoundingClientRect()
            return { width: rect.width, height: rect.height }
          })
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            groupScrollWidth: group?.scrollWidth ?? 0,
            groupClientWidth: group?.clientWidth ?? 0,
            buttons,
          }
        }, profileLabel)
        expect(profile.scrollWidth, `profile overflow at ${viewport.width}`).toBeLessThanOrEqual(
          profile.innerWidth
        )
        expect(profile.buttons).toHaveLength(2)
        expect(profile.groupScrollWidth).toBeLessThanOrEqual(profile.groupClientWidth + 1)
        for (const button of profile.buttons) {
          expect(button.height).toBeGreaterThanOrEqual(44)
          expect(button.width).toBeGreaterThanOrEqual(44)
        }
      }
    }
  })

  test('bundle cards show Beli N and Maks N without per-unit in image and compact at 320/360/390/1440 in id and en', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/promos?fixture=multi-buy', 'id')

    for (const locale of LOCALES) {
      const beli2 = copy(locale, 'home.multiBuyChip', { qty: 2 })
      const beli3 = copy(locale, 'home.multiBuyChip', { qty: 3 })
      const beli5 = copy(locale, 'home.multiBuyChip', { qty: 5 })
      const maks4 = copy(locale, 'truth.quantityLimitShort', { limit: 4 })
      for (const viewport of VIEWPORTS) {
        await page.setViewportSize(viewport)
        for (const mode of ['image', 'compact'] as const) {
          await page.evaluate(({ key, mode }) => window.localStorage.setItem(key, mode), {
            key: CARD_MODE_KEY,
            mode,
          })
          await gotoWithLocale(page, '/promos?fixture=multi-buy', locale)
          await expect(page.getByTestId('offer-tile')).toHaveCount(3)
          // No card surface renders the removed per-unit chip any more.
          await expect(page.getByTestId('offer-per-unit')).toHaveCount(0)

          const bundleTile = page
            .getByTestId('offer-tile')
            .filter({ hasText: 'Mi Instan Goreng Special' })
          await expect(bundleTile).toHaveCount(1)
          await expect(bundleTile.getByText(beli2, { exact: true })).toBeVisible()
          await expect(bundleTile.getByText(maks4, { exact: true })).toHaveCount(0)
          const bundleText = ((await bundleTile.textContent()) ?? '').trim()
          expect(
            bundleText,
            `per-unit suffix on Beli 2 card at ${viewport.width}px ${locale} ${mode}`
          ).not.toMatch(/\/pcs|\/ea/)

          // Rp 2999997 / 3 no longer renders per-unit text on the card.
          const largeTile = page
            .getByTestId('offer-tile')
            .filter({ hasText: 'Beras Pandan Wangi Premium' })
          await expect(largeTile).toHaveCount(1)
          await expect(largeTile.getByText(beli3, { exact: true })).toBeVisible()
          await expect(largeTile.getByText(maks4, { exact: true })).toHaveCount(0)
          const largeText = ((await largeTile.textContent()) ?? '').trim()
          expect(
            largeText,
            `per-unit suffix on Beli 3 card at ${viewport.width}px ${locale} ${mode}`
          ).not.toMatch(/\/pcs|\/ea/)

          // Beli 5 exceeds Maks 4: both condition chips render, Beli N first,
          // with no per-unit chip.
          const unreachableTile = page
            .getByTestId('offer-tile')
            .filter({ hasText: 'Mi Instan Kuah Spesial' })
          await expect(unreachableTile.getByText(beli5, { exact: true })).toBeVisible()
          await expect(unreachableTile.getByText(maks4, { exact: true })).toBeVisible()
          const unreachableOrdered = await unreachableTile.evaluate(
            (el, texts) => {
              const spans = Array.from(el.querySelectorAll('span'))
              const beli = spans.find((node) => node.textContent?.trim() === texts.beli)
              const maks = spans.find((node) => node.textContent?.trim() === texts.maks)
              return Boolean(
                beli &&
                maks &&
                (beli.compareDocumentPosition(maks) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
              )
            },
            { beli: beli5, maks: maks4 }
          )
          expect(
            unreachableOrdered,
            `Beli 5 before Maks 4 at ${viewport.width}px ${locale} ${mode}`
          ).toBe(true)
          const unreachableText = ((await unreachableTile.textContent()) ?? '').trim()
          expect(
            unreachableText,
            `per-unit suffix on Beli 5 card at ${viewport.width}px ${locale} ${mode}`
          ).not.toMatch(/\/pcs|\/ea/)

          const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }))
          expect(
            overflow.scrollWidth,
            `overflow at ${viewport.width} (${locale}, ${mode})`
          ).toBeLessThanOrEqual(overflow.innerWidth)
        }
      }
    }
  })

  test('bundle and bundle + member-only cards pass axe-core WCAG 2.2 AA', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript(() => {
      window.localStorage.setItem('rumaq:is-member', 'false')
    })

    for (const route of ['/promos?fixture=multi-buy', '/promos?fixture=member']) {
      await gotoWithLocale(page, route, 'id')
      await expect(page.locator('h1').first()).toBeVisible()
      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
      const severe = results.violations.filter(
        (violation) => violation.impact === 'critical' || violation.impact === 'serious'
      )
      expect(
        severe,
        `Expected 0 critical/serious axe violations on ${route}, found:\n${JSON.stringify(severe, null, 2)}`
      ).toEqual([])
    }
  })

  test('Home, Promos and campaign items stay single-column compact with one h1 and zero overflow at 320/360/390/1440 in id and en', async ({
    page,
  }) => {
    await seedCardMode(page, 'compact')

    for (const locale of LOCALES) {
      const routes =
        locale === 'en'
          ? [
              { url: '/?fixture=partial-total', heading: 'Biggest discounts' },
              { url: '/promos?fixture=partial-total', heading: 'Search & Filter Promos' },
              {
                url: `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=partial-total`,
                heading: 'Products page 1/1 (4)',
              },
            ]
          : [
              { url: '/?fixture=partial-total', heading: 'Diskon terbesar' },
              { url: '/promos?fixture=partial-total', heading: 'Cari & Filter Promo' },
              {
                url: `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=partial-total`,
                heading: 'Produk halaman 1/1 (4)',
              },
            ]

      for (const viewport of VIEWPORTS) {
        await page.setViewportSize(viewport)
        for (const route of routes) {
          await gotoWithLocale(page, route.url, locale)
          await expect(page.locator('h1')).toHaveCount(1)
          await expect(page.getByTestId('offer-tile')).toHaveCount(4)
          await expect(page.getByRole('heading', { name: route.heading })).toBeVisible()

          const metrics = await measureOfferRows(page)
          expect(
            metrics.scrollWidth,
            `overflow on ${route.url} at ${viewport.width} (${locale})`
          ).toBeLessThanOrEqual(metrics.innerWidth)
          expect(metrics.trackCounts).toEqual([1])
          for (const row of metrics.rows) {
            expect(row.mode).toBe('compact')
            expect(row.hasImg).toBe(false)
            expect(row.hasPackage).toBe(false)
            expect(row.minFontSize).toBeGreaterThanOrEqual(12)
            expect(row.buttonWidth).toBeGreaterThanOrEqual(44)
            expect(row.buttonHeight).toBeGreaterThanOrEqual(44)
          }
        }
      }
    }
  })

  test('long titles stay under 110px per row and show 4+ complete rows at 390×844 in id and en', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await seedCardMode(page, 'compact')

    for (const locale of LOCALES) {
      await gotoWithLocale(page, '/promos?fixture=long', locale)
      await expect(page.locator('h1')).toHaveCount(1)
      await expect(page.getByTestId('offer-tile')).toHaveCount(12)

      const metrics = await measureOfferRows(page)
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth)
      expect(metrics.trackCounts).toEqual([1])
      expect(metrics.maxHeight).toBeLessThanOrEqual(110)
      expect(metrics.visibleCount).toBeGreaterThanOrEqual(4)
      for (const row of metrics.rows) {
        expect(row.hasImg).toBe(false)
        expect(row.hasPackage).toBe(false)
        expect(row.minFontSize).toBeGreaterThanOrEqual(12)
      }
    }
  })

  test('stored compact mode loads /promos without React hydration errors', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await seedCardMode(page, 'compact')
    const pageErrors: string[] = []
    const consoleMessages: string[] = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error)))
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') {
        consoleMessages.push(`${message.type()}: ${message.text()}`)
      }
    })

    await gotoWithLocale(page, '/promos?fixture=partial-total', 'id')
    await expect(page.getByTestId('offer-tile')).toHaveCount(4)
    await expect(page.getByTestId('offer-tile').first()).toHaveAttribute(
      'data-card-mode',
      'compact'
    )
    await page.waitForTimeout(200)

    expect(pageErrors).toEqual([])
    const hydrationErrors = consoleMessages.filter((message) =>
      /#418|#423|#425|hydration|hydrating|did not match|Text content does not match|server HTML/i.test(
        message
      )
    )
    expect(hydrationErrors).toEqual([])
  })

  test('compact Home row follows Favorit layout and swipes left to add to Belanja', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await seedCardMode(page, 'compact')
    await gotoWithLocale(page, '/?fixture=two-region', 'id')

    const tile = page.getByTestId('offer-tile').first()
    await expect(tile).toHaveAttribute('data-card-mode', 'compact')
    await expect(tile.getByText('Superindo')).toBeVisible()
    await expect(tile.getByText(/2 L/)).toBeVisible()

    const layout = await tile.evaluate((el) => {
      const price = el.querySelector<HTMLElement>('.text-berry-deep')
      const aside = price?.parentElement?.parentElement ?? null
      const discount = el.querySelector<HTMLElement>('.a1-gold-pill')
      const title = el.querySelector('strong')
      const titleRow = title?.parentElement ?? null
      const descriptor = titleRow?.querySelector('span') ?? null
      return {
        priceFontSize: price ? parseFloat(window.getComputedStyle(price).fontSize) : 0,
        asideWidth: aside?.getBoundingClientRect().width ?? 0,
        discountInAside: Boolean(aside && discount && aside.contains(discount)),
        titleRowDisplay: titleRow ? window.getComputedStyle(titleRow).display : '',
        titleRowWrap: titleRow ? window.getComputedStyle(titleRow).flexWrap : '',
        descriptorInTitleRow: Boolean(titleRow && descriptor?.parentElement === titleRow),
      }
    })
    expect(layout.priceFontSize).toBe(18)
    expect(layout.asideWidth).toBe(88)
    expect(layout.discountInAside).toBe(true)
    expect(layout.titleRowDisplay).toBe('flex')
    expect(layout.titleRowWrap).toBe('wrap')
    expect(layout.descriptorInTitleRow).toBe(true)

    const tray = tile.locator('[data-swipe-actions]')
    const addButton = tile.getByRole('button', { name: copy('id', 'truth.addToShopping') })
    const tileBox = await tile.boundingBox()
    expect(tileBox).not.toBeNull()
    if (!tileBox) {
      return
    }

    await page.mouse.move(tileBox.x + tileBox.width - 24, tileBox.y + tileBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(tileBox.x + tileBox.width - 150, tileBox.y + tileBox.height / 2, {
      steps: 8,
    })
    await page.mouse.up()

    await expect
      .poll(async () => {
        const box = await tray.boundingBox()
        return box ? Math.round(tileBox.x + tileBox.width - box.x) : 0
      })
      .toBeGreaterThanOrEqual(88)
    await expect(addButton).toHaveText(copy('id', 'truth.addToShoppingShort'))

    await addButton.click()
    await expect(
      tile.getByRole('button', { name: copy('id', 'truth.inShopping') })
    ).toHaveAttribute('aria-pressed', 'true')
    await expect
      .poll(async () =>
        page.evaluate((key) => {
          const raw = window.localStorage.getItem(key)
          if (!raw) {
            return false
          }
          const parsed = JSON.parse(raw) as {
            shoppingList?: { items?: Array<{ offerId?: string }> }
          }
          return Boolean(
            parsed.shoppingList?.items?.some(
              (item) => item.offerId === '01930000-0000-7000-8000-000000001001'
            )
          )
        }, GUEST_STORE_KEY)
      )
      .toBe(true)
  })

  test('default image mode keeps the two-column image cards on /promos', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/promos?fixture=partial-total', 'id')
    await expect(page.getByTestId('offer-tile')).toHaveCount(4)

    const metrics = await measureOfferRows(page)
    expect(metrics.trackCounts).toEqual([2])
    expect(metrics.minHeight).toBeGreaterThanOrEqual(250)
    for (const row of metrics.rows) {
      expect(row.mode).toBeNull()
    }
    expect(metrics.rows.some((row) => row.hasImg || row.hasPackage)).toBe(true)
  })

  test('Profile Card view control switches compact mode end-to-end and persists', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/profile?fixture=partial-total', 'id')

    const group = page.getByRole('group', { name: copy('id', 'profile.cardModeLabel') })
    const imageButton = group.getByRole('button', { name: copy('id', 'profile.cardModeImage') })
    const compactButton = group.getByRole('button', { name: copy('id', 'profile.cardModeCompact') })
    await expect(imageButton).toHaveAttribute('aria-pressed', 'true')
    await expect(compactButton).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByText(copy('id', 'profile.cardModeHint'))).toHaveCount(0)
    const cardModeHelp = page.getByRole('button', { name: copy('id', 'profile.cardModeHelpAria') })
    await cardModeHelp.click()
    const helpDialog = page.getByRole('dialog', { name: copy('id', 'profile.cardModeLabel') })
    await expect(helpDialog).toBeVisible()
    await expect(helpDialog.getByText(copy('id', 'profile.cardModeHint'))).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(helpDialog).toHaveCount(0)

    await compactButton.click()
    await expect(compactButton).toHaveAttribute('aria-pressed', 'true')
    await expect(imageButton).toHaveAttribute('aria-pressed', 'false')
    expect(await page.evaluate((key) => window.localStorage.getItem(key), CARD_MODE_KEY)).toBe(
      'compact'
    )

    await gotoWithLocale(page, '/promos?fixture=partial-total', 'id')
    await expect(page.getByTestId('offer-tile').first()).toHaveAttribute(
      'data-card-mode',
      'compact'
    )
    const compactMetrics = await measureOfferRows(page)
    expect(compactMetrics.trackCounts).toEqual([1])
    expect(compactMetrics.rows.every((row) => !row.hasImg && !row.hasPackage)).toBe(true)

    await gotoWithLocale(page, '/profile?fixture=partial-total', 'id')
    await page
      .getByRole('group', { name: copy('id', 'profile.cardModeLabel') })
      .getByRole('button', { name: copy('id', 'profile.cardModeImage') })
      .click()
    expect(await page.evaluate((key) => window.localStorage.getItem(key), CARD_MODE_KEY)).toBe(
      'image'
    )

    await gotoWithLocale(page, '/promos?fixture=partial-total', 'id')
    expect(await page.getByTestId('offer-tile').first().getAttribute('data-card-mode')).toBeNull()
    const imageMetrics = await measureOfferRows(page)
    expect(imageMetrics.trackCounts).toEqual([2])

    await gotoWithLocale(page, '/profile?fixture=partial-total', 'en')
    const enGroup = page.getByRole('group', { name: 'Card view' })
    await expect(enGroup.getByRole('button', { name: 'With image' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(enGroup.getByRole('button', { name: 'Compact' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    await expect(page.getByText('Applies on this device.')).toHaveCount(0)
    await page.getByRole('button', { name: 'Card view information' }).click()
    const enHelpDialog = page.getByRole('dialog', { name: 'Card view' })
    await expect(enHelpDialog.getByText('Applies on this device.')).toBeVisible()
    await enHelpDialog.getByRole('button', { name: 'Close' }).last().click()
    await expect(enHelpDialog).toHaveCount(0)
  })

  test('compact mode passes axe-core WCAG 2.2 AA on Home, Promos, campaign items and Profile', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await seedCardMode(page, 'compact')

    for (const route of [
      '/?fixture=partial-total',
      '/promos?fixture=partial-total',
      `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=partial-total`,
      '/profile?fixture=partial-total',
    ]) {
      await gotoWithLocale(page, route, 'id')
      await expect(page.locator('h1').first()).toBeVisible()
      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
      const severe = results.violations.filter(
        (violation) => violation.impact === 'critical' || violation.impact === 'serious'
      )
      expect(
        severe,
        `Expected 0 critical/serious axe violations on compact ${route}, found:\n${JSON.stringify(severe, null, 2)}`
      ).toEqual([])
    }
  })
})
