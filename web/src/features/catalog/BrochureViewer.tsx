import { useEffect, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import {
  BookOpen,
  Check,
  ExternalLink,
  Eye,
  Heart,
  Info,
  Maximize2,
  ShoppingBag,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { parseEvidenceBbox, type EvidenceBbox } from '../../components/BrochureCropPreview'
import { ConditionBadges } from '../../components/ConditionBadges'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { useIsMember } from '../../lib/member-preference'
import type { PersonalActionsResult } from '../../lib/personal-actions'
import {
  formatIdr,
  formatProductDescriptor,
  formatProductTitle,
  formatWibDateRange,
} from '../../lib/truth-formatters'
import { getCatalogCopy } from './catalog-copy'
import { BrochureFullscreen, type BrochurePopupAnchor } from './BrochureFullscreen'
import { BrochurePager, clampPageIndex, steppedPageNo } from './BrochurePager'
import { normalizeBboxKey, type BrochurePageDto } from './brochure-evidence'
import { useBrochureSwipe } from './use-brochure-swipe'

export type { BrochurePageDto } from './brochure-evidence'

export interface BrochureHotspotGroup {
  key: string
  bbox: EvidenceBbox
  offers: PublicOfferDto[]
  primaryPriceLabel: string
}

const BROCHURE_ACTION_BASE =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold'
const BROCHURE_ACTION_CLASS = `${BROCHURE_ACTION_BASE} a1-secondary-cta text-a1-cream`
const BROCHURE_ACTION_SELECTED_CLASS = `${BROCHURE_ACTION_BASE} a1-berry-cta border border-berry text-white`

const INSTAGRAM_HANDLE_PATTERN =
  /(?<![A-Za-z0-9._])@([A-Za-z0-9_](?:[A-Za-z0-9._]{0,28}[A-Za-z0-9_])?)(?![A-Za-z0-9._])/

/**
 * Resolves an Instagram `@handle` inside an attribution string only when the
 * page's own source URL is Instagram. The handle opens the public profile in a
 * new tab; the source CTA still opens the exact post.
 */
function resolveInstagramProfileLink(
  sourceUrl: string | null,
  attribution: string
): { start: number; end: number; href: string } | null {
  if (!sourceUrl) {
    return null
  }
  let hostname: string
  try {
    hostname = new URL(sourceUrl).hostname.toLowerCase()
  } catch {
    return null
  }
  if (hostname !== 'instagram.com' && !hostname.endsWith('.instagram.com')) {
    return null
  }
  const match = INSTAGRAM_HANDLE_PATTERN.exec(attribution)
  const handle = match?.[1]
  if (!match || !handle) {
    return null
  }
  return {
    start: match.index,
    end: match.index + match[0].length,
    href: `https://www.instagram.com/${handle}/`,
  }
}

function renderAttributionText(attribution: string, sourceUrl: string | null) {
  const profile = resolveInstagramProfileLink(sourceUrl, attribution)
  if (!profile) {
    return attribution
  }
  return (
    <>
      {attribution.slice(0, profile.start)}
      <a
        href={profile.href}
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-sm font-bold text-gold underline decoration-gold/60 underline-offset-2 transition-colors hover:text-a1-gold-hi focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-a1-gold-hi"
      >
        {attribution.slice(profile.start, profile.end)}
      </a>
      {attribution.slice(profile.end)}
    </>
  )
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
  /**
   * Page the `highlightBbox` evidence belongs to. The highlight and its
   * selected hotspot are suppressed on other pages (#1247). Leave undefined
   * to keep the standalone viewer's prop-only highlight behavior; pass `null`
   * to suppress the highlight while the evidence page is still resolving.
   */
  highlightPageNo?: number | null
  pageOffers?: readonly PublicOfferDto[]
  personal?: PersonalActionsResult
  muted?: boolean
  /**
   * Upcoming/withdrawn campaign product facts stay visible, but their public
   * product-detail reader has no upcoming/withdrawn status and would 404, so
   * the Detail action is suppressed (PR #1350 review A1).
   */
  productDetailLinkEnabled?: boolean
  /**
   * URL-backed overlay requests. The validated search is the source of truth
   * after hydration: a local open/close updates the URL, and Back/Forward or a
   * deep link changes these props and is mirrored into local overlay state
   * (A3/A4). During SSR/hydration the parent passes false so the first client
   * render matches the server HTML.
   */
  fullscreenRequested?: boolean
  popupRequested?: boolean
  onViewStateChange?: (patch: {
    bbox?: string | null
    fullscreen?: boolean
    popup?: boolean
  }) => void
}

interface SelectedProductPanelProps {
  group: BrochureHotspotGroup
  locale: AppLocale
  muted: boolean
  personal?: PersonalActionsResult
  testId: string
  compact?: boolean
  productDetailLinkEnabled?: boolean
}

/**
 * Selected brochure tile details shown directly under the page (inline) or in
 * the tile-side popup (fullscreen). The old thumbnail, “Produk dari ubin
 * brosur” heading and outer panel were removed (owner refinement 2026-12-31) so
 * the single bordered product card sits immediately below the brochure image.
 */
function SelectedProductPanel({
  group,
  locale,
  muted,
  personal,
  testId,
  compact = false,
  productDetailLinkEnabled = true,
}: SelectedProductPanelProps) {
  const { t } = useTranslation()
  const isMember = useIsMember()

  return (
    <div data-testid={testId} className="text-left text-ink">
      <ul className={compact ? 'space-y-2' : 'space-y-3'}>
        {group.offers.map((offer) => {
          const descriptor = formatProductDescriptor(offer.product, locale)
          const productTitle = formatProductTitle(offer.product)
          const inShopping = personal?.isOfferInShopping(offer.offerId) ?? false
          const isWatched = personal?.isProductWatched(offer.product.id) ?? false

          return (
            <li
              key={offer.offerId}
              data-testid={`${testId}-offer-${offer.offerId}`}
              className={cn(
                'rounded-xl border border-a1-gold-line-mid bg-surface text-ink',
                compact ? 'space-y-2 p-2.5' : 'space-y-2.5 p-3'
              )}
            >
              <div className={compact ? 'pr-10' : undefined}>
                {productTitle ? (
                  <h4 className="text-sm font-bold text-ink">{productTitle}</h4>
                ) : null}
                {descriptor ? <p className="text-xs font-medium text-ink-3">{descriptor}</p> : null}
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
                chipVariant="card"
                isMember={isMember}
                conditionOffer={offer}
              />

              <p className="text-xs font-medium text-ink-3">
                {t('truth.validRange', {
                  dateRange: formatWibDateRange(offer.validFrom, offer.validUntilInclusive, locale),
                })}
              </p>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {productDetailLinkEnabled ? (
                  <Link
                    to="/products/$productId"
                    params={{ productId: offer.product.id }}
                    className={BROCHURE_ACTION_CLASS}
                  >
                    <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{t('campaigns.viewProductDetail')}</span>
                  </Link>
                ) : null}

                {personal ? (
                  <>
                    <button
                      type="button"
                      disabled={muted}
                      aria-pressed={inShopping}
                      onClick={() => void personal.toggleOfferInShopping(offer)}
                      className={
                        inShopping ? BROCHURE_ACTION_SELECTED_CLASS : BROCHURE_ACTION_CLASS
                      }
                    >
                      {inShopping ? (
                        <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <ShoppingBag className="h-4 w-4 shrink-0" aria-hidden="true" />
                      )}
                      <span>
                        {inShopping ? t('truth.inShopping') : t('truth.addToShoppingShort')}
                      </span>
                    </button>

                    <button
                      type="button"
                      aria-pressed={isWatched}
                      onClick={() => void personal.toggleProductWatch(offer)}
                      className={isWatched ? BROCHURE_ACTION_SELECTED_CLASS : BROCHURE_ACTION_CLASS}
                    >
                      <Heart
                        className={cn('h-4 w-4 shrink-0', isWatched && 'fill-current')}
                        aria-hidden="true"
                      />
                      <span>
                        {isWatched ? t('truth.watchingProduct') : t('truth.watchProduct')}
                      </span>
                    </button>
                  </>
                ) : null}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/**
 * Keyboard-complete original brochure viewer supporting lazy image loading, missing-image
 * fallback with direct official source link, ArrowLeft/ArrowRight navigation, interactive
 * clickable product hotspots (grouped for split tiles), and a fullscreen lightbox.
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
  highlightPageNo,
  pageOffers = [],
  personal,
  muted = false,
  productDetailLinkEnabled = true,
  fullscreenRequested = false,
  popupRequested = false,
  onViewStateChange,
}: BrochureViewerProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)

  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(() => new Set())
  const [fullscreenOpen, setFullscreenOpen] = useState(fullscreenRequested)
  const [showHotspots, setShowHotspots] = useState(true)
  const [popupSelection, setPopupSelection] = useState<{
    groupKey: string
    rect: BrochurePopupAnchor
  } | null>(null)
  const [popupRestorePending, setPopupRestorePending] = useState(
    popupRequested && fullscreenRequested
  )
  const [mirroredFullscreenRequest, setMirroredFullscreenRequest] = useState(fullscreenRequested)
  const [mirroredPopupRequest, setMirroredPopupRequest] = useState(
    popupRequested && fullscreenRequested
  )

  const totalPages = pages.length
  const safeIndex = clampPageIndex(activePageNo, totalPages)
  const currentPage = pages[safeIndex] ?? null
  const displayPageNo = currentPage?.pageNo ?? 1
  const highlightOnPage =
    highlightPageNo === undefined || (highlightPageNo !== null && highlightPageNo === displayPageNo)
  const validBbox = highlightOnPage ? parseEvidenceBbox(highlightBbox) : null
  const highlightKey = validBbox ? normalizeBboxKey(validBbox) : null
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

  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(highlightKey)
  const [lastLocalSelectionKey, setLastLocalSelectionKey] = useState<string | null>(highlightKey)
  const [mirroredPageNo, setMirroredPageNo] = useState(displayPageNo)
  const [mirroredHighlightKey, setMirroredHighlightKey] = useState<string | null>(highlightKey)

  // Selection is URL-backed for the product-detail return path. Local
  // selections reach the URL through replace navigation; only an externally
  // changed highlight (page change, browser back, deep link) should reset the
  // local selection or close the popup.
  if (mirroredPageNo !== displayPageNo) {
    setMirroredPageNo(displayPageNo)
    setMirroredHighlightKey(highlightKey)
    setLastLocalSelectionKey(highlightKey)
    setPopupRestorePending(false)
    if (selectedGroupKey !== highlightKey) {
      setSelectedGroupKey(highlightKey)
    }
    if (popupSelection !== null) {
      setPopupSelection(null)
    }
  } else if (mirroredHighlightKey !== highlightKey) {
    setMirroredHighlightKey(highlightKey)
    if (highlightKey !== lastLocalSelectionKey) {
      setLastLocalSelectionKey(highlightKey)
      setPopupRestorePending(false)
      setSelectedGroupKey(highlightKey)
      setPopupSelection(null)
    }
  }

  // Search is authoritative after hydration. Only react when the URL-backed
  // request itself changes: local clicks update local state first and then
  // emit the same value to the URL, so the resulting prop change is a no-op
  // here. Same-route Back/Forward and deep links flip these props and reopen
  // or dismiss the dialog/popup (A4).
  if (mirroredFullscreenRequest !== fullscreenRequested) {
    setMirroredFullscreenRequest(fullscreenRequested)
    if (fullscreenRequested) {
      setFullscreenOpen(true)
      if (popupRequested && popupSelection === null) {
        setPopupRestorePending(true)
      }
    } else {
      setFullscreenOpen(false)
      setPopupRestorePending(false)
      setPopupSelection(null)
    }
  }
  if (mirroredPopupRequest !== (popupRequested && fullscreenRequested)) {
    const popupRequest = popupRequested && fullscreenRequested
    setMirroredPopupRequest(popupRequest)
    if (popupRequest) {
      if (popupSelection === null) {
        setPopupRestorePending(true)
      }
    } else {
      setPopupRestorePending(false)
      setPopupSelection(null)
    }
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
    const prevPageNo = steppedPageNo(activePageNo, totalPages, -1)
    if (prevPageNo !== null) {
      onPageChange(prevPageNo)
    }
  }

  const goNext = () => {
    const nextPageNo = steppedPageNo(activePageNo, totalPages, 1)
    if (nextPageNo !== null) {
      onPageChange(nextPageNo)
    }
  }

  const swipeHandlers = useBrochureSwipe({
    onSwipeLeft: goNext,
    onSwipeRight: goPrev,
  })

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // The fullscreen dialog owns ArrowLeft/ArrowRight while it is open (A2):
    // stand down so a press does not start a second navigation attempt from
    // this handler while the dialog is handling the keys.
    if (fullscreenOpen) {
      return
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      goPrev()
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      goNext()
    }
  }

  const emitViewStateChange = (patch: {
    bbox?: string | null
    fullscreen?: boolean
    popup?: boolean
  }) => {
    onViewStateChange?.(patch)
  }

  const closeFullscreen = () => {
    setPopupRestorePending(false)
    setFullscreenOpen(false)
    setPopupSelection(null)
    emitViewStateChange({ fullscreen: false, popup: false })
  }

  const closePopup = () => {
    setLastLocalSelectionKey(null)
    setPopupRestorePending(false)
    setSelectedGroupKey(null)
    setPopupSelection(null)
    emitViewStateChange({ bbox: null, popup: false })
  }

  const toggleHotspots = () => {
    const next = !showHotspots
    setShowHotspots(next)
    if (!next) {
      const hadOpenPopup = popupSelection !== null || popupRestorePending
      setPopupRestorePending(false)
      setPopupSelection(null)
      if (hadOpenPopup) {
        emitViewStateChange({ popup: false })
      }
    }
  }

  const handleHotspotClick = (
    group: BrochureHotspotGroup,
    event: ReactMouseEvent<HTMLButtonElement>,
    mode: 'inline' | 'fullscreen'
  ) => {
    const isSelected = group.key === selectedGroup?.key
    // An inline selection survives opening the fullscreen viewer, but its
    // popup has not been placed yet. The first fullscreen tap on that same
    // hotspot should open the popup instead of toggling the selection off.
    const popupOpenForGroup = mode === 'fullscreen' && popupSelection?.groupKey === group.key
    if (isSelected && (mode === 'inline' || popupOpenForGroup)) {
      setLastLocalSelectionKey(null)
      setPopupRestorePending(false)
      setSelectedGroupKey(null)
      setPopupSelection(null)
      emitViewStateChange({ bbox: null, popup: false })
      return
    }
    setLastLocalSelectionKey(group.key)
    setPopupRestorePending(false)
    setSelectedGroupKey(group.key)
    if (mode === 'fullscreen') {
      const rect = event.currentTarget.getBoundingClientRect()
      setPopupSelection({
        groupKey: group.key,
        rect: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
        },
      })
      emitViewStateChange({ bbox: group.key, popup: true })
    } else {
      setPopupSelection(null)
      emitViewStateChange({ bbox: group.key, popup: false })
    }
  }

  useEffect(() => {
    if (!fullscreenOpen) {
      return
    }
    // A viewport change invalidates the tile rect the popup was positioned against.
    const handleResize = () => {
      if (popupSelection === null && !popupRestorePending) {
        return
      }
      setPopupRestorePending(false)
      setPopupSelection(null)
      onViewStateChange?.({ popup: false })
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [fullscreenOpen, popupRestorePending, popupSelection, onViewStateChange])

  // Returning from product detail restores the fullscreen popup too. The
  // anchor rect is not URL data, so measure the restored hotspot once its
  // image is laid out and the page offers have resolved.
  useEffect(() => {
    if (!fullscreenOpen || !popupRestorePending || !selectedGroupKey || !selectedGroup) {
      return
    }
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let attempts = 0
    const tryPlace = () => {
      if (cancelled) {
        return
      }
      const hotspot = document.querySelector<HTMLElement>(
        `[data-testid="brochure-fullscreen"] [data-testid="brochure-zoom-hotspot-${selectedGroupKey}"]`
      )
      const rect = hotspot?.getBoundingClientRect()
      if (rect && rect.width > 0 && rect.height > 0) {
        setPopupRestorePending(false)
        setPopupSelection({
          groupKey: selectedGroupKey,
          rect: {
            left: rect.left,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
          },
        })
        return
      }
      attempts += 1
      if (attempts < 300) {
        timer = setTimeout(tryPlace, 16)
      }
    }
    timer = setTimeout(tryPlace, 0)
    return () => {
      cancelled = true
      if (timer !== null) {
        clearTimeout(timer)
      }
    }
  }, [fullscreenOpen, popupRestorePending, selectedGroup, selectedGroupKey])

  const renderHotspotOverlays = (testIdPrefix: string, mode: 'inline' | 'fullscreen') => (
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
            const baseName = formatProductTitle(firstOffer.product)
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
                onClick={(event) => handleHotspotClick(group, event, mode)}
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
                    'pointer-events-none absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-a1-gold-line-strong bg-a1-espresso px-2 py-0.5 text-xs font-bold text-a1-cream shadow-[var(--a1-shadow-add)] transition-opacity',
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

  const renderSelectedProductPanel = (testId: string, compact = false) => {
    if (!selectedGroup) return null
    return (
      <SelectedProductPanel
        group={selectedGroup}
        locale={locale}
        muted={muted}
        personal={personal}
        testId={testId}
        compact={compact}
        productDetailLinkEnabled={productDetailLinkEnabled}
      />
    )
  }

  if (totalPages === 0 || !currentPage) {
    return (
      <section
        aria-label={t('campaigns.tabBrochure', { pages: 0 })}
        className="a1-panel-dark rounded-2xl p-6 text-center"
      >
        <BookOpen className="mx-auto h-8 w-8 text-gold" aria-hidden="true" />
        <p className="mt-2 text-sm font-semibold text-a1-cream-2">
          {copy.campaignBrochureUnavailable}
        </p>
        {officialSourceUrl ? (
          <a
            href={officialSourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="a1-secondary-cta mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-bold text-a1-cream"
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
  const popupGroup =
    showHotspots && selectedGroup && popupSelection?.groupKey === selectedGroup.key
      ? selectedGroup
      : null

  return (
    <section
      aria-label={t('campaigns.tabBrochure', { pages: totalPages })}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      className="a1-panel-dark space-y-3 rounded-2xl p-4 focus-visible:outline-2"
    >
      <div className="flex flex-wrap items-center justify-end gap-2">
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
            onClick={toggleHotspots}
            className={cn(
              'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold',
              showHotspots
                ? 'a1-berry-cta border border-berry text-white'
                : 'a1-secondary-cta text-a1-cream'
            )}
          >
            <Eye className="h-4 w-4" aria-hidden="true" />
            <span>{t('campaigns.productBoxesToggle')}</span>
          </button>
        ) : null}

        <button
          type="button"
          disabled={!showImage}
          onClick={() => {
            setPopupRestorePending(false)
            setPopupSelection(null)
            setFullscreenOpen(true)
            emitViewStateChange({ fullscreen: true, popup: false })
          }}
          className="a1-secondary-cta inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold text-a1-cream"
        >
          <Maximize2 className="h-4 w-4" aria-hidden="true" />
          <span>{t('campaigns.expandBrochure')}</span>
        </button>
      </div>

      <div className="flex items-center justify-center">
        <BrochurePager
          activePageNo={activePageNo}
          totalPages={totalPages}
          onPageChange={onPageChange}
          ariaLabel={t('campaigns.brochurePagerLabel')}
          testId="campaign-brochure-pager"
        />
      </div>

      <div
        {...swipeHandlers}
        className="flex min-h-[320px] touch-pan-y items-center justify-center overflow-hidden rounded-xl border border-a1-gold-line-mid bg-a1-espresso"
      >
        {showImage && pageUrl ? (
          <div className="relative inline-block max-w-full">
            <img
              src={pageUrl}
              alt={altText}
              loading="lazy"
              decoding="async"
              draggable={false}
              onDragStart={(event) => event.preventDefault()}
              onError={() => markFailed(pageUrl)}
              className="block max-h-[600px] w-auto select-none object-contain"
            />
            {renderHotspotOverlays('brochure', 'inline')}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 p-6 text-center text-a1-cream-2">
            <BookOpen className="h-8 w-8 text-gold" aria-hidden="true" />
            <p className="text-sm font-bold text-a1-cream">{t('common.imageUnavailable')}</p>
            {pageSourceUrl ? (
              <a
                href={pageSourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="a1-secondary-cta mt-1 inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-bold text-a1-cream"
              >
                <span>{t('common.openOfficialSource')}</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            ) : null}
          </div>
        )}
      </div>

      {renderSelectedProductPanel('brochure-selected-product-panel')}

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-a1-gold-line-mid pt-3 text-xs text-a1-cream-2">
        <span>
          {renderAttributionText(
            copy.campaignAttributionFooter(currentPage.attribution ?? retailerName),
            pageSourceUrl
          )}
        </span>
        {pageSourceUrl ? (
          <a
            href={pageSourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="a1-secondary-cta inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-bold text-a1-cream"
          >
            <span>{t('common.openOfficialSource')}</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        ) : null}
      </footer>

      {fullscreenOpen ? (
        <BrochureFullscreen
          ariaLabel={copy.campaignZoomDialogTitle}
          pageUrl={pageUrl}
          pageAlt={altText}
          pageNo={displayPageNo}
          totalPages={totalPages}
          pageSourceUrl={pageSourceUrl}
          showImage={showImage}
          onImageError={() => {
            if (pageUrl) {
              markFailed(pageUrl)
            }
          }}
          hasPrev={safeIndex > 0}
          hasNext={safeIndex < totalPages - 1}
          onPrev={goPrev}
          onNext={goNext}
          onClose={closeFullscreen}
          onClosePopup={closePopup}
          showHotspots={showHotspots}
          hasHotspots={hasHotspots}
          onToggleHotspots={toggleHotspots}
          hotspotOverlay={renderHotspotOverlays('brochure-zoom', 'fullscreen')}
          popupContent={
            popupGroup
              ? renderSelectedProductPanel('brochure-zoom-selected-product-panel', true)
              : null
          }
          popupAnchor={popupGroup ? (popupSelection?.rect ?? null) : null}
        />
      ) : null}
    </section>
  )
}
