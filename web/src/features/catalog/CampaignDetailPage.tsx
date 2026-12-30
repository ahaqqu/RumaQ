import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { ArrowLeft, Calendar, ExternalLink, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { parseEvidenceBbox } from '../../components/BrochureCropPreview'
import { OfferTile } from '../../components/OfferTile'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { useCardMode } from '../../lib/card-mode'
import { useNavBack } from '../../lib/nav-origin'
import { normalizeDetailTitleName, useDocumentTitle } from '../../lib/page-titles'
import { usePersonalActions } from '../../lib/personal-actions'
import { withPreservedQueryParams } from '../../lib/query-params'
import { isUuid } from '../../lib/search-params'
import {
  publicCampaignPageOffersQueryOptions,
  publicCampaignQueryOptions,
  publicMetaQueryOptions,
} from '../../lib/public-queries'
import {
  computeOfferDiscountPercent,
  formatWibDateRange,
  formatWibDateTime,
} from '../../lib/truth-formatters'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import { BrochureViewer } from './BrochureViewer'
import { BrochurePager, clampPageIndex } from './BrochurePager'
import { resolveEvidencePageNos } from './brochure-evidence'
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
  view?: 'items' | 'all' | 'brochure'
  page?: number
  bbox?: string
}

type CampaignTabKey = 'all' | 'items' | 'brochure'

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
  const { regionId, activeFixture } = useAppShell()
  const isCompactCards = useCardMode() === 'compact'
  const navBack = useNavBack({ fallbackTo: '/campaigns', fallbackLabel: copy.backToCampaigns })

  const itemsTabId = useId()
  const allTabId = useId()
  const brochureTabId = useId()
  const itemsPanelId = useId()
  const allPanelId = useId()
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

  // The route validator returns bbox explicitly, so the router merge
  // overwrites a rejected raw value with undefined; this guard is defense in
  // depth for direct component callers.
  const bbox = typeof search.bbox === 'string' ? search.bbox : undefined
  const activePageNo = search.page && search.page >= 1 ? search.page : 1
  const parsedHighlightBbox = bbox
    ? parseEvidenceBbox(bbox.split(',').map((s) => Number(s.trim())))
    : null

  const campaignPages = campaignQuery.data?.pages ?? []
  // One page-count source for tab visibility, pager bounds and the item headings.
  const pageCount = campaignPages.length
  const showAllTab = pageCount > 1
  const activeTab: CampaignTabKey =
    search.view === 'brochure' ? 'brochure' : search.view === 'all' && showAllTab ? 'all' : 'items'
  // Roving-focus refs for the WAI-ARIA tabs pattern (#1129).
  const tabRefs = useRef<Partial<Record<CampaignTabKey, HTMLButtonElement | null>>>({})
  const tabs: Array<{ key: CampaignTabKey; id: string; panelId: string; label: string }> = [
    ...(showAllTab
      ? [{ key: 'all' as const, id: allTabId, panelId: allPanelId, label: t('campaigns.tabAll') }]
      : []),
    { key: 'items', id: itemsTabId, panelId: itemsPanelId, label: t('campaigns.tabProducts') },
    {
      key: 'brochure',
      id: brochureTabId,
      panelId: brochurePanelId,
      label: t('campaigns.tabBrochureNav'),
    },
  ]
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
    enabled: campaignPages.length > 0 && clampedActivePage !== null,
    staleTime: activeFixture ? 0 : 30_000,
  })
  // The "Semua" tab loads every brochure page's offers in parallel so the
  // reader can browse all products without stepping through the pager.
  const allPageOfferQueries = useQueries({
    queries:
      activeTab === 'all' && campaignPages.length > 0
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
      view: next.view === 'brochure' ? 'brochure' : next.view === 'all' ? 'all' : undefined,
      page: next.page && next.page > 1 ? next.page : undefined,
      bbox: next.bbox,
    }
    void navigate({
      to: '/campaigns/$campaignId',
      params: { campaignId },
      search: (prev: CampaignDetailSearch & Record<string, unknown>) =>
        withPreservedQueryParams(prev, owned),
    })
  }

  const selectTab = (key: CampaignTabKey) => {
    if (key === activeTab) {
      return
    }
    updateViewSearch({ view: key, page: activePageNo })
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
    const currentIndex = tabs.findIndex((tab) => tab.key === currentKey)
    if (currentIndex < 0) {
      return
    }
    let nextIndex: number
    switch (event.key) {
      case 'ArrowRight':
        nextIndex = (currentIndex + 1) % tabs.length
        break
      case 'ArrowLeft':
        nextIndex = (currentIndex - 1 + tabs.length) % tabs.length
        break
      case 'Home':
        nextIndex = 0
        break
      case 'End':
        nextIndex = tabs.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    const nextTab = tabs[nextIndex]
    if (!nextTab) {
      return
    }
    selectTab(nextTab.key)
    tabRefs.current[nextTab.key]?.focus()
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
  // Label keeps "page 1/1" for a campaign with no embedded pages; the pager hides.
  const labelPageCount = pageCount > 0 ? pageCount : 1
  const displayPageNo = effectivePageNo
  const pageOffersLoading = pageOffersQuery.isPending && pageOffersQuery.fetchStatus !== 'idle'
  const pageOffersFailed = pageOffersQuery.isError
  // While the page endpoint is pending, bridge with the matching slice of detail.offers
  // approximated by evidence hash (bbox may be null when a tile has no crop box).
  const fallbackPageOffers = clampedActivePage
    ? offers.filter((offer) =>
        offer.evidence.some((e) => e.sha256Hex === clampedActivePage.sha256Hex)
      )
    : []
  // The per-page endpoint is authoritative; the fallback only bridges the pending state.
  const activePageOffers = pageOffersQuery.isSuccess
    ? pageOffersQuery.data.offers
    : pageOffersLoading
      ? fallbackPageOffers
      : []
  const showOfferCount =
    pageOffersQuery.isSuccess || (pageOffersLoading && fallbackPageOffers.length > 0)
  const tabItemsLabel = showOfferCount
    ? t('campaigns.tabItems', {
        count: activePageOffers.length,
        page: displayPageNo,
        pages: labelPageCount,
      })
    : t('campaigns.tabItemsLoading', {
        page: displayPageNo,
        pages: labelPageCount,
      })
  const allOffersHeading =
    allOffersPending || allOffersFailedQuery
      ? t('campaigns.allProductsHeadingLoading')
      : t('campaigns.allProductsHeading', { count: allOffers.length })
  const brochureHeading =
    pageCount > 0
      ? t('campaigns.brochureHeading', { page: displayPageNo, pages: pageCount })
      : t('campaigns.brochureHeadingNoPages')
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
          showStoreFooter={false}
          inShopping={personal.isOfferInShopping(offer.offerId)}
          onToggleShopping={
            isNonCurrent ? undefined : (item) => void personal.toggleOfferInShopping(item)
          }
        />
      ))}
    </div>
  )
  // The dated-prior basis note moved to the brochure header (one note, not one per
  // tile), derived from the offers the active tab renders (Semua → all pages; others
  // → active page). The printed-basis note is retired (#1317).
  const basisOffers = activeTab === 'all' ? allOffers : activePageOffers
  const hasPriorReference = basisOffers.some(hasDatedPriorDiscount)

  return (
    <div className="space-y-6">
      {/* The back link and hero share one tight stack: the 44px touch target
          overlaps the hero's top padding by 4px so the visible gap stays ~10px
          while the target stays 44×44px (#1317). */}
      <div>
        <div className="relative z-10 -mb-1">
          {navBack.kind === 'history' ? (
            <button
              type="button"
              onClick={navBack.go}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] text-xs font-bold text-a1-cream-2 transition-colors hover:text-a1-gold-hi"
            >
              <ArrowLeft className="h-4 w-4 text-gold" aria-hidden="true" />
              <span>{t(navBack.labelKey)}</span>
            </button>
          ) : (
            <Link
              to={navBack.to}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] text-xs font-bold text-a1-cream-2 transition-colors hover:text-a1-gold-hi"
            >
              <ArrowLeft className="h-4 w-4 text-gold" aria-hidden="true" />
              <span>{navBack.label ?? t(navBack.labelKey)}</span>
            </Link>
          )}
        </div>

        {/* Coverage Header — A1 espresso hero with gold hairline, cream title and
            gold accents (#1163). */}
        <header className="a1-hero space-y-3 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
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
              <h1 className="font-display text-2xl font-bold tracking-tight text-a1-cream sm:text-[2rem]">
                {campaign.title}
              </h1>
            </div>

            <div className="flex items-center gap-2">
              {officialSourceUrl ? (
                <a
                  href={officialSourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="a1-secondary-cta inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-bold text-a1-cream"
                >
                  <span>{t('common.openOfficialSource')}</span>
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              ) : null}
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

          <div className="relative z-10 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-semibold text-a1-cream-2">
            {campaign.validFrom && campaign.validUntilInclusive ? (
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
                <span>
                  {formatWibDateRange(campaign.validFrom, campaign.validUntilInclusive, locale)}
                </span>
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 shrink-0 text-a1-gold-hi" aria-hidden="true" />
              <span>{t('truth.campaignCoverage', { count: campaign.verifiedOfferCount })}</span>
            </span>
            <span className="text-a1-muted">
              {t('truth.lastChecked', {
                checkedAt: formatWibDateTime(campaign.createdAt, locale),
              })}
            </span>
            {hasPriorReference ? (
              <span className="text-a1-muted">{t('truth.discountBasisPriorUndated')}</span>
            ) : null}
          </div>
        </header>
      </div>

      {/* Temporal / Verification Status Banners */}
      {status === 'upcoming' ? <StatusBanner status="upcoming" date={campaign.validFrom} /> : null}
      {status === 'ended' ? (
        <StatusBanner status="expired" date={campaign.validUntilInclusive ?? campaign.validUntil} />
      ) : null}
      {status === 'withdrawn' ? <StatusBanner status="withdrawn" /> : null}
      {isStaleFixture ? <StatusBanner status="stale" checkedAt={campaign.createdAt} /> : null}

      {/* Tab Switcher — A1 espresso track with a berry gradient active cell.
          Shown at every width: the 520px app column cannot fit a side-by-side
          reader with full-width 44px pager and brochure controls (#1163). */}
      <div
        role="tablist"
        aria-label={campaign.title}
        className={cn(
          'a1-panel-dark grid gap-2 rounded-2xl p-1.5',
          showAllTab ? 'grid-cols-3' : 'grid-cols-2'
        )}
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
          id={itemsPanelId}
          role="tabpanel"
          aria-labelledby={itemsTabId}
          hidden={activeTab !== 'items'}
          className="space-y-4"
        >
          {activeTab === 'items' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-xl font-bold tracking-[-0.2px] text-a1-cream">
                  {tabItemsLabel}
                </h2>
                {pageCount > 0 ? (
                  <BrochurePager
                    activePageNo={displayPageNo}
                    totalPages={pageCount}
                    onPageChange={(nextPageNo) =>
                      updateViewSearch({ view: 'items', page: nextPageNo })
                    }
                    ariaLabel={t('campaigns.itemsPagerLabel')}
                    testId="campaign-items-pager"
                  />
                ) : null}
              </div>

              {pageOffersFailed ? (
                <StatePanel
                  state={classifyApiError(pageOffersQuery.error)}
                  retryAfterSeconds={getRetryAfterSeconds(pageOffersQuery.error)}
                  onRetry={() => void pageOffersQuery.refetch()}
                />
              ) : pageOffersLoading && activePageOffers.length === 0 ? (
                <StatePanel state="loading" skeletonCount={4} />
              ) : activePageOffers.length === 0 ? (
                <div className="a1-panel rounded-2xl p-5 text-sm font-semibold text-ink-2">
                  {status !== 'current' ? copy.campaignArchivedNotice : copy.campaignNoOffersYet}
                </div>
              ) : (
                renderOfferGrid(activePageOffers)
              )}
            </>
          ) : null}
        </div>

        {showAllTab ? (
          <div
            id={allPanelId}
            role="tabpanel"
            aria-labelledby={allTabId}
            hidden={activeTab !== 'all'}
            className="space-y-4"
          >
            {activeTab === 'all' ? (
              <>
                <h2 className="font-display text-xl font-bold tracking-[-0.2px] text-a1-cream">
                  {allOffersHeading}
                </h2>
                {allOffersFailedQuery ? (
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
                  <div className="a1-panel rounded-2xl p-5 text-sm font-semibold text-ink-2">
                    {status !== 'current' ? copy.campaignArchivedNotice : copy.campaignNoOffersYet}
                  </div>
                ) : (
                  renderOfferGrid(allOffers)
                )}
              </>
            ) : null}
          </div>
        ) : null}

        <div
          id={brochurePanelId}
          role="tabpanel"
          aria-labelledby={brochureTabId}
          hidden={activeTab !== 'brochure'}
          className="space-y-3"
        >
          {activeTab === 'brochure' ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-xl font-bold tracking-[-0.2px] text-a1-cream">
                  {brochureHeading}
                </h2>
                {pageCount > 0 ? (
                  <BrochurePager
                    activePageNo={displayPageNo}
                    totalPages={pageCount}
                    onPageChange={(nextPageNo) =>
                      updateViewSearch({ view: 'brochure', page: nextPageNo })
                    }
                    ariaLabel={t('campaigns.brochurePagerLabel')}
                    testId="campaign-brochure-pager"
                  />
                ) : null}
              </div>
              <BrochureViewer
                campaignTitle={campaign.title}
                storeName={campaign.storeName}
                retailerName={campaign.retailerName}
                pages={displayPages}
                officialSourceUrl={officialSourceUrl}
                activePageNo={displayPageNo}
                onPageChange={(nextPageNo) =>
                  updateViewSearch({ view: 'brochure', page: nextPageNo })
                }
                highlightBbox={parsedHighlightBbox}
                highlightPageNo={highlightPageNo}
                pageOffers={activePageOffers}
                personal={personal}
                muted={isNonCurrent}
              />
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}
