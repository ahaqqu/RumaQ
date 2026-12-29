import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { formatWibDate, formatWibDateRange } from '../../lib/truth-formatters'
import { getCatalogCopy } from './catalog-copy'

type DatePickerMode = 'single' | 'range'

export interface DatePickerModalProps {
  open: boolean
  /** The selected single date. */
  selectedDate?: string
  /** The selected inclusive range (Promos range mode). */
  selectedRange?: { from: string; to: string }
  /**
   * Opt-in range mode (#1140): renders the explicit Satu tanggal / Rentang
   * tanggal switch, range tap/apply flow and presets. Home omits it so its
   * modal stays single-date only and unchanged.
   */
  rangeMode?: boolean
  referenceDate?: string
  /** Inclusive promo window (meta.promoRange); days outside render disabled. */
  minDate?: string
  maxDate?: string
  onSelectDate?: (isoDate: string | undefined) => void
  /** Range apply/clear (presets and clearing apply immediately); `undefined` clears the range. */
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
 * Accessible calendar modal with >=44px day cells. Days outside the inclusive
 * promo window (minDate..maxDate) render disabled, and the grid opens on the
 * window's first month when today sits outside it. In opt-in `rangeMode` the
 * user can switch to an inclusive range (overlap matching, #1140).
 */
export function DatePickerModal({
  open,
  selectedDate,
  selectedRange,
  rangeMode = false,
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
  const modeSingleRef = useRef<HTMLButtonElement>(null)
  const modeRangeRef = useRef<HTMLButtonElement>(null)

  const today = todayJakarta()
  const todayInWindow =
    (minDate === undefined || today >= minDate) && (maxDate === undefined || today <= maxDate)
  const selectedRangeFrom = selectedRange?.from
  const selectedRangeTo = selectedRange?.to
  const initialMode: DatePickerMode =
    rangeMode && selectedRangeFrom !== undefined && selectedRangeTo !== undefined
      ? 'range'
      : 'single'
  // Open on the selected day/range start, else on today's month while today is
  // inside the window, else on the window's first month — never a month of
  // empty days when the window sits elsewhere.
  const anchor =
    selectedRangeFrom ?? selectedDate ?? (todayInWindow ? referenceDate : minDate) ?? referenceDate
  const [cursor, setCursor] = useState<{ year: number; month: number }>(() =>
    parseYearMonth(anchor)
  )
  const [draftDate, setDraftDate] = useState<string | undefined>(selectedDate)
  const [draftRangeStart, setDraftRangeStart] = useState<string | undefined>(
    selectedRangeFrom ?? selectedDate
  )
  const [draftRangeEnd, setDraftRangeEnd] = useState<string | undefined>(selectedRangeTo)
  const [mode, setMode] = useState<DatePickerMode>(initialMode)

  const mirrorKey = `${selectedDate ?? ''}|${selectedRangeFrom ?? ''}|${selectedRangeTo ?? ''}|${rangeMode ? 'range' : 'single'}`
  const [mirroredKey, setMirroredKey] = useState(mirrorKey)
  if (mirroredKey !== mirrorKey) {
    setMirroredKey(mirrorKey)
    setDraftDate(selectedDate)
    setDraftRangeStart(selectedRangeFrom ?? selectedDate)
    setDraftRangeEnd(selectedRangeTo)
    setMode(initialMode)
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
      if (rangeMode) {
        // Discard any un-applied draft from the previous close.
        setDraftDate(selectedDate)
        setDraftRangeStart(selectedRangeFrom ?? selectedDate)
        setDraftRangeEnd(selectedRangeTo)
        setMode(initialMode)
      }
      setCursor(parseYearMonth(anchor))
    }
  }

  const activeMode: DatePickerMode = rangeMode ? mode : 'single'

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
  const showTodayPreset = rangeMode && isInWindow(today)
  const showNext7Preset = rangeMode && isInWindow(today) && isInWindow(next7End)

  const switchMode = (next: DatePickerMode) => {
    if (!rangeMode || next === activeMode) return
    if (next === 'range') {
      // Single -> range: the selected date becomes the start.
      setDraftRangeStart(draftDate)
      setDraftRangeEnd(undefined)
    } else {
      // Range -> single: the start becomes the selected date.
      setDraftDate(draftRangeStart)
    }
    setMode(next)
  }

  const handleModeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!rangeMode) return
    if (
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight' &&
      event.key !== 'ArrowUp' &&
      event.key !== 'ArrowDown'
    ) {
      return
    }
    event.preventDefault()
    const next: DatePickerMode = activeMode === 'single' ? 'range' : 'single'
    switchMode(next)
    ;(next === 'single' ? modeSingleRef : modeRangeRef).current?.focus()
  }

  const handleRangeTap = (iso: string) => {
    if (draftRangeStart === undefined || draftRangeEnd !== undefined) {
      // No start yet, or a complete range: start a fresh selection.
      setDraftRangeStart(iso)
      setDraftRangeEnd(undefined)
    } else if (iso === draftRangeStart) {
      // Tapping the pending start clears the selection.
      setDraftRangeStart(undefined)
      setDraftRangeEnd(undefined)
    } else if (iso < draftRangeStart) {
      // Tapping earlier than the start swaps the endpoints.
      setDraftRangeStart(iso)
      setDraftRangeEnd(draftRangeStart)
    } else {
      setDraftRangeEnd(iso)
    }
  }

  const rangeComplete = draftRangeStart !== undefined && draftRangeEnd !== undefined
  const singleSummaryText = draftDate ? formatWibDate(draftDate, locale) : undefined
  const rangeSummaryText =
    draftRangeStart === undefined
      ? copy.promosDateRangeSummaryEmpty
      : draftRangeEnd === undefined
        ? copy.promosDateRangeSummaryStart(formatWibDate(draftRangeStart, locale))
        : copy.promosDateRangeSummaryComplete(
            formatWibDateRange(draftRangeStart, draftRangeEnd, locale)
          )

  const handleClear = () => {
    if (activeMode === 'range') {
      onSelectRange?.(undefined)
    } else {
      onSelectDate?.(undefined)
    }
    onClose()
  }

  const handleApply = () => {
    if (activeMode === 'range') {
      if (!rangeComplete || draftRangeStart === undefined || draftRangeEnd === undefined) return
      onSelectRange?.({ from: draftRangeStart, to: draftRangeEnd })
    } else {
      onSelectDate?.(draftDate)
    }
    onClose()
  }

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={copy.promosDateModalTitle}
      description={
        activeMode === 'range' ? copy.promosDateModalDescRange : copy.promosDateModalDesc
      }
    >
      <div className="space-y-4">
        {minDate !== undefined && maxDate !== undefined ? (
          <p className="text-xs font-semibold text-ink-2">
            {formatWibDateRange(minDate, maxDate, locale)}
          </p>
        ) : null}

        {rangeMode ? (
          <div
            role="radiogroup"
            aria-label={copy.promosDateModeLabel}
            onKeyDown={handleModeKeyDown}
            className="grid grid-cols-2 gap-1 rounded-xl border border-line-control bg-surface-2/60 p-1"
          >
            <button
              ref={modeSingleRef}
              type="button"
              role="radio"
              aria-checked={activeMode === 'single'}
              tabIndex={activeMode === 'single' ? 0 : -1}
              onClick={() => switchMode('single')}
              className={cn(
                'inline-flex min-h-[44px] items-center justify-center rounded-lg px-2 text-xs font-bold transition-colors',
                activeMode === 'single'
                  ? 'a1-berry-cta a1-berry-cta-active text-white'
                  : 'text-ink hover:bg-surface'
              )}
            >
              {copy.promosDateModeSingle}
            </button>
            <button
              ref={modeRangeRef}
              type="button"
              role="radio"
              aria-checked={activeMode === 'range'}
              tabIndex={activeMode === 'range' ? 0 : -1}
              onClick={() => switchMode('range')}
              className={cn(
                'inline-flex min-h-[44px] items-center justify-center rounded-lg px-2 text-xs font-bold transition-colors',
                activeMode === 'range'
                  ? 'a1-berry-cta a1-berry-cta-active text-white'
                  : 'text-ink hover:bg-surface'
              )}
            >
              {copy.promosDateModeRange}
            </button>
          </div>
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
            const isSingleSelected = activeMode === 'single' && draftDate === iso
            const isRangeStart = activeMode === 'range' && draftRangeStart === iso
            const isRangeEnd = activeMode === 'range' && draftRangeEnd === iso
            const isEndpoint = isSingleSelected || isRangeStart || isRangeEnd
            const isInRange =
              activeMode === 'range' &&
              draftRangeStart !== undefined &&
              draftRangeEnd !== undefined &&
              iso > draftRangeStart &&
              iso < draftRangeEnd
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
                onClick={() => {
                  if (activeMode === 'range') {
                    handleRangeTap(iso)
                  } else {
                    setDraftDate(iso)
                  }
                }}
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

        {rangeMode ? (
          activeMode === 'range' || singleSummaryText ? (
            <p
              id={rangeSummaryId}
              role="status"
              aria-live="polite"
              aria-atomic="true"
              className="text-xs font-semibold text-ink-2"
            >
              {activeMode === 'range'
                ? rangeSummaryText
                : copy.promosSelectedDateLabel(singleSummaryText as string)}
            </p>
          ) : null
        ) : singleSummaryText ? (
          <p className="text-xs font-semibold text-ink-2">
            {copy.promosSelectedDateLabel(singleSummaryText)}
          </p>
        ) : null}

        {rangeMode && (showTodayPreset || showNext7Preset) ? (
          <div className="flex flex-wrap items-center gap-2">
            {showTodayPreset ? (
              <button
                type="button"
                onClick={() => {
                  onSelectDate?.(today)
                  onClose()
                }}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2"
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
                className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2"
              >
                {copy.promosDatePresetNext7}
              </button>
            ) : null}
          </div>
        ) : null}

        <div
          className={
            rangeMode
              ? 'sticky bottom-0 z-10 -mx-5 -mb-5 flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-5 pb-5 pt-3'
              : 'flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3'
          }
        >
          <button
            type="button"
            onClick={handleClear}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2"
          >
            {copy.promosClearDate}
          </button>
          {activeMode === 'range' ? (
            <button
              type="button"
              disabled={!rangeComplete}
              aria-disabled={!rangeComplete || undefined}
              aria-describedby={!rangeComplete ? rangeSummaryId : undefined}
              onClick={handleApply}
              className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-5 text-xs font-bold text-a1-espresso disabled:cursor-not-allowed disabled:opacity-50"
            >
              {copy.promosDateApplyRange}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleApply}
              className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-5 text-xs font-bold text-a1-espresso"
            >
              {copy.promosApplyDate}
            </button>
          )}
        </div>
      </div>
    </ModalDialog>
  )
}
