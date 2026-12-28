import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { publicCampaignPageOffersQueryKey, publicMetaQueryKey } from '../../lib/public-queries'
import { buildPagedCampaign, renderCatalogRoute } from './catalog-test-helpers'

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
