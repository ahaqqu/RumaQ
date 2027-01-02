import { expect, test, type Page } from '@playwright/test'
import { intersects, readPersonalHeaderGeometry, readUndersizedTouchTargets } from './a1-helpers'
import { CAMPAIGN_CURRENT_ID, E2E_LOCALES, PRODUCT_SANIA_ID, gotoWithLocale } from './helpers'

async function readBrochureCoverGeometry(page: Page) {
  return page.evaluate(() => {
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
    const cards = Array.from(document.querySelectorAll<HTMLElement>('main a.a1-brochure'))
    return cards.map((card) => {
      const row = card.firstElementChild as HTMLElement | null
      const cover = row?.firstElementChild as HTMLElement | null
      const rightColumn = row?.lastElementChild as HTMLElement | null
      const coverImg = cover?.querySelector('img') ?? null
      const title = card.querySelector('h3') as HTMLElement | null
      const coverStyle = cover ? window.getComputedStyle(cover) : null
      const coverImgStyle = coverImg ? window.getComputedStyle(coverImg) : null
      const titleStyle = title ? window.getComputedStyle(title) : null
      const titleRect = title?.getBoundingClientRect()
      const lineHeight = titleStyle ? parseFloat(titleStyle.lineHeight) : Number.NaN
      return {
        title: (title?.textContent ?? '').trim(),
        rowClass: row?.getAttribute('class') ?? '',
        card: toRect(card),
        cover: toRect(cover),
        coverImg: toRect(coverImg),
        rightColumn: toRect(rightColumn),
        coverPadding: coverStyle?.padding ?? null,
        coverBorderWidth: coverStyle?.borderTopWidth ?? null,
        coverImgFit: coverImgStyle?.objectFit ?? null,
        coverImgRadius: coverImgStyle?.borderRadius ?? null,
        titleLines:
          titleRect && Number.isFinite(lineHeight) && lineHeight > 0
            ? Math.round(titleRect.height / lineHeight)
            : 0,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }
    })
  })
}

function assertBrochureCoverGeometries(
  cards: Awaited<ReturnType<typeof readBrochureCoverGeometry>>,
  label: string
) {
  expect(cards.length, `brochure cards missing at ${label}`).toBeGreaterThan(0)
  for (const card of cards) {
    expect(card.rowClass, `cover row classes for "${card.title}" at ${label}`).toContain('flex')
    expect(card.rowClass).toContain('items-start')
    expect(card.rowClass).not.toContain('items-stretch')
    expect(card.cover, `cover missing for "${card.title}" at ${label}`).not.toBeNull()
    expect(card.coverImg, `cover image missing for "${card.title}" at ${label}`).not.toBeNull()
    expect(card.rightColumn, `right column missing for "${card.title}" at ${label}`).not.toBeNull()
    if (!card.card || !card.cover || !card.coverImg || !card.rightColumn) {
      continue
    }
    // The 80px cover is a fixed 3:4 portrait frame (~80×106.67px) top-aligned
    // with the right text column, instead of stretching to the column height or
    // a fixed 96px box (owner refinement 2026-12-27).
    expect(card.cover.width, `cover width for "${card.title}" at ${label}`).toBeGreaterThanOrEqual(
      79.5
    )
    expect(card.cover.width, `cover width for "${card.title}" at ${label}`).toBeLessThanOrEqual(
      80.5
    )
    expect(
      Math.abs(card.cover.top - card.rightColumn.top),
      `cover top alignment for "${card.title}" at ${label}`
    ).toBeLessThanOrEqual(1)
    expect(
      Math.abs(card.cover.height - (card.cover.width * 4) / 3),
      `cover 3:4 portrait aspect for "${card.title}" at ${label}`
    ).toBeLessThanOrEqual(1)
    expect(
      card.cover.height,
      `cover must be taller than the old 96px tile for "${card.title}" at ${label}`
    ).toBeGreaterThan(96)
    expect(card.cover.top).toBeGreaterThan(card.card.top)
    expect(card.cover.bottom).toBeLessThan(card.card.bottom)

    // The image fills the padded gold frame (2px border + 4px p-1 inset = 6px
    // on each side) with 8px image radius and object-fit: cover.
    expect(card.coverPadding).toBe('4px')
    expect(card.coverBorderWidth).toBe('2px')
    expect(card.coverImgFit, `image fit for "${card.title}" at ${label}`).toBe('cover')
    expect(card.coverImgRadius, `image radius for "${card.title}" at ${label}`).toBe('8px')
    expect(
      Math.abs(card.coverImg.left - card.cover.left - 6),
      `cover image left inset for "${card.title}" at ${label}`
    ).toBeLessThanOrEqual(0.5)
    expect(
      Math.abs(card.coverImg.top - card.cover.top - 6),
      `cover image top inset for "${card.title}" at ${label}`
    ).toBeLessThanOrEqual(0.5)
    expect(
      Math.abs(card.coverImg.width - (card.cover.width - 12)),
      `cover image width for "${card.title}" at ${label}`
    ).toBeLessThanOrEqual(0.5)
    expect(
      Math.abs(card.coverImg.height - (card.cover.height - 12)),
      `cover image height for "${card.title}" at ${label}`
    ).toBeLessThanOrEqual(0.5)
    expect(card.coverImg.right).toBeLessThanOrEqual(card.cover.right)
    expect(card.coverImg.bottom).toBeLessThanOrEqual(card.cover.bottom)
    expect(card.scrollWidth).toBeLessThanOrEqual(card.innerWidth)
  }
}

async function readCampaignCardColumns(page: Page) {
  return page.evaluate(() => {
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
    const cards = Array.from(document.querySelectorAll<HTMLElement>('main a.a1-brochure'))
    return cards.map((card) => {
      const grid = card.parentElement
      const row = card.firstElementChild as HTMLElement | null
      const title = row?.lastElementChild?.querySelector('h3') as HTMLElement | null
      return {
        title: (title?.textContent ?? '').trim(),
        card: toRect(card),
        grid: toRect(grid),
        gridClass: grid?.getAttribute('class') ?? '',
        gridColumns: grid ? window.getComputedStyle(grid).gridTemplateColumns : '',
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }
    })
  })
}

function assertSingleCampaignColumn(
  cards: Awaited<ReturnType<typeof readCampaignCardColumns>>,
  label: string
) {
  expect(cards.length, `campaign cards missing at ${label}`).toBeGreaterThan(0)
  for (const entry of cards) {
    expect(entry.gridClass, `campaign grid classes for "${entry.title}" at ${label}`).toContain(
      'grid-cols-1'
    )
    expect(entry.gridClass, `campaign grid classes for "${entry.title}" at ${label}`).not.toContain(
      'md:grid-cols-2'
    )
    expect(entry.card, `campaign card missing for "${entry.title}" at ${label}`).not.toBeNull()
    expect(entry.grid, `campaign grid missing for "${entry.title}" at ${label}`).not.toBeNull()
    if (!entry.card || !entry.grid) {
      continue
    }
    // Single column at every width, like Home's Brosur Aktif list (owner
    // refinement 2026-12-27): one computed track, and the card spans the full
    // grid width instead of half of a desktop 2-up row.
    expect(
      entry.gridColumns.trim().split(/\s+/),
      `campaign grid tracks for "${entry.title}" at ${label}`
    ).toHaveLength(1)
    expect(
      Math.abs(entry.card.left - entry.grid.left),
      `campaign card left alignment for "${entry.title}" at ${label}`
    ).toBeLessThanOrEqual(1)
    expect(
      Math.abs(entry.card.width - entry.grid.width),
      `campaign card full-width column for "${entry.title}" at ${label}`
    ).toBeLessThanOrEqual(1)
    expect(entry.scrollWidth).toBeLessThanOrEqual(entry.innerWidth)
  }
  // No side-by-side placement: cards within the same grid stack vertically,
  // and every card shares the same full column left edge.
  const sorted = [...cards].sort((a, b) => (a.card?.top ?? 0) - (b.card?.top ?? 0))
  for (let i = 1; i < sorted.length; i += 1) {
    const previous = sorted[i - 1]
    const current = sorted[i]
    if (!previous.card || !current.card) {
      continue
    }
    expect(current.card.left, `campaign cards share the column left at ${label}`).toBe(
      previous.card.left
    )
    expect(current.card.width, `campaign cards share the column width at ${label}`).toBe(
      previous.card.width
    )
    expect(
      current.card.top,
      `campaign cards stack vertically without side-by-side placement at ${label}`
    ).toBeGreaterThanOrEqual(previous.card.bottom)
  }
}

test.describe('A1 brochure cards, campaign detail & product detail (#1161, #1163)', () => {
  for (const width of [320, 390] as const) {
    for (const locale of E2E_LOCALES) {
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
          const coverRow = rightColumn?.parentElement ?? null
          const cover = coverRow?.firstElementChild ?? null
          const coverImg = cover?.querySelector('img') ?? null
          const coverStyle = cover ? getComputedStyle(cover) : null
          const coverImgStyle = coverImg ? getComputedStyle(coverImg) : null
          return {
            card: toRect(el),
            cardTag: el.tagName,
            coverRowClass: coverRow?.getAttribute('class') ?? null,
            cover: toRect(cover),
            coverImg: toRect(coverImg),
            coverBg: coverStyle?.backgroundColor ?? null,
            coverPadding: coverStyle?.padding ?? null,
            coverBorderColor: coverStyle?.borderTopColor ?? null,
            coverBorderWidth: coverStyle?.borderTopWidth ?? null,
            coverImgFit: coverImgStyle?.objectFit ?? null,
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
        // Cover keeps a fixed 3:4 portrait frame (~80×106.67px) top-aligned with
        // the right text column in an items-start row (owner refinement
        // 2026-12-27), instead of stretching to the column height or the old
        // fixed 96px h-24 tile.
        expect(geometry.coverRowClass).toContain('flex')
        expect(geometry.coverRowClass).toContain('items-start')
        expect(geometry.coverRowClass).not.toContain('items-stretch')
        expect(geometry.cover.right).toBeLessThanOrEqual(geometry.rightColumn.left)
        expect(geometry.cover.width).toBeGreaterThanOrEqual(79.5)
        expect(geometry.cover.width).toBeLessThanOrEqual(80.5)
        expect(Math.abs(geometry.cover.top - geometry.rightColumn.top)).toBeLessThanOrEqual(1)
        expect(
          Math.abs(geometry.cover.height - (geometry.cover.width * 4) / 3)
        ).toBeLessThanOrEqual(1)
        expect(geometry.cover.height).toBeGreaterThan(96)
        expect(geometry.cover.top).toBeGreaterThan(geometry.card.top)
        expect(geometry.cover.bottom).toBeLessThan(geometry.card.bottom)

        // The inset image fills the padded gold frame (2px border + 4px p-1
        // inset = 6px on every side) and keeps the 8px image radius.
        expect(geometry.coverPadding).toBe('4px')
        expect(geometry.coverBorderWidth).toBe('2px')
        expect(geometry.coverImgFit).toBe('cover')
        expect(geometry.coverImgRadius).toBe('8px')
        expect(Math.abs(geometry.coverImg.left - geometry.cover.left - 6)).toBeLessThanOrEqual(0.5)
        expect(Math.abs(geometry.coverImg.top - geometry.cover.top - 6)).toBeLessThanOrEqual(0.5)
        expect(Math.abs(geometry.coverImg.width - (geometry.cover.width - 12))).toBeLessThanOrEqual(
          0.5
        )
        expect(
          Math.abs(geometry.coverImg.height - (geometry.cover.height - 12))
        ).toBeLessThanOrEqual(0.5)
        expect(geometry.coverImg.left).toBeGreaterThan(geometry.cover.left)
        expect(geometry.coverImg.top).toBeGreaterThan(geometry.cover.top)
        expect(geometry.coverImg.width).toBeLessThan(geometry.cover.width)
        expect(geometry.coverImg.height).toBeLessThan(geometry.cover.height)

        // Richer A1 treatment: gold-strong card/cover border and espresso
        // cover frame (owner decision 2026-12-27).
        expect(geometry.coverBg).toBe('rgb(33, 28, 25)')
        expect(geometry.coverBorderColor).toContain('245, 166, 23')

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

        // Every Home card (short and long titles) keeps the fixed 3:4 padded
        // inset cover at this width.
        assertBrochureCoverGeometries(
          await readBrochureCoverGeometry(page),
          `Home ${width}px (${locale})`
        )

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

  for (const locale of E2E_LOCALES) {
    test(`A1 wave-3 routes: Brochures header hides on mobile, restores from sm up, dark stage and 44px targets hold (${locale}) (#1163)`, async ({
      page,
    }) => {
      const campaignsTitle = locale === 'id' ? 'Brosur' : 'Brochures'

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

        // Both Home and the /campaigns archive keep the fixed 3:4 padded
        // brochure cover geometry, including the desktop 1440px layout.
        for (const listRoute of ['/?fixture=partial-total', '/campaigns?fixture=partial-total']) {
          await gotoWithLocale(page, listRoute, locale)
          await expect(page.locator('main a.a1-brochure').first()).toBeVisible()
          assertBrochureCoverGeometries(
            await readBrochureCoverGeometry(page),
            `${listRoute} ${vp.width}px (${locale})`
          )
          if (listRoute.startsWith('/campaigns')) {
            assertSingleCampaignColumn(
              await readCampaignCardColumns(page),
              `${listRoute} ${vp.width}px (${locale})`
            )
          }
        }

        // /campaigns stays a single full-width column even when a section holds
        // two active brochures (no desktop 2-up; owner refinement 2026-12-27).
        await gotoWithLocale(page, '/campaigns?fixture=two-region', locale)
        await expect(page.locator('main a.a1-brochure')).toHaveCount(2)
        assertSingleCampaignColumn(
          await readCampaignCardColumns(page),
          `/campaigns?fixture=two-region ${vp.width}px (${locale})`
        )

        // Campaign detail identity hero + dark brochure viewer chrome + zoom modal.
        await gotoWithLocale(
          page,
          `/campaigns/${CAMPAIGN_CURRENT_ID}?view=brochure&fixture=partial-total`,
          locale
        )
        const detailHeader = page.locator('main h1').first().locator('xpath=ancestor::header[1]')
        await expect(detailHeader).toHaveClass(/a1-hero/)
        const viewer = page.getByRole('region', { name: /Brosur asli|Original brochure/i })
        // Porcelain brochure section (owner refinement 2027-01-01).
        await expect(viewer).toHaveClass(/a1-panel/)
        await expect(viewer).not.toHaveClass(/a1-panel-dark/)
        // The fullscreen entry moved beside share; the toolbar button was retired
        // (owner refinement 2027-01-02).
        await page.getByTestId('campaign-open-fullscreen').click()
        const zoomDialog = page.getByRole('dialog')
        await expect(zoomDialog).toBeVisible()
        await expect(zoomDialog).toHaveAttribute('data-testid', 'brochure-fullscreen')
        await page.keyboard.press('Escape')
        await expect(zoomDialog).toHaveCount(0)

        // Product detail: A1 dark stage, porcelain identity card, Heart watch
        // control beside Tambah ke Belanja and porcelain sticky add bar when short.
        await gotoWithLocale(page, `/products/${PRODUCT_SANIA_ID}?fixture=partial-total`, locale)
        const productHeader = page.locator('main h1').first().locator('xpath=ancestor::header[1]')
        await expect(productHeader).toHaveClass(/a1-panel/)
        const watchButton = page.locator('main button:has(svg.lucide-heart)')
        await expect(watchButton).toHaveCount(1)
        await expect(watchButton.locator('svg.lucide-bookmark')).toHaveCount(0)
        await expect(productHeader.locator('button:has(svg.lucide-heart)')).toHaveCount(0)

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
      // Two stores keep the page scrollable at 390×640 after the campaign-title
      // link removal (the one-offer partial-total page fits this viewport).
      await gotoWithLocale(page, `/products/${PRODUCT_SANIA_ID}?fixture=two-region`, locale)
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      const stickyBar = page.getByTestId('product-sticky-bar')
      await expect(stickyBar).toBeVisible()
      await expect(stickyBar).toHaveClass(/a1-panel/)
    })
  }

  test('fullscreen coach mark shows once and stays dismissed after Mengerti (owner refinement 2027-01-02)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const route = `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=partial-total`
    await gotoWithLocale(page, route, 'id')

    const coach = page.getByTestId('fullscreen-coach-mark')
    await expect(coach).toBeVisible()
    await expect(page.getByTestId('fullscreen-coach-dismiss')).toBeVisible()

    await page.getByTestId('fullscreen-coach-dismiss').click()
    await expect(coach).toHaveCount(0)

    // The dismissal is permanent: a fresh page load on the same device never
    // re-teaches the hint (rumaq:coach:fullscreen device-local key).
    await page.reload()
    await expect(page.getByTestId('fullscreen-coach-mark')).toHaveCount(0)
  })
})
