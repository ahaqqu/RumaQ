import { useId, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { formatWibDate, formatWibDateRange } from '../../lib/truth-formatters'
import { getCatalogCopy } from './catalog-copy'

export interface DatePickerModalProps {
  open: boolean
  /** The selected single date (rendered as the sole filled day). */
  selectedDate?: string
  /** The selected inclusive range (rendered as two endpoints plus a wash). */
  selectedRange?: { from: string; to: string }
  referenceDate?: string
  /** Inclusive promo window (meta.promoRange); days outside render disabled and labelled. */
  minDate?: string
  maxDate?: string
  /** Apply a start-only selection as a single date. */
  onSelectDate?: (isoDate: string | undefined) => void
  /** Apply a start+end selection as an inclusive range (overlap matching, #1140). */
  onSelectRange?: (range: { from: string; to: string } | undefined) => void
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

/**
 * Adds calendar days with `new Date(year, monthIndex, daySerial)` so values
 * past the end of a month roll accurately into the next month/year (§5.4).
 */
function addCalendarDays(isoDate: string, days: number): string {
  const [yearStr, monthStr, dayStr] = isoDate.split('-')
  const date = new Date(Number(yearStr), Number(monthStr) - 1, Number(dayStr) + days)
  return toIsoDate(date.getFullYear(), date.getMonth(), date.getDate())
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
 * Accessible calendar modal with >=44px day cells and one unified tap flow
 * (owner review 2027-01-01): the first tap picks a start day, a second tap on
 * a later day completes the range, tapping an earlier day restarts the range,
 * and tapping the pending start clears it. Applying a start-only draft keeps
 * the single-date filter; a start+end draft applies the inclusive range, so
 * range selection needs no hidden mode switch. Days outside the inclusive
 * promo window (minDate..maxDate) render disabled, the grid opens on the
 * window's first month when today sits outside it, and the window itself is
 * labelled ("Promo terbit: …") so its purpose is explicit.
 */
export function DatePickerModal({
  open,
  selectedDate,
  selectedRange,
  referenceDate,
  minDate,
  maxDate,
  onSelectDate,
  onSelectRange,
  onClose,
}: DatePickerModalProps) {
  const { i18n } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)
  const rangeSummaryId = useId()

  const today = todayJakarta()
  const todayInWindow =
    (minDate === undefined || today >= minDate) && (maxDate === undefined || today <= maxDate)
  const selectedRangeFrom = selectedRange?.from
  const selectedRangeTo = selectedRange?.to
  // Open on the selected day/range start, else on today's month while today is
  // inside the window, else on the window's first month — never a month of
  // empty days when the window sits elsewhere.
  const anchor =
    selectedRangeFrom ?? selectedDate ?? (todayInWindow ? referenceDate : minDate) ?? referenceDate
  const [cursor, setCursor] = useState<{ year: number; month: number }>(() =>
    parseYearMonth(anchor)
  )
  const [draftStart, setDraftStart] = useState<string | undefined>(
    selectedRangeFrom ?? selectedDate
  )
  const [draftEnd, setDraftEnd] = useState<string | undefined>(selectedRangeTo)

  const mirrorKey = `${selectedDate ?? ''}|${selectedRangeFrom ?? ''}|${selectedRangeTo ?? ''}`
  const [mirroredKey, setMirroredKey] = useState(mirrorKey)
  if (mirroredKey !== mirrorKey) {
    setMirroredKey(mirrorKey)
    setDraftStart(selectedRangeFrom ?? selectedDate)
    setDraftEnd(selectedRangeTo)
    if (anchor) {
      setCursor(parseYearMonth(anchor))
    }
  }

  // The modal is mounted with the page while meta is still pending, so the
  // cursor was constructed from today's month. Re-anchor on every open: the
  // window that arrives after mount (every cold load outside the window)
  // must win, and a month browsed before reopening must not linger. A draft
  // from the previous close is discarded on reopen.
  const [mirroredOpen, setMirroredOpen] = useState(false)
  if (open !== mirroredOpen) {
    setMirroredOpen(open)
    if (open) {
      setDraftStart(selectedRangeFrom ?? selectedDate)
      setDraftEnd(selectedRangeTo)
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

  const isInWindow = (iso: string) =>
    (minDate === undefined || iso >= minDate) && (maxDate === undefined || iso <= maxDate)
  const next7End = addCalendarDays(today, 6)
  const showTodayPreset = isInWindow(today)
  const showNext7Preset = isInWindow(today) && isInWindow(next7End)

  const handleDayTap = (iso: string) => {
    if (draftStart === undefined || draftEnd !== undefined || iso === draftStart) {
      // No start yet, a complete range, or the pending start itself: start a
      // fresh selection (tapping the start clears it).
      setDraftStart(iso === draftStart && draftEnd === undefined ? undefined : iso)
      setDraftEnd(undefined)
    } else if (iso < draftStart) {
      // Tapping earlier than the start swaps the endpoints.
      setDraftStart(iso)
      setDraftEnd(draftStart)
    } else {
      setDraftEnd(iso)
    }
  }

  const rangeComplete = draftStart !== undefined && draftEnd !== undefined
  const hasDraft = draftStart !== undefined
  const summaryText = !hasDraft
    ? copy.promosDateRangeSummaryEmpty
    : !rangeComplete
      ? copy.promosDateRangeSingleHint
      : copy.promosDateRangeSummaryComplete(formatWibDateRange(draftStart, draftEnd, locale))

  const handleClear = () => {
    onSelectDate?.(undefined)
    onSelectRange?.(undefined)
    onClose()
  }

  const handleApply = () => {
    if (draftStart === undefined) return
    if (rangeComplete && draftEnd !== undefined) {
      onSelectRange?.({ from: draftStart, to: draftEnd })
    } else {
      onSelectDate?.(draftStart)
    }
    onClose()
  }

  return (
    <ModalDialog open={open} onClose={onClose} title={copy.promosDateModalTitle} tone="a1">
      <div className="space-y-4">
        {minDate !== undefined && maxDate !== undefined ? (
          <p className="text-xs font-semibold text-ink-2">
            {copy.promosDateWindowLabel(formatWibDateRange(minDate, maxDate, locale))}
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
            const isStart = draftStart === iso
            const isEnd = draftEnd === iso
            const isEndpoint = isStart || isEnd
            const isInRange =
              draftStart !== undefined &&
              draftEnd !== undefined &&
              iso > draftStart &&
              iso < draftEnd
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
                aria-pressed={isEndpoint && !outOfWindow}
                aria-disabled={outOfWindow || undefined}
                aria-current={isToday ? 'date' : undefined}
                disabled={outOfWindow}
                onClick={() => handleDayTap(iso)}
                className={cn(
                  'relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-xs font-bold tabular-nums transition-colors',
                  outOfWindow
                    ? 'cursor-not-allowed border border-transparent bg-surface-2/40 text-ink-3/60'
                    : isEndpoint
                      ? 'a1-berry-cta a1-berry-cta-active text-white'
                      : isInRange
                        ? 'bg-a1-gold-wash-14 text-a1-espresso'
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

        <p
          id={rangeSummaryId}
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="text-xs font-semibold text-ink-2"
        >
          {summaryText}
        </p>

        {showTodayPreset || showNext7Preset ? (
          <div className="flex flex-wrap items-center gap-2">
            {showTodayPreset ? (
              <button
                type="button"
                onClick={() => {
                  onSelectDate?.(today)
                  onClose()
                }}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
              >
                {copy.promosToday}
              </button>
            ) : null}
            {showNext7Preset ? (
              <button
                type="button"
                onClick={() => {
                  onSelectRange?.({ from: today, to: next7End })
                  onClose()
                }}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
              >
                {copy.promosDatePresetNext7}
              </button>
            ) : null}
          </div>
        ) : null}

        <div className="sticky bottom-0 z-10 -mx-5 -mb-5 flex flex-wrap items-center justify-between gap-2 border-t border-line bg-[var(--a1-card-bottom)] px-5 pb-5 pt-3">
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
          >
            {copy.promosClearDate}
          </button>
          <button
            type="button"
            disabled={!hasDraft}
            aria-disabled={!hasDraft || undefined}
            aria-describedby={rangeSummaryId}
            onClick={handleApply}
            className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-4 text-sm font-bold text-a1-espresso disabled:cursor-not-allowed disabled:opacity-50"
          >
            {rangeComplete ? copy.promosDateApplyRange : copy.promosApplyDate}
          </button>
        </div>
      </div>
    </ModalDialog>
  )
}
