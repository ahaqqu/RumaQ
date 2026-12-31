import { Plus, Split, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../../i18n'
import type {
  AdminExtractionDecisionBody,
  AdminSuggestedSplitSkuDto,
  AdminTaskDetailDto,
} from '../../lib/admin-queries'
import { formatIdr, formatUnitLabel } from '../../lib/truth-formatters'

export interface SplitLineDraft {
  name: string
  brand: string
  sizeRaw: string
  sizeValue: string
  sizeUnit: '' | 'g' | 'ml' | 'pcs'
  packCount: string
  packLabel: string
  form: string
  variant: string
  shelfAmount: string
  memberAmount: string
}

export type SplitLinePayload = Extract<
  AdminExtractionDecisionBody,
  { decision: 'split_tile' }
>['lines'][number]

function trimTrailingZeros(num: number): string {
  return Number.isInteger(num) ? String(num) : String(Number(num.toFixed(3)))
}

function formatCanonicalSizeWithPieceUnit(
  sizeValue: number | null,
  sizeUnit: 'g' | 'ml' | 'pcs' | null,
  packCount: number,
  pieceUnit: 'pcs' | 'barang'
): string | null {
  if (sizeValue === null || sizeUnit === null || !Number.isFinite(sizeValue) || sizeValue <= 0) {
    return null
  }
  let baseDisplay: string
  if (sizeUnit === 'g') {
    baseDisplay =
      sizeValue >= 1000
        ? `${trimTrailingZeros(sizeValue / 1000)} kg`
        : `${trimTrailingZeros(sizeValue)} g`
  } else if (sizeUnit === 'ml') {
    baseDisplay =
      sizeValue >= 1000
        ? `${trimTrailingZeros(sizeValue / 1000)} L`
        : `${trimTrailingZeros(sizeValue)} ml`
  } else {
    baseDisplay = `${trimTrailingZeros(sizeValue)} ${pieceUnit}`
  }
  if (packCount > 1) {
    return `${packCount} × ${baseDisplay}`
  }
  return baseDisplay
}

/**
 * Deterministically formats (sizeValue, sizeUnit, packCount) per CANONICAL_SKU_STANDARD.md
 * rule C2 as canonical payload text. Always keeps the stored `pcs` unit; never use for
 * display (use `formatCanonicalSizeDisplay` with an explicit locale).
 */
export function formatCanonicalSizeLabel(
  sizeValue: number | null,
  sizeUnit: 'g' | 'ml' | 'pcs' | null,
  packCount: number
): string | null {
  return formatCanonicalSizeWithPieceUnit(sizeValue, sizeUnit, packCount, 'pcs')
}

/**
 * Display form of the canonical size text. `locale` is required so Indonesian renders
 * `barang` while English keeps `pcs`; canonical payloads use `formatCanonicalSizeLabel`.
 */
export function formatCanonicalSizeDisplay(
  sizeValue: number | null,
  sizeUnit: 'g' | 'ml' | 'pcs' | null,
  packCount: number,
  locale: AppLocale
): string | null {
  return formatCanonicalSizeWithPieceUnit(
    sizeValue,
    sizeUnit,
    packCount,
    locale === 'id' ? 'barang' : 'pcs'
  )
}

export function makeDefaultSplitLine(detail: AdminTaskDetailDto): SplitLineDraft {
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
    form: item?.form ?? '',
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

export function suggestedSkusToSplitLineDrafts(
  skus: ReadonlyArray<AdminSuggestedSplitSkuDto>
): SplitLineDraft[] {
  return skus.map((sku) => {
    const derivedSizeLabel = formatCanonicalSizeLabel(sku.sizeValue, sku.sizeUnit, sku.packCount)
    return {
      name: sku.name,
      brand: sku.brand ?? '',
      sizeRaw: derivedSizeLabel ?? '',
      sizeValue: sku.sizeValue !== null ? String(sku.sizeValue) : '',
      sizeUnit: sku.sizeUnit ?? '',
      packCount: String(sku.packCount ?? 1),
      packLabel: sku.packLabel ?? '',
      form: sku.form ?? '',
      variant: sku.variant ?? '',
      shelfAmount: sku.shelfPriceIdr !== null ? String(sku.shelfPriceIdr) : '',
      memberAmount: sku.memberPriceIdr !== null ? String(sku.memberPriceIdr) : '',
    }
  })
}

export function buildSplitLinesFromSuggestedSkus(
  skus: ReadonlyArray<AdminSuggestedSplitSkuDto>
): SplitLinePayload[] {
  return skus.map((sku) => {
    const prices: Array<{ basis: 'shelf' | 'member'; amountIdr: number }> = []
    if (sku.shelfPriceIdr !== null) {
      prices.push({ basis: 'shelf', amountIdr: sku.shelfPriceIdr })
    }
    if (sku.memberPriceIdr !== null) {
      prices.push({ basis: 'member', amountIdr: sku.memberPriceIdr })
    }
    return {
      name: sku.name.trim(),
      brand: sku.brand?.trim() || null,
      sizeRaw: formatCanonicalSizeLabel(sku.sizeValue, sku.sizeUnit, sku.packCount),
      sizeValue: sku.sizeValue,
      sizeUnit: sku.sizeUnit,
      packCount: sku.packCount >= 1 ? sku.packCount : 1,
      packLabel: sku.packLabel ?? null,
      form: sku.form?.trim() || null,
      variant: sku.variant?.trim() || null,
      prices,
    }
  })
}

export function buildSplitLinesPayload(
  splitLines: ReadonlyArray<SplitLineDraft>
): { ok: true; lines: SplitLinePayload[] } | { ok: false; error: string } {
  const activeLines = splitLines.filter((line) => line.name.trim().length > 0)
  const lines: SplitLinePayload[] = []

  for (const line of activeLines) {
    const prices: Array<{ basis: 'shelf' | 'member'; amountIdr: number }> = []
    if (line.shelfAmount.trim() !== '') {
      const shelf = Number(line.shelfAmount)
      if (!Number.isInteger(shelf) || shelf < 0) {
        return { ok: false, error: 'Split regular price must be a non-negative integer.' }
      }
      prices.push({ basis: 'shelf', amountIdr: shelf })
    }
    if (line.memberAmount.trim() !== '') {
      const member = Number(line.memberAmount)
      if (!Number.isInteger(member) || member < 0) {
        return { ok: false, error: 'Split member price must be a non-negative integer.' }
      }
      prices.push({ basis: 'member', amountIdr: member })
    }

    let sizeValue: number | null = null
    if (line.sizeValue.trim() !== '') {
      const parsedSize = Number(line.sizeValue)
      if (!Number.isFinite(parsedSize) || parsedSize <= 0) {
        return { ok: false, error: 'Split size value must be a positive number.' }
      }
      sizeValue = parsedSize
    }

    let packCount = 1
    if (line.packCount.trim() !== '') {
      const parsedPack = Number(line.packCount)
      if (!Number.isInteger(parsedPack) || parsedPack < 1) {
        return { ok: false, error: 'Split pack count must be an integer >= 1.' }
      }
      packCount = parsedPack
    }

    const derivedSizeRaw =
      line.sizeRaw.trim() || formatCanonicalSizeLabel(sizeValue, line.sizeUnit || null, packCount)

    lines.push({
      name: line.name.trim(),
      brand: line.brand.trim() || null,
      sizeRaw: derivedSizeRaw || null,
      sizeValue,
      sizeUnit: line.sizeUnit || null,
      packCount,
      packLabel: line.packLabel.trim() || null,
      form: line.form.trim() || null,
      variant: line.variant.trim() || null,
      prices,
    })
  }

  if (lines.length === 0 || lines.some((l) => l.prices.length === 0)) {
    return {
      ok: false,
      error: 'Every split line requires a name and at least one price.',
    }
  }

  return { ok: true, lines }
}

export interface SuggestedSkuSplitCardProps {
  detail: AdminTaskDetailDto
  isPending: boolean
  onApplyOneClick: (lines: SplitLinePayload[]) => void
  onEditInSplitForm: (drafts: SplitLineDraft[]) => void
}

/**
 * Highlighted 1-click SKU Split Suggestion card shared across Extraction & Identity tabs.
 */
export function SuggestedSkuSplitCard({
  detail,
  isPending,
  onApplyOneClick,
  onEditInSplitForm,
}: SuggestedSkuSplitCardProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const skus = detail.canonicalization?.suggestedSplitSkus ?? []

  if (detail.splitLineItem !== null || skus.length < 2) {
    return null
  }

  const hasMissingPrice = skus.some(
    (sku) => sku.shelfPriceIdr === null && sku.memberPriceIdr === null
  )

  return (
    <section
      data-testid="suggested-sku-split-card"
      className="space-y-3 rounded-xl border border-berry/35 bg-berry-soft/25 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Split className="h-4 w-4 shrink-0 text-berry-deep" aria-hidden="true" />
          <h3 className="text-xs font-extrabold uppercase tracking-wide text-berry-deep">
            {t('admin.suggestedSplitTitle', { count: skus.length })}
          </h3>
        </div>
        <span className="rounded-md bg-surface px-2 py-0.5 text-[11px] font-bold text-ink-2">
          {t('admin.suggestedSplitConcreteBadge', { count: skus.length })}
        </span>
      </div>

      <ul className="space-y-1.5">
        {skus.map((sku, idx) => {
          const sizeDisplay = formatCanonicalSizeDisplay(
            sku.sizeValue,
            sku.sizeUnit,
            sku.packCount,
            locale
          )
          const descriptor = [
            sku.brand,
            sku.name,
            sku.variant,
            sizeDisplay,
            formatUnitLabel(sku.packLabel, locale),
            sku.form,
          ]
            .filter(Boolean)
            .join(' · ')
          const hasPrice = sku.shelfPriceIdr !== null || sku.memberPriceIdr !== null
          return (
            <li
              key={idx}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-xs"
            >
              <span className="font-semibold text-ink">{descriptor}</span>
              <span className="tabular-nums flex flex-wrap items-center gap-2 font-bold">
                {sku.shelfPriceIdr !== null ? (
                  <span className="text-ink">Rp {formatIdr(sku.shelfPriceIdr, locale)}</span>
                ) : null}
                {sku.memberPriceIdr !== null ? (
                  <span className="rounded-md bg-gold-soft px-1.5 py-0.5 text-[11px] text-gold-ink">
                    Member Rp {formatIdr(sku.memberPriceIdr, locale)}
                  </span>
                ) : null}
                {!hasPrice ? (
                  <span className="rounded-md bg-warn-soft px-1.5 py-0.5 text-[11px] text-warn-ink">
                    {t('admin.suggestedSplitPriceMissingBadge')}
                  </span>
                ) : null}
              </span>
            </li>
          )
        })}
      </ul>

      {hasMissingPrice ? (
        <p
          data-testid="suggested-split-missing-price-note"
          className="rounded-lg border border-warn-ink/25 bg-warn-soft px-3 py-2 text-xs font-semibold text-warn-ink"
        >
          {t('admin.suggestedSplitMissingPriceNote')}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="apply-suggested-split-btn"
          disabled={isPending || hasMissingPrice}
          onClick={() => onApplyOneClick(buildSplitLinesFromSuggestedSkus(skus))}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
        >
          {t('admin.applySuggestedSplitButton', { count: skus.length })}
        </button>

        <button
          type="button"
          data-testid="edit-suggested-split-btn"
          disabled={isPending}
          onClick={() => onEditInSplitForm(suggestedSkusToSplitLineDrafts(skus))}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
        >
          {t('admin.editSuggestedSplitButton')}
        </button>
      </div>
    </section>
  )
}

export interface SplitLinesEditorProps {
  splitLines: SplitLineDraft[]
  onChange: (updater: (prev: SplitLineDraft[]) => SplitLineDraft[]) => void
  onAddLine: () => void
  onSubmit: () => void
  onCancel?: () => void
  isPending: boolean
}

/**
 * Editable multi-SKU split form shared between ExtractionDecisionPanel and IdentityDecisionPanel.
 */
export function SplitLinesEditor({
  splitLines,
  onChange,
  onAddLine,
  onSubmit,
  onCancel,
  isPending,
}: SplitLinesEditorProps) {
  const { t } = useTranslation()

  const updateLine = (idx: number, patch: Partial<SplitLineDraft>) => {
    onChange((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)))
  }

  return (
    <div
      data-testid="split-lines-editor"
      className="space-y-3 rounded-xl border border-line bg-surface-2/50 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-2">
          {t('admin.splitLinesHeading')}
        </h3>
        <button
          type="button"
          onClick={onAddLine}
          className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t('admin.addSplitLine')}</span>
        </button>
      </div>

      <div className="space-y-3">
        {splitLines.map((line, idx) => (
          <div
            key={idx}
            data-testid={`split-line-row-${idx}`}
            className="space-y-2 rounded-xl border border-line bg-surface p-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-ink-2">#{idx + 1}</span>
              {splitLines.length > 1 ? (
                <button
                  type="button"
                  onClick={() => onChange((prev) => prev.filter((_, itemIdx) => itemIdx !== idx))}
                  aria-label={t('admin.removeSplitLine')}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-danger hover:bg-danger-soft"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identityBrandLabel')}</span>
                <input
                  type="text"
                  aria-label={`${t('admin.identityBrandLabel')} #${idx + 1}`}
                  placeholder={t('admin.identityBrandLabel')}
                  value={line.brand}
                  onChange={(e) => updateLine(idx, { brand: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                />
              </label>

              <label className="block space-y-1 sm:col-span-1 lg:col-span-2">
                <span className="font-bold text-ink-2">{t('admin.identityNameLabel')}</span>
                <input
                  type="text"
                  aria-label={`${t('admin.identityNameLabel')} #${idx + 1}`}
                  placeholder={t('admin.identityNameLabel')}
                  value={line.name}
                  onChange={(e) => updateLine(idx, { name: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identityVariantLabel')}</span>
                <input
                  type="text"
                  aria-label={`${t('admin.identityVariantLabel')} #${idx + 1}`}
                  placeholder={t('admin.identityVariantLabel')}
                  value={line.variant}
                  onChange={(e) => updateLine(idx, { variant: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identitySizeValueLabel')}</span>
                <input
                  type="number"
                  step="any"
                  aria-label={`${t('admin.identitySizeValueLabel')} #${idx + 1}`}
                  placeholder={t('admin.identitySizeValueLabel')}
                  value={line.sizeValue}
                  onChange={(e) => updateLine(idx, { sizeValue: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identitySizeUnitLabel')}</span>
                <select
                  aria-label={`${t('admin.identitySizeUnitLabel')} #${idx + 1}`}
                  value={line.sizeUnit}
                  onChange={(e) =>
                    updateLine(idx, { sizeUnit: e.target.value as '' | 'g' | 'ml' | 'pcs' })
                  }
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                >
                  <option value="">—</option>
                  <option value="g">g</option>
                  <option value="ml">ml</option>
                  <option value="pcs">{t('admin.identitySizeUnitPcs')}</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identityPackCountLabel')}</span>
                <input
                  type="number"
                  min={1}
                  aria-label={`${t('admin.identityPackCountLabel')} #${idx + 1}`}
                  placeholder={t('admin.identityPackCountLabel')}
                  value={line.packCount}
                  onChange={(e) => updateLine(idx, { packCount: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identityPackLabel')}</span>
                <input
                  type="text"
                  aria-label={`${t('admin.identityPackLabel')} #${idx + 1}`}
                  placeholder={t('admin.identityPackLabel')}
                  value={line.packLabel}
                  onChange={(e) => updateLine(idx, { packLabel: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identityFormLabel')}</span>
                <input
                  type="text"
                  aria-label={`${t('admin.identityFormLabel')} #${idx + 1}`}
                  placeholder={t('admin.identityFormLabel')}
                  value={line.form}
                  onChange={(e) => updateLine(idx, { form: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.shelfPriceLabel')}</span>
                <input
                  type="number"
                  min={0}
                  aria-label={`${t('admin.shelfPriceLabel')} #${idx + 1}`}
                  placeholder={t('admin.shelfPriceLabel')}
                  value={line.shelfAmount}
                  onChange={(e) => updateLine(idx, { shelfAmount: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.memberPriceLabel')}</span>
                <input
                  type="number"
                  min={0}
                  aria-label={`${t('admin.memberPriceLabel')} #${idx + 1}`}
                  placeholder={t('admin.memberPriceLabel')}
                  value={line.memberAmount}
                  onChange={(e) => updateLine(idx, { memberAmount: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identitySizeLabel')}</span>
                <input
                  type="text"
                  aria-label={`${t('admin.identitySizeLabel')} #${idx + 1}`}
                  placeholder={t('admin.identitySizeLabel')}
                  value={line.sizeRaw}
                  onChange={(e) => updateLine(idx, { sizeRaw: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold"
                />
              </label>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={isPending}
          data-testid="submit-split-tile"
          onClick={onSubmit}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
        >
          {t('admin.actionSplit')}
        </button>

        {onCancel ? (
          <button
            type="button"
            disabled={isPending}
            onClick={onCancel}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
          >
            {t('admin.cancelSplitEditButton')}
          </button>
        ) : null}
      </div>
    </div>
  )
}
