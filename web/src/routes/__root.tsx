import type { QueryClient } from '@tanstack/react-query'
import { Outlet, createRootRouteWithContext } from '@tanstack/react-router'
import { SearchPreservingLink as Link } from '../components/SearchPreservingLink'
import { useTranslation } from 'react-i18next'
import { AppShell } from '../components/AppShell'
import { RouteTitleSync } from '../components/RouteTitleSync'
import { ImportPreviewHost } from '../features/auth'
import { PwaUpdatePrompt } from '../features/pwa'
import { ShoppingAddedToast } from '../features/shopping/ShoppingAddedToast'
import { useHydrated } from '../lib/use-hydrated'

export interface RouterContext {
  queryClient: QueryClient
}

function RootLayout() {
  const isMounted = useHydrated()

  return (
    <>
      <RouteTitleSync />
      <AppShell>
        <Outlet />
        {isMounted ? (
          <>
            <ImportPreviewHost />
            <PwaUpdatePrompt />
            <ShoppingAddedToast />
          </>
        ) : null}
      </AppShell>
    </>
  )
}

function RootNotFound() {
  const { t } = useTranslation()
  return (
    <section className="a1-panel rounded-2xl p-6 text-ink">
      <h1 className="font-display text-xl font-bold text-ink">{t('common.notFoundTitle')}</h1>
      <p className="mt-2 text-sm text-ink-2">{t('common.notFoundBody')}</p>
      <Link
        to="/"
        className="a1-gold-cta mt-4 inline-flex min-h-[44px] items-center rounded-xl px-4 text-sm font-bold text-a1-espresso"
      >
        {t('common.backHome')}
      </Link>
    </section>
  )
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: RootNotFound,
})
