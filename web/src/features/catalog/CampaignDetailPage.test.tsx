import { StrictMode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import {
  OFFER_SANIA,
  getCatalogFixture,
  type PublicCampaignDetailDto,
  type PublicOfferDto,
} from '../../fixtures/catalog-fixtures'
import { makeOffer } from '../../fixtures/catalog-fixture-data'
import { createI18nInstance } from '../../i18n'
import {
  createWebQueryClient,
  publicCampaignPageOffersQueryKey,
  publicCampaignQueryKey,
  publicMetaQueryKey,
} from '../../lib/public-queries'
import { createAppRouter } from '../../router'

async function renderCampaignRoute(
  url: string,
  opts: {
    seedQueryClient?: (qc: ReturnType<typeof createWebQueryClient>) => void
    strict?: boolean
  } = {}
) {
  window.history.replaceState(null, '', url)
  const queryClient = createWebQueryClient()
  opts.seedQueryClient?.(queryClient)
  const i18n = createI18nInstance('id')
  const history = createMemoryHistory({ initialEntries: [url] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const replaceSpy = vi.spyOn(history, 'replace')
  const app = (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id" initialRegionId={null}>
          <RouterProvider router={router} />
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  return {
    queryClient,
    router,
    history,
    replaceSpy,
    ...render(opts.strict ? <StrictMode>{app}</StrictMode> : app),
  }
}

function buildPagedCampaign(pageCount: number) {
  const base = getCatalogFixture('one')
  const campaignId = base.campaignDetail.campaign.campaignId
  const pages: PublicCampaignDetailDto['pages'] = Array.from({ length: pageCount }, (_, idx) => {
    const pageNo = idx + 1
    return {
      ...base.campaignDetail.pages[0],
      pageId: `01930000-0000-7000-8000-0000000091${String(pageNo).padStart(2, '0')}`,
      pageNo,
      sha256Hex: String(pageNo).padStart(64, '0'),
    }
  })
  const offers: PublicOfferDto[] = pages.map((page) => {
    const productId = `01930000-0000-7000-8000-0000000021${String(page.pageNo).padStart(2, '0')}`
    return makeOffer({
      offerId: `01930000-0000-7000-8000-0000000011${String(page.pageNo).padStart(2, '0')}`,
      productId,
      product: {
        ...OFFER_SANIA.product,
        id: productId,
        name: `Produk Halaman ${page.pageNo}`,
      },
      evidence: [
        { ...OFFER_SANIA.evidence[0], sha256Hex: page.sha256Hex, bbox: [0.1, 0.2, 0.5, 0.6] },
      ],
    })
  })
  const detail: PublicCampaignDetailDto = {
    ...base.campaignDetail,
    campaign: { ...base.campaignDetail.campaign, pageCount, verifiedOfferCount: pageCount },
    pages,
    offers,
  }
  const pageOffersPayload = (
    pageNo: number,
    pageOffers: PublicOfferDto[] = [offers[pageNo - 1]]
  ) => ({
    campaignId,
    campaignRevisionId: detail.campaign.campaignRevisionId,
    pageId: pages[pageNo - 1].pageId,
    pageNo,
    offers: pageOffers,
    meta: detail.meta,
  })
  const seedCampaign = (
    qc: ReturnType<typeof createWebQueryClient>,
    detailOverride: PublicCampaignDetailDto = detail
  ) => {
    qc.setQueryData(publicMetaQueryKey(), base.meta)
    qc.setQueryData(publicCampaignQueryKey(campaignId), detailOverride)
    pages.forEach((page) => {
      qc.setQueryData(
        publicCampaignPageOffersQueryKey(campaignId, page.pageNo),
        pageOffersPayload(page.pageNo)
      )
    })
  }
  return { base, campaignId, pages, offers, detail, pageOffersPayload, seedCampaign }
}

describe('CampaignDetailPage page URL canonicalization (#1131)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('canonicalizes an out-of-range ?page= to the clamped last page in the items view', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCampaignRoute(`/campaigns/${campaignId}?page=999`, {
      seedQueryClient: seedCampaign,
    })

    expect(await screen.findByRole('heading', { name: 'Produk hal. 3/3 (1)' })).toBeInTheDocument()
    await waitFor(() => expect(view.router.state.location.search).toMatchObject({ page: 3 }))
    expect(view.history.location.href).toBe(`/campaigns/${campaignId}?page=3`)
    expect(view.replaceSpy).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('canonicalizes an out-of-range ?page= in the brochure view and keeps view, bbox and hash', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const bbox = '0.1,0.2,0.5,0.6'
    const view = await renderCampaignRoute(
      `/campaigns/${campaignId}?view=brochure&page=999&bbox=${bbox}#harga`,
      { seedQueryClient: seedCampaign }
    )

    expect(await screen.findByText('Hal. 3 / 3')).toBeInTheDocument()
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({
        view: 'brochure',
        page: 3,
        bbox,
      })
    )
    expect(view.router.state.location.hash).toBe('harga')
    expect(view.replaceSpy).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('canonicalizes an out-of-range ?page= on a single-page campaign to the clean URL', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(1)
    const view = await renderCampaignRoute(`/campaigns/${campaignId}?page=999`, {
      seedQueryClient: seedCampaign,
    })

    expect(await screen.findByRole('heading', { name: 'Produk hal. 1/1 (1)' })).toBeInTheDocument()
    await waitFor(() => expect(view.router.state.location.search).not.toHaveProperty('page'))
    expect(view.history.location.href).toBe(`/campaigns/${campaignId}`)
    expect(view.replaceSpy).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('keeps ?page=0 canonicalized to the clean URL without a second replace', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCampaignRoute(`/campaigns/${campaignId}?page=0`, {
      seedQueryClient: seedCampaign,
    })

    expect(await screen.findByRole('heading', { name: 'Produk hal. 1/3 (1)' })).toBeInTheDocument()
    await waitFor(() => expect(view.router.state.location.search).not.toHaveProperty('page'))
    expect(view.history.location.href).toBe(`/campaigns/${campaignId}`)
    expect(view.replaceSpy).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('preserves a valid in-range ?page= without replacing in items and brochure views', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const items = await renderCampaignRoute(`/campaigns/${campaignId}?page=2`, {
      seedQueryClient: seedCampaign,
    })

    expect(await screen.findByRole('heading', { name: 'Produk hal. 2/3 (1)' })).toBeInTheDocument()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(items.router.state.location.search).toMatchObject({ page: 2 })
    expect(items.replaceSpy).not.toHaveBeenCalled()
    items.unmount()

    const brochure = await renderCampaignRoute(
      `/campaigns/${campaignId}?view=brochure&page=2&bbox=0.1,0.2,0.5,0.6`,
      { seedQueryClient: seedCampaign }
    )
    expect(await screen.findByText('Hal. 2 / 3')).toBeInTheDocument()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(brochure.router.state.location.search).toMatchObject({
      view: 'brochure',
      page: 2,
      bbox: '0.1,0.2,0.5,0.6',
    })
    expect(brochure.replaceSpy).not.toHaveBeenCalled()
    brochure.unmount()
  })

  it('drops an invalid bbox while canonicalizing the page and preserves other query params', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCampaignRoute(
      `/campaigns/${campaignId}?page=999&bbox=bad&extra=keep`,
      {
        seedQueryClient: seedCampaign,
      }
    )

    expect(await screen.findByRole('heading', { name: 'Produk hal. 3/3 (1)' })).toBeInTheDocument()
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ page: 3, extra: 'keep' })
    )
    expect(view.router.state.location.search).not.toHaveProperty('bbox')
    view.unmount()
  })

  it('does not canonicalize before the campaign page count is known', async () => {
    const { base, campaignId, detail, pageOffersPayload } = buildPagedCampaign(3)
    let resolveCampaign: ((response: Response) => void) | null = null
    const campaignResponse = new Promise<Response>((resolve) => {
      resolveCampaign = resolve
    })
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input)
        const pageMatch = url.match(/\/campaigns\/[^/]+\/pages\/(\d+)\/offers/)
        if (pageMatch) {
          return Promise.resolve(
            new Response(JSON.stringify(pageOffersPayload(Number(pageMatch[1]))), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          )
        }
        if (url.startsWith(`/api/v1/campaigns/${campaignId}`)) {
          return campaignResponse
        }
        return Promise.resolve(new Response('{}', { status: 404 }))
      })
    )
    const view = await renderCampaignRoute(`/campaigns/${campaignId}?page=999`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        // Page 3 is the clamped page once the detail arrives; seed its offers.
        qc.setQueryData(publicCampaignPageOffersQueryKey(campaignId, 3), pageOffersPayload(3))
      },
    })

    expect(await screen.findByText(`ID: ${campaignId}`)).toBeInTheDocument()
    expect(view.replaceSpy).not.toHaveBeenCalled()
    expect(view.history.location.href).toBe(`/campaigns/${campaignId}?page=999`)
    await waitFor(() => expect(resolveCampaign).not.toBeNull())

    await act(async () => {
      resolveCampaign!(
        new Response(JSON.stringify(detail), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
    })

    expect(await screen.findByRole('heading', { name: 'Produk hal. 3/3 (1)' })).toBeInTheDocument()
    await waitFor(() => expect(view.router.state.location.search).toMatchObject({ page: 3 }))
    expect(view.replaceSpy).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('replaces once for an out-of-range page under StrictMode without a navigation loop', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCampaignRoute(`/campaigns/${campaignId}?page=999`, {
      seedQueryClient: seedCampaign,
      strict: true,
    })

    expect(await screen.findByRole('heading', { name: 'Produk hal. 3/3 (1)' })).toBeInTheDocument()
    await waitFor(() => expect(view.router.state.location.search).toMatchObject({ page: 3 }))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25))
    })
    expect(view.replaceSpy).toHaveBeenCalledTimes(1)
    expect(view.history.location.href).toBe(`/campaigns/${campaignId}?page=3`)
    view.unmount()
  })
})
