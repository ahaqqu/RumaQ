import { useMemo, useState } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Copy,
  FolderPlus,
  Package,
  Plus,
  ShoppingBasket,
  Store,
  Trash2,
  WifiOff,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { GuestDeviceLine } from '../../components/GuestDeviceLine'
import { InputBar } from '../../components/InputBar'
import { PersonalSegment } from '../../components/PersonalSegment'
import { PromosCta } from '../../components/PromosCta'
import { QilaDecoration } from '../../components/QilaDecoration'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import { getCatalogFixture } from '../../fixtures/catalog-fixtures'
import type { FixtureKey } from '../../fixtures/types'
import type { AppLocale } from '../../i18n'
import { accountListsQueryOptions, accountMeQueryOptions } from '../../lib/account-queries'
import { householdQueryOptions } from '../../lib/household-queries'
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
import { computeShoppingSummary } from '../../lib/truth-formatters'
import { ShoppingItemRow } from './ShoppingItemRow'
import { ShoppingListSwitcher } from './ShoppingListSwitcher'
import { ShoppingModals } from './ShoppingModals'
import { ShoppingSummaryCard } from './ShoppingSummaryCard'
import { formatShoppingListForWhatsApp } from './WhatsAppExport'
import {
  buildGuestShoppingViews,
  groupShoppingItems,
  mapAccountItemToView,
  mapFixtureShoppingItems,
  toSummaryInput,
  type AccountList,
  type ProductOffersLookupState,
  type ShoppingItemView,
} from './shopping-view'

export type { ShoppingItemView } from './shopping-view'

const GUEST_HYDRATION_PRODUCT_LIMIT = 10
const GUEST_HYDRATION_FALLBACK_LIMIT = 50

export function ShoppingPage() {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const { regionId, activeFixture } = useAppShell()
  const queryClient = useQueryClient()

  const { store: guestStore, storageError } = useGuestStore()

  const [customDraft, setCustomDraft] = useState('')
  const [selectedListId, setSelectedListId] = useState<string | null>(null)
  const [liveAnnouncement, setLiveAnnouncement] = useState('')
  const [copyToast, setCopyToast] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)

  const [clearAllOpen, setClearAllOpen] = useState(false)
  const [createListOpen, setCreateListOpen] = useState(false)
  const [renamingList, setRenamingList] = useState<AccountList | null>(null)
  const [deletingList, setDeletingList] = useState<AccountList | null>(null)
  const [editingItem, setEditingItem] = useState<ShoppingItemView | null>(null)

  // Render-phase mirror for fixture shopping state (zero setState-in-effect)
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

  // Strictly gated on isSignedIn (accountMeQueryOptions skips guests via hasSignedInHint(), #1073).
  const householdQuery = useQuery({
    ...householdQueryOptions(),
    enabled: isSignedIn,
    retry: false,
  })
  const isPantryEnabled = Boolean(
    isSignedIn &&
    householdQuery.data?.modules.some((mod) => mod.moduleKey === 'pantry' && mod.enabled)
  )

  const navigatorOffline = typeof navigator !== 'undefined' && navigator.onLine === false
  const isFixtureMode =
    !isSignedIn && activeFixture !== null && guestStore.shoppingList.items.length === 0

  // A1: Per-unique-productId hydration with server-valid limit (<=50)
  const uniqueGuestProductIds = useMemo(() => {
    if (isSignedIn || isFixtureMode) {
      return []
    }
    const ids = new Set<string>()
    for (const item of guestStore.shoppingList.items) {
      if ((item.kind === 'offer' || item.kind === 'product') && item.productId) {
        ids.add(item.productId)
      }
    }
    return [...ids]
  }, [guestStore.shoppingList.items, isFixtureMode, isSignedIn])

  const hasGuestOfferWithoutProductId = useMemo(
    () =>
      !isSignedIn &&
      !isFixtureMode &&
      guestStore.shoppingList.items.some((item) => item.kind === 'offer' && !item.productId),
    [guestStore.shoppingList.items, isFixtureMode, isSignedIn]
  )

  const guestProductQueries = useQueries({
    queries: uniqueGuestProductIds.map((productId) => ({
      ...publicOffersQueryOptions({
        regionId,
        productId,
        limit: GUEST_HYDRATION_PRODUCT_LIMIT,
      }),
      enabled: !isSignedIn && !navigatorOffline && !isFixtureMode,
    })),
  })

  const guestFallbackOffersQuery = useQuery({
    ...publicOffersQueryOptions({
      regionId,
      limit: GUEST_HYDRATION_FALLBACK_LIMIT,
    }),
    enabled: !isSignedIn && !navigatorOffline && !isFixtureMode && hasGuestOfferWithoutProductId,
  })

  const isOffline =
    activeFixture === 'offline' ||
    navigatorOffline ||
    (meQuery.isError && classifyApiError(meQuery.error) === 'offline') ||
    (accountListsQuery.isError && classifyApiError(accountListsQuery.error) === 'offline') ||
    guestProductQueries.some((q) => q.isError && classifyApiError(q.error) === 'offline') ||
    (guestFallbackOffersQuery.isError &&
      classifyApiError(guestFallbackOffersQuery.error) === 'offline')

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

  const offersByProductId = useMemo(() => {
    const map = new Map<string, ProductOffersLookupState>()
    uniqueGuestProductIds.forEach((productId, idx) => {
      const q = guestProductQueries[idx]
      if (q) {
        map.set(productId, { isSuccess: q.isSuccess, data: q.data })
      }
    })
    return map
  }, [guestProductQueries, uniqueGuestProductIds])

  const guestMappedItems = useMemo<ShoppingItemView[]>(() => {
    if (isFixtureMode && activeFixture) {
      return (
        fixtureState.items ??
        mapFixtureShoppingItems(getCatalogFixture(activeFixture).shoppingItems)
      )
    }
    return buildGuestShoppingViews({
      items: guestStore.shoppingList.items,
      locale,
      isOffline,
      isStaleFixture: activeFixture === 'stale',
      offersByProductId,
      fallbackOffersState: hasGuestOfferWithoutProductId
        ? {
            isSuccess: guestFallbackOffersQuery.isSuccess,
            data: guestFallbackOffersQuery.data,
          }
        : null,
    })
  }, [
    activeFixture,
    fixtureState.items,
    guestFallbackOffersQuery.data,
    guestFallbackOffersQuery.isSuccess,
    guestStore.shoppingList.items,
    hasGuestOfferWithoutProductId,
    isFixtureMode,
    isOffline,
    locale,
    offersByProductId,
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
  const storeGroups = useMemo(
    () => groupShoppingItems(viewItems, t('shopping.otherStoreGroup')),
    [t, viewItems]
  )

  const createListMutation = useMutation({
    mutationFn: async (name: string) =>
      apiRequest({ method: 'post', path: '/account/lists', body: { name } }),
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
        body: { kind: 'custom', customLabel: input.customLabel, quantity: input.quantity ?? 1 },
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
    setFixtureState((prev) => ({
      key: activeFixture,
      items: updater(prev.items ?? viewItems),
    }))
  }

  const handleAddCustomSubmit = async () => {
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

  const handleSaveCustomEdit = async (patch: {
    customLabel: string
    quantity: number
    unitLabel: string | null
    note: string | null
  }) => {
    if (!editingItem) {
      return
    }
    setActionError(null)

    if (isSignedIn && activeAccountList) {
      try {
        await patchAccountItemMutation.mutateAsync({
          listId: activeAccountList.id,
          itemId: editingItem.id,
          ...patch,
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
            ? {
                ...row,
                name: patch.customLabel,
                quantity: patch.quantity,
                unitLabel: patch.unitLabel,
                note: patch.note,
              }
            : row
        )
      )
      setEditingItem(null)
      return
    }

    updateGuestShoppingItem(editingItem.id, patch)
    setEditingItem(null)
  }

  const handleClearAll = async () => {
    setActionError(null)
    if (isSignedIn && activeAccountList) {
      try {
        await Promise.all(
          activeAccountList.items.map((row) =>
            deleteAccountItemMutation.mutateAsync({ listId: activeAccountList.id, itemId: row.id })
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

  const totalItems = viewItems.length
  const checkedItems = viewItems.filter((item) => item.checked).length
  const showAccountLoading = isSignedIn && accountListsQuery.isPending
  const showAccountError = isSignedIn && accountListsQuery.isError

  return (
    <div className="space-y-6">
      {/* First element of the tab on both segments (#997): the selected half
          is the route, so Favorit always opens with Favorit selected. */}
      <PersonalSegment />

      <header
        className={cn(
          'flex flex-wrap items-start justify-between gap-3',
          !isSignedIn && 'sr-only sm:not-sr-only'
        )}
      >
        <div className="sr-only space-y-1 sm:not-sr-only">
          <h1 className="font-display text-2xl font-bold tracking-tight text-a1-cream sm:text-3xl">
            {t('shopping.title')}
          </h1>
          <p className="text-sm text-a1-muted">{t('shopping.subtitle')}</p>
        </div>

        {isSignedIn ? (
          isPantryEnabled ? (
            <div className="ml-auto flex flex-wrap items-center gap-2 sm:ml-0">
              <Link
                to="/household/pantry"
                className="a1-secondary-cta inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-a1-gold-line-soft bg-a1-wash-on-dark px-3 text-xs font-bold text-a1-cream hover:bg-a1-wash-on-dark-strong"
              >
                <Package className="h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
                <span>{t('pantry.shortcutShopping')}</span>
              </Link>
              <button
                type="button"
                onClick={() => setCreateListOpen(true)}
                className="a1-gold-cta inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 text-xs font-bold text-a1-espresso"
              >
                <FolderPlus className="h-4 w-4" aria-hidden="true" />
                <span>{t('shopping.createList')}</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setCreateListOpen(true)}
              className="a1-gold-cta ml-auto inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 text-xs font-bold text-a1-espresso sm:ml-0"
            >
              <FolderPlus className="h-4 w-4" aria-hidden="true" />
              <span>{t('shopping.createList')}</span>
            </button>
          )
        ) : null}
      </header>

      {isSignedIn && accountLists.length > 1 && activeAccountList ? (
        <ShoppingListSwitcher
          lists={accountLists}
          activeList={activeAccountList}
          onSelectList={setSelectedListId}
          onRenameList={setRenamingList}
          onDeleteList={setDeletingList}
        />
      ) : null}

      <div aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </div>

      {storageError ? (
        <div
          role="status"
          className="a1-focus-light rounded-xl border border-warn-ink/30 bg-warn-soft px-4 py-3 text-sm font-semibold text-warn-ink"
        >
          {locale === 'en'
            ? 'Device storage is full or restricted. Some changes could not be saved locally.'
            : 'Penyimpanan perangkat penuh atau dibatasi. Sebagian perubahan tidak dapat disimpan secara lokal.'}
        </div>
      ) : null}

      {isOffline ? (
        <div
          role="status"
          className="a1-focus-light flex items-start gap-2.5 rounded-xl border border-warn-ink/30 bg-warn-soft px-4 py-3 text-sm font-semibold text-warn-ink"
        >
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('states.offline.body')}</span>
        </div>
      ) : null}

      {actionError ? (
        <div
          role="alert"
          className="a1-focus-light rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm font-semibold text-danger"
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
        <div
          className={cn(
            totalItems === 0
              ? 'a1-panel flex flex-col items-center rounded-2xl px-6 py-8 text-center text-ink'
              : 'contents space-y-6'
          )}
        >
          {totalItems === 0 ? (
            <>
              <QilaDecoration />
              <h2 className="mt-3 font-display text-xl font-bold text-ink">
                {t('shopping.emptyTitle')}
              </h2>
              <p className="mt-2 max-w-md text-sm text-ink-2">{t('shopping.emptyBody')}</p>
            </>
          ) : (
            <ShoppingSummaryCard
              totalItems={totalItems}
              checkedItems={checkedItems}
              summary={summary}
              locale={locale}
            />
          )}

          <InputBar
            id="shopping-custom-input"
            type="text"
            value={customDraft}
            onValueChange={setCustomDraft}
            onSubmit={() => {
              void handleAddCustomSubmit()
            }}
            label={t('shopping.addCustomItem')}
            showLabel
            tone={totalItems === 0 ? 'light' : 'a1'}
            placeholder={t('shopping.customPlaceholder')}
            icon={ShoppingBasket}
            submitIcon={Plus}
            submitLabel={t('shopping.addCustomItem')}
            maxLength={120}
            submitDisabled={addAccountItemMutation.isPending}
            className={totalItems === 0 ? 'mt-4' : undefined}
          />

          {totalItems === 0 ? (
            <PromosCta />
          ) : (
            <div className="space-y-5">
              {storeGroups.map((group) => (
                <section
                  key={group.key}
                  aria-label={group.storeLabel}
                  className="a1-panel space-y-2.5 rounded-2xl p-4 text-ink"
                >
                  {/* Long store names wrap inside the title; the checked/total
                      count never breaks and stays on the first line (owner
                      review 2026-12-27). */}
                  <div className="flex items-start justify-between gap-3 border-b border-a1-gold-line-mid pb-2.5">
                    <h2 className="flex min-w-0 flex-1 items-start gap-2 font-display text-lg font-bold text-ink">
                      <Store
                        className="mt-1.5 h-4 w-4 shrink-0 text-berry-deep"
                        aria-hidden="true"
                      />
                      <span className="min-w-0 wrap-break-word">{group.storeLabel}</span>
                    </h2>
                    <span className="mt-1.5 shrink-0 whitespace-nowrap tabular-nums text-xs font-bold text-ink-3">
                      {group.items.filter((i) => i.checked).length} / {group.items.length}
                    </span>
                  </div>

                  <ul className="divide-y divide-a1-gold-line-soft">
                    {group.items.map((item) => (
                      <ShoppingItemRow
                        key={item.id}
                        item={item}
                        lineResult={lineSummaryById.get(item.id)}
                        locale={locale}
                        onEditCustom={setEditingItem}
                        onStepQuantity={(row, delta) => {
                          void handleStepQuantity(row, delta)
                        }}
                        onDeleteItem={(row) => {
                          void handleDeleteItem(row)
                        }}
                        onToggleChecked={(row) => {
                          void handleToggleChecked(row)
                        }}
                      />
                    ))}
                  </ul>
                </section>
              ))}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 min-[390px]:flex-nowrap">
                <button
                  type="button"
                  onClick={() => {
                    void handleCopyWhatsApp()
                  }}
                  className="a1-gold-cta inline-flex min-h-[44px] min-w-0 items-center gap-2 rounded-xl px-3.5 text-sm font-bold text-a1-espresso"
                >
                  <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {copyToast ? t('shopping.copiedWhatsApp') : t('shopping.copyWhatsApp')}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setClearAllOpen(true)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-berry/20 bg-berry-soft px-3.5 text-sm font-bold text-berry-deep hover:bg-berry-soft/80"
                >
                  <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="whitespace-nowrap">{t('shopping.clearAll')}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Static device line (#997): the component owns the saved-item rule.
          It sits below the list and actions so the content leads on phones.
          The non-empty list wrapper uses display:contents, which drops the
          root space-y gap, so add the 24px top rhythm explicitly (owner
          refinement 2026-12-27). */}
      <GuestDeviceLine isSignedIn={isSignedIn} className="mt-6" />

      <ShoppingModals
        locale={locale}
        clearAllOpen={clearAllOpen}
        onCloseClearAll={() => setClearAllOpen(false)}
        onConfirmClearAll={() => {
          void handleClearAll()
        }}
        editingItem={editingItem}
        onCloseEditingItem={() => setEditingItem(null)}
        onSaveCustomEdit={(patch) => {
          void handleSaveCustomEdit(patch)
        }}
        createListOpen={createListOpen}
        onCloseCreateList={() => setCreateListOpen(false)}
        onCreateList={(name) => {
          void createListMutation
            .mutateAsync(name)
            .then(() => setCreateListOpen(false))
            .catch(handleMutationError)
        }}
        renamingList={renamingList}
        onCloseRenamingList={() => setRenamingList(null)}
        onRenameList={(name) => {
          if (!renamingList) return
          void renameListMutation
            .mutateAsync({
              listId: renamingList.id,
              name,
              expectedVersion: renamingList.version,
            })
            .then(() => setRenamingList(null))
            .catch(handleMutationError)
        }}
        deletingList={deletingList}
        onCloseDeletingList={() => setDeletingList(null)}
        onConfirmDeleteList={() => {
          if (!deletingList || deletingList.isDefault) return
          void deleteListMutation
            .mutateAsync(deletingList.id)
            .then(() => setDeletingList(null))
            .catch(handleMutationError)
        }}
      />
    </div>
  )
}
