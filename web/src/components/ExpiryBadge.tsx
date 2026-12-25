import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'
import { expiryCopy } from '../lib/truth-formatters'

interface ExpiryBadgeProps {
  daysLeft: number
  className?: string
}

/**
 * Expiry pill shared by every badge-bearing surface. Copy comes from expiryCopy;
 * the final day reads "ends today" with the warning tone, every other day stays
 * neutral.
 */
export function ExpiryBadge({ daysLeft, className }: ExpiryBadgeProps) {
  const { t } = useTranslation()
  const { key, count } = expiryCopy(daysLeft)
  return (
    <span
      className={cn(
        'tabular-nums rounded-md px-1.5 py-0.5 text-[10px] font-bold',
        daysLeft === 0 ? 'bg-warn-soft text-warn-ink' : 'bg-surface-2 text-ink-2',
        className
      )}
    >
      {t(key, { count })}
    </span>
  )
}
