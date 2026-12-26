import { useEffect, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { preload } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { Link, useRouterState } from '@tanstack/react-router'
import { ArrowLeft, Sparkle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { accountListsQueryOptions, accountMeQueryOptions } from '../lib/account-queries'
import { cn } from '../lib/cn'
import { hasSignedInHint, subscribeSignedInHint } from '../lib/session-hint'
import { useAppShell } from './AppShellContext'
import { BrandLogo } from './BrandLogo'
import { GlobalSearchBar } from './GlobalSearchBar'
import { NAV_TABS, resolveActiveTab } from './nav-tabs'

export interface AppShellProps {
  children: ReactNode
}

/**
 * Public routes that own the A1 “Roast & Ember” dark stage:
 * Home (#1161), the Promo explorer (#1162), the Brochures directory + campaign
 * detail, and product detail (#1163). The admin shell and still-light personal
 * tabs keep the warm porcelain root until wave 4 (#1164).
 */
export function isA1DarkRoute(pathname: string): boolean {
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return false
  }
  return (
    pathname === '/' ||
    pathname === '/promos' ||
    pathname.startsWith('/promos/') ||
    pathname === '/campaigns' ||
    pathname.startsWith('/campaigns/') ||
    pathname.startsWith('/products/')
  )
}

/**
 * Keeps the shell's unchecked shopping badge synchronized with the signed-in user's
 * default account list across routes without firing /account/* requests for guests.
 */
function ShoppingBadgeSync() {
  const { regionId, setUncheckedShoppingCount } = useAppShell()
  const signedInHint = useSyncExternalStore(subscribeSignedInHint, hasSignedInHint, () => false)

  const meQuery = useQuery({
    ...accountMeQueryOptions(),
    enabled: signedInHint,
  })
  const isSignedIn = (meQuery.data ?? null) !== null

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
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/')
  // Chrome budget: the brand lockup and search field belong to the home tab.
  // Every other tab starts at content, and the five labelled tabs (with Profil
  // among them) cover the rest.
  const isHomeTab = pathname === '/'
  const isA1Route = isA1DarkRoute(pathname)
  const activeTab = resolveActiveTab(pathname)
  const { uncheckedShoppingCount, shellSlots } = useAppShell()

  const navDestinations = NAV_TABS.map(({ to, labelKey, Icon }) => ({
    to,
    label: t(labelKey),
    Icon,
  }))

  return (
    <div
      className={cn(
        'min-h-dvh',
        // A1 “Roast & Ember” (#1161, #1162, #1163): Home, the Promo explorer,
        // Brochures (list + detail) and product detail own the espresso outer
        // stage + canvas. Still-light pages (wave 4) and /admin* keep the warm
        // porcelain root so their dark ink stays readable until restyled.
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
          // A1 lockup (#1161): transparent BrandLogo inside a porcelain tile
          // with a gold ring, cream Fraunces wordmark and gold sparkle. No
          // divider under the top bar (owner review). Brand lockup only (#997):
          // Profil and Favorit stay in the bottom bar.
          <header className="a1-topbar px-4 pb-1.5 pt-3.5">
            <Link
              to="/"
              className="inline-flex min-h-[44px] min-w-[44px] items-center gap-2.5 rounded-[14px] px-0.5 pr-1"
            >
              <span
                aria-hidden="true"
                className="a1-brand-tile grid h-10 w-10 shrink-0 place-items-center rounded-[13px]"
              >
                <BrandLogo size={32} />
              </span>
              <span className="min-w-0">
                <span className="block truncate font-display text-[24px] font-bold leading-none tracking-[-0.5px] text-a1-cream">
                  {t('common.appName')}
                </span>
              </span>
              <Sparkle
                className="h-[15px] w-[15px] shrink-0 text-gold"
                fill="currentColor"
                aria-hidden="true"
              />
            </Link>
          </header>
        ) : null}

        {isHomeTab ? (
          <div className="a1-searchwrap sticky top-0 z-30 px-4 pb-2.5 pt-2">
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
      {!isAdminRoute ? (
        <nav
          aria-label={t('nav.mobileNavLabel')}
          // A1 shared bottom bar (#1161): dark espresso glass, gold hairline
          // top rule, berry active cell with a gold dot. Chrome is capped at
          // the 520px app column and centred on wide screens (#1044). The 1px
          // top border still joins the 64px cells into the 65px --tabbar-h the
          // sticky add bar docks against.
          className="a1-tabbar fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-[520px] backdrop-blur-[14px]"
        >
          <div className="grid grid-cols-5 px-1.5 pb-[env(safe-area-inset-bottom)]">
            {navDestinations.map(({ to, label, Icon }) => {
              const active = activeTab === to
              const showBadge = to === '/shopping' && uncheckedShoppingCount > 0
              return (
                <Link
                  key={to}
                  to={to}
                  aria-label={label}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    // 64px cell + the nav's 1px top border = the 65px labelled
                    // bar (#997). Each link fills its grid cell, so the tap
                    // target stays above 44x44 even at 320px.
                    'a1-tab flex min-h-[64px] flex-col items-center justify-center gap-[2px] rounded-[14px] px-0.5 py-1.5 transition-colors',
                    active ? 'a1-tab-active text-white' : 'text-a1-muted hover:text-a1-cream'
                  )}
                >
                  <span className="relative inline-flex">
                    <Icon className="h-[22px] w-[22px]" strokeWidth={2} aria-hidden="true" />
                    {showBadge ? (
                      // A4: the link keeps its label as the accessible name;
                      // the count is exposed on the badge node itself.
                      <span
                        role="img"
                        aria-label={t('nav.shopBadge', { count: uncheckedShoppingCount })}
                        className="a1-badge tabular-nums absolute -right-2.5 -top-1.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-xs font-extrabold leading-none"
                      >
                        {uncheckedShoppingCount}
                      </span>
                    ) : null}
                  </span>
                  {/* 12px floor label; active doubles the weight and adds the
                      gold dot (a1-tab-active::after) so the state never relies
                      on colour alone. */}
                  <span
                    className={cn(
                      'max-w-full overflow-hidden text-ellipsis whitespace-nowrap text-xs leading-[15px]',
                      active ? 'font-extrabold' : 'font-bold'
                    )}
                  >
                    {label}
                  </span>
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
