import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { PublicOfferDto } from '../fixtures/catalog-fixtures'
import {
  accountListsQueryOptions,
  accountMeQueryOptions,
  accountWatchlistsQueryOptions,
  type AccountListsDto,
} from './account-queries'
import { apiRequest } from './api-client'
import {
  GUEST_STORE_EVENT,
  GUEST_STORE_KEY,
  createEmptyGuestStore,
  defaultPersonalStoragePort,
  type GuestShoppingItem,
  type GuestStoreV1,
  type GuestWatchItem,
} from './guest-contract'
import { hasSignedInHint, subscribeSignedInHint } from './session-hint'
import { showShoppingAddedToast } from './shopping-toast'

const SERVER_EMPTY_GUEST_STORE: GuestStoreV1 = createEmptyGuestStore('id')
const EMPTY_ACCOUNT_LISTS: AccountListsDto['lists'] = []
let cachedRawGuestJson: string | null | undefined
let cachedGuestSnapshot: GuestStoreV1 = SERVER_EMPTY_GUEST_STORE

function getClientGuestSnapshot(): GuestStoreV1 {
  if (typeof window === 'undefined') {
    return SERVER_EMPTY_GUEST_STORE
  }
  try {
    const raw = window.localStorage.getItem(GUEST_STORE_KEY)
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
  window.addEventListener(GUEST_STORE_EVENT, onStoreChange)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(GUEST_STORE_EVENT, onStoreChange)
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
  shoppingLists: AccountListsDto['lists']
  isOfferInShopping: (offerId: string) => boolean
  isProductWatched: (productId: string) => boolean
  toggleOfferInShopping: (offer: PublicOfferDto) => Promise<void>
  toggleProductWatch: (offer: PublicOfferDto) => Promise<void>
}

/**
 * Shared personal action adapter so catalog cards/details add to Shopping or Watchlist
 * without importing P3-8 feature modules. Uses reactive account queries when signed in
 * (never falling back to guest localStorage) and localStorage only in guest mode.
 */
export function usePersonalActions(regionId?: string | null): PersonalActionsResult {
  const queryClient = useQueryClient()
  const guestStore = useSyncExternalStore(
    subscribeGuestSnapshot,
    getClientGuestSnapshot,
    () => SERVER_EMPTY_GUEST_STORE
  )

  const signedInHint = useSyncExternalStore(subscribeSignedInHint, hasSignedInHint, () => false)

  const meQuery = useQuery({
    ...accountMeQueryOptions(),
    enabled: signedInHint,
  })
  const isSignedIn = (meQuery.data ?? null) !== null

  const listsQuery = useQuery({
    ...accountListsQueryOptions(regionId),
    enabled: isSignedIn,
  })
  const watchlistsQuery = useQuery({
    ...accountWatchlistsQueryOptions({ regionId }),
    enabled: isSignedIn,
  })

  const shoppingLists = useMemo(
    () => listsQuery.data?.lists ?? EMPTY_ACCOUNT_LISTS,
    [listsQuery.data]
  )
  const defaultAccountList = useMemo(
    () => shoppingLists.find((l) => l.isDefault) ?? shoppingLists[0],
    [shoppingLists]
  )
  const defaultAccountWatchlist = useMemo(
    () =>
      watchlistsQuery.data?.watchlists.find((w) => w.isDefault) ??
      watchlistsQuery.data?.watchlists[0],
    [watchlistsQuery.data]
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
          unitLabel: 'pcs',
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
      if (isSignedIn) {
        return defaultAccountList?.items.some((item) => item.offerId === offerId) ?? false
      }
      return guestStore.shoppingList.items.some((item) => item.offerId === offerId)
    },
    [defaultAccountList, guestStore.shoppingList.items, isSignedIn]
  )

  const isProductWatched = useCallback(
    (productId: string) => {
      if (isSignedIn) {
        return (
          defaultAccountWatchlist?.items.some(
            (item) => item.kind === 'product' && item.productId === productId
          ) ?? false
        )
      }
      return guestStore.watchlistItems.some(
        (item) => item.kind === 'product' && item.productId === productId
      )
    },
    [defaultAccountWatchlist, guestStore.watchlistItems, isSignedIn]
  )

  const toggleOfferInShopping = useCallback(
    async (offer: PublicOfferDto) => {
      let resolvedAccount = meQuery.data ?? null
      if (!resolvedAccount && hasSignedInHint()) {
        resolvedAccount = await queryClient.fetchQuery(accountMeQueryOptions())
      }
      if (resolvedAccount) {
        let lists = shoppingLists
        let resolvedList = defaultAccountList
        if (!resolvedList) {
          const listsData = await queryClient.fetchQuery(accountListsQueryOptions(regionId))
          lists = listsData.lists
          resolvedList = listsData.lists.find((l) => l.isDefault) ?? listsData.lists[0]
        }
        if (!resolvedList) {
          return
        }
        const existing = resolvedList.items.find((i) => i.offerId === offer.offerId)
        if (existing) {
          await removeAccountListItem.mutateAsync({
            listId: resolvedList.id,
            itemId: existing.id,
          })
          return
        }
        await addAccountListItem.mutateAsync({ listId: resolvedList.id, offer })
        showShoppingAddedToast({
          offer,
          listName: resolvedList.name,
          regionId: regionId ?? null,
          canMove: lists.length > 1,
        })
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

      const saved = defaultPersonalStoragePort.write({
        ...current,
        shoppingList: {
          updatedAt: nowIso,
          items: nextItems,
        },
      })
      if (saved && !exists) {
        showShoppingAddedToast()
      }
    },
    [
      addAccountListItem,
      defaultAccountList,
      meQuery.data,
      queryClient,
      regionId,
      removeAccountListItem,
      shoppingLists,
    ]
  )

  const toggleProductWatch = useCallback(
    async (offer: PublicOfferDto) => {
      let resolvedAccount = meQuery.data ?? null
      if (!resolvedAccount && hasSignedInHint()) {
        resolvedAccount = await queryClient.fetchQuery(accountMeQueryOptions())
      }
      if (resolvedAccount) {
        let resolvedWatchlist = defaultAccountWatchlist
        if (!resolvedWatchlist) {
          const watchlistsData = await queryClient.fetchQuery(
            accountWatchlistsQueryOptions({ regionId })
          )
          resolvedWatchlist =
            watchlistsData.watchlists.find((w) => w.isDefault) ?? watchlistsData.watchlists[0]
        }
        if (!resolvedWatchlist) {
          return
        }
        const existing = resolvedWatchlist.items.find(
          (i) => i.kind === 'product' && i.productId === offer.product.id
        )
        if (existing) {
          await removeAccountWatchItem.mutateAsync({ itemId: existing.id })
          return
        }
        await addAccountWatchItem.mutateAsync({
          productId: offer.product.id,
          watchlistId: resolvedWatchlist.id,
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
    [
      addAccountWatchItem,
      defaultAccountWatchlist,
      meQuery.data,
      queryClient,
      regionId,
      removeAccountWatchItem,
    ]
  )

  return {
    isSignedIn,
    shoppingLists,
    isOfferInShopping,
    isProductWatched,
    toggleOfferInShopping,
    toggleProductWatch,
  }
}
