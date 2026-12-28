import { Link, useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'

/**
 * `Belanja | Favorit | Stok` segmented control at the top of the personal tab
 * (#997; Stok joined as the third segment on 2026-12-27). The three cells are
 * links, not tabs: `/watchlist` and `/household/pantry` are routes, so
 * switching segments navigates and the selected cell carries
 * `aria-current="page"`. In A1 wave 4 (#1164) the segment is a dark espresso
 * glass rail with a gold hairline; the selected cell uses the berry
 * selected-state gradient with white content. The segment itself is a
 * labelled group, so a page's only tablist remains the list switcher.
 */
export function PersonalSegment() {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const favoritesActive = pathname === '/watchlist' || pathname.startsWith('/watchlist/')
  const pantryActive = pathname === '/household/pantry' || pathname.startsWith('/household/pantry/')

  const segmentClass = (selected: boolean) =>
    cn(
      'inline-flex min-h-[44px] min-w-0 items-center justify-center truncate rounded-xl px-3 text-xs font-bold',
      selected
        ? 'a1-berry-cta text-white'
        : 'text-a1-muted transition-colors hover:bg-a1-wash-on-dark hover:text-a1-cream'
    )

  return (
    <div
      role="group"
      aria-label={t('shopping.segmentGroupLabel')}
      className="grid grid-cols-3 gap-2 rounded-2xl border border-a1-gold-line-mid bg-a1-wash-on-dark p-1.5 shadow-[var(--a1-shadow-card)]"
    >
      <Link
        to="/shopping"
        aria-current={favoritesActive || pantryActive ? undefined : 'page'}
        className={segmentClass(!favoritesActive && !pantryActive)}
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
      <Link
        to="/household/pantry"
        aria-current={pantryActive ? 'page' : undefined}
        className={segmentClass(pantryActive)}
      >
        {t('shopping.segmentPantry')}
      </Link>
    </div>
  )
}
