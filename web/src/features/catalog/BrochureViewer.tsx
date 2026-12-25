import { useState, type KeyboardEvent } from 'react'
import { Link } from '@tanstack/react-router'
import {
  BookOpen,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  Maximize2,
  Package,
  Plus,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { parseEvidenceBbox, type EvidenceBbox } from '../../components/BrochureCropPreview'
import { ConditionBadges } from '../../components/ConditionBadges'
import { ModalDialog } from '../../components/ModalDialog'
import type { PublicCampaignDetailDto, PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import type { PersonalActionsResult } from '../../lib/personal-actions'
import { formatIdr, formatWibDateRange } from '../../lib/truth-formatters'
import { getCatalogCopy } from './catalog-copy'

export type BrochurePageDto = PublicCampaignDetailDto['pages'][number]

export interface BrochureHotspotGroup {
  key: string
  bbox: EvidenceBbox
  offers: PublicOfferDto[]
  primaryPriceLabel: string
}

function normalizeBboxKey(bbox: EvidenceBbox): string {
  return bbox.map((v) => v.toFixed(3)).join(',')
}

function lowestOfferPriceAmount(offer: PublicOfferDto): number | null {
  let min: number | null = null
  for (const p of offer.prices) {
    const num = Number(p.amount)
    if (Number.isFinite(num) && (min === null || num < min)) {
      min = num
    }
  }
  return min
}

/**
 * Groups page offers sharing the same normalized bbox (rounded to 3 decimal places)
 * so split multi-variant brochure tiles open cleanly as a single interactive hotspot.
 */
export function groupOffersByBbox(
  pageOffers: readonly PublicOfferDto[],
  pageSha256Hex: string | null | undefined,
  locale: AppLocale,
  priceUnavailableLabel: string
): BrochureHotspotGroup[] {
  const groups = new Map<string, { bbox: EvidenceBbox; offers: PublicOfferDto[] }>()

  for (const offer of pageOffers) {
    const matchingEvidence =
      (pageSha256Hex
        ? offer.evidence.find((e) => e.sha256Hex === pageSha256Hex && e.bbox !== null)
        : undefined) ?? offer.evidence.find((e) => e.bbox !== null)
    const bbox = parseEvidenceBbox(matchingEvidence?.bbox)
    if (!bbox) continue

    const key = normalizeBboxKey(bbox)
    const existing = groups.get(key)
    if (existing) {
      if (!existing.offers.some((o) => o.offerId === offer.offerId)) {
        existing.offers.push(offer)
      }
    } else {
      groups.set(key, { bbox, offers: [offer] })
    }
  }

  return Array.from(groups.entries()).map(([key, value]) => {
    let minPrice: number | null = null
    for (const offer of value.offers) {
      const offerMin = lowestOfferPriceAmount(offer)
      if (offerMin !== null && (minPrice === null || offerMin < minPrice)) {
        minPrice = offerMin
      }
    }
    const primaryPriceLabel =
      minPrice !== null ? `Rp ${formatIdr(minPrice, locale)}` : priceUnavailableLabel
    return {
      key,
      bbox: value.bbox,
      offers: value.offers,
      primaryPriceLabel,
    }
  })
}

export interface BrochureViewerProps {
  campaignTitle: string
  storeName: string
  retailerName: string
  pages: readonly BrochurePageDto[]
  officialSourceUrl: string | null
  activePageNo: number
  onPageChange: (nextPageNo: number) => void
  highlightBbox?: readonly number[] | null
  pageOffers?: readonly PublicOfferDto[]
  personal?: PersonalActionsResult
  muted?: boolean
}

function SelectedOfferThumbnail({ offer }: { offer: PublicOfferDto }) {
  const { t } = useTranslation()
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const image = offer.product.image ?? null
  const imageUrl = image?.url ?? null
  const isIllustrative = image?.kind === 'illustrative_placeholder'
  const showImage = Boolean(imageUrl) && failedUrl !== imageUrl

  return (
    <div className="relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-surface-2">
      {showImage && imageUrl ? (
        <>
          <img
            src={imageUrl}
            alt={
              offer.product.brand
                ? `${offer.product.brand} ${offer.product.name}`
                : offer.product.name
            }
            loading="lazy"
            decoding="async"
            onError={() => setFailedUrl(imageUrl)}
            className="h-full w-full object-contain"
          />
          {isIllustrative ? (
            <span
              data-testid="brochure-selected-illustrative-badge"
              className="absolute bottom-0 left-0 right-0 bg-dark/80 px-1 py-0.5 text-center text-xs leading-tight font-bold text-ink-on-dark"
            >
              {t('product.illustrativePhotoShort')}
            </span>
          ) : null}
        </>
      ) : (
        <Package className="h-6 w-6 text-ink-3" aria-hidden="true" />
      )}
    </div>
  )
}

/**
 * Keyboard-complete original brochure viewer supporting lazy image loading, missing-image
 * fallback with direct official source link, ArrowLeft/ArrowRight navigation, interactive
 * clickable product hotspots (grouped for split tiles), and zoom modal.
 */
export function BrochureViewer({
  campaignTitle,
  storeName,
  retailerName,
  pages,
  officialSourceUrl,
  activePageNo,
  onPageChange,
  highlightBbox,
  pageOffers = [],
  personal,
  muted = false,
}: BrochureViewerProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)

  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(() => new Set())
  const [zoomOpen, setZoomOpen] = useState(false)
  const [showHotspots, setShowHotspots] = useState(true)
  const validBbox = parseEvidenceBbox(highlightBbox)
  const highlightKey = validBbox ? normalizeBboxKey(validBbox) : null

  const totalPages = pages.length
  const safeIndex = totalPages > 0 ? Math.min(Math.max(0, activePageNo - 1), totalPages - 1) : 0
  const currentPage = pages[safeIndex] ?? null
  const displayPageNo = currentPage?.pageNo ?? 1
  const pageSourceUrl = currentPage?.sourceUrl ?? officialSourceUrl
  const pageUrl = currentPage?.url ?? null
  const showImage = Boolean(pageUrl) && (!pageUrl || !failedUrls.has(pageUrl))

  const hotspotGroups = groupOffersByBbox(
    pageOffers,
    currentPage?.sha256Hex,
    locale,
    t('common.priceUnavailable')
  )
  const hasHotspots = hotspotGroups.length > 0

  const [mirroredSelectionContext, setMirroredSelectionContext] = useState(
    `${displayPageNo}:${highlightKey ?? ''}`
  )
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(highlightKey)

  const selectionContext = `${displayPageNo}:${highlightKey ?? ''}`
  if (selectionContext !== mirroredSelectionContext) {
    setMirroredSelectionContext(selectionContext)
    setSelectedGroupKey(highlightKey)
  }

  const selectedGroup = selectedGroupKey
    ? (hotspotGroups.find((g) => g.key === selectedGroupKey) ?? null)
    : null

  const markFailed = (url: string) => {
    setFailedUrls((prev) => {
      if (prev.has(url)) return prev
      const next = new Set(prev)
      next.add(url)
      return next
    })
  }

  const goPrev = () => {
    if (safeIndex > 0) {
      onPageChange(safeIndex)
    }
  }

  const goNext = () => {
    if (safeIndex < totalPages - 1) {
      onPageChange(safeIndex + 2)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      goPrev()
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      goNext()
    }
  }

  const renderHotspotOverlays = (testIdPrefix: string) => (
    <>
      {validBbox && !hotspotGroups.some((g) => g.key === highlightKey) ? (
        <div
          aria-hidden="true"
          data-testid={`${testIdPrefix}-tile-highlight`}
          className="pointer-events-none absolute rounded-md border-2 border-berry bg-berry/15 shadow-xs"
          style={{
            left: `${validBbox[0] * 100}%`,
            top: `${validBbox[1] * 100}%`,
            width: `${(validBbox[2] - validBbox[0]) * 100}%`,
            height: `${(validBbox[3] - validBbox[1]) * 100}%`,
          }}
        />
      ) : null}

      {showHotspots
        ? hotspotGroups.map((group) => {
            const isSelected = group.key === selectedGroup?.key
            const firstOffer = group.offers[0]
            const baseName = firstOffer.product.brand
              ? `${firstOffer.product.brand} ${firstOffer.product.name}`
              : firstOffer.product.name
            const ariaLabel =
              group.offers.length > 1
                ? t('campaigns.hotspotAriaMulti', {
                    name: baseName,
                    count: group.offers.length,
                    price: group.primaryPriceLabel,
                  })
                : t('campaigns.hotspotAriaSingle', {
                    name: baseName,
                    price: group.primaryPriceLabel,
                  })
            return (
              <button
                key={group.key}
                type="button"
                data-testid={`${testIdPrefix}-hotspot-${group.key}`}
                aria-pressed={isSelected}
                aria-label={ariaLabel}
                onClick={() => setSelectedGroupKey(isSelected ? null : group.key)}
                className={cn(
                  'group absolute cursor-pointer rounded-md border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry',
                  isSelected
                    ? 'z-20 border-2 border-berry bg-berry/20 ring-2 ring-berry ring-offset-1'
                    : 'z-10 border-berry/45 bg-surface/5 hover:border-2 hover:border-berry hover:bg-berry/15 focus-visible:border-2 focus-visible:border-berry focus-visible:bg-berry/15'
                )}
                style={{
                  left: `${group.bbox[0] * 100}%`,
                  top: `${group.bbox[1] * 100}%`,
                  width: `${(group.bbox[2] - group.bbox[0]) * 100}%`,
                  height: `${(group.bbox[3] - group.bbox[1]) * 100}%`,
                }}
              >
                <span
                  className={cn(
                    'pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-dark px-2 py-0.5 text-xs font-bold text-ink-on-dark shadow-sm transition-opacity',
                    group.bbox[1] < 0.06 ? 'top-1' : '-top-6',
                    isSelected
                      ? 'opacity-100'
                      : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
                  )}
                >
                  {group.primaryPriceLabel}
                  {group.offers.length > 1
                    ? ` · ${t('campaigns.hotspotVariantCount', { count: group.offers.length })}`
                    : ''}
                </span>
              </button>
            )
          })
        : null}
    </>
  )

  const renderSelectedProductPanel = (testId: string) => {
    if (!selectedGroup) return null
    return (
      <div
        data-testid={testId}
        className="space-y-3 rounded-xl border border-berry/30 bg-berry-softer/40 p-3.5 text-left"
      >
        <p className="text-xs font-extrabold uppercase tracking-wide text-berry-deep">
          {selectedGroup.offers.length > 1
            ? t('campaigns.selectedProductMultiTitle', { count: selectedGroup.offers.length })
            : t('campaigns.selectedProductTitle')}
        </p>

        <ul className="space-y-2.5">
          {selectedGroup.offers.map((offer) => {
            const descriptor = [
              offer.product.sizeLabel,
              offer.product.packLabel,
              offer.product.variant,
            ]
              .filter((p): p is string => Boolean(p && p.trim()))
              .join(' · ')
            const inShopping = personal?.isOfferInShopping(offer.offerId) ?? false
            const isWatched = personal?.isProductWatched(offer.product.id) ?? false

            return (
              <li
                key={offer.offerId}
                data-testid={`${testId}-offer-${offer.offerId}`}
                className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-3 sm:flex-row sm:items-start"
              >
                <SelectedOfferThumbnail offer={offer} />

                <div className="min-w-0 flex-1 space-y-2">
                  <div>
                    {offer.product.brand ? (
                      <p className="text-xs font-extrabold text-ink">{offer.product.brand}</p>
                    ) : null}
                    <h4 className="text-sm font-bold text-ink">{offer.product.name}</h4>
                    {descriptor ? (
                      <p className="text-xs font-medium text-ink-3">{descriptor}</p>
                    ) : null}
                  </div>

                  <ConditionBadges
                    prices={offer.prices}
                    memberRequired={offer.memberRequired}
                    multiBuyQuantity={offer.multiBuyQuantity}
                    multiBuyTotal={offer.multiBuyTotal}
                    quantityLimit={offer.quantityLimit}
                    pwpMinSpendIdr={offer.pwpMinSpendIdr}
                    referenceBasis={offer.referenceBasis}
                    referenceAmount={offer.referenceAmount}
                    muted={muted}
                    locale={locale}
                  />

                  <p className="text-xs font-medium text-ink-3">
                    {t('truth.validRange', {
                      dateRange: formatWibDateRange(
                        offer.validFrom,
                        offer.validUntilInclusive,
                        locale
                      ),
                    })}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Link
                      to="/products/$productId"
                      params={{ productId: offer.product.id }}
                      onClick={() => setZoomOpen(false)}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-dark px-3.5 text-xs font-bold text-ink-on-dark hover:bg-dark-2"
                    >
                      {t('campaigns.viewProductDetail')}
                    </Link>

                    {personal ? (
                      <>
                        <button
                          type="button"
                          disabled={muted}
                          aria-pressed={inShopping}
                          onClick={() => void personal.toggleOfferInShopping(offer)}
                          className={cn(
                            'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-colors disabled:opacity-50',
                            inShopping
                              ? 'bg-berry text-white'
                              : 'border border-line-control bg-surface text-ink hover:bg-surface-2'
                          )}
                        >
                          {inShopping ? (
                            <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                          ) : (
                            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                          )}
                          <span>
                            {inShopping ? t('truth.inShopping') : t('truth.addToShoppingShort')}
                          </span>
                        </button>

                        <button
                          type="button"
                          aria-pressed={isWatched}
                          onClick={() => void personal.toggleProductWatch(offer)}
                          className={cn(
                            'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors',
                            isWatched
                              ? 'border-berry bg-berry-soft text-berry-deep'
                              : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                          )}
                        >
                          <Bookmark className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>
                            {isWatched ? t('truth.watchingProduct') : t('truth.watchProduct')}
                          </span>
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      </div>
    )
  }

  if (totalPages === 0 || !currentPage) {
    return (
      <section
        aria-label={t('campaigns.tabBrochure', { pages: 0 })}
        className="rounded-2xl border border-line-2 bg-surface-2 p-6 text-center"
      >
        <BookOpen className="mx-auto h-8 w-8 text-ink-3" aria-hidden="true" />
        <p className="mt-2 text-sm font-semibold text-ink-2">{copy.campaignBrochureUnavailable}</p>
        {officialSourceUrl ? (
          <a
            href={officialSourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-berry-deep hover:bg-surface-2"
          >
            <span>{t('common.openOfficialSource')}</span>
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
          </a>
        ) : null}
      </section>
    )
  }

  const altText = t('campaigns.brochureAlt', {
    store: storeName,
    title: campaignTitle,
    page: displayPageNo,
    total: totalPages,
  })

  return (
    <section
      aria-label={t('campaigns.tabBrochure', { pages: totalPages })}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="space-y-3 rounded-2xl border border-line-2 bg-surface p-4 focus-visible:outline-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safeIndex <= 0}
            onClick={goPrev}
            aria-label={t('common.previous')}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">{t('common.previous')}</span>
          </button>

          <span className="px-2 text-xs font-bold tabular-nums text-ink">
            {t('common.pageOf', { page: displayPageNo, total: totalPages })}
          </span>

          <button
            type="button"
            disabled={safeIndex >= totalPages - 1}
            onClick={goNext}
            aria-label={t('common.next')}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span className="hidden sm:inline">{t('common.next')}</span>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasHotspots ? (
            <button
              type="button"
              data-testid="brochure-toggle-hotspots"
              aria-pressed={showHotspots}
              aria-label={
                showHotspots
                  ? t('campaigns.productBoxesToggleOn')
                  : t('campaigns.productBoxesToggleOff')
              }
              onClick={() => setShowHotspots((v) => !v)}
              className={cn(
                'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors',
                showHotspots
                  ? 'border-berry bg-berry text-white'
                  : 'border-line-control bg-surface text-ink hover:bg-surface-2'
              )}
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
              <span>{t('campaigns.productBoxesToggle')}</span>
            </button>
          ) : null}

          <button
            type="button"
            disabled={!showImage}
            onClick={() => setZoomOpen(true)}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Maximize2 className="h-4 w-4" aria-hidden="true" />
            <span>{t('campaigns.expandBrochure')}</span>
          </button>
        </div>
      </div>

      <div className="flex min-h-[320px] items-center justify-center overflow-hidden rounded-xl border border-line bg-surface-2">
        {showImage && pageUrl ? (
          <div className="relative inline-block max-w-full">
            <img
              src={pageUrl}
              alt={altText}
              loading="lazy"
              decoding="async"
              onError={() => markFailed(pageUrl)}
              className="block max-h-[600px] w-auto object-contain"
            />
            {renderHotspotOverlays('brochure')}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-ink-2">
            <BookOpen className="h-8 w-8 text-ink-3" aria-hidden="true" />
            <p className="text-sm font-bold text-ink">{t('common.imageUnavailable')}</p>
            {pageSourceUrl ? (
              <a
                href={pageSourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep"
              >
                <span>{t('common.openOfficialSource')}</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            ) : null}
          </div>
        )}
      </div>

      {renderSelectedProductPanel('brochure-selected-product-panel')}

      <p className="text-xs text-ink-3">{copy.campaignKeyboardHint}</p>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs text-ink-2">
        <span>{copy.campaignAttributionFooter(currentPage.attribution ?? retailerName)}</span>
        {pageSourceUrl ? (
          <a
            href={pageSourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-1.5 font-bold text-berry-deep hover:underline"
          >
            <span>{t('common.openOfficialSource')}</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        ) : null}
      </footer>

      <ModalDialog
        open={zoomOpen}
        onClose={() => setZoomOpen(false)}
        title={copy.campaignZoomDialogTitle}
        description={t('common.pageOf', { page: displayPageNo, total: totalPages })}
        className="max-w-4xl"
      >
        <div className="space-y-3" onKeyDown={handleKeyDown}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={safeIndex <= 0}
              onClick={goPrev}
              className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span>{t('common.previous')}</span>
            </button>

            <div className="flex items-center gap-2">
              <span className="text-xs font-bold tabular-nums text-ink">
                {t('common.pageOf', { page: displayPageNo, total: totalPages })}
              </span>
              {hasHotspots ? (
                <button
                  type="button"
                  data-testid="brochure-zoom-toggle-hotspots"
                  aria-pressed={showHotspots}
                  onClick={() => setShowHotspots((v) => !v)}
                  className={cn(
                    'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold',
                    showHotspots
                      ? 'border-berry bg-berry text-white'
                      : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                  )}
                >
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  <span>{t('campaigns.productBoxesToggle')}</span>
                </button>
              ) : null}
            </div>

            <button
              type="button"
              disabled={safeIndex >= totalPages - 1}
              onClick={goNext}
              className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
            >
              <span>{t('common.next')}</span>
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          {showImage && pageUrl ? (
            <div className="overflow-auto rounded-xl border border-line bg-surface-2 p-2 text-center">
              <div className="relative inline-block max-w-full">
                <img
                  src={pageUrl}
                  alt={altText}
                  className="mx-auto block max-h-[72dvh] w-auto object-contain"
                />
                {renderHotspotOverlays('brochure-zoom')}
              </div>
            </div>
          ) : null}
          {renderSelectedProductPanel('brochure-zoom-selected-product-panel')}
        </div>
      </ModalDialog>
    </section>
  )
}
