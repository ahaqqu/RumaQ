export type PublicTitleLocale = 'id' | 'en'

/**
 * Human localized page titles served in SSR `<head>` and CSR shells (#1134).
 * Mirrored by the web `pageTitles.*` i18n keys on the client so hydration and
 * SPA navigation never fall back to the generic brand-only title or raw UUIDs.
 */
export const PUBLIC_TITLES = {
  home: { id: 'RumaQ — Promo Terverifikasi', en: 'RumaQ — Verified Promos' },
  campaigns: { id: 'Katalog & Kampanye — RumaQ', en: 'Catalog & Campaigns — RumaQ' },
  pasar: { id: 'Harga Pasar Jabodetabek — RumaQ', en: 'Jabodetabek Market Prices — RumaQ' },
  pasarInfo: { id: 'Tentang Data Harga Pasar — RumaQ', en: 'About Market Price Data — RumaQ' },
  promos: { id: 'Cari & Filter Promo — RumaQ', en: 'Search & Filter Promos — RumaQ' },
  privacy: { id: 'Kebijakan Privasi — RumaQ', en: 'Privacy & Data Transparency — RumaQ' },
  credits: { id: 'Kredit & Atribusi — RumaQ', en: 'Credits & Attribution — RumaQ' },
  watchlist: { id: 'Favorit & Pantauan — RumaQ', en: 'Favorites & Watchlist — RumaQ' },
  shopping: { id: 'Daftar Belanja — RumaQ', en: 'Shopping List — RumaQ' },
  profile: { id: 'Profil — RumaQ', en: 'Profile — RumaQ' },
  household: { id: 'Modul Rumah Tangga — RumaQ', en: 'Household Modules — RumaQ' },
  pantry: { id: 'Stok Dapur — RumaQ', en: 'Pantry — RumaQ' },
  admin: { id: 'Tinjauan Publikasi Admin — RumaQ', en: 'Admin Publication Review — RumaQ' },
  notFound: { id: 'Halaman Tidak Ditemukan — RumaQ', en: 'Page Not Found — RumaQ' },
  productNotFound: { id: 'Produk Tidak Ditemukan — RumaQ', en: 'Product Not Found — RumaQ' },
  campaignNotFound: { id: 'Kampanye Tidak Ditemukan — RumaQ', en: 'Campaign Not Found — RumaQ' },
  pasarNotFound: { id: 'Komoditas Tidak Ditemukan — RumaQ', en: 'Commodity Not Found — RumaQ' },
  productFallback: { id: 'Produk — RumaQ', en: 'Product — RumaQ' },
  campaignFallback: { id: 'Kampanye — RumaQ', en: 'Campaign — RumaQ' },
  pasarFallback: { id: 'Patokan Pasar — RumaQ', en: 'Market Benchmark — RumaQ' },
} as const satisfies Record<string, Record<PublicTitleLocale, string>>

export type PublicTitleKey = keyof typeof PUBLIC_TITLES

const BRAND_SUFFIX = ' — RumaQ'
const UUID_LIKE_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Normalises a loaded product/campaign name for the document title: collapse
 * whitespace, trim, and reject values that are empty or look like raw UUIDs so
 * no ID ever leaks into the title (#1134). Mirrored by the client helper.
 */
export function normalizePublicTitleName(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') {
    return null
  }
  const collapsed = raw.replace(/\s+/g, ' ').trim()
  if (collapsed.length === 0 || UUID_LIKE_PATTERN.test(collapsed)) {
    return null
  }
  return collapsed
}

/** Resolves the localized detail title from data, or the fallback copy. */
export function formatPublicDetailTitle(
  name: string | null | undefined,
  fallbackTitle: string
): string {
  const clean = normalizePublicTitleName(name)
  return clean === null ? fallbackTitle : `${clean}${BRAND_SUFFIX}`
}

/**
 * Title for a request served by the static CSR shell (`/index.html`,
 * `/watchlist`, `/shopping`, `/profile`, `/household/*`, `/admin/*`). Returns
 * `null` for paths with no human route title (unknown paths), leaving the
 * shell's built-in title until the client router resolves the route.
 */
export function resolveCsrShellTitle(pathname: string, locale: PublicTitleLocale): string | null {
  const normalized =
    pathname === '/' || pathname === '/index.html' ? '/' : pathname.replace(/\/+$/, '') || '/'

  if (normalized === '/') {
    return PUBLIC_TITLES.home[locale]
  }
  if (normalized === '/promos') {
    return PUBLIC_TITLES.promos[locale]
  }
  if (normalized === '/campaigns') {
    return PUBLIC_TITLES.campaigns[locale]
  }
  if (normalized === '/pasar') {
    return PUBLIC_TITLES.pasar[locale]
  }
  if (normalized === '/pasar/info') {
    return PUBLIC_TITLES.pasarInfo[locale]
  }
  if (normalized === '/privacy') {
    return PUBLIC_TITLES.privacy[locale]
  }
  if (normalized === '/credits') {
    return PUBLIC_TITLES.credits[locale]
  }
  if (normalized === '/watchlist') {
    return PUBLIC_TITLES.watchlist[locale]
  }
  if (normalized === '/shopping') {
    return PUBLIC_TITLES.shopping[locale]
  }
  if (normalized === '/profile') {
    return PUBLIC_TITLES.profile[locale]
  }
  if (normalized === '/household') {
    return PUBLIC_TITLES.household[locale]
  }
  if (normalized === '/household/pantry' || normalized.startsWith('/household/pantry/')) {
    return PUBLIC_TITLES.pantry[locale]
  }
  if (normalized === '/admin' || normalized.startsWith('/admin/')) {
    return PUBLIC_TITLES.admin[locale]
  }
  return null
}
