import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  Eye,
  EyeOff,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  Store,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import { ApiError } from '../../lib/api-client'
import {
  adminSourcesQueryOptions,
  useCertifySourceMutation,
  useSourceRunModeMutation,
  useSourceVisibilityMutation,
  type AdminSourceRunMode,
  type AdminStoreSourceDto,
} from '../../lib/admin-queries'
import { cn } from '../../lib/cn'

export function defaultCertificationScope(storeCode: string): string {
  return `${storeCode}-gate-c5-weekly`
}

export interface StoreSourcesSectionProps {
  activeStoreSourceId?: string | null
  onConflictReload?: () => void
}

interface CertifyModalState {
  sourceSnapshot: AdminStoreSourceDto
  scopeInput: string
  certifiedScope: string | null
  certifiedVersion: number | null
  error: string | null
  isConflict: boolean
  isSubmitting: boolean
}

function getRunModeLabel(
  runMode: AdminSourceRunMode,
  t: (key: string) => string
): { label: string; className: string } {
  switch (runMode) {
    case 'scheduled':
      return {
        label: t('admin.sourceRunModeScheduledLabel'),
        className: 'border-emerald-ink/25 bg-emerald-soft text-emerald-ink',
      }
    case 'manual_only':
      return {
        label: t('admin.sourceRunModeManualLabel'),
        className: 'border-line bg-surface-2 text-ink-2',
      }
    case 'suspended':
      return {
        label: t('admin.sourceRunModeSuspendedLabel'),
        className: 'border-warn-ink/25 bg-warn-soft text-warn-ink',
      }
    case 'disabled':
      return {
        label: t('admin.sourceRunModeDisabledLabel'),
        className: 'border-danger/25 bg-danger-soft text-danger',
      }
  }
}

function getCertificationBadge(
  state: AdminStoreSourceDto['certificationState'],
  t: (key: string) => string
): { label: string; className: string; certified: boolean } {
  switch (state) {
    case 'certified':
      return {
        label: t('admin.sourceCertBadgeCertified'),
        className: 'border-emerald-ink/25 bg-emerald-soft text-emerald-ink',
        certified: true,
      }
    case 'recertification_required':
      return {
        label: t('admin.sourceCertBadgeRecertify'),
        className: 'border-warn-ink/25 bg-warn-soft text-warn-ink',
        certified: false,
      }
    case 'uncertified':
      return {
        label: t('admin.sourceCertBadgeUncertified'),
        className: 'border-warn-ink/25 bg-warn-soft text-warn-ink',
        certified: false,
      }
  }
}

function pickNewerSource(
  snapshot: AdminStoreSourceDto,
  cached: AdminStoreSourceDto | undefined
): AdminStoreSourceDto {
  if (!cached) return snapshot
  return cached.version > snapshot.version ? cached : snapshot
}

/**
 * Always-visible Store Sources operations section:
 * - Lists every registered store source from GET /api/admin/sources even when no review task is open.
 * - Provides a calm Manual vs Auto (Scheduled) toggle per store source.
 * - Uses a guided 1-step certification confirmation modal (certify -> setRunMode('scheduled'))
 *   when switching an uncertified / recertification_required store to Auto (Scheduled), keeping
 *   the backend §5.1 certification safety lock intact.
 * - Keeps 1-click Pause to Manual unblocked and separates Hide/Show and Suspend/Disable controls.
 */
export function StoreSourcesSection({
  activeStoreSourceId = null,
  onConflictReload,
}: StoreSourcesSectionProps) {
  const { t } = useTranslation()

  const sourcesQuery = useQuery(adminSourcesQueryOptions())
  const visibilityMutation = useSourceVisibilityMutation()
  const runModeMutation = useSourceRunModeMutation()
  const certifyMutation = useCertifySourceMutation()

  const [pendingSourceId, setPendingSourceId] = useState<string | null>(null)
  const anySourceActionPending = pendingSourceId !== null
  const [sectionStatus, setSectionStatus] = useState<string | null>(null)
  const [sectionError, setSectionError] = useState<{
    message: string
    isConflict: boolean
  } | null>(null)
  const [modalState, setModalState] = useState<CertifyModalState | null>(null)

  const resetSourceMutations = () => {
    visibilityMutation.reset()
    runModeMutation.reset()
    certifyMutation.reset()
  }

  const rawSources = sourcesQuery.data?.sources ?? []
  const sources = activeStoreSourceId
    ? [...rawSources].sort((a, b) => {
        if (a.id === activeStoreSourceId && b.id !== activeStoreSourceId) return -1
        if (b.id === activeStoreSourceId && a.id !== activeStoreSourceId) return 1
        return 0
      })
    : rawSources

  const cachedModalSource = modalState
    ? rawSources.find((s) => s.id === modalState.sourceSnapshot.id)
    : undefined
  const liveModalSource = modalState
    ? pickNewerSource(modalState.sourceSnapshot, cachedModalSource)
    : null

  // Single source of truth: pickNewerSource prevents stale cache (e.g. failed refetch
  // after Step 1 succeeded) from rolling back certificationState, while still honoring
  // newer concurrent revocations (cached.version > snapshot.version).
  const modalAlreadyCertified =
    liveModalSource !== null && liveModalSource.certificationState === 'certified'

  const handleOpenCertifyModal = (source: AdminStoreSourceDto) => {
    if (anySourceActionPending) return
    setSectionError(null)
    setSectionStatus(null)
    resetSourceMutations()
    setModalState({
      sourceSnapshot: source,
      scopeInput: defaultCertificationScope(source.storeCode),
      certifiedScope: null,
      certifiedVersion: null,
      error: null,
      isConflict: false,
      isSubmitting: false,
    })
  }

  const handleCloseCertifyModal = () => {
    if (modalState?.isSubmitting || anySourceActionPending) return
    resetSourceMutations()
    setModalState(null)
  }

  const handleRunModeChange = async (source: AdminStoreSourceDto, runMode: AdminSourceRunMode) => {
    if (anySourceActionPending || source.runMode === runMode) return
    setSectionStatus(null)
    setSectionError(null)
    resetSourceMutations()
    setPendingSourceId(source.id)
    try {
      const res = await runModeMutation.mutateAsync({
        storeSourceId: source.id,
        runMode,
        expectedVersion: source.version,
      })
      setSectionStatus(
        t('admin.statusSourceRunModeUpdated', {
          runMode: res.runMode,
          version: res.version,
        })
      )
    } catch (error) {
      const isConflict = error instanceof ApiError && error.status === 409
      const message = error instanceof Error ? error.message : String(error)
      setSectionError({ message, isConflict })
      if (isConflict) {
        await sourcesQuery.refetch()
      }
    } finally {
      setPendingSourceId(null)
    }
  }

  const handleVisibilityChange = async (
    source: AdminStoreSourceDto,
    publicVisibility: 'public' | 'hidden'
  ) => {
    if (anySourceActionPending || source.publicVisibility === publicVisibility) return
    setSectionStatus(null)
    setSectionError(null)
    resetSourceMutations()
    setPendingSourceId(source.id)
    try {
      const res = await visibilityMutation.mutateAsync({
        storeSourceId: source.id,
        publicVisibility,
        expectedVersion: source.version,
      })
      setSectionStatus(
        t('admin.statusSourceVisibilityUpdated', {
          visibility: res.publicVisibility,
          version: res.version,
        })
      )
    } catch (error) {
      const isConflict = error instanceof ApiError && error.status === 409
      const message = error instanceof Error ? error.message : String(error)
      setSectionError({ message, isConflict })
      if (isConflict) {
        await sourcesQuery.refetch()
      }
    } finally {
      setPendingSourceId(null)
    }
  }

  const handleAutoClick = (source: AdminStoreSourceDto) => {
    if (anySourceActionPending || source.runMode === 'scheduled') return
    if (source.certificationState === 'certified') {
      void handleRunModeChange(source, 'scheduled')
      return
    }
    handleOpenCertifyModal(source)
  }

  const handleConfirmCertifyAndSchedule = async () => {
    if (!modalState || !liveModalSource || modalState.isSubmitting || anySourceActionPending) return

    // If a concurrent update or earlier retry already moved the source to scheduled, close cleanly.
    if (liveModalSource.runMode === 'scheduled') {
      const scope = modalState.certifiedScope ?? liveModalSource.latestCertification?.scope ?? null
      setModalState(null)
      setSectionStatus(
        scope
          ? t('admin.statusSourceCertifiedAndScheduled', {
              name: liveModalSource.name,
              scope,
              version: liveModalSource.version,
            })
          : t('admin.statusSourceRunModeUpdated', {
              runMode: 'scheduled',
              version: liveModalSource.version,
            })
      )
      return
    }

    const sourceId = liveModalSource.id
    const trimmedScope = modalState.scopeInput.trim()

    if (!modalAlreadyCertified) {
      if (trimmedScope.length === 0) {
        setModalState((prev) =>
          prev
            ? {
                ...prev,
                error: t('admin.sourceCertifyModalScopeEmptyError'),
                isConflict: false,
              }
            : null
        )
        return
      }
      if (trimmedScope.length > 500) {
        setModalState((prev) =>
          prev
            ? {
                ...prev,
                error: t('admin.sourceCertifyModalScopeTooLongError'),
                isConflict: false,
              }
            : null
        )
        return
      }
    }

    setSectionError(null)
    setSectionStatus(null)
    resetSourceMutations()
    setModalState((prev) =>
      prev ? { ...prev, error: null, isConflict: false, isSubmitting: true } : null
    )
    setPendingSourceId(sourceId)

    let activeScope =
      modalState.certifiedScope ?? liveModalSource.latestCertification?.scope ?? trimmedScope
    let stepSnapshot: AdminStoreSourceDto = liveModalSource
    let didCertifyInThisSubmit = false

    // Step 1: certify (only when not already certified)
    if (!modalAlreadyCertified) {
      try {
        const certRes = await certifyMutation.mutateAsync({
          storeSourceId: sourceId,
          scope: trimmedScope,
          expectedVersion: liveModalSource.version,
        })
        didCertifyInThisSubmit = true
        activeScope = certRes.certification.scope
        stepSnapshot = {
          ...liveModalSource,
          certificationState: certRes.certificationState,
          version: certRes.version,
          latestCertification: certRes.certification,
        }
        setModalState((prev) =>
          prev
            ? {
                ...prev,
                certifiedScope: certRes.certification.scope,
                certifiedVersion: certRes.version,
                sourceSnapshot: stepSnapshot,
              }
            : null
        )
      } catch (error) {
        const isConflict = error instanceof ApiError && error.status === 409
        const rawMessage = error instanceof Error ? error.message : String(error)
        let nextSnapshot = liveModalSource
        if (isConflict) {
          const refreshed = await sourcesQuery.refetch()
          if (!refreshed.isError) {
            nextSnapshot = pickNewerSource(
              liveModalSource,
              refreshed.data?.sources.find((s) => s.id === sourceId)
            )
          }
        }
        setModalState((prev) =>
          prev
            ? {
                ...prev,
                isSubmitting: false,
                isConflict,
                sourceSnapshot: nextSnapshot,
                error: t('admin.sourceCertifyModalCertifyError', { error: rawMessage }),
              }
            : null
        )
        setPendingSourceId(null)
        return
      }
    }

    // Step 2: switch run_mode -> scheduled
    try {
      const modeRes = await runModeMutation.mutateAsync({
        storeSourceId: sourceId,
        runMode: 'scheduled',
        expectedVersion: stepSnapshot.version,
      })
      setModalState(null)
      setSectionStatus(
        didCertifyInThisSubmit || modalState.certifiedScope !== null
          ? t('admin.statusSourceCertifiedAndScheduled', {
              name: liveModalSource.name,
              scope: activeScope,
              version: modeRes.version,
            })
          : t('admin.statusSourceRunModeUpdated', {
              runMode: modeRes.runMode,
              version: modeRes.version,
            })
      )
    } catch (error) {
      const isConflict = error instanceof ApiError && error.status === 409
      const rawMessage = error instanceof Error ? error.message : String(error)
      const refreshed = await sourcesQuery.refetch()
      const refreshedSource = !refreshed.isError
        ? refreshed.data?.sources.find((s) => s.id === sourceId)
        : undefined
      const nextSource = pickNewerSource(stepSnapshot, refreshedSource)

      if (nextSource.runMode === 'scheduled') {
        setModalState(null)
        setSectionStatus(
          didCertifyInThisSubmit || modalState.certifiedScope !== null
            ? t('admin.statusSourceCertifiedAndScheduled', {
                name: nextSource.name,
                scope: nextSource.latestCertification?.scope ?? activeScope,
                version: nextSource.version,
              })
            : t('admin.statusSourceRunModeUpdated', {
                runMode: nextSource.runMode,
                version: nextSource.version,
              })
        )
        return
      }

      const stillCertified = nextSource.certificationState === 'certified'
      const errorMessage = stillCertified
        ? t('admin.sourceCertifyModalPartialFailure', {
            scope: nextSource.latestCertification?.scope ?? activeScope,
            version: nextSource.version,
            error: rawMessage,
          })
        : t('admin.sourceCertifyModalCertifyError', { error: rawMessage })

      setModalState((prev) =>
        prev
          ? {
              ...prev,
              isSubmitting: false,
              isConflict: isConflict || !stillCertified,
              error: errorMessage,
              sourceSnapshot: nextSource,
              certifiedVersion: stillCertified ? nextSource.version : null,
              certifiedScope: stillCertified
                ? (nextSource.latestCertification?.scope ?? prev.certifiedScope ?? activeScope)
                : null,
            }
          : null
      )
    } finally {
      setPendingSourceId(null)
    }
  }

  return (
    <section
      aria-labelledby="store-sources-heading"
      data-testid="store-sources-section"
      className="space-y-4 rounded-2xl border border-line-2 bg-surface p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Store className="h-4 w-4 shrink-0 text-berry-deep" aria-hidden="true" />
            <h3 id="store-sources-heading" className="font-display text-base font-bold text-ink">
              {t('admin.storeSourcesHeading')}
            </h3>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-ink-2">
            {t('admin.storeSourcesDescription')}
          </p>
        </div>
        <button
          type="button"
          disabled={sourcesQuery.isFetching || pendingSourceId !== null}
          onClick={() => void sourcesQuery.refetch()}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>{t('admin.storeSourcesReload')}</span>
        </button>
      </div>

      {sectionError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
        >
          <span>{sectionError.message}</span>
          {sectionError.isConflict ? (
            <button
              type="button"
              onClick={() => {
                void sourcesQuery.refetch()
                onConflictReload?.()
              }}
              className="min-h-[36px] rounded-lg bg-danger px-2.5 text-white"
            >
              {t('admin.storeSourcesReload')}
            </button>
          ) : null}
        </div>
      ) : null}

      {sectionStatus ? (
        <p
          role="status"
          className="rounded-xl bg-emerald-soft px-3 py-2 text-xs font-bold text-emerald-ink"
        >
          {sectionStatus}
        </p>
      ) : null}

      {sourcesQuery.isLoading ? (
        <p className="text-xs font-semibold text-ink-3">{t('admin.storeSourcesLoading')}</p>
      ) : sourcesQuery.isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
        >
          <span>{sourcesQuery.error.message}</span>
          <button
            type="button"
            onClick={() => void sourcesQuery.refetch()}
            className="min-h-[36px] rounded-lg bg-danger px-2.5 text-white"
          >
            {t('admin.storeSourcesReload')}
          </button>
        </div>
      ) : sources.length === 0 ? (
        <p className="text-xs font-semibold text-ink-3">{t('admin.storeSourcesEmpty')}</p>
      ) : (
        <ul className="space-y-3">
          {sources.map((source) => {
            const isActive = activeStoreSourceId !== null && source.id === activeStoreSourceId
            const isBusy = anySourceActionPending
            const runModeBadge = getRunModeLabel(source.runMode, t)
            const certBadge = getCertificationBadge(source.certificationState, t)
            const isPublic = source.publicVisibility === 'public'
            const isScheduled = source.runMode === 'scheduled'
            const isManual = source.runMode === 'manual_only'

            return (
              <li
                key={source.id}
                data-testid={`store-source-card-${source.storeCode}`}
                className={cn(
                  'space-y-3 rounded-2xl border p-4',
                  isActive ? 'border-berry/40 bg-berry-soft/15' : 'border-line bg-surface-2/30'
                )}
              >
                {/* Header: name, region, badges */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-display text-sm font-bold text-ink">{source.name}</h4>
                      {isActive ? (
                        <span className="rounded-full border border-berry/30 bg-berry-soft px-2 py-0.5 text-[11px] font-bold text-berry-deep">
                          {t('admin.storeSourcesActiveBadge')}
                        </span>
                      ) : null}
                    </div>
                    <p className="font-mono text-[11px] text-ink-3">
                      {source.storeCode} · {source.regionName} · v{source.version}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={cn(
                        'rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                        runModeBadge.className
                      )}
                    >
                      {runModeBadge.label}
                    </span>
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                        certBadge.className
                      )}
                    >
                      {certBadge.certified ? (
                        <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <ShieldAlert className="h-3 w-3" aria-hidden="true" />
                      )}
                      {certBadge.label}
                    </span>
                    <span
                      className={cn(
                        'rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                        isPublic
                          ? 'border-line bg-surface text-ink-2'
                          : 'border-danger/25 bg-danger-soft text-danger'
                      )}
                    >
                      {isPublic
                        ? t('admin.sourceVisibilityBadgePublic')
                        : t('admin.sourceVisibilityBadgeHidden')}
                    </span>
                  </div>
                </div>

                {/* Primary control: Manual vs Auto (Scheduled) */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div
                      role="group"
                      aria-label={t('admin.sourceAutomationGroupLabel', { name: source.name })}
                      className="inline-flex flex-wrap gap-2"
                    >
                      <button
                        type="button"
                        aria-pressed={isManual}
                        disabled={isBusy}
                        onClick={() => void handleRunModeChange(source, 'manual_only')}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2 aria-pressed:border-berry aria-pressed:bg-berry/10 aria-pressed:text-berry-deep disabled:opacity-50"
                      >
                        <PauseCircle className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {isScheduled
                            ? t('admin.sourcePauseToManualButton')
                            : t('admin.sourceSetManualButton')}
                        </span>
                      </button>

                      <button
                        type="button"
                        aria-pressed={isScheduled}
                        disabled={isBusy}
                        onClick={() => handleAutoClick(source)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink hover:bg-surface-2 aria-pressed:border-emerald-ink aria-pressed:bg-emerald-soft aria-pressed:text-emerald-ink disabled:opacity-50"
                      >
                        <PlayCircle className="h-4 w-4 text-emerald-ink" aria-hidden="true" />
                        <span>{t('admin.sourceSetAutoButton')}</span>
                      </button>
                    </div>

                    {!certBadge.certified ? (
                      <p className="text-[11px] font-medium text-warn-ink">
                        {t('admin.sourceAutoNeedsCertHint')}
                      </p>
                    ) : null}
                  </div>

                  <p className="max-w-full truncate font-mono text-[11px] text-ink-3">
                    {source.latestCertification
                      ? t('admin.certificationLatest', {
                          scope: source.latestCertification.scope,
                        })
                      : t('admin.certificationNone')}
                  </p>
                </div>

                {/* Clearly separated secondary & destructive controls */}
                <div className="space-y-2.5 border-t border-line pt-3">
                  <p className="text-[11px] font-extrabold uppercase tracking-wide text-ink-3">
                    {t('admin.sourceAdvancedControlsHeading')}
                  </p>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {/* Public visibility */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg px-3 py-2.5">
                      <p className="min-w-0 flex-1 text-[11px] leading-snug text-ink-2">
                        {isPublic
                          ? t('admin.sourceVisibilityHideHelp')
                          : t('admin.sourceVisibilityShowHelp')}
                      </p>
                      {isPublic ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleVisibilityChange(source, 'hidden')}
                          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-danger/30 bg-danger-soft px-3 text-xs font-bold text-danger hover:bg-danger-soft/80 disabled:opacity-50"
                        >
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                          <span>{t('admin.sourceHidePublicButton')}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleVisibilityChange(source, 'public')}
                          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
                        >
                          <Eye className="h-4 w-4" aria-hidden="true" />
                          <span>{t('admin.sourceShowPublicButton')}</span>
                        </button>
                      )}
                    </div>

                    {/* Suspend / Disable */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg px-3 py-2.5">
                      <p className="min-w-0 flex-1 text-[11px] leading-snug text-ink-2">
                        {t('admin.sourceStopControlsHelp')}
                      </p>
                      <div className="flex shrink-0 flex-wrap gap-2">
                        <button
                          type="button"
                          aria-pressed={source.runMode === 'suspended'}
                          disabled={isBusy}
                          onClick={() => void handleRunModeChange(source, 'suspended')}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-warn-ink/30 bg-warn-soft px-3 text-xs font-bold text-warn-ink aria-pressed:ring-2 aria-pressed:ring-warn-ink/40 disabled:opacity-50"
                        >
                          <span>{t('admin.sourceSuspendButton')}</span>
                        </button>
                        <button
                          type="button"
                          aria-pressed={source.runMode === 'disabled'}
                          disabled={isBusy}
                          onClick={() => void handleRunModeChange(source, 'disabled')}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-danger/30 bg-danger-soft px-3 text-xs font-bold text-danger aria-pressed:ring-2 aria-pressed:ring-danger/40 disabled:opacity-50"
                        >
                          <span>{t('admin.sourceDisableButton')}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <ModalDialog
        open={modalState !== null && liveModalSource !== null}
        onClose={handleCloseCertifyModal}
        closeDisabled={modalState?.isSubmitting ?? false}
        title={t('admin.sourceCertifyModalTitle')}
        description={
          liveModalSource
            ? t('admin.sourceCertifyModalDescription', {
                name: liveModalSource.name,
                storeCode: liveModalSource.storeCode,
              })
            : undefined
        }
      >
        {modalState && liveModalSource ? (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              void handleConfirmCertifyAndSchedule()
            }}
          >
            {modalState.error ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft p-3 text-xs font-bold text-danger"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div className="space-y-1">
                  <p>{modalState.error}</p>
                  {modalState.isConflict ? (
                    <p className="font-semibold text-danger/90">
                      {t('admin.sourceCertifyModalConflictHint')}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="space-y-2 rounded-xl border border-line bg-surface-2/60 p-3 text-xs leading-relaxed text-ink-2">
              <p>{t('admin.sourceCertifyModalHubsNote')}</p>
              <p>{t('admin.sourceCertifyModalScheduleNote')}</p>
              <p className="text-ink-3">{t('admin.sourceCertifyModalAuditNote')}</p>
            </div>

            {modalAlreadyCertified ? (
              <p className="rounded-xl border border-emerald-ink/25 bg-emerald-soft p-3 text-xs font-bold text-emerald-ink">
                {t('admin.sourceCertifyModalAlreadyCertifiedNote', {
                  scope:
                    modalState.certifiedScope ??
                    liveModalSource.latestCertification?.scope ??
                    modalState.scopeInput.trim(),
                })}
              </p>
            ) : null}

            <label className="block space-y-1.5 text-xs">
              <span className="font-bold text-ink">{t('admin.sourceCertifyModalScopeLabel')}</span>
              <input
                type="text"
                value={modalState.scopeInput}
                disabled={modalState.isSubmitting || modalAlreadyCertified}
                onChange={(event) =>
                  setModalState((prev) =>
                    prev
                      ? {
                          ...prev,
                          scopeInput: event.target.value,
                          error: null,
                          isConflict: false,
                        }
                      : null
                  )
                }
                maxLength={500}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 font-mono text-xs text-ink disabled:opacity-60"
              />
            </label>

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={modalState.isSubmitting}
                onClick={handleCloseCertifyModal}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-line-control bg-surface px-4 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
              >
                {t('admin.sourceCertifyModalCancel')}
              </button>
              <button
                type="submit"
                disabled={modalState.isSubmitting}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-dark px-4 text-xs font-bold text-ink-on-dark hover:bg-dark-2 disabled:opacity-50"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>
                  {modalState.isSubmitting
                    ? t('admin.sourceCertifyModalSubmitting')
                    : modalAlreadyCertified
                      ? t('admin.sourceCertifyModalRetryAuto')
                      : t('admin.sourceCertifyModalConfirm')}
                </span>
              </button>
            </div>
          </form>
        ) : null}
      </ModalDialog>
    </section>
  )
}
