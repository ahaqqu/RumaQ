import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'
import { expiryCopy } from '../lib/truth-formatters'

interface ExpiryBadgeProps {
  daysLeft: number
}

/**
 * Expiry pill shared by every badge-bearing surface. Copy and tone both follow
 * expiryCopy's key: the final day reads "ends today" with the warning tone,
 * every other day stays neutral.
 */
export function ExpiryBadge({ daysLeft }: ExpiryBadgeProps) {
  const { t } = useTranslation()
  const { key, count } = expiryCopy(daysLeft)
  return (
    <span
      className={cn(
        'tabular-nums rounded-md px-1.5 py-0.5 text-xs font-bold',
        key === 'home.expiryToday' ? 'bg-warn-soft text-warn-ink' : 'bg-surface-2 text-ink-2'
      )}
    >
      {t(key, { count })}
    </span>
  )
}
