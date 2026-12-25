import { useQuery } from '@tanstack/react-query'
import { Link, Outlet, createFileRoute, useRouterState } from '@tanstack/react-router'
import { ArrowRight, Home, Settings } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { StatePanel, classifyApiError } from '../components/StatePanel'
import { SignInEntryCard } from '../features/auth'
import { accountMeQueryOptions } from '../lib/account-queries'
import { householdQueryOptions } from '../lib/household-queries'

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

  const meQuery = useQuery({
    ...accountMeQueryOptions(),
    retry: false,
  })

  const isSignedIn = Boolean(meQuery.data)
  const householdQuery = useQuery({
    ...householdQueryOptions(),
    enabled: isSignedIn,
    retry: false,
  })

  if (meQuery.isPending) {
    return <StatePanel state="loading" />
  }

  if (meQuery.isError) {
    return (
      <StatePanel state={classifyApiError(meQuery.error)} onRetry={() => void meQuery.refetch()} />
    )
  }

  if (!meQuery.data) {
    return (
      <div className="space-y-4">
        <section className="space-y-2 rounded-2xl border border-line-2 bg-surface p-5">
          <div className="flex items-center gap-2">
            <Home className="h-5 w-5 shrink-0 text-ink-3" aria-hidden="true" />
            <h1 className="font-display text-2xl font-bold text-ink">{t('household.title')}</h1>
          </div>
          <p className="text-sm text-ink-2">{t('household.guestGuardBody')}</p>
        </section>
        <SignInEntryCard returnTo={pathname} />
      </div>
    )
  }

  if (householdQuery.isPending) {
    return <StatePanel state="loading" />
  }

  if (householdQuery.isError) {
    return (
      <StatePanel
        state={classifyApiError(householdQuery.error)}
        onRetry={() => void householdQuery.refetch()}
      />
    )
  }

  const enabledModules = householdQuery.data.modules.filter((mod) => mod.enabled)

  if (enabledModules.length === 0) {
    return (
      <section className="space-y-4 rounded-2xl border border-line-2 bg-surface p-6">
        <div className="flex items-center gap-2">
          <Home className="h-5 w-5 shrink-0 text-ink-3" aria-hidden="true" />
          <h1 className="font-display text-2xl font-bold text-ink">
            {t('household.disabledGuardTitle')}
          </h1>
        </div>
        <p className="text-sm text-ink-2">{t('household.disabledGuardBody')}</p>
        <Link
          to="/profile"
          hash="household-modules"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-dark px-4 text-sm font-bold text-ink-on-dark hover:bg-dark-2"
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
          <span>{t('household.disabledGuardCta')}</span>
        </Link>
      </section>
    )
  }

  if (!isIndex) {
    return <Outlet />
  }

  return (
    <section className="space-y-4 rounded-2xl border border-line-2 bg-surface p-6">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Home className="h-5 w-5 shrink-0 text-ink-3" aria-hidden="true" />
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
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-dark px-4 text-sm font-bold text-ink-on-dark hover:bg-dark-2"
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
          <span>{t('household.disabledGuardCta')}</span>
        </Link>
      </div>
    </section>
  )
}

export const Route = createFileRoute('/household')({
  component: HouseholdLayout,
})
