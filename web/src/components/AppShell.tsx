import { useEffect, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { preload } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { useRouterState } from '@tanstack/react-router'
import { SearchPreservingLink as Link } from './SearchPreservingLink'
import { ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  accountListsQueryOptions,
  accountMeQueryOptions,
  accountSettingsQueryOptions,
  isSavedAccountSettings,
} from '../lib/account-queries'
import { cn } from '../lib/cn'
import { rememberCatalogTabRoute, useLastCatalogTabRoute } from '../lib/last-catalog-tab'
import { rememberPersonalTabRoute, useLastPersonalTabRoute } from '../lib/last-personal-tab'
import { rememberPromoSearch, useLastPromoSearch } from '../lib/last-promo-search'
import { useNavOrigin } from '../lib/nav-origin'
import { hasPromoSearch, type PromosSearchState } from '../lib/promo-search'
import { asOptionalUuid } from '../lib/search-params'
import { hasSignedInHint, subscribeSignedInHint } from '../lib/session-hint'
import { useAppShell } from './AppShellContext'
import { BrandLogo } from './BrandLogo'
import { GlobalSearchBar } from './GlobalSearchBar'
import { NAV_TABS, resolveActiveTab } from './nav-tabs'

export interface AppShellProps {
  children: ReactNode
}

/**
 * A1 “Roast & Ember” route scope (#1161, #1162, #1163, #1164): every public
 * route renders on the espresso outer stage + canvas — Home, Promos,
 * Brochures/campaign detail, product detail, the personal tabs, auth entry
 * surfaces, public utilities and the 404. `/admin*` always stays light.
 */
export function isA1DarkRoute(pathname: string): boolean {
  return !(pathname === '/admin' || pathname.startsWith('/admin/'))
}

/**
 * True only once the session hint is present and `/account/me` resolved a user.
 * Requiring the hint keeps cached `/account/me` data from outliving sign-out
 * when the hint clears before the query cache is evicted.
 */
function useIsSignedInAccount(): boolean {
  const signedInHint = useSyncExternalStore(subscribeSignedInHint, hasSignedInHint, () => false)
  const meQuery = useQuery({
    ...accountMeQueryOptions(),
    enabled: signedInHint,
  })
  return signedInHint && (meQuery.data ?? null) !== null
}

/**
 * Keeps the shell's unchecked shopping badge synchronized with the signed-in user's
 * default account list across routes without firing /account/* requests for guests.
 */
function ShoppingBadgeSync() {
  const { regionId, setUncheckedShoppingCount } = useAppShell()
  const isSignedIn = useIsSignedInAccount()

  const listsQuery = useQuery({
    ...accountListsQueryOptions(regionId),
    enabled: isSignedIn,
  })

  const defaultList =
    listsQuery.data?.lists.find((list) => list.isDefault) ?? listsQuery.data?.lists[0]
  const syncedUncheckedCount =
    isSignedIn && defaultList ? defaultList.items.filter((item) => !item.checked).length : null

  useEffect(() => {
    setUncheckedShoppingCount(syncedUncheckedCount)
  }, [setUncheckedShoppingCount, syncedUncheckedCount])

  useEffect(() => {
    return () => {
      setUncheckedShoppingCount(null)
    }
  }, [setUncheckedShoppingCount])

  return null
}

/**
 * Applies the signed-in account's saved locale/region after hydration or query
 * load, without writing the guest localStorage store. Guests keep their own
 * local preferences; signed-in saves still update the shell immediately
 * through Profile's `setLocale` / `setRegionId` calls.
 */
function AccountPreferenceSync() {
  const { syncAccountPreferences } = useAppShell()
  const isSignedIn = useIsSignedInAccount()

  const settingsQuery = useQuery({
    ...accountSettingsQueryOptions(),
    enabled: isSignedIn,
  })

  const settings = settingsQuery.data
  useEffect(() => {
    if (!isSignedIn) {
      syncAccountPreferences(null)
      return
    }
    if (!settings) {
      return
    }
    // GET /account/settings returns { locale: 'id', retailerRegionId: null,
    // version: 0, updatedAt: null } when the account has no saved row yet.
    // That placeholder must not overwrite guest preferences: only sync a row
    // that was actually saved.
    if (!isSavedAccountSettings(settings)) {
      syncAccountPreferences(null)
      return
    }
    const locale = settings.locale === 'en' || settings.locale === 'id' ? settings.locale : null
    if (locale === null) {
      return
    }
    syncAccountPreferences({
      locale,
      regionId: asOptionalUuid(settings.retailerRegionId) ?? null,
    })
  }, [isSignedIn, settings, syncAccountPreferences])

  return null
}

/**
 * Prototype-aligned application shell (v3 "editorial hangat"):
 * - One centred app column at every breakpoint, mobile-first 520px max width.
 * - Brand lockup, dark espresso search bar, and a 5-destination bottom nav.
 * - No location picker and no language switch; both keep their engine support
 *   (region queries and i18next) for a later feature pass.
 */
export function AppShell({ children }: AppShellProps) {
  // React 19 would otherwise inject an image preload inline right before the
  // eager BrandLogo <img>. Registering it here lets React hoist the link into
  // <head> on the server and dedupe it against the same head link on the
  // client, so the hydrated tree matches (#1034).
  preload('/logo-rumaq-v3.svg', { as: 'image' })
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const originPathname = useNavOrigin()
  const promoRouteSearch = useRouterState({
    select: (s) =>
      s.location.pathname === '/promos' ? (s.location.search as Record<string, unknown>) : null,
  })
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/')
  // Chrome budget: the brand lockup and search field belong to the home tab.
  // Every other tab starts at content, and the five labelled tabs (with Profil
  // among them) cover the rest.
  const isHomeTab = pathname === '/'
  const isA1Route = isA1DarkRoute(pathname)
  const activeTab = resolveActiveTab(pathname, originPathname)
  const lastPersonalTabRoute = useLastPersonalTabRoute()
  const lastCatalogTabRoute = useLastCatalogTabRoute()
  const lastPromoSearch = useLastPromoSearch()
  const { uncheckedShoppingCount, shellSlots } = useAppShell()

  useEffect(() => {
    rememberPersonalTabRoute(pathname)
  }, [pathname])

  useEffect(() => {
    rememberCatalogTabRoute(pathname)
  }, [pathname])

  useEffect(() => {
    if (promoRouteSearch) {
      rememberPromoSearch(promoRouteSearch)
    }
  }, [promoRouteSearch])

  const restoredPromoSearch: PromosSearchState | undefined = hasPromoSearch(lastPromoSearch)
    ? lastPromoSearch
    : undefined
  const navDestinations = NAV_TABS.map(({ to, labelKey, Icon }) => ({
    key: to,
    // Returning to Belanja resumes the last segment (Favorit/Stok);
    // returning to Katalog resumes Brosur/Pasar; Promo resumes its last search.
    to: to === '/shopping' ? lastPersonalTabRoute : to === '/campaigns' ? lastCatalogTabRoute : to,
    search: to === '/promos' ? restoredPromoSearch : undefined,
    label: t(labelKey),
    Icon,
  }))

  return (
    <div
      className={cn(
        'min-h-dvh',
        // A1 “Roast & Ember” (#1161, #1162, #1163, #1164): every public route
        // owns the espresso outer stage + canvas. `/admin*` keeps the warm
        // porcelain root so its dark ink stays readable.
        isA1Route ? 'a1-page-outer text-a1-cream' : 'bg-bg text-ink'
      )}
      // 65px = the 64px labelled tab cell + its 1px top border (#997). Surfaces that
      // dock above the bar (product-detail sticky add bar, #1003) read this variable.
      style={{ '--tabbar-h': '65px' } as CSSProperties}
    >
      <a href="#main-content" className="skip-link">
        {t('nav.skipToContent')}
      </a>

      <div
        className={cn(
          'mx-auto flex min-h-dvh w-full flex-col',
          isAdminRoute ? 'max-w-[1440px]' : 'max-w-[520px]',
          isA1Route && 'a1-canvas'
        )}
      >
        {isAdminRoute ? (
          <header className="border-b border-line bg-surface/85 px-4 py-3 sm:px-6 lg:px-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <BrandLogo size={32} />
                <span className="truncate font-display text-base font-bold leading-tight text-ink">
                  {t('admin.title')}
                </span>
              </div>

              <Link
                to="/"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line-control bg-surface px-3.5 text-xs font-bold text-ink transition-colors hover:bg-surface-2"
              >
                <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('common.backHome')}</span>
              </Link>
            </div>
          </header>
        ) : isHomeTab ? (
          // A1 lockup (#1161): bare transparent BrandLogo on the espresso
          // canvas (no tile or ring, so the mark blends with the page) next
          // to a cream Fraunces wordmark, with no trailing icon — owner review
          // 2026-12-27, replacing the mockup's porcelain tile and sparkle.
          // No divider under the top bar (owner review). Brand lockup only
          // (#997): Profil and Favorit stay in the bottom bar.
          <header className="a1-topbar px-4 pb-1.5 pt-3.5">
            <Link
              to="/"
              className="inline-flex min-h-[44px] min-w-[44px] items-center gap-2.5 rounded-[14px] px-0.5 pr-1"
            >
              <BrandLogo size={40} />
              <span className="min-w-0">
                <span className="block truncate font-display text-[24px] font-bold leading-none tracking-[-0.5px] text-a1-cream">
                  {t('common.appName')}
                </span>
              </span>
            </Link>
          </header>
        ) : null}

        {isHomeTab ? (
          // The Home search sits outside <main>; the search landmark keeps the
          // form and its label inside a landmark (axe region, #1129).
          <div
            role="search"
            aria-label={t('nav.searchLandmark')}
            className="a1-searchwrap sticky top-0 z-30 px-4 pb-2.5 pt-2"
          >
            <GlobalSearchBar />
          </div>
        ) : null}

        <main
          id="main-content"
          tabIndex={-1}
          className={cn(
            'w-full flex-1 focus:outline-none',
            isAdminRoute
              ? 'px-4 pb-10 pt-4 sm:px-6 lg:px-8'
              : cn(
                  // Clears the 65px labelled bar (64px + 1px border) with the
                  // safe-area inset carried through. Home's A1 column starts
                  // 4px below the sticky search wrap (mockup spacing); every
                  // other tab starts at 16px.
                  'px-4 pb-[calc(72px+env(safe-area-inset-bottom))]',
                  isHomeTab ? 'pt-1' : 'pt-4'
                )
          )}
        >
          {children}
        </main>
      </div>

      {!isAdminRoute ? <ShoppingBadgeSync /> : null}
      <AccountPreferenceSync />
      {!isAdminRoute ? (
        <nav
          aria-label={t('nav.mobileNavLabel')}
          // A1 shared bottom bar (#1161): dark espresso glass, gold hairline
          // top rule, brand-gold active cell (owner review 2026-12-27; the
          // selected-tab dot is dropped in #1218 — the gold cell carries the
          // state). Chrome is capped at the 520px app column and
          // centred on wide screens (#1044). The 1px top border still joins
          // the 64px cells into the 65px --tabbar-h the sticky add bar docks
          // against.
          className="a1-tabbar fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-[520px] backdrop-blur-[14px]"
        >
          <div className="grid grid-cols-5 px-1.5 pb-[env(safe-area-inset-bottom)]">
            {navDestinations.map(({ key, to, search, label, Icon }) => {
              const active = activeTab === key
              const showBadge = key === '/shopping' && uncheckedShoppingCount > 0
              // Visible text of the Belanja link includes the badge count, so
              // the accessible name has to include it (WCAG 2.5.3, #1129).
              const badgeText = showBadge
                ? t('nav.shopBadge', { count: uncheckedShoppingCount })
                : null
              const linkLabel = badgeText ? `${label}, ${badgeText}` : label
              const linkClassName = cn(
                // 64px cell + the nav's 1px top border = the 65px labelled
                // bar (#997). Each link fills its grid cell, so the tap
                // target stays above 44x44 even at 320px.
                // flex-col-reverse keeps the icon above the label while the
                // label stays first in DOM order so the visible-text order
                // matches the accessible name (WCAG 2.5.3, #1129).
                'a1-tab flex min-h-[64px] flex-col-reverse items-center justify-center gap-[2px] rounded-[14px] px-0.5 py-1.5 transition-colors',
                active ? 'a1-tab-active text-a1-espresso' : 'text-a1-muted hover:text-a1-cream'
              )
              const content = (
                <>
                  {/* 12px floor label; active doubles the weight while the gold
                      cell and aria-current carry the selected state (#1218). */}
                  <span
                    className={cn(
                      'max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-xs leading-[15px]',
                      active ? 'font-extrabold' : 'font-bold'
                    )}
                  >
                    {label}
                  </span>
                  {/* Whitespace-only text in a flex container is not rendered
                      (no visual/gap change) but keeps the visible text tokens
                      separated for WCAG 2.5.3 name matching (#1129). */}{' '}
                  <span className="relative inline-flex">
                    <Icon className="h-[22px] w-[22px]" strokeWidth={2} aria-hidden="true" />
                    {showBadge ? (
                      // #1129: the count lives in the link's accessible name;
                      // the badge is decorative so it is not read twice.
                      <span
                        aria-hidden="true"
                        className="a1-badge tabular-nums absolute -right-2.5 -top-1.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-xs font-extrabold leading-none"
                      >
                        {uncheckedShoppingCount}
                      </span>
                    ) : null}
                  </span>
                </>
              )
              return (
                <Link
                  key={key}
                  to={to}
                  search={search}
                  aria-label={linkLabel}
                  aria-current={active ? 'page' : undefined}
                  className={linkClassName}
                >
                  {content}
                </Link>
              )
            })}
          </div>
        </nav>
      ) : null}

      {shellSlots.importPreviewHost}
      {shellSlots.pwaPrompt}
    </div>
  )
}
