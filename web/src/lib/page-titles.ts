import { useEffect } from 'react'

const UUID_LIKE_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Normalises a loaded product/campaign name for the document title: collapse
 * whitespace, trim, and reject empty or UUID-like values so no raw ID appears in
 * a page title (#1134). Mirrors `normalizePublicTitleName` on the server.
 */
export function normalizeDetailTitleName(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') {
    return null
  }
  const collapsed = raw.replace(/\s+/g, ' ').trim()
  if (collapsed.length === 0 || UUID_LIKE_PATTERN.test(collapsed)) {
    return null
  }
  return collapsed
}

/**
 * Static page-title i18n keys by normalized pathname. Detail routes
 * (`/products/:id`, `/campaigns/:id`) return `null` because their page
 * components own the data-driven title; every other path resolves to its
 * localized title key or the unknown-route not-found key.
 */
const STATIC_PAGE_TITLE_KEY_BY_PATH: Readonly<Record<string, string>> = {
  '/': 'pageTitles.home',
  '/promos': 'pageTitles.promos',
  '/campaigns': 'pageTitles.campaigns',
  '/pasar': 'pageTitles.pasar',
  '/pasar/info': 'pageTitles.pasarInfo',
  '/watchlist': 'pageTitles.watchlist',
  '/shopping': 'pageTitles.shopping',
  '/profile': 'pageTitles.profile',
  '/privacy': 'pageTitles.privacy',
  '/credits': 'pageTitles.credits',
  '/household': 'pageTitles.household',
  '/household/pantry': 'pageTitles.pantry',
  '/admin': 'pageTitles.admin',
  '/admin/review': 'pageTitles.admin',
}

const DETAIL_ROUTE_PATTERN = /^\/(?:products|campaigns|pasar)\/[^/]+$/

export function resolveStaticPageTitleKey(pathname: string): string | null {
  const normalized = pathname === '/' ? '/' : pathname.replace(/\/+$/, '') || '/'
  if (Object.hasOwn(STATIC_PAGE_TITLE_KEY_BY_PATH, normalized)) {
    return STATIC_PAGE_TITLE_KEY_BY_PATH[normalized]!
  }
  if (DETAIL_ROUTE_PATTERN.test(normalized)) {
    return null
  }
  return 'pageTitles.notFound'
}

/**
 * Keeps `document.title` in sync with the active route/page on the client.
 * Effects only run in the browser, so SSR keeps the server-provided head title.
 */
export function useDocumentTitle(title: string | null): void {
  useEffect(() => {
    if (title === null || typeof document === 'undefined') {
      return
    }
    if (document.title !== title) {
      document.title = title
    }
  }, [title])
}
