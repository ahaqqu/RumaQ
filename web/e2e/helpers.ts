import { expect, type Page } from '@playwright/test'

export type E2ELocale = 'id' | 'en'

/**
 * Locale matrix every spec loops over. `E2E_LOCALES=id` (per-PR web-qa) runs
 * the id lane only — i18n key parity is unit-tested (`i18n/parity.test.ts`),
 * so the en lane is a nightly concern, not a per-PR one. Default: both.
 */
export const E2E_LOCALES: readonly E2ELocale[] = process.env.E2E_LOCALES?.split(',').filter(
  (value): value is E2ELocale => {
    if (value !== 'id' && value !== 'en') {
      throw new Error(`Unknown E2E_LOCALES entry: ${value}`)
    }
    return true
  }
) ?? ['id', 'en']

export const CAMPAIGN_CURRENT_ID = '01930000-0000-7000-8000-000000000401'
export const CAMPAIGN_UPCOMING_ID = '01930000-0000-7000-8000-000000000402'
export const CAMPAIGN_ENDED_ID = '01930000-0000-7000-8000-000000000403'

export const PRODUCT_SANIA_ID = '01930000-0000-7000-8000-000000002001'
export const PRODUCT_NO_REF_ID = '01930000-0000-7000-8000-000000002003'
export const PRODUCT_MEMBER_ID = '01930000-0000-7000-8000-000000002004'
export const PRODUCT_MEMBER_ONLY_ID = '01930000-0000-7000-8000-000000002005'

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

function parseColor(color: string): [number, number, number] {
  if (color.startsWith('#')) {
    const hex = color.slice(1)
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ]
  }
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color)
  if (!match) {
    throw new Error(`Unsupported color: ${color}`)
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function relativeLuminance(color: string): number {
  const channels = parseColor(color).map((value) => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

export function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(foreground)
  const backgroundLuminance = relativeLuminance(background)
  const lighter = Math.max(foregroundLuminance, backgroundLuminance)
  const darker = Math.min(foregroundLuminance, backgroundLuminance)
  return (lighter + 0.05) / (darker + 0.05)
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
