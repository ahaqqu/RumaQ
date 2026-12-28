import { useId, useState } from 'react'
import { ChevronDown, FolderPlus, Pencil, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/cn'
import type { AccountList } from './shopping-view'

export interface ShoppingListSwitcherProps {
  lists: AccountList[]
  activeList: AccountList
  onSelectList: (listId: string) => void
  onRenameList: (list: AccountList) => void
  onDeleteList: (list: AccountList) => void
  onCreateList: () => void
}

/**
 * Compact list selector for signed-in shoppers: one row shows the active list
 * count and exposes create-list, while switching/renaming/deleting stay behind
 * the disclosure so the shopping items lead the page (owner refinement 2026-12-28).
 */
export function ShoppingListSwitcher({
  lists,
  activeList,
  onSelectList,
  onRenameList,
  onDeleteList,
  onCreateList,
}: ShoppingListSwitcherProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const panelId = useId()

  return (
    <section
      aria-label={t('shopping.listSwitcherLabel')}
      className="space-y-2 rounded-2xl border border-a1-gold-line-mid bg-a1-wash-on-dark p-1.5 text-a1-cream shadow-[var(--a1-shadow-card)]"
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
          className="inline-flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-3 text-left text-xs font-bold text-a1-cream transition-colors hover:bg-a1-wash-on-dark-strong"
        >
          <span className="min-w-0 truncate">
            <span>{activeList.name}</span>
            <span className="ml-1.5 tabular-nums opacity-80">({activeList.items.length})</span>
          </span>
          <ChevronDown
            className={cn('h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')}
            aria-hidden="true"
          />
        </button>
        <button
          type="button"
          onClick={onCreateList}
          aria-label={t('shopping.createList')}
          className="a1-gold-cta inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-bold text-a1-espresso"
        >
          <FolderPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="whitespace-nowrap">{t('shopping.createList')}</span>
        </button>
      </div>

      {open ? (
        <div id={panelId} className="space-y-2 border-t border-a1-gold-line-mid pt-2">
          <div className="flex flex-wrap items-center gap-2" role="tablist">
            {lists.map((list) => {
              const selected = list.id === activeList.id
              return (
                <button
                  key={list.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    onSelectList(list.id)
                    setOpen(false)
                  }}
                  className={cn(
                    'inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 text-xs font-bold',
                    selected
                      ? 'a1-berry-cta text-white'
                      : 'border border-a1-gold-line-mid bg-a1-wash-on-dark text-a1-cream transition-colors hover:bg-a1-wash-on-dark-strong'
                  )}
                >
                  <span>{list.name}</span>
                  <span className="tabular-nums opacity-80">({list.items.length})</span>
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-a1-gold-line-mid pt-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onRenameList(activeList)
              }}
              className="a1-secondary-cta inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-a1-cream"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('shopping.renameList')}</span>
            </button>
            {!activeList.isDefault ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  onDeleteList(activeList)
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-berry/20 bg-berry-soft px-3 text-xs font-bold text-berry-deep hover:bg-berry-soft/80"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('shopping.deleteList')}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  )
}
