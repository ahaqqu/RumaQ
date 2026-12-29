import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, LoaderCircle, Package, Plus, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { CompactStoreBadge, resolveCompactOfferPricing } from '../../components/CompactOfferParts'
import { ModalDialog } from '../../components/ModalDialog'
import { OfferConditionChips } from '../../components/OfferConditionChip'
import { FACT_CHIP_CLASS } from '../../components/fact-chip'
import { PriceDisplay } from '../../components/PriceDisplay'
import type { PublicOfferDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { resolveCardImage } from '../../lib/card-image'
import { cn } from '../../lib/cn'
import { useIsMember } from '../../lib/member-preference'
import { deriveOfferConditionChips, deriveOfferConditionFacts } from '../../lib/offer-conditions'
import { publicOffersQueryOptions } from '../../lib/public-queries'
import { formatProductDescriptor, formatProductTitle } from '../../lib/truth-formatters'

const DEBOUNCE_MS = 250
const RESULT_LIMIT = 10

type PendingChoice = { kind: 'offer'; offerId: string } | { kind: 'custom' } | null

export interface ShoppingAddItemModalProps {
  open: boolean
  locale: AppLocale
  regionId?: string | null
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
  const isMember = useIsMember()
  const [imageFailed, setImageFailed] = useState(false)
  const image = resolveCardImage(offer)
  const showImage = !imageFailed && image.url !== null
  const title = formatProductTitle(offer.product)
  const sizeLabel = formatProductDescriptor({
    sizeLabel: offer.product.sizeLabel,
    packLabel: offer.product.packLabel,
  })
  const { amount, discount, showMemberTag } = resolveCompactOfferPricing(offer, isMember)
  const conditionChips = deriveOfferConditionChips(deriveOfferConditionFacts(offer, amount), {
    isMember,
    includeQuantityLimit: false,
  })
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
        'flex min-h-[52px] cursor-pointer items-center gap-2 rounded-xl border px-2 py-2 text-left text-sm transition-colors',
        active
          ? 'border-a1-gold-line-strong bg-gold-soft'
          : 'border-transparent hover:bg-surface-2',
        existing && 'cursor-default opacity-80'
      )}
    >
      <span className="a1-media-gold grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-surface-2">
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
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        {/* Row 1: product title + size, max two lines. */}
        <span
          data-testid="catalog-option-product"
          className="line-clamp-2 break-words text-sm font-bold leading-snug tracking-tight text-ink"
        >
          {title}
          {sizeLabel ? (
            <span className="ml-1.5 text-xs font-medium text-ink-3">{sizeLabel}</span>
          ) : null}
        </span>
        {/* Rows 2-3 merged: price + discount above store chip, action centered beside. */}
        <span data-testid="catalog-option-merged" className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span
              data-testid="catalog-option-price"
              className="flex min-w-0 flex-wrap items-center gap-1.5"
            >
              <PriceDisplay amount={amount} locale={locale} size="sm" />
              {discount ? (
                <span className="a1-gold-pill tabular-nums inline-flex shrink-0 items-center rounded-[7px] bg-gold-soft px-1.5 py-0.5 text-xs font-extrabold leading-[1.35]">
                  -{discount}%
                </span>
              ) : null}
            </span>
            <span
              data-testid="catalog-option-meta"
              className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1 overflow-hidden"
            >
              <CompactStoreBadge
                retailerSlug={offer.retailerSlug}
                retailerName={offer.retailerName}
                storeName={offer.storeName}
                className="min-w-0"
              />
              {/* Same order as cards/Favorit: store chip, Member tag, condition chips. */}
              {showMemberTag ? (
                <span className={FACT_CHIP_CLASS}>{t('home.memberTag')}</span>
              ) : null}
              <OfferConditionChips chips={conditionChips} />
            </span>
          </span>
          <span
            data-testid="catalog-option-action"
            className="inline-flex shrink-0 items-center justify-center gap-1.5"
          >
            {existing ? (
              <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-ink-3">
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{t('shopping.alreadyInList')}</span>
              </span>
            ) : pending ? (
              <LoaderCircle
                className="h-4 w-4 shrink-0 animate-spin text-ink-3"
                aria-hidden="true"
              />
            ) : (
              <Plus className="h-4 w-4 shrink-0 text-berry-deep" aria-hidden="true" />
            )}
          </span>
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
  existingOfferIds,
  error = null,
  onClose,
  onAddOffer,
  onAddCustomItem,
}: ShoppingAddItemModalProps) {
  const { t } = useTranslation()
  const listboxId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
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
      // Keep the dialog open after adding so the shopper can add several items;
      // the added offer turns into the disabled "Sudah ada" state via existingOfferIds.
      await onAddOffer(offer)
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
        setQueryText('')
        setDebouncedQuery('')
        setActiveIndex(-1)
        inputRef.current?.focus()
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
      closeDisabled={adding}
      className="p-4 sm:p-5"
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
              ref={inputRef}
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
              className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-a1-gold-line-mid bg-surface p-1 shadow-[var(--a1-shadow-card)]"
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
              <Plus className="h-4 w-4 shrink-0 text-berry-deep" aria-hidden="true" />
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
            data-testid="shopping-add-item-close"
            disabled={adding}
            onClick={onClose}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
          >
            {t('common.close')}
          </button>
        </div>
      </div>
    </ModalDialog>
  )
}
