import { Link, useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'

/**
 * `Belanja | Favorit` segmented control at the top of the personal tab (#997).
 * The two halves are links, not tabs: `/watchlist` is a route, so switching
 * segments navigates and the selected half carries `aria-current="page"`.
 * Visual classes mirror the campaign tablist; the segment itself is a labelled
 * group, so a page's only tablist remains the list switcher.
 */
export function PersonalSegment() {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const favoritesActive = pathname === '/watchlist' || pathname.startsWith('/watchlist/')

  const segmentClass = (selected: boolean) =>
    cn(
      'inline-flex min-h-[44px] items-center justify-center rounded-xl px-3 text-xs font-bold transition-colors',
      selected ? 'bg-dark text-ink-on-dark' : 'text-ink-2 hover:bg-surface hover:text-ink'
    )

  return (
    <div
      role="group"
      aria-label={t('shopping.segmentGroupLabel')}
      className="grid grid-cols-2 gap-2 rounded-2xl border border-line bg-surface-2 p-1.5"
    >
      <Link
        to="/shopping"
        aria-current={favoritesActive ? undefined : 'page'}
        className={segmentClass(!favoritesActive)}
      >
        {t('shopping.segmentShopping')}
      </Link>
      <Link
        to="/watchlist"
        aria-current={favoritesActive ? 'page' : undefined}
        className={segmentClass(favoritesActive)}
      >
        {t('shopping.segmentFavorites')}
      </Link>
    </div>
  )
}
