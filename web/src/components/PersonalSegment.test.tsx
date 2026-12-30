import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance } from '../i18n'
import { accountMeQueryKey } from '../lib/account-queries'
import { householdQueryKey } from '../lib/household-queries'
import { createWebQueryClient } from '../lib/public-queries'
import { clearSignedInHint, setSignedInHint } from '../lib/session-hint'
import { createAppRouter } from '../router'
import { AppShellProvider } from './AppShellContext'
import { PersonalSegment } from './PersonalSegment'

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

async function renderSegment(urlPath = '/shopping') {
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
            <PersonalSegment />
          </RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  return { ...rendered, router, queryClient }
}

describe('PersonalSegment hidden Stok rule (#1319)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.sessionStorage.clear()
    clearSignedInHint()
  })

  it('hides Stok for guests and keeps Belanja | Favorit in two columns with zero /account/* requests', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      throw new Error(`Unexpected fetch: ${String(input)}`)
    })

    await renderSegment('/shopping')

    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    const links = within(segment).getAllByRole('link')
    expect(links).toHaveLength(2)
    expect(links.map((link) => link.textContent?.trim())).toEqual(['Belanja', 'Favorit'])
    expect(segment).toHaveClass('grid', 'grid-cols-2')
    expect(segment).not.toHaveClass('grid-cols-3')
    expect(links[0]).toHaveAttribute('aria-current', 'page')
    expect(links[1]).toHaveAttribute('href', '/watchlist')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('falls back to Belanja selected when Stok is hidden on /household/pantry', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      throw new Error(`Unexpected fetch: ${String(input)}`)
    })

    await renderSegment('/household/pantry')

    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    expect(segment).toHaveClass('grid', 'grid-cols-2')
    expect(within(segment).getByRole('link', { name: 'Belanja' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(within(segment).queryByRole('link', { name: 'Stok' })).not.toBeInTheDocument()
  })

  it('hides Stok while signed-in auth is pending', async () => {
    setSignedInHint()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url === '/account/me') {
        return new Promise<Response>(() => {})
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { queryClient } = await renderSegment('/shopping')
    await waitFor(() => {
      expect(fetchSpy.mock.calls.some(([input]) => String(input) === '/account/me')).toBe(true)
      expect(queryClient.getQueryState(accountMeQueryKey)?.status).toBe('pending')
    })

    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    expect(within(segment).getAllByRole('link')).toHaveLength(2)
    expect(segment).toHaveClass('grid-cols-2')
    expect(within(segment).queryByRole('link', { name: 'Stok' })).not.toBeInTheDocument()
  })

  it('hides Stok while the signed-in household query is pending', async () => {
    setSignedInHint()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = String(input)
      if (url === '/account/me') {
        return Promise.resolve(
          jsonResponse({ user_id: 'u-1', email: 'u@rumaq.test', roles: ['user'] })
        )
      }
      if (url === '/account/household') {
        return new Promise<Response>(() => {})
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { queryClient } = await renderSegment('/shopping')
    await waitFor(() => {
      expect(fetchSpy.mock.calls.some(([input]) => String(input) === '/account/household')).toBe(
        true
      )
    })
    expect(queryClient.getQueryState(householdQueryKey)?.status).toBe('pending')

    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    expect(within(segment).getAllByRole('link')).toHaveLength(2)
    expect(segment).toHaveClass('grid-cols-2')
    expect(within(segment).queryByRole('link', { name: 'Stok' })).not.toBeInTheDocument()
  })

  it('hides Stok when the Pantry module is disabled and makes zero pantry requests', async () => {
    setSignedInHint()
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
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { queryClient } = await renderSegment('/shopping')
    await waitFor(() => {
      expect(queryClient.getQueryData(householdQueryKey)).toMatchObject({
        modules: [{ moduleKey: 'pantry', enabled: false }],
      })
    })

    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    expect(within(segment).getAllByRole('link')).toHaveLength(2)
    expect(segment).toHaveClass('grid-cols-2')
    expect(within(segment).queryByRole('link', { name: 'Stok' })).not.toBeInTheDocument()
    expect(pantryCalls).toBe(0)
  })

  it('hides Stok when the household query errors', async () => {
    setSignedInHint()
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url === '/account/me') {
        return jsonResponse({ user_id: 'u-1', email: 'u@rumaq.test', roles: ['user'] })
      }
      if (url === '/account/household') {
        return jsonResponse({ error: 'internal_error' }, 500)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { queryClient } = await renderSegment('/shopping')
    await waitFor(() => {
      expect(queryClient.getQueryState(householdQueryKey)?.status).toBe('error')
    })

    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    expect(within(segment).getAllByRole('link')).toHaveLength(2)
    expect(segment).toHaveClass('grid-cols-2')
    expect(within(segment).queryByRole('link', { name: 'Stok' })).not.toBeInTheDocument()
  })

  it('shows Stok with three columns when signed in and the Pantry module is enabled', async () => {
    setSignedInHint()
    const requested: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      requested.push(url)
      if (url === '/account/me') {
        return jsonResponse({ user_id: 'u-1', email: 'u@rumaq.test', roles: ['user'] })
      }
      if (url === '/account/household') {
        return jsonResponse(makeHouseholdOverview(true))
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderSegment('/household/pantry')
    const stok = await screen.findByRole('link', { name: 'Stok' })

    const segment = screen.getByRole('group', { name: 'Bagian Belanja' })
    expect(within(segment).getAllByRole('link')).toHaveLength(3)
    expect(segment).toHaveClass('grid', 'grid-cols-3')
    expect(stok).toHaveAttribute('href', '/household/pantry')
    expect(stok).toHaveAttribute('aria-current', 'page')
    expect(requested.some((url) => url.includes('/account/household/pantry'))).toBe(false)
  })
})
