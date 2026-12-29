import { expect, test } from '@playwright/test'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from '../src/fixtures'
import {
  OFFER_ILLUSTRATIVE_WITH_BBOX,
  OFFER_MEMBER_DUAL,
  OFFER_SANIA,
} from '../src/fixtures/catalog-fixtures'
import {
  LONG_SELECTED_DATES,
  expectH1SingleLine,
  expectHeroGeometry,
  intersects,
  readHeroActionsGeometry,
  readHeroGeometry,
  seedHeroActions,
} from './a1-helpers'
import { GUEST_STORE_KEY, gotoWithLocale } from './helpers'

test.describe('A1 “Roast & Ember” Home hero, Favorit & OfferTile surfaces (#1104, #1161)', () => {
  for (const width of [320, 390] as const) {
    for (const locale of ['id', 'en'] as const) {
      for (const variant of ['default', 'date+cta'] as const) {
        test(`Home hero 80px Qila clears controls and lines at ${width}px (${locale}, ${variant}) (#1104)`, async ({
          page,
        }) => {
          await page.setViewportSize({ width, height: 844 })
          const url = variant === 'date+cta' ? '/?fixture=one&date=2026-12-01' : '/?fixture=one'
          await gotoWithLocale(page, url, locale)

          // The loaded hero renders home-hero-count plus the scope and
          // last-checked data lines; the neutral fallback h1 alone must not
          // make these checks pass.
          await expect(page.getByTestId('home-hero-count')).toContainText(
            locale === 'id' ? 'promo' : 'promos'
          )
          await expect(page.getByTestId('home-hero-count')).not.toContainText(
            locale === 'id' ? 'terverifikasi' : 'verified'
          )
          const hero = page.locator('[aria-labelledby="home-hero-heading"]')
          await expect(hero.locator('p')).toHaveCount(2)
          for (const line of await hero.locator('p').allTextContents()) {
            expect(line.trim().length).toBeGreaterThan(0)
          }

          if (variant === 'date+cta') {
            // Favorit is the hero's only count pill (owner review 2026-12-27):
            // Belanja lives in the bottom tab, so the two unchecked items below
            // must not add a pill either.
            await page.evaluate((key) => {
              const raw = window.localStorage.getItem(key)
              const store = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
              store.watchlistItems = [
                {
                  localId: 'hero-cta-watch',
                  kind: 'keyword',
                  keyword: 'minyak goreng',
                  keywordNormalized: 'minyak goreng',
                  addedAt: '2026-12-01T00:00:00.000Z',
                },
              ]
              store.shoppingList = {
                updatedAt: '2026-12-01T00:00:00.000Z',
                items: [
                  {
                    localId: 'hero-cta-1',
                    kind: 'custom',
                    customLabel: 'Gula Pasir',
                    quantity: 1,
                    unitLabel: null,
                    checked: false,
                    note: null,
                    addedAt: '2026-12-01T00:00:00.000Z',
                  },
                  {
                    localId: 'hero-cta-2',
                    kind: 'custom',
                    customLabel: 'Garam Dapur',
                    quantity: 1,
                    unitLabel: null,
                    checked: false,
                    note: null,
                    addedAt: '2026-12-01T00:00:00.000Z',
                  },
                ],
              }
              window.localStorage.setItem(key, JSON.stringify(store))
              window.dispatchEvent(new CustomEvent('rumaq:guest-store-changed'))
            }, GUEST_STORE_KEY)
            await expect(
              page.getByRole('link', { name: locale === 'id' ? 'Favorit (1)' : 'Favorites (1)' })
            ).toBeVisible()
          }

          const geometry = await readHeroGeometry(page)
          expect(geometry, 'hero mascot geometry missing').not.toBeNull()
          if (!geometry) {
            return
          }
          expectHeroGeometry(geometry)
          if (width === 390) {
            expectH1SingleLine(geometry)
          }
          if (variant === 'date+cta') {
            expect(geometry.chip?.text).toBe(locale === 'id' ? 'Selasa, 1 Des' : 'Tuesday 1 Dec')
            expect(geometry.chip?.clearRect).not.toBeNull()
            expect(geometry.chip?.xIconRect).not.toBeNull()
          } else {
            expect(geometry.chip?.text).toBe(locale === 'id' ? 'Pilih tanggal' : 'Pick a date')
            expect(geometry.chip?.clearRect).toBeNull()
          }
        })
      }
    }
  }

  for (const width of [320, 393] as const) {
    for (const locale of ['id', 'en'] as const) {
      for (const variant of ['default', 'selected-date'] as const) {
        test(`Home hero actions stay on one row below proof at ${width}px (${locale}, ${variant}) (#1161)`, async ({
          page,
        }) => {
          await page.setViewportSize({ width, height: 844 })
          const url =
            variant === 'selected-date' ? '/?fixture=one&date=2026-12-01' : '/?fixture=one'
          await gotoWithLocale(page, url, locale)
          await seedHeroActions(page)

          const watchLabel = locale === 'id' ? 'Favorit (1)' : 'Favorites (1)'
          await expect(page.getByRole('link', { name: watchLabel })).toBeVisible()
          // Belanja is the bottom tab's job (owner review 2026-12-27): the two
          // unchecked items seedHeroActions writes add no hero pill.
          await expect(
            page.getByRole('link', { name: locale === 'id' ? 'Belanja (2)' : 'Shopping (2)' })
          ).toHaveCount(0)

          const geometry = await readHeroActionsGeometry(page)
          expect(geometry, 'hero actions geometry missing').not.toBeNull()
          if (!geometry) {
            return
          }
          expect(geometry.flowRootClass).toContain('flow-root')
          expect(geometry.actionsRowClass).toContain('flex-wrap')
          expect(geometry.actionsRowClass).toContain('justify-start')
          expect(geometry.actionsRowClass).not.toContain('justify-between')
          expect(['flex-start', 'flow-start', 'start']).toContain(geometry.actionsJustify)
          // The actions row starts below the full 80px mascot band and below
          // the last-checked proof line.
          expect(geometry.actionsRow.top).toBeGreaterThanOrEqual(geometry.mascot.bottom - 0.5)
          expect(geometry.actionsRow.top).toBeGreaterThanOrEqual(geometry.proof.bottom - 0.5)
          // One row at 320 and 393 (owner review 2026-12-27): the date chip
          // starts at the left edge and the pills sit to its right on the same
          // line. The chip is 46px tall and the pill 44px, so their tops differ
          // by 1px; the date label may wrap inside the chip, the row may not.
          expect(Math.abs(geometry.chip.left - geometry.actionsRow.left)).toBeLessThanOrEqual(1)
          expect(Math.abs(geometry.chip.top - geometry.group.top)).toBeLessThanOrEqual(1.5)
          expect(geometry.chip.right).toBeLessThanOrEqual(geometry.group.left + 0.5)
          expect(geometry.actionsRow.height).toBeLessThan(60)
          expect(geometry.groupParentIsActionsRow).toBe(true)
          expect(geometry.order).toEqual(['/watchlist'])
          expect(geometry.shoppingInHero).toBe(false)
          expect(geometry.watchText).toBe(watchLabel)
          expect(geometry.watchIconClass).toContain('lucide-heart')
          expect(geometry.watch.right).toBeLessThanOrEqual(geometry.actionsRow.right + 0.5)
          expect(geometry.watch.height).toBeGreaterThanOrEqual(44)
          expect(geometry.watch.width).toBeGreaterThanOrEqual(44)
          expect(intersects(geometry.watch, geometry.mascot)).toBe(false)
          expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
        })
      }
    }
  }

  for (const locale of ['id', 'en'] as const) {
    test(`Home hero actions share one row at 1440px (${locale}) (#1161)`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await gotoWithLocale(page, '/?fixture=one&date=2026-12-01', locale)
      await seedHeroActions(page)

      const watchLabel = locale === 'id' ? 'Favorit (1)' : 'Favorites (1)'
      await expect(page.getByRole('link', { name: watchLabel })).toBeVisible()
      await expect(
        page.getByRole('link', { name: locale === 'id' ? 'Belanja (2)' : 'Shopping (2)' })
      ).toHaveCount(0)

      const geometry = await readHeroActionsGeometry(page)
      expect(geometry, 'hero actions geometry missing').not.toBeNull()
      if (!geometry) {
        return
      }
      expect(['flex-start', 'flow-start', 'start']).toContain(geometry.actionsJustify)
      expect(Math.abs(geometry.chip.top - geometry.group.top)).toBeLessThanOrEqual(1.5)
      expect(geometry.chip.right).toBeLessThanOrEqual(geometry.group.left + 0.5)
      expect(geometry.watch.right).toBeLessThanOrEqual(geometry.actionsRow.right + 0.5)
      expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
    })
  }

  for (const locale of ['id', 'en'] as const) {
    test(`Home hero production-like 312 count stays one line beside mascot at 390x844 (${locale}) (#1161)`, async ({
      page,
    }) => {
      const fixture = getCatalogFixture('partial-total')
      const home =
        fixture.homeByRegion[FIXTURE_REGION_JKT_ID] ?? Object.values(fixture.homeByRegion)[0]
      expect(home).toBeDefined()
      const payload = {
        ...home,
        scope: { ...home!.scope, verifiedOfferCount: 312 },
      }
      await page.route('**/api/v1/meta*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(fixture.meta),
        })
      })
      await page.route('**/api/v1/home*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(payload),
        })
      })
      await page.setViewportSize({ width: 390, height: 844 })
      await gotoWithLocale(page, '/', locale)

      await expect(page.getByTestId('home-hero-count')).toHaveText(
        locale === 'id' ? '312 promo' : '312 promos'
      )
      const geometry = await readHeroGeometry(page)
      expect(geometry, 'hero geometry missing').not.toBeNull()
      if (!geometry) {
        return
      }
      expectHeroGeometry(geometry)
      expectH1SingleLine(geometry)
    })
  }

  for (const width of [320, 390, 1440] as const) {
    for (const locale of ['id', 'en'] as const) {
      test(`Home Favorit is first and matches a keyword via offers at ${width}px (${locale}) (#1161)`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 })
        await gotoWithLocale(page, '/?fixture=partial-total', locale)

        const watchTitle = locale === 'id' ? 'Favorit' : 'Watchlist'
        const topDiscountTitle = locale === 'id' ? 'Diskon terbesar' : 'Biggest discounts'
        await expect(page.getByRole('heading', { name: watchTitle })).toHaveCount(0)
        const headingsWithoutWatch = await page.locator('main h2').allTextContents()
        expect(headingsWithoutWatch[0]).toBe(topDiscountTitle)

        await page.evaluate(
          ({ key, keyword, keywordNormalized }) => {
            const raw = window.localStorage.getItem(key)
            const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
            parsed.schemaVersion = 1
            parsed.retailerRegionId = null
            parsed.watchlistItems = [
              {
                localId: 'e2e-watch-kw',
                kind: 'keyword',
                keyword,
                keywordNormalized,
                addedAt: '2026-12-01T00:00:00.000Z',
              },
            ]
            parsed.shoppingList = parsed.shoppingList ?? {
              updatedAt: '2026-12-01T00:00:00.000Z',
              items: [],
            }
            window.localStorage.setItem(key, JSON.stringify(parsed))
            window.dispatchEvent(new CustomEvent('rumaq:guest-store-changed'))
          },
          { key: GUEST_STORE_KEY, keyword: 'minyak goreng', keywordNormalized: 'minyak goreng' }
        )

        const watchHeading = page.getByRole('heading', { name: watchTitle })
        await expect(watchHeading).toBeVisible()
        const watchSection = page.locator('section[aria-labelledby="home-watchlist-heading"]')
        await expect(watchSection.getByText('Sania Minyak Goreng Pouch').first()).toBeVisible()
        await expect(watchSection.getByTestId('offer-watch-keyword')).toHaveCount(0)
        await expect(watchSection.locator('[data-testid="offer-tile"] .lucide-heart')).toHaveCount(
          0
        )
        await expect(
          watchSection.getByText(
            locale === 'id'
              ? 'Belum ada promo cocok untuk favoritmu saat ini.'
              : 'No active promos match your watchlist right now.'
          )
        ).toHaveCount(0)

        expect((await page.locator('main h2').allTextContents()).slice(0, 4)).toEqual([
          watchTitle,
          topDiscountTitle,
          locale === 'id' ? 'Terbaru' : 'Latest',
          locale === 'id' ? 'Brosur Aktif' : 'Active Brochures',
        ])

        const geometry = await page.evaluate(() => {
          const round = (value: number) => +value.toFixed(2)
          const toRect = (rect: DOMRect) => ({
            left: round(rect.left),
            right: round(rect.right),
            top: round(rect.top),
            bottom: round(rect.bottom),
            width: round(rect.width),
            height: round(rect.height),
          })
          const hero = document.querySelector('[aria-labelledby="home-hero-heading"]')
          const watch = document.querySelector('section[aria-labelledby="home-watchlist-heading"]')
          const discount = document.querySelector(
            'section[aria-labelledby="home-top-discount-heading"]'
          )
          const newly = document.querySelector(
            'section[aria-labelledby="home-newly-approved-heading"]'
          )
          const watchGrid = watch?.querySelector('div.grid')
          const discountGrid = discount?.querySelector('div.grid')
          const newlyGrid = newly?.querySelector('div.grid')
          const tile = watch?.querySelector('[data-testid="offer-tile"]')
          if (
            !hero ||
            !watch ||
            !discount ||
            !newly ||
            !watchGrid ||
            !discountGrid ||
            !newlyGrid ||
            !tile
          ) {
            return null
          }
          return {
            hero: toRect(hero.getBoundingClientRect()),
            watch: toRect(watch.getBoundingClientRect()),
            discount: toRect(discount.getBoundingClientRect()),
            newly: toRect(newly.getBoundingClientRect()),
            watchGridColumns: window.getComputedStyle(watchGrid).gridTemplateColumns,
            discountGridColumns: window.getComputedStyle(discountGrid).gridTemplateColumns,
            newlyGridColumns: window.getComputedStyle(newlyGrid).gridTemplateColumns,
            tile: toRect(tile.getBoundingClientRect()),
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })
        expect(geometry, 'watch section geometry missing').not.toBeNull()
        if (!geometry) {
          return
        }
        expect(geometry.watch.top).toBeGreaterThanOrEqual(geometry.hero.bottom)
        expect(geometry.discount.top).toBeGreaterThanOrEqual(geometry.watch.bottom)
        expect(geometry.newly.top).toBeGreaterThanOrEqual(geometry.discount.bottom)
        expect(geometry.watchGridColumns).toBe(geometry.newlyGridColumns)
        expect(geometry.discountGridColumns).toBe(geometry.newlyGridColumns)
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
      })
    }
  }

  for (const width of [360, 390] as const) {
    for (const locale of ['id', 'en'] as const) {
      test(`Home Favorit shows guest product and keyword watch matches outside the Home rails at ${width}px (${locale}) (#1120)`, async ({
        page,
      }) => {
        const fixture = getCatalogFixture('two-region')
        const home =
          fixture.homeByRegion[FIXTURE_REGION_JKT_ID] ?? Object.values(fixture.homeByRegion)[0]
        expect(home).toBeDefined()
        const homePayload = {
          ...home!,
          topDiscount: [],
          endingSoon: [OFFER_MEMBER_DUAL],
          newlyApproved: [],
          campaigns: [],
        }
        await page.route('**/api/v1/meta*', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(fixture.meta),
          })
        })
        await page.route('**/api/v1/home*', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(homePayload),
          })
        })
        await page.route('**/api/v1/offers*', async (route) => {
          const requestUrl = new URL(route.request().url())
          const matchesProduct = requestUrl.searchParams.get('productId') === OFFER_SANIA.product.id
          const matchesKeyword = requestUrl.searchParams.get('q') === 'minyak goreng'
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ...fixture.offersByRegion[FIXTURE_REGION_JKT_ID],
              items: matchesProduct || matchesKeyword ? [OFFER_SANIA] : [],
            }),
          })
        })

        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, '/', locale)
        await page.evaluate(
          ({ key, productId }) => {
            const raw = window.localStorage.getItem(key)
            const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
            parsed.schemaVersion = 1
            parsed.watchlistItems = [
              {
                localId: 'e2e-watch-product',
                kind: 'product',
                productId,
                addedAt: '2026-12-01T00:00:00.000Z',
              },
              {
                localId: 'e2e-watch-keyword',
                kind: 'keyword',
                keyword: 'minyak goreng',
                keywordNormalized: 'minyak goreng',
                addedAt: '2026-12-01T00:00:01.000Z',
              },
            ]
            parsed.shoppingList = parsed.shoppingList ?? {
              updatedAt: '2026-12-01T00:00:00.000Z',
              items: [],
            }
            window.localStorage.setItem(key, JSON.stringify(parsed))
            window.dispatchEvent(new CustomEvent('rumaq:guest-store-changed'))
          },
          { key: GUEST_STORE_KEY, productId: OFFER_SANIA.product.id }
        )

        const watchTitle = locale === 'id' ? 'Favorit' : 'Watchlist'
        await expect(page.getByRole('heading', { name: watchTitle })).toBeVisible()
        const watchSection = page.locator('section[aria-labelledby="home-watchlist-heading"]')
        await expect(watchSection.getByText('Sania Minyak Goreng Pouch').first()).toBeVisible()
        await expect(
          watchSection.getByText(
            locale === 'id'
              ? 'Belum ada promo cocok untuk favoritmu saat ini.'
              : 'No active promos match your watchlist right now.'
          )
        ).toHaveCount(0)
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        )
        expect(overflow).toBeLessThanOrEqual(0)
      })
    }
  }

  for (const width of [320, 390] as const) {
    for (const locale of ['id', 'en'] as const) {
      test(`Home image card moves the discount pill into the badge row, keeps a 32px add slab with a 44px hit box, and leaves the single-store media clear at ${width}px (${locale}) (#1161)`, async ({
        page,
      }) => {
        const fixture = getCatalogFixture('one')
        const home =
          fixture.homeByRegion[FIXTURE_REGION_JKT_ID] ?? Object.values(fixture.homeByRegion)[0]
        expect(home).toBeDefined()
        const payload = {
          ...home!,
          topDiscount: [],
          endingSoon: [],
          newlyApproved: [OFFER_ILLUSTRATIVE_WITH_BBOX],
          campaigns: [],
          scope: {
            ...home!.scope,
            verifiedOfferCount: 1,
            productCount: 1,
            validUntil: OFFER_ILLUSTRATIVE_WITH_BBOX.validUntilInclusive,
          },
        }
        await page.route('**/api/v1/meta*', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(fixture.meta),
          })
        })
        await page.route('**/api/v1/home*', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(payload),
          })
        })
        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, '/', locale)

        const tile = page.getByTestId('offer-tile')
        await expect(tile).toBeVisible()
        await expect(tile).toHaveClass(/a1-card/)
        const addButton = tile.getByRole('button', {
          name: locale === 'id' ? 'Tambah ke Belanja' : 'Add to Shopping',
        })
        await expect(addButton).toBeVisible()
        // The illustrative-photo badge is retired from OfferTile; the packshot
        // still renders. Owner refinement: the discount pill and expiry badge
        // sit in the badge row under the price, and the single-store media
        // carries no overlay.
        await expect(tile.getByTestId('illustrative-photo-badge')).toHaveCount(0)
        await expect(tile.getByTestId('offer-evidence-badge')).toHaveCount(0)
        await expect(tile.locator('img')).toHaveCount(1)
        const discountPill = tile.locator('.a1-gold-pill')
        await expect(discountPill).toHaveCount(1)
        await expect(discountPill).toBeVisible()
        const expiryBadge = tile.getByTestId('expiry-badge')
        await expect(expiryBadge).toBeVisible()
        await expect(expiryBadge).toHaveCount(1)
        await expect(expiryBadge).toHaveText(
          locale === 'id' ? /^(\d+ hari|Besok|Hari ini)$/ : /^(\d+ days|Tomorrow|Today)$/
        )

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
          const tileEl = document.querySelector('[data-testid="offer-tile"]')
          const button = tileEl?.querySelector('button[aria-pressed]') ?? null
          const pill = tileEl?.querySelector('.a1-gold-pill') ?? null
          const expiry = tileEl?.querySelector('[data-testid="expiry-badge"]') ?? null
          const media = tileEl?.querySelector('a')?.firstElementChild ?? null
          const price = tileEl?.querySelector('.text-berry-deep') ?? null
          const coverImg = tileEl?.querySelector('img') ?? null
          const after = button ? window.getComputedStyle(button, '::after') : null
          // True when the topmost element at the exact offset from the button
          // centre is the button itself (its ::after hit box counts as the button).
          const hitAt = (dx: number, dy: number) => {
            if (!button) {
              return null
            }
            const rect = button.getBoundingClientRect()
            const cx = rect.left + rect.width / 2
            const cy = rect.top + rect.height / 2
            return document.elementFromPoint(cx + dx, cy + dy) === button
          }
          const sectionHeading = document.getElementById('home-newly-approved-heading')
          const sectionIcon = sectionHeading?.previousElementSibling ?? null
          return {
            tile: toRect(tileEl),
            media: toRect(media),
            mediaPositionedOverlays: media?.querySelectorAll('.absolute').length ?? -1,
            mediaPillCount: media?.querySelectorAll('.a1-gold-pill').length ?? -1,
            addButton: toRect(button),
            addButtonHitBox: after
              ? { position: after.position, width: after.width, height: after.height }
              : null,
            hitOnSlab: hitAt(0, 0),
            // The 32px slab spans ±16px from centre; the 44px hit box spans ±22px.
            hitInHitBoxLeftOfSlab: hitAt(-19, 0),
            hitBeyondHitBoxLeftOfSlab: hitAt(-25, 0),
            expiry: toRect(expiry),
            expiryRow: toRect(expiry?.parentElement ?? null),
            price: toRect(price),
            priceRow: toRect(price?.parentElement ?? null),
            expiryRowClass: expiry?.parentElement?.getAttribute('class') ?? null,
            discountPill: toRect(pill),
            discountPillInBadgeRow: Boolean(
              pill && expiry && pill.parentElement === expiry.parentElement
            ),
            coverImg: toRect(coverImg),
            illustrativeCount:
              tileEl?.querySelectorAll('[data-testid="illustrative-photo-badge"]').length ?? -1,
            addButtonText: (button?.textContent ?? '').trim(),
            addButtonIconClass: button?.querySelector('svg')?.getAttribute('class') ?? null,
            addButtonClassName: button?.getAttribute('class') ?? null,
            addButtonBg: button ? window.getComputedStyle(button).backgroundColor : null,
            addButtonColor: button ? window.getComputedStyle(button).color : null,
            addButtonBorderColor: button ? window.getComputedStyle(button).borderTopColor : null,
            sectionIconClass: sectionIcon?.getAttribute('class') ?? null,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })

        expect(geometry.tile, 'offer tile missing').not.toBeNull()
        expect(geometry.media, 'offer media block missing').not.toBeNull()
        expect(geometry.addButton, 'add button missing').not.toBeNull()
        expect(geometry.expiry, 'expiry badge missing').not.toBeNull()
        expect(geometry.price, 'promo price missing').not.toBeNull()
        expect(geometry.discountPill, 'discount pill missing').not.toBeNull()
        if (
          !geometry.tile ||
          !geometry.media ||
          !geometry.addButton ||
          !geometry.expiry ||
          !geometry.price ||
          !geometry.discountPill
        ) {
          return
        }

        // The illustrative badge is gone; the real image still fills the media.
        expect(geometry.illustrativeCount).toBe(0)
        expect(geometry.coverImg).not.toBeNull()

        // Quiet porcelain icon-only add button (owner refinement 2026-12-27):
        // `.a1-card-add` espresso ShoppingBasket, not gold, drawn as a 32×32 slab
        // so the image stays visible while the hit box stays 44×44.
        expect(geometry.addButtonText).toBe('')
        expect(geometry.addButtonIconClass).toContain('lucide-shopping-basket')
        expect(geometry.addButtonIconClass).toContain('h-5')
        expect(geometry.addButtonIconClass).toContain('w-5')
        expect(geometry.addButtonClassName).toContain('a1-card-add')
        expect(geometry.addButtonClassName).not.toContain('a1-gold-cta')
        expect(geometry.addButtonBg).toBe('rgba(255, 252, 247, 0.94)')
        expect(geometry.addButtonColor).toBe('rgb(33, 28, 25)')
        expect(geometry.addButtonBorderColor).toBe('rgba(141, 127, 115, 0.55)')
        expect(Math.abs(geometry.addButton.width - 32)).toBeLessThanOrEqual(0.5)
        expect(Math.abs(geometry.addButton.height - 32)).toBeLessThanOrEqual(0.5)
        expect(geometry.addButtonHitBox).toEqual({
          position: 'absolute',
          width: '44px',
          height: '44px',
        })
        expect(geometry.hitOnSlab).toBe(true)
        // 3px outside the 32px slab edge is still the button (inside the 44px
        // `::after` hit box); 3px outside the hit box is not.
        expect(geometry.hitInHitBoxLeftOfSlab).toBe(true)
        expect(geometry.hitBeyondHitBoxLeftOfSlab).toBe(false)
        expect(geometry.sectionIconClass).toContain('text-white')
        expect(geometry.sectionIconClass).not.toContain('text-gold')

        // With one store enabled the media carries no positioned overlay at
        // all; the discount pill has moved into the body badge row.
        expect(geometry.mediaPositionedOverlays).toBe(0)
        expect(geometry.mediaPillCount).toBe(0)
        expect(geometry.discountPillInBadgeRow).toBe(true)

        // Expiry and discount sit in the body, directly under the price row
        // (never on the media), as the brochure card places them. The badge
        // row keeps its 7px gap even when the cards are narrow enough to wrap
        // the price/badges.
        expect(geometry.expiryRowClass).toContain('mt-[7px]')
        const expiryGap =
          (geometry.expiryRow?.top ?? 0) - (geometry.priceRow?.bottom ?? Number.POSITIVE_INFINITY)
        expect(expiryGap).toBeGreaterThanOrEqual(6.5)
        expect(expiryGap).toBeLessThanOrEqual(7.5)
        expect(geometry.expiry.top).toBeGreaterThanOrEqual(geometry.price.bottom)
        expect(geometry.expiry.top).toBeGreaterThanOrEqual(geometry.media.bottom)
        expect(geometry.expiry.left).toBeGreaterThanOrEqual(geometry.media.left)
        expect(geometry.expiry.right).toBeLessThanOrEqual(geometry.tile.right)
        expect(geometry.discountPill.top).toBeGreaterThanOrEqual(geometry.media.bottom)
        expect(geometry.discountPill.left).toBeGreaterThanOrEqual(geometry.media.left)
        expect(geometry.discountPill.right).toBeLessThanOrEqual(geometry.tile.right)

        // Everything stays inside the card.
        for (const overlay of [geometry.addButton, geometry.expiry, geometry.discountPill]) {
          expect(overlay.left).toBeGreaterThanOrEqual(geometry.tile.left)
          expect(overlay.right).toBeLessThanOrEqual(geometry.tile.right)
          expect(overlay.top).toBeGreaterThanOrEqual(geometry.tile.top)
          expect(overlay.bottom).toBeLessThanOrEqual(geometry.tile.bottom)
        }
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
      })
    }
  }

  for (const { locale, date, label } of LONG_SELECTED_DATES) {
    test(`Home hero selected date chip keeps "${label}" clear of × and mascot at 320px (${locale}) (#1104 A1)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 320, height: 844 })
      await gotoWithLocale(page, `/?fixture=one&date=${date}`, locale)

      await expect(page.getByTestId('home-hero-count')).toContainText(
        locale === 'id' ? 'promo' : 'promos'
      )
      await expect(page.getByTestId('home-hero-count')).not.toContainText(
        locale === 'id' ? 'terverifikasi' : 'verified'
      )
      await expect(page.locator('[aria-labelledby="home-hero-heading"] p')).toHaveCount(2)
      const clearButton = page.getByRole('button', {
        name: locale === 'id' ? 'Semua promo aktif' : 'All active promos',
      })
      await expect(clearButton).toBeVisible()

      const geometry = await readHeroGeometry(page)
      expect(geometry, 'hero geometry missing').not.toBeNull()
      if (!geometry) {
        return
      }
      expectHeroGeometry(geometry)
      expect(geometry.chip?.text).toBe(label)
      expect(geometry.chip?.clearRect).not.toBeNull()
      expect(geometry.chip?.xIconRect).not.toBeNull()
      // The full-width actions row now gives the longest weekday label the
      // 256px content width at 320px, so it stays on one line.
      expect(geometry.chip?.labelLines.length).toBe(1)

      // Tapping the end of the last date line opens the picker, not clear ×.
      const chip = geometry.chip
      if (!chip) {
        return
      }
      const lastLine = chip.labelLines[chip.labelLines.length - 1]
      await page.mouse.click(lastLine.right - 1, (lastLine.top + lastLine.bottom) / 2)
      await expect(page.getByRole('dialog')).toBeVisible()
      expect(new URL(page.url()).searchParams.get('date')).toBe(date)
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)

      await clearButton.click()
      await expect(
        page.getByRole('button', { name: locale === 'id' ? 'Pilih tanggal' : 'Pick a date' })
      ).toBeVisible()
      expect(new URL(page.url()).searchParams.get('date')).toBeNull()
    })
  }
})
