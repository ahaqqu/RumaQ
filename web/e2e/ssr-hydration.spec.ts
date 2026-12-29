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

async function waitForReactHydration(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const root = document.getElementById('root')
    return root !== null && Object.keys(root).some((key) => key.startsWith('__reactContainer'))
  })
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      })
  )
  await page.waitForTimeout(200)
}

function expectCleanHydration(monitor: HydrationMonitor, url: string): void {
  expect(monitor.pageErrors, `Page errors on ${url}: ${monitor.pageErrors.join(' | ')}`).toEqual([])
  const hydrationErrors = monitor.consoleMessages.filter((message) =>
    HYDRATION_ERROR_PATTERN.test(message)
  )
  expect(hydrationErrors, `Hydration errors on ${url}: ${hydrationErrors.join(' | ')}`).toEqual([])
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

  // Regression coverage for #1123: direct query-param loads of /promos must
  // hydrate cleanly. The static prerender carries no search params, so #1165
  // (#1162) gated URL search during hydration on this page and the shared
  // search bar; these cases pin that behavior for every param shape reported
  // in #1123, in both locales.
  interface PromoDirectLoadCase {
    name: string
    params: string
    verify: (page: Page, locale: SsrLocale) => Promise<void>
  }

  const noMatchText = (locale: SsrLocale) =>
    locale === 'id' ? 'Tidak ada promo yang cocok' : 'No matching promos'
  const removeFilterName = (locale: SsrLocale, label: string) =>
    locale === 'id' ? `Hapus filter ${label}` : `Remove filter ${label}`
  const sortLabel = (locale: SsrLocale) => (locale === 'id' ? 'Urutkan' : 'Sort by')
  const categoryLabel = (locale: SsrLocale) => (locale === 'id' ? 'Kategori' : 'Category')

  const DATE_CASES = [
    {
      date: '2026-12-27',
      idTrigger: '27 Des',
      enTrigger: '27 Dec',
      idChip: 'Minggu, 27 Des 2026',
      enChip: 'Sunday, 27 Dec 2026',
    },
    {
      date: '2026-12-28',
      idTrigger: '28 Des',
      enTrigger: '28 Dec',
      idChip: 'Senin, 28 Des 2026',
      enChip: 'Monday, 28 Dec 2026',
    },
    {
      date: '2026-12-31',
      idTrigger: '31 Des',
      enTrigger: '31 Dec',
      idChip: 'Kamis, 31 Des 2026',
      enChip: 'Thursday, 31 Dec 2026',
    },
  ] as const

  const PROMO_DIRECT_LOAD_CASES: PromoDirectLoadCase[] = [
    {
      name: 'q=zzzz',
      params: 'fixture=partial-total&q=zzzz',
      verify: async (page, locale) => {
        await expect(page.getByText(noMatchText(locale)).first()).toBeVisible()
        await expect(
          page.getByRole('button', { name: removeFilterName(locale, 'zzzz'), exact: true })
        ).toBeVisible()
        await expect(page.getByTestId('offer-tile')).toHaveCount(0)
      },
    },
    {
      name: 'q=beras',
      params: 'fixture=partial-total&q=beras',
      verify: async (page, locale) => {
        await expect(page.getByTestId('offer-tile')).toHaveCount(1)
        await expect(page.getByTestId('offer-tile')).toContainText('Beras Setra Ramos Premium')
        await expect(
          page.getByRole('button', { name: removeFilterName(locale, 'beras'), exact: true })
        ).toBeVisible()
        await expect(page.getByRole('button', { name: sortLabel(locale) })).toContainText(
          locale === 'id' ? 'Paling relevan' : 'Most relevant'
        )
      },
    },
    {
      name: 'q=123',
      params: 'fixture=partial-total&q=123',
      verify: async (page, locale) => {
        await expect(page.getByText(noMatchText(locale)).first()).toBeVisible()
        await expect(page).toHaveURL(/[?&]q=123(&|$)/)
        await expect(page).not.toHaveURL(/%22/)
        await expect(
          page.getByRole('button', { name: removeFilterName(locale, '123'), exact: true })
        ).toBeVisible()
        await expect(page.getByTestId('offer-tile')).toHaveCount(0)
      },
    },
    ...DATE_CASES.map(({ date, idTrigger, enTrigger, idChip, enChip }): PromoDirectLoadCase => ({
      name: `date=${date}`,
      params: `fixture=partial-total&date=${date}`,
      verify: async (page, locale) => {
        await expect(page.getByText(noMatchText(locale)).first()).toBeVisible()
        await expect(
          page.getByTestId('promos-filter-row').getByRole('button').first()
        ).toContainText(locale === 'id' ? idTrigger : enTrigger)
        await expect(
          page.getByRole('button', {
            name: removeFilterName(locale, locale === 'id' ? idChip : enChip),
            exact: true,
          })
        ).toBeVisible()
      },
    })),
    {
      name: 'sort=price_asc',
      params: 'fixture=partial-total&sort=price_asc',
      verify: async (page, locale) => {
        await expect(page.getByTestId('offer-tile')).toHaveCount(4)
        await expect(page.getByRole('button', { name: sortLabel(locale) })).toContainText(
          locale === 'id' ? 'Harga termurah dulu' : 'Lowest price first'
        )
        await expect(page.getByTestId('offer-tile').first()).toContainText('Susu UHT Full Cream')
        await expect(page.getByTestId('offer-tile').last()).toContainText(
          'Beras Setra Ramos Premium'
        )
      },
    },
    {
      name: 'category=sembako',
      params: 'fixture=partial-total&category=sembako',
      verify: async (page, locale) => {
        await expect(page.getByTestId('offer-tile')).toHaveCount(3)
        await expect(page.getByRole('button', { name: categoryLabel(locale) })).toContainText(
          locale === 'id' ? 'Sembako' : 'Pantry Staples'
        )
        await expect(
          page.getByTestId('offer-tile').filter({ hasText: 'Susu UHT Full Cream' })
        ).toHaveCount(0)
      },
    },
    {
      name: 'multi-param (q+date+sort+category)',
      params: 'fixture=partial-total&q=beras&date=2026-12-01&sort=price_asc&category=sembako',
      verify: async (page, locale) => {
        await expect(page.getByTestId('offer-tile')).toHaveCount(1)
        await expect(page.getByTestId('offer-tile')).toContainText('Beras Setra Ramos Premium')
        await expect(
          page.getByTestId('promos-filter-row').getByRole('button').first()
        ).toContainText(locale === 'id' ? '1 Des' : '1 Dec')
        await expect(page.getByRole('button', { name: sortLabel(locale) })).toContainText(
          locale === 'id' ? 'Harga termurah dulu' : 'Lowest price first'
        )
        await expect(page.getByRole('button', { name: categoryLabel(locale) })).toContainText(
          locale === 'id' ? 'Sembako' : 'Pantry Staples'
        )
        await expect(
          page.getByRole('button', { name: removeFilterName(locale, 'beras'), exact: true })
        ).toBeVisible()
        await expect(
          page.getByRole('button', {
            name: removeFilterName(
              locale,
              locale === 'id' ? 'Selasa, 1 Des 2026' : 'Tuesday, 1 Dec 2026'
            ),
            exact: true,
          })
        ).toBeVisible()
        await expect(
          page.getByRole('button', { name: locale === 'id' ? 'Hapus semua' : 'Clear all' })
        ).toBeVisible()
      },
    },
  ]

  for (const testCase of PROMO_DIRECT_LOAD_CASES) {
    for (const locale of ['id', 'en'] as const satisfies readonly SsrLocale[]) {
      test(`/promos direct load ${testCase.name} (${locale}) hydrates without React #418 and applies URL state (#1123)`, async ({
        page,
      }) => {
        const monitor = monitorHydration(page)
        const params = new URLSearchParams(testCase.params)
        if (locale === 'en') {
          params.set('lang', 'en')
        }
        const url = `/promos?${params.toString()}`
        const response = await page.goto(url, { waitUntil: 'load' })
        expect(response?.status()).toBe(200)
        await waitForReactHydration(page)

        await expect(page.locator('main h1')).toHaveText(
          locale === 'id' ? 'Cari & Filter Promo' : 'Search & Filter Promos'
        )
        await testCase.verify(page, locale)
        expectCleanHydration(monitor, url)
      })
    }
  }
})
