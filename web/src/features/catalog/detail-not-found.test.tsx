import { screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { getCatalogFixture } from '../../fixtures'
import { isNotFoundError } from './catalog-utils'
import { renderCatalogRoute } from './catalog-test-helpers'

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function stubDetailApi() {
  const meta = getCatalogFixture('one').meta
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/v1/meta')) {
      return jsonResponse(meta)
    }
    if (url.includes('/api/v1/products/') || url.includes('/api/v1/campaigns/')) {
      return jsonResponse({ error: 'not_found' }, 404)
    }
    return jsonResponse({ error: 'unexpected' }, 500)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('detail route not-found handling (#1124)', () => {
  afterEach(() => {
    document.title = ''
    vi.unstubAllGlobals()
  })

  it.each(['not-a-uuid', '11111111-1111-1111-1111-111111111111'] as const)(
    'renders localized product not-found for malformed ID "%s" without calling the API',
    async (productId) => {
      const fetchMock = stubDetailApi()
      const rendered = await renderCatalogRoute(`/products/${productId}`)
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Produk tidak ditemukan' })
      ).toBeInTheDocument()
      expect(screen.queryByText('Server sedang mengalami gangguan')).not.toBeInTheDocument()
      await waitFor(() => expect(document.title).toBe('Produk Tidak Ditemukan — RumaQ'))
      expect(document.title).not.toContain(productId)
      const urls = fetchMock.mock.calls.map(([input]) => String(input))
      expect(urls.some((url) => url.includes('/api/v1/products/'))).toBe(false)
      rendered.unmount()
    }
  )

  it.each(['not-a-uuid', '11111111-1111-1111-1111-111111111111'] as const)(
    'renders localized campaign not-found for malformed ID "%s" without calling the API',
    async (campaignId) => {
      const fetchMock = stubDetailApi()
      const rendered = await renderCatalogRoute(`/campaigns/${campaignId}`)
      expect(
        await screen.findByRole('heading', { level: 1, name: 'Kampanye tidak ditemukan' })
      ).toBeInTheDocument()
      expect(screen.queryByText('Server sedang mengalami gangguan')).not.toBeInTheDocument()
      await waitFor(() => expect(document.title).toBe('Kampanye Tidak Ditemukan — RumaQ'))
      expect(document.title).not.toContain(campaignId)
      const urls = fetchMock.mock.calls.map(([input]) => String(input))
      expect(
        urls.some(
          (url) => url.includes('/api/v1/campaigns/') && !url.includes('/api/v1/campaigns?')
        )
      ).toBe(false)
      rendered.unmount()
    }
  )

  it('renders localized not-found for valid missing product and campaign IDs', async () => {
    const missingProductId = '01a2ffff-ffff-7fff-bfff-ffffffffffff'
    const fetchMock = stubDetailApi()
    const productRender = await renderCatalogRoute(`/products/${missingProductId}`)
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Produk tidak ditemukan' })
    ).toBeInTheDocument()
    expect(screen.queryByText('Server sedang mengalami gangguan')).not.toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('Produk Tidak Ditemukan — RumaQ'))
    expect(document.title).not.toContain(missingProductId)
    expect(
      fetchMock.mock.calls.some(([input]) =>
        String(input).includes(`/api/v1/products/${missingProductId}`)
      )
    ).toBe(true)
    productRender.unmount()

    const missingCampaignId = '01a2ffff-ffff-7fff-bfff-ffffffffffff'
    const campaignRender = await renderCatalogRoute(`/campaigns/${missingCampaignId}`)
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Kampanye tidak ditemukan' })
    ).toBeInTheDocument()
    expect(screen.queryByText('Server sedang mengalami gangguan')).not.toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe('Kampanye Tidak Ditemukan — RumaQ'))
    expect(document.title).not.toContain(missingCampaignId)
    campaignRender.unmount()
  })

  it('recognizes a serialized SSR 404 query error as not-found', () => {
    expect(isNotFoundError({ name: 'ApiError', status: 404, code: 'not_found' })).toBe(true)
    // Both fields are required: a `not_found`-like code on a non-404 status
    // (or a bare 404 without the code) must not render as not-found.
    expect(isNotFoundError({ status: 410, code: 'not_found' })).toBe(false)
    expect(isNotFoundError({ status: 404 })).toBe(false)
    expect(isNotFoundError({ status: 500 })).toBe(false)
    expect(isNotFoundError(null)).toBe(false)
  })
})
