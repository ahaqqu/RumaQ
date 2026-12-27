import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance } from '../../i18n'
import type { AdminStoreSourceDto } from '../../lib/admin-queries'
import { PublicationAndOpsPanel } from './PublicationAndOpsPanel'
import { StoreSourcesSection } from './StoreSourcesSection'

const SUPERINDO_ID = '01930000-0000-7000-8000-000000000301'
const HIJRAH_ID = '01930000-0000-7000-8000-000000000302'

function makeSource(overrides: Partial<AdminStoreSourceDto> = {}): AdminStoreSourceDto {
  return {
    id: SUPERINDO_ID,
    storeCode: 'superindo-jabodetabek-palembang',
    name: 'Superindo (Jabodetabek-Palembang)',
    pluginSlug: 'superindo',
    retailerId: '01930000-0000-7000-8000-000000000001',
    retailerSlug: 'superindo',
    retailerName: 'Superindo',
    regionId: '01930000-0000-7000-8000-000000000101',
    regionCode: 'jabodetabek-palembang',
    regionName: 'Jabodetabek-Palembang',
    runMode: 'manual_only',
    publicVisibility: 'public',
    certificationState: 'uncertified',
    runnable: true,
    version: 3,
    latestCertification: null,
    ...overrides,
  }
}

function makeHijrahSource(overrides: Partial<AdminStoreSourceDto> = {}): AdminStoreSourceDto {
  return makeSource({
    id: HIJRAH_ID,
    storeCode: 'hijrah-meatshop-jabodetabek-bandung',
    name: 'Hijrahfood Meatshop (Jabodetabek-Bandung)',
    pluginSlug: 'instagram-promo',
    retailerId: '01930000-0000-7000-8000-000000000002',
    retailerSlug: 'hijrah-meatshop',
    retailerName: 'Hijrahfood Meatshop',
    regionId: '01930000-0000-7000-8000-000000000102',
    regionCode: 'jabodetabek-bandung',
    regionName: 'Jabodetabek-Bandung',
    version: 1,
    ...overrides,
  })
}

function renderWithQuery(node: React.ReactElement, locale: 'id' | 'en' = 'id') {
  const i18n = createI18nInstance(locale)
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>{node}</QueryClientProvider>
    </I18nextProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('StoreSourcesSection', () => {
  it('always fetches and displays all registered store sources even when effectiveStoreSourceId is null', async () => {
    const superindo = makeSource({
      runMode: 'scheduled',
      certificationState: 'certified',
      latestCertification: {
        id: 'cert-1',
        certifiedBy: 'admin-1',
        scope: 'superindo-jabodetabek-palembang-gate-c4-weekly',
        createdAt: '2026-12-27T04:00:00.000Z',
      },
    })
    const hijrah = makeHijrahSource()

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/admin/sources') {
        return new Response(JSON.stringify({ sources: [superindo, hijrah] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('{}', { status: 404 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await renderWithQuery(
      <PublicationAndOpsPanel detail={null} fallbackStoreSourceId={null} />,
      'id'
    )

    expect(
      await screen.findByTestId('store-source-card-superindo-jabodetabek-palembang')
    ).toBeInTheDocument()
    expect(
      screen.getByTestId('store-source-card-hijrah-meatshop-jabodetabek-bandung')
    ).toBeInTheDocument()
    expect(screen.getByText(/Katalog Super Hemat dan Promo Koran/i)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/admin/sources',
      expect.objectContaining({ method: 'GET' })
    )
  })

  it('toggles a certified store between Manual and Auto (Scheduled) in 1 click without opening the modal', async () => {
    let superindo = makeSource({
      runMode: 'manual_only',
      certificationState: 'certified',
      version: 4,
      latestCertification: {
        id: 'cert-1',
        certifiedBy: 'admin-1',
        scope: 'superindo-gate-c4-weekly',
        createdAt: '2026-12-27T04:00:00.000Z',
      },
    })
    const posted: Array<{ url: string; body: Record<string, unknown> }> = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/api/admin/sources') {
          return new Response(JSON.stringify({ sources: [superindo] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === `/api/admin/sources/${SUPERINDO_ID}/run-mode`) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            runMode: AdminStoreSourceDto['runMode']
            expectedVersion: number
          }
          posted.push({ url, body })
          superindo = { ...superindo, runMode: body.runMode, version: body.expectedVersion + 1 }
          return new Response(
            JSON.stringify({
              storeSourceId: SUPERINDO_ID,
              runMode: superindo.runMode,
              version: superindo.version,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderWithQuery(<StoreSourcesSection />, 'en')

    const autoBtn = await screen.findByRole('button', { name: 'Auto (Scheduled)' })
    fireEvent.click(autoBtn)

    await waitFor(() =>
      expect(posted).toContainEqual({
        url: `/api/admin/sources/${SUPERINDO_ID}/run-mode`,
        body: { runMode: 'scheduled', expectedVersion: 4 },
      })
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    // Instant 1-click Pause to Manual with bumped version
    const pauseBtn = await screen.findByRole('button', { name: 'Pause to Manual' })
    fireEvent.click(pauseBtn)

    await waitFor(() =>
      expect(posted).toContainEqual({
        url: `/api/admin/sources/${SUPERINDO_ID}/run-mode`,
        body: { runMode: 'manual_only', expectedVersion: 5 },
      })
    )
    expect(
      await screen.findByText(/Source run mode updated to manual_only \(v6\)/i)
    ).toBeInTheDocument()
  })

  it('opens guided 1-step certification modal for an uncertified store, chains certify -> setRunMode, and disables controls while submitting', async () => {
    let hijrah = makeHijrahSource({ version: 2, certificationState: 'uncertified' })
    const calls: Array<{ url: string; body: Record<string, unknown> }> = []
    let resolveCertify!: () => void

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/api/admin/sources') {
          return new Response(JSON.stringify({ sources: [hijrah] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === `/api/admin/sources/${HIJRAH_ID}/certify`) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            scope: string
            expectedVersion: number
          }
          calls.push({ url, body })
          await new Promise<void>((resolve) => {
            resolveCertify = resolve
          })
          hijrah = {
            ...hijrah,
            certificationState: 'certified',
            version: body.expectedVersion + 1,
            latestCertification: {
              id: 'cert-h1',
              certifiedBy: 'admin-1',
              scope: body.scope,
              createdAt: '2026-12-27T12:00:00.000Z',
            },
          }
          return new Response(
            JSON.stringify({
              storeSourceId: HIJRAH_ID,
              certificationState: 'certified',
              version: hijrah.version,
              certification: hijrah.latestCertification,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/sources/${HIJRAH_ID}/run-mode`) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            runMode: AdminStoreSourceDto['runMode']
            expectedVersion: number
          }
          calls.push({ url, body })
          hijrah = { ...hijrah, runMode: body.runMode, version: body.expectedVersion + 1 }
          return new Response(
            JSON.stringify({
              storeSourceId: HIJRAH_ID,
              runMode: hijrah.runMode,
              version: hijrah.version,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderWithQuery(<StoreSourcesSection />, 'en')

    fireEvent.click(await screen.findByRole('button', { name: 'Auto (Scheduled)' }))

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog.textContent).toMatch(/Katalog Super Hemat and Promo Koran/i)
    expect(dialog.textContent).toMatch(/hard USD spend cap/i)

    const scopeInput = within(dialog).getByLabelText(
      /Certification scope label/i
    ) as HTMLInputElement
    expect(scopeInput.value).toBe('hijrah-meatshop-jabodetabek-bandung-gate-c5-weekly')

    fireEvent.change(scopeInput, { target: { value: 'hijrah-gate-c5-custom' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /Certify & enable Auto/i }))

    // Controls disabled while submitting
    await waitFor(() => {
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
      expect(within(dialog).getByRole('button', { name: 'Close' })).toBeDisabled()
      expect(within(dialog).getByRole('button', { name: 'Saving…' })).toBeDisabled()
    })

    // Resolve step 1 -> step 2 chains automatically with bumped expectedVersion (3)
    resolveCertify()

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    expect(calls).toEqual([
      {
        url: `/api/admin/sources/${HIJRAH_ID}/certify`,
        body: { scope: 'hijrah-gate-c5-custom', expectedVersion: 2 },
      },
      {
        url: `/api/admin/sources/${HIJRAH_ID}/run-mode`,
        body: { runMode: 'scheduled', expectedVersion: 3 },
      },
    ])
    expect(
      await screen.findByText(
        /certified \(hijrah-gate-c5-custom\) and enabled for Auto \(Scheduled\) \(v4\)/i
      )
    ).toBeInTheDocument()
  })

  it('handles partial failure (certify succeeds, setRunMode returns 409) by refreshing and retrying without re-certifying', async () => {
    let hijrah = makeHijrahSource({ version: 2, certificationState: 'uncertified' })
    let certifyCalls = 0
    let runModeCalls = 0
    let listCalls = 0
    const runModeVersions: number[] = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/api/admin/sources') {
          listCalls += 1
          return new Response(JSON.stringify({ sources: [hijrah] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === `/api/admin/sources/${HIJRAH_ID}/certify`) {
          certifyCalls += 1
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            scope: string
            expectedVersion: number
          }
          hijrah = {
            ...hijrah,
            certificationState: 'certified',
            version: body.expectedVersion + 1,
            latestCertification: {
              id: 'cert-h1',
              certifiedBy: 'admin-1',
              scope: body.scope,
              createdAt: '2026-12-27T12:00:00.000Z',
            },
          }
          return new Response(
            JSON.stringify({
              storeSourceId: HIJRAH_ID,
              certificationState: 'certified',
              version: hijrah.version,
              certification: hijrah.latestCertification,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/sources/${HIJRAH_ID}/run-mode`) {
          runModeCalls += 1
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            runMode: AdminStoreSourceDto['runMode']
            expectedVersion: number
          }
          runModeVersions.push(body.expectedVersion)
          if (runModeCalls === 1) {
            // Simulate concurrent version bump to 5 before step 2 landed
            hijrah = { ...hijrah, version: 5 }
            return new Response(
              JSON.stringify({ error: 'version_conflict', message: 'Version conflict' }),
              { status: 409, headers: { 'content-type': 'application/json' } }
            )
          }
          hijrah = { ...hijrah, runMode: body.runMode, version: body.expectedVersion + 1 }
          return new Response(
            JSON.stringify({
              storeSourceId: HIJRAH_ID,
              runMode: hijrah.runMode,
              version: hijrah.version,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderWithQuery(<StoreSourcesSection />, 'en')
    fireEvent.click(await screen.findByRole('button', { name: 'Auto (Scheduled)' }))
    const dialog = await screen.findByRole('dialog')
    const initialListCalls = listCalls

    fireEvent.click(within(dialog).getByRole('button', { name: /Certify & enable Auto/i }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert.textContent).toMatch(/Certification succeeded/i)
    expect(alert.textContent).toMatch(/Version conflict/i)
    expect(certifyCalls).toBe(1)
    expect(runModeCalls).toBe(1)
    expect(listCalls).toBeGreaterThan(initialListCalls)
    expect(within(dialog).getByLabelText(/Certification scope label/i)).toBeDisabled()

    // Retry should NOT call certify again and should use refreshed v5
    fireEvent.click(within(dialog).getByRole('button', { name: /Retry Auto \(Scheduled\)/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(certifyCalls).toBe(1)
    expect(runModeCalls).toBe(2)
    expect(runModeVersions).toEqual([3, 5])
  })

  it('keeps modal open with alert and skips setRunMode when certify fails with 409', async () => {
    let hijrah = makeHijrahSource({ version: 2, certificationState: 'recertification_required' })
    let runModeCalled = false
    let listCalls = 0

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/api/admin/sources') {
          listCalls += 1
          return new Response(JSON.stringify({ sources: [hijrah] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === `/api/admin/sources/${HIJRAH_ID}/certify`) {
          hijrah = { ...hijrah, version: 4 }
          return new Response(
            JSON.stringify({ error: 'version_conflict', message: 'Stale certification version' }),
            { status: 409, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/sources/${HIJRAH_ID}/run-mode`) {
          runModeCalled = true
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderWithQuery(<StoreSourcesSection />, 'id')
    fireEvent.click(await screen.findByRole('button', { name: 'Auto (Terjadwal)' }))
    const dialog = await screen.findByRole('dialog')
    const initialListCalls = listCalls

    fireEvent.click(within(dialog).getByRole('button', { name: /Sertifikasi & aktifkan Auto/i }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert.textContent).toMatch(/Stale certification version/i)
    expect(alert.textContent).toMatch(/Versi sumber telah berubah/i)
    expect(runModeCalled).toBe(false)
    expect(listCalls).toBeGreaterThan(initialListCalls)
  })

  it('keeps 1-click Pause to Manual unblocked even when certificationState is not certified', async () => {
    let superindo = makeSource({
      runMode: 'scheduled',
      certificationState: 'recertification_required',
      version: 7,
    })
    const posted: Array<{ url: string; body: Record<string, unknown> }> = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/api/admin/sources') {
          return new Response(JSON.stringify({ sources: [superindo] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === `/api/admin/sources/${SUPERINDO_ID}/run-mode`) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            runMode: AdminStoreSourceDto['runMode']
            expectedVersion: number
          }
          posted.push({ url, body })
          superindo = { ...superindo, runMode: body.runMode, version: body.expectedVersion + 1 }
          return new Response(
            JSON.stringify({
              storeSourceId: SUPERINDO_ID,
              runMode: superindo.runMode,
              version: superindo.version,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderWithQuery(<StoreSourcesSection />, 'id')
    const pauseBtn = await screen.findByRole('button', { name: 'Jeda ke Manual' })
    expect(pauseBtn).not.toBeDisabled()
    fireEvent.click(pauseBtn)

    await waitFor(() =>
      expect(posted).toContainEqual({
        url: `/api/admin/sources/${SUPERINDO_ID}/run-mode`,
        body: { runMode: 'manual_only', expectedVersion: 7 },
      })
    )
  })

  it('separates Hide/Show visibility and Suspend/Disable controls with plain-language consequences', async () => {
    let superindo = makeSource({
      runMode: 'manual_only',
      publicVisibility: 'public',
      certificationState: 'certified',
      version: 5,
    })
    const posted: Array<{ url: string; body: Record<string, unknown> }> = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/api/admin/sources') {
          return new Response(JSON.stringify({ sources: [superindo] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === `/api/admin/sources/${SUPERINDO_ID}/visibility`) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            publicVisibility: 'public' | 'hidden'
            expectedVersion: number
          }
          posted.push({ url, body })
          superindo = {
            ...superindo,
            publicVisibility: body.publicVisibility,
            version: body.expectedVersion + 1,
          }
          return new Response(
            JSON.stringify({
              storeSourceId: SUPERINDO_ID,
              publicVisibility: superindo.publicVisibility,
              version: superindo.version,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/sources/${SUPERINDO_ID}/run-mode`) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            runMode: AdminStoreSourceDto['runMode']
            expectedVersion: number
          }
          posted.push({ url, body })
          superindo = { ...superindo, runMode: body.runMode, version: body.expectedVersion + 1 }
          return new Response(
            JSON.stringify({
              storeSourceId: SUPERINDO_ID,
              runMode: superindo.runMode,
              version: superindo.version,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    await renderWithQuery(<StoreSourcesSection />, 'en')

    expect(
      await screen.findByText(/Advanced controls \(visibility & emergency stop\)/i)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Hide all promos from this store from the public app/i)
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Suspend temporarily pauses both automatic and manual/i)
    ).toBeInTheDocument()

    // Hide -> Show
    fireEvent.click(screen.getByRole('button', { name: 'Hide from public' }))
    await waitFor(() =>
      expect(posted).toContainEqual({
        url: `/api/admin/sources/${SUPERINDO_ID}/visibility`,
        body: { publicVisibility: 'hidden', expectedVersion: 5 },
      })
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Show to public' }))
    await waitFor(() =>
      expect(posted).toContainEqual({
        url: `/api/admin/sources/${SUPERINDO_ID}/visibility`,
        body: { publicVisibility: 'public', expectedVersion: 6 },
      })
    )

    // Suspend & Disable
    fireEvent.click(screen.getByRole('button', { name: 'Suspend' }))
    await waitFor(() =>
      expect(posted).toContainEqual({
        url: `/api/admin/sources/${SUPERINDO_ID}/run-mode`,
        body: { runMode: 'suspended', expectedVersion: 7 },
      })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Disable' }))
    await waitFor(() =>
      expect(posted).toContainEqual({
        url: `/api/admin/sources/${SUPERINDO_ID}/run-mode`,
        body: { runMode: 'disabled', expectedVersion: 8 },
      })
    )
  })

  it('keeps certified v3 snapshot and retries setRunMode (not certify) when Step 2 and refetch transiently fail', async () => {
    const staleUncertified = makeHijrahSource({ version: 2, certificationState: 'uncertified' })
    let certifyCalls = 0
    let runModeCalls = 0
    let listCalls = 0
    let failRefetch = false
    const runModeVersions: number[] = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/api/admin/sources') {
          listCalls += 1
          if (failRefetch) {
            return new Response(JSON.stringify({ message: 'Network hiccup' }), {
              status: 503,
              headers: { 'content-type': 'application/json' },
            })
          }
          // Return stale v2 uncertified on post-certify refetch attempt as well
          return new Response(JSON.stringify({ sources: [staleUncertified] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === `/api/admin/sources/${HIJRAH_ID}/certify`) {
          certifyCalls += 1
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            scope: string
            expectedVersion: number
          }
          failRefetch = true
          return new Response(
            JSON.stringify({
              storeSourceId: HIJRAH_ID,
              certificationState: 'certified',
              version: body.expectedVersion + 1,
              certification: {
                id: 'cert-h1',
                certifiedBy: 'admin-1',
                scope: body.scope,
                createdAt: '2026-12-27T12:00:00.000Z',
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/sources/${HIJRAH_ID}/run-mode`) {
          runModeCalls += 1
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            runMode: AdminStoreSourceDto['runMode']
            expectedVersion: number
          }
          runModeVersions.push(body.expectedVersion)
          if (runModeCalls === 1) {
            return new Response(JSON.stringify({ message: 'Temporary 500' }), {
              status: 500,
              headers: { 'content-type': 'application/json' },
            })
          }
          return new Response(
            JSON.stringify({
              storeSourceId: HIJRAH_ID,
              runMode: body.runMode,
              version: body.expectedVersion + 1,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    renderWithQuery(<StoreSourcesSection />, 'en')
    fireEvent.click(await screen.findByRole('button', { name: 'Auto (Scheduled)' }))
    const dialog = await screen.findByRole('dialog')
    const initialListCalls = listCalls

    fireEvent.click(within(dialog).getByRole('button', { name: /Certify & enable Auto/i }))

    const alert = await within(dialog).findByRole('alert')
    expect(alert.textContent).toMatch(/Certification succeeded/i)
    expect(alert.textContent).toMatch(/v3/i)
    expect(certifyCalls).toBe(1)
    expect(runModeCalls).toBe(1)
    expect(listCalls).toBeGreaterThan(initialListCalls)
    expect(within(dialog).getByLabelText(/Certification scope label/i)).toBeDisabled()

    // Retry must NOT re-call certify and must send expectedVersion=3
    fireEvent.click(within(dialog).getByRole('button', { name: /Retry Auto \(Scheduled\)/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(certifyCalls).toBe(1)
    expect(runModeCalls).toBe(2)
    expect(runModeVersions).toEqual([3, 3])
  })

  it('handles newer concurrent revocation and already-scheduled state after Step 2 409', async () => {
    let serverSource = makeHijrahSource({ version: 2, certificationState: 'uncertified' })
    let runModeCalls = 0
    let modeScenario: 'revoked' | 'already_scheduled' = 'revoked'

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url === '/api/admin/sources') {
          return new Response(JSON.stringify({ sources: [serverSource] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === `/api/admin/sources/${HIJRAH_ID}/certify`) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            scope: string
            expectedVersion: number
          }
          serverSource = {
            ...serverSource,
            certificationState: 'certified',
            version: body.expectedVersion + 1,
            latestCertification: {
              id: 'cert-h1',
              certifiedBy: 'admin-1',
              scope: body.scope,
              createdAt: '2026-12-27T12:00:00.000Z',
            },
          }
          return new Response(
            JSON.stringify({
              storeSourceId: HIJRAH_ID,
              certificationState: 'certified',
              version: serverSource.version,
              certification: serverSource.latestCertification,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url === `/api/admin/sources/${HIJRAH_ID}/run-mode`) {
          runModeCalls += 1
          if (modeScenario === 'revoked') {
            serverSource = {
              ...serverSource,
              certificationState: 'recertification_required',
              version: 5,
            }
            return new Response(
              JSON.stringify({
                error: 'source_not_certified',
                message: 'Recertification required',
              }),
              { status: 409, headers: { 'content-type': 'application/json' } }
            )
          }
          serverSource = {
            ...serverSource,
            runMode: 'scheduled',
            version: 7,
          }
          return new Response(
            JSON.stringify({ error: 'version_conflict', message: 'Already scheduled' }),
            { status: 409, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    renderWithQuery(<StoreSourcesSection />, 'en')
    fireEvent.click(await screen.findByRole('button', { name: 'Auto (Scheduled)' }))
    const dialog = await screen.findByRole('dialog')

    // Case 1: newer concurrent revocation (v5 recertification_required) unlocks scope input for re-certifying
    fireEvent.click(within(dialog).getByRole('button', { name: /Certify & enable Auto/i }))
    const alert = await within(dialog).findByRole('alert')
    expect(alert.textContent).toMatch(/Recertification required/i)
    expect(alert.textContent).not.toMatch(/without re-certifying/i)
    expect(within(dialog).getByLabelText(/Certification scope label/i)).not.toBeDisabled()
    expect(
      within(dialog).getByRole('button', { name: /Certify & enable Auto/i })
    ).toBeInTheDocument()

    // Case 2: next submit hits 409 but refetch shows source is already scheduled (v7) -> closes modal with success status
    modeScenario = 'already_scheduled'
    fireEvent.click(within(dialog).getByRole('button', { name: /Certify & enable Auto/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(runModeCalls).toBe(2)
    expect((await screen.findByRole('status')).textContent).toMatch(
      /enabled for Auto \(Scheduled\) \(v7\)/i
    )
  })

  it('disables sibling store card actions while another store mutation is in flight', async () => {
    const superindo = makeSource({
      runMode: 'manual_only',
      certificationState: 'certified',
      version: 4,
    })
    const hijrah = makeHijrahSource({
      runMode: 'manual_only',
      certificationState: 'certified',
      version: 2,
    })
    let resolveRunMode!: () => void

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url === '/api/admin/sources') {
          return new Response(JSON.stringify({ sources: [superindo, hijrah] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (url === `/api/admin/sources/${SUPERINDO_ID}/run-mode`) {
          await new Promise<void>((resolve) => {
            resolveRunMode = resolve
          })
          return new Response(
            JSON.stringify({
              storeSourceId: SUPERINDO_ID,
              runMode: 'scheduled',
              version: 5,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('{}', { status: 404 })
      })
    )

    renderWithQuery(<StoreSourcesSection />, 'en')
    const superindoCard = await screen.findByTestId(
      'store-source-card-superindo-jabodetabek-palembang'
    )
    const hijrahCard = screen.getByTestId('store-source-card-hijrah-meatshop-jabodetabek-bandung')

    fireEvent.click(within(superindoCard).getByRole('button', { name: 'Auto (Scheduled)' }))

    await waitFor(() => {
      for (const btn of within(superindoCard).getAllByRole('button')) {
        expect(btn).toBeDisabled()
      }
      for (const btn of within(hijrahCard).getAllByRole('button')) {
        expect(btn).toBeDisabled()
      }
    })

    resolveRunMode()

    await waitFor(() => {
      for (const btn of within(hijrahCard).getAllByRole('button')) {
        expect(btn).not.toBeDisabled()
      }
    })
  })
})
