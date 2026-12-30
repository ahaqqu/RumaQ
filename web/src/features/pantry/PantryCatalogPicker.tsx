import { useEffect, useId, useState, type KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link2, Package, Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { formatSizeLabel } from '../../lib/truth-formatters'
import {
  pantryCatalogSearchQueryOptions,
  type PantryProductSummaryDto,
} from '../../lib/pantry-queries'
import { buildProductDisplayName } from './pantry-utils'

export interface PantryCatalogPickerProps {
  selectedProduct: PantryProductSummaryDto | null
  onSelect: (product: PantryProductSummaryDto) => void
  onClear: () => void
  disabled?: boolean
}

const DEBOUNCE_MS = 250

/**
 * Optional debounced accessible combobox querying approved catalog products
 * via GET /account/household/pantry/catalog-search.
 */
export function PantryCatalogPicker({
  selectedProduct,
  onSelect,
  onClear,
  disabled = false,
}: PantryCatalogPickerProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const inputId = useId()
  const listboxId = useId()

  const [queryText, setQueryText] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)

  useEffect(() => {
    const trimmed = queryText.trim()
    if (!trimmed) {
      return
    }
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed)
    }, DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
    }
  }, [queryText])

  const effectiveQuery = queryText.trim() ? debouncedQuery : ''
  const searchQuery = useQuery({
    ...pantryCatalogSearchQueryOptions(effectiveQuery, 10),
    enabled: !disabled && selectedProduct === null && effectiveQuery.length > 0,
    retry: false,
  })

  const products = searchQuery.data?.products ?? []
  const isDropdownOpen = open && selectedProduct === null && queryText.trim().length > 0
  const isSettledWithResults =
    isDropdownOpen &&
    effectiveQuery === queryText.trim() &&
    !searchQuery.isFetching &&
    !searchQuery.isError &&
    products.length > 0
  const activeOptionId =
    isSettledWithResults && activeIndex >= 0 && activeIndex < products.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined

  const handleSelectProduct = (product: PantryProductSummaryDto) => {
    onSelect(product)
    setQueryText('')
    setDebouncedQuery('')
    setOpen(false)
    setActiveIndex(-1)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      if (products.length === 0) {
        return
      }
      event.preventDefault()
      setOpen(true)
      setActiveIndex((prev) => (prev + 1 < products.length ? prev + 1 : 0))
      return
    }
    if (event.key === 'ArrowUp') {
      if (products.length === 0) {
        return
      }
      event.preventDefault()
      setOpen(true)
      setActiveIndex((prev) => (prev - 1 >= 0 ? prev - 1 : products.length - 1))
      return
    }
    if (
      event.key === 'Enter' &&
      isSettledWithResults &&
      activeIndex >= 0 &&
      activeIndex < products.length
    ) {
      event.preventDefault()
      const chosen = products[activeIndex]
      if (chosen) {
        handleSelectProduct(chosen)
      }
      return
    }
    if (event.key === 'Escape' && isDropdownOpen) {
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      setActiveIndex(-1)
    }
  }

  if (selectedProduct) {
    const label = buildProductDisplayName(selectedProduct)
    return (
      <div className="space-y-1.5">
        <span className="block text-sm font-semibold text-ink">
          {t('pantry.catalogPicker.label')}
        </span>
        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-ink/30 bg-emerald-soft px-3 py-2 text-emerald-ink">
          <Link2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold">{t('pantry.catalogPicker.linkedPrefix')}</p>
            <p className="truncate text-sm font-bold text-ink">
              {label}
              {selectedProduct.sizeLabel
                ? ` · ${formatSizeLabel(selectedProduct.sizeLabel, locale)}`
                : ''}
            </p>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={onClear}
            aria-label={t('pantry.catalogPicker.clearLink')}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-emerald-ink/25 bg-surface text-ink hover:bg-surface-2 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="relative space-y-1.5">
      <label htmlFor={inputId} className="block text-sm font-semibold text-ink">
        {t('pantry.catalogPicker.label')}
      </label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-3"
          aria-hidden="true"
        />
        <input
          id={inputId}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isSettledWithResults}
          aria-controls={isSettledWithResults ? listboxId : undefined}
          aria-activedescendant={activeOptionId}
          autoComplete="off"
          disabled={disabled}
          value={queryText}
          onFocus={() => {
            if (queryText.trim().length > 0) {
              setOpen(true)
            }
          }}
          onChange={(event) => {
            const value = event.target.value
            setQueryText(value)
            if (!value.trim()) {
              setDebouncedQuery('')
            }
            setOpen(value.trim().length > 0)
            setActiveIndex(-1)
          }}
          onKeyDown={handleKeyDown}
          placeholder={t('pantry.catalogPicker.placeholder')}
          className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface py-2 pr-3 pl-9 text-base font-medium text-ink placeholder:text-ink-3 disabled:opacity-60 sm:text-sm"
        />
      </div>

      {isSettledWithResults ? (
        <div
          id={listboxId}
          role="listbox"
          aria-label={t('pantry.catalogPicker.label')}
          className="z-20 max-h-56 overflow-y-auto rounded-xl border border-a1-gold-line-mid bg-surface p-1.5 shadow-lg"
        >
          {products.map((product, index) => {
            const displayName = buildProductDisplayName(product)
            const descriptor = [product.variant, formatSizeLabel(product.sizeLabel, locale)]
              .filter(Boolean)
              .join(' · ')
            const isHighlighted = index === activeIndex
            return (
              <div
                key={product.id}
                id={`${listboxId}-opt-${index}`}
                role="option"
                aria-selected={isHighlighted}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(event) => {
                  event.preventDefault()
                  handleSelectProduct(product)
                }}
                className={cn(
                  'flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors',
                  isHighlighted ? 'bg-gold-soft text-ink' : 'text-ink hover:bg-surface-2'
                )}
              >
                {product.image?.url ? (
                  <img
                    src={product.image.url}
                    alt=""
                    className="h-9 w-9 shrink-0 rounded-lg border border-line bg-surface-2 object-cover"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2 text-ink-3"
                  >
                    <Package className="h-4 w-4" />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-bold text-ink">{displayName}</span>
                  {descriptor ? (
                    <span className="block truncate text-xs text-ink-2">{descriptor}</span>
                  ) : null}
                </span>
              </div>
            )
          })}
        </div>
      ) : isDropdownOpen ? (
        <div className="z-20 rounded-xl border border-a1-gold-line-mid bg-surface p-1.5 shadow-lg">
          {effectiveQuery !== queryText.trim() || searchQuery.isFetching ? (
            <p role="status" className="px-3 py-2 text-xs font-semibold text-ink-2">
              {t('pantry.catalogPicker.searching')}
            </p>
          ) : searchQuery.isError ? (
            <p role="alert" className="px-3 py-2 text-xs font-semibold text-danger">
              {t('pantry.catalogPicker.error')}
            </p>
          ) : (
            <p role="status" className="px-3 py-2 text-xs font-semibold text-ink-2">
              {t('pantry.catalogPicker.empty')}
            </p>
          )}
        </div>
      ) : null}
    </div>
  )
}
