import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import axe from 'axe-core'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import { getCatalogFixture } from '../../fixtures/catalog-fixtures'
import { createI18nInstance } from '../../i18n'
import { householdQueryKey, type HouseholdOverviewDto } from '../../lib/household-queries'
import type { PantryItemDto, PantryListResponseDto } from '../../lib/pantry-queries'
import { createWebQueryClient } from '../../lib/public-queries'
import { clearSignedInHint, setSignedInHint } from '../../lib/session-hint'
import { createAppRouter } from '../../router'
import { HomePage } from '../catalog/HomePage'
import { PantryPage } from './PantryPage'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function typeInto(input: HTMLElement, text: string) {
  fireEvent.change(input, { target: { value: '' } })
  let typed = ''
  for (const char of text) {
    typed += char
    fireEvent.change(input, { target: { value: typed } })
    expect(input).toHaveValue(typed)
  }
}

function makeHouseholdOverview(pantryEnabled: boolean): HouseholdOverviewDto {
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

function makePantryItem(overrides: Partial<PantryItemDto>): PantryItemDto {
  return {
    id: 'p-1',
    householdId: 'hh-1',
    productId: null,
    product: null,
    name: 'Susu UHT Full Cream',
    quantity: 2,
    unitLabel: 'kotak',
    storageLocation: 'fridge',
    categorySlug: 'susu-uht',
    taxonomyVersion: 'v0.4',
    expiresOn: '2026-12-30',
    expiryStatus: 'expiring_urgent',
    daysUntilExpiry: 3,
    status: 'active',
    consumedAt: null,
    note: null,
    version: 1,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  }
}

function makePantryListResponse(items: PantryItemDto[]): PantryListResponseDto {
  return {
    items,
    summary: {
      activeCount: items.filter((i) => i.status === 'active').length,
      expiredCount: items.filter((i) => i.status === 'active' && i.expiryStatus === 'expired')
        .length,
      expiringUrgentCount: items.filter(
        (i) => i.status === 'active' && i.expiryStatus === 'expiring_urgent'
      ).length,
      expiringSoonCount: items.filter(
        (i) => i.status === 'active' && i.expiryStatus === 'expiring_soon'
      ).length,
      consumedCount: items.filter((i) => i.status === 'consumed').length,
    },
    urgentThresholdDays: 3,
    expiringThresholdDays: 7,
    asOfDate: '2026-12-27',
  }
}

const DEFAULT_LISTS_RESPONSE = {
  lists: [
    {
      id: 'list-default',
      name: 'Belanja',
      isDefault: true,
      source: 'manual',
      version: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      items: [],
    },
  ],
}

async function renderPantry(locale: 'id' | 'en' = 'id') {
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: ['/household/pantry'] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance(locale)

  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale={locale}>
          <RouterContextProvider router={router}>
            <PantryPage />
          </RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  return { ...rendered, queryClient, router }
}

async function renderHome(locale: 'id' | 'en' = 'id') {
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: ['/'] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance(locale)

  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale={locale}>
          <RouterContextProvider router={router}>
            <HomePage />
          </RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  return { ...rendered, queryClient }
}

describe('PantryPage (M8.2 Web)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.localStorage.clear()
    window.sessionStorage.clear()
    clearSignedInHint()
  })

  it('redirects to /shopping with zero /account/household/pantry/* fetches and no guard UI when module is off (P1=A, #1319)', async () => {
    setSignedInHint()
    let pantryCalls = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'keluarga@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household/pantry/')) {
        pantryCalls += 1
        return jsonResponse({ error: 'module_disabled' }, 403)
      }
      if (url.includes('/account/household')) {
        return jsonResponse(makeHouseholdOverview(false))
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { container, router } = await renderPantry('id')

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/shopping')
    })
    expect(pantryCalls).toBe(0)
    expect(screen.queryByText('Stok Dapur sedang nonaktif')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Buka Pengaturan Modul/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Stok' })).not.toBeInTheDocument()

    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations).toEqual([])
  })

  it('redirects guests to /shopping with zero /account/* fetches and no guard UI (#1319)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      throw new Error(`Unexpected fetch: ${String(input)}`)
    })

    const { router } = await renderPantry('id')

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/shopping')
    })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(screen.queryByText('Stok Dapur sedang nonaktif')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Login' })).not.toBeInTheDocument()
  })

  it('renders all 5 P3=B two-tier WIB expiry badge states with icon + explicit text and passes axe-core', async () => {
    setSignedInHint()
    const items: PantryItemDto[] = [
      makePantryItem({
        id: 'p-expired',
        name: 'Roti Tawar',
        expiresOn: '2026-12-25',
        expiryStatus: 'expired',
        daysUntilExpiry: -2,
      }),
      makePantryItem({
        id: 'p-today',
        name: 'Tahu Putih',
        expiresOn: '2026-12-27',
        expiryStatus: 'expiring_urgent',
        daysUntilExpiry: 0,
      }),
      makePantryItem({
        id: 'p-urgent',
        name: 'Susu UHT',
        expiresOn: '2026-12-29',
        expiryStatus: 'expiring_urgent',
        daysUntilExpiry: 2,
      }),
      makePantryItem({
        id: 'p-soon',
        name: 'Keju Cheddar',
        expiresOn: '2027-01-01',
        expiryStatus: 'expiring_soon',
        daysUntilExpiry: 5,
      }),
      makePantryItem({
        id: 'p-safe',
        name: 'Beras Ramos',
        expiresOn: '2027-01-20',
        expiryStatus: 'safe',
        daysUntilExpiry: 24,
        storageLocation: 'pantry',
      }),
      makePantryItem({
        id: 'p-undated',
        name: 'Garam Halus',
        expiresOn: null,
        expiryStatus: 'undated',
        daysUntilExpiry: null,
        storageLocation: 'pantry',
      }),
    ]

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'keluarga@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household/pantry/items')) {
        return jsonResponse(makePantryListResponse(items))
      }
      if (url.includes('/account/household')) {
        return jsonResponse(makeHouseholdOverview(true))
      }
      if (url.includes('/account/lists')) {
        return jsonResponse(DEFAULT_LISTS_RESPONSE)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { container } = await renderPantry('id')

    await waitFor(() => {
      expect(screen.getByText('Roti Tawar')).toBeInTheDocument()
    })

    // Non-color cues: every badge has distinct icon + explicit text label
    const expiredCard = screen.getByTestId('pantry-item-p-expired')
    const expiredBadge = expiredCard.querySelector('[data-expiry-status="expired"]')
    expect(expiredBadge).toHaveTextContent('Kedaluwarsa 2 hari lalu')
    expect(expiredBadge?.querySelector('svg')).not.toBeNull()

    const todayCard = screen.getByTestId('pantry-item-p-today')
    const todayBadge = todayCard.querySelector('[data-expiry-status="expiring_urgent"]')
    expect(todayBadge).toHaveTextContent('Mendesak · Hari ini')
    expect(todayBadge?.querySelector('svg')).not.toBeNull()

    const urgentCard = screen.getByTestId('pantry-item-p-urgent')
    const urgentBadge = urgentCard.querySelector('[data-expiry-status="expiring_urgent"]')
    expect(urgentBadge).toHaveTextContent('Mendesak · sisa 2 hari')
    expect(urgentBadge?.querySelector('svg')).not.toBeNull()

    const soonCard = screen.getByTestId('pantry-item-p-soon')
    const soonBadge = soonCard.querySelector('[data-expiry-status="expiring_soon"]')
    expect(soonBadge).toHaveTextContent('Segera · sisa 5 hari')
    expect(soonBadge?.querySelector('svg')).not.toBeNull()

    const safeCard = screen.getByTestId('pantry-item-p-safe')
    const safeBadge = safeCard.querySelector('[data-expiry-status="safe"]')
    expect(safeBadge).toHaveTextContent('Aman · 24 hari')
    expect(safeBadge?.querySelector('svg')).not.toBeNull()

    const undatedCard = screen.getByTestId('pantry-item-p-undated')
    const undatedBadge = undatedCard.querySelector('[data-expiry-status="undated"]')
    expect(undatedBadge).toHaveTextContent('Tanpa tanggal')
    expect(undatedBadge?.querySelector('svg')).not.toBeNull()

    // Check touch target classes on action buttons
    const buttons = within(expiredCard).getAllByRole('button')
    for (const btn of buttons) {
      expect(btn.className).toContain('min-h-[44px]')
    }

    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations).toEqual([])
  })

  it('supports create with catalog picker autocomplete, edit error inline, delete modal locking, stepper 1->0 consume, restock, and Shopping bridge', async () => {
    setSignedInHint()
    let items: PantryItemDto[] = [
      makePantryItem({
        id: 'p-catalog',
        productId: 'prod-sania',
        product: {
          id: 'prod-sania',
          brand: 'Sania',
          name: 'Minyak Goreng Pouch',
          sizeLabel: '2 L',
          packLabel: 'pouch',
          variant: null,
          categorySlug: 'minyak-goreng',
          image: null,
        },
        name: 'Sania Minyak Goreng Pouch',
        quantity: 1,
        unitLabel: 'pouch',
        storageLocation: 'pantry',
        categorySlug: 'minyak-goreng',
        expiryStatus: 'safe',
        daysUntilExpiry: 30,
        version: 2,
      }),
      makePantryItem({
        id: 'p-custom',
        name: 'Telur Ayam Kampung',
        quantity: 1,
        unitLabel: 'pcs',
        storageLocation: 'fridge',
        categorySlug: 'telur',
        expiryStatus: 'expiring_soon',
        daysUntilExpiry: 5,
        version: 1,
      }),
    ]

    const createdBodies: Array<Record<string, unknown>> = []
    const patchedBodies: Array<{ id: string; body: Record<string, unknown> }> = []
    const shoppingBodies: Array<Record<string, unknown>> = []
    let failNextCreate = false
    const deleteGate: { release: (() => void) | null } = { release: null }

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'keluarga@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household/pantry/catalog-search')) {
        return jsonResponse({
          products: [
            {
              id: 'prod-indomie',
              brand: 'Indomie',
              name: 'Mi Goreng Original',
              sizeLabel: '85 g',
              packLabel: 'bungkus',
              variant: null,
              categorySlug: 'mi-instan-pasta',
              image: null,
            },
          ],
        })
      }
      if (url.includes('/account/household/pantry/items/') && method === 'PATCH') {
        const id = url.split('/items/')[1]?.split('?')[0] ?? ''
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        patchedBodies.push({ id, body })
        items = items.map((row) => {
          if (row.id !== id) return row
          const nextQty = typeof body.quantity === 'number' ? body.quantity : row.quantity
          const nextStatus =
            body.status === 'consumed' || nextQty === 0
              ? 'consumed'
              : body.status === 'active'
                ? 'active'
                : row.status
          return {
            ...row,
            quantity: nextQty,
            status: nextStatus,
            consumedAt: nextStatus === 'consumed' ? '2026-12-27T05:00:00.000Z' : null,
            expiresOn: 'expiresOn' in body ? (body.expiresOn as string | null) : row.expiresOn,
            version: row.version + 1,
          }
        })
        const updated = items.find((r) => r.id === id)
        return jsonResponse({ item: updated })
      }
      if (url.includes('/account/household/pantry/items/') && method === 'DELETE') {
        const id = url.split('/items/')[1]?.split('?')[0] ?? ''
        await new Promise<void>((resolve) => {
          deleteGate.release = resolve
        })
        items = items.filter((row) => row.id !== id)
        return new Response(null, { status: 204 })
      }
      if (url.includes('/account/household/pantry/items') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        if (failNextCreate) {
          failNextCreate = false
          return jsonResponse({ error: 'limit_exceeded' }, 409)
        }
        createdBodies.push(body)
        const created = makePantryItem({
          id: 'p-created',
          name: String(body.name),
          productId: (body.productId as string | null) ?? null,
          quantity: Number(body.quantity ?? 1),
          unitLabel: (body.unitLabel as string | null) ?? null,
          storageLocation: (body.storageLocation as PantryItemDto['storageLocation']) ?? 'pantry',
          categorySlug: (body.categorySlug as string | null) ?? null,
          expiresOn: (body.expiresOn as string | null) ?? null,
          expiryStatus: 'undated',
          daysUntilExpiry: null,
          version: 1,
        })
        items = [created, ...items]
        return jsonResponse({ item: created }, 201)
      }
      if (url.includes('/account/household/pantry/items') && method === 'GET') {
        const parsed = new URL(url, 'http://localhost')
        const statusParam = parsed.searchParams.get('status') ?? 'active'
        const filtered =
          statusParam === 'all' ? items : items.filter((row) => row.status === statusParam)
        return jsonResponse(makePantryListResponse(filtered))
      }
      if (url.includes('/account/lists/list-default/items') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        shoppingBodies.push(body)
        return jsonResponse({ item: { id: 'li-1' } }, 201)
      }
      if (url.includes('/account/lists')) {
        return jsonResponse(DEFAULT_LISTS_RESPONSE)
      }
      if (url.includes('/account/household')) {
        return jsonResponse(makeHouseholdOverview(true))
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderPantry('id')
    await waitFor(() => {
      expect(screen.getByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    })

    // Module settings live in Profil; the Pantry header no longer duplicates the link.
    expect(screen.queryByRole('link', { name: /Pengaturan modul/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Tambah Barang' })).toBeInTheDocument()

    // 1. Shopping bridge for catalog-linked item sends kind: 'product'
    const catalogCard = screen.getByTestId('pantry-item-p-catalog')
    fireEvent.click(within(catalogCard).getByRole('button', { name: 'Tambah ke Belanja' }))
    await waitFor(() => {
      expect(shoppingBodies).toHaveLength(1)
    })
    expect(shoppingBodies[0]).toEqual({
      kind: 'product',
      productId: 'prod-sania',
      quantity: 1,
      unitLabel: 'pouch',
    })
    expect(screen.getByRole('status')).toHaveTextContent(
      'Sania Minyak Goreng Pouch ditambahkan ke Daftar Belanja.'
    )
    expect(screen.getByRole('link', { name: /Buka Daftar Belanja/i })).toHaveAttribute(
      'href',
      '/shopping'
    )

    // 2. Shopping bridge for free-text item sends kind: 'custom'
    const customCard = screen.getByTestId('pantry-item-p-custom')
    fireEvent.click(within(customCard).getByRole('button', { name: 'Tambah ke Belanja' }))
    await waitFor(() => {
      expect(shoppingBodies).toHaveLength(2)
    })
    expect(shoppingBodies[1]).toEqual({
      kind: 'custom',
      customLabel: 'Telur Ayam Kampung',
      quantity: 1,
      unitLabel: 'pcs',
    })

    // 3. Stepper 1 -> 0 sends quantity: 0 transitioning to consumed
    fireEvent.click(
      within(customCard).getByRole('button', { name: 'Kurangi jumlah Telur Ayam Kampung' })
    )
    await waitFor(() => {
      expect(patchedBodies.some((p) => p.id === 'p-custom' && p.body.quantity === 0)).toBe(true)
    })
    expect(patchedBodies.find((p) => p.id === 'p-custom')?.body).toEqual({
      quantity: 0,
      expectedVersion: 1,
    })

    // Switch to Habis tab and restock
    fireEvent.click(screen.getByRole('button', { name: 'Habis' }))
    await waitFor(() => {
      expect(screen.getByText('Telur Ayam Kampung')).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Isi Ulang' }))
    await waitFor(() => {
      expect(patchedBodies.some((p) => p.id === 'p-custom' && p.body.status === 'active')).toBe(
        true
      )
    })
    expect(patchedBodies.at(-1)?.body).toEqual({
      status: 'active',
      quantity: 1,
      expiresOn: null,
      expectedVersion: 2,
    })

    // 4. Create item modal with catalog picker autocomplete + 409 limit_exceeded inline alert
    fireEvent.click(screen.getByRole('button', { name: 'Tersedia' }))
    fireEvent.click(screen.getByRole('button', { name: 'Tambah Barang' }))
    const dialog = await screen.findByRole('dialog')

    const combobox = within(dialog).getByRole('combobox', { name: /Cari di katalog RumaQ/i })
    fireEvent.change(combobox, { target: { value: 'indomie' } })
    const option = await within(dialog).findByRole('option', {
      name: /Indomie Mi Goreng Original/i,
    })
    fireEvent.mouseDown(option)

    expect(within(dialog).getByLabelText(/Nama barang/i)).toHaveValue('Indomie Mi Goreng Original')
    expect(within(dialog).getByLabelText(/Satuan/i)).toHaveValue('bungkus')
    expect(within(dialog).getByLabelText(/Kategori/i)).toHaveValue('mi-instan-pasta')

    // First submit returns 409 limit_exceeded -> modal-local role="alert"
    failNextCreate = true
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan Barang' }))
    await waitFor(() => {
      expect(within(dialog).getByRole('alert').textContent).toMatch(/Batas maksimum 500 barang/i)
    })

    // Retry succeeds
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan Barang' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(createdBodies[0]).toMatchObject({
      name: 'Indomie Mi Goreng Original',
      productId: 'prod-indomie',
      quantity: 1,
      unitLabel: 'bungkus',
      categorySlug: 'mi-instan-pasta',
    })

    // 5. Delete modal locks close/cancel while pending
    const createdCard = await screen.findByTestId('pantry-item-p-created')
    fireEvent.click(
      within(createdCard).getByRole('button', { name: 'Hapus Indomie Mi Goreng Original' })
    )
    const deleteDialog = await screen.findByRole('dialog')
    fireEvent.click(within(deleteDialog).getByRole('button', { name: 'Hapus Barang' }))
    await waitFor(() => {
      expect(within(deleteDialog).getByRole('button', { name: 'Batal' })).toBeDisabled()
      expect(within(deleteDialog).getByRole('button', { name: 'Tutup' })).toBeDisabled()
    })
    deleteGate.release?.()
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('evicts cached pantry queries, invalidates household, and redirects on 403 module_disabled', async () => {
    setSignedInHint()
    let pantryEnabled = true

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'keluarga@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household/pantry/items/p-1') && method === 'PATCH') {
        pantryEnabled = false
        return jsonResponse({ error: 'module_disabled', moduleKey: 'pantry' }, 403)
      }
      if (url.includes('/account/household/pantry/items') && method === 'GET') {
        if (!pantryEnabled) {
          return jsonResponse({ error: 'module_disabled', moduleKey: 'pantry' }, 403)
        }
        return jsonResponse(makePantryListResponse([makePantryItem({ id: 'p-1' })]))
      }
      if (url.includes('/account/household')) {
        return jsonResponse(makeHouseholdOverview(pantryEnabled))
      }
      if (url.includes('/account/lists')) {
        return jsonResponse(DEFAULT_LISTS_RESPONSE)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { queryClient, router } = await renderPantry('id')
    const removeSpy = vi.spyOn(queryClient, 'removeQueries')
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

    await waitFor(() => {
      expect(screen.getByText('Susu UHT Full Cream')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Tandai Habis' }))

    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/shopping')
    })
    expect(removeSpy).toHaveBeenCalledWith({ queryKey: ['account', 'pantry'] })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['account', 'household'] })
    expect(screen.queryByText('Stok Dapur sedang nonaktif')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Buka Pengaturan Modul/i })).not.toBeInTheDocument()
  })

  it('displays stored generic pcs as barang in Indonesian pantry UI while keeping the raw unit in the edit input', async () => {
    setSignedInHint()
    const item = makePantryItem({
      id: 'p-unit',
      name: 'Telur Ayam',
      quantity: 1,
      unitLabel: 'pcs',
      storageLocation: 'fridge',
      expiryStatus: 'safe',
      daysUntilExpiry: 10,
    })
    const patchedBodies: Array<Record<string, unknown>> = []

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'keluarga@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household/pantry/items/p-unit') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        patchedBodies.push(body)
        return jsonResponse({ item: { ...item, ...body, version: 2 } })
      }
      if (url.includes('/account/household/pantry/items') && method === 'GET') {
        return jsonResponse(makePantryListResponse([item]))
      }
      if (url.includes('/account/household')) {
        return jsonResponse(makeHouseholdOverview(true))
      }
      if (url.includes('/account/lists')) {
        return jsonResponse(DEFAULT_LISTS_RESPONSE)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderPantry('id')
    const card = await screen.findByTestId('pantry-item-p-unit')
    expect(within(card).getByText('barang')).toBeInTheDocument()
    expect(screen.queryByText(/\bpcs\b/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Ubah Telur Ayam' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/Satuan/i)).toHaveValue('pcs')
    expect(within(dialog).getByRole('button', { name: 'barang' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan Perubahan' }))

    await waitFor(() => {
      expect(patchedBodies).toHaveLength(1)
    })
    expect(patchedBodies[0]).toMatchObject({ unitLabel: 'pcs' })
  })

  it('keeps typed pcs/barang verbatim in the pantry unit input without localising keystrokes', async () => {
    setSignedInHint()
    const item = makePantryItem({
      id: 'p-unit-raw',
      name: 'Garam Dapur',
      quantity: 2,
      unitLabel: 'kotak',
      storageLocation: 'pantry',
      expiryStatus: 'safe',
      daysUntilExpiry: 10,
    })
    const patchedBodies: Array<Record<string, unknown>> = []

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'keluarga@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household/pantry/items/p-unit-raw') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        patchedBodies.push(body)
        return jsonResponse({ item: { ...item, ...body, version: 2 } })
      }
      if (url.includes('/account/household/pantry/items') && method === 'GET') {
        return jsonResponse(makePantryListResponse([item]))
      }
      if (url.includes('/account/household')) {
        return jsonResponse(makeHouseholdOverview(true))
      }
      if (url.includes('/account/lists')) {
        return jsonResponse(DEFAULT_LISTS_RESPONSE)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderPantry('id')
    await screen.findByTestId('pantry-item-p-unit-raw')
    fireEvent.click(screen.getByRole('button', { name: 'Ubah Garam Dapur' }))
    const dialog = await screen.findByRole('dialog')
    const unitInput = within(dialog).getByLabelText(/Satuan/i)
    expect(unitInput).toHaveValue('kotak')
    typeInto(unitInput, 'pcs')
    typeInto(unitInput, 'barang')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan Perubahan' }))

    await waitFor(() => {
      expect(patchedBodies).toHaveLength(1)
    })
    expect(patchedBodies[0]).toMatchObject({ unitLabel: 'barang' })
  })

  it('edits consumed items without sending quantity > 0 without status active ([A1])', async () => {
    setSignedInHint()
    const consumedItem = makePantryItem({
      id: 'p-consumed',
      name: 'Kecap Manis',
      quantity: 0,
      status: 'consumed',
      consumedAt: '2026-12-26T00:00:00.000Z',
      expiresOn: null,
      expiryStatus: 'undated',
      daysUntilExpiry: null,
      version: 3,
    })
    const patchedBodies: Array<Record<string, unknown>> = []

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'keluarga@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household/pantry/items/p-consumed') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        patchedBodies.push(body)
        return jsonResponse({ item: { ...consumedItem, ...body, version: 4 } })
      }
      if (url.includes('/account/household/pantry/items') && method === 'GET') {
        const parsed = new URL(url, 'http://localhost')
        const statusParam = parsed.searchParams.get('status') ?? 'active'
        return jsonResponse(
          makePantryListResponse(statusParam === 'consumed' ? [consumedItem] : [])
        )
      }
      if (url.includes('/account/household')) {
        return jsonResponse(makeHouseholdOverview(true))
      }
      if (url.includes('/account/lists')) {
        return jsonResponse(DEFAULT_LISTS_RESPONSE)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderPantry('id')
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Habis' })).toBeInTheDocument()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Habis' }))
    await waitFor(() => {
      expect(screen.getByText('Kecap Manis')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Ubah Kecap Manis' }))
    const dialog = await screen.findByRole('dialog')
    const qtyInput = within(dialog).getByLabelText(/Jumlah/i)
    expect(qtyInput).toHaveValue(0)
    expect(qtyInput).toBeDisabled()
    expect(within(dialog).getByText(/Gunakan tombol Isi Ulang/i)).toBeInTheDocument()

    fireEvent.change(within(dialog).getByLabelText(/Catatan/i), {
      target: { value: 'Botol kaca sedang' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan Perubahan' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(patchedBodies).toHaveLength(1)
    expect(patchedBodies[0]).not.toHaveProperty('quantity')
    expect(patchedBodies[0]).toMatchObject({
      name: 'Kecap Manis',
      note: 'Botol kaca sedang',
      expectedVersion: 3,
    })
  })

  it('closes edit modal and refreshes pantry on 409 version_conflict ([B1])', async () => {
    setSignedInHint()
    const item = makePantryItem({ id: 'p-conflict', name: 'Minyak Kelapa', version: 2 })
    let listFetches = 0

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'keluarga@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household/pantry/items/p-conflict') && method === 'PATCH') {
        return jsonResponse({ error: 'version_conflict' }, 409)
      }
      if (url.includes('/account/household/pantry/items') && method === 'GET') {
        listFetches += 1
        return jsonResponse(makePantryListResponse([item]))
      }
      if (url.includes('/account/household')) {
        return jsonResponse(makeHouseholdOverview(true))
      }
      if (url.includes('/account/lists')) {
        return jsonResponse(DEFAULT_LISTS_RESPONSE)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderPantry('id')
    await waitFor(() => {
      expect(screen.getByText('Minyak Kelapa')).toBeInTheDocument()
    })
    const initialFetches = listFetches

    fireEvent.click(screen.getByRole('button', { name: 'Ubah Minyak Kelapa' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan Perubahan' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(screen.getByRole('alert').textContent).toMatch(
      /Barang ini diubah dari sesi lain \(409\)/i
    )
    await waitFor(() => {
      expect(listFetches).toBeGreaterThan(initialFetches)
    })
  })

  it('omits role=listbox while catalog picker is searching or empty ([B3]) and debounces pantry search ([B2])', async () => {
    setSignedInHint()
    const searchQueries: string[] = []

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'keluarga@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household/pantry/catalog-search')) {
        return jsonResponse({ products: [] })
      }
      if (url.includes('/account/household/pantry/items')) {
        const parsed = new URL(url, 'http://localhost')
        const q = parsed.searchParams.get('q')
        if (q) {
          searchQueries.push(q)
        }
        return jsonResponse(makePantryListResponse([makePantryItem({ id: 'p-1' })]))
      }
      if (url.includes('/account/household')) {
        return jsonResponse(makeHouseholdOverview(true))
      }
      if (url.includes('/account/lists')) {
        return jsonResponse(DEFAULT_LISTS_RESPONSE)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderPantry('id')
    await waitFor(() => {
      expect(screen.getByText('Susu UHT Full Cream')).toBeInTheDocument()
    })

    // [B2] Typing multiple characters debounces to a single query
    const searchInput = screen.getByPlaceholderText(/Cari nama bahan atau catatan/i)
    fireEvent.change(searchInput, { target: { value: 's' } })
    fireEvent.change(searchInput, { target: { value: 'su' } })
    fireEvent.change(searchInput, { target: { value: 'susu' } })
    expect(searchQueries).toEqual([])
    await waitFor(() => {
      expect(searchQueries).toEqual(['susu'])
    })

    // [B3] Empty catalog search renders role=status without role=listbox
    fireEvent.click(screen.getByRole('button', { name: 'Tambah Barang' }))
    const dialog = await screen.findByRole('dialog')
    const combobox = within(dialog).getByRole('combobox', { name: /Cari di katalog RumaQ/i })
    fireEvent.change(combobox, { target: { value: 'zzzzz' } })
    expect(within(dialog).queryByRole('listbox')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(within(dialog).getByRole('status').textContent).toMatch(
        /Produk terverifikasi tidak ditemukan/i
      )
    })
    expect(within(dialog).queryByRole('listbox')).not.toBeInTheDocument()
  })
})

describe('HomePage conditional Pantry shortcut (P1=A & #1073)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.localStorage.clear()
    window.sessionStorage.clear()
    clearSignedInHint()
  })

  it('makes zero /account/me or /account/household requests and hides shortcut for pure guests', async () => {
    const fixture = getCatalogFixture('one')
    let accountCalls = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/')) {
        accountCalls += 1
        return jsonResponse({ error: 'unauthorized' }, 401)
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(fixture.meta)
      }
      if (url.includes('/api/v1/home')) {
        return jsonResponse(fixture.homeByRegion.all ?? Object.values(fixture.homeByRegion)[0])
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderHome('id')
    await waitFor(() => {
      expect(screen.getByTestId('home-hero-count')).toBeInTheDocument()
    })
    expect(accountCalls).toBe(0)
    expect(screen.queryByRole('link', { name: /Stok Dapur/i })).not.toBeInTheDocument()
  })

  it('shows shortcut on Home only when signed in and Pantry is enabled', async () => {
    setSignedInHint()
    const fixture = getCatalogFixture('one')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'keluarga@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household')) {
        return jsonResponse(makeHouseholdOverview(true))
      }
      if (url.includes('/account/lists')) {
        return jsonResponse(DEFAULT_LISTS_RESPONSE)
      }
      if (url.includes('/account/watchlists')) {
        return jsonResponse({ watchlists: [] })
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(fixture.meta)
      }
      if (url.includes('/api/v1/home')) {
        return jsonResponse(fixture.homeByRegion.all ?? Object.values(fixture.homeByRegion)[0])
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderHome('id')
    // The shortcut is a gold pill inside the hero actions row (owner review
    // 2026-12-27), labelled "Stok" beside the Favorit pill.
    const link = await screen.findByRole('link', { name: 'Stok' })
    expect(link).toHaveAttribute('href', '/household/pantry')
    expect(link).toHaveClass('a1-gold-cta', 'shrink-0', 'text-a1-espresso')
    expect(link.closest('[aria-labelledby="home-hero-heading"]')).not.toBeNull()
    expect(link.querySelector('.lucide-package')).not.toBeNull()
  })

  it('hides the shortcut on Home when signed in but Pantry is disabled', async () => {
    setSignedInHint()
    const fixture = getCatalogFixture('one')
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/me')) {
        return jsonResponse({ user_id: 'u-1', email: 'keluarga@rumaq.test', roles: ['user'] })
      }
      if (url.includes('/account/household')) {
        return jsonResponse(makeHouseholdOverview(false))
      }
      if (url.includes('/account/lists')) {
        return jsonResponse(DEFAULT_LISTS_RESPONSE)
      }
      if (url.includes('/account/watchlists')) {
        return jsonResponse({ watchlists: [] })
      }
      if (url.includes('/api/v1/meta')) {
        return jsonResponse(fixture.meta)
      }
      if (url.includes('/api/v1/home')) {
        return jsonResponse(fixture.homeByRegion.all ?? Object.values(fixture.homeByRegion)[0])
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { queryClient } = await renderHome('id')
    await waitFor(() => {
      expect(screen.getByTestId('home-hero-count')).toBeInTheDocument()
      expect(queryClient.getQueryState(householdQueryKey)?.status).toBe('success')
    })
    expect(screen.queryByRole('link', { name: 'Stok' })).not.toBeInTheDocument()
  })
})
