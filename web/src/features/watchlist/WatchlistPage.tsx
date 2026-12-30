import { useMemo, useState } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Heart, Plus, Undo2, WifiOff, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { GuestDeviceLine } from '../../components/GuestDeviceLine'
import { InputBar } from '../../components/InputBar'
import { PersonalSegment } from '../../components/PersonalSegment'
import { PromosCta } from '../../components/PromosCta'
import { QilaMedallion } from '../../components/QilaDecoration'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import {
  accountMeQueryOptions,
  accountWatchlistsQueryOptions,
  type AccountWatchlistsDto,
} from '../../lib/account-queries'
import { ApiError, apiRequest } from '../../lib/api-client'
import {
  addGuestKeywordWatch,
  removeGuestWatchItem,
  restoreGuestWatchItem,
  useGuestStore,
  type GuestWatchItem,
} from '../../lib/guest-store'
import { publicMetaQueryOptions, publicOffersQueryOptions } from '../../lib/public-queries'
import {
  formatProductDescriptor,
  formatProductTitle,
  formatSizeLabel,
} from '../../lib/truth-formatters'
import { resolveGuestKeywordMatchCount } from './keyword-match-count'
import { STAPLE_KEYWORDS } from './staple-keywords'
import { resolveWatchContentState } from './watch-offer-preview'
import { KeywordWatchRow, ProductWatchRow } from './WatchlistRows'
import { WatchlistAddModal, type WatchFormFeedback } from './WatchlistModals'

type AccountWatchlistItem = AccountWatchlistsDto['watchlists'][number]['items'][number]

interface RemovedUndoState {
  mode: 'guest' | 'account'
  guestItem?: GuestWatchItem
  accountItem?: {
    kind: 'product' | 'keyword'
    productId: string | null
    keyword: string | null
    watchlistId: string
    label: string
  }
}

export function WatchlistPage() {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const { regionId, activeFixture } = useAppShell()
  const queryClient = useQueryClient()

  const { store: guestStore, storageError } = useGuestStore()
  const [keywordDraft, setKeywordDraft] = useState('')
  const [addFeedback, setAddFeedback] = useState<WatchFormFeedback | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [undoState, setUndoState] = useState<RemovedUndoState | null>(null)

  const meQuery = useQuery(accountMeQueryOptions())
  const me = meQuery.data ?? null
  const isSignedIn = me !== null

  // Store-chip parity with the offer cards: Favorit rows hide the supermarket
  // chip in single-store scopes, exactly like OfferTile (owner decision
  // 2026-12-30). The meta query is shared/cached with the other pages.
  const publicMetaQuery = useQuery(publicMetaQueryOptions())
  const enabledPublicStoreCount = publicMetaQuery.data?.enabledPublicStoreCount ?? 1

  const accountWatchlistsQuery = useQuery({
    ...accountWatchlistsQueryOptions({ regionId }),
    enabled: isSignedIn,
  })

  const isOffline =
    activeFixture === 'offline' ||
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    (meQuery.isError && classifyApiError(meQuery.error) === 'offline') ||
    (accountWatchlistsQuery.isError && classifyApiError(accountWatchlistsQuery.error) === 'offline')

  const defaultWatchlist = useMemo(() => {
    const list = accountWatchlistsQuery.data?.watchlists ?? []
    return list.find((w) => w.isDefault) ?? list[0]
  }, [accountWatchlistsQuery.data?.watchlists])

  const guestProductItems = useMemo(
    () => guestStore.watchlistItems.filter((item) => item.kind === 'product' && item.productId),
    [guestStore.watchlistItems]
  )
  const guestKeywordItems = useMemo(
    () => guestStore.watchlistItems.filter((item) => item.kind === 'keyword' && item.keyword),
    [guestStore.watchlistItems]
  )

  const navigatorOffline = typeof navigator !== 'undefined' && navigator.onLine === false

  const guestProductQueries = useQueries({
    queries: !isSignedIn
      ? guestProductItems.map((item) => ({
          ...publicOffersQueryOptions({
            regionId,
            productId: item.productId,
            limit: 5,
          }),
          enabled: !isSignedIn && !navigatorOffline && Boolean(item.productId),
        }))
      : [],
  })

  const guestKeywordQueries = useQueries({
    queries: !isSignedIn
      ? guestKeywordItems.map((item) => ({
          ...publicOffersQueryOptions({
            regionId,
            q: item.keyword,
            limit: 3,
          }),
          enabled: !isSignedIn && !navigatorOffline && Boolean(item.keyword),
        }))
      : [],
  })

  const addAccountWatchMutation = useMutation({
    mutationFn: async (
      input:
        | { kind: 'keyword'; keyword: string; watchlistId?: string }
        | { kind: 'product'; productId: string; watchlistId?: string }
    ) =>
      apiRequest({
        method: 'post',
        path: '/account/watchlists/items',
        body: input,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account', 'watchlists'] })
    },
  })

  const removeAccountWatchMutation = useMutation({
    mutationFn: async (itemId: string) =>
      apiRequest({
        method: 'delete',
        path: '/account/watchlists/items/{itemId}',
        pathParams: { itemId },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['account', 'watchlists'] })
    },
  })

  /** Shared keyword-watch add: used by the empty-state form, modal, and staple chips. */
  const addKeywordWatch = async (rawKeyword: string): Promise<boolean> => {
    const trimmed = rawKeyword.trim().replace(/\s+/g, ' ')
    if (!trimmed) {
      return false
    }
    setAddFeedback(null)

    if (isSignedIn) {
      try {
        await addAccountWatchMutation.mutateAsync({
          kind: 'keyword',
          keyword: trimmed,
          watchlistId: defaultWatchlist?.id,
        })
        setKeywordDraft('')
        return true
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          setAddFeedback({
            kind: 'error',
            message:
              locale === 'en'
                ? 'Watchlist limit (200 items) reached.'
                : 'Batas maksimal 200 item pantauan sudah tercapai.',
          })
        } else {
          setAddFeedback({
            kind: 'error',
            message:
              locale === 'en'
                ? 'Could not save watch right now. Please try again.'
                : 'Belum dapat menyimpan pantauan saat ini. Coba lagi.',
          })
        }
        return false
      }
    }

    const res = addGuestKeywordWatch(trimmed)
    if (res.status === 'added') {
      setKeywordDraft('')
      return true
    }
    if (res.status === 'duplicate') {
      setAddFeedback({
        kind: 'info',
        message:
          locale === 'en'
            ? `"${trimmed}" is already in your watchlist.`
            : `"${trimmed}" sudah ada di daftar pantauanmu.`,
      })
      return false
    }
    if (res.status === 'limit') {
      setAddFeedback({
        kind: 'error',
        message:
          locale === 'en'
            ? 'Watchlist limit (200 items) reached on this device.'
            : 'Batas maksimal 200 item pantauan di perangkat ini sudah tercapai.',
      })
      return false
    }
    if (res.status === 'storage_error') {
      setAddFeedback({
        kind: 'error',
        message:
          locale === 'en'
            ? 'Browser storage is full or unavailable.'
            : 'Penyimpanan lokal browser penuh atau tidak tersedia.',
      })
    }
    return false
  }

  const handleDeleteGuestItem = (item: GuestWatchItem) => {
    const res = removeGuestWatchItem(item.localId)
    if (res.removed) {
      setUndoState({ mode: 'guest', guestItem: res.removed })
    }
  }

  const handleDeleteAccountItem = async (item: AccountWatchlistItem) => {
    const label =
      item.kind === 'keyword'
        ? (item.keyword ?? '')
        : (item.productState?.product?.name ?? item.productId ?? '')
    setActionError(null)
    try {
      await removeAccountWatchMutation.mutateAsync(item.id)
      setUndoState({
        mode: 'account',
        accountItem: {
          kind: item.kind,
          productId: item.productId,
          keyword: item.keyword,
          watchlistId: item.watchlistId,
          label,
        },
      })
    } catch {
      setActionError(
        locale === 'en'
          ? 'Failed to remove watch item. Try again.'
          : 'Gagal menghapus item pantauan. Coba lagi.'
      )
    }
  }

  const handleUndo = async () => {
    if (!undoState) {
      return
    }
    const target = undoState
    setUndoState(null)
    if (target.mode === 'guest' && target.guestItem) {
      restoreGuestWatchItem(target.guestItem)
      return
    }
    if (target.mode === 'account' && target.accountItem) {
      const { kind, productId, keyword, watchlistId } = target.accountItem
      if (kind === 'keyword' && keyword) {
        await addAccountWatchMutation.mutateAsync({ kind: 'keyword', keyword, watchlistId })
      } else if (kind === 'product' && productId) {
        await addAccountWatchMutation.mutateAsync({ kind: 'product', productId, watchlistId })
      }
    }
  }

  const handleKeywordDraftChange = (value: string) => {
    setKeywordDraft(value)
    if (addFeedback) {
      setAddFeedback(null)
    }
  }

  const openAddModal = () => {
    setActionError(null)
    setAddFeedback(null)
    setKeywordDraft('')
    setAddModalOpen(true)
  }

  const closeAddModal = () => {
    setAddModalOpen(false)
    setAddFeedback(null)
    setKeywordDraft('')
  }

  const accountItems = defaultWatchlist?.items ?? []
  const accountProductItems = accountItems.filter((item) => item.kind === 'product')
  const accountKeywordItems = accountItems.filter((item) => item.kind === 'keyword')

  const totalItemsCount = isSignedIn ? accountItems.length : guestStore.watchlistItems.length

  const firstGuestQueryError = !isSignedIn
    ? (guestProductQueries.find((q) => q.isError)?.error ??
      guestKeywordQueries.find((q) => q.isError)?.error ??
      null)
    : null

  const guestQueryOffline =
    isOffline ||
    (firstGuestQueryError !== null && classifyApiError(firstGuestQueryError) === 'offline')

  const showAccountLoading = isSignedIn && accountWatchlistsQuery.isPending
  const showAccountError = isSignedIn && accountWatchlistsQuery.isError
  const showAddFab = totalItemsCount > 0 && !showAccountLoading && !showAccountError

  const productCount = isSignedIn ? accountProductItems.length : guestProductItems.length
  const keywordCount = isSignedIn ? accountKeywordItems.length : guestKeywordItems.length

  return (
    <>
      <div className={cn('space-y-6', showAddFab && 'pb-16')}>
        {/* First element of the tab on both segments (#997): the selected half
            is the route, so /watchlist always opens with Favorit selected. */}
        <PersonalSegment />

        <header className="sr-only sm:not-sr-only">
          <h1 className="font-display text-2xl font-bold tracking-tight text-a1-cream sm:text-3xl">
            {t('watchlist.title')}
          </h1>
          <p className="mt-1 text-sm text-a1-muted">{t('watchlist.subtitle')}</p>
        </header>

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

        {guestQueryOffline ? (
          <div
            role="status"
            className="a1-focus-light flex items-start gap-2.5 rounded-xl border border-warn-ink/30 bg-warn-soft px-4 py-3 text-sm font-semibold text-warn-ink"
          >
            <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('watchlist.offlineMatchesNotice')}</span>
          </div>
        ) : null}

        {!guestQueryOffline && firstGuestQueryError ? (
          <StatePanel
            state={classifyApiError(firstGuestQueryError)}
            retryAfterSeconds={
              firstGuestQueryError instanceof ApiError
                ? firstGuestQueryError.retryAfterSeconds
                : null
            }
            onRetry={() => {
              for (const q of guestProductQueries) void q.refetch()
              for (const q of guestKeywordQueries) void q.refetch()
            }}
          />
        ) : null}

        {actionError ? (
          <div
            role="alert"
            className="a1-focus-light rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm font-semibold text-danger"
          >
            {actionError}
          </div>
        ) : null}

        {undoState ? (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-a1-gold-line-strong bg-a1-espresso-2 px-4 py-2.5 text-sm font-semibold text-a1-cream shadow-[var(--a1-shadow-card)]"
          >
            <span>{t('watchlist.removedToast')}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  void handleUndo()
                }}
                className="a1-secondary-cta inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-a1-cream"
              >
                <Undo2 className="h-4 w-4" aria-hidden="true" />
                <span>{t('common.undo')}</span>
              </button>
              <button
                type="button"
                onClick={() => setUndoState(null)}
                aria-label={t('common.close')}
                className="a1-secondary-cta inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-a1-cream"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        ) : null}

        {showAccountLoading ? (
          <StatePanel state="loading" skeletonCount={3} />
        ) : showAccountError ? (
          <StatePanel
            state={classifyApiError(accountWatchlistsQuery.error)}
            retryAfterSeconds={
              accountWatchlistsQuery.error instanceof ApiError
                ? accountWatchlistsQuery.error.retryAfterSeconds
                : null
            }
            onRetry={() => {
              void accountWatchlistsQuery.refetch()
            }}
          />
        ) : totalItemsCount === 0 ? (
          <section className="a1-panel flex flex-col items-center rounded-2xl px-6 py-8 text-center text-ink">
            <QilaMedallion testId="watchlist-empty-mascot" />
            <h2 className="mt-3 font-display text-xl font-bold text-ink">
              {t('watchlist.emptyTitle')}
            </h2>
            <p className="mt-2 max-w-md text-sm text-ink-2">{t('watchlist.emptyBody')}</p>
            <InputBar
              id="watchlist-keyword-input"
              type="text"
              value={keywordDraft}
              onValueChange={handleKeywordDraftChange}
              onSubmit={() => {
                void addKeywordWatch(keywordDraft)
              }}
              label={t('watchlist.addKeyword')}
              showLabel
              tone="light"
              placeholder={t('watchlist.keywordPlaceholder')}
              icon={Heart}
              submitIcon={Plus}
              submitLabel={t('watchlist.addKeyword')}
              maxLength={120}
              submitDisabled={addAccountWatchMutation.isPending}
              className="mt-4 text-left"
            />
            {addFeedback ? (
              <p
                role={addFeedback.kind === 'error' ? 'alert' : 'status'}
                className={
                  addFeedback.kind === 'error'
                    ? 'mt-2 w-full text-left text-xs font-bold text-danger'
                    : 'mt-2 w-full text-left text-xs font-semibold text-ink-2'
                }
              >
                {addFeedback.message}
              </p>
            ) : null}
            <div className="mt-4 flex w-full flex-wrap justify-center gap-2">
              {STAPLE_KEYWORDS.map((keyword) => (
                <button
                  key={keyword}
                  type="button"
                  onClick={() => {
                    void addKeywordWatch(keyword)
                  }}
                  className="inline-flex min-h-[44px] items-center rounded-full border border-line-control bg-surface px-4 text-sm font-bold text-berry-deep transition-colors hover:border-berry/40 hover:bg-berry-soft"
                >
                  {`+ ${keyword}`}
                </button>
              ))}
            </div>
            <PromosCta />
          </section>
        ) : (
          <div className="space-y-3">
            {/* Exact product watches */}
            {productCount > 0 ? (
              <section
                aria-labelledby="watch-products-heading"
                className="a1-panel space-y-1 rounded-2xl px-3 py-2.5 text-ink"
              >
                <div className="flex items-start justify-between gap-3 border-b border-a1-gold-line-mid pb-1">
                  <h2
                    id="watch-products-heading"
                    className="min-w-0 flex-1 font-sans text-xs font-bold uppercase leading-4 tracking-[0.08em] text-berry-deep"
                  >
                    {t('watchlist.exactProducts')}
                  </h2>
                  <span className="shrink-0 whitespace-nowrap tabular-nums text-xs font-bold leading-4 text-ink-3">
                    {t('watchlist.productsCount', { count: productCount })}
                  </span>
                </div>
                <ul className="divide-y divide-a1-gold-line-soft">
                  {isSignedIn
                    ? accountProductItems.map((item) => {
                        const prod = item.productState?.product
                        const offers = item.productState?.currentOffers ?? []
                        const descriptor = prod ? formatProductDescriptor(prod, locale) : ''
                        const fullTitle = prod ? formatProductTitle(prod) : (item.productId ?? '')
                        const title = fullTitle || item.productId || ''
                        const subtitle = descriptor

                        return (
                          <ProductWatchRow
                            key={item.id}
                            content={{
                              title,
                              subtitle: subtitle || null,
                              productId: item.productId ?? null,
                              offers,
                              state: 'ok',
                              deleteLabel: `${t('common.delete')} ${fullTitle}`,
                            }}
                            locale={locale}
                            enabledPublicStoreCount={enabledPublicStoreCount}
                            onDelete={() => {
                              void handleDeleteAccountItem(item)
                            }}
                          />
                        )
                      })
                    : guestProductItems.map((item, idx) => {
                        const query = guestProductQueries[idx]
                        const offers = query?.data?.items ?? []
                        const snap = item.displaySnapshot
                        const firstOfferProd = offers[0]?.product
                        const brand = snap?.brand ?? firstOfferProd?.brand ?? null
                        const rawName = snap?.name ?? firstOfferProd?.name ?? item.productId ?? ''
                        const fullTitle = formatProductTitle({ brand, name: rawName })
                        const sizeLabel =
                          formatSizeLabel(
                            snap?.sizeLabel ?? firstOfferProd?.sizeLabel ?? null,
                            locale
                          ) || null
                        const title = fullTitle
                        const subtitle = sizeLabel
                        const state = resolveWatchContentState({
                          offline: guestQueryOffline,
                          pending: query?.isPending ?? false,
                          failed: query?.isError ?? false,
                        })

                        return (
                          <ProductWatchRow
                            key={item.localId}
                            content={{
                              title,
                              subtitle: subtitle || null,
                              productId: item.productId ?? null,
                              offers,
                              state,
                              deleteLabel: `${t('common.delete')} ${fullTitle}`,
                            }}
                            locale={locale}
                            enabledPublicStoreCount={enabledPublicStoreCount}
                            onDelete={() => handleDeleteGuestItem(item)}
                          />
                        )
                      })}
                </ul>
              </section>
            ) : null}

            {/* Keyword watches */}
            {keywordCount > 0 ? (
              <section
                aria-labelledby="watch-keywords-heading"
                className="a1-panel space-y-1 rounded-2xl px-3 py-2.5 text-ink"
              >
                <div className="flex items-start justify-between gap-3 border-b border-a1-gold-line-mid pb-1">
                  <h2
                    id="watch-keywords-heading"
                    className="min-w-0 flex-1 font-sans text-xs font-bold uppercase leading-4 tracking-[0.08em] text-berry-deep"
                  >
                    {t('watchlist.keywords')}
                  </h2>
                  <span className="shrink-0 whitespace-nowrap tabular-nums text-xs font-bold leading-4 text-ink-3">
                    {t('watchlist.keywordsCount', { count: keywordCount })}
                  </span>
                </div>
                <ul className="divide-y divide-a1-gold-line-soft">
                  {isSignedIn
                    ? accountKeywordItems.map((item) => {
                        const kw = item.keyword ?? ''
                        const matchCount = item.keywordMatch?.matchCount ?? 0
                        const examples = item.keywordMatch?.examples ?? []

                        return (
                          <KeywordWatchRow
                            key={item.id}
                            content={{
                              keyword: kw,
                              offers: examples,
                              matchCount,
                              state: 'ok',
                              deleteLabel: `${t('common.delete')} ${kw}`,
                            }}
                            locale={locale}
                            enabledPublicStoreCount={enabledPublicStoreCount}
                            onDelete={() => {
                              void handleDeleteAccountItem(item)
                            }}
                          />
                        )
                      })
                    : guestKeywordItems.map((item, idx) => {
                        const kw = item.keyword ?? ''
                        const query = guestKeywordQueries[idx]
                        const data = query?.data
                        const offers = data?.items ?? []
                        const state = resolveWatchContentState({
                          offline: guestQueryOffline,
                          pending: query?.isPending ?? false,
                          failed: query?.isError ?? false,
                        })
                        const matchCount =
                          state === 'ok' ? resolveGuestKeywordMatchCount(data) : null

                        return (
                          <KeywordWatchRow
                            key={item.localId}
                            content={{
                              keyword: kw,
                              offers,
                              matchCount,
                              state,
                              deleteLabel: `${t('common.delete')} ${kw}`,
                            }}
                            locale={locale}
                            enabledPublicStoreCount={enabledPublicStoreCount}
                            onDelete={() => handleDeleteGuestItem(item)}
                          />
                        )
                      })}
                </ul>
              </section>
            ) : null}
          </div>
        )}

        {/* Static device line (#997): the component owns the saved-item rule.
            It sits below the watch sections so the content leads on phones. */}
        <GuestDeviceLine isSignedIn={isSignedIn} />
      </div>

      {showAddFab ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(72px+env(safe-area-inset-bottom))] z-30 m-0 mx-auto flex w-full max-w-[520px] justify-end px-4">
          <button
            type="button"
            onClick={openAddModal}
            aria-label={t('watchlist.addKeyword')}
            title={t('watchlist.addKeyword')}
            className="a1-gold-cta pointer-events-auto inline-flex h-14 w-14 items-center justify-center rounded-full text-a1-espresso shadow-[var(--a1-shadow-hero)]"
          >
            <Plus className="h-6 w-6" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      <WatchlistAddModal
        open={addModalOpen}
        feedback={addFeedback}
        onClose={closeAddModal}
        onSubmit={addKeywordWatch}
      />
    </>
  )
}
