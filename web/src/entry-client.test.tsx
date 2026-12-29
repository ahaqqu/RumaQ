import { screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { mount } from './entry-client'
import { FIXTURE_REGION_JKT_ID, FIXTURE_REGION_SBY_ID, getCatalogFixture } from './fixtures'
import { GUEST_STORE_KEY } from './lib/guest-contract'
import { clearSignedInHint, setSignedInHint } from './lib/session-hint'

// Mirrors the API's Valibot `v.uuid()` rule (server/src/modules/public/schemas.ts)
// rather than the frontend helper, so the test double is an independent oracle.
const SERVER_UUID_PATTERN =
  /^(?:[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}|0{8}-0{4}-0{4}-0{4}-0{12}|f{8}-f{4}-f{4}-f{4}-f{12})$/iu

function hasInvalidUuidParam(url: string): boolean {
  const params = new URL(url, 'http://localhost').searchParams
  return ['regionId', 'storeSourceId'].some((key) => {
    const value = params.get(key)
    return value !== null && !SERVER_UUID_PATTERN.test(value)
  })
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

function stubPublicApi() {
  const one = getCatalogFixture('one')
  const home = one.homeByRegion[FIXTURE_REGION_JKT_ID]
  const offers = one.offersByRegion[FIXTURE_REGION_JKT_ID]
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (hasInvalidUuidParam(url)) {
      return new Response(
        JSON.stringify({ error: 'validation_error', issues: [{ message: 'Invalid UUID' }] }),
        {
          status: 400,
          headers: { 'content-type': 'application/json' },
        }
      )
    }
    if (url.includes('/api/v1/meta')) {
      return jsonResponse(one.meta)
    }
    if (url.includes('/api/v1/home')) {
      return jsonResponse(home)
    }
    if (url.includes('/api/v1/offers')) {
      return jsonResponse(offers)
    }
    return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('client entry ?regionId= param (#1098)', () => {
  let unmountApp: (() => void) | null = null

  async function mountAt(url: string) {
    const root = document.createElement('div')
    root.id = 'root'
    document.body.appendChild(root)
    window.history.replaceState(null, '', url)
    const fetchMock = stubPublicApi()
    unmountApp = await mount(root)
    return fetchMock
  }

  afterEach(() => {
    unmountApp?.()
    unmountApp = null
    document.body.innerHTML = ''
    window.history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
  })

  it.each(['123', 'abc', '', '11111111-1111-1111-1111-111111111111'] as const)(
    'ignores invalid regionId "%s" in the initial URL instead of sending it to the API',
    async (value) => {
      const fetchMock = await mountAt(`/?regionId=${value}`)

      expect(
        (await screen.findByTestId('home-hero-count', undefined, { timeout: 5000 })).textContent
      ).toMatch(/^\d+ promo$/)
      expect(screen.queryByText('Server sedang mengalami gangguan')).not.toBeInTheDocument()

      await waitFor(
        () => {
          const urls = fetchMock.mock.calls.map(([input]) => String(input))
          expect(urls.some((url) => url.includes('/api/v1/home'))).toBe(true)
        },
        { timeout: 5000 }
      )
      const urls = fetchMock.mock.calls.map(([input]) => String(input))
      expect(urls.some((url) => url.includes('regionId='))).toBe(false)
    }
  )

  it('passes a valid UUID regionId through on client mount', async () => {
    const fetchMock = await mountAt(`/?regionId=${FIXTURE_REGION_JKT_ID}`)

    expect(
      (await screen.findByTestId('home-hero-count', undefined, { timeout: 5000 })).textContent
    ).toMatch(/^\d+ promo$/)
    expect(screen.queryByText('Server sedang mengalami gangguan')).not.toBeInTheDocument()

    await waitFor(
      () => {
        const homeUrls = fetchMock.mock.calls
          .map(([input]) => String(input))
          .filter((url) => url.includes('/api/v1/home'))
        expect(homeUrls.some((url) => url.includes(`regionId=${FIXTURE_REGION_JKT_ID}`))).toBe(true)
      },
      { timeout: 5000 }
    )
  })
})

describe('signed-in account locale/region survival (S2)', () => {
  let unmountApp: (() => void) | null = null
  const roots: HTMLElement[] = []

  function stubSignedInTwoRegionApi() {
    const twoRegion = getCatalogFixture('two-region')
    const jktHome = twoRegion.homeByRegion[FIXTURE_REGION_JKT_ID]
    const jktOffers = twoRegion.offersByRegion[FIXTURE_REGION_JKT_ID]
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/account/me') {
        return jsonResponse({ user_id: 'u-sync', email: 'sync@rumaq.test', roles: ['user'] })
      }
      if (url === '/account/settings') {
        return jsonResponse({
          locale: 'en',
          retailerRegionId: FIXTURE_REGION_SBY_ID,
          version: 1,
          updatedAt: '2026-12-01T00:00:00.000Z',
        })
      }
      if (url.startsWith('/account/lists')) {
        return jsonResponse({ lists: [] })
      }
      if (url.startsWith('/account/watchlists')) {
        return jsonResponse({ watchlists: [] })
      }
      if (url.startsWith('/account/household')) {
        return jsonResponse({
          household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
          modules: [],
        })
      }
      if (url.startsWith('/api/v1/meta')) {
        return jsonResponse(twoRegion.meta)
      }
      if (url.startsWith('/api/v1/home')) {
        const regionId = new URL(url, 'http://localhost').searchParams.get('regionId')
        return jsonResponse((regionId && twoRegion.homeByRegion[regionId]) || jktHome)
      }
      if (url.startsWith('/api/v1/offers')) {
        const regionId = new URL(url, 'http://localhost').searchParams.get('regionId')
        return jsonResponse((regionId && twoRegion.offersByRegion[regionId]) || jktOffers)
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 })
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  async function mountSignedInHome() {
    const root = document.createElement('div')
    root.id = 'root'
    document.body.appendChild(root)
    roots.push(root)
    window.history.replaceState(null, '', '/')
    const fetchMock = stubSignedInTwoRegionApi()
    unmountApp = await mount(root)
    return fetchMock
  }

  afterEach(() => {
    unmountApp?.()
    unmountApp = null
    for (const root of roots) {
      root.remove()
    }
    roots.length = 0
    document.body.innerHTML = ''
    window.history.replaceState(null, '', '/')
    document.documentElement.lang = 'id'
    window.localStorage.clear()
    window.sessionStorage.clear()
    clearSignedInHint()
    vi.unstubAllGlobals()
  })

  it('applies saved signed-in locale/region to the shell and public home query on mount and reload', async () => {
    setSignedInHint()

    const firstFetch = await mountSignedInHome()
    await waitFor(
      () => {
        expect(document.documentElement.lang).toBe('en')
        const urls = firstFetch.mock.calls.map(([input]) => String(input))
        expect(urls).toContain(`/api/v1/home?regionId=${FIXTURE_REGION_SBY_ID}`)
      },
      { timeout: 5000 }
    )
    expect((await screen.findAllByText('Surabaya-Jawa Timur')).length).toBeGreaterThan(0)
    expect(screen.getByText('Pick a date')).toBeInTheDocument()
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()

    // Reload/new tab: fresh query client, router, and i18n starting from the
    // server `id`/no-region defaults while the session hint and saved account
    // settings remain.
    unmountApp?.()
    unmountApp = null
    document.body.innerHTML = ''
    document.documentElement.lang = 'id'

    const secondFetch = await mountSignedInHome()
    await waitFor(
      () => {
        expect(document.documentElement.lang).toBe('en')
        const urls = secondFetch.mock.calls.map(([input]) => String(input))
        expect(urls).toContain(`/api/v1/home?regionId=${FIXTURE_REGION_SBY_ID}`)
      },
      { timeout: 5000 }
    )
    expect((await screen.findAllByText('Surabaya-Jawa Timur')).length).toBeGreaterThan(0)
    expect(screen.getByText('Pick a date')).toBeInTheDocument()
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
  })
})
