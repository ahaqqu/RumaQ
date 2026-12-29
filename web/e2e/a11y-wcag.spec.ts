import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import {
  CAMPAIGN_CURRENT_ID,
  GUEST_STORE_KEY,
  PRODUCT_SANIA_ID,
  gotoWithLocale,
  seedSignedInHint,
  type E2ELocale,
} from './helpers'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']

const ROUTE_CASES: Array<{ name: string; path: string }> = [
  { name: 'home', path: '/?fixture=partial-total' },
  { name: 'home-empty', path: '/?fixture=empty' },
  { name: 'home-missing-image', path: '/?fixture=missing-image' },
  { name: 'home-offline', path: '/?fixture=offline' },
  { name: 'home-error', path: '/?fixture=error' },
  { name: 'promos', path: '/promos?fixture=partial-total' },
  { name: 'promos-empty', path: '/promos?fixture=empty' },
  { name: 'promos-no-result', path: '/promos?fixture=partial-total&q=zzzzqqq' },
  { name: 'promos-offline', path: '/promos?fixture=offline' },
  { name: 'promos-error', path: '/promos?fixture=error' },
  { name: 'campaigns', path: '/campaigns?fixture=partial-total' },
  { name: 'campaign-items', path: `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=partial-total` },
  {
    name: 'campaign-brochure',
    path: `/campaigns/${CAMPAIGN_CURRENT_ID}?view=brochure&fixture=partial-total`,
  },
  { name: 'product-detail', path: `/products/${PRODUCT_SANIA_ID}?fixture=partial-total` },
  { name: 'watchlist', path: '/watchlist?fixture=partial-total' },
  { name: 'shopping', path: '/shopping?fixture=partial-total' },
  { name: 'shopping-empty', path: '/shopping?fixture=empty' },
  { name: 'profile', path: '/profile?fixture=partial-total' },
  { name: 'household-auth', path: '/household' },
  { name: 'not-found', path: '/no-such-route' },
  { name: 'admin-review', path: '/admin/review?fixture=missing-cost' },
  { name: 'privacy', path: '/privacy' },
  { name: 'credits', path: '/credits' },
]

async function expectZeroCriticalOrSerious(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const severe = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious'
  )
  expect(
    severe,
    `Expected 0 critical/serious axe violations on ${label}, found:\n${JSON.stringify(severe, null, 2)}`
  ).toEqual([])
}

const A11Y_1129_RULES = [
  'label-content-name-mismatch',
  'aria-allowed-attr',
  'aria-required-attr',
  'aria-required-children',
  'aria-required-parent',
  'aria-valid-attr-value',
]

async function expectNoRuleViolations(page: Page, ruleIds: string[], label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withRules(ruleIds).analyze()
  expect(
    results.violations,
    `Expected 0 ${ruleIds.join('/')} axe violations on ${label}, found:\n${JSON.stringify(results.violations, null, 2)}`
  ).toEqual([])
}

const GUEST_ITEM_WITH_UNCHECKED = {
  schemaVersion: 1,
  locale: 'id',
  retailerRegionId: null,
  watchlistItems: [],
  shoppingList: {
    updatedAt: '2026-12-01T00:00:00.000Z',
    items: [
      {
        localId: 'a11y-seed-1',
        kind: 'custom',
        customLabel: 'Gula',
        quantity: 1,
        unitLabel: null,
        checked: false,
        note: null,
        addedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
  },
}

for (const locale of ['id', 'en'] as const satisfies readonly E2ELocale[]) {
  test.describe(`#1129 accessibility regression checks (${locale})`, () => {
    test(`labels, landmarks, tabs and qty group stay accessible (${locale})`, async ({ page }) => {
      // 1. Home: the global search sits in a labelled search landmark and
      // every element is inside a landmark (axe region).
      await gotoWithLocale(page, '/?fixture=partial-total', locale)
      await expect(
        page.getByRole('search', { name: locale === 'id' ? 'Pencarian' : 'Search' })
      ).toBeVisible()
      const homeViolations = await new AxeBuilder({ page }).withRules(['region']).analyze()
      expect(homeViolations.violations, `Expected 0 region violations on Home [${locale}]`).toEqual(
        []
      )

      // 2. Promos: every EspressoSelect trigger's accessible name includes its
      // visible selected label (WCAG 2.5.3).
      await gotoWithLocale(page, '/promos?fixture=partial-total', locale)
      const triggers = await page
        .locator('.a1-slab button[aria-haspopup="listbox"]')
        .evaluateAll((els) =>
          els.map((el) => ({
            name: el.getAttribute('aria-label') ?? '',
            text: (el.textContent ?? '').trim(),
          }))
        )
      expect(triggers.length).toBeGreaterThan(0)
      for (const trigger of triggers) {
        expect(trigger.text.length).toBeGreaterThan(0)
        expect(trigger.name, `accessible name for "${trigger.text}" [${locale}]`).toContain(
          trigger.text
        )
      }
      await expect(
        page.getByRole('button', { name: locale === 'id' ? /^Urutkan: / : /^Sort by: / })
      ).toBeVisible()
      await expectNoRuleViolations(
        page,
        ['label-content-name-mismatch'],
        `promos filters [${locale}]`
      )

      // 3. Campaign tabs: complete tabs pattern (roving tabindex, tabpanels
      // named by their tabs, valid ARIA references).
      await gotoWithLocale(page, `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=paged`, locale)
      const tabStates = await page
        .getByRole('tablist')
        .getByRole('tab')
        .evaluateAll((els) =>
          els.map((el) => ({
            id: el.id,
            controls: el.getAttribute('aria-controls'),
            selected: el.getAttribute('aria-selected'),
            tabIndex: el.getAttribute('tabindex'),
          }))
        )
      expect(tabStates).toHaveLength(3)
      expect(tabStates.filter((tab) => tab.selected === 'true')).toHaveLength(1)
      expect(tabStates.filter((tab) => tab.tabIndex === '0')).toHaveLength(1)
      for (const tab of tabStates) {
        expect(tab.controls, `aria-controls for ${tab.id}`).toBeTruthy()
        expect(tab.tabIndex).toBe(tab.selected === 'true' ? '0' : '-1')
        const panel = page.locator(`[id="${tab.controls}"]`)
        await expect(panel).toHaveAttribute('role', 'tabpanel')
        await expect(panel).toHaveAttribute('aria-labelledby', tab.id)
        if (tab.selected === 'true') {
          await expect(panel).toBeVisible()
        } else {
          await expect(panel).toBeHidden()
        }
      }
      await expectNoRuleViolations(page, A11Y_1129_RULES, `campaign tabs [${locale}]`)

      // 4. Shopping with an unchecked item: the nav link name includes the
      // visible count, the badge is not announced twice, and the quantity group
      // is an exposed role=group.
      await page.addInitScript(
        ({ key, seed }) => {
          window.localStorage.setItem(key, JSON.stringify(seed))
        },
        { key: GUEST_STORE_KEY, seed: { ...GUEST_ITEM_WITH_UNCHECKED, locale } }
      )
      await gotoWithLocale(page, '/shopping?fixture=partial-total', locale)
      const nav = page.getByRole('navigation', {
        name: locale === 'id' ? 'Navigasi bawah' : 'Bottom navigation',
      })
      const shopLink = nav.getByRole('link', {
        name: locale === 'id' ? 'Belanja, 1 belum selesai' : 'Shop, 1 unchecked',
        exact: true,
      })
      await expect(shopLink).toBeVisible()
      await expect(shopLink.locator('.a1-badge')).toHaveAttribute('aria-hidden', 'true')
      await expect(
        page.getByRole('group', { name: locale === 'id' ? 'Jumlah 1' : 'Quantity 1' })
      ).toBeVisible()
      await expectZeroCriticalOrSerious(page, `shopping with unchecked badge [${locale}]`)
      await expectNoRuleViolations(page, A11Y_1129_RULES, `shopping with badge [${locale}]`)
    })
  })
}

// #1135 was filed when the mobile tab bar showed the dynamic
// "Produk hal. 1/17 (14)" / "Brosur asli (17 hal.)" labels and the panel h2
// repeated the same text. #1199/#1129 replaced the tab labels with short
// static copy and kept the informative panel heading as the only visible
// page/count indicator, so hiding the h2 on mobile would regress both the
// heading and the pager context. Guard that resolved layout at 360/390/1440.
const CAMPAIGN_PANEL_CASES = [
  {
    view: 'items',
    tab: { id: 'Produk', en: 'Products' },
    heading: { id: 'Produk halaman 1/2 (1)', en: 'Products page 1/2 (1)' },
  },
  {
    view: 'all',
    tab: { id: 'Semua', en: 'All' },
    heading: { id: 'Semua produk (2)', en: 'All products (2)' },
  },
  {
    view: 'brochure',
    tab: { id: 'Brosur', en: 'Brochure' },
    heading: { id: 'Brosur asli halaman 1/2', en: 'Original brochure page 1/2' },
  },
] as const

for (const locale of ['id', 'en'] as const satisfies readonly E2ELocale[]) {
  test.describe(`#1135 campaign panel heading regression (${locale})`, () => {
    for (const width of [360, 390, 1440] as const) {
      test(`static tab labels and informative visible panel headings at ${width}px (${locale})`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: width >= 1440 ? 900 : 844 })
        const expectedTabs =
          locale === 'id' ? ['Semua', 'Produk', 'Brosur'] : ['All', 'Products', 'Brochure']

        for (const panelCase of CAMPAIGN_PANEL_CASES) {
          await gotoWithLocale(
            page,
            `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=paged&view=${panelCase.view}`,
            locale
          )
          const tabLabel = panelCase.tab[locale]
          const headingText = panelCase.heading[locale]

          // 1. The tab bar carries only the short static labels: no
          // page/count text leaked into the tab names.
          const tabTexts = (await page.getByRole('tablist').getByRole('tab').allTextContents()).map(
            (text) => text.trim()
          )
          expect(tabTexts, `tab labels [${locale} @ ${width}px]`).toEqual(expectedTabs)
          for (const text of tabTexts) {
            expect(text, `dynamic page/count in tab label "${text}" [${locale}]`).not.toMatch(
              /\d|halaman|hal\.|page/i
            )
          }

          // 2. APG tabs semantics stay intact: the active tab selects and
          // names its visible tabpanel via aria-labelledby (#1129).
          const activeTab = page.getByRole('tab', { name: tabLabel })
          await expect(activeTab).toHaveAttribute('aria-selected', 'true')
          const activeTabId = await activeTab.getAttribute('id')
          expect(activeTabId, `active tab id [${locale} @ ${width}px]`).toBeTruthy()
          const panel = page.getByRole('tabpanel', { name: tabLabel })
          await expect(panel).toBeVisible()
          await expect(panel).toHaveAttribute('aria-labelledby', activeTabId ?? '')

          // 3. The panel heading stays visible + accessible at every width
          // and carries the informative page/count (mobile included).
          const heading = panel.getByRole('heading', { level: 2, name: headingText, exact: true })
          await expect(heading).toBeVisible()
          await expect(heading).not.toHaveClass(/\bsr-only\b/)
          await expect(heading).not.toHaveClass(/\bhidden\b/)
          const headingBox = await heading.boundingBox()
          expect(
            headingBox?.height ?? 0,
            `heading height [${locale} @ ${width}px]`
          ).toBeGreaterThan(10)
          await expect(panel.getByRole('heading', { level: 2 })).toHaveCount(1)
          expect((await heading.textContent())?.trim()).toBe(headingText)

          // 4. No duplicated tab-label text: the old bug repeated the dynamic
          // tab copy verbatim as the panel h2.
          expect(headingText).not.toBe(tabLabel)
          await expect(
            page.getByRole('heading', { level: 2, name: tabLabel, exact: true })
          ).toHaveCount(0)

          const overflow = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }))
          expect(
            overflow.scrollWidth,
            `Horizontal overflow on campaign ${panelCase.view} at ${width}px (${locale})`
          ).toBeLessThanOrEqual(overflow.innerWidth)

          await expectZeroCriticalOrSerious(
            page,
            `campaign ${panelCase.view} panel heading at ${width}px [${locale}]`
          )
        }
      })
    }
  })
}

for (const locale of ['id', 'en'] as const satisfies readonly E2ELocale[]) {
  test.describe(`WCAG 2.2 AA axe-core audit (${locale})`, () => {
    for (const routeCase of ROUTE_CASES) {
      test(`${routeCase.name} (${locale}) has 0 critical/serious violations`, async ({ page }) => {
        await gotoWithLocale(page, routeCase.path, locale)
        await expect(page.locator('h1').first()).toBeVisible()
        await expectZeroCriticalOrSerious(page, `${routeCase.name} [${locale}]`)
      })
    }

    test(`open dialogs (${locale}) have 0 critical/serious violations`, async ({ page }) => {
      // 1. Date Picker modal on /promos
      await gotoWithLocale(page, '/promos?fixture=partial-total', locale)
      await page
        .getByRole('button', { name: locale === 'id' ? /Pilih tanggal/i : /Pick a date/i })
        .click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await expectZeroCriticalOrSerious(page, `date-picker-dialog [${locale}]`)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // 2. Brochure Zoom modal on /campaigns/:id?view=brochure
      await gotoWithLocale(
        page,
        `/campaigns/${CAMPAIGN_CURRENT_ID}?view=brochure&fixture=partial-total`,
        locale
      )
      await page
        .getByRole('button', {
          name: locale === 'id' ? /Perbesar brosur/i : /Expand brochure/i,
        })
        .click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await expectZeroCriticalOrSerious(page, `brochure-zoom-dialog [${locale}]`)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // 3. Clear Local Data modal on /profile
      await gotoWithLocale(page, '/profile?fixture=partial-total', locale)
      await page
        .getByRole('button', {
          name: locale === 'id' ? /Hapus data lokal perangkat ini/i : /Clear local device data/i,
        })
        .click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await expectZeroCriticalOrSerious(page, `clear-local-dialog [${locale}]`)
    })
  })
}

for (const locale of ['id', 'en'] as const satisfies readonly E2ELocale[]) {
  test(`Import Preview modal (${locale}) has 0 critical/serious violations`, async ({ page }) => {
    await page.route('**/account/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: '01930000-0000-7000-8000-000000009901',
          email: 'keluarga@rumaq.test',
          roles: ['user'],
        }),
      })
    })
    await page.route('**/account/import/preview', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          settings: {
            hasExistingSettings: true,
            wouldApplyLocale: locale,
            wouldApplyRegionId: null,
            invalidRetailerRegionId: null,
          },
          watchlist: {
            toAdd: [{ kind: 'keyword', keyword: 'Sania', keywordNormalized: 'sania' }],
            alreadyPresent: [],
            invalidProductIds: [],
            existingCount: 0,
            capacityRemaining: 200,
          },
          shoppingList: {
            toAdd: [
              {
                kind: 'custom',
                customLabel: 'Garam Dapur',
                quantity: 1,
                unitLabel: 'pcs',
                checked: false,
                note: null,
              },
            ],
            alreadyPresent: [],
            invalidOfferIds: [],
            invalidProductIds: [],
            serverDefaultItemCount: 3,
            guestItemCount: 1,
            hasMaterialConflict: true,
            recommendedStrategy: 'create_separate_list',
          },
        }),
      })
    })

    await page.addInitScript(
      ({ key, lang }) => {
        window.localStorage.setItem(
          key,
          JSON.stringify({
            schemaVersion: 1,
            locale: lang,
            retailerRegionId: null,
            watchlistItems: [
              {
                localId: 'w-1',
                kind: 'keyword',
                keyword: 'Sania',
                keywordNormalized: 'sania',
                addedAt: '2026-12-01T00:00:00.000Z',
              },
            ],
            shoppingList: {
              updatedAt: '2026-12-01T00:00:00.000Z',
              items: [
                {
                  localId: 's-1',
                  kind: 'custom',
                  customLabel: 'Garam Dapur',
                  quantity: 1,
                  unitLabel: 'pcs',
                  checked: false,
                  note: null,
                  addedAt: '2026-12-01T00:00:00.000Z',
                },
              ],
            },
          })
        )
      },
      { key: GUEST_STORE_KEY, lang: locale }
    )
    await seedSignedInHint(page)

    await page.goto('/privacy', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('html')).toHaveAttribute('lang', locale)

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('[aria-busy="true"]')).toHaveCount(0)
    await expect(
      dialog.getByRole('radio', {
        name: locale === 'id' ? /Buat daftar terpisah/i : /Create separate list/i,
      })
    ).toBeVisible()
    await expect(
      dialog.getByRole('button', {
        name: locale === 'id' ? /Tambahkan data perangkat ini/i : /Add this device's data/i,
      })
    ).toBeVisible()

    await expectZeroCriticalOrSerious(page, `import-preview-dialog [${locale}]`)
  })
}
