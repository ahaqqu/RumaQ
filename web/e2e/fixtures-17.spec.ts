import { expect, test } from '@playwright/test'
import {
  CAMPAIGN_CURRENT_ID,
  CAMPAIGN_ENDED_ID,
  CAMPAIGN_UPCOMING_ID,
  REGION_SBY_ID,
  gotoWithLocale,
} from './helpers'

test.describe('Deterministic fixtures truth & edge-state verification (20-key registry)', () => {
  test('1. empty: shows zero-offer empty state and zero demo offers', async ({ page }) => {
    await gotoWithLocale(page, '/?fixture=empty', 'id')
    await expect(page.getByText('Belum ada promo terverifikasi saat ini')).toBeVisible()
    await expect(page.getByText('Belum ada pemeriksaan selesai').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Tambah ke Belanja' })).toHaveCount(0)
  })

  test('2. one: shows 1 verified offer and its single store label', async ({ page }) => {
    await gotoWithLocale(page, '/?fixture=one', 'id')
    // The hero h1 is the full phrase (#996), not the bare number.
    await expect(page.getByTestId('home-hero-count')).toHaveText('1 promo')
    await expect(page.getByText('Superindo').first()).toBeVisible()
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

  test('7. member: renders the member price for the active price preference', async ({ page }) => {
    await gotoWithLocale(page, '/promos?fixture=member', 'id')
    await expect(page.getByText('Ultra Milk').first()).toBeVisible()
    await expect(page.getByText('Member', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('Harga umum')).toHaveCount(0)
    await expect(page.getByText('Khusus member')).toHaveCount(0)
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
    await expect(page.getByText('Jumlah melebihi maksimal', { exact: true })).toBeVisible()
    await expect(
      page.getByRole('button', {
        name: 'Anda beli 4 pcs yang melebihi promo maksimal 2 pcs. Perkiraan total hanya memasukkan harga 2 pcs yang promo. Harga 2 pcs lainnya tidak diketahui dan tidak termasuk dalam total.',
      })
    ).toBeVisible()
    // The proactive Maksimal info chip never renders alongside overflow.
    await expect(page.getByText('Maksimal 2 barang')).toHaveCount(0)
    await expect(page.getByText('Maks. 2 pcs/transaksi')).toHaveCount(0)
  })

  test('9b. pwp: shows the PWP chip and minimum-spend warning, then unlocks at the minimum', async ({
    page,
  }) => {
    await gotoWithLocale(page, '/shopping?fixture=pwp', 'id')
    await expect(page.getByText('PWP', { exact: true })).toBeVisible()
    await expect(page.getByText('Maksimal 14 barang')).toHaveCount(0)
    await expect(page.getByText('Min. belanja Rp 120.000 belum tercapai')).toBeVisible()
    await page
      .getByRole('button', {
        name: 'Tambah jumlah Head & Shoulders Shampoo Anti Dandruff Pump 680 ml',
      })
      .click()
    await expect(page.getByText('Min. belanja Rp 120.000 belum tercapai')).toHaveCount(0)
    await expect(page.getByText('PWP', { exact: true })).toBeVisible()
    await expect(page.getByText(/Rp 189\.800/).first()).toBeVisible()
  })

  test('multi-buy shortfall/remainder keep bundle copy separate from quantity-limit overflow in id and en (#1167)', async ({
    page,
  }) => {
    for (const locale of ['id', 'en'] as const) {
      await gotoWithLocale(page, '/shopping?fixture=multi-buy', locale)
      await page
        .getByRole('button', {
          name: locale === 'id' ? /Perkiraan total terverifikasi/ : /Verified estimated subtotal/,
        })
        .click()
      const decrease = page.getByRole('button', {
        name: locale === 'id' ? /Kurangi jumlah Indomie/i : /Decrease quantity Indomie/i,
      })
      const increase = page.getByRole('button', {
        name: locale === 'id' ? /Tambah jumlah Indomie/i : /Increase quantity Indomie/i,
      })
      const bundleLabel =
        locale === 'id' ? 'Jumlah tidak sesuai beli 2' : "Quantity doesn't match Buy 2"
      const summaryLine = (label: string) =>
        page.getByText(new RegExp(`Indomie Mi Instan Goreng Special.*: ${label}`))
      const bundleDetailShortfall =
        locale === 'id'
          ? 'Anda beli 1 pcs untuk promo beli 2 pcs. Perkiraan total tidak memasukkan harga 1 pcs ini karena harga di luar paket atau total paket belum diketahui.'
          : "You're buying 1 pcs for the buy-2 promo. The estimated total does not include these 1 pcs because the price outside the bundle or the bundle total is unknown."
      const bundleDetailRemainder =
        locale === 'id'
          ? 'Anda beli 3 pcs untuk promo beli 2 pcs. Perkiraan total hanya memasukkan harga 2 pcs yang promo. Harga 1 pcs lainnya di luar paket tidak diketahui dan tidak termasuk dalam total.'
          : "You're buying 3 pcs for the buy-2 promo. The estimated total only includes the promo price for 2 pcs. The price of the other 1 pcs outside the bundle is unknown and not included in the total."
      const limitLabel = locale === 'id' ? 'Jumlah melebihi maksimal' : 'Quantity exceeds the max'
      const limitDetail =
        locale === 'id'
          ? 'Anda beli 4 pcs yang melebihi promo maksimal 2 pcs. Perkiraan total hanya memasukkan harga 2 pcs yang promo. Harga 2 pcs lainnya tidak diketahui dan tidak termasuk dalam total.'
          : "You're buying 4 pcs, which exceeds the promo max of 2 pcs. The estimated total only includes the promo price for 2 pcs. The price of the other 2 pcs is unknown and not included in the total."

      // 1 of a Buy 2 bundle: shortfall label in the row + summary, never a limit warning.
      await decrease.click()
      await expect(page.getByText(bundleLabel, { exact: true })).toBeVisible()
      await expect(summaryLine(bundleLabel)).toBeVisible()
      await expect(page.getByRole('button', { name: bundleDetailShortfall })).toHaveCount(2)
      await expect(page.getByRole('button', { name: limitDetail })).toHaveCount(0)

      // 3 of a Buy 2 bundle: one bundle priced, the remainder uses the same bundle label.
      await increase.click()
      await increase.click()
      await expect(page.getByText(bundleLabel, { exact: true })).toBeVisible()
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
    await gotoWithLocale(page, `/campaigns/${CAMPAIGN_UPCOMING_ID}?fixture=upcoming`, 'id')
    await expect(page.getByText(/Kampanye ini akan berlaku mulai/i)).toBeVisible()
  })

  test('11. expired: retains ended shopping item marked for recheck and excludes from subtotal', async ({
    page,
  }) => {
    await gotoWithLocale(page, `/campaigns/${CAMPAIGN_ENDED_ID}?fixture=expired`, 'id')
    await expect(page.getByText(/Promo ini berakhir pada/i)).toBeVisible()

    await gotoWithLocale(page, '/shopping?fixture=expired', 'id')
    await expect(page.getByText('Promo berakhir', { exact: true })).toBeVisible()
    await expect(page.getByText('Harga tidak tersedia').first()).toBeVisible()
  })

  test('12. stale: warns that data is stale and needs recheck', async ({ page }) => {
    await gotoWithLocale(page, '/?fixture=stale', 'id')
    await expect(page.getByText(/Data tidak lagi mutakhir/i)).toBeVisible()
    await gotoWithLocale(page, '/shopping?fixture=stale', 'id')
    await expect(page.getByText(/Perlu dicek ulang/i).first()).toBeVisible()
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
    await page.getByRole('button', { name: /Perkiraan total terverifikasi/ }).click()
    await expect(page.getByText(/\+ 2 barang tanpa harga terverifikasi/i)).toBeVisible()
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

  test('18. paged: two-page brochure keeps a page-1 evidence bbox scoped to page 1', async ({
    page,
  }) => {
    const bbox = '0.08,0.25,0.92,0.57'
    await gotoWithLocale(
      page,
      `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=paged&view=brochure&page=1&bbox=${bbox}`,
      'id'
    )
    await expect(page.getByRole('heading', { name: 'Brosur asli halaman 1/2' })).toBeVisible()
    await expect(page.getByTestId('brochure-selected-product-panel')).toContainText(
      'Minyak Goreng Pouch'
    )

    await gotoWithLocale(
      page,
      `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=paged&view=brochure&page=2&bbox=${bbox}`,
      'id'
    )
    await expect(page.getByRole('heading', { name: 'Brosur asli halaman 2/2' })).toBeVisible()
    await expect(page.getByTestId('brochure-tile-highlight')).toHaveCount(0)
    await expect(page.getByTestId('brochure-selected-product-panel')).toHaveCount(0)
  })
})
