import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  BarChart3,
  CheckCircle2,
  Eye,
  EyeOff,
  PauseCircle,
  PlayCircle,
  Rocket,
  ShieldCheck,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../../i18n'
import {
  adminRevisionReportQueryOptions,
  adminSourcesQueryOptions,
  useApprovePublicationBatchMutation,
  useCertifySourceMutation,
  useCommitPublicationBatchMutation,
  useCompleteRevisionMutation,
  useDraftPublicationBatchMutation,
  useSourceRunModeMutation,
  useSourceVisibilityMutation,
  type AdminPublicationPreviewDto,
  type AdminSourceRunMode,
  type AdminTaskDetailDto,
} from '../../lib/admin-queries'
import { formatWibDateRange } from '../../lib/truth-formatters'

function formatUsdCost(value: number | null, unknownLabel: string): string {
  if (value === null || !Number.isFinite(value) || value < 0) {
    return unknownLabel
  }
  return `$${value.toFixed(4)}`
}

export interface LivePublicationPreviewCardProps {
  preview: AdminPublicationPreviewDto
  batchMeta?: {
    id: string
    state: string
    version: number
    manifestHashHex: string
  } | null
  title?: string
}

/**
 * Live Publication Preview panel.
 * Strictly guards totalCostUsd: null -> "Unknown" (never $0.00 / Rp0 / NaN / Infinity).
 */
export function LivePublicationPreviewCard({
  preview,
  batchMeta,
  title,
}: LivePublicationPreviewCardProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'

  const validTotalCost =
    preview.totalCostUsd !== null &&
    Number.isFinite(preview.totalCostUsd) &&
    preview.totalCostUsd >= 0
  const validCostPerOffer =
    validTotalCost &&
    preview.acceptedOfferCount > 0 &&
    preview.costPerAcceptedOfferUsd !== null &&
    Number.isFinite(preview.costPerAcceptedOfferUsd) &&
    preview.costPerAcceptedOfferUsd >= 0

  return (
    <section
      aria-labelledby="live-publication-summary-heading"
      className="rounded-2xl border border-line-2 bg-surface p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
        <div>
          <h3
            id="live-publication-summary-heading"
            className="font-display text-lg font-bold text-ink"
          >
            {t('admin.publicationSummaryTitle')}
          </h3>
          {title ? <p className="mt-0.5 text-xs font-semibold text-ink-2">{title}</p> : null}
          {batchMeta ? (
            <p className="mt-1 font-mono text-[11px] text-ink-3">
              Batch {batchMeta.id.slice(0, 8)} · state={batchMeta.state} · v{batchMeta.version}
            </p>
          ) : null}
        </div>
        {preview.validityWindow.validFrom && preview.validityWindow.validUntilInclusive ? (
          <span className="rounded-xl bg-surface-2 px-3 py-1.5 text-xs font-bold text-ink-2">
            {t('truth.validRange', {
              dateRange: formatWibDateRange(
                preview.validityWindow.validFrom,
                preview.validityWindow.validUntilInclusive,
                locale
              ),
            })}
          </span>
        ) : null}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-xl border border-line bg-surface-2/60 p-3">
          <p className="text-xs font-semibold text-ink-3">+</p>
          <p className="tabular-nums mt-0.5 text-xl font-extrabold text-emerald-ink">
            {preview.additionsCount}
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface-2/60 p-3">
          <p className="text-xs font-semibold text-ink-3">-</p>
          <p className="tabular-nums mt-0.5 text-xl font-extrabold text-danger">
            {preview.removalsCount}
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface-2/60 p-3">
          <p className="text-xs font-semibold text-ink-3">±</p>
          <p className="tabular-nums mt-0.5 text-xl font-extrabold text-ink">
            {preview.correctionsCount}
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface-2/60 p-3">
          <p className="text-xs font-semibold text-ink-3">{t('admin.acceptedOffersLabel')}</p>
          <p className="tabular-nums mt-0.5 text-xl font-extrabold text-ink">
            {preview.acceptedOfferCount}
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface-2/60 p-3">
          <p className="text-xs font-semibold text-ink-3">{t('admin.reviewMinutesLabel')}</p>
          <p className="tabular-nums mt-0.5 text-xl font-extrabold text-ink">
            {preview.reviewMinutes}m
          </p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-line bg-bg p-3.5">
          <p className="text-xs font-semibold text-ink-3">{t('admin.providerCostLabel')}</p>
          <div className="mt-1" data-testid="live-admin-provider-cost">
            {validTotalCost ? (
              <span className="tabular-nums text-base font-extrabold text-ink">
                {formatUsdCost(preview.totalCostUsd, t('admin.costUnknownUsd'))}
              </span>
            ) : (
              <span className="text-base font-bold text-warn-ink">
                {t('admin.costUnknownUsd')} — {t('admin.costUnknown')}
              </span>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-bg p-3.5">
          <p className="text-xs font-semibold text-ink-3">{t('admin.costPerOfferLabel')}</p>
          <div className="mt-1" data-testid="live-admin-cost-per-offer">
            {validCostPerOffer ? (
              <span className="tabular-nums text-base font-extrabold text-ink">
                {formatUsdCost(preview.costPerAcceptedOfferUsd, t('admin.costPerOfferUnavailable'))}
              </span>
            ) : (
              <span className="text-base font-bold text-ink-2">
                {t('admin.costPerOfferUnavailable')}
              </span>
            )}
          </div>
        </div>
      </div>

      {preview.blockers.length > 0 ? (
        <div className="mt-4 rounded-xl border border-danger/30 bg-danger-soft/50 p-3">
          <p className="text-xs font-bold text-danger">{t('admin.blockersLabel')}</p>
          <ul className="mt-1.5 list-disc pl-5 text-xs font-semibold text-danger">
            {preview.blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {preview.excludedItems.length > 0 ? (
        <div className="mt-4 border-t border-line pt-3">
          <p className="text-xs font-bold text-ink-2">{t('admin.exclusionsLabel')}</p>
          <ul className="mt-2 space-y-1.5">
            {preview.excludedItems.map((entry) => (
              <li
                key={`${entry.sourceTileId}-${entry.reasonCode}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-2/60 px-3 py-2 text-xs"
              >
                <span className="font-semibold text-ink">
                  P{entry.pageNo} · T{entry.tileNo} · {entry.label}
                </span>
                <code className="rounded-md bg-warn-soft px-2 py-0.5 font-mono font-bold text-warn-ink">
                  {entry.reasonCode}
                </code>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}

export interface PublicationAndOpsPanelProps {
  detail?: AdminTaskDetailDto | null
  fallbackRevisionId?: string | null
  fallbackRevisionVersion?: number | null
  fallbackStoreSourceId?: string | null
  fallbackStoreSourceVersion?: number | null
  fallbackStoreName?: string | null
  onConflictReload?: () => void
}

/**
 * Operations panel covering:
 * - Campaign Revision completion (POST /api/admin/campaigns/revisions/:revisionId/complete)
 * - Publication Batch draft, preview, approve, and commit
 * - Store source visibility kill switch (public <-> hidden)
 * - Campaign Quality, Cost & Operations Report
 */
export function PublicationAndOpsPanel({
  detail,
  fallbackRevisionId,
  fallbackRevisionVersion,
  fallbackStoreSourceId,
  fallbackStoreSourceVersion,
  fallbackStoreName,
  onConflictReload,
}: PublicationAndOpsPanelProps) {
  const { t } = useTranslation()

  const ctx = detail?.campaignContext ?? null
  const activeRevisionId = ctx?.campaignRevisionId ?? fallbackRevisionId ?? ''
  const effectiveRevisionVersion = ctx?.revisionVersion ?? fallbackRevisionVersion ?? 1
  const effectiveStoreSourceId = ctx?.storeSourceId ?? fallbackStoreSourceId ?? null
  const effectiveStoreName = ctx?.storeName ?? fallbackStoreName ?? null

  const sourcesQuery = useQuery({
    ...adminSourcesQueryOptions(),
    enabled: effectiveStoreSourceId !== null,
  })
  const activeSource =
    effectiveStoreSourceId !== null
      ? (sourcesQuery.data?.sources.find((s) => s.id === effectiveStoreSourceId) ?? null)
      : null
  const effectiveStoreVersion = activeSource?.version ?? fallbackStoreSourceVersion ?? 1

  const revMirrorKey = `${activeRevisionId}:${effectiveRevisionVersion}`
  const [manualRevisionId, setManualRevisionId] = useState(activeRevisionId)
  const [mirroredRevKey, setMirroredRevKey] = useState(revMirrorKey)
  const [revisionVersionInput, setRevisionVersionInput] = useState(String(effectiveRevisionVersion))

  const sourceMirrorKey = `${effectiveStoreSourceId ?? ''}:${effectiveStoreVersion}`
  const [mirroredSourceKey, setMirroredSourceKey] = useState(sourceMirrorKey)
  const [sourceVersionInput, setSourceVersionInput] = useState(String(effectiveStoreVersion))
  const [certifyScopeInput, setCertifyScopeInput] = useState('')

  const [draftedBatch, setDraftedBatch] = useState<{
    id: string
    state: string
    version: number
    manifestHashHex: string
    preview: AdminPublicationPreviewDto
  } | null>(null)
  const [showReport, setShowReport] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  if (revMirrorKey !== mirroredRevKey) {
    setMirroredRevKey(revMirrorKey)
    setManualRevisionId(activeRevisionId)
    setRevisionVersionInput(String(effectiveRevisionVersion))
  }

  if (sourceMirrorKey !== mirroredSourceKey) {
    setMirroredSourceKey(sourceMirrorKey)
    setSourceVersionInput(String(effectiveStoreVersion))
  }

  const taskBatch = detail?.publicationBatch ?? null
  const activeBatch = draftedBatch ?? taskBatch

  const completeMutation = useCompleteRevisionMutation(detail?.task.id)
  const draftMutation = useDraftPublicationBatchMutation(detail?.task.id)
  const approveMutation = useApprovePublicationBatchMutation(detail?.task.id)
  const commitMutation = useCommitPublicationBatchMutation(detail?.task.id)
  const visibilityMutation = useSourceVisibilityMutation()
  const runModeMutation = useSourceRunModeMutation()
  const certifyMutation = useCertifySourceMutation()
  const sourceActionPending =
    visibilityMutation.isPending || runModeMutation.isPending || certifyMutation.isPending

  const resetSourceErrors = () => {
    visibilityMutation.reset()
    runModeMutation.reset()
    certifyMutation.reset()
  }

  const reportQuery = useQuery({
    ...adminRevisionReportQueryOptions(manualRevisionId),
    enabled: showReport && manualRevisionId.trim().length > 0,
  })

  const anyError =
    completeMutation.error ??
    draftMutation.error ??
    approveMutation.error ??
    commitMutation.error ??
    visibilityMutation.error ??
    runModeMutation.error ??
    certifyMutation.error

  const handleCompleteRevision = async () => {
    if (!manualRevisionId.trim()) return
    setStatusMessage(null)
    try {
      const res = await completeMutation.mutateAsync({
        revisionId: manualRevisionId.trim(),
        expectedVersion: Number(revisionVersionInput) || 1,
      })
      setRevisionVersionInput(String(res.version))
      setStatusMessage(t('admin.statusRevisionComplete', { version: res.version }))
    } catch {
      // Surfacing via anyError
    }
  }

  const handleDraftBatch = async () => {
    if (!manualRevisionId.trim()) return
    setStatusMessage(null)
    try {
      const res = await draftMutation.mutateAsync({
        revisionId: manualRevisionId.trim(),
      })
      setDraftedBatch({
        id: res.batch.id,
        state: res.batch.state,
        version: res.batch.version,
        manifestHashHex: res.batch.manifestHashHex,
        preview: res.preview,
      })
      setStatusMessage(t('admin.statusBatchDrafted', { batchId: res.batch.id.slice(0, 8) }))
    } catch {
      // Surfacing via anyError
    }
  }

  const handleApproveBatch = async () => {
    if (!activeBatch) return
    setStatusMessage(null)
    try {
      const res = await approveMutation.mutateAsync({
        batchId: activeBatch.id,
        expectedVersion: activeBatch.version,
      })
      setDraftedBatch({
        id: res.batchId,
        state: res.state,
        version: res.version,
        manifestHashHex: res.manifestHashHex,
        preview: activeBatch.preview,
      })
      setStatusMessage(t('admin.statusBatchApproved', { version: res.version }))
    } catch {
      // Surfacing via anyError
    }
  }

  const handleCommitBatch = async () => {
    if (!activeBatch) return
    setStatusMessage(null)
    try {
      const res = await commitMutation.mutateAsync({
        batchId: activeBatch.id,
        expectedVersion: activeBatch.version,
        expectedManifestHashHex: activeBatch.manifestHashHex,
      })
      setDraftedBatch({
        ...activeBatch,
        state: 'published',
        version: res.version,
      })
      setStatusMessage(
        t('admin.statusBatchCommitted', {
          published: res.published.length,
          withdrawn: res.withdrawn.length,
        })
      )
    } catch {
      // Surfacing via anyError
    }
  }

  const handleVisibility = async (publicVisibility: 'public' | 'hidden') => {
    if (!effectiveStoreSourceId) return
    setStatusMessage(null)
    resetSourceErrors()
    try {
      const res = await visibilityMutation.mutateAsync({
        storeSourceId: effectiveStoreSourceId,
        publicVisibility,
        expectedVersion: Number(sourceVersionInput) || 1,
      })
      setSourceVersionInput(String(res.version))
      setStatusMessage(
        t('admin.statusSourceVisibilityUpdated', {
          visibility: res.publicVisibility,
          version: res.version,
        })
      )
    } catch {
      // Surfacing via anyError
    }
  }

  const handleRunMode = async (runMode: AdminSourceRunMode) => {
    if (!effectiveStoreSourceId) return
    setStatusMessage(null)
    resetSourceErrors()
    try {
      const res = await runModeMutation.mutateAsync({
        storeSourceId: effectiveStoreSourceId,
        runMode,
        expectedVersion: Number(sourceVersionInput) || 1,
      })
      setSourceVersionInput(String(res.version))
      setStatusMessage(
        t('admin.statusSourceRunModeUpdated', {
          runMode: res.runMode,
          version: res.version,
        })
      )
    } catch {
      // Surfacing via anyError
    }
  }

  const handleCertifySource = async () => {
    const scope = certifyScopeInput.trim()
    if (!effectiveStoreSourceId || !scope) return
    setStatusMessage(null)
    resetSourceErrors()
    try {
      const res = await certifyMutation.mutateAsync({
        storeSourceId: effectiveStoreSourceId,
        scope,
        expectedVersion: Number(sourceVersionInput) || 1,
      })
      setSourceVersionInput(String(res.version))
      setCertifyScopeInput('')
      setStatusMessage(
        t('admin.statusSourceCertified', {
          scope: res.certification.scope,
          version: res.version,
        })
      )
    } catch {
      // Surfacing via anyError
    }
  }

  return (
    <div className="space-y-4">
      {activeBatch ? (
        <LivePublicationPreviewCard
          preview={activeBatch.preview}
          batchMeta={{
            id: activeBatch.id,
            state: activeBatch.state,
            version: activeBatch.version,
            manifestHashHex: activeBatch.manifestHashHex,
          }}
          title={ctx?.title ?? undefined}
        />
      ) : null}

      <section className="space-y-4 rounded-2xl border border-line-2 bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <h3 className="font-display text-base font-bold text-ink">{t('admin.opsHeading')}</h3>
          <button
            type="button"
            disabled={!manualRevisionId.trim()}
            onClick={() => setShowReport((v) => !v)}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
          >
            <BarChart3 className="h-4 w-4 text-berry-deep" aria-hidden="true" />
            <span>{t('admin.loadReportButton')}</span>
          </button>
        </div>

        {anyError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
          >
            <span>{anyError.message}</span>
            {anyError.status === 409 && onConflictReload ? (
              <button
                type="button"
                onClick={onConflictReload}
                className="min-h-[36px] rounded-lg bg-danger px-2.5 text-white"
              >
                {t('admin.reloadTask')}
              </button>
            ) : null}
          </div>
        ) : null}

        {statusMessage ? (
          <p
            role="status"
            className="rounded-xl bg-emerald-soft px-3 py-2 text-xs font-bold text-emerald-ink"
          >
            {statusMessage}
          </p>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block space-y-1 text-xs sm:col-span-2">
            <span className="font-bold text-ink-2">Campaign Revision ID</span>
            <input
              type="text"
              value={manualRevisionId}
              onChange={(e) => setManualRevisionId(e.target.value)}
              placeholder="UUID"
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 font-mono text-xs text-ink"
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="font-bold text-ink-2">Revision expectedVersion</span>
            <input
              type="number"
              min={1}
              value={revisionVersionInput}
              onChange={(e) => setRevisionVersionInput(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!manualRevisionId.trim() || completeMutation.isPending}
            onClick={() => void handleCompleteRevision()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4 text-emerald-ink" aria-hidden="true" />
            <span>{t('admin.completeRevisionButton')}</span>
          </button>

          <button
            type="button"
            disabled={!manualRevisionId.trim() || draftMutation.isPending}
            onClick={() => void handleDraftBatch()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
          >
            <span>{t('admin.draftBatchButton')}</span>
          </button>

          {activeBatch ? (
            <>
              <button
                type="button"
                disabled={approveMutation.isPending || activeBatch.state !== 'draft'}
                onClick={() => void handleApproveBatch()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-berry px-3.5 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
              >
                <span>{t('admin.approveBatchButton')}</span>
              </button>

              <button
                type="button"
                disabled={commitMutation.isPending || activeBatch.state !== 'approved'}
                onClick={() => void handleCommitBatch()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-dark px-3.5 text-xs font-bold text-ink-on-dark hover:bg-dark-2 disabled:opacity-50"
              >
                <Rocket className="h-4 w-4" aria-hidden="true" />
                <span>{t('admin.commitBatchButton')}</span>
              </button>
            </>
          ) : null}
        </div>

        {effectiveStoreSourceId ? (
          <div className="space-y-3 border-t border-line pt-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-ink-2">{t('admin.visibilitySwitchLabel')}</p>
                <p className="text-xs text-ink-3">
                  {ctx
                    ? `${ctx.storeName} (${ctx.storeCode})`
                    : activeSource
                      ? `${activeSource.name} (${activeSource.storeCode})`
                      : (effectiveStoreName ?? effectiveStoreSourceId)}
                </p>
                {activeSource ? (
                  <p className="mt-0.5 font-mono text-[11px] text-ink-2">
                    {t('admin.sourceStateSummary', {
                      runMode: activeSource.runMode,
                      certificationState: activeSource.certificationState,
                      visibility: activeSource.publicVisibility,
                    })}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs">
                  <span className="font-semibold text-ink-2">v</span>
                  <input
                    type="number"
                    min={1}
                    aria-label="Source visibility version"
                    value={sourceVersionInput}
                    onChange={(e) => setSourceVersionInput(e.target.value)}
                    className="min-h-[44px] w-16 rounded-xl border border-line-control bg-surface px-2 text-center text-xs font-bold"
                  />
                </label>
                <button
                  type="button"
                  disabled={sourceActionPending || sourcesQuery.isLoading}
                  onClick={() => void handleVisibility('hidden')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-danger/30 bg-danger-soft px-3 text-xs font-bold text-danger disabled:opacity-50"
                >
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                  <span>{t('admin.setVisibilityHidden')}</span>
                </button>
                <button
                  type="button"
                  disabled={sourceActionPending || sourcesQuery.isLoading}
                  onClick={() => void handleVisibility('public')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink disabled:opacity-50"
                >
                  <Eye className="h-4 w-4" aria-hidden="true" />
                  <span>{t('admin.setVisibilityPublic')}</span>
                </button>
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-line bg-surface-2/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-ink-2">{t('admin.runModeLabel')}</p>
                {activeSource && activeSource.certificationState !== 'certified' ? (
                  <p className="text-[11px] font-semibold text-warn-ink">
                    {t('admin.scheduledRequiresCertification')}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed={activeSource?.runMode === 'manual_only'}
                  disabled={sourceActionPending || sourcesQuery.isLoading}
                  onClick={() => void handleRunMode('manual_only')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink aria-pressed:border-berry aria-pressed:bg-berry/10 disabled:opacity-50"
                >
                  <PauseCircle className="h-4 w-4" aria-hidden="true" />
                  <span>{t('admin.setRunModeManualOnly')}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={activeSource?.runMode === 'scheduled'}
                  disabled={
                    sourceActionPending ||
                    sourcesQuery.isLoading ||
                    activeSource?.certificationState !== 'certified'
                  }
                  onClick={() => void handleRunMode('scheduled')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink aria-pressed:border-emerald-ink aria-pressed:bg-emerald-soft disabled:opacity-50"
                >
                  <PlayCircle className="h-4 w-4 text-emerald-ink" aria-hidden="true" />
                  <span>{t('admin.setRunModeScheduled')}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={activeSource?.runMode === 'suspended'}
                  disabled={sourceActionPending || sourcesQuery.isLoading}
                  onClick={() => void handleRunMode('suspended')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-danger/30 bg-danger-soft px-3 text-xs font-bold text-danger aria-pressed:ring-2 aria-pressed:ring-danger/40 disabled:opacity-50"
                >
                  <span>{t('admin.setRunModeSuspended')}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={activeSource?.runMode === 'disabled'}
                  disabled={sourceActionPending || sourcesQuery.isLoading}
                  onClick={() => void handleRunMode('disabled')}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-danger/30 bg-danger-soft px-3 text-xs font-bold text-danger aria-pressed:ring-2 aria-pressed:ring-danger/40 disabled:opacity-50"
                >
                  <span>{t('admin.setRunModeDisabled')}</span>
                </button>
              </div>
            </div>

            <div className="space-y-2 rounded-xl border border-line bg-surface-2/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-ink-2">{t('admin.certificationHeading')}</p>
                {activeSource ? (
                  <p className="font-mono text-[11px] text-ink-3">
                    {activeSource.latestCertification
                      ? t('admin.certificationLatest', {
                          scope: activeSource.latestCertification.scope,
                        })
                      : t('admin.certificationNone')}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="block min-w-[220px] flex-1 space-y-1 text-xs">
                  <span className="font-semibold text-ink-2">
                    {t('admin.certificationScopeLabel')}
                  </span>
                  <input
                    type="text"
                    value={certifyScopeInput}
                    onChange={(e) => setCertifyScopeInput(e.target.value)}
                    placeholder={t('admin.certificationScopePlaceholder')}
                    className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 font-mono text-xs text-ink"
                  />
                </label>
                <button
                  type="button"
                  disabled={
                    sourceActionPending ||
                    sourcesQuery.isLoading ||
                    certifyScopeInput.trim().length === 0
                  }
                  onClick={() => void handleCertifySource()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-dark px-3.5 text-xs font-bold text-ink-on-dark hover:bg-dark-2 disabled:opacity-50"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>{t('admin.certifySourceButton')}</span>
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {showReport ? (
          <div className="space-y-3 border-t border-line pt-3">
            <h4 className="text-xs font-extrabold uppercase tracking-wide text-ink-3">
              {t('admin.reportHeading')}
            </h4>
            {reportQuery.isPending ? (
              <p className="text-xs text-ink-3">Loading report…</p>
            ) : reportQuery.isError ? (
              <p className="text-xs font-bold text-danger">{reportQuery.error.message}</p>
            ) : reportQuery.data ? (
              <div
                data-testid="live-admin-revision-report"
                className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4"
              >
                <div className="rounded-xl border border-line bg-surface-2/60 p-3">
                  <p className="font-semibold text-ink-3">Pages</p>
                  <p className="tabular-nums text-base font-extrabold text-ink">
                    {reportQuery.data.campaign.capturedPages} /{' '}
                    {reportQuery.data.campaign.discoveredPages}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface-2/60 p-3">
                  <p className="font-semibold text-ink-3">Tiles (acc/rej/blk/quar)</p>
                  <p className="tabular-nums text-base font-extrabold text-ink">
                    {reportQuery.data.quality.tiles.accepted} /{' '}
                    {reportQuery.data.quality.tiles.rejected} /{' '}
                    {reportQuery.data.quality.tiles.blocker} /{' '}
                    {reportQuery.data.quality.tiles.quarantined}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface-2/60 p-3">
                  <p className="font-semibold text-ink-3">Images (exact/illus/none)</p>
                  <p className="tabular-nums text-base font-extrabold text-ink">
                    {reportQuery.data.quality.imageCoverage.exactPackshotCount} /{' '}
                    {reportQuery.data.quality.imageCoverage.illustrativePlaceholderCount} /{' '}
                    {reportQuery.data.quality.imageCoverage.missingImageCount}
                  </p>
                </div>
                <div className="rounded-xl border border-line bg-surface-2/60 p-3">
                  <p className="font-semibold text-ink-3">{t('admin.providerCostLabel')}</p>
                  <p className="tabular-nums text-base font-extrabold text-ink">
                    {formatUsdCost(reportQuery.data.costs.totalCostUsd, t('admin.costUnknownUsd'))}
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  )
}
