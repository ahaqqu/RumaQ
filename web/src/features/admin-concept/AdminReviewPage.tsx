import { useState, type KeyboardEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Info, ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import { getAdminFixture, type AdminQueueItem, type AdminQueueTab } from '../../fixtures'
import { accountMeQueryOptions } from '../../lib/account-queries'
import { cn } from '../../lib/cn'
import { isFixturesEnabled } from '../../lib/fixture-mode'
import { SignInEntryCard } from '../auth/SignInEntryCard'
import { BrochureEvidencePane } from './BrochureEvidencePane'
import { PublicationSummaryPanel } from './PublicationSummaryPanel'

const QUEUE_TABS: ReadonlyArray<{ id: AdminQueueTab; labelKey: string }> = [
  { id: 'coverage', labelKey: 'admin.tabCoverage' },
  { id: 'extraction', labelKey: 'admin.tabExtraction' },
  { id: 'identity', labelKey: 'admin.tabIdentity' },
  { id: 'category', labelKey: 'admin.tabCategory' },
  { id: 'publication', labelKey: 'admin.tabPublication' },
]

function formatNormalizedValue(value: string | number | boolean | null): string {
  if (value === null) {
    return '—'
  }
  return String(value)
}

interface DispositionAction {
  id: string
  labelKey: string
  tone: 'primary' | 'secondary' | 'danger'
}

function getActionsForQueue(queue: AdminQueueTab): DispositionAction[] {
  switch (queue) {
    case 'coverage':
    case 'extraction':
      return [
        { id: 'approve', labelKey: 'admin.actionApprovePublish', tone: 'primary' },
        { id: 'reextract', labelKey: 'admin.actionReextract', tone: 'secondary' },
        { id: 'reject', labelKey: 'admin.actionReject', tone: 'danger' },
      ]
    case 'identity':
      // Deliberately per-item only: ZERO bulk-approve action for model-proposed identities.
      return [
        { id: 'create_product', labelKey: 'admin.actionCreateProduct', tone: 'primary' },
        { id: 'link_identity', labelKey: 'admin.actionLinkIdentity', tone: 'secondary' },
        { id: 'split', labelKey: 'admin.actionSplit', tone: 'secondary' },
        { id: 'reject', labelKey: 'admin.actionReject', tone: 'danger' },
      ]
    case 'category':
      return [
        {
          id: 'leave_uncategorized',
          labelKey: 'admin.actionLeaveUncategorized',
          tone: 'secondary',
        },
        { id: 'reject', labelKey: 'admin.actionReject', tone: 'danger' },
      ]
    case 'publication':
      return [
        { id: 'approve_publish', labelKey: 'admin.actionApprovePublish', tone: 'primary' },
        { id: 'reject', labelKey: 'admin.actionReject', tone: 'danger' },
      ]
  }
}

/**
 * Responsive Admin Review concept workbench (Phase 3 design sign-off).
 * Role-gated to platform admins in runtime; accessible directly in fixture/C1 mode
 * via ?fixture=missing-cost when fixtures are enabled. Zero Phase 5 mutation APIs.
 */
export function AdminReviewPage() {
  const { t } = useTranslation()
  const { activeFixture } = useAppShell()

  const isFixtureBypass =
    isFixturesEnabled() &&
    activeFixture !== null &&
    activeFixture !== 'offline' &&
    activeFixture !== 'error'

  const meQuery = useQuery({
    ...accountMeQueryOptions(),
    enabled: !isFixtureBypass,
    retry: false,
  })

  const [mirroredFixture, setMirroredFixture] = useState(activeFixture)
  const [activeTab, setActiveTab] = useState<AdminQueueTab>(
    activeFixture === 'missing-cost' ? 'publication' : 'coverage'
  )
  const [selectedItemByQueue, setSelectedItemByQueue] = useState<
    Partial<Record<AdminQueueTab, string>>
  >({})
  const [dispositionByItem, setDispositionByItem] = useState<Record<string, string>>({})

  // Render-phase mirror when fixture query param changes.
  if (activeFixture !== mirroredFixture) {
    setMirroredFixture(activeFixture)
    setActiveTab(activeFixture === 'missing-cost' ? 'publication' : 'coverage')
  }

  if (!isFixtureBypass) {
    if (meQuery.isPending) {
      return <StatePanel state="loading" />
    }
    if (meQuery.isError) {
      return (
        <StatePanel
          state={classifyApiError(meQuery.error)}
          onRetry={() => void meQuery.refetch()}
        />
      )
    }
    if (!meQuery.data) {
      return (
        <div className="space-y-4">
          <section className="rounded-2xl border border-line-2 bg-surface p-5">
            <h1 className="font-display text-2xl font-bold text-ink">{t('admin.title')}</h1>
            <p className="mt-1 text-sm text-ink-2">{t('admin.accessDeniedBody')}</p>
          </section>
          <SignInEntryCard returnTo="/admin/review" />
        </div>
      )
    }
    if (!meQuery.data.roles.includes('admin')) {
      return (
        <section
          role="alert"
          className="rounded-2xl border border-danger/30 bg-danger-soft p-6 text-ink"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0 text-danger" aria-hidden="true" />
            <div className="space-y-2">
              <p className="text-xs font-extrabold uppercase tracking-wide text-danger">403</p>
              <h1 className="font-display text-xl font-bold text-danger">
                {t('admin.accessDeniedTitle')}
              </h1>
              <p className="text-sm text-ink">{t('admin.accessDeniedBody')}</p>
              <Link
                to="/"
                className="mt-2 inline-flex min-h-[44px] items-center rounded-xl bg-dark px-4 text-sm font-bold text-ink-on-dark hover:bg-dark-2"
              >
                {t('common.backHome')}
              </Link>
            </div>
          </div>
        </section>
      )
    }
  }

  const fixtureData = getAdminFixture(activeFixture)
  const queueItems = fixtureData.items.filter((entry) => entry.queue === activeTab)
  const selectedId = selectedItemByQueue[activeTab]
  const activeItem: AdminQueueItem | undefined =
    queueItems.find((entry) => entry.id === selectedId) ?? queueItems[0]

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') {
      return
    }
    event.preventDefault()
    const delta = event.key === 'ArrowRight' ? 1 : -1
    const nextIndex = (currentIndex + delta + QUEUE_TABS.length) % QUEUE_TABS.length
    setActiveTab(QUEUE_TABS[nextIndex].id)
  }

  const actions = getActionsForQueue(activeTab)
  const activeDispositionKey = activeItem ? dispositionByItem[activeItem.id] : undefined

  return (
    <div className="space-y-5">
      <header className="space-y-3">
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-gold-ink/25 bg-gold-soft px-4 py-3 text-sm font-bold text-gold-ink"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('admin.previewBanner')}</span>
        </div>

        <h1 className="font-display text-2xl font-bold text-ink sm:text-3xl">{t('admin.title')}</h1>
      </header>

      {/* 5 Separate Queue Tabs */}
      <div
        role="tablist"
        aria-label={t('admin.title')}
        className="flex flex-wrap gap-2 border-b border-line pb-3"
      >
        {QUEUE_TABS.map((tab, index) => {
          const selected = activeTab === tab.id
          return (
            <button
              key={tab.id}
              id={`admin-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`admin-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              className={cn(
                'inline-flex min-h-[44px] items-center rounded-xl border px-3.5 text-sm font-bold transition-colors',
                selected
                  ? 'border-berry bg-berry text-white'
                  : 'border-line-control bg-surface text-ink hover:bg-surface-2'
              )}
            >
              {t(tab.labelKey)}
            </button>
          )
        })}
      </div>

      <div
        id={`admin-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`admin-tab-${activeTab}`}
        className="space-y-5"
      >
        {activeTab === 'publication' ? (
          <PublicationSummaryPanel preview={fixtureData.publicationPreview} />
        ) : null}

        {activeItem ? (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <BrochureEvidencePane item={activeItem} />

            <section className="flex flex-col gap-4 rounded-2xl border border-line-2 bg-surface p-4 sm:p-5">
              {queueItems.length > 1 ? (
                <div className="flex flex-wrap gap-2">
                  {queueItems.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      onClick={() =>
                        setSelectedItemByQueue((prev) => ({ ...prev, [activeTab]: entry.id }))
                      }
                      className={cn(
                        'min-h-[44px] rounded-xl border px-3 text-xs font-bold',
                        entry.id === activeItem.id
                          ? 'border-berry bg-berry-soft text-berry-deep'
                          : 'border-line-control bg-surface text-ink'
                      )}
                    >
                      {entry.id}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="font-display text-lg font-bold text-ink">{activeItem.title}</h2>
                {activeDispositionKey ? (
                  <span className="rounded-lg bg-emerald-soft px-2.5 py-1 text-xs font-bold text-emerald-ink">
                    {t(activeDispositionKey)}
                  </span>
                ) : null}
              </div>

              {/* Raw JSON vs Normalized Diff */}
              <div className="space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-3">
                  {t('admin.rawVsNormalized')}
                </h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <pre className="overflow-x-auto rounded-xl border border-line bg-dark p-3 text-xs text-ink-on-dark">
                    {JSON.stringify(activeItem.rawModelJson, null, 2)}
                  </pre>

                  <dl className="space-y-1.5 rounded-xl border border-line bg-surface-2/70 p-3 text-xs">
                    {Object.entries(activeItem.normalizedFields).map(([key, val]) => (
                      <div key={key} className="flex items-baseline justify-between gap-2">
                        <dt className="font-bold text-ink-2">{key}</dt>
                        <dd className="font-mono font-semibold text-ink">
                          {formatNormalizedValue(val)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>

              {/* Candidate Identity Comparison */}
              {activeItem.candidateIdentities.length > 0 ? (
                <div className="space-y-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-3">
                    {t('admin.candidateIdentity')}
                  </h3>
                  <div className="space-y-2">
                    {activeItem.candidateIdentities.map((cand) => (
                      <div
                        key={cand.productId}
                        className="rounded-xl border border-line-2 bg-bg p-3 text-sm"
                      >
                        <p className="font-bold text-ink">
                          {cand.brand ? `${cand.brand} · ` : ''}
                          {cand.name}
                          {cand.sizeLabel ? ` (${cand.sizeLabel})` : ''}
                        </p>
                        <p className="mt-1 text-xs font-semibold text-warn-ink">
                          {cand.confidenceLabel}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Per-item explicit disposition controls */}
              <div className="mt-auto flex flex-wrap gap-2 border-t border-line pt-4">
                {actions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    onClick={() =>
                      setDispositionByItem((prev) => ({
                        ...prev,
                        [activeItem.id]: action.labelKey,
                      }))
                    }
                    className={cn(
                      'inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 text-xs font-bold transition-colors',
                      action.tone === 'primary' && 'bg-berry text-white hover:bg-berry-deep',
                      action.tone === 'secondary' &&
                        'border border-line-control bg-surface text-ink hover:bg-surface-2',
                      action.tone === 'danger' &&
                        'border border-danger/30 bg-danger-soft text-danger hover:bg-berry-soft'
                    )}
                  >
                    {t(action.labelKey)}
                  </button>
                ))}
              </div>
            </section>
          </div>
        ) : null}
      </div>
    </div>
  )
}
