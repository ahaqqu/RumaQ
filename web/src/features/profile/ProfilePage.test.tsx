import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider, useAppShell } from '../../components/AppShellContext'
import {
  FIXTURE_REGION_JKT_ID,
  FIXTURE_REGION_SBY_ID,
  getCatalogFixture,
} from '../../fixtures/catalog-fixtures'
import { createI18nInstance } from '../../i18n'
import { accountSettingsQueryKey } from '../../lib/account-queries'
import { CARD_MODE_STORAGE_KEY } from '../../lib/card-mode'
import {
  GUEST_IMPORT_TRIGGER_EVENT,
  GUEST_STORE_KEY,
  addGuestCustomShoppingItem,
  addGuestKeywordWatch,
  readGuestStore,
  setGuestPreferences,
} from '../../lib/guest-store'
import { LAST_PROMO_SEARCH_STORAGE_KEY } from '../../lib/last-promo-search'
import { LAST_PERSONAL_TAB_STORAGE_KEY } from '../../lib/last-personal-tab'
import {
  LEGACY_LAST_PROMO_ROUTE_STORAGE_KEY,
  LOCAL_DEVICE_STORAGE_KEYS,
} from '../../lib/local-device-data'
import { MEMBER_PREFERENCE_STORAGE_KEY } from '../../lib/member-preference'
import { createWebQueryClient } from '../../lib/public-queries'
import {
  SESSION_HINT_COOKIE_NAME,
  clearSignedInHint,
  hasSignedInHint,
  setSignedInHint,
} from '../../lib/session-hint'
import { createAppRouter } from '../../router'
import { SESSION_IMPORT_DISMISSED_KEY } from '../auth'
import { ProfilePage } from './ProfilePage'

function ShellStateProbe() {
  const { locale, regionId, uncheckedShoppingCount, setUncheckedShoppingCount } = useAppShell()
  return (
    <div>
      <div
        data-testid="shell-probe"
        data-locale={locale}
        data-region={regionId ?? ''}
        data-badge={String(uncheckedShoppingCount)}
      />
      <button type="button" onClick={() => setUncheckedShoppingCount(7)}>
        Set badge 7
      </button>
    </div>
  )
}

async function renderProfile(urlPath = '/profile', locale: 'id' | 'en' = 'id') {
  window.history.replaceState(null, '', urlPath)
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: [urlPath] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance(locale)

  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale={locale}>
          <RouterContextProvider router={router}>
            <ShellStateProbe />
            <ProfilePage />
          </RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  return { ...rendered, queryClient, router }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function emptyHouseholdResponse() {
  return jsonResponse({
    household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
    modules: [],
  })
}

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

describe('ProfilePage', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.localStorage.clear()
    window.sessionStorage.clear()
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    clearSignedInHint()
  })

  it('keeps the page title in the accessibility tree at every width (#1161; owner refinement 2026-12-27)', async () => {
    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile()

    const heading = screen.getByRole('heading', { level: 1, name: 'Profil & Pengaturan' })
    const header = heading.closest('header')
    expect(header).not.toBeNull()
    // The bottom tab already labels the page: the title block is never shown,
    // at any breakpoint (owner refinement 2026-12-27).
    expect(header).toHaveClass('sr-only')
    expect(header).not.toHaveClass('sm:not-sr-only')
    expect(
      screen.getByText('Kelola preferensi wilayah, bahasa, dan data belanjamu.')
    ).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(
      screen.getByRole('heading', { level: 2, name: 'Login untuk sinkronisasi' })
    ).toBeInTheDocument()
    expect(screen.queryByText('Mode Tamu (Lokal)')).not.toBeInTheDocument()
  })

  it('renders the compact sign-in card, zero household module toggles, help popup, and clears local data with counts', async () => {
    addGuestKeywordWatch('Sania')
    addGuestCustomShoppingItem({ customLabel: 'Garam' })
    seedDevicePreferences()

    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile()

    // Compact sign-in card (owner refinement 2026-12-30): the guest-mode
    // summary, its HardDrive icon, the body copy, and the subtitle were
    // removed. The copy never names the technical sign-in provider.
    const signInHeading = screen.getByRole('heading', {
      level: 2,
      name: 'Login untuk sinkronisasi',
    })
    const signInCard = signInHeading.closest('section') as HTMLElement
    expect(signInCard).toHaveClass('a1-panel')
    expect(signInCard).toHaveAttribute('aria-labelledby', signInHeading.id)
    expect(screen.queryByText('Mode Tamu (Lokal)')).not.toBeInTheDocument()
    expect(screen.queryByText(/Favorit dan Daftar Belanjamu tersimpan/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Sinkronkan Favorit, Daftar Belanja/i)).not.toBeInTheDocument()
    expect(signInCard.querySelector('.lucide-hard-drive')).toBeNull()
    const benefitItems = within(signInCard).getAllByRole('listitem')
    expect(benefitItems).toHaveLength(2)
    for (const item of benefitItems) {
      expect(item.querySelector('.lucide-check')).toHaveClass('text-emerald')
    }
    expect(
      within(signInCard).getByText(
        'Simpan Favorit dan Daftar Belanja agar tidak hilang saat ganti perangkat.'
      )
    ).toBeInTheDocument()
    expect(
      within(signInCard).getByText('Pilihan wilayah dan bahasa otomatis mengikuti akunmu.')
    ).toBeInTheDocument()
    const signInCta = within(signInCard).getByRole('link', { name: 'Login' })
    expect(signInCta).toHaveClass('a1-gold-cta', 'text-a1-espresso')
    expect(within(signInCard).queryByText(/AutQ/)).not.toBeInTheDocument()
    expect(within(signInCard).queryByText(/Lanjut tanpa login/i)).not.toBeInTheDocument()

    // Inline preference hints are gone; the question-mark trigger opens the
    // explanation in an accessible dialog.
    expect(
      screen.queryByText('Pilih harga yang ditampilkan di kartu produk dan Daftar Belanja.')
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Berlaku di perangkat ini.')).not.toBeInTheDocument()
    const memberHelp = screen.getByRole('button', { name: 'Informasi tipe harga' })
    expect(memberHelp).toHaveAttribute('type', 'button')
    expect(memberHelp).toHaveClass('relative', 'h-6', 'w-6', 'focus-visible:outline-berry')
    expect(memberHelp).not.toHaveClass('h-11', 'w-11')
    expect(memberHelp.className).toContain('after:absolute')
    expect(memberHelp.className).toContain('after:-inset-2.5')
    expect(memberHelp.querySelector('.lucide-circle-help')).toHaveClass('h-3.5', 'w-3.5')
    fireEvent.click(memberHelp)
    const memberDialog = screen.getByRole('dialog', { name: 'Tipe harga' })
    expect(
      within(memberDialog).getByText(
        'Pilih harga yang ditampilkan di kartu produk dan Daftar Belanja.'
      )
    ).toHaveClass('text-sm')
    expect(
      within(memberDialog).queryByText(/Matikan untuk melihat harga umum/i)
    ).not.toBeInTheDocument()
    fireEvent.click(within(memberDialog).getAllByRole('button', { name: 'Tutup' })[0])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    const signInLink = screen.getByRole('link', { name: 'Login' })
    expect(signInLink).toHaveAttribute('href', '/account/signin?return_to=%2Fprofile')
    expect(hasSignedInHint()).toBe(false)
    signInLink.addEventListener('click', (event) => event.preventDefault())
    fireEvent.click(signInLink)
    expect(hasSignedInHint()).toBe(true)

    // Zero household modules or admin link in guest mode
    expect(screen.queryByText(/Pantry/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Buka Tinjauan Admin/i)).not.toBeInTheDocument()

    // The shared-device clear trigger now sits on its own row inside the
    // Privasi & Atribusi panel (owner refinement 2026-12-30), not on the canvas.
    const clearLocalButton = screen.getByRole('button', {
      name: /Hapus data lokal perangkat ini/i,
    })
    expect(clearLocalButton).toHaveClass(
      'min-h-[44px]',
      'border-berry/20',
      'bg-berry-soft',
      'text-berry-deep'
    )
    const transparencySection = screen
      .getByRole('heading', { level: 2, name: 'Privasi & Atribusi' })
      .closest('section') as HTMLElement
    expect(clearLocalButton.closest('.a1-panel')).toBe(transparencySection)
    const privacyLink = within(transparencySection).getByRole('link', { name: 'Privasi' })
    expect(clearLocalButton.parentElement).not.toBe(privacyLink.parentElement)
    expect(
      within(transparencySection).queryByRole('button', { name: /Ekspor data akun/i })
    ).not.toBeInTheDocument()
    expect(clearLocalButton.querySelector('.lucide-trash-2')).not.toBeNull()

    // Seeded device preferences start non-default so clearing is observable in the UI.
    expect(screen.getByRole('button', { name: 'Ringkas' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Non-member' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )

    // Clear local data shows exact counts in modal and clears localStorage
    fireEvent.click(clearLocalButton)
    expect(
      screen.getByText(
        'Tindakan ini akan menghapus 1 pantauan, 1 barang daftar belanja, serta preferensi tersimpan di perangkat ini.'
      )
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Ya, hapus data lokal/i }))

    await waitFor(() => {
      expect(readGuestStore().watchlistItems).toHaveLength(0)
      expect(readGuestStore().shoppingList.items).toHaveLength(0)
      expect(screen.getByRole('button', { name: 'Dengan gambar' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      expect(screen.getByRole('button', { name: 'Member' })).toHaveAttribute('aria-pressed', 'true')
    })
    expectDevicePreferencesCleared()
    expect(screen.getByText('Data lokal perangkat ini telah dihapus.')).toBeInTheDocument()
  })

  it('uses English singular counted copy in the clear-local modal (#1314)', async () => {
    addGuestKeywordWatch('Sania')
    addGuestCustomShoppingItem({ customLabel: 'Garam' })
    setGuestPreferences({ locale: 'en' })

    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile('/profile', 'en')
    fireEvent.click(screen.getByRole('button', { name: 'Clear local device data' }))
    expect(
      screen.getByText(
        "This will delete 1 watched item, 1 shopping item, and this device's saved preferences."
      )
    ).toBeInTheDocument()
  })

  it('makes no GET /account/me request for a guest profile load (#1048)', async () => {
    const meta = getCatalogFixture('one').meta
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile()

    expect(
      screen.getByRole('heading', { level: 2, name: 'Login untuk sinkronisasi' })
    ).toBeInTheDocument()
    expect(screen.queryByText('Mode Tamu (Lokal)')).not.toBeInTheDocument()
    const requested = fetchSpy.mock.calls.map(([input]) => String(input))
    expect(requested.some((url) => url.includes('/account/me'))).toBe(false)
  })

  it('shows one sign-in card with a single login link and no continue-without-login detour', async () => {
    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { router } = await renderProfile()

    // One sign-in region: the heading labels it, the primary sign-in CTA is
    // the only link, and there is no "Lanjut tanpa login" detour.
    const signInRegion = screen.getByRole('region', { name: /Login untuk sinkronisasi/i })
    expect(signInRegion).toHaveClass('a1-panel')
    expect(
      within(signInRegion).getByRole('heading', { level: 2, name: 'Login untuk sinkronisasi' })
    ).toBeInTheDocument()
    expect(within(signInRegion).queryByText('Mode Tamu (Lokal)')).not.toBeInTheDocument()
    expect(within(signInRegion).getAllByRole('link')).toHaveLength(1)
    expect(within(signInRegion).getByRole('link', { name: 'Login' })).toHaveAttribute(
      'href',
      '/account/signin?return_to=%2Fprofile'
    )
    // The switch-account entry only exists on the signed-in card (#1218).
    expect(screen.queryByRole('link', { name: 'Ganti akun' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Lanjut tanpa login/i)).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(router.state.location.pathname).toBe('/profile')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('clears the stale ?lang= URL param when a guest switches language on the profile (#1093)', async () => {
    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile('/profile?lang=en', 'en')
    expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-locale', 'en')

    fireEvent.click(screen.getByRole('button', { name: 'Bahasa Indonesia' }))

    await waitFor(() => {
      expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-locale', 'id')
    })
    const url = new URL(window.location.href)
    expect(url.pathname).toBe('/profile')
    expect(url.searchParams.get('lang')).toBeNull()
    expect(readGuestStore().locale).toBe('id')
  })

  it('switches language on /profile?lang=en through the router without scrolling to top (#1093)', async () => {
    window.history.replaceState(null, '', '/profile?lang=en&tab=prefs#language')
    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        locale: 'id',
        retailerRegionId: null,
        watchlistItems: [],
        shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
      })
    )
    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const queryClient = createWebQueryClient()
    const router = createAppRouter({ queryClient })
    const i18n = createI18nInstance('en')
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})

    const view = render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <AppShellProvider initialLocale="en" router={router}>
            <RouterProvider router={router} />
          </AppShellProvider>
        </I18nextProvider>
      </QueryClientProvider>
    )

    try {
      expect(
        await screen.findByRole('heading', { level: 2, name: 'Log in to sync' })
      ).toBeInTheDocument()
      expect(screen.queryByText('Guest Mode (Local)')).not.toBeInTheDocument()
      await waitFor(() => {
        expect(router.state.status).toBe('idle')
        expect(document.documentElement.lang).toBe('en')
      })
      scrollToSpy.mockClear()

      fireEvent.click(screen.getByRole('button', { name: 'Bahasa Indonesia' }))

      await waitFor(() => {
        expect(
          screen.getByRole('heading', { level: 2, name: 'Login untuk sinkronisasi' })
        ).toBeInTheDocument()
        expect(document.documentElement.lang).toBe('id')
        expect(new URLSearchParams(window.location.search).get('lang')).toBeNull()
        expect(router.state.status).toBe('idle')
      })

      expect(i18n.language).toBe('id')
      const routerSearch = new URLSearchParams(router.state.location.searchStr)
      expect(routerSearch.get('lang')).toBeNull()
      expect(routerSearch.get('tab')).toBe('prefs')
      expect(router.state.location.hash).toBe('language')
      const url = new URL(window.location.href)
      expect(url.pathname).toBe('/profile')
      expect(url.searchParams.get('lang')).toBeNull()
      expect(url.searchParams.get('tab')).toBe('prefs')
      expect(url.hash).toBe('#language')
      expect(scrollToSpy).not.toHaveBeenCalled()
      expect(readGuestStore().locale).toBe('id')
    } finally {
      view.unmount()
      router.history.destroy()
    }
  })

  it('sizes the preferences grid from its container and keeps segmented labels on one line', async () => {
    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile()

    const preferencesHeading = screen.getByRole('heading', { name: 'Preferensi' })
    const preferencesSection = preferencesHeading.closest('section')
    expect(preferencesSection).toHaveClass('@container')
    const preferencesGrid = preferencesSection?.querySelector('div.grid')
    expect(preferencesGrid).toHaveClass('@2xl:grid-cols-2')
    expect(preferencesGrid).not.toHaveClass('sm:grid-cols-2')

    for (const groupName of ['Bahasa', 'Tipe harga', 'Tampilan kartu']) {
      const group = screen.getByRole('group', { name: groupName })
      for (const button of within(group).getAllByRole('button')) {
        expect(button).toHaveClass('sm:whitespace-nowrap')
      }
    }
  })

  it('renders the Card view segmented control and persists the device preference (#1105)', async () => {
    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile()

    const group = screen.getByRole('group', { name: 'Tampilan kartu' })
    const imageButton = within(group).getByRole('button', { name: 'Dengan gambar' })
    const compactButton = within(group).getByRole('button', { name: 'Ringkas' })
    expect(imageButton).toHaveAttribute('aria-pressed', 'true')
    expect(compactButton).toHaveAttribute('aria-pressed', 'false')
    expect(imageButton).toHaveClass('min-h-[44px]', 'a1-berry-cta', 'border-berry', 'text-white')
    expect(compactButton).toHaveClass('min-h-[44px]', 'border-line-control', 'bg-surface')
    expect(screen.queryByText('Berlaku di perangkat ini.')).not.toBeInTheDocument()
    const cardModeHelp = screen.getByRole('button', { name: 'Informasi tampilan kartu' })
    expect(cardModeHelp).toHaveClass('relative', 'h-6', 'w-6')
    expect(cardModeHelp).not.toHaveClass('h-11', 'w-11')
    expect(cardModeHelp.className).toContain('after:-inset-2.5')
    expect(cardModeHelp.querySelector('.lucide-circle-help')).toHaveClass('h-3.5', 'w-3.5')
    fireEvent.click(cardModeHelp)
    const cardModeDialog = screen.getByRole('dialog', { name: 'Tampilan kartu' })
    expect(within(cardModeDialog).getByText('Berlaku di perangkat ini.')).toHaveClass('text-sm')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(compactButton)
    expect(window.localStorage.getItem(CARD_MODE_STORAGE_KEY)).toBe('compact')
    expect(compactButton).toHaveAttribute('aria-pressed', 'true')
    expect(imageButton).toHaveAttribute('aria-pressed', 'false')
    expect(compactButton).toHaveClass('a1-berry-cta', 'border-berry')
    expect(compactButton).not.toHaveClass('bg-berry')
    expect(imageButton).toHaveClass('border-line-control', 'bg-surface')

    // The stored device preference wins on a later mount.
    cleanup()
    await renderProfile()
    const remountedGroup = screen.getByRole('group', { name: 'Tampilan kartu' })
    expect(within(remountedGroup).getByRole('button', { name: 'Ringkas' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(within(remountedGroup).getByRole('button', { name: 'Dengan gambar' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )

    fireEvent.click(within(remountedGroup).getByRole('button', { name: 'Dengan gambar' }))
    expect(window.localStorage.getItem(CARD_MODE_STORAGE_KEY)).toBe('image')
    expect(within(remountedGroup).getByRole('button', { name: 'Dengan gambar' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('renders the Card view control in English on the guest profile (#1105)', async () => {
    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile('/profile', 'en')

    const group = screen.getByRole('group', { name: 'Card view' })
    expect(within(group).getByRole('button', { name: 'With image' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(within(group).getByRole('button', { name: 'Compact' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    expect(screen.queryByText('Applies on this device.')).not.toBeInTheDocument()
    const cardModeHelp = screen.getByRole('button', { name: 'Card view information' })
    fireEvent.click(cardModeHelp)
    const cardModeDialog = screen.getByRole('dialog', { name: 'Card view' })
    expect(within(cardModeDialog).getByText('Applies on this device.')).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renders the price-type help popup in English on the guest profile', async () => {
    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile('/profile', 'en')

    expect(
      screen.queryByText('Choose which price is shown on product cards and in your shopping list.')
    ).not.toBeInTheDocument()
    expect(screen.queryByText(/Turn it off to see general prices/i)).not.toBeInTheDocument()
    const memberHelp = screen.getByRole('button', { name: 'Price type information' })
    fireEvent.click(memberHelp)
    const memberDialog = screen.getByRole('dialog', { name: 'Price type' })
    expect(
      within(memberDialog).getByText(
        'Choose which price is shown on product cards and in your shopping list.'
      )
    ).toBeInTheDocument()
    fireEvent.click(within(memberDialog).getAllByRole('button', { name: 'Close' })[0])
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Log in to sync' })).toBeInTheDocument()
    expect(screen.queryByText('Guest Mode (Local)')).not.toBeInTheDocument()
    const signInRegion = screen.getByRole('region', { name: /Log in to sync/i })
    expect(within(signInRegion).getAllByRole('link')).toHaveLength(1)
    expect(
      within(signInRegion).queryByRole('button', { name: /Continue without logging in/i })
    ).not.toBeInTheDocument()
    expect(
      within(signInRegion).queryByRole('link', { name: /Continue without logging in/i })
    ).not.toBeInTheDocument()
  })

  it('gates admin entry to admin role, supports import trigger, and clears queryClient on logout without wiping guest data', async () => {
    setSignedInHint()
    addGuestKeywordWatch('beras')
    seedDevicePreferences()
    let loggedOut = false

    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        if (loggedOut) {
          return jsonResponse({ error: 'unauthorized' }, 401)
        }
        return jsonResponse({
          user_id: 'u-admin-1',
          email: 'admin@rumaq.test',
          roles: ['user', 'admin'],
        })
      }
      if (url.includes('/account/settings') && (!init?.method || init.method === 'GET')) {
        return jsonResponse({
          locale: 'id',
          retailerRegionId: FIXTURE_REGION_JKT_ID,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/account/logout')) {
        loggedOut = true
        return new Response(null, { status: 204 })
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const importSpy = vi.fn()
    window.addEventListener(GUEST_IMPORT_TRIGGER_EVENT, importSpy)

    const { queryClient } = await renderProfile()
    const clearSpy = vi.spyOn(queryClient, 'clear')

    await waitFor(() => {
      expect(screen.getByText('admin@rumaq.test')).toBeInTheDocument()
    })

    // Signed-in identity card uses the plain "Akun" title (no synced pill), and
    // the Admin section exists only for admins.
    expect(screen.getByRole('heading', { level: 2, name: 'Akun' })).toBeInTheDocument()
    expect(screen.queryByText('Tersinkron di akun')).not.toBeInTheDocument()
    const adminSection = screen
      .getByRole('heading', { level: 2, name: 'Admin' })
      .closest('section') as HTMLElement
    const adminLink = within(adminSection).getByRole('link', { name: /Buka Tinjauan Admin/i })
    expect(adminLink).toHaveAttribute('href', '/admin/review')
    expect(adminLink).toHaveClass('a1-secondary-cta', 'text-a1-cream')

    // Account export moved into the Privasi & Atribusi section.
    const transparencySection = screen
      .getByRole('heading', { level: 2, name: 'Privasi & Atribusi' })
      .closest('section') as HTMLElement
    expect(
      within(transparencySection).getByRole('button', { name: 'Ekspor data akun' })
    ).toBeVisible()

    // Pending local data banner & import event trigger
    fireEvent.click(screen.getByRole('button', { name: /Impor data perangkat ini/i }))
    expect(importSpy).toHaveBeenCalledTimes(1)

    // Logout wears the shared dark secondary control (espresso + gold hairline
    // + cream), not the white outline (owner refinement 2026-12-27), and the
    // signed-in card never names the technical sign-in provider.
    expect(screen.queryByText('Tersinkron di akun')).not.toBeInTheDocument()
    expect(screen.queryByText(/AutQ/)).not.toBeInTheDocument()
    const logoutButton = screen.getByRole('button', { name: /Logout/i })
    expect(logoutButton).toHaveClass('a1-secondary-cta', 'text-a1-cream', 'min-h-[44px]')
    expect(logoutButton).not.toHaveClass('border-line-control', 'bg-surface')

    // Logout calls POST /account/logout, clears queryClient, and keeps local guest store intact
    fireEvent.click(logoutButton)
    await waitFor(() => {
      expect(clearSpy).toHaveBeenCalled()
    })
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 2, name: 'Login untuk sinkronisasi' })
      ).toBeInTheDocument()
    })
    expect(screen.queryByText('Mode Tamu (Lokal)')).not.toBeInTheDocument()
    expect(readGuestStore().watchlistItems).toHaveLength(1)
    expectDevicePreferencesPreserved()

    window.removeEventListener(GUEST_IMPORT_TRIGGER_EVENT, importSpy)
  })

  it('offers Switch account on the signed-in card without logging out first (#1218)', async () => {
    setSignedInHint()
    const meta = getCatalogFixture('one').meta
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-switch', email: 'switch@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/settings')) {
        return jsonResponse({
          locale: 'id',
          retailerRegionId: null,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile()
    await waitFor(() => {
      expect(screen.getByText('switch@rumaq.test')).toBeInTheDocument()
    })

    // The switch entry targets the sign-in flow with prompt=select_account and
    // a /profile return: the provider shows its account picker and the
    // completed flow lands back here. A cancelled chooser never reaches RumaQ's
    // callback (it handles code returns alone), so the session is simply left
    // untouched; the cancel landing itself belongs to the provider.
    expect(screen.getByRole('heading', { level: 2, name: 'Akun' })).toBeInTheDocument()
    const switchLink = screen.getByRole('link', { name: 'Ganti akun' })
    expect(switchLink).toHaveAttribute(
      'href',
      '/account/signin?return_to=%2Fprofile&prompt=select_account'
    )
    // Rare action: neutral outline matching the Ekspor data button, not the
    // gold primary CTA (owner refinement 2026-12-30).
    expect(switchLink).toHaveClass(
      'min-h-[44px]',
      'border',
      'border-line-control',
      'bg-surface',
      'text-ink'
    )
    expect(switchLink).not.toHaveClass('a1-gold-cta')
    // It is a plain navigation link: no logout request is fired on the page,
    // so the current session is never dropped before the provider hop.
    expect(fetchSpy.mock.calls.some(([input]) => String(input).includes('/account/logout'))).toBe(
      false
    )
  })

  it('hides admin entry for standard non-admin accounts', async () => {
    setSignedInHint()
    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({
          user_id: 'u-user-1',
          email: 'user@rumaq.test',
          roles: ['user'],
        })
      }
      if (url.includes('/account/settings')) {
        return jsonResponse({
          locale: 'id',
          retailerRegionId: FIXTURE_REGION_JKT_ID,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile()
    await waitFor(() => {
      expect(screen.getByText('user@rumaq.test')).toBeInTheDocument()
    })
    expect(screen.queryByRole('link', { name: /Buka Tinjauan Admin/i })).not.toBeInTheDocument()
    expect(screen.queryByText('Mode Tamu (Lokal)')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Login' })).not.toBeInTheDocument()
    const modulesSection = document.getElementById('household-modules')
    expect(modulesSection).toBeInTheDocument()
    await waitFor(() => {
      expect(
        screen.getByText('Belum ada modul rumah tangga opsional yang aktif.')
      ).toBeInTheDocument()
    })
  })

  it('syncs signed-in locale and region changes into AppShellContext without writing guest localStorage', async () => {
    setSignedInHint()
    const meta = getCatalogFixture('two-region').meta
    let currentLocale: 'id' | 'en' = 'id'
    let currentRegion: string | null = FIXTURE_REGION_JKT_ID

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({
          user_id: 'u-user-1',
          email: 'user@rumaq.test',
          roles: ['user'],
        })
      }
      if (url.includes('/account/settings') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          locale?: 'id' | 'en'
          retailerRegionId?: string | null
        }
        if (body.locale) currentLocale = body.locale
        if (body.retailerRegionId !== undefined) currentRegion = body.retailerRegionId
        return jsonResponse({
          locale: currentLocale,
          retailerRegionId: currentRegion,
          version: 2,
          updatedAt: '2026-12-01T00:05:00.000Z',
        })
      }
      if (url.includes('/account/settings')) {
        return jsonResponse({
          locale: currentLocale,
          retailerRegionId: currentRegion,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile(`/profile?regionId=${FIXTURE_REGION_JKT_ID}&tab=prefs#wilayah`)
    await waitFor(() => {
      expect(screen.getByText('user@rumaq.test')).toBeInTheDocument()
    })

    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    await waitFor(() => {
      expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-locale', 'en')
    })

    const regionSelect = screen.getByLabelText(/Preferred region|Wilayah pilihan/i)
    fireEvent.change(regionSelect, { target: { value: FIXTURE_REGION_SBY_ID } })
    await waitFor(() => {
      expect(screen.getByTestId('shell-probe')).toHaveAttribute(
        'data-region',
        FIXTURE_REGION_SBY_ID
      )
    })

    // Saving the region clears the stale explicit URL override so a reload
    // keeps the account preference.
    const url = new URL(window.location.href)
    expect(url.pathname).toBe('/profile')
    expect(url.searchParams.get('regionId')).toBeNull()
    expect(url.searchParams.get('tab')).toBe('prefs')
    expect(url.hash).toBe('#wilayah')

    // Guest localStorage must remain completely untouched
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
  })

  it('clears the stale ?lang= URL param when a signed-in user switches language on the profile (#1093)', async () => {
    setSignedInHint()
    const meta = getCatalogFixture('one').meta
    let currentLocale: 'id' | 'en' = 'en'

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-lang', email: 'lang@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/settings') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as { locale?: 'id' | 'en' }
        if (body.locale) currentLocale = body.locale
        return jsonResponse({
          locale: currentLocale,
          retailerRegionId: null,
          version: 2,
          updatedAt: '2026-12-01T00:05:00.000Z',
        })
      }
      if (url.includes('/account/settings')) {
        return jsonResponse({
          locale: currentLocale,
          retailerRegionId: null,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile('/profile?lang=en', 'en')
    await waitFor(() => {
      expect(screen.getByText('lang@rumaq.test')).toBeInTheDocument()
    })
    expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-locale', 'en')

    fireEvent.click(screen.getByRole('button', { name: 'Bahasa Indonesia' }))

    await waitFor(() => {
      expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-locale', 'id')
    })
    const url = new URL(window.location.href)
    expect(url.pathname).toBe('/profile')
    expect(url.searchParams.get('lang')).toBeNull()
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
  })

  it('normal sign-out clears hint, import flag, and ephemeral shell state while keeping guest data (G3)', async () => {
    addGuestKeywordWatch('kopi')
    seedDevicePreferences()
    setSignedInHint()
    document.cookie = `${SESSION_HINT_COOKIE_NAME}=1; Path=/`
    window.sessionStorage.setItem(SESSION_IMPORT_DISMISSED_KEY, '1')
    let loggedOut = false

    const meta = getCatalogFixture('two-region').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return loggedOut
          ? jsonResponse({ error: 'unauthorized' }, 401)
          : jsonResponse({ user_id: 'u-1', email: 'shared@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/settings') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          locale?: 'id' | 'en'
          retailerRegionId?: string | null
        }
        return jsonResponse({
          locale: body.locale ?? 'id',
          retailerRegionId: body.retailerRegionId ?? FIXTURE_REGION_SBY_ID,
          version: 2,
          updatedAt: '2026-12-01T00:05:00.000Z',
        })
      }
      if (url.includes('/account/settings')) {
        return jsonResponse({
          locale: 'id',
          retailerRegionId: FIXTURE_REGION_JKT_ID,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/account/logout')) {
        loggedOut = true
        return new Response(null, { status: 204 })
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile()
    await waitFor(() => {
      expect(screen.getByText('shared@rumaq.test')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    await waitFor(() => {
      expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-locale', 'en')
    })
    fireEvent.change(screen.getByLabelText(/Preferred region|Wilayah pilihan/i), {
      target: { value: FIXTURE_REGION_SBY_ID },
    })
    await waitFor(() => {
      expect(screen.getByTestId('shell-probe')).toHaveAttribute(
        'data-region',
        FIXTURE_REGION_SBY_ID
      )
    })
    fireEvent.click(screen.getByRole('button', { name: 'Set badge 7' }))
    expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-badge', '7')

    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
    await waitFor(() => {
      expect(hasSignedInHint()).toBe(false)
    })
    expect(window.sessionStorage.getItem(SESSION_IMPORT_DISMISSED_KEY)).toBeNull()
    expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-locale', 'id')
    expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-region', '')
    expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-badge', '0')
    expect(readGuestStore().watchlistItems).toHaveLength(1)
    expectDevicePreferencesPreserved()
  })

  it('keeps shell locale and region on a signed-in profile when settings are unsaved (version 0)', async () => {
    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        locale: 'en',
        retailerRegionId: FIXTURE_REGION_SBY_ID,
        watchlistItems: [],
        shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
      })
    )
    setSignedInHint()
    const meta = getCatalogFixture('two-region').meta
    let settingsRequested = false
    let releaseSettings!: () => void
    const settingsGate = new Promise<void>((resolve) => {
      releaseSettings = resolve
    })
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({
          user_id: 'u-unsaved-profile',
          email: 'unsaved@rumaq.test',
          roles: ['user'],
        })
      }
      if (url.includes('/account/settings')) {
        settingsRequested = true
        await settingsGate
        return jsonResponse({ locale: 'id', retailerRegionId: null, version: 0, updatedAt: null })
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { queryClient } = await renderProfile('/profile', 'en')
    await waitFor(() => {
      expect(screen.getByText('unsaved@rumaq.test')).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(settingsRequested).toBe(true)
    })
    releaseSettings()
    await waitFor(() => {
      expect(queryClient.getQueryState(accountSettingsQueryKey)?.status).toBe('success')
    })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    // Assertions run after /account/settings resolved, so a missing version-0
    // guard would show the placeholder's locale 'id' and region ''.
    expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-locale', 'en')
    expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-region', FIXTURE_REGION_SBY_ID)
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Bahasa Indonesia' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    expect(screen.getByLabelText(/Preferred region|Wilayah pilihan/i)).toHaveValue(
      FIXTURE_REGION_SBY_ID
    )
  })

  it('preserves the guest region on the first signed-in language save after a version-0 placeholder (A1)', async () => {
    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        locale: 'en',
        retailerRegionId: FIXTURE_REGION_SBY_ID,
        watchlistItems: [],
        shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
      })
    )
    setSignedInHint()
    const meta = getCatalogFixture('two-region').meta
    let saved = {
      locale: 'id',
      retailerRegionId: null as string | null,
      version: 0,
      updatedAt: null as string | null,
    }
    const patches: Array<Record<string, unknown>> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({
          user_id: 'u-first-lang',
          email: 'first-lang@rumaq.test',
          roles: ['user'],
        })
      }
      if (url.includes('/account/settings') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          locale?: 'id' | 'en'
          retailerRegionId?: string | null
        }
        patches.push(body)
        // Mirror the server insert defaults (locale ?? 'id', retailerRegionId ?? null).
        saved = {
          locale: body.locale ?? 'id',
          retailerRegionId: body.retailerRegionId ?? null,
          version: saved.version + 1,
          updatedAt: '2026-12-01T00:05:00.000Z',
        }
        return jsonResponse(saved)
      }
      if (url.includes('/account/settings')) {
        return jsonResponse(saved)
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { queryClient } = await renderProfile('/profile', 'en')
    await waitFor(() => {
      expect(screen.getByText('first-lang@rumaq.test')).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(queryClient.getQueryState(accountSettingsQueryKey)?.status).toBe('success')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Bahasa Indonesia' }))
    await waitFor(() => {
      expect(patches).toHaveLength(1)
    })
    expect(patches[0]).toEqual({
      locale: 'id',
      retailerRegionId: FIXTURE_REGION_SBY_ID,
      expectedVersion: 0,
    })
    await waitFor(() => {
      expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-locale', 'id')
    })
    // The untouched guest region survives the server insert defaults.
    expect(screen.getByLabelText(/Preferred region|Wilayah pilihan/i)).toHaveValue(
      FIXTURE_REGION_SBY_ID
    )
  })

  it('preserves the guest locale on the first signed-in region save after a version-0 placeholder (A1)', async () => {
    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        locale: 'en',
        retailerRegionId: FIXTURE_REGION_SBY_ID,
        watchlistItems: [],
        shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
      })
    )
    setSignedInHint()
    const meta = getCatalogFixture('two-region').meta
    let saved = {
      locale: 'id',
      retailerRegionId: null as string | null,
      version: 0,
      updatedAt: null as string | null,
    }
    const patches: Array<Record<string, unknown>> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({
          user_id: 'u-first-region',
          email: 'first-region@rumaq.test',
          roles: ['user'],
        })
      }
      if (url.includes('/account/settings') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          locale?: 'id' | 'en'
          retailerRegionId?: string | null
        }
        patches.push(body)
        // Mirror the server insert defaults (locale ?? 'id', retailerRegionId ?? null).
        saved = {
          locale: body.locale ?? 'id',
          retailerRegionId: body.retailerRegionId ?? null,
          version: saved.version + 1,
          updatedAt: '2026-12-01T00:05:00.000Z',
        }
        return jsonResponse(saved)
      }
      if (url.includes('/account/settings')) {
        return jsonResponse(saved)
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { queryClient } = await renderProfile('/profile', 'en')
    await waitFor(() => {
      expect(screen.getByText('first-region@rumaq.test')).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(queryClient.getQueryState(accountSettingsQueryKey)?.status).toBe('success')
    })

    fireEvent.change(screen.getByLabelText(/Preferred region|Wilayah pilihan/i), {
      target: { value: FIXTURE_REGION_JKT_ID },
    })
    await waitFor(() => {
      expect(patches).toHaveLength(1)
    })
    expect(patches[0]).toEqual({
      locale: 'en',
      retailerRegionId: FIXTURE_REGION_JKT_ID,
      expectedVersion: 0,
    })
    await waitFor(() => {
      expect(screen.getByTestId('shell-probe')).toHaveAttribute(
        'data-region',
        FIXTURE_REGION_JKT_ID
      )
    })
    // The untouched guest locale survives the server insert defaults.
    expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-locale', 'en')
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Bahasa Indonesia' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
  })

  it('omits the untouched region on a pre-resolution signed-in language save (C1)', async () => {
    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        locale: 'en',
        retailerRegionId: FIXTURE_REGION_SBY_ID,
        watchlistItems: [],
        shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
      })
    )
    setSignedInHint()
    const meta = getCatalogFixture('two-region').meta
    let saved = {
      locale: 'en',
      retailerRegionId: FIXTURE_REGION_JKT_ID as string | null,
      version: 1,
      updatedAt: '2026-12-01T00:00:00.000Z' as string | null,
    }
    let settingsRequested = false
    let releaseSettings!: () => void
    const settingsGate = new Promise<void>((resolve) => {
      releaseSettings = resolve
    })
    const patches: Array<Record<string, unknown>> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({
          user_id: 'u-preload-lang',
          email: 'preload-lang@rumaq.test',
          roles: ['user'],
        })
      }
      if (url.includes('/account/settings') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          locale?: 'id' | 'en'
          retailerRegionId?: string | null
        }
        patches.push(body)
        // Mirror the server PATCH: omitted fields keep the saved row.
        saved = {
          locale: body.locale ?? saved.locale,
          retailerRegionId:
            body.retailerRegionId !== undefined ? body.retailerRegionId : saved.retailerRegionId,
          version: saved.version + 1,
          updatedAt: '2026-12-01T00:05:00.000Z',
        }
        return jsonResponse(saved)
      }
      if (url.includes('/account/settings')) {
        settingsRequested = true
        await settingsGate
        return jsonResponse(saved)
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { queryClient } = await renderProfile('/profile', 'en')
    await waitFor(() => {
      expect(screen.getByText('preload-lang@rumaq.test')).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(settingsRequested).toBe(true)
    })
    expect(queryClient.getQueryState(accountSettingsQueryKey)?.status).toBe('pending')

    fireEvent.click(screen.getByRole('button', { name: 'Bahasa Indonesia' }))
    await waitFor(() => {
      expect(patches).toHaveLength(1)
    })
    // Before /account/settings resolves, the shell/guest region (Surabaya) is
    // a fallback: the language PATCH must not send it and clear the saved JKT.
    expect(patches[0]).toEqual({ locale: 'id' })
    expect(saved.retailerRegionId).toBe(FIXTURE_REGION_JKT_ID)
    await waitFor(() => {
      expect(screen.getByTestId('shell-probe')).toHaveAttribute('data-locale', 'id')
    })
    expect(screen.getByLabelText(/Preferred region|Wilayah pilihan/i)).toHaveValue(
      FIXTURE_REGION_JKT_ID
    )

    releaseSettings()
    await waitFor(() => {
      expect(queryClient.getQueryState(accountSettingsQueryKey)?.status).toBe('success')
    })
    expect(saved.retailerRegionId).toBe(FIXTURE_REGION_JKT_ID)
    expect(screen.getByLabelText(/Preferred region|Wilayah pilihan/i)).toHaveValue(
      FIXTURE_REGION_JKT_ID
    )
  })

  it('omits the untouched locale on a pre-resolution signed-in region save (C1)', async () => {
    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({
        schemaVersion: 1,
        locale: 'en',
        retailerRegionId: FIXTURE_REGION_SBY_ID,
        watchlistItems: [],
        shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
      })
    )
    setSignedInHint()
    const meta = getCatalogFixture('two-region').meta
    let saved = {
      locale: 'id',
      retailerRegionId: FIXTURE_REGION_JKT_ID as string | null,
      version: 1,
      updatedAt: '2026-12-01T00:00:00.000Z' as string | null,
    }
    let settingsRequested = false
    let releaseSettings!: () => void
    const settingsGate = new Promise<void>((resolve) => {
      releaseSettings = resolve
    })
    const patches: Array<Record<string, unknown>> = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({
          user_id: 'u-preload-region',
          email: 'preload-region@rumaq.test',
          roles: ['user'],
        })
      }
      if (url.includes('/account/settings') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          locale?: 'id' | 'en'
          retailerRegionId?: string | null
        }
        patches.push(body)
        // Mirror the server PATCH: omitted fields keep the saved row.
        saved = {
          locale: body.locale ?? saved.locale,
          retailerRegionId:
            body.retailerRegionId !== undefined ? body.retailerRegionId : saved.retailerRegionId,
          version: saved.version + 1,
          updatedAt: '2026-12-01T00:05:00.000Z',
        }
        return jsonResponse(saved)
      }
      if (url.includes('/account/settings')) {
        settingsRequested = true
        await settingsGate
        return jsonResponse(saved)
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { queryClient } = await renderProfile('/profile', 'en')
    await waitFor(() => {
      expect(screen.getByText('preload-region@rumaq.test')).toBeInTheDocument()
    })
    await waitFor(() => {
      expect(settingsRequested).toBe(true)
    })
    expect(queryClient.getQueryState(accountSettingsQueryKey)?.status).toBe('pending')

    fireEvent.change(screen.getByLabelText(/Preferred region|Wilayah pilihan/i), {
      target: { value: FIXTURE_REGION_JKT_ID },
    })
    await waitFor(() => {
      expect(patches).toHaveLength(1)
    })
    // Before /account/settings resolves, the shell/guest locale (en) is a
    // fallback: the region PATCH must not send it and clear the saved 'id'.
    expect(patches[0]).toEqual({ retailerRegionId: FIXTURE_REGION_JKT_ID })
    expect(saved.locale).toBe('id')
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Bahasa Indonesia' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
    })

    releaseSettings()
    await waitFor(() => {
      expect(queryClient.getQueryState(accountSettingsQueryKey)?.status).toBe('success')
    })
    expect(saved.locale).toBe('id')
  })

  it('returns the sign-in card after sign-out without a continue-without-login detour', async () => {
    setSignedInHint()
    let loggedOut = false

    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return loggedOut
          ? jsonResponse({ error: 'unauthorized' }, 401)
          : jsonResponse({ user_id: 'u-3', email: 'return-guest@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/settings')) {
        return jsonResponse({
          locale: 'id',
          retailerRegionId: null,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/account/logout')) {
        loggedOut = true
        return new Response(null, { status: 204 })
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile()
    await waitFor(() => {
      expect(screen.getByText('return-guest@rumaq.test')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /Logout/i }))
    await waitFor(() => {
      expect(hasSignedInHint()).toBe(false)
    })
    // Logout keeps the guest profile mounted, so the sign-in card must come back in this session.
    expect(
      await screen.findByRole('region', { name: /Login untuk sinkronisasi/i })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 2, name: 'Login untuk sinkronisasi' })
    ).toBeInTheDocument()
    expect(screen.queryByText('Mode Tamu (Lokal)')).not.toBeInTheDocument()
    expect(screen.queryByText(/Lanjut tanpa login/i)).not.toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Login' })).toHaveLength(1)
  })

  it('shared-device sign-out also clears local guest storage after confirmation (G3)', async () => {
    addGuestKeywordWatch('susu')
    addGuestCustomShoppingItem({ customLabel: 'Telur' })
    seedDevicePreferences()
    setSignedInHint()
    window.sessionStorage.setItem(SESSION_IMPORT_DISMISSED_KEY, '1')
    let loggedOut = false

    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return loggedOut
          ? jsonResponse({ error: 'unauthorized' }, 401)
          : jsonResponse({ user_id: 'u-2', email: 'device@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/settings')) {
        return jsonResponse({
          locale: 'id',
          retailerRegionId: null,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/account/logout')) {
        loggedOut = true
        return new Response(null, { status: 204 })
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile()
    await waitFor(() => {
      expect(screen.getByText('device@rumaq.test')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /Keluar & hapus data perangkat ini/i }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Ya, keluar & hapus/i }))

    await waitFor(() => {
      expect(loggedOut).toBe(true)
      expect(hasSignedInHint()).toBe(false)
      expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
    })
    expectDevicePreferencesCleared()
    expect(window.sessionStorage.getItem(SESSION_IMPORT_DISMISSED_KEY)).toBeNull()
  })

  it('completes local cleanup when POST /account/logout returns 401 (expired session) and preserves error on 500', async () => {
    addGuestKeywordWatch('beras')
    seedDevicePreferences()
    setSignedInHint()
    document.cookie = `${SESSION_HINT_COOKIE_NAME}=1; Path=/`
    window.sessionStorage.setItem(SESSION_IMPORT_DISMISSED_KEY, '1')
    let logoutStatus = 500
    let sessionAlive = true

    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return sessionAlive
          ? jsonResponse({ user_id: 'u-exp', email: 'exp@rumaq.test', roles: ['user'] })
          : jsonResponse({ error: 'unauthorized' }, 401)
      }
      if (url.includes('/account/settings')) {
        return jsonResponse({
          locale: 'id',
          retailerRegionId: null,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/account/logout')) {
        if (logoutStatus === 401) {
          sessionAlive = false
        }
        return jsonResponse(
          { error: logoutStatus === 401 ? 'unauthorized' : 'internal' },
          logoutStatus
        )
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile()
    await waitFor(() => {
      expect(screen.getByText('exp@rumaq.test')).toBeInTheDocument()
    })

    // 500 preserves error banner and does not wipe hint or guest store
    fireEvent.click(screen.getByRole('button', { name: /Logout/i }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Belum dapat keluar saat ini. Coba lagi.')
    })
    expect(hasSignedInHint()).toBe(true)
    expect(readGuestStore().watchlistItems).toHaveLength(1)
    expectDevicePreferencesPreserved()

    // 401 on normal sign-out completes cleanup and preserves guest store
    logoutStatus = 401
    fireEvent.click(screen.getByRole('button', { name: /Logout/i }))
    await waitFor(() => {
      expect(hasSignedInHint()).toBe(false)
      expect(
        screen.getByRole('heading', { level: 2, name: 'Login untuk sinkronisasi' })
      ).toBeInTheDocument()
    })
    expect(screen.queryByText('Mode Tamu (Lokal)')).not.toBeInTheDocument()
    expect(window.sessionStorage.getItem(SESSION_IMPORT_DISMISSED_KEY)).toBeNull()
    expect(readGuestStore().watchlistItems).toHaveLength(1)
    expectDevicePreferencesPreserved()
  })

  it('completes shared-device local wipe when POST /account/logout returns 401 and disables cancel while pending', async () => {
    addGuestKeywordWatch('gula')
    seedDevicePreferences()
    setSignedInHint()
    window.sessionStorage.setItem(SESSION_IMPORT_DISMISSED_KEY, '1')
    let releaseLogout!: () => void
    const logoutGate = new Promise<void>((resolve) => {
      releaseLogout = resolve
    })
    let sessionAlive = true

    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return sessionAlive
          ? jsonResponse({ user_id: 'u-exp2', email: 'exp2@rumaq.test', roles: ['user'] })
          : jsonResponse({ error: 'unauthorized' }, 401)
      }
      if (url.includes('/account/settings')) {
        return jsonResponse({
          locale: 'id',
          retailerRegionId: null,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/account/logout')) {
        await logoutGate
        sessionAlive = false
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile()
    await waitFor(() => {
      expect(screen.getByText('exp2@rumaq.test')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /Keluar & hapus data perangkat ini/i }))
    const cancelBtn = screen.getByRole('button', { name: /Batal/i })
    fireEvent.click(screen.getByRole('button', { name: /Ya, keluar & hapus/i }))

    await waitFor(() => {
      expect(cancelBtn).toBeDisabled()
    })

    releaseLogout()

    await waitFor(() => {
      expect(hasSignedInHint()).toBe(false)
      expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
    })
    expectDevicePreferencesCleared()
    expect(window.sessionStorage.getItem(SESSION_IMPORT_DISMISSED_KEY)).toBeNull()
  })

  it('clears device preferences from the signed-in pending-local clear while keeping the session and account settings (#1249)', async () => {
    setSignedInHint()
    addGuestKeywordWatch('beras')
    addGuestCustomShoppingItem({ customLabel: 'Gula' })
    seedDevicePreferences()
    const patchCalls: unknown[] = []

    const meta = getCatalogFixture('one').meta
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-pending', email: 'pending@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/settings')) {
        if ((init?.method ?? '').toUpperCase() === 'PATCH') {
          patchCalls.push(init?.body)
        }
        return jsonResponse({
          locale: 'id',
          retailerRegionId: FIXTURE_REGION_JKT_ID,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.includes('/account/household')) {
        return emptyHouseholdResponse()
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(meta)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderProfile()
    await waitFor(() => {
      expect(screen.getByText('pending@rumaq.test')).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Ringkas' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Non-member' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )

    const pendingClearButton = screen.getByRole('button', {
      name: /Hapus data lokal perangkat ini/i,
    })
    expect(pendingClearButton).toHaveClass(
      'min-h-[44px]',
      'border-berry/20',
      'bg-berry-soft',
      'text-berry-deep'
    )
    fireEvent.click(pendingClearButton)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Ya, hapus data lokal/i }))

    await waitFor(() => {
      expect(readGuestStore().watchlistItems).toHaveLength(0)
      expect(readGuestStore().shoppingList.items).toHaveLength(0)
      expect(screen.getByRole('button', { name: 'Dengan gambar' })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      expect(screen.getByRole('button', { name: 'Member' })).toHaveAttribute('aria-pressed', 'true')
    })
    expectDevicePreferencesCleared()
    expect(screen.getByText('Data lokal perangkat ini telah dihapus.')).toBeInTheDocument()
    // Signed-in session and account settings stay intact.
    expect(hasSignedInHint()).toBe(true)
    expect(screen.getByText('pending@rumaq.test')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Akun' })).toBeInTheDocument()
    expect(screen.queryByText('Tersinkron di akun')).not.toBeInTheDocument()
    expect(screen.queryByText('Ada data lokal di perangkat ini')).not.toBeInTheDocument()
    expect(patchCalls).toHaveLength(0)
  })
})
