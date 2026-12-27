import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, Check, ExternalLink, RefreshCw, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import {
  adminNonPromoFlagsQueryOptions,
  useResolveNonPromoFlagMutation,
  type AdminNonPromoFlagStatusFilter,
} from '../../lib/admin-queries'
import { cn } from '../../lib/cn'
import { formatWibDateTime } from '../../lib/truth-formatters'

function safeHttpsPermalink(raw: string | null): string | null {
  if (!raw) return null
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' ? parsed.toString() : null
  } catch {
    return null
  }
}

function formatSpendUsd(spendUsd: number | null): string | null {
  if (spendUsd === null || !Number.isFinite(spendUsd)) return null
  return `$${spendUsd.toFixed(spendUsd > 0 && spendUsd < 0.01 ? 4 : 2)}`
}

function captionExcerpt(caption: string | null, maxLen = 220): string | null {
  if (!caption) return null
  const trimmed = caption.trim()
  if (!trimmed) return null
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen).trimEnd()}…` : trimmed
}

/**
 * Audit panel for auto-detected zero-tile OCR posts and manual admin non-promo
 * flags with 1-click "Filter diperbarui" and "Abaikan" actions.
 */
export function NonPromoFlagsPanel() {
  const { t, i18n } = useTranslation()
  const locale = i18n.language?.startsWith('en') ? 'en' : 'id'

  const [statusFilter, setStatusFilter] = useState<AdminNonPromoFlagStatusFilter>('open')
  const [notice, setNotice] = useState<string | null>(null)

  const flagsQuery = useQuery(
    adminNonPromoFlagsQueryOptions({
      status: statusFilter,
      limit: 50,
    })
  )
  const resolveMutation = useResolveNonPromoFlagMutation()

  const items = flagsQuery.data?.items ?? []
  const openCount = flagsQuery.data?.openCount ?? 0

  const handleResolve = async (flagId: string, status: 'acknowledged' | 'filter_updated') => {
    setNotice(null)
    try {
      await resolveMutation.mutateAsync({ flagId, status })
      setNotice(
        status === 'filter_updated'
          ? t('admin.nonPromoResolvedFilterUpdated')
          : t('admin.nonPromoResolvedAcknowledged')
      )
    } catch {
      // Error surfaced via resolveMutation.error
    }
  }

  return (
    <section
      id="admin-non-promo-flags-panel"
      data-testid="non-promo-flags-panel"
      aria-labelledby="non-promo-flags-heading"
      className="space-y-4 rounded-2xl border border-line-2 bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="non-promo-flags-heading" className="font-display text-lg font-bold text-ink">
              {t('admin.nonPromoHeading')}
            </h2>
            {openCount > 0 ? (
              <span
                data-testid="non-promo-open-count-badge"
                className="tabular-nums inline-flex items-center gap-1 rounded-full bg-danger-soft px-2.5 py-0.5 text-xs font-extrabold text-danger"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('admin.nonPromoOpenCountBadge', { count: openCount })}</span>
              </span>
            ) : null}
          </div>
          <p className="text-xs font-semibold text-ink-3">{t('admin.nonPromoSubtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs">
            <span className="font-bold text-ink-2">{t('admin.nonPromoStatusFilterLabel')}</span>
            <select
              data-testid="non-promo-status-filter"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as AdminNonPromoFlagStatusFilter)
                setNotice(null)
              }}
              className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink"
            >
              <option value="open">{t('admin.nonPromoStatusOpen')}</option>
              <option value="filter_updated">{t('admin.nonPromoStatusFilterUpdated')}</option>
              <option value="acknowledged">{t('admin.nonPromoStatusAcknowledged')}</option>
              <option value="all">{t('admin.nonPromoStatusAll')}</option>
            </select>
          </label>

          <button
            type="button"
            onClick={() => void flagsQuery.refetch()}
            aria-label={t('admin.refreshQueue')}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {notice ? (
        <p
          role="status"
          data-testid="non-promo-notice"
          className="rounded-xl bg-emerald-soft px-3 py-2 text-xs font-bold text-emerald-ink"
        >
          {notice}
        </p>
      ) : null}

      {resolveMutation.isError ? (
        <p
          role="alert"
          data-testid="non-promo-error"
          className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
        >
          {resolveMutation.error.message}
        </p>
      ) : null}

      {flagsQuery.isPending ? (
        <StatePanel state="loading" skeletonCount={2} />
      ) : flagsQuery.isError ? (
        <StatePanel
          state={classifyApiError(flagsQuery.error)}
          onRetry={() => void flagsQuery.refetch()}
        />
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface-2/60 p-6 text-center text-sm font-semibold text-ink-2">
          {t('admin.nonPromoEmpty')}
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((flag) => {
            const safeLink = safeHttpsPermalink(flag.permalink)
            const formattedSpend = formatSpendUsd(flag.spendUsd)
            const excerpt = captionExcerpt(flag.caption)
            const isAuto = flag.detectionSource === 'auto_zero_tiles'
            return (
              <li
                key={flag.id}
                data-testid={`non-promo-flag-row-${flag.id}`}
                className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-line bg-surface-2/50 p-3.5 text-xs"
              >
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-extrabold',
                        isAuto ? 'bg-danger-soft text-danger' : 'bg-warn-soft text-warn-ink'
                      )}
                    >
                      {isAuto ? t('admin.nonPromoSourceAuto') : t('admin.nonPromoSourceAdmin')}
                    </span>

                    <span className="font-bold text-ink">{flag.storeName}</span>

                    {flag.shortCode ? (
                      <code className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[11px] font-bold text-ink-2">
                        {flag.shortCode}
                      </code>
                    ) : null}

                    {safeLink ? (
                      <a
                        href={safeLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-testid={`non-promo-permalink-${flag.id}`}
                        className="inline-flex items-center gap-1 font-bold text-berry-deep underline underline-offset-2 hover:text-berry"
                      >
                        <span>{t('admin.nonPromoOpenPost')}</span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      </a>
                    ) : null}

                    <span
                      data-testid={`non-promo-spend-${flag.id}`}
                      className={cn(
                        'tabular-nums rounded-md px-2 py-0.5 text-[11px] font-bold',
                        formattedSpend ? 'bg-surface text-ink' : 'bg-surface text-ink-3'
                      )}
                    >
                      {formattedSpend
                        ? t('admin.nonPromoSpendKnown', { amount: formattedSpend })
                        : t('admin.nonPromoSpendUnknown')}
                    </span>
                  </div>

                  {flag.matchedSignals.length > 0 ? (
                    <div
                      data-testid={`non-promo-signals-${flag.id}`}
                      className="flex flex-wrap items-center gap-1.5"
                    >
                      {flag.matchedSignals.map((signal) => (
                        <span
                          key={signal}
                          className="rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink-2"
                        >
                          {signal}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {excerpt ? (
                    <p className="text-ink-2" data-testid={`non-promo-caption-${flag.id}`}>
                      {excerpt}
                    </p>
                  ) : null}

                  {flag.notes ? (
                    <p className="text-[11px] font-semibold text-ink-3">
                      {t('admin.nonPromoNotesPrefix', { notes: flag.notes })}
                    </p>
                  ) : null}

                  <p className="text-[11px] font-semibold text-ink-3">
                    <span>{flag.campaignTitle}</span>
                    {' · '}
                    <time dateTime={flag.createdAt}>
                      {formatWibDateTime(flag.createdAt, locale)}
                    </time>
                    {' · '}
                    <span>
                      {flag.status === 'filter_updated'
                        ? t('admin.nonPromoStatusFilterUpdated')
                        : flag.status === 'acknowledged'
                          ? t('admin.nonPromoStatusAcknowledged')
                          : t('admin.nonPromoStatusOpen')}
                    </span>
                  </p>
                </div>

                {flag.status === 'open' ? (
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button
                      type="button"
                      data-testid={`non-promo-filter-updated-${flag.id}`}
                      disabled={resolveMutation.isPending}
                      onClick={() => void handleResolve(flag.id, 'filter_updated')}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-berry px-3.5 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      <span>{t('admin.nonPromoFilterUpdatedButton')}</span>
                    </button>
                    <button
                      type="button"
                      data-testid={`non-promo-acknowledge-${flag.id}`}
                      disabled={resolveMutation.isPending}
                      onClick={() => void handleResolve(flag.id, 'acknowledged')}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                      <span>{t('admin.nonPromoAcknowledgeButton')}</span>
                    </button>
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
