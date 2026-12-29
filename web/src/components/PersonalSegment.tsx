import { Link, useRouterState } from '@tanstack/react-router'
import { Heart, Package, ShoppingBag } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'

/**
 * `Belanja | Favorit | Stok` segmented control at the top of the personal tab
 * (#997; Stok joined as the third segment on 2026-12-27; decorative icons
 * added in #1250). The three cells are links, not tabs: `/watchlist` and
 * `/household/pantry` are routes, so switching segments navigates and the
 * selected cell carries `aria-current="page"`. In A1 wave 4 (#1164) the
 * segment is a dark espresso glass rail with a gold hairline; the selected
 * cell uses the berry selected-state gradient with white content. The segment
 * itself is a labelled group, so a page's only tablist remains the list
 * switcher. Icons stay `aria-hidden` so each link's accessible name is just
 * its label.
 */
export function PersonalSegment() {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const favoritesActive = pathname === '/watchlist' || pathname.startsWith('/watchlist/')
  const pantryActive = pathname === '/household/pantry' || pathname.startsWith('/household/pantry/')

  const segmentClass = (selected: boolean) =>
    cn(
      // px-1.5 + gap-1 + a 14px icon keeps "Favorites" unclipped in a 320px
      // cell; min-w-0/truncate on the label preserves ellipsis on longer copy.
      'inline-flex min-h-[44px] min-w-0 items-center justify-center gap-1 rounded-xl px-1.5 text-xs font-bold',
      selected
        ? 'a1-berry-cta text-white'
        : 'text-a1-muted transition-colors hover:bg-a1-wash-on-dark hover:text-a1-cream'
    )
  const iconClass = 'h-3.5 w-3.5 shrink-0'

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
        <ShoppingBag className={iconClass} aria-hidden="true" />
        <span className="min-w-0 truncate">{t('shopping.segmentShopping')}</span>
      </Link>
      <Link
        to="/watchlist"
        aria-current={favoritesActive ? 'page' : undefined}
        className={segmentClass(favoritesActive)}
      >
        <Heart className={iconClass} aria-hidden="true" />
        <span className="min-w-0 truncate">{t('shopping.segmentFavorites')}</span>
      </Link>
      <Link
        to="/household/pantry"
        aria-current={pantryActive ? 'page' : undefined}
        className={segmentClass(pantryActive)}
      >
        <Package className={iconClass} aria-hidden="true" />
        <span className="min-w-0 truncate">{t('shopping.segmentPantry')}</span>
      </Link>
    </div>
  )
}
