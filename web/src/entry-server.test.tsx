import { describe, expect, it } from 'vite-plus/test'
import { dehydrate } from '@tanstack/react-query'
import { renderPublicPage } from './entry-server'
import { getCatalogFixture } from './fixtures'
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
    expect(result.html).toContain('<title>RumaQ &lt;Home&gt;</title>')
    expect(result.html).toContain('4 promo terverifikasi aktif')
    expect(result.html).toContain('/assets/index-abc123.css')
    expect(result.html).toContain('/assets/index-abc123.js')
    expect(result.html).toContain('id="__RUMAQ_SSR_STATE__"')
    expect(result.html).toContain('href="#main-content"')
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
