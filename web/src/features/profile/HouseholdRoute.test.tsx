import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import { createI18nInstance } from '../../i18n'
import { createWebQueryClient } from '../../lib/public-queries'
import { clearSignedInHint, setSignedInHint } from '../../lib/session-hint'
import { createAppRouter } from '../../router'
import { HouseholdLayout } from '../../routes/household'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeHouseholdOverview(pantryEnabled: boolean) {
  return {
    household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
    modules: [
      {
        moduleKey: 'pantry',
        enabled: pantryEnabled,
        enabledAt: pantryEnabled ? '2026-12-25T05:00:00.000Z' : null,
        disabledAt: null,
        retainedItemCount: pantryEnabled ? 2 : 0,
        version: pantryEnabled ? 2 : 1,
      },
    ],
  }
}

async function renderHouseholdRoute(urlPath = '/household') {
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: [urlPath] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance('id')

  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <RouterContextProvider router={router}>
            <HouseholdLayout />
          </RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  return { ...rendered, router, queryClient }
}

function mockSignedInDisabledPantry() {
  let pantryCalls = 0
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input)
    if (url === '/account/me') {
      return jsonResponse({ user_id: 'u-1', email: 'u@rumaq.test', roles: ['user'] })
    }
    if (url === '/account/household') {
      return jsonResponse(makeHouseholdOverview(false))
    }
    if (url.includes('/account/household/pantry')) {
      pantryCalls += 1
      return jsonResponse({ error: 'module_disabled' }, 403)
    }
    throw new Error(`Unexpected fetch: ${url}`)
  })
  return { pantryCalls: () => pantryCalls }
}

describe('/household redirects (hidden, not gated — #1319)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.sessionStorage.clear()
    clearSignedInHint()
  })

  it('redirects guests from /household to /profile with zero /account/* fetches and no guard screen', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      throw new Error(`Unexpected fetch: ${String(input)}`)
    })

    const { router } = await renderHouseholdRoute('/household')

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/profile')
    })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(
      screen.queryByText(/Tidak ada data rumah tangga yang dimuat pada Mode Tamu/i)
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Login' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Bagian Belanja' })).not.toBeInTheDocument()
  })

  it('redirects guests from /household/pantry to /shopping with zero /account/* fetches and no guard screen', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      throw new Error(`Unexpected fetch: ${String(input)}`)
    })

    const { router } = await renderHouseholdRoute('/household/pantry?lang=en')

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/shopping')
    })
    expect(router.state.location.search).toEqual({ lang: 'en' })
    expect(router.state.location.href).toBe('/shopping?lang=en')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(
      screen.queryByText(/Mode Tamu tidak menyimpan data rumah tangga/i)
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: 'Stok Dapur' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Login' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Bagian Belanja' })).not.toBeInTheDocument()
  })

  it('redirects members with Pantry disabled from /household/pantry to /shopping with zero pantry fetches', async () => {
    setSignedInHint()
    const requests = mockSignedInDisabledPantry()

    const { router } = await renderHouseholdRoute('/household/pantry')

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/shopping')
    })
    expect(requests.pantryCalls()).toBe(0)
    expect(
      screen.queryByRole('heading', { level: 1, name: 'Stok Dapur sedang nonaktif' })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Buka Pengaturan Modul/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Bagian Belanja' })).not.toBeInTheDocument()
  })

  it('redirects signed-in members with no enabled modules from /household to /profile#household-modules', async () => {
    setSignedInHint()
    mockSignedInDisabledPantry()

    const { router } = await renderHouseholdRoute('/household')

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/profile')
    })
    expect(router.state.location.href).toContain('#household-modules')
    expect(screen.queryByText('Belum ada modul rumah tangga aktif')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Buka Pengaturan Modul/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Bagian Belanja' })).not.toBeInTheDocument()
  })

  it('preserves ambient query params when redirecting /household to /profile#household-modules', async () => {
    setSignedInHint()
    mockSignedInDisabledPantry()
    const regionId = '01930000-0000-7000-8000-000000000101'

    const { router } = await renderHouseholdRoute(`/household?lang=en&regionId=${regionId}`)

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/profile')
    })
    expect(router.state.location.search).toEqual({ lang: 'en', regionId })
    expect(router.state.location.hash).toBe('household-modules')
    expect(router.state.location.href).toBe(
      `/profile?lang=en&regionId=${regionId}#household-modules`
    )
  })

  it('shows active module links on /household index when a module is enabled', async () => {
    setSignedInHint()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/account/me') {
        return jsonResponse({ user_id: 'u-1', email: 'u@rumaq.test', roles: ['user'] })
      }
      if (url === '/account/household') {
        return jsonResponse(makeHouseholdOverview(true))
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { router } = await renderHouseholdRoute('/household')

    await waitFor(() => {
      expect(screen.getByRole('link', { name: /Stok Dapur/i })).toHaveAttribute(
        'href',
        '/household/pantry'
      )
    })
    expect(router.state.location.pathname).toBe('/household')
    expect(screen.getByRole('link', { name: /Buka Pengaturan Modul/i })).toHaveAttribute(
      'href',
      '/profile#household-modules'
    )
  })
})
