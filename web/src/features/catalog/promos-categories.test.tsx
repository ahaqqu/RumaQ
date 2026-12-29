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

describe('Promo Explorer category dropdown (#1082, owner refinement 2026-12-27)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
  })

  it('builds the select from /promos?fixture=partial-total counts and filters/clears through the dropdown', async () => {
    const { router } = await renderRoute(
      `/promos?fixture=partial-total&region=${FIXTURE_REGION_JKT_ID}`
    )
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    await screen.findByText('Ultra Milk Susu UHT Full Cream')

    // WCAG 2.5.3 (#1129): the select trigger's name includes its visible text.
    const trigger = screen.getByRole('button', { name: 'Kategori: Semua kategori' })
    expect(trigger).toHaveTextContent('Semua kategori')
    expect(trigger).toHaveAttribute('aria-haspopup', 'listbox')
    expect(trigger).not.toHaveAttribute('aria-expanded', 'true')
    expect(trigger).not.toHaveAttribute('aria-pressed')
    const filterRow = screen.getByTestId('promos-filter-row')
    expect(
      filterRow.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Kategori' })).not.toBeInTheDocument()

    fireEvent.click(trigger)
    const listbox = screen.getByRole('listbox', { name: 'Kategori' })
    expect(
      within(listbox)
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual(['Semua kategori', 'Sembako', 'Susu & Olahan'])
    expect(within(listbox).getByRole('option', { name: 'Semua kategori' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(within(listbox).getByRole('option', { name: 'Sembako' })).toHaveAttribute(
      'aria-selected',
      'false'
    )

    // Selecting Sembako filters to the 3 Sembako fixture offers and keeps region.
    fireEvent.click(within(listbox).getByRole('option', { name: 'Sembako' }))
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        fixture: 'partial-total',
        region: FIXTURE_REGION_JKT_ID,
        category: 'sembako',
      })
    })
    await waitFor(() => {
      expect(screen.getAllByTestId('offer-tile')).toHaveLength(3)
    })
    expect(screen.queryByText('Ultra Milk Susu UHT Full Cream')).not.toBeInTheDocument()
    expect(screen.getByText('Menampilkan 3 dari 3 promo')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hapus filter Sembako' })).not.toBeInTheDocument()

    const activeTrigger = screen.getByRole('button', { name: /^Kategori: / })
    expect(activeTrigger).toHaveTextContent('Sembako')
    expect(activeTrigger).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(activeTrigger)
    const activeListbox = screen.getByRole('listbox', { name: 'Kategori' })
    expect(within(activeListbox).getByRole('option', { name: 'Sembako' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(within(activeListbox).getByRole('option', { name: 'Semua kategori' })).toHaveAttribute(
      'aria-selected',
      'false'
    )

    // Re-selecting the active group keeps the filter; Semua kategori clears it.
    fireEvent.click(within(activeListbox).getByRole('option', { name: 'Sembako' }))
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ category: 'sembako' })
    })
    expect(screen.getAllByTestId('offer-tile')).toHaveLength(3)
    expect(screen.queryByRole('button', { name: 'Hapus filter Sembako' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Kategori: / }))
    fireEvent.click(
      within(screen.getByRole('listbox', { name: 'Kategori' })).getByRole('option', {
        name: 'Semua kategori',
      })
    )
    await waitFor(() => {
      expect(router.state.location.search).not.toHaveProperty('category')
    })
    expect(router.state.location.search).toMatchObject({
      fixture: 'partial-total',
      region: FIXTURE_REGION_JKT_ID,
    })
    await waitFor(() => {
      expect(screen.getAllByTestId('offer-tile')).toHaveLength(4)
    })
    expect(screen.getByText('Menampilkan 4 dari 4 promo')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Kategori: / })).toHaveTextContent('Semua kategori')
  })

  it('remembers the active Promo filters and search and restores them on the bottom Promo tab', async () => {
    const { router } = await renderRoute('/promos?fixture=partial-total')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /^Kategori: / }))
    fireEvent.click(
      within(screen.getByRole('listbox', { name: 'Kategori' })).getByRole('option', {
        name: 'Sembako',
      })
    )
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ category: 'sembako' })
    })

    const input = screen.getByLabelText('Cari merek atau nama produk…') as HTMLInputElement
    fireEvent.change(input, { target: { value: 's' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ category: 'sembako', q: 's' })
    })

    await waitFor(() => {
      expect(
        JSON.parse(window.localStorage.getItem('rumaq:last-promo-search') ?? '{}')
      ).toMatchObject({ category: 'sembako', q: 's' })
    })

    const nav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    const promoLink = within(nav).getByRole('link', { name: 'Promo' })
    const promoParams = new URL(promoLink.getAttribute('href') ?? '', 'http://x').searchParams
    expect(promoParams.get('fixture')).toBe('partial-total')
    expect(promoParams.get('category')).toBe('sembako')
    expect(promoParams.get('q')).toBe('s')

    fireEvent.click(within(nav).getByRole('link', { name: 'Beranda' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(router.state.location.search).toMatchObject({ fixture: 'partial-total' })
    expect(router.state.location.search).not.toHaveProperty('category')
    expect(router.state.location.search).not.toHaveProperty('q')

    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Navigasi bawah' })).getByRole('link', {
        name: 'Promo',
      })
    )
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/promos')
      expect(router.state.location.search).toMatchObject({
        fixture: 'partial-total',
        category: 'sembako',
        q: 's',
      })
    })
    expect(await screen.findByRole('button', { name: /^Kategori: / })).toHaveTextContent('Sembako')
    expect((screen.getByLabelText('Cari merek atau nama produk…') as HTMLInputElement).value).toBe(
      's'
    )
  })

  it('keeps Promo selected on a product detail opened from Promo and reopens the filtered list (#1243)', async () => {
    const { router } = await renderRoute('/promos?fixture=partial-total&category=sembako&q=s')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    await waitFor(() => {
      expect(
        JSON.parse(window.localStorage.getItem('rumaq:last-promo-search') ?? '{}')
      ).toMatchObject({ category: 'sembako', q: 's' })
    })

    const firstTile = screen.getAllByTestId('offer-tile')[0] as HTMLElement
    fireEvent.click(within(firstTile).getAllByRole('link')[0])
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/products\//))
    expect(router.state.location.search).toMatchObject({ fixture: 'partial-total' })

    const nav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    const promoLink = within(nav).getByRole('link', { name: 'Promo' })
    expect(promoLink).toHaveAttribute('aria-current', 'page')
    const href = new URL(promoLink.getAttribute('href') ?? '', 'http://x')
    expect(href.pathname).toBe('/promos')
    expect(href.searchParams.get('fixture')).toBe('partial-total')
    expect(href.searchParams.get('category')).toBe('sembako')
    expect(href.searchParams.get('q')).toBe('s')

    fireEvent.click(promoLink)
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/promos')
      expect(router.state.location.search).toMatchObject({
        fixture: 'partial-total',
        category: 'sembako',
        q: 's',
      })
    })
    expect(await screen.findByRole('button', { name: /^Kategori: / })).toHaveTextContent('Sembako')
    expect(screen.getAllByTestId('offer-tile').length).toBeGreaterThan(0)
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
    expect(screen.queryByRole('button', { name: 'Hapus filter Sembako' })).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: /^Kategori: / })).toHaveTextContent('Sembako')
    expect(screen.getByRole('button', { name: 'Hapus semua' })).toBeInTheDocument()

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

  it('shows a null-category offer under Semua kategori only, sends category slugs to the API, and keeps a category-only miss single-reset', async () => {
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

    fireEvent.click(screen.getByRole('button', { name: /^Kategori: / }))
    const listbox = screen.getByRole('listbox', { name: 'Kategori' })
    expect(
      within(listbox)
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual(['Semua kategori', 'Sembako', 'Susu & Olahan'])
    fireEvent.click(within(listbox).getByRole('option', { name: 'Sembako' }))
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

    // Category-only miss: with no removable category chip, the no-result
    // panel owns the single Reset filter action.
    callUrls.length = 0
    await renderRoute('/promos?category=lainnya')
    expect(await screen.findByText('Tidak ada promo yang cocok')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset filter' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hapus semua' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hapus filter Lainnya' })).not.toBeInTheDocument()
    expect(
      screen.getAllByRole('button', { name: /^(Hapus filter|Hapus semua|Reset filter)/ })
    ).toHaveLength(1)
    const categoryTrigger = screen.getByRole('button', { name: /^Kategori: / })
    expect(categoryTrigger).toHaveTextContent('Lainnya')
    fireEvent.click(categoryTrigger)
    const missListbox = screen.getByRole('listbox', { name: 'Kategori' })
    expect(within(missListbox).getByRole('option', { name: 'Lainnya' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(
      within(missListbox)
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual(['Semua kategori', 'Sembako', 'Susu & Olahan', 'Lainnya'])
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
    expect(
      screen.getByText('Tidak ada promo cocok dengan filter yang dipilih.')
    ).toBeInTheDocument()
    expect(screen.queryByText(/Tidak ada promo yang berlaku pada/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Kategori: / })).toHaveTextContent('Sembako')
    expect(screen.queryByRole('button', { name: 'Hapus filter Sembako' })).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: `Hapus filter ${formatWibDate('2026-12-20', 'id')}`,
      })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hapus semua' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reset filter' })).not.toBeInTheDocument()
  })

  it('hides the select for one-group fixtures and keeps an active zero-count group visible and selected', async () => {
    const one = await renderRoute('/promos?fixture=one')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Kategori: / })).not.toBeInTheDocument()
    one.unmount()

    const nullCategory = await renderRoute('/promos?fixture=null-category')
    expect(await screen.findByText('365 Tisu Wajah Lembut')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Kategori: / })).not.toBeInTheDocument()
    nullCategory.unmount()

    const empty = await renderRoute('/promos?fixture=empty')
    expect(await screen.findByText('Belum ada promo terverifikasi saat ini')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Kategori: / })).not.toBeInTheDocument()
    empty.unmount()

    // `one` has only Sembako counts; Lainnya has 0 matches but stays visible selected.
    await renderRoute('/promos?fixture=one&category=lainnya')
    expect(await screen.findByText('Tidak ada promo yang cocok')).toBeInTheDocument()
    const trigger = screen.getByRole('button', { name: /^Kategori: / })
    expect(trigger).toHaveTextContent('Lainnya')
    fireEvent.click(trigger)
    const listbox = screen.getByRole('listbox', { name: 'Kategori' })
    expect(within(listbox).getByRole('option', { name: 'Lainnya' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(within(listbox).getByRole('option', { name: 'Sembako' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hapus filter Lainnya' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reset filter' })).toBeInTheDocument()
  })

  it('meets the 44px target, 12px type floor, full-width select classes, keyboard controls and en labels', async () => {
    const idRender = await renderRoute('/promos?fixture=partial-total')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    const trigger = screen.getByRole('button', { name: /^Kategori: / })
    expect(trigger).toHaveClass(
      'min-h-[44px]',
      'w-full',
      'text-xs',
      'font-bold',
      'border-a1-gold-line-soft',
      'bg-a1-wash-on-dark',
      'text-a1-cream',
      'focus-visible:outline-2',
      'focus-visible:outline-offset-2',
      'focus-visible:outline-gold'
    )
    expect(trigger.parentElement).toHaveClass('relative', 'min-w-0', 'w-full')
    expect(trigger).not.toHaveClass('overflow-x-auto')
    expect(assertNoSub12pxText(document.body)).toBeUndefined()

    fireEvent.click(trigger)
    const listbox = screen.getByRole('listbox', { name: 'Kategori' })
    const options = within(listbox).getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([
      'Semua kategori',
      'Sembako',
      'Susu & Olahan',
    ])
    for (const option of options) {
      expect(option).toHaveClass(
        'min-h-[44px]',
        'text-xs',
        'focus-visible:outline-2',
        'focus-visible:outline-offset-2',
        'focus-visible:outline-gold'
      )
    }
    fireEvent.click(within(listbox).getByRole('option', { name: 'Sembako' }))
    await waitFor(() => {
      expect(screen.getAllByTestId('offer-tile')).toHaveLength(3)
    })
    expect(screen.queryByRole('button', { name: 'Hapus filter Sembako' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Kategori: / })).toHaveTextContent('Sembako')

    // Keyboard: ArrowDown opens the listbox, Escape closes it and returns focus.
    const activeTrigger = screen.getByRole('button', { name: /^Kategori: / })
    activeTrigger.focus()
    fireEvent.keyDown(activeTrigger, { key: 'ArrowDown' })
    expect(activeTrigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('listbox', { name: 'Kategori' })).toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(activeTrigger).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(activeTrigger).toHaveFocus()
    })
    idRender.unmount()

    await renderRoute('/promos?fixture=partial-total&lang=en', { locale: 'en' })
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    const enTrigger = screen.getByRole('button', { name: 'Category: All categories' })
    expect(enTrigger).toHaveTextContent('All categories')
    fireEvent.click(enTrigger)
    const enListbox = screen.getByRole('listbox', { name: 'Category' })
    expect(
      within(enListbox)
        .getAllByRole('option')
        .map((option) => option.textContent)
    ).toEqual(['All categories', 'Pantry Staples', 'Milk & Dairy'])
    expect(within(enListbox).getByRole('option', { name: 'All categories' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    fireEvent.click(within(enListbox).getByRole('option', { name: 'Pantry Staples' }))
    await waitFor(() => {
      expect(screen.getAllByTestId('offer-tile')).toHaveLength(3)
    })
    expect(
      screen.queryByRole('button', { name: 'Remove filter Pantry Staples' })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Category: / })).toHaveTextContent('Pantry Staples')
  })
})
