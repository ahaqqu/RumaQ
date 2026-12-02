import { ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../i18n'
import { cn } from '../lib/cn'
import { formatWibDateTime } from '../lib/truth-formatters'

export interface ScopeBarProps {
  storeName?: string
  regionName: string | null
  verifiedOfferCount: number
  lastCheckedAt: string | null
  className?: string
}

/**
 * Persistent scope and freshness strip displaying exact store, region, verified offer count,
 * and last-checked timestamp without relative time guesswork.
 */
export function ScopeBar({
  storeName = 'Superindo',
  regionName,
  verifiedOfferCount,
  lastCheckedAt,
  className,
}: ScopeBarProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const resolvedRegion = regionName ?? t('nav.allRegions')
  const checkedStatus = lastCheckedAt
    ? t('truth.lastChecked', { checkedAt: formatWibDateTime(lastCheckedAt, locale) })
    : t('truth.neverChecked')

  return (
    <div
      role="region"
      aria-label={t('truth.scopeLine', { store: storeName, region: resolvedRegion })}
      className={cn(
        'flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-line bg-surface-2 px-3.5 py-2.5 text-xs font-semibold text-ink-2',
        className
      )}
    >
      <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-ink" aria-hidden="true" />
      <span>
        {t('truth.scopeBar', {
          store: storeName,
          region: resolvedRegion,
          count: verifiedOfferCount,
          checkedStatus,
        })}
      </span>
    </div>
  )
}
