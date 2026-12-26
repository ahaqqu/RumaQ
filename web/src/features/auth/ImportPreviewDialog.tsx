import { useState } from 'react'
import { AlertTriangle, CheckCircle2, RefreshCw, WifiOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import type { AppLocale } from '../../i18n'
import type { ImportCommitBodyDto, ImportPreviewDto } from '../../lib/account-queries'
import { ApiError } from '../../lib/api-client'
import { cn } from '../../lib/cn'
import { formatWibDate } from '../../lib/truth-formatters'
import type { ImportShoppingChoice } from './useImportPreviewController'

export interface ImportPreviewDialogProps {
  open: boolean
  preview: ImportPreviewDto | undefined
  isPreviewLoading: boolean
  previewError: unknown
  isSubmitting: boolean
  commitError: unknown
  onRetryPreview: () => void
  onDefer: () => void
  onSubmit: (opts: {
    shoppingStrategy: ImportCommitBodyDto['shoppingStrategy']
    separateListName?: string
    clearLocalAfterImport: boolean
  }) => void
}

function getTodayIsoDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

/**
 * Focus-trapped explicit import preview dialog for Option B guest-to-account migration.
 * Defaults material shopping-list conflicts to creating a separate dated list and never
 * deletes local guest data until confirmed after an HTTP 2xx ack.
 */
export function ImportPreviewDialog({
  open,
  preview,
  isPreviewLoading,
  previewError,
  isSubmitting,
  commitError,
  onRetryPreview,
  onDefer,
  onSubmit,
}: ImportPreviewDialogProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'

  const [todayIso] = useState<string>(() => getTodayIsoDate())
  const [mirroredPreview, setMirroredPreview] = useState<ImportPreviewDto | undefined>(undefined)
  const [shoppingChoice, setShoppingChoice] = useState<ImportShoppingChoice>('separate_list')
  const [clearLocalAfterImport, setClearLocalAfterImport] = useState(true)

  // Render-phase mirror: reset default choice when a new preview payload arrives.
  if (preview !== mirroredPreview) {
    setMirroredPreview(preview)
    if (preview) {
      setShoppingChoice(preview.shoppingList.hasMaterialConflict ? 'separate_list' : 'merge_append')
      setClearLocalAfterImport(true)
    }
  }

  const formattedDate = formatWibDate(todayIso, locale)
  const separateListTitle =
    locale === 'id' ? `Daftar perangkat ini (${formattedDate})` : `Device list (${formattedDate})`

  const hasSettingsDiff = Boolean(
    preview &&
    (preview.settings.wouldApplyLocale !== null || preview.settings.wouldApplyRegionId !== null)
  )

  const resolveShoppingStrategy = (): ImportCommitBodyDto['shoppingStrategy'] => {
    if (!preview) {
      return 'none'
    }
    if (preview.shoppingList.hasMaterialConflict) {
      return shoppingChoice
    }
    return preview.shoppingList.toAdd.length > 0 ? 'merge_append' : 'none'
  }

  const commitErrorKind = commitError ? classifyApiError(commitError) : null
  const isCommitWarn = commitErrorKind === 'offline' || commitErrorKind === 'error-429'
  const commitRetrySeconds = commitError instanceof ApiError ? commitError.retryAfterSeconds : null

  return (
    <ModalDialog
      tone="a1"
      open={open}
      onClose={onDefer}
      title={t('import.title')}
      description={t('import.subtitle')}
      closeDisabled={isSubmitting}
    >
      {isPreviewLoading ? (
        <div aria-busy="true" role="status" className="space-y-3 py-2">
          <span className="sr-only">{t('states.loading.label')}</span>
          <div className="skeleton-pulse h-12 rounded-xl bg-surface-2" />
          <div className="skeleton-pulse h-16 rounded-xl bg-surface-2" />
          <div className="skeleton-pulse h-20 rounded-xl bg-surface-2" />
        </div>
      ) : previewError ? (
        <div className="space-y-4">
          <StatePanel state={classifyApiError(previewError)} onRetry={onRetryPreview} />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onDefer}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
            >
              {t('import.deferCta')}
            </button>
          </div>
        </div>
      ) : preview ? (
        <div className="space-y-4">
          {hasSettingsDiff ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-a1-gold-line-soft bg-bg px-3.5 py-3 text-sm text-ink">
              <CheckCircle2
                className="mt-0.5 h-4 w-4 shrink-0 text-emerald-ink"
                aria-hidden="true"
              />
              <span>{t('import.settingsDiff')}</span>
            </div>
          ) : null}

          <div className="rounded-xl border border-a1-gold-line-soft bg-bg/70 p-3.5 text-sm">
            <p className="font-bold text-ink">{t('nav.watchlist')}</p>
            <p className="mt-1 text-ink-2">
              {t('import.watchlistSummary', {
                add: preview.watchlist.toAdd.length,
                existing: preview.watchlist.alreadyPresent.length,
              })}
            </p>
            {preview.watchlist.invalidProductIds.length > 0 ? (
              <p className="mt-1 text-xs font-semibold text-warn-ink">
                {t('import.watchlistInvalid', {
                  count: preview.watchlist.invalidProductIds.length,
                })}
              </p>
            ) : null}
          </div>

          <div className="rounded-xl border border-a1-gold-line-soft bg-bg/70 p-3.5 text-sm">
            <p className="font-bold text-ink">{t('nav.shopping')}</p>

            {preview.shoppingList.hasMaterialConflict ? (
              <fieldset className="mt-2 space-y-2">
                <legend className="text-xs font-bold text-warn-ink">
                  {t('import.shoppingConflictTitle')}
                </legend>
                <label
                  className={cn(
                    'flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5',
                    shoppingChoice === 'separate_list'
                      ? 'border-berry bg-berry-softer text-ink'
                      : 'border-line-control bg-surface text-ink'
                  )}
                >
                  <input
                    type="radio"
                    name="import-shopping-strategy"
                    value="separate_list"
                    checked={shoppingChoice === 'separate_list'}
                    onChange={() => setShoppingChoice('separate_list')}
                    className="mt-1 h-4 w-4 accent-berry"
                  />
                  <span className="text-sm font-semibold">
                    {t('import.strategySeparate', { date: formattedDate })}
                  </span>
                </label>

                <label
                  className={cn(
                    'flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5',
                    shoppingChoice === 'merge_append'
                      ? 'border-berry bg-berry-softer text-ink'
                      : 'border-line-control bg-surface text-ink'
                  )}
                >
                  <input
                    type="radio"
                    name="import-shopping-strategy"
                    value="merge_append"
                    checked={shoppingChoice === 'merge_append'}
                    onChange={() => setShoppingChoice('merge_append')}
                    className="mt-1 h-4 w-4 accent-berry"
                  />
                  <span className="text-sm font-semibold">{t('import.strategyMerge')}</span>
                </label>
              </fieldset>
            ) : (
              <p className="mt-1 text-ink-2">
                {t('import.shoppingNoConflict', {
                  count: preview.shoppingList.toAdd.length,
                })}
              </p>
            )}
          </div>

          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-line-control bg-surface px-3.5 py-2.5 text-sm font-semibold text-ink">
            <input
              type="checkbox"
              checked={clearLocalAfterImport}
              onChange={(event) => setClearLocalAfterImport(event.target.checked)}
              className="h-4 w-4 accent-berry"
            />
            <span>{t('import.clearAfterImport')}</span>
          </label>

          {commitError ? (
            <div
              role="alert"
              className={cn(
                'flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm font-semibold',
                isCommitWarn
                  ? 'border-warn-ink/30 bg-warn-soft text-warn-ink'
                  : 'border-danger/30 bg-danger-soft text-danger'
              )}
            >
              {commitErrorKind === 'offline' ? (
                <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <p>{t('import.errorBanner')}</p>
                {commitRetrySeconds !== null && commitRetrySeconds > 0 ? (
                  <p className="mt-1 text-xs">
                    {t('states.error429.retryIn', { seconds: commitRetrySeconds })}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onDefer}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
            >
              {t('import.deferCta')}
            </button>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => {
                const strategy = resolveShoppingStrategy()
                onSubmit({
                  shoppingStrategy: strategy,
                  separateListName: strategy === 'separate_list' ? separateListTitle : undefined,
                  clearLocalAfterImport,
                })
              }}
              className="a1-berry-cta inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl bg-berry px-5 text-sm font-bold text-white hover:bg-berry-deep disabled:opacity-60"
            >
              {commitError ? <RefreshCw className="h-4 w-4" aria-hidden="true" /> : null}
              <span>{commitError ? t('common.retry') : t('import.confirmCta')}</span>
            </button>
          </div>
        </div>
      ) : null}
    </ModalDialog>
  )
}
