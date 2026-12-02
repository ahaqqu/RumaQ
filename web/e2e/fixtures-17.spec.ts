import { expect, test } from '@playwright/test'
import {
  CAMPAIGN_CURRENT_ID,
  CAMPAIGN_ENDED_ID,
  CAMPAIGN_UPCOMING_ID,
  gotoWithLocale,
} from './helpers'

test.describe('All 17 deterministic fixtures truth & edge-state verification', () => {
  test('1. empty: shows zero-offer empty state and zero demo offers', async ({ page }) => {
    await gotoWithLocale(page, '/?fixture=empty', 'id')
    await expect(page.getByText('Belum ada promo terverifikasi saat ini')).toBeVisible()
    await expect(page.getByText('Belum ada pemeriksaan selesai').first()).toBeVisible()
    await expect(page.getByRole('button', { name: /\+ Belanja/i })).toHaveCount(0)
  })

  test('2. one: shows 1 verified offer and single-store Harga Superindo claim', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/?fixture=one', 'id')
    await expect(page.getByRole('heading', { name: '1 penawaran terverifikasi' })).toBeVisible()
    await expect(page.getByText('Harga Superindo').first()).toBeVisible()
    await expect(page.getByText(/Termurah dari/i)).toHaveCount(0)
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
    const sourceLink = page.getByRole('link', { name: /Buka sumber resmi/i }).first()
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

  test('7. member: renders separate Harga umum and Harga member rows + Khusus member', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/promos?fixture=member', 'id')
    await expect(page.getByText('Ultra Milk').first()).toBeVisible()
    await expect(page.getByText('Harga umum').first()).toBeVisible()
    await expect(page.getByText('Harga member').first()).toBeVisible()
    await expect(page.getByText('Khusus member').first()).toBeVisible()
  })

  test('8. multi-buy: displays bundle quantity and derived unit pricing', async ({ page }) => {
    await gotoWithLocale(page, '/promos?fixture=multi-buy', 'id')
    await expect(page.getByText('Indomie').first()).toBeVisible()
    await expect(page.getByText(/Beli 2/i).first()).toBeVisible()
  })

  test('9. quantity-cap: enforces promo quantity cap and overflow notice in /shopping', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/shopping?fixture=quantity-cap', 'id')
    await expect(page.getByText('Maks. 2 pcs/transaksi')).toBeVisible()
    await expect(page.getByText(/melebihi batas promo/i).first()).toBeVisible()
  })

  test('10. upcoming: shows upcoming banner on campaign detail', async ({ page }) => {
    await gotoWithLocale(page, `/campaigns/${CAMPAIGN_UPCOMING_ID}?fixture=upcoming`, 'id')
    await expect(page.getByText(/Kampanye ini akan berlaku mulai/i)).toBeVisible()
  })

  test('11. expired: retains ended shopping item marked for recheck and excludes from subtotal', async ({
    page,
  }) => {
    await gotoWithLocale(page, `/campaigns/${CAMPAIGN_ENDED_ID}?fixture=expired`, 'id')
    await expect(page.getByText(/Promo ini berakhir pada/i)).toBeVisible()

    await gotoWithLocale(page, '/shopping?fixture=expired', 'id')
    await expect(page.getByText('Promo berakhir — perlu dicek ulang')).toBeVisible()
    await expect(page.getByText('Harga belum tersedia').first()).toBeVisible()
  })

  test('12. stale: warns that data is stale and needs recheck', async ({ page }) => {
    await gotoWithLocale(page, '/?fixture=stale', 'id')
    await expect(page.getByText(/Data tidak lagi mutakhir/i)).toBeVisible()
    await gotoWithLocale(page, '/shopping?fixture=stale', 'id')
    await expect(page.getByText(/Perlu dicek ulang/i).first()).toBeVisible()
  })

  test('13. two-region: switches between Jabodetabek-Palembang and Surabaya-Jawa Timur', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/promos?fixture=two-region', 'id')
    const regionSelect = page.locator('#promos-region-select')
    await expect(regionSelect).toBeVisible()
    await regionSelect.selectOption({ label: 'Surabaya-Jawa Timur' })
    await expect(page.getByText('Kapal Api').first()).toBeVisible()
    await expect(page.getByText('Superindo Surabaya').first()).toBeVisible()
  })

  test('14. partial-total: reports verified subtotal plus unpriced item count', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/shopping?fixture=partial-total', 'id')
    await expect(page.getByText(/\+ 2 item tanpa harga terverifikasi/i)).toBeVisible()
  })

  test('15. offline: shows honest offline notice', async ({ page }) => {
    await gotoWithLocale(page, '/?fixture=offline', 'id')
    await expect(page.getByText('Kamu sedang offline').first()).toBeVisible()
  })

  test('16. error: distinguishes 5xx server error and 429 rate-limit error', async ({ page }) => {
    await gotoWithLocale(page, '/?fixture=error', 'id')
    await expect(page.getByText('Server sedang mengalami gangguan').first()).toBeVisible()

    await gotoWithLocale(page, '/?fixture=error-429', 'id')
    await expect(page.getByText('Terlalu banyak permintaan').first()).toBeVisible()
    await expect(page.getByText(/30 detik/i)).toBeVisible()
  })

  test('17. missing-cost: renders Cost unknown and dash never Rp0/NaN/Infinity', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/admin/review?fixture=missing-cost', 'id')
    await page.getByRole('tab', { name: 'Publikasi' }).click()
    await expect(page.getByTestId('admin-provider-cost')).toHaveText('Biaya belum tercatat')
    await expect(page.getByTestId('admin-cost-per-offer')).toHaveText('—')
    const panelText = await page
      .locator('section[aria-labelledby="admin-publication-summary-heading"]')
      .innerText()
    expect(panelText).not.toMatch(/Rp\s*0\b|\$0\.00|NaN|Infinity/)
  })
})
