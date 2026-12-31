import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import {
  ArrowLeft,
  BookOpen,
  Calendar,
  Check,
  Flag,
  Heart,
  ListChecks,
  Package,
  ShoppingBasket,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { BrochureCropPreview, parseEvidenceBbox } from '../../components/BrochureCropPreview'
import { ConditionBadges } from '../../components/ConditionBadges'
import { ModalDialog } from '../../components/ModalDialog'
import { PriceDisplay } from '../../components/PriceDisplay'
import { ShoppingListPickerModal } from '../../components/ShoppingListPickerModal'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import { StoreBadge } from '../../components/StoreBadge'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { resolveProductHeroImage } from '../../lib/card-image'
import { cn } from '../../lib/cn'
import { useNavBack } from '../../lib/nav-origin'
import { normalizeDetailTitleName, useDocumentTitle } from '../../lib/page-titles'
import { usePasarArea } from '../../lib/pasar-area'
import { usePersonalActions } from '../../lib/personal-actions'
import { retailerShortName } from '../../lib/retailer-short-name'
import { isUuid } from '../../lib/search-params'
import { showShoppingAssignmentToast } from '../../lib/shopping-toast'
import {
  publicMetaQueryOptions,
  publicProductQueryOptions,
  useReportOfferIssueMutation,
  type OfferIssueReason,
} from '../../lib/public-queries'
import {
  computeOfferDiscountPercent,
  formatProductBrandName,
  formatProductDescriptor,
  formatProductTitle,
  formatWibDate,
  formatWibDateRange,
} from '../../lib/truth-formatters'
import { formatCategorySlugLabel, getCatalogCopy } from './catalog-copy'
import { ShareButton } from '../share/ShareButton'
import { ProductMarketBenchmarkPanel } from '../pasar/ProductMarketBenchmarkPanel'
import {
  buildProductSharePayload,
  currentShareUrl,
  type SharePriceBasis,
} from '../share/share-payload'
import {
  normalizeEvidencePageNo,
  selectBrochureEvidence,
  selectOfferProofEvidence,
  selectOfferProofTileUrl,
} from './brochure-evidence'
import { DetailNotFoundPanel } from './DetailNotFoundPanel'
import {
  getRetryAfterSeconds,
  isCheapestComparableOffer,
  isNotFoundError,
  resolveCheapestOffer,
  resolveEffectiveRegionId,
  resolveLastCheckedAt,
} from './catalog-utils'

export interface ProductDetailPageProps {
  productId: string
}

const REPORT_REASONS: readonly OfferIssueReason[] = [
  'wrong_price',
  'wrong_name',
  'wrong_image',
  'wrong_category',
  'expired_or_unavailable',
  'wrong_condition',
  'other',
]

/**
 * Canonical Product Detail (/products/:productId) showing identity, all current verified offers
 * across overlapping campaigns, separate shelf/member prices, direct brochure evidence links,
 * and honest expired/withdrawn archive states (zero fabricated price history charts).
 */
export function ProductDetailPage({ productId }: ProductDetailPageProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)
  const { regionId, activeFixture } = useAppShell()
  const pasarArea = usePasarArea()
  const [failedHeroImageUrls, setFailedHeroImageUrls] = useState<ReadonlySet<string>>(new Set())
  const [failedProofTileUrl, setFailedProofTileUrl] = useState<string | null>(null)
  const navBack = useNavBack()
  const [cropDialogOfferId, setCropDialogOfferId] = useState<string | null>(null)
  const [listPickerOffer, setListPickerOffer] = useState<PublicOfferDto | null>(null)
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(null)
  const [stickyState, setStickyState] = useState<{ key: string; visible: boolean } | null>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const [reportTargetOffer, setReportTargetOffer] = useState<{
    offerId: string
    offerVersionId: string
  } | null>(null)
  const [reportReason, setReportReason] = useState<OfferIssueReason>('wrong_price')
  const [reportNotes, setReportNotes] = useState('')
  const [reportSubmitted, setReportSubmitted] = useState(false)
  const reportMutation = useReportOfferIssueMutation()

  const openReportDialog = (offer: PublicOfferDto) => {
    reportMutation.reset()
    setReportReason('wrong_price')
    setReportNotes('')
    setReportSubmitted(false)
    setReportTargetOffer({ offerId: offer.offerId, offerVersionId: offer.offerVersionId })
  }

  const closeReportDialog = () => {
    setReportTargetOffer(null)
    setReportSubmitted(false)
    reportMutation.reset()
  }

  const handleSubmitReport = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!reportTargetOffer) return
    try {
      await reportMutation.mutateAsync({
        offerId: reportTargetOffer.offerId,
        body: {
          reason: reportReason,
          notes: reportNotes.trim() ? reportNotes.trim().slice(0, 500) : null,
          offerVersionId: reportTargetOffer.offerVersionId,
        },
      })
      setReportSubmitted(true)
    } catch {
      // Handled via reportMutation.error
    }
  }

  // A malformed path ID can never resolve: skip the API request (the server
  // rejects it as a 400) and render the localized not-found page instead of
  // an outage (#1124). The SSR invalid-id path renders this same component.
  // Fixture-mode routes use short demo IDs (`p1`); only the live API validates
  // UUID path params, so fixtures keep rendering their detail data.
  const hasValidId = isUuid(productId) || activeFixture !== null

  const metaQuery = useQuery({
    ...publicMetaQueryOptions(),
    staleTime: activeFixture ? 0 : 60_000,
  })
  const productQuery = useQuery({
    ...publicProductQueryOptions(productId, { regionId, area: pasarArea }),
    staleTime: activeFixture ? 0 : 30_000,
    enabled: hasValidId,
    // A hydrating 404 is definitive; don't refetch it on mount (which would
    // log a failed request right after a clean hydration). Other errors keep
    // TanStack's default retry-on-mount behavior.
    retryOnMount: (query) => !isNotFoundError(query.state.error),
  })

  // Human page title from the loaded product name (#1134); never the raw UUID.
  const productTitleName = normalizeDetailTitleName(productQuery.data?.product.name)
  const productPageTitle =
    !hasValidId || (productQuery.isError && isNotFoundError(productQuery.error))
      ? t('pageTitles.productNotFound')
      : productTitleName
        ? t('pageTitles.withName', { name: productTitleName })
        : t('pageTitles.product')
  useDocumentTitle(productPageTitle)

  const effectiveRegionId = resolveEffectiveRegionId(metaQuery.data, regionId)
  const lastCheckedAt = resolveLastCheckedAt(metaQuery.data, effectiveRegionId)
  const personal = usePersonalActions(effectiveRegionId)
  const isStaleFixture = activeFixture === 'stale'

  const detailData = productQuery.data
  const offerList = detailData?.currentOffers ?? []
  const selectedOffer =
    offerList.find((offer) => offer.offerId === selectedOfferId) ?? resolveCheapestOffer(offerList)
  const isNonCurrent = detailData ? detailData.status !== 'current' || isStaleFixture : true
  const stickyKey =
    detailData && selectedOffer ? `${detailData.product.id}:${selectedOffer.offerId}` : null
  const stickyVisible = Boolean(
    stickyKey && !isNonCurrent && stickyState?.key === stickyKey && stickyState.visible
  )

  // First IntersectionObserver use in web/src: dock the sticky bar only after the
  // price-block sentinel has scrolled out above the viewport (#1003 §4). On a
  // short viewport the page's whole scroll range cannot move the sentinel strictly
  // above the top edge (390×640 A1 snapshot: 92px scrollable, sentinel at 270px), so
  // dock as soon as the page is scrolled instead (#1085). The trigger is
  // re-evaluated when the viewport or content height changes so a resize,
  // orientation change or late layout never leaves the wrong trigger attached.
  useEffect(() => {
    const sentinel = sentinelRef.current
    if (
      typeof IntersectionObserver === 'undefined' ||
      !stickyKey ||
      !selectedOffer ||
      isNonCurrent ||
      !sentinel
    ) {
      return
    }
    const root = document.documentElement
    const setVisible = (visible: boolean) => {
      setStickyState((prev) =>
        prev?.key === stickyKey && prev.visible === visible ? prev : { key: stickyKey, visible }
      )
    }
    // The observer only docks when the sentinel is strictly above the top edge
    // (`top < 0`), so at equality (`sentinelDocumentTop === maxScroll`) the
    // fallback is still the only reachable trigger.
    const usesScrollFallback = () => {
      const maxScroll = root.scrollHeight - root.clientHeight
      const sentinelDocumentTop = sentinel.getBoundingClientRect().top + window.scrollY
      return maxScroll > 0 && sentinelDocumentTop >= maxScroll
    }
    let active: 'observer' | 'scroll' | null = null
    let observer: IntersectionObserver | null = null
    const syncFromScroll = () => setVisible(window.scrollY > 0)
    const teardown = () => {
      if (active === 'scroll') window.removeEventListener('scroll', syncFromScroll)
      if (active === 'observer') observer?.disconnect()
      observer = null
      active = null
    }
    const evaluateTrigger = () => {
      const next = usesScrollFallback() ? 'scroll' : 'observer'
      if (next === active) {
        if (next === 'scroll') syncFromScroll()
        return
      }
      teardown()
      active = next
      if (next === 'scroll') {
        window.addEventListener('scroll', syncFromScroll, { passive: true })
        syncFromScroll()
        return
      }
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0]
          if (!entry) return
          setVisible(!entry.isIntersecting && entry.boundingClientRect.top < 0)
        },
        { threshold: 0 }
      )
      observer.observe(sentinel)
    }
    evaluateTrigger()
    window.addEventListener('resize', evaluateTrigger)
    const contentRoot = sentinel.parentElement
    let resizeObserver: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined' && contentRoot) {
      resizeObserver = new ResizeObserver(evaluateTrigger)
      resizeObserver.observe(contentRoot)
    }
    return () => {
      window.removeEventListener('resize', evaluateTrigger)
      resizeObserver?.disconnect()
      teardown()
    }
  }, [stickyKey, selectedOffer, isNonCurrent])

  const notFoundView = (
    <DetailNotFoundPanel
      titleKey="product.notFoundTitle"
      bodyKey="product.notFoundBody"
      ctaTo="/promos"
      ctaLabel={copy.productBrowseCurrentPromos}
    />
  )

  if (!hasValidId) {
    return notFoundView
  }

  if (productQuery.isPending) {
    return (
      <div className="space-y-4">
        <p className="text-xs font-semibold text-a1-muted">ID: {productId}</p>
        <StatePanel state="loading" skeletonCount={2} />
      </div>
    )
  }

  if (productQuery.isError) {
    if (isNotFoundError(productQuery.error)) {
      return notFoundView
    }

    return (
      <StatePanel
        state={classifyApiError(productQuery.error)}
        retryAfterSeconds={getRetryAfterSeconds(productQuery.error)}
        onRetry={() => void productQuery.refetch()}
      />
    )
  }

  const detail = productQuery.data
  if (!detail) {
    return null
  }

  const { product, currentOffers, status, lastKnownValidUntilInclusive, meta } = detail
  const { brand: brandLabel, name: displayName } = formatProductBrandName(product)
  const hasBrand = brandLabel.length > 0
  // Same image order as the product card (packshot → brochure tile → illustrative →
  // demo → placeholder), so a product without a packshot shows its brochure tile
  // instead of "Gambar tidak tersedia" (owner refinement 2026-12-27).
  const heroImage = resolveProductHeroImage(
    product,
    selectedOffer ? [selectedOffer, ...currentOffers] : currentOffers,
    failedHeroImageUrls
  )
  const heroImageUrl = heroImage.url
  const isHeroEvidenceTile = heroImage.kind === 'evidence-tile'
  const isHeroIllustrative = heroImage.kind === 'illustrative'
  const productFullTitle = formatProductTitle(product)
  const descriptor = formatProductDescriptor(product, locale)
  const hasCategory = Boolean(product.categorySlug && product.categorySlug.trim().length > 0)

  const watched = personal.isProductWatched(product.id)
  // The brochure link uses the offer's page-scoped evidence (#1119): page
  // number, bbox and URL must agree. The proof surface (tile, crop fallback
  // and zoom dialog) derives from that same row (#1192), so the link, tile
  // and crop never point at different evidence rows.
  const brochureEvidence = selectedOffer ? selectBrochureEvidence(selectedOffer.evidence) : null
  const proofEvidence = selectedOffer ? selectOfferProofEvidence(selectedOffer.evidence) : null
  const selectedEvidenceUrl = proofEvidence?.url ?? null
  const selectedBbox = parseEvidenceBbox(proofEvidence?.bbox)
  const brochurePageNo = normalizeEvidencePageNo(brochureEvidence?.pageNo) ?? 1
  const brochureBbox = parseEvidenceBbox(brochureEvidence?.bbox)
  const showSelectedEvidenceImg = selectedEvidenceUrl !== null
  const showPageCrop = selectedBbox !== null && showSelectedEvidenceImg
  // The brochure tile is the proof image itself (the card shows the same one);
  // the full-page CSS crop stays as the fallback and as the zoom dialog content.
  const proofTileUrl = selectedOffer
    ? selectOfferProofTileUrl(selectedOffer.evidence, proofEvidence)
    : null
  const showProofTile = proofTileUrl !== null && failedProofTileUrl !== proofTileUrl
  const selectedInShopping = selectedOffer
    ? personal.isOfferInShopping(selectedOffer.offerId)
    : false
  const canChooseShoppingList = personal.isSignedIn && personal.shoppingLists.length > 1
  const selectedOfferListNames =
    selectedOffer && canChooseShoppingList
      ? personal.shoppingLists
          .filter((list) => list.items.some((item) => item.offerId === selectedOffer.offerId))
          .map((list) => list.name)
      : []
  const showCheapestChip =
    selectedOffer !== null &&
    meta.enabledPublicStoreCount >= 2 &&
    isCheapestComparableOffer(currentOffers, selectedOffer)
  const stickyShelfAmount = selectedOffer?.prices.find((p) => p.basis === 'shelf')?.amount
  const stickyMemberAmount = selectedOffer?.prices.find((p) => p.basis === 'member')?.amount
  const stickyPrimaryAmount = selectedOffer
    ? (stickyShelfAmount ?? stickyMemberAmount ?? null)
    : null
  const stickyPrimaryBasis: SharePriceBasis | null =
    stickyShelfAmount !== undefined ? 'shelf' : stickyMemberAmount !== undefined ? 'member' : null
  const stickyDiscountPct =
    selectedOffer && stickyPrimaryAmount !== null && selectedOffer.referenceAmount !== null
      ? computeOfferDiscountPercent(stickyPrimaryAmount, selectedOffer.referenceAmount)
      : null
  const watchTargetOffer: PublicOfferDto =
    currentOffers[0] ??
    ({
      offerId: `archive-${product.id}`,
      offerVersionId: `archive-${product.id}`,
      publishedByBatchId: '',
      campaignId: '',
      campaignRevisionId: '',
      campaignTitle: '',
      storeSourceId: '',
      storeName: '',
      retailerId: '',
      retailerSlug: '',
      retailerName: '',
      product,
      validFrom: '',
      validUntil: '',
      validUntilInclusive: lastKnownValidUntilInclusive ?? '',
      memberRequired: false,
      multiBuyQuantity: null,
      multiBuyTotal: null,
      quantityLimit: null,
      referenceBasis: null,
      referenceAmount: null,
      pwpMinSpendIdr: null,
      prices: [],
      regionIds: [],
      evidence: [],
      decidedAt: null,
    } satisfies PublicOfferDto)

  // Belanja and Favorit share one 50/50 row and the same 48px button format;
  // both default to the gold action CTA and switch to berry when selected.
  const actionButtonClass =
    'inline-flex min-h-[48px] min-w-0 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-bold'
  const watchButton = (
    <button
      type="button"
      onClick={() => void personal.toggleProductWatch(watchTargetOffer)}
      aria-pressed={watched}
      aria-label={watched ? t('product.watchingFull') : t('product.watchFull')}
      title={watched ? t('truth.watchingProduct') : t('truth.watchProduct')}
      className={cn(
        actionButtonClass,
        watched
          ? 'a1-berry-cta a1-berry-cta-active border-a1-wash-on-dark-strong text-white'
          : 'a1-gold-cta text-a1-espresso'
      )}
    >
      <Heart className={cn('h-4 w-4 shrink-0', watched && 'fill-current')} aria-hidden="true" />
      <span>{t('truth.watchProduct')}</span>
    </button>
  )

  return (
    <div className={cn(stickyVisible && 'pb-14')}>
      {/* No brand header on a product: the back control is the top row, and main's
          pt-4 supplies the top padding. Back returns to the page the product was
          opened from (history back, scroll restored) and is labelled with that
          tab; a direct load links to Promo (owner refinement 2026-12-27). */}
      <div className="flex items-start justify-between gap-2">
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
            to="/promos"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] text-xs font-bold text-a1-cream-2 hover:text-a1-gold-hi"
          >
            <ArrowLeft className="h-4 w-4 text-gold" aria-hidden="true" />
            <span>{t(navBack.labelKey)}</span>
          </Link>
        )}
        <ShareButton
          label={t('share.buttonProduct')}
          testId="product-share-button"
          payload={() =>
            buildProductSharePayload({
              product,
              priceAmount: stickyPrimaryAmount,
              priceBasis: stickyPrimaryBasis,
              storeName: selectedOffer?.storeName || selectedOffer?.retailerName || null,
              validUntilInclusive:
                selectedOffer?.validUntilInclusive ?? lastKnownValidUntilInclusive,
              locale,
              url: currentShareUrl(locale),
            })
          }
        />
      </div>

      {/* Product Identity */}
      <header className="a1-panel mt-2 flex items-start gap-3 rounded-[22px] p-3 text-ink">
        <div className="relative flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-a1-gold-line-mid bg-surface-2 min-[361px]:h-28 min-[361px]:w-28">
          {heroImageUrl ? (
            <>
              <img
                src={heroImageUrl}
                alt={productFullTitle}
                loading="lazy"
                decoding="async"
                onError={() =>
                  setFailedHeroImageUrls((previous) => new Set(previous).add(heroImageUrl))
                }
                className="h-full w-full object-contain"
              />
              {isHeroIllustrative ? (
                <span
                  data-testid="product-illustrative-badge"
                  className="absolute bottom-1 left-1 rounded-md bg-a1-espresso/90 px-1.5 py-0.5 text-xs font-bold text-a1-cream"
                >
                  {t('product.illustrativePhotoShort')}
                </span>
              ) : null}
              {isHeroEvidenceTile ? (
                <span
                  data-testid="product-evidence-badge"
                  title={t('home.evidenceBadge')}
                  className="absolute bottom-1 left-1 inline-flex items-center justify-center rounded-[4px] bg-a1-espresso p-0.5 text-a1-cream"
                >
                  <BookOpen className="h-3 w-3" aria-hidden="true" />
                  <span className="sr-only">{t('home.evidenceBadge')}</span>
                </span>
              ) : null}
            </>
          ) : (
            <div className="flex flex-col items-center justify-center gap-1 px-1.5 text-center text-ink-3">
              <Package className="h-7 w-7" aria-hidden="true" />
              <span className="text-xs font-semibold">{t('common.imageUnavailable')}</span>
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          {hasBrand && displayName ? (
            <strong className="block truncate pt-0.5 text-base font-extrabold leading-[1.2] tracking-tight text-ink-2">
              {brandLabel}
            </strong>
          ) : null}

          {displayName || hasBrand ? (
            <h1
              className={cn(
                'line-clamp-2 font-display text-xl font-bold leading-6 tracking-tight text-ink',
                hasBrand && displayName ? 'mt-1' : 'pt-0.5'
              )}
            >
              {displayName || brandLabel}
            </h1>
          ) : null}

          {descriptor || (hasCategory && product.categorySlug) ? (
            <div className="mt-1.5 flex flex-col items-start gap-1.5">
              {descriptor ? (
                <span className="text-[13px] font-semibold text-ink-2">{descriptor}</span>
              ) : null}
              {hasCategory && product.categorySlug ? (
                <span className="inline-flex rounded-full border border-a1-gold-line-mid bg-surface-2 px-2.5 py-0.5 text-xs font-bold text-ink-2">
                  {formatCategorySlugLabel(product.categorySlug, locale)}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </header>

      {/* Direct-Link Temporal / Verification Banners */}
      {status === 'expired' ? (
        <StatusBanner status="expired" date={lastKnownValidUntilInclusive} />
      ) : null}
      {status === 'withdrawn' ? <StatusBanner status="withdrawn" /> : null}
      {isStaleFixture ? <StatusBanner status="stale" checkedAt={lastCheckedAt} /> : null}

      {/* Archived products keep the prior-offer summary; current products show one price block. */}
      {currentOffers.length === 0 ? (
        <section aria-labelledby="product-offers-heading" className="mt-4 space-y-4">
          <h2 id="product-offers-heading" className="font-display text-xl font-bold text-a1-cream">
            {t('product.historicalSectionTitle')}
          </h2>
          <div className="a1-panel space-y-4 rounded-2xl p-5 text-ink">
            <p className="text-sm font-semibold text-ink">{copy.productArchivedSummary}</p>
            {lastKnownValidUntilInclusive ? (
              <p className="text-xs font-semibold text-ink-2">
                {copy.productLastKnownEnd(formatWibDate(lastKnownValidUntilInclusive, locale))}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled
                className={cn(
                  actionButtonClass,
                  'cursor-not-allowed border border-line-control bg-surface text-ink-3 opacity-60'
                )}
              >
                <ShoppingBasket className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('truth.addToShoppingShort')}</span>
              </button>
              {watchButton}
              <Link to="/promos" className={cn(actionButtonClass, 'a1-gold-cta text-a1-espresso')}>
                {copy.productBrowseCurrentPromos}
              </Link>
            </div>
            <p className="text-xs text-ink-3">{copy.productAddDisabledNonCurrent}</p>
          </div>
        </section>
      ) : selectedOffer ? (
        <>
          <div ref={sentinelRef} aria-hidden="true" className="h-0" />
          <div data-testid="product-price-section" className="mt-3">
            {currentOffers.length >= 2 ? (
              <div
                role="group"
                aria-label={t('product.chooseStore')}
                className="mb-2.5 flex flex-wrap items-center gap-2"
              >
                <span className="text-xs font-bold text-a1-muted">{t('product.chooseStore')}</span>
                {currentOffers.map((offer) => {
                  const active = offer.offerId === selectedOffer.offerId
                  return (
                    <button
                      key={offer.offerId}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedOfferId(offer.offerId)}
                      className={cn(
                        'inline-flex min-h-[44px] items-center rounded-full border px-3.5 text-xs font-bold',
                        active
                          ? 'a1-berry-cta border-a1-wash-on-dark-strong text-white'
                          : 'a1-secondary-cta text-a1-cream'
                      )}
                    >
                      {retailerShortName({
                        retailerSlug: offer.retailerSlug,
                        label: offer.retailerName,
                      })}
                    </button>
                  )
                })}
              </div>
            ) : null}
            <div className="a1-panel rounded-2xl px-3 py-2.5 text-ink">
              <ConditionBadges
                prices={selectedOffer.prices}
                memberRequired={selectedOffer.memberRequired}
                multiBuyQuantity={selectedOffer.multiBuyQuantity}
                multiBuyTotal={selectedOffer.multiBuyTotal}
                quantityLimit={selectedOffer.quantityLimit}
                pwpMinSpendIdr={selectedOffer.pwpMinSpendIdr}
                referenceBasis={selectedOffer.referenceBasis}
                referenceAmount={selectedOffer.referenceAmount}
                muted={isNonCurrent}
                locale={locale}
              />
              <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-ink-2">
                {/* Same store badge as the Home "Brosur Aktif" cards (owner
                    refinement 2026-12-27); "Termurah" is its own pill. */}
                {selectedOffer ? (
                  <StoreBadge
                    retailerSlug={selectedOffer.retailerSlug}
                    retailerName={selectedOffer.retailerName}
                    label={selectedOffer.retailerName}
                    tone="a1"
                  />
                ) : null}
                {showCheapestChip ? (
                  <span className="rounded-full bg-emerald-soft px-1.5 py-0.5 text-xs font-bold text-emerald-ink">
                    {t('home.cheapest')}
                  </span>
                ) : null}
                <Calendar className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden="true" />
                <span>
                  {t('truth.validRange', {
                    dateRange: formatWibDateRange(
                      selectedOffer.validFrom,
                      selectedOffer.validUntilInclusive,
                      locale
                    ),
                  })}
                </span>
              </p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isNonCurrent}
              onClick={() => void personal.toggleOfferInShopping(selectedOffer)}
              aria-pressed={selectedInShopping}
              className={cn(
                actionButtonClass,
                selectedInShopping
                  ? 'a1-berry-cta a1-berry-cta-active border-a1-wash-on-dark-strong text-white'
                  : 'a1-gold-cta text-a1-espresso'
              )}
            >
              {selectedInShopping ? (
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <ShoppingBasket className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>
                {selectedInShopping ? t('truth.inShopping') : t('truth.addToShoppingShort')}
              </span>
            </button>
            {watchButton}
          </div>
          {isNonCurrent ? (
            <p className="mt-1.5 text-xs text-a1-muted">{copy.productAddDisabledNonCurrent}</p>
          ) : null}
          {canChooseShoppingList && !isNonCurrent ? (
            <div className="mt-2 space-y-1.5">
              <button
                type="button"
                data-testid={`choose-list-button-${selectedOffer.offerId}`}
                onClick={() => setListPickerOffer(selectedOffer)}
                className="a1-secondary-cta inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 text-xs font-bold"
              >
                <ListChecks className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('shopping.chooseList')}</span>
              </button>
              {!selectedInShopping && selectedOfferListNames.length > 0 ? (
                <p className="text-xs font-medium text-a1-muted">
                  {t('shopping.offerInLists', { lists: selectedOfferListNames.join(', ') })}
                </p>
              ) : null}
            </div>
          ) : null}

          {detail.marketBenchmark ? (
            <ProductMarketBenchmarkPanel
              benchmark={detail.marketBenchmark}
              area={pasarArea}
              promoPriceIdr={
                stickyPrimaryAmount !== null && Number.isFinite(Number(stickyPrimaryAmount))
                  ? Number(stickyPrimaryAmount)
                  : null
              }
              isNonCurrent={isNonCurrent}
              isPwp={selectedOffer.pwpMinSpendIdr !== null}
              isAmbiguousMultiBuy={
                selectedOffer.multiBuyQuantity !== null && selectedOffer.multiBuyTotal !== false
              }
              locale={locale}
            />
          ) : null}

          <section className="a1-panel mt-3 rounded-2xl px-3 py-2.5 text-ink">
            <p className="font-sans text-xs font-bold uppercase leading-4 tracking-[0.08em] text-berry-deep">
              {t('product.brochureProofTitle')}
            </p>
            {showProofTile || showPageCrop ? (
              <button
                type="button"
                aria-label={t('product.brochureProofTitle')}
                aria-haspopup="dialog"
                onClick={() => setCropDialogOfferId(selectedOffer.offerId)}
                className="mt-2 block w-full rounded-xl border border-dashed border-a1-gold-line-strong bg-surface-2 p-1 transition-colors hover:border-gold"
              >
                {showProofTile && proofTileUrl ? (
                  // Full-width tile: the same brochure image the product card shows
                  // (owner refinement 2026-12-27: the 72px crop was too small).
                  <img
                    src={proofTileUrl}
                    alt={`${productFullTitle} — ${t('product.brochureProofTitle')}`}
                    loading="lazy"
                    decoding="async"
                    onError={() => setFailedProofTileUrl(proofTileUrl)}
                    className="aspect-[4/3] w-full rounded-lg object-contain"
                  />
                ) : (
                  <BrochureCropPreview
                    imageUrl={selectedEvidenceUrl}
                    bbox={selectedBbox}
                    alt={`${productFullTitle} — ${t('product.brochureProofTitle')}`}
                    className="w-full"
                    maxHeightPx={220}
                    testId={`offer-crop-preview-${selectedOffer.offerId}`}
                  />
                )}
              </button>
            ) : null}
            {/* One brochure link: the official source page changes with each active
                brochure, so "Buka sumber resmi" was retired here. The report
                action sits under it so shoppers inspect the proof first. */}
            <div className="mt-1.5 flex flex-col items-start gap-0">
              <Link
                to="/campaigns/$campaignId"
                params={{ campaignId: selectedOffer.campaignId }}
                search={{
                  view: 'brochure',
                  page: brochurePageNo,
                  ...(brochureBbox ? { bbox: brochureBbox.join(',') } : {}),
                }}
                className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 text-xs font-extrabold text-berry-deep hover:underline"
              >
                <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('product.viewBrochureEvidence', { page: brochurePageNo })}</span>
              </Link>
              <button
                type="button"
                data-testid={`report-offer-button-${selectedOffer.offerId}`}
                onClick={() => openReportDialog(selectedOffer)}
                className="-mt-3 inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 text-xs font-extrabold text-berry-deep hover:underline"
              >
                <Flag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('report.buttonLabel')}</span>
              </button>
            </div>
            <ModalDialog
              open={cropDialogOfferId === selectedOffer.offerId}
              onClose={() => setCropDialogOfferId(null)}
              title={t('product.brochureCropZoomTitle')}
              description={t('product.brochureCropCaption')}
              className="max-w-xl"
              tone="a1"
            >
              {showPageCrop && selectedEvidenceUrl && selectedBbox ? (
                <BrochureCropPreview
                  imageUrl={selectedEvidenceUrl}
                  bbox={selectedBbox}
                  alt={`${productFullTitle} — ${t('product.brochureProofTitle')}`}
                  className="max-h-[65dvh]"
                />
              ) : showProofTile && proofTileUrl ? (
                <img
                  src={proofTileUrl}
                  alt={`${productFullTitle} — ${t('product.brochureProofTitle')}`}
                  className="mx-auto h-auto max-h-[65dvh] w-auto max-w-full rounded-lg"
                />
              ) : null}
            </ModalDialog>
          </section>
        </>
      ) : null}

      <ModalDialog
        open={reportTargetOffer !== null}
        onClose={closeReportDialog}
        title={t('report.dialogTitle')}
        description={t('report.dialogDescription')}
        closeDisabled={reportMutation.isPending}
        tone="a1"
      >
        <div data-testid="report-offer-dialog" className="space-y-4">
          {reportSubmitted ? (
            <div className="space-y-4">
              <div
                role="status"
                data-testid="report-offer-success"
                className="rounded-xl border border-emerald-ink/20 bg-emerald-soft p-4 text-sm text-emerald-ink"
              >
                <p className="font-bold">{t('report.successTitle')}</p>
                <p className="mt-1 text-xs">{t('report.successBody')}</p>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={closeReportDialog}
                  className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-4 text-xs font-bold text-a1-espresso"
                >
                  {t('common.close')}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmitReport(e)} className="space-y-4">
              {reportMutation.isError ? (
                <p
                  role="alert"
                  data-testid="report-offer-error"
                  className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
                >
                  {reportMutation.error.status === 429
                    ? t('report.errorRateLimit')
                    : t('report.errorGeneric')}
                </p>
              ) : null}

              <label className="block space-y-1.5 text-xs">
                <span className="font-bold text-ink">{t('report.reasonLabel')}</span>
                <select
                  data-testid="report-offer-reason"
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value as OfferIssueReason)}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
                >
                  {REPORT_REASONS.map((reason) => (
                    <option key={reason} value={reason}>
                      {t(`report.reasons.${reason}`)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5 text-xs">
                <span className="font-bold text-ink">{t('report.notesLabel')}</span>
                <textarea
                  data-testid="report-offer-notes"
                  rows={3}
                  maxLength={500}
                  value={reportNotes}
                  onChange={(e) => setReportNotes(e.target.value)}
                  placeholder={t('report.notesPlaceholder')}
                  className="w-full rounded-xl border border-line-control bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-3"
                />
                <span className="block text-right text-xs font-semibold text-ink-3">
                  {t('report.charCount', { count: reportNotes.length })}
                </span>
              </label>

              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  disabled={reportMutation.isPending}
                  onClick={closeReportDialog}
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  data-testid="report-offer-submit"
                  disabled={reportMutation.isPending}
                  className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-4 text-xs font-bold text-a1-espresso"
                >
                  {reportMutation.isPending ? t('report.submitting') : t('report.submitButton')}
                </button>
              </div>
            </form>
          )}
        </div>
      </ModalDialog>

      <ShoppingListPickerModal
        open={listPickerOffer !== null}
        offer={listPickerOffer}
        regionId={effectiveRegionId}
        onClose={() => setListPickerOffer(null)}
        onCompleted={showShoppingAssignmentToast}
      />

      {stickyVisible && selectedOffer ? (
        <div
          data-testid="product-sticky-bar"
          className="a1-panel fixed inset-x-0 z-30 h-14 border-x-0 border-b-0 shadow-[var(--a1-shadow-nav)]"
          style={{ bottom: 'calc(var(--tabbar-h, 65px) + env(safe-area-inset-bottom))' }}
        >
          <div className="mx-auto flex h-full max-w-[520px] items-center justify-between gap-3 px-4">
            <div className="flex min-w-0 items-baseline gap-2">
              {/* Porcelain sticky bar (owner refinement 2026-12-29): berry-deep
                  matches the product card and keeps the price clearly legible. */}
              <PriceDisplay
                amount={stickyPrimaryAmount}
                locale={locale}
                size="md"
                className="text-berry-deep"
              />
              {stickyDiscountPct !== null ? (
                <span className="a1-gold-pill inline-flex items-center rounded-full px-2 py-0.5 text-xs font-extrabold">
                  -{stickyDiscountPct}%
                </span>
              ) : null}
            </div>
            <button
              type="button"
              aria-pressed={selectedInShopping}
              onClick={() => void personal.toggleOfferInShopping(selectedOffer)}
              className={cn(
                'inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-4 text-[13px] font-bold',
                selectedInShopping
                  ? 'a1-berry-cta a1-berry-cta-active text-white'
                  : 'a1-gold-cta text-a1-espresso'
              )}
            >
              {selectedInShopping ? (
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <ShoppingBasket className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>
                {selectedInShopping ? t('truth.inShopping') : t('truth.addToShoppingShort')}
              </span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
