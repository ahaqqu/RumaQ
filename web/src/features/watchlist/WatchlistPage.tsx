import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Bell, Bookmark, CheckCircle2, Plus, Search, Trash2, Undo2, WifiOff, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { PriceDisplay } from '../../components/PriceDisplay'
import { StoreBadge } from '../../components/StoreBadge'
import { QilaDecoration } from '../../components/QilaDecoration'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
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
import { publicOffersQueryOptions } from '../../lib/public-queries'
import { formatPriceClaim, formatWibDate, formatWibDateRange } from '../../lib/truth-formatters'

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

function WatchOfferPreviewRow({ offer, locale }: { offer: PublicOfferDto; locale: AppLocale }) {
  const primaryPrice = offer.prices[0] ?? null
  const title = offer.product.brand
    ? `${offer.product.brand} ${offer.product.name}`
    : offer.product.name

  return (
    <Link
      to="/products/$productId"
      params={{ productId: offer.product.id }}
      className="flex min-h-[44px] items-center justify-between gap-3 rounded-xl border border-line bg-bg/60 px-3 py-2.5 transition-colors hover:border-line-control hover:bg-surface-2"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-ink">{title}</p>
        <p className="truncate text-xs font-medium text-ink-2">
          {formatPriceClaim(1, false, offer.storeName, locale)} ·{' '}
          {formatWibDateRange(offer.validFrom, offer.validUntilInclusive, locale)}
        </p>
      </div>
      <div className="shrink-0 text-right">
        <PriceDisplay amount={primaryPrice?.amount ?? null} locale={locale} size="sm" />
      </div>
    </Link>
  )
}

/** Cheapest offer for a watched product; product watches show this summary instead of a list. */
function WatchBestOffer({ offers, locale }: { offers: PublicOfferDto[]; locale: AppLocale }) {
  const { t } = useTranslation()
  const best = offers.reduce<PublicOfferDto | null>((current, offer) => {
    const amount = Number(offer.prices[0]?.amount ?? Number.NaN)
    if (!Number.isFinite(amount)) return current
    const currentAmount = current
      ? Number(current.prices[0]?.amount ?? Number.NaN)
      : Number.POSITIVE_INFINITY
    return Number.isFinite(currentAmount) && currentAmount <= amount ? current : offer
  }, null)

  if (!best) return null

  return (
    <div className="mt-3 rounded-xl border border-line bg-bg/60 px-3 py-2.5">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <StoreBadge
            retailerSlug={best.retailerSlug}
            retailerName={best.retailerName}
            label={best.storeName}
          />
          <p className="mt-1.5 truncate text-[11px] font-semibold text-ink-2">
            {t('watchlist.validUntil', {
              date: formatWibDate(best.validUntilInclusive, locale),
            })}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[10px] font-extrabold uppercase tracking-[0.06em] text-ink-3">
            {t('watchlist.bestPrice')}
          </p>
          <PriceDisplay amount={best.prices[0]?.amount ?? null} locale={locale} size="md" />
        </div>
      </div>
      {offers.length > 1 ? (
        <p className="mt-2 text-[11px] font-semibold text-ink-3">
          {t('watchlist.availableAt', {
            count: new Set(offers.map((offer) => offer.storeSourceId)).size,
          })}
        </p>
      ) : null}
    </div>
  )
}

export function WatchlistPage() {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const { regionId, activeFixture } = useAppShell()
  const queryClient = useQueryClient()

  const { store: guestStore, storageError } = useGuestStore()
  const [keywordDraft, setKeywordDraft] = useState('')
  const [guestInfoOpen, setGuestInfoOpen] = useState(false)
  const guestInfoRef = useRef<HTMLDivElement | null>(null)
  const [formFeedback, setFormFeedback] = useState<{
    kind: 'info' | 'error'
    message: string
  } | null>(null)
  const [undoState, setUndoState] = useState<RemovedUndoState | null>(null)

  const meQuery = useQuery(accountMeQueryOptions())
  const me = meQuery.data ?? null
  const isSignedIn = me !== null

  const accountWatchlistsQuery = useQuery({
    ...accountWatchlistsQueryOptions(regionId),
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

  const handleAddKeyword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = keywordDraft.trim().replace(/\s+/g, ' ')
    if (!trimmed) {
      return
    }
    setFormFeedback(null)

    if (isSignedIn) {
      try {
        await addAccountWatchMutation.mutateAsync({
          kind: 'keyword',
          keyword: trimmed,
          watchlistId: defaultWatchlist?.id,
        })
        setKeywordDraft('')
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          setFormFeedback({
            kind: 'error',
            message:
              locale === 'en'
                ? 'Watchlist limit (200 items) reached.'
                : 'Batas maksimal 200 item pantauan sudah tercapai.',
          })
        } else {
          setFormFeedback({
            kind: 'error',
            message:
              locale === 'en'
                ? 'Could not save watch right now. Please try again.'
                : 'Belum dapat menyimpan pantauan saat ini. Coba lagi.',
          })
        }
      }
      return
    }

    const res = addGuestKeywordWatch(trimmed)
    if (res.status === 'added') {
      setKeywordDraft('')
      return
    }
    if (res.status === 'duplicate') {
      setKeywordDraft('')
      setFormFeedback({
        kind: 'info',
        message:
          locale === 'en'
            ? `"${trimmed}" is already in your watchlist.`
            : `"${trimmed}" sudah ada di daftar pantauanmu.`,
      })
      return
    }
    if (res.status === 'limit') {
      setFormFeedback({
        kind: 'error',
        message:
          locale === 'en'
            ? 'Watchlist limit (200 items) reached on this device.'
            : 'Batas maksimal 200 item pantauan di perangkat ini sudah tercapai.',
      })
      return
    }
    if (res.status === 'storage_error') {
      setFormFeedback({
        kind: 'error',
        message:
          locale === 'en'
            ? 'Browser storage is full or unavailable.'
            : 'Penyimpanan lokal browser penuh atau tidak tersedia.',
      })
    }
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
      setFormFeedback({
        kind: 'error',
        message:
          locale === 'en'
            ? 'Failed to remove watch item. Try again.'
            : 'Gagal menghapus item pantauan. Coba lagi.',
      })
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

  const accountItems = defaultWatchlist?.items ?? []
  const accountProductItems = accountItems.filter((item) => item.kind === 'product')
  const accountKeywordItems = accountItems.filter((item) => item.kind === 'keyword')

  useEffect(() => {
    if (!guestInfoOpen) {
      return
    }
    const onPointerDown = (event: PointerEvent) => {
      if (guestInfoRef.current && !guestInfoRef.current.contains(event.target as Node)) {
        setGuestInfoOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setGuestInfoOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [guestInfoOpen])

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

  return (
    <div className="space-y-6">
      <header>
        <div className="flex min-h-[44px] items-center justify-between gap-3">
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">
            {t('watchlist.title')}
          </h1>
          {!isSignedIn ? (
            <div ref={guestInfoRef} className="relative shrink-0">
              <button
                type="button"
                aria-label={t('watchlist.guestBanner')}
                aria-haspopup="dialog"
                aria-expanded={guestInfoOpen}
                onClick={() => setGuestInfoOpen((prev) => !prev)}
                className="grid h-10 w-10 place-items-center rounded-[14px] border-[1.5px] border-line-2 bg-gold-soft text-gold-ink transition-colors hover:bg-gold-soft/70"
              >
                <Bell className="h-5 w-5" aria-hidden="true" />
              </button>
              {guestInfoOpen ? (
                <div
                  role="dialog"
                  aria-label={t('watchlist.guestBanner')}
                  className="absolute right-0 top-full z-40 mt-2 w-[250px] rounded-2xl bg-[#211C19] p-4 text-ink-on-dark shadow-[0_20px_40px_rgba(20,16,14,0.45)]"
                >
                  <p className="text-xs font-extrabold text-white">{t('watchlist.guestBanner')}</p>
                  <p className="mt-1.5 text-[11.5px] font-medium leading-relaxed text-ink-muted-dark">
                    {t('watchlist.guestPopupBody')}
                  </p>
                  <a
                    href="/account/signin?return_to=%2Fwatchlist"
                    className="mt-3 inline-flex min-h-[34px] items-center rounded-full bg-berry px-3.5 text-[11px] font-extrabold text-white transition-colors hover:bg-berry-hi"
                  >
                    {t('watchlist.signInToSync')}
                  </a>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </header>

      {/* The title scrolls away; the add field stays floating. */}
      <div className="sticky top-2 z-30 -mx-4 -mt-4 px-4">
        <form
          onSubmit={(e) => {
            void handleAddKeyword(e)
          }}
        >
          <div className="flex h-12 items-center gap-2.5 rounded-2xl bg-dark pl-3.5 pr-1.5 shadow-[0_8px_20px_rgba(33,28,25,0.14)]">
            <Search
              className="h-[18px] w-[18px] shrink-0 text-placeholder-dark"
              aria-hidden="true"
            />
            <label htmlFor="watchlist-keyword-input" className="sr-only">
              {t('watchlist.keywordPlaceholder')}
            </label>
            <input
              id="watchlist-keyword-input"
              type="text"
              value={keywordDraft}
              onChange={(e) => setKeywordDraft(e.target.value)}
              placeholder={t('watchlist.keywordPlaceholder')}
              maxLength={120}
              className="search-field min-h-[40px] min-w-0 flex-1 bg-transparent text-sm font-semibold text-white outline-none placeholder:text-ink-muted-dark"
            />
            <button
              type="submit"
              aria-label={t('watchlist.addKeyword')}
              disabled={addAccountWatchMutation.isPending}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-berry text-white transition-colors hover:bg-berry-hi disabled:opacity-60"
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            </button>
          </div>
          {formFeedback ? (
            <p
              role="status"
              className={
                formFeedback.kind === 'error'
                  ? 'mt-2 text-xs font-bold text-danger'
                  : 'mt-2 text-xs font-semibold text-ink-2'
              }
            >
              {formFeedback.message}
            </p>
          ) : null}
        </form>
      </div>

      {/* Honest storage mode banner */}
      {isSignedIn ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-ink/20 bg-emerald-soft px-4 py-3 text-sm font-semibold text-emerald-ink"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('watchlist.syncedBanner')}</span>
          </span>
        </div>
      ) : null}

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

      {guestQueryOffline ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-warn-ink/30 bg-warn-soft px-4 py-3 text-sm font-semibold text-warn-ink"
        >
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('watchlist.offlineMatchesNotice')}</span>
        </div>
      ) : null}

      {!guestQueryOffline && firstGuestQueryError ? (
        <StatePanel
          state={classifyApiError(firstGuestQueryError)}
          retryAfterSeconds={
            firstGuestQueryError instanceof ApiError ? firstGuestQueryError.retryAfterSeconds : null
          }
          onRetry={() => {
            for (const q of guestProductQueries) void q.refetch()
            for (const q of guestKeywordQueries) void q.refetch()
          }}
        />
      ) : null}

      {/* Add keyword form */}

      {/* Undo toast */}
      {undoState ? (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-dark px-4 py-2.5 text-sm font-semibold text-ink-on-dark"
        >
          <span>{t('watchlist.removedToast')}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                void handleUndo()
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-dark-2 px-3 text-xs font-bold text-gold hover:bg-white/10"
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              <span>{t('common.undo')}</span>
            </button>
            <button
              type="button"
              onClick={() => setUndoState(null)}
              aria-label={t('common.close')}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-ink-muted-dark hover:bg-white/10"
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
        <section className="flex flex-col items-center rounded-2xl border border-line-2 bg-surface px-6 py-8 text-center">
          <QilaDecoration size={80} />
          <h2 className="mt-3 font-display text-xl font-bold text-ink">
            {t('watchlist.emptyTitle')}
          </h2>
          <p className="mt-2 max-w-md text-sm text-ink-2">{t('watchlist.emptyBody')}</p>
          <Link
            to="/promos"
            className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-berry px-5 text-sm font-bold text-white hover:bg-berry-deep"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
            <span>{t('home.seeAllPromos')}</span>
          </Link>
        </section>
      ) : (
        <div className="space-y-6">
          {/* Exact product watches */}
          {(isSignedIn ? accountProductItems.length : guestProductItems.length) > 0 ? (
            <section aria-labelledby="watch-products-heading" className="space-y-3">
              <h2 id="watch-products-heading" className="font-display text-lg font-bold text-ink">
                {t('watchlist.exactProducts')}
              </h2>
              <div className="space-y-3">
                {isSignedIn
                  ? accountProductItems.map((item) => {
                      const prod = item.productState?.product
                      const title = prod
                        ? prod.brand
                          ? `${prod.brand} ${prod.name}`
                          : prod.name
                        : (item.productId ?? '')
                      const subtitle = prod
                        ? [prod.sizeLabel, prod.packLabel, prod.variant].filter(Boolean).join(' · ')
                        : ''
                      const offers = item.productState?.currentOffers ?? []

                      return (
                        <article
                          key={item.id}
                          className="rounded-2xl border border-line-2 bg-surface p-4"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              {item.productId ? (
                                <Link
                                  to="/products/$productId"
                                  params={{ productId: item.productId }}
                                  className="inline-flex min-h-[44px] items-center font-bold text-ink hover:text-berry-deep"
                                >
                                  <span>{title}</span>
                                </Link>
                              ) : (
                                <p className="font-bold text-ink">{title}</p>
                              )}
                              {subtitle ? (
                                <p className="text-xs font-medium text-ink-3">{subtitle}</p>
                              ) : null}
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                void handleDeleteAccountItem(item)
                              }}
                              aria-label={`${t('common.delete')} ${title}`}
                              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-line-control bg-surface text-ink-2 hover:bg-berry-soft hover:text-berry-deep"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>

                          {offers.length > 0 ? (
                            <WatchBestOffer offers={offers} locale={locale} />
                          ) : (
                            <p className="mt-3 text-xs font-semibold text-ink-3">
                              {t('watchlist.noMatchesInRegion')}
                            </p>
                          )}
                        </article>
                      )
                    })
                  : guestProductItems.map((item, idx) => {
                      const query = guestProductQueries[idx]
                      const offers = query?.data?.items ?? []
                      const snap = item.displaySnapshot
                      const firstOfferProd = offers[0]?.product
                      const brand = snap?.brand ?? firstOfferProd?.brand ?? null
                      const name = snap?.name ?? firstOfferProd?.name ?? item.productId ?? ''
                      const sizeLabel = snap?.sizeLabel ?? firstOfferProd?.sizeLabel ?? null
                      const title = brand ? `${brand} ${name}` : name

                      return (
                        <article
                          key={item.localId}
                          className="rounded-2xl border border-line-2 bg-surface p-4"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              {item.productId ? (
                                <Link
                                  to="/products/$productId"
                                  params={{ productId: item.productId }}
                                  className="inline-flex min-h-[44px] items-center font-bold text-ink hover:text-berry-deep"
                                >
                                  <span>{title}</span>
                                </Link>
                              ) : (
                                <p className="font-bold text-ink">{title}</p>
                              )}
                              {sizeLabel ? (
                                <p className="text-xs font-medium text-ink-3">{sizeLabel}</p>
                              ) : null}
                            </div>

                            <button
                              type="button"
                              onClick={() => handleDeleteGuestItem(item)}
                              aria-label={`${t('common.delete')} ${title}`}
                              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-line-control bg-surface text-ink-2 hover:bg-berry-soft hover:text-berry-deep"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>

                          {guestQueryOffline ? (
                            <p className="mt-3 text-xs font-semibold text-warn-ink">
                              {t('watchlist.offlineMatchesNotice')}
                            </p>
                          ) : query?.isPending ? (
                            <p className="mt-3 text-xs font-medium text-ink-3">
                              {t('states.loading.label')}
                            </p>
                          ) : query?.isError ? (
                            <p className="mt-3 text-xs font-semibold text-danger">
                              {t('states.error5xx.title')}
                            </p>
                          ) : offers.length > 0 ? (
                            <WatchBestOffer offers={offers} locale={locale} />
                          ) : (
                            <p className="mt-3 text-xs font-semibold text-ink-3">
                              {t('watchlist.noMatchesInRegion')}
                            </p>
                          )}
                        </article>
                      )
                    })}
              </div>
            </section>
          ) : null}

          {/* Keyword watches */}
          {(isSignedIn ? accountKeywordItems.length : guestKeywordItems.length) > 0 ? (
            <section aria-labelledby="watch-keywords-heading" className="space-y-3">
              <h2 id="watch-keywords-heading" className="font-display text-lg font-bold text-ink">
                {t('watchlist.keywords')}
              </h2>
              <div className="space-y-3">
                {isSignedIn
                  ? accountKeywordItems.map((item) => {
                      const kw = item.keyword ?? ''
                      const matchCount = item.keywordMatch?.matchCount ?? 0
                      const examples = item.keywordMatch?.examples ?? []

                      return (
                        <article
                          key={item.id}
                          className="rounded-2xl border border-line-2 bg-surface p-4"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="inline-flex items-center gap-1.5 text-base font-bold text-ink">
                                  <Bookmark
                                    className="h-4 w-4 shrink-0 text-gold-ink"
                                    aria-hidden="true"
                                  />
                                  {kw}
                                </h3>
                                <span
                                  className={
                                    matchCount > 0
                                      ? 'rounded-full bg-emerald-soft px-2.5 py-0.5 text-xs font-bold text-emerald-ink'
                                      : 'rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-semibold text-ink-3'
                                  }
                                >
                                  {matchCount > 0
                                    ? t('watchlist.matchesCount', { count: matchCount })
                                    : t('watchlist.zeroKeywordMatches')}
                                </span>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                void handleDeleteAccountItem(item)
                              }}
                              aria-label={`${t('common.delete')} ${kw}`}
                              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-line-control bg-surface text-ink-2 hover:bg-berry-soft hover:text-berry-deep"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>

                          {examples.length > 0 ? (
                            <div className="mt-3 space-y-2">
                              {examples.slice(0, 3).map((offer) => (
                                <WatchOfferPreviewRow
                                  key={offer.offerId}
                                  offer={offer}
                                  locale={locale}
                                />
                              ))}
                              <Link
                                to="/promos"
                                search={{ q: kw }}
                                className="inline-flex min-h-[44px] items-center text-xs font-bold text-berry-deep underline underline-offset-4"
                              >
                                {t('home.seeAllPromos')}
                              </Link>
                            </div>
                          ) : null}
                        </article>
                      )
                    })
                  : guestKeywordItems.map((item, idx) => {
                      const kw = item.keyword ?? ''
                      const query = guestKeywordQueries[idx]
                      const offers = query?.data?.items ?? []
                      const matchCount = offers.length

                      return (
                        <article
                          key={item.localId}
                          className="rounded-2xl border border-line-2 bg-surface p-4"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="inline-flex items-center gap-1.5 text-base font-bold text-ink">
                                  <Bookmark
                                    className="h-4 w-4 shrink-0 text-gold-ink"
                                    aria-hidden="true"
                                  />
                                  {kw}
                                </h3>

                                {!guestQueryOffline && !query?.isPending && !query?.isError ? (
                                  <span
                                    className={
                                      matchCount > 0
                                        ? 'rounded-full bg-emerald-soft px-2.5 py-0.5 text-xs font-bold text-emerald-ink'
                                        : 'rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-semibold text-ink-3'
                                    }
                                  >
                                    {matchCount > 0
                                      ? t('watchlist.matchesCount', { count: matchCount })
                                      : t('watchlist.zeroKeywordMatches')}
                                  </span>
                                ) : null}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleDeleteGuestItem(item)}
                              aria-label={`${t('common.delete')} ${kw}`}
                              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-line-control bg-surface text-ink-2 hover:bg-berry-soft hover:text-berry-deep"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>

                          <div className="mt-3 space-y-2">
                            {guestQueryOffline ? (
                              <p className="text-xs font-semibold text-warn-ink">
                                {t('watchlist.offlineMatchesNotice')}
                              </p>
                            ) : query?.isPending ? (
                              <p className="text-xs font-medium text-ink-3">
                                {t('states.loading.label')}
                              </p>
                            ) : query?.isError ? (
                              <p className="text-xs font-semibold text-danger">
                                {t('states.error5xx.title')}
                              </p>
                            ) : offers.length > 0 ? (
                              <>
                                {offers.slice(0, 3).map((offer) => (
                                  <WatchOfferPreviewRow
                                    key={offer.offerId}
                                    offer={offer}
                                    locale={locale}
                                  />
                                ))}
                                <Link
                                  to="/promos"
                                  search={{ q: kw }}
                                  className="inline-flex min-h-[44px] items-center text-xs font-bold text-berry-deep underline underline-offset-4"
                                >
                                  {t('home.seeAllPromos')}
                                </Link>
                              </>
                            ) : null}
                          </div>
                        </article>
                      )
                    })}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  )
}
