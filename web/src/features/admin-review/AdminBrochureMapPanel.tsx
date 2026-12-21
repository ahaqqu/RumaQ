import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Pencil,
  RefreshCw,
  Split,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { BrochureCropPreview, parseEvidenceBbox } from '../../components/BrochureCropPreview'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import type { AppLocale } from '../../i18n'
import {
  adminRevisionPageTilesQueryOptions,
  adminRevisionPagesQueryOptions,
  type AdminHeldTileDto,
  type AdminRevisionPageTileDto,
} from '../../lib/admin-queries'
import { cn } from '../../lib/cn'
import { formatIdr, formatWibDateRange } from '../../lib/truth-formatters'
import {
  LiveOfferEditModal,
  LiveOfferHideModal,
  type EditableLiveOffer,
} from './LiveOffersAndReportsPanel'
import { RescueEditModal, RescueSplitModal, useHeldReasonCopy } from './RescueTileModals'

const MIN_ZOOM = 0.75
const MAX_ZOOM = 2.5
const ZOOM_STEP = 0.25

export interface AdminBrochureMapPanelProps {
  revisionId: string
  onOpenReviewQueue?: () => void
}

/**
 * Interactive desktop-first brochure map for admins: click any color-coded tile overlay
 * (published/held/pending) on a brochure page to inspect crop evidence and run direct
 * Edit/Hide (published) or Edit & Terbitkan / Pisah & Terbitkan (held) actions.
 */
export function AdminBrochureMapPanel({
  revisionId,
  onOpenReviewQueue,
}: AdminBrochureMapPanelProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const getReasonCopy = useHeldReasonCopy()

  const [mirroredRevId, setMirroredRevId] = useState(revisionId)
  const [activePageNo, setActivePageNo] = useState<number>(1)
  const [selectedTileId, setSelectedTileId] = useState<string | null>(null)
  const [showBoxes, setShowBoxes] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [notice, setNotice] = useState<string | null>(null)

  const [editOfferTarget, setEditOfferTarget] = useState<EditableLiveOffer | null>(null)
  const [hideOfferTarget, setHideOfferTarget] = useState<EditableLiveOffer | null>(null)
  const [rescueEditTarget, setRescueEditTarget] = useState<AdminHeldTileDto | null>(null)
  const [rescueSplitTarget, setRescueSplitTarget] = useState<AdminHeldTileDto | null>(null)

  if (revisionId !== mirroredRevId) {
    setMirroredRevId(revisionId)
    setActivePageNo(1)
    setSelectedTileId(null)
    setZoom(1)
    setNotice(null)
  }

  const pagesQuery = useQuery({
    ...adminRevisionPagesQueryOptions(revisionId),
    enabled: Boolean(revisionId),
  })

  const pages = pagesQuery.data?.pages ?? []
  const currentPageMeta =
    pages.find((p) => p.pageNo === activePageNo) ?? (pages.length > 0 ? pages[0] : null)
  const effectivePageNo = currentPageMeta?.pageNo ?? activePageNo
  const currentPageIndex = currentPageMeta
    ? pages.findIndex((p) => p.pageNo === currentPageMeta.pageNo)
    : -1

  const tilesQuery = useQuery({
    ...adminRevisionPageTilesQueryOptions(revisionId, effectivePageNo),
    enabled: Boolean(revisionId) && currentPageMeta !== null,
  })

  if (!revisionId) {
    return (
      <section
        data-testid="admin-map-panel-empty-rev"
        className="rounded-2xl border border-line-2 bg-surface p-8 text-center text-sm font-semibold text-ink-2"
      >
        {t('admin.mapSelectRevisionHint')}
      </section>
    )
  }

  const pageData = tilesQuery.data?.page ?? null
  const tiles = tilesQuery.data?.tiles ?? []
  const mappedTiles = tiles.filter((tile) => parseEvidenceBbox(tile.evidenceBbox) !== null)
  const unmappedTiles = tiles.filter((tile) => parseEvidenceBbox(tile.evidenceBbox) === null)
  const selectedTile: AdminRevisionPageTileDto | null =
    tiles.find((tile) => tile.sourceTileId === selectedTileId) ?? null
  const pageImageUrl = pageData?.publicUrl ?? currentPageMeta?.publicUrl ?? null

  const switchPage = (nextPageNo: number) => {
    setActivePageNo(nextPageNo)
    setSelectedTileId(null)
    setNotice(null)
  }

  const statusLabel = (status: AdminRevisionPageTileDto['status']) => {
    if (status === 'published') return t('admin.mapInspectorStatusPublished')
    if (status === 'held') return t('admin.mapInspectorStatusHeld')
    return t('admin.mapInspectorStatusPending')
  }

  const statusBadgeClass = (status: AdminRevisionPageTileDto['status']) => {
    if (status === 'published') return 'bg-emerald-soft text-emerald-ink'
    if (status === 'held') return 'bg-danger-soft text-danger'
    return 'bg-surface-2 text-ink-2'
  }

  const overlayClass = (status: AdminRevisionPageTileDto['status'], selected: boolean) => {
    if (selected) {
      return 'z-20 border-2 border-berry bg-berry/20 ring-2 ring-berry ring-offset-1'
    }
    if (status === 'published') {
      return 'z-10 border-2 border-emerald-ink/80 bg-emerald-soft/20 hover:bg-emerald-soft/35'
    }
    if (status === 'held') {
      return 'z-10 border-2 border-danger/85 bg-danger-soft/25 hover:bg-danger-soft/40'
    }
    return 'z-10 border-2 border-ink-3/70 bg-surface-2/25 hover:bg-surface-2/45'
  }

  const renderTileInspector = (tile: AdminRevisionPageTileDto) => {
    const displayName =
      tile.canonicalName ??
      tile.rawName ??
      tile.liveOffers[0]?.productName ??
      `Tile #${tile.tileNo}`
    const validBbox = parseEvidenceBbox(tile.evidenceBbox)
    const heldDetail = tile.heldDetail
    const reasonCopy = tile.status === 'held' ? getReasonCopy(tile.reasonCode) : null

    return (
      <div data-testid="admin-map-inspector" className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-line pb-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="admin-map-inspector-status"
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-[11px] font-extrabold',
                  statusBadgeClass(tile.status)
                )}
              >
                {statusLabel(tile.status)}
              </span>
              <span className="rounded-md bg-surface-2 px-2 py-0.5 text-[11px] font-bold text-ink-2">
                {t('admin.heldTileBadge', { page: effectivePageNo, tile: tile.tileNo })}
              </span>
            </div>
            <h3 className="font-display text-base font-bold text-ink">{displayName}</h3>
          </div>
        </div>

        {/* Zoomed Crop Preview */}
        {pageImageUrl && validBbox ? (
          <div className="rounded-xl border border-line bg-surface-2/60 p-2.5">
            <BrochureCropPreview
              imageUrl={pageImageUrl}
              bbox={validBbox}
              alt={displayName}
              className="max-h-56"
              testId="admin-map-inspector-crop"
            />
          </div>
        ) : (
          <p className="rounded-xl border border-line bg-surface-2/50 p-3 text-xs font-semibold text-ink-3">
            {t('admin.mapInspectorNoBbox')}
          </p>
        )}

        {tile.rawName ? (
          <div className="rounded-xl border border-line bg-surface-2/40 p-2.5 text-xs">
            <p className="text-[11px] font-bold text-ink-3">{t('admin.mapInspectorRawName')}</p>
            <p className="mt-0.5 font-mono font-semibold text-ink">{tile.rawName}</p>
          </div>
        ) : null}

        {/* Status-specific body */}
        {tile.status === 'published' ? (
          <div className="space-y-3">
            <p className="text-xs font-extrabold uppercase tracking-wide text-ink-3">
              {t('admin.mapInspectorLiveOffersTitle', { count: tile.liveOffers.length })}
            </p>
            {tile.liveOffers.length === 0 ? (
              <p className="text-xs font-semibold text-ink-2">
                {t('admin.mapInspectorNoLiveOffers')}
              </p>
            ) : (
              <ul className="space-y-2.5">
                {tile.liveOffers.map((offer) => {
                  const shelf = offer.prices.find((p) => p.basis === 'shelf')
                  const member = offer.prices.find((p) => p.basis === 'member')
                  return (
                    <li
                      key={offer.offerId}
                      data-testid={`map-live-offer-${offer.offerId}`}
                      className="space-y-2 rounded-xl border border-line bg-surface-2/50 p-3 text-xs"
                    >
                      <div className="space-y-0.5">
                        <p className="font-bold text-ink">
                          {offer.productBrand ? `${offer.productBrand} ` : ''}
                          {offer.productName ?? '—'}
                        </p>
                        {offer.productSizeLabel ? (
                          <p className="text-[11px] font-semibold text-ink-3">
                            {offer.productSizeLabel}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-baseline gap-2">
                        {shelf ? (
                          <span className="tabular-nums font-extrabold text-ink">
                            Rp {formatIdr(shelf.amount, locale)}
                          </span>
                        ) : null}
                        {member ? (
                          <span className="tabular-nums font-bold text-berry-deep">
                            {t('truth.memberPrice')}: Rp {formatIdr(member.amount, locale)}
                          </span>
                        ) : null}
                        {offer.pwpMinSpendIdr !== null ? (
                          <span className="rounded-md bg-berry-soft px-1.5 py-0.5 text-[10px] font-bold text-berry-deep">
                            {t('truth.pwpBadge')}
                          </span>
                        ) : null}
                      </div>

                      {offer.validFrom && offer.validUntilInclusive ? (
                        <p className="text-[11px] font-medium text-ink-2">
                          {formatWibDateRange(offer.validFrom, offer.validUntilInclusive, locale)}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="button"
                          data-testid={`map-offer-edit-${offer.offerId}`}
                          onClick={() => {
                            setNotice(null)
                            setEditOfferTarget(offer)
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t('admin.liveOffersEditButton')}</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`map-offer-hide-${offer.offerId}`}
                          onClick={() => {
                            setNotice(null)
                            setHideOfferTarget(offer)
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-danger/30 bg-danger-soft px-3 text-xs font-bold text-danger hover:bg-danger-soft/80"
                        >
                          <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t('admin.liveOffersHideButton')}</span>
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        ) : tile.status === 'held' ? (
          <div className="space-y-3">
            {reasonCopy ? (
              <div className="rounded-xl border border-warn-ink/25 bg-warn-soft/60 p-3 text-xs">
                <p className="font-bold text-warn-ink">{reasonCopy.label}</p>
                <p className="mt-0.5 text-[11px] text-ink-2">{reasonCopy.description}</p>
              </div>
            ) : null}

            {heldDetail ? (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-3 text-xs font-bold">
                  {heldDetail.shelfPriceIdr !== null ? (
                    <span className="tabular-nums text-ink">
                      Rp {formatIdr(heldDetail.shelfPriceIdr, locale)}
                    </span>
                  ) : null}
                  {heldDetail.memberPriceIdr !== null ? (
                    <span className="tabular-nums text-berry-deep">
                      {t('truth.memberPrice')}: Rp {formatIdr(heldDetail.memberPriceIdr, locale)}
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    data-testid="map-held-edit-btn"
                    onClick={() => {
                      setNotice(null)
                      setRescueEditTarget(heldDetail)
                    }}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-berry px-3.5 text-xs font-bold text-white hover:bg-berry-deep"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('admin.heldEditPublishButton')}</span>
                  </button>
                  <button
                    type="button"
                    data-testid="map-held-split-btn"
                    onClick={() => {
                      setNotice(null)
                      setRescueSplitTarget(heldDetail)
                    }}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2"
                  >
                    <Split className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{t('admin.heldSplitPublishButton')}</span>
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3 rounded-xl border border-line bg-surface-2/50 p-3 text-xs">
            <p className="font-semibold text-ink-2">{t('admin.mapInspectorPendingNote')}</p>
            {onOpenReviewQueue ? (
              <button
                type="button"
                onClick={onOpenReviewQueue}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2"
              >
                {t('admin.mapInspectorOpenReviewQueue')}
              </button>
            ) : null}
          </div>
        )}
      </div>
    )
  }

  return (
    <section
      data-testid="admin-brochure-map-panel"
      aria-labelledby="admin-map-heading"
      className="space-y-4 rounded-2xl border border-line-2 bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
        <div className="space-y-0.5">
          <h2 id="admin-map-heading" className="font-display text-lg font-bold text-ink">
            {t('admin.mapHeading')}
          </h2>
          <p className="text-xs font-medium text-ink-2">{t('admin.mapSubtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            void pagesQuery.refetch()
            if (currentPageMeta) void tilesQuery.refetch()
          }}
          aria-label={t('admin.refreshQueue')}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {notice ? (
        <p
          role="status"
          data-testid="admin-map-notice"
          className="rounded-xl bg-emerald-soft px-3.5 py-2.5 text-xs font-bold text-emerald-ink"
        >
          {notice}
        </p>
      ) : null}

      {pagesQuery.isPending ? (
        <StatePanel state="loading" skeletonCount={3} />
      ) : pagesQuery.isError ? (
        <StatePanel
          state={classifyApiError(pagesQuery.error)}
          onRetry={() => void pagesQuery.refetch()}
        />
      ) : pages.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface-2/60 p-8 text-center text-sm font-semibold text-ink-2">
          {t('admin.mapEmptyPages')}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Page Selector Bar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={currentPageIndex <= 0}
              onClick={() => {
                if (currentPageIndex > 0) switchPage(pages[currentPageIndex - 1].pageNo)
              }}
              aria-label={t('common.previous')}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2 disabled:opacity-45"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>

            <div
              className="flex flex-wrap gap-1.5"
              role="group"
              aria-label={t('admin.heldPageFilterLabel')}
            >
              {pages.map((p) => {
                const isActive = p.pageNo === effectivePageNo
                return (
                  <button
                    key={p.pageId}
                    type="button"
                    data-testid={`map-page-pill-${p.pageNo}`}
                    aria-pressed={isActive}
                    onClick={() => switchPage(p.pageNo)}
                    className={cn(
                      'inline-flex min-h-[44px] items-center rounded-xl border px-3 text-xs font-bold transition-colors',
                      isActive
                        ? 'border-dark bg-dark text-ink-on-dark'
                        : p.heldCount > 0
                          ? 'border-danger/40 bg-danger-soft/40 text-danger hover:bg-danger-soft/70'
                          : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                    )}
                  >
                    {p.heldCount > 0
                      ? t('admin.mapPagePillHeld', { page: p.pageNo, count: p.heldCount })
                      : t('admin.mapPagePill', { page: p.pageNo })}
                  </button>
                )
              })}
            </div>

            <button
              type="button"
              disabled={currentPageIndex < 0 || currentPageIndex >= pages.length - 1}
              onClick={() => {
                if (currentPageIndex >= 0 && currentPageIndex < pages.length - 1) {
                  switchPage(pages[currentPageIndex + 1].pageNo)
                }
              }}
              aria-label={t('common.next')}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2 disabled:opacity-45"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left/main brochure canvas */}
            <div className="space-y-3 lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/50 p-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setZoom((z) => Math.max(MIN_ZOOM, Number((z - ZOOM_STEP).toFixed(2))))
                    }
                    disabled={zoom <= MIN_ZOOM}
                    aria-label={t('admin.zoomOut')}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2 disabled:opacity-45"
                  >
                    <ZoomOut className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="tabular-nums inline-flex min-h-[44px] items-center rounded-xl bg-surface px-2.5 text-xs font-bold text-ink">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setZoom((z) => Math.min(MAX_ZOOM, Number((z + ZOOM_STEP).toFixed(2))))
                    }
                    disabled={zoom >= MAX_ZOOM}
                    aria-label={t('admin.zoomIn')}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2 disabled:opacity-45"
                  >
                    <ZoomIn className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2"
                  >
                    {t('admin.zoomReset')}
                  </button>

                  <button
                    type="button"
                    data-testid="map-toggle-boxes"
                    aria-pressed={showBoxes}
                    onClick={() => setShowBoxes((v) => !v)}
                    className={cn(
                      'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold',
                      showBoxes
                        ? 'border-berry bg-berry text-white'
                        : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                    )}
                  >
                    <Eye className="h-4 w-4" aria-hidden="true" />
                    <span>{t('admin.mapToggleBoxes')}</span>
                  </button>
                </div>

                {/* Compact Legend */}
                <div className="flex flex-wrap items-center gap-3 px-1 text-[11px] font-bold">
                  <span className="inline-flex items-center gap-1.5 text-emerald-ink">
                    <span className="h-2.5 w-2.5 rounded-xs border border-emerald-ink bg-emerald-soft" />
                    {t('admin.mapLegendPublished')}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-danger">
                    <span className="h-2.5 w-2.5 rounded-xs border border-danger bg-danger-soft" />
                    {t('admin.mapLegendHeld')}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-ink-2">
                    <span className="h-2.5 w-2.5 rounded-xs border border-ink-3 bg-surface-2" />
                    {t('admin.mapLegendPending')}
                  </span>
                </div>
              </div>

              {tilesQuery.isPending ? (
                <StatePanel state="loading" skeletonCount={2} />
              ) : tilesQuery.isError ? (
                <StatePanel
                  state={classifyApiError(tilesQuery.error)}
                  onRetry={() => void tilesQuery.refetch()}
                />
              ) : !pageImageUrl ? (
                <div className="rounded-xl border border-line bg-surface-2 p-8 text-center text-sm font-semibold text-ink-2">
                  {t('common.imageUnavailable')}
                </div>
              ) : (
                <div className="max-h-[75dvh] overflow-auto rounded-xl border border-line bg-surface-2 p-3 text-center">
                  <div
                    className="relative inline-block origin-top-left transition-transform duration-150"
                    style={{ width: `${zoom * 100}%`, maxWidth: zoom === 1 ? '100%' : 'none' }}
                  >
                    <img
                      src={pageImageUrl}
                      alt={t('campaigns.brochureAlt', {
                        store: 'Admin',
                        title: pagesQuery.data?.campaignTitle ?? '',
                        page: effectivePageNo,
                        total: pages.length,
                      })}
                      className="block w-full rounded-lg border border-line-2 bg-surface"
                    />
                    {showBoxes
                      ? mappedTiles.map((tile) => {
                          const bbox = parseEvidenceBbox(tile.evidenceBbox)
                          if (!bbox) return null
                          const selected = tile.sourceTileId === selectedTileId
                          const displayName =
                            tile.canonicalName ??
                            tile.rawName ??
                            tile.liveOffers[0]?.productName ??
                            `Tile #${tile.tileNo}`
                          return (
                            <button
                              key={tile.sourceTileId}
                              type="button"
                              data-testid={`map-tile-hotspot-${tile.sourceTileId}`}
                              aria-pressed={selected}
                              aria-label={t('admin.mapTileAria', {
                                tile: tile.tileNo,
                                name: displayName,
                                status: statusLabel(tile.status),
                              })}
                              onClick={() => {
                                setNotice(null)
                                setSelectedTileId(tile.sourceTileId)
                              }}
                              className={cn(
                                'absolute cursor-pointer rounded-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry',
                                overlayClass(tile.status, selected)
                              )}
                              style={{
                                left: `${bbox[0] * 100}%`,
                                top: `${bbox[1] * 100}%`,
                                width: `${(bbox[2] - bbox[0]) * 100}%`,
                                height: `${(bbox[3] - bbox[1]) * 100}%`,
                              }}
                            />
                          )
                        })
                      : null}
                  </div>
                </div>
              )}

              {unmappedTiles.length > 0 ? (
                <div className="space-y-2 rounded-xl border border-line bg-surface-2/40 p-3">
                  <p className="text-xs font-bold text-ink-2">
                    {t('admin.mapUnmappedTilesTitle', { count: unmappedTiles.length })}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {unmappedTiles.map((tile) => (
                      <button
                        key={tile.sourceTileId}
                        type="button"
                        aria-pressed={tile.sourceTileId === selectedTileId}
                        onClick={() => setSelectedTileId(tile.sourceTileId)}
                        className={cn(
                          'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold',
                          tile.sourceTileId === selectedTileId
                            ? 'border-berry bg-berry-soft text-berry-deep'
                            : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                        )}
                      >
                        <span>#{tile.tileNo}</span>
                        <span className="max-w-[160px] truncate">
                          {tile.canonicalName ?? tile.rawName ?? statusLabel(tile.status)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {/* Right Inspector Pane */}
            <aside className="rounded-2xl border border-line-2 bg-surface p-4 lg:sticky lg:top-4 lg:col-span-4 lg:self-start">
              <h3 className="sr-only">{t('admin.mapInspectorTitle')}</h3>
              {selectedTile ? (
                renderTileInspector(selectedTile)
              ) : (
                <p
                  data-testid="admin-map-inspector-empty"
                  className="py-10 text-center text-xs font-semibold text-ink-2"
                >
                  {t('admin.mapInspectorEmpty')}
                </p>
              )}
            </aside>
          </div>
        </div>
      )}

      <LiveOfferEditModal
        offer={editOfferTarget}
        onClose={() => setEditOfferTarget(null)}
        onSuccess={() => setNotice(t('admin.liveOffersEditSuccess'))}
      />
      <LiveOfferHideModal
        offer={hideOfferTarget}
        onClose={() => setHideOfferTarget(null)}
        onSuccess={() => setNotice(t('admin.liveOffersHideSuccess'))}
      />
      <RescueEditModal
        tile={rescueEditTarget}
        onClose={() => setRescueEditTarget(null)}
        onSuccess={(msg) => setNotice(msg)}
      />
      <RescueSplitModal
        tile={rescueSplitTarget}
        onClose={() => setRescueSplitTarget(null)}
        onSuccess={(msg) => setNotice(msg)}
      />
    </section>
  )
}
