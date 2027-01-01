import { useId, useState } from 'react'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PriceDisplay } from '../../components/PriceDisplay'
import type { PublicMarketBenchmarkCommodityDto } from '../../fixtures'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { formatIdr } from '../../lib/truth-formatters'
import {
  computeRetailPortions,
  deriveCommodityStatus,
  formatPlainNormalGuide,
  roundTo100,
} from './pasar-utils'

export interface PasarCommodityCardProps {
  commodity: PublicMarketBenchmarkCommodityDto
  locale: AppLocale
  defaultExpanded?: boolean
}

/**
 * Expandable `.a1-panel` commodity card (#1276):
 * - Collapsed (default): tappable commodity name (`/pasar/$slug`), ONE unified
 *   status pill, rounded-100 retail price (`Rp X / unit`), secondary `Pasar induk`
 *   line directly underneath when available, optional `Acuan DKI` chip, and a
 *   compact toggle with an extended 44px hit box.
 * - Expanded: `Beli eceran` ¼ kg / ½ kg strip, plain `Patokan normal` guide (no
 *   regulatory/source jargon), and `Lihat grafik harga →` link to `/pasar/$slug`.
 */
export function PasarCommodityCard({
  commodity,
  locale,
  defaultExpanded = false,
}: PasarCommodityCardProps) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(defaultExpanded)
  const detailId = useId()

  const displayName = locale === 'en' ? commodity.displayNameEn : commodity.displayNameId
  const status = deriveCommodityStatus(commodity)
  const retail = commodity.retail
  const wholesale = commodity.wholesale
  const roundedPrice = retail ? roundTo100(retail.priceIdr) : null
  const roundedWholesale =
    wholesale && retail && !retail.isFallbackArea ? roundTo100(wholesale.priceIdr) : null
  const portions = computeRetailPortions(commodity)
  const normalGuide = formatPlainNormalGuide(commodity.regulation, commodity.baseUnit, locale)

  return (
    // Compact padding (owner refinement 2027-01-01) so the list shows more
    // commodities; the 44px touch targets survive via extended `after` hit
    // boxes instead of 44px rows.
    <article
      data-testid={`pasar-card-${commodity.slug}`}
      className="a1-panel rounded-2xl px-3 py-2 text-ink"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 font-display text-[15px] font-bold leading-snug text-ink">
          <Link
            to="/pasar/$slug"
            params={{ slug: commodity.slug }}
            className="relative inline-flex items-center rounded-lg py-0.5 hover:text-berry-deep hover:underline after:absolute after:-inset-y-2.5 after:-inset-x-2 after:content-['']"
          >
            {displayName}
          </Link>
        </h2>
        <span
          className={cn(
            'shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold leading-5',
            status.className
          )}
        >
          {t(status.labelKey)}
        </span>
      </div>

      <div className="mt-0.5 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-baseline gap-1">
            {roundedPrice !== null ? (
              <>
                <PriceDisplay amount={roundedPrice} size="md" locale={locale} />
                <span className="text-xs font-semibold text-ink-2">/ {commodity.baseUnit}</span>
              </>
            ) : (
              <span className="text-sm font-semibold text-ink-3">
                {t('common.priceUnavailable')}
              </span>
            )}
          </div>
          {roundedWholesale !== null ? (
            <p className="tabular-nums mt-0.5 text-xs font-semibold text-ink-2">
              {t('pasar.wholesaleLine', {
                price: formatIdr(roundedWholesale, locale),
                unit: commodity.baseUnit,
              })}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {retail?.isFallbackArea ? (
            <span className="rounded-full border border-gold-ink/25 bg-gold-soft px-2 py-0.5 text-xs font-bold text-gold-ink">
              {t('pasar.fallbackChip')}
            </span>
          ) : null}

          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={detailId}
            aria-label={t('pasar.cardDetailAria', { name: displayName })}
            onClick={() => setExpanded((prev) => !prev)}
            className="relative inline-flex h-7 w-7 items-center justify-center rounded-lg text-ink-2 transition-colors after:absolute after:-inset-2 after:content-[''] hover:bg-surface-2 hover:text-ink"
          >
            <ChevronDown
              className={cn('h-4 w-4 transition-transform duration-150', expanded && 'rotate-180')}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {expanded ? (
        <div id={detailId} className="mt-2 space-y-2 border-t border-line-2 pt-2">
          {portions ? (
            <p className="tabular-nums rounded-xl bg-surface-2 px-2.5 py-1.5 text-xs font-bold text-ink">
              {t('pasar.retailPortions', {
                quarter: formatIdr(portions.quarterKg, locale),
                half: formatIdr(portions.halfKg, locale),
              })}
            </p>
          ) : null}

          {normalGuide ? (
            <p className="tabular-nums text-xs font-semibold text-ink-2">
              {t('pasar.normalGuide', { range: normalGuide })}
            </p>
          ) : null}

          <Link
            to="/pasar/$slug"
            params={{ slug: commodity.slug }}
            className="relative inline-flex items-center text-xs font-extrabold text-berry-deep hover:underline after:absolute after:-inset-y-3.5 after:-inset-x-2 after:content-['']"
          >
            {t('pasar.viewPriceChart')}
          </Link>
        </div>
      ) : null}
    </article>
  )
}
