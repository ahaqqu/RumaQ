import './styles.css'
import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { QueryClientProvider, hydrate } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { I18nextProvider } from 'react-i18next'
import { AppShellProvider } from './components/AppShellContext'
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

  const docLocale: AppLocale = document.documentElement.lang === 'en' ? 'en' : 'id'
  const initialLocale: AppLocale = rootElement.hasChildNodes()
    ? docLocale
    : readGuestStoreSafe(docLocale).locale
  const i18n = createI18nInstance(initialLocale)

  const router = createAppRouter({ queryClient })
  const app = (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <AppShellProvider initialLocale={initialLocale}>
            <RouterProvider router={router} />
          </AppShellProvider>
        </I18nextProvider>
      </QueryClientProvider>
    </StrictMode>
  )

  if (rootElement.hasChildNodes()) {
    await router.load()
    hydrateRoot(rootElement, app)
  } else {
    createRoot(rootElement).render(app)
  }
}

void mount()
