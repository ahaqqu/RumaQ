import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AdminExtractionDecisionBody, AdminTaskDetailDto } from '../../lib/admin-queries'
import { cn } from '../../lib/cn'

export interface ExtractionDecisionPanelProps {
  detail: AdminTaskDetailDto
  isPending: boolean
  clearBbox: boolean
  onClearBboxChange: (next: boolean) => void
  onSubmit: (body: AdminExtractionDecisionBody) => void
}

interface SplitLineDraft {
  name: string
  brand: string
  sizeRaw: string
  sizeValue: string
  sizeUnit: '' | 'g' | 'ml' | 'pcs'
  packCount: string
  packLabel: string
  variant: string
  shelfAmount: string
  memberAmount: string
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

function makeDefaultSplitLine(detail: AdminTaskDetailDto): SplitLineDraft {
  const item = detail.extractionItem
  return {
    name: item?.rawName ?? '',
    brand: item?.rawBrand ?? '',
    sizeRaw: item?.sizeRaw ?? '',
    sizeValue:
      item?.sizeValue !== null && item?.sizeValue !== undefined ? String(item.sizeValue) : '',
    sizeUnit: item?.sizeUnit ?? '',
    packCount: String(item?.packCount ?? 1),
    packLabel: item?.packLabel ?? '',
    variant: item?.variant ?? '',
    shelfAmount:
      item?.shelfPriceIdr !== null && item?.shelfPriceIdr !== undefined
        ? String(item.shelfPriceIdr)
        : '',
    memberAmount:
      item?.memberPriceIdr !== null && item?.memberPriceIdr !== undefined
        ? String(item.memberPriceIdr)
        : '',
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
        setValidationError('Shelf price must be a non-negative integer.')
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
    const activeLines = splitLines.filter((line) => line.name.trim().length > 0)
    const lines: Extract<AdminExtractionDecisionBody, { decision: 'split_tile' }>['lines'] = []

    for (const line of activeLines) {
      const prices: Array<{ basis: 'shelf' | 'member'; amountIdr: number }> = []
      if (line.shelfAmount.trim() !== '') {
        const shelf = Number(line.shelfAmount)
        if (!Number.isInteger(shelf) || shelf < 0) {
          setValidationError('Split shelf price must be a non-negative integer.')
          return
        }
        prices.push({ basis: 'shelf', amountIdr: shelf })
      }
      if (line.memberAmount.trim() !== '') {
        const member = Number(line.memberAmount)
        if (!Number.isInteger(member) || member < 0) {
          setValidationError('Split member price must be a non-negative integer.')
          return
        }
        prices.push({ basis: 'member', amountIdr: member })
      }
      let sizeValue: number | null = null
      if (line.sizeValue.trim() !== '') {
        const parsedSize = Number(line.sizeValue)
        if (!Number.isFinite(parsedSize) || parsedSize <= 0) {
          setValidationError('Split size value must be a positive number.')
          return
        }
        sizeValue = parsedSize
      }
      let packCount = 1
      if (line.packCount.trim() !== '') {
        const parsedPack = Number(line.packCount)
        if (!Number.isInteger(parsedPack) || parsedPack < 1) {
          setValidationError('Split pack count must be an integer >= 1.')
          return
        }
        packCount = parsedPack
      }

      lines.push({
        name: line.name.trim(),
        brand: line.brand.trim() || null,
        sizeRaw: line.sizeRaw.trim() || null,
        sizeValue,
        sizeUnit: line.sizeUnit || null,
        packCount,
        packLabel: line.packLabel.trim() || null,
        variant: line.variant.trim() || null,
        prices,
      })
    }

    if (lines.length === 0 || lines.some((l) => l.prices.length === 0)) {
      setValidationError('Every split line requires a name and at least one price.')
      return
    }

    onSubmit({
      decision: 'split_tile',
      expectedVersion: detail.task.version,
      lines,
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
        <div className="space-y-3 rounded-xl border border-line bg-surface-2/50 p-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-2">
              {t('admin.splitLinesHeading')}
            </h3>
            <button
              type="button"
              onClick={() => setSplitLines((prev) => [...prev, makeDefaultSplitLine(detail)])}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('admin.addSplitLine')}</span>
            </button>
          </div>

          <div className="space-y-3">
            {splitLines.map((line, idx) => (
              <div
                key={idx}
                className="space-y-2 rounded-xl border border-line bg-surface p-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-ink-2">#{idx + 1}</span>
                  {splitLines.length > 1 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setSplitLines((prev) => prev.filter((_, itemIdx) => itemIdx !== idx))
                      }
                      aria-label={t('admin.removeSplitLine')}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-danger hover:bg-danger-soft"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    aria-label={`${t('admin.identityNameLabel')} #${idx + 1}`}
                    placeholder={t('admin.identityNameLabel')}
                    value={line.name}
                    onChange={(e) =>
                      setSplitLines((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                      )
                    }
                    className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                  />
                  <input
                    type="text"
                    aria-label={`${t('admin.identityVariantLabel')} #${idx + 1}`}
                    placeholder={t('admin.identityVariantLabel')}
                    value={line.variant}
                    onChange={(e) =>
                      setSplitLines((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, variant: e.target.value } : row
                        )
                      )
                    }
                    className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                  />
                  <input
                    type="number"
                    min={0}
                    aria-label={`${t('admin.shelfPriceLabel')} #${idx + 1}`}
                    placeholder={t('admin.shelfPriceLabel')}
                    value={line.shelfAmount}
                    onChange={(e) =>
                      setSplitLines((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, shelfAmount: e.target.value } : row
                        )
                      )
                    }
                    className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                  />
                  <input
                    type="text"
                    aria-label={`${t('admin.identitySizeLabel')} #${idx + 1}`}
                    placeholder={t('admin.identitySizeLabel')}
                    value={line.sizeRaw}
                    onChange={(e) =>
                      setSplitLines((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, sizeRaw: e.target.value } : row
                        )
                      )
                    }
                    className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                  />
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            disabled={isPending}
            onClick={handleSplitSubmit}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
          >
            {t('admin.actionSplit')}
          </button>
        </div>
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
