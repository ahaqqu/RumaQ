import { useRouterState } from '@tanstack/react-router'
import { SearchPreservingLink as Link } from './SearchPreservingLink'
import { Heart, Package, ShoppingBag, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'
import { resolvePersonalTabRoute, type PersonalTabRoute } from './nav-tabs'

interface PersonalSegmentDefinition {
  to: PersonalTabRoute
  labelKey: 'shopping.segmentShopping' | 'shopping.segmentFavorites' | 'shopping.segmentPantry'
  Icon: LucideIcon
}

/** The three Belanja segments in display order. */
const PERSONAL_SEGMENTS: readonly PersonalSegmentDefinition[] = [
  { to: '/shopping', labelKey: 'shopping.segmentShopping', Icon: ShoppingBag },
  { to: '/watchlist', labelKey: 'shopping.segmentFavorites', Icon: Heart },
  { to: '/household/pantry', labelKey: 'shopping.segmentPantry', Icon: Package },
]

/**
 * `Belanja | Favorit | Stok` segmented control at the top of the personal tab
 * (#997; Stok joined as the third segment on 2026-12-27; decorative icons
 * added in #1250). The three cells are links, not tabs: `/watchlist` and
 * `/household/pantry` are routes, so switching segments navigates and the
 * selected cell carries `aria-current="page"`. In A1 wave 4 (#1164) the
 * segment is a dark espresso glass rail with a gold hairline; the selected
 * cell uses the berry selected-state gradient with white content. Both this
 * segment and the list switcher are labelled groups of pressed buttons/links
 * (no tablist on the page). Icons stay `aria-hidden` so each link's accessible
 * name is just its label.
 */
export function PersonalSegment() {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  // PersonalSegment renders on the three personal routes only; default to
  // Belanja for any unexpected path so the group always has a selected cell.
  const activeRoute = resolvePersonalTabRoute(pathname) ?? '/shopping'

  const segmentClass = (selected: boolean) =>
    cn(
      // px-1.5 + gap-1 + a 14px icon keeps "Favorites" unclipped at a 320px
      // viewport; min-w-0/truncate on the label preserves ellipsis on longer copy.
      'inline-flex min-h-[44px] min-w-0 items-center justify-center gap-1 rounded-xl px-1.5 text-xs font-bold',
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
      {PERSONAL_SEGMENTS.map(({ to, labelKey, Icon }) => {
        const selected = activeRoute === to
        return (
          <Link
            key={to}
            to={to}
            aria-current={selected ? 'page' : undefined}
            className={segmentClass(selected)}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 truncate">{t(labelKey)}</span>
          </Link>
        )
      })}
    </div>
  )
}
