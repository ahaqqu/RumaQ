import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import {
  FIXTURE_REGION_JKT_ID,
  OFFER_MEMBER_DUAL,
  OFFER_NULL_CATEGORY,
  OFFER_SANIA,
  getCatalogFixture,
} from '../../fixtures/catalog-fixtures'
import { createI18nInstance, type AppLocale } from '../../i18n'
import { createWebQueryClient } from '../../lib/public-queries'
import { formatWibDate } from '../../lib/truth-formatters'
import { createAppRouter } from '../../router'
import { assertNoSub12pxText } from '../../test-assertions'
import { categorySlugsForGroup } from './category-groups'

async function renderRoute(url: string, opts: { locale?: AppLocale } = {}) {
  const locale = opts.locale ?? 'id'
  window.history.replaceState(null, '', url)
  const queryClient = createWebQueryClient()
  const i18n = createI18nInstance(locale)
  const history = createMemoryHistory({ initialEntries: [url] })
  const router = createAppRouter({ queryClient, history })
  await router.load()

  return {
    router,
    queryClient,
    history,
    ...render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <AppShellProvider initialLocale={locale}>
            <RouterProvider router={router} />
          </AppShellProvider>
        </I18nextProvider>
      </QueryClientProvider>
    ),
  }
}

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

describe('Promo Explorer category filter chips (#1082)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
  })

  it('builds the rail from /promos?fixture=partial-total counts and filters, toggles and clears through the chip bar', async () => {
    const { router } = await renderRoute(
      `/promos?fixture=partial-total&region=${FIXTURE_REGION_JKT_ID}`
    )
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    await screen.findByText('Ultra Milk Susu UHT Full Cream')

    let rail = screen.getByRole('group', { name: 'Kategori' })
    expect(rail).toHaveAttribute('data-testid', 'promos-category-row')
    expect(rail.previousElementSibling).toHaveAttribute('data-testid', 'promos-filter-row')
    expect(
      within(rail)
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(['Semua', 'Sembako', 'Susu & Olahan'])
    expect(within(rail).getByRole('button', { name: 'Semua' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(within(rail).getByRole('button', { name: 'Sembako' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )

    // Selecting Sembako filters to the 3 Sembako fixture offers and keeps region.
    fireEvent.click(within(rail).getByRole('button', { name: 'Sembako' }))
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        region: FIXTURE_REGION_JKT_ID,
        category: 'sembako',
      })
    })
    await waitFor(() => {
      expect(screen.getAllByTestId('offer-tile')).toHaveLength(3)
    })
    expect(screen.queryByText('Ultra Milk Susu UHT Full Cream')).not.toBeInTheDocument()
    expect(screen.getByText('Menampilkan 3 dari 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus filter Sembako' })).toBeInTheDocument()
    rail = screen.getByRole('group', { name: 'Kategori' })
    expect(within(rail).getByRole('button', { name: 'Sembako' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(within(rail).getByRole('button', { name: 'Semua' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )

    // Tapping the active group chip again clears to Semua.
    fireEvent.click(within(rail).getByRole('button', { name: 'Sembako' }))
    await waitFor(() => {
      expect(router.state.location.search).not.toHaveProperty('category')
    })
    await waitFor(() => {
      expect(screen.getAllByTestId('offer-tile')).toHaveLength(4)
    })
    expect(screen.getByText('Menampilkan 4 dari 4')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hapus filter Sembako' })).not.toBeInTheDocument()

    // Semua clears an active category.
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Kategori' })).getByRole('button', {
        name: 'Sembako',
      })
    )
    await waitFor(() => {
      expect(screen.getAllByTestId('offer-tile')).toHaveLength(3)
    })
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Kategori' })).getByRole('button', {
        name: 'Semua',
      })
    )
    await waitFor(() => {
      expect(router.state.location.search).not.toHaveProperty('category')
    })
    await waitFor(() => {
      expect(screen.getAllByTestId('offer-tile')).toHaveLength(4)
    })

    // The removable chip × clears the category.
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Kategori' })).getByRole('button', {
        name: 'Sembako',
      })
    )
    await waitFor(() => {
      expect(screen.getAllByTestId('offer-tile')).toHaveLength(3)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Hapus filter Sembako' }))
    await waitFor(() => {
      expect(router.state.location.search).not.toHaveProperty('category')
    })
    await waitFor(() => {
      expect(screen.getAllByTestId('offer-tile')).toHaveLength(4)
    })
  })

  it('preserves category on q submit and clears category + q through Hapus semua while keeping region', async () => {
    const { router } = await renderRoute(
      `/promos?fixture=partial-total&region=${FIXTURE_REGION_JKT_ID}&category=sembako`
    )
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()

    const input = (await screen.findByLabelText('Cari merek atau nama produk…')) as HTMLInputElement
    fireEvent.change(input, { target: { value: 'sania' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        region: FIXTURE_REGION_JKT_ID,
        category: 'sembako',
        q: 'sania',
      })
    })
    expect(screen.getByRole('button', { name: 'Hapus filter sania' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus filter Sembako' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Hapus semua' }))
    await waitFor(() => {
      const search = router.state.location.search as Record<string, unknown>
      expect(search.region).toBe(FIXTURE_REGION_JKT_ID)
      expect(search).not.toHaveProperty('category')
      expect(search).not.toHaveProperty('q')
    })
    await waitFor(() => {
      expect(screen.getAllByTestId('offer-tile')).toHaveLength(4)
    })
  })

  it('shows a null-category offer under Semua only, sends category slugs to the API, and keeps a category-only miss single-reset', async () => {
    const base = getCatalogFixture('one')
    const meta = base.offersByRegion[FIXTURE_REGION_JKT_ID].meta
    const offers = [OFFER_NULL_CATEGORY, OFFER_SANIA, OFFER_MEMBER_DUAL]
    const categoryCounts = [
      { slug: 'minyak-goreng', count: 1 },
      { slug: 'susu-uht', count: 1 },
    ]
    const callUrls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), 'http://rumaq.test')
        callUrls.push(`${url.pathname}${url.search}`)
        if (url.pathname === '/api/v1/meta') return jsonResponse(base.meta)
        if (url.pathname === '/api/v1/offers') {
          const rawCategory = url.searchParams.get('category')
          const slugs = rawCategory ? rawCategory.split(',') : null
          const items = slugs
            ? offers.filter(
                (offer) =>
                  offer.product.categorySlug !== null && slugs.includes(offer.product.categorySlug)
              )
            : offers
          return jsonResponse({
            items,
            pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
            meta: { ...meta, totalVerifiedInScope: items.length },
            categoryCounts,
          })
        }
        return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })
      })
    )

    const { router, unmount } = await renderRoute('/promos')
    expect(await screen.findByText('365 Tisu Wajah Lembut')).toBeInTheDocument()
    expect(screen.getByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    expect(screen.getByText('Ultra Milk Susu UHT Full Cream')).toBeInTheDocument()
    const initialOfferRequest = callUrls.find((url) => url.startsWith('/api/v1/offers'))
    expect(initialOfferRequest).toBeDefined()
    expect(new URL(initialOfferRequest!, 'http://x').searchParams.get('category')).toBeNull()

    const rail = screen.getByRole('group', { name: 'Kategori' })
    expect(
      within(rail)
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(['Semua', 'Sembako', 'Susu & Olahan'])
    fireEvent.click(within(rail).getByRole('button', { name: 'Sembako' }))
    await waitFor(() => {
      expect(screen.getAllByTestId('offer-tile')).toHaveLength(1)
    })
    expect(screen.getByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    expect(screen.queryByText('365 Tisu Wajah Lembut')).not.toBeInTheDocument()
    expect(screen.queryByText('Ultra Milk Susu UHT Full Cream')).not.toBeInTheDocument()
    const expectedCategory = [...categorySlugsForGroup('sembako')].sort().join(',')
    await waitFor(() => {
      const offerRequests = callUrls
        .filter((url) => url.startsWith('/api/v1/offers'))
        .map((url) => new URL(url, 'http://x').searchParams.get('category'))
      expect(offerRequests).toContain(expectedCategory)
    })
    expect(router.state.location.search).toMatchObject({ category: 'sembako' })
    unmount()

    // Category-only miss: the active chip × is the only reset control.
    callUrls.length = 0
    await renderRoute('/promos?category=lainnya')
    expect(await screen.findByText('Tidak ada promo yang cocok')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reset filter' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hapus semua' })).not.toBeInTheDocument()
    expect(
      screen.getAllByRole('button', { name: /^(Hapus filter|Hapus semua|Reset filter)/ })
    ).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Hapus filter Lainnya' })).toBeInTheDocument()
    expect(
      within(screen.getByRole('group', { name: 'Kategori' })).getByRole('button', {
        name: 'Lainnya',
      })
    ).toHaveAttribute('aria-pressed', 'true')
  })

  it('suppresses the date-only note on a category + date miss', async () => {
    const base = getCatalogFixture('one')
    const meta = base.offersByRegion[FIXTURE_REGION_JKT_ID].meta
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input), 'http://rumaq.test')
        if (url.pathname === '/api/v1/meta') return jsonResponse(base.meta)
        if (url.pathname === '/api/v1/offers') {
          return jsonResponse({
            items: [],
            pageInfo: { hasMore: false, nextCursor: null, limit: 20 },
            meta: { ...meta, totalVerifiedInScope: 0 },
            categoryCounts: [],
          })
        }
        return new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })
      })
    )

    await renderRoute('/promos?category=sembako&date=2026-12-20')
    expect(await screen.findByText('Tidak ada promo yang cocok')).toBeInTheDocument()
    expect(screen.queryByText(/Belum ada promo untuk/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus filter Sembako' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: `Hapus filter ${formatWibDate('2026-12-20', 'id')}`,
      })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus semua' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reset filter' })).not.toBeInTheDocument()
  })

  it('hides the rail for one-group fixtures and keeps an active zero-count group visible and pressed', async () => {
    const one = await renderRoute('/promos?fixture=one')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Kategori' })).not.toBeInTheDocument()
    one.unmount()

    const nullCategory = await renderRoute('/promos?fixture=null-category')
    expect(await screen.findByText('365 Tisu Wajah Lembut')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Kategori' })).not.toBeInTheDocument()
    nullCategory.unmount()

    const empty = await renderRoute('/promos?fixture=empty')
    expect(await screen.findByText('Belum ada promo terverifikasi saat ini')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Kategori' })).not.toBeInTheDocument()
    empty.unmount()

    // `one` has only Sembako counts; Lainnya has 0 matches but stays visible pressed.
    await renderRoute('/promos?fixture=one&category=lainnya')
    expect(await screen.findByText('Tidak ada promo yang cocok')).toBeInTheDocument()
    const rail = screen.getByRole('group', { name: 'Kategori' })
    const lainnya = within(rail).getByRole('button', { name: 'Lainnya' })
    expect(lainnya).toHaveAttribute('aria-pressed', 'true')
    expect(within(rail).getByRole('button', { name: 'Sembako' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus filter Lainnya' })).toBeInTheDocument()
  })

  it('meets the 44px target, 12px type floor, hidden-scroll rail classes and en labels', async () => {
    const idRender = await renderRoute('/promos?fixture=partial-total')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    const rail = screen.getByRole('group', { name: 'Kategori' })
    expect(rail).toHaveClass('overflow-x-auto', '-mx-4', 'px-4', 'py-1')
    expect(rail).toHaveClass('[scrollbar-width:none]', '[&::-webkit-scrollbar]:hidden')
    for (const button of within(rail).getAllByRole('button')) {
      expect(button).toHaveClass(
        'min-h-[44px]',
        'min-w-[44px]',
        'shrink-0',
        'whitespace-nowrap',
        'rounded-full',
        'border',
        'px-3',
        'text-xs',
        'font-bold',
        'focus-visible:outline-2',
        'focus-visible:outline-offset-2',
        'focus-visible:outline-gold'
      )
    }
    expect(assertNoSub12pxText(document.body)).toBeUndefined()

    fireEvent.click(within(rail).getByRole('button', { name: 'Sembako' }))
    await waitFor(() => {
      expect(screen.getAllByTestId('offer-tile')).toHaveLength(3)
    })
    const chip = screen.getByRole('button', { name: 'Hapus filter Sembako' })
    expect(rail.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    idRender.unmount()

    await renderRoute('/promos?fixture=partial-total&lang=en', { locale: 'en' })
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    const enRail = screen.getByRole('group', { name: 'Category' })
    expect(
      within(enRail)
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual(['All', 'Pantry Staples', 'Milk & Dairy'])
    expect(within(enRail).getByRole('button', { name: 'All' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    fireEvent.click(within(enRail).getByRole('button', { name: 'Pantry Staples' }))
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Remove filter Pantry Staples' })
      ).toBeInTheDocument()
    })
  })
})
