import { expect, test } from '@playwright/test'
import {
  CAMPAIGN_CURRENT_ID,
  E2E_LOCALES,
  GUEST_STORE_KEY,
  contrastRatio,
  gotoWithLocale,
} from './helpers'

test.describe('Keyboard navigation, focus visibility, dialog focus trap & brochure arrow keys', () => {
  test('Skip link jumps to #main-content and :focus-visible outline renders', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await gotoWithLocale(page, '/?fixture=partial-total', 'id')

    await page.keyboard.press('Tab')
    const skipLink = page.locator('a.skip-link')
    await expect(skipLink).toBeFocused()
    const skipBox = await skipLink.boundingBox()
    expect(skipBox?.x ?? -1).toBeGreaterThanOrEqual(0)

    await page.keyboard.press('Enter')
    const activeId = await page.evaluate(() => document.activeElement?.id ?? '')
    expect(activeId).toBe('main-content')

    await page.keyboard.press('Tab')
    const focusVisual = await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null
      if (!active) return null
      const style = window.getComputedStyle(active)
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
      }
    })
    expect(focusVisual).not.toBeNull()
    expect(focusVisual?.outlineStyle).not.toBe('none')
  })

  test('Home hero chip focus ring is gold; date-picker modal controls use berry with >=3:1 contrast (#1161)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/?fixture=partial-total', 'id')

    const dateChip = page.getByRole('button', { name: 'Pilih tanggal' })
    for (let step = 0; step < 15; step += 1) {
      await page.keyboard.press('Tab')
      if (await dateChip.evaluate((el) => el === document.activeElement)) {
        break
      }
    }
    await expect(dateChip).toBeFocused()
    const chipRing = await dateChip.evaluate((el) => {
      const style = window.getComputedStyle(el)
      return {
        outlineStyle: style.outlineStyle,
        outlineColor: style.outlineColor,
        focusVisible: el.matches(':focus-visible'),
      }
    })
    expect(chipRing.focusVisible).toBe(true)
    expect(chipRing.outlineStyle).not.toBe('none')
    expect(chipRing.outlineColor).toBe('rgb(245, 166, 23)')
    // Gold on the lightest hero gradient stop (#40242B); darker stops are higher.
    expect(contrastRatio(chipRing.outlineColor, '#40242b')).toBeGreaterThanOrEqual(3)

    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    const dialogRings: Array<{
      label: string
      outlineStyle: string
      outlineColor: string
      focusVisible: boolean
      panelBg: string
      isDay: boolean
    }> = []
    for (let step = 0; step < 45; step += 1) {
      const ring = await page.evaluate(() => {
        const dialogEl = document.querySelector('[role="dialog"]')
        const active = document.activeElement
        if (
          !(dialogEl instanceof HTMLElement) ||
          !(active instanceof HTMLElement) ||
          !dialogEl.contains(active)
        ) {
          return null
        }
        const style = window.getComputedStyle(active)
        return {
          label:
            active.getAttribute('aria-label') ?? (active.textContent ?? '').trim().slice(0, 30),
          outlineStyle: style.outlineStyle,
          outlineColor: style.outlineColor,
          focusVisible: active.matches(':focus-visible'),
          panelBg: window.getComputedStyle(dialogEl).backgroundColor,
          isDay: active.hasAttribute('aria-pressed'),
        }
      })
      if (ring) {
        dialogRings.push(ring)
      }
      await page.keyboard.press('Tab')
    }
    expect(dialogRings.length).toBeGreaterThan(5)
    expect(dialogRings.some((ring) => ring.isDay)).toBe(true)
    for (const ring of dialogRings) {
      expect(ring.focusVisible, `dialog control ${ring.label} not focus-visible`).toBe(true)
      expect(ring.outlineStyle, `dialog control ${ring.label} missing outline`).not.toBe('none')
      expect(ring.outlineColor, `dialog control ${ring.label}`).toBe('rgb(194, 14, 86)')
      expect(
        contrastRatio(ring.outlineColor, ring.panelBg),
        `dialog control ${ring.label} ring contrast`
      ).toBeGreaterThanOrEqual(3)
    }

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })

  test('Home light StatePanel (offline warn and empty porcelain) focus rings use berry with >=3:1 contrast (#1161)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })

    for (const panelCase of [
      { path: '/?fixture=offline', selector: 'section.a1-focus-light', name: 'offline warn panel' },
      { path: '/?fixture=empty', selector: 'section.a1-panel', name: 'empty porcelain panel' },
    ]) {
      await gotoWithLocale(page, panelCase.path, 'id')
      const panel = page.locator(panelCase.selector).first()
      await expect(panel).toBeVisible()

      let ring: {
        label: string
        outlineStyle: string
        outlineColor: string
        focusVisible: boolean
        panelBg: string
      } | null = null
      for (let step = 0; step < 30; step += 1) {
        await page.keyboard.press('Tab')
        ring = await panel.evaluate((panelEl) => {
          const active = document.activeElement
          if (
            !(panelEl instanceof HTMLElement) ||
            !(active instanceof HTMLElement) ||
            !panelEl.contains(active)
          ) {
            return null
          }
          const style = window.getComputedStyle(active)
          return {
            label:
              active.getAttribute('aria-label') ?? (active.textContent ?? '').trim().slice(0, 30),
            outlineStyle: style.outlineStyle,
            outlineColor: style.outlineColor,
            focusVisible: active.matches(':focus-visible'),
            panelBg: window.getComputedStyle(panelEl).backgroundColor,
          }
        })
        if (ring) {
          break
        }
      }
      expect(ring, `no focusable control reached in ${panelCase.name}`).not.toBeNull()
      if (!ring) {
        continue
      }
      expect(ring.focusVisible, `${panelCase.name} control not focus-visible`).toBe(true)
      expect(ring.outlineStyle, `${panelCase.name} control missing outline`).not.toBe('none')
      expect(ring.outlineColor, `${panelCase.name} control ring`).toBe('rgb(194, 14, 86)')
      expect(
        contrastRatio(ring.outlineColor, ring.panelBg),
        `${panelCase.name} ring contrast`
      ).toBeGreaterThanOrEqual(3)
    }
  })

  test('Promo explorer slab controls use the gold A1 focus ring with >=3:1 contrast (#1162)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/promos?fixture=partial-total', 'id')
    await expect(page.getByRole('region', { name: 'Cari & Filter Promo' })).toBeVisible()

    const rings: Array<{
      label: string
      outlineStyle: string
      outlineColor: string
      focusVisible: boolean
      slabBg: string
    }> = []
    for (let step = 0; step < 60; step += 1) {
      await page.keyboard.press('Tab')
      const ring = await page.evaluate(() => {
        const active = document.activeElement
        const slab = document.querySelector('.a1-slab')
        if (
          !(active instanceof HTMLElement) ||
          !(slab instanceof HTMLElement) ||
          !slab.contains(active)
        ) {
          return null
        }
        const style = window.getComputedStyle(active)
        return {
          label:
            active.getAttribute('aria-label') ?? (active.textContent ?? '').trim().slice(0, 30),
          outlineStyle: style.outlineStyle,
          outlineColor: style.outlineColor,
          focusVisible: active.matches(':focus-visible'),
          slabBg: window.getComputedStyle(slab).backgroundColor,
        }
      })
      if (ring) {
        rings.push(ring)
      }
    }
    // Date trigger, sort select and the category chips are all focusable inside
    // the slab; at least the date/sort pair plus one category chip must appear.
    expect(rings.length).toBeGreaterThanOrEqual(3)
    for (const ring of rings) {
      expect(ring.focusVisible, `slab control ${ring.label} not focus-visible`).toBe(true)
      expect(ring.outlineStyle, `slab control ${ring.label} missing outline`).not.toBe('none')
      expect(ring.outlineColor, `slab control ${ring.label} ring`).toBe('rgb(245, 166, 23)')
      expect(
        contrastRatio(ring.outlineColor, ring.slabBg),
        `slab control ${ring.label} ring contrast`
      ).toBeGreaterThanOrEqual(3)
    }
  })

  test('ModalDialog traps Tab focus and restores focus to trigger on Escape', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await gotoWithLocale(page, '/promos?fixture=partial-total', 'id')

    const dateTrigger = page.getByRole('button', { name: /Pilih tanggal/i })
    await dateTrigger.focus()
    await expect(dateTrigger).toBeFocused()
    await page.keyboard.press('Enter')

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    for (let step = 0; step < 12; step += 1) {
      await page.keyboard.press('Tab')
      const insideDialog = await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]')
        return Boolean(dlg && document.activeElement && dlg.contains(document.activeElement))
      })
      expect(insideDialog).toBe(true)
    }

    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(dateTrigger).toBeFocused()
  })

  test('BrochureViewer supports ArrowRight / ArrowLeft page stepping when focused', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })

    const pageSvg =
      'data:image/svg+xml;utf8,' +
      encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 280"><rect width="200" height="280" fill="#FAF6F0"/></svg>'
      )

    await page.route('**/api/v1/meta*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          asOf: '2026-12-01',
          nextTransitionAt: '2026-12-01T17:00:00.000Z',
          enabledPublicStoreCount: 1,
          retailers: [
            {
              id: '01930000-0000-7000-8000-000000000201',
              slug: 'superindo',
              name: 'Superindo',
              regions: [
                {
                  id: '01930000-0000-7000-8000-000000000101',
                  code: 'jkt-plm',
                  name: 'Jabodetabek-Palembang',
                },
              ],
              storeSources: [
                {
                  id: '01930000-0000-7000-8000-000000000301',
                  regionId: '01930000-0000-7000-8000-000000000101',
                  storeCode: 'superindo-jkt',
                  name: 'Superindo',
                  lastCheckedAt: '2026-12-01T02:15:00.000Z',
                },
              ],
            },
          ],
        }),
      })
    })

    await page.route(`**/api/v1/campaigns/${CAMPAIGN_CURRENT_ID}*`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'current',
          campaign: {
            campaignId: CAMPAIGN_CURRENT_ID,
            campaignRevisionId: CAMPAIGN_CURRENT_ID,
            storeSourceId: '01930000-0000-7000-8000-000000000301',
            storeName: 'Superindo',
            retailerId: '01930000-0000-7000-8000-000000000201',
            retailerSlug: 'superindo',
            retailerName: 'Superindo',
            sourceCampaignRef: 'superindo-weekly-2026-w48',
            title: 'Katalog Mingguan Superindo',
            validFrom: '2026-11-28',
            validUntil: '2026-12-05',
            validUntilInclusive: '2026-12-04',
            status: 'current',
            pageCount: 2,
            verifiedOfferCount: 1,
            coverEvidence: {
              sha256Hex: '1'.repeat(64),
              url: pageSvg,
              mimeType: 'image/svg+xml',
              sourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
              attribution: 'Superindo Indonesia',
            },
            createdAt: '2026-12-01T02:15:00.000Z',
          },
          pages: [
            {
              pageId: 'p1',
              pageNo: 1,
              sha256Hex: '1'.repeat(64),
              url: pageSvg,
              mimeType: 'image/svg+xml',
              sourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
              attribution: 'Superindo Indonesia',
            },
            {
              pageId: 'p2',
              pageNo: 2,
              sha256Hex: '2'.repeat(64),
              url: pageSvg,
              mimeType: 'image/svg+xml',
              sourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
              attribution: 'Superindo Indonesia',
            },
          ],
          offers: [],
          pageOfferCount: 0,
          pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
          meta: { asOf: '2026-12-01', nextTransitionAt: '2026-12-01T17:00:00.000Z' },
        }),
      })
    })

    await gotoWithLocale(page, `/campaigns/${CAMPAIGN_CURRENT_ID}?view=brochure`, 'id')
    const viewer = page.getByRole('region', { name: /Brosur asli/i })
    const pageMarker = page.getByTestId('campaign-brochure-pager-page')
    await expect(pageMarker).toHaveText('1/2')
    await viewer.focus()
    await page.keyboard.press('ArrowRight')
    await expect(pageMarker).toHaveText('2/2')
    await page.keyboard.press('ArrowLeft')
    await expect(pageMarker).toHaveText('1/2')
  })

  test('Campaign tabs follow the WAI-ARIA tabs keyboard pattern at 390px in id and en (#1129)', async ({
    page,
  }) => {
    for (const locale of E2E_LOCALES) {
      await page.setViewportSize({ width: 390, height: 844 })
      await gotoWithLocale(page, `/campaigns/${CAMPAIGN_CURRENT_ID}?fixture=paged`, locale)
      // Owner refinement 2027-01-02: the brochure flip view is the default and
      // the first tab; the product list is one ArrowRight away.
      const productsTab = page.getByRole('tab', { name: /^(Produk|Products)/ })
      const brochureTab = page.getByRole('tab', { name: /^(Brosur|Brochure)/ })
      await expect(page.getByRole('tab')).toHaveCount(2)
      await expect(brochureTab).toHaveAttribute('tabindex', '0')
      await expect(brochureTab).toHaveAttribute('aria-selected', 'true')
      await expect(productsTab).toHaveAttribute('tabindex', '-1')
      await expect(page.getByRole('tabpanel', { name: /^(Brosur|Brochure)/ })).toBeVisible()

      await productsTab.focus()
      // ArrowRight wraps from the last tab to the first.
      await page.keyboard.press('ArrowRight')
      await expect(brochureTab).toBeFocused()
      await expect(brochureTab).toHaveAttribute('aria-selected', 'true')
      await expect(brochureTab).toHaveAttribute('tabindex', '0')
      await expect(productsTab).toHaveAttribute('tabindex', '-1')
      await expect(page.getByRole('tabpanel', { name: /^(Brosur|Brochure)/ })).toBeVisible()

      await page.keyboard.press('Home')
      await expect(brochureTab).toBeFocused()
      await expect(brochureTab).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('tabpanel', { name: /^(Brosur|Brochure)/ })).toBeVisible()

      await page.keyboard.press('End')
      await expect(productsTab).toBeFocused()
      await expect(productsTab).toHaveAttribute('aria-selected', 'true')

      // ArrowRight wraps from the last tab to the first; ArrowLeft wraps back.
      await page.keyboard.press('ArrowRight')
      await expect(brochureTab).toBeFocused()
      await expect(brochureTab).toHaveAttribute('aria-selected', 'true')
      await page.keyboard.press('ArrowLeft')
      await expect(productsTab).toBeFocused()
      await page.keyboard.press('ArrowLeft')
      await expect(brochureTab).toBeFocused()
      await expect(brochureTab).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByRole('tabpanel', { name: /^(Brosur|Brochure)/ })).toBeVisible()
    }
  })

  test('Shopping quantity group is a labelled role=group and its steppers work from the keyboard (#1129)', async ({
    page,
  }) => {
    for (const locale of E2E_LOCALES) {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.addInitScript(
        ({ key, lang }) => {
          window.localStorage.setItem(
            key,
            JSON.stringify({
              schemaVersion: 1,
              locale: lang,
              retailerRegionId: null,
              watchlistItems: [],
              shoppingList: {
                updatedAt: '2026-12-01T00:00:00.000Z',
                items: [
                  {
                    localId: 'a11y-qty-1',
                    kind: 'custom',
                    customLabel: 'Gula',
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
        { key: GUEST_STORE_KEY, lang: locale }
      )
      await gotoWithLocale(page, '/shopping?fixture=partial-total', locale)

      const quantityLabel = locale === 'id' ? 'Jumlah' : 'Quantity'
      const qtyGroup = page.getByRole('group', { name: `${quantityLabel} 1` })
      await expect(qtyGroup).toBeVisible()
      const increase = page.getByRole('button', {
        name: locale === 'id' ? 'Tambah jumlah Gula' : 'Increase quantity Gula',
      })
      const decrease = page.getByRole('button', {
        name: locale === 'id' ? 'Kurangi jumlah Gula' : 'Decrease quantity Gula',
      })
      await expect(decrease).toBeDisabled()

      await increase.focus()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('group', { name: `${quantityLabel} 2` })).toBeVisible()

      await decrease.focus()
      await page.keyboard.press('Space')
      await expect(page.getByRole('group', { name: `${quantityLabel} 1` })).toBeVisible()
    }
  })
})
