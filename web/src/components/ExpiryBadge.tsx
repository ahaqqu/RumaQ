import { Clock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'
import { expiryCopy } from '../lib/truth-formatters'

interface ExpiryBadgeProps {
  daysLeft: number
  /** `gold` accents the chip on A1 porcelain cards; the final-day warning stays unchanged. */
  tone?: 'default' | 'gold'
  className?: string
}

/**
 * Expiry pill shared by every badge-bearing surface. Copy follows expiryCopy's
 * key and stays short (`3 hari` / `Besok` / `Hari ini`; `3 days` / `Tomorrow` /
 * `Today`): the clock icon carries the expiry meaning. The final day keeps the
 * warning tone; otherwise `default` is the warm-neutral chip and `gold` the
 * A1 brochure accent (#1161).
 */
export function ExpiryBadge({ daysLeft, tone = 'default', className }: ExpiryBadgeProps) {
  const { t } = useTranslation()
  const { key, count } = expiryCopy(daysLeft)
  const isToday = key === 'home.expiryToday'
  return (
    <span
      data-testid="expiry-badge"
      className={cn(
        'tabular-nums inline-flex items-center gap-1 rounded-[7px] px-1.5 py-0.5 text-xs leading-[1.35]',
        isToday
          ? 'bg-warn-soft font-bold text-warn-ink'
          : tone === 'gold'
            ? 'border border-a1-gold-line-mid bg-a1-gold-wash-13 font-bold text-gold-ink'
            : 'border border-line bg-surface-2 font-semibold text-ink-2',
        className
      )}
    >
      <Clock
        className={cn(
          'h-3 w-3 shrink-0',
          isToday ? 'text-warn-ink' : tone === 'gold' ? 'text-gold-ink' : 'text-ink-3'
        )}
        aria-hidden="true"
      />
      {t(key, { count })}
    </span>
  )
}
