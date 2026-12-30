import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PriceDisplay } from '../../components/PriceDisplay'
import type { PublicProductMarketBenchmarkDto } from '../../fixtures'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import type { JabodetabekAreaCode } from '../../lib/pasar-area'
import { formatWibDayMonth } from '../../lib/truth-formatters'
import { computeProductMarketComparison, getAreaLabel, roundTo100 } from './pasar-utils'

export interface ProductMarketBenchmarkPanelProps {
  benchmark: PublicProductMarketBenchmarkDto
  area: JabodetabekAreaCode
  promoPriceIdr: number | null
  isNonCurrent: boolean
  isPwp: boolean
  isAmbiguousMultiBuy: boolean
  locale: AppLocale
}

/**
 * Isolated `Banding Harga Pasar` context card rendered on `ProductDetailPage.tsx`
 * strictly below primary CTAs and above `Bukti brosur`.
 */
export function ProductMarketBenchmarkPanel({
  benchmark,
  area,
  promoPriceIdr,
  isNonCurrent,
  isPwp,
  isAmbiguousMultiBuy,
  locale,
}: ProductMarketBenchmarkPanelProps) {
  const { t } = useTranslation()
  const areaLabel = getAreaLabel(area, locale)
  const commodityName = locale === 'en' ? benchmark.commodityNameEn : benchmark.commodityNameId
  const roundedMarketPrice = roundTo100(benchmark.scaledRetailPriceIdr)

  const comparison = computeProductMarketComparison(promoPriceIdr, benchmark, {
    isNonCurrent,
    isPwp,
    isAmbiguousMultiBuy,
  })

  const comparisonLabel =
    comparison?.kind === 'below'
      ? t('pasar.productPanel.belowMarket', { pct: comparison.percent })
      : comparison?.kind === 'above'
        ? t('pasar.productPanel.aboveMarket', { pct: comparison.percent })
        : comparison?.kind === 'near'
          ? t('pasar.productPanel.nearMarket')
          : null

  const comparisonToneClass =
    comparison?.tone === 'emerald'
      ? 'bg-emerald-soft text-emerald-ink'
      : comparison?.tone === 'warn'
        ? 'bg-warn-soft text-warn-ink'
        : 'bg-surface-2 text-ink-2'

  const unitLabel =
    benchmark.unitMultiplier === 1
      ? `1 ${benchmark.baseUnit}`
      : `${benchmark.unitMultiplier} ${benchmark.baseUnit}`

  return (
    <section
      data-testid="product-market-benchmark-panel"
      aria-label={t('pasar.productPanel.heading')}
      className="a1-panel mt-3 rounded-2xl px-3.5 py-3 text-ink"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-sans text-xs font-bold uppercase leading-4 tracking-[0.08em] text-berry-deep">
          {t('pasar.productPanel.heading')}
        </p>
        {comparisonLabel ? (
          <span
            data-testid="product-market-comparison"
            className={cn(
              'rounded-full px-2.5 py-0.5 text-xs font-bold leading-5',
              comparisonToneClass
            )}
          >
            {comparisonLabel}
          </span>
        ) : null}
      </div>

      <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-xs font-bold text-ink-2">
          {t('pasar.productPanel.marketPriceLabel', { area: areaLabel })}
        </span>
        <PriceDisplay amount={roundedMarketPrice} size="sm" locale={locale} />
        {benchmark.isFallbackArea ? (
          <span className="rounded-full border border-gold-ink/25 bg-gold-soft px-2 py-0.5 text-xs font-bold text-gold-ink">
            {t('pasar.fallbackChip')}
          </span>
        ) : null}
      </div>

      <p className="mt-1 text-xs font-semibold text-ink-2">
        {t('pasar.productPanel.subtitle', {
          commodity: commodityName,
          unit: unitLabel,
          date: formatWibDayMonth(benchmark.observedDate, locale),
        })}
      </p>

      <div className="-mb-2 mt-0.5 flex flex-wrap items-center gap-4">
        <Link
          to="/pasar/$slug"
          params={{ slug: benchmark.commoditySlug }}
          className="inline-flex min-h-[44px] items-center text-xs font-extrabold text-berry-deep hover:underline"
        >
          {t('pasar.productPanel.viewPasar')}
        </Link>
        <Link
          to="/pasar/info"
          className="inline-flex min-h-[44px] items-center gap-1 text-xs font-bold text-ink-2 hover:text-ink hover:underline"
        >
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t('pasar.productPanel.aboutData')}</span>
        </Link>
      </div>
    </section>
  )
}
