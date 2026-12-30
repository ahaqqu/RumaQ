import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { AppLocale } from '../../i18n'
import { getCatalogFixture } from '../../fixtures/catalog-fixtures'
import { clearLastCatalogTabRoute } from '../../lib/last-catalog-tab'
import { renderCatalogRoute } from './catalog-test-helpers'

const fixture = getCatalogFixture('one')
const CAMPAIGN_ID = fixture.campaignDetail.campaign.campaignId
const PRODUCT_ID = fixture.productDetail.product.id

describe('human page titles (#1134)', () => {
  afterEach(() => {
    cleanup()
    clearLastCatalogTabRoute()
    window.localStorage.clear()
    window.history.replaceState(null, '', '/')
    document.title = ''
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each([
    ['/?fixture=one', 'id', 'RumaQ — Promo Terverifikasi'],
    ['/?fixture=one', 'en', 'RumaQ — Verified Promos'],
    ['/promos?fixture=one', 'id', 'Cari & Filter Promo — RumaQ'],
    ['/promos?fixture=one', 'en', 'Search & Filter Promos — RumaQ'],
    ['/campaigns?fixture=one', 'id', 'Katalog & Kampanye — RumaQ'],
    ['/campaigns?fixture=one', 'en', 'Catalog & Campaigns — RumaQ'],
    ['/pasar?fixture=one', 'id', 'Harga Pasar Jabodetabek — RumaQ'],
    ['/pasar?fixture=one', 'en', 'Jabodetabek Market Prices — RumaQ'],
    ['/pasar/info', 'id', 'Tentang Data Harga Pasar — RumaQ'],
    ['/pasar/info', 'en', 'About Market Price Data — RumaQ'],
    ['/watchlist?fixture=one', 'id', 'Favorit & Pantauan — RumaQ'],
    ['/watchlist?fixture=one', 'en', 'Favorites & Watchlist — RumaQ'],
    ['/shopping?fixture=one', 'id', 'Daftar Belanja — RumaQ'],
    ['/shopping?fixture=one', 'en', 'Shopping List — RumaQ'],
    ['/profile?fixture=one', 'id', 'Profil — RumaQ'],
    ['/profile?fixture=one', 'en', 'Profile — RumaQ'],
    ['/privacy', 'id', 'Kebijakan Privasi — RumaQ'],
    ['/privacy', 'en', 'Privacy & Data Transparency — RumaQ'],
    ['/credits', 'id', 'Kredit & Atribusi — RumaQ'],
    ['/credits', 'en', 'Credits & Attribution — RumaQ'],
    // Hidden, not gated (#1319): guests loaded on optional household routes
    // redirect to Profile/Shopping and land on the target page's title.
    ['/household?fixture=one', 'id', 'Profil — RumaQ'],
    ['/household/pantry?fixture=one', 'id', 'Daftar Belanja — RumaQ'],
    ['/zzzz', 'id', 'Halaman Tidak Ditemukan — RumaQ'],
    ['/zzzz', 'en', 'Page Not Found — RumaQ'],
  ] as const)(
    'sets the localized title on direct load of %s (%s)',
    async (url, locale, expected) => {
      const view = await renderCatalogRoute(url, { locale: locale as AppLocale })
      await waitFor(() => expect(document.title).toBe(expected))
      expect(document.title).not.toBe('RumaQ')
      view.unmount()
    }
  )

  it('updates document.title on client navigation between static and detail routes', async () => {
    const view = await renderCatalogRoute('/promos?fixture=one')
    await waitFor(() => expect(document.title).toBe('Cari & Filter Promo — RumaQ'))

    const nav = screen.getByRole('navigation', { name: 'Navigasi bawah' })
    fireEvent.click(within(nav).getByRole('link', { name: 'Katalog' }))
    await waitFor(() => expect(document.title).toBe('Katalog & Kampanye — RumaQ'))

    fireEvent.click(within(nav).getByRole('link', { name: 'Profil' }))
    await waitFor(() => expect(document.title).toBe('Profil — RumaQ'))

    fireEvent.click(within(nav).getByRole('link', { name: 'Promo' }))
    await waitFor(() => expect(document.title).toBe('Cari & Filter Promo — RumaQ'))

    fireEvent.click(within(nav).getByRole('link', { name: 'Beranda' }))
    await waitFor(() => expect(document.title).toBe('RumaQ — Promo Terverifikasi'))

    const productLink = await waitFor(() => {
      const link = Array.from(document.querySelectorAll<HTMLAnchorElement>('main a[href]')).find(
        (anchor) => anchor.getAttribute('href')?.startsWith('/products/')
      )
      expect(link).toBeTruthy()
      return link as HTMLAnchorElement
    })
    fireEvent.click(productLink)
    await waitFor(() => expect(document.title).toBe('Minyak Goreng Pouch — RumaQ'))
    expect(document.title).not.toContain(PRODUCT_ID)

    view.unmount()
  })

  it.each(['id', 'en'] as const)(
    'sets product and campaign detail titles from loaded names without raw ids (%s)',
    async (locale) => {
      const productView = await renderCatalogRoute(`/products/${PRODUCT_ID}?fixture=one`, {
        locale,
      })
      await waitFor(() => expect(document.title).toBe('Minyak Goreng Pouch — RumaQ'))
      expect(document.title).not.toContain(PRODUCT_ID)
      productView.unmount()

      const campaignView = await renderCatalogRoute(`/campaigns/${CAMPAIGN_ID}?fixture=one`, {
        locale,
      })
      await waitFor(() => expect(document.title).toBe('Katalog Mingguan Superindo — RumaQ'))
      expect(document.title).not.toContain(CAMPAIGN_ID)
      campaignView.unmount()
    }
  )
})
