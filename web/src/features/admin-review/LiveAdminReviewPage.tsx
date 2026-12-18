import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  ListChecks,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import {
  adminCompactQueueQueryOptions,
  adminQueuesQueryOptions,
  adminTaskDetailQueryOptions,
  useCategoryDecisionMutation,
  useExtractionDecisionMutation,
  useIdentityDecisionMutation,
  useLogReviewTimeMutation,
  useReopenTaskMutation,
  type AdminQueueState,
  type AdminQueueTaskSummaryDto,
  type AdminReviewQueue,
  type AdminTaskDetailDto,
} from '../../lib/admin-queries'
import { ApiError } from '../../lib/api-client'
import { cn } from '../../lib/cn'
import { AdminRoleGate } from '../admin-concept/AdminRoleGate'
import { SignInEntryCard } from '../auth/SignInEntryCard'
import { CategoryDecisionPanel } from './CategoryDecisionPanel'
import { CompactBulkApproveTable } from './CompactBulkApproveTable'
import { ExtractionDecisionPanel } from './ExtractionDecisionPanel'
import { IdentityDecisionPanel } from './IdentityDecisionPanel'
import { LiveBrochurePane } from './LiveBrochurePane'
import { PublicationAndOpsPanel } from './PublicationAndOpsPanel'

const QUEUE_TABS: ReadonlyArray<{ id: AdminReviewQueue; labelKey: string }> = [
  { id: 'coverage', labelKey: 'admin.tabCoverage' },
  { id: 'extraction', labelKey: 'admin.tabExtraction' },
  { id: 'identity', labelKey: 'admin.tabIdentity' },
  { id: 'category', labelKey: 'admin.tabCategory' },
  { id: 'publication', labelKey: 'admin.tabPublication' },
]

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function readInitialRevisionId(): string {
  if (typeof window === 'undefined') return ''
  const raw = new URLSearchParams(window.location.search).get('revisionId') ?? ''
  return UUID_RE.test(raw) ? raw : ''
}

type NeedsAttentionReasonCode =
  | 'extraction_open_or_warnings'
  | 'needs_sku_split'
  | 'not_canonicalized'
  | 'identity_ambiguous'
  | 'category_low_confidence'
  | 'photo_missing_or_unverified'

function deriveNeedsAttentionReasons(
  summary: AdminQueueTaskSummaryDto | null,
  detail: AdminTaskDetailDto | null
): NeedsAttentionReasonCode[] {
  const reasons = new Set<NeedsAttentionReasonCode>()
  const queue = detail?.task.queue ?? summary?.queue
  const idDisposition =
    detail?.extractionItem?.identityDisposition ?? summary?.summary.identityDisposition ?? null

  if (
    queue === 'extraction' ||
    (summary?.summary.warnings.length ?? 0) > 0 ||
    Boolean(summary?.summary.reasonCode) ||
    (summary?.summary.disposition !== null &&
      summary?.summary.disposition !== undefined &&
      summary.summary.disposition !== 'accepted') ||
    Boolean(detail?.sourceTile?.reasonCode) ||
    (detail?.extractionItem?.validatorWarnings.length ?? 0) > 0
  ) {
    reasons.add('extraction_open_or_warnings')
  }

  if (
    idDisposition === 'multi_variant_quarantine' ||
    Boolean(detail?.canonicalization?.isMultiSizeBundle) ||
    (detail?.canonicalization?.suggestedSplitSkus.length ?? 0) >= 2
  ) {
    reasons.add('needs_sku_split')
  } else if (
    queue === 'identity' &&
    detail !== null &&
    detail.splitLineItem === null &&
    detail.extractionItem !== null &&
    !detail.canonicalization
  ) {
    reasons.add('not_canonicalized')
  }

  if (queue === 'identity' && idDisposition === 'ambiguous_requires_review') {
    reasons.add('identity_ambiguous')
  }

  if (
    queue === 'category' ||
    (summary?.summary.suggestedCategoryConfidence !== null &&
      summary?.summary.suggestedCategoryConfidence !== undefined &&
      summary.summary.suggestedCategoryConfidence < 0.8) ||
    Boolean(detail?.categorySuggestion?.lowConfidence)
  ) {
    reasons.add('category_low_confidence')
  }

  if (
    queue === 'identity' &&
    detail !== null &&
    detail.product === null &&
    !detail.imageCandidates.some(
      (img) =>
        img.status === 'pending' &&
        (img.brandMatchStatus === 'matched' || img.brandMatchStatus === 'unbranded_illustrative')
    )
  ) {
    reasons.add('photo_missing_or_unverified')
  }

  return Array.from(reasons)
}

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

function AdminReviewWorkbenchLive() {
  const { t } = useTranslation()
  const tabRefs = useRef<Partial<Record<AdminReviewQueue, HTMLButtonElement | null>>>({})
  const viewTabRefs = useRef<Partial<Record<'compact' | 'workbench', HTMLButtonElement | null>>>({})
  const taskChipRefs = useRef<Array<HTMLButtonElement | null>>([])

  const [activeQueue, setActiveQueue] = useState<AdminReviewQueue>('extraction')
  const [queueState, setQueueState] = useState<AdminQueueState>('open')
  const [selectedRevisionId, setSelectedRevisionId] = useState<string>(readInitialRevisionId)
  const [taskFilter, setTaskFilter] = useState('')
  const [selectedTaskByQueue, setSelectedTaskByQueue] = useState<
    Partial<Record<AdminReviewQueue, string>>
  >({})
  const [showRawJson, setShowRawJson] = useState(false)
  const [clearBbox, setClearBbox] = useState(false)

  // Top-level revision review mode ('compact' = Siap Disetujui, 'workbench' = Perlu Perhatian)
  const [reviewViewMode, setReviewViewMode] = useState<'compact' | 'workbench'>('workbench')
  const [mirroredViewRevisionId, setMirroredViewRevisionId] = useState(selectedRevisionId)
  const [hasInitializedViewForRevision, setHasInitializedViewForRevision] = useState(false)

  if (selectedRevisionId !== mirroredViewRevisionId) {
    setMirroredViewRevisionId(selectedRevisionId)
    setHasInitializedViewForRevision(false)
    setReviewViewMode('workbench')
  }

  // Review timer state (POST /api/admin/review/time)
  const [timerRunning, setTimerRunning] = useState(false)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [timerNotice, setTimerNotice] = useState<string | null>(null)

  useEffect(() => {
    if (!timerRunning) return undefined
    const id = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1)
    }, 1000)
    return () => window.clearInterval(id)
  }, [timerRunning])

  const queuesQuery = useQuery(
    adminQueuesQueryOptions({
      queue: activeQueue,
      state: queueState,
      revisionId: selectedRevisionId || undefined,
      limit: 200,
    })
  )

  const compactQueueQuery = useQuery({
    ...adminCompactQueueQueryOptions(selectedRevisionId, { limit: 100 }),
    enabled: Boolean(selectedRevisionId),
  })

  if (selectedRevisionId && !hasInitializedViewForRevision) {
    if (compactQueueQuery.isSuccess && compactQueueQuery.data.revisionId === selectedRevisionId) {
      setHasInitializedViewForRevision(true)
      setReviewViewMode(compactQueueQuery.data.cleanReady.length > 0 ? 'compact' : 'workbench')
    } else if (compactQueueQuery.isError) {
      setHasInitializedViewForRevision(true)
      setReviewViewMode('workbench')
    }
  }

  const tasks = queuesQuery.data?.tasks ?? []
  const counts = queuesQuery.data?.counts
  const revisions = queuesQuery.data?.revisions ?? []
  const selectedRevision = revisions.find((r) => r.id === selectedRevisionId) ?? null
  const normalizedFilter = taskFilter.trim().toLowerCase()
  const filteredTasks = normalizedFilter
    ? tasks.filter((entry) => {
        const haystack = [
          entry.summary.title,
          entry.summary.storeName ?? '',
          entry.summary.pageNo !== null ? `p${entry.summary.pageNo} ${entry.summary.pageNo}` : '',
          entry.summary.tileNo !== null ? `t${entry.summary.tileNo} ${entry.summary.tileNo}` : '',
        ]
          .join(' ')
          .toLowerCase()
        return haystack.includes(normalizedFilter)
      })
    : tasks

  const visibleTasks = filteredTasks
  const selectedId = selectedTaskByQueue[activeQueue]
  const activeSummary =
    (normalizedFilter
      ? (visibleTasks.find((entry) => entry.id === selectedId) ?? visibleTasks[0])
      : undefined) ??
    tasks.find((entry) => entry.id === selectedId) ??
    tasks[0] ??
    null
  const currentIndex = activeSummary
    ? tasks.findIndex((entry) => entry.id === activeSummary.id)
    : -1
  const visibleIndex = activeSummary
    ? visibleTasks.findIndex((entry) => entry.id === activeSummary.id)
    : -1

  const detailQuery = useQuery({
    ...adminTaskDetailQueryOptions(activeSummary?.id ?? ''),
    enabled: Boolean(activeSummary?.id),
  })

  const activeTaskId = detailQuery.data?.task.id ?? activeSummary?.id ?? ''
  const activeRevisionId =
    detailQuery.data?.campaignContext?.campaignRevisionId ??
    activeSummary?.summary.campaignRevisionId ??
    null

  const [mirroredTaskKey, setMirroredTaskKey] = useState(activeTaskId)
  if (activeTaskId !== mirroredTaskKey) {
    setMirroredTaskKey(activeTaskId)
    setClearBbox(false)
    setShowRawJson(false)
  }

  const extractionMutation = useExtractionDecisionMutation(activeTaskId, activeRevisionId)
  const identityMutation = useIdentityDecisionMutation(activeTaskId, activeRevisionId)
  const categoryMutation = useCategoryDecisionMutation(activeTaskId, activeRevisionId)
  const reopenMutation = useReopenTaskMutation(activeTaskId, activeRevisionId)
  const reviewTimeMutation = useLogReviewTimeMutation()

  const activeMutationError =
    extractionMutation.error ??
    identityMutation.error ??
    categoryMutation.error ??
    reopenMutation.error

  const resetTaskMutations = () => {
    extractionMutation.reset()
    identityMutation.reset()
    categoryMutation.reset()
    reopenMutation.reset()
  }

  const handleInspectCompactTask = (taskId: string) => {
    resetTaskMutations()
    setReviewViewMode('workbench')
    setActiveQueue('identity')
    setQueueState('open')
    setTaskFilter('')
    setSelectedTaskByQueue((prev) => ({ ...prev, identity: taskId }))
  }

  const handleViewSwitcherKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    currentMode: 'compact' | 'workbench'
  ) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') {
      return
    }
    event.preventDefault()
    const nextMode = currentMode === 'compact' ? 'workbench' : 'compact'
    setReviewViewMode(nextMode)
    viewTabRefs.current[nextMode]?.focus()
  }

  const selectTask = (taskId: string) => {
    resetTaskMutations()
    setSelectedTaskByQueue((prev) => ({ ...prev, [activeQueue]: taskId }))
  }

  const handleSelectPrev = () => {
    if (visibleIndex > 0) {
      selectTask(visibleTasks[visibleIndex - 1].id)
    }
  }

  const handleSelectNext = () => {
    if (visibleIndex >= 0 && visibleIndex < visibleTasks.length - 1) {
      selectTask(visibleTasks[visibleIndex + 1].id)
    }
  }

  const handleTaskChipKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') {
      return
    }
    event.preventDefault()
    const delta = event.key === 'ArrowRight' ? 1 : -1
    const nextIndex = (index + delta + visibleTasks.length) % visibleTasks.length
    const nextTask = visibleTasks[nextIndex]
    if (!nextTask) return
    selectTask(nextTask.id)
    taskChipRefs.current[nextIndex]?.focus()
  }

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') {
      return
    }
    event.preventDefault()
    const delta = event.key === 'ArrowRight' ? 1 : -1
    const nextIndex = (currentIndex + delta + QUEUE_TABS.length) % QUEUE_TABS.length
    const nextTabId = QUEUE_TABS[nextIndex].id
    resetTaskMutations()
    setActiveQueue(nextTabId)
    setTaskFilter('')
    tabRefs.current[nextTabId]?.focus()
  }

  const handleLogReviewTime = async () => {
    if (!activeRevisionId) return
    const duration = Math.max(1, elapsedSeconds)
    setTimerNotice(null)
    try {
      await reviewTimeMutation.mutateAsync({
        revisionId: activeRevisionId,
        queue: activeQueue,
        durationSeconds: duration,
      })
      setTimerNotice(`${duration}s (${activeQueue})`)
      setElapsedSeconds(0)
      setTimerRunning(false)
    } catch {
      // Error surfaced on reviewTimeMutation.error
    }
  }

  const handleReopenExtractionTask = async (taskId: string, version: number) => {
    try {
      await reopenMutation.mutateAsync({ expectedVersion: version })
      setSelectedTaskByQueue((prev) => ({ ...prev, extraction: taskId }))
      setQueueState('open')
    } catch {
      // Error surfaced on reopenMutation.error
    }
  }

  // Handle 401 / 403 explicitly if /api/admin/* rejects session or role
  if (queuesQuery.isError && queuesQuery.error instanceof ApiError) {
    if (queuesQuery.error.status === 401) {
      return <SignInEntryCard returnTo="/admin/review" />
    }
    if (queuesQuery.error.status === 403) {
      return (
        <section
          role="alert"
          className="rounded-2xl border border-danger/30 bg-danger-soft p-6 text-ink"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-danger" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-xs font-extrabold uppercase tracking-wide text-danger">403</p>
              <h1 className="font-display text-xl font-bold text-danger">
                {t('admin.accessDeniedTitle')}
              </h1>
              <p className="text-sm text-ink">{t('admin.accessDeniedBody')}</p>
            </div>
          </div>
        </section>
      )
    }
  }

  const detail = detailQuery.data ?? null
  const latestDecision =
    detail && detail.decisions.length > 0 ? detail.decisions[detail.decisions.length - 1] : null
  const needsAttentionReasons = deriveNeedsAttentionReasons(activeSummary, detail)
  const cleanReadyCount = compactQueueQuery.data?.cleanReady.length ?? 0
  const needsAttentionCount = compactQueueQuery.data?.needsAttentionCount ?? counts?.totalOpen ?? 0
  const isCompactMode = Boolean(selectedRevisionId) && reviewViewMode === 'compact'
  const isResolvingInitialView =
    Boolean(selectedRevisionId) && !hasInitializedViewForRevision && compactQueueQuery.isPending

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-bold text-ink sm:text-3xl">
            {t('admin.title')}
          </h1>
          <p className="text-sm text-ink-2">{t('admin.liveSubtitle')}</p>
        </div>

        {/* Review Timer + Queue State Controls */}
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-line-2 bg-surface p-2.5">
          <div className="flex items-center gap-2 px-2 text-xs">
            <Clock className="h-4 w-4 text-berry-deep" aria-hidden="true" />
            <span className="font-bold text-ink-2">{t('admin.reviewTimerLabel')}:</span>
            <span
              data-testid="live-admin-timer-value"
              className="tabular-nums font-mono font-extrabold text-ink"
            >
              {formatElapsed(elapsedSeconds)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setTimerRunning((r) => !r)}
            className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2"
          >
            {timerRunning ? t('admin.timerPause') : t('admin.timerStart')}
          </button>

          <button
            type="button"
            disabled={!activeRevisionId || reviewTimeMutation.isPending}
            onClick={() => void handleLogReviewTime()}
            className="min-h-[44px] rounded-xl bg-dark px-3 text-xs font-bold text-ink-on-dark hover:bg-dark-2 disabled:opacity-50"
          >
            {t('admin.timerLogButton')}
          </button>

          {timerNotice ? (
            <span className="rounded-lg bg-emerald-soft px-2 py-1 text-xs font-bold text-emerald-ink">
              {timerNotice}
            </span>
          ) : null}
        </div>
      </header>

      {/* Revision Filter + Top-Level Compact / Workbench Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-2 bg-surface p-3">
        {selectedRevisionId ? (
          <div
            role="tablist"
            aria-label={t('admin.revisionReviewModeAriaLabel')}
            data-testid="revision-review-switcher"
            className="flex flex-wrap gap-2"
          >
            <button
              ref={(el) => {
                viewTabRefs.current.compact = el
              }}
              id="revision-view-tab-compact"
              type="button"
              role="tab"
              data-testid="revision-tab-compact"
              aria-selected={isCompactMode}
              aria-controls="revision-view-panel-compact"
              tabIndex={isCompactMode ? 0 : -1}
              onClick={() => setReviewViewMode('compact')}
              onKeyDown={(event) => handleViewSwitcherKeyDown(event, 'compact')}
              className={cn(
                'inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-sm font-bold transition-colors',
                isCompactMode
                  ? 'border-berry bg-berry text-white'
                  : 'border-line-control bg-surface text-ink hover:bg-surface-2'
              )}
            >
              <CheckSquare className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('admin.viewTabCleanReady')}</span>
              <span
                data-testid="compact-ready-count"
                className={cn(
                  'tabular-nums rounded-full px-2 py-0.5 text-xs font-extrabold',
                  isCompactMode ? 'bg-white/20 text-white' : 'bg-surface-2 text-ink-2'
                )}
              >
                {cleanReadyCount}
              </span>
            </button>

            <button
              ref={(el) => {
                viewTabRefs.current.workbench = el
              }}
              id="revision-view-tab-workbench"
              type="button"
              role="tab"
              data-testid="revision-tab-workbench"
              aria-selected={!isCompactMode}
              aria-controls="revision-view-panel-workbench"
              tabIndex={!isCompactMode ? 0 : -1}
              onClick={() => setReviewViewMode('workbench')}
              onKeyDown={(event) => handleViewSwitcherKeyDown(event, 'workbench')}
              className={cn(
                'inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-sm font-bold transition-colors',
                !isCompactMode
                  ? 'border-berry bg-berry text-white'
                  : 'border-line-control bg-surface text-ink hover:bg-surface-2'
              )}
            >
              <ListChecks className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('admin.viewTabNeedsAttention')}</span>
              <span
                data-testid="needs-attention-count"
                className={cn(
                  'tabular-nums rounded-full px-2 py-0.5 text-xs font-extrabold',
                  !isCompactMode ? 'bg-white/20 text-white' : 'bg-surface-2 text-ink-2'
                )}
              >
                {needsAttentionCount}
              </span>
            </button>
          </div>
        ) : (
          <p className="text-xs font-bold text-ink-2">{t('admin.selectRevisionCompactHint')}</p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs">
            <span className="font-bold text-ink-2">{t('admin.revisionFilterLabel')}</span>
            <select
              data-testid="admin-revision-filter"
              value={selectedRevisionId}
              onChange={(e) => {
                const nextRevisionId = e.target.value
                resetTaskMutations()
                setSelectedRevisionId(nextRevisionId)
                setTaskFilter('')
                setSelectedTaskByQueue({})
                if (typeof window !== 'undefined') {
                  const url = new URL(window.location.href)
                  if (nextRevisionId) {
                    url.searchParams.set('revisionId', nextRevisionId)
                  } else {
                    url.searchParams.delete('revisionId')
                  }
                  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
                }
              }}
              className="min-h-[44px] max-w-[280px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink"
            >
              <option value="">{t('admin.allRevisionsOption')}</option>
              {revisions.map((rev) => {
                const storePrefix = rev.storeName ? `${rev.storeName} · ` : ''
                return (
                  <option key={rev.id} value={rev.id}>
                    {`${rev.title} (${storePrefix}${rev.pageCount}p · ${rev.openTaskCount})`}
                  </option>
                )
              })}
            </select>
          </label>

          {!isCompactMode ? (
            <label className="flex items-center gap-1.5 text-xs">
              <span className="font-bold text-ink-2">{t('admin.queueStateLabel')}</span>
              <select
                value={queueState}
                onChange={(e) => {
                  resetTaskMutations()
                  setQueueState(e.target.value as AdminQueueState)
                  setTaskFilter('')
                }}
                className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink"
              >
                <option value="open">{t('admin.stateOpen')}</option>
                <option value="decided">{t('admin.stateDecided')}</option>
                <option value="all">{t('admin.stateAll')}</option>
              </select>
            </label>
          ) : null}

          <button
            type="button"
            onClick={() => {
              resetTaskMutations()
              void queuesQuery.refetch()
              if (activeSummary?.id) {
                void detailQuery.refetch()
              }
              if (selectedRevisionId) {
                void compactQueueQuery.refetch()
              }
            }}
            aria-label={t('admin.refreshQueue')}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {isResolvingInitialView ? (
        <StatePanel state="loading" skeletonCount={3} />
      ) : isCompactMode ? (
        <div
          id="revision-view-panel-compact"
          role="tabpanel"
          aria-labelledby="revision-view-tab-compact"
          className="space-y-5"
        >
          {compactQueueQuery.isPending ? (
            <StatePanel state="loading" skeletonCount={3} />
          ) : compactQueueQuery.isError ? (
            <StatePanel
              state={classifyApiError(compactQueueQuery.error)}
              onRetry={() => void compactQueueQuery.refetch()}
            />
          ) : (
            <CompactBulkApproveTable
              revisionId={selectedRevisionId}
              rows={compactQueueQuery.data.cleanReady}
              needsAttentionCount={compactQueueQuery.data.needsAttentionCount}
              onInspectTask={handleInspectCompactTask}
              onSwitchToNeedsAttention={() => setReviewViewMode('workbench')}
            />
          )}
        </div>
      ) : (
        <div
          id={selectedRevisionId ? 'revision-view-panel-workbench' : undefined}
          role={selectedRevisionId ? 'tabpanel' : undefined}
          aria-labelledby={selectedRevisionId ? 'revision-view-tab-workbench' : undefined}
          className="space-y-5"
        >
          {/* 5 Separate Queue Tabs with Live Open Counts */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
            <div role="tablist" aria-label={t('admin.title')} className="flex flex-wrap gap-2">
              {QUEUE_TABS.map((tab, index) => {
                const selected = activeQueue === tab.id
                const count = counts ? counts[tab.id] : 0
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      tabRefs.current[tab.id] = el
                    }}
                    id={`live-admin-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls={`live-admin-panel-${tab.id}`}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => {
                      resetTaskMutations()
                      setActiveQueue(tab.id)
                      setTaskFilter('')
                    }}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                    className={cn(
                      'inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 text-sm font-bold transition-colors',
                      selected
                        ? 'border-berry bg-berry text-white'
                        : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                    )}
                  >
                    <span>{t(tab.labelKey)}</span>
                    <span
                      data-testid={`queue-count-${tab.id}`}
                      className={cn(
                        'tabular-nums rounded-full px-2 py-0.5 text-xs font-extrabold',
                        selected ? 'bg-white/20 text-white' : 'bg-surface-2 text-ink-2'
                      )}
                    >
                      {count}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Main Queue Panel */}
          <div
            id={`live-admin-panel-${activeQueue}`}
            role="tabpanel"
            aria-labelledby={`live-admin-tab-${activeQueue}`}
            className="space-y-5"
          >
            {queuesQuery.isPending ? (
              <StatePanel state="loading" skeletonCount={3} />
            ) : queuesQuery.isError ? (
              <StatePanel
                state={classifyApiError(queuesQuery.error)}
                onRetry={() => void queuesQuery.refetch()}
              />
            ) : tasks.length === 0 ? (
              <div className="rounded-2xl border border-line-2 bg-surface p-6 text-center text-sm font-semibold text-ink-2">
                {t('admin.queueEmpty')}
              </div>
            ) : (
              <div className="space-y-4">
                {/* Desktop-friendly Queue Task Bar */}
                <div className="space-y-3 rounded-2xl border border-line-2 bg-surface p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        data-testid="queue-task-counter"
                        className="tabular-nums inline-flex min-h-[44px] items-center rounded-xl bg-surface-2 px-3 text-xs font-extrabold text-ink"
                      >
                        {currentIndex >= 0
                          ? `${currentIndex + 1} / ${tasks.length}`
                          : `0 / ${tasks.length}`}
                      </span>

                      <button
                        type="button"
                        onClick={handleSelectPrev}
                        disabled={visibleIndex <= 0}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
                      >
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                        <span>{t('common.previous')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleSelectNext}
                        disabled={visibleIndex < 0 || visibleIndex >= visibleTasks.length - 1}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2 disabled:opacity-45"
                      >
                        <span>{t('common.next')}</span>
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </button>

                      {normalizedFilter ? (
                        <span
                          data-testid="queue-task-filtered-count"
                          className="tabular-nums text-xs font-bold text-ink-2"
                        >
                          {t('common.showingCount', {
                            shown: filteredTasks.length,
                            total: tasks.length,
                          })}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-xs">
                      <label className="relative flex-1">
                        <span className="sr-only">{t('admin.filterTasksLabel')}</span>
                        <Search
                          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3"
                          aria-hidden="true"
                        />
                        <input
                          type="text"
                          value={taskFilter}
                          onChange={(e) => setTaskFilter(e.target.value)}
                          placeholder={t('admin.filterTasksPlaceholder')}
                          className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface pl-9 pr-3 text-xs font-semibold text-ink placeholder:text-ink-3"
                        />
                      </label>
                      {taskFilter ? (
                        <button
                          type="button"
                          onClick={() => setTaskFilter('')}
                          aria-label={t('admin.clearTaskFilter')}
                          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-line-control bg-surface text-ink hover:bg-surface-2"
                        >
                          <X className="h-4 w-4" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {visibleTasks.length === 0 ? (
                    <p className="rounded-xl bg-surface-2/70 px-3 py-2 text-xs font-semibold text-ink-2">
                      {t('admin.noMatchingTasks')}
                    </p>
                  ) : (
                    <div
                      role="group"
                      aria-label={t('admin.taskChipListLabel')}
                      className="flex max-h-36 flex-wrap gap-2 overflow-y-auto pr-1"
                    >
                      {visibleTasks.map((entry, idx) => {
                        const selected = entry.id === activeSummary?.id
                        return (
                          <button
                            key={entry.id}
                            ref={(el) => {
                              taskChipRefs.current[idx] = el
                            }}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => selectTask(entry.id)}
                            onKeyDown={(event) => handleTaskChipKeyDown(event, idx)}
                            className={cn(
                              'inline-flex min-h-[44px] flex-col items-start justify-center rounded-xl border px-3 py-1.5 text-left text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry',
                              selected
                                ? 'border-berry bg-berry-soft text-berry-deep'
                                : 'border-line-control bg-surface text-ink hover:bg-surface-2'
                            )}
                          >
                            <span className="font-bold">{entry.summary.title}</span>
                            <span className="text-[11px] font-semibold text-ink-3">
                              {entry.summary.storeName ?? ''}
                              {entry.summary.pageNo ? ` · P${entry.summary.pageNo}` : ''}
                              {entry.summary.tileNo ? ` T${entry.summary.tileNo}` : ''} · v
                              {entry.version}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                {detailQuery.isPending ? (
                  <StatePanel state="loading" skeletonCount={2} />
                ) : detailQuery.isError ? (
                  <StatePanel
                    state={classifyApiError(detailQuery.error)}
                    onRetry={() => void detailQuery.refetch()}
                  />
                ) : detail ? (
                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    <div className="lg:sticky lg:top-4 lg:col-span-5 lg:self-start">
                      <LiveBrochurePane detail={detail} hideBboxPreview={clearBbox} />
                    </div>

                    <section className="flex flex-col gap-4 rounded-2xl border border-line-2 bg-surface p-4 sm:p-5 lg:col-span-7">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h2 className="font-display text-lg font-bold text-ink">
                            {activeSummary?.summary.title ?? detail.task.id}
                          </h2>
                          <p className="text-xs font-semibold text-ink-3">
                            {detail.task.subjectType} · v{detail.task.version} · {detail.task.state}
                          </p>
                        </div>

                        {detail.extractionItem?.identityDisposition ? (
                          <span className="rounded-lg bg-surface-2 px-2.5 py-1 text-xs font-bold text-ink-2">
                            {detail.extractionItem.identityDisposition}
                          </span>
                        ) : null}
                      </div>

                      {/* Needs Attention Explicit Reason Chips */}
                      {detail.task.state === 'open' && needsAttentionReasons.length > 0 ? (
                        <div
                          data-testid="needs-attention-reasons"
                          className="flex flex-wrap items-center gap-1.5 rounded-xl border border-warn-ink/25 bg-warn-soft/50 px-3 py-2 text-xs"
                        >
                          <span className="font-extrabold text-warn-ink">
                            {t('admin.needsAttentionLabel')}:
                          </span>
                          {needsAttentionReasons.map((code) => (
                            <span
                              key={code}
                              data-testid={`needs-attention-chip-${code}`}
                              className="rounded-md bg-surface px-2 py-0.5 font-bold text-warn-ink"
                            >
                              {t(`admin.needsAttentionReason.${code}`)}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      {/* 409 Optimistic Concurrency Conflict Banner */}
                      {activeMutationError?.status === 409 &&
                      activeMutationError.code === 'version_conflict' ? (
                        <div
                          role="alert"
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
                        >
                          <span>{t('admin.versionConflictBanner')}</span>
                          <button
                            type="button"
                            onClick={() => {
                              resetTaskMutations()
                              void detailQuery.refetch()
                            }}
                            className="min-h-[36px] rounded-lg bg-danger px-2.5 text-white"
                          >
                            {t('admin.reloadTask')}
                          </button>
                        </div>
                      ) : activeMutationError ? (
                        <p
                          role="alert"
                          data-testid="admin-mutation-error"
                          className="rounded-xl bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
                        >
                          {activeMutationError.message}
                        </p>
                      ) : null}

                      {/* Deterministic Validator Badges */}
                      {detail.extractionItem &&
                      (detail.extractionItem.validatorWarnings.length > 0 ||
                        detail.sourceTile?.reasonCode) ? (
                        <div className="space-y-1.5 rounded-xl border border-warn-ink/25 bg-warn-soft p-3">
                          <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-warn-ink">
                            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>{t('admin.validatorWarnings')}</span>
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {detail.sourceTile?.reasonCode ? (
                              <code className="rounded-md bg-surface px-2 py-0.5 font-mono text-xs font-bold text-danger">
                                {detail.sourceTile.reasonCode}
                              </code>
                            ) : null}
                            {detail.extractionItem.validatorWarnings.map((warn) => (
                              <code
                                key={warn}
                                className="rounded-md bg-surface px-2 py-0.5 font-mono text-xs font-bold text-warn-ink"
                              >
                                {warn}
                              </code>
                            ))}
                          </div>
                        </div>
                      ) : null}

                      {/* On-demand Raw AI JSON vs Normalized Diff */}
                      {detail.extractionItem || detail.rawExtraction ? (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-3">
                              {t('admin.rawVsNormalized')}
                            </h3>
                            {detail.rawExtraction ? (
                              <button
                                type="button"
                                onClick={() => setShowRawJson((v) => !v)}
                                className="min-h-[36px] rounded-lg border border-line-control bg-surface px-2.5 text-xs font-bold text-ink hover:bg-surface-2"
                              >
                                {showRawJson ? t('admin.rawJsonHide') : t('admin.rawJsonToggle')}
                              </button>
                            ) : null}
                          </div>

                          <div
                            className={cn(
                              'grid grid-cols-1 gap-3',
                              showRawJson && 'sm:grid-cols-2'
                            )}
                          >
                            {showRawJson && detail.rawExtraction ? (
                              <pre
                                tabIndex={0}
                                data-testid="live-admin-raw-json"
                                className="max-h-72 overflow-auto rounded-xl border border-line bg-dark p-3 text-xs text-ink-on-dark"
                              >
                                {detail.rawExtraction.rawOcrJson !== null
                                  ? JSON.stringify(detail.rawExtraction.rawOcrJson, null, 2)
                                  : (detail.rawExtraction.rawOcrText ?? '—')}
                              </pre>
                            ) : null}

                            {detail.extractionItem ? (
                              <dl className="space-y-1.5 rounded-xl border border-line bg-surface-2/70 p-3 text-xs">
                                <div className="flex justify-between gap-2">
                                  <dt className="font-bold text-ink-2">rawName</dt>
                                  <dd className="font-mono font-semibold text-ink">
                                    {detail.extractionItem.rawName}
                                  </dd>
                                </div>
                                <div className="flex justify-between gap-2">
                                  <dt className="font-bold text-ink-2">normalizedName</dt>
                                  <dd className="font-mono font-semibold text-ink">
                                    {detail.extractionItem.normalizedName}
                                  </dd>
                                </div>
                                <div className="flex justify-between gap-2">
                                  <dt className="font-bold text-ink-2">brand</dt>
                                  <dd className="font-mono font-semibold text-ink">
                                    {detail.extractionItem.rawBrand ?? '—'} (
                                    {detail.extractionItem.normalizedBrand || '—'})
                                  </dd>
                                </div>
                                <div className="flex justify-between gap-2">
                                  <dt className="font-bold text-ink-2">size / pack</dt>
                                  <dd className="font-mono font-semibold text-ink">
                                    {detail.extractionItem.sizeRaw ?? '—'} ·{' '}
                                    {detail.extractionItem.packCount}×{' '}
                                    {detail.extractionItem.packLabel ?? '—'}
                                  </dd>
                                </div>
                                <div className="flex justify-between gap-2">
                                  <dt className="font-bold text-ink-2">shelf / member / orig</dt>
                                  <dd className="font-mono font-semibold text-ink">
                                    {detail.extractionItem.shelfPriceIdr ?? '—'} /{' '}
                                    {detail.extractionItem.memberPriceIdr ?? '—'} /{' '}
                                    {detail.extractionItem.originalPriceIdr ?? '—'}
                                  </dd>
                                </div>
                              </dl>
                            ) : null}
                          </div>
                        </div>
                      ) : null}

                      {/* Queue-specific Single-Task Decision Workbench or Decided Status Banner */}
                      {detail.task.state !== 'open' ? (
                        <div
                          data-testid="decided-task-banner"
                          className="space-y-3 border-t border-line pt-4"
                        >
                          <div className="space-y-1.5 rounded-xl border border-line bg-surface-2/70 p-3.5 text-xs">
                            <p className="font-extrabold uppercase tracking-wide text-ink-2">
                              {t('admin.decidedTaskBannerTitle')}
                            </p>
                            {latestDecision ? (
                              <dl className="space-y-1">
                                <div className="flex flex-wrap justify-between gap-2">
                                  <dt className="font-bold text-ink-2">
                                    {t('admin.decidedTaskLatestDecision')}
                                  </dt>
                                  <dd className="font-mono font-bold text-ink">
                                    {latestDecision.decision}
                                  </dd>
                                </div>
                                <div className="flex flex-wrap justify-between gap-2">
                                  <dt className="font-bold text-ink-2">
                                    {t('admin.decidedTaskRecordedAt')}
                                  </dt>
                                  <dd className="font-mono font-semibold text-ink-2">
                                    <time dateTime={latestDecision.recordedAt}>
                                      {latestDecision.recordedAt}
                                    </time>
                                  </dd>
                                </div>
                              </dl>
                            ) : null}
                          </div>

                          {detail.task.state === 'decided' &&
                          detail.task.queue === 'extraction' &&
                          latestDecision?.decision === 'request_reextract' ? (
                            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-berry/25 bg-berry-soft/30 p-3.5">
                              <p className="text-xs font-semibold text-ink">
                                {t('admin.reopenTaskHint')}
                              </p>
                              <button
                                type="button"
                                disabled={reopenMutation.isPending}
                                data-testid="reopen-extraction-task"
                                onClick={() =>
                                  void handleReopenExtractionTask(
                                    detail.task.id,
                                    detail.task.version
                                  )
                                }
                                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
                              >
                                {t('admin.reopenTaskButton')}
                              </button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {detail.task.state === 'open' && activeQueue === 'extraction' ? (
                        <ExtractionDecisionPanel
                          detail={detail}
                          isPending={extractionMutation.isPending}
                          clearBbox={clearBbox}
                          onClearBboxChange={setClearBbox}
                          onSubmit={(body) => extractionMutation.mutate(body)}
                        />
                      ) : null}

                      {detail.task.state === 'open' && activeQueue === 'identity' ? (
                        <IdentityDecisionPanel
                          detail={detail}
                          isPending={identityMutation.isPending}
                          onSubmit={(body) => identityMutation.mutate(body)}
                        />
                      ) : null}

                      {detail.task.state === 'open' && activeQueue === 'category' ? (
                        <CategoryDecisionPanel
                          detail={detail}
                          isPending={categoryMutation.isPending}
                          onSubmit={(body) => categoryMutation.mutate(body)}
                          onOpenIdentityQueue={() => {
                            resetTaskMutations()
                            setActiveQueue('identity')
                            setTaskFilter('')
                          }}
                        />
                      ) : null}
                    </section>
                  </div>
                ) : null}
              </div>
            )}

            {/* Operations, Revisions, Publication Batch & Report Panel */}
            <PublicationAndOpsPanel
              detail={detail}
              fallbackRevisionId={selectedRevisionId || activeRevisionId}
              fallbackRevisionVersion={selectedRevision?.version ?? null}
              fallbackStoreSourceId={selectedRevision?.storeSourceId ?? null}
              fallbackStoreSourceVersion={selectedRevision?.storeSourceVersion ?? null}
              fallbackStoreName={selectedRevision?.storeName ?? null}
              onConflictReload={() => void detailQuery.refetch()}
            />
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Live Phase 5 /admin/review workspace gated by AdminRoleGate.
 */
export function LiveAdminReviewPage() {
  return (
    <AdminRoleGate returnTo="/admin/review">
      <AdminReviewWorkbenchLive />
    </AdminRoleGate>
  )
}
