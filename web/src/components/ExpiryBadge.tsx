import { Clock } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'
import { expiryCopy } from '../lib/truth-formatters'

interface ExpiryBadgeProps {
  daysLeft: number
}

/**
 * Expiry pill shared by every badge-bearing surface. Copy and tone both follow
 * expiryCopy's key: the final day reads "ends today" with the warning tone,
 * every other day uses a modest warm-neutral chip (porcelain cards, #1161).
 */
export function ExpiryBadge({ daysLeft }: ExpiryBadgeProps) {
  const { t } = useTranslation()
  const { key, count } = expiryCopy(daysLeft)
  const isToday = key === 'home.expiryToday'
  return (
    <span
      className={cn(
        'tabular-nums inline-flex items-center gap-1 rounded-[7px] px-1.5 py-0.5 text-xs leading-[1.35]',
        isToday
          ? 'bg-warn-soft font-bold text-warn-ink'
          : 'border border-line bg-surface-2 font-semibold text-ink-2'
      )}
    >
      <Clock
        className={cn('h-3 w-3 shrink-0', isToday ? 'text-warn-ink' : 'text-ink-3')}
        aria-hidden="true"
      />
      {t(key, { count })}
    </span>
  )
}
