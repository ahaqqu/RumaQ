import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { getCatalogFixture } from '../src/fixtures'
import { OFFER_MEMBER_ONLY, OFFER_MULTI_BUY, OFFER_SANIA } from '../src/fixtures/catalog-fixtures'
import { E2E_LOCALES, gotoWithLocale, seedSignedInHint } from './helpers'
import { copy } from './i18n'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']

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

function makeOfferItemFrom(
  listId: string,
  id: string,
  offer: typeof OFFER_SANIA,
  quantity: number
): MockAccountItem {
  return {
    ...makeOfferItem(listId, id),
    offerId: offer.offerId,
    productId: offer.product.id,
    quantity,
    offer,
    currentPrices: offer.prices,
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
          ? {
              ...makeOfferItem(listId, `created-offer-${itemCounter}`),
              unitLabel: typeof body.unitLabel === 'string' ? body.unitLabel : null,
            }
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
    if (method === 'PATCH' && itemId) {
      const body = request.postDataJSON() as Record<string, unknown>
      const target = lists.find((list) => list.id === listId)
      const item = target?.items.find((entry) => entry.id === itemId)
      if (!item) {
        await route.fulfill({
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 'not_found', message: 'not found' } }),
        })
        return
      }
      if (body.quantity !== undefined) item.quantity = Number(body.quantity)
      if (body.checked !== undefined) item.checked = Boolean(body.checked)
      if (body.note !== undefined) item.note = typeof body.note === 'string' ? body.note : null
      if (body.unitLabel !== undefined) {
        item.unitLabel = typeof body.unitLabel === 'string' ? body.unitLabel : null
      }
      if (body.customLabel !== undefined && body.customLabel !== null) {
        item.customLabel = String(body.customLabel)
      }
      item.version += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ item }),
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

    const switcher = page.getByRole('region', { name: copy('id', 'shopping.listSwitcherLabel') })
    const toggle = switcher.getByRole('button', { name: copy('id', 'shopping.showAllLists') })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(toggle).not.toHaveAttribute('aria-controls')
    await switcher.getByRole('button', { name: /Mingguan/ }).click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByText('Kopi Bubuk')).toBeVisible()

    await page.getByRole('button', { name: copy('id', 'shopping.addItem') }).click()
    const dialog = page.getByRole('dialog', { name: copy('id', 'shopping.addItem') })
    await expect(dialog).not.toContainText('untuk Mingguan')
    const search = dialog.getByRole('combobox', { name: copy('id', 'shopping.catalogSearchLabel') })
    await search.fill('Sania')
    const option = dialog.getByRole('option', { name: /Sania Minyak Goreng Pouch/ })
    await expect(option).toBeVisible()
    const productRow = option.getByTestId('catalog-option-product')
    await expect(productRow).toHaveClass(/line-clamp-2/)
    await expect(productRow).toContainText(/2 L/)
    const mergedRow = option.getByTestId('catalog-option-merged')
    await expect(mergedRow).toHaveCSS('align-items', 'center')
    const metaRow = option.getByTestId('catalog-option-meta')
    await expect(metaRow.getByText('Super Indo')).toBeVisible()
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
        unitLabel: 'pcs',
      },
    })
    await expect(page.getByText('Sania Minyak Goreng Pouch').first()).toBeVisible()

    // The already-added offer turns into the disabled state in place.
    const duplicateOption = dialog.getByRole('option', { name: /Sania Minyak Goreng Pouch/ })
    await expect(duplicateOption).toHaveAttribute('aria-disabled', 'true')
    await expect(duplicateOption).toContainText(copy('id', 'shopping.alreadyInList'))
    await duplicateOption.click({ force: true })
    await page.waitForTimeout(300)
    expect(posted.length).toBe(1)

    // The free-text fallback still adds an own item to the active list in the same dialog.
    await search.fill('Garam Dapur')
    const customFallback = dialog.getByRole('button', {
      name: copy('id', 'shopping.addCustomFallback', { query: 'Garam Dapur' }),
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
    await expect(closeButton).toHaveText(copy('id', 'common.close'))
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

    const chooseListButton = page.getByRole('button', { name: copy('id', 'shopping.chooseList') })
    await expect(chooseListButton).toBeVisible()
    await expect(chooseListButton).toHaveClass(/a1-secondary-cta/)

    await page
      .getByRole('button', { name: copy('id', 'truth.addToShoppingShort') })
      .first()
      .click()
    const toast = page.getByTestId('shopping-added-toast')
    await expect(toast).toContainText(copy('id', 'shopping.addedToast'))
    const moveAction = toast.getByRole('button', { name: copy('id', 'shopping.moveToListAria') })
    await expect(moveAction).toBeVisible()
    await expect(moveAction).toHaveText(copy('id', 'shopping.moveToListAction'))
    await moveAction.click()

    const picker = page.getByRole('dialog', { name: copy('id', 'shopping.chooseList') })
    await expect(picker).toBeVisible()
    const defaultRow = picker.getByRole('button', { name: /Belanja/ })
    await expect(defaultRow).toContainText(copy('id', 'shopping.currentListLabel'))
    const weeklyRow = picker.getByRole('button', { name: /Mingguan/ })
    await expect(weeklyRow).toContainText(copy('id', 'shopping.listItemCount_other', { count: 0 }))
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
        unitLabel: 'pcs',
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
    await expect(movedToast).toContainText(copy('id', 'shopping.movedToast', { list: 'Mingguan' }))
    await expect(
      page.getByRole('button', { name: copy('id', 'truth.addToShoppingShort') }).first()
    ).toBeVisible()
    await expect(
      page.getByText(copy('id', 'shopping.offerInLists', { lists: 'Mingguan' }))
    ).toBeVisible()

    // Product Detail's secondary control opens the same picker with the new state.
    await chooseListButton.click()
    const secondPicker = page.getByRole('dialog', { name: copy('id', 'shopping.chooseList') })
    await expect(secondPicker).toBeVisible()
    await expect(secondPicker.getByRole('button', { name: /Mingguan/ })).toContainText(
      copy('id', 'shopping.currentListLabel')
    )
    await expect(secondPicker.getByRole('button', { name: /Belanja/ })).toContainText(
      copy('id', 'shopping.listItemCount_other', { count: 0 })
    )
    await secondPicker.getByRole('button', { name: copy('id', 'common.cancel') }).click()
    await expect(secondPicker).toHaveCount(0)
  })

  test('Beli N multi-buy chip sits on its own line below the price in Belanja at 393px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 393, height: 852 })
    await gotoWithLocale(page, '/shopping?fixture=multi-buy', 'id')

    const multiBuyChipText = copy('id', 'truth.multiBuy', { qty: 2, total: 'Rp 30.000' })
    const row = page.locator('main li').filter({ hasText: multiBuyChipText }).first()
    const chip = row.getByText(multiBuyChipText)
    const price = row.locator('.text-berry-deep').first()
    await expect(chip).toBeVisible()
    await expect(price).toBeVisible()

    const geometry = await row.evaluate((el, expectedText) => {
      const chipEl = Array.from(el.querySelectorAll('span')).find(
        (node) => node.textContent?.trim() === expectedText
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
    }, multiBuyChipText)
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

    const memberOnlyText = copy('id', 'truth.memberOnly')
    const row = page.locator('main li').filter({ hasText: memberOnlyText }).first()
    const chip = row.getByText(memberOnlyText)
    const price = row.locator('.text-berry-deep').first()
    await expect(chip).toBeVisible()
    await expect(price).toBeVisible()

    const geometry = await row.evaluate((el, expectedText) => {
      const chipEl = Array.from(el.querySelectorAll('span')).find(
        (node) => node.textContent?.trim() === expectedText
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
    }, memberOnlyText)
    expect(geometry, 'member chip geometry missing').not.toBeNull()
    if (!geometry) {
      return
    }
    expect(geometry.chipInlineWithPrice).toBe(false)
    expect(geometry.chip.top).toBeGreaterThanOrEqual(geometry.price.bottom - 1)
  })

  test('Beli 2 / Maks 4 at qty 1, 3, and 5 separates fully unpriced, partially priced, and overflow copy (#1126)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const listId = 'list-warning-residual'
    const bundleOffer = {
      ...OFFER_MULTI_BUY,
      offerId: '01930000-0000-7000-8000-000000001071',
      productId: '01930000-0000-7000-8000-000000002071',
      product: {
        ...OFFER_MULTI_BUY.product,
        id: '01930000-0000-7000-8000-000000002071',
        name: 'Mi Instan Paket Dua',
        brand: 'Indomie',
      },
      multiBuyQuantity: 2,
      multiBuyTotal: true,
      quantityLimit: 4,
    }
    const lists = [
      makeList(listId, 'Belanja', true, [
        makeOfferItemFrom(listId, 'item-bundle-two', bundleOffer, 1),
      ]),
    ]
    await mockAccount(page, lists)
    await page.route('**/api/v1/offers*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [],
          pageInfo: { hasMore: false, nextCursor: null, limit: 10 },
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
    await seedSignedInHint(page)
    await gotoWithLocale(page, '/shopping', 'id')

    await expect(page.getByText('Indomie Mi Instan Paket Dua').first()).toBeVisible()
    const summaryToggle = page.getByRole('button', {
      name: copy('id', 'shopping.verifiedSubtotalLabel'),
    })
    const increase = page.getByRole('button', {
      name: `${copy('id', 'shopping.increaseQty')} Indomie Mi Instan Paket Dua`,
    })
    const shortfallDetail = copy('id', 'truth.multiBuyShortfallDetailNone', {
      quantity: 1,
      qty: 2,
      over: 1,
      unit: 'barang',
    })
    const remainderDetail = copy('id', 'truth.multiBuyShortfallDetailPartial', {
      quantity: 3,
      qty: 2,
      pricedQuantity: 2,
      over: 1,
      unit: 'barang',
    })
    const overflowDetail = copy('id', 'truth.quantityOverflow', {
      quantity: 5,
      limit: 4,
      over: 1,
      unit: 'barang',
    })

    // qty 1: fully unpriced, shortfall copy only; the Maks info chip shows
    // while the quantity is inside the cap and Beli 2 · total leads the line.
    await expect(
      page.getByText(copy('id', 'truth.multiBuy', { qty: 2, total: 'Rp 30.000' }), { exact: true })
    ).toBeVisible()
    await expect(
      page.getByText(copy('id', 'truth.maxBuyChip', { limit: 4 }), {
        exact: true,
      })
    ).toBeVisible()
    await expect(
      page.getByText(copy('id', 'truth.multiBuyShortfallShort', { qty: 2 }), { exact: true })
    ).toBeVisible()
    await expect(page.getByRole('button', { name: shortfallDetail })).toBeVisible()
    await expect(page.getByText(copy('id', 'common.priceUnavailable')).first()).toBeVisible()
    await summaryToggle.click()
    await expect(
      page.getByText(copy('id', 'shopping.partialTotalNote_other', { count: 1 }))
    ).toBeVisible()
    await expect(
      page.getByText(copy('id', 'shopping.partiallyPricedNote_other', { count: 1 }))
    ).toHaveCount(0)
    await expect(
      page.getByText(copy('id', 'truth.quantityOverflowShort'), { exact: true })
    ).toHaveCount(0)
    await expect(page.getByText(/Promo maksimal/)).toHaveCount(0)
    await expect(page.getByRole('button', { name: shortfallDetail })).toHaveCount(2)

    // qty 3: one bundle priced, remainder partially priced; still inside the cap.
    await increase.click()
    await increase.click()
    await expect(page.getByText('Rp 30.000').first()).toBeVisible()
    await expect(
      page.getByText(copy('id', 'truth.maxBuyChip', { limit: 4 }), {
        exact: true,
      })
    ).toBeVisible()
    await expect(
      page.getByText(copy('id', 'shopping.partiallyPricedNote_other', { count: 1 }))
    ).toBeVisible()
    await expect(
      page.getByText(copy('id', 'shopping.partialTotalNote_other', { count: 1 }))
    ).toHaveCount(0)
    await expect(page.getByRole('button', { name: remainderDetail })).toHaveCount(2)
    await expect(
      page.getByText(copy('id', 'truth.quantityOverflowShort'), { exact: true })
    ).toHaveCount(0)
    await expect(page.getByText(/Promo maksimal/)).toHaveCount(0)
    await expect(page.getByText(/melebihi Maks/)).toHaveCount(0)

    // qty 5: reachable Beli 2 / Maks 4 -> overflow only, 4 priced, no shortfall,
    // and the Maks info chip yields to the overflow warning.
    await increase.click()
    await increase.click()
    await expect(page.getByText('Rp 60.000').first()).toBeVisible()
    await expect(
      page.getByText(copy('id', 'truth.quantityOverflowShort'), { exact: true })
    ).toBeVisible()
    await expect(
      page.getByText(`Indomie Mi Instan Paket Dua: ${copy('id', 'truth.quantityOverflowShort')}`)
    ).toBeVisible()
    await expect(page.getByText(copy('id', 'truth.maxBuyChip', { limit: 4 }))).toHaveCount(0)
    await expect(
      page.getByText(copy('id', 'truth.multiBuyShortfallShort', { qty: 2 }), { exact: true })
    ).toHaveCount(0)
    await expect(page.getByRole('button', { name: overflowDetail })).toHaveCount(2)
    await expect(
      page.getByText(copy('id', 'shopping.partiallyPricedNote_other', { count: 1 }))
    ).toBeVisible()
    await expect(page.getByText(/melebihi Maks/)).toHaveCount(0)
    await expect(page.getByText(/Rp\s*0\b/)).toHaveCount(0)
  })

  test('Beli 5 / Maks 4 at qty 5 shows info chips and one unreachable-bundle warning on row, summary, and export (#1126)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const listId = 'list-unreachable-bundle'
    const unreachableOffer = {
      ...OFFER_MULTI_BUY,
      offerId: '01930000-0000-7000-8000-000000001072',
      productId: '01930000-0000-7000-8000-000000002072',
      product: {
        ...OFFER_MULTI_BUY.product,
        id: '01930000-0000-7000-8000-000000002072',
        name: 'Mi Instan Paket Lima',
        brand: 'Indomie',
      },
      multiBuyQuantity: 5,
      multiBuyTotal: true,
      quantityLimit: 4,
    }
    const lists = [
      makeList(listId, 'Belanja', true, [
        makeOfferItemFrom(listId, 'item-bundle-five', unreachableOffer, 5),
      ]),
    ]
    await mockAccount(page, lists)
    await page.route('**/api/v1/offers*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [],
          pageInfo: { hasMore: false, nextCursor: null, limit: 10 },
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
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            ;(window as unknown as { __copiedText?: string }).__copiedText = text
          },
        },
        configurable: true,
      })
    })
    await seedSignedInHint(page)
    await gotoWithLocale(page, '/shopping', 'id')

    await expect(page.getByText('Indomie Mi Instan Paket Lima').first()).toBeVisible()
    const detail = copy('id', 'truth.unreachableBundleDetail', {
      qty: 5,
      limit: 4,
      quantity: 5,
      unit: 'barang',
    })
    await expect(
      page.getByText(copy('id', 'truth.multiBuy', { qty: 5, total: 'Rp 30.000' }), { exact: true })
    ).toBeVisible()
    await expect(
      page.getByText(copy('id', 'truth.maxBuyChip', { limit: 4 }), {
        exact: true,
      })
    ).toBeVisible()
    await expect(
      page.getByText(copy('id', 'truth.unreachableBundleShort'), { exact: true })
    ).toBeVisible()
    await expect(page.getByText(/melebihi Maks 4 pcs/)).toHaveCount(0)
    await expect(page.getByText(/\bpcs\b/)).toHaveCount(0)
    await expect(page.getByRole('button', { name: detail })).toBeVisible()
    await expect(page.getByText(copy('id', 'common.priceUnavailable')).first()).toBeVisible()

    await page.getByRole('button', { name: copy('id', 'shopping.verifiedSubtotalLabel') }).click()
    await expect(
      page.getByText(`Indomie Mi Instan Paket Lima: ${copy('id', 'truth.unreachableBundleShort')}`)
    ).toBeVisible()
    await expect(page.getByRole('button', { name: detail })).toHaveCount(2)
    await expect(
      page.getByText(copy('id', 'shopping.partialTotalNote_other', { count: 1 }))
    ).toBeVisible()
    await expect(
      page.getByText(copy('id', 'shopping.partiallyPricedNote_other', { count: 1 }))
    ).toHaveCount(0)
    await expect(page.getByText(/Promo maksimal/)).toHaveCount(0)
    await expect(page.getByText(/Promo untuk beli/)).toHaveCount(0)
    await expect(page.getByText(/Anda beli 5 pcs untuk promo beli 5 pcs/)).toHaveCount(0)
    await expect(page.getByText(/di luar paket Beli 5/)).toHaveCount(0)
    await expect(page.getByText(/Rp\s*0\b/)).toHaveCount(0)

    await page.getByRole('button', { name: copy('id', 'shopping.copyWhatsApp') }).click()
    await expect(
      page.getByRole('button', { name: copy('id', 'shopping.copiedWhatsApp') })
    ).toBeVisible()
    const copied = await page.evaluate(
      () => (window as unknown as { __copiedText?: string }).__copiedText ?? ''
    )
    expect(copied).toContain('*Belanja*')
    expect(copied).toContain('*Superindo*')
    expect(copied).toMatch(
      /- \[[ x]?\] Indomie Mi Instan Paket Lima \(5\) — \(5 barang — paket Beli 5 melebihi Maks 4/
    )
    expect(copied).toContain('Perkiraan total terverifikasi: Harga tidak tersedia')
    expect(copied).toContain('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
    expect(copied).not.toContain('melebihi batas promo')
    expect(copied).not.toContain('di luar paket')
    expect(copied).not.toMatch(/Rp\s*0\b/)
  })

  test('Non-member Belanja excludes member-only lines at 360/390 in id and en (#1133)', async ({
    page,
  }) => {
    const listId = 'list-nonmember-subtotal'
    const lists = [
      makeList(listId, 'Belanja', true, [
        makeOfferItemFrom(listId, 'item-regular', OFFER_SANIA, 1),
        makeOfferItemFrom(listId, 'item-member-only', OFFER_MEMBER_ONLY, 2),
      ]),
    ]
    await mockAccount(page, lists)
    await page.route('**/api/v1/offers*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [],
          pageInfo: { hasMore: false, nextCursor: null, limit: 10 },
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
    await page.addInitScript(() => {
      window.localStorage.setItem('rumaq:is-member', 'false')
    })
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            ;(window as unknown as { __copiedText?: string }).__copiedText = text
          },
        },
        configurable: true,
      })
    })
    await seedSignedInHint(page)

    for (const width of [360, 390]) {
      for (const locale of E2E_LOCALES) {
        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, locale === 'en' ? '/shopping?lang=en' : '/shopping', locale)

        await expect(page.getByText('Kraft Keju Cheddar Olahan').first()).toBeVisible()
        const memberRow = page
          .locator('main li')
          .filter({ hasText: 'Kraft Keju Cheddar Olahan' })
          .first()
        await expect(
          memberRow.getByText(copy(locale, 'truth.memberOnly'), { exact: true })
        ).toBeVisible()
        await expect(
          memberRow.getByText(copy(locale, 'shopping.memberNotIncluded'), { exact: true })
        ).toBeVisible()
        await expect(
          memberRow.getByText(
            locale === 'id' ? 'Belum termasuk dalam total' : 'Not included in the total'
          )
        ).toHaveCount(0)
        await expect(
          memberRow.getByRole('button', {
            name: copy(locale, 'shopping.memberNotIncludedHint'),
          })
        ).toBeVisible()
        const muted = await memberRow.evaluate(
          (el, expected) => {
            const price = Array.from(el.querySelectorAll('span')).find(
              (span) => span.textContent?.trim() === expected
            )
            return price?.parentElement?.className.includes('text-ink-2') ?? false
          },
          locale === 'id' ? '59.800' : '59,800'
        )
        expect(muted, `member-only price muted at ${width}px ${locale}`).toBe(true)

        await page
          .getByRole('button', {
            name: copy(locale, 'shopping.verifiedSubtotalLabel'),
          })
          .click()
        const region = page.getByRole('region', {
          name: copy(locale, 'shopping.verifiedSubtotalLabel'),
        })
        await expect(region.getByText(locale === 'id' ? 'Rp 34.900' : 'Rp 34,900')).toBeVisible()
        if (locale === 'id') {
          await expect(
            region.getByText(
              copy(locale, 'shopping.memberOnlyExcluded_other', {
                amount: '59.800',
                count: 1,
              })
            )
          ).toBeVisible()
          await expect(
            region.getByText(copy(locale, 'shopping.memberNotice_other', { count: 1 }))
          ).toHaveCount(0)
        } else {
          await expect(
            region.getByText(
              copy(locale, 'shopping.memberOnlyExcluded_one', {
                amount: '59,800',
                count: 1,
              })
            )
          ).toBeVisible()
          await expect(
            region.getByText(copy(locale, 'shopping.memberNotice_one', { count: 1 }))
          ).toHaveCount(0)
        }
        await expect(region.getByText(/Rp\s*0\b/)).toHaveCount(0)

        await page
          .getByRole('button', {
            name: copy(locale, 'shopping.copyWhatsApp'),
          })
          .click()
        await expect(
          page.getByRole('button', {
            name: copy(locale, 'shopping.copiedWhatsApp'),
          })
        ).toBeVisible()
        const copied = await page.evaluate(
          () => (window as unknown as { __copiedText?: string }).__copiedText ?? ''
        )
        if (locale === 'id') {
          expect(copied).toContain(
            '- [ ] Kraft Keju Cheddar Olahan (2) — Rp 59.800 · Khusus member (belum termasuk)'
          )
          expect(copied).toContain('Perkiraan total terverifikasi: Rp 34.900')
          expect(copied).toContain('Khusus member: Rp 59.800 (1 barang) — belum termasuk')
          expect(copied).not.toContain('Harga member')
        } else {
          expect(copied).toContain(
            '- [ ] Kraft Keju Cheddar Olahan (2) — Rp 59,800 · Member only (not included)'
          )
          expect(copied).toContain('Verified estimated subtotal: Rp 34,900')
          expect(copied).toContain('Member only: Rp 59,800 (1 item) — not included')
          expect(copied).not.toContain('Member price')
        }
        expect(copied).not.toMatch(/Rp\s*0\b/)

        const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
        const severe = results.violations.filter(
          (violation) => violation.impact === 'critical' || violation.impact === 'serious'
        )
        expect(
          severe,
          `axe violations on Non-member Belanja ${width}px ${locale}:\n${JSON.stringify(severe, null, 2)}`
        ).toEqual([])
      }
    }
  })

  test('Member Belanja keeps member-only lines in the total at 360/390 in id and en (#1133)', async ({
    page,
  }) => {
    const listId = 'list-member-subtotal'
    const lists = [
      makeList(listId, 'Belanja', true, [
        makeOfferItemFrom(listId, 'item-regular', OFFER_SANIA, 1),
        makeOfferItemFrom(listId, 'item-member-only', OFFER_MEMBER_ONLY, 2),
      ]),
    ]
    await mockAccount(page, lists)
    await page.route('**/api/v1/offers*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [],
          pageInfo: { hasMore: false, nextCursor: null, limit: 10 },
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
    await seedSignedInHint(page)

    for (const width of [360, 390]) {
      for (const locale of E2E_LOCALES) {
        await page.setViewportSize({ width, height: 844 })
        await gotoWithLocale(page, locale === 'en' ? '/shopping?lang=en' : '/shopping', locale)

        await expect(page.getByText('Kraft Keju Cheddar Olahan').first()).toBeVisible()
        const memberRow = page
          .locator('main li')
          .filter({ hasText: 'Kraft Keju Cheddar Olahan' })
          .first()
        await expect(
          memberRow.getByText(copy(locale, 'truth.memberOnly'), { exact: true })
        ).toBeVisible()
        await expect(
          memberRow.getByText(copy(locale, 'shopping.memberNotIncluded'), { exact: true })
        ).toHaveCount(0)
        const priceClass = await memberRow.evaluate(
          (el, expected) => {
            const price = Array.from(el.querySelectorAll('span')).find(
              (span) => span.textContent?.trim() === expected
            )
            return price?.parentElement?.className ?? ''
          },
          locale === 'id' ? '59.800' : '59,800'
        )
        expect(priceClass).toContain('text-berry-deep')
        expect(priceClass).not.toContain('text-ink-2')

        await page
          .getByRole('button', {
            name: copy(locale, 'shopping.verifiedSubtotalLabel'),
          })
          .click()
        const region = page.getByRole('region', {
          name: copy(locale, 'shopping.verifiedSubtotalLabel'),
        })
        await expect(region.getByText(locale === 'id' ? 'Rp 94.700' : 'Rp 94,700')).toBeVisible()
        if (locale === 'id') {
          await expect(
            region.getByText(copy(locale, 'shopping.memberNotice_other', { count: 1 }))
          ).toBeVisible()
          await expect(
            region.getByText(
              copy(locale, 'shopping.memberOnlyExcluded_other', { amount: '59.800', count: 1 })
            )
          ).toHaveCount(0)
        } else {
          await expect(
            region.getByText(copy(locale, 'shopping.memberNotice_one', { count: 1 }))
          ).toBeVisible()
          await expect(
            region.getByText(
              copy(locale, 'shopping.memberOnlyExcluded_one', { amount: '59,800', count: 1 })
            )
          ).toHaveCount(0)
        }
        await expect(region.getByText(/Rp\s*0\b/)).toHaveCount(0)
      }
    }
  })

  test('Belanja add picker shows the Member tag in Member view at 360/390 in id and en (#1285)', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('rumaq:is-member', 'true')
    })
    for (const width of [360, 390]) {
      for (const locale of E2E_LOCALES) {
        await page.setViewportSize({ width, height: 844 })
        const addLabel = copy(locale, 'shopping.addItem')
        const searchLabel = copy(locale, 'shopping.catalogSearchLabel')
        const memberOnlyChip = copy(locale, 'truth.memberOnly')
        const bundleChip = copy(locale, 'home.multiBuyChip', { qty: 2 })
        await gotoWithLocale(
          page,
          locale === 'en' ? '/shopping?fixture=member&lang=en' : '/shopping?fixture=member',
          locale
        )
        await page.getByRole('button', { name: addLabel }).click()
        const dialog = page.getByRole('dialog', { name: addLabel })
        await dialog.getByRole('combobox', { name: searchLabel }).fill('e')

        const memberOnly = dialog.getByRole('option', { name: /Kraft Keju Cheddar Olahan/ })
        await expect(memberOnly).toBeVisible()
        await expect(
          memberOnly.getByText(copy(locale, 'home.memberTag'), { exact: true })
        ).toBeVisible()
        await expect(memberOnly.getByText(memberOnlyChip, { exact: true })).toHaveCount(0)

        const dual = dialog.getByRole('option', { name: /Susu UHT Full Cream/ })
        await expect(dual.getByText(copy(locale, 'home.memberTag'), { exact: true })).toBeVisible()
        await expect(dual.getByTestId('catalog-option-price')).toContainText(
          locale === 'id' ? '18.900' : '18,900'
        )
        await expect(dual.getByTestId('catalog-option-price')).not.toContainText(
          locale === 'id' ? '21.900' : '21,900'
        )

        const bundle = dialog.getByRole('option', { name: /Tepung Terigu Serbaguna/ })
        const bundleMeta = bundle.getByTestId('catalog-option-meta')
        const memberTag = copy(locale, 'home.memberTag')
        await expect(bundleMeta.getByText(memberTag, { exact: true })).toBeVisible()
        const metaText = (await bundleMeta.textContent()) ?? ''
        expect(metaText.indexOf(memberTag)).toBeGreaterThan(-1)
        expect(metaText.indexOf(memberTag)).toBeLessThan(metaText.indexOf(bundleChip))

        for (const option of [memberOnly, dual, bundle]) {
          await expect
            .poll(() => option.evaluate((el) => el.scrollWidth - el.clientWidth))
            .toBeLessThanOrEqual(1)
        }
        const documentOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        )
        expect(
          documentOverflow,
          `no horizontal overflow at ${width}px ${locale}`
        ).toBeLessThanOrEqual(0)

        const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
        const severe = results.violations.filter(
          (violation) => violation.impact === 'critical' || violation.impact === 'serious'
        )
        expect(
          severe,
          `axe violations on picker Member ${width}px ${locale}:\n${JSON.stringify(severe, null, 2)}`
        ).toEqual([])

        await dialog.getByTestId('shopping-add-item-close').click()
        await expect(dialog).toHaveCount(0)
      }
    }
  })

  test('Belanja add picker keeps Khusus member, shelf prices and Maks N in Non-member view at 360/390 (#1285)', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('rumaq:is-member', 'false')
    })
    for (const width of [360, 390]) {
      for (const locale of E2E_LOCALES) {
        await page.setViewportSize({ width, height: 844 })
        const addLabel = copy(locale, 'shopping.addItem')
        const searchLabel = copy(locale, 'shopping.catalogSearchLabel')
        const memberOnlyChip = copy(locale, 'truth.memberOnly')
        const bundleChip = copy(locale, 'home.multiBuyChip', { qty: 2 })
        await gotoWithLocale(
          page,
          locale === 'en' ? '/shopping?fixture=member&lang=en' : '/shopping?fixture=member',
          locale
        )
        await page.getByRole('button', { name: addLabel }).click()
        const dialog = page.getByRole('dialog', { name: addLabel })
        await dialog.getByRole('combobox', { name: searchLabel }).fill('e')

        const memberOnly = dialog.getByRole('option', { name: /Kraft Keju Cheddar Olahan/ })
        await expect(memberOnly).toBeVisible()
        await expect(memberOnly.getByText(memberOnlyChip, { exact: true })).toBeVisible()
        await expect(
          memberOnly.getByText(copy(locale, 'home.memberTag'), { exact: true })
        ).toHaveCount(0)
        await expect(memberOnly.getByTestId('catalog-option-price')).toContainText(
          locale === 'id' ? '29.900' : '29,900'
        )

        const dual = dialog.getByRole('option', { name: /Susu UHT Full Cream/ })
        await expect(dual.getByText(copy(locale, 'home.memberTag'), { exact: true })).toHaveCount(0)
        await expect(dual.getByText(memberOnlyChip, { exact: true })).toHaveCount(0)
        await expect(dual.getByTestId('catalog-option-price')).toContainText(
          locale === 'id' ? '21.900' : '21,900'
        )

        const bundle = dialog.getByRole('option', { name: /Tepung Terigu Serbaguna/ })
        const bundleMeta = bundle.getByTestId('catalog-option-meta')
        const maxChip = copy(locale, 'truth.quantityLimitShort', { limit: 4 })
        await expect(bundleMeta.getByText(memberOnlyChip, { exact: true })).toBeVisible()
        await expect(bundleMeta.getByText(bundleChip, { exact: true })).toBeVisible()
        await expect(bundleMeta.getByText(maxChip, { exact: true })).toBeVisible()
        await expect(bundle.getByText(copy(locale, 'home.memberTag'), { exact: true })).toHaveCount(
          0
        )
        await expect(bundle.getByTestId('offer-per-unit')).toHaveCount(0)
        const metaText = (await bundleMeta.textContent()) ?? ''
        expect(metaText.indexOf(memberOnlyChip)).toBeGreaterThan(-1)
        expect(metaText.indexOf(memberOnlyChip)).toBeLessThan(metaText.indexOf(bundleChip))
        expect(metaText.indexOf(bundleChip)).toBeLessThan(metaText.indexOf(maxChip))

        for (const option of [memberOnly, dual, bundle]) {
          await expect
            .poll(() => option.evaluate((el) => el.scrollWidth - el.clientWidth))
            .toBeLessThanOrEqual(1)
        }
        const documentOverflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth
        )
        expect(
          documentOverflow,
          `no horizontal overflow at ${width}px ${locale}`
        ).toBeLessThanOrEqual(0)

        const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
        const severe = results.violations.filter(
          (violation) => violation.impact === 'critical' || violation.impact === 'serious'
        )
        expect(
          severe,
          `axe violations on picker Non-member ${width}px ${locale}:\n${JSON.stringify(severe, null, 2)}`
        ).toEqual([])

        await dialog.getByTestId('shopping-add-item-close').click()
        await expect(dialog).toHaveCount(0)
      }
    }
  })
})
