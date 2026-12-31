import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AdminExtractionDecisionBody, AdminTaskDetailDto } from '../../lib/admin-queries'
import { cn } from '../../lib/cn'
import {
  SplitLinesEditor,
  SuggestedSkuSplitCard,
  buildSplitLinesPayload,
  makeDefaultSplitLine,
  type SplitLineDraft,
} from './SuggestedSkuSplitCard'

export interface ExtractionDecisionPanelProps {
  detail: AdminTaskDetailDto
  isPending: boolean
  clearBbox: boolean
  onClearBboxChange: (next: boolean) => void
  onSubmit: (body: AdminExtractionDecisionBody) => void
}

function buildInitialDraft(detail: AdminTaskDetailDto) {
  const item = detail.extractionItem
  const offer = detail.offer
  const shelf = offer?.prices.find((p) => p.basis === 'shelf')
  const member = offer?.prices.find((p) => p.basis === 'member')
  return {
    shelfAmount:
      shelf?.amount !== undefined
        ? String(shelf.amount)
        : item?.shelfPriceIdr !== null && item?.shelfPriceIdr !== undefined
          ? String(item.shelfPriceIdr)
          : '',
    shelfPerUnit: shelf?.perUnitBasis ?? '',
    memberAmount:
      member?.amount !== undefined
        ? String(member.amount)
        : item?.memberPriceIdr !== null && item?.memberPriceIdr !== undefined
          ? String(item.memberPriceIdr)
          : '',
    memberPerUnit: member?.perUnitBasis ?? '',
    originalAmount:
      offer?.referenceAmount !== null && offer?.referenceAmount !== undefined
        ? String(offer.referenceAmount)
        : item?.originalPriceIdr !== null && item?.originalPriceIdr !== undefined
          ? String(item.originalPriceIdr)
          : '',
    memberRequired: offer?.memberRequired ?? false,
    validFrom: offer?.validFrom ?? item?.validFrom ?? detail.campaignContext?.validFrom ?? '',
    validUntilInclusive:
      offer?.validUntilInclusive ??
      item?.validUntil ??
      detail.campaignContext?.validUntilInclusive ??
      '',
    quantityLimit:
      offer?.quantityLimit !== null && offer?.quantityLimit !== undefined
        ? String(offer.quantityLimit)
        : '',
    multiBuyQuantity:
      offer?.multiBuyQuantity !== null && offer?.multiBuyQuantity !== undefined
        ? String(offer.multiBuyQuantity)
        : '',
    multiBuyTotal: offer?.multiBuyTotal ?? false,
    promoLabels: offer?.promoLabels?.join(', ') ?? '',
    paymentOrChannelCondition: offer?.paymentOrChannelCondition ?? '',
    regionalNote: offer?.regionalNote ?? '',
  }
}

const REJECT_REASONS = [
  'unreadable_price',
  'harga_mulai_unresolved_variant',
  'unit_basis_conflict',
  'member_basis_unverified',
  'non_promo_content',
  'duplicate_tile',
  'invalid_validity_window',
  'other',
] as const

/**
 * Per-item extraction review form supporting accept_tile (with editable offer fields +
 * Option A bbox clear), reject_tile, split_tile, and request_reextract.
 */
export function ExtractionDecisionPanel({
  detail,
  isPending,
  clearBbox,
  onClearBboxChange,
  onSubmit,
}: ExtractionDecisionPanelProps) {
  const { t } = useTranslation()
  const taskKey = `${detail.task.id}:${detail.task.version}`
  const [mirroredKey, setMirroredKey] = useState(taskKey)
  const [mode, setMode] = useState<'accept' | 'split' | 'reject' | 'reextract'>('accept')
  const [draft, setDraft] = useState(() => buildInitialDraft(detail))
  const [splitLines, setSplitLines] = useState<SplitLineDraft[]>(() => [
    makeDefaultSplitLine(detail),
    makeDefaultSplitLine(detail),
  ])
  const [reasonCode, setReasonCode] = useState<string>(
    detail.sourceTile?.reasonCode ?? 'unreadable_price'
  )
  const [notes, setNotes] = useState('')
  const [validationError, setValidationError] = useState<string | null>(null)

  if (taskKey !== mirroredKey) {
    setMirroredKey(taskKey)
    setMode('accept')
    setDraft(buildInitialDraft(detail))
    setSplitLines([makeDefaultSplitLine(detail), makeDefaultSplitLine(detail)])
    setReasonCode(detail.sourceTile?.reasonCode ?? 'unreadable_price')
    setNotes('')
    setValidationError(null)
  }

  const hasBbox = Boolean(detail.sourceTile?.evidenceBbox ?? detail.extractionItem?.evidenceBbox)

  const handleAcceptSubmit = () => {
    setValidationError(null)
    const prices: Array<{
      basis: 'shelf' | 'member'
      amountIdr: number
      perUnitBasis?: string | null
    }> = []
    if (draft.shelfAmount.trim() !== '') {
      const amount = Number(draft.shelfAmount)
      if (!Number.isInteger(amount) || amount < 0) {
        setValidationError('Regular price must be a non-negative integer.')
        return
      }
      prices.push({
        basis: 'shelf',
        amountIdr: amount,
        perUnitBasis: draft.shelfPerUnit.trim() || null,
      })
    }
    if (draft.memberAmount.trim() !== '') {
      const amount = Number(draft.memberAmount)
      if (!Number.isInteger(amount) || amount < 0) {
        setValidationError('Member price must be a non-negative integer.')
        return
      }
      prices.push({
        basis: 'member',
        amountIdr: amount,
        perUnitBasis: draft.memberPerUnit.trim() || null,
      })
    }

    let originalPrice: { amountIdr: number; referenceBasis: 'printed_original' } | null = null
    if (draft.originalAmount.trim() !== '') {
      const amount = Number(draft.originalAmount)
      if (!Number.isInteger(amount) || amount < 0) {
        setValidationError('Original price must be a non-negative integer.')
        return
      }
      originalPrice = { amountIdr: amount, referenceBasis: 'printed_original' }
    }

    let quantityLimit: number | null = null
    if (draft.quantityLimit.trim() !== '') {
      const qty = Number(draft.quantityLimit)
      if (!Number.isInteger(qty) || qty < 1) {
        setValidationError('Quantity limit must be an integer >= 1.')
        return
      }
      quantityLimit = qty
    }

    let multiBuyQuantity: number | null = null
    if (draft.multiBuyQuantity.trim() !== '') {
      const mbq = Number(draft.multiBuyQuantity)
      if (!Number.isInteger(mbq) || mbq < 2) {
        setValidationError('Multi-buy quantity must be an integer >= 2.')
        return
      }
      multiBuyQuantity = mbq
    }

    const edits: NonNullable<
      Extract<AdminExtractionDecisionBody, { decision: 'accept_tile' }>['edits']
    > = {
      memberRequired: draft.memberRequired,
      ...(prices.length > 0 ? { prices } : {}),
      ...(draft.validFrom.trim() ? { validFrom: draft.validFrom.trim() } : {}),
      ...(draft.validUntilInclusive.trim()
        ? { validUntilInclusive: draft.validUntilInclusive.trim() }
        : {}),
      originalPrice,
      quantityLimit,
      multiBuyQuantity,
      multiBuyTotal: multiBuyQuantity !== null ? draft.multiBuyTotal : null,
      promoLabels: draft.promoLabels
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      paymentOrChannelCondition: draft.paymentOrChannelCondition.trim() || null,
      regionalNote: draft.regionalNote.trim() || null,
      ...(clearBbox ? { clearEvidenceBbox: true } : {}),
    }

    onSubmit({
      decision: 'accept_tile',
      expectedVersion: detail.task.version,
      edits,
    })
  }

  const handleSplitSubmit = () => {
    setValidationError(null)
    const result = buildSplitLinesPayload(splitLines)
    if (!result.ok) {
      setValidationError(result.error)
      return
    }
    onSubmit({
      decision: 'split_tile',
      expectedVersion: detail.task.version,
      lines: result.lines,
    })
  }

  const handleRejectSubmit = () => {
    setValidationError(null)
    if (!reasonCode.trim()) {
      setValidationError('Reason code is required.')
      return
    }
    onSubmit({
      decision: 'reject_tile',
      expectedVersion: detail.task.version,
      reasonCode: reasonCode.trim(),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    })
  }

  const handleReextractSubmit = () => {
    setValidationError(null)
    onSubmit({
      decision: 'request_reextract',
      expectedVersion: detail.task.version,
      reasonCode: 'reextract_requested',
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    })
  }

  return (
    <div className="space-y-4 border-t border-line pt-4">
      <SuggestedSkuSplitCard
        detail={detail}
        isPending={isPending}
        onApplyOneClick={(lines) => {
          setValidationError(null)
          onSubmit({
            decision: 'split_tile',
            expectedVersion: detail.task.version,
            lines,
          })
        }}
        onEditInSplitForm={(drafts) => {
          setValidationError(null)
          setSplitLines(drafts)
          setMode('split')
        }}
      />

      <div className="flex flex-wrap gap-2">
        {(['accept', 'split', 'reject', 'reextract'] as const).map((tabMode) => (
          <button
            key={tabMode}
            type="button"
            aria-pressed={mode === tabMode}
            onClick={() => {
              setMode(tabMode)
              setValidationError(null)
            }}
            className={cn(
              'min-h-[44px] rounded-xl border px-3 text-xs font-bold',
              mode === tabMode
                ? 'border-berry bg-berry-soft text-berry-deep'
                : 'border-line-control bg-surface text-ink hover:bg-surface-2'
            )}
          >
            {tabMode === 'accept'
              ? t('admin.actionAcceptTile')
              : tabMode === 'split'
                ? t('admin.actionSplit')
                : tabMode === 'reject'
                  ? t('admin.actionReject')
                  : t('admin.actionReextract')}
          </button>
        ))}
      </div>

      {validationError ? (
        <p
          role="alert"
          className="rounded-xl bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
        >
          {validationError}
        </p>
      ) : null}

      {mode === 'accept' ? (
        <div className="space-y-3 rounded-xl border border-line bg-surface-2/50 p-3.5">
          <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-2">
            {t('admin.acceptTileHeading')}
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-ink-2">{t('admin.shelfPriceLabel')}</span>
              <input
                type="number"
                min={0}
                value={draft.shelfAmount}
                onChange={(e) => setDraft((d) => ({ ...d, shelfAmount: e.target.value }))}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-ink-2">{t('admin.memberPriceLabel')}</span>
              <input
                type="number"
                min={0}
                value={draft.memberAmount}
                onChange={(e) => setDraft((d) => ({ ...d, memberAmount: e.target.value }))}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-ink-2">{t('admin.originalPriceLabel')}</span>
              <input
                type="number"
                min={0}
                value={draft.originalAmount}
                onChange={(e) => setDraft((d) => ({ ...d, originalAmount: e.target.value }))}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-ink-2">{t('admin.quantityLimitLabel')}</span>
              <input
                type="number"
                min={1}
                value={draft.quantityLimit}
                onChange={(e) => setDraft((d) => ({ ...d, quantityLimit: e.target.value }))}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-ink-2">{t('admin.validFromLabel')}</span>
              <input
                type="text"
                value={draft.validFrom}
                onChange={(e) => setDraft((d) => ({ ...d, validFrom: e.target.value }))}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-ink-2">{t('admin.validUntilLabel')}</span>
              <input
                type="text"
                value={draft.validUntilInclusive}
                onChange={(e) => setDraft((d) => ({ ...d, validUntilInclusive: e.target.value }))}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-ink-2">{t('admin.multiBuyQtyLabel')}</span>
              <input
                type="number"
                min={2}
                value={draft.multiBuyQuantity}
                onChange={(e) => setDraft((d) => ({ ...d, multiBuyQuantity: e.target.value }))}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-bold text-ink-2">{t('admin.promoLabelsLabel')}</span>
              <input
                type="text"
                value={draft.promoLabels}
                onChange={(e) => setDraft((d) => ({ ...d, promoLabels: e.target.value }))}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-4 pt-1 text-xs font-bold text-ink">
            <label className="inline-flex min-h-[44px] items-center gap-2">
              <input
                type="checkbox"
                checked={draft.memberRequired}
                onChange={(e) => setDraft((d) => ({ ...d, memberRequired: e.target.checked }))}
                className="h-4 w-4 accent-berry"
              />
              <span>{t('admin.memberRequiredLabel')}</span>
            </label>

            {hasBbox ? (
              <label className="inline-flex min-h-[44px] items-center gap-2">
                <input
                  type="checkbox"
                  checked={clearBbox}
                  onChange={(e) => onClearBboxChange(e.target.checked)}
                  className="h-4 w-4 accent-berry"
                />
                <span>{t('admin.clearBboxLabel')}</span>
              </label>
            ) : null}
          </div>

          <button
            type="button"
            disabled={isPending}
            onClick={handleAcceptSubmit}
            data-testid="submit-accept-tile"
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
          >
            {t('admin.actionAcceptTile')}
          </button>
        </div>
      ) : null}

      {mode === 'split' ? (
        <SplitLinesEditor
          splitLines={splitLines}
          onChange={setSplitLines}
          onAddLine={() => setSplitLines((prev) => [...prev, makeDefaultSplitLine(detail)])}
          onSubmit={handleSplitSubmit}
          isPending={isPending}
        />
      ) : null}

      {mode === 'reject' ? (
        <div className="space-y-3 rounded-xl border border-danger/30 bg-danger-soft/40 p-3.5">
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-ink-2">{t('admin.rejectReasonLabel')}</span>
            <select
              value={reasonCode}
              onChange={(e) => setReasonCode(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            >
              {REJECT_REASONS.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-ink-2">{t('admin.notesLabel')}</span>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            />
          </label>
          <button
            type="button"
            disabled={isPending}
            onClick={handleRejectSubmit}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-danger px-4 text-xs font-bold text-white hover:opacity-90 disabled:opacity-50"
          >
            {t('admin.actionReject')}
          </button>
        </div>
      ) : null}

      {mode === 'reextract' ? (
        <div className="space-y-3 rounded-xl border border-warn-ink/30 bg-warn-soft/50 p-3.5">
          <h3 className="text-xs font-extrabold uppercase tracking-wide text-warn-ink">
            {t('admin.reextractConfirmHeading')}
          </h3>
          <p className="text-xs font-semibold text-ink">{t('admin.reextractConfirmBody')}</p>
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-ink-2">{t('admin.notesLabel')}</span>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            />
          </label>
          <button
            type="button"
            disabled={isPending}
            onClick={handleReextractSubmit}
            data-testid="submit-request-reextract"
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
          >
            {t('admin.confirmReextractSubmit')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
