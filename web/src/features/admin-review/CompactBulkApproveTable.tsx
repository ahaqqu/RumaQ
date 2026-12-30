import { useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Package,
  ScanEye,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { BrochureCropPreview, parseEvidenceBbox } from '../../components/BrochureCropPreview'
import { ModalDialog } from '../../components/ModalDialog'
import type { AppLocale } from '../../i18n'
import {
  useBatchApproveSelectedMutation,
  type AdminBatchApproveResponse,
  type AdminCompactReviewRowDto,
} from '../../lib/admin-queries'
import { cn } from '../../lib/cn'
import { formatIdr, formatSizeLabel, formatUnitLabel } from '../../lib/truth-formatters'
import { formatCategorySlugLabel } from '../catalog/catalog-copy'
import { AppCardPhotoSlot, formatBrandMatchLabel } from './ProductPhotoPreview'

const PAGE_SIZE = 50

export interface CompactBulkApproveTableProps {
  revisionId: string
  rows: ReadonlyArray<AdminCompactReviewRowDto>
  needsAttentionCount: number
  onInspectTask: (taskId: string) => void
  onSwitchToNeedsAttention: () => void
}

interface LightboxPhotoState {
  title: string
  url: string
  alt: string
  width: number | null
  height: number | null
  source: string | null
  brandMatchStatus: AdminCompactReviewRowDto['imageCandidates'][number]['brandMatchStatus'] | null
  imageKind: AdminCompactReviewRowDto['imageCandidates'][number]['imageKind'] | null
}

/**
 * Desktop-first Compact Bulk-Approve Table for Clean / Ready items (`max-w-[1440px]`).
 * Pairs 12%-padded brochure crop, verified product photo candidate with 1/K switcher,
 * canonical SKU + muted raw OCR diff, tabular IDR prices, and category pill.
 */
export function CompactBulkApproveTable({
  revisionId,
  rows,
  needsAttentionCount,
  onInspectTask,
  onSwitchToNeedsAttention,
}: CompactBulkApproveTableProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'

  const [mirroredRevisionId, setMirroredRevisionId] = useState(revisionId)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [selectedImageByTask, setSelectedImageByTask] = useState<Record<string, string>>({})
  const [currentPage, setCurrentPage] = useState(0)
  const [batchResult, setBatchResult] = useState<AdminBatchApproveResponse | null>(null)
  const [failedByTaskId, setFailedByTaskId] = useState<
    Record<string, { code: string; message: string }>
  >({})
  const [proofModalRow, setProofModalRow] = useState<AdminCompactReviewRowDto | null>(null)
  const [lightboxPhoto, setLightboxPhoto] = useState<LightboxPhotoState | null>(null)

  if (revisionId !== mirroredRevisionId) {
    setMirroredRevisionId(revisionId)
    setSelectedIds(new Set())
    setSelectedImageByTask({})
    setCurrentPage(0)
    setBatchResult(null)
    setFailedByTaskId({})
    setProofModalRow(null)
    setLightboxPhoto(null)
  }

  const batchApproveMutation = useBatchApproveSelectedMutation(revisionId)

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
  const safePage = Math.min(currentPage, totalPages - 1)
  const pageStart = safePage * PAGE_SIZE
  const pageRows = rows.slice(pageStart, pageStart + PAGE_SIZE)

  const rowIdsSet = new Set(rows.map((r) => r.taskId))
  const activeSelectedIds = Array.from(selectedIds).filter((id) => rowIdsSet.has(id))
  const selectedCount = activeSelectedIds.length
  const pageSelectedCount = pageRows.filter((r) => selectedIds.has(r.taskId)).length
  const allOnPageSelected = pageRows.length > 0 && pageSelectedCount === pageRows.length

  const toggleRow = (taskId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(taskId)) {
        next.delete(taskId)
      } else {
        next.add(taskId)
      }
      return next
    })
  }

  const toggleSelectAllOnPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (allOnPageSelected) {
        for (const row of pageRows) {
          next.delete(row.taskId)
        }
      } else {
        for (const row of pageRows) {
          if (next.size >= PAGE_SIZE) break
          next.add(row.taskId)
        }
      }
      return next
    })
  }

  const clearSelection = () => {
    setSelectedIds(new Set())
  }

  const getActiveImageCandidate = (row: AdminCompactReviewRowDto) => {
    if (row.imageCandidates.length === 0) return null
    const chosenId = selectedImageByTask[row.taskId] ?? row.recommendedImageCandidateId
    return row.imageCandidates.find((c) => c.id === chosenId) ?? row.imageCandidates[0] ?? null
  }

  const cycleImageCandidate = (row: AdminCompactReviewRowDto) => {
    if (row.imageCandidates.length <= 1) return
    const current = getActiveImageCandidate(row)
    const currentIdx = current ? row.imageCandidates.findIndex((c) => c.id === current.id) : 0
    const nextIdx = (currentIdx + 1) % row.imageCandidates.length
    const nextCandidate = row.imageCandidates[nextIdx]
    if (nextCandidate) {
      setSelectedImageByTask((prev) => ({ ...prev, [row.taskId]: nextCandidate.id }))
    }
  }

  const handleBatchApprove = async () => {
    const selectedRows = rows.filter((r) => selectedIds.has(r.taskId)).slice(0, PAGE_SIZE)
    if (selectedRows.length === 0) return

    batchApproveMutation.reset()
    try {
      const res = await batchApproveMutation.mutateAsync({
        items: selectedRows.map((row) => {
          const activeImg = getActiveImageCandidate(row)
          return {
            taskId: row.taskId,
            expectedVersion: row.expectedVersion,
            selectedImageCandidateId:
              row.recommendedAction === 'attach_existing_product' ? null : (activeImg?.id ?? null),
            categorySlug: row.recommendedCategorySlug ?? null,
          }
        }),
      })
      setBatchResult(res)
      const nextFailedMap: Record<string, { code: string; message: string }> = {}
      const nextSelected = new Set<string>()
      for (const fail of res.failed) {
        nextFailedMap[fail.taskId] = { code: fail.code, message: fail.message }
        nextSelected.add(fail.taskId)
      }
      setFailedByTaskId(nextFailedMap)
      setSelectedIds(nextSelected)
    } catch {
      // Top-level mutation error rendered on batchApproveMutation.error
    }
  }

  const approvedCount = batchResult?.approved.length ?? 0
  const approvedCreatedCount =
    batchResult?.approved.filter((entry) => entry.action === 'created').length ?? 0
  const approvedAttachedCount =
    batchResult?.approved.filter((entry) => entry.action === 'attached').length ?? 0
  const proofBbox = proofModalRow ? parseEvidenceBbox(proofModalRow.evidenceBbox) : null

  return (
    <div data-testid="compact-bulk-approve-section" className="space-y-4">
      {/* Batch Approve Summary Banner */}
      {batchResult !== null && approvedCount > 0 ? (
        <div
          role="status"
          data-testid="batch-approve-summary"
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-emerald-ink/25 bg-emerald-soft px-4 py-3 text-xs font-bold text-emerald-ink"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {t('admin.compactBatchResultSummary', {
              count: approvedCount,
              created: approvedCreatedCount,
              attached: approvedAttachedCount,
            })}
          </span>
        </div>
      ) : null}

      {/* Partial Failure Banner */}
      {batchResult !== null && batchResult.failed.length > 0 ? (
        <div
          role="alert"
          data-testid="batch-approve-partial-failures"
          className="space-y-1.5 rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-xs text-danger"
        >
          <p className="flex items-center gap-1.5 font-extrabold">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {t('admin.compactBatchPartialFailureTitle', { count: batchResult.failed.length })}
            </span>
          </p>
          <ul className="list-disc space-y-0.5 pl-5 font-semibold">
            {batchResult.failed.map((fail) => {
              const row = rows.find((r) => r.taskId === fail.taskId)
              const label = row
                ? `${row.canonical.brand ? `${row.canonical.brand} ` : ''}${row.canonical.name} (P${row.pageNo}·T${row.tileNo})`
                : fail.taskId.slice(0, 8)
              return (
                <li key={fail.taskId}>
                  {label}: {fail.message} ({fail.code})
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      {/* Request-level Error Banner */}
      {batchApproveMutation.error ? (
        <p
          role="alert"
          data-testid="batch-approve-request-error"
          className="rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-xs font-bold text-danger"
        >
          {batchApproveMutation.error.message}
        </p>
      ) : null}

      {/* Sticky Batch Action Bar when selectedCount > 0 */}
      {selectedCount > 0 ? (
        <div
          data-testid="compact-batch-action-bar"
          className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-berry/35 bg-surface px-4 py-3 shadow-md"
        >
          <p className="tabular-nums text-sm font-extrabold text-ink">
            {t('admin.compactSelectedCount', {
              selected: selectedCount,
              total: rows.length,
            })}
          </p>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="compact-batch-clear"
              disabled={batchApproveMutation.isPending}
              onClick={clearSelection}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
            >
              {t('admin.compactClearSelection')}
            </button>

            <button
              type="button"
              data-testid="compact-batch-approve-submit"
              disabled={batchApproveMutation.isPending || selectedCount > PAGE_SIZE}
              onClick={() => void handleBatchApprove()}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
            >
              {t('admin.compactApproveSelectedButton', { count: selectedCount })}
            </button>
          </div>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <div
          data-testid="compact-queue-empty"
          className="space-y-3 rounded-2xl border border-line-2 bg-surface p-6 text-center"
        >
          <p className="text-sm font-semibold text-ink-2">{t('admin.compactEmptyTitle')}</p>
          {needsAttentionCount > 0 ? (
            <button
              type="button"
              onClick={onSwitchToNeedsAttention}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-berry bg-berry-soft px-4 text-xs font-bold text-berry-deep hover:bg-berry hover:text-white"
            >
              {t('admin.compactGoToNeedsAttention', { count: needsAttentionCount })}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="overflow-x-auto rounded-2xl border border-line-2 bg-surface">
            <table className="w-full min-w-[980px] border-collapse text-left text-sm">
              <thead className="border-b border-line bg-surface-2/80 text-xs font-extrabold uppercase tracking-wide text-ink-2">
                <tr>
                  <th scope="col" className="w-[44px] px-2 py-2.5 text-center">
                    <label className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center">
                      <input
                        type="checkbox"
                        data-testid="compact-select-all"
                        checked={allOnPageSelected}
                        onChange={toggleSelectAllOnPage}
                        aria-label={t('admin.compactSelectAllOnPage')}
                        className="h-4 w-4 accent-berry"
                      />
                    </label>
                  </th>
                  <th scope="col" className="w-[140px] px-3 py-2.5">
                    {t('admin.compactColBrochureCrop')}
                  </th>
                  <th scope="col" className="w-[140px] px-3 py-2.5">
                    {t('admin.compactColProductPhoto')}
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    {t('admin.compactColCanonicalSku')}
                  </th>
                  <th scope="col" className="w-[120px] px-3 py-2.5">
                    {t('admin.compactColPrice')}
                  </th>
                  <th scope="col" className="w-[140px] px-3 py-2.5">
                    {t('admin.compactColCategory')}
                  </th>
                  <th scope="col" className="w-[110px] px-3 py-2.5 text-right">
                    {t('admin.compactColAction')}
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-line">
                {pageRows.map((row) => {
                  const isSelected = selectedIds.has(row.taskId)
                  const rowFailure = failedByTaskId[row.taskId]
                  const canonicalTitle = `${row.canonical.brand ? `${row.canonical.brand} ` : ''}${row.canonical.name}`
                  const descriptor = [
                    formatSizeLabel(row.canonical.sizeLabel, locale),
                    formatUnitLabel(row.canonical.packLabel, locale),
                    row.canonical.variant,
                    row.canonical.form,
                  ]
                    .filter(Boolean)
                    .join(' · ')

                  const activeCandidate = getActiveImageCandidate(row)
                  const displayPhotoUrl =
                    activeCandidate?.url ??
                    (row.recommendedAction === 'attach_existing_product'
                      ? (row.recommendedProduct?.imageUrl ?? null)
                      : null)
                  const displayPhotoKind = activeCandidate?.imageKind ?? null
                  const brandBadge = activeCandidate
                    ? formatBrandMatchLabel(activeCandidate.brandMatchStatus, t)
                    : null
                  const activeCandidateIdx = activeCandidate
                    ? row.imageCandidates.findIndex((c) => c.id === activeCandidate.id)
                    : 0

                  const shelfPrice = row.prices.find((p) => p.basis === 'shelf')?.amount ?? null
                  const memberPrice = row.prices.find((p) => p.basis === 'member')?.amount ?? null
                  const primaryPrice = shelfPrice ?? memberPrice
                  const hasValidRef =
                    row.referenceAmount !== null &&
                    primaryPrice !== null &&
                    row.referenceAmount > primaryPrice

                  const validBbox = parseEvidenceBbox(row.evidenceBbox)
                  const tileLocationLabel =
                    row.sourceLine > 1
                      ? `P${row.pageNo}·T${row.tileNo}·L${row.sourceLine}`
                      : `P${row.pageNo}·T${row.tileNo}`

                  return (
                    <tr
                      key={row.taskId}
                      data-testid={`compact-row-${row.taskId}`}
                      className={cn(
                        'align-top transition-colors',
                        rowFailure
                          ? 'bg-danger-soft/25'
                          : isSelected
                            ? 'bg-berry-soft/15'
                            : 'hover:bg-surface-2/40'
                      )}
                    >
                      {/* 1. Select (44px) */}
                      <td className="w-[44px] px-2 py-3 text-center">
                        <label className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center">
                          <input
                            type="checkbox"
                            data-testid={`compact-select-${row.taskId}`}
                            checked={isSelected}
                            onChange={() => toggleRow(row.taskId)}
                            aria-label={t('admin.compactSelectRowAria', {
                              title: canonicalTitle,
                              location: tileLocationLabel,
                            })}
                            className="h-4 w-4 accent-berry"
                          />
                        </label>
                      </td>

                      {/* 2. Potongan Brosur (140px) */}
                      <td className="w-[140px] px-3 py-3">
                        <div className="w-[116px] space-y-1">
                          {row.brochurePage.publicUrl && validBbox ? (
                            <button
                              type="button"
                              data-testid={`compact-brochure-proof-${row.taskId}`}
                              onClick={() => setProofModalRow(row)}
                              aria-label={t('admin.compactOpenBrochureProofAria', {
                                location: tileLocationLabel,
                              })}
                              className="block w-full min-h-[44px] cursor-zoom-in rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry"
                            >
                              <BrochureCropPreview
                                imageUrl={row.brochurePage.publicUrl}
                                bbox={validBbox}
                                paddingRatio={0.12}
                                alt={`${canonicalTitle} (${tileLocationLabel})`}
                                className="max-h-24"
                                testId={`compact-crop-${row.taskId}`}
                              />
                            </button>
                          ) : (
                            <div className="flex h-20 w-full items-center justify-center rounded-lg border border-line bg-surface-2 text-ink-3">
                              <BookOpen className="h-5 w-5" aria-hidden="true" />
                            </div>
                          )}
                          <p className="tabular-nums text-center font-mono text-[11px] font-bold text-ink-2">
                            {tileLocationLabel}
                          </p>
                        </div>
                      </td>

                      {/* 3. Foto Produk (140px) */}
                      <td className="w-[140px] px-3 py-3">
                        <div className="w-[116px] space-y-1.5">
                          {displayPhotoUrl ? (
                            <AppCardPhotoSlot
                              url={displayPhotoUrl}
                              alt={
                                activeCandidate
                                  ? `${canonicalTitle} (${activeCandidate.source})`
                                  : canonicalTitle
                              }
                              imageKind={displayPhotoKind}
                              fit="app_card"
                              onInspect={() =>
                                setLightboxPhoto({
                                  title: canonicalTitle,
                                  url: displayPhotoUrl,
                                  alt: activeCandidate
                                    ? `${canonicalTitle} (${activeCandidate.source})`
                                    : canonicalTitle,
                                  width: activeCandidate?.width ?? null,
                                  height: activeCandidate?.height ?? null,
                                  source: activeCandidate?.source ?? null,
                                  brandMatchStatus: activeCandidate?.brandMatchStatus ?? null,
                                  imageKind: activeCandidate?.imageKind ?? null,
                                })
                              }
                              inspectAriaLabel={t('admin.compactInspectProductPhotoAria', {
                                title: canonicalTitle,
                              })}
                              className="w-full"
                            />
                          ) : (
                            <div className="grid aspect-[4/3] w-full place-items-center rounded-[18px] border border-line bg-surface-2 text-ink-3">
                              <Package className="h-6 w-6" aria-hidden="true" />
                            </div>
                          )}

                          {brandBadge ? (
                            <span
                              className={cn(
                                'inline-block rounded-md px-1.5 py-0.5 text-[10px] font-bold leading-tight',
                                brandBadge.toneClass
                              )}
                            >
                              {brandBadge.label}
                            </span>
                          ) : row.recommendedAction === 'attach_existing_product' &&
                            displayPhotoUrl ? (
                            <span className="inline-block rounded-md bg-emerald-soft px-1.5 py-0.5 text-[10px] font-bold leading-tight text-emerald-ink">
                              {t('admin.compactExistingProductPhotoBadge')}
                            </span>
                          ) : null}

                          {row.imageCandidates.length > 1 ? (
                            <button
                              type="button"
                              data-testid={`compact-photo-cycle-${row.taskId}`}
                              onClick={() => cycleImageCandidate(row)}
                              aria-label={t('admin.compactSwitchPhotoCandidateAria', {
                                current: activeCandidateIdx + 1,
                                total: row.imageCandidates.length,
                              })}
                              className="tabular-nums inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-line-control bg-surface px-2 text-xs font-bold text-ink hover:bg-surface-2"
                            >
                              {activeCandidateIdx + 1}/{row.imageCandidates.length}
                            </button>
                          ) : null}
                        </div>
                      </td>

                      {/* 4. SKU Kanonik (flex-1) */}
                      <td className="px-3 py-3">
                        <div className="space-y-1">
                          <p className="font-bold leading-snug text-ink">{canonicalTitle}</p>
                          {descriptor ? (
                            <p className="text-xs font-semibold text-ink-2">{descriptor}</p>
                          ) : null}
                          <p className="font-mono text-[11px] text-ink-3" title={row.rawName}>
                            OCR: {row.rawName}
                          </p>

                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {row.recommendedAction === 'attach_existing_product' ? (
                              <span className="tabular-nums inline-flex items-center rounded-md bg-emerald-soft px-2 py-0.5 text-[11px] font-bold text-emerald-ink">
                                {t('admin.compactBadgeAttachExisting', {
                                  pct: Math.round((row.recommendedProduct?.similarity ?? 0) * 100),
                                })}
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-md bg-berry-soft px-2 py-0.5 text-[11px] font-bold text-berry-deep">
                                {t('admin.compactBadgeNewProduct')}
                              </span>
                            )}

                            {row.recommendedAction === 'attach_existing_product' &&
                            row.recommendedProduct ? (
                              <span className="text-[11px] font-semibold text-ink-2">
                                →{' '}
                                {row.recommendedProduct.brand
                                  ? `${row.recommendedProduct.brand} `
                                  : ''}
                                {row.recommendedProduct.name}
                              </span>
                            ) : null}
                          </div>

                          {rowFailure ? (
                            <p
                              role="alert"
                              data-testid={`compact-row-error-${row.taskId}`}
                              className="mt-1.5 rounded-lg border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs font-bold text-danger"
                            >
                              {rowFailure.message} ({rowFailure.code})
                            </p>
                          ) : null}
                        </div>
                      </td>

                      {/* 5. Harga (120px) */}
                      <td className="w-[120px] px-3 py-3">
                        <div className="tabular-nums space-y-0.5">
                          {shelfPrice !== null ? (
                            <p className="font-extrabold text-ink">
                              Rp {formatIdr(shelfPrice, locale)}
                            </p>
                          ) : null}
                          {hasValidRef && row.referenceAmount !== null ? (
                            <p className="text-xs font-semibold text-ink-3 line-through">
                              Rp {formatIdr(row.referenceAmount, locale)}
                            </p>
                          ) : null}
                          {memberPrice !== null ? (
                            <p className="inline-block rounded-md bg-gold-soft px-1.5 py-0.5 text-[11px] font-bold text-gold-ink">
                              {t('admin.compactMemberPrice', {
                                price: formatIdr(memberPrice, locale),
                              })}
                            </p>
                          ) : null}
                          {row.memberRequired && memberPrice === null ? (
                            <p className="inline-block rounded-md bg-gold-soft px-1.5 py-0.5 text-[11px] font-bold text-gold-ink">
                              {t('admin.memberRequiredLabel')}
                            </p>
                          ) : null}
                        </div>
                      </td>

                      {/* 6. Kategori (140px) */}
                      <td className="w-[140px] px-3 py-3">
                        <div className="space-y-1">
                          {row.recommendedCategorySlug ? (
                            <span className="inline-block rounded-lg bg-surface-2 px-2 py-1 text-xs font-bold text-ink">
                              {formatCategorySlugLabel(row.recommendedCategorySlug)}
                            </span>
                          ) : (
                            <span className="text-xs text-ink-3">—</span>
                          )}
                          <div className="flex flex-wrap items-center gap-1">
                            {row.categoryConfidence !== null ? (
                              <span className="tabular-nums text-[11px] font-bold text-ink-2">
                                {Math.round(row.categoryConfidence * 100)}%
                              </span>
                            ) : null}
                            {row.categoryInputModality === 'text_and_crop' ? (
                              <span
                                data-testid={`compact-multimodal-badge-${row.taskId}`}
                                title={t('admin.multimodalCropRescued')}
                                className="inline-flex items-center gap-0.5 rounded-md bg-gold-soft px-1.5 py-0.5 text-[10px] font-bold text-gold-ink"
                              >
                                <ScanEye className="h-3 w-3 shrink-0" aria-hidden="true" />
                                <span>{t('admin.multimodalCropShort')}</span>
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </td>

                      {/* 7. Aksi (110px) */}
                      <td className="w-[110px] px-3 py-3 text-right">
                        <button
                          type="button"
                          data-testid={`compact-inspect-${row.taskId}`}
                          onClick={() => onInspectTask(row.taskId)}
                          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2"
                        >
                          {t('admin.compactInspectButton')}
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line-2 bg-surface px-4 py-2.5 text-xs">
              <span className="tabular-nums font-bold text-ink-2">
                {t('admin.compactPaginationLabel', {
                  page: safePage + 1,
                  totalPages,
                  totalRows: rows.length,
                })}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage === 0}
                  onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-line-control bg-surface px-3 font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  <span>{t('common.previous')}</span>
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages - 1}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-line-control bg-surface px-3 font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
                >
                  <span>{t('common.next')}</span>
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* Full-Page Brochure Proof Modal */}
      <ModalDialog
        open={proofModalRow !== null}
        onClose={() => setProofModalRow(null)}
        title={
          proofModalRow
            ? t('admin.compactBrochureProofModalTitle', {
                location: `P${proofModalRow.pageNo}·T${proofModalRow.tileNo}`,
              })
            : ''
        }
        className="max-w-3xl"
      >
        {proofModalRow ? (
          <div className="space-y-3">
            <div className="flex items-center justify-center overflow-hidden rounded-xl border border-line bg-surface-2 p-2">
              {proofModalRow.brochurePage.publicUrl ? (
                <div className="relative inline-block max-w-full">
                  <img
                    src={proofModalRow.brochurePage.publicUrl}
                    alt={`${proofModalRow.rawName} (P${proofModalRow.pageNo}·T${proofModalRow.tileNo})`}
                    className="block max-h-[70dvh] w-auto rounded-lg"
                  />
                  {proofBbox ? (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute rounded-md border-2 border-berry bg-berry/15"
                      style={{
                        left: `${proofBbox[0] * 100}%`,
                        top: `${proofBbox[1] * 100}%`,
                        width: `${(proofBbox[2] - proofBbox[0]) * 100}%`,
                        height: `${(proofBbox[3] - proofBbox[1]) * 100}%`,
                      }}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
            <p className="font-mono text-xs text-ink-2">OCR: {proofModalRow.rawName}</p>
          </div>
        ) : null}
      </ModalDialog>

      {/* Product Photo Lightbox Modal */}
      <ModalDialog
        open={lightboxPhoto !== null}
        onClose={() => setLightboxPhoto(null)}
        title={
          lightboxPhoto
            ? t('admin.inspectPhotoModalTitle', {
                source: lightboxPhoto.source ?? lightboxPhoto.title,
              })
            : ''
        }
        className="max-w-2xl"
      >
        {lightboxPhoto ? (
          <div className="space-y-3">
            <div className="flex items-center justify-center overflow-hidden rounded-xl border border-line bg-surface-2 p-2">
              <img
                src={lightboxPhoto.url}
                alt={lightboxPhoto.alt}
                className="max-h-[70dvh] w-full object-contain"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {lightboxPhoto.width !== null && lightboxPhoto.height !== null ? (
                <span className="tabular-nums rounded-md bg-surface-2 px-2 py-0.5 font-bold text-ink">
                  {t('admin.photoDimensionsLabel')}: {lightboxPhoto.width} × {lightboxPhoto.height}
                </span>
              ) : null}
              {lightboxPhoto.brandMatchStatus ? (
                <span
                  className={cn(
                    'rounded-md px-2 py-0.5 font-bold',
                    formatBrandMatchLabel(lightboxPhoto.brandMatchStatus, t).toneClass
                  )}
                >
                  {formatBrandMatchLabel(lightboxPhoto.brandMatchStatus, t).label}
                </span>
              ) : null}
              {lightboxPhoto.imageKind ? (
                <span className="rounded-md bg-surface-2 px-2 py-0.5 font-bold text-ink-2">
                  {lightboxPhoto.imageKind === 'illustrative_placeholder'
                    ? t('admin.imageKindIllustrative')
                    : t('admin.imageKindExact')}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </div>
  )
}
