import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { readUndersizedTouchTargets } from './a1-helpers'
import { PRODUCT_SANIA_ID, gotoWithLocale } from './helpers'
import { copy } from './i18n'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']

test.describe('Pasar benchmarks, Katalog umbrella, /pasar/$slug graph, /pasar/info & Product context (#1276)', () => {
  test('Katalog bottom tab remembers Supermarket vs Pasar segment across navigation on mobile 390x844', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/campaigns?fixture=partial-total', 'id')

    const nav = page.getByRole('navigation', { name: copy('id', 'nav.mobileNavLabel') })
    await expect(nav.getByRole('link', { name: copy('id', 'nav.tabs.catalog') })).toHaveAttribute(
      'aria-current',
      'page'
    )

    const segment = page.getByRole('group', { name: copy('id', 'catalog.segmentGroupLabel') })
    await expect(
      segment.getByRole('link', { name: copy('id', 'catalog.segmentSupermarket') })
    ).toHaveAttribute('aria-current', 'page')

    // Switch to Pasar segment
    await segment.getByRole('link', { name: copy('id', 'catalog.segmentPasar') }).click()
    await expect(page).toHaveURL(/\/pasar\?fixture=partial-total/)
    await expect(page.getByTestId('pasar-hero-heading')).toBeVisible()
    await expect(
      segment.getByRole('link', { name: copy('id', 'catalog.segmentPasar') })
    ).toHaveAttribute('aria-current', 'page')

    // Navigate away to Promo and tap Katalog tab again -> restores /pasar
    await nav.getByRole('link', { name: copy('id', 'nav.tabs.promos') }).click()
    await expect(page).toHaveURL(/\/promos/)
    await expect(nav.getByRole('link', { name: copy('id', 'nav.tabs.catalog') })).toHaveAttribute(
      'href',
      /\/pasar\?fixture=partial-total/
    )
    await nav.getByRole('link', { name: copy('id', 'nav.tabs.catalog') }).click()
    await expect(page).toHaveURL(/\/pasar/)
  })

  test('renders collapsed Rata-rata pasar + Pasar induk, jargon-free expanded card, Kota Depok fallback, and passes axe + touch targets at 320px & 390px', async ({
    page,
  }) => {
    for (const width of [320, 390] as const) {
      await page.setViewportSize({ width, height: width === 320 ? 568 : 844 })
      await gotoWithLocale(page, '/pasar?fixture=partial-total', 'id')

      await expect(page.getByTestId('pasar-hero-heading')).toContainText(
        copy('id', 'pasar.heroDownUnit')
      )

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }))
      expect(overflow.scrollWidth, `overflow at ${width}px`).toBeLessThanOrEqual(
        overflow.innerWidth
      )

      const undersized = await readUndersizedTouchTargets(page)
      expect(undersized, `undersized targets at ${width}px`).toEqual([])
    }

    // Collapsed & expanded card inspection at 390x844
    const chiliCard = page.getByTestId('pasar-card-cabai-merah-keriting')
    await expect(chiliCard).toContainText('Rp 58.400')
    await expect(chiliCard).toContainText('Pasar induk Rp 47.500 / kg')
    await expect(chiliCard).toContainText(copy('id', 'pasar.status.pricey_easing'))

    const toggle = chiliCard.getByRole('button', {
      name: copy('id', 'pasar.cardDetailAria', { name: 'Cabai Merah Keriting' }),
    })
    await toggle.click()
    await expect(chiliCard).toContainText('Beli eceran: ¼ kg Rp 14.600 · ½ kg Rp 29.200')
    await expect(chiliCard).toContainText('Patokan normal: Rp 37.000–55.000/kg')
    await expect(
      chiliCard.getByRole('link', { name: copy('id', 'pasar.viewPriceChart') })
    ).toBeVisible()

    // No technical jargon on cards
    const cardText = (await chiliCard.textContent()) ?? ''
    expect(cardText).not.toMatch(/PIHPS BI|Info Pangan|\bHAP\b|\bHET\b|Perbadan/)

    // Switch area to Kota Depok -> Acuan DKI notice & chip + persisted after reload
    await page.getByTestId('pasar-area-select').selectOption('kota-depok')
    await expect(page.getByTestId('pasar-fallback-notice')).toContainText(
      copy('id', 'pasar.fallbackNotice')
    )
    await expect(page.getByText(copy('id', 'pasar.fallbackChip')).first()).toBeVisible()

    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('pasar-area-select')).toHaveValue('kota-depok')

    // Axe WCAG 2.2 AA audit on /pasar
    const axePasar = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
    const severePasar = axePasar.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    )
    expect(severePasar).toEqual([])
  })

  test('renders /pasar/$slug graph with 7/30/90d switching and /pasar/info interactive example card + structured sources', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/pasar?fixture=partial-total', 'id')

    await page
      .getByTestId('pasar-card-cabai-merah-keriting')
      .getByRole('link', {
        name: 'Cabai Merah Keriting',
      })
      .click()
    await expect(page).toHaveURL(/\/pasar\/cabai-merah-keriting/)
    await expect(page.locator('main h1')).toHaveText('Cabai Merah Keriting')

    const chart = page.getByTestId('pasar-price-chart')
    await expect(chart).toBeVisible()
    await expect(chart.locator('svg polyline')).toHaveCount(2)
    await expect(page.getByTestId('pasar-chart-readout')).toContainText('29 Des')

    await page
      .getByRole('button', { name: copy('id', 'pasar.detail.rangeDays', { days: 7 }) })
      .click()
    await expect(
      page.getByRole('button', { name: copy('id', 'pasar.detail.rangeDays', { days: 7 }) })
    ).toHaveAttribute('aria-pressed', 'true')
    await page
      .getByRole('button', { name: copy('id', 'pasar.detail.rangeDays', { days: 90 }) })
      .click()
    await expect(
      page.getByRole('button', { name: copy('id', 'pasar.detail.rangeDays', { days: 90 }) })
    ).toHaveAttribute('aria-pressed', 'true')

    const axeDetail = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
    expect(
      axeDetail.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([])

    // Navigate to /pasar/info and test interactive 5-part card + structured sources
    await page.getByRole('link', { name: copy('id', 'pasar.detail.footerInfoLink') }).click()
    await expect(page).toHaveURL(/\/pasar\/info/)
    await expect(page.locator('main h1')).toHaveText(copy('id', 'pasar.info.title'))

    const callout = page.getByTestId('pasar-info-callout')
    await expect(callout).toContainText('Harga pasar')
    await expect(callout).toContainText('PIHPS Nasional')

    await page.getByTestId('pasar-info-card-part-portions').click()
    await expect(callout).toContainText('Perkiraan beli eceran')
    await expect(callout).toContainText('Dihitung otomatis oleh RumaQ')

    await page.getByTestId('pasar-info-pill-wholesale').click()
    await expect(callout).toContainText('Harga pasar induk')

    await expect(page.getByText('1. PIHPS Nasional — Bank Indonesia')).toBeVisible()
    await expect(page.getByText('4. Perhitungan Otomatis RumaQ')).toBeVisible()

    const axeInfo = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
    expect(
      axeInfo.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([])
  })

  test('renders Banding Harga Pasar panel on /products/:id and truth states on /pasar', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, `/products/${PRODUCT_SANIA_ID}?fixture=one`, 'id')

    const panel = page.getByTestId('product-market-benchmark-panel')
    await expect(panel).toBeVisible()
    await expect(panel).toContainText(copy('id', 'pasar.productPanel.heading'))
    await expect(panel).toContainText('Rp 38.400')
    await expect(panel).toContainText('Minyak Goreng Kemasan (2 L) · Data pasar 29 Des')
    await panel.getByRole('link', { name: copy('id', 'pasar.productPanel.viewPasar') }).click()
    await expect(page).toHaveURL(/\/pasar\/minyak-kemasan/)

    // Offline & error fixtures on /pasar
    await gotoWithLocale(page, '/pasar?fixture=offline', 'id')
    await expect(
      page.getByRole('heading', { name: copy('id', 'states.offline.title') })
    ).toBeVisible()

    await gotoWithLocale(page, '/pasar?fixture=error', 'id')
    await expect(
      page.getByRole('heading', { name: copy('id', 'states.error5xx.title') })
    ).toBeVisible()
  })
})
