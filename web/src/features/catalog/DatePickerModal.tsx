import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { formatWibDate } from '../../lib/truth-formatters'
import { getCatalogCopy } from './catalog-copy'

export interface DatePickerModalProps {
  open: boolean
  selectedDate: string | undefined
  referenceDate?: string
  onSelectDate: (isoDate: string | undefined) => void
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

const WEEKDAYS_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'] as const
const WEEKDAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

/**
 * Accessible calendar modal with >=44px day cells and 1-tap reset to all active promos.
 */
export function DatePickerModal({
  open,
  selectedDate,
  referenceDate,
  onSelectDate,
  onClose,
}: DatePickerModalProps) {
  const { i18n } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)

  const [cursor, setCursor] = useState<{ year: number; month: number }>(() =>
    parseYearMonth(selectedDate ?? referenceDate)
  )
  const [draftDate, setDraftDate] = useState<string | undefined>(selectedDate)
  const [mirroredSelected, setMirroredSelected] = useState<string | undefined>(selectedDate)

  if (selectedDate !== mirroredSelected) {
    setMirroredSelected(selectedDate)
    setDraftDate(selectedDate)
    if (selectedDate) {
      setCursor(parseYearMonth(selectedDate))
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

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={copy.promosDateModalTitle}
      description={copy.promosDateModalDesc}
    >
      <div className="space-y-4">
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
            return (
              <button
                key={iso}
                type="button"
                aria-label={formatWibDate(iso, locale)}
                aria-pressed={isSelected}
                onClick={() => setDraftDate(iso)}
                className={cn(
                  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-xs font-bold tabular-nums transition-colors',
                  isSelected
                    ? 'bg-berry text-white'
                    : 'border border-transparent bg-surface-2/60 text-ink hover:border-line-control hover:bg-surface-2'
                )}
              >
                {day}
              </button>
            )
          })}
        </div>

        {draftDate ? (
          <p className="text-xs font-semibold text-ink-2">
            {copy.promosSelectedDateLabel(formatWibDate(draftDate, locale))}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <button
            type="button"
            onClick={() => {
              onSelectDate(undefined)
              onClose()
            }}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2"
          >
            {copy.promosClearDate}
          </button>
          <button
            type="button"
            onClick={() => {
              onSelectDate(draftDate)
              onClose()
            }}
            className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-5 text-xs font-bold text-white hover:bg-berry-deep"
          >
            {copy.promosApplyDate}
          </button>
        </div>
      </div>
    </ModalDialog>
  )
}
