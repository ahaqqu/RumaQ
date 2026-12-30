import { expect, test, type Page } from '@playwright/test'
import { getCatalogCopy } from '../src/features/catalog/catalog-copy'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from '../src/fixtures'
import { formatWibDateTime } from '../src/lib/truth-formatters'
import { CAMPAIGN_CURRENT_ID, REGION_JKT_ID, REGION_SBY_ID, gotoWithLocale } from './helpers'
import { copy } from './i18n'

const PAGED_PAGE1_BBOX = '0.08,0.25,0.92,0.57'

function expectAmbientParams(params: URLSearchParams) {
  expect(params.get('fixture')).toBe('partial-total')
  expect(params.get('lang')).toBe('id')
  expect(params.get('regionId')).toBe(REGION_JKT_ID)
  expect(params.get('utm_source')).toBe('preview')
  expect(params.get('unknown')).toBe('keep')
}

/**
 * Commits a same-document history entry like an in-app router replace/push
 * would, then notifies popstate listeners. Used to switch `?fixture=` on the
 * same route while the React Query cache stays mounted.
 */
async function commitSameRouteHistory(page: Page, kind: 'replace' | 'push', url: string) {
  await page.evaluate(
    ({ kind, url }) => {
      const next = new URL(url, window.location.origin)
      const href = `${next.pathname}${next.search}${next.hash}`
      if (kind === 'push') {
        window.history.pushState(window.history.state, '', href)
      } else {
        window.history.replaceState(window.history.state, '', href)
      }
      window.dispatchEvent(new PopStateEvent('popstate'))
    },
    { kind, url }
  )
}

test.describe('Route state preservation and canonicalization (#1247)', () => {
  test('keeps ambient params through filters, reset, product navigation and back', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(
      page,
      `/promos?fixture=partial-total&lang=id&regionId=${REGION_JKT_ID}&utm_source=preview&unknown=keep`,
      'id'
    )
    await expect(page.getByTestId('offer-tile')).toHaveCount(4)

    // Category and search are route-owned; ambient params survive both.
    const categoryLabel = getCatalogCopy('id').promosCategoryLabel
    await page.getByRole('button', { name: categoryLabel }).click()
    await page
      .getByRole('listbox', { name: categoryLabel })
      .getByRole('option', { name: copy('id', 'promos.categories.sembako') })
      .click()
    await expect(page).toHaveURL(/category=sembako/)
    expectAmbientParams(new URL(page.url()).searchParams)

    await page.locator('#global-search-input').fill('sania')
    await page.getByRole('button', { name: copy('id', 'nav.searchSubmit'), exact: true }).click()
    await expect(page).toHaveURL(/[?&]q=sania(&|$)/)
    let url = new URL(page.url())
    expect(url.searchParams.get('category')).toBe('sembako')
    expectAmbientParams(url.searchParams)

    // Opening the product drops route-owned filters but keeps ambient params.
    const tile = page.getByTestId('offer-tile').first()
    await expect(tile).toBeVisible()
    await tile.locator('a').first().click()
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]+/)
    url = new URL(page.url())
    expect(url.searchParams.get('category')).toBeNull()
    expect(url.searchParams.get('q')).toBeNull()
    expectAmbientParams(url.searchParams)

    // Back returns to the preserved Promo entry with its filters intact.
    await page
      .locator('main')
      .getByRole('button', { name: copy('id', 'nav.tabs.promos') })
      .click()
    await expect(page).toHaveURL(/\/promos\?/)
    url = new URL(page.url())
    expect(url.searchParams.get('category')).toBe('sembako')
    expect(url.searchParams.get('q')).toBe('sania')
    expectAmbientParams(url.searchParams)

    // Resetting route-owned filters leaves ambient params in place.
    await page.getByRole('button', { name: copy('id', 'promos.chips.clearAll') }).click()
    await expect(page).toHaveURL(/fixture=partial-total/)
    url = new URL(page.url())
    expect(url.searchParams.get('category')).toBeNull()
    expect(url.searchParams.get('q')).toBeNull()
    expectAmbientParams(url.searchParams)
    await expect(page.getByTestId('offer-tile')).toHaveCount(4)
  })

  test('clears a stale campaign bbox on pager and tab changes while scoping highlights to the evidence page', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 900 })
    await gotoWithLocale(
      page,
      `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=paged&view=brochure&lang=id&regionId=${REGION_JKT_ID}&utm_source=preview&bbox=${PAGED_PAGE1_BBOX}`,
      'id'
    )
    await expect(
      page.getByRole('heading', {
        name: copy('id', 'campaigns.brochureHeading', { page: 1, pages: 2 }),
      })
    ).toBeVisible()
    await expect(page.getByTestId('brochure-selected-product-panel')).toContainText(
      'Minyak Goreng Pouch'
    )
    await expect(page.getByTestId('brochure-hotspot-0.080,0.250,0.920,0.570')).toHaveAttribute(
      'aria-pressed',
      'true'
    )

    // Paging to the next brochure page clears the stale bbox and keeps ambient params.
    await page.getByTestId('campaign-brochure-pager-next').click()
    await expect(page).toHaveURL(/page=2/)
    await expect(
      page.getByRole('heading', {
        name: copy('id', 'campaigns.brochureHeading', { page: 2, pages: 2 }),
      })
    ).toBeVisible()
    let url = new URL(page.url())
    expect(url.searchParams.get('fixture')).toBe('paged')
    expect(url.searchParams.get('view')).toBe('brochure')
    expect(url.searchParams.get('page')).toBe('2')
    expect(url.searchParams.get('bbox')).toBeNull()
    expect(url.searchParams.get('lang')).toBe('id')
    expect(url.searchParams.get('regionId')).toBe(REGION_JKT_ID)
    expect(url.searchParams.get('utm_source')).toBe('preview')
    await expect(page.getByTestId('brochure-selected-product-panel')).toHaveCount(0)
    await expect(page.getByTestId('brochure-tile-highlight')).toHaveCount(0)

    // A page-1 bbox loaded on page 2 is suppressed instead of painted over page 2.
    await gotoWithLocale(
      page,
      `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=paged&view=brochure&page=2&bbox=${PAGED_PAGE1_BBOX}`,
      'id'
    )
    await expect(
      page.getByRole('heading', {
        name: copy('id', 'campaigns.brochureHeading', { page: 2, pages: 2 }),
      })
    ).toBeVisible()
    await expect(page.getByTestId('brochure-tile-highlight')).toHaveCount(0)
    await expect(page.getByTestId('brochure-selected-product-panel')).toHaveCount(0)
    await expect(page.getByTestId('brochure-hotspot-0.100,0.200,0.500,0.600')).toHaveAttribute(
      'aria-pressed',
      'false'
    )

    // Switching tabs clears the bbox as well and preserves the fixture.
    await page.getByRole('tab', { name: copy('id', 'campaigns.tabProducts') }).click()
    await expect(
      page.getByRole('tab', { name: copy('id', 'campaigns.tabProducts') })
    ).toHaveAttribute('aria-selected', 'true')
    await expect.poll(() => new URL(page.url()).searchParams.get('bbox')).toBeNull()
    url = new URL(page.url())
    expect(url.searchParams.get('view')).toBeNull()
    expect(url.searchParams.get('fixture')).toBe('paged')

    // A manual bbox with no matching evidence stays on the current page.
    await gotoWithLocale(
      page,
      `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=paged&view=brochure&page=2&bbox=0.11,0.22,0.44,0.66`,
      'id'
    )
    await expect(page.getByTestId('brochure-tile-highlight')).toBeVisible()
    await expect(page.getByTestId('brochure-selected-product-panel')).toHaveCount(0)
  })

  test('clears a stale regionId URL override when a guest picks a region and persists it after reload', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(
      page,
      `/profile?fixture=two-region&regionId=${REGION_JKT_ID}&lang=id&utm_source=preview&tab=prefs#wilayah`,
      'id'
    )
    const select = page.locator('#profile-region-select')
    await expect(select).toHaveValue(REGION_JKT_ID)

    await select.selectOption(REGION_SBY_ID)
    await expect.poll(() => new URL(page.url()).searchParams.get('regionId')).toBeNull()
    let url = new URL(page.url())
    expect(url.pathname).toBe('/profile')
    expect(url.searchParams.get('fixture')).toBe('two-region')
    expect(url.searchParams.get('lang')).toBe('id')
    expect(url.searchParams.get('utm_source')).toBe('preview')
    expect(url.searchParams.get('tab')).toBe('prefs')
    expect(url.hash).toBe('#wilayah')
    await expect(select).toHaveValue(REGION_SBY_ID)

    // Reload keeps the guest's choice instead of resurrecting the stale URL override.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.locator('main#main-content')).toBeVisible()
    await expect(page.locator('#profile-region-select')).toHaveValue(REGION_SBY_ID)

    // Choosing all regions clears the stored choice too and survives reload.
    await page.locator('#profile-region-select').selectOption('')
    await expect.poll(() => new URL(page.url()).searchParams.get('regionId')).toBeNull()
    await expect(page.locator('#profile-region-select')).toHaveValue('')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.locator('main#main-content')).toBeVisible()
    await expect(page.locator('#profile-region-select')).toHaveValue('')
  })

  test('refetches cached public data when the fixture changes on the same route via replace, push and back', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const staleCheckedAt =
      getCatalogFixture('stale').homeByRegion[FIXTURE_REGION_JKT_ID].scope.lastCheckedAt
    const staleBanner = copy('id', 'states.stale.banner', {
      checkedAt: formatWibDateTime(staleCheckedAt ?? '', 'id'),
    })
    await gotoWithLocale(page, '/?fixture=stale', 'id')
    await expect(page.getByText(staleBanner)).toBeVisible()
    await expect(page.getByTestId('offer-tile')).toHaveCount(0)

    await commitSameRouteHistory(page, 'replace', '/?fixture=partial-total')
    await expect(page.getByText(staleBanner)).toHaveCount(0)
    await expect(page.getByTestId('home-hero-count')).toHaveText(
      `4 ${copy('id', 'home.heroCountUnit')}`
    )
    await expect(page.getByTestId('offer-tile')).toHaveCount(4)

    await commitSameRouteHistory(page, 'push', '/?fixture=one')
    await expect(page.getByTestId('home-hero-count')).toHaveText(
      `1 ${copy('id', 'home.heroCountUnit')}`
    )
    await expect(page.getByTestId('offer-tile')).toHaveCount(1)

    await page.goBack()
    await expect(page.getByTestId('home-hero-count')).toHaveText(
      `4 ${copy('id', 'home.heroCountUnit')}`
    )
    await expect(page.getByTestId('offer-tile')).toHaveCount(4)
    await expect(page.getByText(staleBanner)).toHaveCount(0)
  })

  test('rejects impossible calendar dates and normalizes legacy from/to on Home', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/?fixture=partial-total&date=2026-02-31', 'id')
    await expect(page.getByTestId('offer-tile')).toHaveCount(4)
    await expect(page.getByRole('button', { name: copy('id', 'promos.pickDate') })).toBeVisible()

    await gotoWithLocale(page, '/?fixture=partial-total&from=2026-12-25&to=2026-12-26', 'id')
    await expect(page.getByTestId('offer-tile').first()).toBeVisible()
    const url = new URL(page.url())
    expect(url.searchParams.get('date')).toBe('2026-12-26')
    expect(url.searchParams.get('from')).toBeNull()
    expect(url.searchParams.get('to')).toBeNull()
    await expect(page.getByRole('button', { name: copy('id', 'promos.pickDate') })).toHaveCount(0)
  })
})
