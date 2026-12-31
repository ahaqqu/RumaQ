import { StrictMode } from 'react'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { render } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import {
  OFFER_SANIA,
  getCatalogFixture,
  type PublicCampaignDetailDto,
  type PublicOfferDto,
} from '../../fixtures/catalog-fixtures'
import { makeOffer } from '../../fixtures/catalog-fixture-data'
import { createI18nInstance, type AppLocale } from '../../i18n'
import {
  createWebQueryClient,
  publicCampaignPageOffersQueryKey,
  publicCampaignQueryKey,
  publicMetaQueryKey,
} from '../../lib/public-queries'
import { createAppRouter } from '../../router'

export interface RenderCatalogRouteOptions {
  locale?: AppLocale
  regionId?: string | null
  seedQueryClient?: (qc: ReturnType<typeof createWebQueryClient>) => void
  /** Wrap the router tree in StrictMode to exercise double-effect behaviour. */
  strict?: boolean
  /** Spy on the in-memory history's `replace` before the first render. */
  spyHistoryReplace?: boolean
  /**
   * Full history stack to start on, last entry current (e.g. a detail page that
   * was reached from another in-app entry before a reload). Defaults to `[url]`.
   */
  historyEntries?: string[]
}

export async function renderCatalogRoute(url: string, opts: RenderCatalogRouteOptions = {}) {
  const locale = opts.locale ?? 'id'
  window.history.replaceState(null, '', url)
  const queryClient = createWebQueryClient()
  opts.seedQueryClient?.(queryClient)
  const i18n = createI18nInstance(locale)
  const history = createMemoryHistory({
    initialEntries: opts.historyEntries ?? [url],
    initialIndex: (opts.historyEntries ?? [url]).length - 1,
  })
  const router = createAppRouter({ queryClient, history })
  // Load the initial route matches before the first render (like renderShopping
  // and renderPublicPage), so the query starts on mount instead of waiting for
  // a post-mount router transition — that race made findByText miss its 1s
  // timeout under the full-suite parallel load (#1018).
  await router.load()
  const replaceSpy = opts.spyHistoryReplace ? vi.spyOn(history, 'replace') : undefined
  const app = (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale={locale} initialRegionId={opts.regionId ?? null}>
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

export function buildPagedCampaign(pageCount: number) {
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
        {
          ...OFFER_SANIA.evidence[0],
          sha256Hex: page.sha256Hex,
          bbox: [0.1, 0.2, 0.5, 0.6],
          pageNo: page.pageNo,
        },
      ],
    })
  })
  const detail: PublicCampaignDetailDto = {
    ...base.campaignDetail,
    campaign: { ...base.campaignDetail.campaign, pageCount, verifiedOfferCount: pageCount },
    pages,
    offers,
    pageOfferCount: pageCount,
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
  const seedDetail = (
    qc: ReturnType<typeof createWebQueryClient>,
    detailOverride: PublicCampaignDetailDto = detail
  ) => {
    qc.setQueryData(publicMetaQueryKey(), base.meta)
    qc.setQueryData(publicCampaignQueryKey(campaignId), detailOverride)
  }
  const seedCampaign = (
    qc: ReturnType<typeof createWebQueryClient>,
    detailOverride: PublicCampaignDetailDto = detail
  ) => {
    seedDetail(qc, detailOverride)
    pages.forEach((page) => {
      qc.setQueryData(
        publicCampaignPageOffersQueryKey(campaignId, page.pageNo),
        pageOffersPayload(page.pageNo)
      )
    })
  }
  return { base, campaignId, pages, offers, detail, pageOffersPayload, seedDetail, seedCampaign }
}
