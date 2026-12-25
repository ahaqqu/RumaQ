import type { FormEvent } from 'react'
import { X, type LucideIcon } from 'lucide-react'
import { cn } from '../lib/cn'

export interface InputBarClear {
  label: string
  onClick: () => void
}

export interface InputBarProps {
  id: string
  value: string
  onValueChange: (value: string) => void
  onSubmit: () => void
  /** Visible label above the bar when `showLabel`; always the field's accessible name. */
  label: string
  showLabel?: boolean
  placeholder: string
  icon: LucideIcon
  submitIcon: LucideIcon
  submitLabel: string
  type?: 'search' | 'text'
  maxLength?: number
  autoComplete?: string
  submitDisabled?: boolean
  clear?: InputBarClear | null
  className?: string
}

/**
 * Shared 48px input bar with a 44px submit button and a 44px clear hit area
 * (review 2026-12-24 M5; #1038). The dark espresso pill is used by Home
 * search, Promos search, and the Favorit keyword field. The input keeps
 * `.search-field` so the dark surface gets the gold focus-visible ring (#1059).
 */
export function InputBar({
  id,
  value,
  onValueChange,
  onSubmit,
  label,
  showLabel = false,
  placeholder,
  icon: Icon,
  submitIcon: SubmitIcon,
  submitLabel,
  type = 'text',
  maxLength,
  autoComplete,
  submitDisabled = false,
  clear = null,
  className,
}: InputBarProps) {
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    onSubmit()
  }

  return (
    <form onSubmit={handleSubmit} className={cn('w-full', className)}>
      {showLabel ? (
        <label htmlFor={id} className="mb-1.5 block text-xs font-bold text-ink-2">
          {label}
        </label>
      ) : null}
      <div className="flex h-12 items-center gap-2.5 rounded-2xl bg-dark pl-3.5 pr-1 shadow-[0_8px_20px_rgba(33,28,25,0.14)]">
        <Icon className="h-[18px] w-[18px] shrink-0 text-placeholder-dark" aria-hidden="true" />
        {showLabel ? null : (
          <label htmlFor={id} className="sr-only">
            {label}
          </label>
        )}
        <input
          id={id}
          type={type}
          value={value}
          onChange={(event) => onValueChange(event.target.value)}
          placeholder={placeholder}
          maxLength={maxLength}
          autoComplete={autoComplete}
          className="search-field min-h-[44px] min-w-0 flex-1 rounded-lg bg-transparent text-sm font-semibold text-white outline-none placeholder:text-ink-muted-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
        />
        {clear ? (
          // 44x44 hit area (#1038); the negative margin keeps the 32x32 chip's
          // visual footprint and spacing unchanged.
          <button
            type="button"
            onClick={clear.onClick}
            aria-label={clear.label}
            className="grid h-11 w-11 shrink-0 -mx-1.5 place-items-center rounded-xl text-ink-muted-dark transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
          >
            <span
              aria-hidden="true"
              className="grid h-8 w-8 place-items-center rounded-[10px] bg-dark-2"
            >
              <X className="h-4 w-4" />
            </span>
          </button>
        ) : null}
        <button
          type="submit"
          disabled={submitDisabled}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-berry text-white transition-colors hover:bg-berry-hi focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-60"
        >
          <SubmitIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="sr-only">{submitLabel}</span>
        </button>
      </div>
    </form>
  )
}
