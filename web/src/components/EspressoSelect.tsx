import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '../lib/cn'

export interface EspressoSelectOption {
  value: string
  label: string
}

export interface EspressoSelectProps {
  ariaLabel: string
  value: string
  options: readonly EspressoSelectOption[]
  onChange: (value: string) => void
  className?: string
}

/**
 * Pill select whose option list renders in the espresso palette. Native
 * <select> popups are OS-drawn and can't be themed, so the listbox is custom.
 */
export function EspressoSelect({
  ariaLabel,
  value,
  options,
  onChange,
  className,
}: EspressoSelectProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const listboxId = useId()
  const selected = options.find((option) => option.value === value) ?? options[0]
  // WCAG 2.5.3 (label-content-name-mismatch): the trigger's visible text is
  // the selected option, so the accessible name must include it rather than
  // being only the field label (#1129). The listbox keeps the bare field label.
  const triggerLabel = selected ? `${ariaLabel}: ${selected.label}` : ariaLabel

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

  const choose = (next: string) => {
    onChange(next)
    setOpen(false)
    triggerRef.current?.focus()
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
        <span className="truncate">{selected?.label}</span>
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
          {options.map((option) => {
            const isSelected = option.value === selected?.value
            return (
              <li key={option.value} role="none">
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => choose(option.value)}
                  className={cn(
                    // 44px touch row (#1038); label stays at the 12px floor.
                    'flex min-h-[44px] w-full items-center rounded-xl px-2.5 py-2 text-left text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold',
                    isSelected
                      ? 'bg-a1-gold-wash-14 text-a1-gold-hi'
                      : 'text-a1-cream hover:bg-a1-wash-on-dark'
                  )}
                >
                  {option.label}
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}
