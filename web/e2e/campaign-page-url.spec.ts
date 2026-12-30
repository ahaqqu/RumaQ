import { expect, test } from '@playwright/test'
import { CAMPAIGN_CURRENT_ID } from './helpers'
import { copy } from './i18n'

const AS_OF = '2026-12-01'
const NEXT_TRANSITION_AT = '2026-12-01T17:00:00.000Z'
const META = {
  asOf: AS_OF,
  nextTransitionAt: NEXT_TRANSITION_AT,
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
}

const PAGE_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 280"><rect width="200" height="280" fill="#FAF6F0"/></svg>'
  )

function buildCampaignDetail(pageCount: number) {
  return {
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
      pageCount,
      verifiedOfferCount: 0,
      coverEvidence: {
        sha256Hex: '1'.repeat(64),
        url: PAGE_SVG,
        mimeType: 'image/svg+xml',
        sourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
        attribution: 'Superindo Indonesia',
      },
      createdAt: '2026-12-01T02:15:00.000Z',
    },
    pages: Array.from({ length: pageCount }, (_, idx) => {
      const pageNo = idx + 1
      return {
        pageId: `page-${pageNo}`,
        pageNo,
        sha256Hex: String(pageNo).repeat(64),
        url: PAGE_SVG,
        mimeType: 'image/svg+xml',
        sourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
        attribution: 'Superindo Indonesia',
      }
    }),
    offers: [],
    pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
    meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
  }
}

test.describe('Campaign page URL canonicalization (#1131)', () => {
  test('direct load with an out-of-range ?page= canonicalizes and survives back/forward', async ({
    page,
  }) => {
    const detail = buildCampaignDetail(3)
    await page.route('**/api/v1/meta*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(META),
      })
    })
    await page.route(
      new RegExp(`/api/v1/campaigns/${CAMPAIGN_CURRENT_ID}/pages/\\d+/offers(?:\\?.*)?$`),
      async (route) => {
        const match = new URL(route.request().url()).pathname.match(/\/pages\/(\d+)\/offers$/)
        const pageNo = Number(match?.[1] ?? '1')
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            campaignId: CAMPAIGN_CURRENT_ID,
            campaignRevisionId: CAMPAIGN_CURRENT_ID,
            pageId: `page-${pageNo}`,
            pageNo,
            offers: [],
            meta: { asOf: AS_OF, nextTransitionAt: NEXT_TRANSITION_AT },
          }),
        })
      }
    )
    await page.route(
      new RegExp(`/api/v1/campaigns/${CAMPAIGN_CURRENT_ID}(?:\\?.*)?$`),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(detail),
        })
      }
    )

    await page.goto('/?fixture=one', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('main#main-content')).toBeVisible()
    const startUrl = page.url()

    await page.goto(`/campaigns/${CAMPAIGN_CURRENT_ID}?page=999`, {
      waitUntil: 'domcontentloaded',
    })
    await expect(
      page.getByRole('heading', {
        name: copy('id', 'campaigns.tabItems', { page: 3, pages: 3, count: 0 }),
      })
    ).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/campaigns/${CAMPAIGN_CURRENT_ID}\\?page=3$`))
    expect(page.url()).not.toContain('page=999')

    await page.goBack({ waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(startUrl)
    await expect(page.locator('main#main-content')).toBeVisible()

    await page.goForward({ waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(new RegExp(`/campaigns/${CAMPAIGN_CURRENT_ID}\\?page=3$`))
    await expect(
      page.getByRole('heading', {
        name: copy('id', 'campaigns.tabItems', { page: 3, pages: 3, count: 0 }),
      })
    ).toBeVisible()
    expect(page.url()).not.toContain('page=999')
  })
})
