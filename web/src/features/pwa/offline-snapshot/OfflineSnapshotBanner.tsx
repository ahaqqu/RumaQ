import { RefreshCw, WifiOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../../../i18n'
import { cn } from '../../../lib/cn'
import { formatWibShortDateTime } from '../../../lib/truth-formatters'

export interface OfflineSnapshotBannerProps {
  /** Device save time (`savedAt`) of the snapshot currently being served. */
  savedAt: string
  onRetry?: () => void
  /** True while the retry fetch is in flight (`pwa.snapshot.checking`). */
  retrying?: boolean
  className?: string
}

/**
 * Warn-soft stale/offline banner shown above snapshot tiles (#1130, #1141).
 * Provenance-driven: pages keep it mounted while data is served from the
 * device snapshot or connectivity is offline, and hide it only after a
 * successful network fetch. The body names the device save time, while the
 * Home hero keeps the server `checkedAt`.
 */
export function OfflineSnapshotBanner({
  savedAt,
  onRetry,
  retrying = false,
  className,
}: OfflineSnapshotBannerProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const savedAtLabel = formatWibShortDateTime(savedAt, locale)

  return (
    <section
      role="status"
      aria-live="polite"
      data-testid="offline-snapshot-banner"
      className={cn(
        'a1-focus-light flex flex-wrap items-start gap-3 rounded-2xl border border-warn-ink/30 bg-warn-soft px-4 py-3 text-ink',
        className
      )}
    >
      <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-warn-ink" aria-hidden="true" />
      <div className="min-w-0 flex-1 basis-[10rem]">
        <h2 className="font-display text-base font-bold leading-snug text-warn-ink">
          {t('states.offline.title')}
        </h2>
        <p className="mt-1 break-words text-sm leading-snug text-ink">
          {t('pwa.snapshot.bannerBody', { savedAt: savedAtLabel })}
        </p>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          aria-busy={retrying || undefined}
          className="a1-gold-cta ml-auto inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-bold text-a1-espresso"
        >
          <RefreshCw
            className={cn(
              'h-4 w-4 shrink-0',
              retrying && 'animate-spin motion-reduce:animate-none'
            )}
            aria-hidden="true"
          />
          <span>{retrying ? t('pwa.snapshot.checking') : t('common.retry')}</span>
        </button>
      ) : null}
    </section>
  )
}
