import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { readUndersizedTouchTargets } from './a1-helpers'
import {
  CAMPAIGN_CURRENT_ID,
  PRODUCT_MEMBER_ONLY_ID,
  PRODUCT_SANIA_ID,
  gotoWithLocale,
  type E2ELocale,
} from './helpers'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']

const VIEWPORTS = [
  { label: '360', width: 360, height: 740 },
  { label: '390', width: 390, height: 844 },
] as const

interface ExpectedShare {
  title: string
  text: string
  url: string
}

function expectedProductShare(origin: string, locale: E2ELocale): ExpectedShare {
  return {
    title: 'Sania Minyak Goreng Pouch',
    text:
      locale === 'en'
        ? 'Sania Minyak Goreng Pouch\nRp 34,900 · Superindo\nValid until Friday, 4 Dec 2026'
        : 'Sania Minyak Goreng Pouch\nRp 34.900 · Superindo\nBerlaku hingga Jumat, 4 Des 2026',
    url: `${origin}/products/${PRODUCT_SANIA_ID}${locale === 'en' ? '?lang=en' : ''}`,
  }
}

function expectedMemberProductShare(origin: string, locale: E2ELocale): ExpectedShare {
  return {
    title: 'Kraft Keju Cheddar Olahan',
    text:
      locale === 'en'
        ? 'Kraft Keju Cheddar Olahan\nRp 29,900 · Member price · Superindo\nValid until Friday, 4 Dec 2026'
        : 'Kraft Keju Cheddar Olahan\nRp 29.900 · Harga member · Superindo\nBerlaku hingga Jumat, 4 Des 2026',
    url: `${origin}/products/${PRODUCT_MEMBER_ONLY_ID}${locale === 'en' ? '?lang=en' : ''}`,
  }
}

function expectedCampaignShare(origin: string, locale: E2ELocale): ExpectedShare {
  return {
    title: 'Katalog Mingguan Superindo',
    text:
      locale === 'en'
        ? 'Katalog Mingguan Superindo\nSuperindo · 28 Nov – 4 Dec 2026\n4 verified promos'
        : 'Katalog Mingguan Superindo\nSuperindo · 28 Nov – 4 Des 2026\n4 promo terverifikasi',
    url: `${origin}/campaigns/${CAMPAIGN_CURRENT_ID}${locale === 'en' ? '?lang=en' : ''}`,
  }
}

const copyFor = (locale: E2ELocale) => ({
  sheetTitle: locale === 'en' ? 'Share' : 'Bagikan',
  whatsapp: locale === 'en' ? 'Share to WhatsApp' : 'Bagikan ke WhatsApp',
  copyLink: locale === 'en' ? 'Copy link' : 'Salin tautan',
  copied: locale === 'en' ? 'Link copied' : 'Tautan disalin',
  urlLabel: locale === 'en' ? 'Page link' : 'Tautan halaman',
  productButton: locale === 'en' ? 'Share product' : 'Bagikan produk',
  campaignButton: locale === 'en' ? 'Share campaign' : 'Bagikan kampanye',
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

function waTextFromHref(href: string): string {
  expect(href.startsWith('https://wa.me/?text=')).toBe(true)
  return decodeURIComponent(href.slice('https://wa.me/?text='.length))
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
  expected: ExpectedShare,
  beforeClose?: () => Promise<void>
): Promise<void> {
  const copy = copyFor(locale)
  const dialog = page.getByRole('dialog', { name: copy.sheetTitle })
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveClass(/a1-panel/)

  const waLink = dialog.getByTestId('share-whatsapp-link')
  await expect(waLink).toHaveText(copy.whatsapp)
  expect(waTextFromHref((await waLink.getAttribute('href')) ?? '')).toBe(
    `${expected.text}\n${expected.url}`
  )

  const urlInput = dialog.getByLabel(copy.urlLabel)
  await expect(urlInput).toHaveValue(expected.url)
  await expect(urlInput).toHaveAttribute('readonly', '')

  const copyButton = dialog.getByTestId('share-copy-link')
  await expect(copyButton).toHaveText(copy.copyLink)
  await expect(dialog.getByRole('status')).toHaveText('')

  await copyButton.click()
  await expect(dialog.getByRole('status')).toHaveText(copy.copied)
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected.url)

  await expectNoOverflow(page, `${copy.sheetTitle} dialog (${locale})`)
  await expectNoUndersizedTargets(page, `${copy.sheetTitle} dialog (${locale})`)
  await expectNoCriticalOrSerious(page, `${copy.sheetTitle} dialog (${locale})`)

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

    const button = page.getByRole('button', { name: 'Bagikan produk', exact: true })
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

    const button = page.getByRole('button', { name: 'Share campaign', exact: true })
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

  for (const locale of ['id', 'en'] as const) {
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
      expect(expected.text).toContain(locale === 'en' ? 'Member price' : 'Harga member')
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
    for (const locale of ['id', 'en'] as const satisfies readonly E2ELocale[]) {
      test(`product detail share button, fallback sheet, wa.me link and copy at ${vp.label}px (${locale})`, async ({
        page,
        context,
      }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write'])
        await removeNativeShare(page)
        await page.setViewportSize({ width: vp.width, height: vp.height })
        await gotoWithLocale(page, `/products/${PRODUCT_SANIA_ID}?fixture=partial-total`, locale)

        const copy = copyFor(locale)
        const button = page.getByRole('button', { name: copy.productButton, exact: true })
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

        const copy = copyFor(locale)
        const header = page.locator('main h1').first().locator('xpath=ancestor::header[1]')
        const button = header.getByRole('button', { name: copy.campaignButton, exact: true })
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
