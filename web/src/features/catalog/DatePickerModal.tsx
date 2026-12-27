import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { formatWibDate, formatWibDateRange } from '../../lib/truth-formatters'
import { getCatalogCopy } from './catalog-copy'

export interface DatePickerModalProps {
  open: boolean
  /** The selected single date. */
  selectedDate?: string
  referenceDate?: string
  /** Inclusive promo window (meta.promoRange); days outside render disabled. */
  minDate?: string
  maxDate?: string
  onSelectDate?: (isoDate: string | undefined) => void
  onClose: () => void
}

function parseYearMonth(isoDate: string | undefined): { year: number; month: number } {
  if (isoDate) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate)
    if (match) {
      return { year: Number(match[1]), month: Number(match[2]) - 1 }
    }
  }
  const now = new Date()
  const jakarta = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
  }).format(now)
  const [y, m] = jakarta.split('-')
  return { year: Number(y ?? 2026), month: Number(m ?? 12) - 1 }
}

function toIsoDate(year: number, monthIndex: number, day: number): string {
  const mm = String(monthIndex + 1).padStart(2, '0')
  const dd = String(day).padStart(2, '0')
  return `${year}-${mm}-${dd}`
}

function todayJakarta(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

const WEEKDAYS_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'] as const
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

/**
 * Accessible single-date calendar modal with >=44px day cells. Days outside
 * the inclusive promo window (minDate..maxDate) render disabled, and the
 * grid opens on the window's first month when today sits outside it.
 */
export function DatePickerModal({
  open,
  selectedDate,
  referenceDate,
  minDate,
  maxDate,
  onSelectDate,
  onClose,
}: DatePickerModalProps) {
  const { i18n } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)

  const today = todayJakarta()
  const todayInWindow =
    (minDate === undefined || today >= minDate) && (maxDate === undefined || today <= maxDate)
  // Open on the selected day, else on today's month while today is inside
  // the window, else on the window's first month — never a month of empty
  // days when the window sits elsewhere.
  const anchor = selectedDate ?? (todayInWindow ? referenceDate : minDate) ?? referenceDate
  const [cursor, setCursor] = useState<{ year: number; month: number }>(() =>
    parseYearMonth(anchor)
  )
  const [draftDate, setDraftDate] = useState<string | undefined>(selectedDate)
  const [mirrored, setMirrored] = useState<string | undefined>(selectedDate)

  if (mirrored !== selectedDate) {
    setMirrored(selectedDate)
    setDraftDate(selectedDate)
    if (anchor) {
      setCursor(parseYearMonth(anchor))
    }
  }

  // The modal is mounted with the page while meta is still pending, so the
  // cursor was constructed from today's month. Re-anchor on every open: the
  // window that arrives after mount (every cold load outside the window)
  // must win, and a month browsed before reopening must not linger.
  const [mirroredOpen, setMirroredOpen] = useState(false)
  if (open !== mirroredOpen) {
    setMirroredOpen(open)
    if (open) {
      setCursor(parseYearMonth(anchor))
    }
  }

  const firstWeekday = new Date(Date.UTC(cursor.year, cursor.month, 1)).getUTCDay()
  const daysInMonth = new Date(Date.UTC(cursor.year, cursor.month + 1, 0)).getUTCDate()
  const monthLabel = new Intl.DateTimeFormat(locale === 'id' ? 'id-ID' : 'en-US', {
    timeZone: 'UTC',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(cursor.year, cursor.month, 1)))

  const weekdays = locale === 'id' ? WEEKDAYS_ID : WEEKDAYS_EN

  const shiftMonth = (delta: number) => {
    setCursor((prev) => {
      const next = new Date(Date.UTC(prev.year, prev.month + delta, 1))
      return { year: next.getUTCFullYear(), month: next.getUTCMonth() }
    })
  }

  const summaryText = draftDate ? formatWibDate(draftDate, locale) : undefined

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={copy.promosDateModalTitle}
      description={copy.promosDateModalDesc}
    >
      <div className="space-y-4">
        {minDate !== undefined && maxDate !== undefined ? (
          <p className="text-xs font-semibold text-ink-2">
            {formatWibDateRange(minDate, maxDate, locale)}
          </p>
        ) : null}

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => shiftMonth(-1)}
            aria-label={copy.promosPrevMonth}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <span className="font-display text-base font-bold text-ink">{monthLabel}</span>
          <button
            type="button"
            onClick={() => shiftMonth(1)}
            aria-label={copy.promosNextMonth}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center">
          {weekdays.map((dayName) => (
            <span key={dayName} className="py-1 text-xs font-bold text-ink-3">
              {dayName}
            </span>
          ))}
          {Array.from({ length: firstWeekday }, (_, idx) => (
            <span key={`pad-${idx}`} aria-hidden="true" />
          ))}
          {Array.from({ length: daysInMonth }, (_, idx) => {
            const day = idx + 1
            const iso = toIsoDate(cursor.year, cursor.month, day)
            const isSelected = draftDate === iso
            const isToday = iso === today
            const outOfWindow =
              (minDate !== undefined && iso < minDate) || (maxDate !== undefined && iso > maxDate)
            return (
              <button
                key={iso}
                type="button"
                aria-label={
                  isToday
                    ? `${formatWibDate(iso, locale)} (${copy.promosToday})`
                    : formatWibDate(iso, locale)
                }
                aria-pressed={isSelected && !outOfWindow}
                aria-disabled={outOfWindow || undefined}
                aria-current={isToday ? 'date' : undefined}
                disabled={outOfWindow}
                onClick={() => setDraftDate(iso)}
                className={cn(
                  'relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-xs font-bold tabular-nums transition-colors',
                  outOfWindow
                    ? 'cursor-not-allowed border border-transparent bg-surface-2/40 text-ink-3/60'
                    : isSelected
                      ? 'a1-berry-cta a1-berry-cta-active text-white'
                      : 'border border-transparent bg-surface-2/60 text-ink hover:border-line-control hover:bg-surface-2'
                )}
              >
                {day}
                {isToday ? (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-1 h-1 w-1 rounded-full bg-current"
                  />
                ) : null}
              </button>
            )
          })}
        </div>

        {summaryText ? (
          <p className="text-xs font-semibold text-ink-2">
            {copy.promosSelectedDateLabel(summaryText)}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <button
            type="button"
            onClick={() => {
              onSelectDate?.(undefined)
              onClose()
            }}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2"
          >
            {copy.promosClearDate}
          </button>
          <button
            type="button"
            onClick={() => {
              onSelectDate?.(draftDate)
              onClose()
            }}
            className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-5 text-xs font-bold text-a1-espresso"
          >
            {copy.promosApplyDate}
          </button>
        </div>
      </div>
    </ModalDialog>
  )
}
