import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { PublicOfferDto } from '../fixtures/catalog-fixtures'
import {
  accountListsQueryKey,
  accountMeQueryKey,
  accountWatchlistsQueryKey,
  type AccountListsDto,
  type AccountMeDto,
  type AccountWatchlistsDto,
} from './account-queries'
import { apiRequest } from './api-client'
import {
  GUEST_STORE_EVENT,
  createEmptyGuestStore,
  defaultPersonalStoragePort,
  type GuestShoppingItem,
  type GuestStoreV1,
  type GuestWatchItem,
} from './guest-contract'

const SERVER_EMPTY_GUEST_STORE: GuestStoreV1 = createEmptyGuestStore('id')
let cachedRawGuestJson: string | null | undefined
let cachedGuestSnapshot: GuestStoreV1 = SERVER_EMPTY_GUEST_STORE

function getClientGuestSnapshot(): GuestStoreV1 {
  if (typeof window === 'undefined') {
    return SERVER_EMPTY_GUEST_STORE
  }
  try {
    const raw = window.localStorage.getItem('rumaq:v2:guest:v1')
    if (raw === cachedRawGuestJson) {
      return cachedGuestSnapshot
    }
    cachedRawGuestJson = raw
    cachedGuestSnapshot = defaultPersonalStoragePort.read()
    return cachedGuestSnapshot
  } catch {
    return SERVER_EMPTY_GUEST_STORE
  }
}

function subscribeGuestSnapshot(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  const onStorage = () => {
    cachedRawGuestJson = undefined
    onStoreChange()
  }
  window.addEventListener(GUEST_STORE_EVENT, onStorage)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(GUEST_STORE_EVENT, onStorage)
    window.removeEventListener('storage', onStorage)
  }
}

function makeLocalId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export interface PersonalActionsResult {
  isSignedIn: boolean
  isOfferInShopping: (offerId: string) => boolean
  isProductWatched: (productId: string) => boolean
  toggleOfferInShopping: (offer: PublicOfferDto) => Promise<void>
  toggleProductWatch: (offer: PublicOfferDto) => Promise<void>
}

/**
 * Shared personal action adapter so catalog cards/details add to Shopping or Watchlist
 * without importing P3-8 feature modules. Uses localStorage for guests and /account/* when signed in.
 */
export function usePersonalActions(regionId?: string | null): PersonalActionsResult {
  const queryClient = useQueryClient()
  const guestStore = useSyncExternalStore(
    subscribeGuestSnapshot,
    getClientGuestSnapshot,
    () => SERVER_EMPTY_GUEST_STORE
  )

  const me = queryClient.getQueryData<AccountMeDto | null>(accountMeQueryKey) ?? null
  const isSignedIn = me !== null
  const listsData = isSignedIn
    ? queryClient.getQueryData<AccountListsDto>(accountListsQueryKey(regionId))
    : undefined
  const watchlistsData = isSignedIn
    ? queryClient.getQueryData<AccountWatchlistsDto>(accountWatchlistsQueryKey(regionId))
    : undefined

  const defaultAccountList = useMemo(
    () => listsData?.lists.find((l) => l.isDefault) ?? listsData?.lists[0],
    [listsData]
  )
  const defaultAccountWatchlist = useMemo(
    () => watchlistsData?.watchlists.find((w) => w.isDefault) ?? watchlistsData?.watchlists[0],
    [watchlistsData]
  )

  const addAccountListItem = useMutation({
    mutationFn: async (opts: { listId: string; offer: PublicOfferDto }) =>
      apiRequest({
        method: 'post',
        path: '/account/lists/{listId}/items',
        pathParams: { listId: opts.listId },
        body: {
          kind: 'offer',
          offerId: opts.offer.offerId,
          productId: opts.offer.product.id,
          quantity: 1,
        },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account', 'lists'] })
    },
  })

  const removeAccountListItem = useMutation({
    mutationFn: async (opts: { listId: string; itemId: string }) =>
      apiRequest({
        method: 'delete',
        path: '/account/lists/{listId}/items/{itemId}',
        pathParams: { listId: opts.listId, itemId: opts.itemId },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account', 'lists'] })
    },
  })

  const addAccountWatchItem = useMutation({
    mutationFn: async (opts: { productId: string; watchlistId?: string }) =>
      apiRequest({
        method: 'post',
        path: '/account/watchlists/items',
        body: {
          kind: 'product',
          productId: opts.productId,
          watchlistId: opts.watchlistId,
        },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account', 'watchlists'] })
    },
  })

  const removeAccountWatchItem = useMutation({
    mutationFn: async (opts: { itemId: string }) =>
      apiRequest({
        method: 'delete',
        path: '/account/watchlists/items/{itemId}',
        pathParams: { itemId: opts.itemId },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account', 'watchlists'] })
    },
  })

  const isOfferInShopping = useCallback(
    (offerId: string) => {
      if (isSignedIn && defaultAccountList) {
        return defaultAccountList.items.some((item) => item.offerId === offerId)
      }
      return guestStore.shoppingList.items.some((item) => item.offerId === offerId)
    },
    [defaultAccountList, guestStore.shoppingList.items, isSignedIn]
  )

  const isProductWatched = useCallback(
    (productId: string) => {
      if (isSignedIn && defaultAccountWatchlist) {
        return defaultAccountWatchlist.items.some((item) => item.productId === productId)
      }
      return guestStore.watchlistItems.some(
        (item) => item.kind === 'product' && item.productId === productId
      )
    },
    [defaultAccountWatchlist, guestStore.watchlistItems, isSignedIn]
  )

  const toggleOfferInShopping = useCallback(
    async (offer: PublicOfferDto) => {
      if (isSignedIn && defaultAccountList) {
        const existing = defaultAccountList.items.find((i) => i.offerId === offer.offerId)
        if (existing) {
          await removeAccountListItem.mutateAsync({
            listId: defaultAccountList.id,
            itemId: existing.id,
          })
          return
        }
        await addAccountListItem.mutateAsync({ listId: defaultAccountList.id, offer })
        return
      }

      const current = defaultPersonalStoragePort.read()
      const exists = current.shoppingList.items.some((i) => i.offerId === offer.offerId)
      const nowIso = new Date().toISOString()
      const nextItems: GuestShoppingItem[] = exists
        ? current.shoppingList.items.filter((i) => i.offerId !== offer.offerId)
        : [
            ...current.shoppingList.items,
            {
              localId: makeLocalId('shop'),
              kind: 'offer',
              offerId: offer.offerId,
              productId: offer.product.id,
              displaySnapshot: {
                brand: offer.product.brand,
                name: offer.product.name,
                storeName: offer.storeName,
                sizeLabel: offer.product.sizeLabel,
                lastSeenPrice: offer.prices[0]?.amount ?? null,
              },
              quantity: 1,
              unitLabel: 'pcs',
              checked: false,
              note: null,
              addedAt: nowIso,
            },
          ]

      defaultPersonalStoragePort.write({
        ...current,
        shoppingList: {
          updatedAt: nowIso,
          items: nextItems,
        },
      })
    },
    [addAccountListItem, defaultAccountList, isSignedIn, removeAccountListItem]
  )

  const toggleProductWatch = useCallback(
    async (offer: PublicOfferDto) => {
      if (isSignedIn && defaultAccountWatchlist) {
        const existing = defaultAccountWatchlist.items.find(
          (i) => i.kind === 'product' && i.productId === offer.product.id
        )
        if (existing) {
          await removeAccountWatchItem.mutateAsync({ itemId: existing.id })
          return
        }
        await addAccountWatchItem.mutateAsync({
          productId: offer.product.id,
          watchlistId: defaultAccountWatchlist.id,
        })
        return
      }

      const current = defaultPersonalStoragePort.read()
      const exists = current.watchlistItems.some(
        (i) => i.kind === 'product' && i.productId === offer.product.id
      )
      const nextWatch: GuestWatchItem[] = exists
        ? current.watchlistItems.filter(
            (i) => !(i.kind === 'product' && i.productId === offer.product.id)
          )
        : [
            ...current.watchlistItems,
            {
              localId: makeLocalId('watch'),
              kind: 'product',
              productId: offer.product.id,
              displaySnapshot: {
                brand: offer.product.brand,
                name: offer.product.name,
                sizeLabel: offer.product.sizeLabel,
              },
              addedAt: new Date().toISOString(),
            },
          ]

      defaultPersonalStoragePort.write({
        ...current,
        watchlistItems: nextWatch,
      })
    },
    [addAccountWatchItem, defaultAccountWatchlist, isSignedIn, removeAccountWatchItem]
  )

  return {
    isSignedIn,
    isOfferInShopping,
    isProductWatched,
    toggleOfferInShopping,
    toggleProductWatch,
  }
}
