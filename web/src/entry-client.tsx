import './styles.css'
import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { QueryClientProvider, hydrate } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { I18nextProvider } from 'react-i18next'
import { AppShellProvider, readExplicitUrlLocale } from './components/AppShellContext'
import { initPwaInstallPrompt } from './features/pwa/use-install-prompt'
import { createI18nInstance, type AppLocale } from './i18n'
import { readGuestStoreSafe } from './lib/guest-contract'
import { createWebQueryClient } from './lib/public-queries'
import { asOptionalUuid } from './lib/search-params'
import { readSsrStateFromDocument } from './lib/ssr-state'
import { createAppRouter } from './router'

export async function mount(rootElement?: HTMLElement | null): Promise<() => void> {
  const targetRoot =
    rootElement ?? (typeof document === 'undefined' ? null : document.getElementById('root'))
  if (!targetRoot) {
    throw new Error('Root element #root not found')
  }

  // Capture beforeinstallprompt early (before hydration) and count this
  // document load once, so a returning visitor can see the install hint.
  initPwaInstallPrompt()

  const queryClient = createWebQueryClient()
  const ssrState = readSsrStateFromDocument(document)
  if (ssrState !== null) {
    hydrate(queryClient, ssrState)
  }

  const isHydrating = targetRoot.hasChildNodes()
  const docLocale: AppLocale = document.documentElement.lang === 'en' ? 'en' : 'id'
  const explicitLocale = readExplicitUrlLocale()
  const urlRegionId =
    asOptionalUuid(new URLSearchParams(window.location.search).get('regionId')) ?? null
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
            router={router}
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
    const root = hydrateRoot(targetRoot, app)
    return () => root.unmount()
  }
  const root = createRoot(targetRoot)
  root.render(app)
  return () => root.unmount()
}

const initialRootElement = typeof document === 'undefined' ? null : document.getElementById('root')
if (initialRootElement) {
  void mount(initialRootElement)
}
