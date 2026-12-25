import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Bell,
  CheckCircle2,
  LoaderCircle,
  Package,
  Plus,
  Search,
  Trash2,
  Undo2,
  WifiOff,
  X,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { PersonalSegment } from '../../components/PersonalSegment'
import { PriceDisplay } from '../../components/PriceDisplay'
import { PromosCta } from '../../components/PromosCta'
import { StoreBadge } from '../../components/StoreBadge'
import { QilaDecoration } from '../../components/QilaDecoration'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { getDemoProductImage } from '../../lib/demo-product-images'
import {
  accountMeQueryOptions,
  accountWatchlistsQueryOptions,
  type AccountWatchlistsDto,
} from '../../lib/account-queries'
import { ApiError, apiRequest } from '../../lib/api-client'
import { setSignedInHint } from '../../lib/session-hint'
import {
  addGuestKeywordWatch,
  removeGuestWatchItem,
  restoreGuestWatchItem,
  useGuestStore,
  type GuestWatchItem,
} from '../../lib/guest-store'
import { publicOffersQueryOptions } from '../../lib/public-queries'
import { ExpiryBadge } from '../../components/ExpiryBadge'
import {
  computeOfferDiscountPercent,
  daysLeftUntil,
  formatPriceClaim,
  formatWibDateRange,
} from '../../lib/truth-formatters'
import { STAPLE_KEYWORDS } from './staple-keywords'

type AccountWatchlistItem = AccountWatchlistsDto['watchlists'][number]['items'][number]

/** Shared per-watch fetch state so both sections render identical status strips. */
type WatchContentState = 'ok' | 'loading' | 'error' | 'offline'

interface ProductWatchContent {
  title: string
  subtitle?: string | null
  productId: string | null
  offers: PublicOfferDto[]
  state: WatchContentState
  deleteLabel: string
}

interface KeywordWatchContent {
  keyword: string
  offers: PublicOfferDto[]
  /** Resolved match count; null hides the pill (still loading or unreachable). */
  matchCount: number | null
  state: WatchContentState
  deleteLabel: string
}

function WatchCardShell({ children }: { children: ReactNode }) {
  return (
    <article className="overflow-hidden rounded-[22px] border border-line bg-surface shadow-[0_6px_18px_rgba(33,28,25,0.05)]">
      {children}
    </article>
  )
}

function WatchDeleteButton({
  label,
  onClick,
  className,
}: {
  label: string
  onClick: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        'grid h-11 w-11 shrink-0 place-items-center rounded-[14px] border border-line-control bg-surface text-ink-2 transition-colors hover:bg-berry-soft hover:text-berry-deep',
        className
      )}
    >
      <Trash2 className="h-4 w-4" aria-hidden="true" />
    </button>
  )
}

function WatchStatusStrip({
  tone,
  icon,
  message,
}: {
  tone: 'neutral' | 'warn' | 'danger'
  icon: ReactNode
  message: string
}) {
  return (
    <p
      className={cn(
        'flex items-center gap-2 border-t px-3.5 py-3 text-xs font-semibold',
        tone === 'neutral' && 'border-line bg-bg/60 text-ink-2',
        tone === 'warn' && 'border-warn-ink/20 bg-warn-soft text-warn-ink',
        tone === 'danger' && 'border-danger/20 bg-danger-soft text-danger'
      )}
    >
      {icon}
      <span>{message}</span>
    </p>
  )
}

function WatchStateStrip({ state }: { state: WatchContentState }) {
  const { t } = useTranslation()
  if (state === 'offline') {
    return (
      <WatchStatusStrip
        tone="warn"
        icon={<WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
        message={t('watchlist.offlineMatchesNotice')}
      />
    )
  }
  if (state === 'loading') {
    return (
      <WatchStatusStrip
        tone="neutral"
        icon={<LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />}
        message={t('states.loading.label')}
      />
    )
  }
  if (state === 'error') {
    return (
      <WatchStatusStrip
        tone="danger"
        icon={<WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
        message={t('states.error5xx.title')}
      />
    )
  }
  return null
}

/** Product image thumb: canonical product image or demo pack photo in fixture builds; never brochure page. */
function OfferThumb({ offer, className }: { offer: PublicOfferDto; className?: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const demoImage = getDemoProductImage(offer.product.id)
  const imageUrl = offer.product.image?.url ?? demoImage ?? null
  const showImage = Boolean(imageUrl) && failedUrl !== imageUrl

  return (
    <span
      className={cn('grid shrink-0 place-items-center overflow-hidden bg-surface-2', className)}
    >
      {showImage && imageUrl ? (
        <img
          src={imageUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(imageUrl)}
          className="h-full w-full object-cover object-top"
        />
      ) : (
        <Package className="h-5 w-5 text-ink-3" aria-hidden="true" />
      )}
    </span>
  )
}

/** Cheapest offer for a watched product; product watches show this summary instead of a list. */
function resolveBestOffer(offers: PublicOfferDto[]): PublicOfferDto | null {
  return offers.reduce<PublicOfferDto | null>((current, offer) => {
    const amount = Number(offer.prices[0]?.amount ?? Number.NaN)
    if (!Number.isFinite(amount)) return current
    const currentAmount = current
      ? Number(current.prices[0]?.amount ?? Number.NaN)
      : Number.POSITIVE_INFINITY
    return Number.isFinite(currentAmount) && currentAmount <= amount ? current : offer
  }, null)
}

function ProductWatchCard({
  content,
  locale,
  onDelete,
}: {
  content: ProductWatchContent
  locale: AppLocale
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const best = resolveBestOffer(content.offers)
  const discount =
    best?.prices[0]?.amount && best.referenceAmount
      ? computeOfferDiscountPercent(best.prices[0].amount, best.referenceAmount)
      : null
  const daysLeft = best ? daysLeftUntil(best.validUntilInclusive, null) : null
  const titleBody = (
    <>
      <span className="block truncate text-[15.5px] font-extrabold leading-[1.2] tracking-tight text-ink">
        {content.title}
      </span>
      {content.subtitle ? (
        <span className="mt-0.5 block truncate text-xs font-semibold text-ink-2">
          {content.subtitle}
        </span>
      ) : null}
    </>
  )

  return (
    <WatchCardShell>
      <div className="flex items-start gap-3 p-3">
        {best ? (
          <OfferThumb offer={best} className="h-14 w-14 rounded-[14px]" />
        ) : (
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-[14px] bg-surface-2 text-ink-3">
            <Package className="h-5 w-5" aria-hidden="true" />
          </span>
        )}

        <div className="min-w-0 flex-1 py-0.5">
          {content.productId ? (
            <Link
              to="/products/$productId"
              params={{ productId: content.productId }}
              className="block rounded-lg focus-visible:outline-2 focus-visible:outline-berry"
            >
              {titleBody}
            </Link>
          ) : (
            titleBody
          )}
        </div>

        <WatchDeleteButton label={content.deleteLabel} onClick={onDelete} />
      </div>

      {content.state !== 'ok' ? (
        <WatchStateStrip state={content.state} />
      ) : best ? (
        <div className="flex items-start justify-between gap-3 border-t border-line bg-bg/60 px-3 py-2.5">
          <div className="min-w-0">
            <StoreBadge
              retailerSlug={best.retailerSlug}
              retailerName={best.retailerName}
              label={best.storeName}
              className="max-w-full"
            />
            <p className="mt-1 text-xs font-semibold text-ink-2">
              {formatWibDateRange(best.validFrom, best.validUntilInclusive, locale)}
            </p>
            {content.offers.length > 1 ? (
              <p className="mt-0.5 text-xs font-semibold text-ink-3">
                {t('watchlist.availableAt', {
                  count: new Set(content.offers.map((offer) => offer.storeSourceId)).size,
                })}
              </p>
            ) : null}
          </div>
          <div className="shrink-0 text-right">
            <PriceDisplay
              amount={best.prices[0]?.amount ?? null}
              locale={locale}
              size="md"
              className="text-berry-deep"
            />
            {discount || daysLeft !== null ? (
              <div className="mt-1 flex flex-wrap items-center justify-end gap-1.5">
                {discount ? (
                  <span className="tabular-nums rounded-md bg-gold-soft px-1.5 py-0.5 text-xs font-extrabold text-gold-ink">
                    -{discount}%
                  </span>
                ) : null}
                {daysLeft !== null ? <ExpiryBadge daysLeft={daysLeft} /> : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <WatchStatusStrip
          tone="neutral"
          icon={<Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          message={t('watchlist.noMatchesInRegion')}
        />
      )}
    </WatchCardShell>
  )
}

function KeywordWatchCard({
  content,
  locale,
  onDelete,
}: {
  content: KeywordWatchContent
  locale: AppLocale
  onDelete: () => void
}) {
  const { t } = useTranslation()
  const hasMatches = (content.matchCount ?? 0) > 0

  return (
    <WatchCardShell>
      <div className="flex items-center gap-2 px-3 py-1.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="min-w-0 truncate text-[15.5px] font-extrabold tracking-tight text-ink">
              {content.keyword}
            </h3>
            {content.matchCount !== null ? (
              <span
                className={cn(
                  'inline-flex w-fit items-center rounded-full px-2 py-0.5 text-xs font-bold',
                  hasMatches ? 'bg-emerald-soft text-emerald-ink' : 'bg-surface-2 text-ink-3'
                )}
              >
                {hasMatches
                  ? t('watchlist.matchesCount', { count: content.matchCount })
                  : t('watchlist.zeroKeywordMatches')}
              </span>
            ) : null}
          </div>
        </div>
        <WatchDeleteButton
          label={content.deleteLabel}
          onClick={onDelete}
          className="h-9 w-9 rounded-[12px]"
        />
      </div>

      {content.state !== 'ok' ? (
        <WatchStateStrip state={content.state} />
      ) : content.offers.length > 0 ? (
        <div className="space-y-1.5 border-t border-line px-3 py-2.5">
          {content.offers.slice(0, 3).map((offer) => (
            <WatchOfferRow key={offer.offerId} offer={offer} locale={locale} />
          ))}
          <Link
            to="/promos"
            search={{ q: content.keyword }}
            className="inline-flex items-center py-0.5 text-xs font-extrabold text-berry hover:underline"
          >
            {t('home.seeAllPromos')}
          </Link>
        </div>
      ) : null}
    </WatchCardShell>
  )
}

/** Compact matched-offer preview inside a keyword watch card. */
function WatchOfferRow({ offer, locale }: { offer: PublicOfferDto; locale: AppLocale }) {
  const title = offer.product.brand
    ? `${offer.product.brand} ${offer.product.name}`
    : offer.product.name

  return (
    <Link
      to="/products/$productId"
      params={{ productId: offer.product.id }}
      className="flex items-center gap-2.5 rounded-[14px] border border-line bg-bg/60 p-1.5 transition-colors hover:border-line-control hover:bg-surface-2"
    >
      <OfferThumb offer={offer} className="h-9 w-9 rounded-[10px]" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-bold text-ink">{title}</span>
        <span className="block truncate text-xs font-medium text-ink-3">
          {formatPriceClaim(1, false, offer.storeName, locale)} ·{' '}
          {formatWibDateRange(offer.validFrom, offer.validUntilInclusive, locale)}
        </span>
      </span>
      <PriceDisplay
        amount={offer.prices[0]?.amount ?? null}
        locale={locale}
        size="sm"
        className="shrink-0 text-berry-deep"
      />
    </Link>
  )
}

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

  /** Shared keyword-watch add: used by the floating form and the staple chips. */
  const addKeywordWatch = async (rawKeyword: string) => {
    const trimmed = rawKeyword.trim().replace(/\s+/g, ' ')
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

  const handleAddKeyword = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    void addKeywordWatch(keywordDraft)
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
      {/* First element of the tab on both segments (#997): the selected half
          is the route, so /watchlist always opens with Favorit selected. */}
      <PersonalSegment />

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
                    onClick={() => setSignedInHint()}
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
          <div className="mt-4 flex w-full flex-wrap justify-center gap-2">
            {STAPLE_KEYWORDS.map((keyword) => (
              <button
                key={keyword}
                type="button"
                onClick={() => {
                  void addKeywordWatch(keyword)
                }}
                className="inline-flex min-h-[44px] items-center rounded-full border border-line-2 bg-bg px-4 text-sm font-bold text-berry transition-colors hover:border-line-control hover:bg-berry-soft"
              >
                {`+ ${keyword}`}
              </button>
            ))}
          </div>
          <PromosCta />
        </section>
      ) : (
        <div className="space-y-6">
          {/* Exact product watches */}
          {(isSignedIn ? accountProductItems.length : guestProductItems.length) > 0 ? (
            <section aria-labelledby="watch-products-heading">
              <div className="mb-2.5 flex items-baseline justify-between gap-2.5">
                <h2
                  id="watch-products-heading"
                  className="font-display text-[19px] font-bold tracking-tight text-ink"
                >
                  {t('watchlist.exactProducts')}
                </h2>
                <span className="shrink-0 text-[11.5px] font-bold text-ink-3">
                  {t('watchlist.productsCount', {
                    count: isSignedIn ? accountProductItems.length : guestProductItems.length,
                  })}
                </span>
              </div>
              <div className="space-y-3">
                {isSignedIn
                  ? accountProductItems.map((item) => {
                      const prod = item.productState?.product
                      const offers = item.productState?.currentOffers ?? []
                      const descriptor = [prod?.sizeLabel, prod?.packLabel, prod?.variant]
                        .filter(Boolean)
                        .join(' · ')
                      const fullTitle = prod
                        ? prod.brand
                          ? `${prod.brand} ${prod.name}`
                          : prod.name
                        : (item.productId ?? '')
                      const title = prod?.brand ?? prod?.name ?? item.productId ?? ''
                      const subtitle = prod?.brand
                        ? [prod.name, descriptor].filter(Boolean).join(' · ')
                        : descriptor

                      return (
                        <ProductWatchCard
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
                      const name = snap?.name ?? firstOfferProd?.name ?? item.productId ?? ''
                      const sizeLabel = snap?.sizeLabel ?? firstOfferProd?.sizeLabel ?? null
                      const title = brand ?? name
                      const subtitle = brand
                        ? [name, sizeLabel].filter(Boolean).join(' · ')
                        : sizeLabel
                      const state: WatchContentState = guestQueryOffline
                        ? 'offline'
                        : query?.isPending
                          ? 'loading'
                          : query?.isError
                            ? 'error'
                            : 'ok'

                      return (
                        <ProductWatchCard
                          key={item.localId}
                          content={{
                            title,
                            subtitle: subtitle || null,
                            productId: item.productId ?? null,
                            offers,
                            state,
                            deleteLabel: `${t('common.delete')} ${brand ? `${brand} ${name}` : name}`,
                          }}
                          locale={locale}
                          onDelete={() => handleDeleteGuestItem(item)}
                        />
                      )
                    })}
              </div>
            </section>
          ) : null}

          {/* Keyword watches */}
          {(isSignedIn ? accountKeywordItems.length : guestKeywordItems.length) > 0 ? (
            <section aria-labelledby="watch-keywords-heading">
              <div className="mb-2.5 flex items-baseline justify-between gap-2.5">
                <h2
                  id="watch-keywords-heading"
                  className="font-display text-[19px] font-bold tracking-tight text-ink"
                >
                  {t('watchlist.keywords')}
                </h2>
                <span className="shrink-0 text-[11.5px] font-bold text-ink-3">
                  {t('watchlist.keywordsCount', {
                    count: isSignedIn ? accountKeywordItems.length : guestKeywordItems.length,
                  })}
                </span>
              </div>
              <div className="space-y-3">
                {isSignedIn
                  ? accountKeywordItems.map((item) => {
                      const kw = item.keyword ?? ''
                      const matchCount = item.keywordMatch?.matchCount ?? 0
                      const examples = item.keywordMatch?.examples ?? []

                      return (
                        <KeywordWatchCard
                          key={item.id}
                          content={{
                            keyword: kw,
                            offers: examples,
                            matchCount,
                            state: 'ok',
                            deleteLabel: `${t('common.delete')} ${kw}`,
                          }}
                          locale={locale}
                          onDelete={() => {
                            void handleDeleteAccountItem(item)
                          }}
                        />
                      )
                    })
                  : guestKeywordItems.map((item, idx) => {
                      const kw = item.keyword ?? ''
                      const query = guestKeywordQueries[idx]
                      const offers = query?.data?.items ?? []
                      const state: WatchContentState = guestQueryOffline
                        ? 'offline'
                        : query?.isPending
                          ? 'loading'
                          : query?.isError
                            ? 'error'
                            : 'ok'
                      const matchCount = state === 'ok' ? offers.length : null

                      return (
                        <KeywordWatchCard
                          key={item.localId}
                          content={{
                            keyword: kw,
                            offers,
                            matchCount,
                            state,
                            deleteLabel: `${t('common.delete')} ${kw}`,
                          }}
                          locale={locale}
                          onDelete={() => handleDeleteGuestItem(item)}
                        />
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
