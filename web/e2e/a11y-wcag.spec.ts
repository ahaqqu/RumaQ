import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import {
  CAMPAIGN_CURRENT_ID,
  GUEST_STORE_KEY,
  PRODUCT_SANIA_ID,
  gotoWithLocale,
  type E2ELocale,
} from './helpers'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']

const ROUTE_CASES: Array<{ name: string; path: string }> = [
  { name: 'home', path: '/?fixture=partial-total' },
  { name: 'home-empty', path: '/?fixture=empty' },
  { name: 'home-missing-image', path: '/?fixture=missing-image' },
  { name: 'home-offline', path: '/?fixture=offline' },
  { name: 'home-error', path: '/?fixture=error' },
  { name: 'promos', path: '/promos?fixture=partial-total' },
  { name: 'campaigns', path: '/campaigns?fixture=partial-total' },
  { name: 'campaign-items', path: `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=partial-total` },
  {
    name: 'campaign-brochure',
    path: `/campaigns/${CAMPAIGN_CURRENT_ID}?view=brochure&fixture=partial-total`,
  },
  { name: 'product-detail', path: `/products/${PRODUCT_SANIA_ID}?fixture=partial-total` },
  { name: 'watchlist', path: '/watchlist?fixture=partial-total' },
  { name: 'shopping', path: '/shopping?fixture=partial-total' },
  { name: 'profile', path: '/profile?fixture=partial-total' },
  { name: 'admin-review', path: '/admin/review?fixture=missing-cost' },
  { name: 'privacy', path: '/privacy' },
  { name: 'credits', path: '/credits' },
]

async function expectZeroCriticalOrSerious(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const severe = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious'
  )
  expect(
    severe,
    `Expected 0 critical/serious axe violations on ${label}, found:\n${JSON.stringify(severe, null, 2)}`
  ).toEqual([])
}

for (const locale of ['id', 'en'] as const satisfies readonly E2ELocale[]) {
  test.describe(`WCAG 2.2 AA axe-core audit (${locale})`, () => {
    for (const routeCase of ROUTE_CASES) {
      test(`${routeCase.name} (${locale}) has 0 critical/serious violations`, async ({ page }) => {
        await gotoWithLocale(page, routeCase.path, locale)
        await expect(page.locator('h1').first()).toBeVisible()
        await expectZeroCriticalOrSerious(page, `${routeCase.name} [${locale}]`)
      })
    }

    test(`open dialogs (${locale}) have 0 critical/serious violations`, async ({ page }) => {
      // 1. Date Picker modal on /promos
      await gotoWithLocale(page, '/promos?fixture=partial-total', locale)
      await page
        .getByRole('button', { name: locale === 'id' ? /Pilih tanggal/i : /Pick a date/i })
        .click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await expectZeroCriticalOrSerious(page, `date-picker-dialog [${locale}]`)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // 2. Brochure Zoom modal on /campaigns/:id?view=brochure
      await gotoWithLocale(
        page,
        `/campaigns/${CAMPAIGN_CURRENT_ID}?view=brochure&fixture=partial-total`,
        locale
      )
      await page
        .getByRole('button', {
          name: locale === 'id' ? /Perbesar brosur/i : /Expand brochure/i,
        })
        .click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await expectZeroCriticalOrSerious(page, `brochure-zoom-dialog [${locale}]`)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // 3. Clear Local Data modal on /profile
      await gotoWithLocale(page, '/profile?fixture=partial-total', locale)
      await page
        .getByRole('button', {
          name: locale === 'id' ? /Hapus data lokal perangkat ini/i : /Clear local device data/i,
        })
        .click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await expectZeroCriticalOrSerious(page, `clear-local-dialog [${locale}]`)
    })
  })
}

test('Import Preview modal (id + en) has 0 critical/serious violations', async ({ page }) => {
  await page.route('**/account/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user_id: '01930000-0000-7000-8000-000000009901',
        email: 'keluarga@rumaq.test',
        roles: ['user'],
      }),
    })
  })
  await page.route('**/account/import/preview', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        settings: {
          wouldApplyLocale: 'id',
          wouldApplyRegionId: null,
        },
        watchlist: {
          toAddCount: 1,
          existingSkippedCount: 0,
          invalidSkippedCount: 0,
        },
        shopping: {
          toAddCount: 1,
          hasMaterialConflict: true,
          suggestedSeparateListName: 'Daftar perangkat ini (1 Des 2026)',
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
              localId: 'w-1',
              kind: 'keyword',
              keyword: 'Sania',
              keywordNormalized: 'sania',
              addedAt: '2026-12-01T00:00:00.000Z',
            },
          ],
          shoppingList: {
            updatedAt: '2026-12-01T00:00:00.000Z',
            items: [
              {
                localId: 's-1',
                kind: 'custom',
                customLabel: 'Garam Dapur',
                quantity: 1,
                unitLabel: 'pcs',
                checked: false,
                note: null,
                addedAt: '2026-12-01T00:00:00.000Z',
              },
            ],
          },
        })
      )
      window.sessionStorage.setItem('rumaq:v2:signed-in-hint', '1')
    },
    { key: GUEST_STORE_KEY }
  )

  await page.goto('/?fixture=partial-total', { waitUntil: 'domcontentloaded' })
  // ImportPreviewHost checks accountMe only when not masked by fixture; reload /privacy without fixture to trigger live-route mock
  await page.goto('/privacy', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('dialog')).toBeVisible()
  await expectZeroCriticalOrSerious(page, 'import-preview-dialog [id]')
})
