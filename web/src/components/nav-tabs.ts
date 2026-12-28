import { BookOpen, Home, ShoppingBasket, Tag, User, type LucideIcon } from 'lucide-react'

export type NavTabRoute = '/' | '/promos' | '/campaigns' | '/shopping' | '/profile'
export type PersonalTabRoute = '/shopping' | '/watchlist' | '/household/pantry'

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

export interface NavTab {
  to: NavTabRoute
  /** i18n key of the short tab label (fits a 320px cell in both locales). */
  labelKey:
    | 'nav.tabs.home'
    | 'nav.tabs.promos'
    | 'nav.tabs.flyers'
    | 'nav.tabs.shop'
    | 'nav.tabs.profile'
  Icon: LucideIcon
}

/**
 * The five labelled destinations (#997), in bar order. Favorit and Stok are
 * not tabs: they are segments inside Belanja, and `/watchlist` and
 * `/household/pantry` keep resolving to Belanja.
 */
export const NAV_TABS: readonly NavTab[] = [
  { to: '/', labelKey: 'nav.tabs.home', Icon: Home },
  { to: '/promos', labelKey: 'nav.tabs.promos', Icon: Tag },
  { to: '/campaigns', labelKey: 'nav.tabs.flyers', Icon: BookOpen },
  { to: '/shopping', labelKey: 'nav.tabs.shop', Icon: ShoppingBasket },
  { to: '/profile', labelKey: 'nav.tabs.profile', Icon: User },
]

/**
 * Explicit route-to-tab branches (design §2), one per row of the mapping
 * table, so a detail route can never leak onto a neighbouring tab. Anything
 * outside the five families (privacy, credits, admin, unknown) has no tab.
 */
export function resolveActiveTab(pathname: string): NavTabRoute | null {
  if (pathname === '/') {
    return '/'
  }
  if (pathname === '/promos' || pathname.startsWith('/promos/')) {
    return '/promos'
  }
  if (pathname === '/products' || pathname.startsWith('/products/')) {
    return '/promos'
  }
  if (pathname === '/campaigns' || pathname.startsWith('/campaigns/')) {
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
