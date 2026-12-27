import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../i18n'
import { cn } from '../lib/cn'
import { formatIdr } from '../lib/truth-formatters'

export interface PriceDisplayProps {
  amount: string | number | null | undefined
  locale?: AppLocale
  muted?: boolean
  size?: 'sm' | 'md' | 'lg'
  strikethrough?: boolean
  className?: string
}

const SIZE_CLASSES: Record<NonNullable<PriceDisplayProps['size']>, string> = {
  sm: 'text-sm font-bold leading-none',
  md: 'text-xl font-extrabold leading-none',
  // A1 card promo price is 22px (#1161), matching the 22px design-system floor.
  // leading-none stays in the same class argument: twMerge drops it when passed
  // separately before the text-size token, which would restore the 1.5 line height.
  lg: 'text-[22px] font-extrabold leading-none',
}

/**
 * Displays an IDR currency amount with small "Rp" prefix and tabular numerals.
 * Never renders Rp0 for null/undefined amounts.
 */
export function PriceDisplay({
  amount,
  locale,
  muted = false,
  size = 'lg',
  strikethrough = false,
  className,
}: PriceDisplayProps) {
  const { i18n, t } = useTranslation()
  const resolvedLocale: AppLocale = locale ?? (i18n.language === 'en' ? 'en' : 'id')
  const formatted = amount !== null && amount !== undefined ? formatIdr(amount, resolvedLocale) : ''

  if (!formatted) {
    return (
      <span className={cn('text-sm font-semibold text-ink-2', className)}>
        {t('common.priceUnavailable')}
      </span>
    )
  }

  const spoken = `Rp ${formatted}`

  if (strikethrough) {
    return (
      <s
        className={cn('tabular-nums whitespace-nowrap text-xs font-semibold text-ink-3', className)}
      >
        <span className="sr-only">{spoken}</span>
        <span aria-hidden="true">Rp {formatted}</span>
      </s>
    )
  }

  return (
    <span
      className={cn(
        'inline-flex items-baseline gap-0.5 tabular-nums tracking-tight',
        SIZE_CLASSES[size],
        muted ? 'text-ink-2' : 'text-berry-deep',
        className
      )}
    >
      <span className="sr-only">{spoken}</span>
      <span aria-hidden="true" className="price-rp">
        Rp
      </span>
      <span aria-hidden="true">{formatted}</span>
    </span>
  )
}
