import { Link } from '@tanstack/react-router'
import { AlertTriangle, Archive, Ban, Clock, RefreshCw, SearchX, WifiOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../i18n'
import { ApiError } from '../lib/api-client'
import { cn } from '../lib/cn'
import { formatWibDate, formatWibDateTime } from '../lib/truth-formatters'
import { QilaDecoration } from './QilaDecoration'

export type RequestStateKind =
  | 'loading'
  | 'empty'
  | 'no-filter-result'
  | 'offline'
  | 'error-5xx'
  | 'error-429'

export type StatusBannerKind = 'upcoming' | 'stale' | 'expired' | 'withdrawn'

export function classifyApiError(error: unknown): 'offline' | 'error-429' | 'error-5xx' {
  if (error instanceof ApiError) {
    if (error.isNetworkOffline) {
      return 'offline'
    }
    if (error.status === 429) {
      return 'error-429'
    }
  }
  return 'error-5xx'
}

export interface StatePanelSuggestion {
  term: string
  count: number
}

export interface StatePanelProps {
  state: RequestStateKind
  query?: string
  scopeLabel?: string
  lastCheckedAt?: string | null
  retryAfterSeconds?: number | null
  onRetry?: () => void
  onResetFilters?: () => void
  skeletonCount?: number
  /** Extra context under the headline (e.g. the promo window on a date miss). */
  note?: string
  /** Search terms with live offers offered on an empty result (no fallback). */
  suggestions?: readonly StatePanelSuggestion[]
  onSelectSuggestion?: (term: string) => void
  /**
   * The empty state's "browse brochures" CTA; a page already on /campaigns
   * passes false so no empty state links to its own route (#1049).
   */
  showCampaignsCta?: boolean
  className?: string
}

/**
 * Renders distinct, honest UI for loading, genuine empty, no-filter-result, offline,
 * 5xx server error, and 429 rate-limit states without collapsing errors into empty states.
 */
export function StatePanel({
  state,
  query,
  scopeLabel,
  lastCheckedAt = null,
  retryAfterSeconds = null,
  onRetry,
  onResetFilters,
  skeletonCount = 4,
  note,
  suggestions,
  onSelectSuggestion,
  showCampaignsCta = true,
  className,
}: StatePanelProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'

  if (state === 'loading') {
    return (
      <div aria-busy="true" role="status" className={cn('space-y-4', className)}>
        <span className="sr-only">{t('states.loading.label')}</span>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: skeletonCount }, (_, idx) => (
            <div key={idx} aria-hidden="true" className="skeleton-pulse a1-panel rounded-2xl p-4">
              <div className="h-28 rounded-xl bg-ink/10" />
              <div className="mt-3 h-4 w-1/3 rounded bg-ink/10" />
              <div className="mt-2 h-4 w-3/4 rounded bg-ink/10" />
              <div className="mt-4 h-7 w-1/2 rounded bg-ink/10" />
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (state === 'empty') {
    return (
      <section
        className={cn(
          'a1-panel flex flex-col items-center rounded-2xl px-6 py-8 text-center text-ink',
          className
        )}
      >
        <QilaDecoration />
        <h2 className="mt-3 font-display text-xl font-bold text-ink">{t('states.empty.title')}</h2>
        <p className="mt-2 max-w-md text-sm text-ink-2">{t('states.empty.body')}</p>
        {scopeLabel ? <p className="mt-2 text-xs font-semibold text-ink-3">{scopeLabel}</p> : null}
        <p className="mt-1 text-xs font-semibold text-ink-3">
          {lastCheckedAt
            ? t('truth.lastChecked', {
                checkedAt: formatWibDateTime(lastCheckedAt, locale),
              })
            : t('states.empty.lastCheckedNever')}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <Link
            to="/watchlist"
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
          >
            {t('states.empty.ctaWatchlist')}
          </Link>
          <Link
            to="/shopping"
            className="a1-berry-cta inline-flex min-h-[44px] items-center rounded-xl bg-berry px-4 text-sm font-bold text-white transition-[filter] hover:brightness-[1.09]"
          >
            {t('states.empty.ctaShopping')}
          </Link>
          {showCampaignsCta ? (
            <Link
              to="/campaigns"
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface-2 px-4 text-sm font-bold text-ink hover:bg-line"
            >
              {t('states.empty.ctaCampaigns')}
            </Link>
          ) : null}
        </div>
      </section>
    )
  }

  if (state === 'no-filter-result') {
    return (
      <section
        role="status"
        className={cn(
          'a1-panel flex flex-col items-center rounded-2xl px-6 py-8 text-center text-ink',
          className
        )}
      >
        <SearchX className="h-10 w-10 text-ink-3" aria-hidden="true" />
        <h2 className="mt-3 font-display text-xl font-bold text-ink">
          {t('states.noFilterResult.title')}
        </h2>
        <p className="mt-2 max-w-md text-sm text-ink-2">
          {query && query.trim().length > 0
            ? t('states.noFilterResult.bodyWithQuery', { query: query.trim() })
            : t('states.noFilterResult.bodyNoQuery')}
        </p>
        {note ? <p className="mt-1 max-w-md text-sm text-ink-2">{note}</p> : null}
        {scopeLabel ? <p className="mt-1 text-xs font-semibold text-ink-3">{scopeLabel}</p> : null}
        {lastCheckedAt ? (
          <p className="mt-1 text-xs font-semibold text-ink-3">
            {t('truth.lastChecked', {
              checkedAt: formatWibDateTime(lastCheckedAt, locale),
            })}
          </p>
        ) : null}
        {suggestions && suggestions.length > 0 && onSelectSuggestion ? (
          <div
            role="group"
            aria-label={t('promos.suggestionsGroupLabel')}
            className="mt-4 flex flex-wrap items-center justify-center gap-2"
          >
            <span className="text-xs font-bold text-ink-2">{t('promos.suggestionsLabel')}</span>
            {suggestions.map((suggestion) => (
              <button
                key={suggestion.term}
                type="button"
                onClick={() => onSelectSuggestion(suggestion.term)}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-line-control bg-surface px-3 text-xs font-bold text-ink transition-colors hover:bg-surface-2"
              >
                <span>{suggestion.term}</span>
                <span className="text-ink-3">{suggestion.count}</span>
              </button>
            ))}
          </div>
        ) : null}
        {onResetFilters ? (
          <button
            type="button"
            onClick={onResetFilters}
            className="a1-berry-cta mt-5 inline-flex min-h-[44px] min-w-[44px] items-center rounded-xl bg-berry px-5 text-sm font-bold text-white transition-[filter] hover:brightness-[1.09]"
          >
            {t('states.noFilterResult.resetCta')}
          </button>
        ) : null}
      </section>
    )
  }

  if (state === 'offline') {
    return (
      <section
        role="status"
        className={cn(
          'a1-focus-light rounded-2xl border border-warn-ink/30 bg-warn-soft p-5 text-ink',
          className
        )}
      >
        <div className="flex items-start gap-3">
          <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-warn-ink" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-lg font-bold text-warn-ink">
              {t('states.offline.title')}
            </h2>
            <p className="mt-1 text-sm text-ink">{t('states.offline.body')}</p>
            <div className="mt-4 flex flex-wrap gap-2.5">
              {onRetry ? (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-dark px-4 text-sm font-bold text-ink-on-dark hover:bg-dark-2"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  {t('common.retry')}
                </button>
              ) : null}
              <Link
                to="/watchlist"
                className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
              >
                {t('states.offline.ctaWatchlist')}
              </Link>
              <Link
                to="/shopping"
                className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
              >
                {t('states.offline.ctaShopping')}
              </Link>
            </div>
          </div>
        </div>
      </section>
    )
  }

  if (state === 'error-429') {
    return (
      <section
        role="alert"
        className={cn(
          'a1-focus-light rounded-2xl border border-warn-ink/30 bg-warn-soft p-5 text-ink',
          className
        )}
      >
        <div className="flex items-start gap-3">
          <Clock className="mt-0.5 h-5 w-5 shrink-0 text-warn-ink" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-lg font-bold text-warn-ink">
              {t('states.error429.title')}
            </h2>
            <p className="mt-1 text-sm text-ink">{t('states.error429.body')}</p>
            {retryAfterSeconds !== null && retryAfterSeconds > 0 ? (
              <p className="mt-1 text-xs font-bold text-warn-ink">
                {t('states.error429.retryIn', { seconds: retryAfterSeconds })}
              </p>
            ) : null}
            {onRetry ? (
              <button
                type="button"
                onClick={onRetry}
                className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-dark px-4 text-sm font-bold text-ink-on-dark hover:bg-dark-2"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                {t('common.retry')}
              </button>
            ) : null}
          </div>
        </div>
      </section>
    )
  }

  return (
    <section
      role="alert"
      className={cn(
        'a1-focus-light rounded-2xl border border-danger/30 bg-danger-soft p-5 text-ink',
        className
      )}
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-bold text-danger">
            {t('states.error5xx.title')}
          </h2>
          <p className="mt-1 text-sm text-ink">{t('states.error5xx.body')}</p>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-danger px-4 text-sm font-bold text-white"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {t('common.retry')}
            </button>
          ) : null}
        </div>
      </div>
    </section>
  )
}

export interface StatusBannerProps {
  status: StatusBannerKind
  date?: string | null
  checkedAt?: string | null
  className?: string
}

/**
 * Renders explicit temporal or verification banners for upcoming, stale, expired, and withdrawn records.
 */
export function StatusBanner({ status, date, checkedAt, className }: StatusBannerProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'

  if (status === 'upcoming') {
    const formattedDate = date ? formatWibDate(date, locale) : '—'
    return (
      <div
        role="status"
        className={cn(
          'flex items-start gap-3 rounded-xl border border-gold-ink/25 bg-gold-soft px-4 py-3 text-sm font-semibold text-gold-ink',
          className
        )}
      >
        <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t('states.upcoming.banner', { date: formattedDate })}</span>
      </div>
    )
  }

  if (status === 'stale') {
    const formattedChecked = checkedAt ? formatWibDateTime(checkedAt, locale) : '—'
    return (
      <div
        role="status"
        className={cn(
          'flex items-start gap-3 rounded-xl border border-warn-ink/25 bg-warn-soft px-4 py-3 text-sm font-semibold text-warn-ink',
          className
        )}
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t('states.stale.banner', { checkedAt: formattedChecked })}</span>
      </div>
    )
  }

  if (status === 'expired') {
    const formattedDate = date ? formatWibDate(date, locale) : '—'
    return (
      <div
        role="status"
        className={cn(
          'flex items-start gap-3 rounded-xl border border-line-2 bg-surface-2 px-4 py-3 text-sm font-semibold text-ink-2',
          className
        )}
      >
        <Archive className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t('states.expired.banner', { date: formattedDate })}</span>
      </div>
    )
  }

  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-3 rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm font-semibold text-danger',
        className
      )}
    >
      <Ban className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{t('states.withdrawn.banner')}</span>
    </div>
  )
}
