import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory, type RouterHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { I18nextProvider } from 'react-i18next'
import { createI18nInstance } from '../i18n'
import { createWebQueryClient } from '../lib/public-queries'
import { createAppRouter, type AppRouter } from '../router'
import { AppShellProvider } from './AppShellContext'

// The bar reads the committed query from the URL (#998): a direct link,
// a submit, back/forward, or the other instance must land in the field.

function renderPromos(url: string): {
  router: AppRouter
  history: RouterHistory
  unmount: () => void
} {
  const queryClient = createWebQueryClient()
  const i18n = createI18nInstance('id')
  const history = createMemoryHistory({ initialEntries: [url] })
  const router = createAppRouter({ queryClient, history })
  const view = render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id" initialRegionId={null}>
          <RouterProvider router={router} />
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
  return { router, history, unmount: view.unmount }
}

async function searchInput(): Promise<HTMLInputElement> {
  return (await screen.findByLabelText('Cari merek atau nama produk…')) as HTMLInputElement
}

describe('GlobalSearchBar URL-backed search (#998)', () => {
  afterEach(() => {
    cleanup()
  })

  it('seeds the draft from q on a direct load of /promos?q=…', async () => {
    renderPromos('/promos?fixture=one&q=chips')
    expect((await searchInput()).value).toBe('chips')
  })

  it('submitting writes q to the URL and keeps the selected date', async () => {
    const { history } = renderPromos('/promos?fixture=one&date=2026-12-01&q=chips')
    const input = await searchInput()
    fireEvent.change(input, { target: { value: 'susu' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    const search = new URLSearchParams(history.location.search)
    expect(search.get('q')).toBe('susu')
    expect(search.get('date')).toBe('2026-12-01')
  })

  it('submitting and clearing keep a canonical date range on /promos (#1140)', async () => {
    const { history } = renderPromos(
      '/promos?fixture=one&date=2026-12-01&dateTo=2026-12-10&q=chips'
    )
    const input = await searchInput()
    fireEvent.change(input, { target: { value: 'susu' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    let search = new URLSearchParams(history.location.search)
    expect(search.get('q')).toBe('susu')
    expect(search.get('date')).toBe('2026-12-01')
    expect(search.get('dateTo')).toBe('2026-12-10')
    expect(search.get('fixture')).toBe('one')

    fireEvent.click(screen.getByRole('button', { name: 'Hapus pencarian' }))
    search = new URLSearchParams(history.location.search)
    expect(search.get('q')).toBeNull()
    expect(search.get('date')).toBe('2026-12-01')
    expect(search.get('dateTo')).toBe('2026-12-10')
  })

  it('drops a broken dateTo on /promos submit while keeping the valid start date (#1140)', async () => {
    const { history } = renderPromos(
      '/promos?fixture=one&date=2026-12-01&dateTo=2026-02-31&q=chips'
    )
    const input = await searchInput()
    fireEvent.change(input, { target: { value: 'susu' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    const search = new URLSearchParams(history.location.search)
    expect(search.get('q')).toBe('susu')
    expect(search.get('date')).toBe('2026-12-01')
    expect(search.get('dateTo')).toBeNull()
  })

  it('keeps a numeric q unquoted on direct load and search-bar submit (#1136)', async () => {
    const direct = renderPromos('/promos?fixture=one&q=123')
    expect((await searchInput()).value).toBe('123')
    expect(direct.history.location.search).toContain('q=123')
    expect(direct.history.location.search).not.toContain('%22')
    direct.unmount()

    const submitted = renderPromos('/promos?fixture=partial-total')
    const input = await searchInput()
    fireEvent.change(input, { target: { value: '555' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    const search = new URLSearchParams(submitted.history.location.search)
    expect(search.get('q')).toBe('555')
    expect(submitted.history.location.search).toContain('q=555')
    expect(submitted.history.location.search).not.toContain('%22')
  })

  it('keeps valid UUID region and store params but drops invalid ones on submit (#1098)', async () => {
    const regionId = '01930000-0000-7000-8000-000000000101'
    const storeId = '01930000-0000-7000-8000-000000000302'
    const valid = renderPromos(`/promos?fixture=one&region=${regionId}&store=${storeId}&q=365`)
    const validInput = await searchInput()
    fireEvent.change(validInput, { target: { value: 'susu' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    const validSearch = new URLSearchParams(valid.history.location.search)
    expect(validSearch.get('q')).toBe('susu')
    expect(validSearch.get('region')).toBe(regionId)
    expect(validSearch.get('store')).toBe(storeId)
    valid.unmount()

    const invalid = renderPromos('/promos?fixture=one&region=123&store=abc&q=365')
    const invalidInput = await searchInput()
    fireEvent.change(invalidInput, { target: { value: 'susu' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    const invalidSearch = new URLSearchParams(invalid.history.location.search)
    expect(invalidSearch.get('q')).toBe('susu')
    expect(invalidSearch.get('region')).toBeNull()
    expect(invalidSearch.get('store')).toBeNull()
  })

  it('submitting a new query keeps an explicit ending_soon sort with q', async () => {
    const { history } = renderPromos('/promos?fixture=one&q=old&sort=ending_soon')
    const input = await searchInput()
    fireEvent.change(input, { target: { value: 'new' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    const search = new URLSearchParams(history.location.search)
    expect(search.get('q')).toBe('new')
    expect(search.get('sort')).toBe('ending_soon')
  })

  it('clearing through the in-bar × removes q from the URL but keeps the date', async () => {
    const { history } = renderPromos('/promos?fixture=one&date=2026-12-01&q=chips')
    await searchInput()
    fireEvent.click(screen.getByRole('button', { name: 'Hapus pencarian' }))
    const search = new URLSearchParams(history.location.search)
    expect(search.get('q')).toBeNull()
    expect(search.get('date')).toBe('2026-12-01')
  })

  it('preserves a validated category on /promos submit and clear (#1082)', async () => {
    const { history } = renderPromos('/promos?fixture=partial-total&category=sembako&q=old')
    const input = await searchInput()
    fireEvent.change(input, { target: { value: 'sania' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    let search = new URLSearchParams(history.location.search)
    expect(search.get('q')).toBe('sania')
    expect(search.get('category')).toBe('sembako')

    fireEvent.click(screen.getByRole('button', { name: 'Hapus pencarian' }))
    search = new URLSearchParams(history.location.search)
    expect(search.get('q')).toBeNull()
    expect(search.get('category')).toBe('sembako')
  })

  it('a non-promos submit carries q only and never a category from the old route (#1082)', async () => {
    const { history } = renderPromos('/?fixture=one&category=sembako')
    const input = await searchInput()
    fireEvent.change(input, { target: { value: 'sania' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    expect(history.location.pathname).toBe('/promos')
    const search = new URLSearchParams(history.location.search)
    expect(search.get('q')).toBe('sania')
    expect(search.get('category')).toBeNull()
    expect(search.get('fixture')).toBe('one')
  })

  it('preserves ambient params on /promos submit and clear (#1247)', async () => {
    const regionId = '01930000-0000-7000-8000-000000000101'
    const { history } = renderPromos(
      `/promos?fixture=partial-total&lang=en&regionId=${regionId}&utm_source=preview&q=old`
    )
    const input = await searchInput()
    fireEvent.change(input, { target: { value: 'sania' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    let search = new URLSearchParams(history.location.search)
    expect(search.get('q')).toBe('sania')
    expect(search.get('fixture')).toBe('partial-total')
    expect(search.get('lang')).toBe('en')
    expect(search.get('regionId')).toBe(regionId)
    expect(search.get('utm_source')).toBe('preview')

    fireEvent.click(screen.getByRole('button', { name: 'Hapus pencarian' }))
    search = new URLSearchParams(history.location.search)
    expect(search.get('q')).toBeNull()
    expect(search.get('fixture')).toBe('partial-total')
    expect(search.get('lang')).toBe('en')
    expect(search.get('regionId')).toBe(regionId)
    expect(search.get('utm_source')).toBe('preview')
  })

  it('ignores an invalid calendar date when submitting a query (#1247)', async () => {
    const { history } = renderPromos('/promos?fixture=one&date=2026-02-31&q=chips')
    const input = await searchInput()
    fireEvent.change(input, { target: { value: 'susu' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cari' }))
    const search = new URLSearchParams(history.location.search)
    expect(search.get('q')).toBe('susu')
    expect(search.get('date')).toBeNull()
    expect(search.get('fixture')).toBe('one')
  })

  it('the in-bar × clears a draft on a non-promos page without navigating', async () => {
    const { history } = renderPromos('/?fixture=one')
    const input = await searchInput()
    fireEvent.change(input, { target: { value: 'draft tanpa commit' } })
    fireEvent.click(screen.getByRole('button', { name: 'Hapus pencarian' }))
    expect(input).toHaveValue('')
    expect(history.location.pathname).toBe('/')
    expect(new URLSearchParams(history.location.search).get('q')).toBeNull()
  })

  it('shows no border or ring on the search input while typing (owner review 2026-12-27)', async () => {
    renderPromos('/promos?fixture=one')
    const input = await searchInput()
    expect(input).toHaveClass('outline-none')
    expect(input).not.toHaveClass('focus-visible:outline-gold')
    expect(input).not.toHaveClass('focus-visible:outline-2')
  })

  it('mounts the shared A1 52px search pill with a 44px submit button on Promos and Home (#1041, #1161)', async () => {
    const promos = renderPromos('/promos?fixture=one')
    const promosInput = await searchInput()
    const promosBar = promosInput.closest('form')?.querySelector('div.a1-search')
    expect(promosBar).not.toBeNull()
    expect(promosBar).toHaveClass('min-h-[52px]')
    expect(screen.getByRole('button', { name: 'Cari' })).toHaveClass('h-11', 'w-11')
    promos.unmount()

    renderPromos('/?fixture=one')
    const homeInput = await searchInput()
    const homeBar = homeInput.closest('form')?.querySelector('div.a1-search')
    expect(homeBar).not.toBeNull()
    expect(homeBar).toHaveClass('min-h-[52px]')
    expect(screen.getByRole('button', { name: 'Cari' })).toHaveClass('h-11', 'w-11')
  })
})
