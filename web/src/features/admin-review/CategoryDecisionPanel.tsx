import { useState } from 'react'
import { AlertTriangle, ScanEye } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../../i18n'
import type { AdminCategoryDecisionBody, AdminTaskDetailDto } from '../../lib/admin-queries'
import { cn } from '../../lib/cn'
import { formatSizeLabel } from '../../lib/truth-formatters'
import { formatCategorySlugLabel } from '../catalog/catalog-copy'
import { ManualProductImageCard } from './ManualProductImageCard'

export interface CategoryDecisionPanelProps {
  detail: AdminTaskDetailDto
  isPending: boolean
  onSubmit: (body: AdminCategoryDecisionBody) => void
  onOpenIdentityQueue?: () => void
}

/**
 * Category queue workbench showing top-3 gemini-decision-1 probabilities,
 * sealed v0.4 category selection, explicit "Biarkan tanpa kategori", and
 * manual product photo upload fallback when product is resolved.
 */
export function CategoryDecisionPanel({
  detail,
  isPending,
  onSubmit,
  onOpenIdentityQueue,
}: CategoryDecisionPanelProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const taskKey = `${detail.task.id}:${detail.task.version}`
  const productResolved = detail.product !== null
  const [mirroredKey, setMirroredKey] = useState(taskKey)
  const [selectedSlug, setSelectedSlug] = useState(
    detail.categorySuggestion?.suggestedSlug ??
      detail.product?.categorySlug ??
      detail.availableCategories[0]?.slug ??
      ''
  )

  if (taskKey !== mirroredKey) {
    setMirroredKey(taskKey)
    setSelectedSlug(
      detail.categorySuggestion?.suggestedSlug ??
        detail.product?.categorySlug ??
        detail.availableCategories[0]?.slug ??
        ''
    )
  }

  const probs = detail.categorySuggestion?.probabilities
    ? Object.entries(detail.categorySuggestion.probabilities)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
    : []

  return (
    <div className="space-y-4 border-t border-line pt-4">
      {!productResolved ? (
        <div
          role="alert"
          data-testid="category-requires-identity-notice"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn-ink/25 bg-warn-soft p-3 text-xs text-warn-ink"
        >
          <p className="flex items-start gap-2 font-semibold">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('admin.categoryRequiresIdentityNotice')}</span>
          </p>
          {onOpenIdentityQueue ? (
            <button
              type="button"
              data-testid="category-open-identity-tab"
              onClick={onOpenIdentityQueue}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2"
            >
              {t('admin.openIdentityTabButton')}
            </button>
          ) : null}
        </div>
      ) : null}

      {detail.product ? (
        <div className="rounded-xl border border-line bg-surface-2/60 p-3 text-xs">
          <p className="font-bold text-ink">
            {detail.product.brand ? `${detail.product.brand} · ` : ''}
            {detail.product.name}
          </p>
          <p className="mt-0.5 text-ink-2">
            {formatSizeLabel(detail.product.sizeLabel, locale) || '—'} ·{' '}
            {detail.product.categorySlug
              ? formatCategorySlugLabel(detail.product.categorySlug)
              : t('common.uncategorized')}
          </p>
        </div>
      ) : null}

      {detail.categorySuggestion?.inputModality === 'text_and_crop' ? (
        <div
          data-testid="category-multimodal-badge"
          className="inline-flex w-fit items-center gap-1.5 rounded-xl border border-gold-ink/25 bg-gold-soft px-3 py-1.5 text-xs font-bold text-gold-ink"
        >
          <ScanEye className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('admin.multimodalCropRescued')}</span>
        </div>
      ) : null}

      {probs.length > 0 ? (
        <div className="space-y-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-3">
            {t('admin.categoryTopProbabilities')}
          </h3>
          <div className="flex flex-wrap gap-2">
            {probs.map(([slug, prob]) => (
              <button
                key={slug}
                type="button"
                onClick={() => setSelectedSlug(slug)}
                className={cn(
                  'inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3 text-xs font-bold',
                  selectedSlug === slug
                    ? 'border-berry bg-berry-soft text-berry-deep'
                    : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                )}
              >
                <span>{formatCategorySlugLabel(slug)}</span>
                <span className="tabular-nums rounded-md bg-surface-2 px-1.5 py-0.5 text-[11px]">
                  {Math.round(prob * 100)}%
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {detail.availableCategories.length > 0 ? (
        <label className="block space-y-1 text-xs">
          <span className="font-bold text-ink-2">{t('admin.overrideCategoryLabel')}</span>
          <select
            value={selectedSlug}
            onChange={(e) => setSelectedSlug(e.target.value)}
            className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
          >
            {detail.availableCategories.map((cat) => (
              <option key={cat.slug} value={cat.slug}>
                {formatCategorySlugLabel(cat.slug)} ({cat.slug})
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={isPending || !selectedSlug || !productResolved}
          onClick={() =>
            onSubmit({
              decision: 'set_category',
              expectedVersion: detail.task.version,
              categorySlug: selectedSlug,
            })
          }
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
        >
          {t('admin.setCategoryButton')}
        </button>

        <button
          type="button"
          disabled={isPending || !productResolved}
          onClick={() =>
            onSubmit({
              decision: 'leave_uncategorized',
              expectedVersion: detail.task.version,
            })
          }
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
        >
          {t('admin.actionLeaveUncategorized')}
        </button>
      </div>

      {detail.product ? (
        <ManualProductImageCard product={detail.product} taskId={detail.task.id} />
      ) : null}
    </div>
  )
}
