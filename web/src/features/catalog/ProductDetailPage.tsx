import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  Calendar,
  Check,
  Crop,
  ExternalLink,
  Flag,
  Package,
  Plus,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { BrandLogo } from '../../components/BrandLogo'
import { BrochureCropPreview, parseEvidenceBbox } from '../../components/BrochureCropPreview'
import { ConditionBadges } from '../../components/ConditionBadges'
import { ModalDialog } from '../../components/ModalDialog'
import { PriceDisplay } from '../../components/PriceDisplay'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { usePersonalActions } from '../../lib/personal-actions'
import {
  publicMetaQueryOptions,
  publicProductQueryOptions,
  useReportOfferIssueMutation,
  type OfferIssueReason,
} from '../../lib/public-queries'
import {
  computeOfferDiscountPercent,
  formatWibDate,
  formatWibDateRange,
} from '../../lib/truth-formatters'
import { formatCategorySlugLabel, getCatalogCopy } from './catalog-copy'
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
  const [failedEvidenceUrls, setFailedEvidenceUrls] = useState<ReadonlySet<string>>(() => new Set())
  const [failedProductImageUrl, setFailedProductImageUrl] = useState<string | null>(null)
  const [cropDialogOfferId, setCropDialogOfferId] = useState<string | null>(null)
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

  const metaQuery = useQuery({
    ...publicMetaQueryOptions(),
    staleTime: activeFixture ? 0 : 60_000,
  })
  const productQuery = useQuery({
    ...publicProductQueryOptions(productId, { regionId }),
    staleTime: activeFixture ? 0 : 30_000,
  })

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
  // price-block sentinel has scrolled out above the viewport (#1003 §4).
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
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (!entry) return
        setStickyState({
          key: stickyKey,
          visible: !entry.isIntersecting && entry.boundingClientRect.top < 0,
        })
      },
      { threshold: 0 }
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [stickyKey, selectedOffer, isNonCurrent])

  const markEvidenceFailed = (url: string) => {
    setFailedEvidenceUrls((prev) => {
      if (prev.has(url)) return prev
      const next = new Set(prev)
      next.add(url)
      return next
    })
  }

  if (productQuery.isPending) {
    return (
      <div className="space-y-4">
        <p className="text-xs font-semibold text-ink-3">ID: {productId}</p>
        <StatePanel state="loading" skeletonCount={2} />
      </div>
    )
  }

  if (productQuery.isError) {
    if (isNotFoundError(productQuery.error)) {
      return (
        <section className="rounded-2xl border border-line-2 bg-surface p-6">
          <h1 className="font-display text-2xl font-bold text-ink">{t('product.notFoundTitle')}</h1>
          <p className="mt-2 text-sm text-ink-2">{t('product.notFoundBody')}</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              to="/promos"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-4 text-sm font-bold text-white hover:bg-berry-deep"
            >
              {copy.productBrowseCurrentPromos}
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
  const hasBrand = Boolean(product.brand && product.brand.trim().length > 0)
  const productImageUrl = product.image?.url ?? null
  const showProductImage = Boolean(productImageUrl) && failedProductImageUrl !== productImageUrl
  const isIllustrativeProductImage = product.image?.kind === 'illustrative_placeholder'
  const productFullTitle = `${hasBrand ? `${product.brand} ` : ''}${product.name}`
  const descriptor = [product.sizeLabel, product.packLabel, product.variant]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' · ')
  const hasCategory = Boolean(product.categorySlug && product.categorySlug.trim().length > 0)

  const watched = personal.isProductWatched(product.id)
  const selectedEvidence = selectedOffer
    ? (selectedOffer.evidence.find((e) => e.url !== null) ?? selectedOffer.evidence[0] ?? null)
    : null
  const selectedEvidenceUrl = selectedEvidence?.url ?? null
  const selectedBbox = parseEvidenceBbox(selectedEvidence?.bbox)
  const showSelectedEvidenceImg =
    selectedEvidenceUrl !== null && !failedEvidenceUrls.has(selectedEvidenceUrl)
  const selectedInShopping = selectedOffer
    ? personal.isOfferInShopping(selectedOffer.offerId)
    : false
  const showCheapestChip =
    selectedOffer !== null &&
    meta.enabledPublicStoreCount >= 2 &&
    isCheapestComparableOffer(currentOffers, selectedOffer)
  const selectedStoreChipLabel = selectedOffer
    ? showCheapestChip
      ? `${selectedOffer.retailerName} · ${t('home.cheapest')}`
      : selectedOffer.retailerName
    : ''
  const stickyPrimaryAmount = selectedOffer
    ? (selectedOffer.prices.find((p) => p.basis === 'shelf')?.amount ??
      selectedOffer.prices.find((p) => p.basis === 'member')?.amount ??
      null)
    : null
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
      storeName: 'Superindo',
      retailerId: '',
      retailerSlug: 'superindo',
      retailerName: 'Superindo',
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

  return (
    <div className={cn(stickyVisible && 'pb-14')}>
      {/* Brand-only app header: main's pt-4 supplies the top padding (#1003 §1). */}
      <header className="pb-2">
        <Link
          to="/"
          className="flex min-h-[44px] min-w-[44px] items-center gap-2.5 rounded-xl pr-1"
        >
          <BrandLogo size={36} />
          <span className="min-w-0">
            <span className="block font-display text-[23px] font-bold leading-none tracking-tight text-ink">
              {t('common.appName')}
            </span>
            <span className="mt-0.5 block truncate text-xs font-bold text-berry">
              {t('common.tagline')}
            </span>
          </span>
        </Link>
      </header>

      <div className="mt-2">
        <Link
          to="/promos"
          className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-bold text-ink-2 hover:text-berry-deep"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{t('nav.promos')}</span>
        </Link>
      </div>

      {/* Product Identity */}
      <header className="flex items-start gap-3 rounded-[22px] border border-line-2 bg-surface p-3 shadow-[0_6px_18px_rgba(33,28,25,0.05)]">
        <div className="relative flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-line bg-surface-2 min-[361px]:h-28 min-[361px]:w-28">
          {showProductImage && productImageUrl ? (
            <>
              <img
                src={productImageUrl}
                alt={productFullTitle}
                loading="lazy"
                decoding="async"
                onError={() => setFailedProductImageUrl(productImageUrl)}
                className="h-full w-full object-contain"
              />
              {isIllustrativeProductImage ? (
                <span
                  data-testid="product-illustrative-badge"
                  className="absolute bottom-1 left-1 rounded-md bg-dark/80 px-1.5 py-0.5 text-xs font-bold text-ink-on-dark"
                >
                  {t('product.illustrativePhotoShort')}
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
          <div className="flex items-start gap-2">
            {hasBrand ? (
              <strong className="min-w-0 flex-1 truncate pt-0.5 text-base font-extrabold leading-[1.2] tracking-tight text-ink-2">
                {product.brand}
              </strong>
            ) : (
              <span className="min-w-0 flex-1" />
            )}
            <button
              type="button"
              onClick={() => void personal.toggleProductWatch(watchTargetOffer)}
              aria-pressed={watched}
              aria-label={watched ? t('product.watchingFull') : t('product.watchFull')}
              title={watched ? t('truth.watchingProduct') : t('truth.watchProduct')}
              className={cn(
                'grid h-11 w-11 shrink-0 place-items-center rounded-xl border transition-colors',
                watched
                  ? 'border-gold-ink/30 bg-gold-soft text-gold-ink'
                  : 'border-line-control bg-surface text-ink hover:bg-surface-2'
              )}
            >
              <Bookmark className={cn('h-5 w-5', watched && 'fill-current')} aria-hidden="true" />
            </button>
          </div>

          <h1 className="mt-1 line-clamp-2 font-display text-xl font-bold leading-6 tracking-tight text-ink">
            {product.name}
          </h1>

          {hasCategory || descriptor ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {hasCategory && product.categorySlug ? (
                <span className="inline-flex rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-bold text-ink-2">
                  {formatCategorySlugLabel(product.categorySlug)}
                </span>
              ) : null}
              {descriptor ? (
                <span className="text-[13px] font-semibold text-ink-2">{descriptor}</span>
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
          <h2 id="product-offers-heading" className="font-display text-xl font-bold text-ink">
            {t('product.historicalSectionTitle')}
          </h2>
          <div className="space-y-4 rounded-2xl border border-line-2 bg-surface-2 p-5">
            <p className="text-sm font-semibold text-ink">{copy.productArchivedSummary}</p>
            {lastKnownValidUntilInclusive ? (
              <p className="text-xs font-semibold text-ink-2">
                {copy.productLastKnownEnd(formatWibDate(lastKnownValidUntilInclusive, locale))}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled
                className="inline-flex min-h-[44px] cursor-not-allowed items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink-3 opacity-60"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{t('truth.addToShopping')}</span>
              </button>
              <Link
                to="/promos"
                className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep"
              >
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
                <span className="text-xs font-bold text-ink-3">{t('product.chooseStore')}</span>
                {currentOffers.map((offer) => {
                  const active = offer.offerId === selectedOffer.offerId
                  return (
                    <button
                      key={offer.offerId}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedOfferId(offer.offerId)}
                      className={cn(
                        'inline-flex min-h-8 items-center rounded-full border px-3.5 text-xs font-bold transition-colors',
                        active
                          ? 'border-dark bg-dark text-ink-on-dark'
                          : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                      )}
                    >
                      {offer.retailerName}
                    </button>
                  )
                })}
              </div>
            ) : null}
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
              <span
                className={cn(
                  'inline-flex items-center whitespace-nowrap rounded-[11px] px-2 py-0.5 text-xs font-extrabold',
                  showCheapestChip ? 'bg-emerald-soft text-emerald-ink' : 'bg-surface-2 text-ink'
                )}
              >
                {selectedStoreChipLabel}
              </span>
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

          <button
            type="button"
            disabled={isNonCurrent}
            onClick={() => void personal.toggleOfferInShopping(selectedOffer)}
            aria-pressed={selectedInShopping}
            className={cn(
              'mt-3 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50',
              selectedInShopping ? 'bg-berry-deep' : 'bg-berry hover:bg-berry-deep'
            )}
          >
            {selectedInShopping ? (
              <>
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('truth.inShopping')}</span>
              </>
            ) : (
              <>
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('truth.addToShopping')}</span>
              </>
            )}
          </button>
          {isNonCurrent ? (
            <p className="mt-1.5 text-xs text-ink-3">{copy.productAddDisabledNonCurrent}</p>
          ) : null}

          <div className="mt-1">
            <Link
              to="/campaigns/$campaignId"
              params={{ campaignId: selectedOffer.campaignId }}
              className="inline-flex min-h-9 w-fit items-center text-sm font-bold text-berry-deep hover:underline"
            >
              {selectedOffer.campaignTitle}
            </Link>
          </div>

          <div className="mt-0.5">
            <button
              type="button"
              data-testid={`report-offer-button-${selectedOffer.offerId}`}
              onClick={() => openReportDialog(selectedOffer)}
              className="inline-flex min-h-8 w-fit items-center gap-1.5 px-0.5 text-xs font-semibold text-ink-3 hover:text-ink"
            >
              <Flag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('report.buttonLabel')}</span>
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <Link
              to="/campaigns/$campaignId"
              params={{ campaignId: selectedOffer.campaignId }}
              search={{
                view: 'brochure',
                page: 1,
                ...(selectedBbox ? { bbox: selectedBbox.join(',') } : {}),
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2"
            >
              <BookOpen className="h-4 w-4 shrink-0 text-berry-deep" aria-hidden="true" />
              <span>{t('product.viewBrochureEvidence', { page: 1 })}</span>
            </Link>

            {selectedBbox && showSelectedEvidenceImg && selectedEvidenceUrl ? (
              <button
                type="button"
                onClick={() => setCropDialogOfferId(selectedOffer.offerId)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-berry-deep hover:bg-berry-softer"
              >
                <Crop className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('product.brochureCropEvidence')}</span>
              </button>
            ) : null}
          </div>

          {/* Evidence preview block (Option A: full brochure proof + optional bbox crop) */}
          <div className="mt-4 flex flex-col justify-between gap-3 rounded-xl border border-line bg-surface-2 p-4">
            {selectedBbox && showSelectedEvidenceImg && selectedEvidenceUrl ? (
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wide text-ink-3">
                  {t('product.brochureCropEvidence')}
                </p>
                <BrochureCropPreview
                  imageUrl={selectedEvidenceUrl}
                  bbox={selectedBbox}
                  alt={`${productFullTitle} — ${t('product.brochureCropEvidence')}`}
                  className="max-h-40"
                  testId={`offer-crop-preview-${selectedOffer.offerId}`}
                />
              </div>
            ) : null}

            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-ink-3">
                {t('product.brochureProofTitle')}
              </p>
              <div className="flex h-44 items-center justify-center overflow-hidden rounded-lg bg-surface">
                {showSelectedEvidenceImg && selectedEvidenceUrl ? (
                  <div className="relative inline-block h-full max-w-full">
                    <img
                      src={selectedEvidenceUrl}
                      alt={`${productFullTitle} — ${t('product.brochureProofTitle')}`}
                      loading="lazy"
                      decoding="async"
                      onError={() => markEvidenceFailed(selectedEvidenceUrl)}
                      className="h-full w-auto object-contain"
                    />
                    {selectedBbox ? (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute rounded-sm border-2 border-berry bg-berry/15"
                        style={{
                          left: `${selectedBbox[0] * 100}%`,
                          top: `${selectedBbox[1] * 100}%`,
                          width: `${(selectedBbox[2] - selectedBbox[0]) * 100}%`,
                          height: `${(selectedBbox[3] - selectedBbox[1]) * 100}%`,
                        }}
                      />
                    ) : null}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-1.5 px-3 text-center text-ink-3">
                    <Package className="h-7 w-7" aria-hidden="true" />
                    <span className="text-xs font-semibold">{t('common.imageUnavailable')}</span>
                  </div>
                )}
              </div>
            </div>

            {selectedEvidence?.sourceUrl ? (
              <a
                href={selectedEvidence.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-berry-deep hover:bg-surface-2"
              >
                <span>{t('common.openOfficialSource')}</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            ) : null}

            <ModalDialog
              open={cropDialogOfferId === selectedOffer.offerId}
              onClose={() => setCropDialogOfferId(null)}
              title={t('product.brochureCropZoomTitle')}
              description={t('product.brochureCropCaption')}
              className="max-w-xl"
            >
              {selectedBbox && showSelectedEvidenceImg && selectedEvidenceUrl ? (
                <BrochureCropPreview
                  imageUrl={selectedEvidenceUrl}
                  bbox={selectedBbox}
                  alt={`${productFullTitle} — ${t('product.brochureCropEvidence')}`}
                  className="max-h-[65dvh]"
                />
              ) : null}
            </ModalDialog>
          </div>
        </>
      ) : null}

      <ModalDialog
        open={reportTargetOffer !== null}
        onClose={closeReportDialog}
        title={t('report.dialogTitle')}
        description={t('report.dialogDescription')}
        closeDisabled={reportMutation.isPending}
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
                  className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep"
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
                <span className="block text-right text-[11px] font-semibold text-ink-3">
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
                  className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
                >
                  {reportMutation.isPending ? t('report.submitting') : t('report.submitButton')}
                </button>
              </div>
            </form>
          )}
        </div>
      </ModalDialog>

      {stickyVisible && selectedOffer ? (
        <div
          data-testid="product-sticky-bar"
          className="fixed inset-x-0 z-30 border-t border-line bg-surface/95 shadow-[0_-8px_20px_rgba(33,28,25,0.10)] backdrop-blur-md"
          style={{ bottom: 'calc(var(--tabbar-h, 65px) + env(safe-area-inset-bottom))' }}
        >
          <div className="mx-auto flex h-14 max-w-[520px] items-center justify-between gap-3 px-4">
            <div className="flex min-w-0 items-baseline gap-2">
              <PriceDisplay amount={stickyPrimaryAmount} locale={locale} size="md" />
              {stickyDiscountPct !== null ? (
                <span className="inline-flex items-center rounded-full bg-gold px-2 py-0.5 text-xs font-extrabold text-ink">
                  -{stickyDiscountPct}%
                </span>
              ) : null}
            </div>
            <button
              type="button"
              aria-pressed={selectedInShopping}
              onClick={() => void personal.toggleOfferInShopping(selectedOffer)}
              className={cn(
                'inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-4 text-[13px] font-bold text-white transition-colors',
                selectedInShopping ? 'bg-berry-deep' : 'bg-berry hover:bg-berry-deep'
              )}
            >
              {selectedInShopping ? (
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span>{selectedInShopping ? t('truth.inShopping') : t('truth.addToShopping')}</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
