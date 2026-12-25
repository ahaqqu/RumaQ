import { useSyncExternalStore } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { Link, Outlet, createRootRouteWithContext } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { AppShell } from '../components/AppShell'
import { ImportPreviewHost } from '../features/auth'
import { PwaUpdatePrompt } from '../features/pwa'
import { ShoppingAddedToast } from '../features/shopping/ShoppingAddedToast'

export interface RouterContext {
  queryClient: QueryClient
}

const emptySubscribe = () => () => {}

function useIsClientMounted(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  )
}

function RootLayout() {
  const isMounted = useIsClientMounted()

  return (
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
  )
}

function RootNotFound() {
  const { t } = useTranslation()
  return (
    <section className="rounded-2xl border border-line-2 bg-surface p-6">
      <h1 className="font-display text-xl font-bold text-ink">{t('common.notFoundTitle')}</h1>
      <p className="mt-2 text-sm text-ink-2">{t('common.notFoundBody')}</p>
      <Link
        to="/"
        className="mt-4 inline-flex min-h-[44px] items-center rounded-xl bg-berry px-4 text-sm font-bold text-white hover:bg-berry-deep"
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
