import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { render } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { AppShellProvider } from '../../components/AppShellContext'
import { createI18nInstance, type AppLocale } from '../../i18n'
import { createWebQueryClient } from '../../lib/public-queries'
import { createAppRouter } from '../../router'
import { ShoppingPage } from './ShoppingPage'

export async function renderShopping(urlPath = '/shopping', locale: AppLocale = 'id') {
  window.history.replaceState(null, '', urlPath)
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: [urlPath] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance(locale)

  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale={locale}>
          <RouterContextProvider router={router}>
            <ShoppingPage />
          </RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}
