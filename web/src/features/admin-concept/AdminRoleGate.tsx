import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { ShieldAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { StatePanel, classifyApiError } from '../../components/StatePanel'
import { accountMeQueryOptions } from '../../lib/account-queries'
import { isFixturesEnabled } from '../../lib/fixture-mode'
import { SignInEntryCard } from '../auth/SignInEntryCard'

export interface AdminRoleGateProps {
  children: ReactNode
  returnTo?: string
}

/**
 * Enforces admin role gating across /admin/* routes.
 * Prompts sign-in for unauthenticated guests and renders 403 for non-admins.
 * Allows fixture bypass ONLY when DEV / VITE_ENABLE_FIXTURES is enabled and a non-error fixture is active.
 */
export function AdminRoleGate({ children, returnTo }: AdminRoleGateProps) {
  const { t } = useTranslation()
  const { activeFixture } = useAppShell()
  const currentPathname = useRouterState({ select: (s) => s.location.pathname })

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

  if (isFixtureBypass) {
    return <>{children}</>
  }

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
        <section className="rounded-2xl border border-line-2 bg-surface p-5">
          <h1 className="font-display text-2xl font-bold text-ink">{t('admin.title')}</h1>
          <p className="mt-1 text-sm text-ink-2">{t('admin.accessDeniedBody')}</p>
        </section>
        <SignInEntryCard returnTo={returnTo ?? currentPathname} />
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

  return <>{children}</>
}
