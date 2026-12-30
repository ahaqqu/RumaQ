import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from '../src/fixtures'
import { formatWibDate, formatWibDateRange } from '../src/lib/truth-formatters'
import { readUndersizedTouchTargets } from './a1-helpers'
import { E2E_LOCALES, gotoWithLocale, type E2ELocale } from './helpers'
import { copy as copyText } from './i18n'

const PREVIEW_ROOT = resolve(import.meta.dirname, '..', 'test-results', 'w3-1140-preview')
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']

const VIEWPORTS = [
  { label: '360', width: 360, height: 800 },
  { label: '390', width: 390, height: 844 },
  { label: '1440', width: 1440, height: 900 },
] as const

const LOCALES = E2E_LOCALES

const RANGE_FROM = '2026-11-28'
const RANGE_TO = '2026-12-04'
const EMPTY_FROM = '2026-12-12'
const EMPTY_TO = '2026-12-20'

const COPY: Record<
  E2ELocale,
  {
    pickDate: string
    modalTitle: string
    descSingle: string
    descRange: string
    modeLabel: string
    modeSingle: string
    modeRange: string
    applySingle: string
    applyRange: string
    clear: string
    today: string
    next7: string
    summaryEmpty: string
    nextMonth: string
    prevMonth: string
    countRangeSuffix: string
    searchSubmit: string
    homeHeading: string
  }
> = {
  id: {
    pickDate: 'Pilih tanggal',
    modalTitle: 'Pilih tanggal berlaku',
    descSingle: 'Tampilkan promo yang aktif pada tanggal WIB tertentu.',
    descRange: 'Tampilkan promo yang berlaku di rentang tanggal WIB.',
    modeLabel: 'Mode tanggal',
    modeSingle: 'Satu tanggal',
    modeRange: 'Rentang tanggal',
    applySingle: 'Terapkan tanggal',
    applyRange: 'Terapkan rentang',
    clear: 'Semua promo aktif',
    today: 'Hari ini',
    next7: '7 hari ke depan',
    summaryEmpty: 'Pilih tanggal mulai.',
    nextMonth: 'Bulan berikutnya',
    prevMonth: 'Bulan sebelumnya',
    countRangeSuffix: `pada ${formatWibDateRange(RANGE_FROM, RANGE_TO, 'id')}`,
    searchSubmit: 'Cari',
    homeHeading: 'Beranda',
  },
  en: {
    pickDate: 'Pick a date',
    modalTitle: 'Pick valid date',
    descSingle: 'Show promos active on a specific WIB calendar date.',
    descRange: 'Show promos running across a range of WIB dates.',
    modeLabel: 'Date mode',
    modeSingle: 'Single date',
    modeRange: 'Date range',
    applySingle: 'Apply date',
    applyRange: 'Apply range',
    clear: 'All active promos',
    today: 'Today',
    next7: 'Next 7 days',
    summaryEmpty: 'Pick a start date.',
    nextMonth: 'Next month',
    prevMonth: 'Previous month',
    countRangeSuffix: `in ${formatWibDateRange(RANGE_FROM, RANGE_TO, 'en')}`,
    searchSubmit: 'Search',
    homeHeading: 'Home',
  },
}

const dayButton = (page: Page, iso: string, locale: E2ELocale) =>
  page.getByRole('button', {
    name: new RegExp(`^${formatWibDate(iso, locale)}( \\((Hari ini|Today)\\))?$`),
  })

async function capture(
  page: Page,
  viewportLabel: string,
  locale: E2ELocale,
  name: string,
  fullPage = false
): Promise<void> {
  const dir = resolve(PREVIEW_ROOT, viewportLabel, locale)
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: resolve(dir, `${name}.png`), fullPage })
}

async function expectZeroCriticalOrSerious(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const severe = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious'
  )
  expect(
    severe,
    `Expected 0 critical/serious axe violations on ${label}, found:\n${JSON.stringify(
      severe,
      null,
      2
    )}`
  ).toEqual([])
}

async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]') as HTMLElement | null
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      dialog: dialog
        ? {
            scrollWidth: dialog.scrollWidth,
            clientWidth: dialog.clientWidth,
          }
        : null,
    }
  })
  expect(metrics.scrollWidth, `page horizontal overflow at ${label}`).toBeLessThanOrEqual(
    metrics.innerWidth
  )
  if (metrics.dialog) {
    expect(
      metrics.dialog.scrollWidth,
      `dialog horizontal overflow at ${label}`
    ).toBeLessThanOrEqual(metrics.dialog.clientWidth + 1)
  }
}

async function expectNoSub12pxTextInDialog(page: Page, label: string): Promise<void> {
  const minFontSize = await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]')
    if (!dialog) return 0
    const sizes: number[] = []
    for (const el of Array.from(dialog.querySelectorAll<HTMLElement>('*'))) {
      const hasText = Array.from(el.childNodes).some(
        (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim().length > 0
      )
      if (hasText) sizes.push(parseFloat(window.getComputedStyle(el).fontSize))
    }
    return sizes.length > 0 ? Math.min(...sizes) : 12
  })
  expect(minFontSize, `sub-12px text in dialog at ${label}`).toBeGreaterThanOrEqual(12)
}

async function expectTouchTargets44(page: Page, label: string): Promise<void> {
  const undersized = await readUndersizedTouchTargets(page)
  expect(undersized, `undersized touch targets at ${label}`).toEqual([])
}

async function expectStickyFooterReachable(
  page: Page,
  applyName: string,
  label: string
): Promise<void> {
  const apply = page.getByRole('button', { name: applyName })
  const footer = apply.locator('..')
  const geometry = await footer.evaluate((el) => {
    const dialog = el.closest('[role="dialog"]') as HTMLElement
    const style = window.getComputedStyle(el)
    const rect = el.getBoundingClientRect()
    return {
      position: style.position,
      top: rect.top,
      bottom: rect.bottom,
      viewportHeight: window.innerHeight,
      dialogTop: dialog.getBoundingClientRect().top,
      dialogBottom: dialog.getBoundingClientRect().bottom,
      dialogClientHeight: dialog.clientHeight,
      dialogScrollHeight: dialog.scrollHeight,
    }
  })
  expect(geometry.position, `footer not sticky at ${label}`).toBe('sticky')
  expect(geometry.top, `footer above viewport at ${label}`).toBeGreaterThanOrEqual(0)
  expect(geometry.bottom, `footer below viewport at ${label}`).toBeLessThanOrEqual(
    geometry.viewportHeight + 1
  )
  expect(geometry.dialogBottom, `footer below dialog at ${label}`).toBeLessThanOrEqual(
    geometry.viewportHeight + 1
  )

  await footer.evaluate((el) => {
    const dialog = el.closest('[role="dialog"]') as HTMLElement
    dialog.scrollTop = dialog.scrollHeight
  })
  const scrolled = await footer.evaluate((el) => {
    const rect = el.getBoundingClientRect()
    return { top: rect.top, bottom: rect.bottom, viewportHeight: window.innerHeight }
  })
  expect(scrolled.top, `footer above viewport after scroll at ${label}`).toBeGreaterThanOrEqual(0)
  expect(scrolled.bottom, `footer below viewport after scroll at ${label}`).toBeLessThanOrEqual(
    scrolled.viewportHeight + 1
  )
}

test.describe('Promos date-range mode (#1140)', () => {
  for (const viewport of VIEWPORTS) {
    for (const locale of LOCALES) {
      test(`range modal flow, evidence, a11y and overflow at ${viewport.label} (${locale})`, async ({
        page,
      }) => {
        const copy = COPY[locale]
        const labelRoot = `${viewport.label} ${locale}`
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        const pageErrors: string[] = []
        page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error)))

        await gotoWithLocale(page, '/promos?fixture=one', locale)
        await expect(page.getByText('Sania Minyak Goreng Pouch')).toBeVisible()

        // Open in single mode (window first month: November 2026).
        await page.getByRole('button', { name: copy.pickDate, exact: true }).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        await expect(dialog.getByRole('heading', { name: copy.modalTitle })).toBeVisible()
        await expect(dialog).toHaveAccessibleDescription(copy.descSingle)
        const singleRadio = dialog.getByRole('radio', { name: copy.modeSingle })
        const rangeRadio = dialog.getByRole('radio', { name: copy.modeRange })
        await expect(singleRadio).toHaveAttribute('aria-checked', 'true')
        await expect(rangeRadio).toHaveAttribute('aria-checked', 'false')
        await expect(dialog.getByRole('button', { name: copy.applySingle })).toBeVisible()
        await expect(dialog.getByRole('button', { name: copy.applyRange })).toHaveCount(0)
        await expect(dialog.getByRole('radiogroup', { name: copy.modeLabel })).toBeVisible()
        await expect(dialog.getByText('November 2026')).toBeVisible()
        await expectNoHorizontalOverflow(page, `single modal ${labelRoot}`)
        await expectNoSub12pxTextInDialog(page, `single modal ${labelRoot}`)
        await expectTouchTargets44(page, `single modal ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `single modal ${labelRoot}`)
        await capture(page, viewport.label, locale, 'range-modal-single')

        // Switch to range mode explicitly (does not apply).
        await rangeRadio.click()
        await expect(rangeRadio).toHaveAttribute('aria-checked', 'true')
        await expect(singleRadio).toHaveAttribute('aria-checked', 'false')
        await expect(dialog).toHaveAccessibleDescription(copy.descRange)
        await expect(dialog.getByRole('status')).toHaveText(copy.summaryEmpty)
        const applyRange = dialog.getByRole('button', { name: copy.applyRange })
        await expect(applyRange).toBeDisabled()
        await expect(applyRange).toHaveAttribute('aria-disabled', 'true')
        await expectNoHorizontalOverflow(page, `range empty modal ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `range empty modal ${labelRoot}`)
        await capture(page, viewport.label, locale, 'range-modal-range-empty')

        // Start selected: berry endpoint, live summary, apply still disabled.
        await dayButton(page, RANGE_FROM, locale).click()
        await expect(dialog.getByRole('status')).toHaveText(
          locale === 'id'
            ? `Mulai ${formatWibDate(RANGE_FROM, 'id')}. Pilih tanggal selesai.`
            : `Start ${formatWibDate(RANGE_FROM, 'en')}. Pick an end date.`
        )
        await expect(applyRange).toBeDisabled()
        const startCell = dayButton(page, RANGE_FROM, locale)
        await expect(startCell).toHaveAttribute('aria-pressed', 'true')
        await expect(startCell).toHaveClass(/a1-berry-cta-active/)
        await expect(startCell).toHaveClass(/text-white/)
        await expectNoHorizontalOverflow(page, `range start ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `range start ${labelRoot}`)
        await capture(page, viewport.label, locale, 'range-start-selected')

        // Complete across the month boundary: December interior gold, Dec 4 berry.
        await dialog.getByRole('button', { name: copy.nextMonth }).click()
        await expect(
          dialog.getByText(locale === 'id' ? 'Desember 2026' : 'December 2026')
        ).toBeVisible()
        await dayButton(page, RANGE_TO, locale).click()
        await expect(dialog.getByRole('status')).toHaveText(
          locale === 'id'
            ? `Rentang dipilih: ${formatWibDateRange(RANGE_FROM, RANGE_TO, 'id')}`
            : `Selected range: ${formatWibDateRange(RANGE_FROM, RANGE_TO, 'en')}`
        )
        await expect(applyRange).toBeEnabled()
        await expect(applyRange).not.toHaveAttribute('aria-disabled')
        await expect(dayButton(page, RANGE_TO, locale)).toHaveClass(/a1-berry-cta-active/)
        await expect(dayButton(page, RANGE_TO, locale)).toHaveClass(/text-white/)
        for (const iso of ['2026-12-01', '2026-12-02', '2026-12-03']) {
          const cell = dayButton(page, iso, locale)
          await expect(cell).toHaveClass(/bg-a1-gold-wash-14/)
          await expect(cell).toHaveClass(/text-a1-espresso/)
          await expect(cell).not.toHaveClass(/a1-berry-cta/)
          await expect(cell).toHaveAttribute('aria-pressed', 'false')
        }
        await expectNoHorizontalOverflow(page, `range complete ${labelRoot}`)
        await expectNoSub12pxTextInDialog(page, `range complete ${labelRoot}`)
        await expectTouchTargets44(page, `range complete ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `range complete ${labelRoot}`)
        await capture(page, viewport.label, locale, 'range-complete')
        await capture(page, viewport.label, locale, 'range-cross-month-end')

        // The shaded range spans back into November too (cross-month start).
        await dialog.getByRole('button', { name: copy.prevMonth }).click()
        await expect(dialog.getByText('November 2026')).toBeVisible()
        await expect(dayButton(page, '2026-11-29', locale)).toHaveClass(/bg-a1-gold-wash-14/)
        await expect(dayButton(page, '2026-11-30', locale)).toHaveClass(/bg-a1-gold-wash-14/)
        await expect(dayButton(page, RANGE_FROM, locale)).toHaveClass(/a1-berry-cta-active/)
        await capture(page, viewport.label, locale, 'range-cross-month-start')

        // Apply: closes, writes both URL keys, shows trigger/chip/count.
        await applyRange.click()
        await expect(dialog).toHaveCount(0)
        await expect(page).toHaveURL(new RegExp(`[?&]date=${RANGE_FROM}&dateTo=${RANGE_TO}(&|$)`))
        const compactRange = formatWibDateRange(RANGE_FROM, RANGE_TO, locale, { year: false })
        const fullRange = formatWibDateRange(RANGE_FROM, RANGE_TO, locale)
        const trigger = page.getByRole('button', { name: compactRange, exact: true })
        await expect(trigger).toBeVisible()
        await expect(trigger).toHaveClass(/min-h-\[44px\]/)
        const chip = page.getByRole('button', {
          name: locale === 'id' ? `Hapus filter ${fullRange}` : `Remove filter ${fullRange}`,
        })
        await expect(chip).toBeVisible()
        await expect(chip).toHaveClass(/h-11/)
        await expect(chip).toHaveClass(/w-11/)
        await expect(
          page.getByText(
            locale === 'id'
              ? `Menampilkan 1 dari 1 promo ${copy.countRangeSuffix}`
              : `Showing 1 of 1 promo ${copy.countRangeSuffix}`
          )
        ).toBeVisible()
        await expectNoHorizontalOverflow(page, `range applied ${labelRoot}`)
        await expectTouchTargets44(page, `range applied ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `range applied ${labelRoot}`)
        await capture(page, viewport.label, locale, 'range-applied', true)

        // Range zero-result copy and single range chip.
        await gotoWithLocale(
          page,
          `/promos?fixture=one&date=${EMPTY_FROM}&dateTo=${EMPTY_TO}`,
          locale
        )
        const emptyFullRange = formatWibDateRange(EMPTY_FROM, EMPTY_TO, locale)
        const emptyWindow = formatWibDateRange('2026-11-21', '2026-12-16', locale)
        await expect(
          page.getByText(
            locale === 'id'
              ? `Tidak ada promo yang berlaku pada ${emptyFullRange}. Promo berlaku ${emptyWindow}.`
              : `No promos run on ${emptyFullRange}. Promos run ${emptyWindow}.`
          )
        ).toBeVisible()
        await expect(
          page.getByRole('button', {
            name:
              locale === 'id'
                ? `Hapus filter ${emptyFullRange}`
                : `Remove filter ${emptyFullRange}`,
          })
        ).toBeVisible()
        await expectNoHorizontalOverflow(page, `range zero ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `range zero ${labelRoot}`)
        await capture(page, viewport.label, locale, 'range-zero-result', true)

        // Home shares the modal but stays single-date only.
        await gotoWithLocale(page, '/?fixture=one', locale)
        await expect(page.getByRole('button', { name: copy.pickDate, exact: true })).toBeVisible()
        await page.getByRole('button', { name: copy.pickDate, exact: true }).click()
        const homeDialog = page.getByRole('dialog')
        await expect(homeDialog).toBeVisible()
        await expect(homeDialog.getByRole('radiogroup')).toHaveCount(0)
        await expect(homeDialog.getByRole('button', { name: copy.modeSingle })).toHaveCount(0)
        await expect(homeDialog.getByRole('button', { name: copy.modeRange })).toHaveCount(0)
        await expect(homeDialog.getByRole('button', { name: copy.applyRange })).toHaveCount(0)
        await expect(homeDialog.getByRole('button', { name: copy.applySingle })).toBeVisible()
        await expect(homeDialog.getByRole('button', { name: copy.next7 })).toHaveCount(0)
        const homeFooterPosition = await homeDialog
          .getByRole('button', { name: copy.applySingle })
          .locator('..')
          .evaluate((el) => window.getComputedStyle(el).position)
        expect(homeFooterPosition, `Home footer should not be sticky at ${labelRoot}`).not.toBe(
          'sticky'
        )
        await expectNoHorizontalOverflow(page, `home modal ${labelRoot}`)
        await expectNoSub12pxTextInDialog(page, `home modal ${labelRoot}`)
        await expectTouchTargets44(page, `home modal ${labelRoot}`)
        await expectZeroCriticalOrSerious(page, `home modal ${labelRoot}`)
        await capture(page, viewport.label, locale, 'home-modal-unchanged')
        await page.keyboard.press('Escape')
        await expect(homeDialog).toHaveCount(0)

        expect(pageErrors).toEqual([])
      })
    }
  }

  test('sticky footer stays reachable at 360x640 and 390x640 (#1140)', async ({ page }) => {
    for (const viewport of [
      { label: '360', width: 360, height: 640 },
      { label: '390', width: 390, height: 640 },
    ] as const) {
      const copy = COPY.id
      const label = `${viewport.label}x${viewport.height}`
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await gotoWithLocale(page, '/promos?fixture=one', 'id')
      await page.getByRole('button', { name: copy.pickDate, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('radio', { name: copy.modeRange }).click()
      await expectStickyFooterReachable(page, copy.applyRange, label)
      await expectNoHorizontalOverflow(page, `short modal ${label}`)
      await expectTouchTargets44(page, `short modal ${label}`)
      await capture(page, viewport.label, 'id', 'range-modal-short')

      await dayButton(page, RANGE_FROM, 'id').click()
      await dialog.getByRole('button', { name: copy.nextMonth }).click()
      await dayButton(page, RANGE_TO, 'id').click()
      const applyRange = dialog.getByRole('button', { name: copy.applyRange })
      await expect(applyRange).toBeEnabled()
      await expectStickyFooterReachable(page, copy.applyRange, `short complete ${label}`)
      await expectNoHorizontalOverflow(page, `short complete ${label}`)
      await applyRange.click()
      await expect(dialog).toHaveCount(0)
      await expect(page).toHaveURL(new RegExp(`[?&]date=${RANGE_FROM}&dateTo=${RANGE_TO}(&|$)`))
    }
  })

  test('mode radiogroup keyboard, Escape focus restore and deep-link hydration (#1140)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const copy = COPY.id
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error)))

    await gotoWithLocale(page, '/promos?fixture=one', 'id')
    const trigger = page.getByRole('button', { name: copy.pickDate, exact: true })
    await trigger.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const singleRadio = dialog.getByRole('radio', { name: copy.modeSingle })
    const rangeRadio = dialog.getByRole('radio', { name: copy.modeRange })
    await singleRadio.focus()
    await expect(singleRadio).toHaveAttribute('tabindex', '0')
    await expect(rangeRadio).toHaveAttribute('tabindex', '-1')
    await page.keyboard.press('ArrowRight')
    await expect(rangeRadio).toBeFocused()
    await expect(rangeRadio).toHaveAttribute('aria-checked', 'true')
    await expect(rangeRadio).toHaveAttribute('tabindex', '0')
    await expect(singleRadio).toHaveAttribute('tabindex', '-1')
    await page.keyboard.press('ArrowLeft')
    await expect(singleRadio).toBeFocused()
    await expect(singleRadio).toHaveAttribute('aria-checked', 'true')

    // Enter on a focused day selects it; Tab reaches the mode switch and footer.
    const day = dayButton(page, RANGE_FROM, 'id')
    await day.focus()
    await page.keyboard.press('Enter')
    await expect(day).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(trigger).toBeFocused()

    // Deep link: static prerender hydrates into the range state and modal.
    const deepLink = `/promos?fixture=one&date=${RANGE_FROM}&dateTo=${RANGE_TO}`
    await gotoWithLocale(page, deepLink, 'id')
    const compactRange = formatWibDateRange(RANGE_FROM, RANGE_TO, 'id', { year: false })
    const fullRange = formatWibDateRange(RANGE_FROM, RANGE_TO, 'id')
    const rangeTrigger = page.getByRole('button', { name: compactRange, exact: true })
    await expect(rangeTrigger).toBeVisible()
    await expect(page.getByRole('button', { name: `Hapus filter ${fullRange}` })).toBeVisible()
    await expect(page.getByText(`Menampilkan 1 dari 1 promo pada ${fullRange}`)).toBeVisible()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
    await expect(page.getByRole('button', { name: compactRange, exact: true })).toBeVisible()
    await expect(page.getByText(`Menampilkan 1 dari 1 promo pada ${fullRange}`)).toBeVisible()
    await page.getByRole('button', { name: compactRange, exact: true }).click()
    const reopened = page.getByRole('dialog')
    await expect(reopened.getByRole('radio', { name: COPY.id.modeRange })).toHaveAttribute(
      'aria-checked',
      'true'
    )
    await expect(dayButton(page, RANGE_FROM, 'id')).toHaveAttribute('aria-pressed', 'true')
    await expect(reopened.getByRole('button', { name: COPY.id.applyRange })).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(reopened).toHaveCount(0)

    // Search submit keeps the range; clearing q keeps the range.
    const input = page.locator('#global-search-input')
    await input.fill('minyak')
    await page.getByRole('button', { name: copy.searchSubmit, exact: true }).click()
    await expect(page).toHaveURL(/[?&]q=minyak(&|$)/)
    let search = new URL(page.url()).searchParams
    expect(search.get('date')).toBe(RANGE_FROM)
    expect(search.get('dateTo')).toBe(RANGE_TO)
    await expect(
      page.getByText(`Menampilkan 1 dari 1 promo untuk “minyak” pada ${fullRange}`)
    ).toBeVisible()
    await page.getByRole('button', { name: copyText('id', 'nav.clearSearch') }).click()
    await expect(page).not.toHaveURL(/[?&]q=/)
    search = new URL(page.url()).searchParams
    expect(search.get('date')).toBe(RANGE_FROM)
    expect(search.get('dateTo')).toBe(RANGE_TO)
    await expect(page.getByRole('button', { name: compactRange, exact: true })).toBeVisible()

    expect(pageErrors).toEqual([])
  })

  test('presets appear only when fully inside the promo window and apply immediately (#1140)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const fixture = getCatalogFixture('one')
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
    const shiftIso = (iso: string, days: number) => {
      const date = new Date(`${iso}T00:00:00Z`)
      date.setUTCDate(date.getUTCDate() + days)
      return date.toISOString().slice(0, 10)
    }
    const next7End = shiftIso(today, 6)
    const metaOver = {
      ...fixture.meta,
      promoRange: { from: shiftIso(today, -2), to: shiftIso(today, 10) },
    }
    const offerRequests: URL[] = []
    await page.route('**/api/v1/meta*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(metaOver),
      })
    )
    await page.route('**/api/v1/offers*', (route) => {
      offerRequests.push(new URL(route.request().url()))
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fixture.offersByRegion[FIXTURE_REGION_JKT_ID]),
      })
    })

    await gotoWithLocale(page, '/promos', 'id')
    await expect(page.getByTestId('offer-tile').first()).toBeVisible()
    await page.getByRole('button', { name: COPY.id.pickDate, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('radio', { name: COPY.id.modeRange }).click()
    const todayPreset = dialog.getByRole('button', { name: COPY.id.today, exact: true })
    const next7Preset = dialog.getByRole('button', { name: COPY.id.next7, exact: true })
    await expect(todayPreset).toBeVisible()
    await expect(todayPreset).toHaveClass(/min-h-\[44px\]/)
    await expect(next7Preset).toBeVisible()
    await expect(next7Preset).toHaveClass(/min-h-\[44px\]/)

    await next7Preset.click()
    await expect(dialog).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`[?&]date=${today}&dateTo=${next7End}(&|$)`))
    const compactRange = formatWibDateRange(today, next7End, 'id', { year: false })
    await expect(page.getByRole('button', { name: compactRange, exact: true })).toBeVisible()
    await expect
      .poll(() =>
        offerRequests.some(
          (url) =>
            url.searchParams.get('asOf') === today && url.searchParams.get('asOfTo') === next7End
        )
      )
      .toBe(true)

    // Hari ini applies a single date and clears an existing range end.
    await page.getByRole('button', { name: compactRange, exact: true }).click()
    await dialog.getByRole('button', { name: COPY.id.today, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page).toHaveURL(new RegExp(`[?&]date=${today}(&|$)`))
    const params = new URL(page.url()).searchParams
    expect(params.get('dateTo')).toBeNull()
    await expect
      .poll(() => offerRequests.some((url) => url.searchParams.get('asOf') === today))
      .toBe(true)
    await expect(
      page.getByRole('button', { name: formatWibDate(today, 'id', { year: false }), exact: true })
    ).toBeVisible()
  })
})
