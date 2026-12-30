import { expect, test } from '@playwright/test'
import {
  CAMPAIGN_CURRENT_ID,
  E2E_LOCALES,
  PRODUCT_SANIA_ID,
  gotoWithLocale,
  type E2ELocale,
} from './helpers'
import { copy } from './i18n'

const DIRECT_TITLE_CASES: Record<E2ELocale, ReadonlyArray<{ path: string; title: string }>> = {
  id: [
    { path: '/?fixture=one', title: 'RumaQ — Promo Terverifikasi' },
    {
      path: `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=one`,
      title: 'Katalog Mingguan Superindo — RumaQ',
    },
    {
      path: `/products/${PRODUCT_SANIA_ID}?fixture=one`,
      title: 'Minyak Goreng Pouch — RumaQ',
    },
  ],
  en: [
    { path: '/?fixture=one', title: 'RumaQ — Verified Promos' },
    {
      path: `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=one`,
      title: 'Katalog Mingguan Superindo — RumaQ',
    },
    {
      path: `/products/${PRODUCT_SANIA_ID}?fixture=one`,
      title: 'Minyak Goreng Pouch — RumaQ',
    },
  ],
}

test.describe('human page titles (#1134)', () => {
  for (const locale of E2E_LOCALES) {
    test(`direct loads set localized human titles without raw ids (${locale})`, async ({
      page,
    }) => {
      for (const routeCase of DIRECT_TITLE_CASES[locale]) {
        await gotoWithLocale(page, routeCase.path, locale)
        await expect(page, routeCase.path).toHaveTitle(routeCase.title)
        expect(await page.title(), routeCase.path).not.toBe('RumaQ')
        expect(await page.title(), routeCase.path).not.toContain(PRODUCT_SANIA_ID)
        expect(await page.title(), routeCase.path).not.toContain(CAMPAIGN_CURRENT_ID)
      }
    })
  }

  test('client navigation updates document.title across static, campaign and product routes', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/promos?fixture=one', 'id')
    await expect(page).toHaveTitle(copy('id', 'pageTitles.promos'))

    const nav = page.getByRole('navigation', { name: copy('id', 'nav.mobileNavLabel') })

    await nav.getByRole('link', { name: copy('id', 'campaigns.tabBrochureNav') }).click()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.campaigns'))

    const campaignLink = page.locator('main a[href^="/campaigns/"]').first()
    await expect(campaignLink).toBeVisible()
    await campaignLink.click()
    await expect(page).toHaveURL(new RegExp(`/campaigns/${CAMPAIGN_CURRENT_ID}`))
    await expect(page).toHaveTitle(
      copy('id', 'campaigns.hotspotAriaSingle', {
        name: 'Katalog Mingguan Superindo',
        price: 'RumaQ',
      })
    )
    expect(await page.title()).not.toContain(CAMPAIGN_CURRENT_ID)

    await nav.getByRole('link', { name: copy('id', 'nav.tabs.profile') }).click()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.profile'))

    await nav.getByRole('link', { name: copy('id', 'nav.shopping') }).click()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.shopping'))

    await nav.getByRole('link', { name: copy('id', 'nav.promos') }).click()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.promos'))

    await nav.getByRole('link', { name: copy('id', 'nav.tabs.home') }).click()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.home'))

    const productLink = page.locator('main a[href^="/products/"]').first()
    await expect(productLink).toBeVisible()
    await productLink.click()
    await expect(page).toHaveURL(new RegExp(`/products/${PRODUCT_SANIA_ID}`))
    await expect(page).toHaveTitle(
      copy('id', 'campaigns.hotspotAriaSingle', { name: 'Minyak Goreng Pouch', price: 'RumaQ' })
    )
    expect(await page.title()).not.toContain(PRODUCT_SANIA_ID)
  })
})
