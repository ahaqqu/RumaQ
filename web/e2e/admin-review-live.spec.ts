import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { gotoWithLocale } from './helpers'

const REV_ID = '01930000-0000-7000-8000-000000008001'
const TASK_EXT_ID = '01930000-0000-7000-8000-000000008101'
const TASK_ID_ID = '01930000-0000-7000-8000-000000008102'
const TASK_PUB_ID = '01930000-0000-7000-8000-000000008104'
const PROD_EXISTING_ID = '01930000-0000-7000-8000-000000002001'
const IMG_CAND_1 = '01930000-0000-7000-8000-000000009101'
const IMG_CAND_2 = '01930000-0000-7000-8000-000000009102'
const BATCH_ID = '01930000-0000-7000-8000-000000007001'

const PAGE_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560"><rect width="400" height="560" fill="#FAF6F0"/><rect x="40" y="112" width="160" height="224" fill="#FFFFFF" stroke="#C20E56"/></svg>'
  )

test.describe('Live /admin/review a11y, keyboard navigation & workbench smoke', () => {
  test('supports 5 queues, ArrowRight keyboard roving, bbox crop, D2/D3 identity, unknown cost, and 0 axe critical/serious violations', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })

    await page.route('**/account/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: '01930000-0000-7000-8000-000000009999',
          email: 'admin@rumaq.test',
          roles: ['admin'],
        }),
      })
    })

    const tasks = [
      {
        id: TASK_EXT_ID,
        queue: 'extraction',
        subjectType: 'source_tile',
        subjectId: '01930000-0000-7000-8000-000000005001',
        state: 'open',
        version: 1,
        createdAt: '2026-12-12T00:00:00.000Z',
        summary: {
          title: 'IKAN FILLET PANGASIUS/DORI PCS',
          subtitle: 'Page 8 · Tile 14',
          campaignRevisionId: REV_ID,
          storeSourceId: '01930000-0000-7000-8000-000000000301',
          storeName: 'Superindo',
          pageNo: 8,
          tileNo: 14,
          disposition: 'quarantined',
          reasonCode: 'unit_basis_conflict',
          identityDisposition: 'new_product_requires_approval',
          warnings: ['unit_basis_conflict'],
          suggestedCategorySlug: 'ikan-segar',
          suggestedCategoryConfidence: 0.94,
        },
      },
      {
        id: TASK_ID_ID,
        queue: 'identity',
        subjectType: 'extraction_item',
        subjectId: '01930000-0000-7000-8000-000000005002',
        state: 'open',
        version: 1,
        createdAt: '2026-12-12T00:00:00.000Z',
        summary: {
          title: 'Sania Minyak Goreng Pouch 2 L',
          subtitle: 'Page 2 · Tile 1',
          campaignRevisionId: REV_ID,
          storeSourceId: '01930000-0000-7000-8000-000000000301',
          storeName: 'Superindo',
          pageNo: 2,
          tileNo: 1,
          disposition: 'accepted',
          reasonCode: null,
          identityDisposition: 'ambiguous_requires_review',
          warnings: [],
          suggestedCategorySlug: 'minyak-goreng',
          suggestedCategoryConfidence: 0.92,
        },
      },
      {
        id: TASK_PUB_ID,
        queue: 'publication',
        subjectType: 'publication_batch',
        subjectId: BATCH_ID,
        state: 'open',
        version: 1,
        createdAt: '2026-12-12T00:00:00.000Z',
        summary: {
          title: 'Batch Publikasi Superindo',
          subtitle: 'Draft',
          campaignRevisionId: REV_ID,
          storeSourceId: '01930000-0000-7000-8000-000000000301',
          storeName: 'Superindo',
          pageNo: null,
          tileNo: null,
          disposition: null,
          reasonCode: null,
          identityDisposition: null,
          warnings: [],
          suggestedCategorySlug: null,
          suggestedCategoryConfidence: null,
        },
      },
    ]

    await page.route('**/api/admin/review/queues*', async (route) => {
      const url = new URL(route.request().url())
      const queue = url.searchParams.get('queue')
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          counts: {
            coverage: 0,
            extraction: 1,
            identity: 1,
            category: 0,
            publication: 1,
            totalOpen: 3,
          },
          tasks: queue ? tasks.filter((t) => t.queue === queue) : tasks,
          revisions: [
            {
              id: REV_ID,
              campaignId: '01930000-0000-7000-8000-000000000401',
              sourceCampaignRef: 'katalog-mingguan-superindo',
              title: 'Katalog Mingguan Superindo',
              storeSourceId: '01930000-0000-7000-8000-000000000301',
              storeName: 'Superindo',
              storeSourceVersion: 1,
              coverageState: 'capturing',
              version: 1,
              pageCount: 13,
              openTaskCount: 3,
            },
          ],
        }),
      })
    })

    await page.route('**/api/admin/review/tasks/*', async (route) => {
      if (route.request().method() !== 'GET') {
        await route.abort()
        return
      }
      const taskId = route.request().url().split('/').pop()!
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          task: {
            id: taskId,
            queue:
              taskId === TASK_EXT_ID
                ? 'extraction'
                : taskId === TASK_ID_ID
                  ? 'identity'
                  : 'publication',
            subjectType: 'source_tile',
            subjectId: '01930000-0000-7000-8000-000000005001',
            state: 'open',
            version: 1,
          },
          decisions: [],
          campaignContext: {
            campaignId: '01930000-0000-7000-8000-000000000401',
            campaignRevisionId: REV_ID,
            revisionNo: 1,
            revisionVersion: 1,
            coverageState: 'capturing',
            discoveredPages: 13,
            discoveredTiles: 163,
            title: 'Katalog Mingguan Superindo',
            validFrom: '2026-12-10',
            validUntilInclusive: '2026-12-16',
            storeSourceId: '01930000-0000-7000-8000-000000000301',
            storeCode: 'superindo-jkt',
            storeName: 'Superindo',
            retailerId: '01930000-0000-7000-8000-000000000201',
            retailerSlug: 'superindo',
            retailerName: 'Superindo',
            defaultRegionId: '01930000-0000-7000-8000-000000000101',
          },
          brochurePage: {
            pageId: '01930000-0000-7000-8000-000000009001',
            pageNo: 8,
            sha256Hex: 'a'.repeat(64),
            publicUrl: PAGE_SVG,
            sourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
            mimeType: 'image/svg+xml',
            attribution: 'Superindo Indonesia',
          },
          rawExtraction: {
            id: '01930000-0000-7000-8000-000000006001',
            rawResponseSha256Hex: 'b'.repeat(64),
            parseStatus: 'parsed',
            parseError: null,
            createdAt: '2026-12-12T00:00:00.000Z',
            rawOcrText: '{"name":"IKAN FILLET PANGASIUS/DORI PCS"}',
            rawOcrJson: { name: 'IKAN FILLET PANGASIUS/DORI PCS' },
          },
          sourceTile: {
            id: '01930000-0000-7000-8000-000000005001',
            campaignRevisionId: REV_ID,
            pageId: '01930000-0000-7000-8000-000000009001',
            tileNo: 14,
            disposition: 'quarantined',
            reasonCode: 'unit_basis_conflict',
            evidenceBbox: [0.1, 0.2, 0.5, 0.6],
            decisionId: null,
            decidedBy: null,
          },
          extractionItem: {
            id: '01930000-0000-7000-8000-000000005101',
            rawExtractionId: '01930000-0000-7000-8000-000000006001',
            campaignPageId: '01930000-0000-7000-8000-000000009001',
            tileNo: 14,
            rawName: 'IKAN FILLET PANGASIUS/DORI PCS',
            normalizedName: 'ikan fillet pangasius dori',
            rawBrand: null,
            normalizedBrand: '',
            sizeRaw: '100g',
            sizeValue: 100,
            sizeUnit: 'g',
            packCount: 1,
            packLabel: 'Pcs',
            form: null,
            variant: null,
            shelfPriceIdr: null,
            originalPriceIdr: null,
            memberPriceIdr: 12500,
            validFrom: '2026-12-10',
            validUntil: '2026-12-16',
            expectedDisposition: 'quarantined',
            validatorWarnings: ['unit_basis_conflict'],
            identityDisposition: 'ambiguous_requires_review',
            matchedProductId: null,
            evidenceBbox: [0.1, 0.2, 0.5, 0.6],
            payloadJson: {},
          },
          offer: null,
          splitLineItem: null,
          identityCandidates:
            taskId === TASK_ID_ID
              ? [
                  {
                    rank: 1,
                    productId: PROD_EXISTING_ID,
                    name: 'Minyak Goreng Pouch',
                    brand: 'Sania',
                    sizeLabel: '2 L',
                    sizeValue: 2000,
                    sizeUnit: 'ml',
                    packCount: 1,
                    packLabel: 'Pouch',
                    form: null,
                    variant: null,
                    categorySlug: 'minyak-goreng',
                    approved: true,
                    trgmSimilarity: 0.89,
                    aliasSimilarity: 0.94,
                    blockingPassed: true,
                    blockingReasons: [],
                  },
                ]
              : [],
          product: null,
          categorySuggestion:
            taskId === TASK_ID_ID
              ? {
                  id: '01930000-0000-7000-8000-000000009501',
                  taxonomyVersion: 'v0.4',
                  suggestedSlug: 'minyak-goreng',
                  confidence: 0.92,
                  lowConfidence: false,
                  probabilities: { 'minyak-goreng': 0.92 },
                  status: 'pending',
                }
              : null,
          imageCandidates:
            taskId === TASK_ID_ID
              ? [
                  {
                    id: IMG_CAND_1,
                    targetType: 'extraction_item',
                    productId: null,
                    extractionItemId: '01930000-0000-7000-8000-000000005101',
                    sha256Hex: 'c'.repeat(64),
                    url: PAGE_SVG,
                    source: 'open_food_facts',
                    sourceUrl: 'https://world.openfoodfacts.org/product/1',
                    attribution: 'Open Food Facts',
                    sourceBrand: 'Sania',
                    brandMatchStatus: 'matched',
                    imageKind: 'exact_packshot',
                    width: 400,
                    height: 400,
                    status: 'pending',
                  },
                  {
                    id: IMG_CAND_2,
                    targetType: 'extraction_item',
                    productId: null,
                    extractionItemId: '01930000-0000-7000-8000-000000005101',
                    sha256Hex: 'd'.repeat(64),
                    url: PAGE_SVG,
                    source: 'gemini_search_grounding',
                    sourceUrl: 'https://example.com/oil.jpg',
                    attribution: 'Retailer',
                    sourceBrand: 'OtherBrand',
                    brandMatchStatus: 'mismatch',
                    imageKind: 'illustrative_placeholder',
                    width: 300,
                    height: 300,
                    status: 'pending',
                  },
                ]
              : [],
          publicationBatch:
            taskId === TASK_PUB_ID
              ? {
                  id: BATCH_ID,
                  state: 'draft',
                  version: 1,
                  manifestHashHex: 'f'.repeat(64),
                  preview: {
                    additionsCount: 5,
                    removalsCount: 0,
                    correctionsCount: 1,
                    additions: [],
                    removals: [],
                    corrections: [],
                    acceptedOfferCount: 5,
                    validityWindow: { validFrom: '2026-12-10', validUntilInclusive: '2026-12-16' },
                    excludedItems: [],
                    totalCostUsd: null,
                    costPerAcceptedOfferUsd: null,
                    reviewTimeSeconds: 60,
                    reviewMinutes: 1,
                    blockers: [],
                  },
                }
              : null,
          availableCategories: [
            {
              taxonomyVersion: 'v0.4',
              slug: 'minyak-goreng',
              criteria: 'Cooking oil',
              displayOrder: 1,
            },
          ],
        }),
      })
    })

    await gotoWithLocale(page, '/admin/review', 'id')

    const extractionTab = page.getByRole('tab', { name: /Ekstraksi/i })
    await expect(extractionTab).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('live-admin-bbox-crop')).toBeVisible()

    // Desktop-first admin shell: > 1000px main content, omitted consumer bottom nav, home link visible
    const mainBox1280 = await page.locator('main#main-content').boundingBox()
    expect(mainBox1280?.width ?? 0).toBeGreaterThan(1000)
    await expect(page.getByRole('navigation', { name: 'Navigasi bawah' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /Kembali ke Beranda/i })).toBeVisible()

    // Axe WCAG 2.2 AA check on live /admin/review (Extraction)
    const extAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(
      extAxe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([])

    // Clicking "Minta ekstraksi ulang" switches mode without firing a POST and shows confirmation button
    let extractionPostFired = false
    page.on('request', (req) => {
      if (req.url().includes('/extraction-decision') && req.method() === 'POST') {
        extractionPostFired = true
      }
    })
    const reextractModeBtn = page.getByRole('button', { name: /Minta ekstraksi ulang/i })
    await reextractModeBtn.click()
    await expect(reextractModeBtn).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('submit-request-reextract')).toBeVisible()
    expect(extractionPostFired).toBe(false)
    await page.getByRole('button', { name: /Terima & simpan ubin/i }).click()
    await expect(page.getByTestId('submit-accept-tile')).toBeVisible()

    // Keyboard ArrowRight switches from Extraction -> Identity
    await extractionTab.focus()
    await page.keyboard.press('ArrowRight')
    const identityTab = page.getByRole('tab', { name: /Identitas/i })
    await expect(identityTab).toBeFocused()
    await expect(identityTab).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('button', { name: /Gunakan saran: Minyak Goreng/i })).toBeVisible()

    // App-matched candidate photo card dimensions (>= 180 x 135), illustrative overlay, fit toggle & lightbox
    const cand1 = page.getByTestId(`image-candidate-${IMG_CAND_1}`)
    const cand1Img = cand1.locator('img')
    await expect(cand1Img).toBeVisible()
    const cand1Box1280 = await cand1Img.boundingBox()
    expect(cand1Box1280?.width ?? 0).toBeGreaterThanOrEqual(180)
    expect(cand1Box1280?.height ?? 0).toBeGreaterThanOrEqual(135)
    await expect(cand1Img).toHaveCSS('object-fit', 'cover')

    const cand2 = page.getByTestId(`image-candidate-${IMG_CAND_2}`)
    await expect(cand2.getByTestId('illustrative-photo-badge')).toBeVisible()

    // Toggle preview fit between App card view (4:3) and Full photo (uncropped)
    await page.getByRole('button', { name: /Foto penuh \(utuh\)/i }).click()
    await expect(cand1Img).toHaveCSS('object-fit', 'contain')
    await page.getByRole('button', { name: /Tampilan kartu app \(4:3\)/i }).click()
    await expect(cand1Img).toHaveCSS('object-fit', 'cover')

    // Click to enlarge opens ModalDialog lightbox and passes axe
    await page.getByRole('button', { name: /Perbesar foto dari open_food_facts/i }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('400 × 400')
    await expect(dialog.getByRole('link', { name: /Buka sumber resmi/i })).toHaveAttribute(
      'href',
      'https://world.openfoodfacts.org/product/1'
    )
    const lightboxAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(
      lightboxAxe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([])
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Verify 1440x900 desktop viewport bounds & candidate preview box
    await page.setViewportSize({ width: 1440, height: 900 })
    const mainBox1440 = await page.locator('main#main-content').boundingBox()
    expect(mainBox1440?.width ?? 0).toBeGreaterThan(1000)
    await expect(page.getByRole('navigation', { name: 'Navigasi bawah' })).toHaveCount(0)
    const cand1Box1440 = await cand1Img.boundingBox()
    expect(cand1Box1440?.width ?? 0).toBeGreaterThanOrEqual(180)
    expect(cand1Box1440?.height ?? 0).toBeGreaterThanOrEqual(135)

    const idAxe1440 = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(
      idAxe1440.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([])

    // Switch to Publication tab and verify Unknown cost (never $0.00)
    await page.getByRole('tab', { name: /Publikasi/i }).click()
    await expect(page.getByTestId('live-admin-provider-cost')).toContainText(/Unknown/i)
    await expect(page.getByTestId('live-admin-provider-cost')).not.toContainText(/\$0\.00/)
  })
})
