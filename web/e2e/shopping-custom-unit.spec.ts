import { expect, test, type Page } from '@playwright/test'
import { GUEST_STORE_KEY, gotoWithLocale } from './helpers'

const VIEWPORTS = [
  { name: '320', width: 320, height: 568 },
  { name: '390', width: 390, height: 844 },
  { name: '1440', width: 1440, height: 900 },
] as const

const LONG_UNIT = 'tabung gas elpiji 3kg isi ulang warna hijau'

async function seedCustomShoppingItems(page: Page, unitLabel: string) {
  await page.addInitScript(
    ({ key, unit }) => {
      window.localStorage.setItem(
        key,
        JSON.stringify({
          schemaVersion: 1,
          locale: 'id',
          retailerRegionId: null,
          watchlistItems: [],
          shoppingList: {
            updatedAt: '2026-12-01T00:00:00.000Z',
            items: [
              {
                localId: 'custom-lpg',
                kind: 'custom',
                customLabel: 'Gas LPG 3kg',
                quantity: 2,
                unitLabel: unit,
                checked: false,
                note: 'di warung',
                addedAt: '2026-12-01T00:00:00.000Z',
              },
              {
                localId: 'custom-galon',
                kind: 'custom',
                customLabel: 'Air Galon',
                quantity: 2,
                unitLabel: unit,
                checked: true,
                note: null,
                addedAt: '2026-12-01T00:00:00.000Z',
              },
            ],
          },
        })
      )
    },
    { key: GUEST_STORE_KEY, unit: unitLabel }
  )
}

async function readRowGeometry(page: Page) {
  return page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll<HTMLElement>('main li'))
    const buttons = rows.flatMap((row) =>
      Array.from(row.querySelectorAll<HTMLButtonElement>('button')).filter((button) =>
        /^(Kurangi jumlah|Tambah jumlah|Hapus |Tandai selesai|Batalkan selesai)/.test(
          button.getAttribute('aria-label') ?? ''
        )
      )
    )
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      rowCount: rows.length,
      overflowingRows: rows.filter((row) => row.scrollWidth > row.clientWidth).length,
      buttons: buttons.map((button) => {
        const rect = button.getBoundingClientRect()
        return {
          label: button.getAttribute('aria-label'),
          width: rect.width,
          height: rect.height,
        }
      }),
    }
  })
}

test.describe('Custom shopping item unit in Belanja rows (#1137)', () => {
  test('shows the saved unit and keeps 44px targets with no overflow at 320/390/1440', async ({
    page,
  }) => {
    await seedCustomShoppingItems(page, 'tabung')

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await gotoWithLocale(page, '/shopping', 'id')

      const groups = page.locator('[role="group"][aria-label="Jumlah 2 tabung"]')
      await expect(groups).toHaveCount(2)
      await expect(groups.first()).toContainText('2 tabung')
      await expect(groups.locator('span[aria-hidden="true"]')).toHaveCount(2)

      const geometry = await readRowGeometry(page)
      expect(geometry.rowCount).toBe(2)
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
      expect(geometry.overflowingRows).toBe(0)
      expect(geometry.buttons.length).toBeGreaterThanOrEqual(8)
      for (const button of geometry.buttons) {
        expect(button.width, `${button.label} width at ${viewport.name}`).toBeGreaterThanOrEqual(44)
        expect(button.height, `${button.label} height at ${viewport.name}`).toBeGreaterThanOrEqual(
          44
        )
      }
    }
  })

  test('wraps a long guest unit without horizontal overflow at 320/390/1440', async ({ page }) => {
    await seedCustomShoppingItems(page, LONG_UNIT)

    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await gotoWithLocale(page, '/shopping', 'id')

      const groups = page.locator(`[role="group"][aria-label="Jumlah 2 ${LONG_UNIT}"]`)
      await expect(groups).toHaveCount(2)
      await expect(groups.first()).toContainText(`2 ${LONG_UNIT}`)

      const geometry = await readRowGeometry(page)
      expect(geometry.rowCount).toBe(2)
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
      expect(geometry.overflowingRows).toBe(0)
      expect(geometry.buttons.length).toBeGreaterThanOrEqual(8)
      for (const button of geometry.buttons) {
        expect(button.width, `${button.label} width at ${viewport.name}`).toBeGreaterThanOrEqual(44)
        expect(button.height, `${button.label} height at ${viewport.name}`).toBeGreaterThanOrEqual(
          44
        )
      }
    }
  })
})
