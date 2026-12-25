import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useRouterState } from '@tanstack/react-router'
import { ArrowLeft, BookOpen, Bookmark, Home, ShoppingBasket, Tag, User } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { accountListsQueryOptions, accountMeQueryOptions } from '../lib/account-queries'
import { cn } from '../lib/cn'
import { hasSignedInHint, subscribeSignedInHint } from '../lib/session-hint'
import { useAppShell } from './AppShellContext'
import { BrandLogo } from './BrandLogo'
import { GlobalSearchBar } from './GlobalSearchBar'

export interface AppShellProps {
  children: ReactNode
}

function isRouteActive(pathname: string, to: string): boolean {
  if (to === '/') {
    return pathname === '/'
  }
  return pathname === to || pathname.startsWith(`${to}/`)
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
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/')
  // Chrome budget: the brand lockup is a home affordance, the search field
  // belongs to the two discovery tabs. Every other tab starts at content.
  const isHomeTab = pathname === '/'
  const showBrand = !isAdminRoute && isHomeTab
  // The tiles are part of the home header, not global chrome: other tabs spend
  // every pixel on content, and the tabs themselves cover the rest.
  const showTiles = !isAdminRoute && isHomeTab
  const showSearch = !isAdminRoute && isHomeTab
  const showHeader = showBrand || showSearch
  const { uncheckedShoppingCount, shellSlots } = useAppShell()

  const navDestinations = [
    { to: '/' as const, label: t('nav.home'), Icon: Home },
    { to: '/promos' as const, label: t('nav.promos'), Icon: Tag },
    { to: '/watchlist' as const, label: t('nav.watchlist'), Icon: Bookmark },
    { to: '/shopping' as const, label: t('nav.shopping'), Icon: ShoppingBasket },
    { to: '/campaigns' as const, label: t('nav.brochures'), Icon: BookOpen },
  ]

  return (
    <div className="min-h-dvh bg-bg text-ink">
      <a href="#main-content" className="skip-link">
        {t('nav.skipToContent')}
      </a>

      <div
        className={cn(
          'mx-auto flex min-h-dvh w-full flex-col',
          isAdminRoute ? 'max-w-[1440px]' : 'max-w-[520px]'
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
        ) : showHeader ? (
          <header className="px-4 pb-2 pt-4">
            {showBrand || showTiles ? (
              <div
                className={cn(
                  'flex min-h-[44px] items-center gap-2',
                  showBrand ? 'justify-between' : 'justify-end'
                )}
              >
                {showBrand ? (
                  <Link
                    to="/"
                    className="flex min-h-[44px] min-w-[44px] items-center gap-2.5 rounded-xl pr-1"
                  >
                    <BrandLogo size={36} />
                    <span className="min-w-0">
                      <span className="block font-display text-[23px] font-bold leading-none tracking-tight text-ink">
                        {t('common.appName')}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] font-bold text-berry">
                        {t('common.tagline')}
                      </span>
                    </span>
                  </Link>
                ) : null}

                {showTiles ? (
                  <div className="flex shrink-0 items-center gap-2">
                    <Link
                      to="/watchlist"
                      aria-label={t('nav.watchlist')}
                      className="grid h-11 w-11 place-items-center rounded-[14px] border-[1.5px] border-line-2 bg-gold-soft text-gold-ink transition-colors hover:bg-gold-soft/70"
                    >
                      <Bookmark className="h-5 w-5" aria-hidden="true" />
                    </Link>
                    <Link
                      to="/profile"
                      aria-label={t('nav.profile')}
                      className="grid h-11 w-11 place-items-center rounded-[14px] border-[1.5px] border-line-2 bg-gold-soft text-gold-ink transition-colors hover:bg-gold-soft/70"
                    >
                      <User className="h-5 w-5" aria-hidden="true" />
                    </Link>
                  </div>
                ) : null}
              </div>
            ) : null}
          </header>
        ) : null}

        {showSearch ? (
          <div className="sticky top-2 z-30 px-4">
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
              : cn('px-4 pb-28', showHeader ? 'pt-2' : 'pt-4')
          )}
        >
          {children}
        </main>
      </div>

      {!isAdminRoute ? <ShoppingBadgeSync /> : null}
      {!isAdminRoute ? (
        <nav
          aria-label={t('nav.mobileNavLabel')}
          className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg/96 backdrop-blur-md"
        >
          <div className="mx-auto grid max-w-[520px] grid-cols-5 px-2 pb-[env(safe-area-inset-bottom)]">
            {navDestinations.map(({ to, label, Icon }) => {
              const active = isRouteActive(pathname, to)
              const showBadge = to === '/shopping' && uncheckedShoppingCount > 0
              return (
                <Link
                  key={to}
                  to={to}
                  aria-current={active ? 'page' : undefined}
                  aria-label={label}
                  className={cn(
                    'relative flex min-h-[56px] items-center justify-center px-1 py-2 transition-colors',
                    active ? 'text-berry' : 'text-ink-3 hover:text-ink'
                  )}
                >
                  <span className="relative inline-flex">
                    <Icon className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
                    {showBadge ? (
                      <span className="tabular-nums absolute -right-2.5 -top-1.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-berry px-1 text-[0.6875rem] font-extrabold leading-tight text-white">
                        {uncheckedShoppingCount}
                      </span>
                    ) : null}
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
