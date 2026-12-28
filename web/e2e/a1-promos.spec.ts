import { expect, test } from '@playwright/test'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from '../src/fixtures'
import { OFFER_MEMBER_DUAL, OFFER_SANIA } from '../src/fixtures/catalog-fixtures'
import { contrastRatio, gotoWithLocale } from './helpers'
import { readUndersizedTouchTargets } from './a1-helpers'

test.describe('A1 “Roast & Ember” Promo explorer & shared catalog surfaces (#1162)', () => {
  const PROMO_VIEWPORTS = [
    { label: '320', width: 320, height: 568 },
    { label: '390', width: 390, height: 844 },
    { label: '1440', width: 1440, height: 900 },
  ] as const
  const LOCALES = ['id', 'en'] as const

  test('Promo explorer renders on the A1 dark canvas at 390/1440 in id/en with readable controls and 44px targets (#1162)', async ({
    page,
  }) => {
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error)))

    for (const locale of LOCALES) {
      for (const viewport of PROMO_VIEWPORTS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        await gotoWithLocale(page, '/promos?fixture=partial-total', locale)
        await expect(page.locator('h1')).toHaveCount(1)
        await expect(page.getByTestId('offer-tile')).toHaveCount(4)

        const metrics = await page.evaluate(() => {
          const read = (selector: string) => {
            const el = document.querySelector(selector) as HTMLElement | null
            if (!el) return null
            const style = window.getComputedStyle(el)
            const rect = el.getBoundingClientRect()
            return {
              className: el.className,
              backgroundColor: style.backgroundColor,
              backgroundImage: style.backgroundImage,
              color: style.color,
              borderColor: style.borderTopColor,
              position: style.position,
              rect: { top: rect.top, bottom: rect.bottom },
            }
          }
          const countEl = Array.from(document.querySelectorAll<HTMLElement>('main p')).find((p) =>
            /Menampilkan|Showing/.test(p.textContent ?? '')
          )
          const filterRow = document.querySelector(
            '[data-testid="promos-filter-row"]'
          ) as HTMLElement | null
          const categoryTrigger =
            Array.from(
              document.querySelectorAll<HTMLElement>('.a1-slab [aria-haspopup="listbox"]')
            ).find((el) => el.closest('[data-testid="promos-filter-row"]') === null) ?? null
          const toRect = (el: HTMLElement | null) => {
            if (!el) return null
            const rect = el.getBoundingClientRect()
            return {
              left: +rect.left.toFixed(2),
              right: +rect.right.toFixed(2),
              top: +rect.top.toFixed(2),
              bottom: +rect.bottom.toFixed(2),
              width: +rect.width.toFixed(2),
              height: +rect.height.toFixed(2),
            }
          }
          const categoryStyle = categoryTrigger ? window.getComputedStyle(categoryTrigger) : null
          const fontSizes: number[] = []
          for (const el of Array.from(document.querySelectorAll<HTMLElement>('main *'))) {
            const hasText = Array.from(el.childNodes).some(
              (node) =>
                node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim().length > 0
            )
            if (hasText) fontSizes.push(parseFloat(window.getComputedStyle(el).fontSize))
          }
          return {
            outer: read('.a1-page-outer'),
            canvas: read('.a1-canvas'),
            searchWrap: read('.a1-searchwrap'),
            search: read('.a1-search'),
            slab: read('.a1-slab'),
            h1: read('main h1'),
            tile: read('[data-testid="offer-tile"]'),
            dateTrigger: read('[data-testid="promos-filter-row"] button'),
            sortTrigger: read('[data-testid="promos-filter-row"] [aria-haspopup="listbox"]'),
            count: countEl
              ? {
                  text: (countEl.textContent ?? '').trim(),
                  color: window.getComputedStyle(countEl).color,
                }
              : null,
            oldCategoryRail: document.querySelector('[data-testid="promos-category-row"]') !== null,
            filterRow: toRect(filterRow),
            categoryTrigger: categoryTrigger
              ? {
                  text: (categoryTrigger.textContent ?? '').trim(),
                  ariaLabel: categoryTrigger.getAttribute('aria-label'),
                  ariaExpanded: categoryTrigger.getAttribute('aria-expanded'),
                  ariaHaspopup: categoryTrigger.getAttribute('aria-haspopup'),
                  color: categoryStyle?.color ?? null,
                  backgroundColor: categoryStyle?.backgroundColor ?? null,
                  borderColor: categoryStyle?.borderTopColor ?? null,
                  rect: toRect(categoryTrigger),
                }
              : null,
            minFontSize: fontSizes.length > 0 ? Math.min(...fontSizes) : 12,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })

        // Shared target-size check: counts an icon button's transparent ::after
        // hit box (the 32px add slab over the card image keeps 44×44).
        const undersized = await readUndersizedTouchTargets(page)
        const label = `${viewport.width} (${locale})`
        expect(metrics.outer?.className, `outer dark at ${label}`).toContain('a1-page-outer')
        expect(metrics.outer?.backgroundColor).toBe('rgb(16, 13, 11)')
        expect(metrics.canvas?.className).toContain('a1-canvas')
        expect(metrics.canvas?.backgroundColor).toBe('rgb(26, 21, 19)')
        expect(metrics.canvas?.backgroundImage).toContain('linear-gradient')
        expect(metrics.searchWrap?.className).toContain('a1-searchwrap')
        expect(metrics.searchWrap?.position).toBe('sticky')
        expect(metrics.searchWrap?.backgroundImage).toContain('linear-gradient')
        expect(metrics.search?.backgroundColor).toBe('rgb(43, 36, 33)')
        expect(metrics.search?.borderColor).toBe('rgba(245, 166, 23, 0.34)')
        expect(metrics.slab?.className).toContain('a1-slab')
        expect(metrics.slab?.backgroundColor).toBe('rgb(25, 20, 18)')
        expect(metrics.slab?.backgroundImage).toContain('linear-gradient')
        expect(metrics.slab?.borderColor).toBe('rgba(245, 166, 23, 0.34)')
        expect(metrics.h1?.color).toBe('rgb(255, 249, 242)')
        expect(metrics.count?.text.length).toBeGreaterThan(0)
        expect(metrics.count?.color).toBe('rgb(233, 222, 212)')
        expect(metrics.count).not.toBeNull()
        expect(
          contrastRatio(metrics.count!.color, metrics.canvas!.backgroundColor)
        ).toBeGreaterThanOrEqual(4.5)
        expect(metrics.dateTrigger?.color).toBe('rgb(255, 249, 242)')
        expect(metrics.dateTrigger?.borderColor).toBe('rgba(245, 166, 23, 0.34)')
        expect(metrics.sortTrigger?.color).toBe('rgb(255, 249, 242)')
        expect(metrics.sortTrigger?.borderColor).toBe('rgba(245, 166, 23, 0.34)')
        // The category rail is replaced by one full-width gold-haired espresso
        // select below the date+sort row (owner refinement 2026-12-27).
        expect(metrics.oldCategoryRail, `old category rail at ${label}`).toBe(false)
        expect(metrics.categoryTrigger, `category select missing at ${label}`).not.toBeNull()
        expect(metrics.filterRow, `filter row missing at ${label}`).not.toBeNull()
        if (metrics.categoryTrigger && metrics.filterRow && metrics.categoryTrigger.rect) {
          const categoryText = locale === 'id' ? 'Semua kategori' : 'All categories'
          const categoryLabel = locale === 'id' ? 'Kategori' : 'Category'
          expect(metrics.categoryTrigger.text, `category label at ${label}`).toBe(categoryText)
          expect(metrics.categoryTrigger.ariaLabel).toBe(categoryLabel)
          expect(metrics.categoryTrigger.ariaHaspopup).toBe('listbox')
          expect(metrics.categoryTrigger.ariaExpanded).toBe('false')
          expect(metrics.categoryTrigger.color).toBe('rgb(255, 249, 242)')
          expect(metrics.categoryTrigger.borderColor).toBe('rgba(245, 166, 23, 0.34)')
          expect(metrics.categoryTrigger.backgroundColor).toBe('rgba(255, 255, 255, 0.08)')
          expect(metrics.categoryTrigger.rect.top).toBeGreaterThanOrEqual(
            metrics.filterRow.bottom + 7
          )
          expect(
            Math.abs(metrics.categoryTrigger.rect.left - metrics.filterRow.left)
          ).toBeLessThanOrEqual(1)
          expect(
            Math.abs(metrics.categoryTrigger.rect.width - metrics.filterRow.width)
          ).toBeLessThanOrEqual(1)
        }
        expect(metrics.tile?.className).toContain('a1-card')
        expect(metrics.tile?.backgroundColor).toBe('rgb(250, 242, 229)')
        // Search pill → filter slab keeps the 12px gap (#1090): 10px fade pad + 2px margin.
        const pillToSlabGap = (metrics.slab?.rect.top ?? 0) - (metrics.search?.rect.bottom ?? 0)
        expect(pillToSlabGap, `search→slab gap at ${label}`).toBeGreaterThanOrEqual(11.5)
        expect(pillToSlabGap, `search→slab gap at ${label}`).toBeLessThanOrEqual(12.5)
        expect(undersized, `undersized targets at ${label}`).toEqual([])
        expect(metrics.minFontSize, `sub-12px text at ${label}`).toBeGreaterThanOrEqual(12)
        expect(metrics.scrollWidth, `overflow at ${label}`).toBeLessThanOrEqual(metrics.innerWidth)

        // Open the category select: all curated groups are reachable without a
        // horizontal scroll rail; options are 44px rows with the gold selected
        // wash (never berry), and Escape closes/restores focus.
        const categoryLabel = locale === 'id' ? 'Kategori' : 'Category'
        const categoryText = locale === 'id' ? 'Semua kategori' : 'All categories'
        const categoryButton = page.getByRole('button', { name: categoryLabel })
        await expect(categoryButton).toBeVisible()
        await categoryButton.click()
        await expect(categoryButton).toHaveAttribute('aria-expanded', 'true')
        const categoryList = page.getByRole('listbox', { name: categoryLabel })
        await expect(categoryList).toBeVisible()
        const categoryOptions = categoryList.getByRole('option')
        await expect(categoryOptions).toHaveCount(3)
        await expect(categoryOptions.first()).toContainText(categoryText)
        await expect(categoryOptions.first()).toHaveAttribute('aria-selected', 'true')
        const optionGeometry = await categoryList.evaluate((list) => {
          const rect = list.getBoundingClientRect()
          const options = Array.from(list.querySelectorAll<HTMLElement>('[role="option"]'))
          const selected = list.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
          const selectedStyle = selected ? window.getComputedStyle(selected) : null
          return {
            list: { left: rect.left, right: rect.right, width: rect.width },
            minOptionHeight: Math.min(...options.map((o) => o.getBoundingClientRect().height)),
            optionsInside:
              options.length > 0 &&
              options.every((o) => {
                const r = o.getBoundingClientRect()
                return r.left >= rect.left - 1 && r.right <= rect.right + 1
              }),
            selected: selected
              ? {
                  className: selected.className,
                  backgroundColor: selectedStyle?.backgroundColor ?? null,
                  color: selectedStyle?.color ?? null,
                }
              : null,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })
        expect(
          optionGeometry.minOptionHeight,
          `category option row at ${label}`
        ).toBeGreaterThanOrEqual(43.5)
        expect(optionGeometry.optionsInside, `category options overflow at ${label}`).toBe(true)
        expect(optionGeometry.list.left).toBeGreaterThanOrEqual(-0.5)
        expect(optionGeometry.list.right).toBeLessThanOrEqual(viewport.width + 0.5)
        expect(optionGeometry.scrollWidth).toBeLessThanOrEqual(optionGeometry.innerWidth)
        expect(optionGeometry.selected?.className).toContain('bg-a1-gold-wash-14')
        expect(optionGeometry.selected?.className).toContain('text-a1-gold-hi')
        expect(optionGeometry.selected?.backgroundColor).toBe('rgba(245, 166, 23, 0.14)')
        expect(optionGeometry.selected?.color).toBe('rgb(255, 212, 100)')
        expect(optionGeometry.selected?.className).not.toContain('a1-berry-cta')
        await page.keyboard.press('Escape')
        await expect(categoryList).toHaveCount(0)
        await expect(categoryButton).toHaveAttribute('aria-expanded', 'false')
        await expect(categoryButton).toBeFocused()
      }
    }
    expect(pageErrors).toEqual([])
  })

  test('Promo explorer empty, no-result, offline, error and stale states stay readable on the dark canvas at 390 in id/en (#1162)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error)))
    const stateCases = [
      {
        url: '/promos?fixture=empty',
        text: { id: 'Belum ada promo terverifikasi saat ini', en: 'No verified promos right now' },
      },
      {
        url: '/promos?fixture=one&q=zzzzqqq',
        text: { id: 'Tidak ada promo yang cocok', en: 'No matching promos' },
      },
      {
        url: '/promos?fixture=one&category=lainnya',
        text: { id: 'Tidak ada promo yang cocok', en: 'No matching promos' },
      },
      {
        url: '/promos?fixture=offline',
        text: { id: 'Kamu sedang offline', en: "You're offline" },
      },
      {
        url: '/promos?fixture=error',
        text: { id: 'Server sedang mengalami gangguan', en: 'Our server ran into an error' },
      },
      {
        url: '/promos?fixture=stale',
        text: { id: /Data tidak lagi mutakhir/, en: /Data is stale/ },
      },
    ] as const

    for (const locale of LOCALES) {
      for (const stateCase of stateCases) {
        await gotoWithLocale(page, stateCase.url, locale)
        await expect(page.locator('h1')).toHaveCount(1)
        const message = page.getByText(stateCase.text[locale]).first()
        await expect(message).toBeVisible()

        const state = await message.evaluate((el) => {
          const style = window.getComputedStyle(el)
          let node: HTMLElement | null = el as HTMLElement
          let panelBg = ''
          while (node && node !== document.body) {
            const bg = window.getComputedStyle(node).backgroundColor
            if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') {
              panelBg = bg
              break
            }
            node = node.parentElement
          }
          const canvas = document.querySelector('.a1-canvas') as HTMLElement | null
          const slab = document.querySelector('.a1-slab') as HTMLElement | null
          const search = document.querySelector('.a1-search') as HTMLElement | null
          return {
            color: style.color,
            fontSize: parseFloat(style.fontSize),
            panelBg,
            canvasBg: canvas ? window.getComputedStyle(canvas).backgroundColor : null,
            slabBg: slab ? window.getComputedStyle(slab).backgroundColor : null,
            searchBg: search ? window.getComputedStyle(search).backgroundColor : null,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })

        const label = `${stateCase.url} (${locale})`
        expect(state.canvasBg, `canvas at ${label}`).toBe('rgb(26, 21, 19)')
        expect(state.slabBg, `slab at ${label}`).toBe('rgb(25, 20, 18)')
        expect(state.searchBg, `search at ${label}`).toBe('rgb(43, 36, 33)')
        expect(state.panelBg, `state panel at ${label}`).not.toBe('')
        expect(
          contrastRatio(state.color, state.panelBg),
          `state text contrast at ${label}`
        ).toBeGreaterThanOrEqual(4.5)
        expect(state.fontSize, `state text size at ${label}`).toBeGreaterThanOrEqual(12)
        expect(state.scrollWidth, `overflow at ${label}`).toBeLessThanOrEqual(state.innerWidth)
      }
    }
    expect(pageErrors).toEqual([])
  })

  test('Promo explorer active date, category, query chips and date modal stay A1 at 390/1440 in id/en (#1162)', async ({
    page,
  }) => {
    for (const locale of LOCALES) {
      for (const viewport of PROMO_VIEWPORTS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        await gotoWithLocale(
          page,
          '/promos?fixture=partial-total&date=2026-12-01&category=sembako&q=sania',
          locale
        )
        await expect(page.locator('h1')).toHaveCount(1)
        await expect(page.getByTestId('offer-tile').first()).toBeVisible()
        // The active date/category styles land post-hydration; let their
        // transition-colors settle so computed colors are the final values.
        await page.waitForTimeout(250)

        const controls = await page.evaluate(() => {
          const slab = document.querySelector('.a1-slab') as HTMLElement
          const dateTrigger = document.querySelector(
            '[data-testid="promos-filter-row"] button'
          ) as HTMLElement
          const categoryTrigger =
            Array.from(slab.querySelectorAll<HTMLElement>('[aria-haspopup="listbox"]')).find(
              (el) => el.closest('[data-testid="promos-filter-row"]') === null
            ) ?? null
          const removeButtons = Array.from(
            slab.querySelectorAll<HTMLElement>('button[aria-label]')
          ).filter((button) =>
            /Hapus filter|Remove filter/.test(button.getAttribute('aria-label') ?? '')
          )
          const clearAll = Array.from(slab.querySelectorAll<HTMLElement>('button')).find((button) =>
            /Hapus semua|Clear all/.test(button.textContent ?? '')
          )
          const dateStyle = window.getComputedStyle(dateTrigger)
          const categoryStyle = categoryTrigger ? window.getComputedStyle(categoryTrigger) : null
          const clearStyle = clearAll ? window.getComputedStyle(clearAll) : null
          const chipPill = removeButtons[0]?.parentElement as HTMLElement | null
          const chipStyle = chipPill ? window.getComputedStyle(chipPill) : null
          return {
            dateColor: dateStyle.color,
            dateBg: dateStyle.backgroundColor,
            dateBorder: dateStyle.borderTopColor,
            categoryText: (categoryTrigger?.textContent ?? '').trim(),
            categoryAriaLabel: categoryTrigger?.getAttribute('aria-label') ?? null,
            categoryColor: categoryStyle?.color ?? null,
            categoryBg: categoryStyle?.backgroundColor ?? null,
            categoryBorder: categoryStyle?.borderTopColor ?? null,
            oldCategoryRail: document.querySelector('[data-testid="promos-category-row"]') !== null,
            removeCount: removeButtons.length,
            chipPill: chipStyle
              ? {
                  color: chipStyle.color,
                  bg: chipStyle.backgroundColor,
                  border: chipStyle.borderTopColor,
                }
              : null,
            clearAll: clearStyle
              ? {
                  color: clearStyle.color,
                  bg: clearStyle.backgroundColor,
                  border: clearStyle.borderTopColor,
                }
              : null,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })

        const label = `${viewport.width} (${locale})`
        const categoryLabel = locale === 'id' ? 'Kategori' : 'Category'
        const categoryText = locale === 'id' ? 'Sembako' : 'Pantry Staples'
        expect(controls.dateColor, `active date text at ${label}`).toBe('rgb(254, 243, 212)')
        expect(controls.dateBg).toBe('rgba(245, 166, 23, 0.13)')
        expect(controls.dateBorder).toBe('rgba(245, 166, 23, 0.58)')
        // Category is shown by the select (gold-haired espresso idle palette,
        // active value in the trigger) with no duplicate category chip.
        expect(controls.oldCategoryRail).toBe(false)
        expect(controls.categoryText).toBe(categoryText)
        expect(controls.categoryAriaLabel).toBe(categoryLabel)
        expect(controls.categoryColor).toBe('rgb(255, 249, 242)')
        expect(controls.categoryBg).toBe('rgba(255, 255, 255, 0.08)')
        expect(controls.categoryBorder).toBe('rgba(245, 166, 23, 0.34)')
        expect(controls.removeCount, `active chips at ${label}`).toBe(2)
        await expect(
          page.getByRole('button', {
            name: locale === 'id' ? 'Hapus filter Sembako' : 'Remove filter Pantry Staples',
          })
        ).toHaveCount(0)
        expect(controls.chipPill?.color).toBe('rgb(255, 249, 242)')
        expect(controls.chipPill?.bg).toBe('rgba(245, 166, 23, 0.13)')
        expect(controls.chipPill?.border).toBe('rgba(245, 166, 23, 0.42)')
        expect(controls.clearAll?.color).toBe('rgb(255, 212, 100)')
        expect(controls.clearAll?.bg).toBe('rgba(245, 166, 23, 0.13)')
        expect(controls.clearAll?.border).toBe('rgba(245, 166, 23, 0.58)')
        expect(controls.scrollWidth, `overflow at ${label}`).toBeLessThanOrEqual(
          controls.innerWidth
        )

        // The active group is the selected gold-wash option in the dark
        // option list, not a berry chip.
        const categoryButton = page.getByRole('button', { name: categoryLabel })
        await expect(categoryButton).toContainText(categoryText)
        await categoryButton.click()
        const categoryList = page.getByRole('listbox', { name: categoryLabel })
        await expect(categoryList).toBeVisible()
        const selectedOption = categoryList.locator('[role="option"][aria-selected="true"]')
        await expect(selectedOption).toHaveCount(1)
        await expect(selectedOption).toContainText(categoryText)
        const selectedOptionStyle = await selectedOption.evaluate((el) => {
          const style = window.getComputedStyle(el)
          return {
            className: el.className,
            backgroundColor: style.backgroundColor,
            color: style.color,
          }
        })
        expect(selectedOptionStyle.className).toContain('bg-a1-gold-wash-14')
        expect(selectedOptionStyle.className).toContain('text-a1-gold-hi')
        expect(selectedOptionStyle.backgroundColor).toBe('rgba(245, 166, 23, 0.14)')
        expect(selectedOptionStyle.color).toBe('rgb(255, 212, 100)')
        expect(selectedOptionStyle.className).not.toContain('a1-berry-cta')
        await page.keyboard.press('Escape')
        await expect(categoryList).toHaveCount(0)

        // The date picker opens as the still-light wave-4 modal with readable
        // ink on porcelain, then closes cleanly from the dark slab.
        await page.locator('[data-testid="promos-filter-row"] button').first().click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        const dialogColors = await dialog.evaluate((el) => {
          const style = window.getComputedStyle(el)
          return { color: style.color, bg: style.backgroundColor }
        })
        expect(contrastRatio(dialogColors.color, dialogColors.bg)).toBeGreaterThanOrEqual(4.5)
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
      }
    }
  })

  test('Compact card rows stay readable on the dark Promo canvas at 390/1440 in id/en (#1162)', async ({
    page,
  }) => {
    await page.addInitScript((key) => {
      window.localStorage.setItem(key, 'compact')
    }, 'rumaq:card-mode')

    for (const locale of LOCALES) {
      for (const viewport of PROMO_VIEWPORTS) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        await gotoWithLocale(page, '/promos?fixture=partial-total', locale)
        await expect(page.locator('h1')).toHaveCount(1)
        await expect(page.getByTestId('offer-tile')).toHaveCount(4)

        const rows = await page.evaluate(() => {
          const canvas = document.querySelector('.a1-canvas') as HTMLElement
          const tiles = Array.from(
            document.querySelectorAll<HTMLElement>('[data-testid="offer-tile"]')
          )
          return {
            canvasBg: canvas ? window.getComputedStyle(canvas).backgroundColor : null,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            rows: tiles.map((tile) => {
              const style = window.getComputedStyle(tile)
              const title = tile.querySelector('strong') as HTMLElement | null
              const price = tile.querySelector('.text-berry-deep') as HTMLElement | null
              const addButton = tile.querySelector('button') as HTMLElement | null
              const addRect = addButton?.getBoundingClientRect()
              return {
                mode: tile.getAttribute('data-card-mode'),
                className: tile.className,
                bg: style.backgroundColor,
                bgImage: style.backgroundImage,
                titleColor: title ? window.getComputedStyle(title).color : null,
                priceColor: price ? window.getComputedStyle(price).color : null,
                addWidth: addRect?.width ?? 0,
                addHeight: addRect?.height ?? 0,
              }
            }),
          }
        })

        const label = `${viewport.width} (${locale})`
        expect(rows.canvasBg, `canvas at ${label}`).toBe('rgb(26, 21, 19)')
        expect(rows.scrollWidth, `overflow at ${label}`).toBeLessThanOrEqual(rows.innerWidth)
        for (const row of rows.rows) {
          expect(row.mode, `compact row at ${label}`).toBe('compact')
          expect(row.className).toContain('a1-panel')
          expect(row.bg).toBe('rgb(250, 242, 229)')
          expect(row.bgImage).toContain('linear-gradient')
          expect(
            contrastRatio(row.titleColor!, row.bg),
            `title contrast at ${label}`
          ).toBeGreaterThanOrEqual(4.5)
          expect(
            contrastRatio(row.priceColor!, row.bg),
            `price contrast at ${label}`
          ).toBeGreaterThanOrEqual(4.5)
          expect(row.addWidth).toBeGreaterThanOrEqual(44)
          expect(row.addHeight).toBeGreaterThanOrEqual(44)
        }
      }
    }
  })

  test('Promo filter, search and scroll position survive leaving for Home and returning via the Promo tab', async ({
    page,
  }) => {
    const fixture = getCatalogFixture('partial-total')
    const baseOffers = fixture.offersByRegion[FIXTURE_REGION_JKT_ID]
    const home =
      fixture.homeByRegion[FIXTURE_REGION_JKT_ID] ?? Object.values(fixture.homeByRegion)[0]
    expect(home).toBeDefined()
    const categoryCounts = (() => {
      const counts = new Map<string, number>()
      for (const offer of baseOffers.items) {
        const slug = offer.product.categorySlug
        if (slug) counts.set(slug, (counts.get(slug) ?? 0) + 1)
      }
      return [...counts.entries()].map(([slug, count]) => ({ slug, count }))
    })()

    await page.route('**/api/v1/meta*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fixture.meta),
      })
    )
    await page.route('**/api/v1/home*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(home),
      })
    )
    await page.route('**/api/v1/offers*', (route) => {
      const url = new URL(route.request().url())
      const category = url.searchParams.get('category')
      const q = url.searchParams.get('q')?.trim().toLowerCase()
      const allowedSlugs = category ? new Set(category.split(',')) : null
      let items = baseOffers.items.filter(
        (offer) =>
          !allowedSlugs ||
          (offer.product.categorySlug !== null && allowedSlugs.has(offer.product.categorySlug))
      )
      if (q) {
        items = items.filter((offer) =>
          `${offer.product.brand ?? ''} ${offer.product.name} ${offer.product.variant ?? ''} ${offer.product.sizeLabel ?? ''}`
            .toLowerCase()
            .includes(q)
        )
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...baseOffers,
          items,
          meta: { ...baseOffers.meta, totalVerifiedInScope: items.length },
          categoryCounts,
        }),
      })
    })

    await page.setViewportSize({ width: 390, height: 420 })
    await gotoWithLocale(page, '/promos?fixture=partial-total', 'id')
    await expect(page.getByTestId('offer-tile')).toHaveCount(4)

    const categoryButton = page.getByRole('button', { name: 'Kategori' })
    await categoryButton.click()
    await page
      .getByRole('listbox', { name: 'Kategori' })
      .getByRole('option', { name: 'Sembako' })
      .click()
    await expect(page).toHaveURL(/category=sembako/)
    await expect(categoryButton).toContainText('Sembako')
    await expect(page.getByTestId('offer-tile')).toHaveCount(3)

    const searchInput = page.locator('#global-search-input')
    await searchInput.fill('goreng')
    await page.getByRole('button', { name: 'Cari', exact: true }).click()
    await expect(page).toHaveURL(/[?&]q=goreng(&|$)/)
    await expect(page.getByRole('button', { name: 'Hapus filter goreng' })).toBeVisible()
    await expect(page.getByTestId('offer-tile')).toHaveCount(2)

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(100)
    const promosScroll = await page.evaluate(() => window.scrollY)
    const nav = page.getByRole('navigation', { name: 'Navigasi bawah' })

    await nav.getByRole('link', { name: 'Beranda' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByTestId('home-hero-count')).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(50)

    await nav.getByRole('link', { name: 'Promo' }).click()
    await expect(page).toHaveURL(/\/promos\?/)
    const restoredUrl = new URL(page.url())
    expect(restoredUrl.searchParams.get('category')).toBe('sembako')
    expect(restoredUrl.searchParams.get('q')).toBe('goreng')
    await expect(page.getByRole('button', { name: 'Kategori' })).toContainText('Sembako')
    await expect(page.locator('#global-search-input')).toHaveValue('goreng')
    await expect(page.getByRole('button', { name: 'Hapus filter goreng' })).toBeVisible()
    await expect(page.getByTestId('offer-tile')).toHaveCount(2)
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThanOrEqual(promosScroll - 2)
  })

  test('Load more pagination renders the A1 gold action CTA and loads the next page on the dark canvas (#1162)', async ({
    page,
  }) => {
    const base = getCatalogFixture('partial-total')
    const baseOffers = base.offersByRegion[FIXTURE_REGION_JKT_ID]
    const page1 = {
      ...baseOffers,
      items: [OFFER_SANIA],
      pageInfo: { hasMore: true, nextCursor: 'cursor-2', limit: 1 },
      meta: { ...baseOffers.meta, totalVerifiedInScope: 2 },
    }
    const page2 = {
      ...baseOffers,
      items: [OFFER_MEMBER_DUAL],
      pageInfo: { hasMore: false, nextCursor: null, limit: 1 },
      meta: { ...baseOffers.meta, totalVerifiedInScope: 2 },
    }
    await page.route('**/api/v1/meta*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(base.meta),
      })
    )
    await page.route('**/api/v1/offers*', (route) => {
      const url = new URL(route.request().url())
      const payload = url.searchParams.get('cursor') === 'cursor-2' ? page2 : page1
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(payload),
      })
    })

    await page.setViewportSize({ width: 390, height: 844 })
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error)))
    await gotoWithLocale(page, '/promos', 'id')
    await expect(page.getByText('Sania Minyak Goreng Pouch')).toBeVisible()

    const loadMore = page.getByRole('button', { name: 'Muat lebih banyak' })
    await expect(loadMore).toBeVisible()
    const style = await loadMore.evaluate((el) => {
      const computed = window.getComputedStyle(el)
      const rect = el.getBoundingClientRect()
      return {
        color: computed.color,
        backgroundColor: computed.backgroundColor,
        backgroundImage: computed.backgroundImage,
        borderColor: computed.borderTopColor,
        width: rect.width,
        height: rect.height,
      }
    })
    expect(style.color).toBe('rgb(33, 28, 25)')
    expect(style.backgroundColor).toBe('rgb(245, 166, 23)')
    expect(style.backgroundImage).toContain('linear-gradient')
    expect(style.borderColor).toBe('rgba(255, 255, 255, 0.16)')
    expect(contrastRatio(style.color, style.backgroundColor)).toBeGreaterThanOrEqual(4.5)
    expect(style.width).toBeGreaterThanOrEqual(44)
    expect(style.height).toBeGreaterThanOrEqual(44)

    await loadMore.click()
    await expect(page.getByText('Ultra Milk Susu UHT Full Cream')).toBeVisible()
    await expect(page.getByTestId('offer-tile')).toHaveCount(2)
    await expect(page.getByRole('button', { name: 'Muat lebih banyak' })).toHaveCount(0)

    const canvas = await page.evaluate(() => ({
      canvasBg: window.getComputedStyle(document.querySelector('.a1-canvas')!).backgroundColor,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }))
    expect(canvas.canvasBg).toBe('rgb(26, 21, 19)')
    expect(canvas.scrollWidth).toBeLessThanOrEqual(canvas.innerWidth)
    expect(pageErrors).toEqual([])
  })
})
