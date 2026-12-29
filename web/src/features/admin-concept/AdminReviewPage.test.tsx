import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import { createI18nInstance } from '../../i18n'
import { createWebQueryClient } from '../../lib/public-queries'
import { clearSignedInHint, setSignedInHint } from '../../lib/session-hint'
import { createAppRouter } from '../../router'
import { AdminReviewPage } from './AdminReviewPage'

async function renderAdminReview(initialUrl = '/admin/review') {
  window.history.replaceState({}, '', initialUrl)
  const queryClient = createWebQueryClient()
  const i18n = createI18nInstance('id')
  const history = createMemoryHistory({ initialEntries: [initialUrl] })
  const router = createAppRouter({ queryClient, history })
  await router.load()

  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <RouterContextProvider router={router}>
            <AdminReviewPage />
          </RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
}

async function renderAdminRoute(initialUrl = '/admin') {
  window.history.replaceState({}, '', initialUrl)
  const queryClient = createWebQueryClient()
  const i18n = createI18nInstance('id')
  const history = createMemoryHistory({ initialEntries: [initialUrl] })
  const router = createAppRouter({ queryClient, history })
  await router.load()

  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <RouterProvider router={router} />
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.sessionStorage.clear()
  clearSignedInHint()
  window.history.replaceState({}, '', '/')
})

describe('AdminReviewPage concept workbench', () => {
  it('enforces role gate on /admin index route as well as /admin/review', async () => {
    setSignedInHint()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-1', email: 'user@example.com', roles: ['user'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderAdminRoute('/admin')
    expect(await screen.findByText(/Akses terbatas untuk admin/i)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Buka Tinjauan Admin/i })).toBeNull()
  })

  it('prompts sign-in for unauthenticated guests on /admin and /admin/review with the full current URL as return_to', async () => {
    const revisionId = '01930000-0000-7000-8000-000000008001'
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 })
    )
    vi.stubGlobal('fetch', fetchMock)

    await renderAdminRoute(`/admin/review?revisionId=${revisionId}`)

    const signInLink = await screen.findByRole('link', { name: 'Login' })
    expect(signInLink).toHaveAttribute(
      'href',
      `/account/signin?return_to=${encodeURIComponent(`/admin/review?revisionId=${revisionId}`)}`
    )

    cleanup()
    await renderAdminRoute('/admin')
    const adminIndexSignIn = await screen.findByRole('link', { name: 'Login' })
    expect(adminIndexSignIn).toHaveAttribute('href', '/account/signin?return_to=%2Fadmin')
    expect(screen.queryByRole('link', { name: /Buka Tinjauan Admin/i })).toBeNull()
    // Guests without a session hint never trigger the 401 /account/me request (#1048).
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('renders 403 access denied screen for non-admin accounts', async () => {
    setSignedInHint()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ user_id: 'u-1', email: 'user@example.com', roles: ['user'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
      )
    )

    await renderAdminRoute('/admin/review')

    expect(await screen.findByText(/Akses terbatas untuk admin/i)).toBeInTheDocument()
    expect(screen.getByText('403')).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('renders 5 queue tabs with keyboard roving focus, localized pan labels, zoom/rotate controls, and zero bulk-approve on identity tab', async () => {
    setSignedInHint()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ user_id: 'u-admin', email: 'admin@example.com', roles: ['admin'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
      )
    )

    await renderAdminReview('/admin/review')

    const tabs = await screen.findAllByRole('tab')
    expect(tabs).toHaveLength(5)

    // Keyboard roving focus across tabs
    tabs[0].focus()
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' })
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true')
    expect(document.activeElement).toBe(tabs[1])

    // Localized Indonesian pan & zoom controls
    expect(screen.getByRole('button', { name: /Geser ke kiri/i })).toBeInTheDocument()
    expect(screen.getByTestId('admin-zoom-level')).toHaveTextContent('100%')
    fireEvent.click(screen.getByRole('button', { name: /Perbesar/i }))
    expect(screen.getByTestId('admin-zoom-level')).toHaveTextContent('125%')

    const rotateBtn = screen.getByRole('button', { name: /Putar 90°/i })
    fireEvent.click(rotateBtn)
    expect(rotateBtn).toHaveTextContent('90°')

    // Switch to Identity tab
    const identityTab = screen.getByRole('tab', { name: /Identitas/i })
    fireEvent.click(identityTab)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Buat\/setujui produk/i })).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: /Tautkan identitas disetujui/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /bulk|setujui semua/i })).toBeNull()
  })

  it('supports missing-cost fixture rendering Cost unknown / — and never Rp0, $0.00, NaN, or Infinity', async () => {
    await renderAdminReview('/admin/review?fixture=missing-cost')

    expect(
      await screen.findByText(/Mode pratinjau desain — antrean langsung hadir di Fase 5/i)
    ).toBeInTheDocument()

    const providerCost = screen.getByTestId('admin-provider-cost')
    const costPerOffer = screen.getByTestId('admin-cost-per-offer')

    expect(providerCost.textContent).toMatch(/Biaya belum tercatat/i)
    expect(costPerOffer.textContent).toBe('—')

    const fullText = document.body.textContent ?? ''
    expect(fullText).not.toMatch(/Rp\s*0\b|\$0\.00|NaN|Infinity/)
  })
})
