import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { ShoppingAddItemModal } from './ShoppingAddItemModal'
import {
  normalizeShoppingListName,
  SHOPPING_LIST_NAME_MAX_LENGTH,
  type AccountList,
  type ShoppingItemView,
} from './shopping-view'

export interface ShoppingModalsProps {
  locale: AppLocale
  clearAllOpen: boolean
  onCloseClearAll: () => void
  onConfirmClearAll: () => void
  editingItem: ShoppingItemView | null
  onCloseEditingItem: () => void
  onSaveCustomEdit: (patch: {
    customLabel: string
    quantity: number
    unitLabel: string | null
    note: string | null
  }) => void
  createListOpen: boolean
  onCloseCreateList: () => void
  onCreateList: (name: string) => void
  addItemOpen: boolean
  regionId?: string | null
  addItemTargetListName?: string | null
  existingOfferIds?: ReadonlySet<string>
  onCloseAddItem: () => void
  onAddCatalogOffer: (offer: PublicOfferDto) => Promise<boolean>
  onAddCustomItem: (name: string) => Promise<boolean>
  addItemError?: string | null
  renamingList: AccountList | null
  onCloseRenamingList: () => void
  onRenameList: (name: string) => void
  deletingList: AccountList | null
  onCloseDeletingList: () => void
  onConfirmDeleteList: () => void
}

export function ShoppingModals({
  locale,
  clearAllOpen,
  onCloseClearAll,
  onConfirmClearAll,
  editingItem,
  onCloseEditingItem,
  onSaveCustomEdit,
  createListOpen,
  onCloseCreateList,
  onCreateList,
  addItemOpen,
  regionId = null,
  addItemTargetListName = null,
  existingOfferIds = new Set<string>(),
  onCloseAddItem,
  onAddCatalogOffer,
  onAddCustomItem,
  addItemError = null,
  renamingList,
  onCloseRenamingList,
  onRenameList,
  deletingList,
  onCloseDeletingList,
  onConfirmDeleteList,
}: ShoppingModalsProps) {
  const { t } = useTranslation()

  const [createListName, setCreateListName] = useState('')

  // Render-phase mirror for custom item edit modal (zero setState-in-effect)
  const [mirroredEditId, setMirroredEditId] = useState<string | null>(null)
  const [editLabel, setEditLabel] = useState('')
  const [editQty, setEditQty] = useState(1)
  const [editUnit, setEditUnit] = useState('')
  const [editNote, setEditNote] = useState('')

  const nextEditId = editingItem?.id ?? null
  if (nextEditId !== mirroredEditId) {
    setMirroredEditId(nextEditId)
    setEditLabel(editingItem?.name ?? '')
    setEditQty(editingItem?.quantity ?? 1)
    setEditUnit(editingItem?.unitLabel ?? '')
    setEditNote(editingItem?.note ?? '')
  }

  // Render-phase mirror for list rename modal (zero setState-in-effect)
  const [mirroredRenameId, setMirroredRenameId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')

  const nextRenameId = renamingList?.id ?? null
  if (nextRenameId !== mirroredRenameId) {
    setMirroredRenameId(nextRenameId)
    setRenameDraft(renamingList?.name ?? '')
  }

  const handleEditSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const cleaned = editLabel.trim().replace(/\s+/g, ' ')
    if (!cleaned) {
      return
    }
    onSaveCustomEdit({
      customLabel: cleaned,
      quantity: Math.max(1, Math.min(999, Math.floor(editQty || 1))),
      unitLabel: editUnit.trim() || null,
      note: editNote.trim() || null,
    })
  }

  const handleCreateSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const cleaned = normalizeShoppingListName(createListName)
    if (!cleaned) {
      return
    }
    setCreateListName('')
    onCreateList(cleaned)
  }

  const handleRenameSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const cleaned = normalizeShoppingListName(renameDraft)
    if (!cleaned) {
      return
    }
    onRenameList(cleaned)
  }

  return (
    <>
      <ModalDialog
        tone="a1"
        open={clearAllOpen}
        onClose={onCloseClearAll}
        title={t('shopping.clearAllTitle')}
        description={t('shopping.clearAllBody')}
      >
        <div className="flex flex-wrap justify-end gap-2.5">
          <button
            type="button"
            onClick={onCloseClearAll}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={onConfirmClearAll}
            className="inline-flex min-h-[44px] items-center rounded-xl bg-danger px-4 text-sm font-bold text-white hover:opacity-95"
          >
            {t('shopping.clearAll')}
          </button>
        </div>
      </ModalDialog>

      <ModalDialog
        tone="a1"
        open={editingItem !== null}
        onClose={onCloseEditingItem}
        title={locale === 'en' ? 'Edit custom item' : 'Ubah barang sendiri'}
      >
        <form onSubmit={handleEditSubmit} className="space-y-4">
          <div className="space-y-1">
            <label htmlFor="edit-custom-label" className="block text-xs font-bold text-ink-2">
              {locale === 'en' ? 'Item name' : 'Nama barang'}
            </label>
            <input
              id="edit-custom-label"
              type="text"
              required
              value={editLabel}
              onChange={(e) => setEditLabel(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium text-ink"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="edit-custom-qty" className="block text-xs font-bold text-ink-2">
                {t('shopping.quantityLabel')}
              </label>
              <input
                id="edit-custom-qty"
                type="number"
                min={1}
                max={999}
                value={editQty}
                onChange={(e) => setEditQty(Number(e.target.value) || 1)}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium text-ink"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="edit-custom-unit" className="block text-xs font-bold text-ink-2">
                {locale === 'en' ? 'Unit (optional)' : 'Satuan (opsional)'}
              </label>
              <input
                id="edit-custom-unit"
                type="text"
                value={editUnit}
                maxLength={40}
                onChange={(e) => setEditUnit(e.target.value)}
                placeholder="pcs / kg"
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium text-ink"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="edit-custom-note" className="block text-xs font-bold text-ink-2">
              {locale === 'en' ? 'Note (optional)' : 'Catatan (opsional)'}
            </label>
            <input
              id="edit-custom-note"
              type="text"
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium text-ink"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2.5">
            <button
              type="button"
              onClick={onCloseEditingItem}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-5 text-sm font-bold text-a1-espresso"
            >
              {t('common.save')}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        tone="a1"
        open={createListOpen}
        onClose={onCloseCreateList}
        title={t('shopping.createList')}
      >
        <form onSubmit={handleCreateSubmit} className="space-y-4">
          <div className="space-y-1">
            <input
              type="text"
              required
              maxLength={SHOPPING_LIST_NAME_MAX_LENGTH}
              value={createListName}
              onChange={(e) => setCreateListName(e.target.value)}
              placeholder={locale === 'en' ? 'List name…' : 'Nama daftar…'}
              aria-label={t('shopping.createList')}
              aria-describedby="create-list-name-hint"
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium text-ink"
            />
            <p id="create-list-name-hint" className="text-xs text-ink-2">
              {t('shopping.listNameMaxLength', { count: SHOPPING_LIST_NAME_MAX_LENGTH })}
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-2.5">
            <button
              type="button"
              onClick={onCloseCreateList}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-5 text-sm font-bold text-a1-espresso"
            >
              {t('common.save')}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ShoppingAddItemModal
        open={addItemOpen}
        locale={locale}
        regionId={regionId}
        targetListName={addItemTargetListName}
        existingOfferIds={existingOfferIds}
        error={addItemError}
        onClose={onCloseAddItem}
        onAddOffer={onAddCatalogOffer}
        onAddCustomItem={onAddCustomItem}
      />

      <ModalDialog
        tone="a1"
        open={renamingList !== null}
        onClose={onCloseRenamingList}
        title={t('shopping.renameList')}
      >
        <form onSubmit={handleRenameSubmit} className="space-y-4">
          <div className="space-y-1">
            <input
              type="text"
              required
              maxLength={SHOPPING_LIST_NAME_MAX_LENGTH}
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              aria-label={t('shopping.renameList')}
              aria-describedby="rename-list-name-hint"
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium text-ink"
            />
            <p id="rename-list-name-hint" className="text-xs text-ink-2">
              {t('shopping.listNameMaxLength', { count: SHOPPING_LIST_NAME_MAX_LENGTH })}
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-2.5">
            <button
              type="button"
              onClick={onCloseRenamingList}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-5 text-sm font-bold text-a1-espresso"
            >
              {t('common.save')}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        tone="a1"
        open={deletingList !== null}
        onClose={onCloseDeletingList}
        title={t('shopping.deleteList')}
        description={deletingList?.name}
      >
        <div className="flex flex-wrap justify-end gap-2.5">
          <button
            type="button"
            onClick={onCloseDeletingList}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={onConfirmDeleteList}
            className="inline-flex min-h-[44px] items-center rounded-xl bg-danger px-4 text-sm font-bold text-white hover:opacity-95"
          >
            {t('common.delete')}
          </button>
        </div>
      </ModalDialog>
    </>
  )
}
