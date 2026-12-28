import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Home, PackagePlus, Plus, Search, Settings, ShoppingBasket, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { ModalDialog } from '../../components/ModalDialog'
import { PersonalSegment } from '../../components/PersonalSegment'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import type { AppLocale } from '../../i18n'
import { accountListsQueryOptions, accountMeQueryOptions } from '../../lib/account-queries'
import { ApiError } from '../../lib/api-client'
import { cn } from '../../lib/cn'
import { householdQueryKey, householdQueryOptions } from '../../lib/household-queries'
import {
  PANTRY_STORAGE_LOCATIONS,
  isPantryModuleDisabledError,
  pantryItemsQueryOptions,
  pantryRootQueryKey,
  useAddPantryItemToShoppingList,
  useCreatePantryItem,
  useDeletePantryItem,
  useUpdatePantryItem,
  type PantryItemDto,
  type PantryStorageLocation,
} from '../../lib/pantry-queries'
import { PantryItemModal, type PantryItemFormValues } from './PantryItemModal'
import { PantryItemRow } from './PantryItemRow'
import {
  comparePantryItemsForDisplay,
  isExpiringOrExpiredStatus,
  stepPantryQuantityDown,
  stepPantryQuantityUp,
} from './pantry-utils'

type PantryStatusTab = 'active' | 'expiring' | 'consumed'

interface StatusAnnouncement {
  kind: 'info' | 'error'
  text: string
  showShoppingLink?: boolean
}

export function PantryPage() {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const { regionId } = useAppShell()
  const queryClient = useQueryClient()

  const [statusTab, setStatusTab] = useState<PantryStatusTab>('active')
  const [locationFilter, setLocationFilter] = useState<PantryStorageLocation | null>(null)
  const [searchText, setSearchText] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')

  const [modalOpen, setModalOpen] = useState(false)
  const [modalFormKey, setModalFormKey] = useState(0)
  const [editingItem, setEditingItem] = useState<PantryItemDto | null>(null)
  const [modalError, setModalError] = useState<string | null>(null)

  const [deleteTarget, setDeleteTarget] = useState<PantryItemDto | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const [busyItemId, setBusyItemId] = useState<string | null>(null)
  const [shoppingBusyId, setShoppingBusyId] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState<StatusAnnouncement | null>(null)

  const meQuery = useQuery({
    ...accountMeQueryOptions(),
    retry: false,
  })
  const isSignedIn = Boolean(meQuery.data)

  const householdQuery = useQuery({
    ...householdQueryOptions(),
    enabled: isSignedIn,
    retry: false,
  })

  const pantryModule = householdQuery.data?.modules.find((mod) => mod.moduleKey === 'pantry')
  const isPantryEnabled = Boolean(isSignedIn && pantryModule?.enabled)

  const apiStatus = statusTab === 'consumed' ? 'consumed' : 'active'
  const trimmedSearch = searchText.trim()

  useEffect(() => {
    if (!trimmedSearch) {
      return
    }
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmedSearch)
    }, 250)
    return () => {
      window.clearTimeout(timer)
    }
  }, [trimmedSearch])

  const effectiveSearch = trimmedSearch ? debouncedSearch : ''

  const pantryQuery = useQuery({
    ...pantryItemsQueryOptions({
      status: apiStatus,
      location: locationFilter ?? undefined,
      q: effectiveSearch || undefined,
    }),
    enabled: isPantryEnabled,
    retry: false,
  })

  const listsQuery = useQuery({
    ...accountListsQueryOptions(regionId),
    enabled: isPantryEnabled,
  })

  const createMutation = useCreatePantryItem()
  const updateMutation = useUpdatePantryItem()
  const deleteMutation = useDeletePantryItem()
  const addToShoppingMutation = useAddPantryItemToShoppingList()

  const handleModuleDisabled = async () => {
    queryClient.removeQueries({ queryKey: pantryRootQueryKey })
    await queryClient.invalidateQueries({ queryKey: householdQueryKey })
    setModalOpen(false)
    setDeleteTarget(null)
    setAnnouncement({ kind: 'error', text: t('pantry.errors.moduleDisabled') })
  }

  // If the pantry list GET returns 403 module_disabled (e.g. turned off in another tab),
  // evict cached pantry rows and refresh household state so the guard renders cleanly.
  useEffect(() => {
    if (!isPantryModuleDisabledError(pantryQuery.error)) {
      return
    }
    queryClient.removeQueries({ queryKey: pantryRootQueryKey })
    void queryClient.invalidateQueries({ queryKey: householdQueryKey })
  }, [pantryQuery.error, queryClient])

  const displayedItems = useMemo(() => {
    const rawItems = pantryQuery.data?.items ?? []
    const filtered =
      statusTab === 'expiring'
        ? rawItems.filter((item) => isExpiringOrExpiredStatus(item.expiryStatus))
        : rawItems
    return [...filtered].sort(comparePantryItemsForDisplay)
  }, [pantryQuery.data?.items, statusTab])

  const defaultShoppingList = useMemo(() => {
    const lists = listsQuery.data?.lists ?? []
    return lists.find((list) => list.isDefault) ?? lists[0] ?? null
  }, [listsQuery.data?.lists])

  const openCreateModal = () => {
    setEditingItem(null)
    setModalError(null)
    setModalFormKey((prev) => prev + 1)
    setModalOpen(true)
  }

  const openEditModal = (item: PantryItemDto) => {
    setEditingItem(item)
    setModalError(null)
    setModalFormKey((prev) => prev + 1)
    setModalOpen(true)
  }

  const closeItemModal = () => {
    if (createMutation.isPending || updateMutation.isPending) {
      return
    }
    setModalOpen(false)
    setEditingItem(null)
    setModalError(null)
  }

  const handleSubmitItem = async (values: PantryItemFormValues) => {
    setModalError(null)
    setAnnouncement(null)
    try {
      if (editingItem) {
        await updateMutation.mutateAsync({
          itemId: editingItem.id,
          body: {
            ...values,
            expectedVersion: editingItem.version,
          },
        })
        setModalOpen(false)
        setEditingItem(null)
        setAnnouncement({
          kind: 'info',
          text: t('pantry.announce.updated', { name: values.name }),
        })
      } else {
        await createMutation.mutateAsync(values)
        setModalOpen(false)
        setAnnouncement({
          kind: 'info',
          text: t('pantry.announce.created', { name: values.name }),
        })
      }
    } catch (error) {
      if (isPantryModuleDisabledError(error)) {
        await handleModuleDisabled()
        return
      }
      if (error instanceof ApiError && error.status === 409) {
        if (error.code === 'limit_exceeded') {
          setModalError(t('pantry.errors.limitExceeded'))
          return
        }
        await queryClient.invalidateQueries({ queryKey: pantryRootQueryKey })
        setModalOpen(false)
        setEditingItem(null)
        setModalError(null)
        setAnnouncement({ kind: 'error', text: t('pantry.errors.conflict') })
        return
      }
      setModalError(t('pantry.errors.saveFailed'))
    }
  }

  const runRowUpdate = async (
    item: PantryItemDto,
    body: { quantity?: number; status?: 'active' | 'consumed'; expiresOn?: string | null },
    successText: string
  ) => {
    setAnnouncement(null)
    setBusyItemId(item.id)
    try {
      await updateMutation.mutateAsync({
        itemId: item.id,
        body: {
          ...body,
          expectedVersion: item.version,
        },
      })
      setAnnouncement({ kind: 'info', text: successText })
    } catch (error) {
      if (isPantryModuleDisabledError(error)) {
        await handleModuleDisabled()
        return
      }
      if (error instanceof ApiError && error.status === 409) {
        await queryClient.invalidateQueries({ queryKey: pantryRootQueryKey })
        setAnnouncement({ kind: 'error', text: t('pantry.errors.conflict') })
        return
      }
      setAnnouncement({ kind: 'error', text: t('pantry.errors.updateFailed') })
    } finally {
      setBusyItemId(null)
    }
  }

  const handleStepDown = (item: PantryItemDto) => {
    const nextQuantity = stepPantryQuantityDown(item.quantity)
    const willConsume = nextQuantity === 0
    void runRowUpdate(
      item,
      { quantity: nextQuantity },
      willConsume
        ? t('pantry.announce.consumed', { name: item.name })
        : t('pantry.announce.updated', { name: item.name })
    )
  }

  const handleStepUp = (item: PantryItemDto) => {
    const nextQuantity = stepPantryQuantityUp(item.quantity)
    void runRowUpdate(
      item,
      { quantity: nextQuantity },
      t('pantry.announce.updated', { name: item.name })
    )
  }

  const handleMarkConsumed = (item: PantryItemDto) => {
    void runRowUpdate(
      item,
      { status: 'consumed' },
      t('pantry.announce.consumed', { name: item.name })
    )
  }

  const handleRestock = (item: PantryItemDto) => {
    void runRowUpdate(
      item,
      { status: 'active', quantity: 1, expiresOn: null },
      t('pantry.announce.restocked', { name: item.name })
    )
  }

  const handleAddToShopping = async (item: PantryItemDto) => {
    setAnnouncement(null)
    let listId: string | null = defaultShoppingList?.id ?? null
    if (!listId) {
      try {
        const refreshed = await queryClient.fetchQuery(accountListsQueryOptions(regionId))
        const resolved = refreshed.lists.find((l) => l.isDefault) ?? refreshed.lists[0] ?? null
        listId = resolved?.id ?? null
      } catch {
        listId = null
      }
    }
    if (!listId) {
      setAnnouncement({ kind: 'error', text: t('pantry.errors.shoppingListMissing') })
      return
    }

    setShoppingBusyId(item.id)
    try {
      await addToShoppingMutation.mutateAsync({ listId, item })
      setAnnouncement({
        kind: 'info',
        text: t('pantry.announce.addedToShopping', { name: item.name }),
        showShoppingLink: true,
      })
    } catch {
      setAnnouncement({ kind: 'error', text: t('pantry.errors.shoppingAddFailed') })
    } finally {
      setShoppingBusyId(null)
    }
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget) {
      return
    }
    const target = deleteTarget
    setDeleteError(null)
    setAnnouncement(null)
    try {
      await deleteMutation.mutateAsync({
        itemId: target.id,
        expectedVersion: target.version,
      })
      setDeleteTarget(null)
      setAnnouncement({
        kind: 'info',
        text: t('pantry.announce.deleted', { name: target.name }),
      })
    } catch (error) {
      if (isPantryModuleDisabledError(error)) {
        await handleModuleDisabled()
        return
      }
      if (error instanceof ApiError && error.status === 409) {
        await queryClient.invalidateQueries({ queryKey: pantryRootQueryKey })
        setDeleteTarget(null)
        setAnnouncement({ kind: 'error', text: t('pantry.errors.conflict') })
        return
      }
      setDeleteError(t('pantry.errors.deleteFailed'))
    }
  }

  if (meQuery.isPending || (isSignedIn && householdQuery.isPending)) {
    return <StatePanel state="loading" />
  }

  if (meQuery.isError) {
    return (
      <StatePanel state={classifyApiError(meQuery.error)} onRetry={() => void meQuery.refetch()} />
    )
  }

  if (householdQuery.isError) {
    return (
      <StatePanel
        state={classifyApiError(householdQuery.error)}
        onRetry={() => void householdQuery.refetch()}
      />
    )
  }

  // Self-contained disabled guard (P1 = A): zero /account/household/pantry/* fetches.
  if (!isPantryEnabled || isPantryModuleDisabledError(pantryQuery.error)) {
    return (
      <div className="space-y-5">
        <PersonalSegment />
        <section className="a1-panel space-y-4 rounded-2xl p-6 text-ink">
          <div className="flex items-center gap-2">
            <Home className="h-5 w-5 shrink-0 text-berry-deep" aria-hidden="true" />
            <h1 className="font-display text-2xl font-bold text-ink">
              {t('pantry.disabledTitle')}
            </h1>
          </div>
          <p className="text-sm text-ink-2">{t('pantry.disabledBody')}</p>
          <Link
            to="/profile"
            hash="household-modules"
            className="a1-gold-cta inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-a1-espresso"
          >
            <Settings className="h-4 w-4" aria-hidden="true" />
            <span>{t('pantry.disabledCta')}</span>
          </Link>
        </section>
      </div>
    )
  }

  const summary = pantryQuery.data?.summary
  const hasFilters = locationFilter !== null || trimmedSearch.length > 0
  const isFormSubmitting = createMutation.isPending || updateMutation.isPending

  return (
    <div className="space-y-5">
      {/* First element of the tab, like Belanja and Favorit (#997): Stok is the
          third segment (owner refinement 2026-12-27). */}
      <PersonalSegment />

      {/* The segment names the page, so the title block stays screen-reader-only
          on phones like the sibling segments; the actions stay visible. */}
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="sr-only space-y-1 sm:not-sr-only">
          <h1 className="font-display text-2xl font-bold tracking-tight text-a1-cream sm:text-3xl">
            {t('pantry.title')}
          </h1>
          <p className="text-sm text-a1-muted">{t('pantry.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openCreateModal}
            className="a1-gold-cta inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-sm font-extrabold text-a1-espresso"
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('pantry.addCta')}</span>
          </button>
          <Link
            to="/profile"
            hash="household-modules"
            className="a1-secondary-cta inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold"
          >
            <Settings className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('pantry.settingsLink')}</span>
          </Link>
        </div>
      </header>
      {/* Accessible live region announcing mutations */}
      <div aria-live="polite" aria-atomic="true" className="empty:hidden">
        {announcement ? (
          <div
            role={announcement.kind === 'error' ? 'alert' : 'status'}
            className={cn(
              'a1-focus-light flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm font-semibold',
              announcement.kind === 'error'
                ? 'border-danger/30 bg-danger-soft text-danger'
                : 'border-emerald-ink/30 bg-emerald-soft text-emerald-ink'
            )}
          >
            <span>{announcement.text}</span>
            {announcement.showShoppingLink ? (
              <Link
                to="/shopping"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-ink/30 bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2"
              >
                <ShoppingBasket className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('pantry.announce.viewShopping')}</span>
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Summary strip */}
      <section aria-label={t('pantry.summary.label')} className="a1-slab rounded-2xl p-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          <div className="rounded-xl bg-a1-wash-on-dark px-3 py-2 text-center">
            <p className="font-display text-xl font-bold tabular-nums text-a1-cream">
              {summary?.activeCount ?? 0}
            </p>
            <p className="text-xs font-semibold text-a1-muted">{t('pantry.summary.active')}</p>
          </div>
          <div className="rounded-xl bg-a1-wash-on-dark px-3 py-2 text-center">
            <p className="font-display text-xl font-bold tabular-nums text-a1-danger">
              {summary?.expiredCount ?? 0}
            </p>
            <p className="text-xs font-semibold text-a1-muted">{t('pantry.summary.expired')}</p>
          </div>
          <div className="rounded-xl bg-a1-wash-on-dark px-3 py-2 text-center">
            <p className="font-display text-xl font-bold tabular-nums text-[#ffb37b]">
              {summary?.expiringUrgentCount ?? 0}
            </p>
            <p className="text-xs font-semibold text-a1-muted">{t('pantry.summary.urgent')}</p>
          </div>
          <div className="rounded-xl bg-a1-wash-on-dark px-3 py-2 text-center">
            <p className="font-display text-xl font-bold tabular-nums text-a1-gold-hi">
              {summary?.expiringSoonCount ?? 0}
            </p>
            <p className="text-xs font-semibold text-a1-muted">{t('pantry.summary.soon')}</p>
          </div>
          <div className="col-span-2 rounded-xl bg-a1-wash-on-dark px-3 py-2 text-center sm:col-span-1">
            <p className="font-display text-xl font-bold tabular-nums text-a1-cream-2">
              {summary?.consumedCount ?? 0}
            </p>
            <p className="text-xs font-semibold text-a1-muted">{t('pantry.summary.consumed')}</p>
          </div>
        </div>
      </section>

      {/* Filter & search controls */}
      <section className="a1-slab space-y-3 rounded-2xl p-3">
        <div
          role="group"
          aria-label={t('pantry.filters.statusLabel')}
          className="grid grid-cols-3 gap-1.5"
        >
          {(['active', 'expiring', 'consumed'] as const).map((tab) => {
            const isSelected = statusTab === tab
            return (
              <button
                key={tab}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setStatusTab(tab)}
                className={cn(
                  'inline-flex min-h-[44px] items-center justify-center rounded-xl px-2 text-center text-xs font-extrabold leading-tight transition-colors',
                  isSelected
                    ? 'a1-berry-cta text-white'
                    : 'bg-a1-wash-on-dark text-a1-cream-2 hover:bg-a1-wash-on-dark-strong'
                )}
              >
                {t(`pantry.status.${tab}`)}
              </button>
            )
          })}
        </div>

        <div className="relative">
          <label htmlFor="pantry-search-input" className="sr-only">
            {t('pantry.filters.searchLabel')}
          </label>
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-a1-muted"
            aria-hidden="true"
          />
          <input
            id="pantry-search-input"
            type="search"
            value={searchText}
            onChange={(event) => {
              const next = event.target.value
              setSearchText(next)
              if (!next.trim()) {
                setDebouncedSearch('')
              }
            }}
            placeholder={t('pantry.filters.searchPlaceholder')}
            className="min-h-[44px] w-full rounded-full border border-a1-gold-line-soft bg-a1-search py-2 pr-11 pl-10 text-base font-medium text-a1-cream placeholder:text-a1-placeholder sm:text-sm"
          />
          {searchText ? (
            <button
              type="button"
              onClick={() => {
                setSearchText('')
                setDebouncedSearch('')
              }}
              aria-label={t('common.clear')}
              className="absolute top-1/2 right-0 inline-flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-full text-a1-cream-2 hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div
          role="group"
          aria-label={t('pantry.filters.locationLabel')}
          className="flex flex-wrap gap-1.5"
        >
          <button
            type="button"
            aria-pressed={locationFilter === null}
            onClick={() => setLocationFilter(null)}
            className={cn(
              'inline-flex min-h-[44px] items-center rounded-full border px-3 text-xs font-bold transition-colors',
              locationFilter === null
                ? 'border-a1-gold-line-hot bg-a1-gold-wash-22 text-a1-gold-hi'
                : 'border-a1-gold-line-soft bg-a1-wash-on-dark text-a1-cream-2 hover:bg-a1-wash-on-dark-strong'
            )}
          >
            {t('pantry.locations.all')}
          </button>
          {PANTRY_STORAGE_LOCATIONS.map((loc) => {
            const isSelected = locationFilter === loc
            return (
              <button
                key={loc}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setLocationFilter(loc)}
                className={cn(
                  'inline-flex min-h-[44px] items-center rounded-full border px-3 text-xs font-bold transition-colors',
                  isSelected
                    ? 'border-a1-gold-line-hot bg-a1-gold-wash-22 text-a1-gold-hi'
                    : 'border-a1-gold-line-soft bg-a1-wash-on-dark text-a1-cream-2 hover:bg-a1-wash-on-dark-strong'
                )}
              >
                {t(`pantry.locations.${loc}`)}
              </button>
            )
          })}
        </div>
      </section>

      {/* Content */}
      {pantryQuery.isPending ? (
        <StatePanel state="loading" />
      ) : pantryQuery.isError ? (
        <StatePanel
          state={classifyApiError(pantryQuery.error)}
          onRetry={() => void pantryQuery.refetch()}
        />
      ) : displayedItems.length === 0 ? (
        <section className="a1-panel flex flex-col items-center space-y-3 rounded-2xl p-6 text-center text-ink">
          <PackagePlus className="h-8 w-8 text-ink-3" aria-hidden="true" />
          <h2 className="font-display text-lg font-bold text-ink">
            {hasFilters ? t('pantry.empty.filteredTitle') : t(`pantry.empty.${statusTab}Title`)}
          </h2>
          <p className="max-w-sm text-sm text-ink-2">
            {hasFilters ? t('pantry.empty.filteredBody') : t(`pantry.empty.${statusTab}Body`)}
          </p>
          {hasFilters ? (
            <button
              type="button"
              onClick={() => {
                setLocationFilter(null)
                setSearchText('')
                setDebouncedSearch('')
              }}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
            >
              {t('pantry.empty.resetFilters')}
            </button>
          ) : statusTab === 'active' ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="a1-gold-cta inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-sm font-bold text-a1-espresso"
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('pantry.addCta')}</span>
            </button>
          ) : null}
        </section>
      ) : (
        <ul className="space-y-3">
          {displayedItems.map((item) => (
            <PantryItemRow
              key={item.id}
              item={item}
              locale={locale}
              busy={busyItemId === item.id}
              shoppingBusy={shoppingBusyId === item.id}
              onStepDown={handleStepDown}
              onStepUp={handleStepUp}
              onMarkConsumed={handleMarkConsumed}
              onRestock={handleRestock}
              onAddToShopping={(target) => {
                void handleAddToShopping(target)
              }}
              onEdit={openEditModal}
              onDelete={(target) => {
                setDeleteError(null)
                setDeleteTarget(target)
              }}
            />
          ))}
        </ul>
      )}

      {/* Create / Edit modal */}
      <PantryItemModal
        open={modalOpen}
        item={editingItem}
        formKey={modalFormKey}
        isSubmitting={isFormSubmitting}
        submitError={modalError}
        onClose={closeItemModal}
        onSubmit={handleSubmitItem}
      />

      {/* Delete confirmation modal */}
      <ModalDialog
        tone="a1"
        open={deleteTarget !== null}
        onClose={() => {
          if (!deleteMutation.isPending) {
            setDeleteTarget(null)
            setDeleteError(null)
          }
        }}
        closeDisabled={deleteMutation.isPending}
        title={deleteTarget ? t('pantry.deleteModal.title', { name: deleteTarget.name }) : ''}
        description={t('pantry.deleteModal.body')}
      >
        <div className="space-y-4">
          {deleteError ? (
            <div
              role="alert"
              className="rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm font-semibold text-danger"
            >
              {deleteError}
            </div>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2.5">
            <button
              type="button"
              disabled={deleteMutation.isPending}
              onClick={() => {
                setDeleteTarget(null)
                setDeleteError(null)
              }}
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2 disabled:opacity-60"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={deleteMutation.isPending}
              onClick={() => {
                void handleConfirmDelete()
              }}
              className="inline-flex min-h-[44px] items-center rounded-xl bg-danger px-4 text-sm font-bold text-white hover:opacity-95 disabled:opacity-60"
            >
              {t('pantry.deleteModal.confirm')}
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  )
}
