import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance } from '../i18n'
import { householdQueryKey } from '../lib/household-queries'
import { LAST_PERSONAL_TAB_STORAGE_KEY } from '../lib/last-personal-tab'
import { createWebQueryClient } from '../lib/public-queries'
import { clearSignedInHint, setSignedInHint } from '../lib/session-hint'
import { createAppRouter } from '../router'
import { AppShell } from './AppShell'
import { AppShellProvider } from './AppShellContext'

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

async function renderShell(urlPath = '/') {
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
            <AppShell>
              <div>Content</div>
            </AppShell>
          </RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  return { ...rendered, queryClient, router }
}

describe('AppShell remembered Belanja tab destination (#1319)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.localStorage.clear()
    window.sessionStorage.clear()
    clearSignedInHint()
  })

  it('falls back to /shopping for a guest with remembered /household/pantry and zero /account/* requests', async () => {
    window.localStorage.setItem(LAST_PERSONAL_TAB_STORAGE_KEY, '/household/pantry')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      throw new Error(`Unexpected fetch: ${String(input)}`)
    })

    await renderShell('/')

    const nav = await screen.findByRole('navigation', { name: 'Navigasi bawah' })
    expect(within(nav).getByRole('link', { name: 'Belanja' })).toHaveAttribute('href', '/shopping')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('falls back to /shopping when Pantry is disabled for a remembered /household/pantry', async () => {
    window.localStorage.setItem(LAST_PERSONAL_TAB_STORAGE_KEY, '/household/pantry')
    setSignedInHint()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/account/me') {
        return jsonResponse({ user_id: 'u-1', email: 'u@rumaq.test', roles: ['user'] })
      }
      if (url === '/account/household') {
        return jsonResponse(makeHouseholdOverview(false))
      }
      if (url === '/account/settings') {
        return jsonResponse({ locale: 'id', retailerRegionId: null, version: 0, updatedAt: null })
      }
      if (url.startsWith('/account/lists')) {
        return jsonResponse({ lists: [] })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { queryClient } = await renderShell('/')
    await waitFor(() => {
      expect(queryClient.getQueryState(householdQueryKey)?.status).toBe('success')
    })

    const nav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    expect(within(nav).getByRole('link', { name: 'Belanja' })).toHaveAttribute('href', '/shopping')
  })

  it('keeps the remembered /household/pantry target when Pantry is enabled', async () => {
    window.localStorage.setItem(LAST_PERSONAL_TAB_STORAGE_KEY, '/household/pantry')
    setSignedInHint()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/account/me') {
        return jsonResponse({ user_id: 'u-1', email: 'u@rumaq.test', roles: ['user'] })
      }
      if (url === '/account/household') {
        return jsonResponse(makeHouseholdOverview(true))
      }
      if (url === '/account/settings') {
        return jsonResponse({ locale: 'id', retailerRegionId: null, version: 0, updatedAt: null })
      }
      if (url.startsWith('/account/lists')) {
        return jsonResponse({ lists: [] })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderShell('/')
    const nav = await screen.findByRole('navigation', { name: 'Navigasi bawah' })
    await waitFor(() => {
      expect(within(nav).getByRole('link', { name: 'Belanja' })).toHaveAttribute(
        'href',
        '/household/pantry'
      )
    })
  })
})
