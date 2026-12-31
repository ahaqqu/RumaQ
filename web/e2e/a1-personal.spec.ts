import { expect, test } from '@playwright/test'
import { getCatalogFixture } from '../src/fixtures'
import {
  OFFER_BUNDLE_MEMBER_ONLY,
  OFFER_MEMBER_DUAL,
  OFFER_MULTI_BUY,
  OFFER_SANIA,
} from '../src/fixtures/catalog-fixtures'
import { readDeviceLineGeometry, readPersonalHeaderGeometry } from './a1-helpers'
import { E2E_LOCALES, GUEST_STORE_KEY, gotoWithLocale, seedSignedInHint } from './helpers'
import { copy } from './i18n'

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
        const deleteButton = article?.parentElement?.querySelector('button[aria-label^="Hapus"]')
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

  test('retailer-only supermarket chip and Besok expiry stay on one line at 320', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-12-03T03:00:00Z') })
    // Favorit rows show the store chip only when the region has ≥2 enabled
    // stores (same rule as OfferTile), read from the public meta query.
    const longStoreOffer = {
      ...OFFER_SANIA,
      offerId: '01930000-0000-7000-8000-000000009001',
      storeSourceId: '01930000-0000-7000-8000-000000000101',
      storeName: 'Superindo (Jabodetabek-Palembang)',
      retailerName: 'Superindo',
      retailerSlug: 'superindo',
      prices: [{ basis: 'shelf', amount: '32900' }],
      referenceAmount: '48900',
      validUntilInclusive: '2026-12-04',
      quantityLimit: null,
    }
    const secondStoreOffer = {
      ...OFFER_SANIA,
      offerId: '01930000-0000-7000-8000-000000009002',
      storeSourceId: '01930000-0000-7000-8000-000000000102',
      storeName: 'Indomaret',
      retailerName: 'Indomaret',
      retailerSlug: 'indomaret',
      prices: [{ basis: 'shelf', amount: '33900' }],
      referenceAmount: '45900',
      validUntilInclusive: '2026-12-04',
      quantityLimit: null,
    }
    await page.route('**/api/v1/offers*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [longStoreOffer, secondStoreOffer],
          pageInfo: { hasMore: false, nextCursor: null, limit: 3 },
          meta: {
            asOf: '2026-12-03',
            nextTransitionAt: '2026-12-03T17:00:00.000Z',
            totalVerifiedInScope: 1,
            lastCheckedAt: '2026-12-03T02:15:00.000Z',
            enabledPublicStoreCount: 2,
          },
        }),
      })
    })
    const twoStoreMeta = { ...getCatalogFixture('partial-total').meta, enabledPublicStoreCount: 2 }
    await page.route('**/api/v1/meta*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(twoStoreMeta),
      })
    })
    const seededStore = {
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'watch-long-store-line',
          kind: 'product',
          productId: OFFER_SANIA.product.id,
          displaySnapshot: {
            brand: OFFER_SANIA.product.brand,
            name: OFFER_SANIA.product.name,
            sizeLabel: OFFER_SANIA.product.sizeLabel,
          },
          addedAt: '2026-12-03T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-03T00:00:00.000Z', items: [] },
    }
    await page.addInitScript(
      ({ key, store }) => {
        window.localStorage.setItem(key, JSON.stringify(store))
      },
      { key: GUEST_STORE_KEY, store: seededStore }
    )

    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await gotoWithLocale(page, '/watchlist', 'id')
      await expect(page.getByText('Super Indo', { exact: true })).toBeVisible()
      await expect(page.getByText('Super Indo…')).toHaveCount(0)
      await expect(page.getByText('Superindo (Jabodetabek-Palembang)')).toHaveCount(0)
      await expect(page.getByTestId('expiry-badge')).toHaveText('Besok')
      await expect(page.getByText('Termurah dari 2 toko')).toBeVisible()

      const geometry = await page.evaluate(() => {
        const article = document.querySelector('main#main-content article')
        const storeLabel = Array.from(article?.querySelectorAll('span') ?? []).find(
          (el) =>
            el.textContent?.trim() === 'Super Indo' && el.classList.contains('whitespace-nowrap')
        )
        const storeChip = storeLabel?.parentElement
        const expiry = article?.querySelector('[data-testid="expiry-badge"]')
        if (!article || !storeChip || !expiry) return null
        const rect = (el: Element) => {
          const box = el.getBoundingClientRect()
          return { left: box.left, right: box.right, top: box.top, bottom: box.bottom }
        }
        return {
          storeChip: rect(storeChip),
          expiry: rect(expiry),
        }
      })
      expect(geometry, `missing chip geometry at ${width}px`).not.toBeNull()
      if (!geometry) continue
      expect(
        Math.abs(geometry.storeChip.top - geometry.expiry.top),
        `store chip and Besok expiry wrapped onto separate lines at ${width}px`
      ).toBeLessThanOrEqual(0.5)
      expect(geometry.expiry.left).toBeGreaterThanOrEqual(geometry.storeChip.right)
    }
  })

  for (const locale of E2E_LOCALES) {
    test(`Personal tab titles stay accessible: Belanja and Favorit restore from sm up, Profil stays visually hidden at every width (${locale}) (#1161)`, async ({
      page,
    }) => {
      const routes = [
        {
          path: '/shopping?fixture=partial-total',
          title: locale === 'id' ? 'Daftar Belanja' : 'Shopping List',
          summaryLabel:
            locale === 'id' ? 'Perkiraan total terverifikasi' : 'Verified estimated subtotal',
          hasSegment: true,
          restoresHeader: true,
        },
        {
          path: '/watchlist',
          title: locale === 'id' ? 'Favorit & Pantauan' : 'Watchlist',
          hasSegment: true,
          restoresHeader: true,
        },
        {
          // Owner refinement 2026-12-27: the Profil title + subtitle stay out of
          // the layout at every width — the bottom tab already names the page.
          path: '/profile?fixture=partial-total',
          title: locale === 'id' ? 'Profil & Pengaturan' : 'Profile & Settings',
          hasSegment: false,
          restoresHeader: false,
        },
      ]

      const assertGuestProfile = async () => {
        // The sign-in provider name is internal: user-facing copy says "Login"
        // (owner refinement 2026-12-27).
        const signInTitle = locale === 'id' ? 'Login untuk sinkronisasi' : 'Log in to sync'
        const signInCta = locale === 'id' ? 'Login' : 'Log in'
        const continueText = locale === 'id' ? 'Lanjut tanpa login' : 'Continue without logging in'
        const guestBenefit1 =
          locale === 'id'
            ? 'Simpan Favorit dan Daftar Belanja agar tidak hilang saat ganti perangkat.'
            : 'Keep your Watchlist and Shopping List backed up when switching devices.'
        const guestBenefit2 =
          locale === 'id'
            ? 'Pilihan wilayah dan bahasa otomatis mengikuti akunmu.'
            : 'Automatically apply your preferred region and language.'
        const removedGuestTitle = locale === 'id' ? 'Mode Tamu (Lokal)' : 'Guest Mode (Local)'
        const removedGuestSubtitle = locale === 'id' ? 'Sinkronkan Favorit' : 'Sync your Watchlist'
        const memberHint =
          locale === 'id'
            ? 'Pilih harga yang ditampilkan di kartu produk dan Daftar Belanja.'
            : 'Choose which price is shown on product cards and in your shopping list.'
        const cardModeHint =
          locale === 'id' ? 'Berlaku di perangkat ini.' : 'Applies on this device.'
        const memberHelpName = locale === 'id' ? 'Informasi tipe harga' : 'Price type information'
        const cardModeHelpName =
          locale === 'id' ? 'Informasi tampilan kartu' : 'Card view information'
        const memberDialogName = locale === 'id' ? 'Tipe harga' : 'Price type'
        const cardDialogName = locale === 'id' ? 'Tampilan kartu' : 'Card view'
        const closeName = locale === 'id' ? 'Tutup' : 'Close'

        // Compact sign-in card (owner refinement 2026-12-30): the guest-mode
        // summary section and subtitle are gone — only the h2 heading, two
        // benefit bullets and the gold sign-in CTA remain, with the sign-in
        // CTA as the only link and no continue-without-login detour.
        const guestHeading = page.getByRole('heading', { level: 2, name: signInTitle })
        await expect(guestHeading).toHaveCount(1)
        const guestPanel = guestHeading.locator('xpath=ancestor::section[1]')
        await expect(guestPanel).toHaveClass(/a1-panel/)
        await expect(guestPanel.getByRole('heading', { level: 3 })).toHaveCount(0)
        await expect(page.getByText(removedGuestTitle)).toHaveCount(0)
        await expect(page.getByText(removedGuestSubtitle)).toHaveCount(0)
        const guestBenefits = guestPanel.getByRole('listitem')
        await expect(guestBenefits).toHaveCount(2)
        await expect(guestBenefits.nth(0)).toHaveText(guestBenefit1)
        await expect(guestBenefits.nth(1)).toHaveText(guestBenefit2)
        const signInLink = guestPanel.getByRole('link', { name: signInCta, exact: true })
        await expect(signInLink).toHaveCount(1)
        await expect(signInLink).toHaveClass(/a1-gold-cta/)
        await expect(page.getByText(/AutQ/i)).toHaveCount(0)
        await expect(page.getByText(continueText)).toHaveCount(0)
        await expect(page.getByRole('link', { name: new RegExp(continueText, 'i') })).toHaveCount(0)

        // Preference hints are popup-only, opened by compact 24px question-mark
        // buttons whose transparent ::after keeps a 44px touch target.
        await expect(page.getByText(memberHint)).toHaveCount(0)
        await expect(page.getByText(cardModeHint)).toHaveCount(0)
        const memberHelp = page.getByRole('button', { name: memberHelpName })
        const cardModeHelp = page.getByRole('button', { name: cardModeHelpName })
        await expect(memberHelp).toBeVisible()
        await expect(cardModeHelp).toBeVisible()
        for (const help of [memberHelp, cardModeHelp]) {
          await expect(help.locator('svg.lucide-circle-help')).toHaveCount(1)
          await expect(help).toHaveClass(/\bh-6\b/)
          await expect(help).toHaveClass(/\bw-6\b/)
          await expect(help).not.toHaveClass(/\bh-11\b/)
          const helpLabel = await help.getAttribute('aria-label')
          const box = await help.boundingBox()
          expect(box?.width ?? 0, `help visual width for ${helpLabel}`).toBeGreaterThanOrEqual(23.5)
          expect(box?.width ?? 0, `help visual width for ${helpLabel}`).toBeLessThanOrEqual(24.5)
          expect(box?.height ?? 0, `help visual height for ${helpLabel}`).toBeGreaterThanOrEqual(
            23.5
          )
          expect(box?.height ?? 0, `help visual height for ${helpLabel}`).toBeLessThanOrEqual(24.5)
          const hitBox = await help.evaluate((el) => {
            const rect = el.getBoundingClientRect()
            const style = window.getComputedStyle(el, '::after')
            const px = (value: string | null | undefined) => {
              const match = /^(-?[\d.]+)px$/.exec((value ?? '').trim())
              return match ? Number(match[1]) : null
            }
            const left = px(style.left)
            const right = px(style.right)
            const top = px(style.top)
            const bottom = px(style.bottom)
            if (left === null || right === null || top === null || bottom === null) {
              return null
            }
            return {
              width: rect.width - left - right,
              height: rect.height - top - bottom,
            }
          })
          expect(hitBox, `help hit box for ${helpLabel}`).not.toBeNull()
          expect(hitBox?.width ?? 0, `help hit width for ${helpLabel}`).toBeGreaterThanOrEqual(43.5)
          expect(hitBox?.height ?? 0, `help hit height for ${helpLabel}`).toBeGreaterThanOrEqual(
            43.5
          )
        }
        await memberHelp.click()
        const memberDialog = page.getByRole('dialog', { name: memberDialogName })
        await expect(memberDialog).toBeVisible()
        await expect(memberDialog.getByText(memberHint)).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(memberDialog).toHaveCount(0)
        await expect(memberHelp).toBeFocused()
        await memberHelp.click()
        await expect(memberDialog).toBeVisible()
        await page.mouse.click(4, 4)
        await expect(memberDialog).toHaveCount(0)
        await expect(memberHelp).toBeFocused()
        await cardModeHelp.click()
        const cardDialog = page.getByRole('dialog', { name: cardDialogName })
        await expect(cardDialog).toBeVisible()
        await expect(cardDialog.getByText(cardModeHint)).toBeVisible()
        await cardDialog.getByRole('button', { name: closeName }).first().click()
        await expect(cardDialog).toHaveCount(0)
        await expect(cardModeHelp).toBeFocused()
        await cardModeHelp.click()
        await expect(cardDialog).toBeVisible()
        await cardDialog.getByRole('button', { name: closeName }).last().click()
        await expect(cardDialog).toHaveCount(0)
        await expect(cardModeHelp).toBeFocused()

        // Guest clear-local is a soft-berry trigger on its own row inside the
        // Privasi & Atribusi panel, below the Privasi/Kredit links.
        const clearButton = page.getByRole('button', {
          name: copy(locale, 'profile.clearLocalCta'),
        })
        await expect(clearButton).toBeVisible()
        const clearContext = await clearButton.evaluate((el) => {
          const style = window.getComputedStyle(el)
          const rect = el.getBoundingClientRect()
          let node = el.parentElement
          let panelAncestor = false
          while (node && node !== document.body) {
            if (node.classList.contains('a1-panel')) {
              panelAncestor = true
            }
            node = node.parentElement
          }
          const panel = el.closest('.a1-panel')
          const privacyLink =
            Array.from(panel?.querySelectorAll('a') ?? []).find(
              (link) => new URL(link.href, window.location.origin).pathname === '/privacy'
            ) ?? null
          return {
            panelAncestor,
            parentClass: el.parentElement?.getAttribute('class') ?? '',
            panelHeading: panel?.querySelector('h2')?.textContent?.trim() ?? null,
            sharesRowWithPrivacy: privacyLink
              ? privacyLink.parentElement === el.parentElement
              : null,
            width: rect.width,
            height: rect.height,
            backgroundColor: style.backgroundColor,
            color: style.color,
          }
        })
        expect(clearContext.panelAncestor).toBe(true)
        expect(clearContext.panelHeading).toBe(
          locale === 'id' ? 'Privasi & Atribusi' : 'Privacy & Attribution'
        )
        expect(clearContext.parentClass).toContain('space-y-3')
        expect(clearContext.sharesRowWithPrivacy).toBe(false)
        expect(clearContext.width).toBeGreaterThanOrEqual(43.5)
        expect(clearContext.height).toBeGreaterThanOrEqual(43.5)
        expect(clearContext.backgroundColor).toBe('rgb(252, 231, 240)')
        expect(clearContext.color).toBe('rgb(152, 9, 66)')
      }
      const assertWatchlistStickyBar = async () => {
        // List-first Favorit (owner refinement 2026-12-28): the old sticky keyword
        // input bar is retired; non-empty lists lead straight into the panels.
        await expect(page.locator('.a1-sticky-bar')).toHaveCount(0)
      }

      for (const width of [320, 390] as const) {
        await page.setViewportSize({ width, height: 844 })
        for (const route of routes) {
          await gotoWithLocale(page, route.path, locale)
          await expect(page.getByRole('heading', { level: 1, name: route.title })).toHaveCount(1)
          const geometry = await readPersonalHeaderGeometry(page)
          expect(geometry.headerClass).toContain('sr-only')
          expect(geometry.titleBlockClass).toContain('sr-only')
          if (route.restoresHeader) {
            expect(geometry.headerClass).toContain('sm:not-sr-only')
            expect(geometry.titleBlockClass).toContain('sm:not-sr-only')
          } else {
            expect(geometry.headerClass).not.toContain('sm:not-sr-only')
            expect(geometry.titleBlockClass).not.toContain('sm:not-sr-only')
          }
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
              const firstContent =
                document.querySelector('main ul')?.closest('section') ??
                document.querySelector(`section[aria-label="${label}"]`)
              if (!segment || !firstContent) {
                return null
              }
              return (
                firstContent.getBoundingClientRect().top - segment.getBoundingClientRect().bottom
              )
            }, route.summaryLabel)
            expect(gap, 'guest Shopping title must not add vertical space').not.toBeNull()
            expect(gap!).toBeGreaterThanOrEqual(15)
            expect(gap!).toBeLessThanOrEqual(17)
          }
          if (route.path.startsWith('/profile')) {
            await assertGuestProfile()
          }
          if (route.path.startsWith('/watchlist')) {
            await assertWatchlistStickyBar()
          }
        }
      }

      await page.setViewportSize({ width: 768, height: 1024 })
      for (const route of routes) {
        await gotoWithLocale(page, route.path, locale)
        await expect(page.getByRole('heading', { level: 1, name: route.title })).toHaveCount(1)
        const geometry = await readPersonalHeaderGeometry(page)
        if (route.restoresHeader) {
          expect(
            geometry.headerHeight,
            `header must restore from sm up on ${route.path}`
          ).toBeGreaterThan(20)
          expect(geometry.titleBlockHeight).toBeGreaterThan(20)
          expect(geometry.h1Height).toBeGreaterThan(20)
        } else {
          // h1 stays for assistive tech but never takes visual space (768px and up):
          // the sr-only header clips it to 1px, so the header rect is the visible box.
          expect(geometry.headerClass).not.toContain('sm:not-sr-only')
          expect(geometry.headerHeight).toBeLessThanOrEqual(1)
        }
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
        if (route.path.startsWith('/profile')) {
          await assertGuestProfile()
        }
        if (route.path.startsWith('/watchlist')) {
          await assertWatchlistStickyBar()
        }
      }

      await page.setViewportSize({ width: 1440, height: 900 })
      await gotoWithLocale(page, '/profile?fixture=partial-total', locale)
      await assertGuestProfile()
      await gotoWithLocale(page, '/watchlist', locale)
      await assertWatchlistStickyBar()
    })
  }

  for (const locale of E2E_LOCALES) {
    test(`Signed-in Shopping keeps create-list visible in the compact list bar (${locale}) (#1161)`, async ({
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
      await page.route('**/account/household', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
            modules: [],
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
          const h1 = document.querySelector('main h1')
          const header = h1?.closest('header') ?? null
          const titleBlock = h1?.parentElement ?? null
          const headerRect = header?.getBoundingClientRect() ?? null
          return {
            headerClass: header?.getAttribute('class') ?? '',
            titleBlockClass: titleBlock?.getAttribute('class') ?? '',
            headerHeight: headerRect?.height ?? 0,
            rootFirstIsSegment:
              header?.parentElement?.firstElementChild?.getAttribute('role') === 'group',
            buttonInHeader: Boolean(document.querySelector('header button')),
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })
        expect(geometry.headerClass).toContain('sr-only')
        expect(geometry.headerClass).toContain('sm:not-sr-only')
        expect(geometry.titleBlockClass).toContain('sr-only')
        expect(geometry.titleBlockClass).toContain('sm:not-sr-only')
        expect(geometry.rootFirstIsSegment).toBe(true)
        expect(geometry.buttonInHeader).toBe(false)
        expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.innerWidth)
        if (width < 640) {
          expect(geometry.headerHeight).toBeLessThanOrEqual(1)
        } else {
          expect(geometry.headerHeight).toBeGreaterThan(20)
        }

        const box = await button.boundingBox()
        expect(box, `create-list button missing at ${width}px`).not.toBeNull()
        if (!box) {
          continue
        }
        const mainBox = await page.locator('main#main-content').boundingBox()
        expect(box.height).toBeGreaterThanOrEqual(43.5)
        expect(box.width).toBeGreaterThanOrEqual(43.5)
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(geometry.innerWidth)
        expect(mainBox).not.toBeNull()
        if (mainBox) {
          expect(Math.abs(box.x + box.width - (mainBox.x + mainBox.width))).toBeLessThanOrEqual(24)
        }
      }
    })
  }

  for (const locale of E2E_LOCALES) {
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
        expect(shoppingNonEmpty.gap, `Shopping non-empty device gap at ${width}px`).not.toBeNull()
        expect(
          shoppingNonEmpty.gap!,
          `Shopping non-empty needs the 24px notice gap at ${width}px`
        ).toBeGreaterThanOrEqual(16)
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
        expect(shoppingEmpty.gap, `Shopping empty device gap at ${width}px`).not.toBeNull()
        expect(
          shoppingEmpty.gap!,
          `Shopping empty needs the 24px notice gap at ${width}px`
        ).toBeGreaterThanOrEqual(16)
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
        expect(watchlistNonEmpty.gap, `Watchlist non-empty gap at ${width}px`).not.toBeNull()
        // The compact root `space-y-4` rhythm measures ~15px against the last
        // line box (same 1px measurement spread as the guest Shopping title).
        expect(watchlistNonEmpty.gap!).toBeGreaterThanOrEqual(15)
        expect(watchlistNonEmpty.gap!).toBeLessThanOrEqual(32)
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
        expect(watchlistEmpty.gap, `Watchlist empty gap at ${width}px`).not.toBeNull()
        expect(watchlistEmpty.gap!).toBeGreaterThanOrEqual(15)
        expect(watchlistEmpty.gap!).toBeLessThanOrEqual(32)
        expect(watchlistEmpty.scrollWidth).toBeLessThanOrEqual(watchlistEmpty.innerWidth)
      }
    })
  }

  for (const locale of E2E_LOCALES) {
    test(`Guest Shopping copy and clear-all actions stay on one row at 390 and 393 (${locale}) (#1171)`, async ({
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
      await page.addInitScript(
        ({ key, locale }) => {
          window.localStorage.setItem(
            key,
            JSON.stringify({
              schemaVersion: 1,
              locale,
              retailerRegionId: null,
              watchlistItems: [],
              shoppingList: {
                updatedAt: '2026-12-01T00:00:00.000Z',
                items: [
                  {
                    localId: 'e2e-1171-item',
                    kind: 'custom',
                    customLabel: locale === 'id' ? 'Gula Pasir' : 'Sugar',
                    quantity: 1,
                    unitLabel: null,
                    checked: false,
                    note: null,
                    addedAt: '2026-12-01T00:00:00.000Z',
                  },
                ],
              },
            })
          )
        },
        { key: GUEST_STORE_KEY, locale }
      )
      // Headless Chromium denies clipboard writes without a permission grant;
      // stub the write so the copied-label state renders deterministically.
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          value: { writeText: async () => {} },
          configurable: true,
        })
      })

      const copy =
        locale === 'id'
          ? {
              item: 'Gula Pasir',
              labels: /Salin untuk WhatsApp|Daftar disalin untuk WhatsApp/,
              copied: 'Daftar disalin untuk WhatsApp',
              clear: 'Hapus semua',
            }
          : {
              item: 'Sugar',
              labels: /Copy for WhatsApp|Copied checklist for WhatsApp/,
              copied: 'Copied checklist for WhatsApp',
              clear: 'Clear all',
            }

      for (const width of [320, 360, 390, 393] as const) {
        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, '/shopping', locale)
        await expect(page.getByText(copy.item).first()).toBeVisible()
        const copyButton = page.getByRole('button', { name: copy.labels })
        const clearButton = page.getByRole('button', { name: copy.clear })
        await expect(copyButton).toBeVisible()
        await expect(clearButton).toBeVisible()
        await expect(copyButton).toHaveClass(/a1-gold-cta/)
        await expect(copyButton).not.toHaveClass(/a1-secondary-cta/)
        await expect(clearButton).toHaveClass(/bg-berry-soft/)

        const assertRowGeometry = async (state: 'default' | 'copied') => {
          const copyBox = await copyButton.boundingBox()
          const clearBox = await clearButton.boundingBox()
          expect(copyBox, `copy button missing at ${width}px (${state})`).not.toBeNull()
          expect(clearBox, `clear-all button missing at ${width}px (${state})`).not.toBeNull()
          if (!copyBox || !clearBox) {
            return
          }
          const scroll = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }))
          expect(
            scroll.scrollWidth,
            `horizontal overflow at ${width}px (${state})`
          ).toBeLessThanOrEqual(scroll.innerWidth)
          expect(
            copyBox.height,
            `copy touch height at ${width}px (${state})`
          ).toBeGreaterThanOrEqual(43.5)
          expect(
            clearBox.height,
            `clear-all touch height at ${width}px (${state})`
          ).toBeGreaterThanOrEqual(43.5)
          for (const [label, box] of [
            ['copy', copyBox],
            ['clear-all', clearBox],
          ] as const) {
            expect(box.x, `${label} clipped left at ${width}px (${state})`).toBeGreaterThanOrEqual(
              0
            )
            expect(
              box.x + box.width,
              `${label} clipped right at ${width}px (${state})`
            ).toBeLessThanOrEqual(scroll.innerWidth)
          }
          if (width >= 390) {
            expect(
              Math.max(copyBox.y, clearBox.y),
              `copy and clear-all wrapped onto two rows at ${width}px (${state})`
            ).toBeLessThan(Math.min(copyBox.y + copyBox.height, clearBox.y + clearBox.height))
          }
        }

        await assertRowGeometry('default')

        await copyButton.click()
        await expect(copyButton).toHaveText(copy.copied)
        await assertRowGeometry('copied')
      }
    })
  }

  for (const locale of E2E_LOCALES) {
    test(`Signed-in Shopping CTA classes and list switcher stay within viewport at 320/393 (${locale}) (#1171)`, async ({
      page,
    }) => {
      await page.route('**/account/me', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            user_id: '01930000-0000-7000-8000-000000009912',
            email: 'switcher@rumaq.test',
            roles: ['user'],
          }),
        })
      })
      await page.route('**/account/household', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
            modules: [],
          }),
        })
      })
      await page.route('**/account/lists*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            lists: [
              {
                id: 'list-default-1171',
                name: locale === 'id' ? 'Belanja' : 'Groceries',
                isDefault: true,
                source: 'manual',
                version: 1,
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
                items: [],
              },
              {
                id: 'list-weekly-1171',
                name: locale === 'id' ? 'Mingguan' : 'Weekly',
                isDefault: false,
                source: 'manual',
                version: 1,
                createdAt: '2026-12-01T00:00:00.000Z',
                updatedAt: '2026-12-01T00:00:00.000Z',
                items: [],
              },
            ],
          }),
        })
      })
      await seedSignedInHint(page)

      const copy =
        locale === 'id'
          ? {
              create: 'Buat daftar baru',
              createShort: 'Buat baru',
              rename: 'Ubah nama',
              remove: 'Hapus',
              switcher: 'Pilih daftar belanja',
              actions: 'Opsi daftar',
              toggle: 'Tampilkan semua daftar',
              defaultTab: /Belanja/,
              weekly: /Mingguan/,
            }
          : {
              create: 'Create new list',
              createShort: 'New list',
              rename: 'Rename',
              remove: 'Delete',
              switcher: 'Select shopping list',
              actions: 'List actions',
              toggle: 'Show all lists',
              defaultTab: /Groceries/,
              weekly: /Weekly/,
            }

      for (const width of [320, 393] as const) {
        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, '/shopping', locale)
        const createButton = page.getByRole('button', { name: copy.create })
        await expect(createButton).toHaveCount(0)

        const switcher = page.getByRole('region', { name: copy.switcher })
        await expect(switcher).toBeVisible()
        const selector = switcher.getByRole('button', { name: copy.toggle })
        await expect(selector).toHaveAttribute('aria-expanded', 'false')
        await expect(selector).toHaveClass(/min-h-\[44px\].*min-w-\[44px\]/)
        const defaultTab = switcher.getByRole('button', { name: copy.defaultTab })
        const weeklyTab = switcher.getByRole('button', { name: copy.weekly })
        await expect(defaultTab).toHaveAttribute('aria-pressed', 'true')
        await expect(weeklyTab).toBeVisible()
        const collapsedSwitcherBox = await switcher.boundingBox()
        const collapsedSelectorBox = await selector.boundingBox()
        const collapsedTabBox = await weeklyTab.boundingBox()
        expect(collapsedSwitcherBox).not.toBeNull()
        expect(collapsedSelectorBox).not.toBeNull()
        expect(collapsedTabBox).not.toBeNull()
        if (collapsedSwitcherBox && collapsedSelectorBox && collapsedTabBox) {
          expect(collapsedSelectorBox.width).toBeGreaterThanOrEqual(43.5)
          expect(collapsedSelectorBox.height).toBeGreaterThanOrEqual(43.5)
          expect(
            collapsedSelectorBox.x + collapsedSelectorBox.width,
            `collapsed toggle clipped right at ${width}px`
          ).toBeLessThanOrEqual(collapsedSwitcherBox.x + collapsedSwitcherBox.width + 0.5)
          expect(
            Math.abs(
              collapsedTabBox.y +
                collapsedTabBox.height / 2 -
                (collapsedSelectorBox.y + collapsedSelectorBox.height / 2)
            ),
            `collapsed tabs and toggle should share one row at ${width}px`
          ).toBeLessThanOrEqual(1.5)
        }
        await selector.click()
        await expect(selector).toHaveAttribute('aria-expanded', 'true')
        const expandedCreate = switcher.getByRole('button', { name: copy.createShort })
        await expect(expandedCreate).toBeVisible()
        await expect(expandedCreate.getByText(copy.createShort)).toBeVisible()
        await expect(expandedCreate).toHaveClass(/a1-secondary-cta.*w-full/)
        await expect(expandedCreate).not.toHaveClass(/a1-gold-cta/)
        const renameButton = switcher.getByRole('button', { name: copy.rename })
        const deleteButton = switcher.getByRole('button', { name: copy.remove })
        await expect(renameButton).toBeVisible()
        await expect(deleteButton).toBeVisible()
        await expect(
          switcher.getByRole('group', { name: copy.actions }).getByRole('button')
        ).toHaveText([copy.createShort, copy.rename, copy.remove])
        await expect(deleteButton).toBeDisabled()
        await weeklyTab.click()
        // Switching lists keeps the disclosure open so its state is preserved.
        await expect(selector).toHaveAttribute('aria-expanded', 'true')
        await expect(renameButton).toHaveClass(/text-a1-cream/)
        await expect(deleteButton).toBeEnabled()
        await expect(deleteButton).toHaveClass(/bg-berry-soft.*text-berry-deep/)

        const createBox = await expandedCreate.boundingBox()
        const switcherBox = await switcher.boundingBox()
        const renameBox = await renameButton.boundingBox()
        const deleteBox = await deleteButton.boundingBox()
        expect(createBox, `create button missing at ${width}px`).not.toBeNull()
        expect(switcherBox, `switcher missing at ${width}px`).not.toBeNull()
        expect(renameBox, `rename button missing at ${width}px`).not.toBeNull()
        expect(deleteBox, `delete button missing at ${width}px`).not.toBeNull()
        if (!createBox || !switcherBox || !renameBox || !deleteBox) {
          continue
        }
        const scroll = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }))
        expect(scroll.scrollWidth, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(
          scroll.innerWidth
        )
        for (const [label, box] of [
          ['create', createBox],
          ['rename', renameBox],
          ['delete', deleteBox],
        ] as const) {
          expect(box.x, `${label} clipped left at ${width}px`).toBeGreaterThanOrEqual(0)
          expect(box.x + box.width, `${label} clipped right at ${width}px`).toBeLessThanOrEqual(
            scroll.innerWidth
          )
          expect(box.height, `${label} touch height at ${width}px`).toBeGreaterThanOrEqual(43.5)
        }
        for (const [label, box] of [
          ['rename', renameBox],
          ['delete', deleteBox],
        ] as const) {
          expect(box.x, `${label} left outside switcher at ${width}px`).toBeGreaterThanOrEqual(
            switcherBox.x - 0.5
          )
          expect(
            box.x + box.width,
            `${label} right outside switcher at ${width}px`
          ).toBeLessThanOrEqual(switcherBox.x + switcherBox.width + 0.5)
          expect(box.y, `${label} above switcher at ${width}px`).toBeGreaterThanOrEqual(
            switcherBox.y - 0.5
          )
          expect(box.y + box.height, `${label} clipped bottom at ${width}px`).toBeLessThanOrEqual(
            844
          )
        }
      }
    })
  }

  test('Favorit product and keyword rows show Home Member, Khusus member, Beli N and Maks N chips without per-unit or overflow (#1121)', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2026-12-03T03:00:00Z') })
    await page.route('**/api/v1/offers*', async (route) => {
      const url = new URL(route.request().url())
      const productId = url.searchParams.get('productId')
      const items =
        productId === OFFER_BUNDLE_MEMBER_ONLY.product.id
          ? [OFFER_BUNDLE_MEMBER_ONLY]
          : [OFFER_MEMBER_DUAL, OFFER_MULTI_BUY, OFFER_BUNDLE_MEMBER_ONLY]
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items,
          pageInfo: { hasMore: false, nextCursor: null, limit: productId ? 5 : 3 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: items.length,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        }),
      })
    })
    await page.addInitScript(
      ({ key, productId }) => {
        window.localStorage.setItem(
          key,
          JSON.stringify({
            schemaVersion: 1,
            locale: 'id',
            retailerRegionId: null,
            watchlistItems: [
              {
                localId: 'watch-member-chip',
                kind: 'product',
                productId,
                displaySnapshot: {
                  brand: 'Segitiga Biru',
                  name: 'Tepung Terigu Serbaguna',
                  sizeLabel: '1 kg',
                },
                addedAt: '2026-12-01T00:00:00.000Z',
              },
              {
                localId: 'watch-promo-chip',
                kind: 'keyword',
                keyword: 'promo',
                keywordNormalized: 'promo',
                addedAt: '2026-12-01T00:00:00.000Z',
              },
            ],
            shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
          })
        )
      },
      { key: GUEST_STORE_KEY, productId: OFFER_BUNDLE_MEMBER_ONLY.product.id }
    )

    const readOrder = (el: HTMLElement) => {
      const chipByText = (text: string) =>
        Array.from(el.querySelectorAll('span')).find((node) => node.textContent?.trim() === text) ??
        null
      const memberTag = chipByText('Member')
      const memberOnly = chipByText('Khusus member')
      const beli = chipByText('Beli 2')
      const limit = chipByText('Maks 4')
      const expiry = el.querySelector('[data-testid="expiry-badge"]')
      const perUnit = el.querySelector('[data-testid="offer-per-unit"]')
      const follows = (a: Node | null, b: Node | null) =>
        a !== null &&
        b !== null &&
        (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      // Card contract: Member tag → Khusus member → Beli N → Maks N → expiry.
      const sequence = [memberTag, memberOnly, beli, limit, expiry].filter(
        (node): node is Element => node !== null
      )
      return {
        found: Boolean(beli && limit && expiry),
        memberOnly: Boolean(memberOnly),
        memberTag: Boolean(memberTag),
        perUnit: perUnit !== null,
        ordered: sequence.every((node, index) => index === 0 || follows(sequence[index - 1], node)),
        expiryText: expiry?.textContent ?? '',
      }
    }

    for (const isMember of [false, true]) {
      await page.addInitScript(
        ({ key, value }) => window.localStorage.setItem(key, String(value)),
        { key: 'rumaq:is-member', value: isMember }
      )
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, '/watchlist', 'id')

        const productSection = page.locator('section', {
          has: page.getByRole('heading', { name: 'Produk dipantau' }),
        })
        const keywordSection = page.locator('section', {
          has: page.getByRole('heading', { name: 'Kata kunci dipantau' }),
        })
        const productRow = productSection.locator('article')
        await expect(productRow).toHaveCount(1)
        const keywordRow = keywordSection.locator('a[href^="/products/"]', {
          hasText: 'Tepung Terigu Serbaguna',
        })
        await expect(keywordRow).toHaveCount(1)
        await expect(keywordRow).toBeVisible()
        await expect(page.getByText('Beli 2').first()).toBeVisible()
        await expect(page.getByTestId('offer-per-unit')).toHaveCount(0)
        await expect(page.getByText('Maks 4 pcs')).toHaveCount(0)
        await expect(page.getByText('Maks 4').first()).toBeVisible()

        for (const [label, row] of [
          ['product', productRow],
          ['keyword', keywordRow],
        ] as const) {
          const metrics = await row.evaluate(readOrder)
          expect(metrics.found, `${label} row missing chips at ${width}px`).toBe(true)
          expect(metrics.ordered, `${label} chip order at ${width}px`).toBe(true)
          expect(metrics.perUnit, `${label} per-unit chip at ${width}px`).toBe(false)
          const rowText = ((await row.textContent()) ?? '').trim()
          expect(rowText, `${label} pcs unit at ${width}px`).not.toMatch(/\bpcs\b/)
          expect(rowText, `${label} per-unit suffix at ${width}px`).not.toContain('/pcs')
          expect(rowText, `${label} per-unit text at ${width}px`).not.toContain('Rp 18.495')
          expect(metrics.expiryText, `${label} expiry at ${width}px`).toContain('Besok')
          expect(metrics.memberOnly, `${label} Khusus member at ${width}px`).toBe(!isMember)
          expect(metrics.memberTag, `${label} Member tag at ${width}px`).toBe(isMember)
        }

        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }))
        expect(overflow.scrollWidth, `overflow at ${width}px`).toBeLessThanOrEqual(
          overflow.innerWidth
        )
      }
    }
  })

  test('Belanja tab returns to the last Favorit segment and restores its scroll position', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 500 })
    await page.route('**/api/v1/offers*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [OFFER_SANIA, OFFER_MEMBER_DUAL, OFFER_MULTI_BUY],
          pageInfo: { hasMore: false, nextCursor: null, limit: 3 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 3,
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
            watchlistItems: Array.from({ length: 4 }, (_, index) => ({
              localId: `watch-scroll-${index}`,
              kind: 'keyword',
              keyword: `promo ${index + 1}`,
              keywordNormalized: `promo ${index + 1}`,
              addedAt: '2026-12-01T00:00:00.000Z',
            })),
            shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
          })
        )
      },
      { key: GUEST_STORE_KEY }
    )

    await gotoWithLocale(page, '/watchlist', 'id')
    await expect(page.getByRole('heading', { name: 'Kata kunci dipantau' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Favorit' })).toHaveAttribute(
      'aria-current',
      'page'
    )

    await page.evaluate(() => window.scrollTo(0, 600))
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(400)
    const favoritScroll = await page.evaluate(() => window.scrollY)
    const nav = page.getByRole('navigation', { name: 'Navigasi bawah' })

    await nav.getByRole('link', { name: 'Beranda' }).click()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(50)

    await nav.getByRole('link', { name: 'Belanja' }).click()
    await expect(page).toHaveURL(/\/watchlist$/)
    await expect(page.getByRole('link', { name: 'Favorit' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThanOrEqual(favoritScroll - 2)
  })
})
