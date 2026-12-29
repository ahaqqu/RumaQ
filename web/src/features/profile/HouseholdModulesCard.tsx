import { useId, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { ArrowRight, Download, Lock, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import { ApiError } from '../../lib/api-client'
import { cn } from '../../lib/cn'
import {
  buildHouseholdExportFilename,
  canManageHouseholdModules,
  householdQueryKey,
  householdQueryOptions,
  useExportHouseholdModule,
  usePurgeHouseholdModule,
  useToggleHouseholdModule,
  type HouseholdModuleDto,
  type HouseholdModuleKey,
} from '../../lib/household-queries'

export function triggerJsonDownload(filename: string, data: unknown): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return
  }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

interface ModulePresentation {
  titleKey: string
  descriptionKey: string
  openCtaKey: string
  /** Optional lifecycle notice shown beside the module title (e.g. Experimental). */
  badgeKey?: string
  href: string
}

const MODULE_PRESENTATION: Readonly<Partial<Record<string, ModulePresentation>>> = {
  pantry: {
    titleKey: 'household.modules.pantry.title',
    descriptionKey: 'household.modules.pantry.description',
    openCtaKey: 'household.modules.pantry.openCta',
    badgeKey: 'household.modules.pantry.experimental',
    href: '/household/pantry',
  },
}

function getModulePresentation(moduleKey: string): ModulePresentation | null {
  return Object.prototype.hasOwnProperty.call(MODULE_PRESENTATION, moduleKey)
    ? (MODULE_PRESENTATION[moduleKey] ?? null)
    : null
}

export interface HouseholdModulesCardProps {
  className?: string
}

/**
 * Signed-in /profile card for optional household modules (Milestone 8.1).
 * Renders only registered shipped modules returned by GET /account/household.
 */
export function HouseholdModulesCard({ className }: HouseholdModulesCardProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const confirmInputId = useId()
  const disableCheckboxId = useId()

  const householdQuery = useQuery(householdQueryOptions())
  const toggleMutation = useToggleHouseholdModule()
  const exportMutation = useExportHouseholdModule()
  const purgeMutation = usePurgeHouseholdModule()

  const [disableTarget, setDisableTarget] = useState<HouseholdModuleDto | null>(null)
  const [purgeTarget, setPurgeTarget] = useState<HouseholdModuleDto | null>(null)
  const [confirmText, setConfirmText] = useState('')
  const [disableAfterPurge, setDisableAfterPurge] = useState(false)
  const [purgeError, setPurgeError] = useState<string | null>(null)
  const [activeExportKey, setActiveExportKey] = useState<HouseholdModuleKey | null>(null)
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'info' | 'error'
    text: string
  } | null>(null)

  const handleCloseDisableModal = () => {
    if (toggleMutation.isPending) {
      return
    }
    setDisableTarget(null)
  }

  const handleOpenPurgeModal = (mod: HouseholdModuleDto) => {
    setStatusMessage(null)
    setPurgeError(null)
    setConfirmText('')
    setDisableAfterPurge(false)
    setPurgeTarget(mod)
  }

  const handleClosePurgeModal = () => {
    if (purgeMutation.isPending) {
      return
    }
    setPurgeTarget(null)
    setPurgeError(null)
    setConfirmText('')
    setDisableAfterPurge(false)
  }

  const getModuleTitle = (moduleKey: string): string => {
    const presentation = getModulePresentation(moduleKey)
    return presentation ? t(presentation.titleKey) : moduleKey
  }

  const handleEnableModule = async (mod: HouseholdModuleDto) => {
    setStatusMessage(null)
    const moduleTitle = getModuleTitle(mod.moduleKey)
    try {
      await toggleMutation.mutateAsync({
        moduleKey: mod.moduleKey,
        enabled: true,
        expectedVersion: mod.version,
      })
      setStatusMessage({
        kind: 'info',
        text: t('household.statusEnabled', { module: moduleTitle }),
      })
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await queryClient.invalidateQueries({ queryKey: householdQueryKey })
        setStatusMessage({ kind: 'error', text: t('household.errorConflict') })
        return
      }
      if (error instanceof ApiError && error.status === 403) {
        await queryClient.invalidateQueries({ queryKey: householdQueryKey })
        setStatusMessage({ kind: 'error', text: t('household.errorForbidden') })
        return
      }
      setStatusMessage({ kind: 'error', text: t('household.errorToggle') })
    }
  }

  const handleConfirmDisable = async () => {
    if (!disableTarget) {
      return
    }
    const target = disableTarget
    const moduleTitle = getModuleTitle(target.moduleKey)
    setStatusMessage(null)
    try {
      await toggleMutation.mutateAsync({
        moduleKey: target.moduleKey,
        enabled: false,
        expectedVersion: target.version,
      })
      setDisableTarget(null)
      setStatusMessage({
        kind: 'info',
        text: t('household.statusDisabled', { module: moduleTitle }),
      })
    } catch (error) {
      setDisableTarget(null)
      if (error instanceof ApiError && error.status === 409) {
        await queryClient.invalidateQueries({ queryKey: householdQueryKey })
        setStatusMessage({ kind: 'error', text: t('household.errorConflict') })
        return
      }
      if (error instanceof ApiError && error.status === 403) {
        await queryClient.invalidateQueries({ queryKey: householdQueryKey })
        setStatusMessage({ kind: 'error', text: t('household.errorForbidden') })
        return
      }
      setStatusMessage({ kind: 'error', text: t('household.errorToggle') })
    }
  }

  const handleExportModule = async (mod: HouseholdModuleDto) => {
    setStatusMessage(null)
    setActiveExportKey(mod.moduleKey)
    const moduleTitle = getModuleTitle(mod.moduleKey)
    try {
      const { payload } = await exportMutation.mutateAsync(mod.moduleKey)
      const filename = buildHouseholdExportFilename(mod.moduleKey, payload.exportedAt)
      triggerJsonDownload(filename, payload)
      setStatusMessage({
        kind: 'info',
        text: t('household.statusExported', { module: moduleTitle, filename }),
      })
    } catch {
      setStatusMessage({ kind: 'error', text: t('household.errorExport') })
    } finally {
      setActiveExportKey(null)
    }
  }

  const handleConfirmPurge = async () => {
    if (!purgeTarget) {
      return
    }
    const target = purgeTarget
    const moduleTitle = getModuleTitle(target.moduleKey)
    const shouldDisable = target.enabled ? disableAfterPurge : false
    setStatusMessage(null)
    setPurgeError(null)
    try {
      const receipt = await purgeMutation.mutateAsync({
        moduleKey: target.moduleKey,
        confirmModuleKey: target.moduleKey,
        confirmText: confirmText.trim(),
        disableAfterPurge: shouldDisable,
      })
      setPurgeTarget(null)
      setPurgeError(null)
      setConfirmText('')
      setDisableAfterPurge(false)
      setStatusMessage({
        kind: 'info',
        text: shouldDisable
          ? t('household.statusPurgedAndDisabled', {
              module: moduleTitle,
              count: receipt.deletedCount,
            })
          : t('household.statusPurged', {
              module: moduleTitle,
              count: receipt.deletedCount,
            }),
      })
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await queryClient.invalidateQueries({ queryKey: householdQueryKey })
        setPurgeError(t('household.errorConflict'))
        return
      }
      if (error instanceof ApiError && error.status === 403) {
        await queryClient.invalidateQueries({ queryKey: householdQueryKey })
        setPurgeError(t('household.errorForbidden'))
        return
      }
      setPurgeError(t('household.errorPurge'))
    }
  }

  const household = householdQuery.data?.household ?? null
  const modules = householdQuery.data?.modules ?? []
  const visibleModules = modules
    .map((mod) => ({ mod, presentation: getModulePresentation(mod.moduleKey) }))
    .filter(
      (entry): entry is { mod: HouseholdModuleDto; presentation: ModulePresentation } =>
        entry.presentation !== null
    )
  const canManage = household ? canManageHouseholdModules(household.role) : false
  const isMutationBusy = toggleMutation.isPending || purgeMutation.isPending
  const isPurgeConfirmed =
    purgeTarget !== null && confirmText.trim().toLowerCase() === purgeTarget.moduleKey

  return (
    <section
      id="household-modules"
      aria-labelledby="household-modules-heading"
      className={cn('a1-panel space-y-4 rounded-2xl p-5 text-ink', className)}
    >
      {/* Plain title like every other Profile section (no icon — owner review
          2026-12-27) and no household-name chip; the full "Modul Rumah
          Tangga (Opsional)" title stays on /household. */}
      <div className="space-y-1">
        <h2 id="household-modules-heading" className="font-display text-lg font-bold text-ink">
          {t('household.cardTitle')}
        </h2>
        <p className="text-sm text-ink-2">{t('household.subtitle')}</p>
      </div>

      <div aria-live="polite" aria-atomic="true" className="empty:hidden">
        {statusMessage ? (
          <div
            role={statusMessage.kind === 'error' ? 'alert' : 'status'}
            className={cn(
              'a1-focus-light rounded-xl border px-4 py-3 text-sm font-semibold',
              statusMessage.kind === 'error'
                ? 'border-danger/30 bg-danger-soft text-danger'
                : 'border-emerald-ink/25 bg-emerald-soft text-emerald-ink'
            )}
          >
            {statusMessage.text}
          </div>
        ) : null}
      </div>

      {householdQuery.isPending ? (
        <div aria-busy="true" role="status" className="py-2 text-sm font-semibold text-ink-2">
          {t('household.loading')}
        </div>
      ) : householdQuery.isError ? (
        <StatePanel
          state={classifyApiError(householdQuery.error)}
          onRetry={() => void householdQuery.refetch()}
        />
      ) : (
        <>
          {!canManage && household ? (
            <div
              role="note"
              className="flex items-start gap-2.5 rounded-xl border border-a1-gold-line-soft bg-bg px-4 py-3 text-xs font-semibold text-ink-2"
            >
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-gold-ink" aria-hidden="true" />
              <span>{t('household.readOnlyHint')}</span>
            </div>
          ) : null}

          {visibleModules.length === 0 ? (
            <p className="rounded-xl border border-a1-gold-line-soft bg-bg px-4 py-3 text-sm text-ink-2">
              {t('household.empty')}
            </p>
          ) : (
            <ul className="space-y-3">
              {visibleModules.map(({ mod, presentation }) => {
                const moduleTitle = t(presentation.titleKey)
                const showDataControls = mod.enabled || mod.retainedItemCount > 0
                const isExporting = activeExportKey === mod.moduleKey && exportMutation.isPending

                return (
                  <li
                    key={mod.moduleKey}
                    className="space-y-3 rounded-xl border border-a1-gold-line-mid bg-bg p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-display text-base font-bold text-ink">
                            {moduleTitle}
                          </h3>
                          {presentation.badgeKey ? (
                            <span
                              data-testid="module-experimental-badge"
                              className="inline-flex items-center rounded-full border border-warn-ink/20 bg-warn-soft px-2.5 py-0.5 text-xs font-bold text-warn-ink"
                            >
                              {t(presentation.badgeKey)}
                            </span>
                          ) : null}
                          <span
                            className={cn(
                              'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold',
                              mod.enabled ? 'bg-gold-soft text-gold-ink' : 'bg-surface-2 text-ink-2'
                            )}
                          >
                            {mod.enabled
                              ? t('household.statusActive')
                              : t('household.statusInactive')}
                          </span>
                          {mod.retainedItemCount > 0 ? (
                            <span className="inline-flex items-center rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-bold tabular-nums text-ink-2">
                              {t('household.retainedCount', { count: mod.retainedItemCount })}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-sm text-ink-2">{t(presentation.descriptionKey)}</p>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={mod.enabled}
                        aria-label={t('household.toggleAriaLabel', { module: moduleTitle })}
                        disabled={!canManage || isMutationBusy}
                        onClick={() => {
                          if (mod.enabled) {
                            setStatusMessage(null)
                            setDisableTarget(mod)
                          } else {
                            void handleEnableModule(mod)
                          }
                        }}
                        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl p-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {/* In theme (owner review 2026-12-27): the v1 emerald
                            track was off-palette; ON is the brand gold ramp
                            every gold button uses, OFF stays the neutral
                            control. */}
                        <span
                          aria-hidden="true"
                          className={cn(
                            'relative inline-flex h-7 w-12 items-center rounded-full border transition-colors',
                            mod.enabled
                              ? 'border-gold-ink/20 bg-gold bg-[image:var(--a1-gold-button)]'
                              : 'border-line-control bg-surface-2'
                          )}
                        >
                          <span
                            className={cn(
                              'inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform',
                              mod.enabled ? 'translate-x-6' : 'translate-x-1'
                            )}
                          />
                        </span>
                      </button>
                    </div>

                    {mod.enabled ? (
                      <div>
                        <Link
                          to={presentation.href}
                          className="a1-gold-cta inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-a1-espresso"
                        >
                          <span>{t(presentation.openCtaKey)}</span>
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </Link>
                      </div>
                    ) : null}

                    {showDataControls ? (
                      <div className="flex flex-wrap gap-2.5 border-t border-a1-gold-line-mid pt-3">
                        <button
                          type="button"
                          aria-busy={isExporting || undefined}
                          disabled={isExporting || exportMutation.isPending}
                          onClick={() => {
                            void handleExportModule(mod)
                          }}
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2 disabled:opacity-60"
                        >
                          <Download className="h-4 w-4" aria-hidden="true" />
                          <span>{t('household.exportJsonCta')}</span>
                        </button>

                        <button
                          type="button"
                          disabled={!canManage || isMutationBusy}
                          onClick={() => handleOpenPurgeModal(mod)}
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-berry/20 bg-berry-soft px-4 text-sm font-bold text-berry-deep hover:bg-berry-soft/80 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                          <span>{t('household.purgeDataCta')}</span>
                        </button>
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}

      {/* Disable module confirmation dialog (retains all data) */}
      <ModalDialog
        tone="a1"
        open={disableTarget !== null}
        onClose={handleCloseDisableModal}
        closeDisabled={toggleMutation.isPending}
        title={
          disableTarget
            ? t('household.disableModalTitle', { module: getModuleTitle(disableTarget.moduleKey) })
            : ''
        }
        description={t('household.disableModalBody')}
      >
        <div className="flex flex-wrap justify-end gap-2.5">
          <button
            type="button"
            disabled={toggleMutation.isPending}
            onClick={handleCloseDisableModal}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2 disabled:opacity-60"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={toggleMutation.isPending}
            onClick={() => {
              void handleConfirmDisable()
            }}
            className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-4 text-sm font-bold text-a1-espresso"
          >
            {t('household.disableModalConfirm')}
          </button>
        </div>
      </ModalDialog>

      {/* Permanent data purge confirmation dialog (typed moduleKey required) */}
      <ModalDialog
        tone="a1"
        open={purgeTarget !== null}
        onClose={handleClosePurgeModal}
        closeDisabled={purgeMutation.isPending}
        title={
          purgeTarget
            ? t('household.purgeModalTitle', { module: getModuleTitle(purgeTarget.moduleKey) })
            : ''
        }
        description={
          purgeTarget
            ? t('household.purgeModalBody', {
                module: getModuleTitle(purgeTarget.moduleKey),
                count: purgeTarget.retainedItemCount,
              })
            : ''
        }
      >
        {purgeTarget ? (
          <div className="space-y-4">
            {purgeError ? (
              <div
                role="alert"
                className="rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm font-semibold text-danger"
              >
                {purgeError}
              </div>
            ) : null}

            <p className="rounded-xl border border-warn-ink/30 bg-warn-soft px-3.5 py-2.5 text-xs font-semibold text-warn-ink">
              {t('household.purgeExportAdvice')}
            </p>

            <div className="space-y-1.5">
              <label htmlFor={confirmInputId} className="block text-sm font-semibold text-ink">
                {t('household.purgeConfirmLabel', { key: purgeTarget.moduleKey })}
              </label>
              <input
                id={confirmInputId}
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                disabled={purgeMutation.isPending}
                value={confirmText}
                onChange={(event) => setConfirmText(event.target.value)}
                placeholder={purgeTarget.moduleKey}
                className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink disabled:opacity-60"
              />
            </div>

            {purgeTarget.enabled ? (
              <label
                htmlFor={disableCheckboxId}
                className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm font-semibold text-ink"
              >
                <input
                  id={disableCheckboxId}
                  type="checkbox"
                  disabled={purgeMutation.isPending}
                  checked={disableAfterPurge}
                  onChange={(event) => setDisableAfterPurge(event.target.checked)}
                  className="h-5 w-5 rounded border-line-control accent-berry"
                />
                <span>{t('household.purgeDisableAfterCheckbox')}</span>
              </label>
            ) : null}

            <div className="flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                disabled={purgeMutation.isPending}
                onClick={handleClosePurgeModal}
                className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2 disabled:opacity-60"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={!isPurgeConfirmed || purgeMutation.isPending}
                onClick={() => {
                  void handleConfirmPurge()
                }}
                className="inline-flex min-h-[44px] items-center rounded-xl bg-danger px-4 text-sm font-bold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t('household.purgeModalConfirm')}
              </button>
            </div>
          </div>
        ) : null}
      </ModalDialog>
    </section>
  )
}
