import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import {
  AlertTriangle,
  Archive,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  ListChecks,
  Map as MapIcon,
  RefreshCw,
  Rocket,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import {
  adminCompactQueueQueryOptions,
  adminNonPromoFlagsQueryOptions,
  adminQueuesQueryOptions,
  adminRevisionPagesQueryOptions,
  adminRevisionReportQueryKey,
  adminTaskDetailQueryOptions,
  useAutoPublishRevisionMutation,
  useCategoryDecisionMutation,
  useCreateNonPromoFlagMutation,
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
import { asOptionalUuid } from '../../lib/search-params'
import { SignInEntryCard } from '../auth/SignInEntryCard'
import { AdminBrochureMapPanel } from './AdminBrochureMapPanel'
import { CategoryDecisionPanel } from './CategoryDecisionPanel'
import { CompactBulkApproveTable } from './CompactBulkApproveTable'
import { ExtractionDecisionPanel } from './ExtractionDecisionPanel'
import { HeldTilesPanel } from './HeldTilesPanel'
import { IdentityDecisionPanel } from './IdentityDecisionPanel'
import { LiveBrochurePane } from './LiveBrochurePane'
import { LiveOffersAndReportsPanel } from './LiveOffersAndReportsPanel'
import { PublicationAndOpsPanel } from './PublicationAndOpsPanel'
import { validateAdminReviewSearch, type AdminReviewSearch } from './review-search'

const QUEUE_TABS: ReadonlyArray<{ id: AdminReviewQueue; labelKey: string }> = [
  { id: 'coverage', labelKey: 'admin.tabCoverage' },
  { id: 'extraction', labelKey: 'admin.tabExtraction' },
  { id: 'identity', labelKey: 'admin.tabIdentity' },
  { id: 'category', labelKey: 'admin.tabCategory' },
  { id: 'publication', labelKey: 'admin.tabPublication' },
]

const MAX_AUTO_PUBLISH_CHUNKS = 40

interface StatusAttentionItem {
  code: string
  tone: 'danger' | 'warn' | 'info'
}

interface AutoPublishSummary {
  revisionId: string
  publishedCount: number
  autoSplitCount: number
  validityBackfilledCount: number
  heldCount: number
  remainingCount: number
  batchId: string | null
  revisionCompleted: boolean
  chunks: number
  hitCap: boolean
  stalled: boolean
}

function buildStatusAttentionItems(
  summary: AdminQueueTaskSummaryDto | null,
  detail: AdminTaskDetailDto | null
): StatusAttentionItem[] {
  const seen = new Map<string, StatusAttentionItem['tone']>()
  const add = (code: string | null | undefined, tone: StatusAttentionItem['tone']) => {
    const clean = code?.trim()
    if (!clean) return
    const existing = seen.get(clean)
    if (!existing || (tone === 'danger' && existing !== 'danger')) {
      seen.set(clean, tone)
    }
  }

  const queue = detail?.task.queue ?? summary?.queue
  const idDisposition =
    detail?.extractionItem?.identityDisposition ?? summary?.summary.identityDisposition ?? null

  const specificExtractionCodes = [
    detail?.sourceTile?.reasonCode,
    summary?.summary.reasonCode,
    ...(detail?.extractionItem?.validatorWarnings ?? []),
    ...(summary?.summary.warnings ?? []),
  ].filter((c): c is string => Boolean(c && c.trim()))

  if (detail?.sourceTile?.reasonCode) {
    add(detail.sourceTile.reasonCode, 'danger')
  }
  if (summary?.summary.reasonCode) {
    add(summary.summary.reasonCode, 'danger')
  }
  for (const warn of detail?.extractionItem?.validatorWarnings ?? []) {
    add(warn, 'warn')
  }
  for (const warn of summary?.summary.warnings ?? []) {
    add(warn, 'warn')
  }

  if (
    specificExtractionCodes.length === 0 &&
    (queue === 'extraction' ||
      (summary?.summary.disposition !== null &&
        summary?.summary.disposition !== undefined &&
        summary.summary.disposition !== 'accepted'))
  ) {
    add('extraction_open_or_warnings', 'warn')
  }

  if (
    idDisposition === 'multi_variant_quarantine' ||
    Boolean(detail?.canonicalization?.isMultiSizeBundle) ||
    (detail?.canonicalization?.suggestedSplitSkus.length ?? 0) >= 2
  ) {
    add('needs_sku_split', 'warn')
  } else if (
    queue === 'identity' &&
    detail !== null &&
    detail.splitLineItem === null &&
    detail.extractionItem !== null &&
    !detail.canonicalization
  ) {
    add('not_canonicalized', 'warn')
  }

  if (idDisposition) {
    if (idDisposition === 'multi_variant_quarantine') {
      if (!seen.has('needs_sku_split')) {
        add('multi_variant_quarantine', 'warn')
      }
    } else if (idDisposition === 'ambiguous_requires_review') {
      add('ambiguous_requires_review', 'warn')
    } else if (idDisposition === 'new_product_requires_approval') {
      add('new_product_requires_approval', 'info')
    } else if (idDisposition === 'attach_existing_approved') {
      add('attach_existing_approved', 'info')
    } else {
      add(idDisposition, 'info')
    }
  }

  if (
    queue === 'category' ||
    (summary?.summary.suggestedCategoryConfidence !== null &&
      summary?.summary.suggestedCategoryConfidence !== undefined &&
      summary.summary.suggestedCategoryConfidence < 0.8) ||
    Boolean(detail?.categorySuggestion?.lowConfidence)
  ) {
    add('category_low_confidence', 'warn')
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
    add('photo_missing_or_unverified', 'warn')
  }

  return Array.from(seen.entries()).map(([code, tone]) => ({ code, tone }))
}

function humanizeFlagCode(code: string): string {
  return code.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

type AdminMode = 'review' | 'held' | 'map' | 'live'
const ADMIN_MODES: ReadonlyArray<AdminMode> = ['review', 'held', 'map', 'live']

function AdminReviewWorkbenchLive() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const modeTabRefs = useRef<Partial<Record<AdminMode, HTMLButtonElement | null>>>({})
  const tabRefs = useRef<Partial<Record<AdminReviewQueue, HTMLButtonElement | null>>>({})
  const viewTabRefs = useRef<Partial<Record<'compact' | 'workbench', HTMLButtonElement | null>>>({})
  const taskChipRefs = useRef<Array<HTMLButtonElement | null>>([])

  const [adminMode, setAdminMode] = useState<AdminMode>('review')
  const [activeQueue, setActiveQueue] = useState<AdminReviewQueue>('extraction')
  const [queueState, setQueueState] = useState<AdminQueueState>('open')
  // Derive the selection from the router location so back/forward, direct
  // loads, and external search changes all update the workbench (#1248).
  const selectedRevisionId = useRouterState({
    select: (s) =>
      validateAdminReviewSearch((s.location.search ?? {}) as Record<string, unknown>).revisionId ??
      '',
  })
  const [taskFilter, setTaskFilter] = useState('')
  const [selectedTaskByQueue, setSelectedTaskByQueue] = useState<
    Partial<Record<AdminReviewQueue, string>>
  >({})
  const [showRawJson, setShowRawJson] = useState(false)
  const [clearBbox, setClearBbox] = useState(false)

  // Auto-publish state
  const autoPublishMutation = useAutoPublishRevisionMutation()
  const [autoPublishRunning, setAutoPublishRunning] = useState(false)
  const [autoPublishSummary, setAutoPublishSummary] = useState<AutoPublishSummary | null>(null)
  const [autoPublishError, setAutoPublishError] = useState<{
    revisionId: string
    message: string
  } | null>(null)

  // Top-level revision review mode ('compact' = Siap Disetujui, 'workbench' = Perlu Perhatian)
  const [reviewViewMode, setReviewViewMode] = useState<'compact' | 'workbench'>('workbench')
  const [mirroredViewRevisionId, setMirroredViewRevisionId] = useState(selectedRevisionId)
  const [hasInitializedViewForRevision, setHasInitializedViewForRevision] = useState(false)

  if (selectedRevisionId !== mirroredViewRevisionId) {
    setMirroredViewRevisionId(selectedRevisionId)
    setHasInitializedViewForRevision(false)
    setReviewViewMode('workbench')
    setTaskFilter('')
    setSelectedTaskByQueue({})
    setAutoPublishSummary(null)
    setAutoPublishError(null)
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

  const revisionPagesQuery = useQuery({
    ...adminRevisionPagesQueryOptions(selectedRevisionId),
    enabled: Boolean(selectedRevisionId),
  })

  const nonPromoFlagsQuery = useQuery(
    adminNonPromoFlagsQueryOptions({
      status: 'open',
      limit: 50,
    })
  )
  const nonPromoOpenCount = nonPromoFlagsQuery.data?.openCount ?? 0

  const heldBadgeCount = selectedRevisionId
    ? (revisionPagesQuery.data?.pages ?? []).reduce((sum, p) => sum + p.heldCount, 0)
    : 0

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

  const [nonPromoFlagNotice, setNonPromoFlagNotice] = useState<string | null>(null)
  const [mirroredTaskKey, setMirroredTaskKey] = useState(activeTaskId)
  if (activeTaskId !== mirroredTaskKey) {
    setMirroredTaskKey(activeTaskId)
    setClearBbox(false)
    setShowRawJson(false)
    setNonPromoFlagNotice(null)
  }

  const extractionMutation = useExtractionDecisionMutation(activeTaskId, activeRevisionId)
  const identityMutation = useIdentityDecisionMutation(activeTaskId, activeRevisionId)
  const categoryMutation = useCategoryDecisionMutation(activeTaskId, activeRevisionId)
  const reopenMutation = useReopenTaskMutation(activeTaskId, activeRevisionId)
  const reviewTimeMutation = useLogReviewTimeMutation()
  const createNonPromoFlagMutation = useCreateNonPromoFlagMutation()
  const resetExtractionMutation = extractionMutation.reset
  const resetIdentityMutation = identityMutation.reset
  const resetCategoryMutation = categoryMutation.reset
  const resetReopenMutation = reopenMutation.reset
  const resetNonPromoFlagMutation = createNonPromoFlagMutation.reset

  useEffect(() => {
    resetNonPromoFlagMutation()
  }, [activeTaskId, resetNonPromoFlagMutation])

  // Revision changes from the dropdown, back/forward, or external navigation
  // clear stale mutation state for the previous revision's task.
  useEffect(() => {
    resetExtractionMutation()
    resetIdentityMutation()
    resetCategoryMutation()
    resetReopenMutation()
  }, [
    selectedRevisionId,
    resetExtractionMutation,
    resetIdentityMutation,
    resetCategoryMutation,
    resetReopenMutation,
  ])

  const handleOpenNonPromoPanel = () => {
    setAdminMode('live')
    window.setTimeout(() => {
      document
        .getElementById('admin-non-promo-flags-panel')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 50)
  }

  const handleFlagActiveNonPromo = async () => {
    if (!activeRevisionId) return
    setNonPromoFlagNotice(null)
    try {
      const res = await createNonPromoFlagMutation.mutateAsync({
        campaignRevisionId: activeRevisionId,
        pageId: detail?.brochurePage?.pageId ?? null,
        sourceTileId: detail?.sourceTile?.id ?? null,
      })
      setNonPromoFlagNotice(
        res.created ? t('admin.nonPromoFlaggedSuccess') : t('admin.nonPromoAlreadyFlagged')
      )
    } catch {
      // Error surfaced via createNonPromoFlagMutation.error
    }
  }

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
    createNonPromoFlagMutation.reset()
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

  const handleModeSwitcherKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    currentMode: AdminMode
  ) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') {
      return
    }
    event.preventDefault()
    const currentIndex = ADMIN_MODES.indexOf(currentMode)
    const delta = event.key === 'ArrowRight' ? 1 : -1
    const nextMode = ADMIN_MODES[(currentIndex + delta + ADMIN_MODES.length) % ADMIN_MODES.length]
    setAdminMode(nextMode)
    modeTabRefs.current[nextMode]?.focus()
  }

  const handleRevisionChange = (nextRevisionId: string) => {
    resetTaskMutations()
    setAutoPublishSummary(null)
    setAutoPublishError(null)
    setTaskFilter('')
    setSelectedTaskByQueue({})
    void navigate({
      to: '/admin/review',
      replace: true,
      search: (prev: AdminReviewSearch & Record<string, unknown>) => ({
        ...prev,
        revisionId: asOptionalUuid(nextRevisionId),
      }),
      hash: true,
      state: true,
      resetScroll: false,
      hashScrollIntoView: false,
    })
  }

  const handleAutoPublishRevision = async () => {
    if (!selectedRevisionId || autoPublishRunning) return
    const targetRevisionId = selectedRevisionId
    setAutoPublishRunning(true)
    setAutoPublishError(null)
    const totals: AutoPublishSummary = {
      revisionId: targetRevisionId,
      publishedCount: 0,
      autoSplitCount: 0,
      validityBackfilledCount: 0,
      heldCount: 0,
      remainingCount: 0,
      batchId: null,
      revisionCompleted: false,
      chunks: 0,
      hitCap: false,
      stalled: false,
    }
    setAutoPublishSummary({ ...totals })

    let prevRemaining: number | null = null
    try {
      for (let i = 0; i < MAX_AUTO_PUBLISH_CHUNKS; i += 1) {
        const res = await autoPublishMutation.mutateAsync({ revisionId: targetRevisionId })
        totals.publishedCount += res.publishedCount
        totals.autoSplitCount += res.autoSplitCount
        totals.validityBackfilledCount += res.validityBackfilledCount
        totals.heldCount += res.heldCount
        totals.remainingCount = res.remainingCount
        if (res.batchId) totals.batchId = res.batchId
        totals.revisionCompleted = res.revisionCompleted
        totals.chunks = i + 1
        setAutoPublishSummary({ ...totals })

        if (res.remainingCount <= 0) {
          break
        }
        const stalled =
          prevRemaining !== null &&
          res.remainingCount >= prevRemaining &&
          res.publishedCount === 0 &&
          res.autoSplitCount === 0 &&
          res.validityBackfilledCount === 0
        if (stalled) {
          totals.stalled = true
          setAutoPublishSummary({ ...totals })
          break
        }
        prevRemaining = res.remainingCount
        if (i === MAX_AUTO_PUBLISH_CHUNKS - 1) {
          totals.hitCap = true
          setAutoPublishSummary({ ...totals })
        }
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setAutoPublishError({
          revisionId: targetRevisionId,
          message: t('admin.autoPublishError409'),
        })
      } else {
        const message = error instanceof Error ? error.message : String(error)
        setAutoPublishError({
          revisionId: targetRevisionId,
          message: t('admin.autoPublishErrorGeneric', { message }),
        })
      }
    } finally {
      setAutoPublishRunning(false)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin', 'queues'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'compact-queue'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'task'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'live-offers'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'reports'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'held-tiles'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'revision-pages'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'revision-page-tiles'] }),
        queryClient.invalidateQueries({ queryKey: adminRevisionReportQueryKey(targetRevisionId) }),
      ])
    }
  }

  // Handle 401 / 403 explicitly if /api/admin/* rejects session or role
  if (queuesQuery.isError && queuesQuery.error instanceof ApiError) {
    if (queuesQuery.error.status === 401) {
      return <SignInEntryCard />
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
  const statusAttentionItems = buildStatusAttentionItems(activeSummary, detail)
  const rawTechnicalCodes = Array.from(
    new Set(
      [
        detail?.sourceTile?.reasonCode,
        activeSummary?.summary.reasonCode,
        ...(detail?.extractionItem?.validatorWarnings ?? []),
        ...(activeSummary?.summary.warnings ?? []),
        detail?.extractionItem?.identityDisposition ?? activeSummary?.summary.identityDisposition,
      ].filter((code): code is string => Boolean(code && code.trim()))
    )
  )
  const cleanReadyCount = compactQueueQuery.data?.cleanReady.length ?? 0
  const needsAttentionCount = compactQueueQuery.data?.needsAttentionCount ?? counts?.totalOpen ?? 0
  const isCompactMode = Boolean(selectedRevisionId) && reviewViewMode === 'compact'
  const isResolvingInitialView =
    Boolean(selectedRevisionId) && !hasInitializedViewForRevision && compactQueueQuery.isPending
  const activeAutoPublishError =
    autoPublishError?.revisionId === selectedRevisionId ? autoPublishError.message : null
  const showAutoPublishCard =
    Boolean(selectedRevisionId) &&
    ((selectedRevision?.openTaskCount ?? 0) > 0 ||
      (counts?.totalOpen ?? 0) > 0 ||
      cleanReadyCount > 0 ||
      needsAttentionCount > 0 ||
      (autoPublishRunning && autoPublishSummary?.revisionId === selectedRevisionId) ||
      autoPublishSummary?.revisionId === selectedRevisionId ||
      Boolean(activeAutoPublishError))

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

      {nonPromoOpenCount > 0 ? (
        <div
          role="status"
          data-testid="non-promo-alert-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger/30 bg-danger-soft px-4 py-3 text-xs text-danger"
        >
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t('admin.nonPromoAlertBanner', { count: nonPromoOpenCount })}</span>
          </div>
          <button
            type="button"
            data-testid="non-promo-alert-open-button"
            onClick={handleOpenNonPromoPanel}
            className="inline-flex min-h-[44px] items-center rounded-xl bg-danger px-3 text-xs font-bold text-white hover:opacity-90"
          >
            {t('admin.nonPromoAlertViewButton')}
          </button>
        </div>
      ) : null}

      {/* Top-level Admin Section Tabs: Tinjau Antrean / Ditahan / Peta Brosur / Tayang & Laporan */}
      <div
        role="tablist"
        aria-label={t('admin.modeSwitcherAriaLabel')}
        data-testid="admin-mode-switcher"
        className="flex flex-wrap gap-2 border-b border-line pb-3"
      >
        <button
          ref={(el) => {
            modeTabRefs.current.review = el
          }}
          id="admin-mode-tab-review"
          type="button"
          role="tab"
          data-testid="admin-mode-tab-review"
          aria-selected={adminMode === 'review'}
          aria-controls="admin-mode-panel-review"
          tabIndex={adminMode === 'review' ? 0 : -1}
          onClick={() => setAdminMode('review')}
          onKeyDown={(e) => handleModeSwitcherKeyDown(e, 'review')}
          className={cn(
            'inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-sm font-bold transition-colors',
            adminMode === 'review'
              ? 'border-dark bg-dark text-ink-on-dark'
              : 'border-line-control bg-surface text-ink hover:bg-surface-2'
          )}
        >
          <ListChecks className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('admin.modeTabReview')}</span>
        </button>

        <button
          ref={(el) => {
            modeTabRefs.current.held = el
          }}
          id="admin-mode-tab-held"
          type="button"
          role="tab"
          data-testid="admin-mode-tab-held"
          aria-selected={adminMode === 'held'}
          aria-controls="admin-mode-panel-held"
          tabIndex={adminMode === 'held' ? 0 : -1}
          onClick={() => setAdminMode('held')}
          onKeyDown={(e) => handleModeSwitcherKeyDown(e, 'held')}
          className={cn(
            'inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-sm font-bold transition-colors',
            adminMode === 'held'
              ? 'border-dark bg-dark text-ink-on-dark'
              : 'border-line-control bg-surface text-ink hover:bg-surface-2'
          )}
        >
          <Archive className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('admin.modeTabHeld')}</span>
          {selectedRevisionId && revisionPagesQuery.isSuccess ? (
            <span
              data-testid="held-tab-count"
              className={cn(
                'tabular-nums rounded-full px-2 py-0.5 text-xs font-extrabold',
                adminMode === 'held'
                  ? 'bg-white/20 text-white'
                  : heldBadgeCount > 0
                    ? 'bg-danger-soft text-danger'
                    : 'bg-surface-2 text-ink-2'
              )}
            >
              {heldBadgeCount}
            </span>
          ) : null}
        </button>

        <button
          ref={(el) => {
            modeTabRefs.current.map = el
          }}
          id="admin-mode-tab-map"
          type="button"
          role="tab"
          data-testid="admin-mode-tab-map"
          aria-selected={adminMode === 'map'}
          aria-controls="admin-mode-panel-map"
          tabIndex={adminMode === 'map' ? 0 : -1}
          onClick={() => setAdminMode('map')}
          onKeyDown={(e) => handleModeSwitcherKeyDown(e, 'map')}
          className={cn(
            'inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-sm font-bold transition-colors',
            adminMode === 'map'
              ? 'border-dark bg-dark text-ink-on-dark'
              : 'border-line-control bg-surface text-ink hover:bg-surface-2'
          )}
        >
          <MapIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('admin.modeTabMap')}</span>
        </button>

        <button
          ref={(el) => {
            modeTabRefs.current.live = el
          }}
          id="admin-mode-tab-live"
          type="button"
          role="tab"
          data-testid="admin-mode-tab-live"
          aria-selected={adminMode === 'live'}
          aria-controls="admin-mode-panel-live"
          tabIndex={adminMode === 'live' ? 0 : -1}
          onClick={() => setAdminMode('live')}
          onKeyDown={(e) => handleModeSwitcherKeyDown(e, 'live')}
          className={cn(
            'inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-4 text-sm font-bold transition-colors',
            adminMode === 'live'
              ? 'border-dark bg-dark text-ink-on-dark'
              : 'border-line-control bg-surface text-ink hover:bg-surface-2'
          )}
        >
          <Flag className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('admin.modeTabLive')}</span>
          {nonPromoOpenCount > 0 ? (
            <span
              data-testid="live-tab-non-promo-count"
              className={cn(
                'tabular-nums rounded-full px-2 py-0.5 text-xs font-extrabold',
                adminMode === 'live' ? 'bg-white/20 text-white' : 'bg-danger-soft text-danger'
              )}
            >
              {nonPromoOpenCount}
            </span>
          ) : null}
        </button>
      </div>

      {adminMode === 'live' ? (
        <div id="admin-mode-panel-live" role="tabpanel" aria-labelledby="admin-mode-tab-live">
          <LiveOffersAndReportsPanel />
        </div>
      ) : adminMode === 'held' ? (
        <div
          id="admin-mode-panel-held"
          role="tabpanel"
          aria-labelledby="admin-mode-tab-held"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-2 bg-surface p-3">
            <label className="flex items-center gap-1.5 text-xs">
              <span className="font-bold text-ink-2">{t('admin.revisionFilterLabel')}</span>
              <select
                data-testid="admin-revision-filter"
                value={selectedRevisionId}
                onChange={(e) => handleRevisionChange(e.target.value)}
                className="min-h-[44px] max-w-[320px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink"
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
          </div>
          <HeldTilesPanel revisionId={selectedRevisionId} />
        </div>
      ) : adminMode === 'map' ? (
        <div
          id="admin-mode-panel-map"
          role="tabpanel"
          aria-labelledby="admin-mode-tab-map"
          className="space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-2 bg-surface p-3">
            <label className="flex items-center gap-1.5 text-xs">
              <span className="font-bold text-ink-2">{t('admin.revisionFilterLabel')}</span>
              <select
                data-testid="admin-revision-filter"
                value={selectedRevisionId}
                onChange={(e) => handleRevisionChange(e.target.value)}
                className="min-h-[44px] max-w-[320px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink"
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
          </div>
          <AdminBrochureMapPanel
            revisionId={selectedRevisionId}
            onOpenReviewQueue={() => setAdminMode('review')}
          />
        </div>
      ) : (
        <div
          id="admin-mode-panel-review"
          role="tabpanel"
          aria-labelledby="admin-mode-tab-review"
          className="space-y-5"
        >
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
                  disabled={autoPublishRunning}
                  onChange={(e) => handleRevisionChange(e.target.value)}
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

          {/* Auto-Publish Revision Action Card */}
          {showAutoPublishCard ? (
            <section
              data-testid="auto-publish-card"
              className="space-y-3 rounded-2xl border border-berry/25 bg-berry-softer/60 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <h2 className="text-sm font-extrabold text-ink">
                    {t('admin.autoPublishButton')}
                  </h2>
                  <p className="text-xs font-medium text-ink-2">{t('admin.autoPublishHint')}</p>
                </div>
                <button
                  type="button"
                  data-testid="auto-publish-revision-button"
                  disabled={autoPublishRunning || !selectedRevisionId}
                  onClick={() => void handleAutoPublishRevision()}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl bg-berry px-4 text-xs font-bold text-white hover:bg-berry-deep disabled:opacity-50"
                >
                  <Rocket className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{t('admin.autoPublishButton')}</span>
                </button>
              </div>

              {autoPublishRunning &&
              autoPublishSummary &&
              autoPublishSummary.revisionId === selectedRevisionId ? (
                <p
                  role="status"
                  data-testid="auto-publish-progress"
                  className="rounded-xl border border-berry/20 bg-surface px-3 py-2 text-xs font-bold text-berry-deep"
                >
                  {t('admin.autoPublishRunning', {
                    chunk: autoPublishSummary.chunks + 1,
                    published: autoPublishSummary.publishedCount,
                    autoSplit: autoPublishSummary.autoSplitCount,
                    backfilled: autoPublishSummary.validityBackfilledCount,
                    held: autoPublishSummary.heldCount,
                    remaining: autoPublishSummary.remainingCount,
                  })}
                </p>
              ) : null}

              {activeAutoPublishError ? (
                <p
                  role="alert"
                  data-testid="auto-publish-error"
                  className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
                >
                  {activeAutoPublishError}
                </p>
              ) : null}

              {!autoPublishRunning &&
              autoPublishSummary &&
              autoPublishSummary.revisionId === selectedRevisionId ? (
                <div
                  data-testid="auto-publish-summary"
                  className="space-y-2 rounded-xl border border-line bg-surface p-3"
                >
                  <p className="text-xs font-extrabold text-ink">
                    {t('admin.autoPublishSummaryTitle')}
                  </p>
                  <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
                    <div className="rounded-lg bg-emerald-soft/70 px-2.5 py-1.5">
                      <span className="block text-[11px] font-semibold text-emerald-ink">
                        {t('admin.autoPublishStatPublished')}
                      </span>
                      <span className="tabular-nums text-base font-extrabold text-emerald-ink">
                        {autoPublishSummary.publishedCount}
                      </span>
                    </div>
                    <div className="rounded-lg bg-surface-2 px-2.5 py-1.5">
                      <span className="block text-[11px] font-semibold text-ink-2">
                        {t('admin.autoPublishStatAutoSplit')}
                      </span>
                      <span className="tabular-nums text-base font-extrabold text-ink">
                        {autoPublishSummary.autoSplitCount}
                      </span>
                    </div>
                    <div className="rounded-lg bg-surface-2 px-2.5 py-1.5">
                      <span className="block text-[11px] font-semibold text-ink-2">
                        {t('admin.autoPublishStatBackfilled')}
                      </span>
                      <span className="tabular-nums text-base font-extrabold text-ink">
                        {autoPublishSummary.validityBackfilledCount}
                      </span>
                    </div>
                    <div className="rounded-lg bg-warn-soft/70 px-2.5 py-1.5">
                      <span className="block text-[11px] font-semibold text-warn-ink">
                        {t('admin.autoPublishStatHeld')}
                      </span>
                      <span className="tabular-nums text-base font-extrabold text-warn-ink">
                        {autoPublishSummary.heldCount}
                      </span>
                    </div>
                    <div className="rounded-lg bg-surface-2 px-2.5 py-1.5">
                      <span className="block text-[11px] font-semibold text-ink-2">
                        {t('admin.autoPublishStatRemaining')}
                      </span>
                      <span className="tabular-nums text-base font-extrabold text-ink">
                        {autoPublishSummary.remainingCount}
                      </span>
                    </div>
                  </div>
                  <p className="text-xs font-semibold text-ink-2">
                    {autoPublishSummary.revisionCompleted
                      ? t('admin.autoPublishRevisionCompleted')
                      : autoPublishSummary.stalled
                        ? t('admin.autoPublishStalledWarning')
                        : autoPublishSummary.hitCap
                          ? t('admin.autoPublishCapWarning')
                          : t('admin.autoPublishRevisionPending')}
                  </p>
                </div>
              ) : null}
            </section>
          ) : null}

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
                                {detail.task.subjectType} · v{detail.task.version} ·{' '}
                                {detail.task.state}
                              </p>
                            </div>
                            {activeRevisionId ? (
                              <button
                                type="button"
                                data-testid="flag-non-promo-button"
                                disabled={createNonPromoFlagMutation.isPending}
                                onClick={() => void handleFlagActiveNonPromo()}
                                className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-warn-ink/30 bg-warn-soft px-3 text-xs font-bold text-warn-ink hover:opacity-90 disabled:opacity-50"
                              >
                                <Flag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span>{t('admin.nonPromoFlagButton')}</span>
                              </button>
                            ) : null}
                          </div>

                          {nonPromoFlagNotice ? (
                            <p
                              role="status"
                              data-testid="flag-non-promo-notice"
                              className="rounded-xl bg-emerald-soft px-3 py-2 text-xs font-bold text-emerald-ink"
                            >
                              {nonPromoFlagNotice}
                            </p>
                          ) : null}

                          {createNonPromoFlagMutation.isError ? (
                            <p
                              role="alert"
                              data-testid="flag-non-promo-error"
                              className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-bold text-danger"
                            >
                              {createNonPromoFlagMutation.error.message}
                            </p>
                          ) : null}

                          {/* Consolidated Plain-Language Status & Needs Attention Card (D6 A) */}
                          {detail.task.state === 'open' && statusAttentionItems.length > 0 ? (
                            <div
                              data-testid="needs-attention-reasons"
                              className="space-y-2.5 rounded-xl border border-warn-ink/25 bg-warn-soft/50 p-3.5"
                            >
                              <p className="flex items-center gap-1.5 text-xs font-extrabold text-warn-ink">
                                <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                                <span>{t('admin.statusAttentionTitle')}</span>
                              </p>
                              <ul className="space-y-2">
                                {statusAttentionItems.map((item) => {
                                  const label = t(`admin.flagDetails.${item.code}.label`, {
                                    defaultValue: '',
                                  })
                                  const description = t(
                                    `admin.flagDetails.${item.code}.description`,
                                    {
                                      defaultValue: '',
                                    }
                                  )
                                  const displayLabel =
                                    label ||
                                    `${t('admin.flagDetails.extraction_warning.label')}: ${humanizeFlagCode(item.code)}`
                                  const displayDescription =
                                    description ||
                                    t('admin.flagDetails.extraction_warning.description')
                                  return (
                                    <li
                                      key={item.code}
                                      data-testid={`needs-attention-chip-${item.code}`}
                                      className={cn(
                                        'rounded-lg border px-3 py-2 text-xs',
                                        item.tone === 'danger'
                                          ? 'border-danger/25 bg-surface text-ink'
                                          : item.tone === 'info'
                                            ? 'border-line bg-surface text-ink'
                                            : 'border-warn-ink/20 bg-surface text-ink'
                                      )}
                                    >
                                      <p
                                        className={cn(
                                          'font-bold',
                                          item.tone === 'danger'
                                            ? 'text-danger'
                                            : item.tone === 'info'
                                              ? 'text-ink'
                                              : 'text-warn-ink'
                                        )}
                                      >
                                        {displayLabel}
                                      </p>
                                      <p className="mt-0.5 text-[11px] font-medium text-ink-2">
                                        {displayDescription}
                                      </p>
                                    </li>
                                  )
                                })}
                              </ul>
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

                          {/* On-demand Raw AI JSON vs Normalized Diff & Technical Codes */}
                          {detail.extractionItem ||
                          detail.rawExtraction ||
                          rawTechnicalCodes.length > 0 ? (
                            <div className="space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-3">
                                  {t('admin.rawVsNormalized')}
                                </h3>
                                {detail.rawExtraction ? (
                                  <button
                                    type="button"
                                    onClick={() => setShowRawJson((v) => !v)}
                                    className="min-h-[36px] rounded-lg border border-line-control bg-surface px-2.5 text-xs font-bold text-ink hover:bg-surface-2"
                                  >
                                    {showRawJson
                                      ? t('admin.rawJsonHide')
                                      : t('admin.rawJsonToggle')}
                                  </button>
                                ) : null}
                              </div>

                              <details
                                data-testid="technical-details-disclosure"
                                className="rounded-xl border border-line bg-surface-2/50 px-3 py-2 text-xs"
                              >
                                <summary className="cursor-pointer font-bold text-ink-2">
                                  {t('admin.technicalCodesSummary')}
                                </summary>
                                <div className="mt-2 flex flex-wrap gap-1.5">
                                  {rawTechnicalCodes.length > 0 ? (
                                    rawTechnicalCodes.map((code) => (
                                      <code
                                        key={code}
                                        className="rounded-md bg-surface px-2 py-0.5 font-mono text-[11px] font-bold text-ink-2"
                                      >
                                        {code}
                                      </code>
                                    ))
                                  ) : (
                                    <span className="text-ink-3">
                                      {t('admin.technicalCodesEmpty')}
                                    </span>
                                  )}
                                </div>
                              </details>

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
                                      <dt className="font-bold text-ink-2">
                                        shelf / member / orig
                                      </dt>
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
      )}
    </div>
  )
}

/**
 * Live Phase 5 /admin/review workspace rendered under the `/admin` layout role gate.
 */
export function LiveAdminReviewPage() {
  return <AdminReviewWorkbenchLive />
}
