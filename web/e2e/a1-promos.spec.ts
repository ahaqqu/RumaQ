import { expect, test } from '@playwright/test'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from '../src/fixtures'
import { OFFER_MEMBER_DUAL, OFFER_SANIA } from '../src/fixtures/catalog-fixtures'
import { contrastRatio, gotoWithLocale } from './helpers'

test.describe('A1 “Roast & Ember” Promo explorer & shared catalog surfaces (#1162)', () => {
  const PROMO_VIEWPORTS = [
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
          const rail = document.querySelector('[data-testid="promos-category-row"]')
          const chipStyle = (el: HTMLElement | null | undefined) => {
            if (!el) return null
            const style = window.getComputedStyle(el)
            return {
              text: (el.textContent ?? '').trim(),
              color: style.color,
              backgroundColor: style.backgroundColor,
              backgroundImage: style.backgroundImage,
              borderColor: style.borderTopColor,
            }
          }
          const undersized: Array<{ text: string; width: number; height: number }> = []
          for (const el of Array.from(
            document.querySelectorAll<HTMLElement>(
              'header button, header a, nav a, main button, main a, main input, main select'
            )
          )) {
            if (el.classList.contains('skip-link')) continue
            const style = window.getComputedStyle(el)
            if (style.display === 'none' || style.visibility === 'hidden') continue
            const rect = el.getBoundingClientRect()
            if (rect.width === 0 || rect.height === 0) continue
            if (rect.width < 43.5 || rect.height < 43.5) {
              undersized.push({
                text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              })
            }
          }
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
            activeChip: chipStyle(rail?.querySelector<HTMLElement>('button[aria-pressed="true"]')),
            idleChip: chipStyle(rail?.querySelector<HTMLElement>('button[aria-pressed="false"]')),
            undersized,
            minFontSize: fontSizes.length > 0 ? Math.min(...fontSizes) : 12,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })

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
        expect(metrics.activeChip?.backgroundColor).toBe('rgb(194, 14, 86)')
        expect(metrics.activeChip?.backgroundImage).toContain('linear-gradient')
        expect(metrics.activeChip?.color).toBe('rgb(255, 255, 255)')
        expect(metrics.activeChip).not.toBeNull()
        expect(
          contrastRatio(metrics.activeChip!.color, metrics.activeChip!.backgroundColor)
        ).toBeGreaterThanOrEqual(4.5)
        expect(metrics.idleChip?.color).toBe('rgb(255, 249, 242)')
        expect(metrics.idleChip?.backgroundColor).toBe('rgba(255, 255, 255, 0.08)')
        expect(metrics.tile?.className).toContain('a1-card')
        expect(metrics.tile?.backgroundColor).toBe('rgb(250, 242, 229)')
        // Search pill → filter slab keeps the 12px gap (#1090): 10px fade pad + 2px margin.
        const pillToSlabGap = (metrics.slab?.rect.top ?? 0) - (metrics.search?.rect.bottom ?? 0)
        expect(pillToSlabGap, `search→slab gap at ${label}`).toBeGreaterThanOrEqual(11.5)
        expect(pillToSlabGap, `search→slab gap at ${label}`).toBeLessThanOrEqual(12.5)
        expect(metrics.undersized, `undersized targets at ${label}`).toEqual([])
        expect(metrics.minFontSize, `sub-12px text at ${label}`).toBeGreaterThanOrEqual(12)
        expect(metrics.scrollWidth, `overflow at ${label}`).toBeLessThanOrEqual(metrics.innerWidth)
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
          const rail = document.querySelector('[data-testid="promos-category-row"]') as HTMLElement
          const activeCategory = rail.querySelector<HTMLElement>('button[aria-pressed="true"]')
          const removeButtons = Array.from(
            slab.querySelectorAll<HTMLElement>('button[aria-label]')
          ).filter((button) =>
            /Hapus filter|Remove filter/.test(button.getAttribute('aria-label') ?? '')
          )
          const clearAll = Array.from(slab.querySelectorAll<HTMLElement>('button')).find((button) =>
            /Hapus semua|Clear all/.test(button.textContent ?? '')
          )
          const dateStyle = window.getComputedStyle(dateTrigger)
          const activeStyle = activeCategory ? window.getComputedStyle(activeCategory) : null
          const clearStyle = clearAll ? window.getComputedStyle(clearAll) : null
          const chipPill = removeButtons[0]?.parentElement as HTMLElement | null
          const chipStyle = chipPill ? window.getComputedStyle(chipPill) : null
          return {
            dateColor: dateStyle.color,
            dateBg: dateStyle.backgroundColor,
            dateBorder: dateStyle.borderTopColor,
            activeCategoryText: (activeCategory?.textContent ?? '').trim(),
            activeCategoryBg: activeStyle?.backgroundColor ?? null,
            activeCategoryBgImage: activeStyle?.backgroundImage ?? null,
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
        expect(controls.dateColor, `active date text at ${label}`).toBe('rgb(254, 243, 212)')
        expect(controls.dateBg).toBe('rgba(245, 166, 23, 0.13)')
        expect(controls.dateBorder).toBe('rgba(245, 166, 23, 0.58)')
        expect(controls.activeCategoryBg).toBe('rgb(194, 14, 86)')
        expect(controls.activeCategoryBgImage).toContain('linear-gradient')
        expect(controls.removeCount, `active chips at ${label}`).toBe(3)
        expect(controls.chipPill?.color).toBe('rgb(255, 249, 242)')
        expect(controls.chipPill?.bg).toBe('rgba(245, 166, 23, 0.13)')
        expect(controls.chipPill?.border).toBe('rgba(245, 166, 23, 0.42)')
        expect(controls.clearAll?.color).toBe('rgb(255, 212, 100)')
        expect(controls.clearAll?.bg).toBe('rgba(245, 166, 23, 0.13)')
        expect(controls.clearAll?.border).toBe('rgba(245, 166, 23, 0.58)')
        expect(controls.scrollWidth, `overflow at ${label}`).toBeLessThanOrEqual(
          controls.innerWidth
        )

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
