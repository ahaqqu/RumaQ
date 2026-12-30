import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { formatCategorySlugLabel } from '../src/features/catalog/catalog-copy'
import { gotoWithLocale, seedSignedInHint } from './helpers'
import { copy } from './i18n'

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
    await seedSignedInHint(page)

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

    await page.route('**/api/admin/sources', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sources: [
            {
              id: '01930000-0000-7000-8000-000000000301',
              storeCode: 'superindo-jabodetabek-palembang',
              name: 'Superindo (Jabodetabek-Palembang)',
              pluginSlug: 'superindo',
              retailerId: '01930000-0000-7000-8000-000000000201',
              retailerSlug: 'superindo',
              retailerName: 'Superindo',
              regionId: '01930000-0000-7000-8000-000000000101',
              regionCode: 'jabodetabek-palembang',
              regionName: 'Jabodetabek-Palembang',
              runMode: 'scheduled',
              publicVisibility: 'public',
              certificationState: 'certified',
              runnable: true,
              version: 3,
              latestCertification: {
                id: '01930000-0000-7000-8000-000000000501',
                certifiedBy: '01930000-0000-7000-8000-000000009999',
                scope: 'superindo-jabodetabek-palembang-gate-c4-weekly',
                createdAt: '2026-12-27T04:00:00.000Z',
              },
            },
            {
              id: '01930000-0000-7000-8000-000000000302',
              storeCode: 'hijrah-meatshop-jabodetabek-bandung',
              name: 'Hijrahfood Meatshop (Jabodetabek-Bandung)',
              pluginSlug: 'instagram-promo',
              retailerId: '01930000-0000-7000-8000-000000000202',
              retailerSlug: 'hijrah-meatshop',
              retailerName: 'Hijrahfood Meatshop',
              regionId: '01930000-0000-7000-8000-000000000102',
              regionCode: 'jabodetabek-bandung',
              regionName: 'Jabodetabek-Bandung',
              runMode: 'manual_only',
              publicVisibility: 'hidden',
              certificationState: 'uncertified',
              runnable: true,
              version: 1,
              latestCertification: null,
            },
          ],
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

    const extractionTab = page.getByRole('tab', { name: copy('id', 'admin.tabExtraction') })
    await expect(extractionTab).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('live-admin-bbox-crop')).toBeVisible()

    // Desktop-first admin shell: > 1000px main content, omitted consumer bottom nav, home link visible
    const mainBox1280 = await page.locator('main#main-content').boundingBox()
    expect(mainBox1280?.width ?? 0).toBeGreaterThan(1000)
    await expect(
      page.getByRole('navigation', { name: copy('id', 'nav.mobileNavLabel') })
    ).toHaveCount(0)
    await expect(page.getByRole('link', { name: copy('id', 'common.backHome') })).toBeVisible()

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
    const reextractModeBtn = page.getByRole('button', { name: copy('id', 'admin.actionReextract') })
    await reextractModeBtn.click()
    await expect(reextractModeBtn).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('submit-request-reextract')).toBeVisible()
    expect(extractionPostFired).toBe(false)
    await page.getByRole('button', { name: copy('id', 'admin.actionAcceptTile') }).click()
    await expect(page.getByTestId('submit-accept-tile')).toBeVisible()

    // Keyboard ArrowRight switches from Extraction -> Identity
    await extractionTab.focus()
    await page.keyboard.press('ArrowRight')
    const identityTab = page.getByRole('tab', { name: copy('id', 'admin.tabIdentity') })
    await expect(identityTab).toBeFocused()
    await expect(identityTab).toHaveAttribute('aria-selected', 'true')
    await expect(
      page.getByRole('button', {
        name: copy('id', 'admin.acceptSuggestedCategoryChip', {
          slug: formatCategorySlugLabel('minyak-goreng', 'id'),
          pct: 92,
        }),
      })
    ).toBeVisible()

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
    await page.getByRole('button', { name: copy('id', 'admin.imagePreviewFullPhoto') }).click()
    await expect(cand1Img).toHaveCSS('object-fit', 'contain')
    await page.getByRole('button', { name: copy('id', 'admin.imagePreviewAppCard') }).click()
    await expect(cand1Img).toHaveCSS('object-fit', 'cover')

    // Click to enlarge opens ModalDialog lightbox and passes axe
    await page
      .getByRole('button', {
        name: copy('id', 'admin.inspectPhotoAction', { source: 'open_food_facts' }),
      })
      .click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('400 × 400')
    await expect(
      dialog.getByRole('link', { name: copy('id', 'common.openOfficialSource') })
    ).toHaveAttribute('href', 'https://world.openfoodfacts.org/product/1')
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
    await expect(
      page.getByRole('navigation', { name: copy('id', 'nav.mobileNavLabel') })
    ).toHaveCount(0)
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
    await page.getByRole('tab', { name: copy('id', 'admin.tabPublication') }).click()
    await expect(page.getByTestId('live-admin-provider-cost')).toContainText(
      copy('id', 'admin.costUnknownUsd')
    )
    await expect(page.getByTestId('live-admin-provider-cost')).not.toContainText(/\$0\.00/)
  })

  test('Slice 932-4 Compact Bulk-Approve Table, 1-click SKU split, canonical pre-fill, and 0 axe critical/serious violations', async ({
    page,
  }) => {
    const TASK_COMPACT_1 = '01930000-0000-7000-8000-000000008401'
    const TASK_COMPACT_2 = '01930000-0000-7000-8000-000000008402'
    const IMG_E2E_1 = '01930000-0000-7000-8000-000000009401'
    const IMG_E2E_2 = '01930000-0000-7000-8000-000000009402'

    await page.setViewportSize({ width: 1280, height: 800 })
    await seedSignedInHint(page)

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

    await page.route('**/api/admin/sources', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sources: [
            {
              id: '01930000-0000-7000-8000-000000000301',
              storeCode: 'superindo-jabodetabek-palembang',
              name: 'Superindo (Jabodetabek-Palembang)',
              pluginSlug: 'superindo',
              retailerId: '01930000-0000-7000-8000-000000000201',
              retailerSlug: 'superindo',
              retailerName: 'Superindo',
              regionId: '01930000-0000-7000-8000-000000000101',
              regionCode: 'jabodetabek-palembang',
              regionName: 'Jabodetabek-Palembang',
              runMode: 'scheduled',
              publicVisibility: 'public',
              certificationState: 'certified',
              runnable: true,
              version: 3,
              latestCertification: {
                id: '01930000-0000-7000-8000-000000000501',
                certifiedBy: '01930000-0000-7000-8000-000000009999',
                scope: 'superindo-jabodetabek-palembang-gate-c4-weekly',
                createdAt: '2026-12-27T04:00:00.000Z',
              },
            },
            {
              id: '01930000-0000-7000-8000-000000000302',
              storeCode: 'hijrah-meatshop-jabodetabek-bandung',
              name: 'Hijrahfood Meatshop (Jabodetabek-Bandung)',
              pluginSlug: 'instagram-promo',
              retailerId: '01930000-0000-7000-8000-000000000202',
              retailerSlug: 'hijrah-meatshop',
              retailerName: 'Hijrahfood Meatshop',
              regionId: '01930000-0000-7000-8000-000000000102',
              regionCode: 'jabodetabek-bandung',
              regionName: 'Jabodetabek-Bandung',
              runMode: 'manual_only',
              publicVisibility: 'hidden',
              certificationState: 'uncertified',
              runnable: true,
              version: 1,
              latestCertification: null,
            },
          ],
        }),
      })
    })

    let approvedFirst = false
    let capturedBatchPayload: unknown = null

    const compactRow1 = {
      taskId: TASK_COMPACT_1,
      subjectType: 'extraction_item',
      subjectId: '01930000-0000-7000-8000-000000005401',
      expectedVersion: 1,
      pageNo: 1,
      tileNo: 2,
      sourceLine: 1,
      brochurePage: {
        pageId: '01930000-0000-7000-8000-000000009001',
        pageNo: 1,
        sha256Hex: 'a'.repeat(64),
        publicUrl: PAGE_SVG,
        mimeType: 'image/svg+xml',
      },
      evidenceBbox: [0.1, 0.2, 0.5, 0.6],
      rawName: 'BANGO KECAP MANIS PCH 520ML',
      canonical: {
        brand: 'Bango',
        name: 'Kecap Manis',
        variant: null,
        sizeValue: 520,
        sizeUnit: 'ml',
        packCount: 1,
        sizeLabel: '520 ml',
        packLabel: 'Pouch',
        form: null,
      },
      prices: [{ basis: 'shelf', amount: 21900, perUnitBasis: null }],
      referenceAmount: 27900,
      memberRequired: false,
      recommendedAction: 'create_and_approve_product',
      recommendedProduct: null,
      recommendedImageCandidateId: IMG_E2E_1,
      imageCandidates: [
        {
          id: IMG_E2E_1,
          sha256Hex: 'c'.repeat(64),
          url: PAGE_SVG,
          brandMatchStatus: 'matched',
          imageKind: 'exact_packshot',
          source: 'open_food_facts',
          width: 400,
          height: 400,
        },
        {
          id: IMG_E2E_2,
          sha256Hex: 'd'.repeat(64),
          url: PAGE_SVG,
          brandMatchStatus: 'unbranded_illustrative',
          imageKind: 'illustrative_placeholder',
          source: 'gemini_search_grounding',
          width: 500,
          height: 500,
        },
      ],
      recommendedCategorySlug: 'bumbu-masak',
      categoryConfidence: 0.96,
      categoryInputModality: 'text_and_crop',
      cleanReadyReasons: ['C1_ACCEPTED'],
    }

    const compactRow2 = {
      ...compactRow1,
      taskId: TASK_COMPACT_2,
      subjectId: '01930000-0000-7000-8000-000000005402',
      pageNo: 3,
      tileNo: 4,
      rawName: 'MAMY POKO PANTS L52',
      canonical: {
        brand: 'MamyPoko',
        name: 'Pants Boy & Girl',
        variant: 'L',
        sizeValue: 52,
        sizeUnit: 'pcs',
        packCount: 1,
        sizeLabel: '52 pcs',
        packLabel: 'Bag',
        form: 'Celana',
      },
      prices: [{ basis: 'shelf', amount: 129900, perUnitBasis: null }],
      referenceAmount: null,
      recommendedImageCandidateId: IMG_E2E_1,
      imageCandidates: [compactRow1.imageCandidates[0]],
      categoryInputModality: 'text_only',
    }

    const attentionTasks = [
      {
        id: TASK_ID_ID,
        queue: 'identity',
        subjectType: 'extraction_item',
        subjectId: '01930000-0000-7000-8000-000000005002',
        state: 'open',
        version: 1,
        createdAt: '2026-12-12T00:00:00.000Z',
        summary: {
          title: 'MamyPoko Pants Multi-Size',
          subtitle: 'Page 4 · Tile 6',
          campaignRevisionId: REV_ID,
          storeSourceId: '01930000-0000-7000-8000-000000000301',
          storeName: 'Superindo',
          pageNo: 4,
          tileNo: 6,
          disposition: 'accepted',
          reasonCode: null,
          identityDisposition: 'multi_variant_quarantine',
          warnings: [],
          suggestedCategorySlug: 'minyak-goreng',
          suggestedCategoryConfidence: 0.91,
        },
      },
      {
        id: TASK_COMPACT_2,
        queue: 'identity',
        subjectType: 'extraction_item',
        subjectId: '01930000-0000-7000-8000-000000005402',
        state: 'open',
        version: 1,
        createdAt: '2026-12-12T00:00:00.000Z',
        summary: {
          title: 'MamyPoko Pants Boy & Girl',
          subtitle: 'Page 3 · Tile 4',
          campaignRevisionId: REV_ID,
          storeSourceId: '01930000-0000-7000-8000-000000000301',
          storeName: 'Superindo',
          pageNo: 3,
          tileNo: 4,
          disposition: 'accepted',
          reasonCode: null,
          identityDisposition: 'new_product_requires_approval',
          warnings: [],
          suggestedCategorySlug: 'bumbu-masak',
          suggestedCategoryConfidence: 0.96,
        },
      },
    ]

    await page.route(`**/api/admin/review/revisions/${REV_ID}/compact-queue*`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          revisionId: REV_ID,
          cleanReady: approvedFirst ? [compactRow2] : [compactRow1, compactRow2],
          needsAttentionCount: 1,
          counts: {
            coverage: 0,
            extraction: 0,
            identity: approvedFirst ? 2 : 3,
            category: 0,
            publication: 0,
            totalOpen: approvedFirst ? 2 : 3,
          },
        }),
      })
    })

    await page.route(`**/api/admin/review/revisions/${REV_ID}/batch-approve`, async (route) => {
      capturedBatchPayload = route.request().postDataJSON()
      approvedFirst = true
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          revisionId: REV_ID,
          approved: [
            {
              taskId: TASK_COMPACT_1,
              decisionId: 'dec-e2e-1',
              productId: 'prod-e2e-1',
              action: 'created',
              offerAccepted: true,
            },
          ],
          failed: [
            {
              taskId: TASK_COMPACT_2,
              code: 'alias_conflict',
              message: 'Alias already claimed',
            },
          ],
          remainingCleanReady: 1,
          remainingTotalOpen: 2,
        }),
      })
    })

    await page.route('**/api/admin/review/queues*', async (route) => {
      const url = new URL(route.request().url())
      const queue = url.searchParams.get('queue')
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          counts: {
            coverage: 0,
            extraction: 0,
            identity: 2,
            category: 0,
            publication: 0,
            totalOpen: 2,
          },
          tasks: queue ? attentionTasks.filter((t) => t.queue === queue) : attentionTasks,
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
              openTaskCount: 2,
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
            queue: 'identity',
            subjectType: 'extraction_item',
            subjectId: '01930000-0000-7000-8000-000000005002',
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
            pageNo: 3,
            sha256Hex: 'a'.repeat(64),
            publicUrl: PAGE_SVG,
            sourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
            mimeType: 'image/svg+xml',
            attribution: 'Superindo Indonesia',
          },
          rawExtraction: null,
          sourceTile: {
            id: '01930000-0000-7000-8000-000000005001',
            campaignRevisionId: REV_ID,
            pageId: '01930000-0000-7000-8000-000000009001',
            tileNo: 4,
            disposition: 'accepted',
            reasonCode: null,
            evidenceBbox: [0.1, 0.2, 0.5, 0.6],
            decisionId: null,
            decidedBy: null,
          },
          extractionItem: {
            id: '01930000-0000-7000-8000-000000005402',
            rawExtractionId: '01930000-0000-7000-8000-000000006001',
            campaignPageId: '01930000-0000-7000-8000-000000009001',
            tileNo: 4,
            rawName: 'MAMY POKO PANTS BOY & GIRL BAG L52, XL46',
            normalizedName: 'mamy poko pants noisy',
            rawBrand: 'MAMY POKO',
            normalizedBrand: 'mamy poko',
            sizeRaw: '52 pcs',
            sizeValue: 52,
            sizeUnit: 'pcs',
            packCount: 1,
            packLabel: 'Bag',
            form: 'Celana',
            variant: 'L',
            shelfPriceIdr: 129900,
            originalPriceIdr: null,
            memberPriceIdr: null,
            validFrom: '2026-12-10',
            validUntil: '2026-12-16',
            expectedDisposition: 'accepted',
            validatorWarnings: [],
            identityDisposition: 'multi_variant_quarantine',
            matchedProductId: null,
            evidenceBbox: [0.1, 0.2, 0.5, 0.6],
            payloadJson: {},
          },
          canonicalization: {
            id: '01930000-0000-7000-8000-000000006401',
            extractionItemId: '01930000-0000-7000-8000-000000005402',
            providerCallId: '01930000-0000-7000-8000-000000006402',
            promptVersionId: '01930000-0000-7000-8000-000000006403',
            brand: 'MamyPoko',
            name: 'Pants Boy & Girl',
            variant: null,
            sizeValue: null,
            sizeUnit: null,
            packCount: 1,
            sizeLabel: null,
            packLabel: 'Bag',
            form: 'Celana',
            isMultiSizeBundle: true,
            suggestedSplitSkus: [
              {
                brand: 'MamyPoko',
                name: 'Pants Boy & Girl',
                variant: 'L',
                sizeValue: 52,
                sizeUnit: 'pcs',
                packCount: 1,
                packLabel: 'Bag',
                form: 'Celana',
                shelfPriceIdr: 129900,
                memberPriceIdr: null,
              },
              {
                brand: 'MamyPoko',
                name: 'Pants Boy & Girl',
                variant: 'XL',
                sizeValue: 46,
                sizeUnit: 'pcs',
                packCount: 1,
                packLabel: 'Bag',
                form: 'Celana',
                shelfPriceIdr: 129900,
                memberPriceIdr: null,
              },
            ],
            notes: null,
            createdAt: '2026-12-12T00:00:00.000Z',
          },
          offer: null,
          splitLineItem: null,
          identityCandidates: [],
          product: null,
          categorySuggestion: {
            id: '01930000-0000-7000-8000-000000009501',
            taxonomyVersion: 'v0.4',
            suggestedSlug: 'bumbu-masak',
            confidence: 0.96,
            lowConfidence: false,
            probabilities: { 'bumbu-masak': 0.96 },
            inputModality: 'text_and_crop',
            status: 'pending',
          },
          imageCandidates: [
            {
              ...compactRow1.imageCandidates[0],
              targetType: 'extraction_item',
              productId: null,
              extractionItemId: '01930000-0000-7000-8000-000000005402',
              sourceUrl: 'https://world.openfoodfacts.org/product/1',
              attribution: 'Open Food Facts',
              sourceBrand: 'MamyPoko',
              status: 'pending',
            },
          ],
          availableCategories: [
            {
              taxonomyVersion: 'v0.4',
              slug: 'bumbu-masak',
              criteria: 'Seasonings',
              displayOrder: 1,
            },
          ],
          publicationBatch: null,
        }),
      })
    })

    await gotoWithLocale(page, `/admin/review?revisionId=${REV_ID}`, 'id')

    // Top-level switcher defaults to Siap Disetujui (2) and blind bulk-accept button is absent
    await expect(page.getByTestId('revision-tab-compact')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('bulk-accept-revision-open')).toHaveCount(0)
    await expect(page.getByText('Bango Kecap Manis', { exact: true })).toBeVisible()
    await expect(page.getByTestId(`compact-multimodal-badge-${TASK_COMPACT_1}`)).toBeVisible()

    // Axe WCAG 2.2 AA check on Compact Bulk-Approve Table
    const compactAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(
      compactAxe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([])

    // Cycle photo candidate 1/2 -> 2/2, select all, and batch-approve
    await page.getByTestId(`compact-photo-cycle-${TASK_COMPACT_1}`).click()
    await expect(page.getByTestId(`compact-photo-cycle-${TASK_COMPACT_1}`)).toHaveText('2/2')

    await page.getByTestId('compact-select-all').click()
    await expect(page.getByTestId('compact-batch-action-bar')).toContainText(
      copy('id', 'admin.compactSelectedCount', { selected: 2, total: 2 })
    )
    await page.getByTestId('compact-batch-approve-submit').click()

    await expect(page.getByTestId('batch-approve-summary')).toContainText(
      copy('id', 'admin.compactBatchResultSummary', { count: 1, created: 1, attached: 0 })
    )
    await expect(page.getByTestId('batch-approve-partial-failures')).toContainText('alias_conflict')
    expect(capturedBatchPayload).toEqual({
      items: [
        {
          taskId: TASK_COMPACT_1,
          expectedVersion: 1,
          selectedImageCandidateId: IMG_E2E_2,
          categorySlug: 'bumbu-masak',
        },
        {
          taskId: TASK_COMPACT_2,
          expectedVersion: 1,
          selectedImageCandidateId: IMG_E2E_1,
          categorySlug: 'bumbu-masak',
        },
      ],
    })

    // Click "Periksa" to jump to TASK_COMPACT_2 in Perlu Perhatian workbench
    await page.getByTestId(`compact-inspect-${TASK_COMPACT_2}`).click()
    await expect(page.getByTestId('revision-tab-workbench')).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await expect(page.getByTestId('needs-attention-reasons')).toBeVisible()
    await expect(page.getByTestId('suggested-sku-split-card')).toContainText(
      copy('id', 'admin.suggestedSplitTitle', { count: 2 })
    )
    await expect(page.getByTestId('identity-category-multimodal-badge')).toBeVisible()
    await expect(page.getByLabel(copy('id', 'admin.identityNameLabel'))).toHaveValue(
      'Pants Boy & Girl'
    )

    // Axe WCAG 2.2 AA check on Perlu Perhatian workbench with split suggestion card
    const workbenchAxe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze()
    expect(
      workbenchAxe.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
    ).toEqual([])
  })

  test('guest admin sign-in preserves the full return_to query and keeps the fixture workbench intact (#1248)', async ({
    page,
  }) => {
    await page.goto(`/admin/review?revisionId=${REV_ID}&lang=en`, {
      waitUntil: 'domcontentloaded',
    })
    const signInLink = page.locator('a[href^="/account/signin?"]')
    await expect(signInLink).toHaveAttribute(
      'href',
      `/account/signin?return_to=${encodeURIComponent(
        `/admin/review?revisionId=${REV_ID}&lang=en`
      )}`
    )

    await page.goto('/admin', { waitUntil: 'domcontentloaded' })
    await expect(page.locator('a[href^="/account/signin?"]')).toHaveAttribute(
      'href',
      '/account/signin?return_to=%2Fadmin'
    )

    // Fixture concept workbench remains intact without an inner gate.
    await gotoWithLocale(page, '/admin/review?fixture=missing-cost', 'id')
    await expect(page.getByTestId('admin-provider-cost')).toHaveText(
      copy('id', 'admin.costUnknown')
    )
    await expect(page.getByTestId('admin-cost-per-offer')).toHaveText(
      copy('id', 'admin.costPerOfferUnavailable')
    )
  })

  test('renders 403 for non-admin accounts and keeps the route gate (#1248)', async ({ page }) => {
    await seedSignedInHint(page)
    await page.route('**/account/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user_id: '01930000-0000-7000-8000-000000009998',
          email: 'user@rumaq.test',
          roles: ['user'],
        }),
      })
    })

    await page.goto(`/admin/review?revisionId=${REV_ID}`, { waitUntil: 'domcontentloaded' })
    await expect(page.getByText('403')).toBeVisible()
    await expect(page.getByText(copy('id', 'admin.accessDeniedTitle'))).toBeVisible()
    await expect(page.getByTestId('admin-revision-filter')).toHaveCount(0)
  })

  test('validates, selects, and persists the admin revisionId through router history (#1248)', async ({
    page,
  }) => {
    const REV_2_ID = '01930000-0000-7000-8000-000000008002'
    const queueRequests: Array<string | null> = []

    await seedSignedInHint(page)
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
    await page.route('**/api/admin/review/queues*', async (route) => {
      const url = new URL(route.request().url())
      const revisionId = url.searchParams.get('revisionId')
      queueRequests.push(revisionId)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          counts: {
            coverage: 0,
            extraction: 0,
            identity: 0,
            category: 0,
            publication: 0,
            totalOpen: 0,
          },
          tasks: [],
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
              openTaskCount: 0,
            },
            {
              id: REV_2_ID,
              campaignId: '01930000-0000-7000-8000-000000000402',
              sourceCampaignRef: 'promo-koran',
              title: 'Promo Koran Superindo',
              storeSourceId: '01930000-0000-7000-8000-000000000301',
              storeName: 'Superindo',
              storeSourceVersion: 2,
              coverageState: 'capturing',
              version: 2,
              pageCount: 2,
              openTaskCount: 0,
            },
          ],
        }),
      })
    })

    await gotoWithLocale(page, `/admin/review?revisionId=${REV_ID}`, 'id')
    const select = page.getByTestId('admin-revision-filter')
    await expect(select).toHaveValue(REV_ID)
    await expect.poll(() => queueRequests.at(-1)).toBe(REV_ID)

    await page.evaluate(() => {
      ;(window as unknown as { __revisionMarker?: number }).__revisionMarker = 1
    })

    await select.selectOption(REV_2_ID)
    await expect(select).toHaveValue(REV_2_ID)
    await expect.poll(() => new URL(page.url()).searchParams.get('revisionId')).toBe(REV_2_ID)
    await expect.poll(() => queueRequests.at(-1)).toBe(REV_2_ID)
    expect(
      await page.evaluate(
        () => (window as unknown as { __revisionMarker?: number }).__revisionMarker
      )
    ).toBe(1)
    const historyState = await page.evaluate(() => history.state as Record<string, unknown>)
    expect(historyState.__TSR_key).toBeTruthy()
    expect(historyState.__TSR_index).toBe(0)

    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('admin-revision-filter')).toHaveValue(REV_2_ID)
    await expect.poll(() => queueRequests.at(-1)).toBe(REV_2_ID)

    // An invalid raw revisionId canonicalizes to the clean route URL.
    await page.goto('/admin/review?revisionId=not-a-uuid', { waitUntil: 'domcontentloaded' })
    await expect(page).toHaveURL(/\/admin\/review$/)
    await expect(page.getByTestId('admin-revision-filter')).toHaveValue('')
    await expect.poll(() => queueRequests.at(-1)).toBeNull()
  })
})
