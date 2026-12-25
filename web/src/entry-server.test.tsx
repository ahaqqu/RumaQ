import { describe, expect, it } from 'vite-plus/test'
import { dehydrate } from '@tanstack/react-query'
import { renderPublicPage } from './entry-server'
import { getCatalogFixture } from './fixtures'
import { PRERENDER_LOCALES, PRERENDER_ROUTES } from './lib/prerender'
import { createWebQueryClient, publicHomeQueryKey } from './lib/public-queries'

const TEST_MANIFEST = {
  'index.html': {
    file: 'assets/index-abc123.js',
    css: ['assets/index-abc123.css'],
    isEntry: true,
  },
}

describe('renderPublicPage SSR', () => {
  it('renders dehydrated home state and escapes head + state JSON', async () => {
    const qc = createWebQueryClient()
    const oneFixture = getCatalogFixture('one')
    const home = Object.values(oneFixture.homeByRegion)[0]
    qc.setQueryData(publicHomeQueryKey(), {
      ...home,
      scope: {
        ...home.scope,
        verifiedOfferCount: 4,
      },
    })

    const result = await renderPublicPage({
      url: '/',
      locale: 'id',
      dehydratedState: dehydrate(qc),
      head: {
        title: 'RumaQ <Home>',
        description: 'Promo & katalog',
        canonicalPath: '/',
      },
      manifest: TEST_MANIFEST,
    })

    expect(result.status).toBe(200)
    expect(result.html).toContain('<html lang="id">')
    expect(result.html).toContain('<meta name="theme-color" content="#FAF6F0" />')
    expect(result.html).toContain('<link rel="canonical" href="/" />')
    expect(result.html).toContain('<meta property="og:type" content="website" />')
    expect(result.html).toContain('<meta property="og:site_name" content="RumaQ" />')
    expect(result.html).toContain('<meta property="og:title" content="RumaQ &lt;Home&gt;" />')
    expect(result.html).toContain(
      '<meta property="og:description" content="Promo &amp; katalog" />'
    )
    expect(result.html).toContain('<meta property="og:url" content="/" />')
    expect(result.html).toContain(
      '<link rel="icon" type="image/svg+xml" href="/logo-rumaq-v3.svg" />'
    )
    expect(result.html).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
    expect(result.html).toContain('<title>RumaQ &lt;Home&gt;</title>')
    expect(result.html).toContain(
      '<script id="vite-plugin-pwa:register-sw" src="/registerSW.js" defer></script>'
    )
    expect(result.html).toContain('promo terverifikasi')
    expect(result.html).toContain('/assets/index-abc123.css')
    expect(result.html).toContain('/assets/index-abc123.js')
    expect(result.html).toContain('id="__RUMAQ_SSR_STATE__"')
    expect(result.html).toContain('href="#main-content"')
  })

  it('renders absolute canonical and OpenGraph URLs when publicOrigin is provided', async () => {
    const result = await renderPublicPage({
      url: '/campaigns/01930000-0000-7000-8000-000000000001',
      locale: 'id',
      dehydratedState: null,
      head: {
        title: 'Promo "Super"',
        description: 'Katalog <resmi> & hemat',
        canonicalPath: '/campaigns/01930000-0000-7000-8000-000000000001',
      },
      manifest: TEST_MANIFEST,
      publicOrigin: 'https://rumaq.id/',
    })

    expect(result.status).toBe(200)
    expect(result.html).toContain(
      '<link rel="canonical" href="https://rumaq.id/campaigns/01930000-0000-7000-8000-000000000001" />'
    )
    expect(result.html).toContain(
      '<meta property="og:url" content="https://rumaq.id/campaigns/01930000-0000-7000-8000-000000000001" />'
    )
    expect(result.html).toContain('<meta property="og:title" content="Promo &quot;Super&quot;" />')
    expect(result.html).toContain(
      '<meta property="og:description" content="Katalog &lt;resmi&gt; &amp; hemat" />'
    )
    expect(result.html).toContain('<meta property="og:type" content="website" />')
    expect(result.html).toContain('<meta property="og:site_name" content="RumaQ" />')
    expect(result.html).toContain(
      '<link rel="icon" type="image/svg+xml" href="/logo-rumaq-v3.svg" />'
    )
    expect(result.html).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
    expect(result.html).toContain(
      '<script id="vite-plugin-pwa:register-sw" src="/registerSW.js" defer></script>'
    )
  })

  it('renders every prerendered route in both locales with matching html lang and copy', async () => {
    const expectedCopy = {
      privacy: { id: 'Kebijakan Privasi', en: 'Data Transparency' },
      credits: { id: 'Kredit', en: 'Attribution' },
      promos: { id: 'Cari', en: 'Filter Promos' },
    } as const

    for (const page of PRERENDER_ROUTES) {
      const canonicalPath = `/${page.route}`
      for (const locale of PRERENDER_LOCALES) {
        const result = await renderPublicPage({
          url: locale === 'en' ? `${canonicalPath}?lang=en` : canonicalPath,
          locale,
          dehydratedState: null,
          head: {
            title: page.title,
            description: page.description,
            canonicalPath,
          },
          manifest: TEST_MANIFEST,
        })
        expect(result.status).toBe(200)
        expect(result.html).toContain(`<html lang="${locale}">`)
        expect(result.html).toContain(expectedCopy[page.route][locale])
      }
    }
  })

  it('renders campaign and product proof routes and 404 for unknown route', async () => {
    const campaign = await renderPublicPage({
      url: '/campaigns/01930000-0000-7000-8000-000000000001',
      locale: 'en',
      dehydratedState: null,
      head: {
        title: 'Campaign — RumaQ',
        description: 'Campaign detail',
        canonicalPath: '/campaigns/01930000-0000-7000-8000-000000000001',
      },
      manifest: TEST_MANIFEST,
    })
    expect(campaign.status).toBe(200)
    expect(campaign.html).toContain('<html lang="en">')
    expect(campaign.html).toContain('01930000-0000-7000-8000-000000000001')

    const missing = await renderPublicPage({
      url: '/no-such-route',
      locale: 'id',
      dehydratedState: null,
      head: {
        title: 'Not Found',
        description: 'Not found',
        canonicalPath: '/no-such-route',
      },
      manifest: TEST_MANIFEST,
    })
    expect(missing.status).toBe(404)
    expect(missing.html).toContain('Halaman tidak ditemukan')
  })
})
