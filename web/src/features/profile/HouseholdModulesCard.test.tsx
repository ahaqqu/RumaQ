import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import axe from 'axe-core'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import { createI18nInstance } from '../../i18n'
import type { HouseholdOverviewDto } from '../../lib/household-queries'
import { createWebQueryClient } from '../../lib/public-queries'
import { createAppRouter } from '../../router'
import { HouseholdModulesCard } from './HouseholdModulesCard'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

async function renderCard(locale: 'id' | 'en' = 'id') {
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: ['/profile'] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance(locale)

  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale={locale}>
          <RouterContextProvider router={router}>
            <HouseholdModulesCard />
          </RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  return { ...rendered, queryClient }
}

describe('HouseholdModulesCard', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('renders a calm empty state with zero coming-soon cards when no modules are registered', async () => {
    const overview: HouseholdOverviewDto = {
      household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
      modules: [],
    }
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/account/household')) {
        return jsonResponse(overview)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { container } = await renderCard('id')

    await waitFor(() => {
      expect(
        screen.getByText('Belum ada modul rumah tangga opsional yang aktif.')
      ).toBeInTheDocument()
    })
    expect(screen.queryByText(/Segera hadir/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Coming soon/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Stok Dapur/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Struk|Receipts|Tasks|Calendar|Documents/i)).not.toBeInTheDocument()

    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(results.violations).toEqual([])
  })

  it('supports full pantry lifecycle: enable, disable retention, export while disabled, and typed purge', async () => {
    let state: HouseholdOverviewDto = {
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
    }

    const patchCalls: Array<{ enabled: boolean; expectedVersion?: number }> = []
    const purgeCalls: Array<{
      confirmModuleKey: string
      confirmText: string
      disableAfterPurge?: boolean
    }> = []
    let exportCalls = 0
    let releasePurge: (() => void) | null = null

    const createObjectURL = vi.fn(() => 'blob:mock-export')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true })
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    let capturedDownload = ''
    const originalCreateElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const el = originalCreateElement(tagName)
      if (tagName.toLowerCase() === 'a') {
        const origClick = el.click.bind(el)
        el.click = () => {
          capturedDownload = el.getAttribute('download') ?? ''
          origClick()
        }
      }
      return el
    })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/account/household/modules/pantry') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          enabled: boolean
          expectedVersion?: number
        }
        patchCalls.push(body)
        const nextMod = {
          ...state.modules[0],
          enabled: body.enabled,
          enabledAt: body.enabled ? '2026-12-25T05:00:00.000Z' : state.modules[0].enabledAt,
          disabledAt: body.enabled ? state.modules[0].disabledAt : '2026-12-25T06:00:00.000Z',
          retainedItemCount: body.enabled ? 3 : 3,
          version: state.modules[0].version + 1,
        }
        state = { ...state, modules: [nextMod] }
        return jsonResponse({ module: nextMod })
      }
      if (url.endsWith('/account/household/modules/pantry/export')) {
        exportCalls += 1
        return jsonResponse({
          schemaVersion: 1,
          moduleKey: 'pantry',
          householdId: 'hh-1',
          exportedAt: '2026-12-25T07:10:00.000Z',
          data: { items: [{ id: 'p-1', name: 'Susu UHT' }] },
        })
      }
      if (url.endsWith('/account/household/modules/pantry/purge') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as {
          confirmModuleKey: string
          confirmText: string
          disableAfterPurge?: boolean
        }
        purgeCalls.push(body)
        if (releasePurge === null) {
          await new Promise<void>((resolve) => {
            releasePurge = resolve
          })
        }
        const deletedCount = state.modules[0].retainedItemCount
        const nextEnabled = body.disableAfterPurge ? false : state.modules[0].enabled
        state = {
          ...state,
          modules: [
            {
              ...state.modules[0],
              enabled: nextEnabled,
              retainedItemCount: 0,
              version: state.modules[0].version + 1,
            },
          ],
        }
        return jsonResponse({
          moduleKey: 'pantry',
          deletedCount,
          purgedAt: '2026-12-25T07:15:00.000Z',
          enabled: nextEnabled,
        })
      }
      if (url.endsWith('/account/household')) {
        return jsonResponse(state)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const { queryClient, container } = await renderCard('id')
    const removeQueriesSpy = vi.spyOn(queryClient, 'removeQueries')

    await waitFor(() => {
      expect(screen.getByText('Stok Dapur')).toBeInTheDocument()
    })
    expect(screen.getByTestId('module-experimental-badge')).toHaveTextContent('Eksperimental')

    // Short heading, no subtitle, no household-name chip, and no status chip
    // (owner refinement 2026-12-30).
    expect(screen.getByRole('heading', { level: 2, name: 'Modul' })).toBeInTheDocument()
    expect(
      screen.queryByText(/Aktifkan hanya fitur tambahan yang keluargamu butuhkan/i)
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Rumahku')).not.toBeInTheDocument()
    expect(screen.queryByText('Nonaktif')).not.toBeInTheDocument()
    expect(screen.queryByText('Aktif')).not.toBeInTheDocument()

    // Switch meets 44x44 minimum target and starts unchecked
    const toggleSwitch = screen.getByRole('switch', { name: /Stok Dapur/i })
    expect(toggleSwitch).toHaveAttribute('aria-checked', 'false')
    expect(toggleSwitch.className).toContain('min-h-[44px]')
    expect(toggleSwitch.className).toContain('min-w-[44px]')
    const track = toggleSwitch.firstElementChild as HTMLElement
    expect(track).toHaveClass('border-line-control', 'bg-surface-2')
    // Description sits at full width below the title/toggle row.
    const description = screen.getByText(
      'Catat stok bahan di rumah, tanggal kedaluwarsa, dan pindahkan ke daftar belanja saat hampir habis.'
    )
    expect(description).toHaveClass('text-sm', 'text-ink-2')
    expect(description.previousElementSibling).toContainElement(toggleSwitch)
    expect(screen.queryByRole('link', { name: /Buka Stok Dapur/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Ekspor data/i })).not.toBeInTheDocument()

    // 1. Enable module
    fireEvent.click(toggleSwitch)
    await waitFor(() => {
      expect(patchCalls).toEqual([{ enabled: true, expectedVersion: 1 }])
      expect(toggleSwitch).toHaveAttribute('aria-checked', 'true')
      // Selected/active state: berry track (owner refinement 2026-12-30), not
      // the gold action ramp or the old emerald, and no duplicate status chip.
      expect(track).toHaveClass('border-berry', 'bg-berry')
      expect(track).not.toHaveClass('bg-gold')
      expect(track).not.toHaveClass('bg-[image:var(--a1-gold-button)]')
      expect(track).not.toHaveClass('bg-emerald-ink')
      expect(screen.queryByText('Aktif')).not.toBeInTheDocument()
      const pantryLink = screen.getByRole('link', { name: /Buka Stok Dapur/i })
      expect(pantryLink).toHaveAttribute('href', '/household/pantry')
      expect(pantryLink).toHaveClass('a1-secondary-cta', 'text-a1-cream')
      expect(pantryLink).not.toHaveClass('a1-gold-cta')
      expect(screen.getByText('3 barang tersimpan')).toBeInTheDocument()
    })

    // Seed stale module rows in QueryCache to verify immediate removal on disable
    queryClient.setQueryData(['account', 'pantry', 'items'], [{ id: 'p-1', name: 'Susu UHT' }])

    // 2. Disable module opens retention modal before PATCH
    fireEvent.click(toggleSwitch)
    const disableDialog = await screen.findByRole('dialog')
    expect(
      within(disableDialog).getByText(
        'Data tetap disimpan, tidak dihapus. Menu dan penulisan baru akan dimatikan.'
      )
    ).toBeInTheDocument()
    const disableConfirm = within(disableDialog).getByRole('button', {
      name: /Nonaktifkan modul/i,
    })
    expect(disableConfirm).toHaveClass('a1-gold-cta')
    fireEvent.click(disableConfirm)

    await waitFor(() => {
      expect(patchCalls).toEqual([
        { enabled: true, expectedVersion: 1 },
        { enabled: false, expectedVersion: 2 },
      ])
      expect(removeQueriesSpy).toHaveBeenCalledWith({ queryKey: ['account', 'pantry'] })
      expect(queryClient.getQueryData(['account', 'pantry', 'items'])).toBeUndefined()
      expect(toggleSwitch).toHaveAttribute('aria-checked', 'false')
      const offTrack = toggleSwitch.firstElementChild as HTMLElement
      expect(offTrack).toHaveClass('border-line-control', 'bg-surface-2')
      expect(screen.queryByText('Nonaktif')).not.toBeInTheDocument()
    })

    // Retained count & data controls remain visible while disabled
    expect(screen.getByText('3 barang tersimpan')).toBeInTheDocument()

    // 3. Export data works while disabled with dated filename
    fireEvent.click(screen.getByRole('button', { name: /Ekspor data/i }))
    await waitFor(() => {
      expect(exportCalls).toBe(1)
      expect(createObjectURL).toHaveBeenCalledTimes(1)
      expect(anchorClickSpy).toHaveBeenCalledTimes(1)
      expect(capturedDownload).toBe('rumaq-pantry-export-2026-12-25.json')
    })

    // 4. Purge modal while disabled requires typed confirmation and disables controls while pending
    fireEvent.click(screen.getByRole('button', { name: /Hapus Permanen Data/i }))
    const purgeDialog = await screen.findByRole('dialog')
    expect(within(purgeDialog).getByText(/3 data tersimpan/i)).toBeInTheDocument()
    const confirmInput = within(purgeDialog).getByLabelText(/Ketik pantry/i)
    const submitPurgeBtn = within(purgeDialog).getByRole('button', { name: /Ya, hapus permanen/i })
    const cancelPurgeBtn = within(purgeDialog).getByRole('button', { name: /Batal/i })

    // Already disabled, so optional disable-after-purge checkbox is hidden
    expect(within(purgeDialog).queryByRole('checkbox')).not.toBeInTheDocument()
    expect(submitPurgeBtn).toBeDisabled()

    // Non-matching word keeps submit disabled
    fireEvent.change(confirmInput, { target: { value: 'wrong' } })
    expect(submitPurgeBtn).toBeDisabled()

    // Matching word (trimmed, case-insensitive) enables submit
    fireEvent.change(confirmInput, { target: { value: ' PANTRY ' } })
    expect(submitPurgeBtn).not.toBeDisabled()

    // Axe check while purge dialog is open
    const modalAxe = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })
    expect(modalAxe.violations).toEqual([])

    // Seed cache again to verify purge also removes module queries immediately
    queryClient.setQueryData(['account', 'pantry', 'items'], [{ id: 'p-1', name: 'Susu UHT' }])
    removeQueriesSpy.mockClear()

    fireEvent.click(submitPurgeBtn)
    await waitFor(() => {
      expect(cancelPurgeBtn).toBeDisabled()
      expect(within(purgeDialog).getByRole('button', { name: /Tutup/i })).toBeDisabled()
    })

    // Resolve purge
    ;(releasePurge as (() => void) | null)?.()

    await waitFor(() => {
      expect(purgeCalls).toEqual([
        {
          confirmModuleKey: 'pantry',
          confirmText: 'PANTRY',
          disableAfterPurge: false,
        },
      ])
      expect(removeQueriesSpy).toHaveBeenCalledWith({ queryKey: ['account', 'pantry'] })
      expect(queryClient.getQueryData(['account', 'pantry', 'items'])).toBeUndefined()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByText(/3 data dari Stok Dapur telah dihapus permanen/i)).toBeInTheDocument()
    })
  })

  it('defaults disableAfterPurge checkbox to false when purging an enabled module', async () => {
    const overview: HouseholdOverviewDto = {
      household: { id: 'hh-1', name: 'Rumahku', role: 'admin', version: 1 },
      modules: [
        {
          moduleKey: 'pantry',
          enabled: true,
          enabledAt: '2026-12-25T05:00:00.000Z',
          disabledAt: null,
          retainedItemCount: 2,
          version: 3,
        },
      ],
    }

    let capturedBody: Record<string, unknown> | null = null
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/account/household/modules/pantry/purge') && init?.method === 'POST') {
        capturedBody = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>
        return jsonResponse({
          moduleKey: 'pantry',
          deletedCount: 2,
          purgedAt: '2026-12-25T07:20:00.000Z',
          enabled: true,
        })
      }
      if (url.endsWith('/account/household')) {
        return jsonResponse(overview)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderCard('id')
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Hapus Permanen Data/i })).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /Hapus Permanen Data/i }))
    const dialog = await screen.findByRole('dialog')
    const checkbox = within(dialog).getByRole('checkbox', {
      name: /Juga nonaktifkan modul setelah data dihapus/i,
    })
    expect(checkbox).not.toBeChecked()

    fireEvent.change(within(dialog).getByLabelText(/Ketik pantry/i), {
      target: { value: 'pantry' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: /Ya, hapus permanen/i }))

    await waitFor(() => {
      expect(capturedBody).toEqual({
        confirmModuleKey: 'pantry',
        confirmText: 'pantry',
        disableAfterPurge: false,
      })
    })
  })

  it('disables toggle and purge for read-only member role while keeping export enabled', async () => {
    const overview: HouseholdOverviewDto = {
      household: { id: 'hh-1', name: 'Rumah Bersama', role: 'member', version: 1 },
      modules: [
        {
          moduleKey: 'pantry',
          enabled: true,
          enabledAt: '2026-12-25T05:00:00.000Z',
          disabledAt: null,
          retainedItemCount: 4,
          version: 1,
        },
      ],
    }

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/account/household')) {
        return jsonResponse(overview)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderCard('en')
    await waitFor(() => {
      expect(screen.getByRole('note')).toBeInTheDocument()
    })

    expect(screen.getByTestId('module-experimental-badge')).toHaveTextContent('Experimental')
    expect(screen.getByRole('switch', { name: /Pantry/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Permanently Delete Data/i })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Export data/i })).not.toBeDisabled()
  })

  it('handles 409 version conflict by showing alert and refetching household state', async () => {
    let householdFetches = 0
    const overview: HouseholdOverviewDto = {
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
    }

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/account/household/modules/pantry') && init?.method === 'PATCH') {
        return jsonResponse({ error: 'version_conflict' }, 409)
      }
      if (url.endsWith('/account/household')) {
        householdFetches += 1
        return jsonResponse(overview)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderCard('id')
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: /Stok Dapur/i })).toBeInTheDocument()
    })
    const initialFetches = householdFetches

    fireEvent.click(screen.getByRole('switch', { name: /Stok Dapur/i }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('409')
      expect(householdFetches).toBeGreaterThan(initialFetches)
    })
  })

  it('shows inline alert inside the open purge dialog on failure and refetches household state on 403', async () => {
    let householdFetches = 0
    let purgeStatus = 500
    const overview: HouseholdOverviewDto = {
      household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
      modules: [
        {
          moduleKey: 'pantry',
          enabled: true,
          enabledAt: '2026-12-25T05:00:00.000Z',
          disabledAt: null,
          retainedItemCount: 3,
          version: 2,
        },
      ],
    }

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/account/household/modules/pantry/purge') && init?.method === 'POST') {
        return jsonResponse(
          { error: purgeStatus === 403 ? 'forbidden_role' : 'internal_error' },
          purgeStatus
        )
      }
      if (url.endsWith('/account/household')) {
        householdFetches += 1
        return jsonResponse(overview)
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    await renderCard('id')
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Hapus Permanen Data/i })).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /Hapus Permanen Data/i }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Ketik pantry/i), {
      target: { value: 'pantry' },
    })

    // 500 error shows alert directly inside open aria-modal dialog
    fireEvent.click(within(dialog).getByRole('button', { name: /Ya, hapus permanen/i }))
    await waitFor(() => {
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        'Gagal menghapus data modul. Periksa kata konfirmasi lalu coba lagi.'
      )
    })

    // 403 forbidden_role shows forbidden alert inside modal and refetches household state
    const fetchesBefore403 = householdFetches
    purgeStatus = 403
    fireEvent.click(within(dialog).getByRole('button', { name: /Ya, hapus permanen/i }))
    await waitFor(() => {
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        'Hanya pemilik atau admin rumah tangga yang dapat melakukan tindakan ini.'
      )
      expect(householdFetches).toBeGreaterThan(fetchesBefore403)
    })
  })
})
