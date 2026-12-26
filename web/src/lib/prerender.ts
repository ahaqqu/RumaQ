import type { PublicLocale, SsrHead } from './ssr-state'

export type PrerenderRoute = 'privacy' | 'credits' | 'promos'

export interface PrerenderHeadCopy {
  title: string
  description: string
}

export interface PrerenderPage {
  route: PrerenderRoute
  copy: Record<PublicLocale, PrerenderHeadCopy>
}

export const PRERENDER_LOCALES: readonly PublicLocale[] = ['id', 'en']

export const PRERENDER_ROUTES: readonly PrerenderPage[] = [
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
]

export function prerenderHead(page: PrerenderPage, locale: PublicLocale): SsrHead {
  const copy = page.copy[locale]
  return {
    title: copy.title,
    description: copy.description,
    canonicalPath: `/${page.route}`,
  }
}

/**
 * Path relative to `dist/client`: Indonesian keeps the existing route path
 * (and Workbox precache path); English lives under `<route>/en/index.html`.
 */
export function prerenderRelativePath(route: PrerenderRoute, locale: PublicLocale): string {
  return locale === 'en' ? `${route}/en/index.html` : `${route}/index.html`
}
