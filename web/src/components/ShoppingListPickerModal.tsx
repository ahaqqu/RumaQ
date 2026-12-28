import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronRight, LoaderCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PublicOfferDto } from '../fixtures/catalog-fixtures'
import { accountListsQueryOptions } from '../lib/account-queries'
import { cn } from '../lib/cn'
import { moveAccountOfferToList, type OfferListAssignment } from '../lib/shopping-list-move'
import { formatProductTitle } from '../lib/truth-formatters'
import { ModalDialog } from './ModalDialog'

export interface ShoppingListPickerModalProps {
  open: boolean
  offer: PublicOfferDto | null
  regionId?: string | null
  onClose: () => void
  onCompleted?: (result: OfferListAssignment) => void
}

/**
 * Signed-in account list picker shared by the add-to-Shopping toast action and
 * Product Detail's secondary "Choose list" control. Choosing another list moves
 * an already-added offer (removing it from the other list) or adds it when not
 * present yet; choosing the current list is a no-op.
 */
export function ShoppingListPickerModal({
  open,
  offer,
  regionId,
  onClose,
  onCompleted,
}: ShoppingListPickerModalProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [pendingListId, setPendingListId] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const resetKey = open && offer ? `${offer.offerId}:${regionId ?? ''}` : null
  const [mirroredResetKey, setMirroredResetKey] = useState<string | null>(null)
  if (resetKey !== mirroredResetKey) {
    setMirroredResetKey(resetKey)
    setPendingListId(null)
    setErrorMessage(null)
  }

  const listsQuery = useQuery({
    ...accountListsQueryOptions(regionId),
    enabled: open,
  })
  const lists = listsQuery.data?.lists ?? []
  const memberListIds = offer
    ? new Set(
        lists
          .filter((list) =>
            list.items.some((item) => item.kind === 'offer' && item.offerId === offer.offerId)
          )
          .map((list) => list.id)
      )
    : new Set<string>()

  const handlePickList = async (listId: string) => {
    if (!offer || pendingListId !== null) {
      return
    }
    setErrorMessage(null)
    setPendingListId(listId)
    try {
      const result = await moveAccountOfferToList({
        queryClient,
        regionId,
        offer,
        targetListId: listId,
      })
      setPendingListId(null)
      onClose()
      onCompleted?.(result)
    } catch {
      setPendingListId(null)
      setErrorMessage(t('shopping.pickListError'))
    }
  }

  return (
    <ModalDialog
      tone="a1"
      open={open}
      onClose={onClose}
      title={t('shopping.chooseList')}
      description={
        offer
          ? t('shopping.pickListDescription', { name: formatProductTitle(offer.product) })
          : undefined
      }
      closeDisabled={pendingListId !== null}
    >
      <div className="space-y-3">
        {listsQuery.isPending ? (
          <p role="status" className="text-sm font-semibold text-ink-2">
            {t('shopping.pickListLoading')}
          </p>
        ) : listsQuery.isError ? (
          <div role="alert" className="space-y-2 text-sm font-semibold text-danger">
            <p>{t('shopping.pickListLoadError')}</p>
            <button
              type="button"
              onClick={() => {
                void listsQuery.refetch()
              }}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2"
            >
              {t('common.retry')}
            </button>
          </div>
        ) : lists.length === 0 ? (
          <p role="status" className="text-sm font-semibold text-ink-2">
            {t('shopping.pickListEmpty')}
          </p>
        ) : (
          <ul className="space-y-2">
            {lists.map((list) => {
              const isMember = memberListIds.has(list.id)
              const isPending = pendingListId === list.id
              return (
                <li key={list.id}>
                  <button
                    type="button"
                    disabled={pendingListId !== null}
                    aria-busy={isPending}
                    onClick={() => {
                      void handlePickList(list.id)
                    }}
                    className={cn(
                      'flex min-h-[52px] w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry disabled:opacity-60',
                      isMember
                        ? 'border-a1-gold-line-strong bg-gold-soft text-ink'
                        : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-ink">{list.name}</span>
                      <span className="block text-xs font-medium text-ink-2">
                        {t('shopping.listItemCount', { count: list.items.length })}
                      </span>
                    </span>
                    {isPending ? (
                      <LoaderCircle
                        className="h-4 w-4 shrink-0 animate-spin text-ink-2"
                        aria-hidden="true"
                      />
                    ) : isMember ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-gold-ink">
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t('shopping.currentListLabel')}</span>
                      </span>
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" aria-hidden="true" />
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {errorMessage ? (
          <p role="alert" className="text-sm font-semibold text-danger">
            {errorMessage}
          </p>
        ) : null}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={pendingListId !== null}
            onClick={onClose}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </ModalDialog>
  )
}
