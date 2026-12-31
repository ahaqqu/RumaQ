import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createI18nInstance } from '../../i18n'
import type { AdminNonPromoFlagsResponse } from '../../lib/admin-queries'
import { createWebQueryClient } from '../../lib/public-queries'
import { NonPromoFlagsPanel } from './NonPromoFlagsPanel'

const FLAG_AUTO_ID = '01930000-0000-7000-8000-00000000aa01'
const FLAG_ADMIN_ID = '01930000-0000-7000-8000-00000000aa02'

function makeFlagsResponse(): AdminNonPromoFlagsResponse {
  return {
    openCount: 2,
    items: [
      {
        id: FLAG_AUTO_ID,
        storeSourceId: '01930000-0000-7000-8000-000000000202',
        storeCode: 'hijrah-meatshop-jabodetabek-bandung',
        storeName: 'Hijrahfood Meatshop',
        campaignRevisionId: '01930000-0000-7000-8000-000000008001',
        campaignTitle: 'Postingan Ucapan',
        pageId: null,
        sourceTileId: null,
        sourceCampaignRef: 'ig:hijrah:Dabc123',
        shortCode: 'Dabc123',
        permalink: 'https://www.instagram.com/p/Dabc123/',
        caption: 'Selamat memperingati hari besar untuk seluruh pelanggan setia.',
        matchedSignals: ['ucapan', 'no promo'],
        detectionSource: 'auto_zero_tiles',
        spendUsd: 0.0042,
        notes: null,
        status: 'open',
        flaggedBy: null,
        resolvedBy: null,
        resolvedAt: null,
        createdAt: '2026-12-27T10:00:00.000Z',
      },
      {
        id: FLAG_ADMIN_ID,
        storeSourceId: '01930000-0000-7000-8000-000000000202',
        storeCode: 'hijrah-meatshop-jabodetabek-bandung',
        storeName: 'Hijrahfood Meatshop',
        campaignRevisionId: '01930000-0000-7000-8000-000000008002',
        campaignTitle: 'Postingan Resep',
        pageId: null,
        sourceTileId: null,
        sourceCampaignRef: 'ig:hijrah:Dxyz999',
        shortCode: 'Dxyz999',
        permalink: 'javascript:alert(1)',
        caption: 'Resep daging rendang sederhana.',
        matchedSignals: ['resep'],
        detectionSource: 'admin_flag',
        spendUsd: null,
        notes: 'Bukan brosur harga',
        status: 'open',
        flaggedBy: '01930000-0000-7000-8000-000000000099',
        resolvedBy: null,
        resolvedAt: null,
        createdAt: '2026-12-27T11:00:00.000Z',
      },
    ],
  }
}

function renderPanel() {
  const queryClient = createWebQueryClient()
  const i18n = createI18nInstance('id')
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <NonPromoFlagsPanel />
      </QueryClientProvider>
    </I18nextProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('NonPromoFlagsPanel', () => {
  it('renders badges, safe https permalink, null spend unknown label, and resolves flags in 1 click', async () => {
    let data = makeFlagsResponse()
    const calls: Array<{ url: string; method: string; body?: unknown }> = []

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString()
        const method = init?.method ?? 'GET'
        const body = init?.body ? JSON.parse(String(init.body)) : undefined
        calls.push({ url, method, body })

        if (url === `/api/admin/non-promo-flags/${FLAG_AUTO_ID}/resolve` && method === 'POST') {
          const updated = {
            ...data.items[0]!,
            status: (body as { status: 'filter_updated' | 'acknowledged' }).status,
            resolvedBy: '01930000-0000-7000-8000-000000000099',
            resolvedAt: '2026-12-27T12:00:00.000Z',
          }
          data = {
            openCount: 1,
            items: data.items.filter((item) => item.id !== FLAG_AUTO_ID),
          }
          return new Response(JSON.stringify(updated), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }

        if (url.startsWith('/api/admin/non-promo-flags')) {
          return new Response(JSON.stringify(data), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }

        return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 })
      })
    )

    renderPanel()

    expect(await screen.findByTestId(`non-promo-flag-row-${FLAG_AUTO_ID}`)).toBeInTheDocument()
    expect(screen.getByTestId('non-promo-open-count-badge')).toHaveTextContent('2 terbuka')
    expect(screen.getByText('Auto · 0 produk')).toBeInTheDocument()
    expect(screen.getByText('Ditandai admin')).toBeInTheDocument()
    expect(screen.getByText('Dabc123')).toBeInTheDocument()
    expect(screen.getByText('ucapan')).toBeInTheDocument()
    expect(screen.getByText('no promo')).toBeInTheDocument()

    // Safe https permalink rendered as anchor with rel="noopener noreferrer"
    const safeAnchor = screen.getByTestId(`non-promo-permalink-${FLAG_AUTO_ID}`)
    expect(safeAnchor).toHaveAttribute('href', 'https://www.instagram.com/p/Dabc123/')
    expect(safeAnchor).toHaveAttribute('target', '_blank')
    expect(safeAnchor).toHaveAttribute('rel', 'noopener noreferrer')

    // Unsafe javascript: permalink is NOT rendered as anchor
    expect(screen.queryByTestId(`non-promo-permalink-${FLAG_ADMIN_ID}`)).not.toBeInTheDocument()

    // Spend formatting: known USD vs unknown label (never fake $0.00)
    expect(screen.getByTestId(`non-promo-spend-${FLAG_AUTO_ID}`)).toHaveTextContent('$0.0042')
    expect(screen.getByTestId(`non-promo-spend-${FLAG_ADMIN_ID}`)).toHaveTextContent(
      'Biaya OCR tidak diketahui'
    )
    expect(screen.getByTestId(`non-promo-spend-${FLAG_ADMIN_ID}`)).not.toHaveTextContent('$0.00')

    // 1-click "Filter diperbarui"
    fireEvent.click(screen.getByTestId(`non-promo-filter-updated-${FLAG_AUTO_ID}`))
    await waitFor(() => {
      expect(screen.getByTestId('non-promo-notice')).toHaveTextContent(
        'Penanda ditandai filter sudah diperbarui.'
      )
    })
    expect(calls).toContainEqual({
      url: `/api/admin/non-promo-flags/${FLAG_AUTO_ID}/resolve`,
      method: 'POST',
      body: { status: 'filter_updated' },
    })

    // Switch filter
    fireEvent.change(screen.getByTestId('non-promo-status-filter'), {
      target: { value: 'filter_updated' },
    })
    await waitFor(() => {
      expect(calls.some((c) => c.url.includes('status=filter_updated'))).toBe(true)
    })
  })
})
