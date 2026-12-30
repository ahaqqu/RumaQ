import { expect, test, type Page } from '@playwright/test'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from '../src/fixtures'
import { gotoWithLocale } from './helpers'
import { copy } from './i18n'

const base = getCatalogFixture('one')
const sourceOffer = base.productDetail.currentOffers[0]!
const productId = sourceOffer.product.id
const campaignId = sourceOffer.campaignId
const campaignRevisionId = sourceOffer.campaignRevisionId
const PAGE5_SHA = 'b34c57d5b3999a9e37bfbc6b9f9be50175c2a53286ba38f96defebdcf0e55916'
const PAGE5_BBOX: [number, number, number, number] = [0.008, 0.298, 0.212, 0.427]
const PAGE_IMAGE = base.campaignDetail.pages[0]!.url

const pages = Array.from({ length: 17 }, (_, idx) => {
  const pageNo = idx + 1
  return {
    pageId: `01930000-0000-7000-8000-0000000091${String(pageNo).padStart(2, '0')}`,
    pageNo,
    sha256Hex: pageNo === 5 ? PAGE5_SHA : String(pageNo).padStart(64, '0'),
    url: PAGE_IMAGE,
    mimeType: 'image/svg+xml',
    sourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
    attribution: 'Superindo Indonesia',
  }
})

const page5Offer = {
  ...sourceOffer,
  evidence: [
    {
      ...sourceOffer.evidence[0],
      sha256Hex: PAGE5_SHA,
      bbox: PAGE5_BBOX,
      pageNo: 5,
    },
  ],
}

const campaignDetail = {
  status: 'current',
  campaign: {
    ...base.campaignDetail.campaign,
    pageCount: 17,
    verifiedOfferCount: 253,
  },
  pages,
  // Production-shaped: the first detail offer page does not include the
  // page-5 offer; it comes from the per-page offers endpoint (#1119).
  offers: [],
  pageInfo: { hasMore: true, nextCursor: 'cursor-page-2', limit: 20 },
  meta: base.campaignDetail.meta,
}

function productDetailFor(offer: typeof sourceOffer): NonNullable<typeof base.productDetail> {
  return {
    ...base.productDetail,
    status: 'current',
    product: offer.product,
    currentOffers: [offer],
    lastKnownValidUntilInclusive: offer.validUntilInclusive,
  }
}

async function mockProofApi(
  page: Page,
  productOffer: typeof sourceOffer,
  offerOnPage5: typeof sourceOffer | null = page5Offer
) {
  await page.route('**/api/v1/meta*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(base.meta),
    })
  })
  await page.route('**/api/v1/products/*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(productDetailFor(productOffer)),
    })
  })
  await page.route(
    new RegExp(`/api/v1/campaigns/${campaignId}/pages/\\d+/offers(?:\\?.*)?$`),
    async (route) => {
      const match = new URL(route.request().url()).pathname.match(/\/pages\/(\d+)\/offers$/)
      const pageNo = Number(match?.[1] ?? '1')
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          campaignId,
          campaignRevisionId,
          pageId: pages[pageNo - 1]!.pageId,
          pageNo,
          offers: pageNo === 5 && offerOnPage5 ? [offerOnPage5] : [],
          meta: campaignDetail.meta,
        }),
      })
    }
  )
  await page.route(new RegExp(`/api/v1/campaigns/${campaignId}(?:\\?.*)?$`), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(campaignDetail),
    })
  })
}

test.describe('Product proof link uses the evidence page (#1119)', () => {
  test('links and opens brochure page 5 with the matching hotspot and product panel in id', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockProofApi(page, page5Offer)
    await gotoWithLocale(page, `/products/${productId}?regionId=${FIXTURE_REGION_JKT_ID}`, 'id')

    const brochureLink = page
      .locator('main')
      .getByRole('link', { name: copy('id', 'product.viewBrochureEvidence', { page: 5 }) })
    await expect(brochureLink).toBeVisible()
    const href = new URL((await brochureLink.getAttribute('href')) ?? '', 'http://localhost')
    expect(href.pathname).toBe(`/campaigns/${campaignId}`)
    expect(href.searchParams.get('view')).toBe('brochure')
    expect(href.searchParams.get('page')).toBe('5')
    expect(href.searchParams.get('bbox')).toBe('0.008,0.298,0.212,0.427')

    await brochureLink.click()
    await expect(page).toHaveURL(new RegExp(`/campaigns/${campaignId}\\?`))
    const landed = new URL(page.url())
    expect(landed.searchParams.get('view')).toBe('brochure')
    expect(landed.searchParams.get('page')).toBe('5')
    expect(landed.searchParams.get('bbox')).toBe('0.008,0.298,0.212,0.427')
    await expect(
      page.getByRole('heading', {
        name: copy('id', 'campaigns.brochureHeading', { page: 5, pages: 17 }),
      })
    ).toBeVisible()
    await expect(page.getByTestId('brochure-hotspot-0.008,0.298,0.212,0.427')).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    const panel = page.getByTestId('brochure-selected-product-panel')
    await expect(panel).toContainText('Minyak Goreng Pouch')
    await expect(panel).toContainText('Rp 34.900')
    await expect(
      page.getByRole('heading', {
        name: copy('id', 'campaigns.brochureHeading', { page: 1, pages: 17 }),
      })
    ).toHaveCount(0)
    await expect(page.getByTestId('brochure-tile-highlight')).toHaveCount(0)
  })

  test('uses the English page label and href', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockProofApi(page, page5Offer)
    await gotoWithLocale(page, `/products/${productId}?regionId=${FIXTURE_REGION_JKT_ID}`, 'en')

    const brochureLink = page
      .locator('main')
      .getByRole('link', { name: copy('en', 'product.viewBrochureEvidence', { page: 5 }) })
    await expect(brochureLink).toBeVisible()
    const href = new URL((await brochureLink.getAttribute('href')) ?? '', 'http://localhost')
    expect(href.searchParams.get('page')).toBe('5')
    expect(href.searchParams.get('bbox')).toBe('0.008,0.298,0.212,0.427')

    await brochureLink.click()
    await expect(
      page.getByRole('heading', {
        name: copy('en', 'campaigns.brochureHeading', { page: 5, pages: 17 }),
      })
    ).toBeVisible()
    await expect(page.getByTestId('brochure-selected-product-panel')).toContainText(
      'Minyak Goreng Pouch'
    )
  })

  test('falls back to page 1 when the evidence has no page metadata', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const legacyOffer = {
      ...sourceOffer,
      evidence: [{ ...sourceOffer.evidence[0], bbox: null, pageNo: null }],
    }
    await mockProofApi(page, legacyOffer, null)
    await gotoWithLocale(page, `/products/${productId}?regionId=${FIXTURE_REGION_JKT_ID}`, 'id')

    const brochureLink = page
      .locator('main')
      .getByRole('link', { name: copy('id', 'product.viewBrochureEvidence', { page: 1 }) })
    await expect(brochureLink).toBeVisible()
    const href = new URL((await brochureLink.getAttribute('href')) ?? '', 'http://localhost')
    expect(href.searchParams.get('page')).toBe('1')
    expect(href.searchParams.get('bbox')).toBeNull()

    await brochureLink.click()
    await expect(
      page.getByRole('heading', {
        name: copy('id', 'campaigns.brochureHeading', { page: 1, pages: 17 }),
      })
    ).toBeVisible()
    await expect(page.getByTestId('brochure-selected-product-panel')).toHaveCount(0)
  })
})
