import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Pencil, RefreshCw, Search, Split, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { BrochureCropPreview } from '../../components/BrochureCropPreview'
import { ModalDialog } from '../../components/ModalDialog'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import type { AppLocale } from '../../i18n'
import {
  adminHeldTilesQueryOptions,
  adminRevisionPagesQueryOptions,
  type AdminHeldTileDto,
} from '../../lib/admin-queries'
import { cn } from '../../lib/cn'
import { formatIdr, formatSizeLabel, formatUnitLabel } from '../../lib/truth-formatters'
import { RescueEditModal, RescueSplitModal, useHeldReasonCopy } from './RescueTileModals'

const PAGE_LIMIT = 50

export interface HeldTilesPanelProps {
  revisionId: string
}

/**
 * Desktop-first panel listing held/rejected source tiles on a revision with reason filter chips,
 * search, page filter, and direct Edit & Terbitkan / Pisah & Terbitkan rescue modals.
 */
export function HeldTilesPanel({ revisionId }: HeldTilesPanelProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const getReasonCopy = useHeldReasonCopy()

  const [mirroredRevId, setMirroredRevId] = useState(revisionId)
  const [selectedReason, setSelectedReason] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedPageNo, setSelectedPageNo] = useState<string>('')
  const [offset, setOffset] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)

  const [editTarget, setEditTarget] = useState<AdminHeldTileDto | null>(null)
  const [splitTarget, setSplitTarget] = useState<AdminHeldTileDto | null>(null)
  const [zoomTile, setZoomTile] = useState<AdminHeldTileDto | null>(null)

  if (revisionId !== mirroredRevId) {
    setMirroredRevId(revisionId)
    setSelectedReason('')
    setSearchInput('')
    setSearchQuery('')
    setSelectedPageNo('')
    setOffset(0)
    setNotice(null)
    setEditTarget(null)
    setSplitTarget(null)
    setZoomTile(null)
  }

  const pageNoNum = selectedPageNo ? Number(selectedPageNo) : undefined

  const heldQuery = useQuery({
    ...adminHeldTilesQueryOptions(revisionId, {
      reason: selectedReason || undefined,
      q: searchQuery || undefined,
      pageNo: Number.isFinite(pageNoNum) ? pageNoNum : undefined,
      limit: PAGE_LIMIT,
      offset,
    }),
    enabled: Boolean(revisionId),
  })

  const pagesQuery = useQuery({
    ...adminRevisionPagesQueryOptions(revisionId),
    enabled: Boolean(revisionId),
  })

  if (!revisionId) {
    return (
      <section
        data-testid="held-tiles-panel-empty-rev"
        className="rounded-2xl border border-line-2 bg-surface p-8 text-center text-sm font-semibold text-ink-2"
      >
        {t('admin.heldSelectRevisionHint')}
      </section>
    )
  }

  const items = heldQuery.data?.items ?? []
  const total = heldQuery.data?.total ?? 0
  const reasonCounts = heldQuery.data?.reasonCounts ?? {}
  const reasonEntries = Object.entries(reasonCounts).sort((a, b) => b[1] - a[1])
  const totalUnfiltered = reasonEntries.reduce((sum, [, count]) => sum + count, 0)
  const availablePages = pagesQuery.data?.pages ?? []

  const handleSearchSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setOffset(0)
    setSearchQuery(searchInput.trim())
  }

  const handleSuccess = (message: string) => {
    setNotice(message)
  }

  return (
    <section
      data-testid="held-tiles-panel"
      aria-labelledby="held-tiles-heading"
      className="space-y-4 rounded-2xl border border-line-2 bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
        <div className="space-y-0.5">
          <h2 id="held-tiles-heading" className="font-display text-lg font-bold text-ink">
            {t('admin.heldHeading')}
          </h2>
          <p className="text-xs font-medium text-ink-2">{t('admin.heldSubtitle')}</p>
        </div>

        <button
          type="button"
          onClick={() => void heldQuery.refetch()}
          aria-label={t('admin.refreshQueue')}
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Reason Filter Chips */}
      <div
        role="group"
        aria-label={t('admin.heldColReason')}
        data-testid="held-reason-chips"
        className="flex flex-wrap gap-2"
      >
        <button
          type="button"
          data-testid="held-reason-chip-all"
          aria-pressed={selectedReason === ''}
          onClick={() => {
            setSelectedReason('')
            setOffset(0)
          }}
          className={cn(
            'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors',
            selectedReason === ''
              ? 'border-berry bg-berry text-white'
              : 'border-line-control bg-surface text-ink hover:bg-surface-2'
          )}
        >
          <span>{t('admin.heldReasonAll')}</span>
          <span
            className={cn(
              'tabular-nums rounded-full px-2 py-0.5 text-[11px] font-extrabold',
              selectedReason === '' ? 'bg-white/20 text-white' : 'bg-surface-2 text-ink-2'
            )}
          >
            {totalUnfiltered}
          </span>
        </button>

        {reasonEntries.map(([code, count]) => {
          const selected = selectedReason === code
          const copy = getReasonCopy(code)
          return (
            <button
              key={code}
              type="button"
              data-testid={`held-reason-chip-${code}`}
              aria-pressed={selected}
              onClick={() => {
                setSelectedReason(code)
                setOffset(0)
              }}
              className={cn(
                'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors',
                selected
                  ? 'border-berry bg-berry text-white'
                  : 'border-line-control bg-surface text-ink hover:bg-surface-2'
              )}
            >
              <span>{copy.label}</span>
              <span
                className={cn(
                  'tabular-nums rounded-full px-2 py-0.5 text-[11px] font-extrabold',
                  selected ? 'bg-white/20 text-white' : 'bg-surface-2 text-ink-2'
                )}
              >
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {/* Search + Page Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <form onSubmit={handleSearchSubmit} className="flex flex-1 flex-wrap items-center gap-2">
          <label className="relative min-w-[220px] flex-1 sm:max-w-sm">
            <span className="sr-only">{t('admin.heldSearchLabel')}</span>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3"
              aria-hidden="true"
            />
            <input
              type="text"
              data-testid="held-search-input"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t('admin.heldSearchPlaceholder')}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface pl-9 pr-3 text-xs font-semibold text-ink placeholder:text-ink-3"
            />
          </label>

          {searchQuery ? (
            <button
              type="button"
              aria-label={t('nav.clearSearch')}
              onClick={() => {
                setSearchInput('')
                setSearchQuery('')
                setOffset(0)
              }}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}

          <button
            type="submit"
            data-testid="held-search-submit"
            className="min-h-[44px] rounded-xl bg-dark px-4 text-xs font-bold text-ink-on-dark hover:bg-dark-2"
          >
            {t('nav.searchSubmit')}
          </button>
        </form>

        {availablePages.length > 0 ? (
          <label className="flex items-center gap-2 text-xs">
            <span className="font-bold text-ink-2">{t('admin.heldPageFilterLabel')}</span>
            <select
              data-testid="held-page-filter"
              value={selectedPageNo}
              onChange={(e) => {
                setSelectedPageNo(e.target.value)
                setOffset(0)
              }}
              className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink"
            >
              <option value="">{t('admin.heldAllPagesOption')}</option>
              {availablePages.map((p) => (
                <option key={p.pageId} value={String(p.pageNo)}>
                  {p.heldCount > 0
                    ? t('admin.mapPagePillHeld', { page: p.pageNo, count: p.heldCount })
                    : t('admin.mapPagePill', { page: p.pageNo })}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {notice ? (
        <p
          role="status"
          data-testid="held-tiles-notice"
          className="rounded-xl bg-emerald-soft px-3.5 py-2.5 text-xs font-bold text-emerald-ink"
        >
          {notice}
        </p>
      ) : null}

      {heldQuery.isPending ? (
        <StatePanel state="loading" skeletonCount={3} />
      ) : heldQuery.isError ? (
        <StatePanel
          state={classifyApiError(heldQuery.error)}
          onRetry={() => void heldQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <div
          data-testid="held-tiles-empty"
          className="rounded-xl border border-line bg-surface-2/60 p-8 text-center text-sm font-semibold text-ink-2"
        >
          {selectedReason || searchQuery || selectedPageNo
            ? t('admin.heldEmpty')
            : t('admin.heldEmptyAll')}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-line text-[11px] font-extrabold uppercase tracking-wide text-ink-3">
                <th className="w-28 py-2.5 pr-3">{t('admin.heldColCrop')}</th>
                <th className="px-3 py-2.5">{t('admin.heldColProduct')}</th>
                <th className="px-3 py-2.5">{t('admin.heldColPrice')}</th>
                <th className="px-3 py-2.5">{t('admin.heldColReason')}</th>
                <th className="py-2.5 pl-3 text-right">{t('admin.heldColActions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((tile) => {
                const reasonCopy = getReasonCopy(tile.reasonCode)
                const displayName = tile.canonicalName ?? tile.rawName ?? `Tile #${tile.tileNo}`
                const descriptor = [
                  tile.canonicalBrand,
                  formatSizeLabel(tile.canonicalSizeLabel, locale),
                  formatUnitLabel(tile.canonicalPackLabel, locale),
                  tile.canonicalVariant,
                ]
                  .filter(Boolean)
                  .join(' · ')
                const hasCrop = Boolean(tile.pagePublicUrl && tile.evidenceBbox)

                return (
                  <tr
                    key={tile.sourceTileId}
                    data-testid={`held-tile-row-${tile.sourceTileId}`}
                    className="align-top"
                  >
                    <td className="py-3 pr-3">
                      {hasCrop ? (
                        <button
                          type="button"
                          onClick={() => setZoomTile(tile)}
                          aria-label={`${t('admin.heldModalCropLabel')} ${displayName}`}
                          className="block w-24 overflow-hidden rounded-lg border border-line bg-surface-2 hover:border-berry focus-visible:outline-2 focus-visible:outline-berry"
                        >
                          <BrochureCropPreview
                            imageUrl={tile.pagePublicUrl}
                            bbox={tile.evidenceBbox}
                            alt={displayName}
                            className="max-h-20"
                            testId={`held-tile-crop-${tile.sourceTileId}`}
                          />
                        </button>
                      ) : (
                        <div className="flex h-16 w-24 items-center justify-center rounded-lg border border-line bg-surface-2 text-[10px] font-semibold text-ink-3">
                          {t('common.imageUnavailable')}
                        </div>
                      )}
                    </td>

                    <td className="px-3 py-3">
                      <p className="font-bold text-ink">{displayName}</p>
                      {descriptor ? (
                        <p className="mt-0.5 text-[11px] font-semibold text-ink-2">{descriptor}</p>
                      ) : null}
                      {tile.rawName && tile.canonicalName && tile.rawName !== tile.canonicalName ? (
                        <p className="mt-0.5 font-mono text-[11px] text-ink-3">{tile.rawName}</p>
                      ) : null}
                    </td>

                    <td className="px-3 py-3">
                      <div className="space-y-1">
                        {tile.shelfPriceIdr !== null ? (
                          <p className="tabular-nums font-bold text-ink">
                            Rp {formatIdr(tile.shelfPriceIdr, locale)}
                          </p>
                        ) : null}
                        {tile.memberPriceIdr !== null ? (
                          <p className="tabular-nums font-bold text-berry-deep">
                            {t('truth.memberPrice')}: Rp {formatIdr(tile.memberPriceIdr, locale)}
                          </p>
                        ) : null}
                        {tile.shelfPriceIdr === null && tile.memberPriceIdr === null ? (
                          <span className="text-ink-3">{t('common.priceUnavailable')}</span>
                        ) : null}
                        <div className="flex flex-wrap gap-1">
                          {tile.pwpMinSpendIdr !== null ? (
                            <span className="rounded-md bg-berry-soft px-1.5 py-0.5 text-[10px] font-bold text-berry-deep">
                              {t('truth.pwpBadge')}
                              {tile.pwpMinSpendIdr > 0
                                ? ` · ${t('truth.pwpMinSpend', {
                                    amount: `Rp ${formatIdr(tile.pwpMinSpendIdr, locale)}`,
                                  })}`
                                : ''}
                            </span>
                          ) : null}
                          {tile.memberRequired ? (
                            <span className="rounded-md bg-berry-soft px-1.5 py-0.5 text-[10px] font-bold text-berry-deep">
                              {t('truth.memberOnly')}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </td>

                    <td className="px-3 py-3">
                      <div className="space-y-1">
                        <span className="inline-flex items-center rounded-md bg-surface-2 px-2 py-0.5 text-[10px] font-extrabold text-ink-2">
                          {t('admin.heldTileBadge', { page: tile.pageNo, tile: tile.tileNo })}
                        </span>
                        <p className="font-bold text-warn-ink">{reasonCopy.label}</p>
                        <p className="max-w-xs text-[11px] text-ink-2">{reasonCopy.description}</p>
                      </div>
                    </td>

                    <td className="py-3 pl-3">
                      <div className="flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          data-testid={`held-edit-btn-${tile.sourceTileId}`}
                          onClick={() => {
                            setNotice(null)
                            setEditTarget(tile)
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-berry px-3.5 text-xs font-bold text-white hover:bg-berry-deep"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t('admin.heldEditPublishButton')}</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`held-split-btn-${tile.sourceTileId}`}
                          onClick={() => {
                            setNotice(null)
                            setSplitTarget(tile)
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2"
                        >
                          <Split className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t('admin.heldSplitPublishButton')}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {total > PAGE_LIMIT ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-xs">
          <p className="font-semibold text-ink-2">
            {t('admin.heldPagination', { shown: items.length, total })}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={offset <= 0}
              onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_LIMIT))}
              className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
            >
              {t('admin.heldPaginationPrev')}
            </button>
            <button
              type="button"
              disabled={offset + PAGE_LIMIT >= total}
              onClick={() => setOffset((prev) => prev + PAGE_LIMIT)}
              className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
            >
              {t('admin.heldPaginationNext')}
            </button>
          </div>
        </div>
      ) : null}

      <RescueEditModal
        tile={editTarget}
        onClose={() => setEditTarget(null)}
        onSuccess={handleSuccess}
      />

      <RescueSplitModal
        tile={splitTarget}
        onClose={() => setSplitTarget(null)}
        onSuccess={handleSuccess}
      />

      <ModalDialog
        open={zoomTile !== null}
        onClose={() => setZoomTile(null)}
        title={
          zoomTile
            ? `${zoomTile.canonicalName ?? zoomTile.rawName ?? `Tile #${zoomTile.tileNo}`}`
            : ''
        }
        description={
          zoomTile
            ? t('admin.heldTileBadge', { page: zoomTile.pageNo, tile: zoomTile.tileNo })
            : undefined
        }
        className="max-w-2xl"
      >
        {zoomTile ? (
          <BrochureCropPreview
            imageUrl={zoomTile.pagePublicUrl}
            bbox={zoomTile.evidenceBbox}
            alt={zoomTile.canonicalName ?? zoomTile.rawName ?? `Tile #${zoomTile.tileNo}`}
            className="max-h-[70dvh]"
          />
        ) : null}
      </ModalDialog>
    </section>
  )
}
