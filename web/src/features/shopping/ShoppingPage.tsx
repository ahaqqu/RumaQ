import { useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  AlertTriangle,
  Archive,
  Ban,
  Check,
  Copy,
  Edit3,
  FolderPlus,
  Minus,
  Pencil,
  Plus,
  Store,
  Trash2,
  WifiOff,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { ModalDialog } from '../../components/ModalDialog'
import { PriceDisplay } from '../../components/PriceDisplay'
import { QilaDecoration } from '../../components/QilaDecoration'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import { getCatalogFixture, type PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { FixtureKey } from '../../fixtures/types'
import type { AppLocale } from '../../i18n'
import {
  accountListsQueryOptions,
  accountMeQueryOptions,
  type AccountListsDto,
} from '../../lib/account-queries'
import { ApiError, apiRequest } from '../../lib/api-client'
import { cn } from '../../lib/cn'
import {
  addGuestCustomShoppingItem,
  clearGuestShoppingList,
  removeGuestShoppingItem,
  updateGuestShoppingItem,
  useGuestStore,
} from '../../lib/guest-store'
import { publicOffersQueryOptions } from '../../lib/public-queries'
import {
  computeMultiBuyPricing,
  computeShoppingSummary,
  formatIdr,
  type ShoppingItemStatus,
  type ShoppingSummaryInput,
} from '../../lib/truth-formatters'
import { ShoppingSummaryCard } from './ShoppingSummaryCard'
import { formatShoppingListForWhatsApp } from './WhatsAppExport'

type AccountList = AccountListsDto['lists'][number]
type AccountListItem = AccountList['items'][number]

export interface ShoppingItemView {
  id: string
  kind: 'offer' | 'product' | 'custom'
  offerId: string | null
  productId: string | null
  name: string
  brand: string | null
  sizeLabel: string | null
  storeName: string | null
  quantity: number
  unitLabel: string | null
  checked: boolean
  note: string | null
  version?: number
  status: ShoppingItemStatus
  shelfAmount: string | null
  memberAmount: string | null
  memberRequired: boolean
  multiBuyQuantity: number | null
  multiBuyTotal: boolean | null
  quantityLimit: number | null
  lastSeenPrice: string | null
}

interface ShoppingGroupView {
  key: string
  storeLabel: string
  hasUnchecked: boolean
  items: ShoppingItemView[]
}

function splitPrices(prices: ReadonlyArray<{ basis: 'shelf' | 'member'; amount: string }>): {
  shelfAmount: string | null
  memberAmount: string | null
} {
  return {
    shelfAmount: prices.find((p) => p.basis === 'shelf')?.amount ?? null,
    memberAmount: prices.find((p) => p.basis === 'member')?.amount ?? null,
  }
}

function mapFixtureShoppingItems(items: ShoppingSummaryInput[]): ShoppingItemView[] {
  return items.map((item) => ({
    id: item.id,
    kind: item.kind,
    offerId: null,
    productId: null,
    name: item.name,
    brand: null,
    sizeLabel: null,
    storeName: item.kind === 'custom' ? null : 'Superindo',
    quantity: item.quantity,
    unitLabel: item.unitLabel ?? null,
    checked: false,
    note: null,
    status: item.status,
    shelfAmount: item.shelfAmount,
    memberAmount: item.memberAmount,
    memberRequired: item.memberRequired,
    multiBuyQuantity: item.multiBuyQuantity,
    multiBuyTotal: item.multiBuyTotal,
    quantityLimit: item.quantityLimit,
    lastSeenPrice: item.shelfAmount ?? item.memberAmount ?? null,
  }))
}

function mapAccountItemToView(item: AccountListItem, locale: AppLocale): ShoppingItemView {
  if (item.kind === 'custom') {
    return {
      id: item.id,
      kind: 'custom',
      offerId: null,
      productId: null,
      name: item.customLabel ?? (locale === 'en' ? 'Custom item' : 'Barang sendiri'),
      brand: null,
      sizeLabel: null,
      storeName: null,
      quantity: item.quantity,
      unitLabel: item.unitLabel,
      checked: item.checked,
      note: item.note,
      version: item.version,
      status: 'current',
      shelfAmount: null,
      memberAmount: null,
      memberRequired: false,
      multiBuyQuantity: null,
      multiBuyTotal: null,
      quantityLimit: null,
      lastSeenPrice: null,
    }
  }

  const offer = item.offer
  const prod = offer?.product ?? item.productState?.product ?? null
  const displayName = prod
    ? prod.brand
      ? `${prod.brand} ${prod.name}`
      : prod.name
    : (item.productId ?? item.offerId ?? '')
  const sizeLabel = prod
    ? [prod.sizeLabel, prod.packLabel, prod.variant].filter(Boolean).join(' · ') || null
    : null

  const activePrices = item.currentPrices.length > 0 ? item.currentPrices : (offer?.prices ?? [])
  const { shelfAmount, memberAmount } = splitPrices(activePrices)

  const status: ShoppingItemStatus =
    item.kind === 'offer'
      ? (item.offerStatus ?? 'unknown')
      : (item.productState?.status ?? 'unknown')

  const firstProductOffer = item.productState?.currentOffers?.[0] ?? null
  const effectiveOffer = offer ?? firstProductOffer

  return {
    id: item.id,
    kind: item.kind,
    offerId: item.offerId,
    productId: item.productId ?? prod?.id ?? null,
    name: displayName,
    brand: prod?.brand ?? null,
    sizeLabel,
    storeName: effectiveOffer?.storeName ?? null,
    quantity: item.quantity,
    unitLabel: item.unitLabel,
    checked: item.checked,
    note: item.note,
    version: item.version,
    status,
    shelfAmount: status === 'current' ? shelfAmount : null,
    memberAmount: status === 'current' ? memberAmount : null,
    memberRequired: effectiveOffer?.memberRequired ?? false,
    multiBuyQuantity: effectiveOffer?.multiBuyQuantity ?? null,
    multiBuyTotal: effectiveOffer?.multiBuyTotal ?? null,
    quantityLimit: effectiveOffer?.quantityLimit ?? null,
    lastSeenPrice: shelfAmount ?? memberAmount ?? null,
  }
}

function toSummaryInput(item: ShoppingItemView): ShoppingSummaryInput {
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    quantity: item.quantity,
    unitLabel: item.unitLabel,
    status: item.status,
    shelfAmount: item.shelfAmount,
    memberAmount: item.memberAmount,
    memberRequired: item.memberRequired,
    multiBuyQuantity: item.multiBuyQuantity,
    multiBuyTotal: item.multiBuyTotal,
    quantityLimit: item.quantityLimit,
  }
}

export function ShoppingPage() {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const { regionId, activeFixture } = useAppShell()
  const queryClient = useQueryClient()

  const { store: guestStore, storageError } = useGuestStore()

  // Local UI state
  const [customDraft, setCustomDraft] = useState('')
  const [selectedListId, setSelectedListId] = useState<string | null>(null)
  const [liveAnnouncement, setLiveAnnouncement] = useState('')
  const [copyToast, setCopyToast] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  // Modal states
  const [clearAllOpen, setClearAllOpen] = useState(false)
  const [createListOpen, setCreateListOpen] = useState(false)
  const [createListName, setCreateListName] = useState('')
  const [renamingList, setRenamingList] = useState<AccountList | null>(null)
  const [deletingList, setDeletingList] = useState<AccountList | null>(null)
  const [editingItem, setEditingItem] = useState<ShoppingItemView | null>(null)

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

  // Render-phase mirror for fixture shopping state
  const [fixtureState, setFixtureState] = useState<{
    key: FixtureKey | null
    items: ShoppingItemView[] | null
  }>({ key: null, items: null })
  if (activeFixture !== fixtureState.key) {
    setFixtureState({ key: activeFixture, items: null })
  }

  const meQuery = useQuery(accountMeQueryOptions())
  const me = meQuery.data ?? null
  const isSignedIn = me !== null

  const accountListsQuery = useQuery({
    ...accountListsQueryOptions(regionId),
    enabled: isSignedIn,
  })

  const navigatorOffline = typeof navigator !== 'undefined' && navigator.onLine === false
  const hasGuestOfferOrProduct = guestStore.shoppingList.items.some(
    (item) => item.kind === 'offer' || item.kind === 'product'
  )

  const guestOffersQuery = useQuery({
    ...publicOffersQueryOptions({ regionId, limit: 100 }),
    enabled: !isSignedIn && !navigatorOffline && hasGuestOfferOrProduct,
  })

  const isOffline =
    activeFixture === 'offline' ||
    navigatorOffline ||
    (meQuery.isError && classifyApiError(meQuery.error) === 'offline') ||
    (accountListsQuery.isError && classifyApiError(accountListsQuery.error) === 'offline') ||
    (guestOffersQuery.isError && classifyApiError(guestOffersQuery.error) === 'offline')

  // Account lists resolution
  const accountLists = useMemo(
    () => accountListsQuery.data?.lists ?? [],
    [accountListsQuery.data?.lists]
  )
  const activeAccountList = useMemo(() => {
    if (accountLists.length === 0) {
      return null
    }
    return (
      accountLists.find((l) => l.id === selectedListId) ??
      accountLists.find((l) => l.isDefault) ??
      accountLists[0]
    )
  }, [accountLists, selectedListId])

  const isFixtureMode =
    !isSignedIn && activeFixture !== null && guestStore.shoppingList.items.length === 0

  // Map guest items + live catalog offers
  const guestMappedItems = useMemo<ShoppingItemView[]>(() => {
    if (isFixtureMode && activeFixture) {
      if (fixtureState.items !== null) {
        return fixtureState.items
      }
      return mapFixtureShoppingItems(getCatalogFixture(activeFixture).shoppingItems)
    }

    const liveOffers = guestOffersQuery.data?.items ?? []
    const offerById = new Map<string, PublicOfferDto>(liveOffers.map((o) => [o.offerId, o]))
    const offerByProductId = new Map<string, PublicOfferDto>()
    for (const o of liveOffers) {
      if (!offerByProductId.has(o.product.id)) {
        offerByProductId.set(o.product.id, o)
      }
    }
    const catalogLoaded = !isOffline && guestOffersQuery.isSuccess

    return guestStore.shoppingList.items.map((item) => {
      if (item.kind === 'custom') {
        return {
          id: item.localId,
          kind: 'custom',
          offerId: null,
          productId: null,
          name: item.customLabel ?? (locale === 'en' ? 'Custom item' : 'Barang sendiri'),
          brand: null,
          sizeLabel: null,
          storeName: null,
          quantity: item.quantity,
          unitLabel: item.unitLabel,
          checked: item.checked,
          note: item.note,
          status: 'current',
          shelfAmount: null,
          memberAmount: null,
          memberRequired: false,
          multiBuyQuantity: null,
          multiBuyTotal: null,
          quantityLimit: null,
          lastSeenPrice: null,
        }
      }

      const matchedOffer =
        (item.offerId ? offerById.get(item.offerId) : undefined) ??
        (item.productId ? offerByProductId.get(item.productId) : undefined)

      const snap = item.displaySnapshot
      const prod = matchedOffer?.product
      const brand = prod?.brand ?? snap?.brand ?? null
      const baseName = prod?.name ?? snap?.name ?? item.productId ?? item.offerId ?? ''
      const displayName = brand ? `${brand} ${baseName}` : baseName
      const sizeLabel = prod
        ? [prod.sizeLabel, prod.packLabel, prod.variant].filter(Boolean).join(' · ') || null
        : (snap?.sizeLabel ?? null)

      if (matchedOffer && !isOffline) {
        const { shelfAmount, memberAmount } = splitPrices(matchedOffer.prices)
        const status: ShoppingItemStatus = activeFixture === 'stale' ? 'stale' : 'current'
        return {
          id: item.localId,
          kind: item.kind,
          offerId: matchedOffer.offerId,
          productId: matchedOffer.product.id,
          name: displayName,
          brand,
          sizeLabel,
          storeName: matchedOffer.storeName,
          quantity: item.quantity,
          unitLabel: item.unitLabel,
          checked: item.checked,
          note: item.note,
          status,
          shelfAmount: status === 'current' ? shelfAmount : null,
          memberAmount: status === 'current' ? memberAmount : null,
          memberRequired: matchedOffer.memberRequired,
          multiBuyQuantity: matchedOffer.multiBuyQuantity,
          multiBuyTotal: matchedOffer.multiBuyTotal,
          quantityLimit: matchedOffer.quantityLimit,
          lastSeenPrice: shelfAmount ?? memberAmount ?? snap?.lastSeenPrice ?? null,
        }
      }

      const inferredStatus: ShoppingItemStatus = isOffline
        ? 'unknown'
        : catalogLoaded && item.kind === 'offer'
          ? 'expired'
          : 'unknown'

      return {
        id: item.localId,
        kind: item.kind,
        offerId: item.offerId ?? null,
        productId: item.productId ?? null,
        name: displayName,
        brand,
        sizeLabel,
        storeName: snap?.storeName ?? null,
        quantity: item.quantity,
        unitLabel: item.unitLabel,
        checked: item.checked,
        note: item.note,
        status: inferredStatus,
        shelfAmount: null,
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
        lastSeenPrice: snap?.lastSeenPrice ?? null,
      }
    })
  }, [
    activeFixture,
    fixtureState.items,
    guestOffersQuery.data?.items,
    guestOffersQuery.isSuccess,
    guestStore.shoppingList.items,
    isFixtureMode,
    isOffline,
    locale,
  ])

  const viewItems = useMemo<ShoppingItemView[]>(() => {
    if (isSignedIn) {
      return (activeAccountList?.items ?? []).map((item) => mapAccountItemToView(item, locale))
    }
    return guestMappedItems
  }, [activeAccountList?.items, guestMappedItems, isSignedIn, locale])

  const summary = useMemo(() => computeShoppingSummary(viewItems.map(toSummaryInput)), [viewItems])
  const lineSummaryById = useMemo(
    () => new Map(summary.lines.map((line) => [line.itemId, line])),
    [summary.lines]
  )

  const storeGroups = useMemo<ShoppingGroupView[]>(() => {
    const otherLabel = t('shopping.otherStoreGroup')
    const grouped = new Map<string, ShoppingItemView[]>()

    for (const item of viewItems) {
      const storeKey = item.storeName?.trim() || '__other__'
      const bucket = grouped.get(storeKey)
      if (bucket) {
        bucket.push(item)
      } else {
        grouped.set(storeKey, [item])
      }
    }

    const groups: ShoppingGroupView[] = []
    for (const [key, items] of grouped.entries()) {
      const sortedItems = [...items].sort((a, b) => Number(a.checked) - Number(b.checked))
      const hasUnchecked = sortedItems.some((item) => !item.checked)
      groups.push({
        key,
        storeLabel: key === '__other__' ? otherLabel : key,
        hasUnchecked,
        items: sortedItems,
      })
    }

    // Unchecked groups above fully-checked groups; custom/other stays after named stores within same tier
    return groups.sort((a, b) => {
      if (a.hasUnchecked !== b.hasUnchecked) {
        return a.hasUnchecked ? -1 : 1
      }
      if (a.key === '__other__' && b.key !== '__other__') return 1
      if (b.key === '__other__' && a.key !== '__other__') return -1
      return 0
    })
  }, [t, viewItems])

  // Signed-in mutations
  const createListMutation = useMutation({
    mutationFn: async (name: string) =>
      apiRequest({
        method: 'post',
        path: '/account/lists',
        body: { name },
      }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: ['account', 'lists'] })
      setSelectedListId(res.list.id)
    },
  })

  const renameListMutation = useMutation({
    mutationFn: async (input: { listId: string; name: string; expectedVersion: number }) =>
      apiRequest({
        method: 'patch',
        path: '/account/lists/{listId}',
        pathParams: { listId: input.listId },
        body: { name: input.name, expectedVersion: input.expectedVersion },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account', 'lists'] })
    },
  })

  const deleteListMutation = useMutation({
    mutationFn: async (listId: string) =>
      apiRequest({
        method: 'delete',
        path: '/account/lists/{listId}',
        pathParams: { listId },
      }),
    onSuccess: async () => {
      setSelectedListId(null)
      await queryClient.invalidateQueries({ queryKey: ['account', 'lists'] })
    },
  })

  const addAccountItemMutation = useMutation({
    mutationFn: async (input: { listId: string; customLabel: string; quantity?: number }) =>
      apiRequest({
        method: 'post',
        path: '/account/lists/{listId}/items',
        pathParams: { listId: input.listId },
        body: {
          kind: 'custom',
          customLabel: input.customLabel,
          quantity: input.quantity ?? 1,
        },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account', 'lists'] })
    },
  })

  const patchAccountItemMutation = useMutation({
    mutationFn: async (input: {
      listId: string
      itemId: string
      customLabel?: string
      quantity?: number
      unitLabel?: string | null
      checked?: boolean
      note?: string | null
      expectedVersion?: number
    }) =>
      apiRequest({
        method: 'patch',
        path: '/account/lists/{listId}/items/{itemId}',
        pathParams: { listId: input.listId, itemId: input.itemId },
        body: {
          customLabel: input.customLabel,
          quantity: input.quantity,
          unitLabel: input.unitLabel,
          checked: input.checked,
          note: input.note,
          expectedVersion: input.expectedVersion,
        },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account', 'lists'] })
    },
  })

  const deleteAccountItemMutation = useMutation({
    mutationFn: async (input: { listId: string; itemId: string }) =>
      apiRequest({
        method: 'delete',
        path: '/account/lists/{listId}/items/{itemId}',
        pathParams: { listId: input.listId, itemId: input.itemId },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account', 'lists'] })
    },
  })

  const handleMutationError = async (error: unknown) => {
    if (error instanceof ApiError && error.status === 409) {
      await queryClient.invalidateQueries({ queryKey: ['account', 'lists'] })
      setActionError(
        locale === 'en'
          ? 'This list was updated elsewhere. Reloaded latest items.'
          : 'Daftar ini diperbarui di tempat lain. Data terbaru telah dimuat ulang.'
      )
      return
    }
    setActionError(
      locale === 'en'
        ? 'Could not save changes. Please try again.'
        : 'Belum dapat menyimpan perubahan. Coba lagi.'
    )
  }

  const updateFixtureItems = (updater: (prev: ShoppingItemView[]) => ShoppingItemView[]) => {
    setFixtureState((prev) => {
      const base = prev.items ?? viewItems
      return {
        key: activeFixture,
        items: updater(base),
      }
    })
  }

  const handleAddCustomSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const cleaned = customDraft.trim().replace(/\s+/g, ' ')
    if (!cleaned) {
      return
    }
    setActionError(null)

    if (isSignedIn && activeAccountList) {
      try {
        await addAccountItemMutation.mutateAsync({
          listId: activeAccountList.id,
          customLabel: cleaned,
        })
        setCustomDraft('')
      } catch (error) {
        await handleMutationError(error)
      }
      return
    }

    if (isFixtureMode) {
      updateFixtureItems((prev) => [
        {
          id: `fixture-custom-${Date.now()}`,
          kind: 'custom',
          offerId: null,
          productId: null,
          name: cleaned,
          brand: null,
          sizeLabel: null,
          storeName: null,
          quantity: 1,
          unitLabel: null,
          checked: false,
          note: null,
          status: 'current',
          shelfAmount: null,
          memberAmount: null,
          memberRequired: false,
          multiBuyQuantity: null,
          multiBuyTotal: null,
          quantityLimit: null,
          lastSeenPrice: null,
        },
        ...prev,
      ])
      setCustomDraft('')
      return
    }

    const res = addGuestCustomShoppingItem({ customLabel: cleaned })
    if (res.status === 'added') {
      setCustomDraft('')
    } else if (res.status === 'limit') {
      setActionError(
        locale === 'en'
          ? 'Shopping list limit (200 items) reached.'
          : 'Batas maksimal 200 item belanja sudah tercapai.'
      )
    }
  }

  const handleToggleChecked = async (item: ShoppingItemView) => {
    const nextChecked = !item.checked
    setActionError(null)
    setLiveAnnouncement(
      nextChecked
        ? t('shopping.checkedAnnouncement', { name: item.name })
        : t('shopping.uncheckedAnnouncement', { name: item.name })
    )

    if (isSignedIn && activeAccountList) {
      try {
        await patchAccountItemMutation.mutateAsync({
          listId: activeAccountList.id,
          itemId: item.id,
          checked: nextChecked,
          expectedVersion: item.version,
        })
      } catch (error) {
        await handleMutationError(error)
      }
      return
    }

    if (isFixtureMode) {
      updateFixtureItems((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, checked: nextChecked } : row))
      )
      return
    }

    updateGuestShoppingItem(item.id, { checked: nextChecked })
  }

  const handleStepQuantity = async (item: ShoppingItemView, delta: -1 | 1) => {
    const nextQty = Math.max(1, Math.min(999, item.quantity + delta))
    if (nextQty === item.quantity) {
      return
    }
    setActionError(null)

    if (isSignedIn && activeAccountList) {
      try {
        await patchAccountItemMutation.mutateAsync({
          listId: activeAccountList.id,
          itemId: item.id,
          quantity: nextQty,
          expectedVersion: item.version,
        })
      } catch (error) {
        await handleMutationError(error)
      }
      return
    }

    if (isFixtureMode) {
      updateFixtureItems((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, quantity: nextQty } : row))
      )
      return
    }

    updateGuestShoppingItem(item.id, { quantity: nextQty })
  }

  const handleDeleteItem = async (item: ShoppingItemView) => {
    setActionError(null)

    if (isSignedIn && activeAccountList) {
      try {
        await deleteAccountItemMutation.mutateAsync({
          listId: activeAccountList.id,
          itemId: item.id,
        })
      } catch (error) {
        await handleMutationError(error)
      }
      return
    }

    if (isFixtureMode) {
      updateFixtureItems((prev) => prev.filter((row) => row.id !== item.id))
      return
    }

    removeGuestShoppingItem(item.id)
  }

  const handleSaveCustomEdit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editingItem) {
      return
    }
    const cleaned = editLabel.trim().replace(/\s+/g, ' ')
    if (!cleaned) {
      return
    }
    const qty = Math.max(1, Math.min(999, Math.floor(editQty || 1)))
    const unit = editUnit.trim() || null
    const note = editNote.trim() || null
    setActionError(null)

    if (isSignedIn && activeAccountList) {
      try {
        await patchAccountItemMutation.mutateAsync({
          listId: activeAccountList.id,
          itemId: editingItem.id,
          customLabel: cleaned,
          quantity: qty,
          unitLabel: unit,
          note,
          expectedVersion: editingItem.version,
        })
        setEditingItem(null)
      } catch (error) {
        await handleMutationError(error)
      }
      return
    }

    if (isFixtureMode) {
      updateFixtureItems((prev) =>
        prev.map((row) =>
          row.id === editingItem.id
            ? { ...row, name: cleaned, quantity: qty, unitLabel: unit, note }
            : row
        )
      )
      setEditingItem(null)
      return
    }

    updateGuestShoppingItem(editingItem.id, {
      customLabel: cleaned,
      quantity: qty,
      unitLabel: unit,
      note,
    })
    setEditingItem(null)
  }

  const handleClearAll = async () => {
    setActionError(null)
    if (isSignedIn && activeAccountList) {
      try {
        await Promise.all(
          activeAccountList.items.map((row) =>
            deleteAccountItemMutation.mutateAsync({
              listId: activeAccountList.id,
              itemId: row.id,
            })
          )
        )
        setClearAllOpen(false)
      } catch (error) {
        await handleMutationError(error)
      }
      return
    }

    if (isFixtureMode) {
      updateFixtureItems(() => [])
      setClearAllOpen(false)
      return
    }

    clearGuestShoppingList()
    setClearAllOpen(false)
  }

  const handleCopyWhatsApp = async () => {
    const text = formatShoppingListForWhatsApp({
      listTitle: activeAccountList?.name ?? t('shopping.title'),
      groups: storeGroups.map((g) => ({
        storeLabel: g.storeLabel,
        items: g.items.map((item) => ({
          id: item.id,
          name: item.name,
          kind: item.kind,
          quantity: item.quantity,
          unitLabel: item.unitLabel,
          checked: item.checked,
          status: item.status,
          memberRequired: item.memberRequired,
          multiBuyQuantity: item.multiBuyQuantity,
          quantityLimit: item.quantityLimit,
          note: item.note,
        })),
      })),
      summary,
      locale,
    })

    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text)
      }
      setCopyToast(true)
    } catch {
      setActionError(
        locale === 'en' ? 'Could not copy to clipboard.' : 'Tidak dapat menyalin ke clipboard.'
      )
    }
  }

  const handleCreateList = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const cleaned = createListName.trim()
    if (!cleaned) {
      return
    }
    try {
      await createListMutation.mutateAsync(cleaned)
      setCreateListName('')
      setCreateListOpen(false)
    } catch (error) {
      await handleMutationError(error)
    }
  }

  const handleRenameList = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!renamingList) {
      return
    }
    const cleaned = renameDraft.trim()
    if (!cleaned) {
      return
    }
    try {
      await renameListMutation.mutateAsync({
        listId: renamingList.id,
        name: cleaned,
        expectedVersion: renamingList.version,
      })
      setRenamingList(null)
    } catch (error) {
      await handleMutationError(error)
    }
  }

  const handleDeleteList = async () => {
    if (!deletingList || deletingList.isDefault) {
      return
    }
    try {
      await deleteListMutation.mutateAsync(deletingList.id)
      setDeletingList(null)
    } catch (error) {
      await handleMutationError(error)
    }
  }

  const totalItems = viewItems.length
  const checkedItems = viewItems.filter((item) => item.checked).length
  const showAccountLoading = isSignedIn && accountListsQuery.isPending
  const showAccountError = isSignedIn && accountListsQuery.isError

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">
            {t('shopping.title')}
          </h1>
          <p className="text-sm text-ink-2">{t('shopping.subtitle')}</p>
        </div>

        {isSignedIn ? (
          <button
            type="button"
            onClick={() => setCreateListOpen(true)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2"
          >
            <FolderPlus className="h-4 w-4" aria-hidden="true" />
            <span>{t('shopping.createList')}</span>
          </button>
        ) : null}
      </header>

      {/* Signed-in List Switcher when >1 list exists */}
      {isSignedIn && accountLists.length > 1 && activeAccountList ? (
        <section
          aria-label={t('shopping.listSwitcherLabel')}
          className="space-y-2 rounded-2xl border border-line-2 bg-surface p-3"
        >
          <div className="flex flex-wrap items-center gap-2" role="tablist">
            {accountLists.map((list) => {
              const selected = list.id === activeAccountList.id
              return (
                <button
                  key={list.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setSelectedListId(list.id)}
                  className={cn(
                    'inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 text-xs font-bold transition-colors',
                    selected
                      ? 'bg-berry text-white'
                      : 'border border-line-control bg-surface text-ink hover:bg-surface-2'
                  )}
                >
                  <span>{list.name}</span>
                  <span className="tabular-nums opacity-80">({list.items.length})</span>
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
            <button
              type="button"
              onClick={() => setRenamingList(activeAccountList)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-ink-2 hover:bg-surface-2 hover:text-ink"
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('shopping.renameList')}</span>
            </button>
            {!activeAccountList.isDefault ? (
              <button
                type="button"
                onClick={() => setDeletingList(activeAccountList)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-berry-deep hover:bg-berry-soft"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t('shopping.deleteList')}</span>
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      {/* Polite screen reader announcement for auto-sink reorder */}
      <div aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </div>

      {storageError ? (
        <div
          role="status"
          className="rounded-xl border border-warn-ink/30 bg-warn-soft px-4 py-3 text-sm font-semibold text-warn-ink"
        >
          {locale === 'en'
            ? 'Device storage is full or restricted. Some changes could not be saved locally.'
            : 'Penyimpanan perangkat penuh atau dibatasi. Sebagian perubahan tidak dapat disimpan secara lokal.'}
        </div>
      ) : null}

      {isOffline ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-warn-ink/30 bg-warn-soft px-4 py-3 text-sm font-semibold text-warn-ink"
        >
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('states.offline.body')}</span>
        </div>
      ) : null}

      {actionError ? (
        <div
          role="alert"
          className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm font-semibold text-danger"
        >
          {actionError}
        </div>
      ) : null}

      {showAccountLoading ? (
        <StatePanel state="loading" skeletonCount={3} />
      ) : showAccountError ? (
        <StatePanel
          state={classifyApiError(accountListsQuery.error)}
          retryAfterSeconds={
            accountListsQuery.error instanceof ApiError
              ? accountListsQuery.error.retryAfterSeconds
              : null
          }
          onRetry={() => {
            void accountListsQuery.refetch()
          }}
        />
      ) : (
        <>
          <ShoppingSummaryCard
            totalItems={totalItems}
            checkedItems={checkedItems}
            summary={summary}
            locale={locale}
          />

          {/* Always-available Add Custom Item Form */}
          <form
            onSubmit={(e) => {
              void handleAddCustomSubmit(e)
            }}
            className="rounded-2xl border border-line-2 bg-surface p-4"
          >
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <label htmlFor="shopping-custom-input" className="sr-only">
                {t('shopping.customPlaceholder')}
              </label>
              <input
                id="shopping-custom-input"
                type="text"
                value={customDraft}
                onChange={(e) => setCustomDraft(e.target.value)}
                placeholder={t('shopping.customPlaceholder')}
                maxLength={120}
                className="min-h-[48px] flex-1 rounded-xl border border-line-control bg-bg px-3.5 text-base font-medium text-ink placeholder:text-ink-3"
              />
              <button
                type="submit"
                disabled={addAccountItemMutation.isPending}
                className="inline-flex min-h-[48px] min-w-[44px] items-center justify-center gap-2 rounded-xl bg-berry px-5 text-sm font-bold text-white transition-colors hover:bg-berry-deep disabled:opacity-60"
              >
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('shopping.addCustomItem')}</span>
              </button>
            </div>
          </form>

          {totalItems === 0 ? (
            <section className="flex flex-col items-center rounded-2xl border border-line-2 bg-surface px-6 py-8 text-center">
              <QilaDecoration size={80} />
              <h2 className="mt-3 font-display text-xl font-bold text-ink">
                {t('shopping.emptyTitle')}
              </h2>
              <p className="mt-2 max-w-md text-sm text-ink-2">{t('shopping.emptyBody')}</p>
              <Link
                to="/promos"
                className="mt-5 inline-flex min-h-[44px] items-center rounded-xl bg-berry px-5 text-sm font-bold text-white hover:bg-berry-deep"
              >
                {t('home.seeAllPromos')}
              </Link>
            </section>
          ) : (
            <div className="space-y-5">
              {storeGroups.map((group) => (
                <section
                  key={group.key}
                  aria-label={group.storeLabel}
                  className="space-y-2.5 rounded-2xl border border-line-2 bg-surface p-4"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-line pb-2.5">
                    <h2 className="inline-flex items-center gap-2 font-display text-lg font-bold text-ink">
                      <Store className="h-4 w-4 text-ink-3" aria-hidden="true" />
                      <span>{group.storeLabel}</span>
                    </h2>
                    <span className="tabular-nums text-xs font-bold text-ink-3">
                      {group.items.filter((i) => i.checked).length} / {group.items.length}
                    </span>
                  </div>

                  <ul className="divide-y divide-line">
                    {group.items.map((item) => {
                      const lineResult = lineSummaryById.get(item.id)
                      const isNonCurrent =
                        item.kind !== 'custom' &&
                        (item.status === 'expired' ||
                          item.status === 'stale' ||
                          item.status === 'withdrawn' ||
                          item.status === 'hidden')
                      const multiBuy =
                        item.multiBuyQuantity && (item.shelfAmount ?? item.memberAmount)
                          ? computeMultiBuyPricing(
                              (item.shelfAmount ?? item.memberAmount)!,
                              item.multiBuyQuantity,
                              item.multiBuyTotal
                            )
                          : null

                      return (
                        <li
                          key={item.id}
                          className={cn(
                            'flex flex-col gap-3 py-3 transition-colors sm:flex-row sm:items-center sm:justify-between',
                            item.checked && 'rounded-xl bg-surface-2/70 px-3 opacity-80'
                          )}
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            {item.kind !== 'custom' && item.productId ? (
                              <Link
                                to="/products/$productId"
                                params={{ productId: item.productId }}
                                className={cn(
                                  'inline-flex min-h-[44px] items-center font-bold text-ink hover:text-berry-deep',
                                  item.checked && 'line-through text-ink-2'
                                )}
                              >
                                <span>{item.name}</span>
                              </Link>
                            ) : item.kind === 'custom' ? (
                              <button
                                type="button"
                                onClick={() => setEditingItem(item)}
                                className={cn(
                                  'inline-flex min-h-[44px] items-center gap-1.5 text-left font-bold text-ink hover:text-berry-deep',
                                  item.checked && 'line-through text-ink-2'
                                )}
                              >
                                <span>{item.name}</span>
                                <Edit3
                                  className="h-3.5 w-3.5 shrink-0 text-ink-3"
                                  aria-hidden="true"
                                />
                              </button>
                            ) : (
                              <p
                                className={cn(
                                  'font-bold text-ink',
                                  item.checked && 'line-through text-ink-2'
                                )}
                              >
                                {item.name}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              {item.sizeLabel ? (
                                <span className="font-medium text-ink-3">{item.sizeLabel}</span>
                              ) : null}

                              {item.kind === 'custom' ? (
                                <span className="font-semibold text-ink-3">
                                  {t('common.priceUnavailable')}
                                </span>
                              ) : isNonCurrent ? (
                                <>
                                  {item.lastSeenPrice ? (
                                    <PriceDisplay
                                      amount={item.lastSeenPrice}
                                      locale={locale}
                                      size="sm"
                                      muted
                                    />
                                  ) : (
                                    <span className="font-semibold text-ink-3">
                                      {t('common.priceUnavailable')}
                                    </span>
                                  )}
                                  {item.status === 'expired' ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2.5 py-0.5 font-bold text-warn-ink">
                                      <Archive className="h-3 w-3" aria-hidden="true" />
                                      <span>{t('states.expired.shoppingBadge')}</span>
                                    </span>
                                  ) : item.status === 'withdrawn' ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-danger-soft px-2.5 py-0.5 font-bold text-danger">
                                      <Ban className="h-3 w-3" aria-hidden="true" />
                                      <span>{t('states.withdrawn.shoppingBadge')}</span>
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2.5 py-0.5 font-bold text-warn-ink">
                                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                      <span>{t('states.stale.badge')}</span>
                                    </span>
                                  )}
                                </>
                              ) : item.status === 'current' ? (
                                <>
                                  {lineResult?.lineSubtotalIdr ? (
                                    <PriceDisplay
                                      amount={lineResult.lineSubtotalIdr}
                                      locale={locale}
                                      size="sm"
                                      muted={item.checked}
                                    />
                                  ) : (
                                    <span className="font-semibold text-ink-3">
                                      {t('common.priceUnavailable')}
                                    </span>
                                  )}
                                  {item.memberRequired ? (
                                    <span className="rounded-full bg-berry-soft px-2 py-0.5 font-bold text-berry-deep">
                                      {t('truth.memberOnly')}
                                    </span>
                                  ) : null}
                                  {multiBuy && item.multiBuyQuantity ? (
                                    <span className="rounded-full bg-surface-2 px-2 py-0.5 font-bold text-ink-2">
                                      {t('truth.multiBuy', {
                                        qty: item.multiBuyQuantity,
                                        total: `Rp ${formatIdr(multiBuy.bundleTotalIdr, locale)}`,
                                      })}
                                    </span>
                                  ) : null}
                                  {item.quantityLimit ? (
                                    <span className="rounded-full bg-warn-soft px-2 py-0.5 font-bold text-warn-ink">
                                      {t('truth.quantityLimit', {
                                        limit: item.quantityLimit,
                                        unit: item.unitLabel ?? 'pcs',
                                      })}
                                    </span>
                                  ) : null}
                                </>
                              ) : (
                                <span className="font-semibold text-ink-3">
                                  {t('common.priceUnavailable')}
                                </span>
                              )}
                            </div>

                            {lineResult &&
                            lineResult.unpricedQuantity > 0 &&
                            item.status === 'current' &&
                            item.kind !== 'custom' ? (
                              <p className="text-xs font-semibold text-warn-ink">
                                {t('truth.quantityOverflow', {
                                  over: lineResult.unpricedQuantity,
                                  unit: item.unitLabel ?? 'pcs',
                                })}
                              </p>
                            ) : null}

                            {item.note ? (
                              <p className="text-xs font-medium text-ink-2">{item.note}</p>
                            ) : null}
                          </div>

                          {/* Stepper + Delete + Check circle */}
                          <div className="flex shrink-0 items-center justify-end gap-2">
                            <div
                              aria-label={t('shopping.quantityLabel')}
                              className="inline-flex items-center rounded-xl border border-line-control bg-bg"
                            >
                              <button
                                type="button"
                                disabled={item.quantity <= 1}
                                onClick={() => {
                                  void handleStepQuantity(item, -1)
                                }}
                                aria-label={`${t('shopping.decreaseQty')} ${item.name}`}
                                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-l-xl text-ink hover:bg-surface-2 disabled:opacity-40"
                              >
                                <Minus className="h-4 w-4" aria-hidden="true" />
                              </button>
                              <span className="min-w-[2.25rem] text-center tabular-nums text-sm font-extrabold text-ink">
                                {item.quantity}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  void handleStepQuantity(item, 1)
                                }}
                                aria-label={`${t('shopping.increaseQty')} ${item.name}`}
                                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-r-xl text-ink hover:bg-surface-2"
                              >
                                <Plus className="h-4 w-4" aria-hidden="true" />
                              </button>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                void handleDeleteItem(item)
                              }}
                              aria-label={`${t('common.delete')} ${item.name}`}
                              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink-2 hover:bg-berry-soft hover:text-berry-deep"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>

                            <button
                              type="button"
                              aria-pressed={item.checked}
                              aria-label={`${item.checked ? t('shopping.markUnchecked') : t('shopping.markChecked')} ${item.name}`}
                              onClick={() => {
                                void handleToggleChecked(item)
                              }}
                              className={cn(
                                'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border-2 transition-colors',
                                item.checked
                                  ? 'border-emerald bg-emerald text-white'
                                  : 'border-line-control bg-surface text-transparent hover:border-emerald'
                              )}
                            >
                              <Check className="h-5 w-5" aria-hidden="true" />
                            </button>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              ))}

              {/* Bottom utilities */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    void handleCopyWhatsApp()
                  }}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-soft px-4 text-sm font-bold text-emerald-ink hover:bg-emerald-soft/80"
                >
                  <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {copyToast ? t('shopping.copiedWhatsApp') : t('shopping.copyWhatsApp')}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setClearAllOpen(true)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-berry-soft px-4 text-sm font-bold text-berry-deep hover:bg-berry-soft/80"
                >
                  <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{t('shopping.clearAll')}</span>
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Clear all confirmation modal */}
      <ModalDialog
        open={clearAllOpen}
        onClose={() => setClearAllOpen(false)}
        title={t('shopping.clearAllTitle')}
        description={t('shopping.clearAllBody')}
      >
        <div className="flex flex-wrap justify-end gap-2.5">
          <button
            type="button"
            onClick={() => setClearAllOpen(false)}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={() => {
              void handleClearAll()
            }}
            className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-4 text-sm font-bold text-white hover:bg-berry-deep"
          >
            {t('shopping.clearAll')}
          </button>
        </div>
      </ModalDialog>

      {/* Custom item inline edit modal (render-phase mirror drafts) */}
      <ModalDialog
        open={editingItem !== null}
        onClose={() => setEditingItem(null)}
        title={locale === 'en' ? 'Edit custom item' : 'Ubah barang sendiri'}
      >
        <form
          onSubmit={(e) => {
            void handleSaveCustomEdit(e)
          }}
          className="space-y-4"
        >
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
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-bg px-3 text-base font-medium text-ink"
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
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-bg px-3 text-base font-medium text-ink"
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
                onChange={(e) => setEditUnit(e.target.value)}
                placeholder="pcs / kg"
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-bg px-3 text-base font-medium text-ink"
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
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-bg px-3 text-base font-medium text-ink"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setEditingItem(null)}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-5 text-sm font-bold text-white hover:bg-berry-deep"
            >
              {t('common.save')}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Signed-in create list modal */}
      <ModalDialog
        open={createListOpen}
        onClose={() => setCreateListOpen(false)}
        title={t('shopping.createList')}
      >
        <form
          onSubmit={(e) => {
            void handleCreateList(e)
          }}
          className="space-y-4"
        >
          <input
            type="text"
            required
            value={createListName}
            onChange={(e) => setCreateListName(e.target.value)}
            placeholder={locale === 'en' ? 'List name…' : 'Nama daftar…'}
            aria-label={t('shopping.createList')}
            className="min-h-[44px] w-full rounded-xl border border-line-control bg-bg px-3 text-base font-medium text-ink"
          />
          <div className="flex flex-wrap justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setCreateListOpen(false)}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-5 text-sm font-bold text-white hover:bg-berry-deep"
            >
              {t('common.save')}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Signed-in rename list modal */}
      <ModalDialog
        open={renamingList !== null}
        onClose={() => setRenamingList(null)}
        title={t('shopping.renameList')}
      >
        <form
          onSubmit={(e) => {
            void handleRenameList(e)
          }}
          className="space-y-4"
        >
          <input
            type="text"
            required
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            aria-label={t('shopping.renameList')}
            className="min-h-[44px] w-full rounded-xl border border-line-control bg-bg px-3 text-base font-medium text-ink"
          />
          <div className="flex flex-wrap justify-end gap-2.5">
            <button
              type="button"
              onClick={() => setRenamingList(null)}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-5 text-sm font-bold text-white hover:bg-berry-deep"
            >
              {t('common.save')}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Signed-in delete non-default list modal */}
      <ModalDialog
        open={deletingList !== null}
        onClose={() => setDeletingList(null)}
        title={t('shopping.deleteList')}
        description={deletingList?.name}
      >
        <div className="flex flex-wrap justify-end gap-2.5">
          <button
            type="button"
            onClick={() => setDeletingList(null)}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={() => {
              void handleDeleteList()
            }}
            className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-4 text-sm font-bold text-white hover:bg-berry-deep"
          >
            {t('common.delete')}
          </button>
        </div>
      </ModalDialog>
    </div>
  )
}
