import './styles.css'
import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { QueryClientProvider, hydrate } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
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

  const router = createAppRouter({ queryClient })
  const app = (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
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
