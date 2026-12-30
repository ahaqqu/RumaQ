import { Outlet, createFileRoute, useRouterState } from '@tanstack/react-router'
import { SearchPreservingLink as Link } from '../components/SearchPreservingLink'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../components/AppShellContext'
import { AdminRoleGate } from '../features/admin-concept'
import { isFixturesEnabled } from '../lib/fixture-mode'

function AdminLayout() {
  const { t } = useTranslation()
  const { activeFixture } = useAppShell()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const isIndex = pathname === '/admin' || pathname === '/admin/'
  const isFixtureMode = isFixturesEnabled() && activeFixture !== null

  if (!isIndex) {
    return (
      <AdminRoleGate>
        <Outlet />
      </AdminRoleGate>
    )
  }

  return (
    <AdminRoleGate>
      <section className="space-y-3 rounded-2xl border border-line-2 bg-surface p-6">
        <h1 className="font-display text-2xl font-bold text-ink">{t('admin.title')}</h1>
        <p className="text-sm text-ink-2">
          {isFixtureMode ? t('admin.previewBanner') : t('admin.liveSubtitle')}
        </p>
        <div className="flex flex-wrap gap-3">
          <Link
            to="/admin/review"
            className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-4 text-sm font-bold text-white hover:bg-berry-deep"
          >
            {t('profile.adminEntryCta')}
          </Link>
          <Link
            to="/admin/ui-design"
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
          >
            UI Design
          </Link>
        </div>
      </section>
    </AdminRoleGate>
  )
}

export const Route = createFileRoute('/admin')({
  component: AdminLayout,
})
