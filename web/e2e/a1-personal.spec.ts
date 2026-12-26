import { expect, test } from '@playwright/test'
import { OFFER_MEMBER_DUAL, OFFER_MULTI_BUY, OFFER_SANIA } from '../src/fixtures/catalog-fixtures'
import { readDeviceLineGeometry, readPersonalHeaderGeometry } from './a1-helpers'
import { GUEST_STORE_KEY, gotoWithLocale, seedSignedInHint } from './helpers'

test.describe('A1 personal headers, Watchlist counts & guest device line (#1125, #1161)', () => {
  test('guest keyword cards keep a long match count inside the card at 320 and 390 (#1125)', async ({
    page,
  }) => {
    await page.route('**/api/v1/offers*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [OFFER_SANIA, OFFER_MEMBER_DUAL, OFFER_MULTI_BUY],
          pageInfo: { hasMore: true, nextCursor: 'cursor-2', limit: 3 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 12345,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        }),
      })
    })
    await page.addInitScript(
      ({ key }) => {
        window.localStorage.setItem(
          key,
          JSON.stringify({
            schemaVersion: 1,
            locale: 'id',
            retailerRegionId: null,
            watchlistItems: [
              {
                localId: 'watch-long-count',
                kind: 'keyword',
                keyword: 'minyak goreng kemasan pouch 2 liter',
                keywordNormalized: 'minyak goreng kemasan pouch 2 liter',
                addedAt: '2026-12-01T00:00:00.000Z',
              },
            ],
            shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
          })
        )
      },
      { key: GUEST_STORE_KEY }
    )

    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await gotoWithLocale(page, '/watchlist', 'id')

      await expect(page.getByText('12345 promo')).toBeVisible()
      await expect(
        page.getByRole('heading', { name: 'minyak goreng kemasan pouch 2 liter' })
      ).toBeVisible()
      await expect(page.locator('main#main-content article a[href^="/products/"]')).toHaveCount(3)

      const geometry = await page.evaluate(() => {
        const article = document.querySelector('main#main-content article')
        const badge = Array.from(document.querySelectorAll('article span')).find(
          (el) => el.textContent?.trim() === '12345 promo'
        )
        const deleteButton = article?.querySelector('button[aria-label^="Hapus"]')
        if (!article || !badge || !deleteButton) {
          return null
        }
        const rect = (el: Element) => {
          const box = el.getBoundingClientRect()
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom }
        }
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          articleScrollWidth: article.scrollWidth,
          articleClientWidth: article.clientWidth,
          article: rect(article),
          badge: rect(badge),
          deleteButton: rect(deleteButton),
        }
      })
      expect(geometry, `missing watchlist geometry at ${width}px`).not.toBeNull()
      if (!geometry) {
        continue
      }
      expect(geometry.scrollWidth, `page overflow at ${width}px`).toBeLessThanOrEqual(
        geometry.innerWidth
      )
      expect(geometry.articleScrollWidth, `card overflow at ${width}px`).toBeLessThanOrEqual(
        geometry.articleClientWidth
      )
      expect(geometry.badge.left).toBeGreaterThanOrEqual(geometry.article.left)
      expect(geometry.badge.right).toBeLessThanOrEqual(geometry.article.right)
      expect(geometry.badge.bottom).toBeLessThanOrEqual(geometry.article.bottom)
      const overlapsDelete =
        Math.min(geometry.badge.right, geometry.deleteButton.right) -
          Math.max(geometry.badge.left, geometry.deleteButton.left) >
          0.5 &&
        Math.min(geometry.badge.bottom, geometry.deleteButton.bottom) -
          Math.max(geometry.badge.top, geometry.deleteButton.top) >
          0.5
      expect(overlapsDelete, `count badge overlaps delete button at ${width}px`).toBe(false)
    }
  })

  for (const locale of ['id', 'en'] as const) {
    test(`Personal tab titles stay accessible while hidden below sm and restore from sm up (${locale}) (#1161)`, async ({
      page,
    }) => {
      const routes = [
        {
          path: '/shopping?fixture=partial-total',
          title: locale === 'id' ? 'Daftar Belanja' : 'Shopping List',
          summaryLabel:
            locale === 'id' ? 'Perkiraan total terverifikasi' : 'Verified estimated subtotal',
          hasSegment: true,
        },
        {
          path: '/watchlist',
          title: locale === 'id' ? 'Favorit & Pantauan' : 'Watchlist',
          hasSegment: true,
        },
        {
          path: '/profile?fixture=partial-total',
          title: locale === 'id' ? 'Profil & Pengaturan' : 'Profile & Settings',
          hasSegment: false,
        },
      ]

      for (const width of [320, 390] as const) {
        await page.setViewportSize({ width, height: 844 })
        for (const route of routes) {
          await gotoWithLocale(page, route.path, locale)
          await expect(page.getByRole('heading', { level: 1, name: route.title })).toHaveCount(1)
          const geometry = await readPersonalHeaderGeometry(page)
          expect(geometry.headerClass).toContain('sr-only')
          expect(geometry.headerClass).toContain('sm:not-sr-only')
          expect(geometry.titleBlockClass).toContain('sr-only')
          expect(geometry.titleBlockClass).toContain('sm:not-sr-only')
          expect(
            geometry.headerHeight,
            `header must take no visible height on ${route.path} at ${width}px`
          ).toBeLessThanOrEqual(1)
          expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
          if (route.hasSegment) {
            expect(geometry.rootFirstIsSegment, `${route.path} opens with PersonalSegment`).toBe(
              true
            )
          }
          if (route.summaryLabel) {
            const gap = await page.evaluate((label) => {
              const header = document.querySelector('main h1')?.closest('header') ?? null
              const root = header?.parentElement ?? null
              const segment = root?.firstElementChild ?? null
              const summary = document.querySelector(`section[aria-label="${label}"]`)
              if (!segment || !summary) {
                return null
              }
              return summary.getBoundingClientRect().top - segment.getBoundingClientRect().bottom
            }, route.summaryLabel)
            expect(gap, 'guest Shopping title must not add vertical space').not.toBeNull()
            expect(gap!).toBeGreaterThanOrEqual(23)
            expect(gap!).toBeLessThanOrEqual(25)
          }
        }
      }

      await page.setViewportSize({ width: 768, height: 1024 })
      for (const route of routes) {
        await gotoWithLocale(page, route.path, locale)
        await expect(page.getByRole('heading', { level: 1, name: route.title })).toHaveCount(1)
        const geometry = await readPersonalHeaderGeometry(page)
        expect(
          geometry.headerHeight,
          `header must restore from sm up on ${route.path}`
        ).toBeGreaterThan(20)
        expect(geometry.titleBlockHeight).toBeGreaterThan(20)
        expect(geometry.h1Height).toBeGreaterThan(20)
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
      }
    })
  }

  for (const locale of ['id', 'en'] as const) {
    test(`Signed-in Shopping keeps create-list visible and right-aligned on phones (${locale}) (#1161)`, async ({
      page,
    }) => {
      await page.route('**/account/me', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user_id: '01930000-0000-7000-8000-000000009911',
            email: 'header@rumaq.test',
            roles: ['user'],
          }),
        })
      })
      await page.route('**/account/lists*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ lists: [] }),
        })
      })
      await seedSignedInHint(page)

      for (const width of [320, 390, 768] as const) {
        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, '/shopping', locale)
        const button = page.getByRole('button', {
          name: locale === 'id' ? 'Buat daftar baru' : 'Create new list',
        })
        await expect(button).toBeVisible()
        await expect(
          page.getByRole('heading', {
            level: 1,
            name: locale === 'id' ? 'Daftar Belanja' : 'Shopping List',
          })
        ).toHaveCount(1)
        await expect(
          page.getByText(locale === 'id' ? /Tersimpan di perangkat ini/ : /Saved on this device/)
        ).toHaveCount(0)

        const geometry = await page.evaluate(() => {
          const round = (value: number) => +value.toFixed(2)
          const toRect = (el: Element | null) => {
            if (!el) {
              return null
            }
            const rect = el.getBoundingClientRect()
            return {
              left: round(rect.left),
              right: round(rect.right),
              top: round(rect.top),
              bottom: round(rect.bottom),
              width: round(rect.width),
              height: round(rect.height),
            }
          }
          const h1 = document.querySelector('main h1')
          const header = h1?.closest('header') ?? null
          const titleBlock = h1?.parentElement ?? null
          const action = header?.querySelector('button') ?? null
          const headerRect = toRect(header)
          const titleBlockRect = toRect(titleBlock)
          const buttonRect = toRect(action)
          return {
            headerClass: header?.getAttribute('class') ?? '',
            titleBlockClass: titleBlock?.getAttribute('class') ?? '',
            buttonClass: action?.getAttribute('class') ?? '',
            header: headerRect,
            titleBlock: titleBlockRect,
            button: buttonRect,
            rootFirstIsSegment:
              header?.parentElement?.firstElementChild?.getAttribute('role') === 'group',
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })
        expect(geometry.header, 'signed-in header missing').not.toBeNull()
        expect(geometry.button, 'create-list button missing').not.toBeNull()
        if (!geometry.header || !geometry.button) {
          continue
        }
        expect(geometry.headerClass).toContain('flex')
        expect(geometry.headerClass).not.toContain('sr-only')
        expect(geometry.titleBlockClass).toContain('sr-only')
        expect(geometry.titleBlockClass).toContain('sm:not-sr-only')
        expect(geometry.buttonClass).toContain('ml-auto')
        expect(geometry.buttonClass).toContain('sm:ml-0')
        expect(geometry.rootFirstIsSegment).toBe(true)
        expect(geometry.button.width).toBeGreaterThanOrEqual(43.5)
        expect(geometry.button.height).toBeGreaterThanOrEqual(43.5)
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
        if (width < 640) {
          expect(Math.abs(geometry.button.right - geometry.header.right)).toBeLessThanOrEqual(1)
          expect(geometry.button.left).toBeGreaterThan(geometry.header.left + 20)
          expect(geometry.titleBlock?.height ?? 999).toBeLessThanOrEqual(1)
          expect(geometry.header.height).toBeGreaterThanOrEqual(43.5)
          expect(geometry.header.height).toBeLessThanOrEqual(46)
        } else {
          expect(geometry.titleBlock?.height ?? 0).toBeGreaterThan(20)
          expect(geometry.header.height).toBeGreaterThan(44)
        }
      }
    })
  }

  for (const locale of ['id', 'en'] as const) {
    test(`Guest device line sits visually below empty and non-empty content at 320/390 (${locale}) (#1161)`, async ({
      page,
    }) => {
      await page.route('**/api/v1/offers*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [],
            pageInfo: { hasMore: false, nextCursor: null, limit: 3 },
            meta: {
              asOf: '2026-12-01',
              nextTransitionAt: '2026-12-01T17:00:00.000Z',
              totalVerifiedInScope: 0,
              lastCheckedAt: '2026-12-01T02:15:00.000Z',
              enabledPublicStoreCount: 1,
            },
          }),
        })
      })
      const seed = async (state: 'shopping-only' | 'watch-only') => {
        await page.evaluate(
          ({ key, lang, mode }) => {
            const item = {
              localId: 'e2e-device-item',
              kind: 'custom',
              customLabel: lang === 'id' ? 'Gula Pasir' : 'Sugar',
              quantity: 1,
              unitLabel: null,
              checked: false,
              note: null,
              addedAt: '2026-12-01T00:00:00.000Z',
            }
            const watch = {
              localId: 'e2e-device-watch',
              kind: 'keyword',
              keyword: 'minyak goreng',
              keywordNormalized: 'minyak goreng',
              addedAt: '2026-12-01T00:00:00.000Z',
            }
            window.localStorage.setItem(
              key,
              JSON.stringify({
                schemaVersion: 1,
                locale: lang,
                retailerRegionId: null,
                watchlistItems: mode === 'shopping-only' ? [] : [watch],
                shoppingList: {
                  updatedAt: '2026-12-01T00:00:00.000Z',
                  items: mode === 'watch-only' ? [] : [item],
                },
              })
            )
            window.dispatchEvent(new CustomEvent('rumaq:guest-store-changed'))
          },
          { key: GUEST_STORE_KEY, lang: locale, mode: state }
        )
      }
      const deviceText = locale === 'id' ? /Tersimpan di perangkat ini/ : /Saved on this device/
      const promosCtaName = locale === 'id' ? 'Lihat semua promo' : 'See all promos'

      for (const width of [320, 390] as const) {
        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, '/shopping', locale)
        await seed('shopping-only')

        // Shopping non-empty: list and copy/clear actions before the line.
        await gotoWithLocale(page, '/shopping', locale)
        await expect(page.getByText(locale === 'id' ? 'Gula Pasir' : 'Sugar').first()).toBeVisible()
        await expect(page.getByText(deviceText)).toBeVisible()
        const shoppingNonEmpty = await readDeviceLineGeometry(page)
        expect(
          shoppingNonEmpty.device,
          `missing device line on /shopping at ${width}px`
        ).not.toBeNull()
        if (shoppingNonEmpty.device) {
          expect(shoppingNonEmpty.device.top).toBeGreaterThanOrEqual(
            shoppingNonEmpty.contentBottom - 0.5
          )
        }
        expect(shoppingNonEmpty.scrollWidth).toBeLessThanOrEqual(shoppingNonEmpty.innerWidth)

        // Shopping empty state (watch only): PromosCta before the line.
        await seed('watch-only')
        await gotoWithLocale(page, '/shopping', locale)
        await expect(page.getByRole('link', { name: promosCtaName })).toBeVisible()
        await expect(page.getByText(deviceText)).toBeVisible()
        const shoppingEmpty = await readDeviceLineGeometry(page)
        expect(
          shoppingEmpty.device,
          `missing device line on empty /shopping at ${width}px`
        ).not.toBeNull()
        if (shoppingEmpty.device) {
          expect(shoppingEmpty.device.top).toBeGreaterThanOrEqual(shoppingEmpty.contentBottom - 0.5)
        }
        expect(shoppingEmpty.scrollWidth).toBeLessThanOrEqual(shoppingEmpty.innerWidth)

        // Watchlist non-empty: keyword section before the line.
        await gotoWithLocale(page, '/watchlist', locale)
        await expect(
          page.getByRole('heading', {
            name: locale === 'id' ? 'Kata kunci dipantau' : 'Watched keywords',
          })
        ).toBeVisible()
        await expect(page.getByText(deviceText)).toBeVisible()
        const watchlistNonEmpty = await readDeviceLineGeometry(page)
        expect(
          watchlistNonEmpty.device,
          `missing device line on /watchlist at ${width}px`
        ).not.toBeNull()
        if (watchlistNonEmpty.device) {
          expect(watchlistNonEmpty.device.top).toBeGreaterThanOrEqual(
            watchlistNonEmpty.contentBottom - 0.5
          )
        }
        expect(watchlistNonEmpty.scrollWidth).toBeLessThanOrEqual(watchlistNonEmpty.innerWidth)

        // Watchlist empty state (shopping item only): PromosCta before the line.
        await seed('shopping-only')
        await gotoWithLocale(page, '/watchlist', locale)
        await expect(
          page.getByText(locale === 'id' ? 'Belum ada pantauan' : 'No watches yet')
        ).toBeVisible()
        await expect(page.getByRole('link', { name: promosCtaName })).toBeVisible()
        await expect(page.getByText(deviceText)).toBeVisible()
        const watchlistEmpty = await readDeviceLineGeometry(page)
        expect(
          watchlistEmpty.device,
          `missing device line on empty /watchlist at ${width}px`
        ).not.toBeNull()
        if (watchlistEmpty.device) {
          expect(watchlistEmpty.device.top).toBeGreaterThanOrEqual(
            watchlistEmpty.contentBottom - 0.5
          )
        }
        expect(watchlistEmpty.scrollWidth).toBeLessThanOrEqual(watchlistEmpty.innerWidth)
      }
    })
  }
})
