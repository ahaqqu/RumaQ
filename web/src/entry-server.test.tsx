import { describe, expect, it } from 'vite-plus/test'
import { dehydrate } from '@tanstack/react-query'
import { renderPublicPage } from './entry-server'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from './fixtures'
import { PRERENDER_LOCALES, PRERENDER_ROUTES } from './lib/prerender'
import { createWebQueryClient, publicHomeQueryKey } from './lib/public-queries'

const TEST_MANIFEST = {
  'index.html': {
    file: 'assets/index-abc123.js',
    css: ['assets/index-abc123.css'],
    isEntry: true,
  },
}

const LOGO_PRELOAD_SELECTOR = 'link[rel="preload"][as="image"][href="/logo-rumaq-v3.svg"]'

function parseSsrHtml(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

function metaContent(doc: Document, selector: string): string | null {
  return doc.querySelector<HTMLMetaElement>(selector)?.content ?? null
}

function expectHeadMetaAndLinks(doc: Document): void {
  expect(metaContent(doc, 'meta[name="theme-color"]')).toBe('#FAF6F0')
  expect(metaContent(doc, 'meta[property="og:type"]')).toBe('website')
  expect(metaContent(doc, 'meta[property="og:site_name"]')).toBe('RumaQ')
  expect(doc.head.querySelector('link[rel="icon"]')?.getAttribute('href')).toBe(
    '/logo-rumaq-v3.svg'
  )
  expect(doc.head.querySelector('link[rel="manifest"]')?.getAttribute('href')).toBe(
    '/manifest.webmanifest'
  )
  const registerSw = doc.getElementById('vite-plugin-pwa:register-sw')
  expect(registerSw?.tagName).toBe('SCRIPT')
  expect(registerSw?.getAttribute('src')).toBe('/registerSW.js')
  expect(registerSw?.hasAttribute('defer')).toBe(true)
  expect(registerSw?.closest('head')).not.toBeNull()
}

/**
 * React 19 must hoist the image preload for the eager BrandLogo <img> into
 * <head>; an inline <link> inside #root has no client counterpart and breaks
 * hydration on every server-rendered route (#1034).
 */
function expectLogoPreloadInHeadOnly(doc: Document): void {
  expect(doc.head.querySelector(LOGO_PRELOAD_SELECTOR)).not.toBeNull()
  expect(doc.querySelectorAll('#root link[rel="preload"]')).toHaveLength(0)
  expect(doc.body.querySelectorAll('link[rel="preload"]')).toHaveLength(0)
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
    const doc = parseSsrHtml(result.html)
    expect(doc.documentElement.lang).toBe('id')
    expect(metaContent(doc, 'meta[name="description"]')).toBe('Promo & katalog')
    expect(doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('/')
    expect(metaContent(doc, 'meta[property="og:title"]')).toBe('RumaQ <Home>')
    expect(metaContent(doc, 'meta[property="og:description"]')).toBe('Promo & katalog')
    expect(metaContent(doc, 'meta[property="og:url"]')).toBe('/')
    expect(doc.title).toBe('RumaQ <Home>')
    expectHeadMetaAndLinks(doc)
    expect(result.html).toContain('RumaQ &lt;Home&gt;')
    expect(result.html).toContain('Promo &amp; katalog')

    expect(doc.body.textContent).toContain('promo terverifikasi')
    expect(doc.head.querySelector('link[rel="stylesheet"]')?.getAttribute('href')).toBe(
      '/assets/index-abc123.css'
    )
    expect(doc.querySelector('script[type="module"]')?.getAttribute('src')).toBe(
      '/assets/index-abc123.js'
    )

    const stateScript = doc.getElementById('__RUMAQ_SSR_STATE__')
    expect(stateScript?.getAttribute('type')).toBe('application/json')
    const parsedState = JSON.parse(stateScript?.textContent ?? 'null') as {
      queries?: unknown[]
    }
    expect(parsedState.queries?.length ?? 0).toBeGreaterThan(0)

    const root = doc.getElementById('root')
    expect(root).not.toBeNull()
    expect(root?.querySelector('a.skip-link[href="#main-content"]')).not.toBeNull()
    expectLogoPreloadInHeadOnly(doc)
  })

  it('keeps the React image preload in <head> and out of #root for / in both locales (#1034)', async () => {
    for (const locale of PRERENDER_LOCALES) {
      const result = await renderPublicPage({
        url: locale === 'en' ? '/?lang=en' : '/',
        locale,
        dehydratedState: null,
        head: {
          title: 'RumaQ',
          description: 'Promo & katalog',
          canonicalPath: '/',
        },
        manifest: TEST_MANIFEST,
      })

      expect(result.status).toBe(200)
      const doc = parseSsrHtml(result.html)
      expect(doc.documentElement.lang).toBe(locale)
      expectLogoPreloadInHeadOnly(doc)
    }
  })

  it('drops an invalid ?regionId= URL param and keeps a valid UUID region scope (#1098)', async () => {
    const qc = createWebQueryClient()
    const oneFixture = getCatalogFixture('one')
    const home = oneFixture.homeByRegion[FIXTURE_REGION_JKT_ID]
    qc.setQueryData(publicHomeQueryKey(null), {
      ...home,
      scope: { ...home.scope, verifiedOfferCount: 7 },
    })
    qc.setQueryData(publicHomeQueryKey(FIXTURE_REGION_JKT_ID), {
      ...home,
      scope: { ...home.scope, verifiedOfferCount: 9 },
    })
    const dehydratedState = dehydrate(qc)

    const renderWithUrl = async (url: string) => {
      const result = await renderPublicPage({
        url,
        locale: 'id',
        dehydratedState,
        head: {
          title: 'RumaQ',
          description: 'Promo & katalog',
          canonicalPath: '/',
        },
        manifest: TEST_MANIFEST,
      })
      return parseSsrHtml(result.html)
    }

    const heroCount = (doc: Document) =>
      doc.querySelector('[data-testid="home-hero-count"]')?.textContent ?? ''

    const invalidDoc = await renderWithUrl('/?regionId=123')
    expect(heroCount(invalidDoc)).toContain('7 promo terverifikasi')
    expect(heroCount(invalidDoc)).not.toContain('9 promo terverifikasi')

    const validDoc = await renderWithUrl(`/?regionId=${FIXTURE_REGION_JKT_ID}`)
    expect(heroCount(validDoc)).toContain('9 promo terverifikasi')
    expect(heroCount(validDoc)).not.toContain('7 promo terverifikasi')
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
    const doc = parseSsrHtml(result.html)
    expect(doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://rumaq.id/campaigns/01930000-0000-7000-8000-000000000001'
    )
    expect(metaContent(doc, 'meta[property="og:url"]')).toBe(
      'https://rumaq.id/campaigns/01930000-0000-7000-8000-000000000001'
    )
    expect(metaContent(doc, 'meta[property="og:title"]')).toBe('Promo "Super"')
    expect(metaContent(doc, 'meta[property="og:description"]')).toBe('Katalog <resmi> & hemat')
    expectHeadMetaAndLinks(doc)
    expectLogoPreloadInHeadOnly(doc)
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
        const doc = parseSsrHtml(result.html)
        expect(doc.documentElement.lang).toBe(locale)
        expect(doc.body.textContent).toContain(expectedCopy[page.route][locale])
        expectLogoPreloadInHeadOnly(doc)
      }
    }
  })

  it('renders campaign and product proof routes and 404 for unknown route', async () => {
    const routeCases = [
      {
        url: '/campaigns',
        locale: 'id',
        title: 'Promo — RumaQ',
        description: 'Campaigns directory',
        canonicalPath: '/campaigns',
        status: 200,
        text: null,
      },
      {
        url: '/campaigns/01930000-0000-7000-8000-000000000001',
        locale: 'en',
        title: 'Campaign — RumaQ',
        description: 'Campaign detail',
        canonicalPath: '/campaigns/01930000-0000-7000-8000-000000000001',
        status: 200,
        text: '01930000-0000-7000-8000-000000000001',
      },
      {
        url: '/products/01930000-0000-7000-8000-000000002001',
        locale: 'id',
        title: 'Produk — RumaQ',
        description: 'Product detail',
        canonicalPath: '/products/01930000-0000-7000-8000-000000002001',
        status: 200,
        text: '01930000-0000-7000-8000-000000002001',
      },
      {
        url: '/no-such-route',
        locale: 'id',
        title: 'Not Found',
        description: 'Not found',
        canonicalPath: '/no-such-route',
        status: 404,
        text: 'Halaman tidak ditemukan',
      },
    ] as const

    for (const routeCase of routeCases) {
      const result = await renderPublicPage({
        url: routeCase.url,
        locale: routeCase.locale,
        dehydratedState: null,
        head: {
          title: routeCase.title,
          description: routeCase.description,
          canonicalPath: routeCase.canonicalPath,
        },
        manifest: TEST_MANIFEST,
      })
      expect(result.status).toBe(routeCase.status)
      const doc = parseSsrHtml(result.html)
      expect(doc.documentElement.lang).toBe(routeCase.locale)
      expect(doc.getElementById('root')?.textContent?.length ?? 0).toBeGreaterThan(0)
      if (routeCase.text) {
        expect(doc.body.textContent).toContain(routeCase.text)
      }
      expectLogoPreloadInHeadOnly(doc)
    }
  })
})
