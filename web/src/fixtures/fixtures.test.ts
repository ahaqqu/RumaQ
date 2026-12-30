import { describe, expect, it } from 'vite-plus/test'
import { buildHome, makeOffer } from './catalog-fixture-data'
import {
  FIXTURE_KEYS,
  FIXTURE_REGION_JKT_ID,
  FIXTURE_REGION_SBY_ID,
  getAdminFixture,
  getCatalogFixture,
} from './index'

describe('20-state fixture registry', () => {
  it('defines all 20 canonical fixture keys without duplicates', () => {
    expect(FIXTURE_KEYS.length).toBe(20)
    expect(new Set(FIXTURE_KEYS).size).toBe(20)
  })

  it('satisfies truth invariants across every fixture state', () => {
    for (const key of FIXTURE_KEYS) {
      const catalog = getCatalogFixture(key)
      expect(catalog.meta.retailers.length).toBeGreaterThan(0)
      expect(catalog.campaigns.meta.asOf).toBeTruthy()
    }

    const empty = getCatalogFixture('empty')
    expect(empty.homeByRegion[FIXTURE_REGION_JKT_ID]?.scope.verifiedOfferCount).toBe(0)
    expect(empty.homeByRegion[FIXTURE_REGION_JKT_ID]?.scope.lastCheckedAt).toBeNull()
    expect(empty.campaigns.items).toHaveLength(0)

    const one = getCatalogFixture('one')
    expect(one.meta.enabledPublicStoreCount).toBe(1)
    expect(one.offersByRegion[FIXTURE_REGION_JKT_ID]?.items).toHaveLength(1)

    const long = getCatalogFixture('long')
    expect(long.shoppingItems.length).toBeGreaterThanOrEqual(12)

    const missingImg = getCatalogFixture('missing-image')
    expect(missingImg.offersByRegion[FIXTURE_REGION_JKT_ID]?.items[0]?.evidence[0]?.url).toBeNull()
    expect(missingImg.campaignDetail.campaign.coverEvidence).toBeNull()

    // Owner refinement 2026-12-27: a packshot-less offer whose brochure tile is
    // the product-page hero and proof image.
    const tileProof = getCatalogFixture('tile-proof')
    expect(tileProof.productDetail.product.image).toBeNull()
    expect(tileProof.productDetail.currentOffers[0]?.evidence.some((e) => e.tileUrl)).toBe(true)

    const nullCat = getCatalogFixture('null-category')
    expect(nullCat.offersByRegion[FIXTURE_REGION_JKT_ID]?.items[0]?.product.categorySlug).toBeNull()

    const noRef = getCatalogFixture('no-reference')
    expect(noRef.offersByRegion[FIXTURE_REGION_JKT_ID]?.items[0]?.referenceAmount).toBeNull()
    expect(noRef.offersByRegion[FIXTURE_REGION_JKT_ID]?.items[0]?.referenceBasis).toBeNull()

    const member = getCatalogFixture('member')
    const memberOffers = member.offersByRegion[FIXTURE_REGION_JKT_ID]?.items ?? []
    expect(memberOffers.some((o) => o.prices.length === 2)).toBe(true)
    expect(memberOffers.some((o) => o.memberRequired)).toBe(true)

    const multiBuy = getCatalogFixture('multi-buy')
    expect(multiBuy.offersByRegion[FIXTURE_REGION_JKT_ID]?.items[0]?.multiBuyQuantity).toBe(2)
    expect(multiBuy.offersByRegion[FIXTURE_REGION_JKT_ID]?.items[0]?.multiBuyTotal).toBe(true)

    const qtyCap = getCatalogFixture('quantity-cap')
    expect(qtyCap.offersByRegion[FIXTURE_REGION_JKT_ID]?.items[0]?.quantityLimit).toBe(2)
    expect(qtyCap.shoppingItems[0]?.quantity).toBe(4)

    const pwp = getCatalogFixture('pwp')
    expect(pwp.offersByRegion[FIXTURE_REGION_JKT_ID]?.items[0]?.pwpMinSpendIdr).toBe(120000)
    expect(pwp.shoppingItems[0]?.pwpMinSpendIdr).toBe(120000)
    expect(pwp.shoppingItems[0]?.quantityLimit).toBe(14)

    const upcoming = getCatalogFixture('upcoming')
    expect(upcoming.campaignDetail.status).toBe('upcoming')
    expect(upcoming.offersByRegion[FIXTURE_REGION_JKT_ID]?.items).toHaveLength(0)

    const expired = getCatalogFixture('expired')
    expect(expired.campaignDetail.status).toBe('ended')
    expect(expired.productDetail.status).toBe('expired')

    const stale = getCatalogFixture('stale')
    expect(stale.isStale).toBe(true)
    expect(stale.shoppingItems[0]?.status).toBe('stale')

    const twoRegion = getCatalogFixture('two-region')
    expect(twoRegion.homeByRegion[FIXTURE_REGION_JKT_ID]?.endingSoon[0]?.regionIds).toContain(
      FIXTURE_REGION_JKT_ID
    )
    expect(twoRegion.homeByRegion[FIXTURE_REGION_SBY_ID]?.endingSoon[0]?.regionIds).toContain(
      FIXTURE_REGION_SBY_ID
    )

    // Two-page brochure with bbox evidence on each page for the #1247
    // pager/tab clearing and page-scoped highlight flows.
    const paged = getCatalogFixture('paged')
    expect(paged.campaignDetail.pages).toHaveLength(2)
    expect(paged.campaignDetail.pages.map((page) => page.pageNo)).toEqual([1, 2])
    expect(paged.campaignDetail.offers).toHaveLength(2)
    expect(paged.campaignDetail.offers[0]?.evidence[0]?.bbox).toEqual([0.08, 0.25, 0.92, 0.57])
    expect(paged.campaignDetail.offers[1]?.evidence[0]?.bbox).toEqual([0.1, 0.2, 0.5, 0.6])
    expect(paged.campaignDetail.offers[0]?.evidence[0]?.pageNo).toBe(1)
    expect(paged.campaignDetail.offers[1]?.evidence[0]?.pageNo).toBe(2)
    expect(paged.productDetail.product.id).toBe('01930000-0000-7000-8000-000000002090')
    expect(paged.campaignDetail.campaign.campaignId).toBe('01930000-0000-7000-8000-000000000401')

    const missingCost = getAdminFixture('missing-cost')
    expect(missingCost.publicationPreview.providerCostIdr).toBeNull()
    expect(missingCost.publicationPreview.acceptedOffers).toBe(0)
  })
})

describe('Home fixture contract', () => {
  it('topDiscount is capped at the top 6 offers by discount', () => {
    const offers = Array.from({ length: 8 }, (_, index) =>
      makeOffer({
        offerId: `01930000-0000-7000-8000-0000000091${String(index).padStart(2, '0')}`,
        productId: `01930000-0000-7000-8000-0000000092${String(index).padStart(2, '0')}`,
        product: {
          id: `01930000-0000-7000-8000-0000000092${String(index).padStart(2, '0')}`,
          name: `Fixture Offer ${index + 1}`,
          brand: 'Fixture Brand',
          sizeLabel: '100 g',
          packLabel: null,
          variant: null,
          categorySlug: 'deterjen',
          image: null,
        },
        prices: [{ basis: 'shelf', amount: String(10000 - index * 500) }],
        referenceAmount: '10000',
      })
    )
    const home = buildHome(offers, [])
    expect(home.topDiscount).toHaveLength(6)
    expect(home.topDiscount[0]?.offerId).toBe(offers[7]?.offerId)
  })
})
