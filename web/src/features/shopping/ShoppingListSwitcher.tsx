import { Pencil, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/cn'
import type { AccountList } from './shopping-view'

export interface ShoppingListSwitcherProps {
  lists: AccountList[]
  activeList: AccountList
  onSelectList: (listId: string) => void
  onRenameList: (list: AccountList) => void
  onDeleteList: (list: AccountList) => void
}

export function ShoppingListSwitcher({
  lists,
  activeList,
  onSelectList,
  onRenameList,
  onDeleteList,
}: ShoppingListSwitcherProps) {
  const { t } = useTranslation()

  return (
    <section
      aria-label={t('shopping.listSwitcherLabel')}
      className="space-y-2 rounded-2xl border border-a1-gold-line-mid bg-a1-wash-on-dark p-3 text-a1-cream shadow-[var(--a1-shadow-card)]"
    >
      <div className="flex flex-wrap items-center gap-2" role="tablist">
        {lists.map((list) => {
          const selected = list.id === activeList.id
          return (
            <button
              key={list.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onSelectList(list.id)}
              className={cn(
                'inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 text-xs font-bold transition-colors',
                selected
                  ? 'a1-berry-cta bg-berry text-white'
                  : 'border border-a1-gold-line-mid bg-a1-wash-on-dark text-a1-cream hover:bg-a1-wash-on-dark-strong'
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
          onClick={() => onRenameList(activeList)}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-a1-cream-2 hover:bg-a1-wash-on-dark hover:text-a1-cream"
        >
          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t('shopping.renameList')}</span>
        </button>
        {!activeList.isDefault ? (
          <button
            type="button"
            onClick={() => onDeleteList(activeList)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-berry/20 bg-berry-soft px-3 text-xs font-bold text-berry-deep hover:bg-berry-soft/80"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('shopping.deleteList')}</span>
          </button>
        ) : null}
      </div>
    </section>
  )
}
