import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import type { AppLocale } from '../../i18n'
import type { AccountList, ShoppingItemView } from './shopping-view'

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
  onCloseAddItem: () => void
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
  onCloseAddItem,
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
  const [addItemDraft, setAddItemDraft] = useState('')
  const [addSubmitting, setAddSubmitting] = useState(false)
  const [mirroredAddOpen, setMirroredAddOpen] = useState(false)

  if (addItemOpen !== mirroredAddOpen) {
    setMirroredAddOpen(addItemOpen)
    setAddItemDraft('')
    setAddSubmitting(false)
  }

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
    const cleaned = createListName.trim()
    if (!cleaned) {
      return
    }
    setCreateListName('')
    onCreateList(cleaned)
  }

  const handleRenameSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const cleaned = renameDraft.trim()
    if (!cleaned) {
      return
    }
    onRenameList(cleaned)
  }

  const handleAddItemSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const cleaned = addItemDraft.trim().replace(/\s+/g, ' ')
    if (!cleaned || addSubmitting) {
      return
    }
    setAddSubmitting(true)
    try {
      const added = await onAddCustomItem(cleaned)
      if (added) {
        setAddItemDraft('')
        onCloseAddItem()
      }
    } finally {
      setAddSubmitting(false)
    }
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
          <input
            type="text"
            required
            value={createListName}
            onChange={(e) => setCreateListName(e.target.value)}
            placeholder={locale === 'en' ? 'List name…' : 'Nama daftar…'}
            aria-label={t('shopping.createList')}
            className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium text-ink"
          />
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

      <ModalDialog
        tone="a1"
        open={addItemOpen}
        onClose={onCloseAddItem}
        title={t('shopping.addCustomItem')}
      >
        <form onSubmit={handleAddItemSubmit} className="space-y-4">
          <input
            id="add-custom-item"
            type="text"
            required
            maxLength={120}
            value={addItemDraft}
            onChange={(e) => setAddItemDraft(e.target.value)}
            aria-label={t('shopping.addCustomItem')}
            placeholder={t('shopping.customPlaceholder')}
            className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium text-ink"
          />
          {addItemError ? (
            <p role="alert" className="text-sm font-semibold text-danger">
              {addItemError}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2.5">
            <button
              type="button"
              onClick={onCloseAddItem}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={addSubmitting}
              className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-5 text-sm font-bold text-a1-espresso disabled:opacity-50"
            >
              {t('shopping.addCustomSubmit')}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        tone="a1"
        open={renamingList !== null}
        onClose={onCloseRenamingList}
        title={t('shopping.renameList')}
      >
        <form onSubmit={handleRenameSubmit} className="space-y-4">
          <input
            type="text"
            required
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            aria-label={t('shopping.renameList')}
            className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium text-ink"
          />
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
