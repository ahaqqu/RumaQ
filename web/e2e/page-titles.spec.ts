import { expect, test } from '@playwright/test'
import { CAMPAIGN_CURRENT_ID, PRODUCT_SANIA_ID, gotoWithLocale, type E2ELocale } from './helpers'

const DIRECT_TITLE_CASES: Record<E2ELocale, ReadonlyArray<{ path: string; title: string }>> = {
  id: [
    { path: '/?fixture=one', title: 'RumaQ — Promo Terverifikasi' },
    { path: '/promos?fixture=one', title: 'Cari & Filter Promo — RumaQ' },
    { path: '/campaigns?fixture=one', title: 'Katalog & Kampanye — RumaQ' },
    { path: '/watchlist?fixture=one', title: 'Favorit & Pantauan — RumaQ' },
    { path: '/shopping?fixture=one', title: 'Daftar Belanja — RumaQ' },
    { path: '/profile?fixture=one', title: 'Profil — RumaQ' },
    { path: '/privacy', title: 'Kebijakan Privasi — RumaQ' },
    { path: '/credits', title: 'Kredit & Atribusi — RumaQ' },
    {
      path: `/products/${PRODUCT_SANIA_ID}?fixture=one`,
      title: 'Minyak Goreng Pouch — RumaQ',
    },
    {
      path: `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=one`,
      title: 'Katalog Mingguan Superindo — RumaQ',
    },
  ],
  en: [
    { path: '/?fixture=one', title: 'RumaQ — Verified Promos' },
    { path: '/promos?fixture=one', title: 'Search & Filter Promos — RumaQ' },
    { path: '/campaigns?fixture=one', title: 'Catalog & Campaigns — RumaQ' },
    { path: '/watchlist?fixture=one', title: 'Favorites & Watchlist — RumaQ' },
    { path: '/shopping?fixture=one', title: 'Shopping List — RumaQ' },
    { path: '/profile?fixture=one', title: 'Profile — RumaQ' },
    { path: '/privacy', title: 'Privacy & Data Transparency — RumaQ' },
    { path: '/credits', title: 'Credits & Attribution — RumaQ' },
    {
      path: `/products/${PRODUCT_SANIA_ID}?fixture=one`,
      title: 'Minyak Goreng Pouch — RumaQ',
    },
    {
      path: `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=one`,
      title: 'Katalog Mingguan Superindo — RumaQ',
    },
  ],
}

test.describe('human page titles (#1134)', () => {
  for (const locale of ['id', 'en'] as const) {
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
    await expect(page).toHaveTitle('Cari & Filter Promo — RumaQ')

    const nav = page.getByRole('navigation', { name: 'Navigasi bawah' })

    await nav.getByRole('link', { name: 'Brosur' }).click()
    await expect(page).toHaveTitle('Katalog & Kampanye — RumaQ')

    const campaignLink = page.locator('main a[href^="/campaigns/"]').first()
    await expect(campaignLink).toBeVisible()
    await campaignLink.click()
    await expect(page).toHaveURL(new RegExp(`/campaigns/${CAMPAIGN_CURRENT_ID}`))
    await expect(page).toHaveTitle('Katalog Mingguan Superindo — RumaQ')
    expect(await page.title()).not.toContain(CAMPAIGN_CURRENT_ID)

    await nav.getByRole('link', { name: 'Profil' }).click()
    await expect(page).toHaveTitle('Profil — RumaQ')

    await nav.getByRole('link', { name: 'Belanja' }).click()
    await expect(page).toHaveTitle('Daftar Belanja — RumaQ')

    await nav.getByRole('link', { name: 'Promo' }).click()
    await expect(page).toHaveTitle('Cari & Filter Promo — RumaQ')

    await nav.getByRole('link', { name: 'Beranda' }).click()
    await expect(page).toHaveTitle('RumaQ — Promo Terverifikasi')

    const productLink = page.locator('main a[href^="/products/"]').first()
    await expect(productLink).toBeVisible()
    await productLink.click()
    await expect(page).toHaveURL(new RegExp(`/products/${PRODUCT_SANIA_ID}`))
    await expect(page).toHaveTitle('Minyak Goreng Pouch — RumaQ')
    expect(await page.title()).not.toContain(PRODUCT_SANIA_ID)
  })
})
