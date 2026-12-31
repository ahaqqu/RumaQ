import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  FIXTURE_CAMPAIGN_CURRENT_ID,
  FIXTURE_REGION_JKT_ID,
  getCatalogFixture,
} from '../../fixtures/catalog-fixtures'
import {
  publicCampaignPageOffersQueryKey,
  publicMetaQueryKey,
  publicProductQueryKey,
} from '../../lib/public-queries'
import {
  buildPagedCampaign,
  renderCatalogRoute,
  type RenderCatalogRouteOptions,
} from './catalog-test-helpers'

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
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?page=999`, {
      seedQueryClient: seedCampaign,
      spyHistoryReplace: true,
    })

    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 3/3 (1)' })
    ).toBeInTheDocument()
    await waitFor(() => expect(view.router.state.location.search).toMatchObject({ page: 3 }))
    expect(view.history.location.href).toBe(`/campaigns/${campaignId}?page=3`)
    expect(view.replaceSpy).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('canonicalizes an out-of-range ?page= in the brochure view and keeps view, bbox and hash', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const bbox = '0.1,0.2,0.5,0.6'
    const view = await renderCatalogRoute(
      `/campaigns/${campaignId}?view=brochure&page=999&bbox=${bbox}#harga`,
      { seedQueryClient: seedCampaign, spyHistoryReplace: true }
    )

    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 3/3' })
    ).toBeInTheDocument()
    expect(screen.getByTestId('campaign-brochure-pager')).toBeInTheDocument()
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
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?page=999`, {
      seedQueryClient: seedCampaign,
      spyHistoryReplace: true,
    })

    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 1/1 (1)' })
    ).toBeInTheDocument()
    await waitFor(() => expect(view.router.state.location.search).not.toHaveProperty('page'))
    expect(view.history.location.href).toBe(`/campaigns/${campaignId}`)
    expect(view.replaceSpy).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('keeps ?page=0 canonicalized to the clean URL without a second replace', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?page=0`, {
      seedQueryClient: seedCampaign,
      spyHistoryReplace: true,
    })

    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 1/3 (1)' })
    ).toBeInTheDocument()
    await waitFor(() => expect(view.router.state.location.search).not.toHaveProperty('page'))
    expect(view.history.location.href).toBe(`/campaigns/${campaignId}`)
    expect(view.replaceSpy).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('preserves a valid in-range ?page= without replacing in items and brochure views', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const items = await renderCatalogRoute(`/campaigns/${campaignId}?page=2`, {
      seedQueryClient: seedCampaign,
      spyHistoryReplace: true,
    })

    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 2/3 (1)' })
    ).toBeInTheDocument()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(items.router.state.location.search).toMatchObject({ page: 2 })
    expect(items.replaceSpy).not.toHaveBeenCalled()
    items.unmount()

    const brochure = await renderCatalogRoute(
      `/campaigns/${campaignId}?view=brochure&page=2&bbox=0.1,0.2,0.5,0.6`,
      { seedQueryClient: seedCampaign, spyHistoryReplace: true }
    )
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 2/3' })
    ).toBeInTheDocument()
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
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?page=999&bbox=bad&extra=keep`, {
      seedQueryClient: seedCampaign,
      spyHistoryReplace: true,
    })

    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 3/3 (1)' })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ page: 3, extra: 'keep' })
    )
    expect(view.router.state.location.search).not.toHaveProperty('bbox')
    expect(view.history.location.href).toBe(`/campaigns/${campaignId}?page=3&extra=keep`)
    expect(view.replaceSpy).toHaveBeenCalledTimes(2)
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
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?page=999`, {
      spyHistoryReplace: true,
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

    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 3/3 (1)' })
    ).toBeInTheDocument()
    await waitFor(() => expect(view.router.state.location.search).toMatchObject({ page: 3 }))
    expect(view.replaceSpy).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('hides the Semua tab on a single-page campaign and falls back to Produk for view=all', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(1)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?view=all`, {
      seedQueryClient: seedCampaign,
    })

    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 1/1 (1)' })
    ).toBeInTheDocument()
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Produk', 'Brosur'])
    expect(screen.getByRole('tab', { name: 'Produk' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tablist')).toHaveClass('grid-cols-2')
    expect(screen.queryByRole('heading', { name: /Semua produk/ })).not.toBeInTheDocument()
    view.unmount()
  })

  it('derives the header dated-prior discount note from the Semua tab offer set (#1199)', async () => {
    const paged = buildPagedCampaign(2)
    const offersWithPriorBasis = paged.offers.map((offer, index) =>
      index === 1 ? { ...offer, referenceBasis: 'dated_prior_approved' as const } : offer
    )
    const view = await renderCatalogRoute(`/campaigns/${paged.campaignId}?view=all`, {
      seedQueryClient: (qc) => {
        paged.seedDetail(qc, { ...paged.detail, offers: offersWithPriorBasis })
        paged.pages.forEach((page) => {
          qc.setQueryData(
            publicCampaignPageOffersQueryKey(paged.campaignId, page.pageNo),
            paged.pageOffersPayload(page.pageNo, [offersWithPriorBasis[page.pageNo - 1]!])
          )
        })
      },
    })

    const allHeading = await screen.findByRole('heading', { name: 'Semua produk (2)' })
    const allPanel = allHeading.parentElement as HTMLElement
    await waitFor(() =>
      expect(within(allPanel).getByText('Sania Produk Halaman 2')).toBeInTheDocument()
    )
    expect(screen.getByText('2 promo terverifikasi')).toBeInTheDocument()
    expect(screen.queryByText(/Hanya produk yang lolos pemeriksaan/)).not.toBeInTheDocument()
    expect(screen.queryByText('Harga tertera di brosur')).not.toBeInTheDocument()
    expect(screen.getByText('Harga terverifikasi sebelumnya')).toBeInTheDocument()

    // Switching to the page-1 Produk tab narrows the note to that page's offers only:
    // only the printed-basis offer remains, so no dated-prior (or printed) note renders.
    fireEvent.click(screen.getByRole('tab', { name: 'Produk' }))
    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 1/2 (1)' })
    ).toBeInTheDocument()
    expect(screen.queryByText('Harga tertera di brosur')).not.toBeInTheDocument()
    expect(screen.queryByText('Harga terverifikasi sebelumnya')).not.toBeInTheDocument()
    view.unmount()
  })

  it('shows all page offers on the Semua tab without a pager and keeps tab labels short', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?view=all`, {
      seedQueryClient: seedCampaign,
    })

    const allHeading = await screen.findByRole('heading', { name: 'Semua produk (3)' })
    const allPanel = allHeading.parentElement as HTMLElement
    for (const pageNo of [1, 2, 3]) {
      expect(within(allPanel).getByText(`Sania Produk Halaman ${pageNo}`)).toBeInTheDocument()
    }
    expect(screen.queryByTestId('campaign-items-pager')).not.toBeInTheDocument()
    expect(screen.queryByTestId('campaign-brochure-pager')).not.toBeInTheDocument()

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Semua', 'Produk', 'Brosur'])
    expect(screen.getByRole('tab', { name: 'Semua' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tablist')).toHaveClass('grid-cols-3')

    // Switching tabs updates ?view= so the tab survives reload and deep links.
    fireEvent.click(screen.getByRole('tab', { name: 'Brosur' }))
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 1/3' })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ view: 'brochure' })
    )
    view.unmount()
  })

  it('replaces once for an out-of-range page under StrictMode without a navigation loop', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?page=999`, {
      seedQueryClient: seedCampaign,
      strict: true,
      spyHistoryReplace: true,
    })

    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 3/3 (1)' })
    ).toBeInTheDocument()
    await waitFor(() => expect(view.router.state.location.search).toMatchObject({ page: 3 }))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25))
    })
    expect(view.replaceSpy).toHaveBeenCalledTimes(1)
    expect(view.history.location.href).toBe(`/campaigns/${campaignId}?page=3`)
    view.unmount()
  })
})

describe('CampaignDetailPage route state (#1247)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  function expectAmbientParams(search: string) {
    const params = new URLSearchParams(search)
    expect(params.get('fixture')).toBe('paged')
    expect(params.get('regionId')).toBe(FIXTURE_REGION_JKT_ID)
    expect(params.get('lang')).toBe('id')
    expect(params.get('utm_source')).toBe('preview')
    expect(params.get('extra')).toBe('keep')
  }

  const ambientQuery = `fixture=paged&regionId=${FIXTURE_REGION_JKT_ID}&lang=id&utm_source=preview&extra=keep`

  it('clears a stale bbox on tab switches and both pagers while preserving ambient params', async () => {
    const campaignId = FIXTURE_CAMPAIGN_CURRENT_ID

    const tabbed = await renderCatalogRoute(
      `/campaigns/${campaignId}?view=brochure&bbox=0.08,0.25,0.92,0.57&${ambientQuery}`
    )
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 1/2' })
    ).toBeInTheDocument()
    expect(screen.getByTestId('brochure-selected-product-panel')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Produk' }))
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Produk' })).toHaveAttribute('aria-selected', 'true')
    )
    // Produk is the default view, so the canonical URL drops view and bbox.
    expect(tabbed.router.state.location.search).not.toHaveProperty('view')
    expect(tabbed.router.state.location.search).not.toHaveProperty('bbox')
    expectAmbientParams(tabbed.history.location.search)
    tabbed.unmount()

    const items = await renderCatalogRoute(
      `/campaigns/${campaignId}?view=items&bbox=0.08,0.25,0.92,0.57&${ambientQuery}`
    )
    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 1/2 (1)' })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('campaign-items-pager-next'))
    await waitFor(() => expect(items.router.state.location.search).toMatchObject({ page: 2 }))
    expect(items.router.state.location.search).not.toHaveProperty('view')
    expect(items.router.state.location.search).not.toHaveProperty('bbox')
    expectAmbientParams(items.history.location.search)
    items.unmount()

    const brochure = await renderCatalogRoute(
      `/campaigns/${campaignId}?view=brochure&bbox=0.08,0.25,0.92,0.57&${ambientQuery}`
    )
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 1/2' })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('campaign-brochure-pager-next'))
    await waitFor(() =>
      expect(brochure.router.state.location.search).toMatchObject({
        view: 'brochure',
        page: 2,
      })
    )
    expect(brochure.router.state.location.search).not.toHaveProperty('bbox')
    expectAmbientParams(brochure.history.location.search)
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 2/2' })
    ).toBeInTheDocument()
    brochure.unmount()
  })

  it('scopes a bbox highlight to the evidence page and keeps manual bboxes on the current page', async () => {
    const campaignId = FIXTURE_CAMPAIGN_CURRENT_ID
    const page1Bbox = '0.08,0.25,0.92,0.57'

    const page1 = await renderCatalogRoute(
      `/campaigns/${campaignId}?fixture=paged&view=brochure&page=1&bbox=${page1Bbox}`
    )
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 1/2' })
    ).toBeInTheDocument()
    expect(screen.getByTestId('brochure-hotspot-0.080,0.250,0.920,0.570')).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByTestId('brochure-selected-product-panel')).toHaveTextContent(
      'Minyak Goreng Pouch'
    )
    page1.unmount()

    const page2 = await renderCatalogRoute(
      `/campaigns/${campaignId}?fixture=paged&view=brochure&page=2&bbox=${page1Bbox}`
    )
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 2/2' })
    ).toBeInTheDocument()
    expect(screen.queryByTestId('brochure-tile-highlight')).not.toBeInTheDocument()
    expect(screen.queryByTestId('brochure-selected-product-panel')).not.toBeInTheDocument()
    expect(screen.getByTestId('brochure-hotspot-0.100,0.200,0.500,0.600')).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    page2.unmount()

    const manual = await renderCatalogRoute(
      `/campaigns/${campaignId}?fixture=paged&view=brochure&page=2&bbox=0.11,0.22,0.44,0.66`
    )
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 2/2' })
    ).toBeInTheDocument()
    expect(screen.getByTestId('brochure-tile-highlight')).toBeInTheDocument()
    expect(screen.queryByTestId('brochure-selected-product-panel')).not.toBeInTheDocument()
    manual.unmount()
  })

  it('resolves a bbox evidence page from per-page offers when detail offers are paginated', async () => {
    const { campaignId, offers, detail, pageOffersPayload, seedDetail } = buildPagedCampaign(2)
    const page2Bbox: [number, number, number, number] = [0.2, 0.3, 0.6, 0.7]
    const page2Offer = {
      ...offers[1],
      evidence: offers[1].evidence.map((evidence) => ({ ...evidence, bbox: page2Bbox })),
    }
    const paginatedDetail = {
      ...detail,
      offers: [offers[0]],
      pageInfo: { hasMore: true, nextCursor: 'cursor-page-2', limit: 1 },
    }
    const seedEvidenceOffers: NonNullable<RenderCatalogRouteOptions['seedQueryClient']> = (qc) => {
      seedDetail(qc, paginatedDetail)
      qc.setQueryData(
        publicCampaignPageOffersQueryKey(campaignId, 1),
        pageOffersPayload(1, [offers[0]])
      )
      qc.setQueryData(
        publicCampaignPageOffersQueryKey(campaignId, 2),
        pageOffersPayload(2, [page2Offer])
      )
    }

    const page1 = await renderCatalogRoute(
      `/campaigns/${campaignId}?view=brochure&page=1&bbox=${page2Bbox.join(',')}`,
      { seedQueryClient: seedEvidenceOffers }
    )
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 1/2' })
    ).toBeInTheDocument()
    // Page 1 has its own hotspot, but the page-2 bbox is not painted over it.
    expect(screen.queryByTestId('brochure-tile-highlight')).not.toBeInTheDocument()
    expect(screen.queryByTestId('brochure-selected-product-panel')).not.toBeInTheDocument()
    expect(screen.getByTestId('brochure-hotspot-0.100,0.200,0.500,0.600')).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    page1.unmount()

    const page2 = await renderCatalogRoute(
      `/campaigns/${campaignId}?view=brochure&page=2&bbox=${page2Bbox.join(',')}`,
      { seedQueryClient: seedEvidenceOffers }
    )
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 2/2' })
    ).toBeInTheDocument()
    expect(screen.getByTestId('brochure-hotspot-0.200,0.300,0.600,0.700')).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(screen.getByTestId('brochure-selected-product-panel')).toHaveTextContent(
      'Produk Halaman 2'
    )
    page2.unmount()
  })

  it('suppresses a paginated bbox highlight while the per-page evidence offers are loading', async () => {
    const { campaignId, offers, detail, pageOffersPayload, seedDetail } = buildPagedCampaign(2)
    const page2Bbox: [number, number, number, number] = [0.2, 0.3, 0.6, 0.7]
    const page2Offer = {
      ...offers[1],
      evidence: offers[1].evidence.map((evidence) => ({ ...evidence, bbox: page2Bbox })),
    }
    const paginatedDetail = {
      ...detail,
      offers: [offers[0]],
      pageInfo: { hasMore: true, nextCursor: 'cursor-page-2', limit: 1 },
    }
    let resolvePage2: ((response: Response) => void) | null = null
    const page2Response = new Promise<Response>((resolve) => {
      resolvePage2 = resolve
    })
    const fetchSpy = vi.fn((input: RequestInfo | URL) => {
      if (String(input).includes(`/campaigns/${campaignId}/pages/2/offers`)) {
        return page2Response
      }
      return Promise.resolve(new Response('{}', { status: 404 }))
    })
    vi.stubGlobal('fetch', fetchSpy)

    const view = await renderCatalogRoute(
      `/campaigns/${campaignId}?view=brochure&page=1&bbox=${page2Bbox.join(',')}`,
      {
        seedQueryClient: (qc) => {
          seedDetail(qc, paginatedDetail)
          qc.setQueryData(
            publicCampaignPageOffersQueryKey(campaignId, 1),
            pageOffersPayload(1, [offers[0]])
          )
        },
      }
    )
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 1/2' })
    ).toBeInTheDocument()
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    // While the evidence page is unresolved the bbox is not painted on page 1.
    expect(screen.queryByTestId('brochure-tile-highlight')).not.toBeInTheDocument()

    await act(async () => {
      resolvePage2!(
        new Response(JSON.stringify(pageOffersPayload(2, [page2Offer])), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      )
    })
    await waitFor(() =>
      expect(
        view.queryClient.getQueryState(publicCampaignPageOffersQueryKey(campaignId, 2))?.status
      ).toBe('success')
    )
    expect(screen.queryByTestId('brochure-tile-highlight')).not.toBeInTheDocument()
    view.unmount()
  })

  it('suppresses a paginated bbox highlight when a per-page evidence request fails', async () => {
    const { campaignId, offers, detail, pageOffersPayload, seedDetail } = buildPagedCampaign(2)
    const page2Bbox: [number, number, number, number] = [0.2, 0.3, 0.6, 0.7]
    const paginatedDetail = {
      ...detail,
      offers: [offers[0]],
      pageInfo: { hasMore: true, nextCursor: 'cursor-page-2', limit: 1 },
    }
    const fetchSpy = vi.fn((input: RequestInfo | URL) => {
      if (String(input).includes(`/campaigns/${campaignId}/pages/2/offers`)) {
        return Promise.resolve(new Response('{}', { status: 500 }))
      }
      return Promise.resolve(new Response('{}', { status: 404 }))
    })
    vi.stubGlobal('fetch', fetchSpy)

    const view = await renderCatalogRoute(
      `/campaigns/${campaignId}?view=brochure&page=1&bbox=${page2Bbox.join(',')}`,
      {
        seedQueryClient: (qc) => {
          seedDetail(qc, paginatedDetail)
          qc.setQueryData(
            publicCampaignPageOffersQueryKey(campaignId, 1),
            pageOffersPayload(1, [offers[0]])
          )
        },
      }
    )
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 1/2' })
    ).toBeInTheDocument()
    await waitFor(() =>
      expect(
        view.queryClient.getQueryState(publicCampaignPageOffersQueryKey(campaignId, 2))?.status
      ).toBe('error')
    )
    expect(fetchSpy).toHaveBeenCalled()
    // A failed evidence lookup must not fall back to painting the bbox on page 1.
    expect(screen.queryByTestId('brochure-tile-highlight')).not.toBeInTheDocument()
    expect(screen.queryByTestId('brochure-selected-product-panel')).not.toBeInTheDocument()
    view.unmount()
  })

  it('offers origin-aware Back: product detail returns to the product, list reload and direct load fall back safely', async () => {
    const campaignId = FIXTURE_CAMPAIGN_CURRENT_ID
    const productId = getCatalogFixture('paged').productDetail.product.id

    const product = await renderCatalogRoute(
      `/products/${productId}?fixture=paged&regionId=${FIXTURE_REGION_JKT_ID}`
    )
    const brochureLink = await screen.findByRole('link', {
      name: /Lihat brosur \(Halaman 1\)/i,
    })
    fireEvent.click(brochureLink)
    await waitFor(() =>
      expect(product.router.state.location.pathname).toBe(`/campaigns/${campaignId}`)
    )
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 1/2' })
    ).toBeInTheDocument()
    const campaignUrl = new URL(product.router.state.location.href, 'http://localhost')
    expect(campaignUrl.searchParams.get('fixture')).toBe('paged')
    expect(campaignUrl.searchParams.get('regionId')).toBe(FIXTURE_REGION_JKT_ID)
    expect(campaignUrl.searchParams.get('view')).toBe('brochure')
    expect(campaignUrl.searchParams.get('page')).toBe('1')
    expect(campaignUrl.searchParams.get('bbox')).toBe('0.08,0.25,0.92,0.57')
    fireEvent.click(await screen.findByRole('button', { name: 'Kembali' }))
    await waitFor(() =>
      expect(product.router.state.location.pathname).toBe(`/products/${productId}`)
    )
    product.unmount()

    const direct = await renderCatalogRoute(`/campaigns/${campaignId}?fixture=paged`)
    const fallback = await screen.findByRole('link', { name: 'Kembali ke daftar brosur' })
    expect(fallback).toHaveAttribute('href', '/campaigns?fixture=paged')
    expect(screen.queryByRole('button', { name: 'Kembali' })).not.toBeInTheDocument()
    direct.unmount()

    const reloaded = await renderCatalogRoute(`/campaigns/${campaignId}?fixture=paged`, {
      historyEntries: ['/?fixture=one', `/campaigns/${campaignId}?fixture=paged`],
    })
    const reloadedBack = await screen.findByRole('button', { name: 'Kembali' })
    fireEvent.click(reloadedBack)
    await waitFor(() => expect(reloaded.router.state.location.pathname).toBe('/'))
    reloaded.unmount()

    const list = await renderCatalogRoute('/campaigns?fixture=paged')
    const cardLink = await waitFor(() => {
      const link = screen
        .getAllByRole('link')
        .find((candidate) => candidate.getAttribute('href')?.startsWith(`/campaigns/${campaignId}`))
      expect(link).toBeDefined()
      return link as HTMLAnchorElement
    })
    fireEvent.click(cardLink)
    await waitFor(() =>
      expect(list.router.state.location.pathname).toBe(`/campaigns/${campaignId}`)
    )
    const listBack = await screen.findByRole('button', { name: 'Katalog' })
    fireEvent.click(listBack)
    await waitFor(() => expect(list.router.state.location.pathname).toBe('/campaigns'))
    list.unmount()
  })

  it('opens a product proof link on the evidence page and selects the matching product panel (#1119)', async () => {
    const { base, campaignId, offers, detail, pageOffersPayload, seedDetail } =
      buildPagedCampaign(5)
    const page5Bbox: [number, number, number, number] = [0.008, 0.298, 0.212, 0.427]
    const page5Offer = {
      ...offers[4],
      evidence: offers[4].evidence.map((evidence) => ({ ...evidence, bbox: page5Bbox })),
    }
    const paginatedDetail = {
      ...detail,
      offers: [offers[0]],
      pageInfo: { hasMore: true, nextCursor: 'cursor-page-5', limit: 1 },
    }
    const pageOfferFor = (pageNo: number) => (pageNo === 5 ? page5Offer : offers[pageNo - 1])

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        const match = url.match(/\/api\/v1\/campaigns\/[^/]+\/pages\/(\d+)\/offers/)
        if (match) {
          const pageNo = Number(match[1])
          return new Response(JSON.stringify(pageOffersPayload(pageNo, [pageOfferFor(pageNo)])), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    const view = await renderCatalogRoute(`/products/${page5Offer.product.id}`, {
      seedQueryClient: (qc) => {
        qc.setQueryData(publicMetaQueryKey(), base.meta)
        qc.setQueryData(publicProductQueryKey(page5Offer.product.id), {
          ...base.productDetail,
          status: 'current',
          product: page5Offer.product,
          currentOffers: [page5Offer],
          lastKnownValidUntilInclusive: page5Offer.validUntilInclusive,
        })
        seedDetail(qc, paginatedDetail)
      },
    })

    const brochureLink = await screen.findByRole('link', {
      name: /Lihat brosur \(Halaman 5\)/i,
    })
    const linkUrl = new URL(brochureLink.getAttribute('href') ?? '', 'http://localhost')
    expect(linkUrl.pathname).toBe(`/campaigns/${campaignId}`)
    expect(linkUrl.searchParams.get('view')).toBe('brochure')
    expect(linkUrl.searchParams.get('page')).toBe('5')
    expect(linkUrl.searchParams.get('bbox')).toBe('0.008,0.298,0.212,0.427')
    fireEvent.click(brochureLink)

    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 5/5' })
    ).toBeInTheDocument()
    expect(await screen.findByTestId('brochure-hotspot-0.008,0.298,0.212,0.427')).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(await screen.findByTestId('brochure-selected-product-panel')).toHaveTextContent(
      'Produk Halaman 5'
    )
    const landed = new URL(view.router.state.location.href, 'http://localhost')
    expect(landed.searchParams.get('view')).toBe('brochure')
    expect(landed.searchParams.get('page')).toBe('5')
    expect(landed.searchParams.get('bbox')).toBe('0.008,0.298,0.212,0.427')
    view.unmount()
  })
})

describe('CampaignDetailPage tabs accessibility (#1129)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('exposes the WAI-ARIA tabs pattern with roving tabindex and labelled tabpanels', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })
    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 1/3 (1)' })
    ).toBeInTheDocument()

    const tablist = screen.getByRole('tablist')
    const tabs = within(tablist).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Semua', 'Produk', 'Brosur'])
    // Roving tabindex: only the active tab joins the page Tab order.
    expect(tabs.map((tab) => tab.getAttribute('tabindex'))).toEqual(['-1', '0', '-1'])
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true')

    for (const tab of tabs) {
      const panelId = tab.getAttribute('aria-controls')
      expect(panelId).toBeTruthy()
      const panel = document.getElementById(panelId as string)
      expect(panel, `panel for ${tab.textContent}`).not.toBeNull()
      expect(panel).toHaveAttribute('role', 'tabpanel')
      expect(panel).toHaveAttribute('aria-labelledby', tab.id)
      if (tab === tabs[1]) {
        expect(panel).not.toHaveAttribute('hidden')
      } else {
        expect(panel).toHaveAttribute('hidden')
      }
    }
    // Only the active panel is exposed; the visible one is named by its tab.
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1)
    expect(screen.getByRole('tabpanel', { name: 'Produk' })).toBeInTheDocument()
    view.unmount()
  })

  it('moves and activates tabs with ArrowRight/ArrowLeft, Home and End', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })
    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 1/3 (1)' })
    ).toBeInTheDocument()

    const produk = screen.getByRole('tab', { name: 'Produk' })
    const brosur = screen.getByRole('tab', { name: 'Brosur' })
    const semua = screen.getByRole('tab', { name: 'Semua' })

    produk.focus()
    fireEvent.keyDown(produk, { key: 'ArrowRight' })
    await waitFor(() => expect(brosur).toHaveFocus())
    await waitFor(() => expect(brosur).toHaveAttribute('aria-selected', 'true'))
    expect(brosur).toHaveAttribute('tabindex', '0')
    expect(produk).toHaveAttribute('tabindex', '-1')
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ view: 'brochure' })
    )
    expect(
      await screen.findByRole('heading', { name: 'Brosur asli halaman 1/3' })
    ).toBeInTheDocument()

    // ArrowRight wraps from the last tab to the first (Semua).
    fireEvent.keyDown(brosur, { key: 'ArrowRight' })
    await waitFor(() => expect(semua).toHaveFocus())
    await waitFor(() => expect(semua).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(view.router.state.location.search).toMatchObject({ view: 'all' }))
    expect(await screen.findByRole('heading', { name: 'Semua produk (3)' })).toBeInTheDocument()

    // End jumps to the last tab; Home returns to the first; ArrowLeft wraps.
    fireEvent.keyDown(semua, { key: 'End' })
    await waitFor(() => expect(brosur).toHaveFocus())
    await waitFor(() => expect(brosur).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ view: 'brochure' })
    )

    fireEvent.keyDown(brosur, { key: 'Home' })
    await waitFor(() => expect(semua).toHaveFocus())
    await waitFor(() => expect(semua).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(view.router.state.location.search).toMatchObject({ view: 'all' }))

    fireEvent.keyDown(semua, { key: 'ArrowLeft' })
    await waitFor(() => expect(brosur).toHaveFocus())
    await waitFor(() => expect(brosur).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ view: 'brochure' })
    )
    view.unmount()
  })

  it('keys the keyboard handler by tab key when DOM ids differ from hydrated ids (direct SSR load)', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })
    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 1/3 (1)' })
    ).toBeInTheDocument()

    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab')
    // Reproduce QA-F1 (#1292): on a direct SSR load the server-rendered DOM
    // tab ids differ from the hydrated client useId() values carried by the
    // tabs array. The handler must resolve the current tab by tab.key, not id.
    const ssrDomIds = ['_R_5qj6_', '_R_5qj6H1_', '_R_5qj6H2_']
    tabs.forEach((tab, index) => {
      tab.setAttribute('id', ssrDomIds[index]!)
    })
    const semua = screen.getByRole('tab', { name: 'Semua' })
    const produk = screen.getByRole('tab', { name: 'Produk' })
    const brosur = screen.getByRole('tab', { name: 'Brosur' })
    expect(produk).toHaveAttribute('id', '_R_5qj6H1_')

    // ArrowRight moves to Brosur, activates it, and prevents the default.
    produk.focus()
    expect(fireEvent.keyDown(produk, { key: 'ArrowRight' })).toBe(false)
    await waitFor(() => expect(brosur).toHaveFocus())
    await waitFor(() => expect(brosur).toHaveAttribute('aria-selected', 'true'))
    expect(brosur).toHaveAttribute('tabindex', '0')
    expect(produk).toHaveAttribute('tabindex', '-1')
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ view: 'brochure' })
    )

    // Home/End/ArrowLeft keep resolving the tab by key after the hydrate-like
    // re-render with mismatched DOM ids.
    expect(fireEvent.keyDown(brosur, { key: 'Home' })).toBe(false)
    await waitFor(() => expect(semua).toHaveFocus())
    await waitFor(() => expect(semua).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(view.router.state.location.search).toMatchObject({ view: 'all' }))

    expect(fireEvent.keyDown(semua, { key: 'End' })).toBe(false)
    await waitFor(() => expect(brosur).toHaveFocus())
    await waitFor(() => expect(brosur).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ view: 'brochure' })
    )

    expect(fireEvent.keyDown(brosur, { key: 'ArrowLeft' })).toBe(false)
    await waitFor(() => expect(produk).toHaveFocus())
    await waitFor(() => expect(produk).toHaveAttribute('aria-selected', 'true'))
    expect(view.router.state.location.search).not.toHaveProperty('view')
    view.unmount()
  })

  it('wraps between Produk and Brosur on a single-page campaign without a Semua tab', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(1)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })
    expect(
      await screen.findByRole('heading', { name: 'Produk halaman 1/1 (1)' })
    ).toBeInTheDocument()

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Produk', 'Brosur'])
    expect(tabs.map((tab) => tab.getAttribute('tabindex'))).toEqual(['0', '-1'])
    expect(screen.queryByRole('tab', { name: 'Semua' })).not.toBeInTheDocument()

    const produk = screen.getByRole('tab', { name: 'Produk' })
    const brosur = screen.getByRole('tab', { name: 'Brosur' })
    produk.focus()
    fireEvent.keyDown(produk, { key: 'ArrowRight' })
    await waitFor(() => expect(brosur).toHaveFocus())
    await waitFor(() => expect(brosur).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ view: 'brochure' })
    )

    fireEvent.keyDown(brosur, { key: 'ArrowRight' })
    await waitFor(() => expect(produk).toHaveFocus())
    await waitFor(() => expect(produk).toHaveAttribute('aria-selected', 'true'))
    expect(view.router.state.location.search).not.toHaveProperty('view')
    view.unmount()
  })
})

describe('CampaignDetailPage panel heading regression (#1135)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps short static tab labels and informative visible panel headings (id)', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })

    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Semua', 'Produk', 'Brosur'])
    // #1135: the tab bar carries only the short static labels — never the old
    // dynamic "Produk hal. 1/17 (14)" / "Brosur asli (17 hal.)" copy that the
    // panel heading repeated.
    for (const tab of tabs) {
      expect(tab.textContent ?? '').not.toMatch(/\d|halaman|hal\./i)
    }

    // Produk (default): the informative heading stays visible at every width
    // (no sr-only/hidden regression) and accessible inside its tabpanel.
    const itemsHeading = await screen.findByRole('heading', {
      level: 2,
      name: 'Produk halaman 1/3 (1)',
    })
    expect(itemsHeading).toBeVisible()
    expect(itemsHeading).not.toHaveClass('sr-only')
    expect(itemsHeading).not.toHaveClass('hidden')
    expect(itemsHeading).not.toHaveAttribute('aria-hidden')
    const itemsTab = screen.getByRole('tab', { name: 'Produk' })
    const itemsPanel = screen.getByRole('tabpanel', { name: 'Produk' })
    expect(itemsPanel).toHaveAttribute('aria-labelledby', itemsTab.id)
    expect(itemsPanel).toContainElement(itemsHeading)
    // The old duplicate pattern repeated the tab label verbatim as the h2.
    expect(itemsHeading.textContent).not.toBe(itemsTab.textContent)
    expect(screen.queryByRole('heading', { level: 2, name: /^Produk$/ })).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1)

    // Semua: the heading keeps the total offer count.
    fireEvent.click(screen.getByRole('tab', { name: 'Semua' }))
    const allHeading = await screen.findByRole('heading', { level: 2, name: 'Semua produk (3)' })
    expect(allHeading).toBeVisible()
    expect(allHeading).not.toHaveClass('sr-only')
    expect(allHeading).not.toHaveClass('hidden')
    expect(allHeading).not.toHaveAttribute('aria-hidden')
    const allTab = screen.getByRole('tab', { name: 'Semua' })
    const allPanel = screen.getByRole('tabpanel', { name: 'Semua' })
    expect(allPanel).toHaveAttribute('aria-labelledby', allTab.id)
    expect(allPanel).toContainElement(allHeading)
    expect(allHeading.textContent).not.toBe(allTab.textContent)
    expect(screen.queryByRole('heading', { level: 2, name: /^Semua$/ })).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1)

    // Brosur: the heading keeps the page position.
    fireEvent.click(screen.getByRole('tab', { name: 'Brosur' }))
    const brochureHeading = await screen.findByRole('heading', {
      level: 2,
      name: 'Brosur asli halaman 1/3',
    })
    expect(brochureHeading).toBeVisible()
    expect(brochureHeading).not.toHaveClass('sr-only')
    expect(brochureHeading).not.toHaveClass('hidden')
    expect(brochureHeading).not.toHaveAttribute('aria-hidden')
    const brochureTab = screen.getByRole('tab', { name: 'Brosur' })
    const brochurePanel = screen.getByRole('tabpanel', { name: 'Brosur' })
    expect(brochurePanel).toHaveAttribute('aria-labelledby', brochureTab.id)
    expect(brochurePanel).toContainElement(brochureHeading)
    expect(brochureHeading.textContent).not.toBe(brochureTab.textContent)
    expect(screen.queryByRole('heading', { level: 2, name: /^Brosur$/ })).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1)
    view.unmount()
  })

  it('keeps the same static tabs and informative visible panel headings (en)', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(2)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      locale: 'en',
      seedQueryClient: seedCampaign,
    })

    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['All', 'Products', 'Brochure'])
    for (const tab of tabs) {
      expect(tab.textContent ?? '').not.toMatch(/\d|page|hal\./i)
    }

    const productsHeading = await screen.findByRole('heading', {
      level: 2,
      name: 'Products page 1/2 (1)',
    })
    expect(productsHeading).toBeVisible()
    expect(productsHeading).not.toHaveClass('sr-only')
    expect(productsHeading).not.toHaveClass('hidden')
    expect(productsHeading).not.toHaveAttribute('aria-hidden')
    const productsTab = screen.getByRole('tab', { name: 'Products' })
    const productsPanel = screen.getByRole('tabpanel', { name: 'Products' })
    expect(productsPanel).toHaveAttribute('aria-labelledby', productsTab.id)
    expect(productsPanel).toContainElement(productsHeading)
    expect(productsHeading.textContent).not.toBe(productsTab.textContent)
    expect(screen.queryByRole('heading', { level: 2, name: /^Products$/ })).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1)

    fireEvent.click(screen.getByRole('tab', { name: 'All' }))
    const allHeading = await screen.findByRole('heading', { level: 2, name: 'All products (2)' })
    expect(allHeading).toBeVisible()
    expect(allHeading).not.toHaveClass('sr-only')
    expect(allHeading).not.toHaveClass('hidden')
    const allTab = screen.getByRole('tab', { name: 'All' })
    const allPanel = screen.getByRole('tabpanel', { name: 'All' })
    expect(allPanel).toHaveAttribute('aria-labelledby', allTab.id)
    expect(allPanel).toContainElement(allHeading)
    expect(allHeading.textContent).not.toBe(allTab.textContent)
    expect(screen.queryByRole('heading', { level: 2, name: /^All$/ })).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1)

    fireEvent.click(screen.getByRole('tab', { name: 'Brochure' }))
    const brochureHeading = await screen.findByRole('heading', {
      level: 2,
      name: 'Original brochure page 1/2',
    })
    expect(brochureHeading).toBeVisible()
    expect(brochureHeading).not.toHaveClass('sr-only')
    expect(brochureHeading).not.toHaveClass('hidden')
    const brochureTab = screen.getByRole('tab', { name: 'Brochure' })
    const brochurePanel = screen.getByRole('tabpanel', { name: 'Brochure' })
    expect(brochurePanel).toHaveAttribute('aria-labelledby', brochureTab.id)
    expect(brochurePanel).toContainElement(brochureHeading)
    expect(brochureHeading.textContent).not.toBe(brochureTab.textContent)
    expect(screen.queryByRole('heading', { level: 2, name: /^Brochure$/ })).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(1)
    view.unmount()
  })
})

describe('CampaignDetailPage header spacing and coverage copy (#1317)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('stacks the 44px back link tightly onto the hero for both back variants', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(2)
    const direct = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })

    const fallback = await screen.findByRole('link', { name: 'Kembali ke daftar brosur' })
    expect(fallback).toHaveClass('min-h-[44px]', 'items-center')
    const header = screen
      .getByRole('heading', { level: 1, name: 'Katalog Mingguan Superindo' })
      .closest('header') as HTMLElement
    const stack = fallback.parentElement?.parentElement as HTMLElement
    expect(stack).toContainElement(header)
    expect(stack).not.toHaveClass('space-y-6')
    expect(stack.parentElement).toHaveClass('space-y-6')
    expect(fallback.parentElement).toHaveClass('relative', 'z-10', '-mb-1')
    direct.unmount()

    const history = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
      historyEntries: ['/?fixture=one', `/campaigns/${campaignId}`],
    })
    const historyBack = await screen.findByRole('button', { name: 'Kembali' })
    expect(historyBack).toHaveClass('min-h-[44px]', 'items-center')
    const historyHeader = screen
      .getByRole('heading', { level: 1, name: 'Katalog Mingguan Superindo' })
      .closest('header') as HTMLElement
    expect(historyBack.parentElement?.parentElement).toContainElement(historyHeader)
    expect(historyBack.parentElement).toHaveClass('relative', 'z-10', '-mb-1')
    history.unmount()
  })

  it('shows the verified promo count without the verified-products claim or printed note (id/en)', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(2)

    const idView = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })
    const idHeader = (
      await screen.findByRole('heading', { level: 1, name: 'Katalog Mingguan Superindo' })
    ).closest('header') as HTMLElement
    expect(within(idHeader).getByText('2 promo terverifikasi')).toBeInTheDocument()
    expect(
      within(idHeader).queryByText(/Hanya produk yang lolos pemeriksaan/)
    ).not.toBeInTheDocument()
    expect(within(idHeader).queryByText('Harga tertera di brosur')).not.toBeInTheDocument()
    expect(within(idHeader).getByText(/Terakhir diperiksa/)).toBeInTheDocument()
    idView.unmount()

    const enView = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      locale: 'en',
      seedQueryClient: seedCampaign,
    })
    const enHeader = (
      await screen.findByRole('heading', { level: 1, name: 'Katalog Mingguan Superindo' })
    ).closest('header') as HTMLElement
    expect(within(enHeader).getByText('2 verified promos')).toBeInTheDocument()
    expect(within(enHeader).queryByText(/Only verified products are shown/)).not.toBeInTheDocument()
    expect(within(enHeader).queryByText('Brochure printed price')).not.toBeInTheDocument()
    expect(within(enHeader).getByText(/Last checked/)).toBeInTheDocument()
    enView.unmount()
  })
})

describe('CampaignDetailPage share trigger label (#1338)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  // The trigger's aria-label/title come from the same share.buttonCampaign key
  // as the Brochure-first rename (#1332). #1338 pinned this surface after a
  // stale-bundle sighting showed the retired "Bagikan kampanye"/"Share
  // campaign" copy: any second label source reintroducing it fails here.
  it('labels the campaign share trigger Bagikan brosur / Share brochure in both locales', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(1)

    const idView = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })
    const idTrigger = await screen.findByTestId('campaign-share-button')
    expect(idTrigger).toHaveAttribute('aria-label', 'Bagikan brosur')
    expect(idTrigger).toHaveAttribute('title', 'Bagikan brosur')
    idView.unmount()

    const enView = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      locale: 'en',
      seedQueryClient: seedCampaign,
    })
    const enTrigger = await screen.findByTestId('campaign-share-button')
    expect(enTrigger).toHaveAttribute('aria-label', 'Share brochure')
    expect(enTrigger).toHaveAttribute('title', 'Share brochure')
    enView.unmount()
  })
})
