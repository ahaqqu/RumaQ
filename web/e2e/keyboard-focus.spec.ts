import { expect, test } from '@playwright/test'
import { CAMPAIGN_CURRENT_ID, gotoWithLocale } from './helpers'

test.describe('Keyboard navigation, focus visibility, dialog focus trap & brochure arrow keys', () => {
  test('Skip link jumps to #main-content and :focus-visible outline renders', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await gotoWithLocale(page, '/?fixture=partial-total', 'id')

    await page.keyboard.press('Tab')
    const skipLink = page.locator('a.skip-link')
    await expect(skipLink).toBeFocused()
    const skipBox = await skipLink.boundingBox()
    expect(skipBox?.x ?? -1).toBeGreaterThanOrEqual(0)

    await page.keyboard.press('Enter')
    const activeId = await page.evaluate(() => document.activeElement?.id ?? '')
    expect(activeId).toBe('main-content')

    await page.keyboard.press('Tab')
    const focusVisual = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null
      if (!active) return null
      const style = window.getComputedStyle(active)
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
      }
    })
    expect(focusVisual).not.toBeNull()
    expect(focusVisual?.outlineStyle).not.toBe('none')
  })

  test('ModalDialog traps Tab focus and restores focus to trigger on Escape', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await gotoWithLocale(page, '/promos?fixture=partial-total', 'id')

    const dateTrigger = page.getByRole('button', { name: /Pilih tanggal/i })
    await dateTrigger.focus()
    await expect(dateTrigger).toBeFocused()
    await page.keyboard.press('Enter')

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    for (let step = 0; step < 12; step += 1) {
      await page.keyboard.press('Tab')
      const insideDialog = await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]')
        return Boolean(dlg && document.activeElement && dlg.contains(document.activeElement))
      })
      expect(insideDialog).toBe(true)
    }

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(dateTrigger).toBeFocused()
  })

  test('BrochureViewer supports ArrowRight / ArrowLeft page stepping when focused', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })

    const pageSvg =
      'data:image/svg+xml;utf8,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 280"><rect width="200" height="280" fill="#FAF6F0"/></svg>'
      )

    await page.route('**/api/v1/meta*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          asOf: '2026-12-01',
          nextTransitionAt: '2026-12-01T17:00:00.000Z',
          enabledPublicStoreCount: 1,
          retailers: [
            {
              id: '01930000-0000-7000-8000-000000000201',
              slug: 'superindo',
              name: 'Superindo',
              regions: [
                {
                  id: '01930000-0000-7000-8000-000000000101',
                  code: 'jkt-plm',
                  name: 'Jabodetabek-Palembang',
                },
              ],
              storeSources: [
                {
                  id: '01930000-0000-7000-8000-000000000301',
                  regionId: '01930000-0000-7000-8000-000000000101',
                  storeCode: 'superindo-jkt',
                  name: 'Superindo',
                  lastCheckedAt: '2026-12-01T02:15:00.000Z',
                },
              ],
            },
          ],
        }),
      })
    })

    await page.route(`**/api/v1/campaigns/${CAMPAIGN_CURRENT_ID}*`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'current',
          campaign: {
            campaignId: CAMPAIGN_CURRENT_ID,
            campaignRevisionId: CAMPAIGN_CURRENT_ID,
            storeSourceId: '01930000-0000-7000-8000-000000000301',
            storeName: 'Superindo',
            retailerId: '01930000-0000-7000-8000-000000000201',
            retailerSlug: 'superindo',
            retailerName: 'Superindo',
            sourceCampaignRef: 'superindo-weekly-2026-w48',
            title: 'Katalog Mingguan Superindo',
            validFrom: '2026-11-28',
            validUntil: '2026-12-05',
            validUntilInclusive: '2026-12-04',
            status: 'current',
            pageCount: 2,
            verifiedOfferCount: 1,
            coverEvidence: {
              sha256Hex: '1'.repeat(64),
              url: pageSvg,
              mimeType: 'image/svg+xml',
              sourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
              attribution: 'Superindo Indonesia',
            },
            createdAt: '2026-12-01T02:15:00.000Z',
          },
          pages: [
            {
              pageId: 'p1',
              pageNo: 1,
              sha256Hex: '1'.repeat(64),
              url: pageSvg,
              mimeType: 'image/svg+xml',
              sourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
              attribution: 'Superindo Indonesia',
            },
            {
              pageId: 'p2',
              pageNo: 2,
              sha256Hex: '2'.repeat(64),
              url: pageSvg,
              mimeType: 'image/svg+xml',
              sourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
              attribution: 'Superindo Indonesia',
            },
          ],
          offers: [],
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: '2026-12-01', nextTransitionAt: '2026-12-01T17:00:00.000Z' },
        }),
      })
    })

    await gotoWithLocale(page, `/campaigns/${CAMPAIGN_CURRENT_ID}?view=brochure`, 'id')
    const viewer = page.getByRole('region', { name: /Brosur asli/i })
    await expect(viewer).toContainText('Hal. 1 / 2')
    await viewer.focus()
    await page.keyboard.press('ArrowRight')
    await expect(viewer).toContainText('Hal. 2 / 2')
    await page.keyboard.press('ArrowLeft')
    await expect(viewer).toContainText('Hal. 1 / 2')
  })
})
