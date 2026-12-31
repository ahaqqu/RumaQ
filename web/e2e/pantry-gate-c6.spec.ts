import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { gotoWithLocale, seedSignedInHint } from './helpers'
import { copy } from './i18n'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']
const VIEWPORTS = [
  { width: 320, height: 740 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1440, height: 900 },
] as const

async function expectZeroSevereAxe(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const severe = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious'
  )
  expect(
    severe,
    `Expected 0 critical/serious axe violations on ${label}, found:\n${JSON.stringify(severe, null, 2)}`
  ).toEqual([])
}

interface MockPantryItem {
  id: string
  householdId: string
  productId: string | null
  product: null
  name: string
  quantity: number
  unitLabel: string | null
  storageLocation: 'fridge' | 'freezer' | 'pantry' | 'other'
  categorySlug: string | null
  taxonomyVersion: string | null
  expiresOn: string | null
  expiryStatus: 'expired' | 'expiring_urgent' | 'expiring_soon' | 'safe' | 'undated'
  daysUntilExpiry: number | null
  status: 'active' | 'consumed'
  consumedAt: string | null
  note: string | null
  version: number
  createdAt: string
  updatedAt: string
}

function makeSummary(items: MockPantryItem[]) {
  return {
    activeCount: items.filter((i) => i.status === 'active').length,
    expiredCount: items.filter((i) => i.status === 'active' && i.expiryStatus === 'expired').length,
    expiringUrgentCount: items.filter(
      (i) => i.status === 'active' && i.expiryStatus === 'expiring_urgent'
    ).length,
    expiringSoonCount: items.filter(
      (i) => i.status === 'active' && i.expiryStatus === 'expiring_soon'
    ).length,
    consumedCount: items.filter((i) => i.status === 'consumed').length,
  }
}

test.describe('Gate C6 — Pantry MVP Web (M8.2)', () => {
  test('disabled Pantry redirects /household/pantry to /shopping with zero pantry requests and passes axe on /profile#household-modules', async ({
    page,
  }) => {
    let pantryRequests = 0
    await page.route('**/account/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: '01930000-0000-7000-8000-000000009901',
          email: 'keluarga@rumaq.test',
          roles: ['user'],
        }),
      })
    })
    await page.route('**/account/settings', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          locale: 'id',
          retailerRegionId: null,
          version: 1,
          updatedAt: '2026-12-27T00:00:00.000Z',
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
    await page.route('**/account/household/pantry/**', async (route) => {
      pantryRequests += 1
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'module_disabled', moduleKey: 'pantry' }),
      })
    })
    await page.route('**/account/household', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
          modules: [
            {
              moduleKey: 'pantry',
              enabled: false,
              enabledAt: null,
              disabledAt: null,
              retainedItemCount: 0,
              version: 1,
            },
          ],
        }),
      })
    })

    await seedSignedInHint(page)
    await gotoWithLocale(page, '/household/pantry', 'id')
    // Hidden, not gated (#1319): a disabled Pantry route redirects to
    // /shopping, the Stok segment is absent (Belanja | Favorit), and the
    // Belanja tab stays highlighted in the bottom nav.
    await expect(page).toHaveURL(/\/shopping(?:\?.*)?$/)
    await expect(
      page.getByRole('heading', { level: 1, name: copy('id', 'shopping.title') })
    ).toBeVisible()
    await expect(
      page.getByRole('heading', { level: 1, name: copy('id', 'pantry.title') })
    ).toHaveCount(0)
    const segment = page.getByRole('group', { name: copy('id', 'shopping.segmentGroupLabel') })
    await expect(segment.getByRole('link')).toHaveCount(2)
    await expect(
      segment.getByRole('link', { name: copy('id', 'shopping.segmentShopping') })
    ).toHaveAttribute('href', '/shopping')
    await expect(
      segment.getByRole('link', { name: copy('id', 'shopping.segmentShopping') })
    ).toHaveAttribute('aria-current', 'page')
    await expect(
      segment.getByRole('link', { name: copy('id', 'shopping.segmentFavorites') })
    ).toHaveAttribute('href', '/watchlist')
    await expect(
      segment.getByRole('link', { name: copy('id', 'shopping.segmentPantry') })
    ).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Buka Pengaturan Modul/i })).toHaveCount(0)
    await expect(
      page
        .getByRole('navigation', { name: copy('id', 'nav.mobileNavLabel') })
        .getByRole('link', { name: copy('id', 'nav.tabs.shop') })
    ).toHaveAttribute('aria-current', 'page')
    expect(pantryRequests).toBe(0)

    await gotoWithLocale(page, '/profile#household-modules', 'id')
    // The Profile card carries the short "Modul" title (owner review
    // 2026-12-27); "Modul Rumah Tangga (Opsional)" stays the /household h1.
    await expect(
      page.getByRole('heading', { level: 2, name: copy('id', 'household.cardTitle'), exact: true })
    ).toBeVisible()
    await expect(page.getByTestId('module-experimental-badge')).toHaveText(
      copy('id', 'household.modules.pantry.experimental')
    )
    await expectZeroSevereAxe(page, 'profile-household-modules [id]')
  })

  test('enabled CRUD, P3=B two-tier expiry badges, 320/390/768/1440 reflow, axe-core, and SW cache isolation before/after sign-out', async ({
    page,
    context,
    baseURL,
  }) => {
    let signedIn = true
    let items: MockPantryItem[] = [
      {
        id: 'p-expired',
        householdId: 'hh-1',
        productId: null,
        product: null,
        name: 'Roti Tawar',
        quantity: 1,
        unitLabel: 'bungkus',
        storageLocation: 'pantry',
        categorySlug: 'roti-bakery-cake',
        taxonomyVersion: 'v0.4',
        expiresOn: '2026-12-25',
        expiryStatus: 'expired',
        daysUntilExpiry: -2,
        status: 'active',
        consumedAt: null,
        note: null,
        version: 1,
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
      },
      {
        id: 'p-urgent',
        householdId: 'hh-1',
        productId: null,
        product: null,
        name: 'Susu UHT',
        quantity: 2,
        unitLabel: 'kotak',
        storageLocation: 'fridge',
        categorySlug: 'susu-uht',
        taxonomyVersion: 'v0.4',
        expiresOn: '2026-12-29',
        expiryStatus: 'expiring_urgent',
        daysUntilExpiry: 2,
        status: 'active',
        consumedAt: null,
        note: 'Sudah dibuka',
        version: 1,
        createdAt: '2026-12-21T00:00:00.000Z',
        updatedAt: '2026-12-21T00:00:00.000Z',
      },
      {
        id: 'p-soon',
        householdId: 'hh-1',
        productId: null,
        product: null,
        name: 'Keju Cheddar',
        quantity: 1,
        unitLabel: 'kotak',
        storageLocation: 'fridge',
        categorySlug: 'keju-yogurt',
        taxonomyVersion: 'v0.4',
        expiresOn: '2027-01-01',
        expiryStatus: 'expiring_soon',
        daysUntilExpiry: 5,
        status: 'active',
        consumedAt: null,
        note: null,
        version: 1,
        createdAt: '2026-12-22T00:00:00.000Z',
        updatedAt: '2026-12-22T00:00:00.000Z',
      },
      {
        id: 'p-safe',
        householdId: 'hh-1',
        productId: null,
        product: null,
        name: 'Beras Ramos',
        quantity: 5,
        unitLabel: 'kg',
        storageLocation: 'pantry',
        categorySlug: 'beras',
        taxonomyVersion: 'v0.4',
        expiresOn: '2027-02-01',
        expiryStatus: 'safe',
        daysUntilExpiry: 36,
        status: 'active',
        consumedAt: null,
        note: null,
        version: 1,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
      {
        id: 'p-undated',
        householdId: 'hh-1',
        productId: null,
        product: null,
        name: 'Garam Halus',
        quantity: 1,
        unitLabel: 'bungkus',
        storageLocation: 'pantry',
        categorySlug: 'bumbu-bahan-masak',
        taxonomyVersion: 'v0.4',
        expiresOn: null,
        expiryStatus: 'undated',
        daysUntilExpiry: null,
        status: 'active',
        consumedAt: null,
        note: null,
        version: 1,
        createdAt: '2026-12-23T00:00:00.000Z',
        updatedAt: '2026-12-23T00:00:00.000Z',
      },
    ]

    await page.route('**/account/me', async (route) => {
      if (!signedIn) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'unauthorized' }),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: '01930000-0000-7000-8000-000000009901',
          email: 'keluarga@rumaq.test',
          roles: ['user'],
        }),
      })
    })
    await page.route('**/account/logout', async (route) => {
      signedIn = false
      await route.fulfill({ status: 204 })
    })
    await page.route('**/account/settings', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          locale: 'id',
          retailerRegionId: null,
          version: 1,
          updatedAt: '2026-12-27T00:00:00.000Z',
        }),
      })
    })
    await page.route('**/account/household', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
          modules: [
            {
              moduleKey: 'pantry',
              enabled: true,
              enabledAt: '2026-12-25T05:00:00.000Z',
              disabledAt: null,
              retainedItemCount: items.length,
              version: 2,
            },
          ],
        }),
      })
    })
    await page.route('**/account/lists', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          lists: [
            {
              id: 'list-default',
              name: 'Belanja',
              isDefault: true,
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
    await page.route('**/account/lists/list-default/items', async (route) => {
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ item: { id: 'li-1' } }),
      })
    })
    await page.route(/\/account\/household\/pantry\/items(\/|\?|$)/, async (route) => {
      const method = route.request().method()
      const url = new URL(route.request().url())
      if (method === 'GET') {
        const statusParam = url.searchParams.get('status') ?? 'active'
        const filtered =
          statusParam === 'all' ? items : items.filter((row) => row.status === statusParam)
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: filtered,
            summary: makeSummary(items),
            urgentThresholdDays: 3,
            expiringThresholdDays: 7,
            asOfDate: '2026-12-27',
          }),
        })
        return
      }
      if (method === 'POST') {
        const body = route.request().postDataJSON() as Record<string, unknown>
        const created: MockPantryItem = {
          id: 'p-created',
          householdId: 'hh-1',
          productId: null,
          product: null,
          name: String(body.name),
          quantity: Number(body.quantity ?? 1),
          unitLabel: (body.unitLabel as string | null) ?? null,
          storageLocation: (body.storageLocation as MockPantryItem['storageLocation']) ?? 'pantry',
          categorySlug: (body.categorySlug as string | null) ?? null,
          taxonomyVersion: body.categorySlug ? 'v0.4' : null,
          expiresOn: (body.expiresOn as string | null) ?? null,
          expiryStatus: 'undated',
          daysUntilExpiry: null,
          status: 'active',
          consumedAt: null,
          note: (body.note as string | null) ?? null,
          version: 1,
          createdAt: '2026-12-27T01:00:00.000Z',
          updatedAt: '2026-12-27T01:00:00.000Z',
        }
        items = [created, ...items]
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ item: created }),
        })
        return
      }
      const itemId = url.pathname.split('/items/')[1] ?? ''
      if (method === 'PATCH') {
        const body = route.request().postDataJSON() as Record<string, unknown>
        items = items.map((row) =>
          row.id === itemId
            ? {
                ...row,
                name: typeof body.name === 'string' ? body.name : row.name,
                quantity: typeof body.quantity === 'number' ? body.quantity : row.quantity,
                status:
                  body.status === 'consumed' || body.quantity === 0
                    ? 'consumed'
                    : body.status === 'active'
                      ? 'active'
                      : row.status,
                version: row.version + 1,
              }
            : row
        )
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ item: items.find((r) => r.id === itemId) }),
        })
        return
      }
      if (method === 'DELETE') {
        items = items.filter((row) => row.id !== itemId)
        await route.fulfill({ status: 204 })
      }
    })

    // Ensure real sw.js registers and controls the client
    await gotoWithLocale(page, '/', 'id')
    const swActive = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) {
        return false
      }
      const reg = await navigator.serviceWorker.ready
      return Boolean(reg.active)
    })
    expect(swActive).toBe(true)

    await context.addCookies([
      {
        name: 'rumaq_session_hint',
        value: '1',
        url: baseURL ?? 'http://127.0.0.1:4173',
      },
    ])
    await gotoWithLocale(page, '/household/pantry', 'id')

    await expect(
      page.getByRole('heading', { level: 1, name: copy('id', 'pantry.title') })
    ).toBeVisible()
    // The Stok segment (Belanja | Favorit | Stok) leads the page with Stok current.
    const pantrySegment = page.getByRole('group', {
      name: copy('id', 'shopping.segmentGroupLabel'),
    })
    await expect(pantrySegment.getByRole('link')).toHaveCount(3)
    await expect(
      pantrySegment.getByRole('link', { name: copy('id', 'shopping.segmentPantry') })
    ).toHaveAttribute('aria-current', 'page')
    await expect(
      page
        .getByRole('navigation', { name: copy('id', 'nav.mobileNavLabel') })
        .getByRole('link', { name: copy('id', 'nav.tabs.shop') })
    ).toHaveAttribute('aria-current', 'page')
    await expect(
      page.getByText(copy('id', 'pantry.expiry.expiredDaysAgo_other', { count: 2 }))
    ).toBeVisible()
    await expect(
      page.getByText(copy('id', 'pantry.expiry.urgentDaysLeft_other', { count: 2 }))
    ).toBeVisible()
    await expect(
      page.getByText(copy('id', 'pantry.expiry.soonDaysLeft_other', { count: 5 }))
    ).toBeVisible()
    await expect(
      page.getByText(copy('id', 'pantry.expiry.safeDaysLeft_other', { count: 36 }))
    ).toBeVisible()
    await expect(page.getByText(copy('id', 'pantry.expiry.undated'))).toBeVisible()

    // Axe check on /household/pantry
    await expectZeroSevereAxe(page, 'household-pantry [id]')

    // Zero horizontal overflow across 320/390/768/1440
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp)
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }))
      expect(
        overflow.scrollWidth,
        `Horizontal overflow at ${vp.width}x${vp.height}: ${overflow.scrollWidth} > ${overflow.innerWidth}`
      ).toBeLessThanOrEqual(overflow.innerWidth)
    }
    await page.setViewportSize({ width: 390, height: 844 })

    // Create item via modal
    await page.getByRole('button', { name: copy('id', 'pantry.addCta') }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByLabel(copy('id', 'pantry.modal.nameLabel')).fill('Kopi Bubuk')
    await dialog.getByRole('button', { name: copy('id', 'pantry.modal.saveCreate') }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Kopi Bubuk' })).toBeVisible()

    // Consume item via Mark Used Up
    await page
      .getByTestId('pantry-item-p-created')
      .getByRole('button', { name: copy('id', 'pantry.card.markConsumed') })
      .click()
    await expect(page.getByRole('status')).toHaveText(
      copy('id', 'pantry.announce.consumed', { name: 'Kopi Bubuk' })
    )

    // Delete item via modal
    await page
      .getByRole('button', { name: copy('id', 'pantry.status.consumed'), exact: true })
      .click()
    await expect(page.getByRole('heading', { name: 'Kopi Bubuk' })).toBeVisible()
    await page
      .getByTestId('pantry-item-p-created')
      .getByRole('button', { name: copy('id', 'pantry.card.deleteAria', { name: 'Kopi Bubuk' }) })
      .click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: copy('id', 'pantry.deleteModal.confirm') })
      .click()
    await expect(page.getByRole('status')).toHaveText(
      copy('id', 'pantry.announce.deleted', { name: 'Kopi Bubuk' })
    )

    // Audit SW Cache Storage BEFORE sign-out: zero /account/* or /household/*
    const auditCaches = async () =>
      page.evaluate(async () => {
        const names = await caches.keys()
        const urls: string[] = []
        for (const name of names) {
          const cache = await caches.open(name)
          const reqs = await cache.keys()
          for (const req of reqs) {
            urls.push(req.url)
          }
        }
        return urls.filter((entry) => /\/(account|household)(\/|$)/i.test(new URL(entry).pathname))
      })

    expect(await auditCaches()).toEqual([])

    // Sign out from /profile and verify SW Cache Storage AFTER sign-out
    await gotoWithLocale(page, '/profile', 'id')
    // exact: true — defensive precision, not a current collision: no sibling
    // button shares this label today, but exact matching guards against future
    // label overlap (2026-12-30 copy audit).
    await page.getByRole('button', { name: copy('id', 'profile.signOut'), exact: true }).click()
    // Guest card after sign-out (owner refinement 2026-12-30): the former
    // "Mode Tamu (Lokal)" summary section was removed; the compact sign-in
    // card now leads with its h2 heading.
    await expect(
      page.getByRole('heading', { level: 2, name: copy('id', 'auth.signInTitle') })
    ).toBeVisible()
    await expect(page.getByText('Mode Tamu (Lokal)')).toHaveCount(0)
    expect(await auditCaches()).toEqual([])
  })
})
