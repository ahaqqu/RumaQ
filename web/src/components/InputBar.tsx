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
  /**
   * Label surface: `a1` (default) sits on the dark A1 canvas; `light` sits on
   * porcelain `.a1-panel` surfaces such as the Shopping empty state (#1164).
   */
  tone?: 'a1' | 'light'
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
 * Shared 52px A1 search pill with a 44px submit button and a 44px clear hit
 * area (review 2026-12-24 M5; #1038, restyled in #1161). The gold-edged
 * #2B2421 surface is used by Home search, Promos search, the Favorit keyword
 * field, and the Shopping own-item field; it reads on both the espresso A1
 * canvas and porcelain `.a1-panel` surfaces. The input
 * keeps `.search-field` so the dark surface gets the gold focus-visible ring
 * (#1059), and the form itself rings gold on focus-within.
 */
export function InputBar({
  id,
  value,
  onValueChange,
  onSubmit,
  label,
  showLabel = false,
  tone = 'a1',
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
        <label
          htmlFor={id}
          className={cn(
            'mb-1.5 block text-xs font-bold',
            tone === 'light' ? 'text-ink-2' : 'text-a1-cream-2'
          )}
        >
          {label}
        </label>
      ) : null}
      <div className="a1-search flex min-h-[52px] items-center gap-1 rounded-2xl py-1 pl-3.5 pr-1">
        <Icon className="h-[19px] w-[19px] shrink-0 text-gold" aria-hidden="true" />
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
          className="search-field min-h-[44px] min-w-0 flex-1 rounded-lg bg-transparent px-1 text-sm font-semibold text-a1-cream outline-none placeholder:text-a1-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
        />
        {clear ? (
          // 44x44 target (#1038); the soft white wash matches the A1 clear chip.
          <button
            type="button"
            onClick={clear.onClick}
            aria-label={clear.label}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-a1-wash-on-dark text-a1-muted transition-colors hover:bg-a1-wash-on-dark-strong hover:text-a1-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="submit"
          disabled={submitDisabled}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[image:var(--a1-gold-button)] text-a1-espresso shadow-[var(--a1-shadow-button)] transition-[filter,transform] hover:brightness-[1.07] active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-60"
        >
          <SubmitIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="sr-only">{submitLabel}</span>
        </button>
      </div>
    </form>
  )
}
