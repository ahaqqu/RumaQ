import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { BrochureCropPreview } from '../../components/BrochureCropPreview'
import { ModalDialog } from '../../components/ModalDialog'
import type { AppLocale } from '../../i18n'
import {
  useRescuePublishTileMutation,
  useRescueSplitPublishTileMutation,
  type AdminHeldTileDto,
  type AdminRescuePublishBody,
  type AdminRescueSplitPublishBody,
} from '../../lib/admin-queries'
import { formatSizeLabel, formatUnitLabel } from '../../lib/truth-formatters'
import { formatCanonicalSizeDisplay } from './SuggestedSkuSplitCard'

export function humanizeReasonCode(code: string): string {
  return code.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
}

export function useHeldReasonCopy() {
  const { t } = useTranslation()
  return (reasonCode: string | null | undefined): { label: string; description: string } => {
    const clean = reasonCode?.trim()
    if (!clean) {
      return {
        label: t('admin.flagDetails.extraction_warning.label'),
        description: t('admin.flagDetails.extraction_warning.description'),
      }
    }
    const label = t(`admin.flagDetails.${clean}.label`, { defaultValue: '' })
    const description = t(`admin.flagDetails.${clean}.description`, { defaultValue: '' })
    return {
      label:
        label || `${t('admin.flagDetails.extraction_warning.label')}: ${humanizeReasonCode(clean)}`,
      description: description || t('admin.flagDetails.extraction_warning.description'),
    }
  }
}

function parseOptionalInt(raw: string): number | null | 'invalid' {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (!/^\d+$/.test(trimmed)) return 'invalid'
  const num = Number(trimmed)
  if (!Number.isSafeInteger(num) || num < 0 || num > 100_000_000) return 'invalid'
  return num
}

function parseOptionalPositiveFloat(raw: string): number | null | 'invalid' {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const num = Number(trimmed)
  if (!Number.isFinite(num) || num <= 0) return 'invalid'
  return num
}

function parseSizeUnit(raw: string): 'g' | 'ml' | 'pcs' | null {
  if (raw === 'g' || raw === 'ml' || raw === 'pcs') return raw
  return null
}

function formatRescueApiError(
  error: { status: number; message: string },
  t: ReturnType<typeof useTranslation>['t']
): string {
  if (error.status === 409) {
    return t('admin.heldModalError409')
  }
  if (error.status === 400) {
    return t('admin.heldModalError400', { message: error.message })
  }
  return error.message
}

function splitPromoLabels(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

interface RescueEditDraft {
  name: string
  brand: string
  sizeValue: string
  sizeUnit: '' | 'g' | 'ml' | 'pcs'
  sizeLabel: string
  packCount: string
  packLabel: string
  form: string
  variant: string
  categorySlug: string
  shelfPriceIdr: string
  shelfPerUnitBasis: string
  memberPriceIdr: string
  memberPerUnitBasis: string
  originalPriceIdr: string
  pwpMinSpendIdr: string
  memberRequired: boolean
  validFrom: string
  validUntilInclusive: string
  promoLabels: string
  paymentOrChannelCondition: string
  regionalNote: string
  useTopImageCandidate: boolean
}

function buildEditDraftFromTile(tile: AdminHeldTileDto): RescueEditDraft {
  const validFrom = tile.validFrom ?? tile.campaignValidFrom ?? ''
  const validUntilInclusive = tile.validUntilInclusive ?? tile.campaignValidUntilInclusive ?? ''
  const pendingImage = tile.topImageCandidate?.status === 'pending' ? tile.topImageCandidate : null
  const isSafeImageMatch =
    pendingImage?.brandMatchStatus === 'matched' ||
    pendingImage?.brandMatchStatus === 'unbranded_illustrative'
  return {
    name: tile.canonicalName ?? tile.rawName ?? '',
    brand: tile.canonicalBrand ?? '',
    sizeValue: tile.sizeValue !== null ? String(tile.sizeValue) : '',
    sizeUnit: parseSizeUnit(tile.sizeUnit ?? '') ?? '',
    sizeLabel: tile.canonicalSizeLabel ?? '',
    packCount: tile.packCount !== null && tile.packCount >= 1 ? String(tile.packCount) : '1',
    packLabel: tile.canonicalPackLabel ?? '',
    form: tile.form ?? '',
    variant: tile.canonicalVariant ?? '',
    categorySlug: tile.categorySuggestion?.suggestedSlug ?? '',
    shelfPriceIdr: tile.shelfPriceIdr !== null ? String(tile.shelfPriceIdr) : '',
    shelfPerUnitBasis: '',
    memberPriceIdr: tile.memberPriceIdr !== null ? String(tile.memberPriceIdr) : '',
    memberPerUnitBasis: '',
    originalPriceIdr: tile.originalPriceIdr !== null ? String(tile.originalPriceIdr) : '',
    pwpMinSpendIdr: tile.pwpMinSpendIdr !== null ? String(tile.pwpMinSpendIdr) : '',
    memberRequired: tile.memberRequired,
    validFrom,
    validUntilInclusive,
    promoLabels: tile.promoLabels.join(', '),
    paymentOrChannelCondition: tile.paymentOrChannelCondition ?? '',
    regionalNote: tile.regionalNote ?? '',
    useTopImageCandidate: Boolean(isSafeImageMatch),
  }
}

export interface RescueEditModalProps {
  tile: AdminHeldTileDto | null
  onClose: () => void
  onSuccess: (message: string) => void
}

/**
 * Accessible modal for fixing and directly publishing a held source tile on a complete revision.
 */
export function RescueEditModal({ tile, onClose, onSuccess }: RescueEditModalProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const getReasonCopy = useHeldReasonCopy()
  const mutation = useRescuePublishTileMutation()

  const [mirroredTileId, setMirroredTileId] = useState<string | null>(null)
  const [draft, setDraft] = useState<RescueEditDraft | null>(null)
  const [validationError, setValidationError] = useState<string | null>(null)

  const currentId = tile?.sourceTileId ?? null
  if (currentId !== mirroredTileId) {
    setMirroredTileId(currentId)
    setDraft(tile ? buildEditDraftFromTile(tile) : null)
    setValidationError(null)
  }

  const handleClose = () => {
    mutation.reset()
    setValidationError(null)
    onClose()
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!tile || !draft) return
    setValidationError(null)

    const name = draft.name.trim()
    const shelfVal = parseOptionalInt(draft.shelfPriceIdr)
    const memberVal = parseOptionalInt(draft.memberPriceIdr)
    const origVal = parseOptionalInt(draft.originalPriceIdr)
    const pwpVal = parseOptionalInt(draft.pwpMinSpendIdr)
    const sizeVal = parseOptionalPositiveFloat(draft.sizeValue)
    const packVal = parseOptionalInt(draft.packCount)

    if (
      shelfVal === 'invalid' ||
      memberVal === 'invalid' ||
      origVal === 'invalid' ||
      pwpVal === 'invalid' ||
      sizeVal === 'invalid' ||
      packVal === 'invalid' ||
      (packVal !== null && packVal < 1)
    ) {
      setValidationError(t('admin.heldModalValidationNumber'))
      return
    }

    const prices: AdminRescuePublishBody['prices'] = []
    if (shelfVal !== null) {
      const shelfPerUnit = draft.shelfPerUnitBasis.trim()
      prices.push({
        basis: 'shelf',
        amountIdr: shelfVal,
        ...(shelfPerUnit ? { perUnitBasis: shelfPerUnit } : {}),
      })
    }
    if (memberVal !== null) {
      const memberPerUnit = draft.memberPerUnitBasis.trim()
      prices.push({
        basis: 'member',
        amountIdr: memberVal,
        ...(memberPerUnit ? { perUnitBasis: memberPerUnit } : {}),
      })
    }

    if (!name || prices.length === 0) {
      setValidationError(t('admin.heldModalValidationNamePrice'))
      return
    }

    const validFrom = draft.validFrom.trim()
    const validUntilInclusive = draft.validUntilInclusive.trim()
    if (!validFrom || !validUntilInclusive) {
      setValidationError(t('admin.heldModalValidationDates'))
      return
    }

    const sizeUnit = parseSizeUnit(draft.sizeUnit)
    const packCount = packVal ?? 1
    const derivedSizeLabel =
      draft.sizeLabel.trim() || formatCanonicalSizeDisplay(sizeVal, sizeUnit, packCount) || null

    const body: AdminRescuePublishBody = {
      product: {
        name,
        brand: draft.brand.trim() || null,
        sizeValue: sizeVal,
        sizeUnit,
        sizeLabel: derivedSizeLabel,
        packCount,
        packLabel: draft.packLabel.trim() || null,
        form: draft.form.trim() || null,
        variant: draft.variant.trim() || null,
        categorySlug: draft.categorySlug.trim() || null,
      },
      prices,
      validFrom,
      validUntilInclusive,
      memberRequired: draft.memberRequired,
      originalPrice:
        origVal !== null ? { amountIdr: origVal, referenceBasis: 'printed_original' } : null,
      pwpMinSpendIdr: pwpVal,
      promoLabels: splitPromoLabels(draft.promoLabels),
      paymentOrChannelCondition: draft.paymentOrChannelCondition.trim() || null,
      regionalNote: draft.regionalNote.trim() || null,
      ...(tile.topImageCandidate?.status === 'pending' && draft.useTopImageCandidate
        ? { selectedImageCandidateId: tile.topImageCandidate.id }
        : {}),
    }

    try {
      await mutation.mutateAsync({ sourceTileId: tile.sourceTileId, body })
      mutation.reset()
      onSuccess(t('admin.heldRescueSuccess'))
      onClose()
    } catch {
      // Error surfaced via mutation.error inside modal
    }
  }

  const reasonCopy = tile ? getReasonCopy(tile.reasonCode) : null
  const pendingImageCandidate =
    tile?.topImageCandidate?.status === 'pending' ? tile.topImageCandidate : null

  return (
    <ModalDialog
      open={tile !== null}
      onClose={handleClose}
      title={t('admin.heldModalEditTitle')}
      description={
        tile
          ? `${t('admin.heldTileBadge', { page: tile.pageNo, tile: tile.tileNo })} — ${t('admin.heldModalEditDesc')}`
          : undefined
      }
      closeDisabled={mutation.isPending}
      className="max-w-4xl"
    >
      {tile && draft ? (
        <form
          data-testid="rescue-edit-form"
          onSubmit={(e) => void handleSubmit(e)}
          className="grid grid-cols-1 gap-5 text-xs md:grid-cols-12"
        >
          {/* Left: zoomed brochure crop */}
          <div className="space-y-3 md:col-span-5">
            <p className="text-[11px] font-extrabold uppercase tracking-wide text-ink-3">
              {t('admin.heldModalCropLabel')}
            </p>
            <div className="rounded-xl border border-line bg-surface-2/60 p-2.5">
              <BrochureCropPreview
                imageUrl={tile.pagePublicUrl}
                bbox={tile.evidenceBbox}
                alt={tile.canonicalName ?? tile.rawName ?? `Tile #${tile.tileNo}`}
                className="max-h-72"
                testId="rescue-edit-crop-preview"
              />
              {!tile.pagePublicUrl || !tile.evidenceBbox ? (
                <p className="py-6 text-center text-xs font-semibold text-ink-3">
                  {t('common.imageUnavailable')}
                </p>
              ) : null}
            </div>

            {reasonCopy ? (
              <div className="rounded-xl border border-warn-ink/25 bg-warn-soft/60 p-3">
                <p className="font-bold text-warn-ink">{reasonCopy.label}</p>
                <p className="mt-0.5 text-[11px] text-ink-2">{reasonCopy.description}</p>
              </div>
            ) : null}

            {tile.rawName ? (
              <div className="rounded-xl border border-line bg-surface-2/50 p-3">
                <p className="text-[11px] font-bold text-ink-3">{t('admin.mapInspectorRawName')}</p>
                <p className="mt-0.5 font-mono text-xs font-semibold text-ink">{tile.rawName}</p>
              </div>
            ) : null}

            {pendingImageCandidate ? (
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-surface p-3">
                <input
                  type="checkbox"
                  data-testid="rescue-edit-use-image"
                  checked={draft.useTopImageCandidate}
                  onChange={(e) => setDraft({ ...draft, useTopImageCandidate: e.target.checked })}
                  className="mt-0.5 h-4 w-4 accent-berry"
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <span className="block font-bold text-ink">
                    {t('admin.heldModalUseImageCandidate', {
                      source: pendingImageCandidate.source,
                    })}
                  </span>
                  {pendingImageCandidate.brandMatchStatus === 'mismatch' ? (
                    <span
                      data-testid="rescue-edit-image-brand-warning"
                      className="inline-block rounded-md bg-danger-soft px-2 py-0.5 text-[10px] font-bold text-danger"
                    >
                      {t('admin.brandMatchMismatch')}
                    </span>
                  ) : pendingImageCandidate.brandMatchStatus === 'unverified' ? (
                    <span
                      data-testid="rescue-edit-image-brand-warning"
                      className="inline-block rounded-md bg-warn-soft px-2 py-0.5 text-[10px] font-bold text-warn-ink"
                    >
                      {t('admin.brandMatchUnverified')}
                    </span>
                  ) : pendingImageCandidate.brandMatchStatus === 'matched' ? (
                    <span className="inline-block rounded-md bg-emerald-soft px-2 py-0.5 text-[10px] font-bold text-emerald-ink">
                      {t('admin.brandMatchMatched')}
                    </span>
                  ) : pendingImageCandidate.brandMatchStatus === 'unbranded_illustrative' ? (
                    <span className="inline-block rounded-md bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-ink-2">
                      {t('admin.brandMatchUnbranded')}
                    </span>
                  ) : null}
                  {pendingImageCandidate.url ? (
                    <img
                      src={pendingImageCandidate.url}
                      alt={pendingImageCandidate.source}
                      className="h-16 w-16 rounded-lg border border-line bg-surface-2 object-contain"
                    />
                  ) : null}
                </div>
              </label>
            ) : null}
          </div>

          {/* Right: editable product + offer fields */}
          <div className="space-y-3 md:col-span-7">
            {validationError ? (
              <p
                role="alert"
                data-testid="rescue-edit-validation-error"
                className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 font-bold text-danger"
              >
                {validationError}
              </p>
            ) : null}

            {mutation.isError ? (
              <p
                role="alert"
                data-testid="rescue-edit-error"
                className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 font-bold text-danger"
              >
                {formatRescueApiError(mutation.error, t)}
              </p>
            ) : null}

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="block space-y-1 sm:col-span-2">
                <span className="font-bold text-ink-2">{t('admin.identityNameLabel')} *</span>
                <input
                  type="text"
                  data-testid="rescue-edit-name"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identityBrandLabel')}</span>
                <input
                  type="text"
                  value={draft.brand}
                  onChange={(e) => setDraft({ ...draft, brand: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identityVariantLabel')}</span>
                <input
                  type="text"
                  value={draft.variant}
                  onChange={(e) => setDraft({ ...draft, variant: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identitySizeValueLabel')}</span>
                <input
                  type="number"
                  step="any"
                  min={0}
                  value={draft.sizeValue}
                  onChange={(e) => setDraft({ ...draft, sizeValue: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identitySizeUnitLabel')}</span>
                <select
                  value={draft.sizeUnit}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      sizeUnit: e.target.value as '' | 'g' | 'ml' | 'pcs',
                    })
                  }
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                >
                  <option value="">—</option>
                  <option value="g">g</option>
                  <option value="ml">ml</option>
                  <option value="pcs">{t('admin.identitySizeUnitPcs')}</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identitySizeLabel')}</span>
                <input
                  type="text"
                  value={formatSizeLabel(draft.sizeLabel, locale)}
                  onChange={(e) => setDraft({ ...draft, sizeLabel: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identityPackCountLabel')}</span>
                <input
                  type="number"
                  min={1}
                  value={draft.packCount}
                  onChange={(e) => setDraft({ ...draft, packCount: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identityPackLabel')}</span>
                <input
                  type="text"
                  value={formatUnitLabel(draft.packLabel, locale) ?? ''}
                  onChange={(e) => setDraft({ ...draft, packLabel: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.identityFormLabel')}</span>
                <input
                  type="text"
                  value={draft.form}
                  onChange={(e) => setDraft({ ...draft, form: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                />
              </label>

              <label className="block space-y-1 sm:col-span-2">
                <span className="font-bold text-ink-2">{t('admin.heldModalCategoryLabel')}</span>
                <input
                  type="text"
                  value={draft.categorySlug}
                  onChange={(e) => setDraft({ ...draft, categorySlug: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 font-mono text-xs text-ink"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 gap-2.5 border-t border-line pt-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.shelfPriceLabel')}</span>
                <input
                  type="number"
                  min={0}
                  data-testid="rescue-edit-shelf-price"
                  value={draft.shelfPriceIdr}
                  onChange={(e) => setDraft({ ...draft, shelfPriceIdr: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.memberPriceLabel')}</span>
                <input
                  type="number"
                  min={0}
                  data-testid="rescue-edit-member-price"
                  value={draft.memberPriceIdr}
                  onChange={(e) => setDraft({ ...draft, memberPriceIdr: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">
                  {t('admin.heldModalShelfPerUnitLabel')}
                </span>
                <input
                  type="text"
                  maxLength={40}
                  placeholder="/100g"
                  data-testid="rescue-edit-shelf-per-unit"
                  value={draft.shelfPerUnitBasis}
                  onChange={(e) => setDraft({ ...draft, shelfPerUnitBasis: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 font-mono text-xs text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">
                  {t('admin.heldModalMemberPerUnitLabel')}
                </span>
                <input
                  type="text"
                  maxLength={40}
                  placeholder="/100g"
                  data-testid="rescue-edit-member-per-unit"
                  value={draft.memberPerUnitBasis}
                  onChange={(e) => setDraft({ ...draft, memberPerUnitBasis: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 font-mono text-xs text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.validFromLabel')} *</span>
                <input
                  type="text"
                  placeholder="YYYY-MM-DD"
                  data-testid="rescue-edit-valid-from"
                  value={draft.validFrom}
                  onChange={(e) => setDraft({ ...draft, validFrom: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 font-mono text-xs text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.validUntilLabel')} *</span>
                <input
                  type="text"
                  placeholder="YYYY-MM-DD"
                  data-testid="rescue-edit-valid-until"
                  value={draft.validUntilInclusive}
                  onChange={(e) => setDraft({ ...draft, validUntilInclusive: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 font-mono text-xs text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.originalPriceLabel')}</span>
                <input
                  type="number"
                  min={0}
                  value={draft.originalPriceIdr}
                  onChange={(e) => setDraft({ ...draft, originalPriceIdr: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.liveOffersEditPwpLabel')}</span>
                <input
                  type="number"
                  min={0}
                  value={draft.pwpMinSpendIdr}
                  onChange={(e) => setDraft({ ...draft, pwpMinSpendIdr: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                />
              </label>
            </div>

            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 font-bold text-ink">
              <input
                type="checkbox"
                checked={draft.memberRequired}
                onChange={(e) => setDraft({ ...draft, memberRequired: e.target.checked })}
                className="h-4 w-4 accent-berry"
              />
              <span>{t('admin.memberRequiredLabel')}</span>
            </label>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="block space-y-1 sm:col-span-2">
                <span className="font-bold text-ink-2">{t('admin.promoLabelsLabel')}</span>
                <input
                  type="text"
                  value={draft.promoLabels}
                  onChange={(e) => setDraft({ ...draft, promoLabels: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.paymentConditionLabel')}</span>
                <input
                  type="text"
                  maxLength={240}
                  value={draft.paymentOrChannelCondition}
                  onChange={(e) =>
                    setDraft({ ...draft, paymentOrChannelCondition: e.target.value })
                  }
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-bold text-ink-2">{t('admin.regionalNoteLabel')}</span>
                <input
                  type="text"
                  maxLength={240}
                  value={draft.regionalNote}
                  onChange={(e) => setDraft({ ...draft, regionalNote: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                />
              </label>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={mutation.isPending}
                onClick={handleClose}
                className="min-h-[44px] rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                data-testid="rescue-edit-submit"
                disabled={mutation.isPending}
                className="min-h-[44px] rounded-xl bg-berry px-5 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
              >
                {t('admin.heldModalSubmitPublish')}
              </button>
            </div>
          </div>
        </form>
      ) : null}
    </ModalDialog>
  )
}

interface RescueSplitLineDraft {
  name: string
  brand: string
  variant: string
  sizeValue: string
  sizeUnit: '' | 'g' | 'ml' | 'pcs'
  sizeLabel: string
  packCount: string
  packLabel: string
  form: string
  categorySlug: string
  shelfPriceIdr: string
  memberPriceIdr: string
  validFrom: string
  validUntilInclusive: string
  memberRequired: boolean
}

function makeBaseSplitLineDraft(tile: AdminHeldTileDto): RescueSplitLineDraft {
  return {
    name: tile.canonicalName ?? tile.rawName ?? '',
    brand: tile.canonicalBrand ?? '',
    variant: tile.canonicalVariant ?? '',
    sizeValue: tile.sizeValue !== null ? String(tile.sizeValue) : '',
    sizeUnit: parseSizeUnit(tile.sizeUnit ?? '') ?? '',
    sizeLabel: tile.canonicalSizeLabel ?? '',
    packCount: tile.packCount !== null && tile.packCount >= 1 ? String(tile.packCount) : '1',
    packLabel: tile.canonicalPackLabel ?? '',
    form: tile.form ?? '',
    categorySlug: tile.categorySuggestion?.suggestedSlug ?? '',
    shelfPriceIdr: tile.shelfPriceIdr !== null ? String(tile.shelfPriceIdr) : '',
    memberPriceIdr: tile.memberPriceIdr !== null ? String(tile.memberPriceIdr) : '',
    validFrom: tile.validFrom ?? tile.campaignValidFrom ?? '',
    validUntilInclusive: tile.validUntilInclusive ?? tile.campaignValidUntilInclusive ?? '',
    memberRequired: tile.memberRequired,
  }
}

function buildInitialSplitDrafts(tile: AdminHeldTileDto): RescueSplitLineDraft[] {
  const defaultValidFrom = tile.validFrom ?? tile.campaignValidFrom ?? ''
  const defaultValidUntil = tile.validUntilInclusive ?? tile.campaignValidUntilInclusive ?? ''
  const categorySlug = tile.categorySuggestion?.suggestedSlug ?? ''

  if (tile.suggestedSplitSkus.length >= 2) {
    return tile.suggestedSplitSkus.slice(0, 20).map((sku) => ({
      name: sku.name,
      brand: sku.brand ?? '',
      variant: sku.variant ?? '',
      sizeValue: sku.sizeValue !== null ? String(sku.sizeValue) : '',
      sizeUnit: sku.sizeUnit ?? '',
      sizeLabel: formatCanonicalSizeDisplay(sku.sizeValue, sku.sizeUnit, sku.packCount) ?? '',
      packCount: String(sku.packCount >= 1 ? sku.packCount : 1),
      packLabel: sku.packLabel ?? '',
      form: sku.form ?? '',
      categorySlug,
      shelfPriceIdr: sku.shelfPriceIdr !== null ? String(sku.shelfPriceIdr) : '',
      memberPriceIdr: sku.memberPriceIdr !== null ? String(sku.memberPriceIdr) : '',
      validFrom: defaultValidFrom,
      validUntilInclusive: defaultValidUntil,
      memberRequired: tile.memberRequired,
    }))
  }

  return [makeBaseSplitLineDraft(tile), makeBaseSplitLineDraft(tile)]
}

export interface RescueSplitModalProps {
  tile: AdminHeldTileDto | null
  onClose: () => void
  onSuccess: (message: string) => void
}

/**
 * Accessible modal for splitting a held multi-variant tile into 2..20 child offers and publishing them atomically.
 */
export function RescueSplitModal({ tile, onClose, onSuccess }: RescueSplitModalProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const getReasonCopy = useHeldReasonCopy()
  const mutation = useRescueSplitPublishTileMutation()

  const [mirroredTileId, setMirroredTileId] = useState<string | null>(null)
  const [lines, setLines] = useState<RescueSplitLineDraft[]>([])
  const [validationError, setValidationError] = useState<string | null>(null)

  const currentId = tile?.sourceTileId ?? null
  if (currentId !== mirroredTileId) {
    setMirroredTileId(currentId)
    setLines(tile ? buildInitialSplitDrafts(tile) : [])
    setValidationError(null)
  }

  const handleClose = () => {
    mutation.reset()
    setValidationError(null)
    onClose()
  }

  const updateLine = (idx: number, patch: Partial<RescueSplitLineDraft>) => {
    setLines((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)))
  }

  const handleAddLine = () => {
    if (!tile || lines.length >= 20) return
    setLines((prev) => [...prev, makeBaseSplitLineDraft(tile)])
  }

  const handleRemoveLine = (idx: number) => {
    if (lines.length <= 2) return
    setLines((prev) => prev.filter((_, i) => i !== idx))
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!tile) return
    setValidationError(null)

    if (lines.length < 2 || lines.length > 20) {
      setValidationError(t('admin.heldModalValidationSplitRange'))
      return
    }

    const payloadLines: AdminRescueSplitPublishBody['lines'] = []
    for (let i = 0; i < lines.length; i += 1) {
      const row = lines[i]
      const name = row.name.trim()
      const shelfVal = parseOptionalInt(row.shelfPriceIdr)
      const memberVal = parseOptionalInt(row.memberPriceIdr)
      const sizeVal = parseOptionalPositiveFloat(row.sizeValue)
      const packVal = parseOptionalInt(row.packCount)
      if (
        shelfVal === 'invalid' ||
        memberVal === 'invalid' ||
        sizeVal === 'invalid' ||
        packVal === 'invalid' ||
        (packVal !== null && packVal < 1)
      ) {
        setValidationError(t('admin.heldModalValidationNumber'))
        return
      }
      const prices: AdminRescueSplitPublishBody['lines'][number]['prices'] = []
      if (shelfVal !== null) prices.push({ basis: 'shelf', amountIdr: shelfVal })
      if (memberVal !== null) prices.push({ basis: 'member', amountIdr: memberVal })
      const validFrom = row.validFrom.trim()
      const validUntilInclusive = row.validUntilInclusive.trim()
      if (!name || prices.length === 0 || !validFrom || !validUntilInclusive) {
        setValidationError(t('admin.heldModalValidationSplitLine', { index: i + 1 }))
        return
      }
      const sizeUnit = parseSizeUnit(row.sizeUnit)
      const packCount = packVal ?? 1
      payloadLines.push({
        name,
        brand: row.brand.trim() || null,
        variant: row.variant.trim() || null,
        sizeValue: sizeVal,
        sizeUnit,
        sizeLabel:
          row.sizeLabel.trim() || formatCanonicalSizeDisplay(sizeVal, sizeUnit, packCount) || null,
        packCount,
        packLabel: row.packLabel.trim() || null,
        form: row.form.trim() || null,
        categorySlug: row.categorySlug.trim() || null,
        prices,
        validFrom,
        validUntilInclusive,
        memberRequired: row.memberRequired,
      })
    }

    try {
      const res = await mutation.mutateAsync({
        sourceTileId: tile.sourceTileId,
        body: { lines: payloadLines },
      })
      mutation.reset()
      onSuccess(t('admin.heldSplitSuccess', { count: res.published.length }))
      onClose()
    } catch {
      // Error surfaced inside modal
    }
  }

  const reasonCopy = tile ? getReasonCopy(tile.reasonCode) : null

  return (
    <ModalDialog
      open={tile !== null}
      onClose={handleClose}
      title={t('admin.heldModalSplitTitle')}
      description={
        tile
          ? `${t('admin.heldTileBadge', { page: tile.pageNo, tile: tile.tileNo })} — ${t('admin.heldModalSplitDesc')}`
          : undefined
      }
      closeDisabled={mutation.isPending}
      className="max-w-5xl"
    >
      {tile ? (
        <form
          data-testid="rescue-split-form"
          onSubmit={(e) => void handleSubmit(e)}
          className="grid grid-cols-1 gap-5 text-xs lg:grid-cols-12"
        >
          <div className="space-y-3 lg:col-span-4">
            <p className="text-[11px] font-extrabold uppercase tracking-wide text-ink-3">
              {t('admin.heldModalCropLabel')}
            </p>
            <div className="rounded-xl border border-line bg-surface-2/60 p-2.5">
              <BrochureCropPreview
                imageUrl={tile.pagePublicUrl}
                bbox={tile.evidenceBbox}
                alt={tile.canonicalName ?? tile.rawName ?? `Tile #${tile.tileNo}`}
                className="max-h-72"
                testId="rescue-split-crop-preview"
              />
              {!tile.pagePublicUrl || !tile.evidenceBbox ? (
                <p className="py-6 text-center text-xs font-semibold text-ink-3">
                  {t('common.imageUnavailable')}
                </p>
              ) : null}
            </div>
            {reasonCopy ? (
              <div className="rounded-xl border border-warn-ink/25 bg-warn-soft/60 p-3">
                <p className="font-bold text-warn-ink">{reasonCopy.label}</p>
                <p className="mt-0.5 text-[11px] text-ink-2">{reasonCopy.description}</p>
              </div>
            ) : null}
          </div>

          <div className="space-y-3 lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-ink-2">
                {lines.length >= 20
                  ? t('admin.heldModalMaxSplitHint')
                  : t('admin.heldModalMinSplitHint')}
              </p>
              <button
                type="button"
                data-testid="rescue-split-add-line"
                disabled={lines.length >= 20 || mutation.isPending}
                onClick={handleAddLine}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{t('admin.addSplitLine')}</span>
              </button>
            </div>

            {validationError ? (
              <p
                role="alert"
                data-testid="rescue-split-validation-error"
                className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 font-bold text-danger"
              >
                {validationError}
              </p>
            ) : null}

            {mutation.isError ? (
              <p
                role="alert"
                data-testid="rescue-split-error"
                className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 font-bold text-danger"
              >
                {formatRescueApiError(mutation.error, t)}
              </p>
            ) : null}

            <div className="max-h-[55dvh] space-y-3 overflow-y-auto pr-1">
              {lines.map((row, idx) => (
                <div
                  key={idx}
                  data-testid={`rescue-split-line-${idx}`}
                  className="space-y-2 rounded-xl border border-line bg-surface-2/40 p-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold text-ink">#{idx + 1}</span>
                    {lines.length > 2 ? (
                      <button
                        type="button"
                        data-testid={`rescue-split-remove-${idx}`}
                        onClick={() => handleRemoveLine(idx)}
                        aria-label={`${t('admin.removeSplitLine')} #${idx + 1}`}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-danger hover:bg-danger-soft"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <label className="block space-y-1 sm:col-span-2">
                      <span className="font-bold text-ink-2">{t('admin.identityNameLabel')} *</span>
                      <input
                        type="text"
                        aria-label={`${t('admin.identityNameLabel')} #${idx + 1}`}
                        value={row.name}
                        onChange={(e) => updateLine(idx, { name: e.target.value })}
                        className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-bold text-ink-2">
                        {t('admin.identityVariantLabel')}
                      </span>
                      <input
                        type="text"
                        aria-label={`${t('admin.identityVariantLabel')} #${idx + 1}`}
                        value={row.variant}
                        onChange={(e) => updateLine(idx, { variant: e.target.value })}
                        className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="font-bold text-ink-2">{t('admin.identityBrandLabel')}</span>
                      <input
                        type="text"
                        aria-label={`${t('admin.identityBrandLabel')} #${idx + 1}`}
                        value={row.brand}
                        onChange={(e) => updateLine(idx, { brand: e.target.value })}
                        className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-bold text-ink-2">
                        {t('admin.identitySizeValueLabel')}
                      </span>
                      <input
                        type="number"
                        step="any"
                        min={0}
                        aria-label={`${t('admin.identitySizeValueLabel')} #${idx + 1}`}
                        value={row.sizeValue}
                        onChange={(e) => updateLine(idx, { sizeValue: e.target.value })}
                        className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-bold text-ink-2">
                        {t('admin.identitySizeUnitLabel')}
                      </span>
                      <select
                        aria-label={`${t('admin.identitySizeUnitLabel')} #${idx + 1}`}
                        value={row.sizeUnit}
                        onChange={(e) =>
                          updateLine(idx, {
                            sizeUnit: e.target.value as '' | 'g' | 'ml' | 'pcs',
                          })
                        }
                        className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                      >
                        <option value="">—</option>
                        <option value="g">g</option>
                        <option value="ml">ml</option>
                        <option value="pcs">{t('admin.identitySizeUnitPcs')}</option>
                      </select>
                    </label>

                    <label className="block space-y-1">
                      <span className="font-bold text-ink-2">{t('admin.shelfPriceLabel')}</span>
                      <input
                        type="number"
                        min={0}
                        aria-label={`${t('admin.shelfPriceLabel')} #${idx + 1}`}
                        value={row.shelfPriceIdr}
                        onChange={(e) => updateLine(idx, { shelfPriceIdr: e.target.value })}
                        className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-bold text-ink-2">{t('admin.memberPriceLabel')}</span>
                      <input
                        type="number"
                        min={0}
                        aria-label={`${t('admin.memberPriceLabel')} #${idx + 1}`}
                        value={row.memberPriceIdr}
                        onChange={(e) => updateLine(idx, { memberPriceIdr: e.target.value })}
                        className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-bold text-ink-2">{t('admin.identityPackLabel')}</span>
                      <input
                        type="text"
                        aria-label={`${t('admin.identityPackLabel')} #${idx + 1}`}
                        value={formatUnitLabel(row.packLabel, locale) ?? ''}
                        onChange={(e) => updateLine(idx, { packLabel: e.target.value })}
                        className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm text-ink"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="font-bold text-ink-2">{t('admin.validFromLabel')} *</span>
                      <input
                        type="text"
                        placeholder="YYYY-MM-DD"
                        aria-label={`${t('admin.validFromLabel')} #${idx + 1}`}
                        value={row.validFrom}
                        onChange={(e) => updateLine(idx, { validFrom: e.target.value })}
                        className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 font-mono text-xs text-ink"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="font-bold text-ink-2">{t('admin.validUntilLabel')} *</span>
                      <input
                        type="text"
                        placeholder="YYYY-MM-DD"
                        aria-label={`${t('admin.validUntilLabel')} #${idx + 1}`}
                        value={row.validUntilInclusive}
                        onChange={(e) => updateLine(idx, { validUntilInclusive: e.target.value })}
                        className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 font-mono text-xs text-ink"
                      />
                    </label>
                    <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 self-end font-bold text-ink">
                      <input
                        type="checkbox"
                        checked={row.memberRequired}
                        onChange={(e) => updateLine(idx, { memberRequired: e.target.checked })}
                        className="h-4 w-4 accent-berry"
                      />
                      <span>{t('admin.memberRequiredLabel')}</span>
                    </label>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                disabled={mutation.isPending}
                onClick={handleClose}
                className="min-h-[44px] rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                data-testid="rescue-split-submit"
                disabled={mutation.isPending}
                className="min-h-[44px] rounded-xl bg-berry px-5 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
              >
                {t('admin.heldModalSubmitSplit', { count: lines.length })}
              </button>
            </div>
          </div>
        </form>
      ) : null}
    </ModalDialog>
  )
}
