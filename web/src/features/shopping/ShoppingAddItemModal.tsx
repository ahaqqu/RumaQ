import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, LoaderCircle, Package, Plus, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import { PriceDisplay } from '../../components/PriceDisplay'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { resolveCardImage } from '../../lib/card-image'
import { cn } from '../../lib/cn'
import { publicOffersQueryOptions } from '../../lib/public-queries'
import { formatProductDescriptor, formatProductTitle } from '../../lib/truth-formatters'

const DEBOUNCE_MS = 250
const RESULT_LIMIT = 10

type PendingChoice = { kind: 'offer'; offerId: string } | { kind: 'custom' } | null

export interface ShoppingAddItemModalProps {
  open: boolean
  locale: AppLocale
  regionId?: string | null
  targetListName?: string | null
  existingOfferIds: ReadonlySet<string>
  error?: string | null
  onClose: () => void
  onAddOffer: (offer: PublicOfferDto) => Promise<boolean>
  onAddCustomItem: (name: string) => Promise<boolean>
}

function CatalogOfferOption({
  offer,
  locale,
  active,
  existing,
  pending,
  optionId,
  onSelect,
  onHover,
}: {
  offer: PublicOfferDto
  locale: AppLocale
  active: boolean
  existing: boolean
  pending: boolean
  optionId: string
  onSelect: () => void
  onHover: () => void
}) {
  const { t } = useTranslation()
  const [imageFailed, setImageFailed] = useState(false)
  const image = resolveCardImage(offer)
  const showImage = !imageFailed && image.url !== null
  const title = formatProductTitle(offer.product)
  const descriptor = formatProductDescriptor(offer.product)
  const amount =
    offer.prices.find((price) => price.basis === 'shelf')?.amount ?? offer.prices[0]?.amount ?? null
  const disabled = existing || pending

  return (
    <div
      id={optionId}
      role="option"
      aria-selected={active}
      aria-disabled={disabled}
      onMouseEnter={onHover}
      onMouseDown={(event) => {
        event.preventDefault()
        if (!disabled) {
          onSelect()
        }
      }}
      className={cn(
        'flex min-h-[52px] cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left text-sm transition-colors',
        active
          ? 'border-a1-gold-line-strong bg-gold-soft'
          : 'border-transparent hover:bg-surface-2',
        existing && 'cursor-default opacity-80'
      )}
    >
      <span className="a1-media-gold grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-surface-2">
        {showImage && image.url ? (
          <img
            src={image.url}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setImageFailed(true)}
            className={cn(
              'h-full w-full',
              image.kind === 'evidence-tile' ? 'object-contain' : 'object-cover object-top'
            )}
          />
        ) : (
          <Package className="h-4 w-4 text-ink-3" aria-hidden="true" />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="line-clamp-2 text-sm font-bold text-ink">{title}</span>
        <span className="block truncate text-xs font-medium text-ink-2">
          {descriptor ? `${descriptor} · ` : ''}
          {offer.storeName}
        </span>
        <span className="mt-0.5 flex items-center justify-between gap-2">
          <PriceDisplay amount={amount} locale={locale} size="sm" />
          {existing ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-ink-3">
              <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('shopping.alreadyInList')}</span>
            </span>
          ) : pending ? (
            <LoaderCircle className="h-4 w-4 shrink-0 animate-spin text-ink-3" aria-hidden="true" />
          ) : (
            <Plus className="h-4 w-4 shrink-0 text-berry-deep" aria-hidden="true" />
          )}
        </span>
      </span>
    </div>
  )
}

/**
 * Belanja add-item dialog: searches verified public offers for the active list
 * and keeps free-text "barang sendiri" as a fallback. Own items stay available
 * inline on the empty state; this modal is opened by the floating + button.
 */
export function ShoppingAddItemModal({
  open,
  locale,
  regionId,
  targetListName,
  existingOfferIds,
  error = null,
  onClose,
  onAddOffer,
  onAddCustomItem,
}: ShoppingAddItemModalProps) {
  const { t } = useTranslation()
  const listboxId = useId()
  const [queryText, setQueryText] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(-1)
  const [pendingChoice, setPendingChoice] = useState<PendingChoice>(null)
  const [mirroredOpen, setMirroredOpen] = useState(false)

  // Render-phase mirror reset when the dialog opens (zero setState-in-effect).
  if (open !== mirroredOpen) {
    setMirroredOpen(open)
    setQueryText('')
    setDebouncedQuery('')
    setActiveIndex(-1)
    setPendingChoice(null)
  }

  const trimmedQuery = queryText.trim().replace(/\s+/g, ' ')
  const customLabel = trimmedQuery
  const effectiveQuery = trimmedQuery ? debouncedQuery : ''

  useEffect(() => {
    if (!trimmedQuery) {
      return
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmedQuery)
    }, DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
    }
  }, [trimmedQuery])

  const searchQuery = useQuery({
    ...publicOffersQueryOptions({
      regionId: regionId ?? null,
      q: effectiveQuery,
      limit: RESULT_LIMIT,
    }),
    enabled: open && effectiveQuery.length > 0,
    retry: false,
  })

  const offers = effectiveQuery.length > 0 ? (searchQuery.data?.items ?? []) : []
  const isWaitingForResults =
    trimmedQuery.length > 0 &&
    (effectiveQuery !== trimmedQuery ||
      (effectiveQuery.length > 0 && (searchQuery.isFetching || searchQuery.isPending)))
  const isSettled =
    trimmedQuery.length > 0 && effectiveQuery === trimmedQuery && !isWaitingForResults
  const isSettledWithResults = isSettled && !searchQuery.isError && offers.length > 0
  const activeOptionId =
    isSettledWithResults && activeIndex >= 0 && activeIndex < offers.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined
  const adding = pendingChoice !== null

  const handleAddOffer = async (offer: PublicOfferDto) => {
    if (pendingChoice !== null || existingOfferIds.has(offer.offerId)) {
      return
    }
    setPendingChoice({ kind: 'offer', offerId: offer.offerId })
    try {
      const added = await onAddOffer(offer)
      if (added) {
        onClose()
      }
    } catch {
      // Parent exposes the mutation error via `error`.
    } finally {
      setPendingChoice(null)
    }
  }

  const handleAddCustom = async () => {
    if (!customLabel || pendingChoice !== null) {
      return
    }
    setPendingChoice({ kind: 'custom' })
    try {
      const added = await onAddCustomItem(customLabel)
      if (added) {
        onClose()
      }
    } catch {
      // Parent exposes the mutation error via `error`.
    } finally {
      setPendingChoice(null)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      if (!isSettledWithResults) {
        return
      }
      event.preventDefault()
      setActiveIndex((previous) => (previous + 1 < offers.length ? previous + 1 : 0))
      return
    }
    if (event.key === 'ArrowUp') {
      if (!isSettledWithResults) {
        return
      }
      event.preventDefault()
      setActiveIndex((previous) => (previous - 1 >= 0 ? previous - 1 : offers.length - 1))
      return
    }
    if (event.key === 'Enter') {
      if (adding) {
        event.preventDefault()
        return
      }
      if (isSettledWithResults && activeIndex >= 0 && activeIndex < offers.length) {
        event.preventDefault()
        const chosen = offers[activeIndex]
        if (chosen) {
          void handleAddOffer(chosen)
        }
        return
      }
      if (isSettled && !searchQuery.isError && offers.length === 0 && customLabel) {
        event.preventDefault()
        void handleAddCustom()
      }
    }
  }

  return (
    <ModalDialog
      tone="a1"
      open={open}
      onClose={onClose}
      title={t('shopping.addItem')}
      description={
        targetListName
          ? t('shopping.addItemDescriptionList', { list: targetListName })
          : t('shopping.addItemDescription')
      }
      closeDisabled={adding}
    >
      <div className="space-y-3">
        <div className="space-y-1">
          <label htmlFor="shopping-add-item-search" className="block text-xs font-bold text-ink-2">
            {t('shopping.catalogSearchLabel')}
          </label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
              aria-hidden="true"
            />
            <input
              id="shopping-add-item-search"
              type="text"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={isSettledWithResults}
              aria-controls={isSettledWithResults ? listboxId : undefined}
              aria-activedescendant={activeOptionId}
              autoComplete="off"
              maxLength={120}
              value={queryText}
              onChange={(event) => {
                const value = event.target.value
                setQueryText(value)
                if (!value.trim()) {
                  setDebouncedQuery('')
                }
                setActiveIndex(-1)
              }}
              onKeyDown={handleKeyDown}
              placeholder={t('shopping.catalogSearchPlaceholder')}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface py-2 pr-3 pl-9 text-base font-medium text-ink placeholder:text-ink-3 sm:text-sm"
            />
          </div>
        </div>

        {trimmedQuery.length > 0 ? (
          isWaitingForResults ? (
            <p
              role="status"
              className="flex items-center gap-2 rounded-xl border border-a1-gold-line-soft bg-surface px-3 py-2.5 text-xs font-semibold text-ink-2"
            >
              <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              <span>{t('shopping.catalogSearching')}</span>
            </p>
          ) : searchQuery.isError ? (
            <p
              role="alert"
              className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2.5 text-xs font-semibold text-danger"
            >
              {t('shopping.catalogSearchError')}
            </p>
          ) : isSettledWithResults ? (
            <div
              id={listboxId}
              role="listbox"
              aria-label={t('shopping.catalogSearchLabel')}
              className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-a1-gold-line-mid bg-surface p-1.5 shadow-[var(--a1-shadow-card)]"
            >
              {offers.map((offer, index) => (
                <CatalogOfferOption
                  key={offer.offerId}
                  optionId={`${listboxId}-opt-${index}`}
                  offer={offer}
                  locale={locale}
                  active={index === activeIndex}
                  existing={existingOfferIds.has(offer.offerId)}
                  pending={
                    pendingChoice?.kind === 'offer' && pendingChoice.offerId === offer.offerId
                  }
                  onHover={() => setActiveIndex(index)}
                  onSelect={() => {
                    void handleAddOffer(offer)
                  }}
                />
              ))}
            </div>
          ) : (
            <p
              role="status"
              className="rounded-xl border border-a1-gold-line-soft bg-surface px-3 py-2.5 text-xs font-semibold text-ink-2"
            >
              {t('shopping.catalogSearchEmpty')}
            </p>
          )
        ) : (
          <p className="text-xs font-medium text-ink-2">{t('shopping.catalogSearchHint')}</p>
        )}

        {trimmedQuery.length > 0 ? (
          <button
            type="button"
            disabled={adding}
            onClick={() => {
              void handleAddCustom()
            }}
            className="flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-dashed border-a1-gold-line-strong bg-surface px-3 py-2 text-left text-xs font-bold text-ink transition-colors hover:bg-surface-2 disabled:opacity-50"
          >
            {pendingChoice?.kind === 'custom' ? (
              <LoaderCircle className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span className="min-w-0 flex-1">
              {t('shopping.addCustomFallback', { query: trimmedQuery })}
            </span>
          </button>
        ) : null}

        {error ? (
          <p role="alert" className="text-sm font-semibold text-danger">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end">
          <button
            type="button"
            disabled={adding}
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
