import { expect, test } from '@playwright/test'
import { intersects, readPersonalHeaderGeometry, readUndersizedTouchTargets } from './a1-helpers'
import { CAMPAIGN_CURRENT_ID, PRODUCT_SANIA_ID, gotoWithLocale } from './helpers'

test.describe('A1 brochure cards, campaign detail & product detail (#1161, #1163)', () => {
  for (const width of [320, 390] as const) {
    for (const locale of ['id', 'en'] as const) {
      test(`Home A1 brochure card puts item/page/expiry under the title left-aligned and frames cover in espresso+gold at ${width}px (${locale}) (#1161)`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, '/?fixture=partial-total', locale)

        const section = page.locator('section').filter({
          has: page.getByRole('heading', {
            name: locale === 'id' ? 'Brosur Aktif' : 'Active Brochures',
          }),
        })
        const card = section.locator('a[href^="/campaigns/"]').first()
        await expect(card).toBeVisible()
        await expect(card.getByText('Katalog Mingguan Superindo')).toBeVisible()
        await expect(
          card.getByText(locale === 'id' ? 'Aktif' : 'Active', { exact: true })
        ).toHaveCount(0)

        const geometry = await card.evaluate((el, lang) => {
          const round = (value: number) => +value.toFixed(2)
          const toRect = (el: Element | null) => {
            if (!el) {
              return null
            }
            const rect = el.getBoundingClientRect()
            return {
              left: round(rect.left),
              right: round(rect.right),
              top: round(rect.top),
              bottom: round(rect.bottom),
              width: round(rect.width),
              height: round(rect.height),
            }
          }
          const itemRe = lang === 'id' ? /^\d+ produk$/ : /^\d+ products?$/
          const pageRe = lang === 'id' ? /^\d+ halaman$/ : /^\d+ pages?$/
          const expiryRe =
            lang === 'id' ? /^(\d+ hari|Besok|Hari ini)$/ : /^(\d+ days|Tomorrow|Today)$/
          const detailText = lang === 'id' ? 'Lihat detail & brosur' : 'View details & brochure'
          const spans = Array.from(el.querySelectorAll('span'))
          const item = spans.find((span) => itemRe.test((span.textContent ?? '').trim())) ?? null
          const pageCount =
            spans.find((span) => pageRe.test((span.textContent ?? '').trim())) ?? null
          const expiry =
            spans.find((span) => expiryRe.test((span.textContent ?? '').trim())) ?? null
          const row = item?.parentElement ?? null
          const rightColumn = row?.parentElement ?? null
          const titleBlock = rightColumn?.firstElementChild ?? null
          const title = titleBlock?.querySelector('h3') ?? null
          const meta = titleBlock?.querySelector('p') ?? null
          const store =
            spans.find((span) => {
              const cls = span.getAttribute('class') ?? ''
              return (
                cls.includes('rounded-full') &&
                cls.includes('bg-surface-2') &&
                cls.includes('border-a1-gold-line-mid')
              )
            }) ?? null
          const storeRow = store?.parentElement ?? null
          const cover = rightColumn?.parentElement?.firstElementChild ?? null
          const coverImg = cover?.querySelector('img') ?? null
          const coverStyle = cover ? getComputedStyle(cover) : null
          const coverImgStyle = coverImg ? getComputedStyle(coverImg) : null
          return {
            card: toRect(el),
            cardTag: el.tagName,
            cover: toRect(cover),
            coverImg: toRect(coverImg),
            coverBg: coverStyle?.backgroundColor ?? null,
            coverBorderColor: coverStyle?.borderTopColor ?? null,
            coverBorderWidth: coverStyle?.borderTopWidth ?? null,
            coverImgRadius: coverImgStyle?.borderRadius ?? null,
            title: toRect(title),
            meta: toRect(meta),
            rightColumn: toRect(rightColumn),
            titleBlock: toRect(titleBlock),
            row: toRect(row),
            rowClass: row?.getAttribute('class') ?? null,
            rowJustify: row ? getComputedStyle(row).justifyContent : null,
            item: toRect(item),
            page: toRect(pageCount),
            expiry: toRect(expiry),
            order: row
              ? Array.from(row.children).map((child) => {
                  const text = (child.textContent ?? '').trim()
                  if (itemRe.test(text)) return 'item'
                  if (pageRe.test(text)) return 'page'
                  if (expiryRe.test(text)) return 'expiry'
                  return text
                })
              : [],
            store: toRect(store),
            storeRow: toRect(storeRow),
            storeRowClass: storeRow?.getAttribute('class') ?? null,
            storeClass: store?.getAttribute('class') ?? null,
            hasDetailText: (el.textContent ?? '').includes(detailText),
            detailCtaCount: el.querySelectorAll('.a1-secondary-cta').length,
            footerDividerCount: el.querySelectorAll('.border-t').length,
            lastChildClass: el.lastElementChild?.getAttribute('class') ?? null,
            nestedLinks: el.querySelectorAll('a').length,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        }, locale)

        expect(geometry.card, 'brochure card missing').not.toBeNull()
        expect(geometry.row, 'brochure metrics row missing').not.toBeNull()
        expect(geometry.item, 'brochure item count missing').not.toBeNull()
        expect(geometry.page, 'brochure page count missing').not.toBeNull()
        expect(geometry.expiry, 'brochure expiry badge missing').not.toBeNull()
        expect(geometry.title, 'brochure title missing').not.toBeNull()
        expect(geometry.meta, 'brochure validity line missing').not.toBeNull()
        expect(geometry.cover, 'brochure cover tile missing').not.toBeNull()
        expect(geometry.store, 'brochure store badge missing').not.toBeNull()
        expect(geometry.storeRow, 'brochure store top row missing').not.toBeNull()
        if (
          !geometry.card ||
          !geometry.row ||
          !geometry.item ||
          !geometry.page ||
          !geometry.expiry ||
          !geometry.title ||
          !geometry.meta ||
          !geometry.rightColumn ||
          !geometry.titleBlock ||
          !geometry.cover ||
          !geometry.coverImg ||
          !geometry.store ||
          !geometry.storeRow
        ) {
          return
        }

        expect(geometry.cardTag).toBe('A')
        expect(geometry.nestedLinks).toBe(0)
        expect(geometry.order).toEqual(['item', 'page', 'expiry'])
        // Metrics sit left-aligned in the right text column directly under the
        // validity line, never right-aligned in a bottom footer row.
        expect(geometry.rowClass).toContain('flex')
        expect(geometry.rowClass).toContain('flex-wrap')
        expect(geometry.rowClass).toContain('items-center')
        expect(geometry.rowClass).not.toContain('justify-end')
        expect(['normal', 'flex-start', 'flow-start', 'start']).toContain(geometry.rowJustify)
        expect(Math.abs(geometry.row.left - geometry.meta.left)).toBeLessThanOrEqual(1)
        expect(geometry.row.left).toBeGreaterThanOrEqual(geometry.rightColumn.left - 1)
        expect(geometry.row.right).toBeLessThanOrEqual(geometry.rightColumn.right + 1)
        expect(geometry.row.top).toBeGreaterThanOrEqual(geometry.meta.bottom)
        expect(geometry.row.top - geometry.meta.bottom).toBeLessThanOrEqual(16)
        expect(Math.abs(geometry.item.left - geometry.row.left)).toBeLessThanOrEqual(1)
        for (const rect of [geometry.item, geometry.page, geometry.expiry]) {
          expect(rect.left).toBeGreaterThanOrEqual(geometry.row.left - 1)
          expect(rect.right).toBeLessThanOrEqual(geometry.row.right + 1)
          expect(rect.left).toBeGreaterThanOrEqual(geometry.card.left)
          expect(rect.right).toBeLessThanOrEqual(geometry.card.right)
          expect(rect.top).toBeGreaterThanOrEqual(geometry.card.top)
          expect(rect.bottom).toBeLessThanOrEqual(geometry.card.bottom)
        }
        expect(intersects(geometry.item, geometry.page)).toBe(false)
        expect(intersects(geometry.page, geometry.expiry)).toBe(false)
        expect(intersects(geometry.item, geometry.expiry)).toBe(false)
        // Cover sits in the top-left, to the left of the text column.
        expect(geometry.cover.right).toBeLessThanOrEqual(geometry.rightColumn.left)
        expect(geometry.coverImg.left).toBeGreaterThan(geometry.cover.left)
        expect(geometry.coverImg.top).toBeGreaterThan(geometry.cover.top)
        expect(geometry.coverImg.width).toBeLessThan(geometry.cover.width)
        expect(geometry.coverImg.height).toBeLessThan(geometry.cover.height)

        // Richer A1 treatment: gold-strong card/cover border and espresso
        // cover frame (owner decision 2026-12-27).
        expect(geometry.coverBg).toBe('rgb(33, 28, 25)')
        expect(geometry.coverBorderColor).toContain('245, 166, 23')
        expect(geometry.coverBorderWidth).toBe('2px')
        expect(geometry.coverImgRadius).toBe('8px')

        // Store badge moved to the top row of the right text/meta column above
        // the title, aligned with the cover top (owner refinement 2026-12-27).
        expect(geometry.storeRowClass).toContain('flex')
        expect(geometry.storeRowClass).toContain('flex-wrap')
        expect(geometry.storeRowClass).toContain('items-center')
        expect(geometry.storeRowClass).toContain('gap-2')
        expect(geometry.storeClass).toContain('rounded-full')
        expect(geometry.storeClass).toContain('bg-surface-2')
        expect(geometry.storeClass).toContain('border-a1-gold-line-mid')
        expect(geometry.store.left).toBeGreaterThanOrEqual(geometry.rightColumn.left - 1)
        expect(geometry.store.right).toBeLessThanOrEqual(geometry.rightColumn.right + 1)
        expect(geometry.store.top).toBeGreaterThanOrEqual(geometry.rightColumn.top - 1)
        expect(geometry.storeRow.top).toBeGreaterThanOrEqual(geometry.rightColumn.top - 1)
        expect(Math.abs(geometry.storeRow.top - geometry.cover.top)).toBeLessThanOrEqual(1)
        expect(Math.abs(geometry.store.top - geometry.cover.top)).toBeLessThanOrEqual(1)
        expect(geometry.store.bottom).toBeLessThanOrEqual(geometry.title.top)
        expect(geometry.store.bottom).toBeLessThanOrEqual(geometry.meta.top)
        expect(geometry.store.bottom).toBeLessThanOrEqual(geometry.row.top)
        expect(intersects(geometry.store, geometry.cover)).toBe(false)
        expect(intersects(geometry.store, geometry.title)).toBe(false)
        expect(intersects(geometry.store, geometry.meta)).toBe(false)
        expect(intersects(geometry.store, geometry.row)).toBe(false)
        expect(geometry.store.bottom).toBeLessThanOrEqual(geometry.card.bottom)

        // No redundant detail CTA/footer: the entire card is the single link.
        expect(geometry.hasDetailText).toBe(false)
        expect(geometry.detailCtaCount).toBe(0)
        expect(geometry.footerDividerCount).toBe(0)
        expect(geometry.lastChildClass).not.toContain('border-t')
        expect(geometry.card.width).toBeGreaterThanOrEqual(44)
        expect(geometry.card.height).toBeGreaterThanOrEqual(44)
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
      })
    }
  }

  for (const locale of ['id', 'en'] as const) {
    test(`A1 wave-3 routes: Brochures header hides on mobile, restores from sm up, dark stage and 44px targets hold (${locale}) (#1163)`, async ({
      page,
    }) => {
      const campaignsTitle = locale === 'id' ? 'Kampanye & Brosur' : 'Campaigns & Brochures'
      const expandBrochure = locale === 'id' ? /Perbesar brosur/i : /Expand brochure/i

      for (const width of [320, 390] as const) {
        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, '/campaigns?fixture=partial-total', locale)

        await expect(page.locator('.a1-page-outer')).toHaveCount(1)
        await expect(page.locator('.a1-canvas')).toHaveCount(1)
        await expect(page.getByRole('heading', { level: 1, name: campaignsTitle })).toHaveCount(1)
        const geometry = await readPersonalHeaderGeometry(page)
        expect(geometry.headerClass).toContain('sr-only')
        expect(geometry.headerClass).toContain('sm:not-sr-only')
        expect(geometry.headerHeight).toBeLessThanOrEqual(1)
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
        await expect(page.locator('main a.a1-brochure').first()).toBeVisible()
        expect(
          await readUndersizedTouchTargets(page),
          `Undersized targets on /campaigns at ${width}px`
        ).toEqual([])

        for (const route of [
          `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=partial-total`,
          `/products/${PRODUCT_SANIA_ID}?fixture=partial-total`,
        ]) {
          await gotoWithLocale(page, route, locale)
          await expect(page.locator('.a1-page-outer')).toHaveCount(1)
          await expect(page.locator('.a1-canvas')).toHaveCount(1)
          expect(
            await readUndersizedTouchTargets(page),
            `Undersized targets on ${route} at ${width}px`
          ).toEqual([])
        }
      }

      await page.setViewportSize({ width: 768, height: 1024 })
      await gotoWithLocale(page, '/campaigns?fixture=partial-total', locale)
      await expect(page.getByRole('heading', { level: 1, name: campaignsTitle })).toBeVisible()
      const restored = await readPersonalHeaderGeometry(page)
      expect(restored.headerHeight).toBeGreaterThan(20)
      expect(restored.h1Height).toBeGreaterThan(20)

      for (const vp of [
        { width: 390, height: 844 },
        { width: 1440, height: 900 },
      ] as const) {
        await page.setViewportSize({ width: vp.width, height: vp.height })

        // Campaign detail identity hero + dark brochure viewer chrome + zoom modal.
        await gotoWithLocale(
          page,
          `/campaigns/${CAMPAIGN_CURRENT_ID}?view=brochure&fixture=partial-total`,
          locale
        )
        const detailHeader = page.locator('main h1').first().locator('xpath=ancestor::header[1]')
        await expect(detailHeader).toHaveClass(/a1-hero/)
        const viewer = page.getByRole('region', { name: /Brosur asli|Original brochure/i })
        await expect(viewer).toHaveClass(/a1-panel-dark/)
        await page.getByRole('button', { name: expandBrochure }).click()
        const zoomDialog = page.getByRole('dialog')
        await expect(zoomDialog).toBeVisible()
        await expect(zoomDialog).toHaveClass(/a1-panel/)
        await page.keyboard.press('Escape')
        await expect(zoomDialog).toHaveCount(0)

        // Product detail: A1 dark stage, porcelain identity card, Heart watch
        // control and dark sticky add bar when the viewport is short.
        await gotoWithLocale(page, `/products/${PRODUCT_SANIA_ID}?fixture=partial-total`, locale)
        const productHeader = page.locator('main h1').first().locator('xpath=ancestor::header[1]')
        await expect(productHeader).toHaveClass(/a1-panel/)
        const watchButton = productHeader.locator('button[aria-pressed]')
        await expect(watchButton.locator('svg.lucide-heart')).toHaveCount(1)
        await expect(watchButton.locator('svg.lucide-bookmark')).toHaveCount(0)

        for (const route of [
          `/campaigns/${CAMPAIGN_CURRENT_ID}?view=brochure&fixture=partial-total`,
          `/products/${PRODUCT_SANIA_ID}?fixture=partial-total`,
        ]) {
          await gotoWithLocale(page, route, locale)
          const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }))
          expect(
            overflow.scrollWidth,
            `Horizontal overflow on ${route} at ${vp.width}x${vp.height}`
          ).toBeLessThanOrEqual(overflow.innerWidth)
        }
      }

      await page.setViewportSize({ width: 390, height: 640 })
      await gotoWithLocale(page, `/products/${PRODUCT_SANIA_ID}?fixture=partial-total`, locale)
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      const stickyBar = page.getByTestId('product-sticky-bar')
      await expect(stickyBar).toBeVisible()
      await expect(stickyBar).toHaveClass(/bg-a1-espresso\/95/)
    })
  }
})
