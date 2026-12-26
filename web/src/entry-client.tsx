import './styles.css'
import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { QueryClientProvider, hydrate } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { I18nextProvider } from 'react-i18next'
import { AppShellProvider, readExplicitUrlLocale } from './components/AppShellContext'
import { createI18nInstance, type AppLocale } from './i18n'
import { readGuestStoreSafe } from './lib/guest-contract'
import { createWebQueryClient } from './lib/public-queries'
import { readSsrStateFromDocument } from './lib/ssr-state'
import { createAppRouter } from './router'

async function mount(): Promise<void> {
  const rootElement = document.getElementById('root')
  if (!rootElement) {
    throw new Error('Root element #root not found')
  }

  const queryClient = createWebQueryClient()
  const ssrState = readSsrStateFromDocument(document)
  if (ssrState !== null) {
    hydrate(queryClient, ssrState)
  }

  const isHydrating = rootElement.hasChildNodes()
  const docLocale: AppLocale = document.documentElement.lang === 'en' ? 'en' : 'id'
  const explicitLocale = readExplicitUrlLocale()
  const urlRegionId = new URLSearchParams(window.location.search).get('regionId')
  const initialLocale: AppLocale = isHydrating
    ? (explicitLocale ?? docLocale)
    : (explicitLocale ?? readGuestStoreSafe(docLocale).locale)
  const initialRegionId: string | null = isHydrating
    ? urlRegionId
    : (urlRegionId ?? readGuestStoreSafe(docLocale).retailerRegionId)
  const i18n = createI18nInstance(initialLocale)

  const router = createAppRouter({ queryClient })
  const app = (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <AppShellProvider
            initialLocale={initialLocale}
            initialRegionId={initialRegionId}
            routerHistory={router.history}
          >
            <RouterProvider router={router} />
          </AppShellProvider>
        </I18nextProvider>
      </QueryClientProvider>
    </StrictMode>
  )

  if (isHydrating) {
    await router.load()
    // Match the server render tree: the SSR bundle resolves isServer to true,
    // so TanStack Router's Matches renders matches without the client-only
    // Suspense boundary. Setting the same hydrated-router marker TanStack's
    // SSR client leaves on its router keeps the client render aligned with
    // the server HTML; keeping it after hydration leaves SPA navigation clean
    // (#1034).
    router.ssr = { manifest: undefined }
    hydrateRoot(rootElement, app)
  } else {
    createRoot(rootElement).render(app)
  }
}

void mount()
