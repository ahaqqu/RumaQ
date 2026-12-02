import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { ApiError, apiRequest } from './api-client'

describe('apiRequest typed client & error handling', () => {
  const originalFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it('sends credentials: omit for public /api/v1/* GET requests', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          asOf: '2026-12-01',
          nextTransitionAt: '',
          enabledPublicStoreCount: 1,
          retailers: [],
        }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }
      )
    )
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    await apiRequest({ method: 'get', path: '/api/v1/meta' })

    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/v1/meta')
    expect(init.credentials).toBe('omit')
  })

  it('sends credentials: same-origin and JSON content-type for /account/* requests', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ locale: 'en', retailerRegionId: null, version: 2, updatedAt: null }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }
      )
    )
    globalThis.fetch = fetchSpy as unknown as typeof fetch

    await apiRequest({
      method: 'patch',
      path: '/account/settings',
      body: { locale: 'en', expectedVersion: 1 },
    })

    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/account/settings')
    expect(init.credentials).toBe('same-origin')
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json')
  })

  it('parses 429 Retry-After and network offline errors into typed ApiError', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'rate_limited', message: 'Slow down' }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '45' },
      })
    ) as unknown as typeof fetch

    let caught: unknown
    try {
      await apiRequest({ method: 'get', path: '/api/v1/home' })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(ApiError)
    expect((caught as ApiError).status).toBe(429)
    expect((caught as ApiError).retryAfterSeconds).toBe(45)
    expect((caught as ApiError).isNetworkOffline).toBe(false)

    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new TypeError('Failed to fetch')) as unknown as typeof fetch

    let offlineCaught: unknown
    try {
      await apiRequest({ method: 'get', path: '/api/v1/home' })
    } catch (err) {
      offlineCaught = err
    }
    expect(offlineCaught).toBeInstanceOf(ApiError)
    expect((offlineCaught as ApiError).isNetworkOffline).toBe(true)
  })
})
