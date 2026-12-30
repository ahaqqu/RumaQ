import { useState } from 'react'
import { AlertTriangle, Check, ExternalLink, ScanEye, ShieldCheck, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import type { AppLocale } from '../../i18n'
import type {
  AdminIdentityCandidateDto,
  AdminIdentityDecisionBody,
  AdminImageCandidateDto,
  AdminTaskDetailDto,
} from '../../lib/admin-queries'
import { cn } from '../../lib/cn'
import { formatSizeLabel, formatUnitLabel } from '../../lib/truth-formatters'
import { formatCategorySlugLabel } from '../catalog/catalog-copy'
import { ManualProductImageCard } from './ManualProductImageCard'
import {
  AppCardPhotoSlot,
  formatBrandMatchLabel,
  type ImagePreviewFit,
} from './ProductPhotoPreview'
import {
  SplitLinesEditor,
  SuggestedSkuSplitCard,
  buildSplitLinesPayload,
  formatCanonicalSizeDisplay,
  makeDefaultSplitLine,
  type SplitLineDraft,
} from './SuggestedSkuSplitCard'

export interface IdentityDecisionPanelProps {
  detail: AdminTaskDetailDto
  isPending: boolean
  onSubmit: (body: AdminIdentityDecisionBody) => void
}

function buildProductDraft(detail: AdminTaskDetailDto) {
  const split = detail.splitLineItem
  const canon = split === null ? (detail.canonicalization ?? null) : null
  const item = detail.extractionItem

  if (split !== null) {
    const sizeValue = split.sizeValue ?? null
    const sizeUnit = split.sizeUnit ?? null
    const sizeRaw = split.sizeRaw ?? null
    return {
      name: split.name,
      brand: split.brand ?? '',
      sizeLabel: sizeRaw ?? formatCanonicalSizeDisplay(sizeValue, sizeUnit, split.packCount) ?? '',
      sizeValue: sizeValue !== null ? String(sizeValue) : '',
      sizeUnit: (sizeUnit ?? '') as '' | 'g' | 'ml' | 'pcs',
      packCount: String(split.packCount ?? 1),
      packLabel: split.packLabel ?? '',
      form: split.form ?? '',
      variant: split.variant ?? '',
    }
  }

  if (canon !== null) {
    const sizeValue = canon.sizeValue ?? null
    const sizeUnit = canon.sizeUnit ?? null
    return {
      name: canon.name,
      brand: canon.brand ?? '',
      sizeLabel:
        canon.sizeLabel ?? formatCanonicalSizeDisplay(sizeValue, sizeUnit, canon.packCount) ?? '',
      sizeValue: sizeValue !== null ? String(sizeValue) : '',
      sizeUnit: (sizeUnit ?? '') as '' | 'g' | 'ml' | 'pcs',
      packCount: String(canon.packCount ?? 1),
      packLabel: canon.packLabel ?? '',
      form: canon.form ?? '',
      variant: canon.variant ?? '',
    }
  }

  const sizeValue = item?.sizeValue ?? null
  const sizeUnit = item?.sizeUnit ?? null
  const sizeRaw = item?.sizeRaw ?? null
  return {
    name: item?.normalizedName ?? item?.rawName ?? '',
    brand: item?.rawBrand ?? item?.normalizedBrand ?? '',
    sizeLabel: sizeRaw ?? (sizeValue !== null && sizeUnit ? `${sizeValue} ${sizeUnit}` : ''),
    sizeValue: sizeValue !== null ? String(sizeValue) : '',
    sizeUnit: (sizeUnit ?? '') as '' | 'g' | 'ml' | 'pcs',
    packCount: String(item?.packCount ?? 1),
    packLabel: item?.packLabel ?? '',
    form: item?.form ?? '',
    variant: item?.variant ?? '',
  }
}

function isSafeHttpUrl(url: string | null | undefined): url is string {
  return Boolean(url && /^https?:\/\//i.test(url))
}

/**
 * Strictly per-item Identity review workbench (ZERO bulk approval of proposed identities):
 * - Ranked pg_trgm candidate comparison (trgmSimilarity, aliasSimilarity, B1-B5 blocking reasons)
 * - Attach existing product (single item)
 * - Create & Approve Product with D3 inline category confirmation (>= 0.80 pre-selected + leave uncategorized)
 *   and D2 1-click product image candidate picker + manual upload fallback
 * - Reject identity with coded reasonCode
 */
export function IdentityDecisionPanel({ detail, isPending, onSubmit }: IdentityDecisionPanelProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const taskKey = `${detail.task.id}:${detail.task.version}`
  const [mirroredKey, setMirroredKey] = useState(taskKey)

  const suggestion = detail.categorySuggestion
  const hasHighConfSuggestion = Boolean(suggestion && suggestion.confidence >= 0.8)

  const [draft, setDraft] = useState(() => buildProductDraft(detail))
  const [createAlias, setCreateAlias] = useState(true)
  const [retailerScopedAlias, setRetailerScopedAlias] = useState(false)
  const [selectedImageCandidateId, setSelectedImageCandidateId] = useState<string | null>(null)
  const [categoryMode, setCategoryMode] = useState<
    'accept_suggested' | 'defer_to_category_tab' | 'set_category' | 'leave_uncategorized'
  >(hasHighConfSuggestion ? 'accept_suggested' : 'defer_to_category_tab')
  const [overrideCategorySlug, setOverrideCategorySlug] = useState(
    suggestion?.suggestedSlug ?? detail.availableCategories[0]?.slug ?? ''
  )
  const [rejectReason, setRejectReason] = useState('unidentifiable_product')
  const [rejectNotes, setRejectNotes] = useState('')
  const [showRejectBox, setShowRejectBox] = useState(false)
  const [imagePreviewFit, setImagePreviewFit] = useState<ImagePreviewFit>('app_card')
  const [inspectedImage, setInspectedImage] = useState<AdminImageCandidateDto | null>(null)
  const [showSplitEditor, setShowSplitEditor] = useState(false)
  const [splitLines, setSplitLines] = useState<SplitLineDraft[]>(() => [
    makeDefaultSplitLine(detail),
    makeDefaultSplitLine(detail),
  ])
  const [splitValidationError, setSplitValidationError] = useState<string | null>(null)

  if (taskKey !== mirroredKey) {
    setMirroredKey(taskKey)
    setDraft(buildProductDraft(detail))
    setCreateAlias(true)
    setRetailerScopedAlias(false)
    setSelectedImageCandidateId(null)
    setCategoryMode(hasHighConfSuggestion ? 'accept_suggested' : 'defer_to_category_tab')
    setOverrideCategorySlug(suggestion?.suggestedSlug ?? detail.availableCategories[0]?.slug ?? '')
    setRejectReason('unidentifiable_product')
    setRejectNotes('')
    setShowRejectBox(false)
    setImagePreviewFit('app_card')
    setInspectedImage(null)
    setShowSplitEditor(false)
    setSplitLines([makeDefaultSplitLine(detail), makeDefaultSplitLine(detail)])
    setSplitValidationError(null)
  }

  const handleSplitSubmit = () => {
    setSplitValidationError(null)
    const result = buildSplitLinesPayload(splitLines)
    if (!result.ok) {
      setSplitValidationError(result.error)
      return
    }
    onSubmit({
      decision: 'split_tile',
      expectedVersion: detail.task.version,
      lines: result.lines,
    })
  }

  const topImageCandidates = detail.imageCandidates.slice(0, 3)

  const handleAttachCandidate = (candidate: AdminIdentityCandidateDto) => {
    onSubmit({
      decision: 'attach_existing_product',
      expectedVersion: detail.task.version,
      productId: candidate.productId,
      createAlias,
      retailerScopedAlias,
    })
  }

  const handleCreateProduct = () => {
    if (!draft.name.trim()) return
    const categoryDecision: Extract<
      AdminIdentityDecisionBody,
      { decision: 'create_and_approve_product' }
    >['categoryDecision'] =
      categoryMode === 'accept_suggested' && suggestion
        ? { action: 'accept_suggested', categorySlug: suggestion.suggestedSlug }
        : categoryMode === 'set_category' && overrideCategorySlug
          ? { action: 'set_category', categorySlug: overrideCategorySlug }
          : categoryMode === 'leave_uncategorized'
            ? { action: 'leave_uncategorized' }
            : undefined

    const parsedSizeValue = draft.sizeValue.trim() ? Number(draft.sizeValue) : null
    const parsedPackCount = draft.packCount.trim() ? Number(draft.packCount) : 1

    onSubmit({
      decision: 'create_and_approve_product',
      expectedVersion: detail.task.version,
      product: {
        name: draft.name.trim(),
        brand: draft.brand.trim() || null,
        sizeLabel: draft.sizeLabel.trim() || null,
        sizeValue:
          parsedSizeValue !== null && Number.isFinite(parsedSizeValue) && parsedSizeValue > 0
            ? parsedSizeValue
            : null,
        sizeUnit: draft.sizeUnit || null,
        packCount: Number.isInteger(parsedPackCount) && parsedPackCount >= 1 ? parsedPackCount : 1,
        packLabel: draft.packLabel.trim() || null,
        form: draft.form.trim() || null,
        variant: draft.variant.trim() || null,
      },
      selectedImageCandidateId,
      ...(categoryDecision !== undefined ? { categoryDecision } : {}),
      createAlias,
    })
  }

  return (
    <div className="space-y-5 border-t border-line pt-4">
      <SuggestedSkuSplitCard
        detail={detail}
        isPending={isPending}
        onApplyOneClick={(lines) => {
          setSplitValidationError(null)
          onSubmit({
            decision: 'split_tile',
            expectedVersion: detail.task.version,
            lines,
          })
        }}
        onEditInSplitForm={(drafts) => {
          setSplitValidationError(null)
          setSplitLines(drafts)
          setShowSplitEditor(true)
        }}
      />

      {showSplitEditor ? (
        <div className="space-y-2">
          {splitValidationError ? (
            <p
              role="alert"
              className="rounded-xl bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
            >
              {splitValidationError}
            </p>
          ) : null}
          <SplitLinesEditor
            splitLines={splitLines}
            onChange={setSplitLines}
            onAddLine={() => setSplitLines((prev) => [...prev, makeDefaultSplitLine(detail)])}
            onSubmit={handleSplitSubmit}
            onCancel={() => {
              setShowSplitEditor(false)
              setSplitValidationError(null)
            }}
            isPending={isPending}
          />
        </div>
      ) : null}

      {/* 1. Ranked pg_trgm Candidates */}
      {detail.identityCandidates.length > 0 ? (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-3">
              {t('admin.candidateIdentity')}
            </h3>
            <div className="flex flex-wrap gap-3 text-xs font-semibold text-ink-2">
              <label className="inline-flex min-h-[36px] items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={createAlias}
                  onChange={(e) => setCreateAlias(e.target.checked)}
                  className="h-4 w-4 accent-berry"
                />
                <span>{t('admin.createAliasLabel')}</span>
              </label>
              <label className="inline-flex min-h-[36px] items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={retailerScopedAlias}
                  onChange={(e) => setRetailerScopedAlias(e.target.checked)}
                  className="h-4 w-4 accent-berry"
                />
                <span>{t('admin.retailerScopedAliasLabel')}</span>
              </label>
            </div>
          </div>

          <div className="space-y-2.5">
            {detail.identityCandidates.map((cand) => (
              <div
                key={cand.productId}
                data-testid={`identity-candidate-${cand.productId}`}
                className="space-y-2 rounded-xl border border-line-2 bg-bg p-3.5 text-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-ink">
                      #{cand.rank} · {cand.brand ? `${cand.brand} · ` : ''}
                      {cand.name}
                      {cand.sizeLabel ? ` (${formatSizeLabel(cand.sizeLabel, locale)})` : ''}
                    </p>
                    <p className="text-xs text-ink-2">
                      {[
                        formatUnitLabel(cand.packLabel, locale),
                        cand.form,
                        cand.variant,
                        cand.categorySlug,
                      ]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => handleAttachCandidate(cand)}
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
                  >
                    {t('admin.actionLinkIdentity')}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="tabular-nums rounded-md bg-surface-2 px-2 py-0.5 font-bold text-ink">
                    {t('admin.trgmScore')}: {Math.round(cand.trgmSimilarity * 100)}%
                  </span>
                  {cand.aliasSimilarity !== null ? (
                    <span className="tabular-nums rounded-md bg-surface-2 px-2 py-0.5 font-bold text-ink">
                      {t('admin.aliasScore')}: {Math.round(cand.aliasSimilarity * 100)}%
                    </span>
                  ) : null}
                  {cand.blockingPassed ? (
                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-soft px-2 py-0.5 font-bold text-emerald-ink">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('admin.blockingPassed')}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-md bg-danger-soft px-2 py-0.5 font-bold text-danger">
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      {t('admin.blockingFailed')}
                    </span>
                  )}
                  {cand.blockingReasons.map((reason) => (
                    <code
                      key={reason}
                      className="rounded-md bg-warn-soft px-2 py-0.5 font-mono font-bold text-warn-ink"
                    >
                      {reason}
                    </code>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* 2. Create & Approve Product + D3 Inline Category + D2 Image Candidates */}
      <div className="space-y-4 rounded-xl border border-line-2 bg-surface-2/40 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-2">
            {t('admin.identityCreateHeading')}
          </h3>
          {detail.canonicalization && !detail.splitLineItem ? (
            <span
              data-testid="canonical-prefill-badge"
              className="rounded-md bg-emerald-soft px-2 py-0.5 text-[11px] font-bold text-emerald-ink"
            >
              {t('admin.canonicalPrefillBadge')}
            </span>
          ) : null}
        </div>

        {detail.extractionItem ? (
          <div
            data-testid="identity-raw-ocr-comparison"
            className="rounded-xl border border-line bg-surface px-3 py-2 text-xs text-ink-2"
          >
            <span className="font-bold text-ink">{t('admin.rawOcrProofLabel')}: </span>
            <span className="font-mono">{detail.extractionItem.rawName}</span>
            {detail.extractionItem.sizeRaw ? (
              <span className="font-mono text-ink-3"> · {detail.extractionItem.sizeRaw}</span>
            ) : null}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <label className="block space-y-1 text-xs sm:col-span-2">
            <span className="font-bold text-ink-2">{t('admin.identityNameLabel')}</span>
            <input
              type="text"
              value={draft.name}
              onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-ink-2">{t('admin.identityBrandLabel')}</span>
            <input
              type="text"
              value={draft.brand}
              onChange={(e) => setDraft((d) => ({ ...d, brand: e.target.value }))}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-ink-2">{t('admin.identitySizeLabel')}</span>
            <input
              type="text"
              value={formatSizeLabel(draft.sizeLabel, locale)}
              onChange={(e) => setDraft((d) => ({ ...d, sizeLabel: e.target.value }))}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-ink-2">{t('admin.identitySizeValueLabel')}</span>
            <input
              type="number"
              step="any"
              value={draft.sizeValue}
              onChange={(e) => setDraft((d) => ({ ...d, sizeValue: e.target.value }))}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-ink-2">{t('admin.identitySizeUnitLabel')}</span>
            <select
              value={draft.sizeUnit}
              onChange={(e) =>
                setDraft((d) => ({ ...d, sizeUnit: e.target.value as '' | 'g' | 'ml' | 'pcs' }))
              }
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            >
              <option value="">—</option>
              <option value="g">g</option>
              <option value="ml">ml</option>
              <option value="pcs">{t('admin.identitySizeUnitPcs')}</option>
            </select>
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-ink-2">{t('admin.identityPackCountLabel')}</span>
            <input
              type="number"
              min={1}
              value={draft.packCount}
              onChange={(e) => setDraft((d) => ({ ...d, packCount: e.target.value }))}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-ink-2">{t('admin.identityPackLabel')}</span>
            <input
              type="text"
              value={formatUnitLabel(draft.packLabel, locale) ?? ''}
              onChange={(e) => setDraft((d) => ({ ...d, packLabel: e.target.value }))}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-ink-2">{t('admin.identityFormLabel')}</span>
            <input
              type="text"
              value={draft.form}
              onChange={(e) => setDraft((d) => ({ ...d, form: e.target.value }))}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-ink-2">{t('admin.identityVariantLabel')}</span>
            <input
              type="text"
              value={draft.variant}
              onChange={(e) => setDraft((d) => ({ ...d, variant: e.target.value }))}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            />
          </label>
        </div>

        {/* D3 Inline Category Confirmation */}
        <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-extrabold uppercase tracking-wide text-ink-3">
              {t('admin.inlineCategoryHeading')}
            </p>
            {suggestion?.inputModality === 'text_and_crop' ? (
              <span
                data-testid="identity-category-multimodal-badge"
                className="inline-flex items-center gap-1 rounded-md bg-gold-soft px-2 py-0.5 text-[11px] font-bold text-gold-ink"
              >
                <ScanEye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('admin.multimodalCropBadge')}</span>
              </span>
            ) : null}
          </div>

          {suggestion && !hasHighConfSuggestion ? (
            <p className="rounded-lg bg-warn-soft px-2.5 py-1.5 text-xs font-semibold text-warn-ink">
              {t('admin.categoryQueueNotice')}
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {suggestion ? (
              <button
                type="button"
                aria-pressed={categoryMode === 'accept_suggested'}
                onClick={() => setCategoryMode('accept_suggested')}
                className={cn(
                  'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors',
                  categoryMode === 'accept_suggested'
                    ? 'border-emerald bg-emerald-soft text-emerald-ink'
                    : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                )}
              >
                {categoryMode === 'accept_suggested' ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : null}
                <span>
                  {t('admin.acceptSuggestedCategoryChip', {
                    slug: formatCategorySlugLabel(suggestion.suggestedSlug),
                    pct: Math.round(suggestion.confidence * 100),
                  })}
                </span>
              </button>
            ) : null}

            <button
              type="button"
              aria-pressed={categoryMode === 'defer_to_category_tab'}
              onClick={() => setCategoryMode('defer_to_category_tab')}
              className={cn(
                'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors',
                categoryMode === 'defer_to_category_tab'
                  ? 'border-berry bg-berry-soft text-berry-deep'
                  : 'border-line-control bg-surface text-ink hover:bg-surface-2'
              )}
            >
              {t('admin.deferToCategoryTab')}
            </button>

            <button
              type="button"
              aria-pressed={categoryMode === 'leave_uncategorized'}
              onClick={() => setCategoryMode('leave_uncategorized')}
              className={cn(
                'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors',
                categoryMode === 'leave_uncategorized'
                  ? 'border-berry bg-berry-soft text-berry-deep'
                  : 'border-line-control bg-surface text-ink hover:bg-surface-2'
              )}
            >
              {t('admin.actionLeaveUncategorized')}
            </button>
          </div>

          {detail.availableCategories.length > 0 ? (
            <label className="block space-y-1 pt-1 text-xs">
              <span className="font-bold text-ink-2">{t('admin.overrideCategoryLabel')}</span>
              <select
                value={categoryMode === 'set_category' ? overrideCategorySlug : ''}
                onChange={(e) => {
                  const val = e.target.value
                  if (val) {
                    setOverrideCategorySlug(val)
                    setCategoryMode('set_category')
                  } else {
                    setCategoryMode('defer_to_category_tab')
                  }
                }}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-xs font-semibold text-ink"
              >
                <option value="">{t('admin.deferToCategoryTab')}</option>
                {detail.availableCategories.map((cat) => (
                  <option key={cat.slug} value={cat.slug}>
                    {formatCategorySlugLabel(cat.slug)} ({cat.slug})
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        {/* D2 1-Click Product Image Candidate Picker */}
        <div className="space-y-3 rounded-xl border border-line bg-surface p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-extrabold uppercase tracking-wide text-ink-3">
              {t('admin.imageCandidatesHeading')}
            </p>
            <button
              type="button"
              aria-pressed={selectedImageCandidateId === null}
              onClick={() => setSelectedImageCandidateId(null)}
              className={cn(
                'inline-flex min-h-[44px] items-center rounded-xl border px-3 text-xs font-bold',
                selectedImageCandidateId === null
                  ? 'border-berry bg-berry-soft text-berry-deep'
                  : 'border-line-control bg-surface text-ink'
              )}
            >
              {t('admin.leaveWithoutPhoto')}
            </button>
          </div>

          {topImageCandidates.length > 0 ? (
            <>
              <div
                role="group"
                aria-label={t('admin.imagePreviewModeLabel')}
                className="inline-flex flex-wrap gap-1.5 rounded-xl border border-line bg-surface-2/70 p-1"
              >
                <button
                  type="button"
                  aria-pressed={imagePreviewFit === 'app_card'}
                  onClick={() => setImagePreviewFit('app_card')}
                  className={cn(
                    'inline-flex min-h-[44px] items-center rounded-lg px-3 text-xs font-bold transition-colors',
                    imagePreviewFit === 'app_card'
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-ink-2 hover:text-ink'
                  )}
                >
                  {t('admin.imagePreviewAppCard')}
                </button>
                <button
                  type="button"
                  aria-pressed={imagePreviewFit === 'full_photo'}
                  onClick={() => setImagePreviewFit('full_photo')}
                  className={cn(
                    'inline-flex min-h-[44px] items-center rounded-lg px-3 text-xs font-bold transition-colors',
                    imagePreviewFit === 'full_photo'
                      ? 'bg-surface text-ink shadow-xs'
                      : 'text-ink-2 hover:text-ink'
                  )}
                >
                  {t('admin.imagePreviewFullPhoto')}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {topImageCandidates.map((img) => {
                  const selected = selectedImageCandidateId === img.id
                  const brandBadge = formatBrandMatchLabel(img.brandMatchStatus, t)
                  return (
                    <div
                      key={img.id}
                      data-testid={`image-candidate-${img.id}`}
                      className={cn(
                        'flex flex-col justify-between overflow-hidden rounded-[22px] border text-xs',
                        selected ? 'border-berry bg-berry-softer' : 'border-line bg-surface-2/40'
                      )}
                    >
                      <AppCardPhotoSlot
                        url={img.url}
                        alt={img.attribution || img.source}
                        imageKind={img.imageKind}
                        fit={imagePreviewFit}
                        onInspect={img.url ? () => setInspectedImage(img) : undefined}
                        inspectAriaLabel={t('admin.inspectPhotoAction', { source: img.source })}
                        className="w-full"
                      />

                      <div className="flex flex-1 flex-col justify-between gap-2.5 p-2.5">
                        <div className="space-y-1">
                          <p className="truncate font-bold text-ink">{img.source}</p>
                          <p className="tabular-nums text-[11px] font-semibold text-ink-2">
                            {img.width} × {img.height}
                          </p>
                          <span
                            className={cn(
                              'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold',
                              brandBadge.toneClass
                            )}
                          >
                            {img.brandMatchStatus === 'mismatch' ? (
                              <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            ) : null}
                            {brandBadge.label}
                          </span>
                          <span className="block w-fit rounded-md bg-surface-2 px-1.5 py-0.5 text-[10px] font-bold text-ink-2">
                            {img.imageKind === 'illustrative_placeholder'
                              ? t('admin.imageKindIllustrative')
                              : t('admin.imageKindExact')}
                          </span>
                        </div>

                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setSelectedImageCandidateId(img.id)}
                          className={cn(
                            'inline-flex min-h-[44px] items-center justify-center rounded-xl px-3 text-xs font-bold',
                            selected
                              ? 'bg-berry text-white'
                              : 'border border-line-control bg-surface text-ink hover:bg-surface-2'
                          )}
                        >
                          {selected
                            ? t('admin.selectedImageCandidate')
                            : t('admin.chooseImageCandidate')}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isPending || !draft.name.trim()}
            onClick={handleCreateProduct}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
          >
            {t('admin.actionCreateProduct')}
          </button>

          <button
            type="button"
            onClick={() => setShowRejectBox((v) => !v)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-danger/30 bg-danger-soft px-4 text-xs font-bold text-danger"
          >
            {t('admin.actionReject')}
          </button>
        </div>

        {showRejectBox ? (
          <div className="space-y-2 rounded-xl border border-danger/30 bg-danger-soft/40 p-3">
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-ink-2">{t('admin.rejectReasonLabel')}</span>
              <input
                type="text"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-ink-2">{t('admin.notesLabel')}</span>
              <input
                type="text"
                value={rejectNotes}
                onChange={(e) => setRejectNotes(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
              />
            </label>
            <button
              type="button"
              disabled={isPending || !rejectReason.trim()}
              onClick={() =>
                onSubmit({
                  decision: 'reject_identity',
                  expectedVersion: detail.task.version,
                  reasonCode: rejectReason.trim(),
                  ...(rejectNotes.trim() ? { notes: rejectNotes.trim() } : {}),
                })
              }
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-danger px-4 text-xs font-bold text-white"
            >
              {t('admin.actionReject')}
            </button>
          </div>
        ) : null}
      </div>

      {detail.product ? (
        <ManualProductImageCard product={detail.product} taskId={detail.task.id} />
      ) : null}

      <ModalDialog
        open={inspectedImage !== null}
        onClose={() => setInspectedImage(null)}
        title={
          inspectedImage ? t('admin.inspectPhotoModalTitle', { source: inspectedImage.source }) : ''
        }
        className="max-w-3xl"
      >
        {inspectedImage ? (
          <div className="space-y-4">
            <div className="flex items-center justify-center overflow-hidden rounded-xl border border-line bg-surface-2 p-2">
              {inspectedImage.url ? (
                <img
                  src={inspectedImage.url}
                  alt={inspectedImage.attribution}
                  className="max-h-[75dvh] w-full object-contain"
                />
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tabular-nums rounded-md bg-surface-2 px-2 py-0.5 font-bold text-ink">
                    {t('admin.photoDimensionsLabel')}: {inspectedImage.width} ×{' '}
                    {inspectedImage.height}
                  </span>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-bold',
                      formatBrandMatchLabel(inspectedImage.brandMatchStatus, t).toneClass
                    )}
                  >
                    {inspectedImage.brandMatchStatus === 'mismatch' ? (
                      <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                    ) : null}
                    {formatBrandMatchLabel(inspectedImage.brandMatchStatus, t).label}
                  </span>
                  <span className="rounded-md bg-surface-2 px-2 py-0.5 font-bold text-ink-2">
                    {inspectedImage.imageKind === 'illustrative_placeholder'
                      ? t('admin.imageKindIllustrative')
                      : t('admin.imageKindExact')}
                  </span>
                </div>
                <p className="font-semibold text-ink-2">
                  <span className="font-bold text-ink">{t('admin.photoSourceLabel')}:</span>{' '}
                  {inspectedImage.source}
                  {inspectedImage.sourceBrand ? ` (${inspectedImage.sourceBrand})` : ''}
                </p>
                <p className="font-semibold text-ink-2">
                  <span className="font-bold text-ink">{t('admin.photoAttributionLabel')}:</span>{' '}
                  {inspectedImage.attribution}
                </p>
              </div>

              {isSafeHttpUrl(inspectedImage.sourceUrl) ? (
                <a
                  href={inspectedImage.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-berry-deep hover:bg-berry-softer"
                >
                  <span>{t('common.openOfficialSource')}</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              ) : null}
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </div>
  )
}
