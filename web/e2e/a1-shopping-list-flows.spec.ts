import { expect, test, type Page } from '@playwright/test'
import { getCatalogFixture } from '../src/fixtures'
import { OFFER_SANIA } from '../src/fixtures/catalog-fixtures'
import { gotoWithLocale, seedSignedInHint } from './helpers'

interface MockAccountItem {
  id: string
  listId: string
  kind: 'offer' | 'product' | 'custom'
  offerId: string | null
  productId: string | null
  customLabel: string | null
  quantity: number
  unitLabel: string | null
  checked: boolean
  note: string | null
  version: number
  createdAt: string
  updatedAt: string
  offerStatus?: 'current'
  offer?: typeof OFFER_SANIA | null
  currentPrices?: typeof OFFER_SANIA.prices
  productState?: null
}

interface MockAccountList {
  id: string
  name: string
  isDefault: boolean
  source: 'manual'
  version: number
  createdAt: string
  updatedAt: string
  items: MockAccountItem[]
}

function makeList(
  id: string,
  name: string,
  isDefault: boolean,
  items: MockAccountItem[] = []
): MockAccountList {
  return {
    id,
    name,
    isDefault,
    source: 'manual',
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    items,
  }
}

function makeCustomItem(listId: string, id: string, label: string): MockAccountItem {
  return {
    id,
    listId,
    kind: 'custom',
    offerId: null,
    productId: null,
    customLabel: label,
    quantity: 1,
    unitLabel: null,
    checked: false,
    note: null,
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  }
}

function makeOfferItem(listId: string, id: string): MockAccountItem {
  return {
    id,
    listId,
    kind: 'offer',
    offerId: OFFER_SANIA.offerId,
    productId: OFFER_SANIA.product.id,
    customLabel: null,
    quantity: 1,
    unitLabel: null,
    checked: false,
    note: null,
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    offerStatus: 'current',
    offer: OFFER_SANIA,
    currentPrices: OFFER_SANIA.prices,
    productState: null,
  }
}

async function mockAccount(
  page: Page,
  lists: MockAccountList[]
): Promise<{
  posted: Array<{ listId: string; body: Record<string, unknown> }>
  deleted: string[]
}> {
  const posted: Array<{ listId: string; body: Record<string, unknown> }> = []
  const deleted: string[] = []
  let itemCounter = 0

  await page.route('**/account/me', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user_id: '01930000-0000-7000-8000-000000009991',
        email: 'flow@rumaq.test',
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
        updatedAt: '2026-12-01T00:00:00.000Z',
      }),
    })
  })
  await page.route('**/account/lists**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const method = request.method()
    const itemMatch = /^\/account\/lists\/([^/]+)\/items(?:\/([^/]+))?$/.exec(url.pathname)
    if (!itemMatch) {
      if (method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ lists }),
        })
        return
      }
      throw new Error(`Unexpected account list request: ${method} ${url.pathname}`)
    }
    const listId = itemMatch[1]
    const itemId = itemMatch[2]
    if (method === 'POST' && !itemId) {
      const body = request.postDataJSON() as Record<string, unknown>
      posted.push({ listId, body })
      itemCounter += 1
      const created: MockAccountItem =
        body.kind === 'offer'
          ? makeOfferItem(listId, `created-offer-${itemCounter}`)
          : {
              ...makeCustomItem(listId, `created-custom-${itemCounter}`, String(body.customLabel)),
              quantity: Number(body.quantity ?? 1),
            }
      const target = lists.find((list) => list.id === listId)
      target?.items.push(created)
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ item: created }),
      })
      return
    }
    if (method === 'DELETE' && itemId) {
      deleted.push(`${listId}/${itemId}`)
      const target = lists.find((list) => list.id === listId)
      if (target) {
        target.items = target.items.filter((item) => item.id !== itemId)
      }
      await route.fulfill({ status: 204 })
      return
    }
    throw new Error(`Unexpected account list item request: ${method} ${url.pathname}`)
  })

  return { posted, deleted }
}

test.describe('Shopping list catalog-add & move flows (2026-12-28)', () => {
  test('signed-in add modal searches the catalog for the active list and marks duplicates', async ({
    page,
  }) => {
    const defaultId = 'list-default-flows'
    const weeklyId = 'list-weekly-flows'
    const lists = [
      makeList(defaultId, 'Belanja', true, [
        makeCustomItem(defaultId, 'item-default-custom', 'Gula Pasir'),
      ]),
      makeList(weeklyId, 'Mingguan', false, [
        makeCustomItem(weeklyId, 'item-weekly-custom', 'Kopi Bubuk'),
      ]),
    ]
    const { posted } = await mockAccount(page, lists)
    await page.route('**/api/v1/offers*', async (route) => {
      const url = new URL(route.request().url())
      const query = (url.searchParams.get('q') ?? '').toLowerCase()
      const items = query.includes('sania') ? [OFFER_SANIA] : []
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items,
          pageInfo: { hasMore: false, nextCursor: null, limit: 10 },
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
    await seedSignedInHint(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/shopping', 'id')

    const switcher = page.getByRole('region', { name: 'Pilih daftar belanja' })
    const toggle = switcher.locator('button[aria-controls]')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await switcher.getByRole('tab', { name: /Mingguan/ }).click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByText('Kopi Bubuk')).toBeVisible()

    await page.getByRole('button', { name: 'Tambah barang' }).click()
    const dialog = page.getByRole('dialog', { name: 'Tambah barang' })
    await expect(dialog).not.toContainText('untuk Mingguan')
    const search = dialog.getByRole('combobox', { name: 'Cari produk promo' })
    await search.fill('Sania')
    const option = dialog.getByRole('option', { name: /Sania Minyak Goreng Pouch/ })
    await expect(option).toBeVisible()
    const productRow = option.getByTestId('catalog-option-product')
    await expect(productRow).toHaveClass(/line-clamp-2/)
    await expect(productRow).toContainText(/2 L/)
    const mergedRow = option.getByTestId('catalog-option-merged')
    await expect(mergedRow).toHaveCSS('align-items', 'center')
    const metaRow = option.getByTestId('catalog-option-meta')
    await expect(metaRow.getByText('Superindo')).toBeVisible()
    await expect(option.getByTestId('expiry-badge')).toHaveCount(0)
    const priceRow = option.getByTestId('catalog-option-price')
    await expect(priceRow).toContainText(/34\.900/)
    await expect(priceRow.getByText('-29%')).toBeVisible()
    const action = option.getByTestId('catalog-option-action')
    await expect(action.locator('svg')).toBeVisible()
    const [mergedBox, actionBox] = await Promise.all([
      mergedRow.boundingBox(),
      action.boundingBox(),
    ])
    expect(mergedBox).not.toBeNull()
    expect(actionBox).not.toBeNull()
    expect(
      Math.abs(actionBox!.y + actionBox!.height / 2 - (mergedBox!.y + mergedBox!.height / 2))
    ).toBeLessThan(2)
    await option.click()

    // The dialog stays open so multiple items can be added without closing it.
    await expect(dialog).toBeVisible()
    await expect.poll(() => posted.length).toBe(1)
    expect(posted[0]).toEqual({
      listId: weeklyId,
      body: {
        kind: 'offer',
        offerId: OFFER_SANIA.offerId,
        productId: OFFER_SANIA.product.id,
        quantity: 1,
      },
    })
    await expect(page.getByText('Sania Minyak Goreng Pouch').first()).toBeVisible()

    // The already-added offer turns into the disabled state in place.
    const duplicateOption = dialog.getByRole('option', { name: /Sania Minyak Goreng Pouch/ })
    await expect(duplicateOption).toHaveAttribute('aria-disabled', 'true')
    await expect(duplicateOption).toContainText('Sudah ada')
    await duplicateOption.click({ force: true })
    await page.waitForTimeout(300)
    expect(posted.length).toBe(1)

    // The free-text fallback still adds an own item to the active list in the same dialog.
    await search.fill('Garam Dapur')
    const customFallback = dialog.getByRole('button', {
      name: 'Tambah "Garam Dapur" sebagai barang sendiri',
    })
    await expect(customFallback).toBeVisible()
    await customFallback.click()
    await expect(dialog).toBeVisible()
    await expect(search).toHaveValue('')
    await expect.poll(() => posted.length).toBe(2)
    expect(posted[1]).toEqual({
      listId: weeklyId,
      body: { kind: 'custom', customLabel: 'Garam Dapur', quantity: 1 },
    })
    await expect(page.getByText('Garam Dapur').first()).toBeVisible()

    // Footer action is "Tutup" and closes the dialog.
    const closeButton = dialog.getByTestId('shopping-add-item-close')
    await expect(closeButton).toHaveText('Tutup')
    await closeButton.click()
    await expect(dialog).toHaveCount(0)
  })

  test('signed-in offer toast moves the offer to another list and Product Detail offers the same picker', async ({
    page,
  }) => {
    const fixture = getCatalogFixture('partial-total')
    const productId = fixture.productDetail.product.id
    const defaultId = 'list-default-move'
    const weeklyId = 'list-weekly-move'
    const lists = [makeList(defaultId, 'Belanja', true), makeList(weeklyId, 'Mingguan', false)]
    const { posted, deleted } = await mockAccount(page, lists)
    await page.route('**/api/v1/meta*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fixture.meta),
      })
    })
    await page.route('**/api/v1/products/*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fixture.productDetail),
      })
    })
    await seedSignedInHint(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, `/products/${productId}`, 'id')

    const chooseListButton = page.getByRole('button', { name: 'Pilih daftar' })
    await expect(chooseListButton).toBeVisible()
    await expect(chooseListButton).toHaveClass(/a1-secondary-cta/)

    await page.getByRole('button', { name: 'Belanja' }).first().click()
    const toast = page.getByTestId('shopping-added-toast')
    await expect(toast).toContainText('Ditambahkan ke Belanja')
    const moveAction = toast.getByRole('button', { name: 'Pindah ke daftar lain' })
    await expect(moveAction).toBeVisible()
    await expect(moveAction).toHaveText('Pindah daftar')
    await moveAction.click()

    const picker = page.getByRole('dialog', { name: 'Pilih daftar' })
    await expect(picker).toBeVisible()
    const defaultRow = picker.getByRole('button', { name: /Belanja/ })
    await expect(defaultRow).toContainText('Sekarang')
    const weeklyRow = picker.getByRole('button', { name: /Mingguan/ })
    await expect(weeklyRow).toContainText('0 barang')
    await weeklyRow.click()

    await expect(picker).toHaveCount(0)
    await expect.poll(() => posted.length).toBe(2)
    expect(posted[0]).toEqual({
      listId: defaultId,
      body: {
        kind: 'offer',
        offerId: fixture.productDetail.currentOffers[0]?.offerId,
        productId: fixture.productDetail.product.id,
        quantity: 1,
      },
    })
    expect(posted[1]?.listId).toBe(weeklyId)
    expect(posted[1]?.body).toMatchObject({
      kind: 'offer',
      offerId: fixture.productDetail.currentOffers[0]?.offerId,
    })
    await expect.poll(() => deleted.length).toBe(1)
    expect(deleted[0]).toMatch(/^list-default-move\//)
    expect(lists.find((list) => list.id === weeklyId)?.items).toHaveLength(1)
    expect(lists.find((list) => list.id === defaultId)?.items).toHaveLength(0)

    const movedToast = page.getByTestId('shopping-added-toast')
    await expect(movedToast).toContainText('Dipindahkan ke Mingguan')
    await expect(page.getByRole('button', { name: 'Belanja' }).first()).toBeVisible()
    await expect(page.getByText('Ada di daftar: Mingguan')).toBeVisible()

    // Product Detail's secondary control opens the same picker with the new state.
    await chooseListButton.click()
    const secondPicker = page.getByRole('dialog', { name: 'Pilih daftar' })
    await expect(secondPicker).toBeVisible()
    await expect(secondPicker.getByRole('button', { name: /Mingguan/ })).toContainText('Sekarang')
    await expect(secondPicker.getByRole('button', { name: /Belanja/ })).toContainText('0 barang')
    await secondPicker.getByRole('button', { name: 'Batal' }).click()
    await expect(secondPicker).toHaveCount(0)
  })

  test('Beli N multi-buy chip sits on its own line below the price in Belanja at 393px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 393, height: 852 })
    await gotoWithLocale(page, '/shopping?fixture=multi-buy', 'id')

    const row = page.locator('main li').filter({ hasText: 'Beli 2 · Rp 30.000' }).first()
    const chip = row.getByText('Beli 2 · Rp 30.000')
    const price = row.locator('.text-berry-deep').first()
    await expect(chip).toBeVisible()
    await expect(price).toBeVisible()

    const geometry = await row.evaluate((el) => {
      const chipEl = Array.from(el.querySelectorAll('span')).find(
        (node) => node.textContent?.trim() === 'Beli 2 · Rp 30.000'
      )
      const priceEl = el.querySelector('.text-berry-deep')
      if (!chipEl || !priceEl) {
        return null
      }
      const rect = (node: Element) => {
        const box = node.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom, left: box.left, right: box.right }
      }
      return {
        chip: rect(chipEl),
        price: rect(priceEl),
        chipInlineWithPrice:
          chipEl.parentElement?.parentElement === priceEl.parentElement ||
          priceEl.parentElement?.contains(chipEl) === true,
      }
    })
    expect(geometry, 'multi-buy chip geometry missing').not.toBeNull()
    if (!geometry) {
      return
    }
    expect(geometry.chipInlineWithPrice).toBe(false)
    expect(geometry.chip.top).toBeGreaterThanOrEqual(geometry.price.bottom - 1)
  })

  test('Khusus member chip sits on its own line below the price in Belanja', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/shopping?fixture=member', 'id')

    const row = page.locator('main li').filter({ hasText: 'Khusus member' }).first()
    const chip = row.getByText('Khusus member')
    const price = row.locator('.text-berry-deep').first()
    await expect(chip).toBeVisible()
    await expect(price).toBeVisible()

    const geometry = await row.evaluate((el) => {
      const chipEl = Array.from(el.querySelectorAll('span')).find(
        (node) => node.textContent?.trim() === 'Khusus member'
      )
      const priceEl = el.querySelector('.text-berry-deep')
      if (!chipEl || !priceEl) {
        return null
      }
      const rect = (node: Element) => {
        const box = node.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom, left: box.left, right: box.right }
      }
      return {
        chip: rect(chipEl),
        price: rect(priceEl),
        chipInlineWithPrice:
          chipEl.parentElement?.parentElement === priceEl.parentElement ||
          priceEl.parentElement?.contains(chipEl) === true,
      }
    })
    expect(geometry, 'member chip geometry missing').not.toBeNull()
    if (!geometry) {
      return
    }
    expect(geometry.chipInlineWithPrice).toBe(false)
    expect(geometry.chip.top).toBeGreaterThanOrEqual(geometry.price.bottom - 1)
  })
})
