import { describe, expect, it } from 'vite-plus/test'
// Pure module with zero imports, safe to share across the web and server trees.
import { PUBLIC_TITLES } from '../../../server/src/modules/public/web-titles'
import {
  PRERENDER_LOCALES,
  PRERENDER_ROUTES,
  prerenderHead,
  prerenderRelativePath,
} from './prerender'

const EXPECTED_ROUTES = [
  {
    route: 'privacy',
    copy: {
      id: {
        title: 'Kebijakan Privasi — RumaQ',
        description:
          'Kebijakan privasi RumaQ: tanpa pelacak pihak ketiga, data tamu lokal di perangkat.',
      },
      en: {
        title: 'Privacy & Data Transparency — RumaQ',
        description:
          'Plain-language explanation of what stays on your device and what is synced when you log in.',
      },
    },
  },
  {
    route: 'credits',
    copy: {
      id: {
        title: 'Kredit & Atribusi — RumaQ',
        description: 'Atribusi sumber terbuka dan lisensi komponen yang digunakan oleh RumaQ.',
      },
      en: {
        title: 'Credits & Attribution — RumaQ',
        description: 'Official promotional sources and open-source software powering RumaQ.',
      },
    },
  },
  {
    route: 'promos',
    copy: {
      id: {
        title: 'Cari & Filter Promo — RumaQ',
        description: 'Eksplorasi promo supermarket terverifikasi berdasarkan wilayah dan toko.',
      },
      en: {
        title: 'Search & Filter Promos — RumaQ',
        description: 'Explore verified supermarket promos by region and store.',
      },
    },
  },
] as const

describe('prerender routes', () => {
  it('maps every prerendered route and locale to its static HTML file', () => {
    expect(PRERENDER_LOCALES).toEqual(['id', 'en'])
    expect(PRERENDER_ROUTES.map((page) => page.route)).toEqual(['privacy', 'credits', 'promos'])

    expect(prerenderRelativePath('privacy', 'id')).toBe('privacy/index.html')
    expect(prerenderRelativePath('privacy', 'en')).toBe('privacy/en/index.html')
    expect(prerenderRelativePath('credits', 'id')).toBe('credits/index.html')
    expect(prerenderRelativePath('credits', 'en')).toBe('credits/en/index.html')
    expect(prerenderRelativePath('promos', 'id')).toBe('promos/index.html')
    expect(prerenderRelativePath('promos', 'en')).toBe('promos/en/index.html')
  })

  it('provides locale-specific head metadata with the Indonesian copy unchanged', () => {
    expect(PRERENDER_ROUTES.map((page) => ({ route: page.route, copy: page.copy }))).toEqual(
      EXPECTED_ROUTES
    )

    for (const page of PRERENDER_ROUTES) {
      for (const locale of PRERENDER_LOCALES) {
        expect(prerenderHead(page, locale)).toEqual({
          title: page.copy[locale].title,
          description: page.copy[locale].description,
          canonicalPath: `/${page.route}`,
        })
      }
    }
  })

  it('keeps prerendered titles in parity with the canonical server PUBLIC_TITLES (#1134)', () => {
    // The prerendered aliases carry a frozen copy of the head titles; if the
    // canonical copy in `server/src/modules/public/web-titles.ts` changes, this
    // guard forces the prerendered copy to move with it so pre-hydration
    // titles never drift from the SSR and client `pageTitles.*` copy.
    for (const page of PRERENDER_ROUTES) {
      for (const locale of PRERENDER_LOCALES) {
        expect(page.copy[locale].title).toBe(PUBLIC_TITLES[page.route][locale])
      }
    }
  })
})
