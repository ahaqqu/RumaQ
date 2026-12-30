import { describe, expect, it } from 'vite-plus/test'
import { dehydrate } from '@tanstack/react-query'
import { renderPublicPage, withEnglishLangParam } from './entry-server'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from './fixtures'
import { PRERENDER_LOCALES, PRERENDER_ROUTES, prerenderHead } from './lib/prerender'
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

function alternateHref(doc: Document, hreflang: string): string | null {
  return (
    doc.head.querySelector(`link[rel="alternate"][hreflang="${hreflang}"]`)?.getAttribute('href') ??
    null
  )
}

function expectHeadMetaAndLinks(doc: Document): void {
  expect(metaContent(doc, 'meta[name="theme-color"]')).toBe('#1A1513')
  expect(metaContent(doc, 'meta[property="og:type"]')).toBe('website')
  expect(metaContent(doc, 'meta[property="og:site_name"]')).toBe('RumaQ')
  expect(doc.head.querySelector('link[rel="icon"]')?.getAttribute('href')).toBe(
    '/logo-rumaq-v3.svg'
  )
  expect(doc.head.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href')).toBe(
    '/apple-touch-icon.png'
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

describe('withEnglishLangParam', () => {
  it('adds lang=en while handling existing queries, trailing ?, and fragments', () => {
    expect(withEnglishLangParam('/promos')).toBe('/promos?lang=en')
    expect(withEnglishLangParam('/promos?sort=price')).toBe('/promos?sort=price&lang=en')
    expect(withEnglishLangParam('/promos?')).toBe('/promos?lang=en')
    expect(withEnglishLangParam('/promos#section')).toBe('/promos?lang=en#section')
    expect(withEnglishLangParam('/promos?sort=price#section')).toBe(
      '/promos?sort=price&lang=en#section'
    )
    expect(withEnglishLangParam('/promos?lang=id&sort=price')).toBe('/promos?lang=en&sort=price')
    expect(withEnglishLangParam('https://rumaq.example/promos?')).toBe(
      'https://rumaq.example/promos?lang=en'
    )
  })
})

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
    expect(alternateHref(doc, 'id')).toBe('/')
    expect(alternateHref(doc, 'en')).toBe('/?lang=en')
    expect(alternateHref(doc, 'x-default')).toBe('/')
    expect(metaContent(doc, 'meta[property="og:title"]')).toBe('RumaQ <Home>')
    expect(metaContent(doc, 'meta[property="og:description"]')).toBe('Promo & katalog')
    expect(metaContent(doc, 'meta[property="og:url"]')).toBe('/')
    expect(doc.title).toBe('RumaQ <Home>')
    expectHeadMetaAndLinks(doc)
    expect(result.html).toContain('RumaQ &lt;Home&gt;')
    expect(result.html).toContain('Promo &amp; katalog')

    expect(doc.querySelector('[data-testid="home-hero-count"]')?.textContent).toMatch(/^\d+ promo$/)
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

  it('renders normal SSR pages directly in the shell (content at DOMContentLoaded, no hidden S:0) (#1116)', async () => {
    const qc = createWebQueryClient()
    const oneFixture = getCatalogFixture('one')
    const home = Object.values(oneFixture.homeByRegion)[0]
    qc.setQueryData(publicHomeQueryKey(), home)

    const result = await renderPublicPage({
      url: '/',
      locale: 'id',
      dehydratedState: dehydrate(qc),
      head: { title: 'RumaQ', description: 'Promo', canonicalPath: '/' },
      manifest: TEST_MANIFEST,
    })

    expect(result.html).not.toContain('B:0')
    expect(result.html).not.toContain('S:0')
    expect(result.html).not.toContain('$RC(')
    expect(result.html).not.toContain('nonce=')
    const doc = parseSsrHtml(result.html)
    const root = doc.getElementById('root')
    expect(root?.querySelector('main h1')?.textContent?.trim().length ?? 0).toBeGreaterThan(0)
    expect(root?.querySelector('div[hidden][id^="S:"]')).toBeNull()
    expect(root?.querySelector('template[id^="B:"]')).toBeNull()
  })

  it('stamps the per-response CSP nonce on every inline Fizz script when a page exceeds the shell chunk, and keeps nonce-less prerender output deterministic (#1116)', async () => {
    const oneFixture = getCatalogFixture('one')
    const fixtureHome = oneFixture.homeByRegion[FIXTURE_REGION_JKT_ID]
    const hugeOffer = {
      ...fixtureHome.endingSoon[0],
      product: {
        ...fixtureHome.endingSoon[0].product,
        name: 'S'.repeat(1_100_000),
      },
    }
    const hugeHome = {
      ...fixtureHome,
      endingSoon: [hugeOffer],
      newlyApproved: [],
    }
    const qc = createWebQueryClient()
    qc.setQueryData(publicHomeQueryKey(), hugeHome)
    const streamingInput = {
      url: '/',
      locale: 'id' as const,
      dehydratedState: dehydrate(qc),
      head: { title: 'RumaQ', description: 'Promo', canonicalPath: '/' },
      manifest: TEST_MANIFEST,
    }

    const withNonce = await renderPublicPage({ ...streamingInput, cspNonce: 'nonce-test_123-XYZ' })
    expect(withNonce.html).toContain('$RC("B:0","S:0")')
    expect(withNonce.html).toContain('nonce="nonce-test_123-XYZ"')
    const doc = parseSsrHtml(withNonce.html)
    const inlineScripts = [...doc.querySelectorAll('script')].filter((script) => {
      const attrs = script.getAttributeNames()
      return !attrs.includes('src') && script.getAttribute('type') !== 'application/json'
    })
    expect(inlineScripts.length).toBeGreaterThanOrEqual(2)
    for (const script of inlineScripts) {
      expect(script.getAttribute('nonce') ?? script.nonce).toBe('nonce-test_123-XYZ')
    }
    // The server-authored state and module entry scripts are not executable
    // inline scripts and do not need the nonce.
    expect(doc.getElementById('__RUMAQ_SSR_STATE__')?.getAttribute('type')).toBe('application/json')
    expect(doc.querySelector('script[type="module"]')?.getAttribute('src')).toBe(
      '/assets/index-abc123.js'
    )

    const plainQc = createWebQueryClient()
    plainQc.setQueryData(publicHomeQueryKey(), fixtureHome)
    const plainInput = {
      url: '/',
      locale: 'id' as const,
      dehydratedState: dehydrate(plainQc),
      head: { title: 'RumaQ', description: 'Promo', canonicalPath: '/' },
      manifest: TEST_MANIFEST,
    }
    const withoutNonceA = await renderPublicPage(plainInput)
    const withoutNonceB = await renderPublicPage(plainInput)
    expect(withoutNonceA.html).toBe(withoutNonceB.html)
    expect(withoutNonceA.html).not.toContain('nonce=')
  })

  it('keeps the React image preload in <head> and out of #root for / in both locales (#1034)', async () => {
    for (const locale of PRERENDER_LOCALES) {
      const head =
        locale === 'en'
          ? {
              title: 'RumaQ — Verified Promos',
              description: 'List of verified supermarket promos from official publications.',
              canonicalPath: '/',
            }
          : {
              title: 'RumaQ — Promo Terverifikasi',
              description: 'Daftar promo supermarket terverifikasi dari publikasi resmi.',
              canonicalPath: '/',
            }
      const result = await renderPublicPage({
        url: locale === 'en' ? '/?lang=en' : '/',
        locale,
        dehydratedState: null,
        head,
        manifest: TEST_MANIFEST,
      })

      expect(result.status).toBe(200)
      const doc = parseSsrHtml(result.html)
      expect(doc.documentElement.lang).toBe(locale)
      expect(doc.title).toBe(head.title)
      expect(metaContent(doc, 'meta[name="description"]')).toBe(head.description)
      expect(doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
        locale === 'en' ? '/?lang=en' : '/'
      )
      expect(metaContent(doc, 'meta[property="og:url"]')).toBe(locale === 'en' ? '/?lang=en' : '/')
      expect(alternateHref(doc, 'id')).toBe('/')
      expect(alternateHref(doc, 'en')).toBe('/?lang=en')
      expect(alternateHref(doc, 'x-default')).toBe('/')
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
    expect(heroCount(invalidDoc)).toMatch(/^7 promo$/)
    expect(heroCount(invalidDoc)).not.toMatch(/^9 promo$/)

    const validDoc = await renderWithUrl(`/?regionId=${FIXTURE_REGION_JKT_ID}`)
    expect(heroCount(validDoc)).toMatch(/^9 promo$/)
    expect(heroCount(validDoc)).not.toMatch(/^7 promo$/)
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
    expect(alternateHref(doc, 'id')).toBe(
      'https://rumaq.id/campaigns/01930000-0000-7000-8000-000000000001'
    )
    expect(alternateHref(doc, 'en')).toBe(
      'https://rumaq.id/campaigns/01930000-0000-7000-8000-000000000001?lang=en'
    )
    expect(alternateHref(doc, 'x-default')).toBe(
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

  it('renders a locale-correct absolute canonical, hreflang alternates and og:url for English pages', async () => {
    const canonicalPath = '/campaigns/01930000-0000-7000-8000-000000000001'
    const result = await renderPublicPage({
      url: `${canonicalPath}?lang=en`,
      locale: 'en',
      dehydratedState: null,
      head: {
        title: 'Campaign 01930000-0000-7000-8000-000000000001 — RumaQ',
        description: 'Verified promo campaign details.',
        canonicalPath,
      },
      manifest: TEST_MANIFEST,
      publicOrigin: 'https://rumaq.id/',
    })

    expect(result.status).toBe(200)
    const doc = parseSsrHtml(result.html)
    const baseHref = `https://rumaq.id${canonicalPath}`
    const englishHref = `${baseHref}?lang=en`
    expect(doc.documentElement.lang).toBe('en')
    expect(doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(englishHref)
    expect(alternateHref(doc, 'id')).toBe(baseHref)
    expect(alternateHref(doc, 'en')).toBe(englishHref)
    expect(alternateHref(doc, 'x-default')).toBe(baseHref)
    expect(metaContent(doc, 'meta[property="og:url"]')).toBe(englishHref)
    expect(doc.title).toBe('Campaign 01930000-0000-7000-8000-000000000001 — RumaQ')
    expect(metaContent(doc, 'meta[name="description"]')).toBe('Verified promo campaign details.')
    expectHeadMetaAndLinks(doc)
    expectLogoPreloadInHeadOnly(doc)
  })

  it('renders every prerendered route in both locales with localized head metadata', async () => {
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
          head: prerenderHead(page, locale),
          manifest: TEST_MANIFEST,
        })
        expect(result.status).toBe(200)
        const doc = parseSsrHtml(result.html)
        const expectedTitle = page.copy[locale].title
        const expectedDescription = page.copy[locale].description
        const expectedCanonical = locale === 'en' ? `${canonicalPath}?lang=en` : canonicalPath
        expect(doc.documentElement.lang).toBe(locale)
        expect(doc.title).toBe(expectedTitle)
        expect(metaContent(doc, 'meta[name="description"]')).toBe(expectedDescription)
        expect(doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
          expectedCanonical
        )
        expect(alternateHref(doc, 'id')).toBe(canonicalPath)
        expect(alternateHref(doc, 'en')).toBe(`${canonicalPath}?lang=en`)
        expect(alternateHref(doc, 'x-default')).toBe(canonicalPath)
        expect(metaContent(doc, 'meta[property="og:title"]')).toBe(expectedTitle)
        expect(metaContent(doc, 'meta[property="og:description"]')).toBe(expectedDescription)
        expect(metaContent(doc, 'meta[property="og:url"]')).toBe(expectedCanonical)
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
        title: 'Katalog & Kampanye — RumaQ',
        description: 'Daftar kampanye dan brosur supermarket yang sedang berlaku.',
        canonicalPath: '/campaigns',
        status: 200,
        text: null,
      },
      {
        url: '/campaigns?lang=en',
        locale: 'en',
        title: 'Catalog & Campaigns — RumaQ',
        description: 'List of current supermarket campaigns and brochures.',
        canonicalPath: '/campaigns',
        status: 200,
        text: null,
      },
      {
        url: '/campaigns/01930000-0000-7000-8000-000000000001',
        locale: 'id',
        title: 'Kampanye 01930000-0000-7000-8000-000000000001 — RumaQ',
        description: 'Detail kampanye promo terverifikasi.',
        canonicalPath: '/campaigns/01930000-0000-7000-8000-000000000001',
        status: 200,
        text: '01930000-0000-7000-8000-000000000001',
      },
      {
        url: '/campaigns/01930000-0000-7000-8000-000000000001?lang=en',
        locale: 'en',
        title: 'Campaign 01930000-0000-7000-8000-000000000001 — RumaQ',
        description: 'Verified promo campaign details.',
        canonicalPath: '/campaigns/01930000-0000-7000-8000-000000000001',
        status: 200,
        text: '01930000-0000-7000-8000-000000000001',
      },
      {
        url: '/products/01930000-0000-7000-8000-000000002001',
        locale: 'id',
        title: 'Produk 01930000-0000-7000-8000-000000002001 — RumaQ',
        description: 'Detail barang dan Promo terverifikasi.',
        canonicalPath: '/products/01930000-0000-7000-8000-000000002001',
        status: 200,
        text: '01930000-0000-7000-8000-000000002001',
      },
      {
        url: '/products/01930000-0000-7000-8000-000000002001?lang=en',
        locale: 'en',
        title: 'Product 01930000-0000-7000-8000-000000002001 — RumaQ',
        description: 'Verified promo details for this product.',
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
      const expectedCanonical =
        routeCase.locale === 'en' ? `${routeCase.canonicalPath}?lang=en` : routeCase.canonicalPath
      expect(doc.documentElement.lang).toBe(routeCase.locale)
      expect(doc.title).toBe(routeCase.title)
      expect(metaContent(doc, 'meta[name="description"]')).toBe(routeCase.description)
      expect(doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
        expectedCanonical
      )
      expect(alternateHref(doc, 'id')).toBe(routeCase.canonicalPath)
      expect(alternateHref(doc, 'en')).toBe(`${routeCase.canonicalPath}?lang=en`)
      expect(alternateHref(doc, 'x-default')).toBe(routeCase.canonicalPath)
      expect(metaContent(doc, 'meta[property="og:url"]')).toBe(expectedCanonical)
      expect(doc.getElementById('root')?.textContent?.length ?? 0).toBeGreaterThan(0)
      if (routeCase.text) {
        expect(doc.body.textContent).toContain(routeCase.text)
      }
      expectLogoPreloadInHeadOnly(doc)
    }
  })
})

describe('unknown-route SSR 404 (#1122)', () => {
  const copy = {
    id: {
      title: 'Halaman Tidak Ditemukan — RumaQ',
      description: 'Halaman tidak ditemukan.',
      heading: 'Halaman tidak ditemukan',
      body: 'Tautan yang kamu buka tidak tersedia atau sudah tidak dipublikasikan.',
      backHome: 'Kembali ke Beranda',
      tabs: ['Beranda', 'Promo', 'Katalog', 'Belanja', 'Profil'],
    },
    en: {
      title: 'Page Not Found — RumaQ',
      description: 'Page not found.',
      heading: 'Page not found',
      body: 'The link you opened is unavailable or has not been published.',
      backHome: 'Back to Home',
      tabs: ['Home', 'Promos', 'Catalog', 'Shop', 'Profile'],
    },
  } as const

  const routes = [
    { path: '/zzzz', activeTabIndex: null },
    { path: '/foo/bar', activeTabIndex: null },
    { path: '/promos/foo', activeTabIndex: 1 },
    { path: '/products/foo/bar', activeTabIndex: 1 },
    { path: '/watchlist/extra', activeTabIndex: 3 },
    { path: '/login', activeTabIndex: null },
  ] as const

  for (const locale of ['id', 'en'] as const) {
    for (const route of routes) {
      it(`renders ${route.path} (${locale}) as a localized app 404 with navigation`, async () => {
        const url = locale === 'en' ? `${route.path}?lang=en` : route.path
        const result = await renderPublicPage({
          url,
          locale,
          dehydratedState: null,
          head: {
            title: copy[locale].title,
            description: copy[locale].description,
            canonicalPath: route.path,
          },
          manifest: TEST_MANIFEST,
        })

        expect(result.status).toBe(404)
        const doc = parseSsrHtml(result.html)
        expect(doc.documentElement.lang).toBe(locale)
        expect(doc.title).toBe(copy[locale].title)
        expect(metaContent(doc, 'meta[name="description"]')).toBe(copy[locale].description)
        const expectedCanonical = locale === 'en' ? `${route.path}?lang=en` : route.path
        expect(doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
          expectedCanonical
        )
        expect(alternateHref(doc, 'id')).toBe(route.path)
        expect(alternateHref(doc, 'en')).toBe(`${route.path}?lang=en`)
        expect(alternateHref(doc, 'x-default')).toBe(route.path)
        expect(metaContent(doc, 'meta[property="og:url"]')).toBe(expectedCanonical)
        expectHeadMetaAndLinks(doc)

        const main = doc.querySelector('main#main-content')
        expect(main).not.toBeNull()
        expect(main?.querySelector('h1')?.textContent?.trim()).toBe(copy[locale].heading)
        expect(doc.querySelectorAll('h1')).toHaveLength(1)
        expect(main?.textContent).toContain(copy[locale].body)
        expect(main?.querySelector('a[href="/"]')?.textContent?.trim()).toBe(copy[locale].backHome)

        const nav = doc.querySelector('nav')
        expect(nav).not.toBeNull()
        const tabs = [...(nav?.querySelectorAll('a') ?? [])]
        expect(tabs.map((tab) => tab.getAttribute('aria-label'))).toEqual([...copy[locale].tabs])
        const activeTabs = tabs.filter((tab) => tab.getAttribute('aria-current') === 'page')
        if (route.activeTabIndex === null) {
          expect(activeTabs).toHaveLength(0)
        } else {
          expect(activeTabs).toHaveLength(1)
          expect(activeTabs[0]?.getAttribute('aria-label')).toBe(
            copy[locale].tabs[route.activeTabIndex]
          )
        }

        expect(doc.getElementById('root')?.textContent?.trim().length ?? 0).toBeGreaterThan(0)
        expect(result.html).not.toContain('id="S:0"')
        expect(result.html).not.toContain('<template id="B:0">')
        expect(result.html).not.toContain('$RC(')
        expect(doc.querySelector('#root div[hidden][id^="S:"]')).toBeNull()
        expect(doc.querySelector('#root template[id^="B:"]')).toBeNull()
        expectLogoPreloadInHeadOnly(doc)
      })
    }
  }
})

describe('detail-route not-found SSR (#1124)', () => {
  const copy = {
    id: {
      product: {
        title: 'Produk Tidak Ditemukan — RumaQ',
        description: 'Produk tidak ditemukan.',
        heading: 'Produk tidak ditemukan',
        body: 'Produk ini tidak tersedia atau belum memiliki publikasi terverifikasi.',
      },
      campaign: {
        title: 'Kampanye Tidak Ditemukan — RumaQ',
        description: 'Kampanye tidak ditemukan.',
        heading: 'Kampanye tidak ditemukan',
        body: 'Kampanye ini tidak tersedia atau belum pernah dipublikasikan.',
      },
    },
    en: {
      product: {
        title: 'Product Not Found — RumaQ',
        description: 'Product not found.',
        heading: 'Product not found',
        body: 'This product is unavailable or has no verified publication.',
      },
      campaign: {
        title: 'Campaign Not Found — RumaQ',
        description: 'Campaign not found.',
        heading: 'Campaign not found',
        body: 'This campaign is unavailable or has never been published.',
      },
    },
  } as const

  function notFoundDetailState(kind: 'product' | 'campaign', id: string) {
    const meta = getCatalogFixture('one').meta
    const detailKey =
      kind === 'product'
        ? ['public', 'product', id, { asOf: null, regionId: null }]
        : ['public', 'campaign', id, { asOf: null, regionId: null }]
    return {
      mutations: [],
      queries: [
        {
          queryKey: ['public', 'meta', { asOf: null }],
          queryHash: JSON.stringify(['public', 'meta', { asOf: null }]),
          state: {
            data: meta,
            dataUpdateCount: 1,
            dataUpdatedAt: 0,
            error: null,
            errorUpdateCount: 0,
            errorUpdatedAt: 0,
            fetchFailureCount: 0,
            fetchFailureReason: null,
            fetchMeta: null,
            isInvalidated: false,
            status: 'success',
            fetchStatus: 'idle',
          },
        },
        {
          queryKey: detailKey,
          queryHash: JSON.stringify(detailKey),
          state: {
            data: undefined,
            dataUpdateCount: 0,
            dataUpdatedAt: 0,
            error: {
              name: 'ApiError',
              message: 'not_found',
              status: 404,
              code: 'not_found',
              retryAfterSeconds: null,
              isNetworkOffline: false,
            },
            errorUpdateCount: 1,
            errorUpdatedAt: 0,
            fetchFailureCount: 1,
            fetchFailureReason: null,
            fetchMeta: null,
            isInvalidated: false,
            status: 'error',
            fetchStatus: 'idle',
          },
        },
      ],
    }
  }

  it('renders the localized product not-found page for a malformed ID at the requested URL', async () => {
    const result = await renderPublicPage({
      url: '/products/not-a-uuid',
      locale: 'id',
      dehydratedState: null,
      status: 404,
      head: {
        title: copy.id.product.title,
        description: copy.id.product.description,
        canonicalPath: '/products',
      },
      manifest: TEST_MANIFEST,
    })

    expect(result.status).toBe(404)
    const doc = parseSsrHtml(result.html)
    expect(doc.title).toBe(copy.id.product.title)
    const main = doc.querySelector('main#main-content')
    expect(main?.querySelector('h1')?.textContent?.trim()).toBe(copy.id.product.heading)
    expect(doc.querySelectorAll('h1')).toHaveLength(1)
    expect(main?.textContent).toContain(copy.id.product.body)
    expect(main?.textContent).not.toContain('not-a-uuid')
    expect(main?.textContent).not.toContain('Server sedang mengalami gangguan')
  })

  it('renders the localized campaign not-found page for a malformed ID in English', async () => {
    const result = await renderPublicPage({
      url: '/campaigns/11111111-1111-1111-1111-111111111111?lang=en',
      locale: 'en',
      dehydratedState: null,
      status: 404,
      head: {
        title: copy.en.campaign.title,
        description: copy.en.campaign.description,
        canonicalPath: '/campaigns',
      },
      manifest: TEST_MANIFEST,
    })

    expect(result.status).toBe(404)
    const doc = parseSsrHtml(result.html)
    expect(doc.documentElement.lang).toBe('en')
    expect(doc.title).toBe(copy.en.campaign.title)
    const main = doc.querySelector('main#main-content')
    expect(main?.querySelector('h1')?.textContent?.trim()).toBe(copy.en.campaign.heading)
    expect(main?.textContent).toContain(copy.en.campaign.body)
    expect(main?.textContent).not.toContain('Server sedang mengalami gangguan')
  })

  it('renders the not-found page for hydrated valid-but-missing product and campaign IDs', async () => {
    const missingId = '01a2ffff-ffff-7fff-bfff-ffffffffffff'

    const productResult = await renderPublicPage({
      url: `/products/${missingId}`,
      locale: 'id',
      dehydratedState: notFoundDetailState('product', missingId),
      status: 404,
      head: {
        title: copy.id.product.title,
        description: copy.id.product.description,
        canonicalPath: `/products/${missingId}`,
      },
      manifest: TEST_MANIFEST,
    })
    expect(productResult.status).toBe(404)
    const productDoc = parseSsrHtml(productResult.html)
    expect(productDoc.title).toBe(copy.id.product.title)
    const productMain = productDoc.querySelector('main#main-content')
    expect(productMain?.querySelector('h1')?.textContent?.trim()).toBe(copy.id.product.heading)
    expect(productMain?.textContent).toContain(copy.id.product.body)
    expect(productMain?.textContent).not.toContain(missingId)
    expect(productDoc.querySelectorAll('h1')).toHaveLength(1)
    const productState = productDoc.getElementById('__RUMAQ_SSR_STATE__')?.textContent ?? ''
    expect(productState).toContain('"status":"error"')
    expect(productState).toContain('"code":"not_found"')

    const campaignResult = await renderPublicPage({
      url: `/campaigns/${missingId}`,
      locale: 'id',
      dehydratedState: notFoundDetailState('campaign', missingId),
      status: 404,
      head: {
        title: copy.id.campaign.title,
        description: copy.id.campaign.description,
        canonicalPath: `/campaigns/${missingId}`,
      },
      manifest: TEST_MANIFEST,
    })
    expect(campaignResult.status).toBe(404)
    const campaignDoc = parseSsrHtml(campaignResult.html)
    expect(campaignDoc.title).toBe(copy.id.campaign.title)
    const campaignMain = campaignDoc.querySelector('main#main-content')
    expect(campaignMain?.querySelector('h1')?.textContent?.trim()).toBe(copy.id.campaign.heading)
    expect(campaignMain?.textContent).toContain(copy.id.campaign.body)
    expect(campaignMain?.textContent).not.toContain(missingId)
    expect(campaignDoc.querySelectorAll('h1')).toHaveLength(1)
  })
})
