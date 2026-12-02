import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { CAMPAIGN_CURRENT_ID, PRODUCT_SANIA_ID, gotoWithLocale, type E2ELocale } from './helpers'

const SCREENSHOT_ROOT = resolve(import.meta.dirname, '..', 'test-results', 'c1-screenshots')

const VIEWPORTS = [
  { label: '320', width: 320, height: 568 },
  { label: '390', width: 390, height: 844 },
  { label: '768', width: 768, height: 1024 },
  { label: '1024', width: 1024, height: 768 },
  { label: '1440', width: 1440, height: 900 },
] as const

const SCREENSHOT_TARGETS: Array<{
  filename: string
  path: string
  action?: 'pubTab'
}> = [
  { filename: 'home-partial-total.png', path: '/?fixture=partial-total' },
  { filename: 'home-empty.png', path: '/?fixture=empty' },
  { filename: 'promos-partial-total.png', path: '/promos?fixture=partial-total' },
  { filename: 'campaigns-partial-total.png', path: '/campaigns?fixture=partial-total' },
  {
    filename: 'campaign-detail-items.png',
    path: `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=partial-total`,
  },
  {
    filename: 'campaign-detail-brochure.png',
    path: `/campaigns/${CAMPAIGN_CURRENT_ID}?view=brochure&fixture=partial-total`,
  },
  {
    filename: 'product-detail.png',
    path: `/products/${PRODUCT_SANIA_ID}?fixture=partial-total`,
  },
  { filename: 'watchlist-guest.png', path: '/watchlist?fixture=partial-total' },
  { filename: 'shopping-partial-total.png', path: '/shopping?fixture=partial-total' },
  { filename: 'profile-guest.png', path: '/profile?fixture=partial-total' },
  {
    filename: 'admin-review-missing-cost.png',
    path: '/admin/review?fixture=missing-cost',
    action: 'pubTab',
  },
  { filename: 'privacy.png', path: '/privacy' },
  { filename: 'credits.png', path: '/credits' },
]

for (const vp of VIEWPORTS) {
  for (const locale of ['id', 'en'] as const satisfies readonly E2ELocale[]) {
    test(`C1 screenshots ${vp.label}px (${locale})`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      const outDir = resolve(SCREENSHOT_ROOT, vp.label, locale)
      mkdirSync(outDir, { recursive: true })

      for (const target of SCREENSHOT_TARGETS) {
        await gotoWithLocale(page, target.path, locale)
        if (target.action === 'pubTab') {
          await page
            .getByRole('tab', { name: locale === 'id' ? 'Publikasi' : 'Publication' })
            .click()
        }
        await expect(page.locator('h1').first()).toBeVisible()
        await page.screenshot({
          path: resolve(outDir, target.filename),
          fullPage: true,
        })
      }
    })
  }
}
