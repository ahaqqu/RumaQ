import { expect, test, type Page } from '@playwright/test'

type SsrLocale = 'id' | 'en'

const PRERENDER_ROUTES = [
  {
    path: '/promos',
    heading: { id: /Cari & Filter Promo/, en: /Search & Filter Promos/ },
    // A1 wave 2 (#1162): the prerendered Promo explorer renders inside the
    // same dark A1 stage/canvas as Home, and hydration keeps it.
    darkShell: true,
  },
  {
    path: '/privacy',
    heading: { id: /Kebijakan Privasi/, en: /Privacy & Data Transparency/ },
    // A1 wave 4 (#1164): public utilities join the dark A1 stage/canvas.
    darkShell: true,
  },
] as const

const HYDRATION_ERROR_PATTERN =
  /#418|#423|#425|hydration|hydrating|did not match|Text content does not match|server HTML/i

interface HydrationMonitor {
  pageErrors: string[]
  consoleMessages: string[]
}

function monitorHydration(page: Page): HydrationMonitor {
  const monitor: HydrationMonitor = { pageErrors: [], consoleMessages: [] }
  page.on('pageerror', (error) => {
    monitor.pageErrors.push(String(error?.message ?? error))
  })
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') {
      monitor.consoleMessages.push(`${message.type()}: ${message.text()}`)
    }
  })
  return monitor
}

test.describe('SSR hydration (#1034)', () => {
  for (const route of PRERENDER_ROUTES) {
    for (const locale of ['id', 'en'] as const satisfies readonly SsrLocale[]) {
      test(`${route.path} (${locale}) hydrates without React #418 and keeps the image preload in <head>`, async ({
        page,
      }) => {
        const monitor = monitorHydration(page)
        const url = locale === 'en' ? `${route.path}?lang=en` : route.path

        const response = await page.goto(url, { waitUntil: 'load' })
        expect(response?.status()).toBe(200)

        // Wait for React to take over #root, then let the hydration commit and
        // any recoverable-error logging settle.
        await page.waitForFunction(() => {
          const root = document.getElementById('root')
          return (
            root !== null && Object.keys(root).some((key) => key.startsWith('__reactContainer'))
          )
        })
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            })
        )
        await page.waitForTimeout(200)

        const dom = await page.evaluate(() => {
          const root = document.getElementById('root')
          const preloadLinks = [...document.querySelectorAll('link[rel="preload"]')]
          return {
            lang: document.documentElement.lang,
            headPreloadCount: preloadLinks.filter((link) => link.closest('head') !== null).length,
            rootPreloadCount: root?.querySelectorAll('link[rel="preload"]').length ?? 0,
            bodyPreloadCount: document.body.querySelectorAll('link[rel="preload"]').length,
            rootChildCount: root?.childElementCount ?? 0,
            heading: document.querySelector('main h1')?.textContent?.trim() ?? '',
            darkShell: document.querySelector('.a1-page-outer .a1-canvas') !== null,
          }
        })

        expect(dom.lang).toBe(locale)
        expect(dom.headPreloadCount).toBeGreaterThanOrEqual(1)
        expect(dom.rootPreloadCount).toBe(0)
        expect(dom.bodyPreloadCount).toBe(0)
        expect(dom.rootChildCount).toBeGreaterThan(0)
        expect(dom.heading).toMatch(route.heading[locale])
        expect(dom.darkShell).toBe(route.darkShell)
        await expect(page.locator('main#main-content')).toBeVisible()

        expect(
          monitor.pageErrors,
          `Page errors on ${url}: ${monitor.pageErrors.join(' | ')}`
        ).toEqual([])
        const hydrationErrors = monitor.consoleMessages.filter((message) =>
          HYDRATION_ERROR_PATTERN.test(message)
        )
        expect(
          hydrationErrors,
          `Hydration errors on ${url}: ${hydrationErrors.join(' | ')}`
        ).toEqual([])
      })
    }
  }

  for (const locale of ['id', 'en'] as const satisfies readonly SsrLocale[]) {
    test(`/promos direct query link (${locale}) hydrates without React #418 and applies the filters (#1162)`, async ({
      page,
    }) => {
      const monitor = monitorHydration(page)
      const params = new URLSearchParams({
        fixture: 'one',
        q: 'zzzzqqq',
        category: 'lainnya',
      })
      if (locale === 'en') {
        params.set('lang', 'en')
      }
      const url = `/promos?${params.toString()}`
      const response = await page.goto(url, { waitUntil: 'load' })
      expect(response?.status()).toBe(200)

      await page.waitForFunction(() => {
        const root = document.getElementById('root')
        return root !== null && Object.keys(root).some((key) => key.startsWith('__reactContainer'))
      })
      await page.waitForTimeout(250)

      await expect(page.locator('main h1')).toHaveText(
        locale === 'id' ? 'Cari & Filter Promo' : 'Search & Filter Promos'
      )
      await expect(page.locator('.a1-page-outer .a1-canvas')).toHaveCount(1)
      await expect(
        page
          .getByText(locale === 'id' ? 'Tidak ada promo yang cocok' : 'No matching promos')
          .first()
      ).toBeVisible()
      const removeChipCount = await page
        .locator('.a1-slab button[aria-label]')
        .evaluateAll(
          (buttons) =>
            buttons.filter((button) =>
              /Hapus filter|Remove filter/.test(button.getAttribute('aria-label') ?? '')
            ).length
        )
      // Category is shown by the dropdown, so only the q filter owns a
      // removable chip (owner refinement 2026-12-27).
      expect(removeChipCount).toBe(1)
      const categoryLabel = locale === 'id' ? 'Kategori' : 'Category'
      const categoryTrigger = page.getByRole('button', { name: categoryLabel })
      await expect(categoryTrigger).toContainText(locale === 'id' ? 'Lainnya' : 'Others')
      await expect(
        page.getByRole('button', {
          name: locale === 'id' ? 'Hapus filter Lainnya' : 'Remove filter Others',
        })
      ).toHaveCount(0)
      expect(monitor.pageErrors).toEqual([])
      const hydrationErrors = monitor.consoleMessages.filter((message) =>
        HYDRATION_ERROR_PATTERN.test(message)
      )
      expect(hydrationErrors, `Hydration errors on ${url}: ${hydrationErrors.join(' | ')}`).toEqual(
        []
      )
    })
  }
})
