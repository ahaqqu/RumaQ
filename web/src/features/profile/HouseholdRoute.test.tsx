import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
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

async function renderHouseholdRoute(urlPath = '/household') {
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: [urlPath] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance('id')

  return render(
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
}

describe('/household route guard shell', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.sessionStorage.clear()
    clearSignedInHint()
  })

  it('shows sign-in-required panel for guests with zero /account/household fetches', async () => {
    let householdCalls = 0
    let accountMeCalls = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/household')) {
        householdCalls += 1
        return jsonResponse({}, 401)
      }
      if (url.includes('/account/me')) {
        accountMeCalls += 1
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderHouseholdRoute('/household')

    await waitFor(() => {
      expect(
        screen.getByText(/Tidak ada data rumah tangga yang dimuat pada Mode Tamu/i)
      ).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Login' })).toHaveAttribute(
        'href',
        '/account/signin?return_to=%2Fhousehold'
      )
    })
    expect(householdCalls).toBe(0)
    expect(accountMeCalls).toBe(0)
  })

  it('preserves the current pathname+query in the guest sign-in return_to (#1248)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/household')) {
        return jsonResponse({}, 401)
      }
      if (url.includes('/account/me')) {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderHouseholdRoute('/household/pantry?lang=en')

    await waitFor(() => {
      expect(screen.getByRole('link', { name: /^log ?in$/i })).toHaveAttribute(
        'href',
        `/account/signin?return_to=${encodeURIComponent('/household/pantry?lang=en')}`
      )
    })
  })

  it('gives the Stok segment a pantry-specific guest guard under the Belanja | Favorit | Stok segment', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/household')) {
        return jsonResponse({}, 401)
      }
      if (url.includes('/account/me')) {
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderHouseholdRoute('/household/pantry')

    await waitFor(() => {
      expect(screen.getByText(/Mode Tamu tidak menyimpan data rumah tangga/i)).toBeInTheDocument()
    })
    // The guard names the segment the user tapped, not the Profil module index.
    expect(screen.getByRole('heading', { level: 1, name: 'Stok Dapur' })).toBeInTheDocument()
    expect(screen.queryByText(/membuka modul rumah tangga/i)).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'Login' })).toHaveAttribute(
      'href',
      expect.stringContaining('/account/signin?return_to=')
    )

    // The segment stays above the guard so the user can return to Belanja/Favorit.
    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    expect(segment).toHaveClass('grid', 'grid-cols-3')
    const [belanja, favorit, stok] = within(segment).getAllByRole('link')
    expect(belanja).toHaveTextContent('Belanja')
    expect(belanja).toHaveAttribute('href', '/shopping')
    expect(belanja).not.toHaveAttribute('aria-current')
    expect(favorit).toHaveTextContent('Favorit')
    expect(favorit).toHaveAttribute('href', '/watchlist')
    expect(favorit).not.toHaveAttribute('aria-current')
    expect(stok).toHaveTextContent('Stok')
    expect(stok).toHaveAttribute('href', '/household/pantry')
    expect(stok).toHaveAttribute('aria-current', 'page')
    expect(stok).toHaveClass('a1-berry-cta', 'text-white')
    expect(belanja).not.toHaveClass('a1-berry-cta')
  })

  it('shows disabled-module guard with link to /profile#household-modules when no module is enabled', async () => {
    setSignedInHint()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'u@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household')) {
        return jsonResponse({
          household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
          modules: [
            {
              moduleKey: 'pantry',
              enabled: false,
              enabledAt: null,
              disabledAt: null,
              retainedItemCount: 0,
              version: 1,
            },
          ],
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderHouseholdRoute('/household')

    await waitFor(() => {
      expect(screen.getByText('Belum ada modul rumah tangga aktif')).toBeInTheDocument()
    })
    expect(screen.getByRole('link', { name: /Buka Pengaturan Modul/i })).toHaveAttribute(
      'href',
      '/profile#household-modules'
    )
    // The Profil module index never shows the Belanja segment.
    expect(screen.queryByRole('group', { name: 'Bagian Belanja' })).not.toBeInTheDocument()
  })

  it('names Stok Dapur in the disabled guard when the Stok segment is opened with the module off', async () => {
    setSignedInHint()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'u@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household')) {
        return jsonResponse({
          household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
          modules: [
            {
              moduleKey: 'pantry',
              enabled: false,
              enabledAt: null,
              disabledAt: null,
              retainedItemCount: 0,
              version: 1,
            },
          ],
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderHouseholdRoute('/household/pantry')

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 1, name: 'Stok Dapur sedang nonaktif' })
      ).toBeInTheDocument()
    })
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('link', { name: /Buka Pengaturan Modul/i })).toHaveAttribute(
      'href',
      '/profile#household-modules'
    )
    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    expect(within(segment).getByRole('link', { name: 'Stok' })).toHaveAttribute(
      'aria-current',
      'page'
    )
  })

  it('shows active module links on /household index when a module is enabled', async () => {
    setSignedInHint()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'u@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household')) {
        return jsonResponse({
          household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
          modules: [
            {
              moduleKey: 'pantry',
              enabled: true,
              enabledAt: '2026-12-25T05:00:00.000Z',
              disabledAt: null,
              retainedItemCount: 2,
              version: 2,
            },
          ],
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderHouseholdRoute('/household')

    await waitFor(() => {
      expect(screen.getByRole('link', { name: /Stok Dapur/i })).toHaveAttribute(
        'href',
        '/household/pantry'
      )
    })
    expect(screen.getByRole('link', { name: /Buka Pengaturan Modul/i })).toHaveAttribute(
      'href',
      '/profile#household-modules'
    )
  })
})
