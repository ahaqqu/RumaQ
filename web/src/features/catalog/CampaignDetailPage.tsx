import { useEffect, useId, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { ArrowLeft, Calendar, ExternalLink, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { parseEvidenceBbox } from '../../components/BrochureCropPreview'
import { OfferTile } from '../../components/OfferTile'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { useCardMode } from '../../lib/card-mode'
import { usePersonalActions } from '../../lib/personal-actions'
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
import { StoreBadge } from '../../components/StoreBadge'
import { demoBrochurePages } from '../../lib/demo-brochures'
import { getCatalogCopy } from './catalog-copy'
import {
  getRetryAfterSeconds,
  isNotFoundError,
  resolveEffectiveRegionId,
  resolveRegionName,
} from './catalog-utils'

export interface CampaignDetailSearch {
  view?: 'items' | 'brochure'
  page?: number
  bbox?: string
}

export interface CampaignDetailPageProps {
  campaignId: string
  search: CampaignDetailSearch
}

/**
 * Returns the offer's discount basis only when OfferTile renders a struck reference
 * and a discount pill for it (same shelf-first price rule as the old ConditionBadges).
 */
function discountedOfferBasis(
  offer: PublicOfferDto
): 'printed_original' | 'dated_prior_approved' | null {
  if (!offer.referenceBasis || !offer.referenceAmount) {
    return null
  }
  const primaryAmount =
    offer.prices.find((price) => price.basis === 'shelf')?.amount ??
    offer.prices.find((price) => price.basis === 'member')?.amount ??
    null
  if (primaryAmount === null) {
    return null
  }
  return computeOfferDiscountPercent(primaryAmount, offer.referenceAmount) !== null
    ? offer.referenceBasis
    : null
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

  const itemsTabId = useId()
  const brochureTabId = useId()
  const itemsPanelId = useId()
  const brochurePanelId = useId()

  const metaQuery = useQuery({
    ...publicMetaQueryOptions(),
    staleTime: activeFixture ? 0 : 60_000,
  })
  const campaignQuery = useQuery({
    ...publicCampaignQueryOptions(campaignId, { regionId }),
    staleTime: activeFixture ? 0 : 30_000,
  })

  const effectiveRegionId = resolveEffectiveRegionId(metaQuery.data, regionId)
  const regionName = resolveRegionName(metaQuery.data, effectiveRegionId)
  const personal = usePersonalActions(effectiveRegionId)
  const isStaleFixture = activeFixture === 'stale'

  // The route validator returns bbox explicitly, so the router merge
  // overwrites a rejected raw value with undefined; this guard is defense in
  // depth for direct component callers.
  const bbox = typeof search.bbox === 'string' ? search.bbox : undefined
  const activeTab: 'items' | 'brochure' = search.view === 'brochure' ? 'brochure' : 'items'
  const activePageNo = search.page && search.page >= 1 ? search.page : 1
  const parsedHighlightBbox = bbox
    ? parseEvidenceBbox(bbox.split(',').map((s) => Number(s.trim())))
    : null

  const campaignPages = campaignQuery.data?.pages ?? []
  const clampedPageIndex = clampPageIndex(activePageNo, campaignPages.length)
  const clampedActivePage = campaignPages[clampedPageIndex] ?? null
  const effectivePageNo = clampedActivePage?.pageNo ?? 1
  // A page past the end of the campaign's page list still renders the clamped
  // page; track that so the URL can follow the visible page once data is known.
  const activePageOutOfRange = clampedPageIndex !== activePageNo - 1
  const canonicalPageTargetRef = useRef<string | null>(null)
  const pageOffersQuery = useQuery({
    ...publicCampaignPageOffersQueryOptions(campaignId, clampedActivePage?.pageNo ?? activePageNo, {
      regionId,
    }),
    enabled: campaignPages.length > 0 && clampedActivePage !== null,
    staleTime: activeFixture ? 0 : 30_000,
  })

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
    void navigate({
      to: '/campaigns/$campaignId',
      params: { campaignId },
      search: {
        ...(next.view === 'brochure' ? { view: 'brochure' as const } : {}),
        ...(next.page && next.page > 1 ? { page: next.page } : {}),
        ...((next.bbox ?? bbox) ? { bbox: next.bbox ?? bbox } : {}),
      },
    })
  }

  if (campaignQuery.isPending) {
    return (
      <div className="space-y-4">
        <p className="text-xs font-semibold text-ink-3">ID: {campaignId}</p>
        <StatePanel state="loading" skeletonCount={4} />
      </div>
    )
  }

  if (campaignQuery.isError) {
    if (isNotFoundError(campaignQuery.error)) {
      return (
        <section className="rounded-2xl border border-line-2 bg-surface p-6">
          <h1 className="font-display text-2xl font-bold text-ink">
            {t('campaigns.notFoundTitle')}
          </h1>
          <p className="mt-2 text-sm text-ink-2">{t('campaigns.notFoundBody')}</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              to="/campaigns"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-4 text-sm font-bold text-white hover:bg-berry-deep"
            >
              {copy.backToCampaigns}
            </Link>
            <Link
              to="/"
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
            >
              {t('common.backHome')}
            </Link>
          </div>
        </section>
      )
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
  const isNonCurrent = status !== 'current' || isStaleFixture
  // One page-count source for the product tab label, pager bounds and visibility.
  const pageCount = displayPages.length
  // Label keeps "page 1/1" for a campaign with no embedded pages; the pager hides.
  const labelPageCount = pageCount > 0 ? pageCount : 1
  // Brochure tab copy keeps its campaign page-count fallback when pages are not embedded yet.
  const brochureTabPageCount = pageCount > 0 ? pageCount : campaign.pageCount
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
  // The per-card discount basis moved to the brochure header (one note, not one per tile),
  // derived from the offers that actually show a computable discount on the active page.
  const hasDiscountedBasis = (basis: 'printed_original' | 'dated_prior_approved') =>
    activePageOffers.some((offer) => discountedOfferBasis(offer) === basis)
  const hasPrintedReference = hasDiscountedBasis('printed_original')
  const hasPriorReference = hasDiscountedBasis('dated_prior_approved')

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/campaigns"
          className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-bold text-ink-2 hover:text-berry-deep"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{copy.backToCampaigns}</span>
        </Link>
      </div>

      {/* Coverage Header */}
      <header className="space-y-3 rounded-2xl border border-line-2 bg-surface p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <StoreBadge
                retailerSlug={campaign.retailerSlug}
                retailerName={campaign.retailerName}
                label={campaign.retailerName}
              />
              <span className="text-xs font-bold text-ink-2">
                {regionName ?? t('nav.allRegions')}
              </span>
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-[2rem]">
              {campaign.title}
            </h1>
          </div>

          {officialSourceUrl ? (
            <a
              href={officialSourceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-berry-deep hover:bg-surface-2"
            >
              <span>{t('common.openOfficialSource')}</span>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-semibold text-ink-2">
          {campaign.validFrom && campaign.validUntilInclusive ? (
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="h-4 w-4 shrink-0 text-ink-3" aria-hidden="true" />
              <span>
                {formatWibDateRange(campaign.validFrom, campaign.validUntilInclusive, locale)}
              </span>
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-ink" aria-hidden="true" />
            <span>{t('truth.campaignCoverage', { count: campaign.verifiedOfferCount })}</span>
          </span>
          <span className="text-ink-3">
            {t('truth.lastChecked', {
              checkedAt: formatWibDateTime(campaign.createdAt, locale),
            })}
          </span>
          {hasPrintedReference ? (
            <span className="text-ink-3">{t('truth.discountBasisPrinted')}</span>
          ) : null}
          {hasPriorReference ? (
            <span className="text-ink-3">{t('truth.discountBasisPriorUndated')}</span>
          ) : null}
        </div>
      </header>

      {/* Temporal / Verification Status Banners */}
      {status === 'upcoming' ? <StatusBanner status="upcoming" date={campaign.validFrom} /> : null}
      {status === 'ended' ? (
        <StatusBanner status="expired" date={campaign.validUntilInclusive ?? campaign.validUntil} />
      ) : null}
      {status === 'withdrawn' ? <StatusBanner status="withdrawn" /> : null}
      {isStaleFixture ? <StatusBanner status="stale" checkedAt={campaign.createdAt} /> : null}

      {/* Mobile/Tablet (<1024px) Tab Switcher */}
      <div
        role="tablist"
        aria-label={campaign.title}
        className="grid grid-cols-2 gap-2 rounded-2xl border border-line bg-surface-2 p-1.5 lg:hidden"
      >
        <button
          id={itemsTabId}
          type="button"
          role="tab"
          aria-selected={activeTab === 'items'}
          aria-controls={itemsPanelId}
          onClick={() => updateViewSearch({ view: 'items', page: activePageNo })}
          className={cn(
            'inline-flex min-h-[44px] items-center justify-center rounded-xl px-3 text-xs font-bold transition-colors',
            activeTab === 'items'
              ? 'bg-dark text-ink-on-dark'
              : 'text-ink-2 hover:bg-surface hover:text-ink'
          )}
        >
          {tabItemsLabel}
        </button>
        <button
          id={brochureTabId}
          type="button"
          role="tab"
          aria-selected={activeTab === 'brochure'}
          aria-controls={brochurePanelId}
          onClick={() => updateViewSearch({ view: 'brochure', page: activePageNo })}
          className={cn(
            'inline-flex min-h-[44px] items-center justify-center rounded-xl px-3 text-xs font-bold transition-colors',
            activeTab === 'brochure'
              ? 'bg-dark text-ink-on-dark'
              : 'text-ink-2 hover:bg-surface hover:text-ink'
          )}
        >
          {t('campaigns.tabBrochure', { pages: brochureTabPageCount })}
        </button>
      </div>

      {/* Responsive Split Workspace: tabbed on <1024px, side-by-side on >=1024px */}
      <div className="lg:grid lg:grid-cols-12 lg:items-start lg:gap-6">
        <div
          id={itemsPanelId}
          role="region"
          aria-labelledby={itemsTabId}
          className={cn('space-y-4 lg:col-span-7', activeTab !== 'items' && 'hidden lg:block')}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-xl font-bold text-ink">{tabItemsLabel}</h2>
            {pageCount > 0 ? (
              <BrochurePager
                activePageNo={displayPageNo}
                totalPages={pageCount}
                onPageChange={(nextPageNo) =>
                  updateViewSearch({ view: activeTab, page: nextPageNo })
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
            <div className="rounded-2xl border border-line-2 bg-surface p-5 text-sm text-ink-2">
              {status !== 'current' ? copy.campaignArchivedNotice : copy.campaignNoOffersYet}
            </div>
          ) : (
            <div className={isCompactCards ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-3'}>
              {activePageOffers.map((offer) => (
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
          )}
        </div>

        <div
          id={brochurePanelId}
          aria-labelledby={brochureTabId}
          className={cn('space-y-3 lg:col-span-5', activeTab !== 'brochure' && 'hidden lg:block')}
        >
          <h2 className="font-display text-xl font-bold text-ink">
            {t('campaigns.tabBrochure', { pages: brochureTabPageCount })}
          </h2>
          <BrochureViewer
            campaignTitle={campaign.title}
            storeName={campaign.storeName}
            retailerName={campaign.retailerName}
            pages={displayPages}
            officialSourceUrl={officialSourceUrl}
            activePageNo={activePageNo}
            onPageChange={(nextPageNo) => updateViewSearch({ view: 'brochure', page: nextPageNo })}
            highlightBbox={parsedHighlightBbox}
            pageOffers={activePageOffers}
            personal={personal}
            muted={isNonCurrent}
          />
        </div>
      </div>
    </div>
  )
}
