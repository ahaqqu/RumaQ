import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import {
  ArrowLeftRight,
  CircleHelp,
  Download,
  ExternalLink,
  LogOut,
  ShieldCheck,
  Trash2,
  Upload,
  WifiOff,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { ModalDialog } from '../../components/ModalDialog'
import { classifyApiError } from '../../components/StatePanel'
import type { AppLocale } from '../../i18n'
import {
  accountMeQueryOptions,
  accountSettingsQueryKey,
  accountSettingsQueryOptions,
  isSavedAccountSettings,
  type AccountSettingsDto,
} from '../../lib/account-queries'
import { ApiError, apiRequest } from '../../lib/api-client'
import { cn } from '../../lib/cn'
import { setCardMode, useCardMode } from '../../lib/card-mode'
import { setMemberPreference, useIsMember } from '../../lib/member-preference'
import { GUEST_IMPORT_TRIGGER_EVENT, useGuestStore } from '../../lib/guest-store'
import { clearLocalDeviceData } from '../../lib/local-device-data'
import { publicMetaQueryOptions } from '../../lib/public-queries'
import { SignInEntryCard, buildAutqSignInUrl, performClientSignOut } from '../auth'
import { InstallPrompt } from '../pwa'
import { HouseholdModulesCard, triggerJsonDownload } from './HouseholdModulesCard'

export interface ProfilePageProps {
  onOpenImportPreview?: () => void
}

export function ProfilePage({ onOpenImportPreview }: ProfilePageProps) {
  const { i18n, t } = useTranslation()
  const isMember = useIsMember()
  const cardMode = useCardMode()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const { regionId, setRegionId, setLocale, resetSessionState, activeFixture } = useAppShell()
  const queryClient = useQueryClient()

  const { store: guestStore, hasData: hasLocalGuestData } = useGuestStore()
  const [clearLocalOpen, setClearLocalOpen] = useState(false)
  const [signOutClearOpen, setSignOutClearOpen] = useState(false)
  const [helpDialog, setHelpDialog] = useState<'member' | 'cardMode' | null>(null)
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'info' | 'error'
    text: string
  } | null>(null)
  const [exportPending, setExportPending] = useState(false)

  const meQuery = useQuery(accountMeQueryOptions())
  const me = meQuery.data ?? null
  const isSignedIn = me !== null
  const isAdmin = Boolean(me?.roles.includes('admin'))

  const settingsQuery = useQuery({
    ...accountSettingsQueryOptions(),
    enabled: isSignedIn,
  })

  const metaQuery = useQuery({
    // Profile's region select reads meta live; it does not seed the offline
    // Home/Promos snapshot, so Clear local device data cannot be repopulated
    // by a background meta refetch on this page (#1249, #1130, #1141).
    ...publicMetaQueryOptions(undefined, { persistSnapshot: false }),
    staleTime: 60_000,
  })

  const regions = metaQuery.data?.retailers.flatMap((r) => r.regions) ?? []

  const isOffline =
    activeFixture === 'offline' ||
    (typeof navigator !== 'undefined' && navigator.onLine === false) ||
    (meQuery.isError && classifyApiError(meQuery.error) === 'offline')

  const patchSettingsMutation = useMutation({
    mutationFn: async (input: {
      locale?: AppLocale
      retailerRegionId?: string | null
      expectedVersion?: number
    }) =>
      apiRequest({
        method: 'patch',
        path: '/account/settings',
        body: input,
      }),
    onSuccess: (updated: AccountSettingsDto) => {
      queryClient.setQueryData(accountSettingsQueryKey, updated)
    },
  })

  const logoutMutation = useMutation({
    mutationFn: async (opts: { clearGuestData: boolean }) => {
      await performClientSignOut({
        queryClient,
        shell: { resetSessionState },
        clearGuestData: opts.clearGuestData,
      })
      return opts
    },
    onSuccess: ({ clearGuestData }) => {
      setSignOutClearOpen(false)
      setStatusMessage({
        kind: 'info',
        text: clearGuestData
          ? locale === 'en'
            ? "Logged out and cleared this device's data."
            : 'Berhasil logout dan menghapus data perangkat ini.'
          : locale === 'en'
            ? 'Logged out.'
            : 'Berhasil logout.',
      })
    },
    onError: () => {
      setSignOutClearOpen(false)
      setStatusMessage({
        kind: 'error',
        text:
          locale === 'en'
            ? 'Could not log out right now. Please try again.'
            : 'Belum dapat logout saat ini. Coba lagi.',
      })
    },
  })

  // GET /account/settings returns default placeholders with version 0 and no
  // updatedAt when the account has no saved row; fall back to the shell's
  // current locale/region instead of letting those defaults hide guest choices.
  const savedSettings =
    isSignedIn && settingsQuery.data && isSavedAccountSettings(settingsQuery.data)
      ? settingsQuery.data
      : null
  const effectiveLocale: AppLocale = savedSettings ? savedSettings.locale : locale
  const effectiveRegionId: string = savedSettings
    ? (savedSettings.retailerRegionId ?? '')
    : (regionId ?? '')
  const settingsResolved = settingsQuery.data !== undefined

  const handleLanguageChange = async (nextLocale: AppLocale) => {
    setStatusMessage(null)
    if (isSignedIn) {
      try {
        await patchSettingsMutation.mutateAsync({
          locale: nextLocale,
          // Once /account/settings has resolved (including the version-0
          // placeholder), send the full effective pair: the first save after
          // the placeholder would otherwise let the server insert defaults
          // for omitted fields (locale 'id', retailerRegionId null) and reset
          // the untouched guest preference (#1316 A1). While the query is
          // pending or errored the effective region is a shell/guest fallback,
          // so omitting it avoids overwriting saved server preferences without
          // a version guard (#1316 C1).
          ...(settingsResolved ? { retailerRegionId: effectiveRegionId || null } : {}),
          expectedVersion: settingsQuery.data?.version,
        })
        setLocale(nextLocale, { persistGuest: false })
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          await queryClient.invalidateQueries({ queryKey: accountSettingsQueryKey })
        }
        setStatusMessage({
          kind: 'error',
          text:
            nextLocale === 'en'
              ? 'Could not save language preference.'
              : 'Gagal menyimpan pilihan bahasa.',
        })
      }
      return
    }
    setLocale(nextLocale)
  }

  const handleRegionChange = async (nextRegionRaw: string) => {
    const nextRegion = nextRegionRaw || null
    setStatusMessage(null)
    if (isSignedIn) {
      try {
        await patchSettingsMutation.mutateAsync({
          retailerRegionId: nextRegion,
          // Same pending/failed-settings guard as the language save: only
          // send the untouched locale once the server pair is known (#1316 C1).
          ...(settingsResolved ? { locale: effectiveLocale } : {}),
          expectedVersion: settingsQuery.data?.version,
        })
        setRegionId(nextRegion, { persistGuest: false })
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          await queryClient.invalidateQueries({ queryKey: accountSettingsQueryKey })
        }
        setStatusMessage({
          kind: 'error',
          text:
            locale === 'en'
              ? 'Could not save region preference.'
              : 'Gagal menyimpan pilihan wilayah.',
        })
      }
      return
    }
    setRegionId(nextRegion)
  }

  const handleExportAccount = async () => {
    setStatusMessage(null)
    setExportPending(true)
    try {
      const payload = await apiRequest({
        method: 'get',
        path: '/account/export',
      })
      triggerJsonDownload('rumaq-account-export.json', payload)
    } catch {
      setStatusMessage({
        kind: 'error',
        text:
          locale === 'en'
            ? 'Failed to export account data. Try again.'
            : 'Gagal mengekspor data akun. Coba lagi.',
      })
    } finally {
      setExportPending(false)
    }
  }

  const handleOpenImport = () => {
    if (onOpenImportPreview) {
      onOpenImportPreview()
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(GUEST_IMPORT_TRIGGER_EVENT))
    }
  }

  const handleConfirmClearLocal = () => {
    clearLocalDeviceData()
    setClearLocalOpen(false)
    setStatusMessage({
      kind: 'info',
      text:
        locale === 'en'
          ? "This device's data has been cleared."
          : 'Data perangkat ini telah dihapus.',
    })
  }

  const localWatchCount = guestStore.watchlistItems.length
  const localShoppingCount = guestStore.shoppingList.items.length
  const localWatchesText = t('profile.clearLocalWatches', { count: localWatchCount })
  const localItemsText = t('profile.clearLocalItems', { count: localShoppingCount })

  return (
    <div className="space-y-6">
      {/* The bottom tab already labels this page, so the title block stays
          screen-reader-only at every width (owner refinement 2026-12-27). */}
      <header className="sr-only space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight text-a1-cream sm:text-3xl">
          {t('profile.title')}
        </h1>
        <p className="text-sm text-a1-muted">{t('profile.subtitle')}</p>
      </header>

      {isOffline ? (
        <div
          role="status"
          className="a1-focus-light flex items-start gap-2.5 rounded-xl border border-warn-ink/30 bg-warn-soft px-4 py-3 text-sm font-semibold text-warn-ink"
        >
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('states.offline.body')}</span>
        </div>
      ) : null}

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

      {isSignedIn && me ? (
        <>
          {/* Signed-in identity card (owner refinement 2026-12-30: the
              emerald "synced" pill became a plain "Akun" title to match the
              other panel headings). */}
          <section className="a1-panel rounded-2xl p-5 text-ink">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <h2 className="font-display text-lg font-bold text-ink">
                  {t('profile.accountCardTitle')}
                </h2>
                <p className="text-sm font-semibold text-ink-2">{me.email ?? me.user_id}</p>
              </div>

              <div className="flex flex-wrap gap-2.5">
                {/* Switch account (#1218): opens the sign-in flow with
                    prompt=select_account so the provider shows its account
                    picker. It is a plain navigation link, so no logout runs
                    first and the current RumaQ session stays as it is until
                    the callback replaces it. return_to=/profile is the
                    completed-flow landing only: a cancelled Google chooser
                    never reaches RumaQ's callback (it handles code returns
                    alone), so where a cancel lands is the provider's call.
                    Owner refinement 2026-12-30: rare action — neutral outline
                    like the Ekspor data button instead of the gold CTA. */}
                <a
                  href={buildAutqSignInUrl('/profile', { prompt: 'select_account' })}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink transition-colors hover:bg-surface-2"
                >
                  <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                  <span>{t('profile.switchAccount')}</span>
                </a>
                {/* Logout wears the shared dark secondary control (espresso +
                    gold hairline + cream), like the admin entry below, instead
                    of the off-theme white outline (owner refinement
                    2026-12-27). */}
                <button
                  type="button"
                  disabled={logoutMutation.isPending}
                  onClick={() => {
                    logoutMutation.mutate({ clearGuestData: false })
                  }}
                  className="a1-secondary-cta inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-a1-cream"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  <span>{t('profile.signOut')}</span>
                </button>
              </div>
            </div>
          </section>

          {/* Pending local guest data check */}
          {hasLocalGuestData ? (
            <section className="a1-panel rounded-2xl border-a1-gold-line-strong p-5 text-ink">
              <h2 className="font-display text-lg font-bold text-gold-ink">
                {t('profile.pendingLocalTitle')}
              </h2>
              <p className="mt-1 text-sm text-ink">
                {t('profile.pendingLocalBody', {
                  watches: localWatchCount,
                  items: localShoppingCount,
                })}
              </p>
              <div className="mt-4 flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={handleOpenImport}
                  className="a1-gold-cta inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-a1-espresso"
                >
                  <Upload className="h-4 w-4" aria-hidden="true" />
                  <span>{t('profile.importLocalCta')}</span>
                </button>
              </div>
            </section>
          ) : null}

          {/* Install hint below the signed-in account card (#1142). */}
          <InstallPrompt surface="profile" />
        </>
      ) : (
        /* Merged Guest Mode + AutQ sign-in card (owner refinement 2026-12-27):
           one porcelain .a1-panel combining the local-device summary and the
           sign-in block, with no "continue without login" detour on Profile. */
        <>
          {/* Guest install hint sits between the header/offline banner and the
              guest card (#1142). */}
          <InstallPrompt surface="profile" />
          <SignInEntryCard tone="a1" showContinueGuest={false} />
        </>
      )}

      {/* Preferences (Region, Language, Price type & Card view) */}
      <section className="a1-panel @container space-y-4 rounded-2xl p-5 text-ink">
        <h2 className="font-display text-lg font-bold text-ink">{t('profile.preferencesTitle')}</h2>

        {/* The shell stays capped at 520px until the adaptive desktop layout (#1044);
            size the two-column grid from the card's own width so the segmented labels
            never wrap in a narrow column. In the current 520px column every control
            (including Card view, #1105) gets its own full-width row at 320–390. */}
        <div className="grid gap-4 @2xl:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="profile-region-select" className="block text-xs font-bold text-ink-2">
              {t('profile.regionLabel')}
            </label>
            <select
              id="profile-region-select"
              value={effectiveRegionId}
              disabled={patchSettingsMutation.isPending}
              onChange={(e) => {
                void handleRegionChange(e.target.value)
              }}
              className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-sm font-semibold text-ink"
            >
              <option value="">{t('nav.allRegions')}</option>
              {regions.map((region) => (
                <option key={region.id} value={region.id}>
                  {region.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <span className="block text-xs font-bold text-ink-2">{t('profile.languageLabel')}</span>
            <div role="group" aria-label={t('profile.languageLabel')} className="flex gap-2">
              <button
                type="button"
                aria-pressed={effectiveLocale === 'id'}
                disabled={patchSettingsMutation.isPending}
                onClick={() => {
                  void handleLanguageChange('id')
                }}
                className={cn(
                  'inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border px-3 text-sm font-bold sm:whitespace-nowrap',
                  effectiveLocale === 'id'
                    ? 'a1-berry-cta border-berry text-white'
                    : 'border-line-control bg-surface text-ink transition-colors hover:bg-surface-2'
                )}
              >
                Bahasa Indonesia
              </button>
              <button
                type="button"
                aria-pressed={effectiveLocale === 'en'}
                disabled={patchSettingsMutation.isPending}
                onClick={() => {
                  void handleLanguageChange('en')
                }}
                className={cn(
                  'inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border px-3 text-sm font-bold sm:whitespace-nowrap',
                  effectiveLocale === 'en'
                    ? 'a1-berry-cta border-berry text-white'
                    : 'border-line-control bg-surface text-ink transition-colors hover:bg-surface-2'
                )}
              >
                English
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1">
              <span className="text-xs font-bold text-ink-2">{t('profile.memberLabel')}</span>
              {/* Compact help control (owner refinement 2026-12-30): 24px
                  visual inside the standard 44px hit box via the `after`
                  pseudo, so the label row no longer inflates to 44px and the
                  gap to the segmented buttons matches the Bahasa row. */}
              <button
                type="button"
                aria-label={t('profile.memberHelpAria')}
                onClick={() => setHelpDialog('member')}
                className="relative inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors after:absolute after:-inset-2.5 after:content-[''] hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry"
              >
                <CircleHelp className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <div role="group" aria-label={t('profile.memberLabel')} className="flex gap-2">
              <button
                type="button"
                aria-pressed={isMember}
                onClick={() => setMemberPreference(true)}
                className={cn(
                  'inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border px-3 text-sm font-bold sm:whitespace-nowrap',
                  isMember
                    ? 'a1-berry-cta border-berry text-white'
                    : 'border-line-control bg-surface text-ink transition-colors hover:bg-surface-2'
                )}
              >
                {t('profile.memberOn')}
              </button>
              <button
                type="button"
                aria-pressed={!isMember}
                onClick={() => setMemberPreference(false)}
                className={cn(
                  'inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border px-3 text-sm font-bold sm:whitespace-nowrap',
                  !isMember
                    ? 'a1-berry-cta border-berry text-white'
                    : 'border-line-control bg-surface text-ink transition-colors hover:bg-surface-2'
                )}
              >
                {t('profile.memberOff')}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1">
              <span className="text-xs font-bold text-ink-2">{t('profile.cardModeLabel')}</span>
              {/* Compact help control — same 24px/44px hit-box pattern as the
                  Tipe harga row (owner refinement 2026-12-30). */}
              <button
                type="button"
                aria-label={t('profile.cardModeHelpAria')}
                onClick={() => setHelpDialog('cardMode')}
                className="relative inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors after:absolute after:-inset-2.5 after:content-[''] hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-berry"
              >
                <CircleHelp className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <div role="group" aria-label={t('profile.cardModeLabel')} className="flex gap-2">
              <button
                type="button"
                aria-pressed={cardMode === 'image'}
                onClick={() => setCardMode('image')}
                className={cn(
                  'inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border px-3 text-sm font-bold sm:whitespace-nowrap',
                  cardMode === 'image'
                    ? 'a1-berry-cta border-berry text-white'
                    : 'border-line-control bg-surface text-ink transition-colors hover:bg-surface-2'
                )}
              >
                {t('profile.cardModeImage')}
              </button>
              <button
                type="button"
                aria-pressed={cardMode === 'compact'}
                onClick={() => setCardMode('compact')}
                className={cn(
                  'inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border px-3 text-sm font-bold sm:whitespace-nowrap',
                  cardMode === 'compact'
                    ? 'a1-berry-cta border-berry text-white'
                    : 'border-line-control bg-surface text-ink transition-colors hover:bg-surface-2'
                )}
              >
                {t('profile.cardModeCompact')}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Optional Household Modules (signed-in only) */}
      {isSignedIn ? <HouseholdModulesCard /> : null}

      {/* Admin entry (owner refinement 2026-12-30: titled section, and the
          account export moved to the Privasi section). */}
      {isSignedIn && isAdmin ? (
        <section className="a1-panel space-y-3 rounded-2xl p-5 text-ink">
          <h2 className="font-display text-lg font-bold text-ink">
            {t('profile.adminSectionTitle')}
          </h2>
          <div className="flex flex-wrap gap-3">
            <Link
              to="/admin/review"
              className="a1-secondary-cta inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-a1-cream"
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              <span>{t('profile.adminEntryCta')}</span>
            </Link>
          </div>
        </section>
      ) : null}

      {/* Transparency & Credits. Account export (signed-in) and guest
          local-data hygiene sit on their own rows below the Privasi/Kredit
          buttons (owner refinement 2026-12-30). */}
      <section className="a1-panel space-y-3 rounded-2xl p-5 text-ink">
        <h2 className="font-display text-lg font-bold text-ink">
          {t('profile.transparencyTitle')}
        </h2>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-3">
            <Link
              to="/privacy"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
            >
              <span>{t('nav.privacy')}</span>
              <ExternalLink className="h-3.5 w-3.5 text-ink-3" aria-hidden="true" />
            </Link>
            <Link
              to="/credits"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
            >
              <span>{t('nav.credits')}</span>
              <ExternalLink className="h-3.5 w-3.5 text-ink-3" aria-hidden="true" />
            </Link>
          </div>
          {isSignedIn ? (
            <button
              type="button"
              disabled={exportPending}
              onClick={() => {
                void handleExportAccount()
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2 disabled:opacity-60"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{t('profile.exportAccountCta')}</span>
            </button>
          ) : null}
          {/* Destructive data removal is the last row of the Privacy section
              (owner refinement 2026-12-30): parked away from the daily
              controls so it is never tapped by accident. Signed-in users keep
              the clear-without-logout path (#1249) next to the combined
              log-out-and-clear; guests get the device-only clear. */}
          {!isSignedIn ? (
            <button
              type="button"
              onClick={() => setClearLocalOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-berry/20 bg-berry-soft px-4 text-sm font-bold text-berry-deep hover:bg-berry-soft/80"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>{t('profile.clearLocalCta')}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setClearLocalOpen(true)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-berry/20 bg-berry-soft px-4 text-sm font-bold text-berry-deep hover:bg-berry-soft/80"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>{t('profile.clearLocalCta')}</span>
              </button>
              <button
                type="button"
                disabled={logoutMutation.isPending}
                onClick={() => setSignOutClearOpen(true)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-berry/20 bg-berry-soft px-4 text-sm font-bold text-berry-deep hover:bg-berry-soft/80 disabled:opacity-60"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span>{t('profile.signOutClearLocal')}</span>
              </button>
            </>
          )}
        </div>
      </section>

      {/* Setting explanation popup (owner refinement 2026-12-27): replaces the
          inline helper paragraphs with tappable question-mark labels. */}
      <ModalDialog
        tone="a1"
        open={helpDialog !== null}
        onClose={() => setHelpDialog(null)}
        title={
          helpDialog === 'member'
            ? t('profile.memberLabel')
            : helpDialog === 'cardMode'
              ? t('profile.cardModeLabel')
              : ''
        }
        description={
          helpDialog === 'member'
            ? t('profile.memberHint')
            : helpDialog === 'cardMode'
              ? t('profile.cardModeHint')
              : undefined
        }
      >
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setHelpDialog(null)}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
          >
            {t('common.close')}
          </button>
        </div>
      </ModalDialog>

      {/* Shared-device log out and clear device data confirmation modal */}
      <ModalDialog
        tone="a1"
        open={signOutClearOpen}
        onClose={() => setSignOutClearOpen(false)}
        closeDisabled={logoutMutation.isPending}
        title={t('profile.signOutClearLocalTitle')}
        description={t('profile.clearLocalBody', {
          watches: localWatchesText,
          items: localItemsText,
        })}
      >
        <div className="flex flex-wrap justify-end gap-2.5">
          <button
            type="button"
            disabled={logoutMutation.isPending}
            onClick={() => setSignOutClearOpen(false)}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2 disabled:opacity-60"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={logoutMutation.isPending}
            onClick={() => {
              logoutMutation.mutate({ clearGuestData: true })
            }}
            className="inline-flex min-h-[44px] items-center rounded-xl bg-danger px-4 text-sm font-bold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('profile.signOutClearLocalConfirm')}
          </button>
        </div>
      </ModalDialog>

      {/* Clear device data confirmation modal */}
      <ModalDialog
        tone="a1"
        open={clearLocalOpen}
        onClose={() => setClearLocalOpen(false)}
        title={t('profile.clearLocalTitle')}
        description={t('profile.clearLocalBody', {
          watches: localWatchesText,
          items: localItemsText,
        })}
      >
        <div className="flex flex-wrap justify-end gap-2.5">
          <button
            type="button"
            onClick={() => setClearLocalOpen(false)}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={handleConfirmClearLocal}
            className="inline-flex min-h-[44px] items-center rounded-xl bg-danger px-4 text-sm font-bold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t('profile.clearLocalConfirm')}
          </button>
        </div>
      </ModalDialog>
    </div>
  )
}
