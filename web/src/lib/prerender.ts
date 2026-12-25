import type { PublicLocale } from './ssr-state'

export type PrerenderRoute = 'privacy' | 'credits' | 'promos'

export interface PrerenderPage {
  route: PrerenderRoute
  title: string
  description: string
}

export const PRERENDER_LOCALES: readonly PublicLocale[] = ['id', 'en']

export const PRERENDER_ROUTES: readonly PrerenderPage[] = [
  {
    route: 'privacy',
    title: 'Kebijakan Privasi — RumaQ',
    description:
      'Kebijakan privasi RumaQ: tanpa pelacak pihak ketiga, data tamu lokal di perangkat.',
  },
  {
    route: 'credits',
    title: 'Kredit & Atribusi — RumaQ',
    description: 'Atribusi sumber terbuka dan lisensi komponen yang digunakan oleh RumaQ.',
  },
  {
    route: 'promos',
    title: 'Cari & Filter Promo — RumaQ',
    description: 'Eksplorasi promo supermarket terverifikasi berdasarkan wilayah dan toko.',
  },
]

/**
 * Path relative to `dist/client`: Indonesian keeps the existing route path
 * (and Workbox precache path); English lives under `<route>/en/index.html`.
 */
export function prerenderRelativePath(route: PrerenderRoute, locale: PublicLocale): string {
  return locale === 'en' ? `${route}/en/index.html` : `${route}/index.html`
}
