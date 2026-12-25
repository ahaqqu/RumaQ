import { expect, type Page } from '@playwright/test'

export type E2ELocale = 'id' | 'en'

export const CAMPAIGN_CURRENT_ID = '01930000-0000-7000-8000-000000000401'
export const CAMPAIGN_UPCOMING_ID = '01930000-0000-7000-8000-000000000402'
export const CAMPAIGN_ENDED_ID = '01930000-0000-7000-8000-000000000403'

export const PRODUCT_SANIA_ID = '01930000-0000-7000-8000-000000002001'
export const PRODUCT_NO_REF_ID = '01930000-0000-7000-8000-000000002003'
export const PRODUCT_MEMBER_ID = '01930000-0000-7000-8000-000000002004'

export const REGION_JKT_ID = '01930000-0000-7000-8000-000000000101'
export const REGION_SBY_ID = '01930000-0000-7000-8000-000000000102'

export const GUEST_STORE_KEY = 'rumaq:v2:guest:v1'
export const SIGNED_IN_HINT_KEY = 'rumaq:v2:signed-in-hint'

/**
 * Seeds the client sign-in marker a real signed-in session carries alongside the
 * server-planted hint cookie, so mocked `/account/me` responses are requested.
 */
export async function seedSignedInHint(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    window.sessionStorage.setItem(key, '1')
  }, SIGNED_IN_HINT_KEY)
}

export async function seedGuestLocale(page: Page, locale: E2ELocale): Promise<void> {
  await page.addInitScript(
    ({ key, lang }) => {
      if (!window.localStorage.getItem(key)) {
        window.localStorage.setItem(
          key,
          JSON.stringify({
            schemaVersion: 1,
            locale: lang,
            retailerRegionId: null,
            watchlistItems: [],
            shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
          })
        )
      }
    },
    { key: GUEST_STORE_KEY, lang: locale }
  )
}

export async function gotoWithLocale(page: Page, url: string, locale: E2ELocale): Promise<void> {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await page.evaluate(
    ({ key, lang }) => {
      const existingRaw = window.localStorage.getItem(key)
      const parsed = existingRaw
        ? (JSON.parse(existingRaw) as Record<string, unknown>)
        : {
            schemaVersion: 1,
            retailerRegionId: null,
            watchlistItems: [],
            shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
          }
      parsed.locale = lang
      window.localStorage.setItem(key, JSON.stringify(parsed))
      window.dispatchEvent(new CustomEvent('rumaq:guest-store-changed'))
    },
    { key: GUEST_STORE_KEY, lang: locale }
  )
  await expect(page.locator('html')).toHaveAttribute('lang', locale)
  await expect(page.locator('main#main-content')).toBeVisible()
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
}
