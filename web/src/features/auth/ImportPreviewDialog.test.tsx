import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import { createI18nInstance } from '../../i18n'
import type { ImportCommitDto, ImportPreviewDto } from '../../lib/account-queries'
import { GUEST_STORE_KEY, type GuestStoreV1 } from '../../lib/guest-contract'
import { createWebQueryClient } from '../../lib/public-queries'
import { createAppRouter } from '../../router'
import { ImportPreviewHost } from './ImportPreviewHost'
import { SignInEntryCard } from './SignInEntryCard'
import {
  SESSION_IMPORT_DISMISSED_KEY,
  clearImportDismissedForSession,
  dispatchOpenImportPreview,
} from './guestSnapshotAdapter'
import { buildAutqSignInUrl, buildSafeReturnTo } from './returnTo'

const SAMPLE_GUEST_STORE: GuestStoreV1 = {
  schemaVersion: 1,
  locale: 'id',
  retailerRegionId: '01930000-0000-7000-8000-000000000010',
  watchlistItems: [
    {
      localId: 'w-1',
      kind: 'keyword',
      keyword: 'minyak goreng',
      keywordNormalized: 'minyak goreng',
      addedAt: '2026-12-01T01:00:00.000Z',
    },
  ],
  shoppingList: {
    updatedAt: '2026-12-01T01:00:00.000Z',
    items: [
      {
        localId: 's-1',
        kind: 'custom',
        customLabel: 'Gula pasir 1 kg',
        quantity: 2,
        unitLabel: 'pcs',
        checked: false,
        note: null,
        addedAt: '2026-12-01T01:00:00.000Z',
      },
    ],
  },
}

const PREVIEW_CONFLICT: ImportPreviewDto = {
  settings: {
    hasExistingSettings: true,
    wouldApplyLocale: 'id',
    wouldApplyRegionId: null,
    invalidRetailerRegionId: null,
  },
  watchlist: {
    toAdd: [{ kind: 'keyword', keyword: 'minyak goreng', keywordNormalized: 'minyak goreng' }],
    alreadyPresent: [],
    invalidProductIds: [],
    existingCount: 0,
    capacityRemaining: 200,
  },
  shoppingList: {
    toAdd: [
      {
        kind: 'custom',
        customLabel: 'Gula pasir 1 kg',
        quantity: 2,
        unitLabel: 'pcs',
        checked: false,
        note: null,
      },
    ],
    alreadyPresent: [],
    invalidOfferIds: [],
    invalidProductIds: [],
    serverDefaultItemCount: 3,
    guestItemCount: 1,
    hasMaterialConflict: true,
    recommendedStrategy: 'create_separate_list',
  },
}

const COMMIT_RECEIPT: ImportCommitDto = {
  settingsApplied: true,
  skippedInvalidRetailerRegionId: null,
  watchlist: {
    watchlistId: 'wl-1',
    addedCount: 1,
    skippedAlreadyPresentCount: 0,
    skippedInvalidProductIds: [],
  },
  shopping: {
    strategy: 'separate_list',
    listId: 'list-2',
    addedCount: 1,
    skippedAlreadyPresentCount: 0,
    skippedInvalidOfferIds: [],
    skippedInvalidProductIds: [],
  },
}

async function renderAuthTree(ui: React.ReactNode, initialPath = '/profile') {
  const queryClient = createWebQueryClient()
  const i18n = createI18nInstance('id')
  const history = createMemoryHistory({ initialEntries: [initialPath] })
  const router = createAppRouter({ queryClient, history })
  await router.load()

  const view = render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <RouterContextProvider router={router}>{ui}</RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )

  return { ...view, queryClient }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.localStorage.clear()
  window.sessionStorage.clear()
  clearImportDismissedForSession()
})

describe('SignInEntryCard & return_to sanitization', () => {
  it('sanitizes return_to and renders honest AutQ sign-in card', async () => {
    expect(buildSafeReturnTo('/shopping?filter=1')).toBe('/shopping?filter=1')
    expect(buildSafeReturnTo('https://evil.example/steal')).toBe('/profile')
    expect(buildSafeReturnTo('//evil.example/steal')).toBe('/profile')
    expect(buildAutqSignInUrl('/watchlist')).toBe('/account/signin?return_to=%2Fwatchlist')

    const onNavigateSignIn = vi.fn()
    await renderAuthTree(
      <SignInEntryCard returnTo="/watchlist" onNavigateSignIn={onNavigateSignIn} />,
      '/watchlist'
    )

    const link = screen.getByRole('link', { name: /Masuk dengan AutQ/i })
    expect(link).toHaveAttribute('href', '/account/signin?return_to=%2Fwatchlist')
    fireEvent.click(link)
    expect(onNavigateSignIn).toHaveBeenCalledWith('/account/signin?return_to=%2Fwatchlist')
    expect(screen.getByRole('link', { name: /Lanjut tanpa akun/i })).toBeInTheDocument()
  })
})

describe('ImportPreviewHost Option B flow', () => {
  it('defaults material conflicts to separate_list and clears local data only after 2xx ack when checked', async () => {
    window.localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(SAMPLE_GUEST_STORE))

    let commitBody: Record<string, unknown> | null = null
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-1', email: 'user@example.com', roles: ['user'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === '/account/import/preview') {
          return new Response(JSON.stringify(PREVIEW_CONFLICT), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === '/account/import') {
          commitBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
          return new Response(JSON.stringify(COMMIT_RECEIPT), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderAuthTree(<ImportPreviewHost />)

    const separateRadio = (await screen.findByRole('radio', {
      name: /Buat daftar terpisah/i,
    })) as HTMLInputElement
    expect(separateRadio.checked).toBe(true)

    const clearCheckbox = screen.getByRole('checkbox', {
      name: /Hapus data lokal perangkat ini setelah impor berhasil/i,
    }) as HTMLInputElement
    expect(clearCheckbox.checked).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: /Tambahkan data perangkat ini/i }))

    await waitFor(() => {
      expect(screen.getByText(/Data perangkat berhasil ditambahkan ke akunmu/i)).toBeInTheDocument()
    })

    expect(commitBody).not.toBeNull()
    expect(commitBody?.['shoppingStrategy']).toBe('separate_list')
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
  })

  it('keeps local guest store intact when clear checkbox is unchecked', async () => {
    window.localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(SAMPLE_GUEST_STORE))

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-1', email: 'user@example.com', roles: ['user'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === '/account/import/preview') {
          return new Response(JSON.stringify(PREVIEW_CONFLICT), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === '/account/import') {
          return new Response(JSON.stringify(COMMIT_RECEIPT), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderAuthTree(<ImportPreviewHost />)

    const clearCheckbox = (await screen.findByRole('checkbox', {
      name: /Hapus data lokal perangkat ini setelah impor berhasil/i,
    })) as HTMLInputElement
    fireEvent.click(clearCheckbox)
    expect(clearCheckbox.checked).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: /Tambahkan data perangkat ini/i }))

    await waitFor(() => {
      expect(screen.getByText(/Data perangkat berhasil ditambahkan ke akunmu/i)).toBeInTheDocument()
    })

    expect(window.localStorage.getItem(GUEST_STORE_KEY)).not.toBeNull()
    expect(window.sessionStorage.getItem(SESSION_IMPORT_DISMISSED_KEY)).toBe('1')
  })

  it('preserves local guest store 100% intact when POST /account/import fails with 500', async () => {
    window.localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(SAMPLE_GUEST_STORE))

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-1', email: 'user@example.com', roles: ['user'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === '/account/import/preview') {
          return new Response(JSON.stringify(PREVIEW_CONFLICT), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === '/account/import') {
          return new Response(JSON.stringify({ error: 'internal_error' }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderAuthTree(<ImportPreviewHost />)

    const submitBtn = await screen.findByRole('button', { name: /Tambahkan data perangkat ini/i })
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(screen.getByText(/Gagal mengimpor data/i)).toBeInTheDocument()
    })

    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBe(JSON.stringify(SAMPLE_GUEST_STORE))
    expect(screen.getByRole('button', { name: /Coba lagi/i })).toBeInTheDocument()
  })

  it('Jangan impor leaves both server and local data untouched and can be reopened from /profile', async () => {
    window.localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(SAMPLE_GUEST_STORE))

    let commitCalled = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/account/me') {
          return new Response(
            JSON.stringify({ user_id: 'u-1', email: 'user@example.com', roles: ['user'] }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === '/account/import/preview') {
          return new Response(JSON.stringify(PREVIEW_CONFLICT), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === '/account/import') {
          commitCalled = true
          return new Response(JSON.stringify(COMMIT_RECEIPT), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderAuthTree(<ImportPreviewHost />)

    const deferBtn = await screen.findByRole('button', { name: /Jangan impor/i })
    fireEvent.click(deferBtn)

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    expect(commitCalled).toBe(false)
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBe(JSON.stringify(SAMPLE_GUEST_STORE))
    expect(window.sessionStorage.getItem(SESSION_IMPORT_DISMISSED_KEY)).toBe('1')

    dispatchOpenImportPreview()
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })
})
