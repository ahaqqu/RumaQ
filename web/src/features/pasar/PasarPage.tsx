import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ChevronDown, Info, MapPin, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { CatalogSegment } from '../../components/CatalogSegment'
import { QilaMedallion } from '../../components/QilaDecoration'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import {
  JABODETABEK_AREAS,
  setPasarArea,
  usePasarArea,
  type JabodetabekAreaCode,
} from '../../lib/pasar-area'
import { publicMarketBenchmarksQueryOptions } from '../../lib/public-queries'
import { withPreservedQueryParams } from '../../lib/query-params'
import { formatWibDayMonth } from '../../lib/truth-formatters'
import { getRetryAfterSeconds } from '../catalog/catalog-utils'
import { PasarCommodityCard } from './PasarCommodityCard'
import {
  PASAR_CATEGORY_ORDER,
  computePasarHeroSummary,
  getAreaLabel,
  type PasarCategoryFilter,
} from './pasar-utils'

export interface PasarPageProps {
  search?: { area?: JabodetabekAreaCode }
}

const HERO_ACTION_PILL_CLASS =
  'a1-gold-cta inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center gap-1 rounded-full border border-a1-gold-line-strong px-3 text-xs font-extrabold text-a1-espresso'

/**
 * Jabodetabek official Pasar Price Benchmarks (/pasar) under the Katalog umbrella tab.
 */
export function PasarPage({ search = {} }: PasarPageProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const { activeFixture } = useAppShell()
  const navigate = useNavigate()
  const storedArea = usePasarArea()
  const activeArea: JabodetabekAreaCode = search.area ?? storedArea
  const [selectedCategory, setSelectedCategory] = useState<PasarCategoryFilter>('all')

  useEffect(() => {
    if (search.area && search.area !== storedArea) {
      setPasarArea(search.area)
    }
  }, [search.area, storedArea])

  const benchmarksQuery = useQuery({
    ...publicMarketBenchmarksQueryOptions({ area: activeArea }),
    staleTime: activeFixture ? 0 : 60_000,
  })

  const handleAreaChange = (nextArea: JabodetabekAreaCode) => {
    setPasarArea(nextArea)
    void navigate({
      to: '/pasar',
      search: (prev: Record<string, unknown>) => withPreservedQueryParams(prev, { area: nextArea }),
    })
  }

  const areaLabel = getAreaLabel(activeArea, locale)
  const data = benchmarksQuery.data
  const commodities = data?.commodities ?? []
  const summary = computePasarHeroSummary(commodities)
  const filteredCommodities =
    selectedCategory === 'all'
      ? commodities
      : commodities.filter((item) => item.categoryGroup === selectedCategory)

  const hasFallbackVisible =
    activeArea !== 'dki-jakarta' && filteredCommodities.some((item) => item.retail?.isFallbackArea)

  const displayDate = data?.latestObservedDate ?? data?.asOfDate ?? null

  return (
    <div className="space-y-4">
      <CatalogSegment />

      <section aria-labelledby="pasar-hero-heading" className="a1-hero p-4">
        <div className="relative z-10">
          <div className="flow-root">
            <QilaMedallion testId="pasar-hero-mascot" className="float-right ml-2" />

            {data ? (
              <>
                <h1
                  id="pasar-hero-heading"
                  data-testid="pasar-hero-heading"
                  className="mt-0.5 font-display text-[clamp(20px,6.2vw,23px)] font-bold leading-[1.24] tracking-[-0.3px] text-balance text-a1-cream"
                >
                  {summary.downCount > 0 ? (
                    <>
                      <span className="tabular-nums text-gold">{summary.downCount}</span>{' '}
                      {t('pasar.heroDownUnit')}
                    </>
                  ) : (
                    <>
                      <span className="tabular-nums text-gold">{summary.availableCount}</span>{' '}
                      {t('pasar.heroTotalUnit')}
                    </>
                  )}
                </h1>

                <p className="mt-0.5 text-[13px] font-semibold leading-[1.3] text-a1-cream-2">
                  {areaLabel}
                  {summary.highCount > 0
                    ? ` · ${t('pasar.heroHighCount', { count: summary.highCount })}`
                    : ''}
                </p>

                <p className="mt-1 flex items-start gap-1.5 text-xs font-semibold leading-[1.4] text-a1-muted">
                  <ShieldCheck
                    className="mt-px h-3.5 w-3.5 shrink-0 text-gold"
                    aria-hidden="true"
                  />
                  <span>
                    {displayDate
                      ? t('pasar.heroProofLine', {
                          date: formatWibDayMonth(displayDate, locale),
                        })
                      : t('pasar.heroProofFallback')}
                  </span>
                </p>
              </>
            ) : (
              <h1
                id="pasar-hero-heading"
                className="mt-0.5 font-display text-[clamp(20px,6.2vw,23px)] font-bold leading-[1.24] tracking-[-0.3px] text-balance text-a1-cream"
              >
                {t('pasar.heroTitleFallback')}
              </h1>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-start gap-1.5">
            <div className="relative inline-flex min-h-[44px] items-center rounded-full border border-a1-gold-line-strong bg-a1-gold-wash-13 pl-3 pr-2 transition-colors hover:bg-a1-gold-wash-22">
              <MapPin className="mr-1.5 h-3.5 w-3.5 shrink-0 text-gold" aria-hidden="true" />
              <select
                data-testid="pasar-area-select"
                aria-label={`${t('pasar.areaSelectorLabel')}: ${areaLabel}`}
                value={activeArea}
                onChange={(event) => handleAreaChange(event.target.value as JabodetabekAreaCode)}
                className="min-h-[44px] cursor-pointer appearance-none bg-transparent pr-5 text-xs font-extrabold text-gold-soft focus:outline-none"
              >
                {JABODETABEK_AREAS.map((areaCode) => (
                  <option key={areaCode} value={areaCode} className="bg-a1-espresso text-a1-cream">
                    {getAreaLabel(areaCode, locale)}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none -ml-4 h-3.5 w-3.5 shrink-0 text-gold-soft/80"
                aria-hidden="true"
              />
            </div>

            <Link to="/pasar/info" className={HERO_ACTION_PILL_CLASS}>
              <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">{t('pasar.heroHowToRead')}</span>
            </Link>
          </div>
        </div>
      </section>

      <div
        role="group"
        aria-label={t('pasar.categoriesGroupLabel')}
        className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-0.5"
      >
        {PASAR_CATEGORY_ORDER.map((category) => {
          const active = selectedCategory === category
          return (
            <button
              key={category}
              type="button"
              aria-pressed={active}
              onClick={() => setSelectedCategory(category)}
              className={cn(
                'inline-flex min-h-[44px] shrink-0 items-center rounded-full border px-3.5 text-xs font-bold whitespace-nowrap transition-colors',
                active
                  ? 'a1-berry-cta border-a1-wash-on-dark-strong text-white'
                  : 'border-a1-gold-line-soft bg-a1-wash-on-dark text-a1-cream-2 hover:bg-a1-wash-on-dark-strong hover:text-a1-cream'
              )}
            >
              {t(`pasar.categories.${category}`)}
            </button>
          )
        })}
      </div>

      {data?.freshness === 'holiday_gap' ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-a1-gold-line-mid bg-a1-wash-on-dark px-3.5 py-2.5 text-xs font-semibold text-a1-cream-2"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
          <span>{t('pasar.holidayGapBanner')}</span>
        </div>
      ) : null}

      {data?.freshness === 'stale' ? (
        <StatusBanner status="stale" checkedAt={data.latestObservedDate} />
      ) : null}

      {hasFallbackVisible ? (
        <div
          role="status"
          data-testid="pasar-fallback-notice"
          className="flex items-center justify-between gap-2 rounded-xl border border-a1-gold-line-mid bg-a1-wash-on-dark px-3.5 py-1.5 text-xs font-semibold text-a1-cream-2"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Info className="h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
            <span className="min-w-0">{t('pasar.fallbackNotice')}</span>
          </div>
          <Link
            to="/pasar/info"
            className="inline-flex min-h-[44px] shrink-0 items-center font-extrabold text-gold hover:text-a1-gold-hi hover:underline"
          >
            {t('pasar.fallbackLearnMore')}
          </Link>
        </div>
      ) : null}

      {benchmarksQuery.isPending ? (
        <StatePanel state="loading" skeletonCount={5} />
      ) : benchmarksQuery.isError ? (
        <StatePanel
          state={classifyApiError(benchmarksQuery.error)}
          retryAfterSeconds={getRetryAfterSeconds(benchmarksQuery.error)}
          onRetry={() => void benchmarksQuery.refetch()}
        />
      ) : commodities.length === 0 ? (
        <StatePanel state="empty" scopeLabel={areaLabel} showCampaignsCta={false} />
      ) : filteredCommodities.length === 0 ? (
        <StatePanel
          state="no-filter-result"
          filtersActive
          onResetFilters={() => setSelectedCategory('all')}
        />
      ) : (
        <div className="space-y-2.5">
          {filteredCommodities.map((commodity) => (
            <PasarCommodityCard
              key={`${activeArea}-${commodity.id}`}
              commodity={commodity}
              locale={locale}
            />
          ))}
        </div>
      )}

      <div className="pt-1 text-center">
        <Link
          to="/pasar/info"
          className="inline-flex min-h-[44px] items-center justify-center px-2 text-xs font-bold text-gold transition-colors hover:text-a1-gold-hi hover:underline"
        >
          {t('pasar.footerInfoLink')}
        </Link>
      </div>
    </div>
  )
}
