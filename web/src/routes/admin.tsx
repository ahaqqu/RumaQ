import { Link, Outlet, createFileRoute, useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { AdminRoleGate } from '../features/admin-concept'

function AdminLayout() {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const isIndex = pathname === '/admin' || pathname === '/admin/'

  if (!isIndex) {
    return (
      <AdminRoleGate>
        <Outlet />
      </AdminRoleGate>
    )
  }

  return (
    <AdminRoleGate returnTo="/admin">
      <section className="space-y-3 rounded-2xl border border-line-2 bg-surface p-6">
        <h1 className="font-display text-2xl font-bold text-ink">{t('admin.title')}</h1>
        <p className="text-sm text-ink-2">{t('admin.previewBanner')}</p>
        <Link
          to="/admin/review"
          className="inline-flex min-h-[44px] items-center rounded-xl bg-berry px-4 text-sm font-bold text-white hover:bg-berry-deep"
        >
          {t('profile.adminEntryCta')}
        </Link>
      </section>
    </AdminRoleGate>
  )
}

export const Route = createFileRoute('/admin')({
  component: AdminLayout,
})
