import { useState, type FormEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useRouterState } from '@tanstack/react-router'
import { BookOpen, Home, Search, ShoppingBasket, Tag, User, Bookmark } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'
import { publicMetaQueryOptions } from '../lib/public-queries'
import { useAppShell } from './AppShellContext'
import { BrandLogo } from './BrandLogo'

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
 * Adaptive WCAG 2.2 AA application shell:
 * - Mobile (<768px): compact top bar + 5-tab fixed bottom nav with always-visible >=12px labels.
 * - Tablet/Desktop (>=768px): persistent left sidebar + top utility bar (zero phone frame).
 */
export function AppShell({ children }: AppShellProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const { locale, setLocale, regionId, setRegionId, uncheckedShoppingCount, shellSlots } =
    useAppShell()

  const [searchDraft, setSearchDraft] = useState('')

  const metaQuery = useQuery({
    ...publicMetaQueryOptions(),
    staleTime: 60_000,
  })

  const regions = metaQuery.data?.retailers.flatMap((r) => r.regions) ?? []

  const navDestinations = [
    { to: '/' as const, label: t('nav.home'), Icon: Home },
    { to: '/promos' as const, label: t('nav.promos'), Icon: Tag },
    { to: '/watchlist' as const, label: t('nav.watchlist'), Icon: Bookmark },
    { to: '/shopping' as const, label: t('nav.shopping'), Icon: ShoppingBasket },
    { to: '/profile' as const, label: t('nav.profile'), Icon: User },
  ]

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = searchDraft.trim()
    void navigate({
      to: '/promos',
      search: trimmed ? { q: trimmed } : undefined,
    })
  }

  return (
    <div className="flex min-h-dvh flex-col bg-bg text-ink md:flex-row">
      <a href="#main-content" className="skip-link">
        {t('nav.skipToContent')}
      </a>

      {/* Tablet / Desktop persistent left sidebar */}
      <aside
        aria-label={t('nav.mainNavLabel')}
        className="hidden shrink-0 border-r border-line bg-surface md:flex md:w-56 md:flex-col lg:w-60"
      >
        <div className="flex items-center gap-2.5 border-b border-line px-4 py-4">
          <Link to="/" className="flex min-h-[44px] items-center gap-2.5 rounded-xl">
            <BrandLogo size={32} />
            <div className="min-w-0">
              <span className="block font-display text-xl font-bold leading-none tracking-tight text-ink">
                {t('common.appName')}
              </span>
              <span className="mt-0.5 block truncate text-xs font-medium text-ink-3">
                {t('common.tagline')}
              </span>
            </div>
          </Link>
        </div>

        <nav className="flex flex-1 flex-col gap-1 p-3">
          {navDestinations.map(({ to, label, Icon }) => {
            const active = isRouteActive(pathname, to)
            const showBadge = to === '/shopping' && uncheckedShoppingCount > 0
            return (
              <Link
                key={to}
                to={to}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex min-h-[44px] items-center justify-between rounded-xl px-3 py-2 text-sm font-bold transition-colors',
                  active
                    ? 'bg-berry-soft text-berry-deep'
                    : 'text-ink-2 hover:bg-surface-2 hover:text-ink'
                )}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </span>
                {showBadge ? (
                  <span className="tabular-nums rounded-full bg-berry px-2 py-0.5 text-xs font-extrabold text-white">
                    {uncheckedShoppingCount}
                  </span>
                ) : null}
              </Link>
            )
          })}

          <div className="mt-4 border-t border-line pt-3">
            <Link
              to="/campaigns"
              aria-current={isRouteActive(pathname, '/campaigns') ? 'page' : undefined}
              className={cn(
                'flex min-h-[44px] items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold transition-colors',
                isRouteActive(pathname, '/campaigns')
                  ? 'bg-berry-soft text-berry-deep'
                  : 'text-ink-2 hover:bg-surface-2 hover:text-ink'
              )}
            >
              <BookOpen className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span>{t('nav.campaigns')}</span>
            </Link>
          </div>
        </nav>

        <div className="border-t border-line px-4 py-3 text-xs font-semibold text-ink-3">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <Link to="/privacy" className="inline-flex min-h-[44px] items-center hover:text-ink">
              {t('nav.privacy')}
            </Link>
            <Link to="/credits" className="inline-flex min-h-[44px] items-center hover:text-ink">
              {t('nav.credits')}
            </Link>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile compact top bar */}
        <header className="sticky top-0 z-30 border-b border-line bg-surface/95 px-3 py-2 backdrop-blur-xs md:hidden">
          <div className="flex items-center justify-between gap-2">
            <Link
              to="/"
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center gap-2 rounded-xl pr-1"
            >
              <BrandLogo size={28} />
              <span className="font-display text-lg font-bold tracking-tight text-ink">
                {t('common.appName')}
              </span>
            </Link>

            <div className="flex min-w-0 items-center gap-1.5">
              <label htmlFor="mobile-region-select" className="sr-only">
                {t('nav.regionLabel')}
              </label>
              <select
                id="mobile-region-select"
                value={regionId ?? ''}
                onChange={(e) => setRegionId(e.target.value || null)}
                className="min-h-[44px] max-w-[140px] truncate rounded-xl border border-line-control bg-surface-2 px-2.5 text-xs font-bold text-ink"
              >
                <option value="">
                  {regions.length === 1 ? regions[0].name : t('nav.allRegions')}
                </option>
                {regions.length > 1
                  ? regions.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))
                  : null}
              </select>

              <button
                type="button"
                onClick={() => setLocale(locale === 'id' ? 'en' : 'id')}
                aria-label={t('nav.localeSwitchLabel')}
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-line-control bg-surface px-2.5 text-xs font-extrabold text-ink hover:bg-surface-2"
              >
                {locale.toUpperCase()}
              </button>
            </div>
          </div>
        </header>

        {/* Desktop / Tablet top utility bar */}
        <header className="sticky top-0 z-30 hidden border-b border-line bg-surface/95 px-6 py-3 backdrop-blur-xs md:block">
          <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3">
            <form
              onSubmit={handleSearchSubmit}
              className="flex min-w-0 max-w-md flex-1 items-center gap-2"
            >
              <label htmlFor="desktop-global-search" className="sr-only">
                {t('nav.searchPlaceholder')}
              </label>
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-placeholder-dark"
                  aria-hidden="true"
                />
                <input
                  id="desktop-global-search"
                  type="search"
                  value={searchDraft}
                  onChange={(e) => setSearchDraft(e.target.value)}
                  placeholder={t('nav.searchPlaceholder')}
                  className="min-h-[44px] w-full rounded-xl bg-dark pl-9 pr-3 text-sm font-medium text-ink-on-dark placeholder:text-placeholder-dark"
                />
              </div>
              <button
                type="submit"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-berry px-4 text-sm font-bold text-white hover:bg-berry-deep"
              >
                {t('nav.searchSubmit')}
              </button>
            </form>

            <div className="flex items-center gap-2.5">
              <label htmlFor="desktop-region-select" className="sr-only">
                {t('nav.regionLabel')}
              </label>
              <select
                id="desktop-region-select"
                value={regionId ?? ''}
                onChange={(e) => setRegionId(e.target.value || null)}
                className="min-h-[44px] rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink"
              >
                <option value="">
                  {regions.length === 1 ? regions[0].name : t('nav.allRegions')}
                </option>
                {regions.length > 1
                  ? regions.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))
                  : null}
              </select>

              <div
                role="group"
                aria-label={t('nav.localeSwitchLabel')}
                className="inline-flex rounded-xl border border-line-control bg-surface-2 p-0.5"
              >
                {(['id', 'en'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    aria-pressed={locale === lang}
                    onClick={() => setLocale(lang)}
                    className={cn(
                      'inline-flex min-h-[40px] min-w-[44px] items-center justify-center rounded-lg px-2.5 text-xs font-extrabold uppercase transition-colors',
                      locale === lang ? 'bg-dark text-ink-on-dark' : 'text-ink-2 hover:text-ink'
                    )}
                  >
                    {lang}
                  </button>
                ))}
              </div>

              <Link
                to="/profile"
                className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-3 text-xs font-bold text-ink hover:bg-surface-2"
              >
                {t('nav.profile')}
              </Link>
            </div>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-5 pb-24 focus:outline-none md:px-6 md:py-6 md:pb-8"
        >
          {children}
        </main>

        <footer className="border-t border-line bg-surface-2/60 px-4 py-4 pb-24 text-xs text-ink-3 md:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{t('common.tagline')}</span>
            <div className="flex items-center gap-4 font-semibold">
              <Link to="/campaigns" className="inline-flex min-h-[44px] items-center">
                {t('nav.campaigns')}
              </Link>
              <Link to="/privacy" className="inline-flex min-h-[44px] items-center">
                {t('nav.privacy')}
              </Link>
              <Link to="/credits" className="inline-flex min-h-[44px] items-center">
                {t('nav.credits')}
              </Link>
            </div>
          </div>
        </footer>
      </div>

      {/* Mobile fixed 5-destination bottom navigation */}
      <nav
        aria-label={t('nav.mobileNavLabel')}
        className="fixed inset-x-0 bottom-0 z-40 grid min-h-[60px] grid-cols-5 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_16px_rgba(33,28,25,0.06)] md:hidden"
      >
        {navDestinations.map(({ to, label, Icon }) => {
          const active = isRouteActive(pathname, to)
          const showBadge = to === '/shopping' && uncheckedShoppingCount > 0
          return (
            <Link
              key={to}
              to={to}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'relative flex min-h-[44px] min-w-[44px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-xs font-semibold transition-colors',
                active ? 'text-berry-deep' : 'text-ink-3 hover:text-ink'
              )}
            >
              {active ? (
                <span
                  aria-hidden="true"
                  className="absolute top-0 h-1 w-8 rounded-b-full bg-berry"
                />
              ) : null}
              <span className="relative inline-flex">
                <Icon className="h-[22px] w-[22px]" aria-hidden="true" />
                {showBadge ? (
                  <span className="tabular-nums absolute -right-2.5 -top-1.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-berry px-1 text-[0.75rem] font-extrabold leading-tight text-white">
                    {uncheckedShoppingCount}
                  </span>
                ) : null}
              </span>
              <span className="truncate text-[0.75rem] leading-tight">{label}</span>
            </Link>
          )
        })}
      </nav>

      {shellSlots.importPreviewHost}
      {shellSlots.pwaPrompt}
    </div>
  )
}
