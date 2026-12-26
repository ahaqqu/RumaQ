import { expect, test, type Page } from '@playwright/test'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from '../src/fixtures'
import {
  OFFER_ILLUSTRATIVE_WITH_BBOX,
  OFFER_MEMBER_DUAL,
  OFFER_MULTI_BUY,
  OFFER_SANIA,
} from '../src/fixtures/catalog-fixtures'
import {
  CAMPAIGN_CURRENT_ID,
  GUEST_STORE_KEY,
  PRODUCT_SANIA_ID,
  gotoWithLocale,
  seedSignedInHint,
} from './helpers'

const VIEWPORTS = [
  { name: '320', width: 320, height: 568, isMobile: true },
  { name: '390', width: 390, height: 844, isMobile: true },
  { name: '768', width: 768, height: 1024, isMobile: false },
  { name: '1024', width: 1024, height: 768, isMobile: false },
  { name: '1440', width: 1440, height: 900, isMobile: false },
  { name: '844-landscape', width: 844, height: 390, isMobile: false },
] as const

const RESPONSIVE_ROUTES = [
  '/?fixture=partial-total',
  '/promos?fixture=partial-total',
  '/campaigns?fixture=partial-total',
  `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=partial-total`,
  `/products/${PRODUCT_SANIA_ID}?fixture=partial-total`,
  '/shopping?fixture=partial-total',
  '/profile?fixture=partial-total',
  '/admin/review?fixture=missing-cost',
]

const LONG_SELECTED_DATES = [
  { locale: 'en', date: '2026-12-30', label: 'Wednesday 30 Dec' },
  { locale: 'en', date: '2026-09-30', label: 'Wednesday 30 Sept' },
  { locale: 'id', date: '2026-12-30', label: 'Rabu, 30 Des' },
  { locale: 'id', date: '2026-08-30', label: 'Minggu, 30 Agu' },
] as const

type Rect = { left: number; right: number; top: number; bottom: number }

function intersects(a: Rect, b: Rect): boolean {
  return (
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
  )
}

async function readHeroGeometry(page: Page) {
  return page.evaluate(() => {
    const round = (value: number) => +value.toFixed(2)
    const toRect = (rect: DOMRect) => ({
      left: round(rect.left),
      right: round(rect.right),
      top: round(rect.top),
      bottom: round(rect.bottom),
      width: round(rect.width),
      height: round(rect.height),
    })
    const lineRects = (el: Element | null) => {
      if (!el) {
        return []
      }
      const rects: ReturnType<typeof toRect>[] = []
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let node: Node | null
      while ((node = walker.nextNode())) {
        if (!node.textContent?.trim()) {
          continue
        }
        const range = document.createRange()
        range.selectNodeContents(node)
        for (const rect of Array.from(range.getClientRects())) {
          if (rect.width > 0 && rect.height > 0) {
            rects.push(toRect(rect))
          }
        }
      }
      return rects
    }

    const hero = document.querySelector('[aria-labelledby="home-hero-heading"]')
    const mascot = hero?.querySelector('[data-testid="home-hero-mascot"]')
    const svg = mascot?.querySelector('svg')
    if (!hero || !mascot || !svg) {
      return null
    }

    const mascotRect = toRect(mascot.getBoundingClientRect())
    const dataLines: Array<{
      tag: string
      text: string
      lines: ReturnType<typeof lineRects>
    }> = []
    for (const el of [hero.querySelector('h1'), ...Array.from(hero.querySelectorAll('p'))]) {
      if (!el) {
        continue
      }
      dataLines.push({
        tag: el.tagName.toLowerCase(),
        text: (el.textContent ?? '').trim(),
        lines: lineRects(el),
      })
    }
    const controls = Array.from(hero.querySelectorAll('button, a')).map((el) => ({
      tag: el.tagName.toLowerCase(),
      rect: toRect(el.getBoundingClientRect()),
    }))

    const topRow = hero.querySelector('div.relative.z-10 > div.flex')
    const topRowButtons = topRow ? Array.from(topRow.querySelectorAll('button')) : []
    const dateButton = topRowButtons[0] ?? null
    const clearButton = topRowButtons[1] ?? null
    const chip = dateButton?.parentElement ?? null
    const labelSpan = dateButton?.querySelector('span') ?? null

    let chipGeometry = null
    if (dateButton && chip && labelSpan) {
      const chipRect = chip.getBoundingClientRect()
      const buttonRect = dateButton.getBoundingClientRect()
      const labelRect = labelSpan.getBoundingClientRect()
      const labelLines = lineRects(labelSpan)
      const clearRect = clearButton ? clearButton.getBoundingClientRect() : null
      const xIcon = clearButton?.querySelector('svg') ?? null
      const xIconRect = xIcon ? xIcon.getBoundingClientRect() : null
      const labelTapHits = labelLines.flatMap((line) => {
        const y = (line.top + line.bottom) / 2
        return [line.left + 1, (line.left + line.right) / 2, line.right - 1].map((x) => {
          const el = document.elementFromPoint(x, y)
          return {
            x: round(x),
            y: round(y),
            tag: el?.tagName.toLowerCase() ?? null,
            insideDateButton: el !== null && dateButton.contains(el),
            insideClearButton: el !== null && clearButton !== null && clearButton.contains(el),
          }
        })
      })
      const clearTapHit =
        clearButton && clearRect
          ? (() => {
              const x = clearRect.left + clearRect.width / 2
              const y = clearRect.top + clearRect.height / 2
              const el = document.elementFromPoint(x, y)
              return {
                x: round(x),
                y: round(y),
                tag: el?.tagName.toLowerCase() ?? null,
                insideClearButton: el !== null && clearButton.contains(el),
              }
            })()
          : null
      chipGeometry = {
        text: (labelSpan.textContent ?? '').trim(),
        chipRect: toRect(chipRect),
        buttonRect: toRect(buttonRect),
        labelRect: toRect(labelRect),
        labelLines,
        clearRect: clearRect ? toRect(clearRect) : null,
        xIconRect: xIconRect ? toRect(xIconRect) : null,
        labelTapHits,
        clearTapHit,
        scroll: {
          chip: {
            scrollWidth: chip.scrollWidth,
            clientWidth: chip.clientWidth,
            scrollHeight: chip.scrollHeight,
            clientHeight: chip.clientHeight,
          },
          button: {
            scrollWidth: dateButton.scrollWidth,
            clientWidth: dateButton.clientWidth,
          },
          label: {
            scrollWidth: labelSpan.scrollWidth,
            clientWidth: labelSpan.clientWidth,
          },
        },
      }
    }

    const svgRect = svg.getBoundingClientRect()
    const h1 = hero.querySelector('h1')
    const h1Rect = h1?.getBoundingClientRect() ?? null
    const h1LineHeight = h1 ? parseFloat(window.getComputedStyle(h1).lineHeight) : 0
    return {
      widthAttr: svg.getAttribute('width'),
      heightAttr: svg.getAttribute('height'),
      renderedWidth: round(svgRect.width),
      renderedHeight: round(svgRect.height),
      mascotRect,
      dataLines,
      controls,
      chip: chipGeometry,
      h1: h1Rect
        ? {
            text: (h1?.textContent ?? '').trim(),
            height: round(h1Rect.height),
            lineHeight: round(h1LineHeight),
          }
        : null,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }
  })
}

type HeroGeometry = NonNullable<Awaited<ReturnType<typeof readHeroGeometry>>>

async function readHeroActionsGeometry(page: Page) {
  return page.evaluate(() => {
    const round = (value: number) => +value.toFixed(2)
    const toRect = (rect: DOMRect) => ({
      left: round(rect.left),
      right: round(rect.right),
      top: round(rect.top),
      bottom: round(rect.bottom),
      width: round(rect.width),
      height: round(rect.height),
    })
    const hero = document.querySelector('[aria-labelledby="home-hero-heading"]')
    const flowRoot = hero?.querySelector('div.flow-root') ?? null
    const mascot = hero?.querySelector('[data-testid="home-hero-mascot"]') ?? null
    const actionsRow = flowRoot?.nextElementSibling as HTMLElement | null
    const paragraphs = hero ? Array.from(hero.querySelectorAll('p')) : []
    const proof = paragraphs[paragraphs.length - 1] ?? null
    const dateButton = actionsRow?.querySelector('button') ?? null
    const chip = dateButton?.parentElement ?? null
    const shopping = actionsRow?.querySelector('a[href="/shopping"]') ?? null
    const watch = actionsRow?.querySelector('a[href="/watchlist"]') ?? null
    const group = shopping?.parentElement ?? null
    if (
      !hero ||
      !flowRoot ||
      !mascot ||
      !actionsRow ||
      !proof ||
      !dateButton ||
      !chip ||
      !shopping ||
      !watch ||
      !group
    ) {
      return null
    }
    const actionsStyle = window.getComputedStyle(actionsRow)
    return {
      flowRootClass: flowRoot.className,
      actionsRowClass: actionsRow.className,
      actionsJustify: actionsStyle.justifyContent,
      actionsRow: toRect(actionsRow.getBoundingClientRect()),
      mascot: toRect(mascot.getBoundingClientRect()),
      proof: toRect(proof.getBoundingClientRect()),
      chip: toRect(chip.getBoundingClientRect()),
      group: toRect(group.getBoundingClientRect()),
      shopping: toRect(shopping.getBoundingClientRect()),
      watch: toRect(watch.getBoundingClientRect()),
      shoppingText: (shopping.textContent ?? '').trim(),
      watchText: (watch.textContent ?? '').trim(),
      shoppingIconClass: shopping.querySelector('svg')?.getAttribute('class') ?? '',
      watchIconClass: watch.querySelector('svg')?.getAttribute('class') ?? '',
      sameGroup: shopping.parentElement === watch.parentElement,
      groupParentIsActionsRow: group.parentElement === actionsRow,
      order: Array.from(group.children).map((child) => child.getAttribute('href')),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }
  })
}

async function seedHeroActions(page: Page) {
  await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key)
    const store = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    store.schemaVersion = 1
    store.retailerRegionId = null
    store.watchlistItems = [
      {
        localId: 'hero-actions-watch-1',
        kind: 'keyword',
        keyword: 'minyak goreng',
        keywordNormalized: 'minyak goreng',
        addedAt: '2026-12-01T00:00:00.000Z',
      },
    ]
    store.shoppingList = {
      updatedAt: '2026-12-01T00:00:00.000Z',
      items: [
        {
          localId: 'hero-actions-1',
          kind: 'custom',
          customLabel: 'Gula Pasir',
          quantity: 1,
          unitLabel: null,
          checked: false,
          note: null,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
        {
          localId: 'hero-actions-2',
          kind: 'custom',
          customLabel: 'Garam Dapur',
          quantity: 1,
          unitLabel: null,
          checked: false,
          note: null,
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    }
    window.localStorage.setItem(key, JSON.stringify(store))
    window.dispatchEvent(new CustomEvent('rumaq:guest-store-changed'))
  }, GUEST_STORE_KEY)
}

function expectChipGeometry(geometry: HeroGeometry): void {
  const chip = geometry.chip
  expect(chip, 'hero date chip missing').not.toBeNull()
  if (!chip) {
    return
  }
  expect(chip.text.length).toBeGreaterThan(0)
  expect(chip.labelLines.length).toBeGreaterThan(0)
  expect(chip.scroll.chip.scrollWidth).toBeLessThanOrEqual(chip.scroll.chip.clientWidth)
  expect(chip.scroll.chip.scrollHeight).toBeLessThanOrEqual(chip.scroll.chip.clientHeight)
  expect(chip.scroll.button.scrollWidth).toBeLessThanOrEqual(chip.scroll.button.clientWidth)
  expect(chip.scroll.label.scrollWidth).toBeLessThanOrEqual(chip.scroll.label.clientWidth)

  for (const line of chip.labelLines) {
    expect(intersects(line, geometry.mascotRect), 'date label overlaps mascot').toBe(false)
    expect(line.left, 'date label clipped left').toBeGreaterThanOrEqual(chip.chipRect.left - 0.5)
    expect(line.right, 'date label clipped right').toBeLessThanOrEqual(chip.chipRect.right + 0.5)
    expect(line.top, 'date label clipped top').toBeGreaterThanOrEqual(chip.chipRect.top - 0.5)
    expect(line.bottom, 'date label clipped bottom').toBeLessThanOrEqual(chip.chipRect.bottom + 0.5)
  }
  for (const hit of chip.labelTapHits) {
    expect(
      hit.insideDateButton,
      `tap at ${hit.x},${hit.y} hits ${hit.tag ?? 'nothing'} instead of the date button`
    ).toBe(true)
  }
  expect(intersects(chip.buttonRect, geometry.mascotRect), 'date button overlaps mascot').toBe(
    false
  )

  if (chip.clearRect && chip.xIconRect) {
    expect(intersects(chip.clearRect, geometry.mascotRect), 'clear × overlaps mascot').toBe(false)
    for (const line of chip.labelLines) {
      expect(intersects(line, chip.clearRect), 'date label overlaps clear hit box').toBe(false)
      expect(intersects(line, chip.xIconRect), 'date label overlaps clear × icon').toBe(false)
    }
    expect(chip.clearTapHit?.insideClearButton, 'tap on clear × does not hit clear button').toBe(
      true
    )
  } else {
    expect(chip.clearTapHit).toBeNull()
  }
}

function expectHeroGeometry(geometry: HeroGeometry): void {
  expect(geometry.widthAttr).toBe('80')
  expect(geometry.heightAttr).toBe('80')
  expect(geometry.renderedWidth).toBe(80)
  expect(geometry.renderedHeight).toBe(80)

  // The loaded hero must render the h1 and both data lines; the fallback h1
  // alone must not make the overlap checks pass vacuously.
  expect(geometry.dataLines.map((line) => line.tag)).toEqual(['h1', 'p', 'p'])
  for (const line of geometry.dataLines) {
    expect(line.text.length).toBeGreaterThan(0)
    expect(line.lines.length).toBeGreaterThan(0)
  }
  const allTextRects = geometry.dataLines.flatMap((line) => line.lines)
  const overlaps = [...allTextRects, ...geometry.controls.map((control) => control.rect)]
    .filter((rect) => intersects(rect, geometry.mascotRect))
    .map((rect) => `${Math.round(rect.left)},${Math.round(rect.top)}`)
  expect(overlaps).toEqual([])
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
  expectChipGeometry(geometry)
}

function expectH1SingleLine(geometry: HeroGeometry): void {
  expect(geometry.h1, 'hero h1 missing').not.toBeNull()
  if (!geometry.h1) {
    return
  }
  expect(geometry.h1.lineHeight).toBeGreaterThan(0)
  expect(
    geometry.h1.height,
    `hero h1 "${geometry.h1.text}" wrapped onto more than one line`
  ).toBeLessThanOrEqual(geometry.h1.lineHeight * 1.5)
}

async function readPersonalHeaderGeometry(page: Page) {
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
    const h1 = document.querySelector('main h1')
    const header = h1?.closest('header') ?? null
    const titleBlock = h1?.parentElement ?? null
    const root = header?.parentElement ?? null
    const segment = root?.querySelector('[role="group"]') ?? null
    const headerRect = toRect(header)
    const titleBlockRect = toRect(titleBlock)
    const h1Rect = toRect(h1)
    return {
      headerClass: header?.getAttribute('class') ?? '',
      titleBlockClass: titleBlock?.getAttribute('class') ?? '',
      headerHeight: headerRect?.height ?? 0,
      headerWidth: headerRect?.width ?? 0,
      titleBlockHeight: titleBlockRect?.height ?? 0,
      h1Height: h1Rect?.height ?? 0,
      rootFirstIsSegment: root !== null && segment !== null && root.firstElementChild === segment,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }
  })
}

async function readUndersizedTouchTargets(page: Page) {
  return page.evaluate(() => {
    const issues: Array<{ tag: string; text: string; width: number; height: number }> = []
    const candidates = document.querySelectorAll<HTMLElement>(
      'header button, header a, header select, nav a, main button, main a, main select, main input'
    )
    for (const el of candidates) {
      if (el.classList.contains('skip-link')) continue
      const style = window.getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      if (rect.width < 43.5 || rect.height < 43.5) {
        issues.push({
          tag: el.tagName.toLowerCase(),
          text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        })
      }
    }
    return issues
  })
}

async function readDeviceLineGeometry(page: Page) {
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
    const main = document.querySelector('main')
    const device =
      Array.from(main?.querySelectorAll('p') ?? []).find((candidate) => {
        const text = (candidate.textContent ?? '').trim()
        return (
          text.startsWith('Tersimpan di perangkat ini.') || text.startsWith('Saved on this device.')
        )
      }) ?? null
    let contentBottom = 0
    for (const el of Array.from(main?.querySelectorAll('*') ?? [])) {
      if (device && (el === device || device.contains(el) || el.contains(device))) {
        continue
      }
      if (el.closest('header') || el.closest('.sr-only')) {
        continue
      }
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) {
        continue
      }
      if (rect.bottom > contentBottom) {
        contentBottom = rect.bottom
      }
    }
    return {
      device: toRect(device),
      contentBottom: round(contentBottom),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }
  })
}

test.describe('Responsive matrix, target sizes, zoom/reflow & reduced motion', () => {
  for (const vp of VIEWPORTS) {
    test(`viewport ${vp.name} (${vp.width}x${vp.height}) has 0 overflow and proper shell`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })

      for (const route of RESPONSIVE_ROUTES) {
        await gotoWithLocale(page, route, 'id')
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }))
        expect(
          overflow.scrollWidth,
          `Horizontal overflow on ${route} at ${vp.width}x${vp.height}`
        ).toBeLessThanOrEqual(overflow.innerWidth)
      }

      await gotoWithLocale(page, '/?fixture=partial-total', 'id')

      if (vp.isMobile) {
        const mobileNav = page.getByRole('navigation', { name: 'Navigasi bawah' })
        await expect(mobileNav).toBeVisible()
        for (const label of ['Beranda', 'Promo', 'Brosur', 'Belanja', 'Profil']) {
          await expect(mobileNav.getByRole('link', { name: label })).toBeVisible()
        }

        const gridCols = await mobileNav.evaluate((el) => {
          const grid = el.firstElementChild ?? el
          const tpl = window.getComputedStyle(grid).gridTemplateColumns
          return tpl.trim().split(/\s+/).length
        })
        expect(gridCols).toBe(5)

        // At or below the 520px column the capped bar stays edge to edge (#1044).
        const mobileNavBox = await mobileNav.boundingBox()
        expect(mobileNavBox?.width ?? 0).toBe(vp.width)

        // All visible interactive targets in header/nav/main meet >=44x44px
        const undersized = await page.evaluate(() => {
          const issues: Array<{ tag: string; text: string; width: number; height: number }> = []
          const candidates = document.querySelectorAll<HTMLElement>(
            'header button, header a, header select, nav a, main button, main a, main select, main input'
          )
          for (const el of candidates) {
            if (el.classList.contains('skip-link')) continue
            const style = window.getComputedStyle(el)
            if (style.display === 'none' || style.visibility === 'hidden') continue
            const rect = el.getBoundingClientRect()
            if (rect.width === 0 || rect.height === 0) continue
            if (rect.width < 43.5 || rect.height < 43.5) {
              issues.push({
                tag: el.tagName.toLowerCase(),
                text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              })
            }
          }
          return issues
        })
        expect(
          undersized,
          `Undersized touch targets (<44x44px) at ${vp.width}x${vp.height}`
        ).toEqual([])
      }

      if (vp.width >= 1024) {
        // One centred 520px column at every breakpoint: no desktop sidebar.
        await expect(page.locator('aside[aria-label="Navigasi utama"]')).toHaveCount(0)
        const mainBox = await page.locator('main#main-content').boundingBox()
        expect(mainBox?.width ?? 0).toBeLessThanOrEqual(521)
        const centerDelta = await page.evaluate(() => {
          const el = document.querySelector('main#main-content')
          if (!el) return Number.POSITIVE_INFINITY
          const rect = el.getBoundingClientRect()
          return Math.abs((rect.left + rect.right) / 2 - window.innerWidth / 2)
        })
        expect(centerDelta).toBeLessThan(2)
        // The bottom bar's chrome is capped at the column width and centred
        // (#1044 M9 interim), with its 65px height (64px cells + 1px border).
        const bottomNav = page.getByRole('navigation', { name: 'Navigasi bawah' })
        await expect(bottomNav).toBeVisible()
        const navBox = await bottomNav.boundingBox()
        expect(navBox?.width ?? 0).toBeLessThanOrEqual(521)
        expect(navBox?.height ?? 0).toBe(65)
        const navCenterDelta = await bottomNav.evaluate((el) => {
          const rect = el.getBoundingClientRect()
          return Math.abs((rect.left + rect.right) / 2 - window.innerWidth / 2)
        })
        expect(navCenterDelta).toBeLessThan(2)
      }
    })
  }

  test('200% text zoom and 400% reflow pass with zero horizontal overflow', async ({ page }) => {
    // 200% text scaling at standard desktop width
    await page.setViewportSize({ width: 1280, height: 720 })
    await gotoWithLocale(page, '/?fixture=partial-total', 'id')
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '32px'
    })
    const zoom200 = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }))
    expect(zoom200.scrollWidth).toBeLessThanOrEqual(zoom200.innerWidth)

    // 400% reflow (1280px / 4 = 320px CSS viewport)
    await page.setViewportSize({ width: 320, height: 568 })
    await page.evaluate(() => {
      document.documentElement.style.fontSize = ''
    })
    await gotoWithLocale(page, '/promos?fixture=partial-total', 'id')
    const reflow400 = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }))
    expect(reflow400.scrollWidth).toBeLessThanOrEqual(reflow400.innerWidth)
  })

  for (const width of [320, 390] as const) {
    for (const locale of ['id', 'en'] as const) {
      for (const variant of ['default', 'date+cta'] as const) {
        test(`Home hero 80px Qila clears controls and lines at ${width}px (${locale}, ${variant}) (#1104)`, async ({
          page,
        }) => {
          await page.setViewportSize({ width, height: 844 })
          const url = variant === 'date+cta' ? '/?fixture=one&date=2026-12-01' : '/?fixture=one'
          await gotoWithLocale(page, url, locale)

          // The loaded hero renders home-hero-count plus the scope and
          // last-checked data lines; the neutral fallback h1 alone must not
          // make these checks pass.
          await expect(page.getByTestId('home-hero-count')).toContainText(
            locale === 'id' ? 'promo' : 'promos'
          )
          await expect(page.getByTestId('home-hero-count')).not.toContainText(
            locale === 'id' ? 'terverifikasi' : 'verified'
          )
          const hero = page.locator('[aria-labelledby="home-hero-heading"]')
          await expect(hero.locator('p')).toHaveCount(2)
          for (const line of await hero.locator('p').allTextContents()) {
            expect(line.trim().length).toBeGreaterThan(0)
          }

          if (variant === 'date+cta') {
            await page.evaluate((key) => {
              const raw = window.localStorage.getItem(key)
              const store = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
              store.shoppingList = {
                updatedAt: '2026-12-01T00:00:00.000Z',
                items: [
                  {
                    localId: 'hero-cta-1',
                    kind: 'custom',
                    customLabel: 'Gula Pasir',
                    quantity: 1,
                    unitLabel: null,
                    checked: false,
                    note: null,
                    addedAt: '2026-12-01T00:00:00.000Z',
                  },
                  {
                    localId: 'hero-cta-2',
                    kind: 'custom',
                    customLabel: 'Garam Dapur',
                    quantity: 1,
                    unitLabel: null,
                    checked: false,
                    note: null,
                    addedAt: '2026-12-01T00:00:00.000Z',
                  },
                ],
              }
              window.localStorage.setItem(key, JSON.stringify(store))
              window.dispatchEvent(new CustomEvent('rumaq:guest-store-changed'))
            }, GUEST_STORE_KEY)
            await expect(
              page.getByRole('link', { name: locale === 'id' ? 'Belanja (2)' : 'Shopping (2)' })
            ).toBeVisible()
          }

          const geometry = await readHeroGeometry(page)
          expect(geometry, 'hero mascot geometry missing').not.toBeNull()
          if (!geometry) {
            return
          }
          expectHeroGeometry(geometry)
          if (width === 390) {
            expectH1SingleLine(geometry)
          }
          if (variant === 'date+cta') {
            expect(geometry.chip?.text).toBe(locale === 'id' ? 'Selasa, 1 Des' : 'Tuesday 1 Dec')
            expect(geometry.chip?.clearRect).not.toBeNull()
            expect(geometry.chip?.xIconRect).not.toBeNull()
          } else {
            expect(geometry.chip?.text).toBe(locale === 'id' ? 'Pilih tanggal' : 'Pick a date')
            expect(geometry.chip?.clearRect).toBeNull()
          }
        })
      }
    }
  }

  for (const width of [320, 390] as const) {
    for (const locale of ['id', 'en'] as const) {
      for (const variant of ['default', 'selected-date'] as const) {
        test(`Home hero actions stay below proof, left aligned and grouped at ${width}px (${locale}, ${variant}) (#1161)`, async ({
          page,
        }) => {
          await page.setViewportSize({ width, height: 844 })
          const url =
            variant === 'selected-date' ? '/?fixture=one&date=2026-12-01' : '/?fixture=one'
          await gotoWithLocale(page, url, locale)
          await seedHeroActions(page)

          const shoppingLabel = locale === 'id' ? 'Belanja (2)' : 'Shopping (2)'
          const watchLabel = locale === 'id' ? 'Favorit (1)' : 'Favorites (1)'
          const shoppingLink = page.getByRole('link', { name: shoppingLabel })
          const watchLink = page.getByRole('link', { name: watchLabel })
          await expect(shoppingLink).toBeVisible()
          await expect(watchLink).toBeVisible()

          const geometry = await readHeroActionsGeometry(page)
          expect(geometry, 'hero actions geometry missing').not.toBeNull()
          if (!geometry) {
            return
          }
          expect(geometry.flowRootClass).toContain('flow-root')
          expect(geometry.actionsRowClass).toContain('flex-wrap')
          expect(geometry.actionsRowClass).toContain('justify-start')
          expect(geometry.actionsRowClass).not.toContain('justify-between')
          expect(['flex-start', 'flow-start', 'start']).toContain(geometry.actionsJustify)
          // The actions row starts below the full 80px mascot band and below
          // the last-checked proof line.
          expect(geometry.actionsRow.top).toBeGreaterThanOrEqual(geometry.mascot.bottom - 0.5)
          expect(geometry.actionsRow.top).toBeGreaterThanOrEqual(geometry.proof.bottom - 0.5)
          // Date chip starts at the left edge; the CTA group drops together to
          // the next row left-aligned at 320/390.
          expect(Math.abs(geometry.chip.left - geometry.actionsRow.left)).toBeLessThanOrEqual(1)
          expect(Math.abs(geometry.group.left - geometry.actionsRow.left)).toBeLessThanOrEqual(1)
          expect(geometry.group.top).toBeGreaterThanOrEqual(geometry.chip.bottom - 0.5)
          expect(Math.abs(geometry.shopping.top - geometry.watch.top)).toBeLessThanOrEqual(1)
          expect(geometry.shopping.right).toBeLessThanOrEqual(geometry.watch.left + 0.5)
          expect(geometry.groupParentIsActionsRow).toBe(true)
          expect(geometry.sameGroup).toBe(true)
          expect(geometry.order).toEqual(['/shopping', '/watchlist'])
          expect(geometry.shoppingText).toBe(shoppingLabel)
          expect(geometry.watchText).toBe(watchLabel)
          expect(geometry.shoppingIconClass).toContain('lucide-shopping-basket')
          expect(geometry.watchIconClass).toContain('lucide-heart')
          expect(geometry.watch.right).toBeLessThanOrEqual(geometry.actionsRow.right + 0.5)
          expect(geometry.shopping.height).toBeGreaterThanOrEqual(44)
          expect(geometry.watch.height).toBeGreaterThanOrEqual(44)
          expect(geometry.shopping.width).toBeGreaterThanOrEqual(44)
          expect(geometry.watch.width).toBeGreaterThanOrEqual(44)
          expect(intersects(geometry.shopping, geometry.mascot)).toBe(false)
          expect(intersects(geometry.watch, geometry.mascot)).toBe(false)
          expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
        })
      }
    }
  }

  for (const locale of ['id', 'en'] as const) {
    test(`Home hero actions share one row at 1440px (${locale}) (#1161)`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await gotoWithLocale(page, '/?fixture=one&date=2026-12-01', locale)
      await seedHeroActions(page)

      const shoppingLabel = locale === 'id' ? 'Belanja (2)' : 'Shopping (2)'
      const watchLabel = locale === 'id' ? 'Favorit (1)' : 'Favorites (1)'
      await expect(page.getByRole('link', { name: shoppingLabel })).toBeVisible()
      await expect(page.getByRole('link', { name: watchLabel })).toBeVisible()

      const geometry = await readHeroActionsGeometry(page)
      expect(geometry, 'hero actions geometry missing').not.toBeNull()
      if (!geometry) {
        return
      }
      expect(['flex-start', 'flow-start', 'start']).toContain(geometry.actionsJustify)
      expect(Math.abs(geometry.chip.top - geometry.group.top)).toBeLessThanOrEqual(1)
      expect(geometry.chip.right).toBeLessThanOrEqual(geometry.group.left + 0.5)
      expect(Math.abs(geometry.shopping.top - geometry.watch.top)).toBeLessThanOrEqual(1)
      expect(geometry.shopping.right).toBeLessThanOrEqual(geometry.watch.left + 0.5)
      expect(geometry.watch.right).toBeLessThanOrEqual(geometry.actionsRow.right + 0.5)
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
    })
  }

  for (const locale of ['id', 'en'] as const) {
    test(`Home hero production-like 312 count stays one line beside mascot at 390x844 (${locale}) (#1161)`, async ({
      page,
    }) => {
      const fixture = getCatalogFixture('partial-total')
      const home =
        fixture.homeByRegion[FIXTURE_REGION_JKT_ID] ?? Object.values(fixture.homeByRegion)[0]
      expect(home).toBeDefined()
      const payload = {
        ...home,
        scope: { ...home!.scope, verifiedOfferCount: 312 },
      }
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
          body: JSON.stringify(payload),
        })
      })
      await page.setViewportSize({ width: 390, height: 844 })
      await gotoWithLocale(page, '/', locale)

      await expect(page.getByTestId('home-hero-count')).toHaveText(
        locale === 'id' ? '312 promo' : '312 promos'
      )
      const geometry = await readHeroGeometry(page)
      expect(geometry, 'hero geometry missing').not.toBeNull()
      if (!geometry) {
        return
      }
      expectHeroGeometry(geometry)
      expectH1SingleLine(geometry)
    })
  }

  for (const width of [320, 390, 1440] as const) {
    for (const locale of ['id', 'en'] as const) {
      test(`Home Favorit is first, matches a keyword via offers and tags the card at ${width}px (${locale}) (#1161)`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 })
        await gotoWithLocale(page, '/?fixture=partial-total', locale)

        const watchTitle = locale === 'id' ? 'Favorit' : 'Watchlist'
        const topDiscountTitle = locale === 'id' ? 'Diskon terbesar' : 'Biggest discounts'
        await expect(page.getByRole('heading', { name: watchTitle })).toHaveCount(0)
        const headingsWithoutWatch = await page.locator('main h2').allTextContents()
        expect(headingsWithoutWatch[0]).toBe(topDiscountTitle)

        await page.evaluate(
          ({ key, keyword, keywordNormalized }) => {
            const raw = window.localStorage.getItem(key)
            const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
            parsed.schemaVersion = 1
            parsed.retailerRegionId = null
            parsed.watchlistItems = [
              {
                localId: 'e2e-watch-kw',
                kind: 'keyword',
                keyword,
                keywordNormalized,
                addedAt: '2026-12-01T00:00:00.000Z',
              },
            ]
            parsed.shoppingList = parsed.shoppingList ?? {
              updatedAt: '2026-12-01T00:00:00.000Z',
              items: [],
            }
            window.localStorage.setItem(key, JSON.stringify(parsed))
            window.dispatchEvent(new CustomEvent('rumaq:guest-store-changed'))
          },
          { key: GUEST_STORE_KEY, keyword: 'minyak goreng', keywordNormalized: 'minyak goreng' }
        )

        const watchHeading = page.getByRole('heading', { name: watchTitle })
        await expect(watchHeading).toBeVisible()
        const watchSection = page.locator('section[aria-labelledby="home-watchlist-heading"]')
        await expect(watchSection.getByText('Sania Minyak Goreng Pouch').first()).toBeVisible()
        const tag = watchSection.getByTestId('offer-watch-keyword')
        await expect(tag).toHaveText(
          locale === 'id' ? 'Favorit: minyak goreng' : 'Watch: minyak goreng'
        )
        await expect(tag.locator('svg')).toHaveClass(/lucide-heart/)
        await expect(
          watchSection.getByText(
            locale === 'id'
              ? 'Belum ada promo cocok untuk favoritmu saat ini.'
              : 'No active promos match your watchlist right now.'
          )
        ).toHaveCount(0)

        expect((await page.locator('main h2').allTextContents()).slice(0, 4)).toEqual([
          watchTitle,
          topDiscountTitle,
          locale === 'id' ? 'Baru Diverifikasi' : 'Newly Verified',
          locale === 'id' ? 'Brosur Aktif' : 'Active Brochures',
        ])

        const geometry = await page.evaluate(() => {
          const round = (value: number) => +value.toFixed(2)
          const toRect = (rect: DOMRect) => ({
            left: round(rect.left),
            right: round(rect.right),
            top: round(rect.top),
            bottom: round(rect.bottom),
            width: round(rect.width),
            height: round(rect.height),
          })
          const hero = document.querySelector('[aria-labelledby="home-hero-heading"]')
          const watch = document.querySelector('section[aria-labelledby="home-watchlist-heading"]')
          const discount = document.querySelector(
            'section[aria-labelledby="home-top-discount-heading"]'
          )
          const newly = document.querySelector(
            'section[aria-labelledby="home-newly-approved-heading"]'
          )
          const watchGrid = watch?.querySelector('div.grid')
          const newlyGrid = newly?.querySelector('div.grid')
          const tile = watch?.querySelector('[data-testid="offer-tile"]')
          const tag = watch?.querySelector('[data-testid="offer-watch-keyword"]')
          if (!hero || !watch || !discount || !newly || !watchGrid || !newlyGrid || !tile || !tag) {
            return null
          }
          return {
            hero: toRect(hero.getBoundingClientRect()),
            watch: toRect(watch.getBoundingClientRect()),
            discount: toRect(discount.getBoundingClientRect()),
            newly: toRect(newly.getBoundingClientRect()),
            watchGridColumns: window.getComputedStyle(watchGrid).gridTemplateColumns,
            newlyGridColumns: window.getComputedStyle(newlyGrid).gridTemplateColumns,
            tile: toRect(tile.getBoundingClientRect()),
            tag: toRect(tag.getBoundingClientRect()),
            tagFontSize: parseFloat(window.getComputedStyle(tag).fontSize),
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })
        expect(geometry, 'watch section geometry missing').not.toBeNull()
        if (!geometry) {
          return
        }
        expect(geometry.watch.top).toBeGreaterThanOrEqual(geometry.hero.bottom)
        expect(geometry.discount.top).toBeGreaterThanOrEqual(geometry.watch.bottom)
        expect(geometry.newly.top).toBeGreaterThanOrEqual(geometry.discount.bottom)
        expect(geometry.watchGridColumns).toBe(geometry.newlyGridColumns)
        expect(geometry.tag.left).toBeGreaterThanOrEqual(geometry.tile.left)
        expect(geometry.tag.right).toBeLessThanOrEqual(geometry.tile.right + 1)
        expect(geometry.tagFontSize).toBeGreaterThanOrEqual(12)
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
      })
    }
  }

  for (const width of [320, 390] as const) {
    for (const locale of ['id', 'en'] as const) {
      test(`Home image card stacks expiry under the discount pill and hides the illustrative badge at ${width}px (${locale}) (#1161)`, async ({
        page,
      }) => {
        const fixture = getCatalogFixture('one')
        const home =
          fixture.homeByRegion[FIXTURE_REGION_JKT_ID] ?? Object.values(fixture.homeByRegion)[0]
        expect(home).toBeDefined()
        const payload = {
          ...home!,
          topDiscount: [],
          endingSoon: [],
          newlyApproved: [OFFER_ILLUSTRATIVE_WITH_BBOX],
          campaigns: [],
          scope: {
            ...home!.scope,
            verifiedOfferCount: 1,
            productCount: 1,
            validUntil: OFFER_ILLUSTRATIVE_WITH_BBOX.validUntilInclusive,
          },
        }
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
            body: JSON.stringify(payload),
          })
        })
        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, '/', locale)

        const tile = page.getByTestId('offer-tile')
        await expect(tile).toBeVisible()
        await expect(tile).toHaveClass(/a1-card/)
        const addButton = tile.getByRole('button', {
          name: locale === 'id' ? 'Tambah ke Belanja' : 'Add to Shopping',
        })
        await expect(addButton).toBeVisible()
        // The illustrative-photo badge is retired from OfferTile; the packshot
        // still renders, and the expiry badge moves into the media overlay.
        await expect(tile.getByTestId('illustrative-photo-badge')).toHaveCount(0)
        await expect(tile.locator('img')).toHaveCount(1)
        const discountPill = tile.locator('.a1-gold-pill')
        await expect(discountPill).toHaveCount(1)
        await expect(discountPill).toBeVisible()
        const expiryBadge = tile.getByTestId('expiry-badge')
        await expect(expiryBadge).toBeVisible()
        await expect(expiryBadge).toHaveCount(1)
        await expect(expiryBadge).toHaveText(
          locale === 'id' ? /^(\d+ hari|Besok|Hari ini)$/ : /^(\d+ days|Tomorrow|Today)$/
        )

        const geometry = await page.evaluate(() => {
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
          const tileEl = document.querySelector('[data-testid="offer-tile"]')
          const button = tileEl?.querySelector('button[aria-pressed]') ?? null
          const pill = tileEl?.querySelector('.a1-gold-pill') ?? null
          const expiry = tileEl?.querySelector('[data-testid="expiry-badge"]') ?? null
          const overlay = pill?.parentElement ?? expiry?.parentElement ?? null
          const media = overlay?.parentElement ?? null
          const coverImg = tileEl?.querySelector('img') ?? null
          return {
            tile: toRect(tileEl),
            media: toRect(media),
            overlay: toRect(overlay),
            overlayClass: overlay?.getAttribute('class') ?? null,
            addButton: toRect(button),
            expiry: toRect(expiry),
            discountPill: toRect(pill),
            coverImg: toRect(coverImg),
            illustrativeCount:
              tileEl?.querySelectorAll('[data-testid="illustrative-photo-badge"]').length ?? -1,
            addButtonText: (button?.textContent ?? '').trim(),
            addButtonIconClass: button?.querySelector('svg')?.getAttribute('class') ?? null,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })

        expect(geometry.tile, 'offer tile missing').not.toBeNull()
        expect(geometry.media, 'offer media block missing').not.toBeNull()
        expect(geometry.overlay, 'offer overlay missing').not.toBeNull()
        expect(geometry.addButton, 'add button missing').not.toBeNull()
        expect(geometry.expiry, 'expiry badge missing').not.toBeNull()
        expect(geometry.discountPill, 'discount pill missing').not.toBeNull()
        if (
          !geometry.tile ||
          !geometry.media ||
          !geometry.overlay ||
          !geometry.addButton ||
          !geometry.expiry ||
          !geometry.discountPill
        ) {
          return
        }

        // The illustrative badge is gone; the real image still fills the media.
        expect(geometry.illustrativeCount).toBe(0)
        expect(geometry.coverImg).not.toBeNull()

        // Icon-only 44×44 add button: 20px ShoppingBasket icon, no visible label.
        expect(geometry.addButtonText).toBe('')
        expect(geometry.addButtonIconClass).toContain('lucide-shopping-basket')
        expect(geometry.addButtonIconClass).toContain('h-5')
        expect(geometry.addButtonIconClass).toContain('w-5')
        expect(geometry.addButton.width).toBeGreaterThanOrEqual(43.5)
        expect(geometry.addButton.height).toBeGreaterThanOrEqual(43.5)

        // Discount pill top-left with the expiry stacked directly beneath it
        // in the same top-left media overlay; add button stays top-right.
        expect(geometry.overlayClass).toContain('absolute')
        expect(geometry.overlayClass).toContain('left-2')
        expect(geometry.overlayClass).toContain('top-2')
        expect(geometry.overlayClass).toContain('flex-col')
        expect(geometry.overlayClass).toContain('gap-1.5')
        expect(intersects(geometry.discountPill, geometry.addButton)).toBe(false)
        expect(intersects(geometry.expiry, geometry.addButton)).toBe(false)
        expect(intersects(geometry.expiry, geometry.discountPill)).toBe(false)
        expect(Math.abs(geometry.discountPill.top - geometry.addButton.top)).toBeLessThanOrEqual(2)
        expect(geometry.discountPill.left).toBeLessThan(geometry.addButton.left)
        expect(Math.abs(geometry.expiry.left - geometry.discountPill.left)).toBeLessThanOrEqual(1)
        const stackGap = geometry.expiry.top - geometry.discountPill.bottom
        expect(stackGap).toBeGreaterThanOrEqual(5)
        expect(stackGap).toBeLessThanOrEqual(7)
        expect(geometry.expiry.right).toBeLessThan(geometry.addButton.left)

        // All overlays stay inside the card media block.
        for (const overlay of [geometry.addButton, geometry.expiry, geometry.discountPill]) {
          expect(overlay.left).toBeGreaterThanOrEqual(geometry.tile.left)
          expect(overlay.right).toBeLessThanOrEqual(geometry.tile.right)
          expect(overlay.top).toBeGreaterThanOrEqual(geometry.tile.top)
          expect(overlay.bottom).toBeLessThanOrEqual(geometry.tile.bottom)
        }
        expect(geometry.expiry.bottom).toBeLessThanOrEqual(geometry.media.bottom)
        expect(geometry.discountPill.bottom).toBeLessThanOrEqual(geometry.media.bottom)
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
      })
    }
  }

  for (const width of [320, 390] as const) {
    for (const locale of ['id', 'en'] as const) {
      test(`Home A1 brochure card puts item/page/expiry under the title left-aligned and frames cover/detail in espresso+gold at ${width}px (${locale}) (#1161)`, async ({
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
          const cover = rightColumn?.parentElement?.firstElementChild ?? null
          const coverImg = cover?.querySelector('img') ?? null
          const footer = el.lastElementChild ?? null
          const footerRow = footer?.firstElementChild ?? null
          const store =
            Array.from(footer?.querySelectorAll('span') ?? []).find((span) =>
              (span.getAttribute('class') ?? '').includes('rounded-full')
            ) ?? null
          const detail =
            spans.find(
              (span) => (span.textContent ?? '').trim() === detailText && span.querySelector('svg')
            ) ?? null
          const coverStyle = cover ? getComputedStyle(cover) : null
          const coverImgStyle = coverImg ? getComputedStyle(coverImg) : null
          const detailStyle = detail ? getComputedStyle(detail) : null
          return {
            card: toRect(el),
            cover: toRect(cover),
            coverImg: toRect(coverImg),
            coverBg: coverStyle?.backgroundColor ?? null,
            coverBorderColor: coverStyle?.borderTopColor ?? null,
            coverBorderWidth: coverStyle?.borderTopWidth ?? null,
            coverImgRadius: coverImgStyle?.borderRadius ?? null,
            title: toRect(title),
            meta: toRect(meta),
            rightColumn: toRect(rightColumn),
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
            footer: toRect(footer),
            footerRow: toRect(footerRow),
            store: toRect(store),
            detail: toRect(detail),
            detailBg: detailStyle?.backgroundColor ?? null,
            detailColor: detailStyle?.color ?? null,
            detailBorderColor: detailStyle?.borderTopColor ?? null,
            detailMinHeight: detailStyle?.minHeight ?? null,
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
        expect(geometry.detail, 'brochure detail CTA missing').not.toBeNull()
        if (
          !geometry.card ||
          !geometry.row ||
          !geometry.item ||
          !geometry.page ||
          !geometry.expiry ||
          !geometry.title ||
          !geometry.meta ||
          !geometry.rightColumn ||
          !geometry.cover ||
          !geometry.coverImg ||
          !geometry.footer ||
          !geometry.footerRow ||
          !geometry.store ||
          !geometry.detail
        ) {
          return
        }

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

        // Richer A1 treatment: gold-strong card/cover border, espresso cover
        // frame, espresso detail pill with gold text/chevron and a 44px target.
        expect(geometry.coverBg).toBe('rgb(33, 28, 25)')
        expect(geometry.coverBorderColor).toContain('245, 166, 23')
        expect(geometry.coverBorderWidth).toBe('2px')
        expect(geometry.coverImgRadius).toBe('8px')
        expect(geometry.detailBg).toBe('rgb(33, 28, 25)')
        expect(geometry.detailColor).toBe('rgb(245, 166, 23)')
        expect(geometry.detailBorderColor).toContain('245, 166, 23')
        expect(geometry.detailMinHeight).toBe('44px')
        expect(geometry.detail.height).toBeGreaterThanOrEqual(44)

        // Footer holds the store badge left and detail CTA right, below metrics.
        expect(geometry.footer.top).toBeGreaterThanOrEqual(geometry.row.bottom)
        expect(Math.abs(geometry.store.left - geometry.footerRow.left)).toBeLessThanOrEqual(1)
        expect(Math.abs(geometry.detail.right - geometry.footerRow.right)).toBeLessThanOrEqual(1)
        // Same row at wider widths; at 320px the 44px detail pill may wrap to
        // its own right-aligned row while the store badge stays left.
        expect(
          geometry.store.right <= geometry.detail.left ||
            geometry.store.bottom <= geometry.detail.top
        ).toBe(true)
        expect(intersects(geometry.store, geometry.detail)).toBe(false)
        expect(geometry.detail.right).toBeLessThanOrEqual(geometry.card.right)
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
      })
    }
  }

  for (const { locale, date, label } of LONG_SELECTED_DATES) {
    test(`Home hero selected date chip keeps "${label}" clear of × and mascot at 320px (${locale}) (#1104 A1)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 320, height: 844 })
      await gotoWithLocale(page, `/?fixture=one&date=${date}`, locale)

      await expect(page.getByTestId('home-hero-count')).toContainText(
        locale === 'id' ? 'promo' : 'promos'
      )
      await expect(page.getByTestId('home-hero-count')).not.toContainText(
        locale === 'id' ? 'terverifikasi' : 'verified'
      )
      await expect(page.locator('[aria-labelledby="home-hero-heading"] p')).toHaveCount(2)
      const clearButton = page.getByRole('button', {
        name: locale === 'id' ? 'Semua promo aktif' : 'All active promos',
      })
      await expect(clearButton).toBeVisible()

      const geometry = await readHeroGeometry(page)
      expect(geometry, 'hero geometry missing').not.toBeNull()
      if (!geometry) {
        return
      }
      expectHeroGeometry(geometry)
      expect(geometry.chip?.text).toBe(label)
      expect(geometry.chip?.clearRect).not.toBeNull()
      expect(geometry.chip?.xIconRect).not.toBeNull()
      // The full-width actions row now gives the longest weekday label the
      // 256px content width at 320px, so it stays on one line.
      expect(geometry.chip?.labelLines.length).toBe(1)

      // Tapping the end of the last date line opens the picker, not clear ×.
      const chip = geometry.chip
      if (!chip) {
        return
      }
      const lastLine = chip.labelLines[chip.labelLines.length - 1]
      await page.mouse.click(lastLine.right - 1, (lastLine.top + lastLine.bottom) / 2)
      await expect(page.getByRole('dialog')).toBeVisible()
      expect(new URL(page.url()).searchParams.get('date')).toBe(date)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)

      await clearButton.click()
      await expect(
        page.getByRole('button', { name: locale === 'id' ? 'Pilih tanggal' : 'Pick a date' })
      ).toBeVisible()
      expect(new URL(page.url()).searchParams.get('date')).toBeNull()
    })
  }

  test('guest keyword cards keep a long match count inside the card at 320 and 390 (#1125)', async ({
    page,
  }) => {
    await page.route('**/api/v1/offers*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [OFFER_SANIA, OFFER_MEMBER_DUAL, OFFER_MULTI_BUY],
          pageInfo: { hasMore: true, nextCursor: 'cursor-2', limit: 3 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 12345,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        }),
      })
    })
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
                localId: 'watch-long-count',
                kind: 'keyword',
                keyword: 'minyak goreng kemasan pouch 2 liter',
                keywordNormalized: 'minyak goreng kemasan pouch 2 liter',
                addedAt: '2026-12-01T00:00:00.000Z',
              },
            ],
            shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
          })
        )
      },
      { key: GUEST_STORE_KEY }
    )

    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await gotoWithLocale(page, '/watchlist', 'id')

      await expect(page.getByText('12345 promo')).toBeVisible()
      await expect(
        page.getByRole('heading', { name: 'minyak goreng kemasan pouch 2 liter' })
      ).toBeVisible()
      await expect(page.locator('main#main-content article a[href^="/products/"]')).toHaveCount(3)

      const geometry = await page.evaluate(() => {
        const article = document.querySelector('main#main-content article')
        const badge = Array.from(document.querySelectorAll('article span')).find(
          (el) => el.textContent?.trim() === '12345 promo'
        )
        const deleteButton = article?.querySelector('button[aria-label^="Hapus"]')
        if (!article || !badge || !deleteButton) {
          return null
        }
        const rect = (el: Element) => {
          const box = el.getBoundingClientRect()
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom }
        }
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          articleScrollWidth: article.scrollWidth,
          articleClientWidth: article.clientWidth,
          article: rect(article),
          badge: rect(badge),
          deleteButton: rect(deleteButton),
        }
      })
      expect(geometry, `missing watchlist geometry at ${width}px`).not.toBeNull()
      if (!geometry) {
        continue
      }
      expect(geometry.scrollWidth, `page overflow at ${width}px`).toBeLessThanOrEqual(
        geometry.innerWidth
      )
      expect(geometry.articleScrollWidth, `card overflow at ${width}px`).toBeLessThanOrEqual(
        geometry.articleClientWidth
      )
      expect(geometry.badge.left).toBeGreaterThanOrEqual(geometry.article.left)
      expect(geometry.badge.right).toBeLessThanOrEqual(geometry.article.right)
      expect(geometry.badge.bottom).toBeLessThanOrEqual(geometry.article.bottom)
      const overlapsDelete =
        Math.min(geometry.badge.right, geometry.deleteButton.right) -
          Math.max(geometry.badge.left, geometry.deleteButton.left) >
          0.5 &&
        Math.min(geometry.badge.bottom, geometry.deleteButton.bottom) -
          Math.max(geometry.badge.top, geometry.deleteButton.top) >
          0.5
      expect(overlapsDelete, `count badge overlaps delete button at ${width}px`).toBe(false)
    }
  })

  test('every decorative Qila (hero, empty states, sign-in entry) renders at 80px (#1104)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    for (const route of [
      '/?fixture=empty',
      '/shopping?fixture=empty',
      '/watchlist?fixture=empty',
      '/profile?fixture=partial-total',
    ]) {
      await gotoWithLocale(page, route, 'id')
      const sizes = await page.locator('[data-testid="qila-decoration"]').evaluateAll((els) =>
        els.map((el) => ({
          width: el.getAttribute('width'),
          height: el.getAttribute('height'),
        }))
      )
      expect(sizes.length, `expected a decorative Qila on ${route}`).toBeGreaterThan(0)
      for (const entry of sizes) {
        expect(entry.width).toBe('80')
        expect(entry.height).toBe('80')
      }
    }
  })

  test('prefers-reduced-motion: reduce disables skeleton shimmer animations', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1024, height: 768 })
    await gotoWithLocale(page, '/?fixture=partial-total', 'id')

    const shimmerDisabled = await page.evaluate(() => {
      const probe = document.createElement('div')
      probe.className = 'skeleton-pulse'
      document.body.appendChild(probe)
      const style = window.getComputedStyle(probe)
      const animationName = style.animationName
      const transitionDuration = style.transitionDuration
      probe.remove()
      return { animationName, transitionDuration }
    })

    expect(shimmerDisabled.animationName).toBe('none')
    expect(shimmerDisabled.transitionDuration).toMatch(/^0(\.0+)?(ms|s)|0\.01ms|1e-05s$/)
  })

  for (const locale of ['id', 'en'] as const) {
    test(`Personal tab titles stay accessible while hidden below sm and restore from sm up (${locale}) (#1161)`, async ({
      page,
    }) => {
      const routes = [
        {
          path: '/shopping?fixture=partial-total',
          title: locale === 'id' ? 'Daftar Belanja' : 'Shopping List',
          summaryLabel:
            locale === 'id' ? 'Perkiraan total terverifikasi' : 'Verified estimated subtotal',
          hasSegment: true,
        },
        {
          path: '/watchlist',
          title: locale === 'id' ? 'Favorit & Pantauan' : 'Watchlist',
          hasSegment: true,
        },
        {
          path: '/profile?fixture=partial-total',
          title: locale === 'id' ? 'Profil & Pengaturan' : 'Profile & Settings',
          hasSegment: false,
        },
      ]

      for (const width of [320, 390] as const) {
        await page.setViewportSize({ width, height: 844 })
        for (const route of routes) {
          await gotoWithLocale(page, route.path, locale)
          await expect(page.getByRole('heading', { level: 1, name: route.title })).toHaveCount(1)
          const geometry = await readPersonalHeaderGeometry(page)
          expect(geometry.headerClass).toContain('sr-only')
          expect(geometry.headerClass).toContain('sm:not-sr-only')
          expect(geometry.titleBlockClass).toContain('sr-only')
          expect(geometry.titleBlockClass).toContain('sm:not-sr-only')
          expect(
            geometry.headerHeight,
            `header must take no visible height on ${route.path} at ${width}px`
          ).toBeLessThanOrEqual(1)
          expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
          if (route.hasSegment) {
            expect(geometry.rootFirstIsSegment, `${route.path} opens with PersonalSegment`).toBe(
              true
            )
          }
          if (route.summaryLabel) {
            const gap = await page.evaluate((label) => {
              const header = document.querySelector('main h1')?.closest('header') ?? null
              const root = header?.parentElement ?? null
              const segment = root?.firstElementChild ?? null
              const summary = document.querySelector(`section[aria-label="${label}"]`)
              if (!segment || !summary) {
                return null
              }
              return summary.getBoundingClientRect().top - segment.getBoundingClientRect().bottom
            }, route.summaryLabel)
            expect(gap, 'guest Shopping title must not add vertical space').not.toBeNull()
            expect(gap!).toBeGreaterThanOrEqual(23)
            expect(gap!).toBeLessThanOrEqual(25)
          }
        }
      }

      await page.setViewportSize({ width: 768, height: 1024 })
      for (const route of routes) {
        await gotoWithLocale(page, route.path, locale)
        await expect(page.getByRole('heading', { level: 1, name: route.title })).toHaveCount(1)
        const geometry = await readPersonalHeaderGeometry(page)
        expect(
          geometry.headerHeight,
          `header must restore from sm up on ${route.path}`
        ).toBeGreaterThan(20)
        expect(geometry.titleBlockHeight).toBeGreaterThan(20)
        expect(geometry.h1Height).toBeGreaterThan(20)
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
      }
    })
  }

  for (const locale of ['id', 'en'] as const) {
    test(`Signed-in Shopping keeps create-list visible and right-aligned on phones (${locale}) (#1161)`, async ({
      page,
    }) => {
      await page.route('**/account/me', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user_id: '01930000-0000-7000-8000-000000009911',
            email: 'header@rumaq.test',
            roles: ['user'],
          }),
        })
      })
      await page.route('**/account/lists*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ lists: [] }),
        })
      })
      await seedSignedInHint(page)

      for (const width of [320, 390, 768] as const) {
        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, '/shopping', locale)
        const button = page.getByRole('button', {
          name: locale === 'id' ? 'Buat daftar baru' : 'Create new list',
        })
        await expect(button).toBeVisible()
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: locale === 'id' ? 'Daftar Belanja' : 'Shopping List',
          })
        ).toHaveCount(1)
        await expect(
          page.getByText(locale === 'id' ? /Tersimpan di perangkat ini/ : /Saved on this device/)
        ).toHaveCount(0)

        const geometry = await page.evaluate(() => {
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
          const h1 = document.querySelector('main h1')
          const header = h1?.closest('header') ?? null
          const titleBlock = h1?.parentElement ?? null
          const action = header?.querySelector('button') ?? null
          const headerRect = toRect(header)
          const titleBlockRect = toRect(titleBlock)
          const buttonRect = toRect(action)
          return {
            headerClass: header?.getAttribute('class') ?? '',
            titleBlockClass: titleBlock?.getAttribute('class') ?? '',
            buttonClass: action?.getAttribute('class') ?? '',
            header: headerRect,
            titleBlock: titleBlockRect,
            button: buttonRect,
            rootFirstIsSegment:
              header?.parentElement?.firstElementChild?.getAttribute('role') === 'group',
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })
        expect(geometry.header, 'signed-in header missing').not.toBeNull()
        expect(geometry.button, 'create-list button missing').not.toBeNull()
        if (!geometry.header || !geometry.button) {
          continue
        }
        expect(geometry.headerClass).toContain('flex')
        expect(geometry.headerClass).not.toContain('sr-only')
        expect(geometry.titleBlockClass).toContain('sr-only')
        expect(geometry.titleBlockClass).toContain('sm:not-sr-only')
        expect(geometry.buttonClass).toContain('ml-auto')
        expect(geometry.buttonClass).toContain('sm:ml-0')
        expect(geometry.rootFirstIsSegment).toBe(true)
        expect(geometry.button.width).toBeGreaterThanOrEqual(43.5)
        expect(geometry.button.height).toBeGreaterThanOrEqual(43.5)
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
        if (width < 640) {
          expect(Math.abs(geometry.button.right - geometry.header.right)).toBeLessThanOrEqual(1)
          expect(geometry.button.left).toBeGreaterThan(geometry.header.left + 20)
          expect(geometry.titleBlock?.height ?? 999).toBeLessThanOrEqual(1)
          expect(geometry.header.height).toBeGreaterThanOrEqual(43.5)
          expect(geometry.header.height).toBeLessThanOrEqual(46)
        } else {
          expect(geometry.titleBlock?.height ?? 0).toBeGreaterThan(20)
          expect(geometry.header.height).toBeGreaterThan(44)
        }
      }
    })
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

  for (const locale of ['id', 'en'] as const) {
    test(`Guest device line sits visually below empty and non-empty content at 320/390 (${locale}) (#1161)`, async ({
      page,
    }) => {
      await page.route('**/api/v1/offers*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [],
            pageInfo: { hasMore: false, nextCursor: null, limit: 3 },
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
      const seed = async (state: 'shopping-only' | 'watch-only') => {
        await page.evaluate(
          ({ key, lang, mode }) => {
            const item = {
              localId: 'e2e-device-item',
              kind: 'custom',
              customLabel: lang === 'id' ? 'Gula Pasir' : 'Sugar',
              quantity: 1,
              unitLabel: null,
              checked: false,
              note: null,
              addedAt: '2026-12-01T00:00:00.000Z',
            }
            const watch = {
              localId: 'e2e-device-watch',
              kind: 'keyword',
              keyword: 'minyak goreng',
              keywordNormalized: 'minyak goreng',
              addedAt: '2026-12-01T00:00:00.000Z',
            }
            window.localStorage.setItem(
              key,
              JSON.stringify({
                schemaVersion: 1,
                locale: lang,
                retailerRegionId: null,
                watchlistItems: mode === 'shopping-only' ? [] : [watch],
                shoppingList: {
                  updatedAt: '2026-12-01T00:00:00.000Z',
                  items: mode === 'watch-only' ? [] : [item],
                },
              })
            )
            window.dispatchEvent(new CustomEvent('rumaq:guest-store-changed'))
          },
          { key: GUEST_STORE_KEY, lang: locale, mode: state }
        )
      }
      const deviceText = locale === 'id' ? /Tersimpan di perangkat ini/ : /Saved on this device/
      const promosCtaName = locale === 'id' ? 'Lihat semua promo' : 'See all promos'

      for (const width of [320, 390] as const) {
        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, '/shopping', locale)
        await seed('shopping-only')

        // Shopping non-empty: list and copy/clear actions before the line.
        await gotoWithLocale(page, '/shopping', locale)
        await expect(page.getByText(locale === 'id' ? 'Gula Pasir' : 'Sugar').first()).toBeVisible()
        await expect(page.getByText(deviceText)).toBeVisible()
        const shoppingNonEmpty = await readDeviceLineGeometry(page)
        expect(
          shoppingNonEmpty.device,
          `missing device line on /shopping at ${width}px`
        ).not.toBeNull()
        if (shoppingNonEmpty.device) {
          expect(shoppingNonEmpty.device.top).toBeGreaterThanOrEqual(
            shoppingNonEmpty.contentBottom - 0.5
          )
        }
        expect(shoppingNonEmpty.scrollWidth).toBeLessThanOrEqual(shoppingNonEmpty.innerWidth)

        // Shopping empty state (watch only): PromosCta before the line.
        await seed('watch-only')
        await gotoWithLocale(page, '/shopping', locale)
        await expect(page.getByRole('link', { name: promosCtaName })).toBeVisible()
        await expect(page.getByText(deviceText)).toBeVisible()
        const shoppingEmpty = await readDeviceLineGeometry(page)
        expect(
          shoppingEmpty.device,
          `missing device line on empty /shopping at ${width}px`
        ).not.toBeNull()
        if (shoppingEmpty.device) {
          expect(shoppingEmpty.device.top).toBeGreaterThanOrEqual(shoppingEmpty.contentBottom - 0.5)
        }
        expect(shoppingEmpty.scrollWidth).toBeLessThanOrEqual(shoppingEmpty.innerWidth)

        // Watchlist non-empty: keyword section before the line.
        await gotoWithLocale(page, '/watchlist', locale)
        await expect(
          page.getByRole('heading', {
            name: locale === 'id' ? 'Kata kunci dipantau' : 'Watched keywords',
          })
        ).toBeVisible()
        await expect(page.getByText(deviceText)).toBeVisible()
        const watchlistNonEmpty = await readDeviceLineGeometry(page)
        expect(
          watchlistNonEmpty.device,
          `missing device line on /watchlist at ${width}px`
        ).not.toBeNull()
        if (watchlistNonEmpty.device) {
          expect(watchlistNonEmpty.device.top).toBeGreaterThanOrEqual(
            watchlistNonEmpty.contentBottom - 0.5
          )
        }
        expect(watchlistNonEmpty.scrollWidth).toBeLessThanOrEqual(watchlistNonEmpty.innerWidth)

        // Watchlist empty state (shopping item only): PromosCta before the line.
        await seed('shopping-only')
        await gotoWithLocale(page, '/watchlist', locale)
        await expect(
          page.getByText(locale === 'id' ? 'Belum ada pantauan' : 'No watches yet')
        ).toBeVisible()
        await expect(page.getByRole('link', { name: promosCtaName })).toBeVisible()
        await expect(page.getByText(deviceText)).toBeVisible()
        const watchlistEmpty = await readDeviceLineGeometry(page)
        expect(
          watchlistEmpty.device,
          `missing device line on empty /watchlist at ${width}px`
        ).not.toBeNull()
        if (watchlistEmpty.device) {
          expect(watchlistEmpty.device.top).toBeGreaterThanOrEqual(
            watchlistEmpty.contentBottom - 0.5
          )
        }
        expect(watchlistEmpty.scrollWidth).toBeLessThanOrEqual(watchlistEmpty.innerWidth)
      }
    })
  }
})
