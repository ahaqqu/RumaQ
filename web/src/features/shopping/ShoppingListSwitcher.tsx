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

const MAX_COLLAPSED_LISTS = 3

/**
 * Compact list selector for signed-in shoppers: the collapsed row shows up to
 * three list buttons in a labelled button group (always including the active
 * list) in a single line so the frequent switch happens in one tap; long names
 * truncate. The disclosure expands to every list plus a three-button action row
 * for the active list ordered create → rename → delete (owner refinement
 * 2026-12-28). Switching lists keeps the disclosure open; actions collapse it.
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

  const collapsedLists = (() => {
    if (lists.length <= MAX_COLLAPSED_LISTS) {
      return lists
    }
    const topLists = lists.slice(0, MAX_COLLAPSED_LISTS)
    if (topLists.some((list) => list.id === activeList.id)) {
      return topLists
    }
    return [...lists.slice(0, MAX_COLLAPSED_LISTS - 1), activeList]
  })()
  const visibleLists = open ? lists : collapsedLists

  return (
    <section
      aria-label={t('shopping.listSwitcherLabel')}
      className="space-y-2 rounded-2xl border border-a1-gold-line-mid bg-a1-wash-on-dark p-1.5 text-a1-cream shadow-[var(--a1-shadow-card)]"
    >
      <div className={cn('flex gap-1.5', open ? 'items-start' : 'items-center')}>
        <div
          role="group"
          aria-label={t('shopping.listSwitcherListsLabel')}
          className={cn(
            'flex min-w-0 flex-1 items-center',
            open ? 'flex-wrap gap-1.5' : 'flex-nowrap gap-1 overflow-hidden'
          )}
        >
          {visibleLists.map((list) => {
            const selected = list.id === activeList.id
            return (
              <button
                key={list.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onSelectList(list.id)}
                className={cn(
                  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-xs font-bold',
                  open ? 'max-w-full px-3.5' : 'min-w-0 flex-1 px-1.5',
                  selected
                    ? 'a1-berry-cta text-white'
                    : 'border border-a1-gold-line-mid bg-a1-wash-on-dark text-a1-cream transition-colors hover:bg-a1-wash-on-dark-strong'
                )}
              >
                <span className="min-w-0 truncate">{list.name}</span>
                <span
                  className={cn('shrink-0 tabular-nums opacity-80', !open && 'hidden sm:inline')}
                >
                  ({list.items.length})
                </span>
              </button>
            )
          })}
        </div>

        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          aria-label={t('shopping.showAllLists')}
          title={t('shopping.showAllLists')}
          onClick={() => setOpen((value) => !value)}
          className={cn(
            'inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-a1-gold-line-mid text-a1-cream transition-colors hover:bg-a1-wash-on-dark-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold',
            open ? 'bg-a1-wash-on-dark-strong' : 'bg-a1-wash-on-dark'
          )}
        >
          <ChevronDown
            className={cn('h-4 w-4 shrink-0 transition-transform', open && 'rotate-180')}
            aria-hidden="true"
          />
        </button>
      </div>

      {open ? (
        <div id={panelId} className="border-t border-a1-gold-line-mid pt-2">
          <div
            role="group"
            aria-label={t('shopping.listActions')}
            className="grid grid-cols-3 gap-1.5"
          >
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onCreateList()
              }}
              className="a1-secondary-cta inline-flex min-h-[44px] w-full min-w-0 items-center justify-center gap-0 rounded-xl px-2 text-xs font-bold text-a1-cream min-[390px]:gap-1.5"
            >
              <FolderPlus
                className="hidden h-3.5 w-3.5 shrink-0 min-[390px]:inline"
                aria-hidden="true"
              />
              <span className="whitespace-nowrap">{t('shopping.createListShort')}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onRenameList(activeList)
              }}
              className="a1-secondary-cta inline-flex min-h-[44px] w-full min-w-0 items-center justify-center gap-0 rounded-xl px-2 text-xs font-bold text-a1-cream min-[390px]:gap-1.5"
            >
              <Pencil
                className="hidden h-3.5 w-3.5 shrink-0 min-[390px]:inline"
                aria-hidden="true"
              />
              <span className="whitespace-nowrap">{t('shopping.renameListShort')}</span>
            </button>

            <button
              type="button"
              disabled={activeList.isDefault}
              title={activeList.isDefault ? t('shopping.defaultListCannotDelete') : undefined}
              onClick={() => {
                if (activeList.isDefault) {
                  return
                }
                setOpen(false)
                onDeleteList(activeList)
              }}
              className="inline-flex min-h-[44px] w-full min-w-0 items-center justify-center gap-0 rounded-xl border border-berry/20 bg-berry-soft px-2 text-xs font-bold text-berry-deep transition-colors hover:bg-berry-soft/80 disabled:cursor-not-allowed disabled:opacity-50 min-[390px]:gap-1.5"
            >
              <Trash2
                className="hidden h-3.5 w-3.5 shrink-0 min-[390px]:inline"
                aria-hidden="true"
              />
              <span className="whitespace-nowrap">{t('shopping.deleteListShort')}</span>
            </button>
          </div>
        </div>
      ) : null}
    </section>
  )
}
