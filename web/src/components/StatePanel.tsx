import { SearchPreservingLink as Link } from './SearchPreservingLink'
import { AlertTriangle, Archive, Ban, Clock, RefreshCw, SearchX, WifiOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../i18n'
import { ApiError } from '../lib/api-client'
import { cn } from '../lib/cn'
import {
  formatWibDate,
  formatWibDateRange,
  formatWibDateTime,
  formatWibShortDateTime,
} from '../lib/truth-formatters'
import { QilaMedallion } from './QilaDecoration'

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
  /** Curated display label; falls back to the term during rollout (#1136). */
  label?: string
  count: number
}

export interface StatePanelCategorySuggestion {
  category: string
  label: string
  count: number
}

export type StatePanelWhen =
  | { kind: 'single'; date: string }
  | { kind: 'range'; from: string; to: string }

export interface StatePanelWindow {
  from: string
  to: string
}

export interface StatePanelProps {
  state: RequestStateKind
  /**
   * Trimmed search query (the `q` filter only, never a joined summary). Used
   * for the query-miss copy and to drop an echoing suggestion (#1136).
   */
  query?: string
  /** Active date or date range, formatted as WIB in the date-miss copy. */
  when?: StatePanelWhen
  /** Whether any non-date filter is active (store, category, …). */
  filtersActive?: boolean
  /** Current promo window; names itself in a date-only miss when set. */
  window?: StatePanelWindow | null
  scopeLabel?: string
  lastCheckedAt?: string | null
  /**
   * Offline snapshot save time for the offline panel's "Terakhir tersimpan" /
   * "Belum ada data..." line. Omit to keep the legacy panel without the line.
   */
  lastSavedAt?: string | null
  retryAfterSeconds?: number | null
  onRetry?: () => void
  onResetFilters?: () => void
  skeletonCount?: number
  /** Search terms with live offers offered on an empty result (no fallback). */
  suggestions?: readonly StatePanelSuggestion[]
  onSelectSuggestion?: (term: string) => void
  /** Category recovery chips shown as a second group on a query miss (#1136). */
  categorySuggestions?: readonly StatePanelCategorySuggestion[]
  onSelectCategorySuggestion?: (category: string) => void
  /**
   * The empty state's "browse brochures" CTA; a page already on /campaigns
   * passes false so no empty state links to its own route (#1049).
   */
  showCampaignsCta?: boolean
  className?: string
}

function SuggestionChip({
  label,
  count,
  onClick,
}: {
  label: string
  count: number
  onClick: () => void
}) {
  const { t } = useTranslation()
  const countText = t('promos.suggestions.count', { count })
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t('promos.suggestions.itemAriaLabel', { label, countText })}
      className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-line-control bg-surface px-3 text-xs font-bold text-ink transition-colors hover:bg-surface-2"
    >
      <span>{label}</span>
      <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-bold text-ink-2">
        {countText}
      </span>
    </button>
  )
}

function normalizeSuggestionQuery(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ')
}

/**
 * Renders distinct, honest UI for loading, genuine empty, no-filter-result, offline,
 * 5xx server error, and 429 rate-limit states without collapsing errors into empty states.
 */
export function StatePanel({
  state,
  query,
  when,
  filtersActive = false,
  window,
  scopeLabel,
  lastCheckedAt = null,
  lastSavedAt,
  retryAfterSeconds = null,
  onRetry,
  onResetFilters,
  skeletonCount = 4,
  suggestions,
  onSelectSuggestion,
  categorySuggestions,
  onSelectCategorySuggestion,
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
        <QilaMedallion testId="state-empty-mascot" />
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
            className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-4 text-sm font-bold text-a1-espresso"
          >
            {t('states.empty.ctaShopping')}
          </Link>
          {showCampaignsCta ? (
            <Link
              to="/campaigns"
              className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
            >
              {t('states.empty.ctaCampaigns')}
            </Link>
          ) : null}
        </div>
      </section>
    )
  }

  if (state === 'no-filter-result') {
    const trimmedQuery = query?.trim() ?? ''
    const hasQuery = trimmedQuery.length > 0
    const whenText = when
      ? when.kind === 'single'
        ? formatWibDate(when.date, locale)
        : formatWibDateRange(when.from, when.to, locale)
      : undefined
    const windowText = window ? formatWibDateRange(window.from, window.to, locale) : undefined
    // Structured 5-case copy matrix (#1136): query-only, query + other
    // filters, query + date, date-only (with/without promo window), filters.
    let body: string
    if (hasQuery && whenText) {
      body = t('states.noFilterResult.bodyQueryAndDate', { query: trimmedQuery, when: whenText })
    } else if (hasQuery && filtersActive) {
      body = t('states.noFilterResult.bodyWithQuery', { query: trimmedQuery })
    } else if (hasQuery) {
      body = t('states.noFilterResult.bodyQueryOnly', { query: trimmedQuery })
    } else if (whenText && !filtersActive) {
      body = windowText
        ? t('states.noFilterResult.bodyDateOnly', { when: whenText, window: windowText })
        : t('states.noFilterResult.bodyDateOnlyNoWindow', { when: whenText })
    } else {
      body = t('states.noFilterResult.bodyNoQuery')
    }

    const activeQuery = normalizeSuggestionQuery(trimmedQuery)
    const visibleCategories = (categorySuggestions ?? [])
      .filter((entry) => entry.count > 0)
      .slice(0, 3)
    const showCategoryGroup =
      visibleCategories.length > 0 && onSelectCategorySuggestion !== undefined
    const keywordCap = showCategoryGroup ? 3 : 4
    const visibleKeywords = (suggestions ?? [])
      .filter(
        (suggestion) =>
          suggestion.count > 0 && normalizeSuggestionQuery(suggestion.term) !== activeQuery
      )
      .slice(0, keywordCap)
    const showKeywordGroup = visibleKeywords.length > 0 && onSelectSuggestion !== undefined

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
        <p className="mt-2 max-w-md text-sm text-ink-2">{body}</p>
        {scopeLabel ? <p className="mt-1 text-xs font-semibold text-ink-3">{scopeLabel}</p> : null}
        {lastCheckedAt ? (
          <p className="mt-1 text-xs font-semibold text-ink-3">
            {t('truth.lastChecked', {
              checkedAt: formatWibDateTime(lastCheckedAt, locale),
            })}
          </p>
        ) : null}
        {showKeywordGroup ? (
          <div
            role="group"
            aria-label={t('promos.suggestionsGroupLabel')}
            className="mt-4 flex flex-wrap items-center justify-center gap-2"
          >
            <span className="text-xs font-bold text-ink-2">{t('promos.suggestionsLabel')}</span>
            {visibleKeywords.map((suggestion) => (
              <SuggestionChip
                key={suggestion.term}
                label={suggestion.label ?? suggestion.term}
                count={suggestion.count}
                onClick={() => onSelectSuggestion?.(suggestion.term)}
              />
            ))}
          </div>
        ) : null}
        {showCategoryGroup ? (
          <div
            role="group"
            aria-label={t('promos.categorySuggestionsGroupLabel')}
            className="mt-3 flex flex-wrap items-center justify-center gap-2"
          >
            <span className="text-xs font-bold text-ink-2">
              {t('promos.categorySuggestionsLabel')}
            </span>
            {visibleCategories.map((suggestion) => (
              <SuggestionChip
                key={suggestion.category}
                label={suggestion.label}
                count={suggestion.count}
                onClick={() => onSelectCategorySuggestion?.(suggestion.category)}
              />
            ))}
          </div>
        ) : null}
        {onResetFilters ? (
          <button
            type="button"
            onClick={onResetFilters}
            className="a1-gold-cta mt-5 inline-flex min-h-[44px] min-w-[44px] items-center rounded-xl px-5 text-sm font-bold text-a1-espresso"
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
            {lastSavedAt !== undefined ? (
              <p data-testid="offline-last-saved" className="mt-1 text-xs font-semibold text-ink-2">
                {lastSavedAt
                  ? t('pwa.snapshot.lastSaved', {
                      savedAt: formatWibShortDateTime(lastSavedAt, locale),
                    })
                  : t('pwa.snapshot.neverSaved')}
              </p>
            ) : null}
            <div className="mt-4 flex flex-wrap gap-2.5">
              {onRetry ? (
                <button
                  type="button"
                  onClick={onRetry}
                  className="a1-gold-cta inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-a1-espresso"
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
                className="a1-gold-cta mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-a1-espresso"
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
              className="a1-gold-cta mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-a1-espresso"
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
