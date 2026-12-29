import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { AppShellProvider } from '../../components/AppShellContext'
import { createI18nInstance, type AppLocale } from '../../i18n'
import { createWebQueryClient } from '../../lib/public-queries'
import { formatWibDate } from '../../lib/truth-formatters'
import { createAppRouter } from '../../router'

async function renderRoute(url: string, opts: { locale?: AppLocale } = {}) {
  const locale = opts.locale ?? 'id'
  window.history.replaceState(null, '', url)
  const queryClient = createWebQueryClient()
  const i18n = createI18nInstance(locale)
  const history = createMemoryHistory({ initialEntries: [url] })
  const router = createAppRouter({ queryClient, history })
  // Load the initial route matches before render so the query starts on mount.
  await router.load()

  return {
    router,
    queryClient,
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

describe('Promo slab and search-to-hero spacing (#1042)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
    vi.unstubAllGlobals()
  })

  it('omits the scope strip from /promos while keeping the empty panel notes', async () => {
    const list = await renderRoute('/promos?fixture=one')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()
    // The old ScopeBar was a region labelled "store · region" and printed the
    // verified count + last-checked time above every state.
    expect(screen.queryByRole('region', { name: /Superindo · / })).not.toBeInTheDocument()
    const main = document.querySelector('main#main-content') as HTMLElement
    expect(main.textContent).not.toMatch(/penawaran terverifikasi/i)
    expect(main.textContent).not.toMatch(/Terakhir diperiksa/i)
    list.unmount()

    // Empty keeps its own panel with the last-checked note, no scope strip.
    await renderRoute('/promos?fixture=empty')
    expect(await screen.findByText('Belum ada promo terverifikasi saat ini')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /Superindo · / })).not.toBeInTheDocument()
    expect(
      screen.getByText(/Terakhir diperiksa: Belum ada pemeriksaan selesai/)
    ).toBeInTheDocument()
  })

  it('gives Home the A1 4px top pad under the search wrap, other tabs keep 16px', async () => {
    await renderRoute('/?fixture=one')
    const homeMain = document.querySelector('main#main-content') as HTMLElement
    expect(homeMain).toHaveClass('pt-1')
    expect(homeMain).not.toHaveClass('pt-4')
    expect(homeMain).not.toHaveClass('pt-3')
    // The sticky search bar is the shell's sibling right before main, with the
    // A1 10px bottom pad (total 14px to the hero, matching the mockup).
    const searchWrap = homeMain.previousElementSibling as HTMLElement
    expect(searchWrap).toHaveClass('a1-searchwrap', 'pb-2.5')
    expect(searchWrap.querySelector('#global-search-input')).toBeTruthy()
    cleanup()

    await renderRoute('/promos?fixture=one')
    const promosMain = document.querySelector('main#main-content') as HTMLElement
    expect(promosMain).toHaveClass('pt-4')
    expect(promosMain).not.toHaveClass('pt-1')
  })

  it('keeps the Promos h1 accessible while hiding the header on mobile and restoring it on sm+ (#1114)', async () => {
    const idRender = await renderRoute('/promos?fixture=one')
    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Cari & Filter Promo',
    })
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    // Present in the DOM and accessibility tree; only the visual presentation
    // is hidden below sm.
    expect(heading).toBeInTheDocument()
    const header = heading.closest('header') as HTMLElement
    expect(header).not.toBeNull()
    expect(header).toHaveClass(
      'sr-only',
      'sm:not-sr-only',
      'sm:mb-4',
      'sm:flex',
      'sm:min-h-[44px]',
      'sm:items-center'
    )
    expect(header).not.toHaveClass('flex')
    expect(header).not.toHaveClass('min-h-[44px]')
    expect(header).not.toHaveClass('hidden')
    expect(header).not.toHaveAttribute('aria-hidden')
    // The hidden mobile header is out of flow and does not add a space-y-4 gap.
    expect(header.parentElement).toHaveClass('space-y-4')
    expect(header.parentElement?.firstElementChild).toBe(header)
    expect(header.nextElementSibling).toHaveClass(
      'a1-searchwrap',
      'sticky',
      'top-0',
      '-mt-4',
      'mb-0.5',
      'pb-2.5',
      'sm:-mt-2'
    )
    idRender.unmount()

    const enRender = await renderRoute('/promos?fixture=one', { locale: 'en' })
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Search & Filter Promos' })
    ).toBeInTheDocument()
    enRender.unmount()
  })

  it('places the date trigger and sort select side by side in one 12px-separated slab row', async () => {
    await renderRoute('/promos?fixture=one')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()

    const dateTrigger = screen.getByRole('button', { name: 'Pilih tanggal' })
    const sortTrigger = screen.getByRole('button', {
      name: 'Urutkan: Berakhir paling cepat',
    })
    const row = dateTrigger.parentElement as HTMLElement

    expect(row).toHaveAttribute('data-testid', 'promos-filter-row')
    expect(row).toHaveClass('flex')
    expect(row).toHaveClass('items-center')
    // One row at the markup level: date button + sort select root, no stacked rows.
    expect(row.children).toHaveLength(2)
    expect(row.children[0]).toBe(dateTrigger)
    expect(sortTrigger.parentElement?.parentElement).toBe(row)

    // Both controls keep a 44px touch height inside the compact row.
    expect(dateTrigger).toHaveClass('min-h-[44px]')
    expect(sortTrigger).toHaveClass('min-h-[44px]')
    // Idle date chip and sort select use the A1 gold-haired espresso pill
    // palette on the dark slab (#1162).
    expect(dateTrigger).toHaveClass(
      'border-a1-gold-line-soft',
      'bg-a1-wash-on-dark',
      'text-a1-cream',
      'focus-visible:outline-gold'
    )
    expect(sortTrigger).toHaveClass(
      'border-a1-gold-line-soft',
      'bg-a1-wash-on-dark',
      'text-a1-cream'
    )

    // The slab sits 12px under the search bar (root rhythm stays space-y-4):
    // the sticky wrap's 10px fade pad plus the 2px collapsed margin between
    // the wrap's mb-0.5 and the slab's mt-0.5 (#1090, #1162).
    const slab = screen.getByRole('region', { name: 'Cari & Filter Promo' })
    expect(slab).toHaveClass('a1-slab', 'mt-0.5', 'text-a1-cream')
    expect(slab).not.toHaveClass('mt-6')
    expect(slab.previousElementSibling).toHaveClass('a1-searchwrap', 'mb-0.5', 'pb-2.5')
    expect(slab.parentElement).toHaveClass('space-y-4')
  })

  it('renders /promos on the A1 dark canvas while /admin stays light (#1162, #1163, #1164)', async () => {
    const promos = await renderRoute('/promos?fixture=one')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()

    const outer = document.querySelector('.a1-page-outer') as HTMLElement
    expect(outer).not.toBeNull()
    expect(outer).toHaveClass('text-a1-cream')
    expect(outer).not.toHaveClass('bg-bg')
    expect(document.querySelector('.a1-canvas')).not.toBeNull()
    // Promos renders its own hidden/visible heading and sticky search; the
    // Home top bar and shell search wrap stay Home-only.
    expect(screen.getByRole('heading', { level: 1, name: 'Cari & Filter Promo' })).toHaveClass(
      'text-a1-cream'
    )
    expect(screen.getByText('Menampilkan 1 dari 1 promo')).toHaveClass('text-a1-cream-2')
    expect(document.querySelector('.a1-topbar')).toBeNull()
    promos.unmount()

    for (const url of ['/admin']) {
      const light = await renderRoute(url)
      expect(await screen.findByText('Lewati ke konten utama')).toBeInTheDocument()
      expect(document.querySelector('.a1-page-outer'), `${url} stays light`).toBeNull()
      expect(document.querySelector('.a1-canvas'), `${url} stays light`).toBeNull()
      expect(document.querySelector('.bg-bg'), `${url} keeps the light root`).not.toBeNull()
      light.unmount()
    }
  })

  it('styles the Promos slab controls on A1 with gold hairlines, category dropdown and A1 selects (#1162)', async () => {
    const { unmount } = await renderRoute(
      '/promos?fixture=partial-total&date=2026-12-01&category=sembako&q=sania'
    )
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()

    // Active date chip mirrors the Home gold date chip; idle sort trigger is
    // the gold-haired espresso pill.
    const dateTrigger = screen.getByRole('button', { name: 'Selasa, 1 Des' })
    expect(dateTrigger).toHaveClass(
      'border-a1-gold-line-strong',
      'bg-a1-gold-wash-13',
      'text-gold-soft',
      'min-h-[44px]',
      'focus-visible:outline-gold'
    )
    const sortTrigger = screen.getByRole('button', { name: 'Urutkan: Paling relevan' })
    expect(sortTrigger).toHaveClass(
      'border-a1-gold-line-soft',
      'bg-a1-wash-on-dark',
      'text-a1-cream',
      'min-h-[44px]',
      'focus-visible:outline-gold'
    )

    fireEvent.click(sortTrigger)
    const listbox = screen.getByRole('listbox', { name: 'Urutkan' })
    expect(listbox).toHaveClass('border-a1-gold-line-mid', 'bg-a1-espresso')
    const selectedSort = screen.getByRole('option', { name: 'Paling relevan' })
    expect(selectedSort).toHaveAttribute('aria-selected', 'true')
    expect(selectedSort).toHaveClass('bg-a1-gold-wash-14', 'text-a1-gold-hi')
    for (const option of screen.getAllByRole('option')) {
      expect(option).toHaveClass('min-h-[44px]', 'text-xs', 'focus-visible:outline-gold')
    }
    fireEvent.keyDown(document, { key: 'Escape' })

    // Category dropdown: full-width gold-haired espresso select below the
    // date/sort row, showing the active group without a duplicate removable
    // chip (owner refinement 2026-12-27).
    const categoryTrigger = screen.getByRole('button', { name: 'Kategori: Sembako' })
    expect(categoryTrigger).toHaveTextContent('Sembako')
    expect(categoryTrigger).toHaveAttribute('aria-haspopup', 'listbox')
    expect(categoryTrigger).not.toHaveAttribute('aria-expanded', 'true')
    expect(categoryTrigger).toHaveClass(
      'min-h-[44px]',
      'w-full',
      'border-a1-gold-line-soft',
      'bg-a1-wash-on-dark',
      'text-a1-cream',
      'focus-visible:outline-gold'
    )
    expect(categoryTrigger.parentElement).toHaveClass('relative', 'min-w-0', 'w-full')
    expect((categoryTrigger.parentElement as HTMLElement).previousElementSibling).toHaveAttribute(
      'data-testid',
      'promos-filter-row'
    )
    expect(screen.queryByRole('group', { name: 'Kategori' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hapus filter Sembako' })).not.toBeInTheDocument()
    fireEvent.click(categoryTrigger)
    const categoryListbox = screen.getByRole('listbox', { name: 'Kategori' })
    expect(categoryListbox).toHaveClass('border-a1-gold-line-mid', 'bg-a1-espresso')
    const categoryOptions = within(categoryListbox).getAllByRole('option')
    // Under the active q + date filters only Sembako has matches, and the
    // active group stays selectable in its curated position.
    expect(categoryOptions.map((option) => option.textContent)).toEqual([
      'Semua kategori',
      'Sembako',
    ])
    expect(within(categoryListbox).getByRole('option', { name: 'Semua kategori' })).toHaveAttribute(
      'aria-selected',
      'false'
    )
    const selectedCategory = within(categoryListbox).getByRole('option', { name: 'Sembako' })
    expect(selectedCategory).toHaveAttribute('aria-selected', 'true')
    expect(selectedCategory).toHaveClass('bg-a1-gold-wash-14', 'text-a1-gold-hi')
    expect(selectedCategory).not.toHaveClass('a1-berry-cta')
    for (const option of categoryOptions) {
      expect(option).toHaveClass('min-h-[44px]', 'text-xs', 'focus-visible:outline-gold')
    }
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

    // Removable q/date chips and the clear-all reset.
    const queryRemove = screen.getByRole('button', { name: 'Hapus filter sania' })
    expect(queryRemove).toHaveClass('h-11', 'w-11', 'text-a1-muted', 'focus-visible:outline-gold')
    expect(queryRemove.parentElement?.parentElement).toHaveTextContent('sania')
    const chipPill = queryRemove.parentElement as HTMLElement
    expect(chipPill).toHaveClass('border-a1-gold-line-mid', 'bg-a1-gold-wash-13', 'text-a1-cream')
    const clearAll = screen.getByRole('button', { name: 'Hapus semua' })
    expect(clearAll).toHaveClass(
      'min-h-[44px]',
      'border-a1-gold-line-strong',
      'bg-a1-gold-wash-13',
      'text-a1-gold-hi',
      'focus-visible:outline-gold'
    )
    unmount()
  })

  it('shows the active date compactly in the slab and keeps the full-date removable chip', async () => {
    await renderRoute('/promos?fixture=one&date=2026-12-01')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()

    const dateTrigger = screen.getByRole('button', { name: 'Selasa, 1 Des' })
    expect(dateTrigger).toHaveTextContent('Selasa, 1 Des')
    expect(dateTrigger).not.toHaveTextContent('2026')
    expect(
      screen.getByRole('button', { name: 'Hapus filter Selasa, 1 Des 2026' })
    ).toBeInTheDocument()
  })

  it('keeps 44px hit areas on the sort options, the removable chip × and Hapus semua (#1038)', async () => {
    await renderRoute('/promos?fixture=null-category&date=2026-12-01&q=chips')
    expect(await screen.findByText('chips')).toBeInTheDocument()

    const dateChipRemove = screen.getByRole('button', {
      name: `Hapus filter ${formatWibDate('2026-12-01', 'id')}`,
    })
    const queryChipRemove = screen.getByRole('button', { name: 'Hapus filter chips' })
    for (const remove of [dateChipRemove, queryChipRemove]) {
      expect(remove).toHaveClass('h-11', 'w-11')
    }
    expect(screen.getByRole('button', { name: 'Hapus semua' })).toHaveClass('min-h-[44px]')

    // The compact chip pills stay visually small while their wrapper reserves a
    // 44px row for the remove hit area.
    expect(queryChipRemove.parentElement?.parentElement).toHaveClass('min-h-[44px]')

    fireEvent.click(screen.getByRole('button', { name: 'Urutkan: Paling relevan' }))
    const options = screen.getAllByRole('option')
    expect(options.length).toBeGreaterThan(0)
    for (const option of options) {
      expect(option).toHaveClass('min-h-[44px]')
      // Option labels stay at the 12px text floor.
      expect(option).toHaveClass('text-xs')
    }
  })

  it('preserves the date picker and sort URL behaviour', async () => {
    const { router } = await renderRoute('/promos?fixture=one')
    expect(await screen.findByText('Sania Minyak Goreng Pouch')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Pilih tanggal' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Semua promo aktif' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Urutkan: Berakhir paling cepat' }))
    fireEvent.click(screen.getByRole('option', { name: 'Harga termurah dulu' }))
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ sort: 'price_asc' })
    })
  })
})
