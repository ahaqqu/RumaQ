import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import { cn } from '../../lib/cn'
import { formatUnitLabel } from '../../lib/truth-formatters'
import {
  MAX_PANTRY_NAME_LENGTH,
  MAX_PANTRY_NOTE_LENGTH,
  MAX_PANTRY_QUANTITY,
  MAX_PANTRY_UNIT_LENGTH,
  MIN_ACTIVE_PANTRY_QUANTITY,
  PANTRY_STORAGE_LOCATIONS,
  PANTRY_UNIT_PRESETS,
  type PantryItemDto,
  type PantryProductSummaryDto,
  type PantryStorageLocation,
} from '../../lib/pantry-queries'
import { CATEGORY_GROUPS } from '../catalog/category-groups'
import { PantryCatalogPicker } from './PantryCatalogPicker'
import {
  buildProductDisplayName,
  formatCategorySlugLabel,
  inferUnitFromProduct,
} from './pantry-utils'

export interface PantryItemFormValues {
  name: string
  productId: string | null
  quantity?: number
  unitLabel: string | null
  storageLocation: PantryStorageLocation
  categorySlug: string | null
  expiresOn: string | null
  note: string | null
}

export interface PantryItemModalProps {
  open: boolean
  item: PantryItemDto | null
  formKey: number
  isSubmitting: boolean
  submitError: string | null
  onClose: () => void
  onSubmit: (values: PantryItemFormValues) => Promise<void>
}

interface PantryItemFormProps {
  item: PantryItemDto | null
  isSubmitting: boolean
  submitError: string | null
  onClose: () => void
  onSubmit: (values: PantryItemFormValues) => Promise<void>
}

function PantryItemForm({
  item,
  isSubmitting,
  submitError,
  onClose,
  onSubmit,
}: PantryItemFormProps) {
  const { i18n, t } = useTranslation()
  const locale = i18n.language === 'en' ? 'en' : 'id'
  const nameId = useId()
  const quantityId = useId()
  const unitId = useId()
  const categoryId = useId()
  const expiresId = useId()
  const noteId = useId()

  const isEdit = item !== null
  const isConsumed = item?.status === 'consumed'
  const [name, setName] = useState(item?.name ?? '')
  const [selectedProduct, setSelectedProduct] = useState<PantryProductSummaryDto | null>(
    item?.product ?? null
  )
  const [quantityText, setQuantityText] = useState(item ? String(item.quantity) : '1')
  const [unitLabel, setUnitLabel] = useState(item?.unitLabel ?? '')
  const [storageLocation, setStorageLocation] = useState<PantryStorageLocation>(
    item?.storageLocation ?? 'pantry'
  )
  const [categorySlug, setCategorySlug] = useState(item?.categorySlug ?? '')
  const [expiresOn, setExpiresOn] = useState(item?.expiresOn ?? '')
  const [note, setNote] = useState(item?.note ?? '')
  const [localError, setLocalError] = useState<string | null>(null)

  const handleSelectCatalogProduct = (product: PantryProductSummaryDto) => {
    setSelectedProduct(product)
    setName(buildProductDisplayName(product).slice(0, MAX_PANTRY_NAME_LENGTH))
    const inferredUnit = inferUnitFromProduct(product)
    if (inferredUnit) {
      setUnitLabel(inferredUnit)
    }
    if (product.categorySlug) {
      setCategorySlug(product.categorySlug)
    }
    setLocalError(null)
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSubmitting) {
      return
    }
    const trimmedName = name.trim()
    if (!trimmedName) {
      setLocalError(t('pantry.modal.nameRequired'))
      return
    }
    let normalizedQuantity: number | undefined
    if (!isConsumed) {
      const parsedQuantity = Number(quantityText.trim().replace(',', '.'))
      if (
        !Number.isFinite(parsedQuantity) ||
        parsedQuantity < MIN_ACTIVE_PANTRY_QUANTITY ||
        parsedQuantity > MAX_PANTRY_QUANTITY
      ) {
        setLocalError(t('pantry.modal.quantityInvalid'))
        return
      }
      normalizedQuantity = Math.round(parsedQuantity * 1000) / 1000
    }
    setLocalError(null)

    const trimmedUnit = unitLabel.trim()
    const trimmedNote = note.trim()
    const payload: PantryItemFormValues = {
      name: trimmedName.slice(0, MAX_PANTRY_NAME_LENGTH),
      productId: selectedProduct?.id ?? null,
      unitLabel: trimmedUnit ? trimmedUnit.slice(0, MAX_PANTRY_UNIT_LENGTH) : null,
      storageLocation,
      categorySlug: categorySlug || null,
      expiresOn: expiresOn.trim() || null,
      note: trimmedNote ? trimmedNote.slice(0, MAX_PANTRY_NOTE_LENGTH) : null,
    }
    if (normalizedQuantity !== undefined) {
      payload.quantity = normalizedQuantity
    }
    await onSubmit(payload)
  }

  const displayedError = localError ?? submitError

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4" noValidate>
      {displayedError ? (
        <div
          role="alert"
          className="rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm font-semibold text-danger"
        >
          {displayedError}
        </div>
      ) : null}

      <PantryCatalogPicker
        selectedProduct={selectedProduct}
        onSelect={handleSelectCatalogProduct}
        onClear={() => setSelectedProduct(null)}
        disabled={isSubmitting}
      />

      <div className="space-y-1.5">
        <label htmlFor={nameId} className="block text-sm font-semibold text-ink">
          {t('pantry.modal.nameLabel')} <span className="text-danger">*</span>
        </label>
        <input
          id={nameId}
          type="text"
          required
          maxLength={MAX_PANTRY_NAME_LENGTH}
          disabled={isSubmitting}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t('pantry.modal.namePlaceholder')}
          className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium text-ink placeholder:text-ink-3 disabled:opacity-60 sm:text-sm"
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={quantityId} className="block text-sm font-semibold text-ink">
            {t('pantry.modal.quantityLabel')}
          </label>
          <input
            id={quantityId}
            type="number"
            inputMode="decimal"
            step="any"
            min={isConsumed ? '0' : String(MIN_ACTIVE_PANTRY_QUANTITY)}
            max={String(MAX_PANTRY_QUANTITY)}
            disabled={isSubmitting || isConsumed}
            value={quantityText}
            onChange={(event) => setQuantityText(event.target.value)}
            className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-semibold tabular-nums text-ink disabled:opacity-60 sm:text-sm"
          />
          {isConsumed ? (
            <p className="text-xs font-medium text-ink-2">
              {t('pantry.modal.consumedQuantityHint')}
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <label htmlFor={unitId} className="block text-sm font-semibold text-ink">
            {t('pantry.modal.unitLabel')}
          </label>
          <input
            id={unitId}
            type="text"
            maxLength={MAX_PANTRY_UNIT_LENGTH}
            disabled={isSubmitting}
            value={formatUnitLabel(unitLabel, locale) ?? ''}
            onChange={(event) => setUnitLabel(event.target.value)}
            placeholder={t('pantry.modal.unitPlaceholder')}
            className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium text-ink placeholder:text-ink-3 disabled:opacity-60 sm:text-sm"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <span className="block text-xs font-semibold text-ink-2">
          {t('pantry.modal.unitQuickLabel')}
        </span>
        <div className="flex flex-wrap gap-1.5">
          {PANTRY_UNIT_PRESETS.map((preset) => {
            const displayPreset = formatUnitLabel(preset, locale) ?? preset
            const displayUnit = formatUnitLabel(unitLabel, locale) ?? ''
            const isActive = displayUnit.trim().toLowerCase() === displayPreset.toLowerCase()
            return (
              <button
                key={preset}
                type="button"
                disabled={isSubmitting}
                aria-pressed={isActive}
                onClick={() => setUnitLabel(preset)}
                className={cn(
                  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border px-3 text-xs font-bold transition-colors disabled:opacity-50',
                  isActive
                    ? 'border-berry bg-berry-soft text-berry-deep'
                    : 'border-line-2 bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink'
                )}
              >
                {displayPreset}
              </button>
            )
          })}
        </div>
      </div>

      <fieldset className="space-y-1.5" disabled={isSubmitting}>
        <legend className="text-sm font-semibold text-ink">
          {t('pantry.modal.locationLabel')}
        </legend>
        <div className="grid grid-cols-2 gap-2">
          {PANTRY_STORAGE_LOCATIONS.map((loc) => {
            const isActive = storageLocation === loc
            return (
              <button
                key={loc}
                type="button"
                aria-pressed={isActive}
                onClick={() => setStorageLocation(loc)}
                className={cn(
                  'inline-flex min-h-[44px] items-center justify-center rounded-xl border px-3 text-sm font-bold transition-colors disabled:opacity-50',
                  isActive
                    ? 'border-berry bg-berry-soft text-berry-deep'
                    : 'border-line-2 bg-surface text-ink hover:bg-surface-2'
                )}
              >
                {t(`pantry.locations.${loc}`)}
              </button>
            )
          })}
        </div>
      </fieldset>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={categoryId} className="block text-sm font-semibold text-ink">
            {t('pantry.modal.categoryLabel')}
          </label>
          <select
            id={categoryId}
            disabled={isSubmitting}
            value={categorySlug}
            onChange={(event) => setCategorySlug(event.target.value)}
            className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium text-ink disabled:opacity-60 sm:text-sm"
          >
            <option value="">{t('pantry.modal.categoryNone')}</option>
            {CATEGORY_GROUPS.map((group) => (
              <optgroup key={group.key} label={t(`promos.categories.${group.key}`)}>
                {group.slugs.map((slug) => (
                  <option key={slug} value={slug}>
                    {formatCategorySlugLabel(slug)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor={expiresId} className="block text-sm font-semibold text-ink">
            {t('pantry.modal.expiresLabel')}
          </label>
          <input
            id={expiresId}
            type="date"
            disabled={isSubmitting}
            value={expiresOn}
            onChange={(event) => setExpiresOn(event.target.value)}
            className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium tabular-nums text-ink disabled:opacity-60 sm:text-sm"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor={noteId} className="block text-sm font-semibold text-ink">
          {t('pantry.modal.noteLabel')}
        </label>
        <textarea
          id={noteId}
          rows={2}
          maxLength={MAX_PANTRY_NOTE_LENGTH}
          disabled={isSubmitting}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={t('pantry.modal.notePlaceholder')}
          className="min-h-[68px] w-full rounded-xl border border-line-control bg-surface px-3 py-2 text-base font-medium text-ink placeholder:text-ink-3 disabled:opacity-60 sm:text-sm"
        />
      </div>

      <div className="flex flex-wrap justify-end gap-2.5 pt-2">
        <button
          type="button"
          disabled={isSubmitting}
          onClick={onClose}
          className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2 disabled:opacity-60"
        >
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          disabled={isSubmitting}
          className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-4 text-sm font-bold text-a1-espresso disabled:opacity-60"
        >
          {isSubmitting
            ? t('pantry.modal.saving')
            : isEdit
              ? t('pantry.modal.saveEdit')
              : t('pantry.modal.saveCreate')}
        </button>
      </div>
    </form>
  )
}

/**
 * Focus-trapped modal dialog for creating or editing a pantry item.
 * Remounts the inner form via `formKey` so stale drafts never bleed between openings.
 */
export function PantryItemModal({
  open,
  item,
  formKey,
  isSubmitting,
  submitError,
  onClose,
  onSubmit,
}: PantryItemModalProps) {
  const { t } = useTranslation()
  return (
    <ModalDialog
      tone="a1"
      open={open}
      onClose={onClose}
      closeDisabled={isSubmitting}
      title={item ? t('pantry.modal.editTitle') : t('pantry.modal.createTitle')}
      description={t('pantry.modal.description')}
    >
      <PantryItemForm
        key={`${item?.id ?? 'create'}-${formKey}`}
        item={item}
        isSubmitting={isSubmitting}
        submitError={submitError}
        onClose={onClose}
        onSubmit={onSubmit}
      />
    </ModalDialog>
  )
}
