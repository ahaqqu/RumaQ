import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import { createI18nInstance } from '../../i18n'
import type { ImportCommitDto, ImportPreviewDto } from '../../lib/account-queries'
import { CARD_MODE_STORAGE_KEY } from '../../lib/card-mode'
import { GUEST_STORE_KEY, type GuestStoreV1 } from '../../lib/guest-contract'
import { LAST_PROMO_SEARCH_STORAGE_KEY } from '../../lib/last-promo-search'
import { LAST_PERSONAL_TAB_STORAGE_KEY } from '../../lib/last-personal-tab'
import {
  LEGACY_LAST_PROMO_ROUTE_STORAGE_KEY,
  LOCAL_DEVICE_STORAGE_KEYS,
} from '../../lib/local-device-data'
import { MEMBER_PREFERENCE_STORAGE_KEY } from '../../lib/member-preference'
import { createWebQueryClient } from '../../lib/public-queries'
import { createAppRouter } from '../../router'
import { ImportPreviewHost } from './ImportPreviewHost'
import { SignInEntryCard } from './SignInEntryCard'
import {
  SESSION_IMPORT_DISMISSED_KEY,
  clearImportDismissedForSession,
  clearSignedInHint,
  dispatchOpenImportPreview,
  hasSignedInHint,
  setSignedInHint,
  toGuestSnapshotDto,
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
  clearSignedInHint()
})

const UNRELATED_STORAGE_KEY = 'other-app:key'

function seedDevicePreferences(): void {
  window.localStorage.setItem(LAST_PROMO_SEARCH_STORAGE_KEY, JSON.stringify({ q: 'sania' }))
  window.localStorage.setItem(LAST_PERSONAL_TAB_STORAGE_KEY, '/watchlist')
  window.localStorage.setItem(CARD_MODE_STORAGE_KEY, 'compact')
  window.localStorage.setItem(MEMBER_PREFERENCE_STORAGE_KEY, 'false')
  window.localStorage.setItem(LEGACY_LAST_PROMO_ROUTE_STORAGE_KEY, '/products/prod-1')
  window.localStorage.setItem(UNRELATED_STORAGE_KEY, 'keep-me')
}

function expectDevicePreferencesCleared(): void {
  for (const key of LOCAL_DEVICE_STORAGE_KEYS) {
    expect(window.localStorage.getItem(key), key).toBeNull()
  }
  expect(window.localStorage.getItem(UNRELATED_STORAGE_KEY)).toBe('keep-me')
}

function expectDevicePreferencesPreserved(): void {
  expect(window.localStorage.getItem(LAST_PROMO_SEARCH_STORAGE_KEY)).toBe(
    JSON.stringify({ q: 'sania' })
  )
  expect(window.localStorage.getItem(LAST_PERSONAL_TAB_STORAGE_KEY)).toBe('/watchlist')
  expect(window.localStorage.getItem(CARD_MODE_STORAGE_KEY)).toBe('compact')
  expect(window.localStorage.getItem(MEMBER_PREFERENCE_STORAGE_KEY)).toBe('false')
  expect(window.localStorage.getItem(LEGACY_LAST_PROMO_ROUTE_STORAGE_KEY)).toBe('/products/prod-1')
  expect(window.localStorage.getItem(UNRELATED_STORAGE_KEY)).toBe('keep-me')
}

describe('SignInEntryCard, return_to sanitization & snapshot sanitization', () => {
  it('sanitizes return_to mirroring server limits and loop prefixes', async () => {
    expect(buildSafeReturnTo('/shopping?filter=1')).toBe('/shopping?filter=1')
    expect(buildSafeReturnTo('/promos?q=sania#results')).toBe('/promos?q=sania')
    expect(buildSafeReturnTo('https://evil.example/steal')).toBe('/profile')
    expect(buildSafeReturnTo('//evil.example/steal')).toBe('/profile')
    expect(buildSafeReturnTo(`/${'a'.repeat(512)}`)).toBe('/profile')
    expect(buildSafeReturnTo('/account/signin')).toBe('/profile')
    expect(buildSafeReturnTo('/account/callback?code=1')).toBe('/profile')
    expect(buildSafeReturnTo('/account/logout')).toBe('/profile')
    expect(buildSafeReturnTo('/internal/jobs')).toBe('/profile')
    expect(buildAutqSignInUrl('/watchlist')).toBe('/account/signin?return_to=%2Fwatchlist')
    // The switch-account entry (#1218): the prompt rides along, the default
    // sign-in URL shape stays byte-identical.
    expect(buildAutqSignInUrl('/profile', { prompt: 'select_account' })).toBe(
      '/account/signin?return_to=%2Fprofile&prompt=select_account'
    )

    const onNavigateSignIn = vi.fn()
    await renderAuthTree(
      <SignInEntryCard returnTo="/watchlist" onNavigateSignIn={onNavigateSignIn} />,
      '/watchlist'
    )

    // The sign-in entry card keeps the shared 80px decorative Qila (#1104)
    // inside the Home-hero medallion ring (owner refinement 2026-12-28).
    const qila = screen.getByTestId('qila-decoration')
    expect(qila).toHaveAttribute('width', '80')
    expect(qila).toHaveAttribute('height', '80')
    expect(qila).toHaveAttribute('aria-hidden', 'true')
    const medallion = screen.getByTestId('signin-mascot')
    expect(qila.parentElement).toBe(medallion)
    expect(medallion).toHaveClass(
      'h-20',
      'w-20',
      'rounded-full',
      'shadow-[var(--a1-shadow-medallion)]',
      '[--bg:var(--a1-qila-head)]',
      '[--surface-2:var(--a1-qila-disc)]'
    )
    expect(medallion.parentElement).toHaveClass('hidden', 'shrink-0', 'sm:block')
    const link = screen.getByRole('link', { name: 'Login' })
    expect(link).toHaveAttribute('href', '/account/signin?return_to=%2Fwatchlist')
    expect(hasSignedInHint()).toBe(false)
    fireEvent.click(link)
    expect(hasSignedInHint()).toBe(true)
    expect(onNavigateSignIn).toHaveBeenCalledWith('/account/signin?return_to=%2Fwatchlist')
    const lightContinueLink = screen.getByRole('link', { name: /Lanjut tanpa login/i })
    expect(lightContinueLink).toBeInTheDocument()
    // The light admin card keeps its neutral light outline; the A1 porcelain
    // card matches the Profile Logout dark secondary control (owner refinement
    // 2026-12-27).
    expect(lightContinueLink).not.toHaveClass('a1-secondary-cta')

    cleanup()
    await renderAuthTree(
      <SignInEntryCard tone="a1" returnTo="/household/pantry" />,
      '/household/pantry'
    )
    const a1ContinueLink = screen.getByRole('link', { name: /Lanjut tanpa login/i })
    expect(a1ContinueLink).toHaveClass('a1-secondary-cta', 'text-a1-cream', 'min-h-[44px]')

    // The merged Profile guest card opts out of the continue link and keeps
    // the guest summary + sign-in block in one section (owner refinement 2026-12-27).
    cleanup()
    await renderAuthTree(
      <SignInEntryCard
        tone="a1"
        showContinueGuest={false}
        guestModeSummary={{ title: 'Mode Tamu (Lokal)', body: 'Tersimpan di perangkat.' }}
      />,
      '/profile'
    )
    expect(screen.getByRole('heading', { level: 2, name: 'Mode Tamu (Lokal)' })).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 3, name: 'Login untuk sinkronisasi' })
    ).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Lanjut tanpa login/i })).not.toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Login' })).toHaveLength(1)

    // Cookie-only session hint also satisfies hasSignedInHint() and clears cleanly (G1/G2)
    window.sessionStorage.clear()
    expect(hasSignedInHint()).toBe(false)
    document.cookie = 'rumaq_session_hint=1; Path=/'
    expect(hasSignedInHint()).toBe(true)
    clearSignedInHint()
    expect(hasSignedInHint()).toBe(false)
  })

  it('returns to the full current pathname+search when no returnTo is supplied (#1248)', async () => {
    const revisionId = '01930000-0000-7000-8000-000000008001'
    await renderAuthTree(<SignInEntryCard />, `/admin/review?revisionId=${revisionId}&lang=en#top`)

    expect(screen.getByRole('link', { name: /^log ?in$/i })).toHaveAttribute(
      'href',
      `/account/signin?return_to=${encodeURIComponent(
        `/admin/review?revisionId=${revisionId}&lang=en`
      )}`
    )
  })

  it('sanitizes malformed UUIDs, oversized arrays (>200), strings, and quantities in toGuestSnapshotDto', () => {
    const validUuid = '01930000-0000-7000-8000-000000000011'
    const malformedStore: GuestStoreV1 = {
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: 'not-a-uuid',
      watchlistItems: [
        {
          localId: 'bad-prod',
          kind: 'product',
          productId: 'bad-uuid',
          addedAt: '2026-12-01T00:00:00Z',
        },
        ...Array.from({ length: 205 }, (_, i) => ({
          localId: `kw-${i}`,
          kind: 'keyword' as const,
          keyword: `  ${'x'.repeat(100)}  `,
          addedAt: '2026-12-01T00:00:00Z',
        })),
      ],
      shoppingList: {
        updatedAt: '2026-12-01T00:00:00Z',
        items: [
          {
            localId: 'bad-offer',
            kind: 'offer',
            offerId: 'bad-offer-id',
            productId: validUuid,
            quantity: 1,
            unitLabel: null,
            checked: false,
            note: null,
            addedAt: '2026-12-01T00:00:00Z',
          },
          {
            localId: 'valid-offer-bad-prod',
            kind: 'offer',
            offerId: validUuid,
            productId: 'not-a-uuid',
            quantity: Number.POSITIVE_INFINITY,
            unitLabel: `  ${'u'.repeat(60)} `,
            checked: true,
            note: 'n'.repeat(350),
            addedAt: '2026-12-01T00:00:00Z',
          },
          ...Array.from({ length: 205 }, (_, i) => ({
            localId: `c-${i}`,
            kind: 'custom' as const,
            customLabel: `  ${'y'.repeat(200)}  `,
            quantity: i === 0 ? 0 : 2_000_000,
            unitLabel: null,
            checked: false,
            note: null,
            addedAt: '2026-12-01T00:00:00Z',
          })),
        ],
      },
    }

    const dto = toGuestSnapshotDto(malformedStore)
    expect(dto.settings?.retailerRegionId).toBeNull()
    expect(dto.watchlist).toHaveLength(200)
    expect(dto.watchlist?.[0]).toEqual({ kind: 'keyword', keyword: 'x'.repeat(80) })

    expect(dto.shoppingList).toHaveLength(200)
    expect(dto.shoppingList?.[0]).toEqual({
      kind: 'offer',
      offerId: validUuid,
      productId: null,
      quantity: 1,
      unitLabel: 'u'.repeat(40),
      checked: true,
      note: 'n'.repeat(300),
    })
    expect(dto.shoppingList?.[1]).toEqual({
      kind: 'custom',
      customLabel: 'y'.repeat(160),
      quantity: 0.001,
      unitLabel: null,
      checked: false,
      note: null,
    })
    expect(dto.shoppingList?.[2]?.quantity).toBe(999999)
  })
})

describe('ImportPreviewHost Option B flow', () => {
  it('fires zero /account/me requests for unauthenticated guests without a sign-in hint', async () => {
    window.localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(SAMPLE_GUEST_STORE))
    const fetchMock = vi.fn(async () => new Response('{}', { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)

    await renderAuthTree(<ImportPreviewHost />)

    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('defaults material conflicts to separate_list and clears local data only after 2xx ack when checked', async () => {
    window.localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(SAMPLE_GUEST_STORE))
    seedDevicePreferences()
    setSignedInHint()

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
    expectDevicePreferencesCleared()
  })

  it('keeps local guest store intact when clear checkbox is unchecked', async () => {
    window.localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(SAMPLE_GUEST_STORE))
    seedDevicePreferences()
    setSignedInHint()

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
    expectDevicePreferencesPreserved()
    expect(window.sessionStorage.getItem(SESSION_IMPORT_DISMISSED_KEY)).toBe('1')
  })

  it('preserves local guest store 100% intact when POST /account/import fails with 500', async () => {
    window.localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(SAMPLE_GUEST_STORE))
    seedDevicePreferences()
    setSignedInHint()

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
    expectDevicePreferencesPreserved()
    expect(screen.getByRole('button', { name: /Coba lagi/i })).toBeInTheDocument()
  })

  it('Jangan impor leaves both server and local data untouched and can be reopened from /profile', async () => {
    window.localStorage.setItem(GUEST_STORE_KEY, JSON.stringify(SAMPLE_GUEST_STORE))
    setSignedInHint()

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
