import { Outlet, createFileRoute, useRouterState } from '@tanstack/react-router'
import { SearchPreservingLink as Link } from '../components/SearchPreservingLink'
import { ArrowRight, Home, Settings } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { StatePanel, classifyApiError } from '../components/StatePanel'
import { useHouseholdOverview } from '../lib/household-queries'
import { useRedirectWhen, type RedirectOptions } from '../lib/use-redirect'

const MODULE_LABELS: Readonly<Partial<Record<string, { titleKey: string; href: string }>>> = {
  pantry: {
    titleKey: 'household.modules.pantry.title',
    href: '/household/pantry',
  },
}

function getModuleLabel(moduleKey: string): { titleKey: string; href: string } | null {
  return Object.prototype.hasOwnProperty.call(MODULE_LABELS, moduleKey)
    ? (MODULE_LABELS[moduleKey] ?? null)
    : null
}

export function HouseholdLayout() {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const isIndex = pathname === '/household' || pathname === '/household/'
  // /household/pantry is the Stok segment of the Belanja tab, not the Profil module index.
  const isPantry = pathname === '/household/pantry' || pathname.startsWith('/household/pantry/')

  const { account, householdQuery, enabledModules, isModuleEnabled } = useHouseholdOverview()
  const isAuthPending = account.isPending
  const isAuthError = account.isError
  const isSignedIn = account.isSignedIn
  const isHouseholdPending = isSignedIn && householdQuery.isPending
  const isHouseholdError = isSignedIn && householdQuery.isError

  // Hidden, not gated (#1319): guests and members without the relevant module
  // are redirected away instead of seeing a guest/disabled guard screen. Only
  // the two household paths drive a redirect: while a replace navigation is
  // pending the router reports the target pathname (e.g. /shopping) to the
  // still-mounted layout, which must not be mistaken for the /household index.
  const isResolved = !isAuthPending && !isAuthError && !isHouseholdPending && !isHouseholdError
  const redirectTarget: RedirectOptions | null = !isResolved
    ? null
    : isPantry
      ? isSignedIn && isModuleEnabled('pantry')
        ? null
        : { to: '/shopping' }
      : isIndex
        ? !isSignedIn
          ? { to: '/profile' }
          : enabledModules.length === 0
            ? { to: '/profile', hash: 'household-modules' }
            : null
        : null

  useRedirectWhen(redirectTarget !== null, redirectTarget ?? { to: '/shopping' })

  if (isAuthPending || isHouseholdPending) {
    return <StatePanel state="loading" />
  }

  if (isAuthError) {
    return <StatePanel state={classifyApiError(account.error)} onRetry={account.refetch} />
  }

  if (isHouseholdError) {
    return (
      <StatePanel
        state={classifyApiError(householdQuery.error)}
        onRetry={() => void householdQuery.refetch()}
      />
    )
  }

  if (redirectTarget !== null) {
    return null
  }

  if (!isIndex) {
    return isPantry && isModuleEnabled('pantry') ? <Outlet /> : null
  }

  return (
    <section className="a1-panel space-y-4 rounded-2xl p-6 text-ink">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Home className="h-5 w-5 shrink-0 text-berry-deep" aria-hidden="true" />
          <h1 className="font-display text-2xl font-bold text-ink">{t('household.title')}</h1>
        </div>
        <p className="text-sm text-ink-2">{t('household.indexSubtitle')}</p>
      </div>
      <div className="flex flex-wrap gap-2.5">
        {enabledModules.map((mod) => {
          const info = getModuleLabel(mod.moduleKey)
          if (!info) {
            return null
          }
          return (
            <Link
              key={mod.moduleKey}
              to={info.href}
              className="a1-gold-cta inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-a1-espresso"
            >
              <span>{t(info.titleKey)}</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          )
        })}
        <Link
          to="/profile"
          hash="household-modules"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
          <span>{t('household.moduleSettingsCta')}</span>
        </Link>
      </div>
    </section>
  )
}

export const Route = createFileRoute('/household')({
  component: HouseholdLayout,
})
