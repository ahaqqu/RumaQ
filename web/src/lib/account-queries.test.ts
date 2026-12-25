import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { accountMeQueryOptions } from './account-queries'
import {
  SESSION_HINT_COOKIE_NAME,
  clearSignedInHint,
  hasSignedInHint,
  setSignedInHint,
} from './session-hint'

const ME_DTO = { user_id: 'u-1', email: 'user@rumaq.test', roles: ['user'] }

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
}

describe('accountMeQueryOptions session-hint gate (#1048)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    window.sessionStorage.clear()
    clearSignedInHint()
    window.history.replaceState({}, '', '/')
  })

  it('resolves null without calling GET /account/me when no session hint is present', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const data = await createTestQueryClient().fetchQuery(accountMeQueryOptions())

    expect(data).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('fetches GET /account/me when the session hint cookie is present', async () => {
    document.cookie = `${SESSION_HINT_COOKIE_NAME}=1; Path=/`
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      expect(String(input)).toBe('/account/me')
      return jsonResponse(ME_DTO)
    })

    const data = await createTestQueryClient().fetchQuery(accountMeQueryOptions())

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(data).toEqual(ME_DTO)
  })

  it('fetches GET /account/me when only the sessionStorage sign-in marker is set', async () => {
    setSignedInHint()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(ME_DTO))

    const data = await createTestQueryClient().fetchQuery(accountMeQueryOptions())

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(data).toEqual(ME_DTO)
  })

  it('clears a stale sign-in hint and resolves null when GET /account/me answers 401', async () => {
    setSignedInHint()
    document.cookie = `${SESSION_HINT_COOKIE_NAME}=1; Path=/`
    expect(hasSignedInHint()).toBe(true)
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse({ error: 'unauthorized' }, 401))

    const data = await createTestQueryClient().fetchQuery(accountMeQueryOptions())

    expect(data).toBeNull()
    expect(hasSignedInHint()).toBe(false)
  })

  it('makes no request during SSR (no window) even when a hint cookie exists', async () => {
    document.cookie = `${SESSION_HINT_COOKIE_NAME}=1; Path=/`
    vi.stubGlobal('window', undefined)
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const data = await createTestQueryClient().fetchQuery(accountMeQueryOptions())

    expect(data).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('keeps fixture mode unchanged: resolves null without a request even with a hint', async () => {
    setSignedInHint()
    window.history.replaceState({}, '', '/?fixture=one')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    const data = await createTestQueryClient().fetchQuery(accountMeQueryOptions())

    expect(data).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
