import { useRouterState } from '@tanstack/react-router'
import { SearchPreservingLink as Link } from './SearchPreservingLink'
import { BookOpen, Store, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'
import { resolveCatalogTabRoute, type CatalogTabRoute } from './nav-tabs'

interface CatalogSegmentDefinition {
  to: CatalogTabRoute
  labelKey: 'catalog.segmentSupermarket' | 'catalog.segmentPasar'
  Icon: LucideIcon
}

const CATALOG_SEGMENTS: readonly CatalogSegmentDefinition[] = [
  { to: '/campaigns', labelKey: 'catalog.segmentSupermarket', Icon: BookOpen },
  { to: '/pasar', labelKey: 'catalog.segmentPasar', Icon: Store },
]

/**
 * `Supermarket | Pasar` segmented control at the top of the Katalog tab
 * (#1276; the /campaigns segment is "Supermarket" per owner direction
 * 2026-12-31 — "Brosur" stays brochure-object copy only),
 * mirroring `PersonalSegment.tsx` 1:1 with 2 columns.
 */
export function CatalogSegment() {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const activeRoute = resolveCatalogTabRoute(pathname) ?? '/campaigns'

  const segmentClass = (selected: boolean) =>
    cn(
      'inline-flex min-h-[44px] min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold',
      selected
        ? 'a1-berry-cta text-white'
        : 'text-a1-muted transition-colors hover:bg-a1-wash-on-dark hover:text-a1-cream'
    )

  return (
    <div
      role="group"
      aria-label={t('catalog.segmentGroupLabel')}
      className="grid grid-cols-2 gap-2 rounded-2xl border border-a1-gold-line-mid bg-a1-wash-on-dark p-1.5 shadow-[var(--a1-shadow-card)]"
    >
      {CATALOG_SEGMENTS.map(({ to, labelKey, Icon }) => {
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
