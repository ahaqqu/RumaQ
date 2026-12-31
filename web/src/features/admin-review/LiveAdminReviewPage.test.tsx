import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import { createI18nInstance } from '../../i18n'
import type {
  AdminCompactQueueDto,
  AdminReviewQueuesDto,
  AdminRevisionReportDto,
  AdminTaskDetailDto,
} from '../../lib/admin-queries'
import { createWebQueryClient } from '../../lib/public-queries'
import { clearSignedInHint, setSignedInHint } from '../../lib/session-hint'
import { createAppRouter } from '../../router'
import { LiveAdminReviewPage } from './LiveAdminReviewPage'
import type { AdminReviewSearch } from './review-search'

const REV_ID = '01930000-0000-7000-8000-000000008001'
const REV_2_ID = '01930000-0000-7000-8000-000000008002'
const TASK_EXT_ID = '01930000-0000-7000-8000-000000008101'
const TASK_ID_ID = '01930000-0000-7000-8000-000000008102'
const TASK_CAT_ID = '01930000-0000-7000-8000-000000008103'
const TASK_PUB_ID = '01930000-0000-7000-8000-000000008104'
const PROD_EXISTING_ID = '01930000-0000-7000-8000-000000002001'
const IMG_CAND_1 = '01930000-0000-7000-8000-000000009101'
const IMG_CAND_2 = '01930000-0000-7000-8000-000000009102'
const BATCH_ID = '01930000-0000-7000-8000-000000007001'

const PAGE_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 280"></svg>')

function typeInto(input: HTMLElement, text: string) {
  fireEvent.change(input, { target: { value: '' } })
  let typed = ''
  for (const char of text) {
    typed += char
    fireEvent.change(input, { target: { value: typed } })
    expect(input).toHaveValue(typed)
  }
}

function makeBaseQueues(): AdminReviewQueuesDto {
  return {
    counts: {
      coverage: 0,
      extraction: 1,
      identity: 1,
      category: 1,
      publication: 1,
      totalOpen: 4,
    },
    tasks: [
      {
        id: TASK_EXT_ID,
        queue: 'extraction',
        subjectType: 'source_tile',
        subjectId: '01930000-0000-7000-8000-000000005001',
        state: 'open',
        version: 2,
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
          warnings: ['unit_basis_conflict', 'member_basis_unverified'],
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
        id: TASK_CAT_ID,
        queue: 'category',
        subjectType: 'product',
        subjectId: PROD_EXISTING_ID,
        state: 'open',
        version: 1,
        createdAt: '2026-12-12T00:00:00.000Z',
        summary: {
          title: 'Produk Tanpa Kategori Jelas',
          subtitle: 'Confidence 0.61',
          campaignRevisionId: REV_ID,
          storeSourceId: '01930000-0000-7000-8000-000000000301',
          storeName: 'Superindo',
          pageNo: 3,
          tileNo: 5,
          disposition: 'accepted',
          reasonCode: null,
          identityDisposition: 'attach_existing_approved',
          warnings: [],
          suggestedCategorySlug: 'bumbu-masak',
          suggestedCategoryConfidence: 0.61,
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
          subtitle: 'Draft batch',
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
    ],
    revisions: [
      {
        id: REV_ID,
        campaignId: '01930000-0000-7000-8000-000000000401',
        sourceCampaignRef: 'katalog-super-hemat',
        title: 'Katalog Mingguan Superindo',
        storeSourceId: '01930000-0000-7000-8000-000000000301',
        storeName: 'Superindo',
        storeSourceVersion: 2,
        coverageState: 'capturing',
        version: 3,
        pageCount: 13,
        openTaskCount: 4,
      },
      {
        id: REV_2_ID,
        campaignId: '01930000-0000-7000-8000-000000000402',
        sourceCampaignRef: 'promo-koran',
        title: 'Promo Koran Superindo',
        storeSourceId: '01930000-0000-7000-8000-000000000301',
        storeName: 'Superindo',
        storeSourceVersion: 5,
        coverageState: 'capturing',
        version: 4,
        pageCount: 2,
        openTaskCount: 1,
      },
    ],
  }
}

function makeTaskDetail(taskId: string): AdminTaskDetailDto {
  const baseContext: AdminTaskDetailDto['campaignContext'] = {
    campaignId: '01930000-0000-7000-8000-000000000401',
    campaignRevisionId: REV_ID,
    revisionNo: 1,
    revisionVersion: 3,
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
    sourceCaption: null,
    sourcePermalink: null,
  }

  const baseCategories: AdminTaskDetailDto['availableCategories'] = [
    { taxonomyVersion: 'v0.4', slug: 'minyak-goreng', criteria: 'Cooking oil', displayOrder: 1 },
    { taxonomyVersion: 'v0.4', slug: 'bumbu-masak', criteria: 'Seasonings', displayOrder: 2 },
    { taxonomyVersion: 'v0.4', slug: 'ikan-segar', criteria: 'Fresh fish', displayOrder: 3 },
  ]

  const common: AdminTaskDetailDto = {
    task: {
      id: taskId,
      queue:
        taskId === TASK_EXT_ID
          ? 'extraction'
          : taskId === TASK_ID_ID
            ? 'identity'
            : taskId === TASK_CAT_ID
              ? 'category'
              : 'publication',
      subjectType: 'source_tile',
      subjectId: '01930000-0000-7000-8000-000000005001',
      state: 'open',
      version: taskId === TASK_EXT_ID ? 2 : 1,
    },
    decisions: [],
    campaignContext: baseContext,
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
      rawOcrJson: { name: 'IKAN FILLET PANGASIUS/DORI PCS', perUnitBasis: '100g' },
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
      rawName:
        taskId === TASK_ID_ID ? 'SANIA MINYAK GORENG PCH 2L' : 'IKAN FILLET PANGASIUS/DORI PCS',
      normalizedName: taskId === TASK_ID_ID ? 'minyak goreng pouch' : 'ikan fillet pangasius dori',
      rawBrand: taskId === TASK_ID_ID ? 'Sania' : null,
      normalizedBrand: taskId === TASK_ID_ID ? 'sania' : '',
      sizeRaw: taskId === TASK_ID_ID ? '2 L' : '100g',
      sizeValue: taskId === TASK_ID_ID ? 2000 : 100,
      sizeUnit: taskId === TASK_ID_ID ? 'ml' : 'g',
      packCount: 1,
      packLabel: taskId === TASK_ID_ID ? 'Pouch' : 'Pcs',
      form: null,
      variant: null,
      shelfPriceIdr: taskId === TASK_ID_ID ? 34900 : null,
      originalPriceIdr: taskId === TASK_ID_ID ? 42900 : null,
      memberPriceIdr: 12500,
      validFrom: '2026-12-10',
      validUntil: '2026-12-16',
      expectedDisposition: 'quarantined',
      validatorWarnings: ['unit_basis_conflict', 'member_basis_unverified'],
      identityDisposition: 'ambiguous_requires_review',
      matchedProductId: null,
      evidenceBbox: [0.1, 0.2, 0.5, 0.6],
      payloadJson: {},
    },
    offer: {
      id: '01930000-0000-7000-8000-000000003101',
      offerId: '01930000-0000-7000-8000-000000003001',
      sourceTileId: '01930000-0000-7000-8000-000000005001',
      sourceLine: 1,
      offerSeq: 1,
      campaignRevisionId: REV_ID,
      productId: taskId === TASK_CAT_ID ? PROD_EXISTING_ID : null,
      state: 'pending_review',
      validFrom: '2026-12-10',
      validUntilInclusive: '2026-12-16',
      memberRequired: false,
      multiBuyQuantity: null,
      multiBuyTotal: null,
      quantityLimit: null,
      referenceBasis: 'printed_original',
      referenceAmount: 42900,
      promoLabels: [],
      multiBuy: null,
      paymentOrChannelCondition: null,
      regionalNote: null,
      quantityLimitDetail: null,
      version: 1,
      prices: [{ basis: 'member', amount: 12500, perUnitBasis: '100g' }],
      regionIds: ['01930000-0000-7000-8000-000000000101'],
      evidenceSha256s: ['a'.repeat(64)],
    },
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
              blockingPassed: false,
              blockingReasons: ['B1_BRAND_CONFLICT'],
            },
          ]
        : [],
    product:
      taskId === TASK_CAT_ID
        ? {
            id: PROD_EXISTING_ID,
            name: 'Kecap Manis Refill',
            brand: 'Bango',
            sizeLabel: '520 ml',
            sizeValue: 520,
            sizeUnit: 'ml',
            packCount: 1,
            packLabel: 'Pouch',
            form: null,
            variant: null,
            categorySlug: null,
            imageSha256Hex: null,
            imageUrl: null,
            imageKind: null,
            approvedBy: 'u-admin',
            approvedAt: '2026-12-12T00:00:00.000Z',
            version: 1,
          }
        : null,
    categorySuggestion:
      taskId === TASK_ID_ID
        ? {
            id: '01930000-0000-7000-8000-000000009501',
            taxonomyVersion: 'v0.4',
            suggestedSlug: 'minyak-goreng',
            confidence: 0.92,
            lowConfidence: false,
            probabilities: { 'minyak-goreng': 0.92, 'bumbu-masak': 0.05, 'ikan-segar': 0.03 },
            status: 'pending',
          }
        : taskId === TASK_CAT_ID
          ? {
              id: '01930000-0000-7000-8000-000000009502',
              taxonomyVersion: 'v0.4',
              suggestedSlug: 'bumbu-masak',
              confidence: 0.61,
              lowConfidence: true,
              probabilities: {
                'bumbu-masak': 0.61,
                'minyak-goreng': 0.25,
                'ikan-segar': 0.14,
              },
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
              excludedItems: [
                {
                  revisionId: REV_ID,
                  sourceTileId: '01930000-0000-7000-8000-000000005099',
                  pageNo: 13,
                  tileNo: 45,
                  disposition: 'quarantined',
                  reasonCode: 'harga_mulai_unresolved_variant',
                  label: 'Mamy Poko',
                },
              ],
              totalCostUsd: null,
              costPerAcceptedOfferUsd: null,
              reviewTimeSeconds: 180,
              reviewMinutes: 3,
              blockers: [],
            },
          }
        : null,
    availableCategories: baseCategories,
  }
  return common
}

function installRevisionQueuesFetch() {
  const base = makeBaseQueues()
  const rev2TaskId = '01930000-0000-7000-8000-000000008199'
  const rev2Task: AdminReviewQueuesDto['tasks'][number] = {
    ...base.tasks[0],
    id: rev2TaskId,
    summary: {
      ...base.tasks[0].summary,
      title: 'SUSU UHT PROMO KORAN',
      campaignRevisionId: REV_2_ID,
      pageNo: 1,
      tileNo: 2,
    },
  }
  const capturedQueueRequests: Array<{ revisionId: string | null; limit: string | null }> = []

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url === '/account/me') {
        return new Response(
          JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url.startsWith('/api/admin/review/queues')) {
        const parsed = new URL(url, 'http://localhost')
        const q = parsed.searchParams.get('queue')
        const revisionId = parsed.searchParams.get('revisionId')
        const limit = parsed.searchParams.get('limit')
        capturedQueueRequests.push({ revisionId, limit })

        const allTasks = revisionId === REV_2_ID ? [rev2Task] : base.tasks
        const filteredTasks = q ? allTasks.filter((t) => t.queue === q) : allTasks
        const counts =
          revisionId === REV_2_ID
            ? {
                coverage: 0,
                extraction: 1,
                identity: 0,
                category: 0,
                publication: 0,
                totalOpen: 1,
              }
            : base.counts

        return new Response(
          JSON.stringify({ counts, tasks: filteredTasks, revisions: base.revisions }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url.startsWith('/api/admin/review/tasks/') && (!init?.method || init.method === 'GET')) {
        const id = url.split('/').pop()!
        const detail = makeTaskDetail(id)
        if (id === rev2TaskId) {
          detail.campaignContext = {
            ...detail.campaignContext!,
            campaignRevisionId: REV_2_ID,
            title: 'Promo Koran Superindo',
            discoveredPages: 2,
          }
        }
        return new Response(JSON.stringify(detail), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('{}', { status: 404 })
    })
  )

  return { base, rev2TaskId, capturedQueueRequests }
}

interface RenderLiveAdminOptions {
  historyEntries?: string[]
  initialIndex?: number
}

async function renderLiveAdmin(initialUrl = '/admin/review', opts: RenderLiveAdminOptions = {}) {
  setSignedInHint()
  window.history.replaceState({}, '', initialUrl)
  const queryClient = createWebQueryClient()
  const i18n = createI18nInstance('id')
  const historyEntries = opts.historyEntries ?? [initialUrl]
  const history = createMemoryHistory({
    initialEntries: historyEntries,
    initialIndex: opts.initialIndex ?? historyEntries.length - 1,
  })
  const router = createAppRouter({ queryClient, history })
  await router.load()

  const view = render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <RouterContextProvider router={router}>
            <LiveAdminReviewPage />
          </RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  return { ...view, router, history }
}

async function renderWithAppShell(initialUrl: string, opts: RenderLiveAdminOptions = {}) {
  setSignedInHint()
  window.history.replaceState({}, '', initialUrl)
  const queryClient = createWebQueryClient()
  const i18n = createI18nInstance('id')
  const historyEntries = opts.historyEntries ?? [initialUrl]
  const history = createMemoryHistory({
    initialEntries: historyEntries,
    initialIndex: opts.initialIndex ?? historyEntries.length - 1,
  })
  const router = createAppRouter({ queryClient, history })
  await router.load()

  const view = render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <RouterProvider router={router} />
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  return { ...view, router, history }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.sessionStorage.clear()
  clearSignedInHint()
  window.history.replaceState({}, '', '/')
})

describe('LiveAdminReviewPage (P5-5)', () => {
  it('handles extraction workbench: bbox preview/clear, validator badges, raw JSON toggle, and 409 conflict', async () => {
    const queues = makeBaseQueues()
    let extractionPostCount = 0
    const capturedBodies: unknown[] = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const q = parsed.searchParams.get('queue')
          return new Response(
            JSON.stringify({
              counts: queues.counts,
              tasks: q ? queues.tasks.filter((t) => t.queue === q) : queues.tasks,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const taskId = url.split('/').pop()!
          return new Response(JSON.stringify(makeTaskDetail(taskId)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.endsWith('/extraction-decision')) {
          extractionPostCount += 1
          capturedBodies.push(JSON.parse(String(init?.body ?? '{}')))
          if (extractionPostCount === 1) {
            return new Response(
              JSON.stringify({ error: 'version_conflict', message: 'Task version moved' }),
              { status: 409, headers: { 'content-type': 'application/json' } }
            )
          }
          return new Response(JSON.stringify({ decisionId: 'dec-1', disposition: 'accepted' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin()

    expect(
      await screen.findByTestId('live-admin-tile-highlight', undefined, { timeout: 5000 })
    ).toBeInTheDocument()
    expect(screen.getByTestId('queue-count-extraction')).toHaveTextContent('1')
    expect(screen.getByTestId('live-admin-bbox-crop')).toBeInTheDocument()
    const attentionCard = screen.getByTestId('needs-attention-reasons')
    expect(attentionCard).toHaveTextContent('Status & Perlu Perhatian')
    expect(attentionCard).toHaveTextContent('Satuan harga bertentangan')
    expect(attentionCard).toHaveTextContent('Kemasan satuan dan harga per berat tidak cocok.')
    expect(attentionCard).toHaveTextContent('Status harga member perlu dicek')
    expect(attentionCard).toHaveTextContent('Identitas produk ambigu')
    expect(attentionCard).not.toHaveTextContent('unit_basis_conflict')
    expect(attentionCard).not.toHaveTextContent('member_basis_unverified')
    const technicalDisclosure = screen.getByTestId(
      'technical-details-disclosure'
    ) as HTMLDetailsElement
    expect(technicalDisclosure.open).toBe(false)
    expect(technicalDisclosure).toHaveTextContent('unit_basis_conflict')
    expect(technicalDisclosure).toHaveTextContent('member_basis_unverified')
    expect(technicalDisclosure).toHaveTextContent('ambiguous_requires_review')

    // Toggle raw AI JSON on demand
    expect(screen.queryByTestId('live-admin-raw-json')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Tampilkan JSON AI mentah/i }))
    expect(screen.getByTestId('live-admin-raw-json')).toHaveTextContent(
      'IKAN FILLET PANGASIUS/DORI PCS'
    )

    // Clear evidenceBbox hides crop preview
    fireEvent.click(screen.getByLabelText(/Hapus \/ abaikan kotak potong/i))
    expect(screen.queryByTestId('live-admin-bbox-crop')).not.toBeInTheDocument()

    // First submit returns 409 conflict banner
    fireEvent.click(screen.getByTestId('submit-accept-tile'))
    expect(await screen.findByText(/Versi data berubah karena pembaruan lain/i)).toBeInTheDocument()

    // Second submit succeeds with expectedVersion: 2 and clearEvidenceBbox: true
    fireEvent.click(screen.getByTestId('submit-accept-tile'))
    await waitFor(() => {
      expect(capturedBodies).toHaveLength(2)
    })
    expect(capturedBodies[1]).toMatchObject({
      decision: 'accept_tile',
      expectedVersion: 2,
      edits: { clearEvidenceBbox: true },
    })
  })

  it('handles identity workbench: zero bulk approve, pg_trgm B1-B5 reasons, D3 inline >=0.80 chip, D2 image picker', async () => {
    const queues = makeBaseQueues()
    let identityPayload: unknown = null

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const q = parsed.searchParams.get('queue')
          return new Response(
            JSON.stringify({
              counts: queues.counts,
              tasks: q ? queues.tasks.filter((t) => t.queue === q) : queues.tasks,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const taskId = url.split('/').pop()!
          return new Response(JSON.stringify(makeTaskDetail(taskId)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.endsWith('/identity-decision')) {
          identityPayload = JSON.parse(String(init?.body ?? '{}'))
          return new Response(
            JSON.stringify({
              decisionId: 'dec-id-1',
              productId: 'prod-new',
              offerVersionId: 'ov-1',
              offerAccepted: true,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin()

    const identityTab = await screen.findByRole('tab', { name: /Identitas/i })
    fireEvent.click(identityTab)

    expect(await screen.findByTestId(`identity-candidate-${PROD_EXISTING_ID}`)).toBeInTheDocument()
    expect(screen.getByText('B1_BRAND_CONFLICT')).toBeInTheDocument()
    expect(screen.getByText(/Skor trigram: 89%/i)).toBeInTheDocument()
    expect(screen.getByText(/Skor alias: 94%/i)).toBeInTheDocument()

    // Zero bulk-approve controls
    expect(screen.queryByRole('button', { name: /bulk|setujui semua/i })).toBeNull()

    // D3 inline category chip pre-selected (>= 0.80)
    const suggestedChip = screen.getByRole('button', {
      name: /Gunakan saran: Minyak Goreng \(92%\)/i,
    })
    expect(suggestedChip).toHaveAttribute('aria-pressed', 'true')

    // D2 candidate picker shows brand match warning & imageKind
    expect(screen.getByText('Merek cocok')).toBeInTheDocument()
    expect(screen.getByText('Peringatan: Merek tidak cocok')).toBeInTheDocument()
    expect(screen.getByText('400 × 400')).toBeInTheDocument()

    const chooseBtns = screen.getAllByRole('button', { name: /Pilih Foto Ini/i })
    fireEvent.click(chooseBtns[0])

    fireEvent.click(screen.getByRole('button', { name: /Buat\/setujui produk/i }))
    await waitFor(() => {
      expect(identityPayload).not.toBeNull()
    })
    expect(identityPayload).toMatchObject({
      decision: 'create_and_approve_product',
      expectedVersion: 1,
      selectedImageCandidateId: IMG_CAND_1,
      categoryDecision: { action: 'accept_suggested', categorySlug: 'minyak-goreng' },
    })
  })

  it('handles category top-3 probabilities, manual image upload pre-check, publication unknown cost, and campaign report', async () => {
    const queues = makeBaseQueues()
    let timeLogged: unknown = null
    const report: AdminRevisionReportDto = {
      campaign: {
        campaignId: 'c1',
        revisionId: REV_ID,
        revisionNo: 1,
        version: 3,
        coverageState: 'complete',
        title: 'Katalog Mingguan Superindo',
        validFrom: '2026-12-10',
        validUntilInclusive: '2026-12-16',
        discoveredPages: 13,
        capturedPages: 13,
        discoveredTiles: 163,
        storeSourceId: 's1',
        storeCode: 'superindo-jkt',
        storeName: 'Superindo',
        retailerId: 'r1',
        retailerSlug: 'superindo',
        retailerName: 'Superindo',
      },
      quality: {
        rawExtractions: { total: 13, parsed: 13, invalidJson: 0, schemaFailed: 0 },
        tiles: { total: 163, accepted: 160, rejected: 2, blocker: 0, quarantined: 1, undecided: 0 },
        offers: {
          total: 160,
          draft: 0,
          pendingReview: 0,
          accepted: 160,
          superseded: 0,
          rejected: 0,
        },
        identityDispositions: {
          attachExistingApproved: 100,
          newProductRequiresApproval: 50,
          ambiguousRequiresReview: 10,
          multiVariantQuarantine: 0,
        },
        categoryCoverage: {
          acceptedOfferCount: 160,
          categorizedAcceptedOfferCount: 155,
          uncategorizedAcceptedOfferCount: 5,
        },
        imageCoverage: {
          acceptedOfferCount: 160,
          exactPackshotCount: 120,
          illustrativePlaceholderCount: 30,
          missingImageCount: 10,
        },
        exclusions: [],
      },
      costs: {
        callCount: 13,
        succeededCalls: 13,
        failedCalls: 0,
        unknownCostCallCount: 1,
        totalCostUsd: null,
        costPerAcceptedOfferUsd: null,
        inputTokens: 1000,
        outputTokens: 500,
        thinkingTokens: 200,
        cachedInputTokens: 0,
      },
      operations: {
        acceptedOfferCount: 160,
        decisionCount: 60,
        reviewTimeSeconds: 300,
        reviewMinutes: 5,
        reviewTimeByQueue: { extraction: 120, identity: 180 },
      },
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const q = parsed.searchParams.get('queue')
          return new Response(
            JSON.stringify({
              counts: queues.counts,
              tasks: q ? queues.tasks.filter((t) => t.queue === q) : queues.tasks,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const taskId = url.split('/').pop()!
          return new Response(JSON.stringify(makeTaskDetail(taskId)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === '/api/admin/review/time') {
          timeLogged = JSON.parse(String(init?.body ?? '{}'))
          return new Response(
            JSON.stringify({
              entry: {
                id: 'rt-1',
                revisionId: REV_ID,
                reviewerUserId: 'u-admin',
                queue: 'category',
                durationSeconds: 1,
                recordedAt: '2026-12-12T01:00:00.000Z',
              },
            }),
            { status: 201, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.endsWith('/report')) {
          return new Response(JSON.stringify(report), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin()

    // Switch to Category tab: top-3 probabilities + manual upload client pre-check
    fireEvent.click(await screen.findByRole('tab', { name: /Kategori opsional/i }))
    expect(await screen.findByText(/3 probabilitas kategori teratas/i)).toBeInTheDocument()
    expect(screen.getByText('61%')).toBeInTheDocument()
    expect(screen.getByText('25%')).toBeInTheDocument()

    // Client-side pre-check rejects oversized file (> 5 MiB)
    const fileInput = screen.getByLabelText('JPEG / PNG / WebP')
    const bigFile = new File([new Uint8Array(6 * 1024 * 1024)], 'big.png', { type: 'image/png' })
    fireEvent.change(fileInput, { target: { files: [bigFile] } })
    expect(screen.getByText(/Ukuran berkas melebihi batas 5 MiB/i)).toBeInTheDocument()

    // Log review time
    fireEvent.click(screen.getByRole('button', { name: /Catat waktu tinjauan/i }))
    await waitFor(() => {
      expect(timeLogged).toMatchObject({ revisionId: REV_ID, queue: 'category' })
    })

    // Switch to Publication tab: totalCostUsd: null must render Unknown, NEVER $0.00 / Rp0
    fireEvent.click(screen.getByRole('tab', { name: /Publikasi/i }))
    const costEl = await screen.findByTestId('live-admin-provider-cost')
    expect(costEl).toHaveTextContent('Tidak diketahui')
    expect(costEl.textContent).not.toMatch(/\$0\.00|Rp\s*0|NaN|Infinity/)

    // Load Campaign Report
    fireEvent.click(screen.getByRole('button', { name: /Muat laporan revisi/i }))
    const reportEl = await screen.findByTestId('live-admin-revision-report')
    expect(reportEl).toHaveTextContent('13 / 13')
    expect(reportEl).toHaveTextContent('120 / 30 / 10')
    expect(reportEl).toHaveTextContent('Tidak diketahui')
  })

  it('defers < 0.80 category suggestion to Category tab by default (categoryDecision undefined) and keeps explicit leave_uncategorized separate', async () => {
    const queues = makeBaseQueues()
    const payloads: Array<Record<string, unknown>> = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const q = parsed.searchParams.get('queue')
          return new Response(
            JSON.stringify({
              counts: queues.counts,
              tasks: q ? queues.tasks.filter((t) => t.queue === q) : queues.tasks,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const base = makeTaskDetail(TASK_ID_ID)
          return new Response(
            JSON.stringify({
              ...base,
              categorySuggestion: {
                id: '01930000-0000-7000-8000-000000009509',
                taxonomyVersion: 'v0.4',
                suggestedSlug: 'minyak-goreng',
                confidence: 0.61,
                lowConfidence: true,
                probabilities: { 'minyak-goreng': 0.61, 'bumbu-masak': 0.25, 'ikan-segar': 0.14 },
                status: 'pending',
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.endsWith('/identity-decision')) {
          payloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
          return new Response(
            JSON.stringify({
              decisionId: 'dec-id-low',
              productId: 'prod-new',
              offerVersionId: 'ov-1',
              offerAccepted: true,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin()

    fireEvent.click(await screen.findByRole('tab', { name: /Identitas/i }))
    const deferBtn = await screen.findByRole('button', { name: /Tinjau di tab Kategori/i })
    expect(deferBtn).toHaveAttribute('aria-pressed', 'true')

    // Default submit for < 0.80 suggestion omits categoryDecision so server hands off to Category tab
    fireEvent.click(screen.getByRole('button', { name: /Buat\/setujui produk/i }))
    await waitFor(() => expect(payloads).toHaveLength(1))
    expect(payloads[0].categoryDecision).toBeUndefined()

    // Explicit opt-out sends { action: 'leave_uncategorized' }
    fireEvent.click(screen.getByRole('button', { name: /Biarkan tanpa kategori/i }))
    fireEvent.click(screen.getByRole('button', { name: /Buat\/setujui produk/i }))
    await waitFor(() => expect(payloads).toHaveLength(2))
    expect(payloads[1].categoryDecision).toEqual({ action: 'leave_uncategorized' })
  })

  it('uses desktop 1440px AppShell without mobile bottom nav on /admin/review and preserves 520px + nav on /', async () => {
    const queues = makeBaseQueues()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/account/lists')) {
          return new Response(JSON.stringify({ lists: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.startsWith('/api/admin/review/queues')) {
          return new Response(
            JSON.stringify({
              counts: queues.counts,
              tasks: queues.tasks.filter((t) => t.queue === 'extraction'),
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/tasks/')) {
          return new Response(JSON.stringify(makeTaskDetail(TASK_EXT_ID)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response(
          JSON.stringify({
            regions: [],
            stores: [],
            campaigns: [],
            offers: [],
            total: 0,
            lastCheckedAt: null,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      })
    )

    const adminView = await renderWithAppShell('/admin/review')
    await screen.findByTestId('live-admin-tile-highlight')

    const adminMain = adminView.container.querySelector('main#main-content')
    expect(adminMain?.parentElement).toHaveClass('max-w-[1440px]')
    expect(adminMain?.parentElement).not.toHaveClass('max-w-[520px]')
    expect(screen.queryByRole('navigation', { name: 'Navigasi bawah' })).toBeNull()
    expect(screen.getByRole('link', { name: /Kembali ke Beranda/i })).toHaveAttribute('href', '/')

    cleanup()

    const homeView = await renderWithAppShell('/')
    await screen.findByRole('navigation', { name: 'Navigasi bawah' })
    const homeMain = homeView.container.querySelector('main#main-content')
    expect(homeMain?.parentElement).toHaveClass('max-w-[520px]')
    expect(homeMain?.parentElement).not.toHaveClass('max-w-[1440px]')
  })

  it('supports Queue Task Bar counter, Prev/Next stepping, and client-side filtering', async () => {
    const base = makeBaseQueues()
    const multiTasks: AdminReviewQueuesDto['tasks'] = [
      base.tasks[0],
      {
        ...base.tasks[0],
        id: '01930000-0000-7000-8000-000000008198',
        version: 1,
        summary: {
          ...base.tasks[0].summary,
          title: 'MINYAK GORENG BIMOLI 2L',
          storeName: 'TipTop',
          pageNo: 2,
          tileNo: 3,
        },
      },
      {
        ...base.tasks[0],
        id: '01930000-0000-7000-8000-000000008199',
        version: 1,
        summary: {
          ...base.tasks[0].summary,
          title: 'SUSU UHT ULTRA MILK 1L',
          storeName: 'Superindo',
          pageNo: 5,
          tileNo: 9,
        },
      },
    ]

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          return new Response(
            JSON.stringify({
              counts: { ...base.counts, extraction: 3 },
              tasks: multiTasks,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/tasks/')) {
          const id = url.split('/').pop()!
          const match = multiTasks.find((t) => t.id === id)
          const detail = makeTaskDetail(id)
          if (match) {
            detail.extractionItem = {
              ...detail.extractionItem!,
              rawName: match.summary.title,
            }
          }
          return new Response(JSON.stringify(detail), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin()

    expect(await screen.findByTestId('queue-task-counter')).toHaveTextContent('1 / 3')
    const prevBtn = screen.getByRole('button', { name: /Sebelumnya/i })
    const nextBtn = screen.getByRole('button', { name: /Berikutnya/i })
    expect(prevBtn).toBeDisabled()
    expect(nextBtn).not.toBeDisabled()

    const chipGroup = screen.getByRole('group', { name: /Daftar tugas antrean/i })
    expect(chipGroup).toHaveClass('max-h-36', 'overflow-y-auto')

    fireEvent.click(nextBtn)
    await waitFor(() => expect(screen.getByTestId('queue-task-counter')).toHaveTextContent('2 / 3'))
    expect(prevBtn).not.toBeDisabled()

    fireEvent.click(prevBtn)
    await waitFor(() => expect(screen.getByTestId('queue-task-counter')).toHaveTextContent('1 / 3'))

    const filterInput = screen.getByLabelText(/Cari tugas antrean/i)
    fireEvent.change(filterInput, { target: { value: 'TipTop' } })
    expect(screen.getByTestId('queue-task-filtered-count')).toHaveTextContent(
      'Menampilkan 1 dari 3'
    )
    expect(within(chipGroup).getAllByRole('button')).toHaveLength(1)

    fireEvent.change(filterInput, { target: { value: 'T9' } })
    expect(screen.getByTestId('queue-task-filtered-count')).toHaveTextContent(
      'Menampilkan 1 dari 3'
    )
    expect(within(chipGroup).getByRole('button', { name: /SUSU UHT/i })).toBeInTheDocument()

    fireEvent.change(filterInput, { target: { value: 'tidak-ada-kecocokan' } })
    expect(screen.getByText(/Tidak ada tugas yang cocok dengan filter/i)).toBeInTheDocument()
  })

  it('renders app-matched 4:3 candidate previews, fit toggle, lightbox ModalDialog, and manual upload preview cleanup', async () => {
    const queues = makeBaseQueues()
    const createdUrls: string[] = []
    const revokedUrls: string[] = []
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const next = `blob:mock-preview-${createdUrls.length + 1}`
      createdUrls.push(next)
      return next
    })
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      revokedUrls.push(url)
    })

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const q = parsed.searchParams.get('queue')
          return new Response(
            JSON.stringify({
              counts: queues.counts,
              tasks: q ? queues.tasks.filter((t) => t.queue === q) : queues.tasks,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const taskId = url.split('/').pop()!
          const detail = makeTaskDetail(taskId)
          if (taskId === TASK_ID_ID) {
            detail.product = {
              id: PROD_EXISTING_ID,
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
              imageSha256Hex: 'e'.repeat(64),
              imageUrl: PAGE_SVG,
              imageKind: 'illustrative_placeholder',
              approvedBy: 'u-admin',
              approvedAt: '2026-12-12T00:00:00.000Z',
              version: 1,
            }
          }
          return new Response(JSON.stringify(detail), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    const view = await renderLiveAdmin()

    fireEvent.click(await screen.findByRole('tab', { name: /Identitas/i }))
    const cand1 = await screen.findByTestId(`image-candidate-${IMG_CAND_1}`)
    const cand2 = screen.getByTestId(`image-candidate-${IMG_CAND_2}`)

    // Default mode: App card view (4:3) -> object-cover object-top + illustrative overlay on cand2 only
    const appCardBtn = screen.getByRole('button', { name: /Tampilan kartu aplikasi \(4:3\)/i })
    const fullPhotoBtn = screen.getByRole('button', { name: /Foto penuh \(utuh\)/i })
    expect(appCardBtn).toHaveAttribute('aria-pressed', 'true')
    expect(within(cand1).getByRole('img')).toHaveClass('object-cover', 'object-top')
    expect(within(cand1).queryByTestId('illustrative-photo-badge')).toBeNull()
    expect(within(cand2).getByTestId('illustrative-photo-badge')).toHaveTextContent(
      'Foto ilustrasi'
    )

    // Toggle to Full photo (uncropped) -> object-contain
    fireEvent.click(fullPhotoBtn)
    expect(fullPhotoBtn).toHaveAttribute('aria-pressed', 'true')
    expect(within(cand1).getByRole('img')).toHaveClass('object-contain')

    // Click to enlarge candidate 1 -> ModalDialog opens
    fireEvent.click(screen.getByRole('button', { name: /Perbesar foto dari open_food_facts/i }))
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveClass('max-w-3xl')
    expect(within(dialog).getByRole('img')).toHaveClass('object-contain', 'max-h-[75dvh]')
    expect(within(dialog).getByText(/Dimensi:\s*400 × 400/)).toBeInTheDocument()
    expect(within(dialog).getByText('Open Food Facts')).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: /Buka sumber resmi/i })).toHaveAttribute(
      'href',
      'https://world.openfoodfacts.org/product/1'
    )

    // Close modal via Escape
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // ManualProductImageCard: current product photo at 220px 4:3 + local upload object URL preview & cleanup
    const currentPhoto = screen.getByAltText('Minyak Goreng Pouch')
    expect(currentPhoto).toHaveClass('object-cover', 'object-top')
    expect(currentPhoto.closest('div')).toHaveClass('w-[220px]', 'aspect-[4/3]')

    const fileInput = screen.getByLabelText('JPEG / PNG / WebP')
    const validFile = new File([new Uint8Array([1, 2, 3, 4])], 'packshot.png', {
      type: 'image/png',
    })
    fireEvent.change(fileInput, { target: { files: [validFile] } })

    expect(createdUrls).toEqual(['blob:mock-preview-1'])
    const uploadPreview = screen.getByAltText('packshot.png')
    expect(uploadPreview).toHaveAttribute('src', 'blob:mock-preview-1')
    expect(uploadPreview.closest('div')).toHaveClass('w-[220px]', 'aspect-[4/3]')

    view.unmount()
    expect(revokedUrls).toContain('blob:mock-preview-1')
  })

  it('requires explicit confirmation on Minta ekstraksi ulang tab and reopens decided request_reextract tasks back to Open queue', async () => {
    const queues = makeBaseQueues()
    let taskState: 'open' | 'decided' = 'open'
    let taskVersion = 2
    let latestDecisionName = 'request_reextract'
    const extractionPosts: unknown[] = []
    const reopenPosts: unknown[] = []
    const queueRequests: Array<string | null> = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const stateParam = parsed.searchParams.get('state')
          queueRequests.push(stateParam)
          const extTask = {
            ...queues.tasks[0],
            state: taskState,
            version: taskVersion,
          }
          const matching =
            stateParam === 'all' ||
            stateParam === taskState ||
            (!stateParam && taskState === 'open')
              ? [extTask]
              : []
          return new Response(
            JSON.stringify({
              counts: {
                ...queues.counts,
                extraction: taskState === 'open' ? 1 : 0,
                totalOpen: taskState === 'open' ? 4 : 3,
              },
              tasks: matching,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const taskId = url.split('/').pop()!
          const detail = makeTaskDetail(taskId)
          detail.task.state = taskState
          detail.task.version = taskVersion
          if (taskState === 'decided') {
            detail.decisions = [
              {
                id: 'dec-reextract-1',
                decision: latestDecisionName,
                actorUserId: 'u-admin',
                expectedVersion: 2,
                before: { disposition: 'quarantined', reasonCode: 'unit_basis_conflict' },
                after: { disposition: 'blocker', reasonCode: 'reextract_requested' },
                recordedAt: '2026-12-15T10:00:00.000Z',
              },
            ]
          }
          return new Response(JSON.stringify(detail), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.endsWith('/extraction-decision')) {
          const body = JSON.parse(String(init?.body ?? '{}'))
          extractionPosts.push(body)
          taskState = 'decided'
          taskVersion = 3
          latestDecisionName = 'request_reextract'
          return new Response(
            JSON.stringify({ decisionId: 'dec-reextract-1', disposition: 'blocker' }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.endsWith('/reopen')) {
          const body = JSON.parse(String(init?.body ?? '{}'))
          reopenPosts.push(body)
          taskState = 'open'
          taskVersion = 4
          return new Response(
            JSON.stringify({
              decisionId: 'dec-reopen-1',
              taskId: TASK_EXT_ID,
              state: 'open',
              version: 4,
              restoredDisposition: 'quarantined',
              restoredReasonCode: 'unit_basis_conflict',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin()

    // 1. Clicking "Minta ekstraksi ulang" switches tab without submitting
    const reextractTab = await screen.findByRole('button', { name: /Minta ekstraksi ulang/i })
    expect(reextractTab).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(reextractTab)

    expect(reextractTab).toHaveAttribute('aria-pressed', 'true')
    expect(extractionPosts).toHaveLength(0)
    const confirmBtn = screen.getByTestId('submit-request-reextract')
    expect(confirmBtn).toBeInTheDocument()

    // Enter optional notes and click explicit submit button
    const notesInput = screen.getByLabelText(/Catatan peninjau/i)
    fireEvent.change(notesInput, { target: { value: 'Crop blur pada harga' } })
    fireEvent.click(confirmBtn)

    await waitFor(() => {
      expect(extractionPosts).toHaveLength(1)
    })
    expect(extractionPosts[0]).toEqual({
      decision: 'request_reextract',
      expectedVersion: 2,
      reasonCode: 'reextract_requested',
      notes: 'Crop blur pada harga',
    })

    // 2. Switch queue filter to Decided: active form is hidden, decided banner & Reopen button appear
    const stateSelect = screen.getByLabelText(/Status antrean/i)
    fireEvent.change(stateSelect, { target: { value: 'decided' } })

    const banner = await screen.findByTestId('decided-task-banner')
    expect(banner).toHaveTextContent('request_reextract')
    expect(banner).toHaveTextContent('2026-12-15T10:00:00.000Z')
    expect(screen.queryByTestId('submit-accept-tile')).toBeNull()
    expect(screen.queryByTestId('submit-request-reextract')).toBeNull()

    // 3. Clicking Reopen posts expectedVersion: 3, switches queueState back to 'open', and keeps task open
    const reopenBtn = screen.getByTestId('reopen-extraction-task')
    fireEvent.click(reopenBtn)

    await waitFor(() => {
      expect(reopenPosts).toEqual([{ expectedVersion: 3 }])
    })
    await waitFor(() => {
      expect((stateSelect as HTMLSelectElement).value).toBe('open')
    })
    expect(await screen.findByTestId('submit-accept-tile')).toBeInTheDocument()
    expect(screen.queryByTestId('decided-task-banner')).toBeNull()
    expect(queueRequests).toContain('open')
  })

  it('renders real server message for non-version_conflict 409 errors without versionConflictBanner', async () => {
    const queues = makeBaseQueues()

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const q = parsed.searchParams.get('queue')
          return new Response(
            JSON.stringify({
              counts: queues.counts,
              tasks: q ? queues.tasks.filter((t) => t.queue === q) : queues.tasks,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const taskId = url.split('/').pop()!
          return new Response(JSON.stringify(makeTaskDetail(taskId)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.endsWith('/category-decision')) {
          return new Response(
            JSON.stringify({
              error: 'conflict',
              message: 'task cat-1 has no resolved product yet; complete identity review first',
            }),
            { status: 409, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin()

    fireEvent.click(await screen.findByRole('tab', { name: /Kategori opsional/i }))
    const setCategoryBtn = await screen.findByRole('button', { name: /Tetapkan kategori/i })
    expect(setCategoryBtn).not.toBeDisabled()
    fireEvent.click(setCategoryBtn)

    const errorEl = await screen.findByTestId('admin-mutation-error')
    expect(errorEl).toHaveTextContent(
      'task cat-1 has no resolved product yet; complete identity review first'
    )
    expect(screen.queryByText(/Versi data berubah/i)).toBeNull()
  })

  it('guards unresolved-product Category tasks with identity notice, disabled actions, and 1-click Identity tab jump', async () => {
    const queues = makeBaseQueues()

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const q = parsed.searchParams.get('queue')
          return new Response(
            JSON.stringify({
              counts: queues.counts,
              tasks: q ? queues.tasks.filter((t) => t.queue === q) : queues.tasks,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const taskId = url.split('/').pop()!
          const detail = makeTaskDetail(taskId)
          if (taskId === TASK_CAT_ID) {
            detail.product = null
          }
          return new Response(JSON.stringify(detail), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin()

    fireEvent.click(await screen.findByRole('tab', { name: /Kategori opsional/i }))

    const notice = await screen.findByTestId('category-requires-identity-notice')
    expect(notice).toBeVisible()
    expect(notice).toHaveTextContent('Produk kanonik belum tersedia')

    expect(screen.getByRole('button', { name: /Tetapkan kategori/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Biarkan tanpa kategori/i })).toBeDisabled()

    const jumpBtn = screen.getByTestId('category-open-identity-tab')
    fireEvent.click(jumpBtn)

    const identityTab = screen.getByRole('tab', { name: /Identitas/i })
    expect(identityTab).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByTestId(`identity-candidate-${PROD_EXISTING_ID}`)).toBeInTheDocument()
  })

  it('resets and clears active mutation error banner when switching to another task', async () => {
    const base = makeBaseQueues()
    const secondExtTaskId = '01930000-0000-7000-8000-000000008198'
    const twoExtTasks: AdminReviewQueuesDto['tasks'] = [
      base.tasks[0],
      {
        ...base.tasks[0],
        id: secondExtTaskId,
        version: 1,
        summary: {
          ...base.tasks[0].summary,
          title: 'MINYAK GORENG BIMOLI 2L',
          storeName: 'TipTop',
          pageNo: 2,
          tileNo: 3,
        },
      },
    ]

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          return new Response(
            JSON.stringify({
              counts: { ...base.counts, extraction: 2 },
              tasks: twoExtTasks,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const id = url.split('/').pop()!
          return new Response(JSON.stringify(makeTaskDetail(id)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.endsWith('/extraction-decision')) {
          return new Response(
            JSON.stringify({ error: 'conflict', message: 'Cannot decide right now' }),
            { status: 409, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin()

    fireEvent.click(await screen.findByTestId('submit-accept-tile'))
    const errorEl = await screen.findByTestId('admin-mutation-error')
    expect(errorEl).toHaveTextContent('Cannot decide right now')

    fireEvent.click(screen.getByRole('button', { name: /Berikutnya/i }))
    await waitFor(() => expect(screen.getByTestId('queue-task-counter')).toHaveTextContent('2 / 2'))
    expect(screen.queryByTestId('admin-mutation-error')).toBeNull()
  })

  it('reads initial ?revisionId= from URL, requests limit=200, and updates URL + query when changing revision filter', async () => {
    const base = makeBaseQueues()
    const rev2TaskId = '01930000-0000-7000-8000-000000008199'
    const rev2Task: AdminReviewQueuesDto['tasks'][number] = {
      ...base.tasks[0],
      id: rev2TaskId,
      summary: {
        ...base.tasks[0].summary,
        title: 'SUSU UHT PROMO KORAN',
        campaignRevisionId: REV_2_ID,
        pageNo: 1,
        tileNo: 2,
      },
    }

    const capturedQueueRequests: Array<{ revisionId: string | null; limit: string | null }> = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const q = parsed.searchParams.get('queue')
          const revisionId = parsed.searchParams.get('revisionId')
          const limit = parsed.searchParams.get('limit')
          capturedQueueRequests.push({ revisionId, limit })

          const allTasks = revisionId === REV_2_ID ? [rev2Task] : base.tasks
          const filteredTasks = q ? allTasks.filter((t) => t.queue === q) : allTasks
          const counts =
            revisionId === REV_2_ID
              ? {
                  coverage: 0,
                  extraction: 1,
                  identity: 0,
                  category: 0,
                  publication: 0,
                  totalOpen: 1,
                }
              : base.counts

          return new Response(
            JSON.stringify({
              counts,
              tasks: filteredTasks,
              revisions: base.revisions,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const id = url.split('/').pop()!
          const detail = makeTaskDetail(id)
          if (id === rev2TaskId) {
            detail.campaignContext = {
              ...detail.campaignContext!,
              campaignRevisionId: REV_2_ID,
              title: 'Promo Koran Superindo',
              discoveredPages: 2,
            }
          }
          return new Response(JSON.stringify(detail), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    const view = await renderLiveAdmin(`/admin/review?revisionId=${REV_2_ID}`)

    const select = (await screen.findByTestId('admin-revision-filter')) as HTMLSelectElement
    await waitFor(() => expect(select.value).toBe(REV_2_ID))
    expect(capturedQueueRequests[0]).toEqual({ revisionId: REV_2_ID, limit: '200' })
    expect((await screen.findAllByText('SUSU UHT PROMO KORAN')).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByTestId('queue-count-identity')).toHaveTextContent('0')

    // Switch back to all revisions ("")
    fireEvent.change(select, { target: { value: '' } })
    await waitFor(() => expect(select.value).toBe(''))
    await waitFor(() => expect(view.router.state.location.search).not.toHaveProperty('revisionId'))
    expect(view.history.location.href).toBe('/admin/review')
    expect(view.history.length).toBe(1)
    expect(view.router.state.location.state.__TSR_key).toBeTruthy()
    expect(view.router.state.location.state.__TSR_index).toBe(0)
    await waitFor(() =>
      expect(capturedQueueRequests).toContainEqual({ revisionId: null, limit: '200' })
    )
    expect(
      (await screen.findAllByText('IKAN FILLET PANGASIUS/DORI PCS')).length
    ).toBeGreaterThanOrEqual(1)
    expect(screen.getByTestId('queue-count-identity')).toHaveTextContent('1')
  })

  it('passes selected revisionId & limit=200 on change, resets taskFilter, and syncs ?revisionId= in URL', async () => {
    const base = makeBaseQueues()
    const rev2TaskId = '01930000-0000-7000-8000-000000008199'
    const rev2Task: AdminReviewQueuesDto['tasks'][number] = {
      ...base.tasks[0],
      id: rev2TaskId,
      summary: {
        ...base.tasks[0].summary,
        title: 'SUSU UHT PROMO KORAN',
        campaignRevisionId: REV_2_ID,
        pageNo: 1,
        tileNo: 2,
      },
    }

    const capturedQueueRequests: Array<{ revisionId: string | null; limit: string | null }> = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const q = parsed.searchParams.get('queue')
          const revisionId = parsed.searchParams.get('revisionId')
          const limit = parsed.searchParams.get('limit')
          capturedQueueRequests.push({ revisionId, limit })

          const allTasks = revisionId === REV_2_ID ? [rev2Task] : base.tasks
          const filteredTasks = q ? allTasks.filter((t) => t.queue === q) : allTasks
          const counts =
            revisionId === REV_2_ID
              ? {
                  coverage: 0,
                  extraction: 1,
                  identity: 0,
                  category: 0,
                  publication: 0,
                  totalOpen: 1,
                }
              : base.counts

          return new Response(
            JSON.stringify({
              counts,
              tasks: filteredTasks,
              revisions: base.revisions,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const id = url.split('/').pop()!
          return new Response(JSON.stringify(makeTaskDetail(id)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    const view = await renderLiveAdmin()

    const select = (await screen.findByTestId('admin-revision-filter')) as HTMLSelectElement
    expect(select.value).toBe('')
    expect(capturedQueueRequests[0]).toEqual({ revisionId: null, limit: '200' })
    expect(
      (await screen.findAllByText('IKAN FILLET PANGASIUS/DORI PCS')).length
    ).toBeGreaterThanOrEqual(1)

    // Type a taskFilter so we verify changing revision resets it
    const filterInput = screen.getByPlaceholderText(/Cari judul/i) as HTMLInputElement
    fireEvent.change(filterInput, { target: { value: 'IKAN' } })
    expect(filterInput.value).toBe('IKAN')

    fireEvent.change(select, { target: { value: REV_2_ID } })
    await waitFor(() => expect(select.value).toBe(REV_2_ID))
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ revisionId: REV_2_ID })
    )
    expect(view.history.location.href).toBe(`/admin/review?revisionId=${REV_2_ID}`)
    expect(view.history.length).toBe(1)
    expect(view.router.state.location.state.__TSR_key).toBeTruthy()
    expect(view.router.state.location.state.__TSR_index).toBe(0)
    await waitFor(() =>
      expect(capturedQueueRequests).toContainEqual({ revisionId: REV_2_ID, limit: '200' })
    )
    expect((await screen.findAllByText('SUSU UHT PROMO KORAN')).length).toBeGreaterThanOrEqual(1)
    expect((screen.getByPlaceholderText(/Cari judul/i) as HTMLInputElement).value).toBe('')
    expect(screen.getByTestId('queue-count-identity')).toHaveTextContent('0')
  })

  it('falls back cleanly to all revisions when initial ?revisionId= is malformed', async () => {
    const base = makeBaseQueues()
    const capturedQueueRequests: Array<{ revisionId: string | null; limit: string | null }> = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const q = parsed.searchParams.get('queue')
          capturedQueueRequests.push({
            revisionId: parsed.searchParams.get('revisionId'),
            limit: parsed.searchParams.get('limit'),
          })
          return new Response(
            JSON.stringify({
              counts: base.counts,
              tasks: q ? base.tasks.filter((t) => t.queue === q) : base.tasks,
              revisions: base.revisions,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const id = url.split('/').pop()!
          return new Response(JSON.stringify(makeTaskDetail(id)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin('/admin/review?revisionId=not-a-uuid')

    const select = (await screen.findByTestId('admin-revision-filter')) as HTMLSelectElement
    expect(select.value).toBe('')
    expect(capturedQueueRequests[0]).toEqual({ revisionId: null, limit: '200' })
    expect(
      (await screen.findAllByText('IKAN FILLET PANGASIUS/DORI PCS')).length
    ).toBeGreaterThanOrEqual(1)
    cleanup()

    // The route canonicalizes the invalid raw param away with one replace.
    const routeView = await renderWithAppShell('/admin/review?revisionId=not-a-uuid')
    await waitFor(() =>
      expect(routeView.router.state.location.search).not.toHaveProperty('revisionId')
    )
    expect(routeView.history.location.href).toBe('/admin/review')
    expect(routeView.history.length).toBe(1)
  })

  it('syncs revision selection and resets revision-local UI state on back/forward history changes', async () => {
    const { capturedQueueRequests } = installRevisionQueuesFetch()

    // Mounted through RouterProvider so the router subscribes to history
    // popstate, like the real app.
    const view = await renderWithAppShell(`/admin/review?revisionId=${REV_2_ID}`, {
      historyEntries: [
        `/admin/review?revisionId=${REV_ID}`,
        `/admin/review?revisionId=${REV_2_ID}`,
      ],
      initialIndex: 1,
    })

    const select = (await screen.findByTestId('admin-revision-filter')) as HTMLSelectElement
    await waitFor(() => expect(select.value).toBe(REV_2_ID))
    expect(capturedQueueRequests[0]).toEqual({ revisionId: REV_2_ID, limit: '200' })
    expect((await screen.findAllByText('SUSU UHT PROMO KORAN')).length).toBeGreaterThanOrEqual(1)

    // Type a taskFilter so we verify revision-local filter state resets on history change.
    const filterInput = screen.getByPlaceholderText(/Cari judul/i) as HTMLInputElement
    fireEvent.change(filterInput, { target: { value: 'SUSU' } })
    expect(filterInput.value).toBe('SUSU')

    act(() => {
      view.history.back()
    })
    await waitFor(() => expect(select.value).toBe(REV_ID))
    await waitFor(() =>
      expect(capturedQueueRequests).toContainEqual({ revisionId: REV_ID, limit: '200' })
    )
    expect(
      (await screen.findAllByText('IKAN FILLET PANGASIUS/DORI PCS')).length
    ).toBeGreaterThanOrEqual(1)
    expect((screen.getByPlaceholderText(/Cari judul/i) as HTMLInputElement).value).toBe('')

    act(() => {
      view.history.forward()
    })
    await waitFor(() => expect(select.value).toBe(REV_2_ID))
    expect((await screen.findAllByText('SUSU UHT PROMO KORAN')).length).toBeGreaterThanOrEqual(1)
  })

  it('syncs selection on external location changes, keeps ambient params, and avoids raw window history mutation', async () => {
    const { capturedQueueRequests } = installRevisionQueuesFetch()

    const view = await renderLiveAdmin(`/admin/review?revisionId=${REV_ID}&lang=en`)
    const replaceSpy = vi.spyOn(window.history, 'replaceState')
    const select = (await screen.findByTestId('admin-revision-filter')) as HTMLSelectElement
    await waitFor(() => expect(select.value).toBe(REV_ID))
    expect(capturedQueueRequests[0]).toEqual({ revisionId: REV_ID, limit: '200' })

    await act(async () => {
      await view.router.navigate({
        to: '/admin/review',
        search: (prev: AdminReviewSearch & Record<string, unknown>) => ({
          ...prev,
          revisionId: REV_2_ID,
        }),
      })
    })
    await waitFor(() => expect(select.value).toBe(REV_2_ID))
    expect(view.router.state.location.search).toMatchObject({
      revisionId: REV_2_ID,
      lang: 'en',
    })
    await waitFor(() =>
      expect(capturedQueueRequests).toContainEqual({ revisionId: REV_2_ID, limit: '200' })
    )

    fireEvent.change(select, { target: { value: REV_ID } })
    await waitFor(() => expect(select.value).toBe(REV_ID))
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({
        revisionId: REV_ID,
        lang: 'en',
      })
    )
    expect(replaceSpy).not.toHaveBeenCalled()
  })

  it('retires blind whole-revision bulk-accept UI (OD2=A) and defaults to Siap Disetujui when cleanReady > 0, or Perlu Perhatian when cleanReady === 0', async () => {
    const base = makeBaseQueues()
    const TASK_COMPACT_1 = '01930000-0000-7000-8000-000000008201'
    const TASK_COMPACT_2 = '01930000-0000-7000-8000-000000008202'

    const makeCompactQueue = (revId: string): AdminCompactQueueDto =>
      revId === REV_ID
        ? {
            revisionId: REV_ID,
            needsAttentionCount: 2,
            counts: {
              coverage: 0,
              extraction: 1,
              identity: 3,
              category: 0,
              publication: 0,
              totalOpen: 4,
            },
            cleanReady: [
              {
                taskId: TASK_COMPACT_1,
                subjectType: 'extraction_item',
                subjectId: '01930000-0000-7000-8000-000000005201',
                expectedVersion: 1,
                pageNo: 1,
                tileNo: 3,
                sourceLine: 1,
                brochurePage: {
                  pageId: '01930000-0000-7000-8000-000000009001',
                  pageNo: 1,
                  sha256Hex: 'a'.repeat(64),
                  publicUrl: PAGE_SVG,
                  mimeType: 'image/svg+xml',
                },
                evidenceBbox: [0.1, 0.2, 0.4, 0.5],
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
                recommendedImageCandidateId: IMG_CAND_1,
                imageCandidates: [
                  {
                    id: IMG_CAND_1,
                    sha256Hex: 'c'.repeat(64),
                    url: PAGE_SVG,
                    brandMatchStatus: 'matched',
                    imageKind: 'exact_packshot',
                    source: 'open_food_facts',
                    width: 400,
                    height: 400,
                  },
                ],
                recommendedCategorySlug: 'bumbu-masak',
                categoryConfidence: 0.96,
                categoryInputModality: 'text_and_crop',
                cleanReadyReasons: ['C1_ACCEPTED', 'C2_CANONICAL_SINGLE'],
              },
              {
                taskId: TASK_COMPACT_2,
                subjectType: 'extraction_item',
                subjectId: '01930000-0000-7000-8000-000000005202',
                expectedVersion: 2,
                pageNo: 2,
                tileNo: 7,
                sourceLine: 1,
                brochurePage: {
                  pageId: '01930000-0000-7000-8000-000000009002',
                  pageNo: 2,
                  sha256Hex: 'b'.repeat(64),
                  publicUrl: PAGE_SVG,
                  mimeType: 'image/svg+xml',
                },
                evidenceBbox: [0.2, 0.2, 0.6, 0.6],
                rawName: 'SANIA MINYAK GORENG PCH 2L',
                canonical: {
                  brand: 'Sania',
                  name: 'Minyak Goreng',
                  variant: null,
                  sizeValue: 2000,
                  sizeUnit: 'ml',
                  packCount: 1,
                  sizeLabel: '2 L',
                  packLabel: 'Pouch',
                  form: null,
                },
                prices: [{ basis: 'shelf', amount: 34900, perUnitBasis: null }],
                referenceAmount: null,
                memberRequired: false,
                recommendedAction: 'attach_existing_product',
                recommendedProduct: {
                  id: PROD_EXISTING_ID,
                  name: 'Minyak Goreng',
                  brand: 'Sania',
                  sizeLabel: '2 L',
                  packLabel: 'Pouch',
                  variant: null,
                  form: null,
                  categorySlug: 'minyak-goreng',
                  imageSha256Hex: 'e'.repeat(64),
                  imageUrl: PAGE_SVG,
                  similarity: 0.96,
                },
                recommendedImageCandidateId: null,
                imageCandidates: [],
                recommendedCategorySlug: 'minyak-goreng',
                categoryConfidence: 0.94,
                categoryInputModality: 'text_only',
                cleanReadyReasons: ['C3_CLEAN_ATTACH'],
              },
            ],
          }
        : {
            revisionId: REV_2_ID,
            needsAttentionCount: 1,
            counts: {
              coverage: 0,
              extraction: 1,
              identity: 0,
              category: 0,
              publication: 0,
              totalOpen: 1,
            },
            cleanReady: [],
          }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith(`/api/admin/review/revisions/${REV_ID}/compact-queue`)) {
          return new Response(JSON.stringify(makeCompactQueue(REV_ID)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.startsWith(`/api/admin/review/revisions/${REV_2_ID}/compact-queue`)) {
          return new Response(JSON.stringify(makeCompactQueue(REV_2_ID)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const q = parsed.searchParams.get('queue')
          return new Response(
            JSON.stringify({
              counts: base.counts,
              tasks: q ? base.tasks.filter((t) => t.queue === q) : base.tasks,
              revisions: base.revisions,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const id = url.split('/').pop()!
          return new Response(JSON.stringify(makeTaskDetail(id)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    // 1. REV_ID has 2 Clean/Ready rows -> Siap Disetujui is default active tab, blind bulk-accept absent
    await renderLiveAdmin(`/admin/review?revisionId=${REV_ID}`)

    const compactTab = await screen.findByTestId('revision-tab-compact')
    await waitFor(() => expect(compactTab).toHaveAttribute('aria-selected', 'true'))
    expect(screen.getByTestId('compact-ready-count')).toHaveTextContent('2')
    expect(screen.getByTestId('needs-attention-count')).toHaveTextContent('2')
    expect(screen.getByTestId('compact-bulk-approve-section')).toBeInTheDocument()
    expect(screen.queryByTestId('bulk-accept-revision-open')).toBeNull()
    expect(screen.queryByText(/Terima semua tugas revisi ini/i)).toBeNull()

    // Check compact row rendering: canonical SKU, muted OCR, Produk Baru vs Tautkan ke Produk Ada, multimodal badge
    expect(screen.getByText('Bango Kecap Manis')).toBeInTheDocument()
    expect(screen.getByText(/OCR: BANGO KECAP MANIS PCH 520ML/)).toBeInTheDocument()
    expect(screen.getByText('Produk Baru')).toBeInTheDocument()
    expect(screen.getByText('Tautkan ke Produk Ada (96%)')).toBeInTheDocument()
    expect(screen.getByTestId(`compact-multimodal-badge-${TASK_COMPACT_1}`)).toBeInTheDocument()

    // Switch to Perlu Perhatian -> renders 5-queue workbench + Needs Attention chips
    const workbenchTab = screen.getByTestId('revision-tab-workbench')
    fireEvent.click(workbenchTab)
    expect(workbenchTab).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByTestId('needs-attention-reasons')).toBeInTheDocument()
    expect(screen.getByTestId('needs-attention-chip-unit_basis_conflict')).toBeInTheDocument()
    expect(screen.getByTestId('needs-attention-chip-member_basis_unverified')).toBeInTheDocument()

    // Switch to REV_2_ID (cleanReady === 0) -> defaults to Perlu Perhatian
    fireEvent.change(screen.getByTestId('admin-revision-filter'), { target: { value: REV_2_ID } })
    await waitFor(() =>
      expect(screen.getByTestId('revision-tab-workbench')).toHaveAttribute('aria-selected', 'true')
    )
    expect(screen.getByTestId('compact-ready-count')).toHaveTextContent('0')
    expect(screen.queryByTestId('bulk-accept-revision-open')).toBeNull()
  })

  it('supports Compact Bulk-Approve selection, photo switcher, modals, batch-approve with partial failure, and Periksa jump', async () => {
    const base = makeBaseQueues()
    const TASK_A = '01930000-0000-7000-8000-000000008301'
    const TASK_B = '01930000-0000-7000-8000-000000008302'
    const IMG_A1 = '01930000-0000-7000-8000-000000009301'
    const IMG_A2 = '01930000-0000-7000-8000-000000009302'
    let approvedTaskA = false
    const postedBatchPayloads: unknown[] = []

    const rowA: AdminCompactQueueDto['cleanReady'][number] = {
      taskId: TASK_A,
      subjectType: 'extraction_item',
      subjectId: '01930000-0000-7000-8000-000000005301',
      expectedVersion: 3,
      pageNo: 4,
      tileNo: 2,
      sourceLine: 1,
      brochurePage: {
        pageId: '01930000-0000-7000-8000-000000009004',
        pageNo: 4,
        sha256Hex: 'a'.repeat(64),
        publicUrl: PAGE_SVG,
        mimeType: 'image/svg+xml',
      },
      evidenceBbox: [0.1, 0.1, 0.4, 0.4],
      rawName: 'MAMY POKO PANTS BOY & GIRL L52',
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
      prices: [
        { basis: 'shelf', amount: 129900, perUnitBasis: null },
        { basis: 'member', amount: 119900, perUnitBasis: null },
      ],
      referenceAmount: 149900,
      memberRequired: false,
      recommendedAction: 'create_and_approve_product',
      recommendedProduct: null,
      recommendedImageCandidateId: IMG_A1,
      imageCandidates: [
        {
          id: IMG_A1,
          sha256Hex: 'c'.repeat(64),
          url: PAGE_SVG,
          brandMatchStatus: 'matched',
          imageKind: 'exact_packshot',
          source: 'open_food_facts',
          width: 400,
          height: 400,
        },
        {
          id: IMG_A2,
          sha256Hex: 'd'.repeat(64),
          url: PAGE_SVG,
          brandMatchStatus: 'unbranded_illustrative',
          imageKind: 'illustrative_placeholder',
          source: 'gemini_search_grounding',
          width: 500,
          height: 500,
        },
      ],
      recommendedCategorySlug: 'minyak-goreng',
      categoryConfidence: 0.91,
      categoryInputModality: 'text_only',
      cleanReadyReasons: ['C1_ACCEPTED'],
    }

    const rowB: AdminCompactQueueDto['cleanReady'][number] = {
      ...rowA,
      taskId: TASK_B,
      subjectId: '01930000-0000-7000-8000-000000005302',
      expectedVersion: 1,
      pageNo: 5,
      tileNo: 9,
      rawName: 'INDOMIE MI GORENG 85G',
      canonical: {
        brand: 'Indomie',
        name: 'Mi Goreng',
        variant: 'Original',
        sizeValue: 85,
        sizeUnit: 'g',
        packCount: 1,
        sizeLabel: '85 g',
        packLabel: 'Pack',
        form: null,
      },
      prices: [{ basis: 'shelf', amount: 3100, perUnitBasis: null }],
      referenceAmount: null,
      recommendedImageCandidateId: IMG_CAND_1,
      imageCandidates: [
        {
          id: IMG_CAND_1,
          sha256Hex: 'e'.repeat(64),
          url: PAGE_SVG,
          brandMatchStatus: 'matched',
          imageKind: 'exact_packshot',
          source: 'open_food_facts',
          width: 300,
          height: 300,
        },
      ],
    }

    const taskBSummary: AdminReviewQueuesDto['tasks'][number] = {
      id: TASK_B,
      queue: 'identity',
      subjectType: 'extraction_item',
      subjectId: '01930000-0000-7000-8000-000000005302',
      state: 'open',
      version: 1,
      createdAt: '2026-12-12T00:00:00.000Z',
      summary: {
        title: 'Indomie Mi Goreng',
        subtitle: 'Page 5 · Tile 9',
        campaignRevisionId: REV_ID,
        storeSourceId: '01930000-0000-7000-8000-000000000301',
        storeName: 'Superindo',
        pageNo: 5,
        tileNo: 9,
        disposition: 'accepted',
        reasonCode: null,
        identityDisposition: 'new_product_requires_approval',
        warnings: [],
        suggestedCategorySlug: 'minyak-goreng',
        suggestedCategoryConfidence: 0.91,
      },
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith(`/api/admin/review/revisions/${REV_ID}/compact-queue`)) {
          return new Response(
            JSON.stringify({
              revisionId: REV_ID,
              cleanReady: approvedTaskA ? [rowB] : [rowA, rowB],
              needsAttentionCount: 1,
              counts: base.counts,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/review/revisions/${REV_ID}/batch-approve`) {
          const parsedBody = JSON.parse(String(init?.body ?? '{}'))
          postedBatchPayloads.push(parsedBody)
          approvedTaskA = true
          return new Response(
            JSON.stringify({
              revisionId: REV_ID,
              approved: [
                {
                  taskId: TASK_A,
                  decisionId: 'dec-a',
                  productId: 'prod-a',
                  action: 'created',
                  offerAccepted: true,
                },
              ],
              failed: [
                {
                  taskId: TASK_B,
                  code: 'alias_conflict',
                  message: 'Active alias already exists on another product',
                },
              ],
              remainingCleanReady: 1,
              remainingTotalOpen: 2,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const q = parsed.searchParams.get('queue')
          const allTasks = [...base.tasks, taskBSummary]
          return new Response(
            JSON.stringify({
              counts: base.counts,
              tasks: q ? allTasks.filter((t) => t.queue === q) : allTasks,
              revisions: base.revisions,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const id = url.split('/').pop()!
          if (id === TASK_B) {
            const detailB = makeTaskDetail(TASK_ID_ID)
            detailB.task.id = TASK_B
            detailB.extractionItem!.rawName = 'INDOMIE MI GORENG 85G'
            return new Response(JSON.stringify(detailB), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          }
          return new Response(JSON.stringify(makeTaskDetail(id)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin(`/admin/review?revisionId=${REV_ID}`)

    // Wait for compact table rows
    expect(await screen.findByTestId(`compact-row-${TASK_A}`)).toBeInTheDocument()
    expect(screen.queryByTestId('compact-batch-action-bar')).toBeNull()

    // Photo candidate switcher 1/2 -> cycles to 2/2 (IMG_A2)
    const cycleBtn = screen.getByTestId(`compact-photo-cycle-${TASK_A}`)
    expect(cycleBtn).toHaveTextContent('1/2')
    fireEvent.click(cycleBtn)
    expect(cycleBtn).toHaveTextContent('2/2')

    // Brochure proof modal opens & closes
    fireEvent.click(screen.getByTestId(`compact-brochure-proof-${TASK_A}`))
    expect(await screen.findByRole('dialog')).toHaveTextContent('Bukti halaman penuh · P4·T2')
    fireEvent.click(screen.getByRole('button', { name: /Tutup/i }))
    expect(screen.queryByRole('dialog')).toBeNull()

    // Product photo lightbox opens & closes
    fireEvent.click(
      screen.getByRole('button', { name: /Perbesar foto produk untuk MamyPoko Pants Boy & Girl/i })
    )
    expect(await screen.findByRole('dialog')).toHaveTextContent('500 × 500')
    fireEvent.click(screen.getByRole('button', { name: /Tutup/i }))
    expect(screen.queryByRole('dialog')).toBeNull()

    // Select all on page -> Sticky Batch Action Bar appears
    fireEvent.click(screen.getByTestId('compact-select-all'))
    const actionBar = await screen.findByTestId('compact-batch-action-bar')
    expect(actionBar).toHaveTextContent('Terpilih: 2 dari 2 produk bersih')

    // Clear selection hides bar, then select all again and submit
    fireEvent.click(screen.getByTestId('compact-batch-clear'))
    expect(screen.queryByTestId('compact-batch-action-bar')).toBeNull()
    fireEvent.click(screen.getByTestId('compact-select-all'))

    fireEvent.click(screen.getByTestId('compact-batch-approve-submit'))

    await waitFor(() => expect(postedBatchPayloads).toHaveLength(1))
    expect(postedBatchPayloads[0]).toEqual({
      items: [
        {
          taskId: TASK_A,
          expectedVersion: 3,
          selectedImageCandidateId: IMG_A2,
          categorySlug: 'minyak-goreng',
        },
        {
          taskId: TASK_B,
          expectedVersion: 1,
          selectedImageCandidateId: IMG_CAND_1,
          categorySlug: 'minyak-goreng',
        },
      ],
    })

    // Summary banner + partial-failure banner + per-row failure + failed selection preserved
    const summaryBanner = await screen.findByTestId('batch-approve-summary')
    expect(summaryBanner).toHaveTextContent('1 disetujui (1 produk baru, 0 tertaut)')
    const failBanner = screen.getByTestId('batch-approve-partial-failures')
    expect(failBanner).toHaveTextContent('alias_conflict')
    expect(screen.getByTestId(`compact-row-error-${TASK_B}`)).toHaveTextContent(
      'Active alias already exists on another product'
    )
    expect((screen.getByTestId(`compact-select-${TASK_B}`) as HTMLInputElement).checked).toBe(true)

    // Clicking "Periksa" on TASK_B jumps straight to TASK_B in Perlu Perhatian -> Identity workbench
    fireEvent.click(screen.getByTestId(`compact-inspect-${TASK_B}`))
    expect(screen.getByTestId('revision-tab-workbench')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: /Identitas/i })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByTestId('identity-raw-ocr-comparison')).toHaveTextContent(
      'INDOMIE MI GORENG 85G'
    )
  })

  it('supports 1-click SKU split from Extraction & Identity tabs, missing-price guard, canonical pre-fill, and multimodal badge', async () => {
    const base = makeBaseQueues()
    const splitPosts: Array<{ url: string; body: unknown }> = []

    const canonicalizationWithSplit: NonNullable<AdminTaskDetailDto['canonicalization']> = {
      id: '01930000-0000-7000-8000-000000006201',
      extractionItemId: '01930000-0000-7000-8000-000000005101',
      providerCallId: '01930000-0000-7000-8000-000000006202',
      promptVersionId: '01930000-0000-7000-8000-000000006203',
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
      notes: 'Multi-size diaper bundle',
      createdAt: '2026-12-12T00:00:00.000Z',
    }

    let missingPriceMode = false

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          const parsed = new URL(url, 'http://localhost')
          const q = parsed.searchParams.get('queue')
          return new Response(
            JSON.stringify({
              counts: base.counts,
              tasks: q ? base.tasks.filter((t) => t.queue === q) : base.tasks,
              revisions: base.revisions,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (
          url.startsWith('/api/admin/review/tasks/') &&
          (!init?.method || init.method === 'GET')
        ) {
          const id = url.split('/').pop()!
          const detail = makeTaskDetail(id)
          if (id === TASK_EXT_ID) {
            detail.canonicalization = missingPriceMode
              ? {
                  ...canonicalizationWithSplit,
                  suggestedSplitSkus: [
                    canonicalizationWithSplit.suggestedSplitSkus[0],
                    {
                      ...canonicalizationWithSplit.suggestedSplitSkus[1],
                      shelfPriceIdr: null,
                      memberPriceIdr: null,
                    },
                  ],
                }
              : canonicalizationWithSplit
          } else if (id === TASK_ID_ID) {
            detail.canonicalization = {
              ...canonicalizationWithSplit,
              brand: 'Sania',
              name: 'Minyak Goreng Premium',
              variant: 'Refill',
              sizeValue: 52,
              sizeUnit: 'pcs',
              packCount: 1,
              sizeLabel: '52 pcs',
              packLabel: 'Pouch',
              form: 'Cair',
              isMultiSizeBundle: false,
            }
            detail.categorySuggestion = {
              ...detail.categorySuggestion!,
              inputModality: 'text_and_crop',
            }
          } else if (id === TASK_CAT_ID) {
            detail.categorySuggestion = {
              ...detail.categorySuggestion!,
              inputModality: 'text_and_crop',
            }
          }
          return new Response(JSON.stringify(detail), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.endsWith('/extraction-decision') || url.endsWith('/identity-decision')) {
          splitPosts.push({ url, body: JSON.parse(String(init?.body ?? '{}')) })
          return new Response(
            JSON.stringify({ decisionId: 'dec-split', disposition: 'accepted', createdOffers: [] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin()

    // 1. Extraction tab: 1-click SKU split applies cleanly
    const splitCard = await screen.findByTestId('suggested-sku-split-card')
    expect(splitCard).toHaveTextContent('Saran Pemisahan SKU (2 SKU konkret)')
    expect(splitCard).toHaveTextContent('52 barang')
    fireEvent.click(screen.getByTestId('apply-suggested-split-btn'))

    await waitFor(() => expect(splitPosts).toHaveLength(1))
    expect(splitPosts[0].url).toContain(
      `/api/admin/review/tasks/${TASK_EXT_ID}/extraction-decision`
    )
    expect(splitPosts[0].body).toMatchObject({
      decision: 'split_tile',
      expectedVersion: 2,
      lines: [
        {
          brand: 'MamyPoko',
          name: 'Pants Boy & Girl',
          variant: 'L',
          sizeValue: 52,
          sizeUnit: 'pcs',
        },
        {
          brand: 'MamyPoko',
          name: 'Pants Boy & Girl',
          variant: 'XL',
          sizeValue: 46,
          sizeUnit: 'pcs',
        },
      ],
    })

    // 2. Identity tab: canonical pre-fill (instead of noisy normalizedName), raw OCR comparison, multimodal badge, and 1-click split + edit-first
    fireEvent.click(screen.getByRole('tab', { name: /Identitas/i }))
    expect(await screen.findByTestId('canonical-prefill-badge')).toBeInTheDocument()
    expect(screen.getByTestId('identity-raw-ocr-comparison')).toHaveTextContent(
      'SANIA MINYAK GORENG PCH 2L'
    )
    expect(screen.getByTestId('identity-category-multimodal-badge')).toBeInTheDocument()
    expect((screen.getByLabelText(/Nama produk kanonik/i) as HTMLInputElement).value).toBe(
      'Minyak Goreng Premium'
    )
    expect((screen.getByLabelText(/Bentuk produk/i) as HTMLInputElement).value).toBe('Cair')

    // 1-click split from Identity tab posts to /identity-decision
    fireEvent.click(screen.getByTestId('apply-suggested-split-btn'))
    await waitFor(() => expect(splitPosts).toHaveLength(2))
    expect(splitPosts[1].url).toContain(`/api/admin/review/tasks/${TASK_ID_ID}/identity-decision`)

    // Identity create form keeps canonical raw draft values while editing and
    // submits the typed pcs/barang text verbatim (no locale rewriting keystrokes).
    const createButton = screen.getByRole('button', { name: 'Buat/setujui produk' })
    await waitFor(() => expect(createButton).toBeEnabled())
    const identitySizeInput = screen.getByLabelText('Label ukuran')
    const identityPackInput = screen.getByLabelText('Kemasan (Pouch/Box/Sak)')
    expect(identitySizeInput).toHaveValue('52 pcs')
    expect(identityPackInput).toHaveValue('Pouch')
    typeInto(identitySizeInput, '10 pcs')
    typeInto(identitySizeInput, '10 barang')
    typeInto(identitySizeInput, '10 pcs')
    typeInto(identityPackInput, 'barang')
    typeInto(identityPackInput, 'pcs')
    fireEvent.click(createButton)
    await waitFor(() => expect(splitPosts).toHaveLength(3))
    expect(splitPosts[2].url).toContain(`/api/admin/review/tasks/${TASK_ID_ID}/identity-decision`)
    expect(splitPosts[2].body).toMatchObject({
      decision: 'create_and_approve_product',
      product: expect.objectContaining({ sizeLabel: '10 pcs', packLabel: 'pcs' }),
    })

    // "Ubah dulu di form pemisahan" opens pre-filled SplitLinesEditor
    const editSplitButton = screen.getByTestId('edit-suggested-split-btn')
    await waitFor(() => expect(editSplitButton).toBeEnabled())
    fireEvent.click(editSplitButton)
    await screen.findByTestId('split-lines-editor')
    const splitRow0 = screen.getByTestId('split-line-row-0')
    const splitRow1 = screen.getByTestId('split-line-row-1')
    expect(within(splitRow0).getByDisplayValue('MamyPoko')).toBeInTheDocument()
    expect(within(splitRow1).getByDisplayValue('XL')).toBeInTheDocument()
    expect(within(splitRow0).getByDisplayValue('Celana')).toBeInTheDocument()
    // Split editor inputs keep canonical raw text (`52 pcs`) while the card list
    // above renders the localized display (`52 barang`).
    expect(screen.getByTestId('suggested-sku-split-card')).toHaveTextContent('52 barang')
    expect(within(splitRow0).getByLabelText('Label ukuran #1')).toHaveValue('52 pcs')
    expect(within(splitRow1).getByLabelText('Label ukuran #2')).toHaveValue('46 pcs')
    expect(within(splitRow0).getByLabelText('Kemasan (Pouch/Box/Sak) #1')).toHaveValue('Bag')
    const splitSizeInput = within(splitRow0).getByLabelText('Label ukuran #1')
    const splitPackInput = within(splitRow0).getByLabelText('Kemasan (Pouch/Box/Sak) #1')
    typeInto(splitSizeInput, '10 pcs')
    typeInto(splitSizeInput, '10 barang')
    typeInto(splitSizeInput, '10 pcs')
    typeInto(splitPackInput, 'barang')
    typeInto(splitPackInput, 'pcs')
    fireEvent.click(screen.getByTestId('submit-split-tile'))
    await waitFor(() => expect(splitPosts).toHaveLength(4))
    expect(splitPosts[3].url).toContain(`/api/admin/review/tasks/${TASK_ID_ID}/identity-decision`)
    expect(splitPosts[3].body).toMatchObject({
      decision: 'split_tile',
      lines: [
        expect.objectContaining({ sizeRaw: '10 pcs', packLabel: 'pcs', sizeUnit: 'pcs' }),
        expect.objectContaining({ sizeRaw: '46 pcs', packLabel: 'Bag', sizeUnit: 'pcs' }),
      ],
    })

    // 3. Category tab: multimodal crop badge
    fireEvent.click(screen.getByRole('tab', { name: /Kategori/i }))
    expect(await screen.findByTestId('category-multimodal-badge')).toBeInTheDocument()

    // 4. Extraction tab with missing price disables 1-click button with clear note
    missingPriceMode = true
    fireEvent.click(screen.getByRole('tab', { name: /Ekstraksi/i }))
    fireEvent.click(screen.getByRole('button', { name: /Muat ulang antrean/i }))
    await waitFor(() =>
      expect(screen.getByTestId('suggested-split-missing-price-note')).toBeInTheDocument()
    )
    expect(screen.getByTestId('apply-suggested-split-btn')).toBeDisabled()
  })

  it('populates PublicationAndOpsPanel from revision fallback props when queue has zero tasks (detail === null)', async () => {
    const base = makeBaseQueues()
    const postedOps: Array<{ url: string; body: unknown }> = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          return new Response(
            JSON.stringify({
              counts: {
                coverage: 0,
                extraction: 0,
                identity: 0,
                category: 0,
                publication: 0,
                totalOpen: 0,
              },
              tasks: [],
              revisions: base.revisions,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/campaigns/revisions/${REV_2_ID}/complete`) {
          postedOps.push({ url, body: JSON.parse(String(init?.body ?? '{}')) })
          return new Response(
            JSON.stringify({
              revisionId: REV_2_ID,
              coverageState: 'complete',
              version: 5,
              decisionId: 'dec-1',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === '/api/admin/sources') {
          return new Response(
            JSON.stringify({
              sources: [
                {
                  id: '01930000-0000-7000-8000-000000000301',
                  storeCode: 'superindo-jabodetabek-palembang',
                  name: 'Superindo (Jabodetabek-Palembang)',
                  pluginSlug: 'superindo',
                  retailerId: '01930000-0000-7000-8000-000000000001',
                  retailerSlug: 'superindo',
                  retailerName: 'Superindo',
                  regionId: '01930000-0000-7000-8000-000000000101',
                  regionCode: 'jabodetabek-palembang',
                  regionName: 'Jabodetabek-Palembang',
                  runMode: 'manual_only',
                  publicVisibility: 'hidden',
                  certificationState: 'certified',
                  runnable: true,
                  version: 5,
                  latestCertification: null,
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === '/api/admin/sources/01930000-0000-7000-8000-000000000301/visibility') {
          postedOps.push({ url, body: JSON.parse(String(init?.body ?? '{}')) })
          return new Response(
            JSON.stringify({
              storeSourceId: '01930000-0000-7000-8000-000000000301',
              publicVisibility: 'public',
              version: 6,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin(`/admin/review?revisionId=${REV_2_ID}`)

    expect(await screen.findByText(/Tidak ada tugas di antrean ini/i)).toBeInTheDocument()

    // Fallback revision version (4) is mirrored even when detail === null
    const revVerInput = screen.getByLabelText(/Revision expectedVersion/i) as HTMLInputElement
    expect(revVerInput.value).toBe('4')

    fireEvent.click(screen.getByRole('button', { name: /Selesaikan revisi kampanye/i }))
    await waitFor(() =>
      expect(postedOps).toContainEqual({
        url: `/api/admin/campaigns/revisions/${REV_2_ID}/complete`,
        body: { expectedVersion: 4 },
      })
    )

    // Store source visibility toggle uses server-authoritative version (5)
    fireEvent.click(await screen.findByRole('button', { name: /Tampilkan ke publik/i }))
    await waitFor(() =>
      expect(postedOps).toContainEqual({
        url: '/api/admin/sources/01930000-0000-7000-8000-000000000301/visibility',
        body: { publicVisibility: 'public', expectedVersion: 5 },
      })
    )
  })

  it('loads admin sources, certifies source, enables scheduled mode, and pauses back to manual_only with optimistic versions', async () => {
    const base = makeBaseQueues()
    const postedOps: Array<{ url: string; body: Record<string, unknown> }> = []
    let sourceState = {
      id: '01930000-0000-7000-8000-000000000301',
      storeCode: 'superindo-jabodetabek-palembang',
      name: 'Superindo (Jabodetabek-Palembang)',
      pluginSlug: 'superindo',
      retailerId: '01930000-0000-7000-8000-000000000001',
      retailerSlug: 'superindo',
      retailerName: 'Superindo',
      regionId: '01930000-0000-7000-8000-000000000101',
      regionCode: 'jabodetabek-palembang',
      regionName: 'Jabodetabek-Palembang',
      runMode: 'manual_only' as 'manual_only' | 'scheduled' | 'suspended' | 'disabled',
      publicVisibility: 'public' as 'public' | 'hidden',
      certificationState: 'uncertified' as 'uncertified' | 'certified' | 'recertification_required',
      runnable: true,
      version: 3,
      latestCertification: null as null | {
        id: string
        certifiedBy: string
        scope: string
        createdAt: string
      },
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'admin-1', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          return new Response(
            JSON.stringify({
              counts: {
                coverage: 0,
                extraction: 0,
                identity: 0,
                category: 0,
                publication: 0,
                total: 0,
              },
              tasks: [],
              revisions: base.revisions,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === '/api/admin/sources') {
          return new Response(JSON.stringify({ sources: [sourceState] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === `/api/admin/sources/${sourceState.id}/certify`) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            scope: string
            expectedVersion: number
          }
          postedOps.push({ url, body })
          sourceState = {
            ...sourceState,
            certificationState: 'certified',
            version: body.expectedVersion + 1,
            latestCertification: {
              id: 'cert-1',
              certifiedBy: 'admin-1',
              scope: body.scope,
              createdAt: '2026-12-25T06:00:00.000Z',
            },
          }
          return new Response(
            JSON.stringify({
              storeSourceId: sourceState.id,
              certificationState: 'certified',
              version: sourceState.version,
              certification: sourceState.latestCertification,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/sources/${sourceState.id}/run-mode`) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            runMode: 'manual_only' | 'scheduled' | 'suspended' | 'disabled'
            expectedVersion: number
          }
          postedOps.push({ url, body })
          sourceState = {
            ...sourceState,
            runMode: body.runMode,
            version: body.expectedVersion + 1,
          }
          return new Response(
            JSON.stringify({
              storeSourceId: sourceState.id,
              runMode: sourceState.runMode,
              version: sourceState.version,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin(`/admin/review?revisionId=${REV_2_ID}`)

    // Uncertified state shows gentle 1-step certification hint and opens guided modal on click
    expect(
      await screen.findByText(/Memerlukan 1 langkah konfirmasi sertifikasi/i)
    ).toBeInTheDocument()
    const autoBtn = screen.getByRole('button', { name: 'Auto (Terjadwal)' })
    expect(autoBtn).not.toBeDisabled()
    fireEvent.click(autoBtn)

    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Label cakupan sertifikasi/i), {
      target: { value: 'superindo-gate-c4-weekly' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: /Sertifikasi & aktifkan Auto/i }))

    await waitFor(() =>
      expect(postedOps).toContainEqual({
        url: `/api/admin/sources/${sourceState.id}/certify`,
        body: { scope: 'superindo-gate-c4-weekly', expectedVersion: 3 },
      })
    )
    await waitFor(() =>
      expect(postedOps).toContainEqual({
        url: `/api/admin/sources/${sourceState.id}/run-mode`,
        body: { runMode: 'scheduled', expectedVersion: 4 },
      })
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // Pause back to manual_only with bumped expectedVersion (5)
    fireEvent.click(await screen.findByRole('button', { name: 'Jeda ke Manual' }))
    await waitFor(() =>
      expect(postedOps).toContainEqual({
        url: `/api/admin/sources/${sourceState.id}/run-mode`,
        body: { runMode: 'manual_only', expectedVersion: 5 },
      })
    )
    expect(
      await screen.findByText(/Mode operasi sumber diubah ke manual_only \(v6\)/i)
    ).toBeInTheDocument()
  })

  it('clears sibling 409 error when a subsequent source mutation succeeds', async () => {
    const base = makeBaseQueues()
    let failNextRunMode = true
    const sourceState = {
      id: '01930000-0000-7000-8000-000000000301',
      storeCode: 'superindo-jabodetabek-palembang',
      name: 'Superindo (Jabodetabek-Palembang)',
      pluginSlug: 'superindo',
      retailerId: '01930000-0000-7000-8000-000000000001',
      retailerSlug: 'superindo',
      retailerName: 'Superindo',
      regionId: '01930000-0000-7000-8000-000000000101',
      regionCode: 'jabodetabek-palembang',
      regionName: 'Jabodetabek-Palembang',
      runMode: 'manual_only' as const,
      publicVisibility: 'public' as const,
      certificationState: 'certified' as const,
      runnable: true,
      version: 2,
      latestCertification: {
        id: 'cert-1',
        certifiedBy: 'admin-1',
        scope: 'gate-c4',
        createdAt: '2026-12-25T06:00:00.000Z',
      },
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'admin-1', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          return new Response(
            JSON.stringify({
              counts: {
                coverage: 0,
                extraction: 0,
                identity: 0,
                category: 0,
                publication: 0,
                total: 0,
              },
              tasks: [],
              revisions: base.revisions,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === '/api/admin/sources') {
          return new Response(JSON.stringify({ sources: [sourceState] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === `/api/admin/sources/${sourceState.id}/run-mode` && failNextRunMode) {
          failNextRunMode = false
          return new Response(
            JSON.stringify({ error: 'version_conflict', message: 'Stale source version' }),
            { status: 409, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/sources/${sourceState.id}/visibility`) {
          return new Response(
            JSON.stringify({
              storeSourceId: sourceState.id,
              publicVisibility: 'hidden',
              version: 3,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin(`/admin/review?revisionId=${REV_2_ID}`)
    const scheduledBtn = await screen.findByRole('button', { name: 'Auto (Terjadwal)' })
    await waitFor(() => expect(scheduledBtn).not.toBeDisabled())

    fireEvent.click(scheduledBtn)
    expect(await screen.findByRole('alert')).toHaveTextContent('Stale source version')

    fireEvent.click(screen.getByRole('button', { name: /Sembunyikan dari publik/i }))
    expect(
      await screen.findByText(/Visibilitas sumber diubah ke hidden \(v3\)/i)
    ).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('runs Auto-Publish Revisi in chunks, accumulates totals, and surfaces 409 errors clearly', async () => {
    const base = makeBaseQueues()
    let chunkCalls = 0
    let return409 = false

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'admin-1', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith(`/api/admin/review/revisions/${REV_ID}/compact-queue`)) {
          return new Response(
            JSON.stringify({
              revisionId: REV_ID,
              cleanReady: [],
              needsAttentionCount: 2,
              counts: {
                coverage: 0,
                extraction: 1,
                identity: 1,
                category: 0,
                publication: 0,
                totalOpen: 2,
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          return new Response(JSON.stringify(base), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.startsWith('/api/admin/review/tasks/')) {
          const id = url.split('/').pop()!
          return new Response(JSON.stringify(makeTaskDetail(id)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (
          url === `/api/admin/review/revisions/${REV_ID}/auto-publish` &&
          init?.method === 'POST'
        ) {
          if (return409) {
            return new Response(
              JSON.stringify({ error: 'source_hidden', message: 'Store source is hidden' }),
              { status: 409, headers: { 'content-type': 'application/json' } }
            )
          }
          chunkCalls += 1
          if (chunkCalls === 1) {
            return new Response(
              JSON.stringify({
                revisionId: REV_ID,
                publishedCount: 5,
                autoSplitCount: 2,
                validityBackfilledCount: 3,
                heldCount: 1,
                remainingCount: 4,
                batchId: null,
                revisionCompleted: false,
              }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            )
          }
          return new Response(
            JSON.stringify({
              revisionId: REV_ID,
              publishedCount: 4,
              autoSplitCount: 1,
              validityBackfilledCount: 0,
              heldCount: 1,
              remainingCount: 0,
              batchId: BATCH_ID,
              revisionCompleted: true,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin(`/admin/review?revisionId=${REV_ID}`)

    const autoBtn = await screen.findByTestId('auto-publish-revision-button')
    fireEvent.click(autoBtn)

    const summary = await screen.findByTestId('auto-publish-summary')
    await waitFor(() => expect(chunkCalls).toBe(2))
    expect(summary).toHaveTextContent('9') // publishedCount 5 + 4
    expect(summary).toHaveTextContent('3') // autoSplitCount 2 + 1
    expect(summary).toHaveTextContent('2') // heldCount 1 + 1
    expect(summary).toHaveTextContent('Revisi ditandai selesai')

    // Verify 409 error stops cleanly with explicit banner
    return409 = true
    fireEvent.click(autoBtn)
    expect(await screen.findByTestId('auto-publish-error')).toHaveTextContent('409')
  })

  it('continues past a 0-delta first chunk when remainingCount > 0 and stops cleanly when stalled on heldCount', async () => {
    const base = makeBaseQueues()
    let mode: 'multi' | 'stalled' = 'multi'
    let callCount = 0

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'admin-1', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith(`/api/admin/review/revisions/${REV_ID}/compact-queue`)) {
          return new Response(
            JSON.stringify({
              revisionId: REV_ID,
              cleanReady: [],
              needsAttentionCount: 2,
              counts: {
                coverage: 0,
                extraction: 1,
                identity: 1,
                category: 0,
                publication: 0,
                totalOpen: 2,
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          return new Response(JSON.stringify(base), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.startsWith('/api/admin/review/tasks/')) {
          const id = url.split('/').pop()!
          return new Response(JSON.stringify(makeTaskDetail(id)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (
          url === `/api/admin/review/revisions/${REV_ID}/auto-publish` &&
          init?.method === 'POST'
        ) {
          callCount += 1
          if (mode === 'multi') {
            if (callCount === 1) {
              return new Response(
                JSON.stringify({
                  revisionId: REV_ID,
                  publishedCount: 0,
                  autoSplitCount: 0,
                  validityBackfilledCount: 0,
                  heldCount: 0,
                  remainingCount: 50,
                  batchId: null,
                  revisionCompleted: false,
                }),
                { status: 200, headers: { 'content-type': 'application/json' } }
              )
            }
            return new Response(
              JSON.stringify({
                revisionId: REV_ID,
                publishedCount: 150,
                autoSplitCount: 0,
                validityBackfilledCount: 0,
                heldCount: 0,
                remainingCount: 0,
                batchId: BATCH_ID,
                revisionCompleted: true,
              }),
              { status: 200, headers: { 'content-type': 'application/json' } }
            )
          }
          // Stalled case: heldCount=1 does not count as progress
          return new Response(
            JSON.stringify({
              revisionId: REV_ID,
              publishedCount: 0,
              autoSplitCount: 0,
              validityBackfilledCount: 0,
              heldCount: 1,
              remainingCount: 1,
              batchId: null,
              revisionCompleted: false,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin(`/admin/review?revisionId=${REV_ID}`)

    const autoBtn = await screen.findByTestId('auto-publish-revision-button')
    fireEvent.click(autoBtn)
    await waitFor(() => expect(callCount).toBe(2))
    expect(await screen.findByTestId('auto-publish-summary')).toHaveTextContent('150')

    // Now simulate unresolvable stalled task (remainingCount: 1, heldCount: 1 repeated)
    mode = 'stalled'
    callCount = 0
    fireEvent.click(autoBtn)
    await waitFor(() => expect(callCount).toBe(2))
    expect(await screen.findByTestId('auto-publish-summary')).toHaveTextContent(
      'sisa tugas tidak berkurang'
    )
  })

  it('supports Tayang & Laporan tab: search, PWP badge, edit offer (+409), hide confirm, and resolve/dismiss reports', async () => {
    const OFFER_1 = '01930000-0000-7000-8000-000000003001'
    const REPORT_1 = '01930000-0000-7000-8000-000000004001'
    const captured: { method: string; url: string; body: unknown }[] = []
    let patchReturns409 = false

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = (init?.method ?? 'GET').toUpperCase()
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'admin-1', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          return new Response(JSON.stringify(makeBaseQueues()), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.startsWith('/api/admin/review/tasks/')) {
          const id = url.split('/').pop()!
          return new Response(JSON.stringify(makeTaskDetail(id)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.startsWith('/api/admin/offers/live')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  offerId: OFFER_1,
                  offerVersionId: '01930000-0000-7000-8000-000000003101',
                  publishedByBatchId: BATCH_ID,
                  campaignId: '01930000-0000-7000-8000-000000000401',
                  campaignRevisionId: REV_ID,
                  campaignTitle: 'Katalog Mingguan Superindo',
                  storeSourceId: '01930000-0000-7000-8000-000000000301',
                  storeName: 'Superindo',
                  retailerName: 'Superindo',
                  productId: PROD_EXISTING_ID,
                  productName: 'Minyak Goreng Pouch',
                  productBrand: 'Sania',
                  productSizeLabel: '2 L',
                  productCategorySlug: 'minyak-goreng',
                  validFrom: '2026-12-10',
                  validUntilInclusive: '2026-12-16',
                  memberRequired: false,
                  pwpMinSpendIdr: 120000,
                  promoLabels: ['Tebus Murah'],
                  paymentOrChannelCondition: null,
                  regionalNote: null,
                  referenceBasis: 'printed_original',
                  referenceAmount: 42900,
                  prices: [{ basis: 'shelf', amount: 34900, perUnitBasis: '/100g' }],
                  openReportCount: 2,
                  version: 1,
                  decidedAt: '2026-12-12T00:00:00.000Z',
                  withdrawnAt: null,
                },
              ],
              total: 1,
              page: 1,
              limit: 20,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/offers/${OFFER_1}` && method === 'PATCH') {
          const body = JSON.parse(String(init?.body ?? '{}'))
          captured.push({ method, url, body })
          if (patchReturns409) {
            return new Response(JSON.stringify({ error: 'source_hidden', message: 'Conflict' }), {
              status: 409,
              headers: { 'content-type': 'application/json' },
            })
          }
          return new Response(
            JSON.stringify({
              offerId: OFFER_1,
              previousOfferVersionId: '01930000-0000-7000-8000-000000003101',
              offerVersionId: '01930000-0000-7000-8000-000000003102',
              offerSeq: 2,
              batchId: BATCH_ID,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/offers/${OFFER_1}/hide` && method === 'POST') {
          captured.push({ method, url, body: JSON.parse(String(init?.body ?? '{}')) })
          return new Response(
            JSON.stringify({ offerId: OFFER_1, batchId: BATCH_ID, withdrawn: true }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/reports/${REPORT_1}/resolve` && method === 'POST') {
          captured.push({ method, url, body: JSON.parse(String(init?.body ?? '{}')) })
          return new Response(
            JSON.stringify({
              id: REPORT_1,
              offerId: OFFER_1,
              status: 'resolved',
              resolvedBy: 'admin-1',
              resolvedAt: '2026-12-12T04:00:00.000Z',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/reports')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  id: REPORT_1,
                  offerId: OFFER_1,
                  offerVersionId: '01930000-0000-7000-8000-000000003101',
                  reason: 'wrong_price',
                  notes: 'Harga di toko Rp 36.900',
                  reporterUserId: null,
                  status: 'open',
                  resolvedBy: null,
                  resolvedAt: null,
                  createdAt: '2026-12-12T03:00:00.000Z',
                  productName: 'Minyak Goreng Pouch',
                  productBrand: 'Sania',
                  storeName: 'Superindo',
                  campaignTitle: 'Katalog Mingguan Superindo',
                },
              ],
              total: 1,
              page: 1,
              limit: 20,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin()

    fireEvent.click(await screen.findByTestId('admin-mode-tab-live'))
    expect(await screen.findByTestId(`live-offer-row-${OFFER_1}`)).toBeInTheDocument()
    expect(screen.getByTestId(`live-offer-pwp-${OFFER_1}`)).toHaveTextContent(
      'Tebus Murah (PWP) · Min belanja Rp 120.000'
    )
    expect(screen.getByTestId(`admin-report-row-${REPORT_1}`)).toHaveTextContent('Harga salah')

    // Edit offer -> 409 error shown inside modal
    fireEvent.click(screen.getByTestId(`live-offer-edit-${OFFER_1}`))
    patchReturns409 = true
    fireEvent.click(await screen.findByTestId('live-offer-edit-save'))
    expect(await screen.findByTestId('live-offer-edit-error')).toHaveTextContent('409')

    // Edit offer -> success
    patchReturns409 = false
    fireEvent.change(screen.getByLabelText(/Harga umum \(IDR\)/i), {
      target: { value: '36900' },
    })
    fireEvent.click(screen.getByTestId('live-offer-edit-save'))
    expect(await screen.findByTestId('live-offers-notice')).toHaveTextContent('diperbarui')
    expect(captured).toContainEqual({
      method: 'PATCH',
      url: `/api/admin/offers/${OFFER_1}`,
      body: expect.objectContaining({
        prices: [{ basis: 'shelf', amountIdr: 36900, perUnitBasis: '/100g' }],
      }),
    })

    // Hide offer confirmation flow
    fireEvent.click(screen.getByTestId(`live-offer-hide-${OFFER_1}`))
    expect(await screen.findByTestId('live-offer-hide-dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('live-offer-hide-confirm'))
    await waitFor(() =>
      expect(captured).toContainEqual({
        method: 'POST',
        url: `/api/admin/offers/${OFFER_1}/hide`,
        body: {},
      })
    )

    // Resolve report
    fireEvent.click(screen.getByTestId(`report-resolve-${REPORT_1}`))
    await waitFor(() =>
      expect(captured).toContainEqual({
        method: 'POST',
        url: `/api/admin/reports/${REPORT_1}/resolve`,
        body: { status: 'resolved' },
      })
    )
  })

  it('supports Disembunyikan toggle and 1-click restore with error & success feedback (#989)', async () => {
    const LIVE_OFFER = '01930000-0000-7000-8000-000000009501'
    const HIDDEN_OFFER = '01930000-0000-7000-8000-000000009502'
    const captured: Array<{ method: string; url: string; body?: unknown }> = []
    let restoreReturns409 = true

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString()
        const method = (init?.method ?? 'GET').toUpperCase()

        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'admin-1', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          return new Response(JSON.stringify(makeBaseQueues()), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.startsWith('/api/admin/review/tasks/')) {
          const id = url.split('/').pop()!
          return new Response(JSON.stringify(makeTaskDetail(id)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.startsWith('/api/admin/offers/live')) {
          captured.push({ method, url })
          const isHidden = url.includes('status=hidden')
          return new Response(
            JSON.stringify({
              items: isHidden
                ? [
                    {
                      offerId: HIDDEN_OFFER,
                      offerVersionId: '01930000-0000-7000-8000-000000003201',
                      publishedByBatchId: BATCH_ID,
                      campaignId: '01930000-0000-7000-8000-000000000401',
                      campaignRevisionId: REV_ID,
                      campaignTitle: 'Katalog Mingguan Superindo',
                      storeSourceId: '01930000-0000-7000-8000-000000000301',
                      storeName: 'Superindo',
                      retailerName: 'Superindo',
                      productId: PROD_EXISTING_ID,
                      productName: 'Kecap Manis',
                      productBrand: 'Bango',
                      productSizeLabel: '520 ml',
                      productCategorySlug: 'bumbu',
                      validFrom: '2026-12-10',
                      validUntilInclusive: '2026-12-16',
                      memberRequired: false,
                      pwpMinSpendIdr: null,
                      promoLabels: [],
                      paymentOrChannelCondition: null,
                      regionalNote: null,
                      referenceBasis: null,
                      referenceAmount: null,
                      prices: [{ basis: 'shelf', amount: 22900, perUnitBasis: null }],
                      openReportCount: 0,
                      version: 1,
                      decidedAt: '2026-12-12T00:00:00.000Z',
                      withdrawnAt: '2026-12-13T05:30:00.000Z',
                    },
                  ]
                : [
                    {
                      offerId: LIVE_OFFER,
                      offerVersionId: '01930000-0000-7000-8000-000000003101',
                      publishedByBatchId: BATCH_ID,
                      campaignId: '01930000-0000-7000-8000-000000000401',
                      campaignRevisionId: REV_ID,
                      campaignTitle: 'Katalog Mingguan Superindo',
                      storeSourceId: '01930000-0000-7000-8000-000000000301',
                      storeName: 'Superindo',
                      retailerName: 'Superindo',
                      productId: PROD_EXISTING_ID,
                      productName: 'Minyak Goreng Pouch',
                      productBrand: 'Sania',
                      productSizeLabel: '2 L',
                      productCategorySlug: 'minyak-goreng',
                      validFrom: '2026-12-10',
                      validUntilInclusive: '2026-12-16',
                      memberRequired: false,
                      pwpMinSpendIdr: null,
                      promoLabels: [],
                      paymentOrChannelCondition: null,
                      regionalNote: null,
                      referenceBasis: null,
                      referenceAmount: null,
                      prices: [{ basis: 'shelf', amount: 34900, perUnitBasis: null }],
                      openReportCount: 0,
                      version: 1,
                      decidedAt: '2026-12-12T00:00:00.000Z',
                      withdrawnAt: null,
                    },
                  ],
              total: 1,
              page: 1,
              limit: 20,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/offers/${HIDDEN_OFFER}/restore` && method === 'POST') {
          captured.push({ method, url, body: JSON.parse(String(init?.body ?? '{}')) })
          if (restoreReturns409) {
            return new Response(JSON.stringify({ error: 'conflict', message: 'Already live' }), {
              status: 409,
              headers: { 'content-type': 'application/json' },
            })
          }
          return new Response(
            JSON.stringify({
              offerId: HIDDEN_OFFER,
              offerVersionId: '01930000-0000-7000-8000-000000003201',
              batchId: BATCH_ID,
              restored: true,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/reports')) {
          return new Response(JSON.stringify({ items: [], total: 0, page: 1, limit: 20 }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin()

    fireEvent.click(await screen.findByTestId('admin-mode-tab-live'))
    expect(await screen.findByTestId(`live-offer-row-${LIVE_OFFER}`)).toBeInTheDocument()

    // Switch to Disembunyikan tab
    fireEvent.click(screen.getByTestId('live-offers-status-hidden'))
    expect(await screen.findByTestId(`live-offer-row-${HIDDEN_OFFER}`)).toBeInTheDocument()
    expect(screen.getByTestId(`hidden-offer-withdrawn-at-${HIDDEN_OFFER}`)).toBeInTheDocument()
    expect(captured.some((c) => c.url.includes('status=hidden'))).toBe(true)

    const restoreBtn = screen.getByTestId(`restore-offer-btn-${HIDDEN_OFFER}`)
    expect(restoreBtn).toHaveTextContent('Tampilkan kembali')

    // Error handling (409)
    restoreReturns409 = true
    fireEvent.click(restoreBtn)
    expect(await screen.findByTestId('live-offers-restore-error')).toHaveTextContent('409')

    // Success flow
    restoreReturns409 = false
    fireEvent.click(restoreBtn)
    expect(await screen.findByTestId('live-offers-notice')).toHaveTextContent(
      'Promo berhasil ditampilkan kembali.'
    )
    expect(captured).toContainEqual({
      method: 'POST',
      url: `/api/admin/offers/${HIDDEN_OFFER}/restore`,
      body: {},
    })
  })

  it('supports Ditahan tab filters, Edit & Terbitkan (409 + success), Pisah & Terbitkan, and Peta Brosur clickable map (#964)', async () => {
    const HELD_TILE_1 = '01930000-0000-7000-8000-000000009701'
    const HELD_TILE_2 = '01930000-0000-7000-8000-000000009702'
    const PUB_TILE_1 = '01930000-0000-7000-8000-000000009703'
    const LIVE_OFFER_1 = '01930000-0000-7000-8000-000000009801'
    const IMG_CAND_HELD = '01930000-0000-7000-8000-000000009901'
    const captured: Array<{ method: string; url: string; body?: unknown }> = []
    let rescueReturns409 = true

    const heldTile1 = {
      sourceTileId: HELD_TILE_1,
      campaignRevisionId: REV_ID,
      pageId: '01930000-0000-7000-8000-000000009001',
      pageNo: 1,
      tileNo: 3,
      disposition: 'quarantined',
      reasonCode: 'harga_mulai_unresolved_variant',
      validatorWarnings: [],
      evidenceBbox: [0.1, 0.1, 0.4, 0.4] as [number, number, number, number],
      pagePublicUrl: PAGE_SVG,
      pageSourceUrl: 'https://www.superindo.co.id/promosi',
      rawName: 'INDOMIE GORENG SPECIAL',
      canonicalName: 'Mi Goreng Special',
      canonicalBrand: 'Indomie',
      canonicalSizeLabel: '52 pcs',
      canonicalPackLabel: 'Pack',
      canonicalVariant: 'Original',
      sizeValue: 52,
      sizeUnit: 'pcs',
      packCount: 1,
      form: null,
      shelfPriceIdr: 3500,
      memberPriceIdr: 3200,
      originalPriceIdr: null,
      pwpMinSpendIdr: 50000,
      memberRequired: false,
      promoLabels: ['Hemat'],
      paymentOrChannelCondition: null,
      regionalNote: null,
      validFrom: null,
      validUntilInclusive: null,
      campaignValidFrom: '2026-12-10',
      campaignValidUntilInclusive: '2026-12-16',
      isMultiSizeBundle: false,
      suggestedSplitSkus: [],
      categorySuggestion: {
        suggestedSlug: 'mi-instan',
        confidence: 0.91,
        lowConfidence: false,
        status: 'pending',
      },
      topImageCandidate: {
        id: IMG_CAND_HELD,
        sha256Hex: 'e'.repeat(64),
        url: PAGE_SVG,
        source: 'open_food_facts',
        sourceUrl: 'https://world.openfoodfacts.org/product/indomie',
        attribution: 'Open Food Facts',
        brandMatchStatus: 'matched',
        imageKind: 'exact_packshot',
        status: 'pending',
      },
      reviewTaskId: null,
    }

    const heldTile2 = {
      ...heldTile1,
      sourceTileId: HELD_TILE_2,
      tileNo: 4,
      reasonCode: 'multi_variant_quarantine',
      evidenceBbox: [0.5, 0.1, 0.9, 0.4] as [number, number, number, number],
      rawName: 'MAMYPOKO PANTS L52 / XL46',
      canonicalName: 'Pants Boy & Girl',
      canonicalBrand: 'MamyPoko',
      canonicalSizeLabel: null,
      canonicalPackLabel: 'pcs',
      shelfPriceIdr: 129900,
      memberPriceIdr: null,
      pwpMinSpendIdr: null,
      isMultiSizeBundle: true,
      suggestedSplitSkus: [
        {
          brand: 'MamyPoko',
          name: 'Pants Boy & Girl',
          variant: 'L',
          sizeValue: 52,
          sizeUnit: 'pcs' as const,
          packCount: 1,
          packLabel: 'Bag' as const,
          form: 'Celana',
          shelfPriceIdr: 129900,
          memberPriceIdr: null,
        },
        {
          brand: 'MamyPoko',
          name: 'Pants Boy & Girl',
          variant: 'XL',
          sizeValue: 46,
          sizeUnit: 'pcs' as const,
          packCount: 1,
          packLabel: 'Bag' as const,
          form: 'Celana',
          shelfPriceIdr: 134900,
          memberPriceIdr: null,
        },
      ],
      topImageCandidate: null,
    }

    const queues = makeBaseQueues()
    queues.revisions[0] = { ...queues.revisions[0], coverageState: 'complete', openTaskCount: 0 }
    queues.tasks = []
    queues.counts = {
      coverage: 0,
      extraction: 0,
      identity: 0,
      category: 0,
      publication: 0,
      totalOpen: 0,
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined
        captured.push({ method, url, body: parsedBody })

        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-1', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          return new Response(JSON.stringify(queues), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.includes(`/compact-queue`)) {
          return new Response(
            JSON.stringify({
              revisionId: REV_ID,
              cleanReady: [],
              needsAttentionCount: 0,
              counts: queues.counts,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith(`/api/admin/revisions/${REV_ID}/held-tiles`)) {
          const parsedUrl = new URL(url, 'http://localhost')
          const reason = parsedUrl.searchParams.get('reason')
          const q = (parsedUrl.searchParams.get('q') ?? '').toLowerCase()
          const all = [heldTile1, heldTile2]
          const filtered = all.filter((item) => {
            if (reason && item.reasonCode !== reason) return false
            if (
              q &&
              !`${item.canonicalName ?? ''} ${item.rawName ?? ''} ${item.canonicalBrand ?? ''}`
                .toLowerCase()
                .includes(q)
            ) {
              return false
            }
            return true
          })
          return new Response(
            JSON.stringify({
              total: filtered.length,
              reasonCounts: {
                harga_mulai_unresolved_variant: 1,
                multi_variant_quarantine: 1,
              },
              items: filtered,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/revisions/${REV_ID}/pages`) {
          return new Response(
            JSON.stringify({
              revisionId: REV_ID,
              campaignTitle: 'Katalog Mingguan Superindo',
              coverageState: 'complete',
              pages: [
                {
                  pageId: '01930000-0000-7000-8000-000000009001',
                  pageNo: 1,
                  publicUrl: PAGE_SVG,
                  sourceUrl: 'https://www.superindo.co.id/promosi',
                  attribution: 'Superindo',
                  tileCount: 3,
                  publishedCount: 1,
                  heldCount: 2,
                  pendingCount: 0,
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/revisions/${REV_ID}/pages/1/tiles`) {
          return new Response(
            JSON.stringify({
              revisionId: REV_ID,
              page: {
                pageId: '01930000-0000-7000-8000-000000009001',
                pageNo: 1,
                publicUrl: PAGE_SVG,
                sourceUrl: 'https://www.superindo.co.id/promosi',
                attribution: 'Superindo',
              },
              tiles: [
                {
                  sourceTileId: PUB_TILE_1,
                  tileNo: 1,
                  evidenceBbox: [0.05, 0.5, 0.45, 0.9],
                  status: 'published',
                  reasonCode: null,
                  validatorWarnings: [],
                  rawName: 'SANIA 2L',
                  canonicalName: 'Minyak Goreng Pouch',
                  liveOffers: [
                    {
                      offerId: LIVE_OFFER_1,
                      offerVersionId: 'ov-1',
                      publishedByBatchId: BATCH_ID,
                      campaignId: 'c-1',
                      campaignRevisionId: REV_ID,
                      campaignTitle: 'Katalog Mingguan Superindo',
                      storeSourceId: 's-1',
                      storeName: 'Superindo',
                      retailerName: 'Superindo',
                      productId: PROD_EXISTING_ID,
                      productName: 'Minyak Goreng Pouch',
                      productBrand: 'Sania',
                      productSizeLabel: '2 L',
                      productCategorySlug: 'minyak-goreng',
                      validFrom: '2026-12-10',
                      validUntilInclusive: '2026-12-16',
                      memberRequired: false,
                      pwpMinSpendIdr: null,
                      promoLabels: [],
                      paymentOrChannelCondition: null,
                      regionalNote: null,
                      referenceBasis: null,
                      referenceAmount: null,
                      prices: [{ basis: 'shelf', amount: 34900, perUnitBasis: null }],
                      openReportCount: 0,
                      version: 1,
                      decidedAt: '2026-12-12T00:00:00.000Z',
                      withdrawnAt: null,
                    },
                  ],
                  heldDetail: null,
                },
                {
                  sourceTileId: HELD_TILE_1,
                  tileNo: 3,
                  evidenceBbox: heldTile1.evidenceBbox,
                  status: 'held',
                  reasonCode: heldTile1.reasonCode,
                  validatorWarnings: [],
                  rawName: heldTile1.rawName,
                  canonicalName: heldTile1.canonicalName,
                  liveOffers: [],
                  heldDetail: heldTile1,
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/tiles/${HELD_TILE_1}/rescue-publish` && method === 'POST') {
          if (rescueReturns409) {
            return new Response(
              JSON.stringify({ error: 'conflict', message: 'Revision conflict' }),
              { status: 409, headers: { 'content-type': 'application/json' } }
            )
          }
          return new Response(
            JSON.stringify({
              offerId: 'off-r1',
              offerVersionId: 'ov-r1',
              productId: 'prod-r1',
              batchId: 'batch-r1',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/tiles/${HELD_TILE_2}/rescue-split-publish` && method === 'POST') {
          return new Response(
            JSON.stringify({
              batchId: 'batch-s1',
              published: [
                { offerId: 'off-s1', offerVersionId: 'ov-s1', productId: 'prod-s1' },
                { offerId: 'off-s2', offerVersionId: 'ov-s2', productId: 'prod-s2' },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin(`/admin/review?revisionId=${REV_ID}`)

    // Held count badge visible on top-level Ditahan tab
    expect(await screen.findByTestId('held-tab-count')).toHaveTextContent('2')

    // Switch to Ditahan tab
    fireEvent.click(screen.getByTestId('admin-mode-tab-held'))
    const heldRow1 = await screen.findByTestId(`held-tile-row-${HELD_TILE_1}`)
    const heldRow2 = screen.getByTestId(`held-tile-row-${HELD_TILE_2}`)
    expect(heldRow1).toBeInTheDocument()
    expect(heldRow2).toBeInTheDocument()
    // Canonical pcs size/pack labels render as Indonesian barang in the row descriptor.
    expect(within(heldRow1).getByText('Indomie · 52 barang · Pack · Original')).toBeInTheDocument()
    expect(heldRow1).not.toHaveTextContent('52 pcs')
    expect(within(heldRow2).getByText('MamyPoko · barang · Original')).toBeInTheDocument()
    expect(heldRow2).not.toHaveTextContent('pcs')

    // Filter by reason chip
    fireEvent.click(screen.getByTestId('held-reason-chip-harga_mulai_unresolved_variant'))
    expect(await screen.findByTestId(`held-tile-row-${HELD_TILE_1}`)).toBeInTheDocument()
    expect(screen.queryByTestId(`held-tile-row-${HELD_TILE_2}`)).not.toBeInTheDocument()

    // Search filter reset -> all
    fireEvent.click(screen.getByTestId('held-reason-chip-all'))
    expect(await screen.findByTestId(`held-tile-row-${HELD_TILE_2}`)).toBeInTheDocument()

    // Edit & Terbitkan modal -> 409 banner -> success
    fireEvent.click(screen.getByTestId(`held-edit-btn-${HELD_TILE_1}`))
    expect(await screen.findByTestId('rescue-edit-form')).toBeInTheDocument()
    expect(screen.getByTestId('rescue-edit-valid-from')).toHaveValue('2026-12-10')
    expect(screen.getByTestId('rescue-edit-valid-until')).toHaveValue('2026-12-16')
    expect(screen.getByTestId('rescue-edit-use-image')).toBeChecked()
    expect(screen.getByLabelText('Label ukuran')).toHaveValue('52 pcs')
    expect(screen.getByLabelText('Kemasan (Pouch/Box/Sak)')).toHaveValue('Pack')

    fireEvent.click(screen.getByTestId('rescue-edit-submit'))
    expect(await screen.findByTestId('rescue-edit-error')).toHaveTextContent('409')

    rescueReturns409 = false
    const rescueSizeInput = screen.getByLabelText('Label ukuran')
    const rescuePackInput = screen.getByLabelText('Kemasan (Pouch/Box/Sak)')
    typeInto(rescueSizeInput, '10 pcs')
    typeInto(rescueSizeInput, '10 barang')
    typeInto(rescueSizeInput, '10 pcs')
    typeInto(rescuePackInput, 'barang')
    typeInto(rescuePackInput, 'pcs')
    fireEvent.change(screen.getByTestId('rescue-edit-shelf-price'), { target: { value: '3600' } })
    fireEvent.change(screen.getByTestId('rescue-edit-shelf-per-unit'), {
      target: { value: '/100g' },
    })
    fireEvent.click(screen.getByTestId('rescue-edit-submit'))
    expect(await screen.findByTestId('held-tiles-notice')).toHaveTextContent('berhasil diterbitkan')
    expect(captured).toContainEqual({
      method: 'POST',
      url: `/api/admin/tiles/${HELD_TILE_1}/rescue-publish`,
      body: expect.objectContaining({
        product: expect.objectContaining({
          name: 'Mi Goreng Special',
          brand: 'Indomie',
          categorySlug: 'mi-instan',
          sizeLabel: '10 pcs',
          packLabel: 'pcs',
        }),
        selectedImageCandidateId: IMG_CAND_HELD,
        prices: [
          { basis: 'shelf', amountIdr: 3600, perUnitBasis: '/100g' },
          { basis: 'member', amountIdr: 3200 },
        ],
        validFrom: '2026-12-10',
        validUntilInclusive: '2026-12-16',
        pwpMinSpendIdr: 50000,
      }),
    })

    // Pisah & Terbitkan modal pre-populated from suggestedSplitSkus
    fireEvent.click(screen.getByTestId(`held-split-btn-${HELD_TILE_2}`))
    expect(await screen.findByTestId('rescue-split-form')).toBeInTheDocument()
    const splitLine0 = screen.getByTestId('rescue-split-line-0')
    const splitLine1 = screen.getByTestId('rescue-split-line-1')
    expect(splitLine0).toBeInTheDocument()
    expect(splitLine1).toBeInTheDocument()
    const rescueSplitPackInput = within(splitLine0).getByLabelText('Kemasan (Pouch/Box/Sak) #1')
    expect(rescueSplitPackInput).toHaveValue('Bag')
    typeInto(rescueSplitPackInput, 'barang')
    typeInto(rescueSplitPackInput, 'pcs')
    fireEvent.click(screen.getByTestId('rescue-split-submit'))
    expect(await screen.findByTestId('held-tiles-notice')).toHaveTextContent('2 varian')
    expect(captured).toContainEqual({
      method: 'POST',
      url: `/api/admin/tiles/${HELD_TILE_2}/rescue-split-publish`,
      body: {
        lines: [
          expect.objectContaining({
            name: 'Pants Boy & Girl',
            variant: 'L',
            sizeValue: 52,
            sizeUnit: 'pcs',
            sizeLabel: '52 pcs',
            packLabel: 'pcs',
            prices: [{ basis: 'shelf', amountIdr: 129900 }],
          }),
          expect.objectContaining({
            name: 'Pants Boy & Girl',
            variant: 'XL',
            sizeValue: 46,
            sizeUnit: 'pcs',
            sizeLabel: '46 pcs',
            packLabel: 'Bag',
            prices: [{ basis: 'shelf', amountIdr: 134900 }],
          }),
        ],
      },
    })

    // Switch to Peta Brosur tab
    fireEvent.click(screen.getByTestId('admin-mode-tab-map'))
    expect(await screen.findByTestId('admin-brochure-map-panel')).toBeInTheDocument()
    expect(await screen.findByTestId('map-page-pill-1')).toHaveTextContent('Hal 1 · 2 ditahan')

    // Click published tile hotspot -> inspector shows live offer + Edit/Hide
    fireEvent.click(await screen.findByTestId(`map-tile-hotspot-${PUB_TILE_1}`))
    expect(await screen.findByTestId('admin-map-inspector-status')).toHaveTextContent('Tayang')
    expect(screen.getByTestId(`map-live-offer-${LIVE_OFFER_1}`)).toBeInTheDocument()
    expect(screen.getByTestId(`map-offer-edit-${LIVE_OFFER_1}`)).toBeInTheDocument()
    expect(screen.getByTestId(`map-offer-hide-${LIVE_OFFER_1}`)).toBeInTheDocument()

    // Click held tile hotspot -> inspector shows rescue/split buttons
    fireEvent.click(screen.getByTestId(`map-tile-hotspot-${HELD_TILE_1}`))
    expect(await screen.findByTestId('admin-map-inspector-status')).toHaveTextContent('Ditahan')
    expect(screen.getByTestId('map-held-edit-btn')).toBeInTheDocument()
    expect(screen.getByTestId('map-held-split-btn')).toBeInTheDocument()

    // Toggle Kotak ubin OFF hides overlay hotspots
    fireEvent.click(screen.getByTestId('map-toggle-boxes'))
    expect(screen.queryByTestId(`map-tile-hotspot-${PUB_TILE_1}`)).not.toBeInTheDocument()
  })

  it('defaults topImageCandidate unchecked and warns when brandMatchStatus is mismatch (#964)', async () => {
    const HELD_MISMATCH_ID = '01930000-0000-7000-8000-000000009799'
    const queues = makeBaseQueues()
    queues.revisions[0] = { ...queues.revisions[0], coverageState: 'complete', openTaskCount: 0 }
    queues.tasks = []
    queues.counts = {
      coverage: 0,
      extraction: 0,
      identity: 0,
      category: 0,
      publication: 0,
      totalOpen: 0,
    }

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-1', email: 'admin@rumaq.test', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith('/api/admin/review/queues')) {
          return new Response(JSON.stringify(queues), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url.includes('/compact-queue')) {
          return new Response(
            JSON.stringify({
              revisionId: REV_ID,
              cleanReady: [],
              needsAttentionCount: 0,
              counts: queues.counts,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/revisions/${REV_ID}/pages`) {
          return new Response(
            JSON.stringify({
              revisionId: REV_ID,
              campaignTitle: 'Katalog Mingguan Superindo',
              coverageState: 'complete',
              pages: [],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.startsWith(`/api/admin/revisions/${REV_ID}/held-tiles`)) {
          return new Response(
            JSON.stringify({
              total: 1,
              reasonCounts: { extraction_warning: 1 },
              items: [
                {
                  sourceTileId: HELD_MISMATCH_ID,
                  campaignRevisionId: REV_ID,
                  pageId: '01930000-0000-7000-8000-000000009001',
                  pageNo: 1,
                  tileNo: 7,
                  disposition: 'quarantined',
                  reasonCode: 'extraction_warning',
                  validatorWarnings: [],
                  evidenceBbox: [0.1, 0.1, 0.4, 0.4],
                  pagePublicUrl: PAGE_SVG,
                  pageSourceUrl: null,
                  rawName: 'KOPI SUSU',
                  canonicalName: 'Kopi Susu',
                  canonicalBrand: 'Kapal Api',
                  canonicalSizeLabel: '250 ml',
                  canonicalPackLabel: null,
                  canonicalVariant: null,
                  sizeValue: 250,
                  sizeUnit: 'ml',
                  packCount: 1,
                  form: null,
                  shelfPriceIdr: 8500,
                  memberPriceIdr: null,
                  originalPriceIdr: null,
                  pwpMinSpendIdr: null,
                  memberRequired: false,
                  promoLabels: [],
                  paymentOrChannelCondition: null,
                  regionalNote: null,
                  validFrom: '2026-12-10',
                  validUntilInclusive: '2026-12-16',
                  campaignValidFrom: '2026-12-10',
                  campaignValidUntilInclusive: '2026-12-16',
                  isMultiSizeBundle: false,
                  suggestedSplitSkus: [],
                  categorySuggestion: null,
                  topImageCandidate: {
                    id: '01930000-0000-7000-8000-000000009991',
                    sha256Hex: 'a'.repeat(64),
                    url: PAGE_SVG,
                    source: 'gemini_search_grounding',
                    sourceUrl: 'https://example.com/other.jpg',
                    attribution: 'Other',
                    brandMatchStatus: 'mismatch',
                    imageKind: 'illustrative_placeholder',
                    status: 'pending',
                  },
                  reviewTaskId: null,
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderLiveAdmin(`/admin/review?revisionId=${REV_ID}`)
    fireEvent.click(await screen.findByTestId('admin-mode-tab-held'))
    fireEvent.click(await screen.findByTestId(`held-edit-btn-${HELD_MISMATCH_ID}`))
    expect(await screen.findByTestId('rescue-edit-form')).toBeInTheDocument()
    expect(screen.getByTestId('rescue-edit-use-image')).not.toBeChecked()
    expect(screen.getByTestId('rescue-edit-image-brand-warning')).toHaveTextContent(
      'Merek tidak cocok'
    )
  })
})
