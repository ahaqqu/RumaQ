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

    expect(await screen.findByRole('tab', { name: 'Brosur (3)' })).toBeInTheDocument()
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

    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('3/3')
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

    expect(await screen.findByRole('tab', { name: 'Brosur' })).toBeInTheDocument()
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

    expect(await screen.findByRole('tab', { name: 'Brosur (3)' })).toBeInTheDocument()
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

    expect(await screen.findByRole('tab', { name: 'Brosur (3)' })).toBeInTheDocument()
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
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/3')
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

    expect(await screen.findByRole('tab', { name: 'Brosur (3)' })).toBeInTheDocument()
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

    expect(await screen.findByRole('tab', { name: 'Brosur (3)' })).toBeInTheDocument()
    await waitFor(() => expect(view.router.state.location.search).toMatchObject({ page: 3 }))
    expect(view.replaceSpy).toHaveBeenCalledTimes(1)
    view.unmount()
  })

  it('shows only Products and Brochure tabs and falls back to Products for legacy view=all', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(1)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?view=all`, {
      seedQueryClient: seedCampaign,
    })

    const productsTab = await screen.findByRole('tab', { name: 'Produk (1)' })
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Brosur', 'Produk (1)'])
    expect(productsTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('tab', { name: 'Semua' })).not.toBeInTheDocument()
    expect(screen.getByRole('tablist')).toHaveClass('grid-cols-2')
    expect(screen.queryByRole('heading', { name: /Semua produk/ })).not.toBeInTheDocument()
    view.unmount()
  })

  it('derives the header dated-prior discount note from the Products tab offer set (#1199)', async () => {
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

    const productsTab = await screen.findByRole('tab', { name: 'Produk (2)' })
    const allPanel = document.getElementById(
      productsTab.getAttribute('aria-controls') ?? ''
    ) as HTMLElement
    await waitFor(() =>
      expect(within(allPanel).getByText('Sania Produk Halaman 2')).toBeInTheDocument()
    )
    expect(screen.queryByText('2 promo terverifikasi')).not.toBeInTheDocument()
    expect(screen.queryByText(/Hanya produk yang lolos pemeriksaan/)).not.toBeInTheDocument()
    expect(screen.queryByText('Harga tertera di brosur')).not.toBeInTheDocument()
    expect(screen.getByText('Harga terverifikasi sebelumnya')).toBeInTheDocument()

    // Switching to Brosur narrows the note to the active brochure page's offers:
    // only the printed-basis offer remains, so no dated-prior (or printed) note renders.
    fireEvent.click(screen.getByRole('tab', { name: 'Brosur (2)' }))
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/2')
    await waitFor(() =>
      expect(screen.queryByText('Harga terverifikasi sebelumnya')).not.toBeInTheDocument()
    )
    expect(screen.queryByText('Harga tertera di brosur')).not.toBeInTheDocument()
    view.unmount()
  })

  it('shows all page offers on the Products tab without a pager and switches to the Brochure tab', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?view=all`, {
      seedQueryClient: seedCampaign,
    })

    const productsTab = await screen.findByRole('tab', { name: 'Produk (3)' })
    const allPanel = document.getElementById(
      productsTab.getAttribute('aria-controls') ?? ''
    ) as HTMLElement
    for (const pageNo of [1, 2, 3]) {
      expect(within(allPanel).getByText(`Sania Produk Halaman ${pageNo}`)).toBeInTheDocument()
    }
    expect(within(allPanel).queryByTestId('campaign-items-pager')).not.toBeInTheDocument()
    expect(within(allPanel).queryByTestId('campaign-brochure-pager')).not.toBeInTheDocument()

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Brosur (3)', 'Produk (3)'])
    expect(productsTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tablist')).toHaveClass('grid-cols-2')

    // Switching tabs updates ?view= so the tab survives reload and deep links.
    fireEvent.click(screen.getByRole('tab', { name: 'Brosur (3)' }))
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/3')
    await waitFor(() => expect(view.router.state.location.search).not.toHaveProperty('view'))
    view.unmount()
  })

  it('issues no page-offer requests on brochure-only loads and labels Products from detail.pageOfferCount (B1)', async () => {
    const { campaignId, detail, pageOffersPayload, seedDetail } = buildPagedCampaign(3)
    const pageRequests: number[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const match = String(input).match(/\/campaigns\/[^/]+\/pages\/(\d+)\/offers/)
        if (match) {
          const pageNo = Number(match[1])
          pageRequests.push(pageNo)
          return new Response(JSON.stringify(pageOffersPayload(pageNo)), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    const view = await renderCatalogRoute(`/campaigns/${campaignId}?view=brochure`, {
      seedQueryClient: (qc) =>
        seedDetail(qc, {
          ...detail,
          // A verified count that differs from the page union must never drive
          // the Products label.
          campaign: { ...detail.campaign, verifiedOfferCount: 99 },
        }),
    })
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/3')
    expect(screen.getByRole('tab', { name: 'Produk (3)' })).toBeInTheDocument()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(pageRequests).toEqual([])

    fireEvent.click(screen.getByRole('tab', { name: 'Produk (3)' }))
    await waitFor(() => expect(screen.getAllByTestId('offer-tile')).toHaveLength(3))
    expect(pageRequests.sort()).toEqual([1, 2, 3])
    expect(screen.getByRole('tab', { name: 'Produk (3)' })).toBeInTheDocument()
    view.unmount()
  })

  it('replaces once for an out-of-range page under StrictMode without a navigation loop', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?page=999`, {
      seedQueryClient: seedCampaign,
      strict: true,
      spyHistoryReplace: true,
    })

    expect(await screen.findByRole('tab', { name: 'Brosur (3)' })).toBeInTheDocument()
    await waitFor(() => expect(view.router.state.location.search).toMatchObject({ page: 3 }))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25))
    })
    expect(view.replaceSpy).toHaveBeenCalledTimes(1)
    expect(view.history.location.href).toBe(`/campaigns/${campaignId}?page=3`)
    view.unmount()
  })
})

describe('CampaignDetailPage fullscreen keyboard and history (A2/A4)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('steps exactly one page and writes one history entry per fullscreen ArrowRight (A2)', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?view=brochure`, {
      seedQueryClient: seedCampaign,
    })
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/3')

    fireEvent.click(screen.getByTestId('campaign-open-fullscreen'))
    const dialog = await screen.findByTestId('brochure-fullscreen')
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({
        fullscreen: 1,
      })
    )
    expect(dialog).toHaveFocus()
    const historyLength = view.history.length
    const navigateSpy = vi.spyOn(view.router, 'navigate')

    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    await waitFor(() =>
      expect(screen.getByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/3')
    )
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({
        page: 2,
        fullscreen: 1,
      })
    )
    // The dialog is the single Arrow owner: the viewer section handler must
    // not start a second navigation attempt for the same press (A2).
    expect(navigateSpy).toHaveBeenCalledTimes(1)
    expect(view.history.length).toBe(historyLength + 1)
    expect(screen.getByTestId('brochure-fullscreen')).toBeInTheDocument()
    view.unmount()
  })

  it('reopens and closes fullscreen from same-route Back/Forward across page changes (A4)', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?view=brochure`, {
      seedQueryClient: seedCampaign,
    })
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/3')

    // Entry B: page 2 without the overlay.
    fireEvent.click(screen.getByTestId('campaign-brochure-pager-next'))
    await waitFor(() =>
      expect(screen.getByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/3')
    )
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({
        page: 2,
      })
    )

    // Replacing entry B with fullscreen=1 keeps one entry; paging inside the
    // dialog pushes entry C (page 3, fullscreen=1).
    fireEvent.click(screen.getByTestId('campaign-open-fullscreen'))
    const dialog = await screen.findByTestId('brochure-fullscreen')
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({
        page: 2,
        fullscreen: 1,
      })
    )
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    await waitFor(() =>
      expect(screen.getByTestId('campaign-brochure-pager-page')).toHaveTextContent('3/3')
    )
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({
        page: 3,
        fullscreen: 1,
      })
    )

    // Back to B (page 2, fullscreen=1): the dialog stays open and follows the page.
    act(() => view.history.back())
    await waitFor(() =>
      expect(screen.getByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/3')
    )
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({
        page: 2,
        fullscreen: 1,
      })
    )
    expect(screen.getByTestId('brochure-fullscreen')).toBeInTheDocument()

    // Back to entry A (page 1, no fullscreen): the URL closes the dialog.
    act(() => view.history.back())
    await waitFor(() =>
      expect(screen.getByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/3')
    )
    await waitFor(() => expect(screen.queryByTestId('brochure-fullscreen')).not.toBeInTheDocument())
    expect(view.router.state.location.search).not.toHaveProperty('fullscreen')

    // Forward to B reopens it; forward to C keeps it open on page 3.
    act(() => view.history.forward())
    await waitFor(() =>
      expect(screen.getByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/3')
    )
    await waitFor(() => expect(screen.getByTestId('brochure-fullscreen')).toBeInTheDocument())
    act(() => view.history.forward())
    await waitFor(() =>
      expect(screen.getByTestId('campaign-brochure-pager-page')).toHaveTextContent('3/3')
    )
    expect(screen.getByTestId('brochure-fullscreen')).toBeInTheDocument()

    // Close in C (replace removes fullscreen), then Back/Forward must reflect
    // the closed/open URL states instead of the local overlay state.
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('brochure-fullscreen')).not.toBeInTheDocument())
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({
        page: 3,
      })
    )
    expect(view.router.state.location.search).not.toHaveProperty('fullscreen')

    act(() => view.history.back())
    await waitFor(() =>
      expect(screen.getByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/3')
    )
    await waitFor(() => expect(screen.getByTestId('brochure-fullscreen')).toBeInTheDocument())
    act(() => view.history.forward())
    await waitFor(() =>
      expect(screen.getByTestId('campaign-brochure-pager-page')).toHaveTextContent('3/3')
    )
    await waitFor(() => expect(screen.queryByTestId('brochure-fullscreen')).not.toBeInTheDocument())
    view.unmount()
  })

  it('restores the fullscreen product popup from a same-route Back entry (A4)', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      x: 20,
      y: 20,
      left: 20,
      top: 20,
      right: 120,
      bottom: 100,
      width: 100,
      height: 80,
      toJSON: () => ({}),
    } as DOMRect)
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}?view=brochure`, {
      seedQueryClient: seedCampaign,
    })
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/3')

    fireEvent.click(screen.getByTestId('campaign-open-fullscreen'))
    const dialog = await screen.findByTestId('brochure-fullscreen')
    fireEvent.click(await screen.findByTestId('brochure-zoom-hotspot-0.100,0.200,0.500,0.600'))
    expect(await screen.findByTestId('brochure-zoom-popup')).toBeInTheDocument()
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({
        fullscreen: 1,
        popup: 1,
        bbox: '0.1,0.2,0.5,0.6',
      })
    )

    // Paging in the fullscreen viewer clears the popup/bbox and pushes page 2.
    fireEvent.keyDown(dialog, { key: 'ArrowRight' })
    await waitFor(() =>
      expect(screen.getByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/3')
    )
    await waitFor(() => expect(screen.queryByTestId('brochure-zoom-popup')).not.toBeInTheDocument())
    expect(view.router.state.location.search).toMatchObject({
      page: 2,
      fullscreen: 1,
    })
    expect(view.router.state.location.search).not.toHaveProperty('popup')

    // Back to the page-1 popup URL reopens the popup after measuring the
    // restored hotspot, without touching history.
    act(() => view.history.back())
    await waitFor(() =>
      expect(screen.getByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/3')
    )
    await waitFor(() => expect(screen.getByTestId('brochure-zoom-popup')).toBeInTheDocument())
    expect(view.router.state.location.search).toMatchObject({
      fullscreen: 1,
      popup: 1,
      bbox: '0.1,0.2,0.5,0.6',
    })
    expect(screen.getByTestId('brochure-fullscreen')).toBeInTheDocument()

    act(() => view.history.forward())
    await waitFor(() =>
      expect(screen.getByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/3')
    )
    await waitFor(() => expect(screen.queryByTestId('brochure-zoom-popup')).not.toBeInTheDocument())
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

  it('clears a stale bbox on tab switches and the brochure pager while preserving ambient params', async () => {
    const campaignId = FIXTURE_CAMPAIGN_CURRENT_ID

    const tabbed = await renderCatalogRoute(
      `/campaigns/${campaignId}?view=brochure&bbox=0.08,0.25,0.92,0.57&${ambientQuery}`
    )
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/2')
    expect(screen.getByTestId('brochure-selected-product-panel')).toBeInTheDocument()
    const productsTab = screen.getByRole('tab', { name: /^Produk/ })
    fireEvent.click(productsTab)
    await waitFor(() => expect(productsTab).toHaveAttribute('aria-selected', 'true'))
    // The product list is the explicit ?view=products (brochure is the default
    // since owner refinement 2027-01-02), so the switch drops only bbox.
    expect(tabbed.router.state.location.search).toMatchObject({ view: 'products' })
    expect(tabbed.router.state.location.search).not.toHaveProperty('bbox')
    expectAmbientParams(tabbed.history.location.search)
    tabbed.unmount()

    const brochure = await renderCatalogRoute(
      `/campaigns/${campaignId}?view=brochure&bbox=0.08,0.25,0.92,0.57&${ambientQuery}`
    )
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/2')
    fireEvent.click(screen.getByTestId('campaign-brochure-pager-next'))
    await waitFor(() =>
      expect(brochure.router.state.location.search).toMatchObject({
        page: 2,
      })
    )
    expect(brochure.router.state.location.search).not.toHaveProperty('bbox')
    expectAmbientParams(brochure.history.location.search)
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/2')
    brochure.unmount()
  })

  it('scopes a bbox highlight to the evidence page and keeps manual bboxes on the current page', async () => {
    const campaignId = FIXTURE_CAMPAIGN_CURRENT_ID
    const page1Bbox = '0.08,0.25,0.92,0.57'

    const page1 = await renderCatalogRoute(
      `/campaigns/${campaignId}?fixture=paged&view=brochure&page=1&bbox=${page1Bbox}`
    )
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/2')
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
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/2')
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
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/2')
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
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/2')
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
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/2')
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
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/2')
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
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/2')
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

  it('links Kembali straight to the brochure list from every entry path (owner 2027-01-01)', async () => {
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
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/2')
    const campaignUrl = new URL(product.router.state.location.href, 'http://localhost')
    expect(campaignUrl.searchParams.get('fixture')).toBe('paged')
    expect(campaignUrl.searchParams.get('regionId')).toBe(FIXTURE_REGION_JKT_ID)
    expect(campaignUrl.searchParams.get('view')).toBe('brochure')
    expect(campaignUrl.searchParams.get('page')).toBe('1')
    expect(campaignUrl.searchParams.get('bbox')).toBe('0.08,0.25,0.92,0.57')
    // Kembali is never a history step: the tabs and pager push their own
    // entries, so the control jumps straight to the list while the ambient
    // fixture/region params ride along.
    const backLink = await screen.findByRole('link', { name: 'Kembali ke daftar brosur' })
    const backUrl = new URL(backLink.getAttribute('href') ?? '', 'http://localhost')
    expect(backUrl.searchParams.get('fixture')).toBe('paged')
    expect(backUrl.searchParams.get('regionId')).toBe(FIXTURE_REGION_JKT_ID)
    fireEvent.click(backLink)
    await waitFor(() => expect(product.router.state.location.pathname).toBe('/campaigns'))
    product.unmount()

    const direct = await renderCatalogRoute(`/campaigns/${campaignId}?fixture=paged`)
    const fallback = await screen.findByRole('link', { name: 'Kembali ke daftar brosur' })
    expect(fallback).toHaveAttribute('href', '/campaigns?fixture=paged')
    expect(screen.queryByRole('button', { name: 'Kembali' })).not.toBeInTheDocument()
    direct.unmount()

    const reloaded = await renderCatalogRoute(`/campaigns/${campaignId}?fixture=paged`, {
      historyEntries: ['/?fixture=one', `/campaigns/${campaignId}?fixture=paged`],
    })
    const reloadedBack = await screen.findByRole('link', { name: 'Kembali ke daftar brosur' })
    fireEvent.click(reloadedBack)
    await waitFor(() => expect(reloaded.router.state.location.pathname).toBe('/campaigns'))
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
    const listBack = await screen.findByRole('link', { name: 'Kembali ke daftar brosur' })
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

    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('5/5')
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

describe('CampaignDetailPage brochure page membership (D1)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('keeps an offer with a cross-page evidence row on its printed page (D1)', async () => {
    const { campaignId, pages, offers, detail, pageOffersPayload, seedDetail } =
      buildPagedCampaign(2)
    const page2Bbox: [number, number, number, number] = [0.2, 0.3, 0.6, 0.7]
    // An offer version can carry public evidence rows for pages other than the
    // one its source tile is printed on. Only the source-page row has
    // bbox/pageNo; the extra page-1 row has neither.
    const page2Offer = {
      ...offers[1],
      evidence: [
        {
          ...offers[1].evidence[0],
          sha256Hex: pages[1].sha256Hex,
          bbox: page2Bbox,
          pageNo: 2,
        },
        {
          ...offers[0].evidence[0],
          sha256Hex: pages[0].sha256Hex,
          bbox: null,
          pageNo: null,
        },
      ],
    }
    const mixedDetail = { ...detail, offers: [offers[0], page2Offer] }
    const seedMixed: NonNullable<RenderCatalogRouteOptions['seedQueryClient']> = (qc) => {
      seedDetail(qc, mixedDetail)
      qc.setQueryData(
        publicCampaignPageOffersQueryKey(campaignId, 1),
        pageOffersPayload(1, [offers[0]])
      )
      qc.setQueryData(
        publicCampaignPageOffersQueryKey(campaignId, 2),
        pageOffersPayload(2, [page2Offer])
      )
    }

    const page1 = await renderCatalogRoute(`/campaigns/${campaignId}?view=brochure&page=1`, {
      seedQueryClient: seedMixed,
    })
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/2')
    expect(screen.getByTestId('brochure-hotspot-0.100,0.200,0.500,0.600')).toBeInTheDocument()
    // The page-2 offer must not surface as a hotspot on page 1 via its extra
    // page-1 evidence row.
    expect(screen.queryByTestId('brochure-hotspot-0.200,0.300,0.600,0.700')).not.toBeInTheDocument()
    // Products still counts the full public-page union from pageOfferCount.
    expect(screen.getByRole('tab', { name: 'Produk (2)' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Produk (2)' }))
    await waitFor(() => expect(screen.getAllByTestId('offer-tile')).toHaveLength(2))
    expect(screen.getByText('Sania Produk Halaman 2')).toBeInTheDocument()
    page1.unmount()

    const page2 = await renderCatalogRoute(`/campaigns/${campaignId}?view=brochure&page=2`, {
      seedQueryClient: seedMixed,
    })
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('2/2')
    expect(screen.getByTestId('brochure-hotspot-0.200,0.300,0.600,0.700')).toBeInTheDocument()
    expect(screen.queryByTestId('brochure-hotspot-0.100,0.200,0.500,0.600')).not.toBeInTheDocument()
    page2.unmount()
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
    // The brochure flip view is the default and the first tab (owner
    // refinement 2027-01-02), so a bare load exercises the natural order.
    const view = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })
    expect(await screen.findByRole('tab', { name: 'Brosur (3)' })).toBeInTheDocument()

    const tablist = screen.getByRole('tablist')
    const tabs = within(tablist).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Brosur (3)', 'Produk (3)'])
    // Roving tabindex: only the active tab joins the page Tab order.
    expect(tabs.map((tab) => tab.getAttribute('tabindex'))).toEqual(['0', '-1'])
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')

    for (const tab of tabs) {
      const panelId = tab.getAttribute('aria-controls')
      expect(panelId).toBeTruthy()
      const panel = document.getElementById(panelId as string)
      expect(panel, `panel for ${tab.textContent}`).not.toBeNull()
      expect(panel).toHaveAttribute('role', 'tabpanel')
      expect(panel).toHaveAttribute('aria-labelledby', tab.id)
      if (tab === tabs[0]) {
        expect(panel).not.toHaveAttribute('hidden')
      } else {
        expect(panel).toHaveAttribute('hidden')
      }
    }
    // Only the active panel is exposed; the visible one is named by its tab.
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1)
    expect(screen.getByRole('tabpanel', { name: 'Brosur (3)' })).toBeInTheDocument()
    view.unmount()
  })

  it('moves and activates tabs with ArrowRight/ArrowLeft, Home and End', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    // Brosur is the default and the first tab (owner refinement 2027-01-02).
    const view = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })
    expect(await screen.findByRole('tab', { name: 'Brosur (3)' })).toBeInTheDocument()

    const produk = screen.getByRole('tab', { name: 'Produk (3)' })
    const brosur = screen.getByRole('tab', { name: 'Brosur (3)' })

    brosur.focus()
    fireEvent.keyDown(brosur, { key: 'ArrowRight' })
    await waitFor(() => expect(produk).toHaveFocus())
    await waitFor(() => expect(produk).toHaveAttribute('aria-selected', 'true'))
    expect(produk).toHaveAttribute('tabindex', '0')
    expect(brosur).toHaveAttribute('tabindex', '-1')
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ view: 'products' })
    )

    // ArrowRight wraps from the last tab to the first.
    fireEvent.keyDown(produk, { key: 'ArrowRight' })
    await waitFor(() => expect(brosur).toHaveFocus())
    await waitFor(() => expect(brosur).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(view.router.state.location.search).not.toHaveProperty('view'))
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/3')

    // End jumps to the last tab; Home returns to the first; ArrowLeft wraps.
    fireEvent.keyDown(brosur, { key: 'End' })
    await waitFor(() => expect(produk).toHaveFocus())
    await waitFor(() => expect(produk).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ view: 'products' })
    )

    fireEvent.keyDown(produk, { key: 'Home' })
    await waitFor(() => expect(brosur).toHaveFocus())
    await waitFor(() => expect(brosur).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(view.router.state.location.search).not.toHaveProperty('view'))

    fireEvent.keyDown(brosur, { key: 'ArrowLeft' })
    await waitFor(() => expect(produk).toHaveFocus())
    await waitFor(() => expect(produk).toHaveAttribute('aria-selected', 'true'))
    expect(view.router.state.location.search).toMatchObject({ view: 'products' })
    view.unmount()
  })

  it('keys the keyboard handler by tab key when DOM ids differ from hydrated ids (direct SSR load)', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    // Brosur is the default and the first tab (owner refinement 2027-01-02).
    const view = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })
    expect(await screen.findByRole('tab', { name: 'Brosur (3)' })).toBeInTheDocument()

    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab')
    // Reproduce QA-F1 (#1292): on a direct SSR load the server-rendered DOM
    // tab ids differ from the hydrated client useId() values carried by the
    // tabs array. The handler must resolve the current tab by tab.key, not id.
    const ssrDomIds = ['_R_5qj6_', '_R_5qj6H1_']
    tabs.forEach((tab, index) => {
      tab.setAttribute('id', ssrDomIds[index]!)
    })
    const produk = screen.getByRole('tab', { name: 'Produk (3)' })
    const brosur = screen.getByRole('tab', { name: 'Brosur (3)' })
    expect(brosur).toHaveAttribute('id', '_R_5qj6_')

    // ArrowRight moves to Produk, activates it, and prevents the default.
    brosur.focus()
    expect(fireEvent.keyDown(brosur, { key: 'ArrowRight' })).toBe(false)
    await waitFor(() => expect(produk).toHaveFocus())
    await waitFor(() => expect(produk).toHaveAttribute('aria-selected', 'true'))
    expect(produk).toHaveAttribute('tabindex', '0')
    expect(brosur).toHaveAttribute('tabindex', '-1')
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ view: 'products' })
    )

    // Home/End/ArrowLeft keep resolving the tab by key after the hydrate-like
    // re-render with mismatched DOM ids.
    expect(fireEvent.keyDown(produk, { key: 'Home' })).toBe(false)
    await waitFor(() => expect(brosur).toHaveFocus())
    await waitFor(() => expect(brosur).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(view.router.state.location.search).not.toHaveProperty('view'))

    expect(fireEvent.keyDown(brosur, { key: 'End' })).toBe(false)
    await waitFor(() => expect(produk).toHaveFocus())
    await waitFor(() => expect(produk).toHaveAttribute('aria-selected', 'true'))
    expect(view.router.state.location.search).toMatchObject({ view: 'products' })

    expect(fireEvent.keyDown(produk, { key: 'ArrowLeft' })).toBe(false)
    await waitFor(() => expect(brosur).toHaveFocus())
    await waitFor(() => expect(brosur).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(view.router.state.location.search).not.toHaveProperty('view'))
    view.unmount()
  })

  it('wraps between Brosur and Produk on a single-page campaign', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(1)
    // Brosur is the default and the first tab (owner refinement 2027-01-02).
    const view = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })
    expect(await screen.findByRole('tab', { name: 'Brosur' })).toBeInTheDocument()

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Brosur', 'Produk (1)'])
    expect(tabs.map((tab) => tab.getAttribute('tabindex'))).toEqual(['0', '-1'])
    expect(screen.queryByRole('tab', { name: 'Semua' })).not.toBeInTheDocument()

    const produk = screen.getByRole('tab', { name: 'Produk (1)' })
    const brosur = screen.getByRole('tab', { name: 'Brosur' })
    produk.focus()
    fireEvent.keyDown(produk, { key: 'ArrowRight' })
    await waitFor(() => expect(brosur).toHaveFocus())
    await waitFor(() => expect(brosur).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(view.router.state.location.search).not.toHaveProperty('view'))

    fireEvent.keyDown(brosur, { key: 'ArrowRight' })
    await waitFor(() => expect(produk).toHaveFocus())
    await waitFor(() => expect(produk).toHaveAttribute('aria-selected', 'true'))
    expect(view.router.state.location.search).toMatchObject({ view: 'products' })
    view.unmount()
  })
})

describe('CampaignDetailPage tab labels and panel content (#1135)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('shows count-bearing Products and Brochure tabs without duplicate visible panel headings (id)', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(3)
    // Brosur is the default and the first tab (owner refinement 2027-01-02);
    // switching to Produk exercises the explicit ?view=products URL.
    const view = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })

    expect(await screen.findByRole('tab', { name: 'Brosur (3)' })).toBeInTheDocument()
    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Brosur (3)', 'Produk (3)'])
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false'])

    fireEvent.click(tabs[1]!)
    expect(await screen.findByRole('tab', { name: 'Produk (3)' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ view: 'products' })
    )
    const productsTab = tabs[1]!
    const productsPanel = document.getElementById(
      productsTab.getAttribute('aria-controls') ?? ''
    ) as HTMLElement
    expect(productsPanel).toBeVisible()
    expect(productsPanel).toHaveAttribute('aria-labelledby', productsTab.id)
    expect(within(productsPanel).getAllByTestId('offer-tile')).toHaveLength(3)
    // The old visible panel h2s are retired; the tabs carry the counts.
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0)

    fireEvent.click(tabs[0]!)
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/3')
    const brochurePanel = document.getElementById(
      tabs[0]!.getAttribute('aria-controls') ?? ''
    ) as HTMLElement
    expect(brochurePanel).toBeVisible()
    expect(brochurePanel).toHaveAttribute('aria-labelledby', tabs[0]!.id)
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0)
    view.unmount()
  })

  it('shows the same count-bearing tabs in English (en)', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(2)
    const view = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      locale: 'en',
      seedQueryClient: seedCampaign,
    })

    expect(await screen.findByRole('tab', { name: 'Brochure (2)' })).toBeInTheDocument()
    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Brochure (2)', 'Products (2)'])
    expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false'])
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0)

    fireEvent.click(tabs[1]!)
    expect(await screen.findByRole('tab', { name: 'Products (2)' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await waitFor(() =>
      expect(view.router.state.location.search).toMatchObject({ view: 'products' })
    )
    fireEvent.click(tabs[0]!)
    expect(await screen.findByTestId('campaign-brochure-pager-page')).toHaveTextContent('1/2')
    expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0)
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

  it('stacks the 44px Kembali link tightly onto the hero (direct link to the list)', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(2)
    const direct = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })

    const backLink = await screen.findByRole('link', { name: 'Kembali ke daftar brosur' })
    expect(backLink).toHaveClass('min-h-[44px]', 'items-center')
    const header = screen
      .getByRole('heading', { level: 1, name: 'Katalog Mingguan Superindo' })
      .closest('header') as HTMLElement
    const stack = backLink.parentElement?.parentElement as HTMLElement
    expect(stack).toContainElement(header)
    expect(stack).not.toHaveClass('space-y-6')
    expect(stack.parentElement).toHaveClass('space-y-6')
    expect(backLink.parentElement).toHaveClass('relative', 'z-10', '-mt-2', 'mb-1')
    expect(screen.queryByRole('button', { name: 'Kembali' })).not.toBeInTheDocument()
    direct.unmount()
  })

  it('keeps the verified promo count and last-checked line out of the hero (id/en)', async () => {
    const { campaignId, seedCampaign } = buildPagedCampaign(2)

    const idView = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      seedQueryClient: seedCampaign,
    })
    const idHeader = (
      await screen.findByRole('heading', { level: 1, name: 'Katalog Mingguan Superindo' })
    ).closest('header') as HTMLElement
    // Owner refinement 2027-01-01: the hero drops the coverage count and
    // last-checked meta; the Products tab label carries the count.
    expect(within(idHeader).queryByText('2 promo terverifikasi')).not.toBeInTheDocument()
    expect(within(idHeader).queryByText(/Terakhir diperiksa/)).not.toBeInTheDocument()
    expect(
      within(idHeader).queryByText(/Hanya produk yang lolos pemeriksaan/)
    ).not.toBeInTheDocument()
    expect(within(idHeader).queryByText('Harga tertera di brosur')).not.toBeInTheDocument()
    // The single fullscreen entry sits left of the share button above the hero.
    expect(screen.getByTestId('campaign-open-fullscreen')).toBeInTheDocument()
    idView.unmount()

    const enView = await renderCatalogRoute(`/campaigns/${campaignId}`, {
      locale: 'en',
      seedQueryClient: seedCampaign,
    })
    const enHeader = (
      await screen.findByRole('heading', { level: 1, name: 'Katalog Mingguan Superindo' })
    ).closest('header') as HTMLElement
    expect(within(enHeader).queryByText('2 verified promos')).not.toBeInTheDocument()
    expect(within(enHeader).queryByText(/Last checked/)).not.toBeInTheDocument()
    expect(within(enHeader).queryByText(/Only verified products are shown/)).not.toBeInTheDocument()
    expect(within(enHeader).queryByText('Brochure printed price')).not.toBeInTheDocument()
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
