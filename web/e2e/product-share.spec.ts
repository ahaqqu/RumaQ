import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { readUndersizedTouchTargets } from './a1-helpers'
import {
  CAMPAIGN_CURRENT_ID,
  E2E_LOCALES,
  PRODUCT_MEMBER_ONLY_ID,
  PRODUCT_SANIA_ID,
  gotoWithLocale,
  type E2ELocale,
} from './helpers'
import {
  buildCampaignSharePayload,
  buildProductSharePayload,
  buildShareUrl,
  buildWhatsAppShareUrl,
  type SharePayload,
} from '../src/features/share/share-payload'
import { copy } from './i18n'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']

// One viewport: the sheet layout is identical at 360/390 and the overflow +
// touch-target audits still run at 390 (owner trim 2026-12-30).
const VIEWPORTS = [{ label: '390', width: 390, height: 844 }] as const

/**
 * Expected payloads come from the real builders (unit-tested in
 * `share-payload.test.ts`), so this spec only pins the wiring — button →
 * navigator.share / sheet href / clipboard — and the fixture facts, never
 * the formatting or copy.
 */
function expectedProductShare(origin: string, locale: E2ELocale): SharePayload {
  return buildProductSharePayload({
    product: { brand: 'Sania', name: 'Minyak Goreng Pouch' },
    priceAmount: 34900,
    priceBasis: 'shelf',
    storeName: 'Superindo',
    validUntilInclusive: '2026-12-04',
    locale,
    url: buildShareUrl({ origin, pathname: `/products/${PRODUCT_SANIA_ID}`, locale }),
  })
}

function expectedMemberProductShare(origin: string, locale: E2ELocale): SharePayload {
  return buildProductSharePayload({
    product: { brand: 'Kraft', name: 'Keju Cheddar Olahan' },
    priceAmount: 29900,
    priceBasis: 'member',
    storeName: 'Superindo',
    validUntilInclusive: '2026-12-04',
    locale,
    url: buildShareUrl({ origin, pathname: `/products/${PRODUCT_MEMBER_ONLY_ID}`, locale }),
  })
}

function expectedCampaignShare(origin: string, locale: E2ELocale): SharePayload {
  return buildCampaignSharePayload({
    title: 'Katalog Mingguan Superindo',
    storeName: 'Superindo',
    validFrom: '2026-11-28',
    validUntilInclusive: '2026-12-04',
    offerCount: 4,
    locale,
    url: buildShareUrl({ origin, pathname: `/campaigns/${CAMPAIGN_CURRENT_ID}`, locale }),
  })
}

const copyFor = (locale: E2ELocale) => ({
  sheetTitle: copy(locale, 'share.sheetTitle'),
  urlLabel: copy(locale, 'share.urlLabel'),
  productButton: copy(locale, 'share.buttonProduct'),
  campaignButton: copy(locale, 'share.buttonCampaign'),
})

async function expectNoCriticalOrSerious(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const severe = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious'
  )
  expect(
    severe,
    `Expected 0 critical/serious axe violations on ${label}, found:\n${JSON.stringify(severe, null, 2)}`
  ).toEqual([])
}

async function expectNoOverflow(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(overflow.scrollWidth, `Horizontal overflow on ${label}`).toBeLessThanOrEqual(
    overflow.innerWidth
  )
}

async function expectNoUndersizedTargets(page: Page, label: string): Promise<void> {
  expect(await readUndersizedTouchTargets(page), `Undersized targets on ${label}`).toEqual([])
}

interface PagerCoverage {
  testId: string
  inViewport: boolean
  topTag: string
  topTestId: string
  topIsPager: boolean
  topInsideOverlay: boolean
  dialogInsideHero: boolean
  overlayInBody: boolean
}

async function readPagerCoverage(page: Page): Promise<PagerCoverage[]> {
  return page.evaluate(() => {
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
    const overlay = dialog?.parentElement ?? null
    if (!dialog || !overlay) {
      throw new Error('Share sheet dialog is not open')
    }
    const hero = document.querySelector<HTMLElement>('.a1-hero')
    const buttons = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="campaign-items-pager-prev"], [data-testid="campaign-items-pager-next"]'
      )
    )
    return buttons.map((button) => {
      const rect = button.getBoundingClientRect()
      const x = rect.left + rect.width / 2
      const y = rect.top + rect.height / 2
      const inViewport = x >= 0 && x < window.innerWidth && y >= 0 && y < window.innerHeight
      const top = inViewport ? document.elementFromPoint(x, y) : null
      return {
        testId: button.dataset.testid ?? '',
        inViewport,
        topTag: top?.tagName ?? '',
        topTestId: top instanceof HTMLElement ? (top.dataset.testid ?? '') : '',
        topIsPager: top ? button.contains(top) : false,
        topInsideOverlay: top ? overlay.contains(top) : false,
        dialogInsideHero: hero ? hero.contains(dialog) : false,
        overlayInBody: overlay.parentElement === document.body,
      }
    })
  })
}

async function expectCampaignPagerCoveredBySheet(page: Page): Promise<void> {
  const coverage = await readPagerCoverage(page)
  expect(coverage.length, 'campaign pager controls missing behind share sheet').toBeGreaterThan(0)
  expect(
    coverage.some((entry) => entry.inViewport),
    'expected a campaign pager control inside the viewport behind the open share sheet'
  ).toBe(true)
  for (const entry of coverage) {
    expect(
      entry.dialogInsideHero,
      'share sheet dialog is still inside the .a1-hero stacking context'
    ).toBe(false)
    expect(entry.overlayInBody, 'share sheet overlay is not a direct child of document.body').toBe(
      true
    )
    if (!entry.inViewport) {
      continue
    }
    expect(
      entry.topIsPager,
      `${entry.testId} paints above the open share sheet (top hit: ${entry.topTag} ${entry.topTestId})`
    ).toBe(false)
    expect(
      entry.topInsideOverlay,
      `${entry.testId} center hit ${entry.topTag} ${entry.topTestId} is outside the sheet overlay`
    ).toBe(true)
  }
}

async function expectShareSheet(
  page: Page,
  locale: E2ELocale,
  expected: SharePayload,
  beforeClose?: () => Promise<void>
): Promise<void> {
  const labels = copyFor(locale)
  const dialog = page.getByRole('dialog', { name: labels.sheetTitle })
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveClass(/a1-panel/)

  const waLink = dialog.getByTestId('share-whatsapp-link')
  await expect(waLink).toBeVisible()
  // Exact href equality against the real builder: encoding, text and URL.
  expect(await waLink.getAttribute('href')).toBe(buildWhatsAppShareUrl(expected))

  const urlInput = dialog.getByLabel(labels.urlLabel)
  await expect(urlInput).toHaveValue(expected.url)
  await expect(urlInput).toHaveAttribute('readonly', '')

  const copyButton = dialog.getByTestId('share-copy-link')
  await expect(copyButton).toBeVisible()
  await expect(dialog.getByRole('status')).toHaveText('')

  await copyButton.click()
  await expect(dialog.getByRole('status')).not.toHaveText('')
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected.url)

  await expectNoOverflow(page, `${labels.sheetTitle} dialog (${locale})`)
  await expectNoUndersizedTargets(page, `${labels.sheetTitle} dialog (${locale})`)
  await expectNoCriticalOrSerious(page, `${labels.sheetTitle} dialog (${locale})`)

  if (beforeClose) {
    await beforeClose()
  }

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
}

async function stubNativeShare(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const calls: unknown[] = []
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: (data: unknown) => {
        calls.push(data)
        ;(window as unknown as { __shareCalls: unknown[] }).__shareCalls = calls
        return Promise.resolve()
      },
    })
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: () => true,
    })
  })
}

async function removeNativeShare(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: undefined,
    })
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: undefined,
    })
  })
}

test.describe('Share via native Web Share API (#1139)', () => {
  test('product detail passes the brand-first payload to navigator.share without a sheet', async ({
    page,
  }) => {
    await stubNativeShare(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, `/products/${PRODUCT_SANIA_ID}?fixture=partial-total`, 'id')

    const button = page.getByRole('button', {
      name: copy('id', 'share.buttonProduct'),
      exact: true,
    })
    await expect(button).toBeVisible()
    await button.click()

    const expected = expectedProductShare(new URL(page.url()).origin, 'id')
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { __shareCalls?: unknown[] }).__shareCalls ?? [])
      )
      .toEqual([expected])
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expectNoOverflow(page, 'product detail 390 id')
    await expectNoUndersizedTargets(page, 'product detail 390 id')
  })

  test('campaign detail passes the localized payload and ?lang=en URL to navigator.share', async ({
    page,
  }) => {
    await stubNativeShare(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=partial-total`, 'en')

    const button = page.getByRole('button', {
      name: copy('en', 'share.buttonCampaign'),
      exact: true,
    })
    await expect(button).toBeVisible()
    await button.click()

    const expected = expectedCampaignShare(new URL(page.url()).origin, 'en')
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { __shareCalls?: unknown[] }).__shareCalls ?? [])
      )
      .toEqual([expected])
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })

  for (const locale of E2E_LOCALES) {
    test(`member-only product price is qualified as a member price (${locale})`, async ({
      page,
    }) => {
      await stubNativeShare(page)
      await page.setViewportSize({ width: 390, height: 844 })
      await gotoWithLocale(page, `/products/${PRODUCT_MEMBER_ONLY_ID}?fixture=member`, locale)

      const button = page.getByRole('button', {
        name: copyFor(locale).productButton,
        exact: true,
      })
      await expect(button).toBeVisible()
      await button.click()

      const expected = expectedMemberProductShare(new URL(page.url()).origin, locale)
      await expect
        .poll(() =>
          page.evaluate(
            () => (window as unknown as { __shareCalls?: unknown[] }).__shareCalls ?? []
          )
        )
        .toEqual([expected])
      await expect(page.getByRole('dialog')).toHaveCount(0)
    })
  }
})

test.describe('Share fallback sheet at 360/390 in id/en (#1139)', () => {
  for (const vp of VIEWPORTS) {
    for (const locale of E2E_LOCALES) {
      test(`product detail share button, fallback sheet, wa.me link and copy at ${vp.label}px (${locale})`, async ({
        page,
        context,
      }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write'])
        await removeNativeShare(page)
        await page.setViewportSize({ width: vp.width, height: vp.height })
        await gotoWithLocale(page, `/products/${PRODUCT_SANIA_ID}?fixture=partial-total`, locale)

        const labels = copyFor(locale)
        const button = page.getByRole('button', { name: labels.productButton, exact: true })
        await expect(button).toBeVisible()
        await expect(button).toHaveClass(/a1-secondary-cta/)
        const box = await button.boundingBox()
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(44)
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
        await expectNoOverflow(page, `product detail ${vp.label}px ${locale}`)
        await expectNoUndersizedTargets(page, `product detail ${vp.label}px ${locale}`)

        const expected = expectedProductShare(new URL(page.url()).origin, locale)
        await button.click()
        await expectShareSheet(page, locale, expected)
        await expect(button).toBeVisible()
      })

      test(`campaign detail share button in the header, fallback sheet, wa.me link and copy at ${vp.label}px (${locale})`, async ({
        page,
        context,
      }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write'])
        await removeNativeShare(page)
        await page.setViewportSize({ width: vp.width, height: vp.height })
        await gotoWithLocale(
          page,
          `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=partial-total`,
          locale
        )

        const labels = copyFor(locale)
        const header = page.locator('main h1').first().locator('xpath=ancestor::header[1]')
        const button = header.getByRole('button', { name: labels.campaignButton, exact: true })
        await expect(button).toBeVisible()
        await expect(button).toHaveClass(/a1-secondary-cta/)
        const box = await button.boundingBox()
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(44)
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
        await expectNoOverflow(page, `campaign detail ${vp.label}px ${locale}`)
        await expectNoUndersizedTargets(page, `campaign detail ${vp.label}px ${locale}`)

        const expected = expectedCampaignShare(new URL(page.url()).origin, locale)
        await button.click()
        await expectShareSheet(page, locale, expected, () =>
          expectCampaignPagerCoveredBySheet(page)
        )
        await expect(button).toBeVisible()
      })
    }
  }
})
