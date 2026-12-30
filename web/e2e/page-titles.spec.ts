import { expect, test } from '@playwright/test'
import { CAMPAIGN_CURRENT_ID, E2E_LOCALES, PRODUCT_SANIA_ID, gotoWithLocale } from './helpers'
import { copy, type CopyKey } from './i18n'

// Direct-load spot routes (one static, one campaign, one product, plus Pasar); the
// client-navigation test below walks the rest of the static routes.
const DIRECT_TITLE_SPOTS: ReadonlyArray<{
  path: string
  key: CopyKey
  vars?: Record<string, string>
}> = [
  { path: '/?fixture=one', key: 'pageTitles.home' },
  { path: '/pasar?fixture=one', key: 'pageTitles.pasar' },
  { path: '/pasar/info', key: 'pageTitles.pasarInfo' },
  {
    path: `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=one`,
    key: 'pageTitles.withName',
    vars: { name: 'Katalog Mingguan Superindo' },
  },
  {
    path: `/products/${PRODUCT_SANIA_ID}?fixture=one`,
    key: 'pageTitles.withName',
    vars: { name: 'Minyak Goreng Pouch' },
  },
]

test.describe('human page titles (#1134)', () => {
  for (const locale of E2E_LOCALES) {
    test(`direct loads set localized human titles without raw ids (${locale})`, async ({
      page,
    }) => {
      for (const spot of DIRECT_TITLE_SPOTS) {
        await gotoWithLocale(page, spot.path, locale)
        await expect(page, spot.path).toHaveTitle(copy(locale, spot.key, spot.vars))
        expect(await page.title(), spot.path).not.toBe(copy(locale, 'common.appName'))
        expect(await page.title(), spot.path).not.toContain(PRODUCT_SANIA_ID)
        expect(await page.title(), spot.path).not.toContain(CAMPAIGN_CURRENT_ID)
      }
    })
  }

  test('client navigation updates document.title across static, campaign and product routes', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/promos?fixture=one', 'id')
    await expect(page).toHaveTitle(copy('id', 'pageTitles.promos'))

    const nav = page.getByRole('navigation', { name: copy('id', 'nav.mobileNavLabel') })

    await nav.getByRole('link', { name: copy('id', 'nav.tabs.catalog') }).click()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.campaigns'))

    const campaignLink = page.locator('main a[href^="/campaigns/"]').first()
    await expect(campaignLink).toBeVisible()
    await campaignLink.click()
    await expect(page).toHaveURL(new RegExp(`/campaigns/${CAMPAIGN_CURRENT_ID}`))
    await expect(page).toHaveTitle(
      copy('id', 'pageTitles.withName', { name: 'Katalog Mingguan Superindo' })
    )
    expect(await page.title()).not.toContain(CAMPAIGN_CURRENT_ID)

    await nav.getByRole('link', { name: copy('id', 'nav.tabs.profile') }).click()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.profile'))

    await nav.getByRole('link', { name: copy('id', 'nav.tabs.shop') }).click()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.shopping'))

    await nav.getByRole('link', { name: copy('id', 'nav.tabs.promos') }).click()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.promos'))

    await nav.getByRole('link', { name: copy('id', 'nav.tabs.home') }).click()
    await expect(page).toHaveTitle(copy('id', 'pageTitles.home'))

    const productLink = page.locator('main a[href^="/products/"]').first()
    await expect(productLink).toBeVisible()
    await productLink.click()
    await expect(page).toHaveURL(new RegExp(`/products/${PRODUCT_SANIA_ID}`))
    await expect(page).toHaveTitle(
      copy('id', 'pageTitles.withName', { name: 'Minyak Goreng Pouch' })
    )
    expect(await page.title()).not.toContain(PRODUCT_SANIA_ID)
  })
})
