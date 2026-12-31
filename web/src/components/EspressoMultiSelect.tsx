import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '../lib/cn'

export interface EspressoMultiSelectOption {
  value: string
  label: string
}

export interface EspressoMultiSelectProps {
  ariaLabel: string
  /** Currently selected option values; empty = all (unfiltered). */
  values: readonly string[]
  options: readonly EspressoMultiSelectOption[]
  /** Label for the unfiltered state ("Semua toko"). */
  allLabel: string
  /** Label for a non-empty selection ("3 toko dipilih"); also the row group summary. */
  selectedLabel: (count: number) => string
  onChange: (values: string[]) => void
  className?: string
}

/**
 * Multi-store sibling of `EspressoSelect`: the same gold-hairline espresso
 * trigger and listbox, but rows toggle membership with checkboxes and stay
 * open so several stores can be combined (owner request 2027-01-01). An empty
 * selection means every store; the leading "all" row clears the selection in
 * one tap.
 */
export function EspressoMultiSelect({
  ariaLabel,
  values,
  options,
  allLabel,
  selectedLabel,
  onChange,
  className,
}: EspressoMultiSelectProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const listboxId = useId()
  const selected = new Set(values)
  // WCAG 2.5.3 (label-content-name-mismatch): the trigger's visible text is
  // the selection summary, so the accessible name must include it (#1129).
  const visibleText = values.length === 0 ? allLabel : selectedLabel(values.length)
  const triggerLabel = `${ariaLabel}: ${visibleText}`

  useEffect(() => {
    if (!open) {
      return
    }
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const toggle = (value: string) => {
    const next = selected.has(value) ? values.filter((v) => v !== value) : [...values, value]
    onChange(next)
  }

  return (
    <div ref={rootRef} className={cn('relative min-w-0', className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={triggerLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            setOpen(true)
          }
        }}
        className="flex min-h-[44px] w-full items-center justify-between gap-1.5 rounded-full border border-a1-gold-line-soft bg-a1-wash-on-dark px-2.5 text-left text-xs font-bold text-a1-cream transition-colors hover:bg-a1-wash-on-dark-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
      >
        <span className="truncate">{visibleText}</span>
        <ChevronDown
          className={cn(
            'h-3.5 w-3.5 shrink-0 opacity-70 transition-transform',
            open && 'rotate-180'
          )}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          className="absolute left-0 top-full z-40 mt-1 max-h-64 w-full overflow-y-auto rounded-2xl border border-a1-gold-line-mid bg-a1-espresso p-1 shadow-[var(--a1-shadow-panel)]"
        >
          <li key="all" role="none">
            <button
              type="button"
              role="option"
              aria-selected={values.length === 0}
              onClick={() => {
                onChange([])
                setOpen(false)
                triggerRef.current?.focus()
              }}
              className={cn(
                'flex min-h-[44px] w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold',
                values.length === 0
                  ? 'bg-a1-gold-wash-14 text-a1-gold-hi'
                  : 'text-a1-cream hover:bg-a1-wash-on-dark'
              )}
            >
              <CheckboxMark checked={values.length === 0} />
              <span className="truncate">{allLabel}</span>
            </button>
          </li>
          {options.map((option) => {
            const isSelected = selected.has(option.value)
            return (
              <li key={option.value} role="none">
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => toggle(option.value)}
                  className={cn(
                    // 44px touch row (#1038); label stays at the 12px floor.
                    'flex min-h-[44px] w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold',
                    isSelected
                      ? 'bg-a1-gold-wash-14 text-a1-gold-hi'
                      : 'text-a1-cream hover:bg-a1-wash-on-dark'
                  )}
                >
                  <CheckboxMark checked={isSelected} />
                  <span className="truncate">{option.label}</span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}

function CheckboxMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'grid h-4 w-4 shrink-0 place-items-center rounded-[5px] border transition-colors',
        checked ? 'border-a1-gold-hi bg-a1-gold-hi text-a1-espresso' : 'border-a1-muted'
      )}
    >
      {checked ? <Check className="h-3 w-3" strokeWidth={3} /> : null}
    </span>
  )
}
