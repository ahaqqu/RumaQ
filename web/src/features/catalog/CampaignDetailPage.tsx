import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { ArrowLeft, Archive, Calendar, Maximize2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { parseEvidenceBbox } from '../../components/BrochureCropPreview'
import { OfferTile } from '../../components/OfferTile'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { useCardMode } from '../../lib/card-mode'
import { normalizeDetailTitleName, useDocumentTitle } from '../../lib/page-titles'
import { usePersonalActions } from '../../lib/personal-actions'
import { withPreservedQueryParams } from '../../lib/query-params'
import { isUuid } from '../../lib/search-params'
import { useHydrated } from '../../lib/use-hydrated'
import { dismissFullscreenCoach, useFullscreenCoachDismissed } from '../../lib/coach-marks'
import {
  publicCampaignPageOffersQueryOptions,
  publicCampaignQueryOptions,
  publicMetaQueryOptions,
} from '../../lib/public-queries'
import { computeOfferDiscountPercent, formatWibDateRange } from '../../lib/truth-formatters'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import { BrochureViewer } from './BrochureViewer'
import { clampPageIndex } from './BrochurePager'
import { offerBelongsToPage, resolveEvidencePageNos } from './brochure-evidence'
import { FullscreenCoachMark } from './FullscreenCoachMark'
import { DetailNotFoundPanel } from './DetailNotFoundPanel'
import { StoreBadge } from '../../components/StoreBadge'
import { demoBrochurePages } from '../../lib/demo-brochures'
import { getCatalogCopy } from './catalog-copy'
import { ShareButton } from '../share/ShareButton'
import { buildCampaignSharePayload, currentShareUrl } from '../share/share-payload'
import {
  getRetryAfterSeconds,
  isNotFoundError,
  resolveCampaignRegionName,
  resolveEffectiveRegionId,
} from './catalog-utils'

export interface CampaignDetailSearch {
  /**
   * Owner refinement 2027-01-02 flipped the default: no `view` param means
   * the brochure flip view, and `?view=products` (or a legacy `all`/`items`
   * deep link) selects the verified product list.
   */
  view?: 'items' | 'all' | 'brochure' | 'products'
  page?: number
  bbox?: string
  /**
   * Brochure overlay state. These live in the URL so a product-detail back
   * navigation remounts the exact brochure view (and browser history stays
   * truthful) instead of dropping the fullscreen popup/selection.
   */
  fullscreen?: 1
  popup?: 1
}

// Owner refinement 2027-01-02: the brochure flip view is both the default and
// the first tab — leftmost is primary, and the roving-focus keyboard order
// starts on what the page opens with.
const CAMPAIGN_TAB_KEYS = ['brochure', 'products'] as const
type CampaignTabKey = (typeof CAMPAIGN_TAB_KEYS)[number]

export interface CampaignDetailPageProps {
  campaignId: string
  search: CampaignDetailSearch
}

/**
 * True when OfferTile renders a struck dated-prior reference and a discount pill for
 * it (same shelf-first price rule as the old ConditionBadges). The printed-basis
 * reference note is retired (#1317).
 */
function hasDatedPriorDiscount(offer: PublicOfferDto): boolean {
  if (offer.referenceBasis !== 'dated_prior_approved' || !offer.referenceAmount) {
    return false
  }
  const primaryAmount =
    offer.prices.find((price) => price.basis === 'shelf')?.amount ??
    offer.prices.find((price) => price.basis === 'member')?.amount ??
    null
  if (primaryAmount === null) {
    return false
  }
  return computeOfferDiscountPercent(primaryAmount, offer.referenceAmount) !== null
}

/**
 * Campaign Detail & Evidence Viewer (/campaigns/:campaignId) connecting verified parsed offers
 * with rehosted original brochure pages and official source attribution.
 */
export function CampaignDetailPage({ campaignId, search }: CampaignDetailPageProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)
  const navigate = useNavigate()
  const hydrated = useHydrated()
  const { regionId, activeFixture } = useAppShell()
  const isCompactCards = useCardMode() === 'compact'

  const productsTabId = useId()
  const brochureTabId = useId()
  const productsPanelId = useId()
  const brochurePanelId = useId()

  // A malformed path ID can never resolve: skip the API request (the server
  // rejects it as a 400) and render the localized not-found page instead of
  // an outage (#1124). The SSR invalid-id path renders this same component.
  // Fixture-mode routes use short demo IDs (`c-up`); only the live API
  // validates UUID path params, so fixtures keep rendering their detail data.
  const hasValidId = isUuid(campaignId) || activeFixture !== null

  const metaQuery = useQuery({
    ...publicMetaQueryOptions(),
    staleTime: activeFixture ? 0 : 60_000,
  })
  const campaignQuery = useQuery({
    ...publicCampaignQueryOptions(campaignId, { regionId }),
    staleTime: activeFixture ? 0 : 30_000,
    enabled: hasValidId,
    // A hydrating 404 is definitive; don't refetch it on mount (which would
    // log a failed request right after a clean hydration). Other errors keep
    // TanStack's default retry-on-mount behavior.
    retryOnMount: (query) => !isNotFoundError(query.state.error),
  })

  // Human page title from the loaded campaign name (#1134); never the raw UUID.
  const campaignTitleName = normalizeDetailTitleName(campaignQuery.data?.campaign.title)
  const campaignPageTitle =
    !hasValidId || (campaignQuery.isError && isNotFoundError(campaignQuery.error))
      ? t('pageTitles.campaignNotFound')
      : campaignTitleName
        ? t('pageTitles.withName', { name: campaignTitleName })
        : t('pageTitles.campaign')
  useDocumentTitle(campaignPageTitle)

  const effectiveRegionId = resolveEffectiveRegionId(metaQuery.data, regionId)
  const personal = usePersonalActions(effectiveRegionId)
  const isStaleFixture = activeFixture === 'stale'
  // One-time fullscreen hint (owner refinement 2027-01-02): the store reports
  // dismissed on the server and during the hydration pass, so the popover can
  // only ever appear client-side after the first render — no effect needed.
  const fullscreenCoachDismissed = useFullscreenCoachDismissed()

  // The route validator returns bbox explicitly, so the router merge
  // overwrites a rejected raw value with undefined; this guard is defense in
  // depth for direct component callers.
  const bbox = typeof search.bbox === 'string' ? search.bbox : undefined
  const activePageNo = search.page && search.page >= 1 ? search.page : 1
  const parsedHighlightBbox = bbox
    ? parseEvidenceBbox(bbox.split(',').map((s) => Number(s.trim())))
    : null

  const campaignPages = campaignQuery.data?.pages ?? []
  // One page-count source for the brochure tab label and pager bounds.
  const pageCount = campaignPages.length
  // The old page-scoped "Produk" tab was retired (owner refinement 2026-12-31):
  // the two tabs are the original brochure and the all-pages product list.
  // Owner refinement 2027-01-02: the brochure flip view is the default — a
  // shopper tapping a brochure card came to see the brochure — and the
  // verified-price list is one tab away via `?view=products`. Legacy
  // `?view=all|items` deep links keep rendering the product list.
  const activeTab: CampaignTabKey =
    search.view === undefined || search.view === 'brochure' ? 'brochure' : 'products'
  // When the detail payload is complete (pageInfo.hasMore === false) it already
  // carries every offer for the campaign, so the brochure can derive the active
  // page's offers without a per-page request. Only a paginated detail (more than
  // the detail limit's offers) needs the page endpoint. This keeps brochure-only
  // views free of the all-pages offer fan-out (B1).
  const detailPageOffersComplete = campaignQuery.data?.pageInfo.hasMore === false
  // Roving-focus refs for the WAI-ARIA tabs pattern (#1129).
  const tabRefs = useRef<Partial<Record<CampaignTabKey, HTMLButtonElement | null>>>({})
  const clampedActivePage =
    campaignPages[clampPageIndex(activePageNo, campaignPages.length)] ?? null
  const effectivePageNo = clampedActivePage?.pageNo ?? 1
  // A page past the end of the campaign's page list still renders the clamped
  // page; track that so the URL can follow the visible page once data is known.
  const activePageOutOfRange = effectivePageNo !== activePageNo
  const canonicalPageTargetRef = useRef<string | null>(null)
  const pageOffersQuery = useQuery({
    ...publicCampaignPageOffersQueryOptions(campaignId, clampedActivePage?.pageNo ?? activePageNo, {
      regionId,
    }),
    enabled: campaignPages.length > 0 && clampedActivePage !== null && !detailPageOffersComplete,
    staleTime: activeFixture ? 0 : 30_000,
  })
  // The Products tab loads every brochure page's offers in parallel so the
  // reader can browse all products without stepping through the pager. It is
  // gated to that tab: the tab label's count comes from the detail payload's
  // pageOfferCount, so brochure-only loads never fan out (B1).
  const allPageOfferQueries = useQueries({
    queries:
      activeTab === 'products' && campaignPages.length > 0
        ? campaignPages.map((page) => ({
            ...publicCampaignPageOffersQueryOptions(campaignId, page.pageNo, { regionId }),
            staleTime: activeFixture ? 0 : 30_000,
          }))
        : [],
  })
  const allOffersFailedQuery = allPageOfferQueries.find((query) => query.isError)
  const allOffersPending = allPageOfferQueries.some((query) => query.isPending)
  // The campaign detail endpoint returns only the first offer page when a
  // campaign has more offers. A `?bbox=` from a tile beyond that page needs
  // the per-page offers to resolve its evidence page without painting the
  // highlight on the wrong brochure page.
  const evidencePageOfferQueries = useQueries({
    queries:
      activeTab === 'brochure' &&
      parsedHighlightBbox !== null &&
      campaignQuery.data?.pageInfo.hasMore === true &&
      campaignPages.length > 0
        ? campaignPages.map((page) => ({
            ...publicCampaignPageOffersQueryOptions(campaignId, page.pageNo, { regionId }),
            staleTime: activeFixture ? 0 : 30_000,
          }))
        : [],
  })
  const evidencePageOffersUnresolved = evidencePageOfferQueries.some(
    (query) => query.isPending || query.isError
  )
  const allOffersByOfferId = new Map<string, PublicOfferDto>()
  for (const query of allPageOfferQueries) {
    for (const offer of query.data?.offers ?? []) {
      allOffersByOfferId.set(offer.offerId, offer)
    }
  }
  const allOffers = Array.from(allOffersByOfferId.values())

  // Canonicalize an out-of-range ?page= once the campaign's page count is known,
  // so the address matches the clamped page actually rendered. Runs after
  // hydration with replace/no-scroll; page 1 uses the clean URL (default page,
  // matching updateViewSearch and the route validator).
  useEffect(() => {
    if (!campaignQuery.isSuccess || !campaignQuery.data) {
      canonicalPageTargetRef.current = null
      return
    }
    if (!activePageOutOfRange) {
      canonicalPageTargetRef.current = null
      return
    }
    const targetKey = `${campaignId}:${activePageNo}:${effectivePageNo}`
    // One replace per clamped target: guards the stale search prop right after
    // navigating and StrictMode's double effect run.
    if (canonicalPageTargetRef.current === targetKey) {
      return
    }
    canonicalPageTargetRef.current = targetKey
    const canonicalPage = effectivePageNo > 1 ? effectivePageNo : undefined
    void navigate({
      to: '/campaigns/$campaignId',
      params: { campaignId },
      replace: true,
      resetScroll: false,
      hashScrollIntoView: false,
      hash: true,
      state: true,
      search: (prev: CampaignDetailSearch & Record<string, unknown>) => ({
        ...prev,
        page: canonicalPage,
      }),
    })
  }, [
    activePageNo,
    activePageOutOfRange,
    campaignId,
    campaignQuery.data,
    campaignQuery.isSuccess,
    effectivePageNo,
    navigate,
  ])

  const updateViewSearch = (next: CampaignDetailSearch) => {
    // Build owned search from the requested view only: a tab or pager change
    // clears any stale `?bbox=` unless the caller explicitly supplies one
    // (#1247). Ambient params are preserved by the helper.
    const owned: CampaignDetailSearch = {
      // Absence is the brochure default now; only the product list takes an
      // explicit `?view=products` (owner refinement 2027-01-02).
      view: next.view === 'products' ? 'products' : undefined,
      page: next.page && next.page > 1 ? next.page : undefined,
      bbox: next.bbox,
      fullscreen: next.fullscreen,
      popup: next.popup,
    }
    void navigate({
      to: '/campaigns/$campaignId',
      params: { campaignId },
      search: (prev: CampaignDetailSearch & Record<string, unknown>) =>
        withPreservedQueryParams(prev, owned),
    })
  }

  const updateBrochureViewState = (patch: {
    bbox?: string | null
    fullscreen?: boolean
    popup?: boolean
  }) => {
    void navigate({
      to: '/campaigns/$campaignId',
      params: { campaignId },
      replace: true,
      resetScroll: false,
      hash: true,
      hashScrollIntoView: false,
      state: true,
      search: (prev: CampaignDetailSearch & Record<string, unknown>) => {
        const owned: CampaignDetailSearch = {
          // Absence is the brochure default (owner refinement 2027-01-02).
          view: undefined,
          page: prev.page && prev.page > 1 ? prev.page : undefined,
          bbox: prev.bbox,
          fullscreen: prev.fullscreen,
          popup: prev.popup,
        }
        if ('bbox' in patch) {
          owned.bbox = patch.bbox ?? undefined
        }
        if ('fullscreen' in patch) {
          owned.fullscreen = patch.fullscreen ? 1 : undefined
        }
        if ('popup' in patch) {
          owned.popup = patch.popup ? 1 : undefined
        }
        // A popup cannot outlive either its selection or the fullscreen view.
        if (!owned.popup || !owned.fullscreen || !owned.bbox) {
          owned.popup = undefined
        }
        return withPreservedQueryParams(prev, owned)
      },
    })
  }

  const selectTab = (key: CampaignTabKey) => {
    if (key === activeTab) {
      return
    }
    updateViewSearch({ view: key === 'products' ? 'products' : undefined, page: activePageNo })
  }

  // WAI-ARIA APG tabs keyboard model (#1129): Left/Right move between tabs and
  // activate them, Home/End jump to the first/last; roving tabindex keeps one
  // tab in the page Tab order. The current tab is resolved by its stable
  // `tab.key`, never the generated DOM `id`: on a direct SSR load React's
  // hydrated `useId()` values can differ from the server-rendered DOM ids, so
  // an id lookup returned -1 and left Arrow/Home/End as no-ops (QA-F1).
  const handleTabKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    currentKey: CampaignTabKey
  ) => {
    const currentIndex = CAMPAIGN_TAB_KEYS.indexOf(currentKey)
    if (currentIndex < 0) {
      return
    }
    let nextIndex: number
    switch (event.key) {
      case 'ArrowRight':
        nextIndex = (currentIndex + 1) % CAMPAIGN_TAB_KEYS.length
        break
      case 'ArrowLeft':
        nextIndex = (currentIndex - 1 + CAMPAIGN_TAB_KEYS.length) % CAMPAIGN_TAB_KEYS.length
        break
      case 'Home':
        nextIndex = 0
        break
      case 'End':
        nextIndex = CAMPAIGN_TAB_KEYS.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    const nextTabKey = CAMPAIGN_TAB_KEYS[nextIndex]
    if (!nextTabKey) {
      return
    }
    selectTab(nextTabKey)
    tabRefs.current[nextTabKey]?.focus()
  }

  const notFoundView = (
    <DetailNotFoundPanel
      titleKey="campaigns.notFoundTitle"
      bodyKey="campaigns.notFoundBody"
      ctaTo="/campaigns"
      ctaLabel={copy.backToCampaigns}
    />
  )

  if (!hasValidId) {
    return notFoundView
  }

  if (campaignQuery.isPending) {
    return (
      <div className="space-y-4">
        <p className="text-xs font-semibold text-a1-muted">ID: {campaignId}</p>
        <StatePanel state="loading" skeletonCount={4} />
      </div>
    )
  }

  if (campaignQuery.isError) {
    if (isNotFoundError(campaignQuery.error)) {
      return notFoundView
    }

    return (
      <StatePanel
        state={classifyApiError(campaignQuery.error)}
        retryAfterSeconds={getRetryAfterSeconds(campaignQuery.error)}
        onRetry={() => void campaignQuery.refetch()}
      />
    )
  }

  const detail = campaignQuery.data
  if (!detail) {
    return null
  }

  const { campaign, pages, offers, status } = detail
  const evidenceOffersByOfferId = new Map<string, PublicOfferDto>()
  for (const offer of offers) evidenceOffersByOfferId.set(offer.offerId, offer)
  for (const query of evidencePageOfferQueries) {
    for (const offer of query.data?.offers ?? []) {
      evidenceOffersByOfferId.set(offer.offerId, offer)
    }
  }
  const evidenceOffers = Array.from(evidenceOffersByOfferId.values())
  const regionName = resolveCampaignRegionName(metaQuery.data, campaign, effectiveRegionId)
  const offerAsOf = detail.meta?.asOf ?? null
  const officialSourceUrl =
    campaign.coverEvidence?.sourceUrl ??
    pages.find((p) => p.sourceUrl !== null)?.sourceUrl ??
    offers.find((o) => o.evidence.some((e) => e.sourceUrl !== null))?.evidence[0]?.sourceUrl ??
    null

  const demoPages = demoBrochurePages(campaign.title)
  const displayPages =
    demoPages.length > 0
      ? pages.map((page, index) => ({ ...page, url: demoPages[index] ?? page.url }))
      : pages
  // The hint only renders where it points: the fullscreen entry exists.
  const showFullscreenCoach = !fullscreenCoachDismissed && displayPages.length > 0
  // Scope the `?bbox=` highlight to the page its evidence belongs to: when the
  // current page is one of the evidence pages keep highlighting it, otherwise
  // aim the highlight at the first evidence page so the viewer suppresses it
  // here. A manual bbox with no matching offer evidence stays on the current
  // page. While paginated detail offers are still resolving against per-page
  // offers (or a per-page request failed), suppress the highlight rather than
  // risk painting the wrong page.
  const highlightPageNos = parsedHighlightBbox
    ? resolveEvidencePageNos(displayPages, evidenceOffers, parsedHighlightBbox)
    : []
  const highlightPageNo: number | null | undefined = parsedHighlightBbox
    ? evidencePageOffersUnresolved && highlightPageNos.length === 0
      ? null
      : highlightPageNos.length === 0
        ? effectivePageNo
        : highlightPageNos.includes(effectivePageNo)
          ? effectivePageNo
          : highlightPageNos[0]
    : undefined
  const isNonCurrent = status !== 'current' || isStaleFixture
  // The public product reader resolves current and ended offers (expired
  // detail stays readable for reference) but has no upcoming/withdrawn
  // product state, so those campaign links would 404. Suppress the link while
  // keeping every product fact on cards and in the brochure panels (A1).
  const productDetailLinkEnabled = status === 'current' || status === 'ended'
  const displayPageNo = effectivePageNo
  const pageOffersLoading = pageOffersQuery.isPending && pageOffersQuery.fetchStatus !== 'idle'
  // Bridge with the matching slice of detail.offers. Page membership uses the
  // server's evidence page number (authoritative for the offer's source tile
  // page); the sha lookup is only for legacy payloads without page metadata,
  // so an offer with extra cross-page evidence rows stays on its printed page
  // (D1). With a complete detail payload this is the active page's offer set
  // too; otherwise it bridges the pending per-page request.
  const fallbackPageOffers = clampedActivePage
    ? offers.filter((offer) => offerBelongsToPage(offer, clampedActivePage))
    : []
  // The per-page endpoint is authoritative only when detail is paginated; a
  // complete detail payload supplies the active page directly.
  const activePageOffers = detailPageOffersComplete
    ? fallbackPageOffers
    : pageOffersQuery.isSuccess
      ? pageOffersQuery.data.offers
      : pageOffersLoading
        ? fallbackPageOffers
        : []
  // pageOfferCount is the exact public-page offer union (campaign.verifiedOfferCount
  // is not page-restricted), so the label is known as soon as detail loads and
  // never depends on the per-page fan-out.
  const productsTabLabel = t('campaigns.tabProductsCount', {
    count: detail.pageOfferCount,
  })
  const brochureTabLabel =
    pageCount > 1
      ? t('campaigns.tabBrochureNavCount', { pages: pageCount })
      : t('campaigns.tabBrochureNav')
  const tabs: Array<{ key: CampaignTabKey; id: string; panelId: string; label: string }> = [
    { key: 'brochure', id: brochureTabId, panelId: brochurePanelId, label: brochureTabLabel },
    { key: 'products', id: productsTabId, panelId: productsPanelId, label: productsTabLabel },
  ]
  const tabButtonClassName = (isActive: boolean) =>
    cn(
      'inline-flex min-h-[44px] items-center justify-center rounded-xl px-2 text-xs font-bold',
      isActive
        ? 'a1-berry-cta border border-a1-wash-on-dark-strong text-white'
        : 'text-a1-cream-2 transition-colors hover:bg-a1-wash-on-dark hover:text-a1-cream'
    )
  const renderOfferGrid = (offerList: readonly PublicOfferDto[]) => (
    <div className={isCompactCards ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-3'}>
      {offerList.map((offer) => (
        <OfferTile
          key={offer.offerId}
          offer={offer}
          asOf={offerAsOf}
          muted={isNonCurrent}
          productDetailLinkEnabled={productDetailLinkEnabled}
          showStoreFooter={false}
          inShopping={personal.isOfferInShopping(offer.offerId)}
          onToggleShopping={
            isNonCurrent ? undefined : (item) => void personal.toggleOfferInShopping(item)
          }
        />
      ))}
    </div>
  )
  // The dated-prior basis note lives in the hero (one note, not one per tile),
  // derived from the offers the active tab renders (products → all pages;
  // brochure → active page). The printed-basis note is retired (#1317).
  const basisOffers = activeTab === 'products' ? allOffers : activePageOffers
  const hasPriorReference = basisOffers.some(hasDatedPriorDiscount)

  return (
    <div className="space-y-6">
      {/* The back link and share button share one tight row above the hero.
          The 44px targets stay clear of the hero surface (4px gap) instead of
          overlapping its top edge (#1317). */}
      <div>
        <div className="relative z-10 -mt-2 mb-1 flex items-start justify-between gap-2">
          {/* Kembali is a direct link to the brochure list (owner refinement
              2027-01-01), never a history step: the tabs and pager push their
              own entries, so history.back() would land on this same page with
              a previous tab selected. Browser Back remains the entry-by-entry
              trail. */}
          <Link
            to="/campaigns"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] text-xs font-bold text-a1-cream-2 transition-colors hover:text-a1-gold-hi"
          >
            <ArrowLeft className="h-4 w-4 text-gold" aria-hidden="true" />
            <span>{copy.backToCampaigns}</span>
          </Link>
          {/* Owner refinement 2027-01-02: the fullscreen entry sits left of the
              share button as a matched 44px icon control — one entry to the
              fullscreen brochure per page (§1.9) — and a one-time coach mark
              teaches it on the first visit. */}
          <div className="relative flex shrink-0 items-start gap-2">
            {displayPages.length > 0 ? (
              <button
                type="button"
                data-testid="campaign-open-fullscreen"
                aria-label={t('campaigns.openFullscreen')}
                title={t('campaigns.openFullscreen')}
                onClick={() => {
                  dismissFullscreenCoach()
                  updateBrochureViewState({ fullscreen: true, popup: false })
                }}
                className="a1-secondary-cta inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl"
              >
                <Maximize2 className="h-5 w-5 shrink-0" aria-hidden="true" />
              </button>
            ) : null}
            <FullscreenCoachMark open={showFullscreenCoach} />
            <ShareButton
              label={t('share.buttonCampaign')}
              testId="campaign-share-button"
              payload={() =>
                buildCampaignSharePayload({
                  title: campaign.title,
                  storeName: campaign.storeName || campaign.retailerName,
                  validFrom: campaign.validFrom,
                  validUntilInclusive: campaign.validUntilInclusive,
                  offerCount: campaign.verifiedOfferCount,
                  locale,
                  url: currentShareUrl(locale),
                })
              }
            />
          </div>
        </div>

        {/* Coverage Header — A1 espresso hero with gold hairline, cream title and
            gold accents (#1163). */}
        <header className="a1-hero space-y-3 p-5">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StoreBadge
                retailerSlug={campaign.retailerSlug}
                retailerName={campaign.retailerName}
                label={campaign.retailerName}
                tone="a1"
              />
              <span className="text-xs font-bold text-a1-cream-2">
                {regionName ?? t('nav.allRegions')}
              </span>
            </div>
            <h1 className="font-display text-xl font-bold tracking-tight text-a1-cream sm:text-[2rem]">
              {campaign.title}
            </h1>
          </div>

          <div className="relative z-10 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-semibold text-a1-cream-2">
            {campaign.validFrom && campaign.validUntilInclusive ? (
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
                <span>
                  {formatWibDateRange(campaign.validFrom, campaign.validUntilInclusive, locale)}
                </span>
              </span>
            ) : null}
            {hasPriorReference ? (
              <span className="text-a1-muted">{t('truth.discountBasisPriorUndated')}</span>
            ) : null}
          </div>

          {/* Owner refinement 2027-01-01: the ended note lives inside the hero
              (the standalone "Promo ini berakhir…" banner below duplicated it). */}
          {status === 'ended' ? (
            <p className="relative z-10 inline-flex items-center gap-1.5 text-xs font-semibold text-a1-cream-2">
              <Archive className="h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
              <span>{t('states.expired.heroArchive')}</span>
            </p>
          ) : null}
        </header>
      </div>

      {/* Temporal / Verification Status Banners — "ended" is announced inside
          the hero above (owner refinement 2027-01-01). */}
      {status === 'upcoming' ? <StatusBanner status="upcoming" date={campaign.validFrom} /> : null}
      {status === 'withdrawn' ? <StatusBanner status="withdrawn" /> : null}
      {isStaleFixture ? <StatusBanner status="stale" checkedAt={campaign.createdAt} /> : null}

      {/* Tab Switcher — A1 espresso track with a berry gradient active cell.
          Shown at every width: the 520px app column cannot fit a side-by-side
          reader with full-width 44px pager and brochure controls (#1163). */}
      <div
        role="tablist"
        aria-label={campaign.title}
        className="a1-panel-dark grid grid-cols-2 gap-2 rounded-2xl p-1.5"
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.key
          return (
            <button
              key={tab.key}
              ref={(node) => {
                tabRefs.current[tab.key] = node
              }}
              id={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={tab.panelId}
              tabIndex={isActive ? 0 : -1}
              onClick={() => selectTab(tab.key)}
              onKeyDown={(event) => handleTabKeyDown(event, tab.key)}
              className={tabButtonClassName(isActive)}
            >
              {tab.label}
            </button>
          )
        })}
      </div>

      {/* Workspace: the active tab panel gets the full column width at every
          breakpoint so the brochure viewer and pager keep 44px controls (#1163). */}
      <div className="space-y-6">
        <div
          id={productsPanelId}
          role="tabpanel"
          aria-labelledby={productsTabId}
          hidden={activeTab !== 'products'}
          className="space-y-4"
        >
          {activeTab === 'products' ? (
            allOffersFailedQuery ? (
              <StatePanel
                state={classifyApiError(allOffersFailedQuery.error)}
                retryAfterSeconds={getRetryAfterSeconds(allOffersFailedQuery.error)}
                onRetry={() => {
                  void Promise.all(
                    allPageOfferQueries
                      .filter((query) => query.isError)
                      .map((query) => query.refetch())
                  )
                }}
              />
            ) : allOffersPending ? (
              <StatePanel state="loading" skeletonCount={4} />
            ) : allOffers.length === 0 ? (
              // One honest empty message for every status: a non-current
              // brochure still lists its products (they render muted), so the
              // old "inactive brochure" notice described a behavior that does
              // not exist (owner refinement 2027-01-02).
              <div className="a1-panel rounded-2xl p-5 text-sm font-semibold text-ink-2">
                {copy.campaignNoOffersYet}
              </div>
            ) : (
              renderOfferGrid(allOffers)
            )
          ) : null}
        </div>

        <div
          id={brochurePanelId}
          role="tabpanel"
          aria-labelledby={brochureTabId}
          hidden={activeTab !== 'brochure'}
          className="space-y-3"
        >
          {activeTab === 'brochure' ? (
            <BrochureViewer
              campaignTitle={campaign.title}
              storeName={campaign.storeName}
              retailerName={campaign.retailerName}
              pages={displayPages}
              officialSourceUrl={officialSourceUrl}
              activePageNo={displayPageNo}
              onPageChange={(nextPageNo) =>
                updateViewSearch({
                  view: 'brochure',
                  page: nextPageNo,
                  fullscreen: search.fullscreen,
                })
              }
              highlightBbox={parsedHighlightBbox}
              highlightPageNo={highlightPageNo}
              pageOffers={activePageOffers}
              personal={personal}
              muted={isNonCurrent}
              productDetailLinkEnabled={productDetailLinkEnabled}
              fullscreenRequested={hydrated && search.fullscreen === 1}
              popupRequested={hydrated && search.popup === 1}
              onViewStateChange={updateBrochureViewState}
            />
          ) : null}
        </div>
      </div>
    </div>
  )
}
