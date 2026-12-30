import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from '../src/fixtures'
import { FIXTURE_STORE_JKT_ID } from '../src/fixtures/catalog-fixtures'
import { formatWibDate, formatWibDateRange } from '../src/lib/truth-formatters'
import { E2E_LOCALES, gotoWithLocale, type E2ELocale } from './helpers'
import { copy } from './i18n'

const PREVIEW_ROOT = resolve(import.meta.dirname, '..', 'test-results', 'w3-1136-preview')
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']

const VIEWPORTS = [
  { label: '360', width: 360, height: 800 },
  { label: '390', width: 390, height: 844 },
  { label: '1440', width: 1440, height: 900 },
] as const

const LOCALES = E2E_LOCALES

const COPY: Record<
  E2ELocale,
  {
    queryOnly: string
    filtersOnly: string
    dateOnly: string
    queryFilters: string
    queryDate: string
  }
> = {
  id: {
    queryOnly: copy('id', 'states.noFilterResult.bodyQueryOnly', { query: 'zzzzqqq' }),
    filtersOnly: copy('id', 'states.noFilterResult.bodyNoQuery'),
    dateOnly: copy('id', 'states.noFilterResult.bodyDateOnly', {
      when: formatWibDate('2026-12-20', 'id'),
      window: formatWibDateRange('2026-11-21', '2026-12-16', 'id'),
    }),
    queryFilters: copy('id', 'states.noFilterResult.bodyWithQuery', { query: 'zzz' }),
    queryDate: copy('id', 'states.noFilterResult.bodyQueryAndDate', {
      query: 'zzz',
      when: formatWibDate('2026-12-01', 'id'),
    }),
  },
  en: {
    queryOnly: copy('en', 'states.noFilterResult.bodyQueryOnly', { query: 'zzzzqqq' }),
    filtersOnly: copy('en', 'states.noFilterResult.bodyNoQuery'),
    dateOnly: copy('en', 'states.noFilterResult.bodyDateOnly', {
      when: formatWibDate('2026-12-20', 'en'),
      window: formatWibDateRange('2026-11-21', '2026-12-16', 'en'),
    }),
    queryFilters: copy('en', 'states.noFilterResult.bodyWithQuery', { query: 'zzz' }),
    queryDate: copy('en', 'states.noFilterResult.bodyQueryAndDate', {
      query: 'zzz',
      when: formatWibDate('2026-12-01', 'en'),
    }),
  },
}

const resultCountBase = (locale: E2ELocale, shown: number, total: number) =>
  copy(
    locale,
    locale === 'en' && total === 1
      ? 'promos.resultCount.base_one'
      : 'promos.resultCount.base_other',
    { shown, total }
  )

const suggestionLabel = (locale: E2ELocale, label: string, count: number) =>
  copy(locale, 'promos.suggestions.itemAriaLabel', {
    label,
    countText: copy(
      locale,
      locale === 'en' && count === 1
        ? 'promos.suggestions.count_one'
        : 'promos.suggestions.count_other',
      { count }
    ),
  })

const FIXTURE_STATES = [
  { name: 'query-only', path: '/promos?fixture=one&q=zzzzqqq', copyKey: 'queryOnly' },
  {
    name: 'filters-only',
    path: '/promos?fixture=partial-total&category=lainnya',
    copyKey: 'filtersOnly',
  },
  { name: 'date-only', path: '/promos?fixture=one&date=2026-12-20', copyKey: 'dateOnly' },
  {
    name: 'query-filters',
    path: '/promos?fixture=partial-total&q=zzz&category=sembako',
    copyKey: 'queryFilters',
  },
  {
    name: 'query-date',
    path: '/promos?fixture=partial-total&q=zzz&date=2026-12-01',
    copyKey: 'queryDate',
  },
] as const

const SUGGESTIONS = [
  { term: 'camilan', label: 'Camilan', count: 34 },
  { term: 'tisue', label: 'Tisu', count: 7 },
  { term: 'keripik', label: 'Keripik', count: 1 },
  { term: 'sampo', label: 'Sampo', count: 2 },
  { term: 'sarden', label: 'Sarden', count: 5 },
]

const SUGGESTION_CATEGORIES = [
  { slug: 'beras', count: 12 },
  { slug: 'snack', count: 9 },
  { slug: 'susu-uht', count: 5 },
  { slug: 'popok-perlengkapan-bayi', count: 2 },
]

const CATEGORY_COUNTS = [
  { slug: 'beras', count: 12 },
  { slug: 'snack', count: 9 },
  { slug: 'susu-uht', count: 5 },
  { slug: 'popok-perlengkapan-bayi', count: 2 },
]

async function capture(
  page: Page,
  viewportLabel: string,
  locale: E2ELocale,
  name: string
): Promise<void> {
  const dir = resolve(PREVIEW_ROOT, viewportLabel, locale)
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: resolve(dir, `${name}.png`), fullPage: true })
}

async function expectNoOverflowAndCompactPanel(
  page: Page,
  label: string,
  requirePanel = true
): Promise<void> {
  const metrics = await page.evaluate(() => {
    const panel = document.querySelector('section[role="status"]') as HTMLElement | null
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      panelHeight: panel ? panel.getBoundingClientRect().height : 0,
    }
  })
  expect(metrics.scrollWidth, `horizontal overflow at ${label}`).toBeLessThanOrEqual(
    metrics.innerWidth
  )
  if (requirePanel) {
    expect(metrics.panelHeight, `no-result panel at ${label}`).toBeGreaterThan(0)
    expect(metrics.panelHeight, `compact no-result panel at ${label}`).toBeLessThan(600)
  }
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

async function stubPromoApi(page: Page): Promise<void> {
  const fixture = getCatalogFixture('one')
  const baseOffers = fixture.offersByRegion[FIXTURE_REGION_JKT_ID]
  await page.route('**/api/v1/meta*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fixture.meta),
    })
  )
  await page.route('**/api/v1/offers*', (route) => {
    const url = new URL(route.request().url())
    const q = url.searchParams.get('q')
    const payload = {
      items: [],
      pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
      meta: { ...baseOffers.meta, totalVerifiedInScope: 12 },
      categoryCounts: CATEGORY_COUNTS,
      suggestions: SUGGESTIONS,
      ...(q === 'keywords' ? {} : { suggestionCategories: SUGGESTION_CATEGORIES }),
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(payload),
    })
  })
}

test.describe('Promos zero-result matrix, suggestions and count line (#1136)', () => {
  for (const viewport of VIEWPORTS) {
    for (const locale of LOCALES) {
      test(`zero-result states, suggestions and count line at ${viewport.label} (${locale})`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        const pageErrors: string[] = []
        page.on('pageerror', (error) => pageErrors.push(String(error?.message ?? error)))
        await stubPromoApi(page)

        for (const stateCase of FIXTURE_STATES) {
          await gotoWithLocale(page, stateCase.path, locale)
          const label = `${stateCase.name} [${locale} ${viewport.label}]`
          await expect(page.locator('h1')).toHaveCount(1)
          const panel = page.locator('section[role="status"]').first()
          await expect(panel).toBeVisible()
          await expect(panel.getByText(COPY[locale][stateCase.copyKey]).first()).toBeVisible()
          await expectNoOverflowAndCompactPanel(page, label)
          await expectZeroCriticalOrSerious(page, label)
          await capture(page, viewport.label, locale, stateCase.name)
        }

        // Both suggestion groups (query + date + category + store): keyword
        // cap 3, active category group dropped, category cap 3.
        await gotoWithLocale(
          page,
          `/promos?q=zzzzqqq&date=2026-12-01&category=sembako&store=${FIXTURE_STORE_JKT_ID}`,
          locale
        )
        const keywordGroup = page.getByRole('group', {
          name: copy(locale, 'promos.suggestionsGroupLabel'),
        })
        const categoryGroup = page.getByRole('group', {
          name: copy(locale, 'promos.categorySuggestionsGroupLabel'),
        })
        await expect(keywordGroup).toBeVisible()
        await expect(categoryGroup).toBeVisible()
        await expect(keywordGroup.getByRole('button')).toHaveCount(3)
        await expect(categoryGroup.getByRole('button')).toHaveCount(3)
        await expect(
          keywordGroup.getByRole('button', {
            name: suggestionLabel(locale, 'Tisu', 7),
          })
        ).toBeVisible()
        await expect(
          keywordGroup.getByRole('button', {
            name: suggestionLabel(locale, 'Keripik', 1),
          })
        ).toBeVisible()
        await expect(
          categoryGroup.getByRole('button', {
            name: suggestionLabel(locale, copy(locale, 'promos.categories.camilan'), 9),
          })
        ).toBeVisible()
        await expect(
          categoryGroup.getByRole('button', {
            name: new RegExp(`^${copy(locale, 'promos.categories.sembako')},`),
          })
        ).toHaveCount(0)
        const undersized = await page
          .locator('section[role="status"] button')
          .evaluateAll((buttons) =>
            buttons
              .map((button) => {
                const rect = button.getBoundingClientRect()
                return {
                  text: (button.getAttribute('aria-label') ?? button.textContent ?? '').trim(),
                  width: rect.width,
                  height: rect.height,
                }
              })
              .filter((entry) => entry.width < 44 || entry.height < 44)
          )
        expect(undersized, `undersized suggestion chips [${locale} ${viewport.label}]`).toEqual([])
        await expectNoOverflowAndCompactPanel(page, `suggestions [${locale} ${viewport.label}]`)
        await expectZeroCriticalOrSerious(page, `suggestions [${locale} ${viewport.label}]`)
        await capture(page, viewport.label, locale, 'suggestions')

        // Keyword-only suggestions: cap 4, no category group or label.
        await gotoWithLocale(page, '/promos?q=keywords&date=2026-12-01', locale)
        await expect(keywordGroup).toBeVisible()
        await expect(keywordGroup.getByRole('button')).toHaveCount(4)
        await expect(categoryGroup).toHaveCount(0)
        await expect(page.getByText(copy(locale, 'promos.categorySuggestionsLabel'))).toHaveCount(0)
        await expectZeroCriticalOrSerious(page, `keyword-only [${locale} ${viewport.label}]`)
        await capture(page, viewport.label, locale, 'suggestions-keywords')

        // Count line: default, query clause and date clause.
        await gotoWithLocale(page, '/promos?fixture=partial-total', locale)
        await expect(page.getByText(resultCountBase(locale, 4, 4))).toBeVisible()
        await expectNoOverflowAndCompactPanel(page, `default [${locale} ${viewport.label}]`, false)
        await capture(page, viewport.label, locale, 'promos-default')

        await gotoWithLocale(page, '/promos?fixture=partial-total&q=indomie', locale)
        await expect(
          page.getByText(
            `${resultCountBase(locale, 1, 1)} ${copy(locale, 'promos.resultCount.queryClause', { query: 'indomie' })}`
          )
        ).toBeVisible()
        await capture(page, viewport.label, locale, 'count-query')

        await gotoWithLocale(page, '/promos?fixture=partial-total&date=2026-12-01', locale)
        await expect(
          page.getByText(
            `${resultCountBase(locale, 4, 4)} ${copy(locale, 'promos.resultCount.dateClause', { date: formatWibDate('2026-12-01', locale) })}`
          )
        ).toBeVisible()
        await capture(page, viewport.label, locale, 'count-date')

        expect(pageErrors).toEqual([])
      })
    }
  }

  test('suggestion clicks keep other filters, reset sort, and category chips replace q', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await stubPromoApi(page)
    const basePath = `/promos?q=zzzzqqq&date=2026-12-01&category=sembako&store=${FIXTURE_STORE_JKT_ID}&sort=price_asc`

    await gotoWithLocale(page, basePath, 'id')
    const keywordGroup = page.getByRole('group', {
      name: copy('id', 'promos.suggestionsGroupLabel'),
    })
    await keywordGroup
      .getByRole('button', {
        name: suggestionLabel('id', 'Tisu', 7),
      })
      .click()
    await expect(page).toHaveURL(/[?&]q=tisue(&|$)/)
    let url = new URL(page.url())
    expect(url.searchParams.get('q')).toBe('tisue')
    expect(url.searchParams.get('date')).toBe('2026-12-01')
    expect(url.searchParams.get('category')).toBe('sembako')
    expect(url.searchParams.get('store')).toBe(FIXTURE_STORE_JKT_ID)
    expect(url.searchParams.get('sort')).toBeNull()
    expect(page.url()).not.toContain('%22')

    await gotoWithLocale(page, basePath, 'id')
    const categoryGroup = page.getByRole('group', {
      name: copy('id', 'promos.categorySuggestionsGroupLabel'),
    })
    await categoryGroup
      .getByRole('button', {
        name: suggestionLabel('id', copy('id', 'promos.categories.camilan'), 9),
      })
      .click()
    await expect(page).toHaveURL(/[?&]category=camilan(&|$)/)
    url = new URL(page.url())
    expect(url.searchParams.get('q')).toBeNull()
    expect(url.searchParams.get('category')).toBe('camilan')
    expect(url.searchParams.get('date')).toBe('2026-12-01')
    expect(url.searchParams.get('store')).toBe(FIXTURE_STORE_JKT_ID)
    expect(url.searchParams.get('sort')).toBeNull()
    expect(page.url()).not.toContain('%22')

    // No echo: q=tisue drops the Tisu keyword chip while keeping other suggestions.
    await gotoWithLocale(page, `/promos?q=tisue&date=2026-12-01`, 'id')
    await expect(keywordGroup).toBeVisible()
    await expect(keywordGroup.getByRole('button', { name: /Tisu/ })).toHaveCount(0)
    await expect(categoryGroup).toBeVisible()
  })

  test('numeric query stays bare across load, submit, chip clear and Promo tab return (#1136)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/promos?fixture=one&q=123', 'id')
    await expect(page).toHaveURL(/[?&]q=123(&|$)/)
    expect(page.url()).not.toContain('%22')
    await expect(
      page.getByText(copy('id', 'states.noFilterResult.bodyQueryOnly', { query: 123 }))
    ).toBeVisible()
    await page
      .getByRole('button', { name: copy('id', 'promos.chips.remove', { name: '123' }) })
      .click()
    await expect(page).not.toHaveURL(/[?&]q=/)
    expect(page.url()).not.toContain('%22')

    await gotoWithLocale(page, '/?fixture=partial-total', 'id')
    await expect(page.getByTestId('home-hero-count')).toBeVisible()
    const input = page.locator('#global-search-input')
    await input.fill('555')
    await page.getByRole('button', { name: copy('id', 'nav.searchSubmit'), exact: true }).click()
    await expect(page).toHaveURL(/[?&]q=555(&|$)/)
    expect(page.url()).not.toContain('%22')
    const nav = page.getByRole('navigation', { name: copy('id', 'nav.mobileNavLabel') })
    await nav.getByRole('link', { name: copy('id', 'nav.tabs.home') }).click()
    await expect(page).toHaveURL(/\/\?fixture=partial-total$/)
    await nav.getByRole('link', { name: copy('id', 'nav.tabs.promos') }).click()
    await expect(page).toHaveURL(/[?&]q=555(&|$)/)
    expect(page.url()).not.toContain('%22')

    // Home remains unaffected by the Promos zero-result changes.
    await nav.getByRole('link', { name: copy('id', 'nav.tabs.home') }).click()
    await expect(page.getByTestId('home-hero-count')).toBeVisible()
    await expect(page.getByText(copy('id', 'states.noFilterResult.title'))).toHaveCount(0)
    await expect(page.locator('h1')).toHaveCount(1)
    expect(page.url()).not.toContain('%22')
  })
})
