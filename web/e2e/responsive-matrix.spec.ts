import { expect, test } from '@playwright/test'
import { GUEST_STORE_KEY, gotoWithLocale } from './helpers'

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
  '/shopping?fixture=partial-total',
  '/profile?fixture=partial-total',
  '/admin/review?fixture=missing-cost',
]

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

          const geometry = await page.evaluate(() => {
            const hero = document.querySelector('[aria-labelledby="home-hero-heading"]')
            const mascot = hero?.querySelector('[data-testid="home-hero-mascot"]')
            const svg = mascot?.querySelector('svg')
            if (!hero || !mascot || !svg) {
              return null
            }
            const mascotRect = mascot.getBoundingClientRect()
            const intersects = (a: DOMRect, b: DOMRect): boolean =>
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
            const lineRects = (el: Element | null): DOMRect[] => {
              if (!el) {
                return []
              }
              const rects: DOMRect[] = []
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
                    rects.push(rect)
                  }
                }
              }
              return rects
            }
            const textRects = [
              hero.querySelector('h1'),
              ...Array.from(hero.querySelectorAll('p')),
            ].flatMap((el) => lineRects(el))
            const controlRects = Array.from(hero.querySelectorAll('button, a')).map((el) =>
              el.getBoundingClientRect()
            )
            const overlaps = [...textRects, ...controlRects]
              .filter((rect) => intersects(rect, mascotRect))
              .map((rect) => `${Math.round(rect.left)},${Math.round(rect.top)}`)
            const svgRect = svg.getBoundingClientRect()
            return {
              widthAttr: svg.getAttribute('width'),
              heightAttr: svg.getAttribute('height'),
              renderedWidth: svgRect.width,
              renderedHeight: svgRect.height,
              overlaps,
              scrollWidth: document.documentElement.scrollWidth,
              innerWidth: window.innerWidth,
            }
          })

          expect(geometry, 'hero mascot geometry missing').not.toBeNull()
          if (!geometry) {
            return
          }
          expect(geometry.widthAttr).toBe('80')
          expect(geometry.heightAttr).toBe('80')
          expect(geometry.renderedWidth).toBe(80)
          expect(geometry.renderedHeight).toBe(80)
          expect(geometry.overlaps).toEqual([])
          expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
        })
      }
    }
  }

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
})
