import { BookOpen, Home, ShoppingBag, Tag, User, type LucideIcon } from 'lucide-react'

export type NavTabRoute = '/' | '/promos' | '/campaigns' | '/shopping' | '/profile'
export type PersonalTabRoute = '/shopping' | '/watchlist' | '/household/pantry'
export type CatalogTabRoute = '/campaigns' | '/pasar'

/** Maps a personal-tab pathname to its Belanja segment, or null outside Belanja. */
export function resolvePersonalTabRoute(pathname: string): PersonalTabRoute | null {
  if (pathname === '/shopping' || pathname.startsWith('/shopping/')) {
    return '/shopping'
  }
  if (pathname === '/watchlist' || pathname.startsWith('/watchlist/')) {
    return '/watchlist'
  }
  if (pathname === '/household/pantry' || pathname.startsWith('/household/pantry/')) {
    return '/household/pantry'
  }
  return null
}

/** Maps a catalog-tab pathname to its catalog segment (`Brosur` | `Pasar`), or null outside it. */
export function resolveCatalogTabRoute(pathname: string): CatalogTabRoute | null {
  if (pathname === '/campaigns' || pathname.startsWith('/campaigns/')) {
    return '/campaigns'
  }
  if (pathname === '/pasar' || pathname.startsWith('/pasar/')) {
    return '/pasar'
  }
  return null
}

export interface NavTab {
  to: NavTabRoute
  /** i18n key of the short tab label (fits a 320px cell in both locales). */
  labelKey:
    | 'nav.tabs.home'
    | 'nav.tabs.promos'
    | 'nav.campaigns'
    | 'nav.tabs.shop'
    | 'nav.tabs.profile'
  Icon: LucideIcon
}

/**
 * The five labelled destinations (#997, updated #1276), in bar order.
 * Favorit/Stok live inside Belanja; the Brosur tab hosts the Brosur/Pasar
 * segments. The `/campaigns` tab reads the Brochure-first `nav.campaigns`
 * ("Brosur"/"Brochures"), the same key every /campaigns nav surface uses
 * (#1340) — one label per locale, no catalog/flyer synonyms.
 */
export const NAV_TABS: readonly NavTab[] = [
  { to: '/', labelKey: 'nav.tabs.home', Icon: Home },
  { to: '/promos', labelKey: 'nav.tabs.promos', Icon: Tag },
  { to: '/campaigns', labelKey: 'nav.campaigns', Icon: BookOpen },
  { to: '/shopping', labelKey: 'nav.tabs.shop', Icon: ShoppingBag },
  { to: '/profile', labelKey: 'nav.tabs.profile', Icon: User },
]

/** True for the product-detail route family (`/products/:productId`). */
export function isProductDetailPath(pathname: string): boolean {
  return pathname === '/products' || pathname.startsWith('/products/')
}

/**
 * Explicit route-to-tab branches (design §2), one per row of the mapping
 * table, so a detail route can never leak onto a neighbouring tab. Anything
 * outside the five families (privacy, credits, admin, unknown) has no tab.
 */
function resolvePathTab(pathname: string): NavTabRoute | null {
  if (pathname === '/') {
    return '/'
  }
  if (pathname === '/promos' || pathname.startsWith('/promos/')) {
    return '/promos'
  }
  if (pathname === '/campaigns' || pathname.startsWith('/campaigns/')) {
    return '/campaigns'
  }
  if (pathname === '/pasar' || pathname.startsWith('/pasar/')) {
    return '/campaigns'
  }
  if (pathname === '/shopping' || pathname.startsWith('/shopping/')) {
    return '/shopping'
  }
  if (pathname === '/watchlist' || pathname.startsWith('/watchlist/')) {
    return '/shopping'
  }
  // Stok is the third Belanja segment (owner refinement 2026-12-27).
  if (pathname === '/household/pantry' || pathname.startsWith('/household/pantry/')) {
    return '/shopping'
  }
  if (pathname === '/profile' || pathname.startsWith('/profile/')) {
    return '/profile'
  }
  // Owner decision 2026-12-25 (#1032 A3): the Profil-module index highlights Profil.
  if (pathname === '/household' || pathname.startsWith('/household/')) {
    return '/profile'
  }
  return null
}

/**
 * Maps the current pathname to its bottom tab. Product detail belongs to the
 * tab of the page it was opened from: `originPathname` is the pathname of the
 * in-app page that pushed this history entry (see `getNavOrigin` in
 * `web/src/lib/nav-origin.ts`). A known origin outside the five tab families
 * selects no tab; only a direct load/reload with no known origin keeps the
 * Promo fallback.
 */
export function resolveActiveTab(
  pathname: string,
  originPathname?: string | null
): NavTabRoute | null {
  if (isProductDetailPath(pathname)) {
    return originPathname == null ? '/promos' : resolvePathTab(originPathname)
  }
  return resolvePathTab(pathname)
}
