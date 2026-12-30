import { expect, test } from '@playwright/test'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from '../src/fixtures'
import { formatWibDate, formatWibDateTime } from '../src/lib/truth-formatters'
import {
  CAMPAIGN_CURRENT_ID,
  CAMPAIGN_ENDED_ID,
  CAMPAIGN_UPCOMING_ID,
  E2E_LOCALES,
  REGION_SBY_ID,
  gotoWithLocale,
} from './helpers'
import { copy } from './i18n'

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

test.describe('Deterministic fixtures truth & edge-state verification (20-key registry)', () => {
  test('1. empty: shows zero-offer empty state and zero demo offers', async ({ page }) => {
    await gotoWithLocale(page, '/?fixture=empty', 'id')
    await expect(page.getByText(copy('id', 'states.empty.title'))).toBeVisible()
    await expect(page.getByText(copy('id', 'truth.neverChecked')).first()).toBeVisible()
    await expect(page.getByRole('button', { name: copy('id', 'truth.addToShopping') })).toHaveCount(
      0
    )
  })

  test('2. one: shows 1 verified offer and its single store label', async ({ page }) => {
    await gotoWithLocale(page, '/?fixture=one', 'id')
    // The hero h1 is the full phrase (#996), not the bare number.
    await expect(page.getByTestId('home-hero-count')).toHaveText(
      `1 ${copy('id', 'home.heroCountUnit')}`
    )
    await expect(page.getByText('Superindo').first()).toBeVisible()
    await expect(
      page.getByText(copy('id', 'truth.cheapestMultiStore', { storeCount: 1 }))
    ).toHaveCount(0)
  })

  test('3. long: wraps long brand and product text without horizontal overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/promos?fixture=long', 'id')
    await expect(page.getByText('Rinso Molto Anti Noda').first()).toBeVisible()
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }))
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)
  })

  test('4. missing-image: renders graceful fallback and official source link', async ({ page }) => {
    await gotoWithLocale(
      page,
      `/campaigns/${CAMPAIGN_CURRENT_ID}?view=brochure&fixture=missing-image`,
      'id'
    )
    const sourceLink = page
      .getByRole('link', { name: copy('id', 'common.openOfficialSource') })
      .first()
    await expect(sourceLink).toBeVisible()
    await expect(sourceLink).toHaveAttribute('rel', /noopener/)
  })

  test('5. null-category: includes uncategorized item without rendering literal "null"', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/promos?fixture=null-category', 'id')
    await expect(page.getByText('Tisu Wajah Lembut').first()).toBeVisible()
    const mainText = await page.locator('main#main-content').innerText()
    expect(mainText).not.toMatch(/\bnull\b/)
  })

  test('6. no-reference: omits strikethrough and discount percentage', async ({ page }) => {
    await gotoWithLocale(page, '/promos?fixture=no-reference', 'id')
    await expect(page.getByText('Topi Koki').first()).toBeVisible()
    await expect(page.locator('main#main-content s')).toHaveCount(0)
    await expect(page.locator('main#main-content del')).toHaveCount(0)
    const mainText = await page.locator('main#main-content').innerText()
    expect(mainText).not.toMatch(/-\d+%/)
  })

  test('7. member: renders the member price for the active price preference', async ({ page }) => {
    await gotoWithLocale(page, '/promos?fixture=member', 'id')
    await expect(page.getByText('Ultra Milk').first()).toBeVisible()
    await expect(
      page.getByText(copy('id', 'home.memberTag'), { exact: true }).first()
    ).toBeVisible()
    await expect(page.getByText(copy('id', 'truth.regularPrice'))).toHaveCount(0)
    await expect(page.getByText(copy('id', 'truth.memberOnly'))).toHaveCount(0)
  })

  test('8. multi-buy: displays bundle quantity and derived unit pricing', async ({ page }) => {
    await gotoWithLocale(page, '/promos?fixture=multi-buy', 'id')
    await expect(page.getByText('Indomie').first()).toBeVisible()
    await expect(page.getByText(copy('id', 'home.multiBuyChip', { qty: 2 })).first()).toBeVisible()
  })

  test('9. quantity-cap: enforces promo quantity cap and overflow notice in /shopping', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/shopping?fixture=quantity-cap', 'id')
    await expect(
      page.getByText(copy('id', 'truth.quantityOverflowShort'), { exact: true })
    ).toBeVisible()
    await expect(
      page.getByRole('button', {
        name: copy('id', 'truth.quantityOverflow', {
          quantity: 4,
          limit: 2,
          over: 2,
          unit: 'barang',
        }),
      })
    ).toBeVisible()
    // The proactive Maks info chip never renders alongside overflow.
    await expect(page.getByText(copy('id', 'truth.maxBuyChip', { limit: 2 }))).toHaveCount(0)
    await expect(page.getByText(/Maks\. 2 pcs\/transaksi/)).toHaveCount(0)
    await expect(page.getByText(/\bpcs\b/)).toHaveCount(0)
  })

  test('9b. pwp: shows the PWP chip and minimum-spend warning, then unlocks at the minimum', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/shopping?fixture=pwp', 'id')
    await expect(page.getByText('PWP', { exact: true })).toBeVisible()
    await expect(page.getByText('Maks 14 barang')).toHaveCount(0)
    await expect(page.getByText('Min belanja Rp 120.000 belum tercapai')).toBeVisible()
    await page
      .getByRole('button', {
        name: 'Tambah jumlah Head & Shoulders Shampoo Anti Dandruff Pump 680 ml',
      })
      .click()
    await expect(page.getByText('Min belanja Rp 120.000 belum tercapai')).toHaveCount(0)
    await expect(page.getByText('PWP', { exact: true })).toBeVisible()
    await expect(page.getByText(/Rp 189\.800/).first()).toBeVisible()
  })

  test('multi-buy shortfall/remainder keep bundle copy separate from quantity-limit overflow in id and en (#1167)', async ({
    page,
  }) => {
    const productName = 'Indomie Mi Instan Goreng Special 5×85 g'
    for (const locale of E2E_LOCALES) {
      await gotoWithLocale(page, '/shopping?fixture=multi-buy', locale)
      await page
        .getByRole('button', { name: copy(locale, 'shopping.verifiedSubtotalLabel') })
        .click()
      const decrease = page.getByRole('button', {
        name: `${copy(locale, 'shopping.decreaseQty')} ${productName}`,
      })
      const increase = page.getByRole('button', {
        name: `${copy(locale, 'shopping.increaseQty')} ${productName}`,
      })
      const bundleLabel = copy(locale, 'truth.multiBuyShortfallShort', { qty: 2 })
      const summaryLine = (label: string) =>
        page.getByText(new RegExp(`Indomie Mi Instan Goreng Special.*: .*${escapeRegex(label)}`))
      const unit = locale === 'id' ? 'barang' : 'pcs'
      const bundleDetailShortfall = copy(locale, 'truth.multiBuyShortfallDetailNone', {
        quantity: 1,
        qty: 2,
        over: 1,
        unit,
      })
      const bundleDetailRemainder = copy(locale, 'truth.multiBuyShortfallDetailPartial', {
        quantity: 3,
        qty: 2,
        pricedQuantity: 2,
        over: 1,
        unit,
      })
      const limitLabel = copy(locale, 'truth.quantityOverflowShort')
      const limitDetail = copy(locale, 'truth.quantityOverflow', {
        quantity: 4,
        limit: 2,
        over: 2,
        unit,
      })

      // 1 of a Buy 2 bundle: shortfall label in the row + summary, never a limit warning.
      await decrease.click()
      // Row-scoped: the expanded summary repeats the same label after the product name.
      await expect(page.locator('li').getByText(bundleLabel)).toBeVisible()
      await expect(summaryLine(bundleLabel)).toBeVisible()
      await expect(page.getByRole('button', { name: bundleDetailShortfall })).toHaveCount(2)
      await expect(page.getByRole('button', { name: limitDetail })).toHaveCount(0)

      // 3 of a Buy 2 bundle: one bundle priced, the remainder uses the same bundle label.
      await increase.click()
      await increase.click()
      await expect(page.locator('li').getByText(bundleLabel)).toBeVisible()
      await expect(summaryLine(bundleLabel)).toBeVisible()
      await expect(page.getByRole('button', { name: bundleDetailRemainder })).toHaveCount(2)
      await expect(page.getByRole('button', { name: limitDetail })).toHaveCount(0)

      // Quantity-limit overflow keeps the limit label only.
      await gotoWithLocale(page, '/shopping?fixture=quantity-cap', locale)
      await expect(page.getByText(limitLabel, { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: limitDetail })).toBeVisible()
      await expect(page.getByRole('button', { name: bundleDetailRemainder })).toHaveCount(0)
    }
  })

  test('10. upcoming: shows upcoming banner on campaign detail', async ({ page }) => {
    const upcoming = getCatalogFixture('upcoming').campaignDetail.campaign
    await gotoWithLocale(page, `/campaigns/${CAMPAIGN_UPCOMING_ID}?fixture=upcoming`, 'id')
    await expect(
      page.getByText(
        copy('id', 'states.upcoming.banner', {
          date: formatWibDate(upcoming.validFrom ?? '', 'id'),
        })
      )
    ).toBeVisible()
  })

  test('11. expired: retains ended shopping item marked for recheck and excludes from subtotal', async ({
    page,
  }) => {
    const expired = getCatalogFixture('expired').campaignDetail.campaign
    await gotoWithLocale(page, `/campaigns/${CAMPAIGN_ENDED_ID}?fixture=expired`, 'id')
    await expect(
      page.getByText(
        copy('id', 'states.expired.banner', {
          date: formatWibDate(expired.validUntilInclusive ?? expired.validUntil ?? '', 'id'),
        })
      )
    ).toBeVisible()

    await gotoWithLocale(page, '/shopping?fixture=expired', 'id')
    await expect(
      page.getByText(copy('id', 'states.expired.shoppingBadge'), { exact: true })
    ).toBeVisible()
    await expect(page.getByText(copy('id', 'common.priceUnavailable')).first()).toBeVisible()
  })

  test('12. stale: warns that data is stale and needs recheck', async ({ page }) => {
    const staleCheckedAt =
      getCatalogFixture('stale').homeByRegion[FIXTURE_REGION_JKT_ID].scope.lastCheckedAt
    await gotoWithLocale(page, '/?fixture=stale', 'id')
    await expect(
      page.getByText(
        copy('id', 'states.stale.banner', {
          checkedAt: formatWibDateTime(staleCheckedAt ?? '', 'id'),
        })
      )
    ).toBeVisible()
    await gotoWithLocale(page, '/shopping?fixture=stale', 'id')
    await expect(page.getByText(copy('id', 'states.stale.badge')).first()).toBeVisible()
  })

  test('13. two-region: scopes to Surabaya-Jawa Timur through the region URL state', async ({
    page,
  }) => {
    await gotoWithLocale(page, `/promos?fixture=two-region&region=${REGION_SBY_ID}`, 'id')
    // The Surabaya offer is in scope; the Jakarta-only Sania offer is not.
    await expect(page.getByText('Kapal Api').first()).toBeVisible()
    await expect(page.getByText('Sania')).toHaveCount(0)
  })

  test('14. partial-total: reports verified subtotal plus unpriced item count', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/shopping?fixture=partial-total', 'id')
    await page.getByRole('button', { name: copy('id', 'shopping.verifiedSubtotalLabel') }).click()
    await expect(
      page.getByText(copy('id', 'shopping.partialTotalNote_other', { count: 2 }))
    ).toBeVisible()
  })

  test('15. offline: shows honest offline notice', async ({ page }) => {
    await gotoWithLocale(page, '/?fixture=offline', 'id')
    await expect(page.getByText(copy('id', 'states.offline.title')).first()).toBeVisible()
  })

  test('16. error: distinguishes 5xx server error and 429 rate-limit error', async ({ page }) => {
    await gotoWithLocale(page, '/?fixture=error', 'id')
    await expect(page.getByText(copy('id', 'states.error5xx.title')).first()).toBeVisible()

    await gotoWithLocale(page, '/?fixture=error-429', 'id')
    await expect(page.getByText(copy('id', 'states.error429.title')).first()).toBeVisible()
    await expect(
      page.getByText(copy('id', 'states.error429.retryIn', { seconds: 30 }))
    ).toBeVisible()
  })

  test('17. missing-cost: renders Cost unknown and dash never Rp0/NaN/Infinity', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/admin/review?fixture=missing-cost', 'id')
    await page.getByRole('tab', { name: copy('id', 'admin.tabPublication') }).click()
    await expect(page.getByTestId('admin-provider-cost')).toHaveText(
      copy('id', 'admin.costUnknown')
    )
    await expect(page.getByTestId('admin-cost-per-offer')).toHaveText(
      copy('id', 'admin.costPerOfferUnavailable')
    )
    const panelText = await page
      .locator('section[aria-labelledby="admin-publication-summary-heading"]')
      .innerText()
    expect(panelText).not.toMatch(/Rp\s*0\b|\$0\.00|NaN|Infinity/)
  })

  test('18. paged: two-page brochure keeps a page-1 evidence bbox scoped to page 1', async ({
    page,
  }) => {
    const bbox = '0.08,0.25,0.92,0.57'
    await gotoWithLocale(
      page,
      `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=paged&view=brochure&page=1&bbox=${bbox}`,
      'id'
    )
    await expect(
      page.getByRole('heading', {
        name: copy('id', 'campaigns.brochureHeading', { page: 1, pages: 2 }),
      })
    ).toBeVisible()
    await expect(page.getByTestId('brochure-selected-product-panel')).toContainText(
      'Minyak Goreng Pouch'
    )

    await gotoWithLocale(
      page,
      `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=paged&view=brochure&page=2&bbox=${bbox}`,
      'id'
    )
    await expect(
      page.getByRole('heading', {
        name: copy('id', 'campaigns.brochureHeading', { page: 2, pages: 2 }),
      })
    ).toBeVisible()
    await expect(page.getByTestId('brochure-tile-highlight')).toHaveCount(0)
    await expect(page.getByTestId('brochure-selected-product-panel')).toHaveCount(0)
  })
})
